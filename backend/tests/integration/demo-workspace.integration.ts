import axios from 'axios';
import jwt from 'jsonwebtoken';
import { expect, it, vi } from 'vitest';
import { Execution } from '../../src/models/Execution';
import { Integration } from '../../src/models/Integration';
import { User } from '../../src/models/User';
import { Workflow } from '../../src/models/Workflow';
import { integrationHarness } from './harness';

const harness = integrationHarness();

async function session(ip: string) {
  const response = await harness.request('/api/auth/demo', { method: 'POST', headers: { 'X-Forwarded-For': ip } });
  expect(response.status).toBe(200);
  const payload = await response.json();
  return { ...payload, headers: { Authorization: `Bearer ${payload.token}` }, cookie: response.headers.get('set-cookie')!.split(';')[0] };
}

it('creates isolated workspaces and applies their expiry to seeds, edits, clones and runs', async () => {
  const first = await session('192.0.2.11');
  const second = await session('192.0.2.12');
  expect(first.user.id).not.toBe(second.user.id);
  const expiresAt = new Date(first.user.demoExpiresAt);
  expect((await User.findById(first.user.id).orFail()).expiresAt).toEqual(expiresAt);

  const workflows = await Workflow.find({ userId: first.user.id });
  expect(workflows).toHaveLength(3);
  expect(workflows.every(workflow => workflow.sandbox && workflow.expiresAt?.getTime() === expiresAt.getTime())).toBe(true);
  const runs = await Execution.find({ userId: first.user.id });
  expect(runs.map(run => run.status).sort()).toEqual(['failed', 'skipped', 'succeeded']);
  expect(runs.every(run => run.mode === 'demo-fixture' && run.expiresAt?.getTime() === expiresAt.getTime())).toBe(true);
  expect(await Integration.countDocuments({ userId: first.user.id })).toBe(0);

  const foreign = await harness.request(`/api/workflows/${workflows[0].id}`, { headers: second.headers });
  expect(foreign.status).toBe(404);
  expect((await harness.request(`/api/history/${runs[0].id}`, { headers: second.headers })).status).toBe(404);

  const newWorkflow = await harness.request('/api/workflows', {
    method: 'POST', headers: { ...first.headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'Sandbox webhook', trigger: { app: 'webhook', event: 'incoming' },
      action: { app: 'webhook', action: 'send_request', parameters: { url: 'https://receiver.example/events' } },
    }),
  });
  expect(newWorkflow.status).toBe(201);
  const { workflow: created } = await newWorkflow.json();
  const duplicate = await harness.request(`/api/workflows/${created.id}/duplicate`, { method: 'POST', headers: first.headers });
  expect(duplicate.status).toBe(201);
  expect((await duplicate.json()).workflow.expiresAt).toBe(first.user.demoExpiresAt);
  expect(created.sandbox).toBe(true);
  expect(created.expiresAt).toBe(first.user.demoExpiresAt);

  const outbound = vi.spyOn(axios, 'request').mockRejectedValue(new Error('Sandbox attempted a live HTTP call'));
  const testRun = await harness.request(`/api/workflows/${created.id}/test`, { method: 'POST', headers: first.headers });
  expect(testRun.status).toBe(200);
  const { execution } = await testRun.json();
  expect(execution.mode).toBe('simulation');
  expect(execution.status).toBe('succeeded');
  expect(execution.expiresAt).toBe(first.user.demoExpiresAt);
  expect(outbound).not.toHaveBeenCalled();

  expect((await harness.request(`/api/workflows/${created.id}/poll`, { method: 'POST', headers: first.headers })).status).toBe(403);
  expect((await harness.request('/api/apps/gmail/oauth/start', { headers: first.headers })).status).toBe(403);
  expect((await harness.request(`/api/workflows/webhook/${created.trigger.webhookId}`, { method: 'POST' })).status).toBe(404);

  await Promise.all([User.init(), Workflow.init(), Execution.init(), Integration.init()]);
  for (const model of [User, Workflow, Execution, Integration]) {
    const indexes = await model.collection.listIndexes().toArray();
    expect(indexes).toEqual(expect.arrayContaining([expect.objectContaining({ key: { expiresAt: 1 }, expireAfterSeconds: 0 })]));
  }
});

it('caps access and refresh lifetimes, checks expiration and rate-limits new workspaces', async () => {
  const guest = await session('192.0.2.21');
  const expiry = Date.parse(guest.user.demoExpiresAt) / 1000;
  const access = jwt.decode(guest.token) as jwt.JwtPayload;
  const refresh = jwt.decode(guest.cookie.split('=')[1]) as jwt.JwtPayload;
  expect(access.exp).toBeLessThanOrEqual(expiry);
  expect(refresh.exp).toBeLessThanOrEqual(expiry);

  const expiredClaim = jwt.sign({ id: guest.user.id, demoExpiresAt: Math.floor(Date.now() / 1000) - 1 }, process.env.JWT_SECRET!);
  expect((await harness.request('/api/auth/me', { headers: { Authorization: `Bearer ${expiredClaim}` } })).status).toBe(401);
  await User.updateOne({ _id: guest.user.id }, { $set: { expiresAt: new Date(0) } });
  expect((await harness.request('/api/auth/refresh', { method: 'POST', headers: { Cookie: guest.cookie } })).status).toBe(401);

  const ip = '192.0.2.22';
  for (let attempt = 0; attempt < 5; attempt++) await session(ip);
  expect((await harness.request('/api/auth/demo', { method: 'POST', headers: { 'X-Forwarded-For': ip } })).status).toBe(429);
});
