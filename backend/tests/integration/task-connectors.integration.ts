import axios from 'axios';
import { Types } from 'mongoose';
import { expect, it, vi } from 'vitest';
import { Integration } from '../../src/models/Integration';
import { authHeaders, integrationHarness, readAccepted, signedWebhook } from './harness';

const harness = integrationHarness();
const teamId = '10000000-0000-4000-8000-000000000001';
const projectId = '6XGgm6PHrGgMpCFX';
type LinearRequest = { query: string; variables: { cursor?: string; input?: unknown } };

function client(userId = new Types.ObjectId()) {
  const headers = { ...authHeaders(userId), 'Content-Type': 'application/json' };
  return {
    userId,
    request: (path: string, method = 'GET', body?: unknown) => harness.request(path, {
      method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
  };
}

function upstream(data: unknown, status = 200, headers = {}) {
  return { data, status, headers };
}

it('uses the same valid email addresses for registration and account storage', async () => {
  const response = await harness.request('/api/auth/register', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Connector fixture', email: 'connectors+fixture@example.test', password: 'fixture-password-123' }),
  });
  expect(response.status).toBe(201);
  expect((await response.json()).user.email).toBe('connectors+fixture@example.test');
});

async function startWebhookRun(account: ReturnType<typeof client>, app: 'linear' | 'todoist', name: string, params: Record<string, string>) {
  const created = await account.request('/api/workflows', 'POST', {
    name: `Issue triage to ${app}`,
    trigger: { app: 'webhook', event: 'Catch Webhook' },
    action: { app, action: name, parameters: params },
  });
  const payload = await created.json();
  expect(created.status, JSON.stringify(payload)).toBe(201);
  const workflow = payload.workflow;
  return readAccepted(await harness.request(`/api/workflows/webhook/${workflow.trigger.webhookId}`,
    signedWebhook(workflow.webhookSecret, '{"subject":"Build failed","details":"Fixture incident"}', `fixture-${app}`)));
}

it('verifies Linear credentials, paginates teams, retries a rate limit and records the created issue', async () => {
  const account = client();
  const stranger = client();
  const key = 'fixture-linear-personal-key';
  const issueInputs: unknown[] = [];
  const outbound = vi.spyOn(axios, 'request').mockImplementation(async config => {
    expect(config.url).toBe('https://api.linear.app/graphql');
    expect(config.headers?.Authorization).toBe(key);
    const { query, variables } = config.data as LinearRequest;
    if (query.includes('WorkSyncTeams')) {
      return upstream({ data: { teams: {
        nodes: [{ id: teamId, name: variables.cursor ? 'Next team' : 'Engineering' }],
        pageInfo: { hasNextPage: !variables.cursor, endCursor: variables.cursor ? null : 'team-next' },
      } } });
    }
    expect(query).toContain('issueCreate');
    issueInputs.push(variables.input);
    if (issueInputs.length === 1) return upstream({ errors: [{ extensions: { code: 'RATELIMITED' } }] }, 429, { 'retry-after': '3' });
    return upstream({ data: { issueCreate: { success: true, issue: {
      id: 'fixture-issue', identifier: 'ENG-42', url: 'https://linear.app/example/issue/ENG-42',
    } } } });
  });

  const connected = await account.request('/api/apps/linear/connect', 'POST', { authData: { apiKey: key } });
  expect(connected.status).toBe(200);
  expect(await connected.text()).not.toContain(key);
  const stored = await Integration.findOne({ userId: account.userId, appId: 'linear' }).orFail();
  expect(stored.authData?.__enc).toMatch(/^v1:/);
  expect(JSON.stringify(stored.toObject())).not.toContain(key);
  expect((await account.request('/api/apps/linear/destinations').then(response => response.json())).nextCursor).toBe('team-next');
  expect(await account.request('/api/apps/linear/destinations?cursor=team-next').then(response => response.json())).toEqual({
    success: true, destinations: [{ id: teamId, label: 'Next team' }], nextCursor: null,
  });
  expect((await stranger.request('/api/apps/linear/destinations')).status).toBe(409);
  expect(outbound).toHaveBeenCalledTimes(3);

  await harness.startWorker();
  const receipt = await startWebhookRun(account, 'linear', 'Create Issue', {
    teamId, title: '{{trigger.subject}}', description: '{{trigger.details}}',
  });
  await expect.poll(async () => (await account.request(`/api/history/${receipt.executionId}`).then(response => response.json())).execution?.status, { timeout: 12000 }).toBe('succeeded');
  const run = (await account.request(`/api/history/${receipt.executionId}`).then(response => response.json())).execution;
  expect(issueInputs).toEqual(Array.from({ length: 2 }, () => ({ teamId, title: 'Build failed', description: 'Fixture incident' })));
  expect(run.actionData.identifier).toBe('ENG-42');
  expect(run.attempts.map((attempt: { status: string; retryDelayMs?: number }) => [attempt.status, attempt.retryDelayMs])).toEqual([['failed', 3000], ['succeeded', undefined]]);
  expect(JSON.stringify(run)).not.toContain(key);
});

it('reuses Todoist command identity after a lost acknowledgement and records a single created task', async () => {
  const account = client();
  const key = 'fixture-todoist-token';
  const ids: string[] = [];
  const completed = new Map<string, string>();
  vi.spyOn(axios, 'request').mockImplementation(async config => {
    expect(config.headers?.Authorization).toBe(`Bearer ${key}`);
    if (config.url === 'https://api.todoist.com/api/v1/projects') {
      return upstream({ results: [{ id: projectId, name: 'Inbox' }], next_cursor: null });
    }
    expect(config.url).toBe('https://api.todoist.com/api/v1/sync');
    const [command] = JSON.parse(new URLSearchParams(config.data as string).get('commands')!);
    expect(command).toMatchObject({ type: 'item_add', args: { content: 'Build failed', project_id: projectId } });
    ids.push(command.uuid);
    if (!completed.has(command.uuid)) {
      completed.set(command.uuid, 'fixture-task');
      return upstream({ message: 'lost acknowledgement fixture' }, 500);
    }
    return upstream({ sync_status: { [command.uuid]: 'ok' }, temp_id_mapping: { [command.temp_id]: completed.get(command.uuid) } });
  });
  expect((await account.request('/api/apps/todoist/connect', 'POST', { authData: { apiKey: key } })).status).toBe(200);
  expect(await account.request('/api/apps/todoist/destinations').then(response => response.json())).toEqual({
    success: true, destinations: [{ id: projectId, label: 'Inbox' }], nextCursor: null,
  });
  await harness.startWorker();
  const receipt = await startWebhookRun(account, 'todoist', 'Create Task', { projectId, content: '{{trigger.subject}}' });
  await expect.poll(async () => (await account.request(`/api/history/${receipt.executionId}`).then(response => response.json())).execution?.status, { timeout: 12000 }).toBe('succeeded');
  const run = (await account.request(`/api/history/${receipt.executionId}`).then(response => response.json())).execution;
  expect(ids).toHaveLength(2);
  expect(ids[0]).toBe(ids[1]);
  expect(completed.size).toBe(1);
  expect(run.actionData).toMatchObject({ id: 'fixture-task', content: 'Build failed' });
  expect((await account.request('/api/apps/todoist/disconnect', 'POST')).status).toBe(200);
  expect((await account.request('/api/apps/todoist/destinations')).status).toBe(409);
});

it('refuses fabricated credentials and preserves a working connection when a replacement is rejected', async () => {
  const account = client();
  const key = 'fixture-existing-key';
  const request = vi.spyOn(axios, 'request').mockImplementation(async config => {
    if (config.headers?.Authorization === key) return upstream({ data: { teams: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } } } });
    return upstream({ errors: [{ message: 'private-credential-fixture', extensions: { code: 'AUTHENTICATION_ERROR' } }] });
  });
  expect((await account.request('/api/apps/linear/connect', 'POST', { authData: { apiKey: 'ws_token_legacy' } })).status).toBe(400);
  expect(request).not.toHaveBeenCalled();
  expect((await account.request('/api/apps/linear/connect', 'POST', { authData: { apiKey: key } })).status).toBe(200);
  const refused = await account.request('/api/apps/linear/connect', 'POST', { authData: { apiKey: 'rejected-fixture' } });
  expect(refused.status).toBe(422);
  expect(await refused.text()).not.toContain('private-credential-fixture');
  expect((await Integration.findOne({ userId: account.userId, appId: 'linear' }).orFail()).getAuthData()).toEqual({ apiKey: key });
});

it('records a provider-level rejection as terminal even when HTTP succeeded', async () => {
  const account = client();
  let mutations = 0;
  vi.spyOn(axios, 'request').mockImplementation(async config => {
    if ((config.data as LinearRequest).query.includes('WorkSyncTeams')) {
      return upstream({ data: { teams: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } } } });
    }
    mutations++;
    return upstream({ errors: [{ message: 'private upstream error fixture', extensions: { code: 'BAD_USER_INPUT' } }] });
  });
  expect((await account.request('/api/apps/linear/connect', 'POST', { authData: { apiKey: 'fixture' } })).status).toBe(200);
  await harness.startWorker();
  const receipt = await startWebhookRun(account, 'linear', 'create_issue', { teamId, title: 'Issue' });
  await expect.poll(async () => (await account.request(`/api/history/${receipt.executionId}`).then(response => response.json())).execution?.status, { timeout: 5000 }).toBe('failed');
  const run = (await account.request(`/api/history/${receipt.executionId}`).then(response => response.json())).execution;
  expect(run.attempts).toHaveLength(1);
  expect(mutations).toBe(1);
  expect(JSON.stringify(run)).not.toContain('private upstream error fixture');
});
