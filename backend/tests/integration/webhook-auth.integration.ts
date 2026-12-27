import { expect, it } from 'vitest';
import { Execution } from '../../src/models/Execution';
import { integrationHarness, readAccepted, signedWebhook, stubReceiver, workflowFixture } from './harness';

const harness = integrationHarness();

it('authenticates exact bytes, rejects malformed authorization and preserves the direct-secret header', async () => {
  const workflow = await workflowFixture();
  const path = `/api/workflows/webhook/${workflow.trigger.webhookId}`;
  const body = '{ "subject": "Incoming" }\n';
  const request = signedWebhook(workflow.webhookSecret!, body);
  const noSignature = await harness.request(path, { method: 'POST', body, headers: { 'Content-Type': 'application/json' } });
  const modified = await harness.request(path, { ...request, body: '{"subject":"Incoming"}' });
  const malformed = await harness.request(path, {
    ...request,
    headers: { ...request.headers, 'X-WorkSync-Signature': 'sha256=invalid', 'X-WorkSync-Secret': workflow.webhookSecret! },
  });
  expect([noSignature.status, modified.status, malformed.status]).toEqual([401, 401, 401]);
  expect(await Execution.countDocuments({ workflowId: workflow._id })).toBe(0);

  const receiver = stubReceiver(200);
  await harness.startWorker();
  const result = await readAccepted(await harness.request(path, request));
  const withSecret = await readAccepted(await harness.request(path, {
    method: 'POST', body,
    headers: { 'Content-Type': 'application/json', 'X-WorkSync-Secret': workflow.webhookSecret! },
  }));
  expect(withSecret.executionId).not.toBe(result.executionId);
  await expect.poll(() => Execution.countDocuments({ workflowId: workflow._id, status: 'succeeded' }), { timeout: 5000 }).toBe(2);
  expect(receiver).toHaveBeenCalledTimes(2);
});

it('returns one run for concurrent deliveries and rejects the same key with different raw bytes', async () => {
  const workflow = await workflowFixture();
  const path = `/api/workflows/webhook/${workflow.trigger.webhookId}`;
  const receiver = stubReceiver(200);
  await harness.startWorker();
  const request = signedWebhook(workflow.webhookSecret!, '{"subject":"Incoming"}', 'delivery-007');
  const [first, second] = await Promise.all([
    harness.request(path, request).then(readAccepted),
    harness.request(path, request).then(readAccepted),
  ]);
  expect(second).toEqual(first);
  expect(first.jobId).toBe(`run-${first.executionId}`);

  const conflict = await harness.request(path, signedWebhook(workflow.webhookSecret!, '{ "subject":"Incoming" }', 'delivery-007'));
  expect(conflict.status).toBe(409);
  expect(await Execution.countDocuments({ workflowId: workflow._id })).toBe(1);
  await expect.poll(async () => (await Execution.findById(first.executionId))?.status, { timeout: 5000 }).toBe('succeeded');
  expect(receiver).toHaveBeenCalledTimes(1);
});
