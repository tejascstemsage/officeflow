import compression from 'compression';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import { pinoHttp } from 'pino-http';
import { corsOrigins, env, features } from './config/env.js';

/** Origins of the Android (https://localhost) and iPhone (capacitor://localhost) apps. */
const NATIVE_ORIGINS = ['https://localhost', 'capacitor://localhost'];
import { pool } from './db/pool.js';
import { errorHandler, notFoundHandler } from './middleware/error.js';
import { logger } from './utils/logger.js';
import { authRouter } from './modules/auth/auth.routes.js';
import { meRouter } from './modules/me/me.routes.js';
import { usersRouter } from './modules/users/users.routes.js';
import { tasksRouter } from './modules/tasks/tasks.routes.js';
import { assignmentsRouter } from './modules/tasks/assignments.routes.js';
import { dashboardRouter } from './modules/dashboard/dashboard.routes.js';
import { inspectRouter } from './modules/dashboard/inspect.routes.js';
import { notificationsRouter } from './modules/notifications/notifications.routes.js';
import { settingsRouter } from './modules/notifications/settings.routes.js';
import { analyticsRouter } from './modules/analytics/analytics.routes.js';
import { calendarRouter } from './modules/analytics/calendar.routes.js';
import { searchRouter } from './modules/analytics/search.routes.js';
import { auditRouter } from './modules/audit/audit.routes.js';
import { broadcastChanges, eventsRouter } from './services/realtime.js';
import { messagesRouter } from './modules/messages/messages.routes.js';
import { attendanceRouter } from './modules/attendance/attendance.routes.js';

export function createApp() {
  const app = express();
  app.set('trust proxy', env.TRUST_PROXY); // Render's load balancer (+ the frontend's /api proxy, if used)
  app.disable('x-powered-by');
  app.use(helmet());
  // gzip JSON/CSV responses — much smaller payloads on slow connections. The live-updates stream must not be buffered.
  app.use(compression({ filter: (req, res) => !req.path.endsWith('/events') && compression.filter(req, res) }));
  app.use(
    cors({
      origin: (origin, cb) => cb(null, !origin || corsOrigins.includes(origin) || NATIVE_ORIGINS.includes(origin)),
      credentials: true,
      allowedHeaders: ['Content-Type', 'Authorization', 'X-OfficeFlow', 'X-OfficeFlow-Native', 'X-Refresh-Token'],
      exposedHeaders: ['X-Refresh-Token', 'Content-Disposition'],
    }),
  );
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());
  if (env.NODE_ENV !== 'test') app.use(pinoHttp({ logger }));
  app.use('/api', rateLimit({ windowMs: 60_000, limit: 300, standardHeaders: 'draft-7', legacyHeaders: false }));

  app.get('/health', async (_req, res) => {
    let db = 'down';
    try {
      await pool.query('select 1');
      db = 'up';
    } catch {
      /* reported below */
    }
    res.status(db === 'up' ? 200 : 503).json({ status: db === 'up' ? 'ok' : 'degraded', db, features });
  });

  const api = express.Router();
  api.use(broadcastChanges);
  api.use('/events', eventsRouter);
  api.use('/auth', authRouter);
  api.use('/me', meRouter);
  api.use('/users', usersRouter);
  api.use('/tasks', tasksRouter);
  api.use('/assignments', assignmentsRouter);
  api.use('/dashboard', dashboardRouter);
  api.use('/inspect', inspectRouter);
  api.use('/notifications', notificationsRouter);
  api.use('/settings', settingsRouter);
  api.use('/analytics', analyticsRouter);
  api.use('/calendar', calendarRouter);
  api.use('/search', searchRouter);
  api.use('/audit-logs', auditRouter);
  api.use('/messages', messagesRouter);
  api.use('/attendance', attendanceRouter);
  // Phase 3+: users, tasks, notifications, analytics...
  app.use('/api/v1', api);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
