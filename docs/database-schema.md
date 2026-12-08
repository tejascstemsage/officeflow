# Database schema

Source of truth: `database/migrations/*.sql`. Summary:

| Table | Purpose | Key constraints |
|---|---|---|
| organizations, organization_settings | Tenant + config (branding, reminders, upload limit) | |
| users | Login identity, role, `manager_id` hierarchy, status, `token_version` | unique (org, email); admin has no manager; others must |
| employee_profiles | HR details (email lives on `users`) | unique (org, lower(employee_code)) among non-deleted |
| refresh_tokens | Hashed rotating refresh tokens with family for reuse detection | |
| auth_action_tokens | Hashed single-use invite / reset tokens | |
| tasks | Task definition; `task_number` human ID; soft delete | deadline ≥ start |
| task_assignments | Per-assignee status, ack, progress, timestamps; `is_active=false` after reassignment | completed ⇔ 100% + completed_at; blocked ⇒ reason |
| task_attachments | Private storage files or Drive links | exactly one of storage_path / url |
| task_activity_logs | Timeline events with actor + from/to | event enum check |
| task_comments | Discussion | |
| notifications | In-app inbox; `dedupe_key` prevents duplicates | unique (user, dedupe_key) |
| notification_preferences | Per-user channel toggles; WhatsApp off by default | |
| notification_delivery_logs | Email/WhatsApp outbox + delivery log with retries | unique (notification, channel) |
| audit_logs | Org audit trail | append-only trigger |
| employee_monthly_snapshots | Frozen monthly metrics | PK (user, month) |

Overdue is derived, never stored: `deadline_at < now() and status <> 'COMPLETED'`.

## Migrations
| File | Change |
|---|---|
| 0001_init | Full schema, constraints, append-only audit, RLS lock-down |
| 0002_refresh_token_rotation | `rotated_at` for the multi-tab grace window |
| 0003_soft_delete_uniques | Email / employee ID reusable after soft delete |
| 0004_remove_departments | Departments removed (owner's decision) |
| 0005_single_email | One email per person (sign-in + notifications) |
| 0006_notification_delivery | `show_in_app`, `email_body`, delivery `skip_reason` |
| 0007_performance_indexes | Indexes for analytics, visibility, hierarchy and audit filters |
