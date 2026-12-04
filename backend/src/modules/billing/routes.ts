import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { query, withTransaction } from '../../db/pool.js';
import { requireAuth, requireRole } from '../../middleware/auth.js';
import { AppError } from '../../middleware/errorHandler.js';
import { recordAudit } from '../../services/audit.js';
import { enqueueNotification } from '../../services/outbox.js';

export const billingRouter = Router();

billingRouter.get(
  '/billing/invoices',
  requireAuth,
  requireRole('policyholder', 'agent', 'finance_officer', 'administrator'),
  async (req, res, next) => {
    try {
      const user = req.user!;
      let sql = `
        SELECT b.*, p.policy_number, u.full_name AS policyholder_name, u.email AS policyholder_email
        FROM billing_invoices b
        JOIN policies p ON p.id = b.policy_id
        JOIN users u ON u.id = b.policyholder_id
      `;
      const params: unknown[] = [];
      if (user.role === 'policyholder') {
        sql += ' WHERE b.policyholder_id = $1';
        params.push(user.id);
      }
      sql += ' ORDER BY b.created_at DESC LIMIT 100';
      const result = await query(sql, params);
      res.json({ invoices: result.rows });
    } catch (err) {
      next(err);
    }
  }
);

billingRouter.post(
  '/billing/invoices/:id/pay',
  requireAuth,
  requireRole('policyholder', 'agent', 'finance_officer'),
  async (req, res, next) => {
    try {
      const body = z
        .object({
          paymentMethod: z.enum(['card_sandbox', 'ach_sandbox', 'wire_confirmed']).default('card_sandbox'),
          referenceNote: z.string().max(200).optional(),
        })
        .parse(req.body ?? {});

      const paidInvoice = await withTransaction(async (db) => {
        const invRes = await db.query<Record<string, unknown>>(
          'SELECT * FROM billing_invoices WHERE id = $1 FOR UPDATE',
          [req.params.id]
        );
        const inv = invRes.rows[0];
        if (!inv) throw new AppError(404, 'INVOICE_NOT_FOUND', 'Billing invoice not found');

        if (req.user!.role === 'policyholder' && inv.policyholder_id !== req.user!.id) {
          throw new AppError(403, 'FORBIDDEN', 'You can only pay your own billing invoices');
        }
        if (inv.status === 'paid') {
          throw new AppError(409, 'ALREADY_PAID', 'This invoice has already been paid');
        }
        if (inv.status === 'void') {
          throw new AppError(409, 'INVOICE_VOID', 'Void invoices cannot be paid');
        }

        const paymentRef = `PAY-SBX-${crypto.randomInt(10000, 99999)}`;
        const receiptCode = `RCPT-2026-${crypto.randomInt(2000, 9999)}`;

        const up = await db.query<Record<string, unknown>>(
          `UPDATE billing_invoices
           SET status = 'paid', amount_paid = amount_due, paid_at = NOW(), payment_ref = $1, receipt_code = $2, confirmed_by = $3
           WHERE id = $4
           RETURNING *`,
          [paymentRef, receiptCode, req.user!.id, inv.id]
        );

        const holderRes = await db.query<{ email: string }>('SELECT email FROM users WHERE id = $1', [inv.policyholder_id]);
        const holderEmail = holderRes.rows[0]?.email ?? 'policyholder@insurecore.demo';

        await recordAudit(db, {
          requestId: req.requestId,
          actorUserId: req.user!.id,
          actorRole: req.user!.role,
          action: 'billing.invoice_paid',
          entityType: 'billing_invoice',
          entityId: String(inv.id),
          beforeState: { status: inv.status },
          afterState: {
            status: 'paid',
            paymentRef,
            receiptCode,
            paymentMethod: body.paymentMethod,
            note: body.referenceNote,
          },
        });

        await enqueueNotification(db, {
          eventType: 'billing.receipt',
          recipientEmail: holderEmail,
          channel: 'email',
          payload: {
            invoiceNumber: inv.invoice_number,
            amountPaid: inv.amount_due,
            receiptCode,
            paymentRef,
          },
          idempotencyKey: `billing-paid-${inv.id}`,
        });

        return up.rows[0];
      });

      res.json({ invoice: paidInvoice });
    } catch (err) {
      next(err);
    }
  }
);
