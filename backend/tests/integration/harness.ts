import { once } from 'node:events';
import type { Server } from 'node:http';
import axios from 'axios';
import { QueueEvents } from 'bullmq';
import jwt from 'jsonwebtoken';
import mongoose, { Types } from 'mongoose';
import { afterAll, beforeAll, expect, vi } from 'vitest';
import app from '../../src/server';
import { Execution } from '../../src/models/Execution';
import { Workflow } from '../../src/models/Workflow';
import { closeExecutionQueue, createRedisConnection, EXECUTION_QUEUE_NAME, EXECUTION_QUEUE_PREFIX, getExecutionQueue } from '../../src/queues/executionQueue';
import { createExecutionWorker } from '../../src/workers/executionWorker';
import { hmacSha256Hex } from '../../src/utils/crypto';
import type { TriggerApp } from '../../src/types';

export function integrationHarness() {
  let server: Server | undefined;
  let worker: ReturnType<typeof createExecutionWorker> | undefined;
  let events: QueueEvents | undefined;
  let eventsConnection: ReturnType<typeof createRedisConnection> | undefined;
  let origin: string;

  beforeAll(async () => {
    await mongoose.connect(process.env.MONGODB_URI!, { serverSelectionTimeoutMS: 3500 });
    await Promise.all([Execution.init(), Workflow.init()]);
    await getExecutionQueue().waitUntilReady();
    eventsConnection = createRedisConnection('test-events', true);
    events = new QueueEvents(EXECUTION_QUEUE_NAME, { connection: eventsConnection, prefix: EXECUTION_QUEUE_PREFIX });
    await events.waitUntilReady();
    server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Test server has no TCP address');
    origin = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    try {
      if (server) await new Promise<void>((resolve, reject) => server!.close(error => error ? reject(error) : resolve()));
      await worker?.close();
      await events?.close();
      if (events) await getExecutionQueue().obliterate({ force: true });
      if (mongoose.connection.readyState === 1) await mongoose.connection.dropDatabase();
    } finally {
      eventsConnection?.disconnect();
      await closeExecutionQueue();
      await mongoose.disconnect();
    }
  });

  return {
    async startWorker() {
      worker ??= createExecutionWorker();
      await worker.waitUntilReady();
    },
    get events() { return events!; },
    get queue() { return getExecutionQueue(); },
    request(path: string, options?: RequestInit) { return fetch(`${origin}${path}`, options); },
  };
}

export function authHeaders(userId = new Types.ObjectId()) {
  return { Authorization: `Bearer ${jwt.sign({ id: userId.toHexString() }, process.env.JWT_SECRET!)}` };
}

export function workflowFixture(app: TriggerApp = 'webhook') {
  return Workflow.create({
    userId: new Types.ObjectId(),
    name: 'Build notification',
    trigger: {
      app, event: 'new_event', parameters: {},
      ...(app === 'webhook' ? { webhookId: `wh_${new Types.ObjectId().toHexString()}` } : {}),
    },
    action: {
      app: 'webhook', action: 'send_request',
      parameters: { url: 'https://receiver.example/events', body: { message: 'Alert: {{trigger.subject}}' } },
    },
  });
}

export function stubReceiver(...statuses: number[]) {
  let call = 0;
  return vi.spyOn(axios, 'request').mockImplementation(async config => {
    if (config.url !== 'https://receiver.example/events') throw new Error('Unexpected outbound fixture');
    const status = statuses[Math.min(call++, statuses.length - 1)];
    return { status, headers: {}, data: 'fixture response' };
  });
}

export function signedWebhook(secret: string, body: string, idempotencyKey?: string): RequestInit {
  return {
    method: 'POST', body,
    headers: {
      'Content-Type': 'application/json',
      'X-WorkSync-Signature': `sha256=${hmacSha256Hex(secret, body)}`,
      ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
    },
  };
}

export async function readAccepted(response: Response) {
  const payload = await response.json();
  expect(response.status, JSON.stringify(payload)).toBe(202);
  return payload.jobs[0] as { jobId: string; executionId: string };
}
