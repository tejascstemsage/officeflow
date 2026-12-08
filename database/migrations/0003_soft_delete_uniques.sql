-- Allow re-using an email / employee ID after a person is soft-deleted,
-- while keeping the deleted record (and its history) intact.
alter table employee_profiles add column deleted_at timestamptz;

alter table users drop constraint users_organization_id_email_key;
create unique index users_org_email_active_uq on users(organization_id, email) where deleted_at is null;

alter table employee_profiles drop constraint employee_profiles_organization_id_employee_code_key;
alter table employee_profiles drop constraint employee_profiles_organization_id_work_email_key;
create unique index employee_profiles_org_code_active_uq on employee_profiles(organization_id, lower(employee_code)) where deleted_at is null;
create unique index employee_profiles_org_work_email_active_uq on employee_profiles(organization_id, work_email) where deleted_at is null;

-- Directory search
create index employee_profiles_department_idx on employee_profiles(department_id);
