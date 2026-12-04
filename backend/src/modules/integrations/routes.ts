import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { query, withTransaction } from '../../db/pool.js';
import { AppError } from '../../middleware/errorHandler.js';
import { recordAudit } from '../../services/audit.js';
import { verifyHmacSignature } from '../../utils/crypto.js';

export const integrationsRouter = Router();

const paymentWebhookSchema = z.object({
  eventId: z.string().min(4).max(128),
  type: z.enum(['payment.succeeded', 'payment.failed', 'identity.updated']),
  invoiceNumber: z.string().optional(),
  amount: z.string().optional(),
});

integrationsRouter.post('/integrations/webhooks/payment', async (req, res, next) => {
  try {
    const sig = req.header('x-insurecore-signature');
    const rawBody = JSON.stringify(req.body ?? {});
    const valid = verifyHmacSignature(rawBody, sig);

    if (!valid) {
      await query(
        `INSERT INTO webhook_events (source, event_id, signature_valid, payload)
         VALUES ('payment_sandbox', $1, FALSE, $2::jsonb) ON CONFLICT (event_id) DO NOTHING`,
        [`invalid-${crypto.randomUUID()}`, rawBody]
      );
      throw new AppError(401, 'INVALID_WEBHOOK_SIGNATURE', 'HMAC-SHA256 webhook signature verification failed');
    }

    const body = paymentWebhookSchema.parse(req.body);

    const outcome = await withTransaction(async (db) => {
      const existing = await db.query('SELECT * FROM webhook_events WHERE event_id = $1', [body.eventId]);
      if (existing.rowCount > 0) {
        return { duplicate: true, event: existing.rows[0] };
      }

      const ins = await db.query<Record<string, unknown>>(
        `INSERT INTO webhook_events (source, event_id, signature_valid, payload)
         VALUES ('payment_sandbox', $1, TRUE, $2::jsonb)
         RETURNING *`,
        [body.eventId, rawBody]
      );

      if (body.type === 'payment.succeeded' && body.invoiceNumber) {
        await db.query(
          `UPDATE billing_invoices
           SET status = 'paid', amount_paid = amount_due, paid_at = NOW(), payment_ref = $1, receipt_code = COALESCE(receipt_code, $2)
           WHERE invoice_number = $3 AND status = 'unpaid'`,
          [body.eventId, `RCPT-WH-${crypto.randomInt(1000, 9999)}`, body.invoiceNumber]
        );
      }

      await recordAudit(db, {
        requestId: req.requestId,
        actorUserId: null,
        actorRole: 'webhook_sandbox',
        action: `webhook.${body.type}`,
        entityType: 'webhook_event',
        entityId: String(ins.rows[0].id),
        afterState: { eventId: body.eventId, invoiceNumber: body.invoiceNumber },
      });

      return { duplicate: false, event: ins.rows[0] };
    });

    res.status(outcome.duplicate ? 200 : 201).json(outcome);
  } catch (err) {
    next(err);
  }
});
