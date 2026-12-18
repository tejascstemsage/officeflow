# Development checklist

Legend: ✅ done & verified · 🟡 partial · ⬜ pending

## Phase 1 — Foundation
- ✅ Monorepo layout (frontend / backend / database / docs)
- ✅ Architecture, permission matrix, API map, analytics rules, free-tier review (docs/architecture.md)
- ✅ Full schema migration `0001_init.sql` (all tables, FKs, indexes, constraints, append-only audit, RLS lock-down)
- ✅ Migration runner with advisory lock + `schema_migrations`
- ✅ Express app: helmet, CORS allowlist, rate limit, JSON errors, `/health` with DB check, graceful shutdown
- ✅ Env validation with Zod; optional services auto-disable when unconfigured
- ✅ Super Admin bootstrap script (invite link, no plaintext passwords)
- ✅ Frontend: Vite + TS + Tailwind design tokens (light/dark), UI primitives, role-based collapsible/mobile sidebar, login screen, 404/unauthorized/error boundary, lazy routes
- ✅ Tests: API foundation (4), nav role visibility (2)
- ✅ Migration 0001 applied to Supabase; first Super Admin created

## Phase 2 — Auth & permissions
- ✅ Login, Argon2id hashing, timing-safe unknown-email handling, rate limiting
- ✅ Refresh-token rotation with theft (reuse) detection + multi-tab grace window (migration 0002)
- ✅ Logout, sign out of all devices (token_version)
- ✅ Invitation activation, forgot / reset / change password (single-use hashed tokens)
- ✅ authenticate middleware re-checks status + token_version per request (deactivation is instant)
- ✅ Hierarchy policy layer (view / manage / create rules), GET-only `readOnly` guard for inspection
- ✅ Email service (Gmail SMTP / Resend / Brevo; logs to console when disabled in dev)
- ✅ Audit entries for login, activation, password events, token reuse
- ✅ Frontend: AuthProvider (memory-only access token, silent refresh), RequireAuth/role routes, login, activation, forgot/reset, profile, settings (theme, change password, sign out everywhere), session-expiry handling
- ✅ Tests: 29 backend (14 auth integration on real Postgres, 11 policy, 4 foundation) + 5 frontend; browser end-to-end walk-through
- ✅ Spec §24 scenarios covered so far: 3 (read-only guard), 4, 6, 7; 1 & 2 at policy level — re-tested against task endpoints in Phase 4; 5 (attachments) in Phase 4
- ✅ Migration 0002 applied to Supabase

## Phase 3 — Employees & sub-users
- ✅ People API: list (search, filters, sort, pagination), create with invitation, view, edit, deactivate/reactivate, resend invite, send reset link, soft delete
- ✅ Hierarchy enforced server-side: employees only see/manage their own sub-users; admins move sub-users between employees; no self-management; no admin creation
- ✅ Migration 0003: soft-deleted people free their email / employee ID (case-insensitive IDs)
- ✅ Profile pictures via private Supabase Storage + signed URLs, file-signature validation (`npm run check-storage` to verify credentials)
- ✅ Invite/reset links shown to the manager when email isn't configured (no temporary passwords)
- ✅ Frontend: Employees directory, My Team, person detail with team list, add/edit form with searchable "Reports to", confirmations, profile photo upload, activation retry
- ✅ Tests: 17 new integration tests (45 backend total) incl. cross-team access; browser walkthrough admin → employee → sub-user
- ✅ Departments removed entirely at owner's request (migration 0004)
- ✅ Work email + login email merged into one Email field (migration 0005)
- ⬜ Apply migrations 0003–0005 to Supabase · verify Storage with `npm run check-storage`
- ⬜ Dev seed data script (deferred: real data entry via UI is now possible)

