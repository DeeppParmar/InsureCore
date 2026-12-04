import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { query, withTransaction } from '../../db/pool.js';
import { requireAuth, requireRole } from '../../middleware/auth.js';
import { AppError } from '../../middleware/errorHandler.js';
import { recordAudit } from '../../services/audit.js';
import { enqueueNotification } from '../../services/outbox.js';
import { callPremiumEngine } from '../../services/pythonClient.js';

export const quotesRouter = Router();

const calcSchema = z.object({
  productId: z.string().uuid(),
  coverageAmount: z.coerce.number().positive(),
  deductibleAmount: z.coerce.number().min(0),
  riskTier: z.enum(['low', 'standard', 'elevated', 'high']).default('standard'),
  termMonths: z.coerce.number().int().min(1).max(36).default(12),
  ruleVersion: z.string().default('v1.1'),
});

const createQuoteSchema = calcSchema.extend({
  applicantUserId: z.string().uuid().optional(),
});

quotesRouter.get('/products', requireAuth, async (_req, res, next) => {
  try {
    const products = await query('SELECT * FROM products WHERE active = TRUE ORDER BY category, name');
    const rules = await query('SELECT rule_version, description, underwriting_threshold, active FROM rating_rules ORDER BY created_at DESC');
    res.json({ products: products.rows, ratingRules: rules.rows });
  } catch (err) {
    next(err);
  }
});

quotesRouter.get('/rating-rules', requireAuth, requireRole('underwriter', 'administrator'), async (_req, res, next) => {
  try {
    const rules = await query('SELECT * FROM rating_rules ORDER BY created_at DESC');
    res.json({ ratingRules: rules.rows });
  } catch (err) {
    next(err);
  }
});

quotesRouter.post('/quotes/calculate', requireAuth, async (req, res, next) => {
  try {
    const input = calcSchema.parse(req.body);
    const prodRes = await query<{
      id: string;
      code: string;
      base_annual_rate: string;
      min_coverage: string;
      max_coverage: string;
    }>('SELECT id, code, base_annual_rate, min_coverage, max_coverage FROM products WHERE id = $1 AND active = TRUE', [
      input.productId,
    ]);
    const prod = prodRes.rows[0];
    if (!prod) throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Selected insurance product was not found');

    if (input.coverageAmount < Number(prod.min_coverage) || input.coverageAmount > Number(prod.max_coverage)) {
      throw new AppError(
        400,
        'COVERAGE_OUT_OF_RANGE',
        `Coverage amount must be between $${prod.min_coverage} and $${prod.max_coverage}`
      );
    }
    if (input.deductibleAmount >= input.coverageAmount) {
      throw new AppError(400, 'INVALID_DEDUCTIBLE', 'Deductible must be less than coverage amount');
    }

    const result = await callPremiumEngine({
      product_code: prod.code,
      base_annual_rate: String(prod.base_annual_rate),
      coverage_amount: input.coverageAmount.toFixed(2),
      deductible_amount: input.deductibleAmount.toFixed(2),
      risk_tier: input.riskTier,
      term_months: input.termMonths,
      rule_version: input.ruleVersion,
    });

    res.json({ calculation: result, productCode: prod.code });
  } catch (err) {
    next(err);
  }
});

quotesRouter.get('/quotes', requireAuth, async (req, res, next) => {
  try {
    const user = req.user!;
    let sql = `
      SELECT q.*, p.code AS product_code, p.name AS product_name, u.full_name AS applicant_name, u.email AS applicant_email
      FROM quotes q
      JOIN products p ON p.id = q.product_id
      JOIN users u ON u.id = q.applicant_user_id
    `;
    const params: unknown[] = [];

    if (user.role === 'policyholder') {
      sql += ' WHERE q.applicant_user_id = $1';
      params.push(user.id);
    } else if (!['agent', 'underwriter', 'administrator'].includes(user.role)) {
      throw new AppError(403, 'FORBIDDEN', 'Your role cannot access the quotes ledger');
    }

    sql += ' ORDER BY q.created_at DESC LIMIT 100';
    const result = await query(sql, params);

    // Also provide applicant choices for agents
    let applicants: unknown[] = [];
    if (user.role === 'agent') {
      const aRes = await query("SELECT id, full_name, email FROM users WHERE role = 'policyholder' AND active = TRUE ORDER BY full_name");
      applicants = aRes.rows;
    }

    res.json({ quotes: result.rows, applicants });
  } catch (err) {
    next(err);
  }
});

