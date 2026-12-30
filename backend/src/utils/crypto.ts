import crypto from 'crypto';
import { isProduction } from './secrets';

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12; // recommended IV size for GCM
const VERSION = 'v1';

/**
 * Loads a 32-byte hex or base64 key. Development can derive a key for disposable data.
 */
const getKey = (): Buffer => {
  const raw = process.env.ENCRYPTION_KEY;
  if (raw && /^[0-9a-f]{64}$/i.test(raw)) return Buffer.from(raw, 'hex');
  if (raw && /^[A-Za-z0-9+/_-]{43}=?$/.test(raw)) {
    const key = Buffer.from(raw, 'base64');
    const standard = raw.replace(/-/g, '+').replace(/_/g, '/').replace(/=$/, '');
    if (key.toString('base64').replace(/=$/, '') === standard) return key;
  }
  if (isProduction()) {
    throw new Error('ENCRYPTION_KEY must contain exactly 32 bytes in hex or base64 in production');
  }
  return crypto.createHash('sha256').update(raw || process.env.JWT_SECRET || 'worksync-encryption-key-fallback-2026').digest();
};

/** Fails fast at startup if the key is unusable. */
export const assertEncryptionKey = (): void => {
  getKey();
};

/** Returns "v1:<iv>:<tag>:<ciphertext>" (all base64). */
export const encrypt = (plaintext: string): string => {
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(ALGORITHM, getKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [VERSION, iv.toString('base64'), tag.toString('base64'), ciphertext.toString('base64')].join(':');
};

export const decrypt = (payload: string): string => {
  const [version, iv, tag, ciphertext] = payload.split(':');
  if (version !== VERSION || !iv || !tag || !ciphertext) {
    throw new Error('Malformed encrypted payload');
  }
  const decipher = crypto.createDecipheriv(ALGORITHM, getKey(), Buffer.from(iv, 'base64'));
  decipher.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([
    decipher.update(Buffer.from(ciphertext, 'base64')),
    decipher.final(),
  ]).toString('utf8');
};

export const sha256 = (value: string): string =>
  crypto.createHash('sha256').update(value).digest('hex');

/** Constant-time comparison of two strings (hex or otherwise). */
export const safeEqual = (a: string, b: string): boolean => {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
};

export const hmacSha256Hex = (secret: string, data: Buffer | string): string =>
  crypto.createHmac('sha256', secret).update(data).digest('hex');
