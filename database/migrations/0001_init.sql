-- OFFICEFLOW initial schema (PostgreSQL / Supabase)
-- Run with: npm run migrate (backend) — applies files in order, tracked in schema_migrations.

create extension if not exists "pgcrypto";
create extension if not exists "citext";

-- ---------- Enums ----------
create type user_role as enum ('SUPER_ADMIN', 'EMPLOYEE', 'SUB_USER');
create type account_status as enum ('INVITED', 'ACTIVE', 'DEACTIVATED');
create type employment_type as enum ('FULL_TIME', 'PART_TIME', 'CONTRACT', 'INTERN');
create type task_priority as enum ('LOW', 'MEDIUM', 'HIGH', 'URGENT');
create type task_status as enum ('PENDING', 'IN_PROGRESS', 'BLOCKED', 'COMPLETED');
create type ack_state as enum ('UNREAD', 'READ', 'ACCEPTED');
create type attachment_kind as enum ('FILE', 'DRIVE_LINK');
create type notification_channel as enum ('IN_APP', 'EMAIL', 'WHATSAPP');
create type delivery_status as enum ('QUEUED', 'SENT', 'FAILED', 'SKIPPED');

-- ---------- Organization ----------
create table organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  logo_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table organization_settings (
  organization_id uuid primary key references organizations(id) on delete cascade,
  timezone text not null default 'Asia/Kolkata',
  email_enabled boolean not null default true,
  whatsapp_enabled boolean not null default false,
  deadline_reminder_hours int not null default 24 check (deadline_reminder_hours between 1 and 168),
  max_upload_mb int not null default 10 check (max_upload_mb between 1 and 50),
  updated_at timestamptz not null default now()
);

create table departments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  name text not null,
  created_at timestamptz not null default now(),
  unique (organization_id, name)
);

-- ---------- Users & hierarchy ----------
-- Hierarchy is an adjacency list (manager_id). Admin -> Employee -> Sub-user.
-- Role is a column (3 fixed roles); a separate roles table is unnecessary.
create table users (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete restrict,
  role user_role not null,
  manager_id uuid references users(id) on delete restrict,
  email citext not null,
  password_hash text,                       -- null until invitation accepted
  status account_status not null default 'INVITED',
  token_version int not null default 0,      -- bump to invalidate all sessions
  last_login_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,                    -- soft delete preserves history
  unique (organization_id, email),
  constraint admin_has_no_manager check (role <> 'SUPER_ADMIN' or manager_id is null),
  constraint non_admin_has_manager check (role = 'SUPER_ADMIN' or manager_id is not null)
);
create index users_manager_idx on users(manager_id);
create index users_org_role_idx on users(organization_id, role) where deleted_at is null;

create table employee_profiles (
  user_id uuid primary key references users(id) on delete cascade,
  organization_id uuid not null references organizations(id) on delete cascade,
  employee_code text not null,
  full_name text not null,
  designation text not null,
  department_id uuid references departments(id) on delete set null,
  work_email citext not null,
  whatsapp_number text,
  whatsapp_opt_in boolean not null default false,
  phone text,
  address text,
  emergency_contact text,
  employment_type employment_type not null default 'FULL_TIME',
  joining_date date not null,
  avatar_path text,
  notes text,
  updated_at timestamptz not null default now(),
  unique (organization_id, employee_code),
  unique (organization_id, work_email)
);
create index employee_profiles_name_trgm on employee_profiles (lower(full_name));

-- ---------- Auth tokens ----------
create table refresh_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  token_hash text not null unique,           -- sha256 of opaque token
  family_id uuid not null,                   -- rotation family for reuse detection
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  user_agent text,
  ip text
);
create index refresh_tokens_user_idx on refresh_tokens(user_id);

