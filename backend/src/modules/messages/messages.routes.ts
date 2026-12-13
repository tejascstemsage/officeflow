import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../../db/pool.js';
import { authenticate } from '../../middleware/auth.js';
import { publish } from '../../services/realtime.js';
import { ah } from '../../utils/async.js';
import { forbidden, notFound } from '../../utils/http.js';

/**
 * Direct messages: short one-to-one chat between any two active members of the same organization.
 * - Never emailed and no notifications are created; new messages reach the other person live.
 * - Only the two participants can read a conversation. There is no admin view of other people's chats.
 */
export const messagesRouter = Router();
messagesRouter.use(authenticate);

const uuid = z.string().uuid({ error: 'Not found' });
const pair = (x: string, y: string) => (x < y ? [x, y] as const : [y, x] as const);

/** The other person, who must be an active member of the caller's organization. */
async function contact(orgId: string, meId: string, id: string) {
  if (!uuid.safeParse(id).success || id === meId) throw notFound('Person not found');
  const { rows } = await pool.query(
    `select u.id, p.full_name, p.designation, u.role, u.status, p.avatar_path is not null as has_avatar
       from users u join employee_profiles p on p.user_id = u.id
      where u.id = $1 and u.organization_id = $2 and u.deleted_at is null`,
    [id, orgId],
  );
  if (!rows[0]) throw notFound('Person not found');
  return rows[0] as { id: string; full_name: string; designation: string | null; role: string; status: string; has_avatar: boolean };
}

// ---------- People you can message ----------
messagesRouter.get(
  '/contacts',
  ah(async (req, res) => {
    const me = req.user!;
    const { rows } = await pool.query(
      `select u.id, p.full_name, p.designation, u.role, p.avatar_path is not null as has_avatar
         from users u join employee_profiles p on p.user_id = u.id
        where u.organization_id = $1 and u.deleted_at is null and u.status = 'ACTIVE' and u.id <> $2
        order by (u.role = 'SUPER_ADMIN') desc, p.full_name`,
      [me.organizationId, me.id],
    );
    res.json({ data: rows });
  }),
);

// ---------- Your conversations, newest first, with unread counts ----------
messagesRouter.get(
  '/conversations',
  ah(async (req, res) => {
    const me = req.user!;
    const { rows } = await pool.query(
      `select c.id, other.id as user_id, p.full_name, p.designation, other.role, other.status,
              p.avatar_path is not null as has_avatar, c.last_message_at,
              last.body as last_body, last.sender_id = $1 as last_from_me,
              (select count(*)::int from messages m where m.conversation_id = c.id and m.sender_id <> $1
                  and m.created_at > case when c.user_a = $1 then c.a_read_at else c.b_read_at end) as unread
         from conversations c
         join users other on other.id = case when c.user_a = $1 then c.user_b else c.user_a end
         join employee_profiles p on p.user_id = other.id
         left join lateral (select body, sender_id from messages m where m.conversation_id = c.id order by created_at desc limit 1) last on true
        where (c.user_a = $1 or c.user_b = $1) and c.last_message_at is not null and other.deleted_at is null
        order by c.last_message_at desc
        limit 200`,
      [me.id],
    );
    res.json({ data: rows });
  }),
);

// ---------- Total unread (for the badge) ----------
messagesRouter.get(
  '/unread-count',
  ah(async (req, res) => {
    const me = req.user!;
    const { rows } = await pool.query(
      `select count(*)::int as unread from conversations c join messages m on m.conversation_id = c.id
        where (c.user_a = $1 or c.user_b = $1) and m.sender_id <> $1
          and m.created_at > case when c.user_a = $1 then c.a_read_at else c.b_read_at end`,
      [me.id],
    );
    res.json({ data: rows[0] });
  }),
);

