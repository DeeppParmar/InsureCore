import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { query, withTransaction } from '../../db/pool.js';
import { requireAuth, requireRole } from '../../middleware/auth.js';
import { AppError } from '../../middleware/errorHandler.js';
import { recordAudit } from '../../services/audit.js';
import { callPremiumEngine } from '../../services/pythonClient.js';

export const policiesRouter = Router();

policiesRouter.get('/policies', requireAuth, async (req, res, next) => {
  try {
    const user = req.user!;
    let sql = `
      SELECT p.*, pr.code AS product_code, pr.name AS product_name, pr.category, pr.covered_perils, pr.exclusions
      FROM policies p
      JOIN products pr ON pr.id = p.product_id
    `;
    const params: unknown[] = [];

    if (user.role === 'policyholder') {
      sql += ' WHERE p.policyholder_id = $1';
      params.push(user.id);
    }
    sql += ' ORDER BY p.created_at DESC LIMIT 100';

    const policies = await query(sql, params);
    const endorsements = await query(
      user.role === 'policyholder'
        ? `SELECT e.*, p.policy_number FROM endorsements e JOIN policies p ON p.id = e.policy_id WHERE p.policyholder_id = $1 ORDER BY e.created_at DESC`
        : `SELECT e.*, p.policy_number FROM endorsements e JOIN policies p ON p.id = e.policy_id ORDER BY e.created_at DESC`,
      user.role === 'policyholder' ? [user.id] : []
    );
    const renewals = await query(
      user.role === 'policyholder'
        ? `SELECT r.*, p.policy_number FROM renewals r JOIN policies p ON p.id = r.policy_id WHERE p.policyholder_id = $1 ORDER BY r.created_at DESC`
        : `SELECT r.*, p.policy_number FROM renewals r JOIN policies p ON p.id = r.policy_id ORDER BY r.created_at DESC`,
      user.role === 'policyholder' ? [user.id] : []
    );

    res.json({ policies: policies.rows, endorsements: endorsements.rows, renewals: renewals.rows });
  } catch (err) {
    next(err);
  }
});

policiesRouter.get('/policies/:id', requireAuth, async (req, res, next) => {
  try {
    const pRes = await query<Record<string, unknown>>(
      `SELECT p.*, pr.code AS product_code, pr.name AS product_name, pr.covered_perils, pr.exclusions
       FROM policies p
       JOIN products pr ON pr.id = p.product_id
       WHERE p.id = $1`,
      [req.params.id]
    );
    const policy = pRes.rows[0];
    if (!policy) throw new AppError(404, 'POLICY_NOT_FOUND', 'Policy not found');

    if (req.user!.role === 'policyholder' && policy.policyholder_id !== req.user!.id) {
      throw new AppError(403, 'FORBIDDEN', 'You can only view your own policy details');
    }

    const [coverages, endorsements, renewals, invoices] = await Promise.all([
      query('SELECT * FROM policy_coverages WHERE policy_id = $1 ORDER BY excluded ASC, peril_code ASC', [policy.id]),
      query('SELECT * FROM endorsements WHERE policy_id = $1 ORDER BY created_at DESC', [policy.id]),
      query('SELECT * FROM renewals WHERE policy_id = $1 ORDER BY created_at DESC', [policy.id]),
      query('SELECT * FROM billing_invoices WHERE policy_id = $1 ORDER BY created_at DESC', [policy.id]),
    ]);

    res.json({
      policy,
      coverages: coverages.rows,
      endorsements: endorsements.rows,
      renewals: renewals.rows,
      invoices: invoices.rows,
    });
  } catch (err) {
    next(err);
  }
});

