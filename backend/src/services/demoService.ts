import { randomBytes, randomUUID } from 'node:crypto';
import { Execution, ExecutionAttempt } from '../models/Execution';
import { User } from '../models/User';
import { Workflow } from '../models/Workflow';
import { IActionConfig, IExecutionStepLog, ITriggerConfig, RunState } from '../types';
import { runBackoff } from '../queues/executionQueue';
import { DEMO_LIFETIME_SECONDS, LEGACY_DEMO_EMAIL } from './demoPolicy';
import { traceDiff } from '../utils/traceRedaction';

const samples: Array<{
  name: string;
  trigger: ITriggerConfig;
  action: IActionConfig;
  payload: Record<string, string>;
  status: 'succeeded' | 'skipped' | 'failed';
}> = [
  {
    name: 'Email to Slack Notification',
    trigger: { app: 'gmail', event: 'new_email', parameters: {} },
    action: { app: 'slack', action: 'send_message', parameters: { message: 'Report received: {{trigger.subject}}' } },
    payload: { subject: 'Quarterly operations report' },
    status: 'succeeded',
  },
  {
    name: 'Form Responses to Discord Alerts',
    trigger: { app: 'google_forms', event: 'new_response', parameters: {} },
    action: { app: 'discord', action: 'send_message', parameters: { message: '{{trigger.summary}}' } },
    payload: { summary: 'Question about documentation', priority: 'normal' },
    status: 'skipped',
  },
  {
    name: 'Webhook Ingestion to Sheets',
    trigger: { app: 'webhook', event: 'incoming_request', parameters: {} },
    action: { app: 'google_sheets', action: 'add_row', parameters: { row: '{{trigger.orderId}}' } },
    payload: { orderId: 'order-example-104' },
    status: 'failed',
  },
];

function sampleAttempt(sample: (typeof samples)[number], time: Date, number: number): ExecutionAttempt {
  const { status, payload } = sample;
  const skipped = status === 'skipped';
  const failed = status === 'failed';
  const logs: IExecutionStepLog[] = [
    { step: 'trigger', title: 'Sample event', status: 'success', message: 'Fixture event loaded', timestamp: time, diff: traceDiff(undefined, payload) },
    { step: 'condition', title: 'Condition check', status: skipped ? 'skipped' : 'success', message: skipped ? 'Priority did not match' : 'Condition passed', timestamp: time, diff: traceDiff(undefined, { passed: !skipped }) },
    { step: 'action', title: 'Example action', status: skipped ? 'skipped' : failed ? 'failed' : 'success', message: failed ? 'Simulated upstream HTTP 500' : skipped ? 'Action was skipped' : 'Simulated action succeeded', timestamp: time, diff: skipped ? undefined : traceDiff(payload, { simulated: true, status }) },
  ];
  return {
    number, status, startedAt: time, completedAt: time, logs,
    ...(failed ? { error: 'Simulated upstream HTTP 500', statusCode: 500, ...(number < 3 ? { retryDelayMs: runBackoff(number) } : {}) } : {}),
  };
}

export async function provisionDemoWorkspace() {
  const expiresAt = new Date((Math.floor(Date.now() / 1000) + DEMO_LIFETIME_SECONDS) * 1000);
  const user = await User.create({
    name: 'Demo visitor',
    email: `demo-${randomUUID().replaceAll('-', '')}@demo.worksync.io`,
    // Password login is disabled for demo accounts. This random value cannot be used to sign in.
    password: randomBytes(32).toString('hex'),
    expiresAt,
  });
  const workflows = await Workflow.insertMany(samples.map(sample => ({
    userId: user._id, name: sample.name, trigger: sample.trigger, action: sample.action, sandbox: true, expiresAt,
    conditions: sample.status === 'skipped' ? [{ field: 'priority', operator: 'equals', value: 'urgent' }] : [],
    enabled: true, executionCount: 1, lastExecutedAt: new Date(),
  })));
  await Execution.insertMany(workflows.map((workflow, index) => {
    const sample = samples[index];
    const time = Date.now() - (index + 1) * 60_000;
    const offsets = sample.status === 'failed' ? [0, runBackoff(1), runBackoff(1) + runBackoff(2)] : [0];
    const attempts = offsets.map((offset, position) => sampleAttempt(sample, new Date(time + offset), position + 1));
    const last = attempts[attempts.length - 1];
    return {
      workflowId: workflow._id, userId: user._id, mode: 'demo-fixture', expiresAt,
      triggerData: sample.payload, status: sample.status,
      startedAt: attempts[0].startedAt, completedAt: last.completedAt,
      attemptCount: attempts.length, attempts, logs: last.logs, error: last.error,
    };
  }));
  return user;
}

export async function quarantineLegacyDemo() {
  const user = await User.findOne({ email: LEGACY_DEMO_EMAIL }).select('_id');
  if (user) await Workflow.updateMany({ userId: user._id }, { $set: { sandbox: true, enabled: false } });
}
