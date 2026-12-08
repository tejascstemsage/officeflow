import { formatDistanceToNow } from 'date-fns';
import { Link } from 'react-router-dom';
import { AlertTriangle, Ban, Bell, CheckCircle2, CircleDashed, ClipboardList, Clock, Loader, Percent, Timer } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { EmptyState, ProgressBar } from '@/components/ui/feedback';
import { Stat } from '@/components/ui/stat';
import { MeterList, StackedStatusBars, TrendLines } from '@/components/charts/Charts';
import { ChartCard } from '@/components/charts/ChartCard';
import { Deadline, PriorityBadge } from '@/features/tasks/bits';
import { priorityLabel, ref } from '@/features/tasks/api';
import { useNotificationMutations } from '@/features/notifications/api';
import { pct, type ActivityItem, type Counts, type MyDashboard, type TrendPoint } from './api';

/** The standard KPI row for a set of counts. `link` makes tiles open the relevant task list. */
export function CountTiles({ c, extra, link }: { c: Counts; extra?: React.ReactNode; link?: (k: string) => string | undefined }) {
  return (
    <div className={`grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5 ${extra ? '2xl:grid-cols-9' : 'xl:grid-cols-7'}`}>
      {extra}
      <Stat label="Assigned" value={c.total} icon={ClipboardList} to={link?.('all')} />
      <Stat label="Pending" value={c.pending} icon={CircleDashed} to={link?.('PENDING')} />
      <Stat label="In progress" value={c.in_progress} icon={Loader} to={link?.('IN_PROGRESS')} />
      <Stat label="Completed" value={c.completed} icon={CheckCircle2} tone="success" to={link?.('COMPLETED')} />
      <Stat label="Blocked" value={c.blocked} icon={Ban} tone="warning" to={link?.('BLOCKED')} />
      <Stat label="Overdue" value={c.overdue} icon={AlertTriangle} tone="danger" to={link?.('overdue')} />
      <Stat label="Completion rate" value={pct(c.completion_rate)} icon={Percent} hint={c.on_time_rate != null ? `${c.on_time_rate}% of completions on time` : undefined} />
    </div>
  );
}

/** Status distribution as a meter list (shares of the whole), with icon + label so colour never carries meaning alone. */
export function DistributionCard({ c, title = 'Task distribution' }: { c: Counts; title?: string }) {
  const rows = [
    { label: 'Pending', value: c.pending, icon: <CircleDashed className="size-4 text-muted-foreground" /> },
    { label: 'In progress', value: c.in_progress, icon: <Loader className="size-4 text-muted-foreground" /> },
    { label: 'Completed', value: c.completed, icon: <CheckCircle2 className="size-4 text-success-ink" /> },
    { label: 'Blocked', value: c.blocked, icon: <Ban className="size-4 text-warning-ink" /> },
    { label: 'Overdue', value: c.overdue, icon: <AlertTriangle className="size-4 text-danger-ink" /> },
  ];
  return (
    <ChartCard title={title} description={`${c.total} assignments · overdue overlaps the open statuses`}
      table={{ columns: ['Status', 'Assignments', 'Share'], rows: rows.map((r) => [r.label, r.value, c.total ? `${Math.round((r.value / c.total) * 100)}%` : '—']) }}>
      <MeterList rows={rows.map((r) => ({ ...r, sub: c.total ? `${Math.round((r.value / c.total) * 100)}%` : undefined }))} max={Math.max(1, c.total)} />
    </ChartCard>
  );
}

export function PriorityCard({ data }: { data: { priority: keyof typeof priorityLabel; count: number }[] }) {
  return (
    <ChartCard title="Priority distribution" table={{ columns: ['Priority', 'Assignments'], rows: data.map((d) => [priorityLabel[d.priority], d.count]) }}>
      <MeterList rows={data.map((d) => ({ label: priorityLabel[d.priority], value: d.count }))} />
    </ChartCard>
  );
}

export function TrendCard({ data, title = 'Monthly task trend' }: { data: TrendPoint[]; title?: string }) {
  return (
    <ChartCard title={title} description="Assigned and completed in each month; overdue = deadline that month, not met; blocked = times blocked."
      table={{ columns: ['Month', 'Assigned', 'Completed', 'Overdue', 'Blocked'], rows: data.map((d) => [d.month, d.assigned, d.completed, d.overdue, d.blocked]) }}>
      <TrendLines data={data} />
    </ChartCard>
  );
}

