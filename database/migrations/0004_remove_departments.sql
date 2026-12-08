-- Departments were removed from the product at the organization's request.
drop index if exists employee_profiles_department_idx;
alter table employee_profiles drop column if exists department_id;
drop table if exists departments;
