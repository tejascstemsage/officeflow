-- One email per person: users.email is used for sign-in and all notifications.
drop index if exists employee_profiles_org_work_email_active_uq;
alter table employee_profiles drop column if exists work_email;
