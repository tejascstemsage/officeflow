# API documentation

Base path `/api/v1`. Endpoint map and permission rules: `architecture.md` §2–3. Filled in as each phase ships.

## Conventions
- Success: `{ "data": ..., "meta": { "page", "pageSize", "total" } }`
- Error: `{ "error": { "code", "message", "details" } }`
- Authenticated calls: `Authorization: Bearer <accessToken>` (15-minute JWT, kept in memory by the SPA).
- Refresh token: httpOnly cookie `of_rt`, path `/api/v1/auth`, rotated on every use. Cookie endpoints also require header `X-OfficeFlow: 1` (CSRF guard).
- Resources outside the caller's scope return 404 (not 403) so IDs can't be probed.

## Health
| Method | Path | Auth | Response |
|---|---|---|---|
| GET | `/health` | — | `{ status, db, features: { storage, email, whatsapp } }`; 503 if DB unreachable |

## Auth (`/auth`) — rate limited to 10 attempts / 15 min per IP on sensitive routes
| Method | Path | Body | Result / errors |
|---|---|---|---|
| POST | `/login` | `{ email, password }` | `{ accessToken }` + cookie · 401 `INVALID_CREDENTIALS` · 403 `NOT_ACTIVATED` · 403 `ACCOUNT_DEACTIVATED` · 429 `RATE_LIMITED` |
| POST | `/refresh` | — (cookie + header) | `{ accessToken }` + rotated cookie · 401 expired/revoked (replay of an old token revokes the whole session family) · 409 `REFRESH_RACE` (another tab just refreshed; retry once) |
| POST | `/logout` | — (cookie + header) | 204, revokes this session |
| POST | `/logout-all` | — (Bearer) | 204, bumps `token_version` → every access token and refresh token is invalid immediately |
| POST | `/invitations/inspect` | `{ token }` | `{ email, fullName, organizationName }` · 410 `LINK_INVALID` |
| POST | `/invitations/accept` | `{ token, password }` | `{ accessToken }` + cookie; account → ACTIVE · 410 if used/expired |
| POST | `/password/forgot` | `{ email }` | Always the same 200 message (no account enumeration); emails a 1-hour single-use link |
| POST | `/password/reset` | `{ token, password }` | 200; all sessions revoked · 410 `LINK_INVALID` |
| POST | `/password/change` | `{ currentPassword, newPassword }` (Bearer) | `{ accessToken }` for this device; other sessions revoked · 400 `WRONG_PASSWORD` |

Password rule: 10–128 characters, at least one letter and one number. Hashing: Argon2id (19 MiB, t=2).

## Me
| Method | Path | Auth | Response |
|---|---|---|---|
| GET | `/me` | Bearer | Caller's account + profile, manager name, organization, team size. Never includes credentials. |

## People (`/users`) — Phase 3
Scope: **admin** = everyone in the org (except the admin account) · **employee** = only their own sub-users (enforced server-side; `managerId` filters from employees are ignored) · **sub-user** = only themselves via `GET /users/:id`. Anything out of scope returns **404**.

| Method | Path | Who | Notes |
|---|---|---|---|
| GET | `/users?search&role&status&managerId&sort&page&pageSize` | admin, employee | Paginated; `search` matches name, employee ID, designation and email |
| GET | `/users/options/managers` | admin | Active/invited employees for "Reports to" |
| POST | `/users` | admin, employee | Creates an **INVITED** account + invite. Admin: `role` EMPLOYEE or SUB_USER (+`managerId` of an active employee). Employee: always SUB_USER under themselves. Returns `{ user, emailSent, inviteUrl? }` — `inviteUrl` only when email isn't configured |
| GET | `/users/:id` | in scope | Adds `can_manage` and, for employees (viewed by admin or themselves), `team` |
| PATCH | `/users/:id` | manager of that person | Profile fields; `managerId` change = admin only (moves a sub-user). Changing `email` signs the person out everywhere (it is their sign-in). `role` is never accepted |
| POST | `/users/:id/deactivate` | manager | Instant sign-out. 409 if they still manage active people |
| POST | `/users/:id/activate` | manager | Back to ACTIVE (or INVITED if never activated) |
| POST | `/users/:id/resend-invite` | manager | Invited accounts only; old links stop working |
| POST | `/users/:id/send-password-reset` | manager | Emails a 1-hour reset link (or returns `resetUrl` if email is off). No one else ever sees a password |
| DELETE | `/users/:id` | admin | Soft delete: hidden everywhere, history kept, email/ID reusable. 409 if they still have team members |
| POST/GET | `/users/:id/avatar` | self or manager / anyone in scope | PNG/JPEG/WebP ≤ 2 MB, checked by file signature; private bucket, 1-hour signed URL |

People can never manage themselves or the admin through these routes. Every change is audited with before/after values.