quotesRouter.post('/quotes', requireAuth, requireRole('policyholder', 'agent'), async (req, res, next) => {
  try {
    const input = createQuoteSchema.parse(req.body);
    const applicantUserId = req.user!.role === 'policyholder' ? req.user!.id : input.applicantUserId;
    if (!applicantUserId) {
      throw new AppError(400, 'APPLICANT_REQUIRED', 'Agents must select a policyholder applicant');
    }

    const applicantRes = await query<{ id: string; email: string; role: string }>(
      'SELECT id, email, role FROM users WHERE id = $1 AND active = TRUE',
      [applicantUserId]
    );
    const applicant = applicantRes.rows[0];
    if (!applicant || applicant.role !== 'policyholder') {
      throw new AppError(400, 'INVALID_APPLICANT', 'Applicant must be an active policyholder');
    }

    const prodRes = await query<{
      id: string;
      code: string;
      base_annual_rate: string;
      min_coverage: string;
      max_coverage: string;
    }>('SELECT id, code, base_annual_rate, min_coverage, max_coverage FROM products WHERE id = $1 AND active = TRUE', [
      input.productId,
    ]);
    const prod = prodRes.rows[0];
    if (!prod) throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Product not found');

    if (input.coverageAmount < Number(prod.min_coverage) || input.coverageAmount > Number(prod.max_coverage)) {
      throw new AppError(
        400,
        'COVERAGE_OUT_OF_RANGE',
        `Coverage amount must be between $${prod.min_coverage} and $${prod.max_coverage}`
      );
    }
    if (input.deductibleAmount >= input.coverageAmount) {
      throw new AppError(400, 'INVALID_DEDUCTIBLE', 'Deductible must be less than coverage amount');
    }

    const calc = await callPremiumEngine({
      product_code: prod.code,
      base_annual_rate: String(prod.base_annual_rate),
      coverage_amount: input.coverageAmount.toFixed(2),
      deductible_amount: input.deductibleAmount.toFixed(2),
      risk_tier: input.riskTier,
      term_months: input.termMonths,
      rule_version: input.ruleVersion,
    });

    const quoteNumber = `QTE-2026-${crypto.randomInt(2000, 9999)}`;
    const status = calc.requires_underwriting ? 'pending_underwriting' : 'quoted';

    const created = await withTransaction(async (db) => {
      const ins = await db.query<Record<string, unknown>>(
        `INSERT INTO quotes (
           quote_number, product_id, applicant_user_id, agent_user_id, coverage_amount, deductible_amount,
           risk_tier, term_months, calculated_premium, rule_version, input_hash, breakdown,
           requires_underwriting, status, expires_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb, $13, $14, NOW() + INTERVAL '30 days')
         RETURNING *`,
        [
          quoteNumber,
          prod.id,
          applicant.id,
          req.user!.role === 'agent' ? req.user!.id : null,
          input.coverageAmount.toFixed(2),
          input.deductibleAmount.toFixed(2),
          input.riskTier,
          input.termMonths,
          calc.total_premium,
          calc.rule_version,
          calc.input_hash,
          JSON.stringify(calc.breakdown),
          calc.requires_underwriting,
          status,
        ]
      );

      await recordAudit(db, {
        requestId: req.requestId,
        actorUserId: req.user!.id,
        actorRole: req.user!.role,
        action: 'quote.created',
        entityType: 'quote',
        entityId: String(ins.rows[0].id),
        afterState: { quoteNumber, status, calculatedPremium: calc.total_premium, ruleVersion: calc.rule_version },
      });

      await enqueueNotification(db, {
        eventType: 'quote.created',
        recipientEmail: applicant.email,
        channel: 'email',
        payload: { quoteNumber, status, totalPremium: calc.total_premium },
        idempotencyKey: `quote-created-${ins.rows[0].id}`,
      });

      return ins.rows[0];
    });

    res.status(201).json({ quote: created, calculation: calc });
  } catch (err) {
    next(err);
  }
});

quotesRouter.post('/quotes/:id/underwrite', requireAuth, requireRole('underwriter'), async (req, res, next) => {
  try {
    const body = z
      .object({
        decision: z.enum(['approve', 'decline']),
        notes: z.string().min(3).max(500),
      })
      .parse(req.body);

    const updated = await withTransaction(async (db) => {
      const qRes = await db.query<Record<string, unknown>>('SELECT * FROM quotes WHERE id = $1 FOR UPDATE', [req.params.id]);
      const quote = qRes.rows[0];
      if (!quote) throw new AppError(404, 'QUOTE_NOT_FOUND', 'Quote not found');
      if (quote.status !== 'pending_underwriting') {
        throw new AppError(409, 'INVALID_QUOTE_STATE', `Quote is '${quote.status}', not pending_underwriting`);
      }

      const nextStatus = body.decision === 'approve' ? 'approved' : 'declined';
      const up = await db.query<Record<string, unknown>>(
        `UPDATE quotes
         SET status = $1, underwriter_user_id = $2, underwriting_notes = $3, updated_at = NOW()
         WHERE id = $4
         RETURNING *`,
        [nextStatus, req.user!.id, body.notes, quote.id]
      );

      await recordAudit(db, {
        requestId: req.requestId,
        actorUserId: req.user!.id,
        actorRole: req.user!.role,
        action: `quote.underwrite_${body.decision}`,
        entityType: 'quote',
        entityId: String(quote.id),
        beforeState: { status: quote.status },
        afterState: { status: nextStatus, notes: body.notes },
      });

      return up.rows[0];
    });

    res.json({ quote: updated });
  } catch (err) {
    next(err);
  }
});

