import { z } from 'zod';
import type { RequestSchemas } from '../middleware/validate';
import { RUN_STATES } from '../types';
import { appDestinationsSchema, connectAppSchema, disconnectAppSchema, oauthCallbackSchema, oauthStartSchema } from '../validators/appsValidators';
import { changePasswordSchema, loginSchema, registerSchema, updatePreferencesSchema, updateProfileSchema } from '../validators/authValidators';
import { getExecutionByIdSchema, getExecutionsSchema } from '../validators/executionValidators';
import { createWorkflowSchema, getWorkflowsSchema, idParams, testWorkflowSchema, updateWorkflowSchema, webhookSchema } from '../validators/workflowValidators';

const success = z.object({ success: z.literal(true), message: z.string().optional() });
const apiError = z.object({ success: z.literal(false), message: z.string() }).loose();
const jsonObject = z.record(z.string(), z.unknown());
const time = z.iso.datetime();
const user = z.object({ id: z.string(), name: z.string(), email: z.string(), demoExpiresAt: time.optional() }).loose();
const session = success.extend({ token: z.string(), user });
const runStatus = z.enum([...RUN_STATES, 'success']);
const step = z.object({
  step: z.enum(['trigger', 'condition', 'action']), title: z.string(), message: z.string(), timestamp: time,
  status: z.enum(['success', 'failed', 'skipped']), durationMs: z.number().nonnegative().optional(),
  diff: z.object({
    changes: z.array(z.object({ path: z.string(), before: z.unknown().optional(), after: z.unknown().optional() })),
    truncated: z.boolean(),
  }).optional(),
  data: z.unknown().optional(),
});
const execution = z.object({
  _id: z.string(), status: runStatus, startedAt: time, completedAt: time.optional(), duration: z.number().optional(),
  mode: z.enum(['live', 'simulation', 'demo-fixture']).optional(), logs: z.array(step),
  attempts: z.array(z.object({
    number: z.number().int(), status: z.enum(['running', 'succeeded', 'failed', 'skipped']), startedAt: time, completedAt: time.optional(),
    duration: z.number().optional(), retryDelayMs: z.number().int().optional(), statusCode: z.number().int().optional(),
    error: z.string().optional(), errorCode: z.string().optional(), logs: z.array(step).optional(),
  })).optional(),
}).loose();
const accepted = success.extend({ jobs: z.array(z.object({ jobId: z.string(), executionId: z.string() })) });
const health = z.object({ status: z.enum(['ok', 'degraded']), database: z.string(), redis: z.string(), timestamp: time }).loose();
const workflow = success.extend({ workflow: jsonObject });
const history = success.extend({ executions: z.array(execution) }).loose();
const detail = success.extend({ execution, jobStatus: jsonObject.nullable().optional() });

const json = (schema: z.ZodType, io: 'input' | 'output' = 'output') => {
  const { $schema: _dialect, ...result } = z.toJSONSchema(schema, { io, unrepresentable: 'any' });
  return result;
};
const response = (description: string, schema?: z.ZodType) => ({
  description,
  ...(schema ? { content: { 'application/json': { schema: json(schema) } } } : {}),
});

type Parameter = { name: string; in: 'path' | 'query' | 'header'; required: boolean; schema: unknown; description?: string };
function requestParameters(name: 'path' | 'query', schema?: z.ZodType): Parameter[] {
  if (!schema) return [];
  const shape = json(schema) as { properties?: Record<string, unknown>; required?: string[] };
  return Object.entries(shape.properties ?? {}).map(([key, property]) => ({
    name: key, in: name, required: name === 'path' || shape.required?.includes(key) === true, schema: property,
  }));
}

interface RouteOptions {
  request?: RequestSchemas;
  output?: z.ZodType;
  code?: number;
  authentication?: 'public' | 'webhook' | 'refresh';
  errors?: Record<number, string>;
  extraParameters?: Parameter[];
  description?: string;
}

const paths: Record<string, Record<string, unknown>> = {};
function route(method: string, path: string, summary: string, options: RouteOptions = {}) {
  const { request, output = success, code = 200, authentication, errors, extraParameters, description } = options;
  const parameters = [...requestParameters('path', request?.params), ...requestParameters('query', request?.query), ...(extraParameters ?? [])];
  const body = request?.body;
  const security = authentication === 'public' ? [] : authentication === 'refresh' ? [{ refreshCookie: [] }]
    : authentication === 'webhook' ? [{ webhookSignature: [] }, { webhookSecret: [] }, { legacyWebhookSecret: [] }] : [{ bearerAuth: [] }];
  const responses = {
    [code]: response(code === 302 ? 'Redirect' : code === 202 ? 'Execution accepted' : 'Success', code === 302 ? undefined : output),
    ...(request ? { 400: response('Invalid request', apiError) } : {}),
    ...(security.length ? { 401: response('Authentication required or invalid', apiError) } : {}),
    ...Object.fromEntries(Object.entries(errors ?? {}).map(([status, explanation]) => [status,
      response(explanation, status === '302' ? undefined : status === '503' && path === '/health' ? health : apiError),
    ])),
  };
  (paths[path] ??= {})[method] = {
    tags: [path.split('/')[1]], summary, description, security, responses,
    ...(parameters.length ? { parameters } : {}),
    ...(body ? { requestBody: { required: !body.safeParse(undefined).success, content: { 'application/json': { schema: json(body, 'input') } } } } : {}),
  };
}

