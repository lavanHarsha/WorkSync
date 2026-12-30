import { randomUUID } from 'node:crypto';
import { v5 as uuidV5 } from 'uuid';
import { z } from 'zod';
import { getApiKey } from './credentials';
import { fromHttpStatus, IntegrationError, invalidConfig, invalidProviderResponse } from './errors';
import { safeRequest } from './http';

const APP = 'todoist';
const BASE = 'https://api.todoist.com/api/v1';
const projects = z.object({
  results: z.array(z.object({ id: z.string().min(1), name: z.string().min(1), role: z.string().nullish() })),
  next_cursor: z.string().nullish(),
});
const syncResult = z.object({
  sync_status: z.record(z.string(), z.unknown()),
  temp_id_mapping: z.record(z.string(), z.string()).optional(),
});
const syncError = z.object({ http_code: z.number().int(), retry_after: z.number().optional() });

export async function listTodoistProjects(key: string, cursor?: string, limit = 50) {
  const response = await safeRequest(APP, {
    url: `${BASE}/projects`, method: 'GET', params: { cursor, limit },
    headers: { Authorization: `Bearer ${key}` },
  });
  const data = projects.safeParse(response.data);
  if (!data.success) throw invalidProviderResponse(APP);
  return {
    destinations: data.data.results.filter(project => project.role !== 'READ_ONLY').map(project => ({ id: project.id, label: project.name })),
    nextCursor: data.data.next_cursor || null,
  };
}

export async function createTodoistTask(userId: string, params: Record<string, unknown>, runId?: string) {
  const input = z.object({
    content: z.string().trim().min(1),
    description: z.string().trim().optional(),
    projectId: z.string().trim().optional(),
  }).safeParse(params);
  if (!input.success) throw invalidConfig(APP, 'Todoist task content is required');
  const { content, description, projectId } = input.data;
  const identity = runId ?? randomUUID();
  const uuid = uuidV5(`worksync:todoist:command:${identity}`, uuidV5.URL);
  const tempId = uuidV5(`worksync:todoist:task:${identity}`, uuidV5.URL);
  const commands = [{
    type: 'item_add', uuid, temp_id: tempId,
    args: { content, description, ...(projectId ? { project_id: projectId } : {}) },
  }];
  const form = new URLSearchParams({ commands: JSON.stringify(commands) });
  const response = await safeRequest(APP, {
    url: `${BASE}/sync`, method: 'POST',
    headers: { Authorization: `Bearer ${await getApiKey(userId, APP)}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    data: form.toString(),
  });
  const body = syncResult.safeParse(response.data);
  if (!body.success) throw invalidProviderResponse(APP);
  const status = body.data.sync_status[uuid];
  if (status !== 'ok') {
    const failure = syncError.safeParse(status);
    if (failure.success && failure.data.http_code >= 400) {
      throw fromHttpStatus(APP, failure.data.http_code, failure.data.retry_after ?? response.headers['retry-after']);
    }
    if (status === undefined) throw invalidProviderResponse(APP);
    throw new IntegrationError(APP, 'REQUEST_REJECTED', 'Todoist rejected the task. Check the project and task fields.');
  }
  const id = body.data.temp_id_mapping?.[tempId];
  if (!id) throw invalidProviderResponse(APP);
  return { message: 'Todoist task created', data: { id, content, url: `https://app.todoist.com/app/task/${encodeURIComponent(id)}` } };
}
