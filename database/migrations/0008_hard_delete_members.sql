-- Deleting a member now removes their data from the database (owner's decision, Dec 2026).
-- purge_user(uid) deletes the person, their profile, sign-in data, notifications, the tasks they
-- created (with attachments, timeline and comments) and their own task assignments. Tasks other
-- people created that were assigned only to them are removed too. It returns the storage paths of
-- files that must also be deleted from Supabase Storage. The audit trail keeps the event
-- ("member deleted") but loses the link to the deleted account (actor set to null).

-- 1. Audit rows stay append-only, except that a deleted person's id may be cleared from them.
create or replace function forbid_audit_mutation() returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE'
     and new.actor_id is null and old.actor_id is not null
     and (to_jsonb(new) - 'actor_id') = (to_jsonb(old) - 'actor_id') then
    return new;
  end if;
  raise exception 'audit_logs is append-only';
end $$;

-- 2. The purge itself.
create or replace function purge_user(uid uuid) returns text[] language plpgsql as $$
declare
  paths text[];
  touched uuid[];
begin
  if exists (select 1 from users where manager_id = uid) then
    raise exception 'purge_user: % still has team members', uid using errcode = 'P0001';
  end if;

  -- Files to remove from storage: attachments on tasks they created, and their profile photo.
  select coalesce(array_agg(f.storage_path), '{}') into paths
    from task_attachments f join tasks t on t.id = f.task_id
   where t.created_by = uid and f.storage_path is not null;
  select paths || coalesce(array_agg(p.avatar_path), '{}') into paths
    from employee_profiles p where p.user_id = uid and p.avatar_path is not null;

  -- Tasks they created (assignments, attachments, timeline and comments cascade).
  delete from tasks where created_by = uid;

  -- Their assignments on other people's tasks; drop tasks left with nobody assigned.
  select coalesce(array_agg(distinct task_id), '{}') into touched from task_assignments where assignee_id = uid;
  delete from task_assignments where assignee_id = uid;
  delete from tasks t where t.id = any(touched)
     and not exists (select 1 from task_assignments a where a.task_id = t.id);

  -- Remaining references to them elsewhere.
  update task_assignments a set assigned_by = t.created_by from tasks t where a.task_id = t.id and a.assigned_by = uid;
  update tasks set deleted_by = null where deleted_by = uid;
  update task_activity_logs set actor_id = null where actor_id = uid;
  delete from task_comments where author_id = uid;
  delete from task_attachments where uploaded_by = uid;
  delete from employee_monthly_snapshots where user_id = uid;
  update audit_logs set actor_id = null where actor_id = uid;

  -- The account itself (profile, preferences, sessions, tokens, notifications and their deliveries cascade).
  delete from users where id = uid;
  return paths;
end $$;

-- 3. Purge everyone who was "deleted" before this change (team members first, then their leaders).
do $$
declare r record;
begin
  for r in select id from users where deleted_at is not null order by (role = 'EMPLOYEE'), created_at loop
    if not exists (select 1 from users where manager_id = r.id) then
      perform purge_user(r.id);
    end if;
  end loop;
end $$;