export function PeopleStatusCard({ title, description, people, className }: { title: string; description?: string; people: { name: string; c: Counts }[]; className?: string }) {
  return (
    <ChartCard className={className} title={title} description={description}
      table={{ columns: ['Name', 'Assigned', 'Completed', 'In progress', 'Pending', 'Blocked', 'Overdue', 'Completion'], rows: people.map((p) => [p.name, p.c.total, p.c.completed, p.c.in_progress, p.c.pending, p.c.blocked, p.c.overdue, pct(p.c.completion_rate)]) }}>
      {people.every((p) => p.c.total === 0) ? <p className="py-8 text-center text-sm text-muted-foreground">No tasks assigned yet.</p> : (
        <>
          <StackedStatusBars rows={people.filter((p) => p.c.total > 0).sort((a, b) => b.c.total - a.c.total).slice(0, 15).map((p) => ({ name: p.name, ...p.c }))} />
          {people.some((p) => p.c.total === 0) && <p className="mt-2 text-xs text-muted-foreground">{people.filter((p) => p.c.total === 0).length} with no tasks in this view are hidden — see the table for everyone.</p>}
        </>
      )}
    </ChartCard>
  );
}

export function UpcomingCard({ items }: { items: MyDashboard['upcoming'] }) {
  return (
    <Card>
      <CardHeader><CardTitle className="flex items-center gap-2"><Timer className="size-4" /> Due soon &amp; overdue</CardTitle></CardHeader>
      <CardContent>
        {!items.length ? <p className="py-4 text-sm text-muted-foreground">Nothing overdue or due in the next 7 days.</p> : (
          <ul className="divide-y">
            {items.map((t) => (
              <li key={t.id} className="py-2.5">
                <Link to={`/tasks/${t.id}`} className="block space-y-1 hover:opacity-80">
                  <div className="flex items-center gap-2"><span className="font-mono text-xs text-muted-foreground">{ref(t.task_number)}</span><PriorityBadge p={t.priority} /></div>
                  <p className="truncate text-sm font-medium">{t.title}</p>
                  <div className="flex items-center justify-between gap-3 text-xs"><Deadline at={t.deadline_at} timeSet={t.deadline_time_set} done={false} overdue={t.is_overdue} /><span className="flex w-24 items-center gap-1.5"><ProgressBar value={t.progress} />{t.progress}%</span></div>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

export function NotificationsCard({ items }: { items: MyDashboard['notifications'] }) {
  const { read } = useNotificationMutations();
  return (
    <Card>
      <CardHeader><CardTitle className="flex items-center gap-2"><Bell className="size-4" /> Recent notifications</CardTitle></CardHeader>
      <CardContent>
        {!items.length ? <p className="py-4 text-sm text-muted-foreground">No notifications yet.</p> : (
          <ul className="space-y-3">
            {items.map((n) => {
              const body = <><p className={`text-sm ${n.read_at ? '' : 'font-semibold'}`}>{n.title}</p><p className="line-clamp-2 text-xs text-muted-foreground">{n.body}</p><p className="text-xs text-muted-foreground">{formatDistanceToNow(new Date(n.created_at), { addSuffix: true })}</p></>;
              return <li key={n.id}>{n.task_id ? <Link to={`/tasks/${n.task_id}`} onClick={() => !n.read_at && read.mutate(n.id)} className="block hover:opacity-80">{body}</Link> : <button type="button" className="text-left" onClick={() => !n.read_at && read.mutate(n.id)}>{body}</button>}</li>;
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

const verb: Record<string, string> = {
  CREATED: 'created', ASSIGNED: 'assigned', READ: 'opened', ACCEPTED: 'accepted', STARTED: 'started', PROGRESS_CHANGED: 'updated progress on',
  BLOCKED: 'is blocked on', UNBLOCKED: 'unblocked', COMPLETED: 'completed', REASSIGNED: 'reassigned', UPDATED: 'edited', DELETED: 'deleted',
};
export function ActivityCard({ items, title = 'Recent activity', taskLink = (id: string) => `/tasks/${id}` }: { items: ActivityItem[]; title?: string; taskLink?: (id: string) => string }) {
  return (
    <Card>
      <CardHeader><CardTitle className="flex items-center gap-2"><Clock className="size-4" /> {title}</CardTitle></CardHeader>
      <CardContent>
        {!items.length ? <EmptyState icon={Clock} title="No activity yet" description="Task updates will appear here." /> : (
          <ul className="space-y-3">
            {items.map((a) => (
              <li key={a.id} className="text-sm">
                <Link to={taskLink(a.task_id)} className="hover:underline">
                  <b>{a.actor_name ?? 'System'}</b> {verb[a.event] ?? a.event.toLowerCase()} <span className="text-muted-foreground">{ref(a.task_number)}</span> {a.title}
                  {a.event === 'ASSIGNED' && a.assignee_name && <> to <b>{a.assignee_name}</b></>}
                  {a.event === 'PROGRESS_CHANGED' && <> → {String(a.to_value)}%</>}
                </Link>
                <p className="text-xs text-muted-foreground">{formatDistanceToNow(new Date(a.created_at), { addSuffix: true })}</p>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
