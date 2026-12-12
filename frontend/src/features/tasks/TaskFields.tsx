import type { UseFormRegister, FieldErrors } from 'react-hook-form';
import { z } from 'zod';
import { FieldError, Input, Label } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import type { Task, TaskInput } from './api';

const baseDetailsSchema = z.object({
  title: z.string().trim().min(3, 'Title must be at least 3 characters').max(200),
  description: z.string().max(10_000),
  instructions: z.string().max(5000),
  category: z.string().max(60),
  taskType: z.string().max(60),
  priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']),
  effortHours: z.string().regex(/^\d*$/, 'Whole hours'),
  effortMinutes: z.string().regex(/^\d*$/, 'Whole minutes'),
  startDate: z.string().min(1, 'Choose a start date'),
  startTime: z.string(),
  deadlineDate: z.string().min(1, 'Choose a deadline'),
  deadlineTime: z.string(),
});

/** Form schema for task details. Disallows backdated dates unless preserving an existing task's original date. */
export function makeDetailsSchema(existing?: { startDate?: string; deadlineDate?: string }) {
  return baseDetailsSchema
    .refine((v) => {
      const today = todayYmd();
      return v.startDate >= today || (existing?.startDate !== undefined && v.startDate === existing.startDate);
    }, { path: ['startDate'], message: 'Start date cannot be before today' })
    .refine((v) => {
      const today = todayYmd();
      return v.deadlineDate >= today || (existing?.deadlineDate !== undefined && v.deadlineDate === existing.deadlineDate);
    }, { path: ['deadlineDate'], message: 'Deadline cannot be before today' })
    .refine((v) => toInstant(v.deadlineDate, v.deadlineTime, true) >= toInstant(v.startDate, v.startTime, false), {
      path: ['deadlineDate'], message: 'Deadline must be on or after the start',
    });
}

export const detailsSchema = makeDetailsSchema();
export type DetailsValues = z.infer<typeof baseDetailsSchema>;

/** Date + optional time → instant. No time means start of day for starts and end of day for deadlines. */
export const toInstant = (date: string, time: string, end: boolean) => new Date(`${date}T${time || (end ? '23:59:59' : '00:00')}`);
export const localDate = (iso: string) => { const d = new Date(iso); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
export const todayYmd = () => localDate(new Date().toISOString());
const localTime = (iso: string) => { const d = new Date(iso); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };

export function detailsDefaults(t?: Task): DetailsValues {
  const today = todayYmd();
  return {
    title: t?.title ?? '', description: t?.description ?? '', instructions: t?.instructions ?? '', category: t?.category ?? '',
    taskType: t?.task_type ?? '', priority: t?.priority ?? 'MEDIUM',
    effortHours: t?.estimated_minutes ? String(Math.floor(t.estimated_minutes / 60)) : '',
    effortMinutes: t?.estimated_minutes ? String(t.estimated_minutes % 60 || '') : '',
    startDate: t ? localDate(t.start_at) : today, startTime: t?.start_time_set ? localTime(t.start_at) : '',
    deadlineDate: t ? localDate(t.deadline_at) : '', deadlineTime: t?.deadline_time_set ? localTime(t.deadline_at) : '',
  };
}

export function toInput(v: DetailsValues): TaskInput {
  const mins = Number(v.effortHours || 0) * 60 + Number(v.effortMinutes || 0);
  return {
    title: v.title.trim(), description: v.description.trim(), instructions: v.instructions.trim() || null,
    category: v.category.trim() || null, taskType: v.taskType.trim() || null, priority: v.priority, estimatedMinutes: mins || null,
    startAt: toInstant(v.startDate, v.startTime, false).toISOString(), startTimeSet: Boolean(v.startTime),
    deadlineAt: toInstant(v.deadlineDate, v.deadlineTime, true).toISOString(), deadlineTimeSet: Boolean(v.deadlineTime),
  };
}

export function TaskFields({ register, errors, categories = [], taskTypes = [], minStartDate, minDeadlineDate }: {
  register: UseFormRegister<any>; errors: FieldErrors<DetailsValues>; categories?: string[]; taskTypes?: string[]; minStartDate?: string; minDeadlineDate?: string;
}) {
  const today = todayYmd();
  const inv = (n: keyof DetailsValues) => ({ id: n, 'aria-invalid': !!errors[n] });
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <div className="space-y-1.5 sm:col-span-2">
        <Label htmlFor="title">Task title<span className="text-danger-ink"> *</span></Label>
        <Input {...inv('title')} placeholder="e.g. Prepare kits for the Nashik school workshop" {...register('title')} />
        <FieldError message={errors.title?.message} />
      </div>
      <div className="space-y-1.5 sm:col-span-2">
        <Label htmlFor="description">Description</Label>
        <Textarea {...inv('description')} rows={4} placeholder="What needs to be done, and what does done look like?" {...register('description')} />
        <FieldError message={errors.description?.message} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="priority">Priority<span className="text-danger-ink"> *</span></Label>
        <NativeSelect {...inv('priority')} {...register('priority')}>
          <option value="LOW">Low</option><option value="MEDIUM">Medium</option><option value="HIGH">High</option><option value="URGENT">Urgent</option>
        </NativeSelect>
      </div>
      <div className="space-y-1.5">
        <Label>Estimated effort</Label>
        <div className="flex items-center gap-2">
          <Input {...inv('effortHours')} inputMode="numeric" placeholder="0" className="w-20" aria-label="Hours" {...register('effortHours')} /><span className="text-sm text-muted-foreground">h</span>
          <Input {...inv('effortMinutes')} inputMode="numeric" placeholder="0" className="w-20" aria-label="Minutes" {...register('effortMinutes')} /><span className="text-sm text-muted-foreground">min</span>
        </div>
        <FieldError message={errors.effortHours?.message ?? errors.effortMinutes?.message} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="category">Category</Label>
        <Input {...inv('category')} list="task-categories" placeholder="e.g. Training, Sales, Admin" {...register('category')} />
        <datalist id="task-categories">{categories.map((c) => <option key={c} value={c} />)}</datalist>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="taskType">Task type</Label>
        <Input {...inv('taskType')} list="task-types" placeholder="e.g. One-time, Recurring, Follow-up" {...register('taskType')} />
        <datalist id="task-types">{taskTypes.map((c) => <option key={c} value={c} />)}</datalist>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="startDate">Start date<span className="text-danger-ink"> *</span></Label>
        <div className="flex gap-2">
          <Input type="date" min={minStartDate === undefined ? today : minStartDate || undefined} {...inv('startDate')} {...register('startDate')} />
          <Input type="time" aria-label="Start time (optional)" className="w-32" {...register('startTime')} />
        </div>
        <FieldError message={errors.startDate?.message} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="deadlineDate">Deadline<span className="text-danger-ink"> *</span></Label>
        <div className="flex gap-2">
          <Input type="date" min={minDeadlineDate === undefined ? today : minDeadlineDate || undefined} {...inv('deadlineDate')} {...register('deadlineDate')} />
          <Input type="time" aria-label="Deadline time (optional)" className="w-32" {...register('deadlineTime')} />
        </div>
        <p className="text-xs text-muted-foreground">Time is optional — without one, the deadline is the end of that day.</p>
        <FieldError message={errors.deadlineDate?.message} />
      </div>
      <div className="space-y-1.5 sm:col-span-2">
        <Label htmlFor="instructions">Additional instructions</Label>
        <Textarea {...inv('instructions')} rows={3} placeholder="Anything else they should know" {...register('instructions')} />
      </div>
    </div>
  );
}