## Phase 4 — Task management
- ✅ Create tasks (admin → employees, employee → own active sub-users), multiple assignees with per-person tracking
- ✅ All spec fields: title, description, category, type, priority, effort, start/deadline with optional times, instructions, attachments, Drive links
- ✅ Attachments in private storage: allow-list + file-signature validation, size limit, multi-file, preview/download via 5-minute signed URLs
- ✅ Assignee workflow with separate acknowledgement (UNREAD/READ/ACCEPTED) and status (PENDING/IN_PROGRESS/BLOCKED/COMPLETED), mandatory block reason
- ✅ Only the assignee can change progress/status; only the creator can edit, reassign or delete; admin can view employees' tasks read-only
- ✅ Activity timeline (created, assigned, notified, read, accepted, started, progress, blocked, unblocked, completed, reassigned, updated, deleted) with actor + time
- ✅ Overdue computed (never stored), days overdue, countdown, upcoming-deadline highlight; late completions flagged, never counted overdue
- ✅ In-app notification records for assignment, reassignment, blocking, unblocking, completion, edits, cancellation (bell UI in Phase 6); emails sent when configured
- ✅ Pages: Assign Task, My Tasks (to me / by me), Task History, All Tasks (basic filters), Task detail
- ✅ Tests: 13 new integration tests (58 backend total) incl. spec §24 scenarios 1, 2, 3 and 5 for tasks; browser walkthrough admin → employee full lifecycle
- ⬜ All Tasks: month/year/date-range filters and CSV/PDF export (Phase 7)

## Phase 5 — Dashboards & inspection
- ✅ Admin overview: 9 KPI tiles, task distribution, priority split, monthly trend, employee performance, team productivity; date-range + employee filters; table view on every chart
- ✅ Employee dashboard: own + team KPIs, team productivity, due soon & overdue, recent notifications, recent activity, quick actions
- ✅ Sub-user dashboard: own KPIs, due soon & overdue, notifications, activity
- ✅ Team Performance page (employee) and per-person task stats on profile pages
- ✅ Team Inspection: employee list → employee area (overview / their tasks / team tasks by member / activity) → read-only task view; server refuses every write (405)
- ✅ All numbers from SQL aggregates, assignment as the unit; late completions never counted overdue
- ✅ Tests: 7 new integration tests against a hand-built fixture (65 backend total); browser check of every screen in light/dark and mobile

## Phase 6 — Notifications
- ✅ Central notification service: in-app record + email/WhatsApp queued in the same transaction as the change
- ✅ Outbox worker: immediate send + 30 s sweep, backoff retries (1/2/4/8 min), FAILED after 5, permanent-error detection, multi-instance safe (SKIP LOCKED)
- ✅ Delivery log with SENT / QUEUED / FAILED / SKIPPED + reasons; admin retry
- ✅ Deadline-approaching and overdue reminders (assignee + creator), once per deadline, re-sent if the deadline moves; respects preferences
- ✅ No duplicates: unique (person, dedupe key) and (notification, channel)
- ✅ Preferences per person (in-app, email, WhatsApp consent, deadline reminders, team progress updates); organization switches, reminder window, upload limit, org name
- ✅ Optional WhatsApp Business Cloud API with approved templates; off unless configured + enabled + consented
- ✅ UI: header bell with unread badge and dropdown, Notifications page (all / unread / admin delivery log), notification settings
- ✅ Tests: 11 new integration tests (76 backend total) + bell component test; end-to-end against a real SMTP server
- ⬜ Apply migration 0006 to Supabase; add a real Gmail App Password to send email

## Phase 7 — Analytics, calendar & reports
- ✅ Performance Analytics (admin: organization; employee: own team): month / role / person filters; 12 KPIs incl. carried forward, on-time %, late, avg completion time
- ✅ History-based monthly metrics (state at month end reconstructed from timestamps + activity log); deactivated people kept; documented denominator
- ✅ Employee comparison chart, 12-month trend, team productivity, fair ranking (≥ 3 tasks), sortable comparison table with definitions
- ✅ CSV (Excel-safe, formula-injection-safe) and PDF reports; exports audited
- ✅ Task Calendar: month / week / day, starts, deadlines, overdue, completions; person + priority filters; click-through
- ✅ All Tasks: assigned-month, date-range and person filters (server-side)
- ✅ Global search (Ctrl K): people and tasks, scoped
- ✅ Tests: 9 new integration tests against a hand-built history (85 backend total); browser check incl. real CSV/PDF downloads

