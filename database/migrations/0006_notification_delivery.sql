-- Phase 6: notification delivery.
-- Notifications are always recorded; `show_in_app` reflects the person's in-app preference at the time,
-- so turning in-app off never stops an email that was asked for.
alter table notifications add column show_in_app boolean not null default true;
alter table notifications add column email_body text;
create index notifications_user_created_idx on notifications(user_id, created_at desc) where show_in_app;

-- Why a delivery was skipped (channel off, no consent, not configured, ...).
alter table notification_delivery_logs add column skip_reason text;
create index delivery_logs_created_idx on notification_delivery_logs(created_at desc);
