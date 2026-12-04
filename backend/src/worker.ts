import { closeDb, ensureDbReady, query } from './db/pool.js';
import { logger } from './utils/logger.js';

let running = true;

async function processPendingOutbox(): Promise<void> {
  const pending = await query<{ id: string; attempts: number }>(
    `SELECT id, attempts FROM notification_outbox WHERE status = 'pending' AND next_retry_at <= NOW() LIMIT 20`
  );
  for (const row of pending.rows) {
    if (row.attempts >= 3) {
      await query(
        `UPDATE notification_outbox SET status = 'dead_letter', last_error = 'Max retry attempts exceeded' WHERE id = $1`,
        [row.id]
      );
    } else {
      await query(
        `UPDATE notification_outbox SET status = 'sent', attempts = attempts + 1, sent_at = NOW() WHERE id = $1`,
        [row.id]
      );
    }
  }
}

async function runWorker(): Promise<void> {
  await ensureDbReady();
  logger.info('InsureCore document & outbox worker started');

  const interval = setInterval(() => {
    if (!running) return;
    processPendingOutbox().catch((err) => {
      logger.error({ err: err instanceof Error ? err.message : String(err) }, 'Outbox worker iteration failed');
    });
  }, 5000);

  const stop = async () => {
    running = false;
    clearInterval(interval);
    await closeDb();
    process.exit(0);
  };

  process.on('SIGINT', () => void stop());
  process.on('SIGTERM', () => void stop());
}

runWorker().catch((err) => {
  logger.fatal({ err: err instanceof Error ? err.message : String(err) }, 'Worker crashed');
  process.exit(1);
});
