import { Queue } from 'bullmq';
import Redis from 'ioredis';
import logger from '../utils/logger';

/** Creates a BullMQ-compatible Redis connection whose errors are logged once instead of spamming stderr. */
export const createRedisConnection = (label: string, blocking = false): Redis => {
  const url = process.env.REDIS_URL || 'redis://127.0.0.1:6379';
  const isTls = url.startsWith('rediss://');
  const conn = new Redis(url, {
    maxRetriesPerRequest: blocking ? null : 1,
    ...(blocking ? {} : { enableOfflineQueue: false, commandTimeout: 5000 }),
    retryStrategy: (times) => Math.min(times * 1000, 15000),
    ...(isTls ? { tls: { rejectUnauthorized: false } } : {}),
  });
  let lastLogged = 0;
  conn.on('error', (err: Error) => {
    const now = Date.now();
    if (now - lastLogged > 30_000) {
      lastLogged = now;
      logger.error({ redis: label, error: err.message || String((err as any).code) }, 'Redis connection error');
    }
  });
  conn.on('ready', () => logger.info({ redis: label }, 'Redis connection ready'));
  return conn;
};

let redisConnection: Redis | undefined;
let executionQueue: Queue<ExecutionJobData> | undefined;

export const getRedis = (): Redis => redisConnection ??= createRedisConnection('queue');
export const EXECUTION_QUEUE_NAME = 'workflow-execution';
export const EXECUTION_QUEUE_PREFIX = process.env.EXECUTION_QUEUE_PREFIX || 'bull';
export const RUN_ATTEMPTS = 3;
export const RUN_BACKOFF_MS = 2000;

export interface ExecutionJobData {
  runId?: string;
  attemptOffset?: number;
  workflowId?: string;
  userId?: string;
  customTriggerData?: Record<string, any>;
  isLiveWebhook?: boolean;
  isScheduled?: boolean;
}

export const getExecutionQueue = (): Queue<ExecutionJobData> => executionQueue ??= new Queue(EXECUTION_QUEUE_NAME, {
  connection: getRedis(),
  prefix: EXECUTION_QUEUE_PREFIX,
  defaultJobOptions: {
    attempts: RUN_ATTEMPTS,
    backoff: {
      type: 'execution-exponential',
      delay: RUN_BACKOFF_MS,
    },
    removeOnComplete: {
      age: 24 * 3600, // Keep completed jobs for 24 hours
      count: 1000, // Keep last 1000 completed jobs
    },
    removeOnFail: {
      age: 7 * 24 * 3600, // Keep failed jobs for 7 days
    },
  },
});

export const runJobId = (runId: string): string => `run-${runId}`;
export const runBackoff = (attempt: number): number => RUN_BACKOFF_MS * 2 ** (attempt - 1);

export const closeExecutionQueue = async () => {
  try {
    await executionQueue?.close();
  } finally {
    redisConnection?.disconnect();
    executionQueue = undefined;
    redisConnection = undefined;
  }
};

/**
 * Schedule a repeatable job for cron-based workflows
 */
export const scheduleRepeatableJob = async (
  workflowId: string,
  userId: string,
  cronPattern: string
) => {
  const jobId = `schedule:${workflowId}`;

  await getExecutionQueue().upsertJobScheduler(
    jobId,
    { pattern: cronPattern, tz: 'UTC' },
    {
      name: 'execute-workflow',
      data: {
        workflowId,
        userId,
        isScheduled: true,
      },
    }
  );

  return { jobId };
};

/**
 * Remove a scheduled repeatable job
 */
export const removeScheduledJob = async (workflowId: string) => {
  const jobId = `schedule:${workflowId}`;
  await getExecutionQueue().removeJobScheduler(jobId);
};

/** How often external-app triggers (Gmail, Sheets, Forms, GitHub, Notion) are polled. */
export const TRIGGER_POLL_INTERVAL_MS = Number(process.env.TRIGGER_POLL_INTERVAL_MS) || 60_000;

/** Registers the single recurring job that drives every polling trigger. Safe to call on every boot. */
export const registerTriggerPoller = async () => {
  await getExecutionQueue().upsertJobScheduler(
    'trigger-poller',
    { every: TRIGGER_POLL_INTERVAL_MS },
    {
      name: 'poll-triggers',
      data: {},
      opts: { attempts: 1, removeOnComplete: true, removeOnFail: 50 },
    }
  );
};

/**
 * Get job status for polling
 */
export const getJobStatus = async (jobId: string) => {
  if (getRedis().status !== 'ready') return { status: 'unavailable' };
  try {
    const job = await getExecutionQueue().getJob(jobId);
    if (!job) return { status: 'not_found' };

    return {
      status: await job.getState(),
      progress: job.progress,
      processedOn: job.processedOn,
      finishedOn: job.finishedOn,
    };
  } catch {
    return { status: 'unavailable' };
  }
};
