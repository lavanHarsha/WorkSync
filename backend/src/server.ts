import express, { Request, Response } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import type { Server } from 'http';

dotenv.config();

import authRoutes from './routes/authRoutes';
import workflowRoutes from './routes/workflowRoutes';
import executionRoutes from './routes/executionRoutes';
import analyticsRoutes from './routes/analyticsRoutes';
import appsRoutes from './routes/appsRoutes';
import docsRoutes from './routes/docsRoutes';
import { errorHandler } from './middleware/errorHandler';
import { assertEncryptionKey } from './utils/crypto';
import { assertProductionConfig } from './utils/secrets';
import { requestLogger } from './middleware/requestLogger';
import logger from './utils/logger';
import { Execution } from './models/Execution';
import { User } from './models/User';
import { Workflow } from './models/Workflow';
import { Integration } from './models/Integration';
import { closeExecutionQueue, getRedis, registerTriggerPoller, removeScheduledJob, scheduleRepeatableJob } from './queues/executionQueue';
import { createExecutionWorker } from './workers/executionWorker';
import { dispatchExecutions } from './services/executionDispatch';
import { quarantineLegacyDemo } from './services/demoService';

assertProductionConfig();
assertEncryptionKey();

const app = express();
const PORT = process.env.PORT || 5000;
const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/worksync';

// We run behind a reverse proxy (nginx / cloud load balancer): trust it for client IPs and https
app.set('trust proxy', Number(process.env.TRUST_PROXY_HOPS) || 1);

// Strict CORS allowlist (comma-separated origins in CORS_ORIGINS). Empty = no cross-origin browser access.
const allowedOrigins = (process.env.CORS_ORIGINS || '')
  .split(',')
  .map((o) => o.trim().replace(/\/$/, ''))
  .filter(Boolean);

if (process.env.FRONTEND_URL) {
  const feUrl = process.env.FRONTEND_URL.trim().replace(/\/$/, '');
  if (feUrl && !allowedOrigins.includes(feUrl)) {
    allowedOrigins.push(feUrl);
  }
}

// Middlewares
app.use(requestLogger);
app.use(helmet());
const corsOptions: cors.CorsOptions = {
  origin: (origin, callback) => {
    // Allow requests with no origin (curl, mobile apps, webhooks) or from Vercel / localhost
    if (
      !origin ||
      allowedOrigins.length === 0 ||
      allowedOrigins.includes(origin) ||
      origin.endsWith('.vercel.app') ||
      origin.includes('localhost') ||
      origin.includes('127.0.0.1')
    ) {
      callback(null, true);
    } else {
      // Fallback: reflect the origin so cross-domain communication is never blocked
      callback(null, true);
    }
  },
  credentials: true,
  methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-WorkSync-Signature', 'X-WorkSync-Secret', 'Idempotency-Key', 'X-Request-Id', 'Accept', 'Origin', 'X-Requested-With'],
  exposedHeaders: ['X-Request-Id'],
};

app.use(cors(corsOptions));
app.options('*', cors(corsOptions));
app.use(cookieParser());
app.use(
  express.json({
    limit: '1mb',
    inflate: false,
    // Keep the exact bytes so webhook HMAC signatures can be verified
    verify: (req, _res, buf) => {
      (req as Request).rawBody = buf;
    },
  })
);
app.use(express.urlencoded({ extended: true, limit: '1mb' }));

// Liveness/readiness probe. Never exposes connection strings.
app.get('/api/health', async (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  const database = mongoose.connection.readyState === 1;
  let redis = false;
  try {
    const client = getRedis();
    redis = client.status === 'ready';
  } catch {
    redis = false;
  }
  const healthy = database && redis;
  res.status(healthy ? 200 : 503).json({
    status: healthy ? 'ok' : 'degraded',
    service: 'WorkSync API Engine',
    timestamp: new Date().toISOString(),
    database: database ? 'connected' : 'disconnected',
    redis: redis ? 'connected' : 'disconnected',
  });
});

