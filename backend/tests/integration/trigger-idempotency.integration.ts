import { expect, it, vi } from 'vitest';
import { Execution } from '../../src/models/Execution';
import { Workflow } from '../../src/models/Workflow';
import * as triggers from '../../src/integrations/triggers';
import { authHeaders, integrationHarness, readAccepted, signedWebhook, stubReceiver, workflowFixture } from './harness';
import { acceptExecution, dispatchExecutions } from '../../src/services/executionDispatch';

const harness = integrationHarness();

it('deduplicates concurrent scheduled and manual polls and discards stale cursor writes', async () => {
  const workflow = await workflowFixture('gmail');
  const event = { key: 'same-event', data: { subject: 'New build' } };
  const releaseBoth = Promise.withResolvers<void>();
  const cursors: number[] = [];
  const provider = vi.spyOn(triggers, 'pollTrigger').mockImplementation(async input => {
    cursors.push(input.cursorRevision);
    await releaseBoth.promise;
    return { events: [event], state: { cursorMs: 20 } };
  });
  const receiver = stubReceiver(200);
  await harness.startWorker();
  const poll = await harness.queue.add('poll-triggers', {});
  const manualPoll = () => harness.request(`/api/workflows/${workflow.id}/poll`, {
    method: 'POST', headers: authHeaders(workflow.userId),
  });
  const manual = manualPoll();
  try {
    await vi.waitFor(() => expect(provider).toHaveBeenCalledTimes(2), { timeout: 5000 });
  } finally {
    releaseBoth.resolve();
  }
  const response = await manual;
  expect(response.status).toBe(200);
  await poll.waitUntilFinished(harness.events, 10_000);
  expect(cursors).toEqual([0, 0]);
  expect(await Execution.countDocuments({ workflowId: workflow._id })).toBe(1);
  await vi.waitFor(async () => {
    expect(await Execution.exists({ workflowId: workflow._id, status: 'succeeded' })).toBeTruthy();
  }, { timeout: 10_000 });
  const run = await Execution.findOne({ workflowId: workflow._id }).orFail();
  const completed = await harness.queue.getJob(run.jobId!);
  await completed?.waitUntilFinished(harness.events, 10_000);
  await completed?.remove();

  const staleRead = Promise.withResolvers<void>();
  const releaseStale = Promise.withResolvers<void>();
  provider.mockImplementationOnce(async () => {
    staleRead.resolve();
    await releaseStale.promise;
    return { events: [event], state: { cursorMs: 21 } };
  }).mockResolvedValueOnce({ events: [event], state: { cursorMs: 30 } });
  const stale = manualPoll();
  try {
    await vi.waitFor(() => expect(provider).toHaveBeenCalledTimes(3), { timeout: 5000 });
    await staleRead.promise;
    expect((await manualPoll()).status).toBe(200);
  } finally {
    releaseStale.resolve();
  }
  expect((await stale).status).toBe(200);

  const saved = await Workflow.findById(workflow._id).orFail();
  expect(saved.triggerState?.cursorMs).toBe(30);
  expect(saved.cursorRevision).toBe(2);
  expect(await Execution.countDocuments({ workflowId: workflow._id })).toBe(1);
  expect(await harness.queue.getJob(run.jobId!)).toBeUndefined();
  expect(receiver).toHaveBeenCalledTimes(1);
});

it('retries a dispatch after Redis accepted the job but the producer lost the acknowledgement', async () => {
  const workflow = await workflowFixture();
  const receiver = stubReceiver(200);
  const queue = harness.queue;
  await queue.pause();
  await harness.startWorker();
  try {
    const add = queue.add.bind(queue);
    const lostAcknowledgement = Promise.withResolvers<void>();
    vi.spyOn(queue, 'add').mockImplementationOnce(async (...args) => {
      await add(...args);
      lostAcknowledgement.resolve();
      throw new Error('Lost producer acknowledgement');
    });
    const response = await harness.request(`/api/workflows/webhook/${workflow.trigger.webhookId}`,
      signedWebhook(workflow.webhookSecret!, '{"subject":"Recovered"}', 'build-recovered'));
    const { jobId, executionId } = await readAccepted(response);
    await lostAcknowledgement.promise;
    const run = await Execution.findById(executionId).orFail();
    expect(run.status).toBe('pending');

    // Make the dispatch lease due without waiting for production's recovery interval.
    await Execution.updateOne({ _id: executionId }, { $set: { nextDispatchAt: new Date(0) } });
    await Promise.all([dispatchExecutions(), dispatchExecutions()]);
    expect((await Execution.findById(executionId).orFail()).status).toBe('queued');
    expect(await queue.getWaitingCount()).toBe(1);
    await queue.resume();
    const job = await queue.getJob(jobId);
    expect(job).toBeDefined();
    await job!.waitUntilFinished(harness.events, 10_000);
    expect(receiver).toHaveBeenCalledTimes(1);
    expect(await Execution.countDocuments({ workflowId: workflow._id })).toBe(1);
  } finally {
    await queue.resume();
  }
});

it('recreates a missing queued job and leaves an active attempt under the worker’s control', async () => {
  const workflow = await workflowFixture();
  const releaseAction = Promise.withResolvers<void>();
  const receiver = stubReceiver(200).mockImplementationOnce(async () => {
    await releaseAction.promise;
    return { status: 200, headers: {}, data: 'fixture response' };
  });
  const queue = harness.queue;
  await queue.pause();
  await harness.startWorker();
  try {
    const run = await acceptExecution({
      workflowId: workflow.id,
      userId: workflow.userId.toString(),
      source: 'webhook',
      eventKey: 'missing-job',
      triggerData: { subject: 'Missing job' },
      useExactTriggerData: true,
    });
    await dispatchExecutions();
    const jobId = run.jobId!;
    const initialJob = await queue.getJob(jobId);
    expect(initialJob).toBeDefined();
    await initialJob!.remove();
    await Execution.updateOne({ _id: run._id }, { $set: { nextDispatchAt: new Date(0) } });
    await Promise.all([dispatchExecutions(), dispatchExecutions()]);
    expect(await queue.getWaitingCount()).toBe(1);

    const recovered = await queue.getJob(jobId);
    expect(recovered).toBeDefined();
    await queue.resume();
    await vi.waitFor(() => expect(receiver).toHaveBeenCalledTimes(1), { timeout: 5000 });
    await Execution.updateOne({ _id: run._id }, { $set: { nextDispatchAt: new Date(0) } });
    await dispatchExecutions();

    expect(await recovered!.getState()).toBe('active');
    expect(await queue.getWaitingCount()).toBe(0);
    expect(await Execution.countDocuments({ _id: run._id, status: 'running', attemptCount: 1 })).toBe(1);
    releaseAction.resolve();
    await recovered!.waitUntilFinished(harness.events, 10_000);
    expect(receiver).toHaveBeenCalledTimes(1);
  } finally {
    releaseAction.resolve();
    await queue.resume();
  }
});
