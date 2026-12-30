import { randomBytes } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { assertEncryptionKey, decrypt, encrypt } from './crypto';
import { assertProductionConfig, jwtSecret, refreshSecret } from './secrets';

describe('production configuration', () => {
  const signingKey = randomBytes(32).toString('hex');
  const encryptionKey = randomBytes(32);

  beforeEach(() => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('JWT_SECRET', signingKey);
    vi.stubEnv('JWT_REFRESH_SECRET', undefined);
    vi.stubEnv('ENCRYPTION_KEY', encryptionKey.toString('hex'));
    vi.stubEnv('MONGODB_URI', 'mongodb://127.0.0.1/worksync_config_test');
    vi.stubEnv('REDIS_URL', 'redis://127.0.0.1:6379');
    vi.stubEnv('API_PUBLIC_URL', 'https://api.example.test');
    vi.stubEnv('FRONTEND_URL', 'https://app.example.test');
  });

  afterEach(() => vi.unstubAllEnvs());

  it.each([undefined, 'short', 'replace_with_32_random_bytes_for_the_signing_secret',
    'worksync-production-jwt-secret-key-2026-auto-generated-fallback-string'])(
    'rejects a missing or unsafe production JWT secret (%j)',
    value => {
      vi.stubEnv('JWT_SECRET', value);
      expect(assertProductionConfig).toThrow('JWT_SECRET must be configured');
      expect(jwtSecret).toThrow('JWT_SECRET must be configured');
    },
  );

  it('derives an omitted refresh secret and rejects an explicitly unsafe one', () => {
    expect(assertProductionConfig).not.toThrow();
    expect(refreshSecret()).toBe(signingKey + ':refresh');
    vi.stubEnv('JWT_REFRESH_SECRET', 'short');
    expect(assertProductionConfig).toThrow('JWT_REFRESH_SECRET must be configured');
  });

  it.each(['MONGODB_URI', 'REDIS_URL'])('requires %s in production', name => {
    vi.stubEnv(name, undefined);
    expect(assertProductionConfig).toThrow(name + ' is required in production');
  });

  it.each([undefined, 'invalid', 'A'.repeat(42) + 'B='])(
    'rejects a missing or malformed production encryption key (%j)',
    value => {
      vi.stubEnv('ENCRYPTION_KEY', value);
      expect(assertEncryptionKey).toThrow('ENCRYPTION_KEY must contain exactly 32 bytes');
    },
  );

  it('reads the same encryption key in hex, base64 and base64url', () => {
    const payload = encrypt('test payload');
    for (const encoding of ['base64', 'base64url'] as const) {
      vi.stubEnv('ENCRYPTION_KEY', encryptionKey.toString(encoding));
      expect(decrypt(payload)).toBe('test payload');
    }
  });

  it('allows disposable development data without production secrets', () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('JWT_SECRET', undefined);
    vi.stubEnv('ENCRYPTION_KEY', undefined);
    vi.stubEnv('MONGODB_URI', undefined);
    vi.stubEnv('REDIS_URL', undefined);
    expect(assertProductionConfig).not.toThrow();
    expect(decrypt(encrypt('local fixture'))).toBe('local fixture');
  });
});
