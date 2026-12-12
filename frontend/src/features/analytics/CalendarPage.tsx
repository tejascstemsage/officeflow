import { useMemo, useState } from 'react';
import { addDays, addMonths, addWeeks, endOfMonth, endOfWeek, format, isSameDay, isSameMonth, isToday, startOfDay, startOfMonth, startOfWeek } from 'date-fns';
import { Link } from 'react-router-dom';
import { AlertTriangle, CalendarDays, CheckCircle2, ChevronLeft, ChevronRight, Flag, PlayCircle, Plus } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { Dialog } from '@/components/ui/dialog';
import { AssignTaskForm } from '@/features/tasks/AssignTaskForm';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState, Skeleton } from '@/components/ui/feedback';
import { NativeSelect } from '@/components/ui/select';
import { useAuth } from '@/features/auth/AuthProvider';
import { PriorityBadge, StatusBadge } from '@/features/tasks/bits';
import { ref } from '@/features/tasks/api';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';
import { useCalendar, useCalendarPeople, type CalEvent } from './api';

type View = 'month' | 'week' | 'day';
type Item = { kind: 'start' | 'due' | 'done'; at: Date; e: CalEvent };
const WEEK = { weekStartsOn: 1 } as const;

/** One chip per event: deadlines carry state (overdue / completed / due), starts are quieter. Icon + label, never colour alone. */
function Chip({ it, compact }: { it: Item; compact?: boolean }) {
  const { e, kind } = it;
  const overdue = kind === 'due' && e.is_overdue;
  const done = kind === 'done' || (kind === 'due' && e.status === 'COMPLETED');
  const Icon = kind === 'start' ? PlayCircle : overdue ? AlertTriangle : done ? CheckCircle2 : Flag;
  const label = kind === 'start' ? 'Starts' : overdue ? 'Overdue' : kind === 'done' ? 'Completed' : done ? 'Due (done)' : 'Due';
  return (
    <Link to={`/tasks/${e.id}`} title={`${label}: ${e.title}${e.assignees ? ` — ${e.assignees}` : ''}`}
      className={cn('flex items-center gap-1 truncate rounded px-1.5 py-0.5 text-xs transition-colors hover:brightness-95',
        kind === 'start' ? 'bg-muted text-muted-foreground' : overdue ? 'bg-danger/10 text-danger-ink' : done ? 'bg-success/10 text-success-ink' : 'bg-accent text-accent-foreground')}>
      <Icon className="size-3 shrink-0" />
      {!compact && <span className="sr-only">{label}: </span>}
      <span className="truncate">{e.title}</span>
    </Link>
  );
}

