import { env } from '../config/env.js';
import { query, type DbClient } from '../db/pool.js';

export interface NotificationParams {
  eventType: string;
  recipientEmail: string;
  channel: 'email' | 'sms';
  payload: Record<string, unknown>;
  idempotencyKey: string;
  forceFail?: boolean;
}

export async function enqueueNotification(db: DbClient, params: NotificationParams): Promise<void> {
  const shouldFail = Boolean(params.forceFail || env.simulateOutboxOutage);
  const status = shouldFail ? 'dead_letter' : 'sent';
  const attempts = shouldFail ? 3 : 1;
  const lastError = shouldFail ? 'Simulated email/SMS sandbox timeout (504)' : null;

  await db.query(
    `INSERT INTO notification_outbox (event_type, recipient_email, channel, payload, idempotency_key, status, attempts, last_error, sent_at)
     VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8, CASE WHEN $6 = 'sent' THEN NOW() ELSE NULL END)
     ON CONFLICT (idempotency_key) DO NOTHING`,
    [
      params.eventType,
      params.recipientEmail,
      params.channel,
      JSON.stringify(params.payload),
      params.idempotencyKey,
      status,
      attempts,
      lastError,
    ]
  );
}

export async function replayOutboxMessage(outboxId: string): Promise<{ replayed: boolean; row?: Record<string, unknown> }> {
  const res = await query<Record<string, unknown>>(
    `UPDATE notification_outbox
     SET status = 'sent', attempts = attempts + 1, last_error = NULL, sent_at = NOW()
     WHERE id = $1 AND status IN ('pending', 'dead_letter')
     RETURNING *`,
    [outboxId]
  );
  if (res.rowCount === 0) return { replayed: false };
  return { replayed: true, row: res.rows[0] };
}
