-- Attendance: punch in / punch out with location monitoring.
-- Location is collected only while someone is punched in. Only the latest position is kept on the
-- session, plus the moments that matter (left the range, came back, signal lost/restored).
-- Leaders see their team; admins see everyone.

alter table organization_settings
  add column attendance_radius_m int not null default 10 check (attendance_radius_m between 10 and 1000);

create table attendance_sessions (
  id                 uuid primary key default gen_random_uuid(),
  organization_id    uuid not null references organizations(id) on delete cascade,
  user_id            uuid not null references users(id) on delete cascade,
  work_date          date not null,                      -- punch-in day in the organization's time zone
  punch_in_at        timestamptz not null default now(),
  in_lat             double precision not null,
  in_lng             double precision not null,
  in_accuracy_m      real not null,
  radius_m           int not null,                        -- allowed range, copied from settings at punch-in
  punch_out_at       timestamptz,
  out_lat            double precision,
  out_lng            double precision,
  out_reason         text check (out_reason in ('MANUAL', 'AUTO')),
  last_seen_at       timestamptz not null default now(),
  last_lat           double precision not null,
  last_lng           double precision not null,
  last_accuracy_m    real not null,
  last_distance_m    real not null default 0,
  outside            boolean not null default false,      -- currently out of range (alert sent)
  outside_streak     int not null default 0,              -- consecutive confident "outside" readings
  signal_lost        boolean not null default false,      -- no location for a while (alert sent)
  alerts             int not null default 0,
  created_at         timestamptz not null default now(),
  check (punch_out_at is null or punch_out_at >= punch_in_at)
);
-- One open session per person.
create unique index attendance_one_open_uq on attendance_sessions (user_id) where punch_out_at is null;
create index attendance_org_day_idx on attendance_sessions (organization_id, work_date);
create index attendance_user_day_idx on attendance_sessions (user_id, work_date desc);

create table attendance_events (
  id            uuid primary key default gen_random_uuid(),
  session_id    uuid not null references attendance_sessions(id) on delete cascade,
  kind          text not null check (kind in ('EXIT', 'RETURN', 'SIGNAL_LOST', 'SIGNAL_RESTORED')),
  at            timestamptz not null default now(),
  lat           double precision,
  lng           double precision,
  distance_m    real,
  accuracy_m    real
);
create index attendance_events_session_idx on attendance_events (session_id, at);
