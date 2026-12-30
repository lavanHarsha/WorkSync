import { Job, UnrecoverableError, Worker } from 'bullmq';
import { Execution, ExecutionAttempt } from '../models/Execution';
import { Workflow } from '../models/Workflow';
import type { RunState } from '../types';
import { IntegrationError } from '../integrations/errors';
import {
  createRedisConnection, EXECUTION_QUEUE_NAME, EXECUTION_QUEUE_PREFIX, ExecutionJobData,
  runBackoff, RUN_ATTEMPTS,
} from '../queues/executionQueue';
import { acceptExecution, dispatchExecutions, RUN_RECHECK_MS } from '../services/executionDispatch';
import { ExecutionEngine, ExecutionOptions } from '../services/executionEngine';
import { runTriggerPoll } from '../services/triggerPoller';
import { decrypt } from '../utils/crypto';
import logger from '../utils/logger';

class RetryableActionFailure extends Error {
  constructor(message: string | undefined, readonly delayMs: number) {
    super(message);
  }
}

async function executeRun(runId: string) {
  const run = await Execution.findById(runId).select('+dispatchInput');
  if (!run) throw new UnrecoverableError('Execution record is missing');
  if (run.status === 'succeeded' || run.status === 'skipped') return { runId, status: run.status };
  if (run.status === 'failed') throw new UnrecoverableError(run.error || 'Execution already failed');

  if (run.status === 'running') {
    // BullMQ can redeliver a stalled job. Its external action may already have taken effect.
    const error = 'Worker stopped before confirming the action outcome';
    const completedAt = new Date();
    await Execution.updateOne({ _id: runId, status: 'running', attemptCount: run.attemptCount }, {
      $set: {
        status: 'failed', error, completedAt,
        'attempts.$[active].status': 'failed', 'attempts.$[active].error': error,
        'attempts.$[active].completedAt': completedAt,
      },
      $unset: { dispatchInput: 1, nextDispatchAt: 1 },
    }, { arrayFilters: [{ 'active.status': 'running' }] });
    throw new UnrecoverableError(error);
  }

  const workflow = await Workflow.findOne({ _id: run.workflowId, userId: run.userId, enabled: true, sandbox: { $ne: true } });
  const claimable: RunState[] = ['pending', 'queued', 'retrying'];
  const ready = { _id: runId, status: { $in: claimable }, attemptCount: run.attemptCount };
  const startedAt = new Date();
  if (!workflow) {
    await Execution.updateOne(ready, {
      $set: { status: 'skipped', completedAt: startedAt, error: 'Workflow is disabled or has been removed' },
      $unset: { dispatchInput: 1, nextDispatchAt: 1 },
    });
    return { runId, status: 'skipped' };
  }

  const number = (run.attemptCount ?? 0) + 1;
  const attempt: ExecutionAttempt = { number, status: 'running', startedAt };
  const runStartedAt = number === 1 ? startedAt : run.startedAt;
  const claim = await Execution.updateOne(ready, {
    $set: { status: 'running', startedAt: runStartedAt, nextDispatchAt: new Date(startedAt.getTime() + RUN_RECHECK_MS) },
    $inc: { attemptCount: 1 },
    $push: { attempts: attempt },
  });
  if (!claim.modifiedCount) return { runId };

  const active = { _id: runId, status: 'running' as const, attemptCount: number, 'attempts.number': number };
  let result;
  try {
    const input: ExecutionOptions = run.dispatchInput ? JSON.parse(decrypt(run.dispatchInput)) : {};
    result = await ExecutionEngine.executeAttempt(workflow, { ...input, runId });
  } catch (error) {
    const completedAt = new Date();
    const message = 'Execution failed before an action result could be recorded';
    await Execution.updateOne(active, {
      $set: { status: 'failed', completedAt, error: message, 'attempts.$': { ...attempt, status: 'failed', completedAt, error: message } },
      $unset: { dispatchInput: 1, nextDispatchAt: 1 },
    });
    logger.warn({ runId, errorName: (error as Error).name }, message);
    throw new UnrecoverableError(message);
  }

  const { actionError, status, completedAt, duration, logs, error, triggerData, actionData } = result;
  const integrationError = actionError instanceof IntegrationError ? actionError : undefined;
  const retryable = integrationError?.retryable === true;
  const retrying = retryable && number < RUN_ATTEMPTS;
  const retryDelayMs = retrying ? Math.max(runBackoff(number), integrationError?.retryAfterMs ?? 0) : undefined;
  const finishedAttempt: ExecutionAttempt = {
    ...attempt, status, completedAt, duration, logs, error,
    errorCode: integrationError?.code, statusCode: integrationError?.statusCode, retryDelayMs,
  };
  const write = await Execution.updateOne(active, {
    $set: {
      status: retrying ? 'retrying' : status,
      triggerData, actionData, logs,
      'attempts.$': finishedAttempt,
      ...(error ? { error } : {}),
      ...(retrying
        ? { nextDispatchAt: new Date(completedAt.getTime() + RUN_RECHECK_MS + (retryDelayMs ?? 0)) }
        : { completedAt, duration: completedAt.getTime() - runStartedAt.getTime() }),
    },
    $unset: {
      ...(retrying ? {} : { dispatchInput: 1, nextDispatchAt: 1 }),
      ...(error ? {} : { error: 1 }),
    },
  });

  if (!write.modifiedCount) throw new UnrecoverableError('Execution lease was lost');
  if (!retrying) {
    await Workflow.updateOne({ _id: workflow._id }, {
      $inc: { executionCount: 1 },
      $max: { lastExecutedAt: completedAt },
    }).catch(() => logger.warn({ runId }, 'Could not update workflow execution counters'));
  }

  if (retryDelayMs !== undefined) throw new RetryableActionFailure(error, retryDelayMs);
  if (status === 'failed') throw new UnrecoverableError(error || 'Action failed');
  return { runId, status };
}

