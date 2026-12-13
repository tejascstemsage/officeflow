import { useEffect, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { Link } from 'react-router-dom';
import { Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { EmptyState, Skeleton } from '@/components/ui/feedback';
import { FieldError, Label } from '@/components/ui/input';
import { MultiSelect } from '@/components/ui/multiselect';
import { useAuth } from '@/features/auth/AuthProvider';
import { errorMessage, fieldErrors } from '@/lib/api';
import { useTaskMutations, useTaskOptions, type Task } from './api';
import { AttachmentPicker } from './AttachmentPicker';
import { detailsDefaults, detailsSchema, TaskFields, toInput } from './TaskFields';

/** Declared at module level so form inputs keep focus between renders. */
function Section({ title, description, children, flat }: { title: string; description?: string; children: React.ReactNode; flat?: boolean }) {
  return flat ? (
    <section className="space-y-3"><div><h3 className="text-sm font-semibold">{title}</h3>{description && <p className="text-xs text-muted-foreground">{description}</p>}</div>{children}</section>
  ) : (
    <Card><CardHeader><CardTitle>{title}</CardTitle>{description && <CardDescription>{description}</CardDescription>}</CardHeader><CardContent>{children}</CardContent></Card>
  );
}

const schema = detailsSchema.and(z.object({ assigneeIds: z.array(z.string()).min(1, 'Choose at least one person') }));
type Values = z.infer<typeof schema>;

/**
 * The full "assign a task" form, shared by the Assign Task page and the Task Calendar
 * (where it opens pre-filled with the chosen day). Same validation and rules either way.
 */
export function AssignTaskForm({ initial, onDone, onCancel, flat, preselectSelf, selfOnly }: {
  initial?: { startDate?: string; deadlineDate?: string };
  onDone: (t: Task) => void;
  onCancel: () => void;
  /** Render without card chrome (inside a dialog). */
  flat?: boolean;
  /** Start with "me" selected (personal task). */
  preselectSelf?: boolean;
  /** Team members: the only choice is themselves, so the picker is hidden. */
  selfOnly?: boolean;
}) {
  const { user } = useAuth();
  const isAdmin = user?.role === 'SUPER_ADMIN';
  const { data: opts, isLoading } = useTaskOptions();
  const { create, upload } = useTaskMutations();
  const [files, setFiles] = useState<File[]>([]);
  const [links, setLinks] = useState<string[]>([]);
  const { register, handleSubmit, control, setError, setValue, getValues, watch, formState: { errors, isSubmitting } } =
    useForm<Values>({ resolver: zodResolver(schema), defaultValues: { ...detailsDefaults(), ...initial, assigneeIds: [] } });
  const me = opts?.assignees.find((a) => a.is_self || a.id === user?.id);
  // Personal task: pre-select "me" once the options have loaded.
  useEffect(() => {
    if (me && (preselectSelf || selfOnly) && getValues('assigneeIds').length === 0) setValue('assigneeIds', [me.id]);
  }, [me, preselectSelf, selfOnly, getValues, setValue]);
  const chosen = watch('assigneeIds');
  const personal = !!me && chosen.length === 1 && chosen[0] === me.id;
  const includesMe = !!me && chosen.includes(me.id) && chosen.length > 1;

  const onSubmit = async (v: Values) => {
    try {
      const task = await create.mutateAsync({ ...toInput(v), assigneeIds: v.assigneeIds, driveLinks: links });
      if (files.length) {
        try { await upload.mutateAsync({ id: task.id, files }); }
        catch (e) { toast.error(`Task created, but the files couldn't be uploaded: ${errorMessage(e)}. You can add them from the task page.`); }
      }
      toast.success(`Task OF-${task.task_number} ${personal || selfOnly ? "added to your tasks" : "assigned"}`);
      onDone(task);
    } catch (e) {
      const fe = fieldErrors(e);
      Object.entries(fe).forEach(([k, m]) => setError((k === 'deadlineAt' ? 'deadlineDate' : k === 'startAt' ? 'startDate' : k) as keyof Values, { message: m }));
      toast.error(Object.keys(fe).length ? 'Please fix the highlighted fields' : errorMessage(e));
    }
  };

  if (isLoading) return <Skeleton className="h-96" />;
  if (!opts?.assignees.length)
    return (
      <EmptyState icon={Users} title={isAdmin ? 'No active employees yet' : 'No active team members yet'}
        description={isAdmin ? 'Tasks can be assigned once an employee has activated their account.' : 'Add sub-users to your team. Once they activate their accounts you can assign them tasks.'}
        action={<Button asChild><Link to={isAdmin ? '/employees' : '/team'}>{isAdmin ? 'Go to Employees' : 'Go to My Team'}</Link></Button>} />
    );

  return (
    <form id="assign-task-form" onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-6">
      {selfOnly ? (
        <p className="rounded-md border border-dashed bg-muted/40 px-4 py-3 text-sm text-muted-foreground">
          This task is for you{me ? ` (${me.full_name})` : ''}. It appears on your dashboard and My Tasks — no emails are sent.
        </p>
      ) : (
        <Section flat={flat} title="Who is it for?">
          <div className="space-y-1.5">
            <Label htmlFor="assigneeIds">Assign to<span className="text-danger-ink"> *</span></Label>
            <Controller control={control} name="assigneeIds" render={({ field }) => (
              <MultiSelect id="assigneeIds" value={field.value} onChange={field.onChange} invalid={!!errors.assigneeIds}
                placeholder={isAdmin ? 'Search employees or yourself…' : 'Search your team, the admin or yourself…'}
                options={opts.assignees.map((a) => ({
                  value: a.id,
                  label: a.id === me?.id ? `Me (${a.full_name})` : a.role === 'SUPER_ADMIN' ? `${a.full_name} (Admin)` : a.full_name,
                  hint: a.id === me?.id ? 'Personal task — no emails' : a.designation,
                }))} />
            )} />
            <p className="text-xs text-muted-foreground">
              {personal ? 'Personal task: it shows only on your own dashboard and My Tasks. No emails are sent.'
                : includesMe ? 'The others are notified and emailed as usual; you won’t be emailed about your own copy.'
                : 'Choosing several people gives each their own copy to track — progress is measured per person.'}
            </p>
            <FieldError message={errors.assigneeIds?.message} />
          </div>
        </Section>
      )}
      <Section flat={flat} title="Task details"><TaskFields register={register} errors={errors} categories={opts.categories} taskTypes={opts.taskTypes} /></Section>
      <Section flat={flat} title="Attachments" description="Optional — reference documents or Google Drive links."><AttachmentPicker files={files} setFiles={setFiles} links={links} setLinks={setLinks} /></Section>
      <div className="flex justify-end gap-2 pb-2">
        <Button type="button" variant="outline" onClick={onCancel} disabled={isSubmitting}>Cancel</Button>
        <Button type="submit" loading={isSubmitting}>{personal || selfOnly ? 'Add task' : 'Assign task'}</Button>
      </div>
    </form>
  );
}
