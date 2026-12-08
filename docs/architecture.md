# OFFICEFLOW — Architecture

## 1. System overview

```
 Browser (React SPA on Vercel)
    │  HTTPS, JSON, Authorization: Bearer <access JWT, 15 min>
    │  httpOnly Secure cookie: refresh token (rotating, 30 days)
    ▼
 Express API (Node 22 + TypeScript on Render)
    ├─ helmet, CORS allowlist, rate limiting, Zod validation
    ├─ authenticate → load user (status + token_version checked every request)
    ├─ authorize   → role scope + hierarchical resource checks (policy layer)
    ├─ services    → business rules, transactions, activity + audit logging
    ├─ notification outbox worker (in-process, SKIP LOCKED queue)
    └─ scheduler (deadline reminders, overdue alerts, monthly snapshots)
    │
    ├──► Supabase Postgres (pg pool, server-only connection string)
    ├──► Supabase Storage (private bucket, service key server-side only,
    │    short-lived signed URLs issued after an authorization check)
    ├──► Email provider (Resend or Brevo via adapter; optional SMTP)
    └──► WhatsApp Cloud API (optional; disabled when env vars are absent)
```

**Key decisions**

| Decision | Choice | Why |
|---|---|---|
| Auth | Custom JWT in Express, Argon2id password hashes | Spec requires backend-enforced auth with refresh rotation; keeps Supabase as plain Postgres + Storage so the API is the single policy point. |
| DB access | `pg` + hand-written SQL (parameterized) | No ORM lock-in; analytics need hand-tuned aggregate SQL anyway. All queries parameterized → no SQL injection. |
| Migrations | Plain `.sql` files + tiny runner (`schema_migrations` table) | Works identically against local Postgres and Supabase. |
| Direct DB from browser | **Never.** RLS enabled with zero policies | Even a leaked anon key reads nothing. |
| Assignment model | `tasks` (1) → `task_assignments` (N), status/progress per assignment | Supports multi-assignee tasks; each person's progress and on-time record is independent; analytics count assignments, so nothing is counted twice. |
| Hierarchy | `users.manager_id` adjacency list | 3 fixed levels today, unlimited breadth; recursive CTE handles deeper trees later. The spec's `user_hierarchy` and `roles` tables are folded into `users` (documented deviation, not a dropped feature). |
| Overdue | Computed (`deadline_at < now() AND status <> COMPLETED`), never stored | No manually editable "DEAD" status, per spec. |
| Async work | Postgres outbox (`notification_delivery_logs`) + in-process worker | No paid queue (Redis) needed; retries with backoff; unique (notification, channel) prevents duplicates. |
| Realtime | TanStack Query polling (notifications 30 s, dashboards 60 s) | Free-tier friendly; Render free instances sleep, so websockets add little. |
| Hosting topology | Web app serves `/api/*` as a proxy to Render | Keeps the refresh cookie first-party (Safari/iOS block third-party cookies); one origin for CSP |

## 2. Permission matrix

Scopes: **ORG_ADMIN** (admin management UI), **INSPECT** (admin read-only views of an employee's area), **SELF**, **TEAM** (an employee's direct sub-users).

| Capability | Super Admin | Employee | Sub-user |
|---|---|---|---|
| Org dashboard, all tasks, audit logs, org settings | ✅ ORG_ADMIN | ❌ | ❌ |
| Create / edit / deactivate / soft-delete employees | ✅ | ❌ | ❌ |
| Create / edit / deactivate own sub-users | ✅ (any, via admin UI) | ✅ TEAM only | ❌ |
| Create task | ✅ for employees | ✅ for own active sub-users only | ❌ |
| Delete / reassign task | ✅ org-level tasks it created, via admin UI | ✅ tasks it created | ❌ |
| Edit task details (title, deadline…) | ✅ tasks it created | ✅ tasks it created | ❌ |
| Acknowledge / accept / start / progress / block / complete | Only on assignments where they are the assignee | Own assignments only | Own assignments only |
| View task | All (ORG_ADMIN or INSPECT) | Created by them, assigned to them, or assigned to their sub-users | Assigned to them |
| Inspect an employee's dashboard & team | ✅ **read-only** (INSPECT: GET-only router, no mutation routes mounted) | ❌ | ❌ |
| Team analytics | All | Own team | ❌ |
| Download attachment | If they can view the task | Same | Same |
| Change own role / manager | ❌ (no endpoint accepts it from self) | ❌ | ❌ |

**Assignee vs manager distinction (spec §8):** progress, status and acknowledgement are writable *only* by the assignee. A task creator manages the task (edit details, reassign, delete) but cannot fake the assignee's progress. The inspection router is mounted as GET-only, so read-only is enforced by the backend, not just hidden buttons.

## 3. API architecture (REST, `/api/v1`)

