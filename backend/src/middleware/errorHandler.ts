import type { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import { logger } from '../utils/logger.js';

export class AppError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown
  ) {
    super(message);
  }
}

export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction): void {
  const requestId = req.requestId ?? 'unknown';

  if (err instanceof AppError) {
    res.status(err.statusCode).json({
      error: { code: err.code, message: err.message, details: err.details },
      requestId,
    });
    return;
  }

  if (err instanceof ZodError) {
    res.status(400).json({
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Input validation failed',
        details: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      },
      requestId,
    });
    return;
  }

  // PostgreSQL unique violation or check constraint violation
  const pgErr = err as { code?: string; detail?: string; constraint?: string };
  if (pgErr?.code === '23505') {
    res.status(409).json({
      error: {
        code: 'CONFLICT',
        message: 'Duplicate record or idempotency conflict prevented',
        details: pgErr.constraint ? { constraint: pgErr.constraint } : undefined,
      },
      requestId,
    });
    return;
  }
  if (pgErr?.code === '23514' || pgErr?.code === '23503') {
    res.status(422).json({
      error: { code: 'CONSTRAINT_VIOLATION', message: 'Database integrity constraint rejected the operation' },
      requestId,
    });
    return;
  }

  logger.error({ requestId, err: err instanceof Error ? err.message : String(err) }, 'Unhandled server error');
  res.status(500).json({
    error: { code: 'INTERNAL_ERROR', message: 'An unexpected server error occurred' },
    requestId,
  });
}