route('get', '/health', 'Check dependency readiness', { authentication: 'public', output: health, errors: { 503: 'A dependency is unavailable' } });
route('post', '/auth/register', 'Create an account', { request: registerSchema, output: session, code: 201, authentication: 'public', errors: { 429: 'Rate limited' } });
route('post', '/auth/login', 'Start a regular session', { request: loginSchema, output: session, authentication: 'public', errors: { 401: 'Invalid credentials', 429: 'Rate limited' } });
route('post', '/auth/demo', 'Start an expiring sandbox workspace', { output: session, authentication: 'public', errors: { 403: 'Demo disabled', 429: 'Rate limited' } });
route('post', '/auth/refresh', 'Rotate the refresh cookie', { authentication: 'refresh', output: success.extend({ token: z.string() }) });
route('post', '/auth/logout', 'End the current session', { authentication: 'public' });
route('get', '/auth/me', 'Get the current account', { output: success.extend({ user }) });
route('put', '/auth/profile', 'Update the account profile', { request: updateProfileSchema });
route('put', '/auth/password', 'Change the account password', { request: changePasswordSchema, errors: { 403: 'Regular account required' } });
route('put', '/auth/preferences', 'Update account preferences', { request: updatePreferencesSchema });
route('get', '/workflows', 'List workflows', { request: getWorkflowsSchema, output: success.extend({ workflows: z.array(jsonObject) }) });
route('post', '/workflows', 'Create a workflow', { request: createWorkflowSchema, output: workflow, code: 201 });
route('get', '/workflows/{id}', 'Get a workflow', { request: idParams, output: workflow, errors: { 404: 'Workflow not found' } });
route('put', '/workflows/{id}', 'Update a workflow', { request: updateWorkflowSchema, output: workflow, errors: { 404: 'Workflow not found' } });
route('delete', '/workflows/{id}', 'Delete a workflow and archive its history', { request: idParams, errors: { 404: 'Workflow not found' } });
route('patch', '/workflows/{id}/toggle', 'Toggle workflow activation', { request: idParams });
route('post', '/workflows/{id}/duplicate', 'Duplicate a workflow', { request: idParams, output: workflow, code: 201 });
route('post', '/workflows/{id}/test', 'Simulate a workflow', { request: testWorkflowSchema, output: success.extend({ execution }) });
route('post', '/workflows/{id}/poll', 'Poll an active connector', { request: idParams, errors: { 403: 'Regular account required' } });
route('get', '/workflows/{id}/history', 'List workflow runs', { request: idParams, output: history });
route('post', '/workflows/webhook/{webhookId}', 'Accept an authenticated webhook', {
  request: webhookSchema, code: 202, output: accepted, authentication: 'webhook',
  description: 'Sign the exact request bytes. Reuse the same idempotency key and body to retrieve the original run ID.',
  extraParameters: [{ name: 'Idempotency-Key', in: 'header', required: false, schema: { type: 'string', minLength: 1, maxLength: 128 } }],
  errors: { 404: 'Active webhook not found', 409: 'Key previously used with different bytes', 429: 'Rate limited' },
});
route('get', '/history', 'List visible executions', { request: getExecutionsSchema, output: history });
route('get', '/history/{id}', 'Inspect a run and its attempts', { request: getExecutionByIdSchema, output: detail, errors: { 404: 'Execution not found' } });
route('get', '/history/{id}/status', 'Read the run state', { request: getExecutionByIdSchema, output: success.extend({ status: runStatus, executionId: z.string() }).loose() });
route('delete', '/history', 'Archive execution history', {});
route('get', '/analytics/stats', 'Get dashboard statistics', { output: success.extend({ stats: jsonObject }).loose() });
route('get', '/apps', 'List connector capabilities', { output: success.extend({ apps: z.array(jsonObject) }).loose() });
route('get', '/apps/{appId}/destinations', 'List authorized Linear teams or Todoist projects', {
  request: appDestinationsSchema,
  output: success.extend({ destinations: z.array(z.object({ id: z.string(), label: z.string() })), nextCursor: z.string().nullable() }),
  errors: { 403: 'Regular account required', 404: 'Connector has no destination picker', 409: 'Connector is disconnected', 422: 'Provider rejected the request', 429: 'Provider rate limited the request', 502: 'Provider unavailable' },
});
route('post', '/apps/{appId}/connect', 'Connect a credential-based app', { request: connectAppSchema, errors: { 403: 'Regular account required' } });
route('post', '/apps/{appId}/disconnect', 'Disconnect an app', { request: disconnectAppSchema, errors: { 403: 'Regular account required' } });
route('get', '/apps/{appId}/oauth/start', 'Start provider OAuth', { request: oauthStartSchema, output: success.extend({ url: z.string() }), errors: { 302: 'Redirect to the provider', 403: 'Regular account required' } });
route('get', '/apps/{appId}/oauth/callback', 'Complete provider OAuth', { request: oauthCallbackSchema, code: 302, authentication: 'public' });

export const openApi = {
  openapi: '3.1.0',
  info: { title: 'WorkSync API', version: '1.0.0', description: 'Workflow management, authenticated webhook ingestion, and execution traces.' },
  servers: [{ url: '/api' }], paths,
  components: { securitySchemes: {
    bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
    refreshCookie: { type: 'apiKey', in: 'cookie', name: 'worksync_refresh' },
    webhookSignature: { type: 'apiKey', in: 'header', name: 'X-WorkSync-Signature' },
    webhookSecret: { type: 'apiKey', in: 'header', name: 'X-WorkSync-Secret' },
    legacyWebhookSecret: { type: 'apiKey', in: 'query', name: 'secret', description: 'Legacy authentication. Use a header for new senders.' },
  } },
};
