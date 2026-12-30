import { z } from 'zod';
import { getApiKey } from './credentials';
import { fromHttpStatus, IntegrationError, invalidConfig, invalidProviderResponse } from './errors';
import { safeRequest } from './http';

const APP = 'linear';
const TEAM_QUERY = `query WorkSyncTeams($cursor: String, $limit: Int!) {
  teams(first: $limit, after: $cursor) {
    nodes { id name }
    pageInfo { hasNextPage endCursor }
  }
}`;
const ISSUE_MUTATION = `mutation WorkSyncCreateIssue($input: IssueCreateInput!) {
  issueCreate(input: $input) { success issue { id identifier url } }
}`;

const envelope = z.object({
  data: z.unknown().optional(),
  errors: z.array(z.object({ extensions: z.object({ code: z.string().optional() }).optional() })).optional(),
});
const teamPage = z.object({ teams: z.object({
  nodes: z.array(z.object({ id: z.string().min(1), name: z.string().min(1) })),
  pageInfo: z.object({ hasNextPage: z.boolean(), endCursor: z.string().nullish() }),
}) });
const issueResult = z.object({ issueCreate: z.object({
  success: z.boolean(),
  issue: z.object({ id: z.string().min(1), identifier: z.string().min(1), url: z.url().optional() }).nullish(),
}) });

async function graphql<T>(key: string, query: string, variables: Record<string, unknown>, schema: z.ZodType<T>): Promise<T> {
  const response = await safeRequest(APP, {
    url: 'https://api.linear.app/graphql', method: 'POST',
    headers: { Authorization: key, 'Content-Type': 'application/json' },
    data: { query, variables },
  });
  const payload = envelope.safeParse(response.data);
  if (!payload.success) throw invalidProviderResponse(APP);
  const codes = payload.data.errors?.map(error => error.extensions?.code) ?? [];
  if (codes.includes('RATELIMITED')) throw fromHttpStatus(APP, 429, response.headers['retry-after']);
  if (codes.some(code => code === 'AUTHENTICATION_ERROR' || code === 'FORBIDDEN')) throw fromHttpStatus(APP, 403);
  if (codes.length) {
    throw new IntegrationError(APP, 'REQUEST_REJECTED', 'Linear rejected the request. Check team access and issue fields.');
  }
  const result = schema.safeParse(payload.data.data);
  if (!result.success) throw invalidProviderResponse(APP);
  return result.data;
}

export async function listLinearTeams(key: string, cursor?: string, limit = 50) {
  const { teams } = await graphql(key, TEAM_QUERY, { cursor, limit }, teamPage);
  if (teams.pageInfo.hasNextPage && !teams.pageInfo.endCursor) throw invalidProviderResponse(APP);
  return {
    destinations: teams.nodes.map(team => ({ id: team.id, label: team.name })),
    nextCursor: teams.pageInfo.hasNextPage ? teams.pageInfo.endCursor ?? null : null,
  };
}

export async function createLinearIssue(userId: string, params: Record<string, unknown>) {
  const input = z.object({
    teamId: z.string().trim().min(1),
    title: z.string().trim().min(1),
    description: z.string().trim().optional(),
  }).safeParse(params);
  if (!input.success) throw invalidConfig(APP, 'A Linear team and issue title are required');
  const { issueCreate } = await graphql(await getApiKey(userId, APP), ISSUE_MUTATION, { input: input.data }, issueResult);
  if (!issueCreate.success) throw new IntegrationError(APP, 'REQUEST_REJECTED', 'Linear rejected issue creation');
  if (!issueCreate.issue) throw invalidProviderResponse(APP);
  return { message: 'Linear issue created', data: issueCreate.issue };
}
