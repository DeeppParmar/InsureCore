import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { query } from '../db/pool.js';
import { AppError } from './errorHandler.js';
import type { UserRole } from './requestContext.js';

export interface AccessTokenPayload {
  sub: string;
  email: string;
  fullName: string;
  role: UserRole;
}

export const ROLE_HIERARCHY: Record<
  UserRole,
  { tier: number; label: string; scopeSummary: string; allowedModules: string[] }
> = {
  policyholder: {
    tier: 1,
    label: 'Policyholder',
    scopeSummary: 'Self-service customer portal for own quotes, policies, bills, claims, evidence, and appeals',
    allowedModules: ['quotes', 'policies', 'billing', 'claims', 'evidence', 'appeals'],
  },
  agent: {
    tier: 2,
    label: 'Insurance Agent',
    scopeSummary: 'Customer advisory desk to create quotes, initiate renewals/endorsements, and track billing',
    allowedModules: ['products', 'quotes', 'policies', 'endorsements', 'renewals', 'billing'],
  },
  underwriter: {
    tier: 3,
    label: 'Underwriter',
    scopeSummary: 'Risk governance for quote approvals, endorsements, renewals, and rating rule versions',
    allowedModules: ['quotes', 'policies', 'endorsements', 'renewals', 'rating_rules', 'analytics'],
  },
  claims_officer: {
    tier: 3,
    label: 'Claims Officer',
    scopeSummary: 'Adjudication workbench for completeness checks, eligibility verification, claim decisions, and appeals',
    allowedModules: ['claims', 'evidence', 'assessments', 'appeals', 'policies_read', 'analytics'],
  },
  finance_officer: {
    tier: 3,
    label: 'Finance Officer',
    scopeSummary: 'Treasury & billing control for premium receipts, payment confirmations, and idempotent claim payouts',
    allowedModules: ['billing', 'settlements', 'webhooks', 'analytics'],
  },
  administrator: {
    tier: 4,
    label: 'Administrator',
    scopeSummary: 'Platform governance for role assignment, audit trail, outbox recovery, and readiness monitoring',
    allowedModules: ['admin', 'users', 'audit', 'outbox', 'webhooks', 'analytics', 'metrics'],
  },
};

export function signAccessToken(user: AccessTokenPayload): string {
  return jwt.sign(user, env.jwtSecret, { expiresIn: '15m' });
}

export function signRefreshToken(userId: string): string {
  return jwt.sign({ sub: userId, type: 'refresh', jti: crypto.randomUUID() }, env.jwtRefreshSecret, {
    expiresIn: '7d',
  });
}

export async function requireAuth(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    const authHeader = req.header('authorization');
    const bearer = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : undefined;
    const token = bearer || (req.query.access_token ? String(req.query.access_token) : undefined);

    if (!token) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication token is required');
    }

    let decoded: AccessTokenPayload;
    try {
      decoded = jwt.verify(token, env.jwtSecret) as AccessTokenPayload;
    } catch {
      throw new AppError(401, 'INVALID_TOKEN', 'Session expired or token invalid');
    }

    const userRes = await query<{ id: string; email: string; full_name: string; role: UserRole; active: boolean }>(
      'SELECT id, email, full_name, role, active FROM users WHERE id = $1',
      [decoded.sub]
    );
    const user = userRes.rows[0];
    if (!user || !user.active) {
      throw new AppError(401, 'ACCOUNT_DISABLED', 'User account is inactive or missing');
    }

    req.user = {
      id: user.id,
      email: user.email,
      fullName: user.full_name,
      role: user.role,
    };
    next();
  } catch (err) {
    next(err);
  }
}

export function requireRole(...allowedRoles: UserRole[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      next(new AppError(401, 'UNAUTHORIZED', 'Authentication required'));
      return;
    }
    if (!allowedRoles.includes(req.user.role)) {
      next(
        new AppError(
          403,
          'FORBIDDEN',
          `Role '${req.user.role}' is not permitted to perform this action`
        )
      );
      return;
    }
    next();
  };
}
