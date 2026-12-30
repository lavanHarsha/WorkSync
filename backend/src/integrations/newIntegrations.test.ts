import axios, { AxiosRequestConfig } from 'axios';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { APP_CATALOG } from '../controllers/appsController';
import type { IWorkflow } from '../models/Workflow';
import { pollAirtable } from './airtable';
import { getApiKey, getCredentials } from './credentials';
import { IntegrationError, notConnected } from './errors';
import { executeIntegrationAction, hasIntegrationAction } from './index';

vi.mock('./credentials', async importOriginal => ({
  ...await importOriginal<typeof import('./credentials')>(),
  getApiKey: vi.fn(),
  getCredentials: vi.fn(),
}));

const oauth = vi.hoisted(() => ({ gmail: vi.fn(), sheets: vi.fn(), issue: vi.fn(), database: vi.fn(), page: vi.fn() }));
vi.mock('googleapis', () => ({ google: {
  gmail: () => ({ users: { messages: { send: oauth.gmail } } }),
  sheets: () => ({ spreadsheets: { values: { append: oauth.sheets } } }),
} }));
vi.mock('./google', () => ({ googleClientForRefreshToken: () => ({}) }));
vi.mock('@octokit/rest', () => ({ Octokit: class { rest = { issues: { create: oauth.issue } }; } }));
vi.mock('@notionhq/client', () => ({ Client: class {
  databases = { retrieve: oauth.database };
  pages = { create: oauth.page };
} }));

const owner = '64e8b3f2c9a1d4e7f8b9c0d1';
const providerResult = (data: unknown, status = 200) => ({ status, headers: {}, data });

beforeEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.mocked(getApiKey).mockReset().mockResolvedValue('fixture-key');
  vi.mocked(getCredentials).mockReset().mockResolvedValue({
    accessToken: 'fixture-key', refreshToken: 'fixture-refresh',
    accountSid: `AC${'a'.repeat(32)}`, authToken: 'fixture-secret', fromNumber: '+15550102030',
    botToken: '12345:fixture_bot_secret', chatId: '@fixture',
  });
});