create table auth_action_tokens (            -- invitations & password resets
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  purpose text not null check (purpose in ('INVITE', 'PASSWORD_RESET')),
  token_hash text not null unique,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

-- ---------- Tasks ----------
create table tasks (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete restrict,
  task_number bigint generated always as identity,  -- human-friendly ID, e.g. OF-1042
  title text not null check (length(title) between 3 and 200),
  description text not null default '',
  instructions text,
  category text,
  task_type text,
  priority task_priority not null default 'MEDIUM',
  estimated_minutes int check (estimated_minutes is null or estimated_minutes > 0),
  start_at timestamptz not null,
  start_time_set boolean not null default false,
  deadline_at timestamptz not null,
  deadline_time_set boolean not null default false,
  created_by uuid not null references users(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  deleted_by uuid references users(id),
  constraint deadline_after_start check (deadline_at >= start_at)
);
create index tasks_org_deadline_idx on tasks(organization_id, deadline_at) where deleted_at is null;
create index tasks_created_by_idx on tasks(created_by);
create index tasks_title_idx on tasks (lower(title));

-- One row per assignee. Status/progress/ack live here so multi-assignee tasks
-- track each person independently and analytics never double-count.
create table task_assignments (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references tasks(id) on delete cascade,
  assignee_id uuid not null references users(id) on delete restrict,
  assigned_by uuid not null references users(id) on delete restrict,
  status task_status not null default 'PENDING',
  ack ack_state not null default 'UNREAD',
  progress smallint not null default 0 check (progress between 0 and 100),
  block_reason text,
  read_at timestamptz,
  accepted_at timestamptz,
  started_at timestamptz,
  completed_at timestamptz,
  assigned_at timestamptz not null default now(),
  is_active boolean not null default true,   -- false after reassignment (history kept)
  updated_at timestamptz not null default now(),
  constraint completed_consistency check (
    (status = 'COMPLETED' and progress = 100 and completed_at is not null)
    or (status <> 'COMPLETED' and completed_at is null)),
  constraint blocked_needs_reason check (status <> 'BLOCKED' or length(coalesce(block_reason, '')) >= 3)
);
create unique index task_assignments_active_uq on task_assignments(task_id, assignee_id) where is_active;
create index task_assignments_assignee_idx on task_assignments(assignee_id, status) where is_active;
create index task_assignments_completed_idx on task_assignments(completed_at);

create table task_attachments (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references tasks(id) on delete cascade,
  kind attachment_kind not null,
  file_name text,
  storage_path text,       -- private Supabase Storage object path (FILE)
  mime_type text,
  size_bytes bigint,
  url text,                -- Google Drive link (DRIVE_LINK)
  uploaded_by uuid not null references users(id),
  created_at timestamptz not null default now(),
  constraint attachment_shape check (
    (kind = 'FILE' and storage_path is not null and url is null)
    or (kind = 'DRIVE_LINK' and url is not null and storage_path is null))
);
create index task_attachments_task_idx on task_attachments(task_id);

create table task_activity_logs (
  id bigint generated always as identity primary key,
  task_id uuid not null references tasks(id) on delete cascade,
  assignment_id uuid references task_assignments(id) on delete set null,
  actor_id uuid references users(id),
  event text not null check (event in (
    'CREATED','ASSIGNED','NOTIFICATION_SENT','READ','ACCEPTED','STARTED',
    'PROGRESS_CHANGED','BLOCKED','UNBLOCKED','COMPLETED','REASSIGNED','DELETED','UPDATED','COMMENTED')),
  from_value jsonb,
  to_value jsonb,
  created_at timestamptz not null default now()
);
create index task_activity_task_idx on task_activity_logs(task_id, created_at);

create table task_comments (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references tasks(id) on delete cascade,
  author_id uuid not null references users(id),
  body text not null check (length(body) between 1 and 5000),
  created_at timestamptz not null default now()
);
create index task_comments_task_idx on task_comments(task_id, created_at);

-- ---------- Notifications ----------
create table notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  type text not null,
  title text not null,
  body text not null default '',
  task_id uuid references tasks(id) on delete set null,
  dedupe_key text,                     -- prevents duplicate reminders
  read_at timestamptz,
  created_at timestamptz not null default now(),
  unique (user_id, dedupe_key)
);
create index notifications_user_unread_idx on notifications(user_id, created_at desc) where read_at is null;

create table notification_preferences (
  user_id uuid primary key references users(id) on delete cascade,
  in_app boolean not null default true,
  email boolean not null default true,
  whatsapp boolean not null default false,
  progress_updates boolean not null default false,
  deadline_reminders boolean not null default true,
  updated_at timestamptz not null default now()
);

-- Doubles as the async outbox: a worker claims QUEUED rows with SKIP LOCKED.
create table notification_delivery_logs (
  id uuid primary key default gen_random_uuid(),
  notification_id uuid references notifications(id) on delete cascade,
  channel notification_channel not null,
  recipient text not null,
  status delivery_status not null default 'QUEUED',
  attempts int not null default 0,
  next_attempt_at timestamptz not null default now(),
  provider_message_id text,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (notification_id, channel)
);
create index delivery_queue_idx on notification_delivery_logs(next_attempt_at) where status = 'QUEUED';

-- ---------- Audit ----------
create table audit_logs (
  id bigint generated always as identity primary key,
  organization_id uuid not null references organizations(id),
  actor_id uuid references users(id),
  action text not null,
  entity_type text not null,
  entity_id text,
  previous_value jsonb,
  new_value jsonb,
  ip text,
  created_at timestamptz not null default now()
);
create index audit_logs_org_time_idx on audit_logs(organization_id, created_at desc);

-- Audit rows are append-only even for the app's own DB role.
create function forbid_audit_mutation() returns trigger language plpgsql as $$
begin raise exception 'audit_logs is append-only'; end $$;
create trigger audit_logs_no_update before update or delete on audit_logs
  for each row execute function forbid_audit_mutation();

-- ---------- Analytics snapshots ----------
-- Monthly freeze of per-user metrics so deactivations/reassignments never rewrite history.
create table employee_monthly_snapshots (
  organization_id uuid not null references organizations(id),
  user_id uuid not null references users(id),
  month date not null,                       -- first day of month
  assigned int not null default 0,
  completed int not null default 0,
  completed_on_time int not null default 0,
  completed_late int not null default 0,
  pending int not null default 0,
  in_progress int not null default 0,
  blocked int not null default 0,
  overdue int not null default 0,
  carried_forward int not null default 0,
  avg_completion_hours numeric(10,2),
  computed_at timestamptz not null default now(),
  primary key (user_id, month)
);

-- ---------- Row Level Security ----------
-- The browser never talks to Postgres directly: all access goes through the
-- Express API using a server-only connection. RLS is enabled with no policies
-- so Supabase's public anon/authenticated roles get nothing even if a key leaks.
do $$ declare t text; begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table %I enable row level security', t);
  end loop;
end $$;

-- ---------- updated_at trigger ----------
create function touch_updated_at() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;
do $$ declare t text; begin
  foreach t in array array['organizations','users','employee_profiles','tasks','task_assignments','organization_settings','notification_preferences','notification_delivery_logs'] loop
    execute format('create trigger %I_touch before update on %I for each row execute function touch_updated_at()', t, t);
  end loop;
end $$;
