-- Phase 8 performance pass: indexes for the hottest read paths found while reviewing query plans.
-- Monthly analytics looks up each assignment's latest BLOCKED/UNBLOCKED event.
create index if not exists task_activity_assignment_idx on task_activity_logs(assignment_id, created_at desc) where assignment_id is not null;
-- Visibility checks and per-task rollups filter assignments by task.
create index if not exists task_assignments_task_active_idx on task_assignments(task_id) where is_active;
-- "Assigned in month" filters on All Tasks, and trend queries.
create index if not exists tasks_org_created_idx on tasks(organization_id, created_at desc) where deleted_at is null;
create index if not exists task_assignments_assigned_idx on task_assignments(assigned_at);
-- Hierarchy lookups (team of an employee).
create index if not exists users_org_manager_idx on users(organization_id, manager_id) where deleted_at is null;
-- Audit log filters.
create index if not exists audit_logs_org_action_idx on audit_logs(organization_id, action, created_at desc);
create index if not exists audit_logs_actor_idx on audit_logs(actor_id, created_at desc);