// ---------- One conversation (by the other person's id) ----------
messagesRouter.get(
  '/with/:userId',
  ah(async (req, res) => {
    const me = req.user!;
    const q = z.object({ before: z.string().datetime({ offset: true }).optional(), limit: z.coerce.number().int().min(1).max(100).default(50) }).parse(req.query);
    const other = await contact(me.organizationId, me.id, req.params.userId!);
    const [a, b] = pair(me.id, other.id);
    const { rows: conv } = await pool.query(
      `select id, case when user_a = $3 then b_read_at else a_read_at end as other_read_at
         from conversations where organization_id = $1 and user_a = $2 and user_b = $4`,
      [me.organizationId, a, me.id, b],
    );
    let messages: unknown[] = [];
    let hasMore = false;
    if (conv[0]) {
      const { rows } = await pool.query(
        `select id, sender_id, body, created_at from messages
          where conversation_id = $1 ${q.before ? 'and created_at < $3' : ''}
          order by created_at desc limit $2`,
        q.before ? [conv[0].id, q.limit + 1, q.before] : [conv[0].id, q.limit + 1],
      );
      hasMore = rows.length > q.limit;
      messages = rows.slice(0, q.limit).reverse();
    }
    res.json({ data: { user: other, messages, hasMore, otherReadAt: conv[0]?.other_read_at ?? null } });
  }),
);

// ---------- Send ----------
messagesRouter.post(
  '/with/:userId',
  ah(async (req, res) => {
    const me = req.user!;
    const { body } = z.object({
      body: z.string({ error: 'Type a message' }).transform((s) => s.trim()).pipe(z.string().min(1, { error: 'Type a message' }).max(2000, { error: 'Messages can be up to 2,000 characters' })),
    }).parse(req.body);
    const other = await contact(me.organizationId, me.id, req.params.userId!);
    if (other.status !== 'ACTIVE') throw forbidden('This person can’t receive messages right now');
    const [a, b] = pair(me.id, other.id);
    const client = await pool.connect();
    try {
      await client.query('begin');
      const { rows: conv } = await client.query(
        `insert into conversations (organization_id, user_a, user_b) values ($1, $2, $3)
         on conflict (organization_id, user_a, user_b) do update set user_a = excluded.user_a
         returning id`,
        [me.organizationId, a, b],
      );
      const { rows } = await client.query(
        `insert into messages (conversation_id, sender_id, body) values ($1, $2, $3) returning id, sender_id, body, created_at`,
        [conv[0].id, me.id, body],
      );
      // Sending means you've read everything before it.
      await client.query(
        `update conversations set last_message_at = $2,
                a_read_at = case when user_a = $3 then $2 else a_read_at end,
                b_read_at = case when user_b = $3 then $2 else b_read_at end
          where id = $1`,
        [conv[0].id, rows[0].created_at, me.id],
      );
      await client.query('commit');
      publish({ userIds: [me.id, other.id], topic: 'messages' });
      res.status(201).json({ data: rows[0] });
    } catch (e) {
      await client.query('rollback');
      throw e;
    } finally {
      client.release();
    }
  }),
);

// ---------- Mark read ----------
messagesRouter.post(
  '/with/:userId/read',
  ah(async (req, res) => {
    const me = req.user!;
    if (!uuid.safeParse(req.params.userId).success) throw notFound('Person not found');
    const [a, b] = pair(me.id, req.params.userId!);
    const { rowCount } = await pool.query(
      `update conversations set a_read_at = case when user_a = $3 then now() else a_read_at end,
                                b_read_at = case when user_b = $3 then now() else b_read_at end
        where organization_id = $1 and user_a = $2 and user_b = $4`,
      [me.organizationId, a, me.id, b],
    );
    // Your other open screens clear their badge; the sender sees "Seen".
    if (rowCount) publish({ userIds: [me.id, req.params.userId!], topic: 'messages' });
    res.json({ data: { ok: true } });
  }),
);

// ---------- Delete your own message ----------
messagesRouter.delete(
  '/:id',
  ah(async (req, res) => {
    const me = req.user!;
    if (!uuid.safeParse(req.params.id).success) throw notFound('Message not found');
    const { rows } = await pool.query(
      `delete from messages m using conversations c
        where m.id = $1 and m.conversation_id = c.id and m.sender_id = $2
        returning c.id as conversation_id, c.user_a, c.user_b`,
      [req.params.id, me.id],
    );
    if (!rows[0]) throw notFound('Message not found');
    const { conversation_id, user_a, user_b } = rows[0];
    await pool.query(
      `update conversations set last_message_at = (select max(created_at) from messages where conversation_id = $1) where id = $1`,
      [conversation_id],
    );
    publish({ userIds: [user_a, user_b], topic: 'messages' });
    res.status(204).end();
  }),
);

