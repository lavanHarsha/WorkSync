import { z } from 'zod';
import type { IWorkflow } from '../models/Workflow';
import { getApiKey } from './credentials';
import { invalidConfig, invalidProviderResponse } from './errors';
import { safeRequest } from './http';
import type { PollResult } from './triggers';

export interface AirtableParams {
  baseId?: string;
  tableName?: string;
  fields?: Record<string, unknown>;
  [key: string]: unknown;
}

const tableUrl = (baseId: string, tableName: string) =>
  'https://api.airtable.com/v0/' + encodeURIComponent(baseId) + '/' + encodeURIComponent(tableName);

export async function createAirtableRecord(userId: string, params: AirtableParams) {
  const { baseId = '', tableName = 'Table 1', fields, ...legacyFields } = params;
  if (!baseId.trim() || !tableName.trim()) throw invalidConfig('airtable', 'Airtable base and table are required');
  const values = fields ?? legacyFields;
  if (typeof values !== 'object' || Array.isArray(values) || Object.keys(values).length === 0) {
    throw invalidConfig('airtable', 'Provide at least one Airtable field');
  }
  const response = await safeRequest('airtable', {
    url: tableUrl(baseId.trim(), tableName.trim()), method: 'POST', data: { fields: values },
    headers: { Authorization: 'Bearer ' + await getApiKey(userId, 'airtable'), 'Content-Type': 'application/json' },
  });
  const { id, createdTime } = response.data ?? {};
  if (typeof id !== 'string' || !id) throw invalidProviderResponse('airtable');
  return { message: 'Airtable record created', data: { id, createdTime, baseId, tableName } };
}

const pageSchema = z.object({
  records: z.array(z.object({ id: z.string(), fields: z.record(z.string(), z.unknown()), createdTime: z.iso.datetime() })),
  offset: z.string().optional(),
});

export async function pollAirtable(workflow: IWorkflow, state: Record<string, unknown>): Promise<PollResult> {
  const { baseId = '', tableName = 'Table 1' } = workflow.trigger.parameters || {};
  if (typeof baseId !== 'string' || !baseId.trim() || typeof tableName !== 'string' || !tableName.trim()) {
    throw invalidConfig('airtable', 'Trigger requires an Airtable base and table');
  }
  const key = await getApiKey(workflow.userId.toString(), 'airtable');
  if (typeof state.cursor !== 'string') return { events: [], state: { cursor: new Date().toISOString(), seenIds: [] } };
  const cursor = new Date(state.cursor).toISOString();
  const seen = new Set(Array.isArray(state.seenIds) ? state.seenIds : []);
  const records: z.infer<typeof pageSchema>['records'] = [];
  const offsets = new Set<string>();
  let offset: string | undefined;
  do {
    const response = await safeRequest('airtable', {
      url: tableUrl(baseId.trim(), tableName.trim()), method: 'GET',
      headers: { Authorization: 'Bearer ' + key },
      params: { filterByFormula: 'CREATED_TIME() >= DATETIME_PARSE("' + cursor + '")', pageSize: 100, offset },
    });
    const page = pageSchema.safeParse(response.data);
    if (!page.success) throw invalidProviderResponse('airtable');
    for (const record of page.data.records) {
      const createdTime = new Date(record.createdTime).toISOString();
      if (createdTime >= cursor && !seen.has(record.id)) records.push({ ...record, createdTime });
    }
    offset = page.data.offset;
    if (offset) {
      if (offsets.has(offset)) throw invalidProviderResponse('airtable');
      offsets.add(offset);
    }
  } while (offset);

  const batch = records.sort((a, b) => a.createdTime.localeCompare(b.createdTime) || a.id.localeCompare(b.id)).slice(0, 20);
  const next = batch[batch.length - 1]?.createdTime ?? cursor;
  return {
    events: batch.map(record => ({ key: record.id, data: {
      recordId: record.id, fields: record.fields, createdTime: record.createdTime, baseId, tableName,
    } })),
    state: { cursor: next, seenIds: [
      ...(next === cursor ? seen : []),
      ...batch.filter(record => record.createdTime === next).map(record => record.id),
    ] },
  };
}