## Tasks (`/tasks`) — Phase 4
**Visibility:** admin → every task in the org · anyone → tasks they created or are assigned · employee → also tasks assigned to their own sub-users. Anything else is **404**.
**Management** (edit, reassign, delete, attachments) is **creator-only** — the admin can view an employee's task but not change it (spec §4).

| Method | Path | Who | Notes |
|---|---|---|---|
| GET | `/tasks/options` | admin, employee | Assignable people (admin → active employees; employee → own active sub-users), known categories/types |
| POST | `/tasks` | admin, employee | `{ title, description, instructions, category, taskType, priority, estimatedMinutes, startAt, startTimeSet, deadlineAt, deadlineTimeSet, assigneeIds[], driveLinks[] }`. One assignment per assignee; each gets an in-app notification (+ email if configured) |
| GET | `/tasks?view=all\|managed&search&status&priority&overdue&assigneeId&creatorId&deadlineFrom&deadlineTo&sort&page&pageSize` | admin, employee | `view=all` admin only. `search` matches title, or task number (`OF-12`, `#12`, `12`) |
| GET | `/tasks/mine?bucket=active\|overdue\|completed\|all&search&priority&page` | everyone | Caller's own assignments + `meta.counts` |
| GET | `/tasks/:id` | visible | Task + assignments + attachments + activity timeline, `can_manage`, `my_assignment_id` |
| PATCH | `/tasks/:id` | creator | Details/dates; assignees notified of title/priority/deadline changes |
| POST | `/tasks/:id/reassign` | creator | `{ fromAssigneeId, toAssigneeId }`; old assignment kept inactive for history |
| DELETE | `/tasks/:id` | creator | Soft delete; assignees told it's cancelled |
| POST | `/tasks/:id/attachments` | creator | multipart `files` (≤10, ≤ org upload limit, default 10 MB). Extension allow-list **and** file-signature check |
| POST | `/tasks/:id/links` | creator | `{ url }` — https Google Drive/Docs only |
| DELETE | `/tasks/:id/attachments/:aid` | creator | |
| GET | `/tasks/:id/attachments/:aid/url[?download=1]` | visible | 5-minute signed URL from the private bucket |

**Task status** is rolled up from its active assignments: all completed → COMPLETED; any blocked → BLOCKED; any started → IN_PROGRESS; else PENDING. **Overdue** = deadline passed and not completed; computed on every read, never stored. A late completion is never "overdue" but is flagged `completed_late`.

## Assignee workflow (`/assignments/:id/…`) — assignee only
| Action | Body | Effect |
|---|---|---|
| `read` | — | UNREAD → READ (sent automatically when the assignee opens the task) |
| `accept` | — | → ACCEPTED |
| `start` | — | PENDING → IN_PROGRESS, progress ≥ 1% |
| `progress` | `{ progress: 1–100 }` | 100 completes the task |
| `block` | `{ reason }` (required) | → BLOCKED; creator + admins notified |
| `unblock` | — | → IN_PROGRESS (or PENDING if never started) |
| `complete` | — | → COMPLETED, 100%, `completed_at`; creator notified |

Anyone else (including the creator and the admin) gets 404. Every step is written to the activity timeline with actor and time.

## Dashboards (`/dashboard`) — Phase 5
Unit of counting: **one active assignment** (a task given to one person). Completion rate = completed ÷ all assignments in scope; on-time rate = completed by the deadline ÷ completed. Overdue = deadline passed and not completed. All numbers come from SQL aggregates over live data.

| Method | Path | Who | Returns |
|---|---|---|---|
| GET | `/dashboard/admin?from&to&employeeId&months` | admin | People counts, totals, priority split, per-employee own + team counts, monthly trend. `from/to` filter by assignment date; `employeeId` = that employee + their team |
| GET | `/dashboard/me` | everyone | Own counts; employees also get team totals + per-member counts; due-soon/overdue list, 5 latest notifications, recent activity |
| GET | `/dashboard/team?from&to&months` | employee | Their team's totals, per-member counts, trend, priority split |
| GET | `/dashboard/person/:id` | admin, the person's manager, the person | Counts + up to 100 assigned tasks |

Monthly trend: *assigned* by assignment month; *completed* by completion month; *overdue* = deadline fell in that month (and has passed) and wasn't met; *blocked* = number of times blocked that month.

## Team Inspection (`/inspect`) — admin only, **GET only**
The whole router sits behind `requireRole('SUPER_ADMIN')` and the `readOnly` guard: any POST/PUT/PATCH/DELETE returns **405 `READ_ONLY`**.

| Method | Path | Returns |
|---|---|---|
| GET | `/inspect/employees` | Every employee with own + team counts |
| GET | `/inspect/employees/:id` | Profile, own counts, team counts, members with counts, 6-month trend, last 25 activity events |
| GET | `/inspect/employees/:id/tasks?scope=own\|team&memberId&page` | Assignment-level task rows |