export default function CalendarPage() {
  const { user } = useAuth();
  const [view, setView] = useState<View>(() => (window.innerWidth < 768 ? 'day' : 'month'));
  const [cursor, setCursor] = useState(() => startOfDay(new Date()));
  const [assigneeId, setAssigneeId] = useState('');
  const [priority, setPriority] = useState('');
  const { data: people = [] } = useCalendarPeople();
  const navigate = useNavigate();
  // Assign-from-calendar: only today or future dates can be assigned; start defaults to today.
  const [assignFor, setAssignFor] = useState<Date | null>(null);
  const canAssign = user?.role === 'SUPER_ADMIN' || user?.role === 'EMPLOYEE';
  const today = startOfDay(new Date());
  const ymd = (d: Date) => format(d, 'yyyy-MM-dd');
  const openAssign = (d: Date) => { if (d >= today) setAssignFor(d); };

  const [from, to] = useMemo(() => {
    if (view === 'month') return [startOfWeek(startOfMonth(cursor), WEEK), endOfWeek(endOfMonth(cursor), WEEK)];
    if (view === 'week') return [startOfWeek(cursor, WEEK), endOfWeek(cursor, WEEK)];
    return [startOfDay(cursor), addDays(startOfDay(cursor), 1)];
  }, [view, cursor]);
  const { data = [], isLoading, isFetching } = useCalendar({ from: from.toISOString(), to: to.toISOString(), assigneeId: assigneeId || undefined, priority: priority || undefined });

  const items = useMemo(() => {
    const out: Item[] = [];
    for (const e of data) {
      out.push({ kind: 'due', at: new Date(e.deadline_at), e });
      if (!isSameDay(new Date(e.start_at), new Date(e.deadline_at))) out.push({ kind: 'start', at: new Date(e.start_at), e });
      if (e.completed_at && !isSameDay(new Date(e.completed_at), new Date(e.deadline_at))) out.push({ kind: 'done', at: new Date(e.completed_at), e });
    }
    return out.sort((a, b) => (a.kind === 'start' ? 1 : 0) - (b.kind === 'start' ? 1 : 0) || a.at.getTime() - b.at.getTime());
  }, [data]);
  const on = (d: Date) => items.filter((i) => isSameDay(i.at, d));

  const step = (n: number) => setCursor((c) => (view === 'month' ? addMonths(c, n) : view === 'week' ? addWeeks(c, n) : addDays(c, n)));
  const title = view === 'month' ? format(cursor, 'MMMM yyyy') : view === 'week' ? `${format(from, 'd MMM')} – ${format(to, 'd MMM yyyy')}` : format(cursor, 'EEEE, d MMMM yyyy');
  const days = useMemo(() => { const out: Date[] = []; for (let d = from; d <= to; d = addDays(d, 1)) out.push(d); return view === 'day' ? out.slice(0, 1) : out; }, [from, to, view]);

  return (
    <div className="mx-auto max-w-7xl space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Task Calendar</h1>
          <p className="text-sm text-muted-foreground">Start dates, deadlines and completions{user?.role === 'SUB_USER' ? ' for your tasks' : ''}. Click any task to open it.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
        {canAssign && <Button onClick={() => openAssign(view === 'month' && !isSameMonth(today, cursor) && cursor > today ? cursor : today)}><Plus /> Assign task</Button>}
        <div className="flex rounded-md border p-0.5" role="group" aria-label="Calendar view">
          {(['month', 'week', 'day'] as View[]).map((v) => (
            <button key={v} aria-pressed={view === v} onClick={() => setView(v)} className={cn('rounded px-3 py-1 text-sm font-medium capitalize', view === v ? 'bg-accent text-accent-foreground' : 'text-muted-foreground hover:text-foreground')}>{v}</button>
          ))}
        </div>
        </div>
      </div>

      <div className={cn('flex flex-wrap items-center gap-2', isFetching && 'opacity-70')}>
        <Button variant="outline" size="icon" aria-label="Previous" onClick={() => step(-1)}><ChevronLeft /></Button>
        <Button variant="outline" onClick={() => setCursor(startOfDay(new Date()))}>Today</Button>
        <Button variant="outline" size="icon" aria-label="Next" onClick={() => step(1)}><ChevronRight /></Button>
        <h2 className="mx-2 text-lg font-semibold">{title}</h2>
        <div className="ml-auto flex flex-wrap gap-2">
          {user?.role !== 'SUB_USER' && (
            <NativeSelect className="w-auto" value={assigneeId} onChange={(e) => setAssigneeId(e.target.value)} aria-label="Person">
              <option value="">{user?.role === 'SUPER_ADMIN' ? 'Everyone' : 'Me and my team'}</option>
              {people.map((p) => <option key={p.id} value={p.id}>{p.id === user?.id ? `${p.full_name} (me)` : p.full_name}</option>)}
            </NativeSelect>
          )}
          <NativeSelect className="w-auto" value={priority} onChange={(e) => setPriority(e.target.value)} aria-label="Priority">
            <option value="">Any priority</option><option value="URGENT">Urgent</option><option value="HIGH">High</option><option value="MEDIUM">Medium</option><option value="LOW">Low</option>
          </NativeSelect>
        </div>
      </div>

      <ul className="flex flex-wrap gap-4 text-xs text-muted-foreground" aria-label="Legend">
        <li className="flex items-center gap-1"><Flag className="size-3 text-accent-foreground" /> Due</li>
        <li className="flex items-center gap-1"><AlertTriangle className="size-3 text-danger-ink" /> Overdue</li>
        <li className="flex items-center gap-1"><CheckCircle2 className="size-3 text-success-ink" /> Completed</li>
        <li className="flex items-center gap-1"><PlayCircle className="size-3" /> Starts</li>
      </ul>

      {isLoading ? <Skeleton className="h-[32rem]" /> : view === 'month' ? (
        <Card className="overflow-hidden">
          <div className="grid grid-cols-7 border-b bg-muted/40 text-center text-xs font-medium text-muted-foreground">
            {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => <div key={d} className="py-2">{d}</div>)}
          </div>
          <div className="grid grid-cols-7">
            {days.map((d) => {
              const list = on(d);
              return (
                <div key={d.toISOString()} className={cn('group min-h-28 border-b border-r p-1.5', !isSameMonth(d, cursor) && 'bg-muted/30')}>
                  <div className="mb-1 flex items-center justify-between">
                    <button onClick={() => { setCursor(d); setView('day'); }} aria-label={`Open ${format(d, 'd MMMM')}`}
                      className={cn('flex size-6 items-center justify-center rounded-full text-xs', isToday(d) ? 'bg-primary font-semibold text-primary-foreground' : !isSameMonth(d, cursor) ? 'text-muted-foreground' : 'hover:bg-muted')}>{format(d, 'd')}</button>
                    {canAssign && d >= today && (
                      <button onClick={() => openAssign(d)} aria-label={`Assign a task due ${format(d, 'd MMMM')}`} title="Assign a task due this day"
                        className="flex size-6 items-center justify-center rounded-md text-muted-foreground opacity-0 transition-opacity hover:bg-accent hover:text-accent-foreground focus-visible:opacity-100 group-hover:opacity-100 max-md:opacity-100">
                        <Plus className="size-3.5" />
                      </button>
                    )}
                  </div>
                  <div className="space-y-0.5">
                    {list.slice(0, 3).map((it) => <Chip key={`${it.kind}-${it.e.id}`} it={it} compact />)}
                    {list.length > 3 && <button onClick={() => { setCursor(d); setView('day'); }} className="px-1.5 text-xs font-medium text-primary hover:underline">+{list.length - 3} more</button>}
                  </div>
                </div>
              );
            })}
          </div>
        </Card>
      ) : (
        <div className={cn('grid gap-3 [&>*]:min-w-0', view === 'week' && 'md:grid-cols-7')}>
          {days.map((d) => {
            const list = on(d);
            return (
              <Card key={d.toISOString()} className={cn('p-3', isToday(d) && 'border-primary')}>
                <div className="mb-2 flex items-center justify-between gap-2">
                  <p className={cn('text-sm font-semibold', isToday(d) && 'text-primary')}>{format(d, view === 'week' ? 'EEE d' : 'EEEE, d MMMM')}</p>
                  {canAssign && d >= today && <Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => openAssign(d)} aria-label={`Assign a task due ${format(d, 'd MMMM')}`}><Plus />{view === 'day' && ' Assign task'}</Button>}
                </div>
                {list.length === 0 ? <p className="text-xs text-muted-foreground">Nothing scheduled</p> : view === 'week' ? (
                  <div className="space-y-1">{list.map((it) => <Chip key={`${it.kind}-${it.e.id}`} it={it} />)}</div>
                ) : (
                  <ul className="divide-y">
                    {list.map((it) => (
                      <li key={`${it.kind}-${it.e.id}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5">
                        <span className="w-16 shrink-0 text-xs text-muted-foreground">{(it.kind === 'due' ? it.e.deadline_time_set : it.kind === 'start' ? it.e.start_time_set : true) ? format(it.at, 'h:mm a') : 'All day'}</span>
                        <div className="w-28 shrink-0"><Chip it={it} compact /></div>
                        <Link to={`/tasks/${it.e.id}`} className="min-w-0 flex-1 basis-48 hover:underline"><p className="truncate text-sm font-medium">{it.e.title}</p><p className="truncate text-xs text-muted-foreground"><span className="font-mono">{ref(it.e.task_number)}</span> · {it.e.assignees}</p></Link>
                        <PriorityBadge p={it.e.priority} /><StatusBadge s={it.e.status} />
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            );
          })}
        </div>
      )}
      {!isLoading && data.length === 0 && <EmptyState icon={CalendarDays} title="Nothing in this period" description={canAssign ? 'Use + on any day to assign a task due that day.' : 'Try another month, or clear the filters.'} />}
      {assignFor && (
        <Dialog open onOpenChange={(o) => !o && setAssignFor(null)} className="max-w-3xl" title={`Assign a task due ${format(assignFor, 'EEEE, d MMMM')}`}
          description="The deadline is set to this day — change it below if you need a different date or time.">
          <AssignTaskForm flat
            initial={{ deadlineDate: ymd(assignFor), startDate: ymd(today) }}
            onCancel={() => setAssignFor(null)}
            onDone={(t) => { setAssignFor(null); toast.success('It now appears on the calendar', { action: { label: 'Open task', onClick: () => navigate(`/tasks/${t.id}`) } }); }} />
        </Dialog>
      )}
    </div>
  );
}
