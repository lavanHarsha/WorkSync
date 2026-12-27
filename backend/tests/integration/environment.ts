import { randomUUID } from 'node:crypto';

const namespace = `worksync_it_${randomUUID().replaceAll('-', '')}`;

function localEndpoint(value: string, protocol: string) {
  const url = new URL(value);
  if (url.protocol !== protocol || url.hostname !== '127.0.0.1' || !url.port || url.username || url.password || url.search) {
    throw new Error('Integration services must use unauthenticated loopback ports');
  }
  return url;
}

const mongo = localEndpoint(process.env.TEST_MONGODB_URI ?? 'mongodb://127.0.0.1:27018', 'mongodb:');
mongo.pathname = `/${namespace}`;
const redis = localEndpoint(process.env.TEST_REDIS_URL ?? 'redis://127.0.0.1:6380', 'redis:');

Object.assign(process.env, {
  NODE_ENV: 'test',
  LOG_LEVEL: 'silent',
  MONGODB_URI: mongo.toString(),
  REDIS_URL: redis.toString(),
  EXECUTION_QUEUE_PREFIX: namespace,
  JWT_SECRET: 'worksync-integration-only-access-key',
  JWT_REFRESH_SECRET: 'worksync-integration-only-refresh-key',
  ENCRYPTION_KEY: '0123456789abcdef'.repeat(4),
  ALLOW_PRIVATE_WEBHOOK_TARGETS: 'false',
  ENABLE_DEMO_MODE: 'true',
});
