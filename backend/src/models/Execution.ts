import mongoose, { Document, Schema } from 'mongoose';
import { ExecutionStatus, IExecutionStepLog, RUN_STATES } from '../types';
import { redactText, tracePayload } from '../utils/traceRedaction';

export type ExecutionSource = 'poll' | 'webhook' | 'schedule' | 'legacy';

export interface ExecutionAttempt {
  number: number;
  startedAt: Date;
  completedAt?: Date;
  duration?: number;
  status: 'running' | 'succeeded' | 'failed' | 'skipped';
  error?: string;
  errorCode?: string;
  statusCode?: number;
  retryDelayMs?: number;
  logs?: IExecutionStepLog[];
}

const stepSchema = new Schema<IExecutionStepLog>({
  step: { type: String, enum: ['trigger', 'condition', 'action'] },
  title: String,
  status: { type: String, enum: ['success', 'failed', 'skipped'] },
  message: String,
  timestamp: { type: Date, default: Date.now },
  durationMs: Number,
  diff: Schema.Types.Mixed,
  data: Schema.Types.Mixed,
}, { _id: false });

const attemptSchema = new Schema<ExecutionAttempt>({
  number: Number,
  startedAt: Date,
  completedAt: Date,
  duration: Number,
  status: { type: String, enum: ['running', 'succeeded', 'failed', 'skipped'] },
  error: String,
  errorCode: String,
  statusCode: Number,
  retryDelayMs: Number,
  logs: { type: [stepSchema], default: undefined },
}, { _id: false });

export interface IExecution extends Document {
  workflowId: mongoose.Types.ObjectId;
  userId: mongoose.Types.ObjectId;
  triggerData: Record<string, any>;
  actionData?: Record<string, any>;
  status: ExecutionStatus;
  error?: string;
  startedAt: Date;
  completedAt?: Date;
  duration?: number; // in milliseconds
  logs: IExecutionStepLog[];
  jobId?: string; // BullMQ job ID for tracking
  isScheduled?: boolean; // Whether this was triggered by a schedule
  source?: ExecutionSource;
  eventKey?: string;
  payloadHash?: string;
  dispatchInput?: string;
  nextDispatchAt?: Date;
  clearedAt?: Date;
  attemptCount?: number;
  attempts?: ExecutionAttempt[];
  mode?: 'live' | 'simulation' | 'demo-fixture';
  expiresAt?: Date;
  createdAt: Date;
}

const executionSchema = new Schema<IExecution>(
  {
    workflowId: {
      type: Schema.Types.ObjectId,
      ref: 'Workflow',
      required: true,
      index: true,
    },
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    triggerData: {
      type: Schema.Types.Mixed,
      default: {},
    },
    actionData: {
      type: Schema.Types.Mixed,
      default: {},
    },
    status: {
      type: String,
      enum: [...RUN_STATES, 'success'],
      default: 'queued',
      index: true,
    },
    error: {
      type: String,
    },
    jobId: {
      type: String,
      index: true,
    },
    isScheduled: {
      type: Boolean,
      default: false,
    },
    source: String,
    eventKey: { type: String, select: false },
    payloadHash: { type: String, select: false },
    dispatchInput: { type: String, select: false },
    nextDispatchAt: { type: Date, select: false },
    clearedAt: Date,
    attemptCount: Number,
    attempts: { type: [attemptSchema], default: undefined },
    mode: { type: String, enum: ['live', 'simulation', 'demo-fixture'] },
    expiresAt: Date,
    startedAt: {
      type: Date,
      default: Date.now,
    },
    completedAt: {
      type: Date,
    },
    duration: {
      type: Number, // ms
    },
    logs: [stepSchema],
  },
  {
    timestamps: true,
  }
);

executionSchema.index({ userId: 1, createdAt: -1 });
executionSchema.index({ workflowId: 1, createdAt: -1 });
executionSchema.index({ userId: 1, workflowId: 1, source: 1, eventKey: 1 }, {
  unique: true,
  partialFilterExpression: { eventKey: { $type: 'string' } },
});
executionSchema.index({ status: 1, nextDispatchAt: 1 });
executionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

executionSchema.virtual('id').get(function () {
  return this._id.toHexString();
});
function cleanLogs(logs?: IExecutionStepLog[]) {
  return logs?.map(log => ({
    ...log,
    title: redactText(log.title ?? ''),
    message: redactText(log.message ?? ''),
    ...(log.data === undefined ? {} : { data: tracePayload(log.data) }),
  }));
}

executionSchema.set('toJSON', {
  virtuals: true,
  transform: (_doc, record) => {
    record.triggerData = tracePayload(record.triggerData);
    record.actionData = tracePayload(record.actionData);
    record.logs = cleanLogs(record.logs) ?? [];
    if (record.error) record.error = redactText(record.error);
    if (record.attempts) record.attempts = record.attempts.map(attempt => ({
      ...attempt, logs: cleanLogs(attempt.logs), error: attempt.error ? redactText(attempt.error) : undefined,
    }));
    delete record.dispatchInput;
    delete record.payloadHash;
    delete record.eventKey;
    delete record.nextDispatchAt;
    return record;
  },
});

export const Execution = mongoose.model<IExecution>('Execution', executionSchema);