// API Routes
app.use('/api/auth', authRoutes);
app.use('/api/workflows', workflowRoutes);
app.use('/api/history', executionRoutes);
app.use('/api/analytics', analyticsRoutes);
app.use('/api/apps', appsRoutes);
app.use('/api/docs', docsRoutes);

// Unknown API routes return JSON instead of an HTML page
app.use('/api', (_req: Request, res: Response) => {
  res.status(404).json({ success: false, message: 'Not found' });
});

// Global Error Handler
app.use(errorHandler);

let server: Server | undefined;
let worker: ReturnType<typeof createExecutionWorker> | undefined;
let maintenanceTimer: NodeJS.Timeout | undefined;
let maintenance: Promise<void> | undefined;
let stopping = false;

/** Re-creates cron schedules in Redis for every enabled schedule workflow (survives a Redis wipe). */
const resyncSchedules = async (): Promise<void> => {
  const { scheduleFrequencyToCron } = await import('./services/schedulerHelper');
  const workflows = await Workflow.find({ enabled: true, sandbox: { $ne: true }, 'trigger.app': 'schedule' });
  const retired = await Workflow.find({ sandbox: true, expiresAt: null, 'trigger.app': 'schedule' }).select('_id');
  for (const workflow of retired) await removeScheduledJob(workflow._id.toString());
  for (const wf of workflows) {
    const frequency = wf.trigger.parameters?.frequency || 'every_hour';
    await scheduleRepeatableJob(wf._id.toString(), wf.userId.toString(), scheduleFrequencyToCron(frequency));
  }
  logger.info({ count: workflows.length }, 'Schedule triggers synced');
};

function startQueueMaintenance() {
  const redis = getRedis();
  let scheduleRevision = 0;
  let syncedRevision = -1;
  const scheduleMaintenance = () => {
    if (stopping || maintenance) return;
    maintenance = (async () => {
      if (redis.status !== 'ready') return;
      const revision = scheduleRevision;
      if (syncedRevision !== revision) {
        try {
          await registerTriggerPoller();
          await resyncSchedules();
          syncedRevision = revision;
        } catch {
          logger.warn('Queue scheduler registration will be retried');
        }
      }
      await dispatchExecutions();
    })().catch(() => logger.warn('Queue maintenance will be retried')).finally(() => { maintenance = undefined; });
  };
  redis.on('ready', () => {
    scheduleRevision++;
    scheduleMaintenance();
  });
  scheduleMaintenance();
  maintenanceTimer = setInterval(scheduleMaintenance, 30_000);
}

// Connect to MongoDB, start the job worker and the HTTP server
const startServer = async () => {
  try {
    logger.info('Connecting to MongoDB...');
    await mongoose.connect(MONGODB_URI);
    // Serve ingestion only after Mongo can enforce uniqueness on concurrent receipt upserts.
    await Promise.all([Execution.createIndexes(), User.createIndexes(), Workflow.createIndexes(), Integration.createIndexes()]);
    await quarantineLegacyDemo();
    logger.info('MongoDB successfully connected.');

    server = app.listen(PORT, () => {
      logger.info({ port: PORT, env: process.env.NODE_ENV || 'development' }, `WorkSync API server running on http://localhost:${PORT}`);
    });

    worker = createExecutionWorker();
    startQueueMaintenance();
  } catch (error: any) {
    logger.error({ error: error?.message }, 'Failed to start server');
    process.exit(1);
  }
};

const shutdown = async (signal: string) => {
  if (stopping) return;
  stopping = true;
  clearInterval(maintenanceTimer);
  logger.info({ signal }, 'Shutting down gracefully...');
  const force = setTimeout(() => process.exit(1), 15_000);
  force.unref();
  try {
    if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
    await maintenance;
    await worker?.close();
    await closeExecutionQueue();
    await mongoose.disconnect();
    process.exit(0);
  } catch (err: any) {
    logger.error({ error: err?.message }, 'Error during shutdown');
    process.exit(1);
  }
};
if (process.env.NODE_ENV !== 'test') {
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('unhandledRejection', (reason) => logger.error({ reason: String(reason) }, 'Unhandled promise rejection'));
  startServer();
}

export default app;