quotesRouter.post('/quotes/:id/bind', requireAuth, requireRole('policyholder', 'agent'), async (req, res, next) => {
  try {
    const result = await withTransaction(async (db) => {
      const qRes = await db.query<Record<string, unknown>>('SELECT * FROM quotes WHERE id = $1 FOR UPDATE', [req.params.id]);
      const quote = qRes.rows[0];
      if (!quote) throw new AppError(404, 'QUOTE_NOT_FOUND', 'Quote not found');

      if (req.user!.role === 'policyholder' && quote.applicant_user_id !== req.user!.id) {
        throw new AppError(403, 'FORBIDDEN', 'You can only bind your own quotes');
      }
      if (!['quoted', 'approved'].includes(String(quote.status))) {
        throw new AppError(409, 'QUOTE_NOT_BINDABLE', `Quote status '${quote.status}' cannot be bound into a policy`);
      }

      const applicantRes = await db.query<{ full_name: string; email: string; national_id_masked: string | null }>(
        'SELECT full_name, email, national_id_masked FROM users WHERE id = $1',
        [quote.applicant_user_id]
      );
      const applicant = applicantRes.rows[0];

      const prodRes = await db.query<{ name: string; covered_perils: string[]; exclusions: string[] }>(
        'SELECT name, covered_perils, exclusions FROM products WHERE id = $1',
        [quote.product_id]
      );
      const prod = prodRes.rows[0];

      const policyNumber = `POL-2026-${crypto.randomInt(2000, 9999)}`;
      const effDate = new Date().toISOString().slice(0, 10);
      const exp = new Date();
      exp.setMonth(exp.getMonth() + Number(quote.term_months));
      const expDate = exp.toISOString().slice(0, 10);

      const polIns = await db.query<Record<string, unknown>>(
        `INSERT INTO policies (
           policy_number, quote_id, product_id, policyholder_id, agent_id, underwriter_id,
           insured_party_name, insured_party_id_masked, coverage_limit, deductible_amount,
           annual_premium, effective_date, expiry_date, status, rule_version
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 'active', $14)
         RETURNING *`,
        [
          policyNumber,
          quote.id,
          quote.product_id,
          quote.applicant_user_id,
          quote.agent_user_id,
          quote.underwriter_user_id,
          applicant.full_name,
          applicant.national_id_masked ?? '***-**-0000',
          quote.coverage_amount,
          quote.deductible_amount,
          quote.calculated_premium,
          effDate,
          expDate,
          quote.rule_version,
        ]
      );
      const policy = polIns.rows[0];

      for (const peril of prod.covered_perils) {
        await db.query(
          `INSERT INTO policy_coverages (policy_id, peril_code, peril_name, sublimit_amount, deductible_amount, excluded)
           VALUES ($1, $2, $3, $4, $5, FALSE)`,
          [policy.id, peril, peril.replace(/_/g, ' '), quote.coverage_amount, quote.deductible_amount]
        );
      }
      for (const excl of prod.exclusions) {
        await db.query(
          `INSERT INTO policy_coverages (policy_id, peril_code, peril_name, sublimit_amount, deductible_amount, excluded)
           VALUES ($1, $2, $3, 0.00, 0.00, TRUE) ON CONFLICT DO NOTHING`,
          [policy.id, excl, excl.replace(/_/g, ' ')]
        );
      }

      const invoiceNumber = `INV-2026-${crypto.randomInt(2000, 9999)}`;
      const invIns = await db.query<Record<string, unknown>>(
        `INSERT INTO billing_invoices (invoice_number, policy_id, policyholder_id, invoice_type, description, amount_due, due_date, status)
         VALUES ($1, $2, $3, 'initial_premium', $4, $5, $6, 'unpaid')
         RETURNING *`,
        [
          invoiceNumber,
          policy.id,
          quote.applicant_user_id,
          `Initial premium for ${policyNumber} (${prod.name})`,
          quote.calculated_premium,
          effDate,
        ]
      );

      await db.query(`UPDATE quotes SET status = 'bound', updated_at = NOW() WHERE id = $1`, [quote.id]);

      await recordAudit(db, {
        requestId: req.requestId,
        actorUserId: req.user!.id,
        actorRole: req.user!.role,
        action: 'policy.bound',
        entityType: 'policy',
        entityId: String(policy.id),
        afterState: { policyNumber, invoiceNumber, premium: quote.calculated_premium },
      });

      await enqueueNotification(db, {
        eventType: 'policy.bound',
        recipientEmail: applicant.email,
        channel: 'email',
        payload: { policyNumber, invoiceNumber, amountDue: quote.calculated_premium },
        idempotencyKey: `policy-bound-${policy.id}`,
      });

      return { policy, invoice: invIns.rows[0] };
    });

    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});