async function processJob(job: Job<ExecutionJobData>) {
  if (job.name === 'poll-triggers') return runTriggerPoll();
  if (job.data.runId) return executeRun(job.data.runId);

  // BullMQ scheduler ticks and jobs left by the previous deployment enter through the same outbox.
  const { workflowId, userId, customTriggerData, isLiveWebhook, isScheduled } = job.data;
  if (!workflowId || !userId || !job.id) throw new UnrecoverableError('Execution job is missing its workflow or owner');
  if (!await Workflow.exists({ _id: workflowId, userId, enabled: true, sandbox: { $ne: true } })) {
    return { status: 'skipped' };
  }
  const run = await acceptExecution({
    workflowId, userId,
    source: isScheduled ? 'schedule' : 'legacy',
    eventKey: job.id,
    triggerData: customTriggerData,
    useExactTriggerData: isLiveWebhook,
  });
  await dispatchExecutions();
  return { runId: run._id.toString() };
}

export function createExecutionWorker() {
  const connection = createRedisConnection('worker', true);
  const worker = new Worker<ExecutionJobData>(EXECUTION_QUEUE_NAME, processJob, {
    connection,
    prefix: EXECUTION_QUEUE_PREFIX,
    concurrency: 5,
    limiter: { max: 10, duration: 1000 },
    drainDelay: 30,
    stalledInterval: 60_000,
    settings: {
      backoffStrategy: (attemptsMade, _type, error, job) => error instanceof RetryableActionFailure
        ? error.delayMs
        : runBackoff(attemptsMade + (job?.data.attemptOffset ?? 0)),
    },
  });
  worker.on('closed', () => connection.disconnect());
  worker.on('failed', (job, error) => logger.warn({ jobId: job?.id, errorName: error.name }, 'Queue job attempt failed'));
  let lastErrorAt = 0;
  worker.on('error', (error) => {
    if (Date.now() - lastErrorAt < 30_000) return;
    lastErrorAt = Date.now();
    logger.warn({ errorName: error.name }, 'Execution worker connection error');
  });
  return worker;
}
