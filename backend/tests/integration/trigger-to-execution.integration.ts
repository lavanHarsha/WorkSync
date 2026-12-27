import { expect, it, vi } from 'vitest';
import { Execution } from '../../src/models/Execution';
import { Workflow } from '../../src/models/Workflow';
import * as triggers from '../../src/integrations/triggers';
import { integrationHarness, stubReceiver, workflowFixture } from './harness';

const harness = integrationHarness();

it('runs a BullMQ poll sweep, interpolates the provider event and persists the result', async () => {
  const workflow = await workflowFixture('gmail');
  await Workflow.updateOne({ _id: workflow._id }, { $unset: { cursorRevision: 1 } });
  const provider = vi.spyOn(triggers, 'pollTrigger').mockResolvedValue({
    events: [{ key: 'gmail:build/17', data: { subject: 'Build failed' } }],
    state: { cursorMs: 17 },
  });
  const receiver = stubReceiver(200);
  await harness.startWorker();

  const poll = await harness.queue.add('poll-triggers', {});
  await poll.waitUntilFinished(harness.events, 10_000);
  await vi.waitFor(async () => {
    const run = await Execution.findOne({ workflowId: workflow._id }).orFail();
    expect(run.status).toBe('succeeded');
    expect(run.jobId).toBe(`run-${run.id}`);
    expect(run.attemptCount).toBe(1);
    expect(run.attempts?.[0].logs?.map(step => step.step)).toEqual(['trigger', 'condition', 'action']);
    expect(run.triggerData).toEqual({ subject: 'Build failed' });
    expect(receiver).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      data: { message: 'Alert: Build failed' },
      headers: expect.objectContaining({ 'Idempotency-Key': run.id }),
    }));
  }, { timeout: 10_000 });

  const savedWorkflow = await Workflow.findById(workflow._id).orFail();
  expect(provider).toHaveBeenCalledTimes(1);
  expect(savedWorkflow.triggerState?.cursorMs).toBe(17);
  expect(savedWorkflow.cursorRevision).toBe(1);
});
