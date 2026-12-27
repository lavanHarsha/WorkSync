import { expect, it } from 'vitest';
import { Execution } from '../../src/models/Execution';
import { authHeaders, integrationHarness, readAccepted, signedWebhook, stubReceiver, workflowFixture } from './harness';

const harness = integrationHarness();

it('reads legacy history, redacts new traces, and keeps deduplication after clearing history', async () => {
  const workflow = await workflowFixture();
  const legacy = await Execution.create({ userId: workflow.userId, workflowId: workflow._id, status: 'success' });
  const owner = authHeaders(workflow.userId);
  const receiver = stubReceiver(200);
  const path = `/api/workflows/webhook/${workflow.trigger.webhookId}`;
  const body = JSON.stringify({
    subject: 'Example',
    Authorization: 'example-auth-value',
    nested: { token: 'example-token-value' },
    slack: 'https://hooks.slack.com/services/example/hook/value',
    discord: 'https://discord.com/api/webhooks/example/hook-value',
  });
  const request = signedWebhook(workflow.webhookSecret!, body, 'retain-after-clear');
  await harness.startWorker();
  const accepted = await readAccepted(await harness.request(path, request));
  const detailPath = `/api/history/${accepted.executionId}`;
  await expect.poll(async () => (await Execution.findById(accepted.executionId))?.status, { timeout: 5000 }).toBe('succeeded');

  const denied = await harness.request(detailPath, { headers: authHeaders() });
  expect(denied.status).toBe(404);
  const detail = await harness.request(detailPath, { headers: owner }).then(response => response.json());
  expect(detail.execution.triggerData).toEqual({
    subject: 'Example', Authorization: '[redacted]',
    nested: { token: '[redacted]' }, slack: '[redacted]', discord: '[redacted]',
  });
  const stored = JSON.stringify(await Execution.findById(accepted.executionId).orFail());
  expect(stored).not.toMatch(/example-auth-value|example-token-value|\/services\/example|\/webhooks\/example/);
  const history = await harness.request('/api/history?status=success', { headers: owner }).then(response => response.json());
  expect(history.executions.map((run: { id: string }) => run.id)).toEqual(expect.arrayContaining([legacy.id, accepted.executionId]));

  expect((await harness.request('/api/history', { method: 'DELETE', headers: owner })).status).toBe(200);
  expect((await harness.request(detailPath, { headers: owner })).status).toBe(404);
  expect((await harness.request(`/api/workflows/${workflow.id}/history`, { headers: owner }).then(response => response.json())).count).toBe(0);
  expect((await Execution.findById(accepted.executionId).orFail()).clearedAt).toBeInstanceOf(Date);
  expect(await readAccepted(await harness.request(path, request))).toEqual(accepted);
  expect(receiver).toHaveBeenCalledTimes(1);
  expect(await Execution.countDocuments({ workflowId: workflow._id })).toBe(2);
});
