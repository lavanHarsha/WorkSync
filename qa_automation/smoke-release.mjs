import assert from 'node:assert/strict';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

const releaseUrl = 'http://127.0.0.1:5181';

async function request(path, expected, { method = 'GET', headers = {}, body } = {}) {
  const response = await fetch(releaseUrl + path, {
    method,
    headers: body === undefined ? headers : { 'Content-Type': 'application/json', ...headers },
    body: body === undefined || typeof body === 'string' ? body : JSON.stringify(body),
    redirect: 'error',
    signal: AbortSignal.timeout(12_000),
  });
  assert.equal(response.status, expected, method + ' ' + path);
  return response;
}

const getJson = async (...args) => (await request(...args)).json();
const bearer = token => ({ Authorization: 'Bearer ' + token });
const cookie = response => response.headers.get('set-cookie')?.split(';', 1)[0];

async function checkDeployment() {
  for (const path of ['/', '/history']) {
    assert.match(await (await request(path, 200)).text(), /id="root"/);
  }
  const health = await request('/api/health', 200);
  assert.equal((await health.json()).status, 'ok');
  assert.equal(health.headers.get('cache-control'), 'no-store');
  assert.doesNotMatch(health.headers.get('content-security-policy'), /'unsafe-inline'/);
  const allowed = await request('/api/auth/demo', 204, {
    method: 'OPTIONS', headers: { Origin: releaseUrl, 'Access-Control-Request-Method': 'POST' },
  });
  assert.equal(allowed.headers.get('access-control-allow-origin'), releaseUrl);
  assert.equal(allowed.headers.get('access-control-allow-credentials'), 'true');
  const unknown = await request('/api/health', 200, { headers: { Origin: 'https://unlisted-preview.vercel.app' } });
  assert.equal(unknown.headers.get('access-control-allow-origin'), null);
  const docs = await request('/api/docs/', 200);
  assert.match(docs.headers.get('content-security-policy'), /style-src 'self' 'unsafe-inline'/);
  assert.match(await docs.text(), /Swagger|WorkSync API/);
  for (const [asset, mime] of [['swagger-ui.css', /text\/css/], ['swagger-ui-bundle.js', /javascript/], ['swagger-init.js', /javascript/]]) {
    const response = await request('/api/docs/' + asset, 200);
    assert.match(response.headers.get('content-type'), mime);
    await response.arrayBuffer();
  }
  const spec = await getJson('/api/docs/openapi.json', 200);
  assert.equal(spec.openapi, '3.1.0');
  assert.ok(spec.paths['/auth/demo'].post);
  await request('/api/not-an-endpoint', 404);
  console.log('PASS production proxy, SPA deep links, health, CORS, CSP and Swagger 3.1 assets');
}

async function checkDemo() {
  const guests = await Promise.all([1, 2].map(() => getJson('/api/auth/demo', 200, { method: 'POST' })));
  assert.notEqual(guests[0].user.id, guests[1].user.id);
  assert.ok(Date.parse(guests[0].user.demoExpiresAt) > Date.now());
  const headers = bearer(guests[0].token);
  const { workflows } = await getJson('/api/workflows', 200, { headers });
  const { executions } = await getJson('/api/history', 200, { headers });
  assert.equal(workflows.length, 3);
  assert.deepEqual(executions.map(run => run.status).sort(), ['failed', 'skipped', 'succeeded']);
  const firstRun = await getJson('/api/history/' + executions[0]._id, 200, { headers });
  assert.equal(firstRun.execution.mode, 'demo-fixture');
  assert.ok(firstRun.execution.logs.length);
  await request('/api/history/' + executions[0]._id, 404, { headers: bearer(guests[1].token) });
  console.log('PASS independent expiring demos, seeded workflows and history, trace retrieval, tenant isolation');
}