## Phase 8 — Polish & deployment readiness
- ✅ Task Calendar: assign a task from any day (+ on each day, or the Assign button); deadline pre-filled; calendar refreshes immediately
- ✅ Audit Logs page: filters (action, record type, person, dates), field-by-field before/after, append-only
- ✅ Security: all dependencies upgraded to 0 known vulnerabilities (zod 4, React Router 7, Vite 7, Vitest 5); CSP + HSTS + frame/referrer/permissions headers; configurable proxy trust; same-origin /api proxy so session cookies are first-party (Safari/iOS)
- ✅ Performance: migration 0007 indexes for analytics, visibility checks, hierarchy and audit filters; code-split bundles (≈130 KB gzipped initial)
- ✅ Responsive: every page checked at 375 px — no horizontal overflow
- ✅ Accessibility: axe WCAG 2 A/AA clean on all main pages in light and dark mode (new text-contrast tokens, labelled progress bars)
- ✅ Deployment: render.yaml blueprint, Netlify/Cloudflare `_redirects` + `_headers`, vercel.json, Node 22 pins, GitHub Actions CI (typecheck, tests on Postgres, build, audit)
- ✅ Tests: 87 backend + 6 frontend; end-to-end browser runs for every phase
- ⬜ Apply migration 0007 to Supabase (`npm run migrate`)
- ⬜ Go live: follow docs/deployment-guide.md (needs your GitHub, Render and Netlify accounts)

## Known limitations
- Render free tier sleeps: first request after idle takes ~30–60 s; reminders go out when it wakes (uptime ping recommended).
- WhatsApp needs a Meta Business account and approved templates, and is charged per message.
- Rankings count tasks, not their size or quality — shown with that caveat everywhere.

## Dec 2026 fixes
- [x] Theme toggle switches both ways (light ⇄ dark), class applied immediately
- [x] Faster: parallel DB queries on dashboards, inspection, person and task detail; gzip responses; fewer refetches
- [x] Deleting a member erases them from the database (migration 0008 `purge_user`); email/ID reusable; earlier soft-deleted members purged
- [x] No backdated tasks: start/deadline must be today or later (server + forms + calendar)
- [x] Employees (level below admin) can assign tasks to the admin; admin has a My Tasks page
- [x] Instant UI: optimistic task actions, notification reads and deletes; cached session + page data in the browser (cleared on sign-out); all pages preloaded when idle; long-term caching of built assets
- [x] Real-time sync: server-sent events (`GET /api/v1/events`); every change refreshes open screens on web + app within ~1s (polling kept as fallback)
- [x] Mobile app (Android + iPhone) in `mobile/` via Capacitor: loads the live site, native back button, status bar, share-sheet downloads, external links, offline screen, icon + splash
- [x] GitHub Actions builds the Android APK (and signed release/AAB when secrets are set)
- [x] Direct messages (`/messages`, migration 0009): 1:1 chat with anyone in the org, live delivery, unread badges, "Seen", delete own messages; never emailed, no notifications; private to the two people
- [x] Employment type "Consultant" (migration 0010)
- [x] Convert interns/consultants to employees (admin; `POST /users/:id/convert`, optional promotion of a team member to Employee; audited)
- [x] Personal tasks: everyone can assign tasks to themselves (team members only to themselves); never emailed/WhatsApp'd, no self-notifications; reminders/overdue in-app only
- [x] Attendance (migration 0011): punch in/out with location; range check (default 10 m, admin setting) with GPS-accuracy allowance and 2-reading confirmation; in-app alerts to lead + admins on leaving/returning and when location stops for 10 min; auto punch-out after 16 h; live board, hours report + CSV, day detail with map links; background location in the mobile app (native plugin)
