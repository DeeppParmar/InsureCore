import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import { env } from './config/env.js';
import { ensureDbReady, query } from './db/pool.js';
import { errorHandler } from './middleware/errorHandler.js';
import { requestContext } from './middleware/requestContext.js';
import { adminRouter } from './modules/admin/routes.js';
import { analyticsRouter } from './modules/analytics/routes.js';
import { authRouter } from './modules/auth/routes.js';
import { billingRouter } from './modules/billing/routes.js';
import { claimsRouter } from './modules/claims/routes.js';
import { docsRouter } from './modules/docs/routes.js';
import { integrationsRouter } from './modules/integrations/routes.js';
import { policiesRouter } from './modules/policies/routes.js';
import { quotesRouter } from './modules/quotes/routes.js';
import { getMetricsSnapshot } from './utils/metrics.js';

export function createApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.set('etag', false);

  app.use(
    helmet({
      contentSecurityPolicy: false,
    })
  );

  app.use(
    cors({
      origin(origin, callback) {
        if (!origin || env.corsOrigins.includes(origin) || origin.endsWith('.vercel.app')) {
          callback(null, true);
          return;
        }
        callback(null, false);
      },
      credentials: true,
    })
  );

  app.use(express.json({ limit: '4mb' }));
  app.use(cookieParser());
  app.use(requestContext);

  const authLimiter = rateLimit({
    windowMs: 60_000,
    max: env.nodeEnv === 'test' ? 1000 : 60,
    standardHeaders: true,
    legacyHeaders: false,
  });

  app.get('/api/v1/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'insurecore-api',
      env: env.nodeEnv,
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/v1/ready', async (_req, res, next) => {
    try {
      await ensureDbReady();
      const dbRes = await query<{ ok: number }>('SELECT 1 AS ok');
      res.json({
        ready: dbRes.rows[0]?.ok === 1,
        database: env.databaseUrl ? 'postgres' : 'pglite',
        pyServiceUrl: env.pyServiceUrl,
      });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/v1/metrics', (_req, res) => {
    res.json(getMetricsSnapshot());
  });

  app.use('/api/v1/auth', authLimiter, authRouter);
  app.use('/api/v1', quotesRouter);
  app.use('/api/v1', policiesRouter);
  app.use('/api/v1', billingRouter);
  app.use('/api/v1', claimsRouter);
  app.use('/api/v1', integrationsRouter);
  app.use('/api/v1', analyticsRouter);
  app.use('/api/v1', adminRouter);
  app.use('/api/v1', docsRouter);

  app.use((_req, res) => {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'API route not found' } });
  });

  app.use(errorHandler);
  return app;
}