async function checkAccountAndWorker() {
  const email = randomUUID() + '@example.technology';
  const password = randomBytes(22).toString('base64url');
  await request('/api/auth/me', 401);
  const registered = await request('/api/auth/register', 201, {
    method: 'POST', body: { name: 'Release QA', email, password },
  });
  assert.match(registered.headers.get('set-cookie'), /HttpOnly/i);
  assert.match(registered.headers.get('set-cookie'), /Secure/i);
  const refresh = await request('/api/auth/refresh', 200, { method: 'POST', headers: { Cookie: cookie(registered) } });
  assert.notEqual(cookie(registered), cookie(refresh));
  const { token } = await refresh.json();
  const headers = bearer(token);
  assert.deepEqual((await getJson('/api/workflows', 200, { headers })).workflows, []);
  const profile = await getJson('/api/auth/profile', 200, { method: 'PUT', headers, body: { name: 'Release QA Updated' } });
  assert.equal(profile.user.name, 'Release QA Updated');

  const { workflow } = await getJson('/api/workflows', 201, {
    method: 'POST', headers, body: {
      name: 'Release QA webhook',
      enabled: true,
      trigger: { app: 'webhook', event: 'incoming' },
      conditions: [{ field: 'trigger.amount', operator: 'greater_than', value: '100' }],
      action: { app: 'webhook', action: 'send_request', parameters: { url: 'https://receiver.example.test/' } },
    },
  });
  const path = '/api/workflows/webhook/' + workflow.trigger.webhookId;
  const body = '{"amount":4,"order":"qa"}';
  const sign = raw => 'sha256=' + createHmac('sha256', workflow.webhookSecret).update(raw).digest('hex');
  const webhook = (key, raw, expected) => getJson(path, expected, {
    method: 'POST', headers: { 'X-WorkSync-Signature': sign(raw), 'Idempotency-Key': key }, body: raw,
  });
  await request(path, 401, { method: 'POST', body });
  const runCount = 12;
  const [replay, ...runs] = await Promise.all([
    webhook('release-0', body, 202),
    ...Array.from({ length: runCount }, (_, i) => webhook('release-' + i, body, 202)),
  ]);
  assert.equal(replay.jobs[0].executionId, runs[0].jobs[0].executionId);
  assert.equal(new Set(runs.map(run => run.jobs[0].executionId)).size, runCount);
  await webhook('release-0', '{ "amount":4, "order":"qa" }', 409);
  const history = () => getJson('/api/history?workflowId=' + workflow._id, 200, { headers });
  const deadline = Date.now() + 45_000;
  let executions = [];
  do {
    if (executions.length > 0) await delay(300);
    ({ executions } = await history());
  } while (Date.now() < deadline && (executions.length !== runCount || executions.some(run => run.status !== 'skipped')));
  assert.equal(executions.length, runCount);
  assert.ok(executions.every(run => run.status === 'skipped' && run.mode === 'live'));
  const { execution } = await getJson('/api/history/' + runs[0].jobs[0].executionId, 200, { headers });
  assert.equal(execution.attempts.length, 1);
  const steps = execution.attempts[0].logs;
  assert.deepEqual(steps.map(step => step.step), ['trigger', 'condition', 'action']);
  assert.ok(steps.slice(0, 2).every(step => Number.isFinite(step.durationMs)));
  assert.equal(steps[2].status, 'skipped');

  await request('/api/history', 200, { method: 'DELETE', headers });
  assert.equal((await history()).total, 0);
  const archived = await webhook('release-0', body, 202);
  assert.equal(archived.jobs[0].executionId, execution._id);
  await request('/api/workflows/' + workflow._id, 200, { method: 'DELETE', headers });
  await request('/api/auth/logout', 200, { method: 'POST', headers: { Cookie: cookie(refresh) } });
  await request('/api/auth/refresh', 401, { method: 'POST', headers: { Cookie: cookie(refresh) } });
  console.log('PASS registration, profile, refresh rotation, logout and ' + runCount + ' concurrent signed webhook runs with durable deduplication');
}

await checkDeployment();
await checkDemo();
await checkAccountAndWorker();
