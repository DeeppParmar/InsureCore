import { createApp } from './app.js';
import { env } from './config/env.js';
import { closeDb, ensureDbReady } from './db/pool.js';
import { logger } from './utils/logger.js';

const app = createApp();

ensureDbReady()
  .then(() => {
    const server = app.listen(env.port, () => {
      logger.info({ port: env.port }, 'InsureCore backend API listening');
    });

    const shutdown = async (signal: string) => {
      logger.info({ signal }, 'Graceful shutdown initiated');
      server.close(async () => {
        await closeDb();
        process.exit(0);
      });
    };

    process.on('SIGINT', () => void shutdown('SIGINT'));
    process.on('SIGTERM', () => void shutdown('SIGTERM'));
  })
  .catch((err) => {
    logger.fatal({ err: err instanceof Error ? err.message : String(err) }, 'Failed to start InsureCore backend');
    process.exit(1);
  });