```
GET  /health                         liveness + DB check
POST /auth/login | /auth/refresh | /auth/logout
POST /auth/invitations/accept        token + new password
POST /auth/password/forgot | /auth/password/reset
POST /auth/password/change
GET  /me                             current user + profile

GET/POST        /users               (admin: employees; employee: own sub-users)
GET/PATCH       /users/:id
POST            /users/:id/deactivate | /activate | /resend-invite
DELETE          /users/:id           (admin; soft delete)

GET/POST        /tasks               server-side filters + pagination
GET/PATCH/DELETE /tasks/:id
POST            /tasks/:id/reassign
POST            /tasks/:id/attachments        multipart, validated
POST            /tasks/:id/links              Google Drive link
GET             /attachments/:id/url          signed URL after authz
GET             /tasks/:id/activity
POST            /assignments/:id/read | /accept | /start | /progress | /block | /unblock | /complete

GET  /dashboard/admin  /dashboard/me  /dashboard/team
GET  /inspect/employees/:id/(summary|tasks|team|activity|performance)   GET only
GET  /analytics/monthly?month=&year=&userId=
GET  /analytics/trend?from=&to=
GET  /reports/monthly.csv  /reports/monthly.pdf
GET  /calendar?from=&to=&userId=&priority=
GET  /search?q=
GET  /notifications  POST /notifications/:id/read  POST /notifications/read-all
GET/PUT /notification-preferences
GET  /audit-logs
GET/PUT /settings/organization
```

Response envelope: `{ data, meta? }` on success, `{ error: { code, message, details? } }` on failure. IDs are UUIDs; authorization always re-checks ownership (IDOR protection), never trusting IDs from the client.

## 4. Analytics rules (documented denominator)

Unit of counting = **one active assignment** (a task given to two people counts once per person, never twice for the same person).

For month M:
- **Assigned in M** — assignments with `assigned_at` in M.
- **Carried forward** — assigned before M, not completed before M starts.
- **Workload in M** = assigned in M + carried forward. This is the denominator.
- **Completed in M** — `completed_at` in M (on-time if `completed_at <= deadline_at`).
- **Completion %** = completed in M ÷ workload in M.
- **On-time %** = completed on time in M ÷ completed in M.
- **Overdue at month end** — in workload, not completed by month end, deadline before month end.
- **Avg completion time** — mean(`completed_at − assigned_at`) for completions in M.

Closed months are frozen into `employee_monthly_snapshots` so deactivation or reassignment never rewrites history. Rankings show volume *and* efficiency side by side, with a caveat that counts don't measure quality.

## 5. Free-tier limits (verify on each provider's pricing page before launch — these change)

| Service | Free tier reality | Impact / mitigation |
|---|---|---|
| **Vercel Hobby** | Personal, **non-commercial use only** per Vercel's terms. | **Decision:** deploy the web app on **Netlify** (or Cloudflare Pages) free tier; `vercel.json` kept for a future Vercel Pro move. |
| **Render free web service** | Sleeps after ~15 min idle; cold start ~30–60 s; limited monthly instance hours. | First request after idle is slow; in-process scheduler doesn't run while asleep → reminders run on wake + a free external cron ping (e.g. cron-job.org) to `/health`. Paid instance (~$7/mo) removes this. |
| **Supabase free** | ~500 MB DB, ~1 GB storage, projects **pause after ~1 week of inactivity**. | Fine for one office. Daily usage keeps it awake; keep backups via `pg_dump`. |
| **Email: Resend** | ~3,000 emails/month, 100/day; needs a verified domain (stemsage.cc). | Adapter also supports **Brevo** (~300/day) or SMTP. |
| **WhatsApp Cloud API** | **Not free for business-initiated notifications.** Meta charges per template message (utility/marketing), requires a verified business, approved templates, and recipient opt-in. | Built as optional; off unless env vars set *and* user has `whatsapp_opt_in`. App fully works without it. |

## 6. Folder structure

```
officeflow/
├─ frontend/            React + Vite + TS + Tailwind + shadcn-style UI
│  └─ src/{app,components/ui,components/layout,features/*,lib,hooks}
├─ backend/             Express + TS
│  ├─ src/{config,db,middleware,modules/*,services,jobs,utils}
│  └─ tests/
├─ database/{migrations,seeds}
├─ docs/
├─ DEVELOPMENT_CHECKLIST.md
└─ README.md
```

## 7. Scope changes from the original specification

- **Departments removed (Dec 2026, owner's decision).** No department field, filter, column, report grouping or management screen. Directory, analytics and calendar filter by employee instead. Migration `0004_remove_departments.sql` drops the table and column.
- **Single email per person (Dec 2026, owner's decision).** One `email` field is used for sign-in and all notifications; the separate work email was removed (migration `0005_single_email.sql`).

## 8. Chart conventions

Charts use one validated categorical palette (4 slots, fixed order: blue, orange, aqua, yellow; separate light/dark steps; validated for colour-blind separation). Rules: colour follows the series, never its rank; a legend for 2+ series; thin bars (≤24px) with 2px gaps; 2px lines; no dual axes; no pies/donuts (shares use meter lists); every chart has a Table view, because three light-mode colours are below 3:1 contrast. Status shown as colour always carries an icon and a label.

## 9. Historical analytics without snapshots

The spec allowed an `employee_monthly_snapshots` table "if required". It isn't: every monthly figure is reconstructed from immutable timestamps (`assigned_at`, `started_at`, `completed_at`, `deadline_at`) and the append-only activity log (BLOCKED/UNBLOCKED events), so a closed month always gives the same answer even after deactivations or later status changes. The table stays in the schema, unused, as a future cache if reports ever get slow.
