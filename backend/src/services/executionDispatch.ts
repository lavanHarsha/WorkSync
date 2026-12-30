import { Types } from 'mongoose';
import { Execution, ExecutionSource } from '../models/Execution';
import type { RunState } from '../types';
import { getExecutionQueue, getRedis, runJobId, RUN_ATTEMPTS } from '../queues/executionQueue';
import { encrypt } from '../utils/crypto';
import logger from '../utils/logger';

const DISPATCH_LEASE_MS = 30_000;
export const RUN_RECHECK_MS = 5 * 60_000;
const DISPATCH_BATCH = 25;
const DISPATCHABLE: RunState[] = ['pending', 'queued', 'retrying', 'running'];

interface AcceptedEvent {
  workflowId: string;
  userId: string;
  source: ExecutionSource;
  eventKey?: string;
  payloadHash?: string;
  triggerData?: Record<string, unknown>;
  useExactTriggerData?: boolean;
}

export class EventPayloadConflict extends Error {}

/** The same document owns event identity, the task input, and delivery state. */
export async function acceptExecution(event: AcceptedEvent) {
  const id = new Types.ObjectId();
  const { workflowId, userId, source, eventKey, payloadHash } = event;
  const receipt = { workflowId, userId, source, eventKey };
  const now = new Date();
  const insert = {
    ...receipt,
    _id: id,
    status: 'pending',
    mode: 'live',
    payloadHash,
    dispatchInput: encrypt(JSON.stringify({
      customTriggerData: event.triggerData,
      useExactTriggerData: event.useExactTriggerData,
    })),
    nextDispatchAt: now,
    startedAt: now,
    createdAt: now,
    updatedAt: now,
    attemptCount: 0,
    jobId: runJobId(id.toHexString()),
    isScheduled: source === 'schedule',
  } as const;

  if (eventKey === undefined) return Execution.create(insert);

  let execution;
  try {
    execution = await Execution.findOneAndUpdate(receipt, { $setOnInsert: insert }, {
      upsert: true,
      returnDocument: 'after',
      timestamps: false,
    }).select('+payloadHash').orFail();
  } catch (error) {
    if ((error as { code?: number }).code !== 11000) throw error;
    execution = await Execution.findOne(receipt).select('+payloadHash').orFail();
  }

  if (payloadHash !== undefined && execution.payloadHash !== payloadHash) {
    throw new EventPayloadConflict('Idempotency-Key was already used with a different request body');
  }
  return execution;
}

/** Lease due rows atomically. Stable job IDs also cover an ambiguous Redis acknowledgement. */
export async function dispatchExecutions(limit = DISPATCH_BATCH) {
  if (getRedis().status !== 'ready') return;
  const queue = getExecutionQueue();

  for (let index = 0; index < limit; index++) {
    const now = new Date();
    const leaseUntil = new Date(now.getTime() + DISPATCH_LEASE_MS);
    const run = await Execution.findOneAndUpdate(
      { status: { $in: DISPATCHABLE }, nextDispatchAt: { $lte: now } },
      { $set: { nextDispatchAt: leaseUntil } },
      { sort: { nextDispatchAt: 1 }, returnDocument: 'after' },
    );
    if (!run) return;

    const runId = run._id.toString();
    const jobId = runJobId(runId);
    const ownsLease = { _id: run._id, status: run.status, nextDispatchAt: leaseUntil };
    try {
      const job = run.status === 'pending' ? undefined : await queue.getJob(jobId);
      const state = job && await job.getState();

      if (state === 'failed' || state === 'completed' || (run.status === 'running' && (!job || state === 'unknown'))) {
        const message = run.status === 'running'
          ? 'Worker stopped before confirming the action outcome'
          : 'Queue job ended before the execution outcome was recorded';
        await Execution.updateOne(ownsLease, {
          $set: {
            status: 'failed', error: message, completedAt: now,
            ...(run.status === 'running' ? {
              'attempts.$[active].status': 'failed', 'attempts.$[active].error': message,
              'attempts.$[active].completedAt': now,
            } : {}),
          },
          $unset: { dispatchInput: 1, nextDispatchAt: 1 },
        }, run.status === 'running' ? { arrayFilters: [{ 'active.status': 'running' }] } : {});
        continue;
      }

      if (!job || state === 'unknown') {
        await queue.add('execute-workflow', { runId, attemptOffset: run.attemptCount ?? 0 }, {
          jobId,
          attempts: Math.max(1, RUN_ATTEMPTS - (run.attemptCount ?? 0)),
        });
      }

      await Execution.updateOne(ownsLease, {
        $set: {
          status: run.status === 'pending' ? 'queued' : run.status,
          nextDispatchAt: new Date(now.getTime() + RUN_RECHECK_MS),
        },
      });
    } catch (error) {
      // Keep the lease until it times out so an ambiguous add can be retried with the same job ID.
      logger.warn({ runId, errorName: (error as Error).name }, 'Execution dispatch will retry');
      return;
    }
  }
}
