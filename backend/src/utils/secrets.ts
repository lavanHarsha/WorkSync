import logger from './logger';

const DEV_FALLBACK = 'worksync-dev-only-secret-do-not-use-in-production-2026-fallback-key';

export const isProduction = (): boolean => process.env.NODE_ENV === 'production';

export const frontendOrigins = (): string[] => {
  const configured = process.env.CORS_ORIGINS ?? (isProduction() ? '' : 'http://localhost:5173,http://localhost:3000');
  const origins: string[] = [];
  for (const value of [process.env.FRONTEND_URL, ...configured.split(',')]) {
    if (!value?.trim()) continue;
    try {
      const url = new URL(value.trim());
      if (url.protocol === 'https:' || url.protocol === 'http:') origins.push(url.origin);
    } catch {
      logger.warn('Ignoring an invalid frontend origin');
    }
  }
  return origins;
};

const PLACEHOLDER = /^(?:replace[-_]with|worksync-(?:dev-only|production-jwt|ci-only))/i;

const productionSecret = (name: string, value: string | undefined): string => {
  if (!value || Buffer.byteLength(value.trim()) < 32 || PLACEHOLDER.test(value.trim())) {
    throw new Error(name + ' must be configured with a random secret of at least 32 bytes in production');
  }
  return value;
};

export const jwtSecret = (): string => isProduction()
  ? productionSecret('JWT_SECRET', process.env.JWT_SECRET)
  : process.env.JWT_SECRET || DEV_FALLBACK;

export const refreshSecret = (): string => {
  const configured = process.env.JWT_REFRESH_SECRET;
  if (!configured) return jwtSecret() + ':refresh';
  return isProduction() ? productionSecret('JWT_REFRESH_SECRET', configured) : configured;
};

export const oauthStateSecret = (): string => jwtSecret() + ':oauth-state';

/** Auto-detects cloud host domains and fills in missing production URLs safely. */
export const assertProductionConfig = (): void => {
  // 1. Auto-detect Render external URL for API_PUBLIC_URL
  if (!process.env.API_PUBLIC_URL) {
    if (process.env.RENDER_EXTERNAL_URL) {
      process.env.API_PUBLIC_URL = process.env.RENDER_EXTERNAL_URL;
    } else if (process.env.RENDER_EXTERNAL_HOSTNAME) {
      process.env.API_PUBLIC_URL = `https://${process.env.RENDER_EXTERNAL_HOSTNAME}`;
    } else {
      process.env.API_PUBLIC_URL = `http://localhost:${process.env.PORT || 5000}`;
    }
    logger.info({ apiPublicUrl: process.env.API_PUBLIC_URL }, 'Auto-configured API_PUBLIC_URL');
  }

  process.env.FRONTEND_URL ||= isProduction()
    ? 'https://work-sync-six.vercel.app'
    : 'http://localhost:5173';

  if (!isProduction()) return;
  jwtSecret();
  refreshSecret();
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required in production');
  if (!process.env.REDIS_URL) throw new Error('REDIS_URL is required in production');
};
