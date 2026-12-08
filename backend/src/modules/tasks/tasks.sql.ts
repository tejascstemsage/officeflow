/** Shared SQL fragments so "overdue" and "task status" are defined in exactly one place. */

/** An assignment is overdue when its task's deadline has passed and it isn't completed. Never stored. */
export const assignmentOverdue = (a = 'a', t = 't') => `(${a}.status <> 'COMPLETED' and ${t}.deadline_at < now())`;

/** Task-level status rolled up from active assignments: blocked > in progress > pending; completed only when all are. */
export const taskStatusExpr = (t = 't') => `(
  select case
    when count(*) = 0 then 'PENDING'
    when bool_and(x.status = 'COMPLETED') then 'COMPLETED'
    when bool_or(x.status = 'BLOCKED') then 'BLOCKED'
    when bool_or(x.status = 'IN_PROGRESS' or x.status = 'COMPLETED') then 'IN_PROGRESS'
    else 'PENDING' end
  from task_assignments x where x.task_id = ${t}.id and x.is_active)`;

export const assignmentsJson = (t = 't') => `coalesce((
  select json_agg(json_build_object(
    'id', a.id, 'assignee_id', a.assignee_id, 'name', ap.full_name, 'employee_code', ap.employee_code,
    'role', au.role, 'manager_id', au.manager_id, 'status', a.status, 'ack', a.ack, 'progress', a.progress,
    'block_reason', a.block_reason, 'read_at', a.read_at, 'accepted_at', a.accepted_at, 'started_at', a.started_at,
    'completed_at', a.completed_at, 'assigned_at', a.assigned_at, 'is_overdue', ${assignmentOverdue('a', t)},
    'completed_late', a.completed_at > ${t}.deadline_at
  ) order by ap.full_name)
  from task_assignments a join users au on au.id = a.assignee_id join employee_profiles ap on ap.user_id = a.assignee_id
  where a.task_id = ${t}.id and a.is_active), '[]'::json)`;

export const taskColumns = (t = 't') => `
  ${t}.id, ${t}.task_number, ${t}.title, ${t}.description, ${t}.instructions, ${t}.category, ${t}.task_type, ${t}.priority,
  ${t}.estimated_minutes, ${t}.start_at, ${t}.start_time_set, ${t}.deadline_at, ${t}.deadline_time_set,
  ${t}.created_by, cp.full_name as creator_name, cu.role as creator_role, ${t}.created_at, ${t}.updated_at,
  ${taskStatusExpr(t)} as status,
  (select coalesce(round(avg(x.progress))::int, 0) from task_assignments x where x.task_id = ${t}.id and x.is_active) as progress,
  exists (select 1 from task_assignments a where a.task_id = ${t}.id and a.is_active and ${assignmentOverdue('a', t)}) as is_overdue,
  (select count(*) from task_attachments f where f.task_id = ${t}.id) as attachment_count,
  ${assignmentsJson(t)} as assignments`;

export const taskJoins = (t = 't') => `
  join users cu on cu.id = ${t}.created_by
  join employee_profiles cp on cp.user_id = ${t}.created_by`;

/**
 * Visibility rule (spec §4, §7): admin sees every task in the org; anyone sees tasks they created
 * or are assigned; an employee also sees tasks assigned to their own sub-users.
 * Params: $1 = org id, $2 = user id, $3 = role.
 */
export const visibleTo = (t = 't') => `(
  ${t}.organization_id = $1 and ${t}.deleted_at is null and (
    $3 = 'SUPER_ADMIN'
    or ${t}.created_by = $2
    or exists (select 1 from task_assignments v where v.task_id = ${t}.id and v.assignee_id = $2)
    or ($3 = 'EMPLOYEE' and exists (
      select 1 from task_assignments v join users vu on vu.id = v.assignee_id
       where v.task_id = ${t}.id and v.is_active and vu.manager_id = $2))
  ))`;
