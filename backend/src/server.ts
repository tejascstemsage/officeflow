import { createApp } from './app.js';
import { env } from './config/env.js';
import { pool } from './db/pool.js';
import { logger } from './utils/logger.js';
import { startOutboxWorker, stopOutboxWorker } from './modules/notifications/outbox.js';
import { startReminderScheduler, stopReminderScheduler } from './modules/notifications/scheduler.js';

const server = createApp().listen(env.PORT, () => {
  logger.info(`OfficeFlow API listening on :${env.PORT}`);
  // Background jobs: email/WhatsApp delivery with retries, and deadline/overdue reminders.
  startOutboxWorker();
  startReminderScheduler();
});

function shutdown(signal: string) {
  logger.info(`${signal} received, shutting down`);
  stopOutboxWorker();
  stopReminderScheduler();
  server.close(() => void pool.end().then(() => process.exit(0)));
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
