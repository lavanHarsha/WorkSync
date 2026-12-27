import { expect, it } from 'vitest';
import { Execution } from '../../src/models/Execution';
import { Workflow } from '../../src/models/Workflow';
import { integrationHarness, readAccepted, signedWebhook, stubReceiver, workflowFixture } from './harness';

const harness = integrationHarness();

async function runWithStatuses(statuses: number[], succeeds: boolean) {
  const workflow = await workflowFixture();
  const receiver = stubReceiver(...statuses);
  await harness.startWorker();
  const delays: Array<{ jobId: string; delay: number }> = [];
  const onDelayed = (event: { jobId: string; delay: number }) => delays.push(event);
  harness.events.on('delayed', onDelayed);
  try {
    const response = await harness.request(`/api/workflows/webhook/${workflow.trigger.webhookId}`,
      signedWebhook(workflow.webhookSecret!, '{"subject":"Retry fixture"}'));
    const { jobId, executionId } = await readAccepted(response);
    await expect.poll(() => harness.queue.getJob(jobId), { timeout: 5000 }).toBeDefined();
    const job = (await harness.queue.getJob(jobId))!;
    if (succeeds) {
      await expect(job.waitUntilFinished(harness.events, 15_000)).resolves.toMatchObject({ status: 'succeeded' });
    } else {
      await expect(job.waitUntilFinished(harness.events, 15_000)).rejects.toThrow(/HTTP [45]\d\d/);
    }
    const run = await Execution.findById(executionId).select('+dispatchInput').orFail();
    expect(await Execution.countDocuments({ workflowId: workflow._id })).toBe(1);
    expect((await Workflow.findById(workflow._id).orFail()).executionCount).toBe(1);
    expect(run.dispatchInput).toBeUndefined();
    expect(receiver).toHaveBeenCalledTimes(statuses.length);
    return { run, job, delays: delays.filter(event => event.jobId === jobId) };
  } finally {
    harness.events.off('delayed', onDelayed);
  }
}

it('persists two delayed attempts and one successful attempt on the same execution', async () => {
  const { run, delays } = await runWithStatuses([500, 500, 200], true);
  expect(run.status).toBe('succeeded');
  expect(run.error).toBeUndefined();
  expect(run.attemptCount).toBe(3);
  expect(run.attempts?.map(attempt => attempt.status)).toEqual(['failed', 'failed', 'succeeded']);
  expect(run.attempts?.map(attempt => attempt.retryDelayMs)).toEqual([2000, 4000, undefined]);
  expect(delays).toHaveLength(2);
  for (const [index, event] of delays.entries()) {
    const attempt = run.attempts![index];
    expect(event.delay - attempt.completedAt!.getTime()).toBeGreaterThanOrEqual(attempt.retryDelayMs! - 20);
    expect(run.attempts![index + 1].startedAt.getTime()).toBeGreaterThanOrEqual(event.delay - 20);
  }
});

it('keeps a terminal failed execution after all attempts are exhausted and the queue job is removed', async () => {
  const { run, job } = await runWithStatuses([500, 500, 500], false);
  expect(await job.getState()).toBe('failed');
  await job.remove();
  const persisted = await Execution.findById(run._id).orFail();
  expect(persisted.status).toBe('failed');
  expect(persisted.attemptCount).toBe(3);
  expect(persisted.attempts?.map(attempt => attempt.statusCode)).toEqual([500, 500, 500]);
});

it('treats a permanent HTTP 400 as unrecoverable', async () => {
  const { run, job, delays } = await runWithStatuses([400], false);
  expect(await job.getState()).toBe('failed');
  expect(run.status).toBe('failed');
  expect(run.attemptCount).toBe(1);
  expect(run.attempts?.[0].statusCode).toBe(400);
  expect(delays).toEqual([]);
});