Task details in inspection use `GET /tasks/:id`; the inspection screen never renders edit, delete, reassign, upload or progress controls.

## Notifications (`/notifications`) — Phase 6
| Method | Path | Who | Notes |
|---|---|---|---|
| GET | `/notifications?filter=all\|unread&page&pageSize` | everyone | Own in-app notifications only; `meta.unread` |
| GET | `/notifications/unread-count` | everyone | For the bell badge (polled every 30 s) |
| POST | `/notifications/:id/read` | owner | 404 for anyone else's |
| POST | `/notifications/read-all` | everyone | |
| GET | `/notifications/deliveries?status&channel&page` | admin | Email/WhatsApp delivery log for the org + last-30-day summary + which channels are configured |
| POST | `/notifications/deliveries/:id/retry` | admin | Failed → queued again |

## Settings (`/settings`)
| Method | Path | Who | Notes |
|---|---|---|---|
| GET / PUT | `/settings/notifications` | everyone | `inApp, email, whatsapp, progressUpdates, deadlineReminders`. Turning WhatsApp on records the person's own consent |
| GET / PUT | `/settings/organization` | admin | `name, emailEnabled, whatsappEnabled, deadlineReminderHours (1–168), maxUploadMb (1–50)` + which channels the server is configured for |

### How delivery works
1. A task change writes the in-app notification **and** queues email/WhatsApp rows in `notification_delivery_logs` in the same database transaction. If the change fails, nothing is sent.
2. If a channel can't be used, the row is stored as **SKIPPED** with the reason (organization switch off, person opted out, no WhatsApp consent, server not configured, account inactive).
3. A background worker sends queued rows right after the change and every 30 s. Retries after 1, 2, 4 and 8 minutes; **FAILED** after 5 attempts (or at once for permanent errors such as an unapproved WhatsApp template). Admins can retry failed rows.
4. Duplicates are impossible: one notification per `(person, dedupe key)` and one delivery per `(notification, channel)`; workers claim rows with `SKIP LOCKED`.
5. Every 5 minutes the reminder job sends **deadline reminders** (inside the organization's reminder window) and **overdue alerts** (to the assignee and the creator), once per deadline, and again if the deadline is moved.

Emails are sent for: new task, reassignment, deadline approaching, overdue, blocked, completed, and progress updates (when the creator opted in). WhatsApp (if enabled) for: new task, deadline reminder, overdue, blocked, completed.

## Performance analytics (`/analytics`) — Phase 7
Admin: whole organization. Employee: their own team only (enforced server-side). Sub-users: 403.

| Method | Path | Returns |
|---|---|---|
| GET | `/analytics/monthly?year&month&role&userId` | `period` (start, end, cut-off, `current`), `totals`, `people[]`, `teams[]` (admin), `ranking[]`, 12-month `trend` |
| GET | `/analytics/monthly.csv?…` | Same people table as CSV (UTF-8 BOM for Excel; cells starting with `= + - @` are neutralised) |
| GET | `/analytics/monthly.pdf?…` | A4 landscape report: KPIs, per-person table, fair ranking, definitions |

Definitions (one unit = one task given to one person; month in the organization's time zone):
- **Workload** = assigned before the month ended and not completed before it began. **Assigned** = in the month. **Carried forward** = before the month.
- **Completed** = finished in the month; **on time** if by the deadline, otherwise **late**.
- **Pending / in progress / blocked / overdue** = state of unfinished workload at month end (or now, for the current month), reconstructed from timestamps and the activity log — so past months never change.
- **Completion %** = completed ÷ workload · **On-time %** = on time ÷ completed · **Avg completion time** = assignment → completion.
- **Ranking**: only people with ≥ 3 tasks; by completion %, then on-time %, then volume.
- Deactivated or removed people stay in the months they worked.

## Calendar (`/calendar`)
| Method | Path | Notes |
|---|---|---|
| GET | `/calendar?from&to&assigneeId&priority` | Tasks starting, due or completed in the range (≤ 2 months), same visibility rules as tasks |
| GET | `/calendar/people` | People the caller may filter by |

## Search (`/search?q=`)
Min 2 characters. People (admin: everyone; employee: own team; sub-user: none) by name, employee ID, designation or email; tasks the caller can see by title or task ID (`OF-12`).

`GET /tasks` also accepts `createdFrom` / `createdTo` (when the task was assigned).

## CLI scripts (backend)
| Command | Purpose |
|---|---|
| `npm run create-admin` | First Super Admin + activation link (refuses if one exists) |
| `npm run reissue-invite -- email@x.com` | New activation link for a not-yet-activated account; older links stop working |
| `npm run check-storage` | Uploads, downloads and deletes a test file in Supabase Storage and confirms the bucket is private |