policiesRouter.post(
  '/policies/:id/endorsements',
  requireAuth,
  requireRole('policyholder', 'agent'),
  async (req, res, next) => {
    try {
      const body = z
        .object({
          changeType: z.enum(['coverage_increase', 'coverage_decrease', 'deductible_change', 'insured_detail']),
          description: z.string().min(5).max(400),
          coverageDelta: z.coerce.number().default(0),
          deductibleDelta: z.coerce.number().default(0),
        })
        .parse(req.body);

      const created = await withTransaction(async (db) => {
        const pRes = await db.query<Record<string, unknown>>('SELECT * FROM policies WHERE id = $1 FOR UPDATE', [req.params.id]);
        const policy = pRes.rows[0];
        if (!policy) throw new AppError(404, 'POLICY_NOT_FOUND', 'Policy not found');
        if (req.user!.role === 'policyholder' && policy.policyholder_id !== req.user!.id) {
          throw new AppError(403, 'FORBIDDEN', 'Cannot request endorsement on another policyholder policy');
        }
        if (!['active', 'endorsed'].includes(String(policy.status))) {
          throw new AppError(409, 'POLICY_INACTIVE', 'Only active policies can be endorsed');
        }

        const nextCov = Number(policy.coverage_limit) + body.coverageDelta;
        const nextDed = Number(policy.deductible_amount) + body.deductibleDelta;
        if (nextCov <= 0 || nextDed < 0 || nextDed >= nextCov) {
          throw new AppError(400, 'INVALID_ENDORSEMENT_TERMS', 'Resulting coverage and deductible limits are invalid');
        }

        const premiumDelta = Number(((body.coverageDelta / 1000) * 3.45 - body.deductibleDelta * 0.04).toFixed(2));
        const endorsementNumber = `END-2026-${crypto.randomInt(2000, 9999)}`;

        const ins = await db.query<Record<string, unknown>>(
          `INSERT INTO endorsements (endorsement_number, policy_id, requested_by, change_type, description, coverage_delta, deductible_delta, premium_delta, status)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'pending')
           RETURNING *`,
          [
            endorsementNumber,
            policy.id,
            req.user!.id,
            body.changeType,
            body.description,
            body.coverageDelta.toFixed(2),
            body.deductibleDelta.toFixed(2),
            premiumDelta.toFixed(2),
          ]
        );

        await recordAudit(db, {
          requestId: req.requestId,
          actorUserId: req.user!.id,
          actorRole: req.user!.role,
          action: 'endorsement.requested',
          entityType: 'endorsement',
          entityId: String(ins.rows[0].id),
          afterState: { endorsementNumber, policyId: policy.id, premiumDelta },
        });

        return ins.rows[0];
      });

      res.status(201).json({ endorsement: created });
    } catch (err) {
      next(err);
    }
  }
);

policiesRouter.post(
  '/endorsements/:id/decision',
  requireAuth,
  requireRole('underwriter'),
  async (req, res, next) => {
    try {
      const body = z
        .object({
          decision: z.enum(['approve', 'reject']),
          notes: z.string().min(3).max(400),
        })
        .parse(req.body);

      const updated = await withTransaction(async (db) => {
        const eRes = await db.query<Record<string, unknown>>('SELECT * FROM endorsements WHERE id = $1 FOR UPDATE', [req.params.id]);
        const end = eRes.rows[0];
        if (!end) throw new AppError(404, 'ENDORSEMENT_NOT_FOUND', 'Endorsement not found');
        if (end.status !== 'pending') {
          throw new AppError(409, 'ENDORSEMENT_DECIDED', `Endorsement is already '${end.status}'`);
        }

        const nextStatus = body.decision === 'approve' ? 'approved' : 'rejected';
        const upEnd = await db.query<Record<string, unknown>>(
          `UPDATE endorsements SET status = $1, approved_by = $2, decision_notes = $3, decided_at = NOW() WHERE id = $4 RETURNING *`,
          [nextStatus, req.user!.id, body.notes, end.id]
        );

        if (body.decision === 'approve') {
          const pRes = await db.query<Record<string, unknown>>('SELECT * FROM policies WHERE id = $1 FOR UPDATE', [end.policy_id]);
          const policy = pRes.rows[0];
          const newCov = Number(policy.coverage_limit) + Number(end.coverage_delta);
          const newDed = Number(policy.deductible_amount) + Number(end.deductible_delta);
          const newPrem = Math.max(50, Number(policy.annual_premium) + Number(end.premium_delta));

          await db.query(
            `UPDATE policies SET coverage_limit = $1, deductible_amount = $2, annual_premium = $3, status = 'endorsed', updated_at = NOW() WHERE id = $4`,
            [newCov.toFixed(2), newDed.toFixed(2), newPrem.toFixed(2), policy.id]
          );

          if (Number(end.premium_delta) > 0) {
            await db.query(
              `INSERT INTO billing_invoices (invoice_number, policy_id, policyholder_id, invoice_type, description, amount_due, due_date, status)
               VALUES ($1, $2, $3, 'endorsement', $4, $5, CURRENT_DATE + 14, 'unpaid')`,
              [
                `INV-2026-${crypto.randomInt(2000, 9999)}`,
                policy.id,
                policy.policyholder_id,
                `Endorsement adjustment for ${policy.policy_number} (${end.endorsement_number})`,
                Number(end.premium_delta).toFixed(2),
              ]
            );
          }
        }

        await recordAudit(db, {
          requestId: req.requestId,
          actorUserId: req.user!.id,
          actorRole: req.user!.role,
          action: `endorsement.${nextStatus}`,
          entityType: 'endorsement',
          entityId: String(end.id),
          afterState: { nextStatus, notes: body.notes },
        });

        return upEnd.rows[0];
      });

      res.json({ endorsement: updated });
    } catch (err) {
      next(err);
    }
  }
);

