import crypto from 'node:crypto';
import { Router } from 'express';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { query, withTransaction } from '../../db/pool.js';
import { requireAuth, ROLE_HIERARCHY, signAccessToken, signRefreshToken } from '../../middleware/auth.js';
import { AppError } from '../../middleware/errorHandler.js';
import type { UserRole } from '../../middleware/requestContext.js';
import { recordAudit } from '../../services/audit.js';
import { sha256Hex, verifyPassword } from '../../utils/crypto.js';

export const authRouter = Router();

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6),
});

authRouter.post('/login', async (req, res, next) => {
  try {
    const { email, password } = loginSchema.parse(req.body);
    const userRes = await query<{
      id: string;
      email: string;
      password_hash: string;
      full_name: string;
      role: UserRole;
      active: boolean;
      identity_verified: boolean;
    }>(
      'SELECT id, email, password_hash, full_name, role, active, identity_verified FROM users WHERE LOWER(email) = LOWER($1)',
      [email]
    );
    const user = userRes.rows[0];
    if (!user || !verifyPassword(password, user.password_hash)) {
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
    }
    if (!user.active) {
      throw new AppError(403, 'ACCOUNT_DISABLED', 'This account has been deactivated');
    }

    const accessToken = signAccessToken({
      sub: user.id,
      email: user.email,
      fullName: user.full_name,
      role: user.role,
    });
    const refreshToken = signRefreshToken(user.id);
    const refreshHash = sha256Hex(refreshToken);

    await withTransaction(async (db) => {
      await db.query(
        `INSERT INTO refresh_tokens (user_id, token_hash, expires_at)
         VALUES ($1, $2, NOW() + INTERVAL '7 days')`,
        [user.id, refreshHash]
      );
      await recordAudit(db, {
        requestId: req.requestId,
        actorUserId: user.id,
        actorRole: user.role,
        action: 'auth.login',
        entityType: 'user',
        entityId: user.id,
      });
    });

    res.json({
      accessToken,
      refreshToken,
      user: {
        id: user.id,
        email: user.email,
        fullName: user.full_name,
        role: user.role,
        identityVerified: user.identity_verified,
        roleMeta: ROLE_HIERARCHY[user.role],
      },
    });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/refresh', async (req, res, next) => {
  try {
    const { refreshToken } = z.object({ refreshToken: z.string().min(10) }).parse(req.body);
    let payload: { sub: string; type?: string };
    try {
      payload = jwt.verify(refreshToken, env.jwtRefreshSecret) as { sub: string; type?: string };
    } catch {
      throw new AppError(401, 'INVALID_REFRESH_TOKEN', 'Refresh token invalid or expired');
    }

    const tokenHash = sha256Hex(refreshToken);
    const existing = await query<{ id: string; user_id: string; revoked_at: string | null }>(
      `SELECT id, user_id, revoked_at FROM refresh_tokens WHERE token_hash = $1 AND expires_at > NOW()`,
      [tokenHash]
    );
    const row = existing.rows[0];
    if (!row || row.revoked_at) {
      throw new AppError(401, 'REVOKED_REFRESH_TOKEN', 'Refresh token has been revoked');
    }

    const userRes = await query<{ id: string; email: string; full_name: string; role: UserRole; active: boolean }>(
      'SELECT id, email, full_name, role, active FROM users WHERE id = $1',
      [payload.sub]
    );
    const user = userRes.rows[0];
    if (!user || !user.active) {
      throw new AppError(401, 'ACCOUNT_DISABLED', 'User account unavailable');
    }

    const nextRefresh = signRefreshToken(user.id);
    await withTransaction(async (db) => {
      await db.query('UPDATE refresh_tokens SET revoked_at = NOW() WHERE id = $1', [row.id]);
      await db.query(
        `INSERT INTO refresh_tokens (user_id, token_hash, expires_at)
         VALUES ($1, $2, NOW() + INTERVAL '7 days')`,
        [user.id, sha256Hex(nextRefresh)]
      );
    });

    const accessToken = signAccessToken({
      sub: user.id,
      email: user.email,
      fullName: user.full_name,
      role: user.role,
    });

    res.json({ accessToken, refreshToken: nextRefresh });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/logout', requireAuth, async (req, res, next) => {
  try {
    const refreshToken = typeof req.body?.refreshToken === 'string' ? req.body.refreshToken : '';
    if (refreshToken) {
      await query('UPDATE refresh_tokens SET revoked_at = NOW() WHERE token_hash = $1 AND user_id = $2', [
        sha256Hex(refreshToken),
        req.user!.id,
      ]);
    }
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

authRouter.get('/me', requireAuth, async (req, res, next) => {
  try {
    const uRes = await query<{
      id: string;
      email: string;
      full_name: string;
      role: UserRole;
      national_id_masked: string | null;
      identity_verified: boolean;
    }>(
      'SELECT id, email, full_name, role, national_id_masked, identity_verified FROM users WHERE id = $1',
      [req.user!.id]
    );
    const u = uRes.rows[0];
    res.json({
      user: {
        id: u.id,
        email: u.email,
        fullName: u.full_name,
        role: u.role,
        nationalIdMasked: u.national_id_masked,
        identityVerified: u.identity_verified,
        roleMeta: ROLE_HIERARCHY[u.role],
      },
      hierarchy: ROLE_HIERARCHY,
    });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/verify-identity', requireAuth, async (req, res, next) => {
  try {
    const body = z
      .object({
        documentType: z.enum(['national_id', 'passport', 'drivers_license']),
        documentNumber: z.string().min(4).max(32),
      })
      .parse(req.body);

    const last4 = body.documentNumber.slice(-4);
    const masked = `${body.documentType === 'passport' ? 'PP' : body.documentType === 'drivers_license' ? 'DL' : 'ID'}-****-${last4}`;
    const refCode = `IDV-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

    const record = await withTransaction(async (db) => {
      const ins = await db.query<Record<string, unknown>>(
        `INSERT INTO identity_verifications (user_id, document_type, masked_document_number, verification_status, reference_code)
         VALUES ($1, $2, $3, 'verified', $4)
         RETURNING *`,
        [req.user!.id, body.documentType, masked, refCode]
      );
      await db.query('UPDATE users SET national_id_masked = $1, identity_verified = TRUE, updated_at = NOW() WHERE id = $2', [
        masked,
        req.user!.id,
      ]);
      await recordAudit(db, {
        requestId: req.requestId,
        actorUserId: req.user!.id,
        actorRole: req.user!.role,
        action: 'identity.verified',
        entityType: 'user',
        entityId: req.user!.id,
        afterState: { masked, refCode },
      });
      return ins.rows[0];
    });

    res.status(201).json({ verification: record });
  } catch (err) {
    next(err);
  }
});
