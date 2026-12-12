import { useEffect, useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Label } from '@/components/ui/input';
import { NativeSelect, SearchableSelect } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { errorMessage, fieldErrors } from '@/lib/api';
import { useTaskMutations, useTaskOptions, type Assignment, type TaskDetail } from './api';
import { detailsDefaults, localDate, makeDetailsSchema, TaskFields, todayYmd, toInput, type DetailsValues } from './TaskFields';

export function EditTaskDialog({ task, onClose }: { task: TaskDetail; onClose: () => void }) {
  const { update } = useTaskMutations();
  const { data: opts } = useTaskOptions();
  const today = todayYmd();
  const origStart = localDate(task.start_at);
  const origDeadline = localDate(task.deadline_at);
  const schema = useMemo(() => makeDetailsSchema({ startDate: origStart, deadlineDate: origDeadline }), [origStart, origDeadline]);
  const { register, handleSubmit, setError, formState: { errors, isSubmitting } } = useForm<DetailsValues>({ resolver: zodResolver(schema), defaultValues: detailsDefaults(task) });
  const onSubmit = async (v: DetailsValues) => {
    try { await update.mutateAsync({ id: task.id, ...toInput(v) }); toast.success('Task updated'); onClose(); }
    catch (e) {
      const fe = fieldErrors(e);
      Object.entries(fe).forEach(([k, m]) => setError((k === 'deadlineAt' ? 'deadlineDate' : k === 'startAt' ? 'startDate' : k) as keyof DetailsValues, { message: m }));
      toast.error(Object.keys(fe).length ? 'Please fix the highlighted fields' : errorMessage(e));
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`Edit OF-${task.task_number}`} className="max-w-3xl"
      description="Assignees are notified if the title, priority or deadline changes."
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button form="edit-task" type="submit" loading={isSubmitting}>Save changes</Button></>}>
      <form id="edit-task" onSubmit={handleSubmit(onSubmit)} noValidate>
        <TaskFields register={register} errors={errors} categories={opts?.categories} taskTypes={opts?.taskTypes}
          minStartDate={origStart < today ? '' : today} minDeadlineDate={origDeadline < today ? '' : today} />
      </form>
    </Dialog>
  );
}

export function ReassignDialog({ task, onClose }: { task: TaskDetail; onClose: () => void }) {
  const { reassign } = useTaskMutations();
  const { data: opts } = useTaskOptions();
  const [from, setFrom] = useState(task.assignments[0]?.assignee_id ?? '');
  const [to, setTo] = useState('');
  const current = new Set(task.assignments.map((a) => a.assignee_id));
  const submit = async () => {
    if (!to) return toast.error('Choose who should take over');
    try { await reassign.mutateAsync({ id: task.id, fromAssigneeId: from, toAssigneeId: to }); toast.success('Task reassigned'); onClose(); }
    catch (e) { toast.error(errorMessage(e)); }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Reassign task" description="The new person starts fresh; the previous person's history stays in the timeline."
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button onClick={submit} loading={reassign.isPending}>Reassign</Button></>}>
      <div className="space-y-4">
        {task.assignments.length > 1 && (
          <div className="space-y-1.5">
            <Label htmlFor="from">Take it from</Label>
            <NativeSelect id="from" value={from} onChange={(e) => setFrom(e.target.value)}>
              {task.assignments.map((a: Assignment) => <option key={a.assignee_id} value={a.assignee_id}>{a.name}</option>)}
            </NativeSelect>
          </div>
        )}
        <div className="space-y-1.5">
          <Label htmlFor="to">Give it to</Label>
          <SearchableSelect id="to" value={to} onChange={setTo} placeholder="Choose a person"
            options={(opts?.assignees ?? []).filter((a) => !current.has(a.id)).map((a) => ({ value: a.id, label: a.role === 'SUPER_ADMIN' ? `${a.full_name} (Admin)` : a.full_name, hint: a.designation }))} />
        </div>
      </div>
    </Dialog>
  );
}

export function BlockDialog({ onSubmit, onClose, loading }: { onSubmit: (reason: string) => void; onClose: () => void; loading: boolean }) {
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => setErr(null), [reason]);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="What's blocking you?" description="Your manager and the administrator will be notified with this reason."
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button variant="danger" loading={loading} onClick={() => (reason.trim().length < 3 ? setErr('Please describe the blocker (at least 3 characters)') : onSubmit(reason.trim()))}>Mark as blocked</Button></>}>
      <Label htmlFor="reason" className="sr-only">Reason</Label>
      <Textarea id="reason" autoFocus rows={4} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Waiting for the school to confirm the lab timing" aria-invalid={!!err} />
      {err && <p role="alert" className="mt-1 text-xs text-danger-ink">{err}</p>}
    </Dialog>
  );
}