policiesRouter.post(
  '/policies/:id/renewals',
  requireAuth,
  requireRole('policyholder', 'agent'),
  async (req, res, next) => {
    try {
      const created = await withTransaction(async (db) => {
        const pRes = await db.query<Record<string, unknown>>(
          `SELECT p.*, pr.code AS product_code, pr.base_annual_rate FROM policies p JOIN products pr ON pr.id = p.product_id WHERE p.id = $1 FOR UPDATE`,
          [req.params.id]
        );
        const policy = pRes.rows[0];
        if (!policy) throw new AppError(404, 'POLICY_NOT_FOUND', 'Policy not found');
        if (req.user!.role === 'policyholder' && policy.policyholder_id !== req.user!.id) {
          throw new AppError(403, 'FORBIDDEN', 'Cannot renew another policyholder policy');
        }

        const calc = await callPremiumEngine({
          product_code: String(policy.product_code),
          base_annual_rate: String(policy.base_annual_rate),
          coverage_amount: String(policy.coverage_limit),
          deductible_amount: String(policy.deductible_amount),
          risk_tier: 'standard',
          term_months: 12,
          rule_version: 'v1.1',
        });

        const curExp = new Date(String(policy.expiry_date));
        const newEff = curExp.toISOString().slice(0, 10);
        const nextExp = new Date(curExp);
        nextExp.setFullYear(nextExp.getFullYear() + 1);
        const newExp = nextExp.toISOString().slice(0, 10);

        const status = calc.requires_underwriting ? 'pending_underwriting' : 'offered';
        const renewalNumber = `REN-2026-${crypto.randomInt(2000, 9999)}`;

        const ins = await db.query<Record<string, unknown>>(
          `INSERT INTO renewals (renewal_number, policy_id, requested_by, new_effective_date, new_expiry_date, proposed_premium, rule_version, status)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           RETURNING *`,
          [renewalNumber, policy.id, req.user!.id, newEff, newExp, calc.total_premium, calc.rule_version, status]
        );

        await recordAudit(db, {
          requestId: req.requestId,
          actorUserId: req.user!.id,
          actorRole: req.user!.role,
          action: 'renewal.created',
          entityType: 'renewal',
          entityId: String(ins.rows[0].id),
          afterState: { renewalNumber, status, proposedPremium: calc.total_premium },
        });

        return ins.rows[0];
      });

      res.status(201).json({ renewal: created });
    } catch (err) {
      next(err);
    }
  }
);

policiesRouter.post(
  '/renewals/:id/decision',
  requireAuth,
  requireRole('policyholder', 'agent', 'underwriter'),
  async (req, res, next) => {
    try {
      const body = z.object({ decision: z.enum(['accept', 'decline']) }).parse(req.body);
      const updated = await withTransaction(async (db) => {
        const rRes = await db.query<Record<string, unknown>>('SELECT * FROM renewals WHERE id = $1 FOR UPDATE', [req.params.id]);
        const renewal = rRes.rows[0];
        if (!renewal) throw new AppError(404, 'RENEWAL_NOT_FOUND', 'Renewal not found');

        if (renewal.status === 'pending_underwriting' && req.user!.role !== 'underwriter') {
          throw new AppError(403, 'UNDERWRITER_REQUIRED', 'This renewal requires underwriter approval');
        }
        if (!['offered', 'pending_underwriting'].includes(String(renewal.status))) {
          throw new AppError(409, 'RENEWAL_FINALIZED', `Renewal is already '${renewal.status}'`);
        }

        const pRes = await db.query<Record<string, unknown>>('SELECT * FROM policies WHERE id = $1 FOR UPDATE', [renewal.policy_id]);
        const policy = pRes.rows[0];
        if (req.user!.role === 'policyholder' && policy.policyholder_id !== req.user!.id) {
          throw new AppError(403, 'FORBIDDEN', 'Cannot decide renewal for another policyholder');
        }

        const nextStatus = body.decision === 'accept' ? 'accepted' : 'declined';
        const up = await db.query<Record<string, unknown>>(
          `UPDATE renewals SET status = $1, reviewed_by = $2, decided_at = NOW() WHERE id = $3 RETURNING *`,
          [nextStatus, req.user!.id, renewal.id]
        );

        if (body.decision === 'accept') {
          await db.query(
            `UPDATE policies SET expiry_date = $1, annual_premium = $2, status = 'active', updated_at = NOW() WHERE id = $3`,
            [renewal.new_expiry_date, renewal.proposed_premium, policy.id]
          );
          await db.query(
            `INSERT INTO billing_invoices (invoice_number, policy_id, policyholder_id, invoice_type, description, amount_due, due_date, status)
             VALUES ($1, $2, $3, 'renewal', $4, $5, $6, 'unpaid')`,
            [
              `INV-2026-${crypto.randomInt(2000, 9999)}`,
              policy.id,
              policy.policyholder_id,
              `Renewal premium for ${policy.policy_number} (${renewal.renewal_number})`,
              renewal.proposed_premium,
              renewal.new_effective_date,
            ]
          );
        }

        await recordAudit(db, {
          requestId: req.requestId,
          actorUserId: req.user!.id,
          actorRole: req.user!.role,
          action: `renewal.${nextStatus}`,
          entityType: 'renewal',
          entityId: String(renewal.id),
          afterState: { nextStatus },
        });

        return up.rows[0];
      });

      res.json({ renewal: updated });
    } catch (err) {
      next(err);
    }
  }
);