describe('Live action dispatch', () => {
  it.each(APP_CATALOG.flatMap(app => app.actions.map(action => [app.id, action.id])))('registers %s / %s from the app catalog', (app, action) => {
    expect(hasIntegrationAction(app, action)).toBe(true);
  });

  it.each([
    ['openai', 'generate_text', { prompt: 'Fixture' }, 'https://api.openai.com/v1/chat/completions', { choices: [{ message: { content: 'generated' } }] }, { generatedText: 'generated' }],
    ['openai', 'summarize', { text: 'Fixture' }, 'https://api.openai.com/v1/chat/completions', { choices: [{ message: { content: 'summary' } }] }, { generatedText: 'summary' }],
    ['openai', 'analyze_sentiment', { text: 'Fixture' }, 'https://api.openai.com/v1/chat/completions', { choices: [{ message: { content: '{"sentiment":"neutral","score":0.5,"reason":"Fixture"}' } }] }, { sentiment: 'neutral' }],
    ['telegram', 'send_message', { message: 'Fixture' }, 'https://api.telegram.org/bot12345:fixture_bot_secret/sendMessage', { ok: true, result: { message_id: 123 } }, { messageId: 123 }],
    ['airtable', 'create_record', { baseId: 'appDemo', tableName: 'New records', fields: { Name: 'Fixture' } }, 'https://api.airtable.com/v0/appDemo/New%20records', { id: 'recFixture' }, { id: 'recFixture' }],
    ['twilio', 'send_sms', { to: '+15550102031', message: 'Fixture' }, `https://api.twilio.com/2010-04-01/Accounts/AC${'a'.repeat(32)}/Messages.json`, { sid: 'SMfixture', status: 'queued' }, { sid: 'SMfixture', status: 'queued' }],
    ['stripe', 'create_customer', { name: 'Fixture' }, 'https://api.stripe.com/v1/customers', { id: 'cus_fixture', livemode: false }, { id: 'cus_fixture', livemode: false }],
    ['webhook', 'send_request', { url: 'https://receiver.example/hook', body: { fixture: true } }, 'https://receiver.example/hook', 'ok', { statusCode: 200 }],
  ] as const)('dispatches %s / %s through its provider transport', async (app, action, params, url, body, expected) => {
    const request = vi.spyOn(axios, 'request').mockResolvedValueOnce(providerResult(body));
    await expect(executeIntegrationAction(app, action, owner, params, 'fixture-run')).resolves.toMatchObject({ data: expected });
    expect(request).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ url, method: 'POST', maxRedirects: 0 }));
    if (app === 'stripe') {
      expect(request.mock.calls[0][0]?.headers).toMatchObject({ 'Idempotency-Key': 'worksync-fixture-run' });
    }
  });

  it.each([
    ['slack', 'https://hooks.slack.com/services/fixture/test/key', 'ok'],
    ['discord', 'https://discord.com/api/webhooks/123/fixture', ''],
    ['teams', 'https://demo.webhook.office.com/webhookb2/fixture', '1'],
  ])('dispatches %s only to its connected webhook', async (app, url, body) => {
    vi.mocked(getCredentials).mockResolvedValueOnce({ webhookUrl: url });
    const request = vi.spyOn(axios, 'request').mockResolvedValueOnce(providerResult(body, app === 'discord' ? 204 : 200));
    await expect(executeIntegrationAction(app, 'send_message', owner, { message: 'Fixture' })).resolves.toHaveProperty('message');
    expect(request).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ url, method: 'POST' }));
  });

  it('passes Gmail and Sheets requests to their SDKs with the expected payloads', async () => {
    oauth.gmail.mockResolvedValueOnce({ data: { id: 'mail-fixture' } });
    oauth.sheets.mockResolvedValueOnce({ data: { updates: { updatedRows: 1 } } });
    await expect(executeIntegrationAction('gmail', 'send_email', owner, { recipient: 'fixture@example.test', subject: 'Fixture', message: 'Hello' })).resolves.toMatchObject({ data: { messageId: 'mail-fixture' } });
    expect(Buffer.from(oauth.gmail.mock.calls[0][0].requestBody.raw, 'base64url').toString()).toContain('To: fixture@example.test');
    await expect(executeIntegrationAction('google_sheets', 'add_row', owner, { spreadsheetId: 'fixture', sheetName: 'Example', values: ['Hello'] })).resolves.toMatchObject({ data: { rowsAdded: 1 } });
    expect(oauth.sheets).toHaveBeenCalledWith(expect.objectContaining({ valueInputOption: 'RAW', requestBody: { values: [['Hello']] } }), { retry: false });
  });

  it('passes GitHub and Notion requests to their SDKs with the selected resources', async () => {
    oauth.issue.mockResolvedValueOnce({ data: { number: 12, html_url: 'https://github.com/example/repo/issues/12' } });
    oauth.database.mockResolvedValueOnce({ properties: { Name: { type: 'title' } } });
    oauth.page.mockResolvedValueOnce({ id: 'page-fixture' });
    await expect(executeIntegrationAction('github', 'create_issue', owner, { repo: 'example/repo', title: 'Fixture' })).resolves.toMatchObject({ data: { number: 12 } });
    expect(oauth.issue).toHaveBeenCalledWith(expect.objectContaining({ owner: 'example', repo: 'repo', title: 'Fixture' }));
    await expect(executeIntegrationAction('notion', 'create_page', owner, { databaseId: 'fixture', title: 'Fixture' })).resolves.toMatchObject({ data: { pageId: 'page-fixture' } });
    expect(oauth.page).toHaveBeenCalledWith(expect.objectContaining({ properties: { Name: { title: [{ text: { content: 'Fixture' } }] } } }));
  });

  it.each([
    ['openai', 'generate_text', { prompt: 'Fixture' }],
    ['telegram', 'send_message', { message: 'Fixture' }],
    ['airtable', 'create_record', { baseId: 'appDemo', fields: { Name: 'Fixture' } }],
    ['twilio', 'send_sms', { to: '+15550102031', message: 'Fixture' }],
    ['stripe', 'create_customer', { name: 'Fixture' }],
  ] as const)('fails a live %s action when disconnected', async (app, action, params) => {
    vi.mocked(getApiKey).mockRejectedValueOnce(notConnected(app));
    vi.mocked(getCredentials).mockRejectedValueOnce(notConnected(app));
    const request = vi.spyOn(axios, 'request');
    await expect(executeIntegrationAction(app, action, owner, params)).rejects.toMatchObject({ app, code: 'NOT_CONNECTED' });
    expect(request).not.toHaveBeenCalled();
  });

  it('never exposes provider error bodies and retains retry metadata', async () => {
    vi.spyOn(axios, 'request').mockImplementationOnce(async (_config: AxiosRequestConfig) => ({
      status: 429, data: { message: 'private body fixture' }, headers: { 'retry-after': '3' },
    }));
    const run = executeIntegrationAction('twilio', 'send_sms', owner, { to: '+15550102031', message: 'Fixture' });
    await expect(run).rejects.toBeInstanceOf(IntegrationError);
    await expect(run).rejects.toMatchObject({ message: 'twilio rate limit hit', retryAfterMs: 3000 });
  });

  it('paginates Airtable records before advancing the cursor and retains IDs tied at the cursor', async () => {
    const time = '2026-01-02T10:00:00.000Z';
    const prior = '2026-01-01T10:00:00.000Z';
    const record = (id: string, createdTime: string) => ({ id, createdTime, fields: { Name: id } });
    const transport = vi.spyOn(axios, 'request')
      .mockResolvedValueOnce(providerResult({ records: [record('later', time)], offset: 'more' }))
      .mockResolvedValueOnce(providerResult({ records: [record('earlier', prior)] }))
      .mockResolvedValueOnce(providerResult({ records: [record('later', time), record('same-time', time)] }));
    const workflow = { userId: owner, trigger: { parameters: { baseId: 'appDemo', tableName: 'Records' } } } as unknown as IWorkflow;
    const first = await pollAirtable(workflow, { cursor: '2025-12-31T10:00:00.000Z' });
    const next = await pollAirtable(workflow, first.state);
    expect(first.events.map(event => event.key)).toEqual(['earlier', 'later']);
    expect(first.state).toEqual({ cursor: time, seenIds: ['later'] });
    expect(next.events.map(event => event.key)).toEqual(['same-time']);
    expect(transport.mock.calls[1][0]?.params).toMatchObject({ offset: 'more' });
  });
});
