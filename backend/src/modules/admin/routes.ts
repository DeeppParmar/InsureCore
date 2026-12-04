import { Router } from 'express';
import { z } from 'zod';
import { query, withTransaction } from '../../db/pool.js';
import { requireAuth, requireRole, ROLE_HIERARCHY } from '../../middleware/auth.js';
import { AppError } from '../../middleware/errorHandler.js';
import { recordAudit } from '../../services/audit.js';
import { replayOutboxMessage } from '../../services/outbox.js';
import { getMetricsSnapshot } from '../../utils/metrics.js';

export const adminRouter = Router();

adminRouter.get('/admin/overview', requireAuth, requireRole('administrator'), async (_req, res, next) => {
  try {
    const [users, audits, outbox, webhooks] = await Promise.all([
      query(
        'SELECT id, email, full_name, role, national_id_masked, identity_verified, active, created_at FROM users ORDER BY role, full_name'
      ),
      query(
        `SELECT a.*, u.email AS actor_email FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_user_id ORDER BY a.created_at DESC LIMIT 80`
      ),
      query('SELECT * FROM notification_outbox ORDER BY created_at DESC LIMIT 50'),
      query('SELECT * FROM webhook_events ORDER BY processed_at DESC LIMIT 30'),
    ]);

    res.json({
      users: users.rows,
      hierarchy: ROLE_HIERARCHY,
      auditLogs: audits.rows,
      outbox: outbox.rows,
      webhooks: webhooks.rows,
      metrics: getMetricsSnapshot(),
    });
  } catch (err) {
    next(err);
  }
});

adminRouter.patch('/admin/users/:id/role', requireAuth, requireRole('administrator'), async (req, res, next) => {
  try {
    const body = z
      .object({
        role: z.enum(['policyholder', 'agent', 'underwriter', 'claims_officer', 'finance_officer', 'administrator']),
        active: z.boolean().optional(),
      })
      .parse(req.body);

    if (req.params.id === req.user!.id && (body.role !== 'administrator' || body.active === false)) {
      throw new AppError(400, 'SELF_LOCKOUT_PREVENTED', 'Administrators cannot demote or deactivate their own active session');
    }

    const updated = await withTransaction(async (db) => {
      const existing = await db.query<Record<string, unknown>>('SELECT id, role, active FROM users WHERE id = $1 FOR UPDATE', [
        req.params.id,
      ]);
      const target = existing.rows[0];
      if (!target) throw new AppError(404, 'USER_NOT_FOUND', 'User not found');

      const up = await db.query<Record<string, unknown>>(
        `UPDATE users SET role = $1, active = COALESCE($2, active), updated_at = NOW()
         WHERE id = $3
         RETURNING id, email, full_name, role, active`,
        [body.role, body.active ?? null, req.params.id]
      );

      await recordAudit(db, {
        requestId: req.requestId,
        actorUserId: req.user!.id,
        actorRole: req.user!.role,
        action: 'admin.user_role_updated',
        entityType: 'user',
        entityId: String(req.params.id),
        beforeState: { role: target.role, active: target.active },
        afterState: { role: body.role, active: body.active ?? target.active },
      });

      return up.rows[0];
    });

    res.json({ user: updated });
  } catch (err) {
    next(err);
  }
});

adminRouter.post('/admin/outbox/:id/replay', requireAuth, requireRole('administrator'), async (req, res, next) => {
  try {
    const outboxId = String(req.params.id);
    const result = await replayOutboxMessage(outboxId);
    if (!result.replayed) {
      throw new AppError(404, 'OUTBOX_ITEM_NOT_REPLAYABLE', 'Outbox item not found or already sent');
    }

    await withTransaction(async (db) => {
      await recordAudit(db, {
        requestId: req.requestId,
        actorUserId: req.user!.id,
        actorRole: req.user!.role,
        action: 'outbox.replayed',
        entityType: 'notification_outbox',
        entityId: outboxId,
        afterState: { status: 'sent' },
      });
    });

    res.json({ replayed: true, item: result.row });
  } catch (err) {
    next(err);
  }
});
