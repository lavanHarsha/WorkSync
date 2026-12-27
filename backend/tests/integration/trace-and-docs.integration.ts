import { expect, it } from 'vitest';
import { Execution } from '../../src/models/Execution';
import { Workflow } from '../../src/models/Workflow';
import { createWorkflowSchema } from '../../src/validators/workflowValidators';
import { authHeaders, integrationHarness, workflowFixture } from './harness';

const harness = integrationHarness();

it('persists node timings, redacts interpolated credential fields and caps each trace diff', async () => {
  const workflow = await workflowFixture();
  await Workflow.updateOne({ _id: workflow._id }, { $set: {
    'action.parameters.body': { message: 'Processed {{trigger.subject}}', context: '{{trigger.apiToken}}' },
    'action.parameters.headers': { Authorization: 'fixture-auth-value' },
  } });
  const response = await harness.request(`/api/workflows/${workflow.id}/test`, {
    method: 'POST', headers: { ...authHeaders(workflow.userId), 'Content-Type': 'application/json' },
    body: JSON.stringify({ triggerData: {
      subject: 'Example', apiToken: 'fixture-token-interpolated',
      slackUrl: 'https://hooks.slack.com/services/test/secret/path',
      discordUrl: 'https://discord.com/api/webhooks/test/secret-path',
      ...Object.fromEntries(Array.from({ length: 18 }, (_, index) => [`extra${index}`, '界'.repeat(1700)])),
    } }),
  });
  expect(response.status).toBe(200);
  const { execution } = await response.json();
  const record = await Execution.findById(execution._id).orFail();
  for (const log of record.logs) {
    expect(log.durationMs).toBeGreaterThanOrEqual(0);
    expect(Buffer.byteLength(JSON.stringify(log.diff))).toBeLessThanOrEqual(16 * 1024);
  }
  expect(record.logs[0].diff?.truncated).toBe(true);
  expect(JSON.stringify(record.toObject())).not.toMatch(/fixture-token-interpolated|fixture-auth-value|\/services\/test|\/webhooks\/test/);
  expect(record.attempts?.[0].logs?.map(log => log.step)).toEqual(['trigger', 'condition', 'action']);
});

it('serves local Swagger assets with a scoped CSP and 3.1 schemas from the active validators', async () => {
  const [html, asset, spec, health] = await Promise.all([
    harness.request('/api/docs'),
    harness.request('/api/docs/swagger-ui.css'),
    harness.request('/api/docs/openapi.json'),
    harness.request('/api/health'),
  ]);
  expect([html.status, asset.status, spec.status, health.status]).toEqual([200, 200, 200, 200]);
  expect(await html.text()).toContain('/api/docs/swagger-ui-bundle.js');
  expect(asset.headers.get('content-type')).toContain('text/css');
  expect(html.headers.get('content-security-policy')).toContain("connect-src 'self'");
  expect(health.headers.get('content-security-policy')).not.toContain("connect-src 'self'");
  const document = await spec.json();
  expect(document.openapi).toBe('3.1.0');
  const name = document.paths['/workflows'].post.requestBody.content['application/json'].schema.properties.name;
  expect(name.maxLength).toBe(createWorkflowSchema.body.shape.name.maxLength);
  expect(document.paths['/history/{id}'].get.responses['200'].content['application/json'].schema.properties.execution.properties.attempts).toBeDefined();
  expect(document.paths['/workflows/webhook/{webhookId}'].post.responses['409']).toBeDefined();
  expect(document.paths['/auth/demo'].post.security).toEqual([]);
});
