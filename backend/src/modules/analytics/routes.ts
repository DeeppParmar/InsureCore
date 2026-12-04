import { Router } from 'express';
import { query } from '../../db/pool.js';
import { requireAuth, requireRole } from '../../middleware/auth.js';
import { callClaimsAnalyticsEngine } from '../../services/pythonClient.js';

export const analyticsRouter = Router();

analyticsRouter.get(
  '/analytics/claims-summary',
  requireAuth,
  requireRole('underwriter', 'claims_officer', 'finance_officer', 'administrator'),
  async (_req, res, next) => {
    try {
      const [claimsRes, premiumRes] = await Promise.all([
        query<Record<string, unknown>>(
          `SELECT c.claim_number, p.policy_number, c.policyholder_id::text, pr.code AS product_code,
                  c.status, c.claimed_amount::text, c.approved_amount::text, p.coverage_limit::text,
                  p.effective_date::text AS policy_effective_date, c.incident_date::text,
                  c.created_at::text, s.paid_at::text AS settled_at
           FROM claims c
           JOIN policies p ON p.id = c.policy_id
           JOIN products pr ON pr.id = p.product_id
           LEFT JOIN claim_settlements s ON s.claim_id = c.id
           ORDER BY c.created_at DESC`
        ),
        query<{ total_paid: string }>(
          `SELECT COALESCE(SUM(amount_paid), 0)::text AS total_paid FROM billing_invoices WHERE status = 'paid'`
        ),
      ]);

      const summary = await callClaimsAnalyticsEngine({
        claims: claimsRes.rows.map((r) => ({
          claim_number: r.claim_number,
          policy_number: r.policy_number,
          policyholder_id: r.policyholder_id,
          product_code: r.product_code,
          status: r.status,
          claimed_amount: r.claimed_amount,
          approved_amount: r.approved_amount,
          coverage_limit: r.coverage_limit,
          policy_effective_date: String(r.policy_effective_date).slice(0, 10),
          incident_date: String(r.incident_date).slice(0, 10),
          created_at: new Date(String(r.created_at)).toISOString(),
          settled_at: r.settled_at ? new Date(String(r.settled_at)).toISOString() : null,
        })),
        total_earned_premium: String(premiumRes.rows[0]?.total_paid ?? '0.00'),
      });

      res.json({ summary });
    } catch (err) {
      next(err);
    }
  }
);
