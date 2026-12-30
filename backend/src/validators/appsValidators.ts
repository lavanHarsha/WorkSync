import { z } from 'zod';

const appIdParams = z.object({ appId: z.string().regex(/^[a-z_]{2,40}$/, 'Invalid app id') });

export const connectAppSchema = {
  params: appIdParams,
  body: z.object({
    authData: z.record(z.string(), z.any()).optional(),
  }).default({}),
};

export const disconnectAppSchema = {
  params: appIdParams,
};

export const appDestinationsSchema = {
  params: appIdParams,
  query: z.object({ cursor: z.string().min(1).max(2048).optional() }),
};

export const oauthStartSchema = {
  params: appIdParams,
  query: z.object({ mode: z.string().optional(), return_to: z.string().optional() }),
};

export const oauthCallbackSchema = {
  params: appIdParams,
  query: z.object({ code: z.string().optional(), state: z.string().optional(), error: z.string().optional() }),
};
