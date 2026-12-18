import { randomUUID } from 'node:crypto';
import { Router, type RequestHandler, type Response } from 'express';
import { authenticate } from '../middleware/auth.js';

/**
 * Live updates for the website and the mobile apps (Server-Sent Events).
 *
 * Every signed-in screen keeps one connection open to GET /api/v1/events. When something changes,
 * the server sends a short hint such as `{"topic":"tasks"}`, never the data itself, and the screen
 * re-fetches what it shows through the normal, permission-checked API. Nobody can see anything
 * through this channel that they couldn't already load.
 *
 * Connections live in this process. That is fine for a single Render instance; if you ever run several,
 * swap `publish` for Postgres LISTEN/NOTIFY so every instance hears every change.
 */
export type Topic = 'tasks' | 'notifications' | 'people' | 'settings' | 'messages' | 'attendance';
interface Client { res: Response; orgId: string; userId: string }

const clients = new Map<string, Client>();
const HEARTBEAT_MS = 25_000;
const MAX_CONNECTION_MS = 10 * 60_000; // reconnect regularly so a revoked session can't keep listening

export function publish(e: { orgId?: string; userIds?: string[]; topic: Topic }) {
  const msg = `event: change\ndata: ${JSON.stringify({ topic: e.topic })}\n\n`;
  for (const c of clients.values()) {
    if (e.userIds ? e.userIds.includes(c.userId) : c.orgId === e.orgId) c.res.write(msg);
  }
}

export const connectedClients = () => clients.size;

export const eventsRouter = Router();
eventsRouter.get('/', authenticate, (req, res) => {
  const id = randomUUID();
  const me = req.user!;
  res.status(200).set({
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no', // tell proxies not to hold the stream back
  });
  res.flushHeaders();
  res.write(`retry: 3000\nevent: ready\ndata: {}\n\n`);
  clients.set(id, { res, orgId: me.organizationId, userId: me.id });

  const beat = setInterval(() => res.write(`: ping\n\n`), HEARTBEAT_MS);
  const limit = setTimeout(() => res.end(), MAX_CONNECTION_MS);
  const close = () => { clearInterval(beat); clearTimeout(limit); clients.delete(id); };
  req.on('close', close);
  res.on('close', close);
});

const topicFor = (path: string): Topic | null => {
  if (/^\/(tasks|assignments)\b/.test(path)) return 'tasks';
  if (/^\/(users|me)\b/.test(path)) return 'people';
  if (/^\/notifications\b/.test(path)) return 'notifications';
  if (/^\/settings\b/.test(path)) return 'settings';
  // /messages announces itself, only to the two people in the chat.
  return null;
};

/** After any successful change (POST/PATCH/PUT/DELETE), tell every open screen in the organization. */
export const broadcastChanges: RequestHandler = (req, res, next) => {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
  const path = req.path;
  res.on('finish', () => {
    const me = req.user;
    if (!me || res.statusCode >= 400) return;
    const topic = topicFor(path);
    if (!topic) return;
    // Reading/clearing your own notifications only matters to your own screens.
    if (topic === 'notifications') publish({ userIds: [me.id], topic });
    else publish({ orgId: me.organizationId, topic });
  });
  next();
};
