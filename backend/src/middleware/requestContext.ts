import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { logger } from '../utils/logger.js';
import { recordHttpMetric } from '../utils/metrics.js';

declare global {
  namespace Express {
    interface Request {
      requestId: string;
      user?: {
        id: string;
        email: string;
        fullName: string;
        role: UserRole;
      };
    }
  }
}

export type UserRole =
  | 'policyholder'
  | 'agent'
  | 'underwriter'
  | 'claims_officer'
  | 'finance_officer'
  | 'administrator';

export function requestContext(req: Request, res: Response, next: NextFunction): void {
  const incoming = req.header('x-request-id');
  const requestId = incoming && incoming.length <= 64 ? incoming : crypto.randomUUID();
  req.requestId = requestId;
  res.setHeader('x-request-id', requestId);

  const startedAt = performance.now();
  res.on('finish', () => {
    const durationMs = Number((performance.now() - startedAt).toFixed(2));
    recordHttpMetric(res.statusCode, durationMs);
    logger.info({
      requestId,
      method: req.method,
      path: req.originalUrl,
      statusCode: res.statusCode,
      durationMs,
      actorRole: req.user?.role ?? 'anonymous',
    });
  });

  next();
}
