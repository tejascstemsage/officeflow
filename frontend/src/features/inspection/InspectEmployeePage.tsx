import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { ChevronRight, ClipboardList, UserX } from 'lucide-react';
import { Avatar } from '@/components/ui/avatar';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge, EmptyState, ProgressBar, Skeleton } from '@/components/ui/feedback';
import { Pagination, Table, Td, Th } from '@/components/ui/table';
import { MeterList } from '@/components/charts/Charts';
import { useInspect, useInspectTasks, type PersonTask } from '@/features/dashboard/api';
import { ActivityCard, CountTiles, PeopleStatusCard, TrendCard } from '@/features/dashboard/widgets';
import { ref } from '@/features/tasks/api';
import { Deadline, fmtDate, PriorityBadge, StatusBadge } from '@/features/tasks/bits';
import { cn } from '@/lib/utils';
import { ReadOnlyBanner } from './ReadOnlyBanner';

type Tab = 'overview' | 'tasks' | 'team' | 'activity';

/** Admin's read-only view of one employee's area, navigable down the hierarchy (employee → sub-user → task). */
export default function InspectEmployeePage() {
  const { id = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const tab = (params.get('tab') as Tab) || 'overview';
  const memberId = params.get('member') ?? undefined;
  const { data, isLoading, isError } = useInspect(id);

  if (isLoading) return <div className="mx-auto max-w-7xl space-y-4"><Skeleton className="h-10" /><Skeleton className="h-24" /><Skeleton className="h-72" /></div>;
  if (isError || !data) return <div className="mx-auto max-w-lg pt-10"><EmptyState icon={UserX} title="Employee not found" description="They may have been removed." /></div>;
  const e = data.employee;
  const member = data.members.find((m) => m.id === memberId);
  const go = (t: Tab, extra: Record<string, string> = {}) => setParams({ ...(t === 'overview' ? {} : { tab: t }), ...extra });

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <ReadOnlyBanner who={e.full_name} />
      <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-1 text-sm text-muted-foreground">
        <Link to="/inspection" className="hover:text-foreground">Team Inspection</Link><ChevronRight className="size-4" />
        <button onClick={() => go('overview')} className={cn('hover:text-foreground', !member && 'text-foreground')}>{e.full_name}</button>
        {member && <><ChevronRight className="size-4" /><span className="text-foreground">{member.full_name}</span></>}
      </nav>
      <div className="flex flex-wrap items-center gap-4">
        <Avatar name={e.full_name} className="size-14 text-lg" />
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-2xl font-semibold tracking-tight">{e.full_name}</h1>
          <p className="text-sm text-muted-foreground">{e.designation} · <span className="font-mono">{e.employee_code}</span> · {e.email} · {data.members.length} team member{data.members.length === 1 ? '' : 's'}</p>
        </div>
      </div>

      <div className="flex gap-6 border-b text-sm" role="tablist">
        {(['overview', 'tasks', 'team', 'activity'] as Tab[]).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} onClick={() => go(t)}
            className={cn('-mb-px border-b-2 pb-2 font-medium capitalize transition-colors', tab === t ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground')}>
            {t === 'tasks' ? `${e.full_name.split(' ')[0]}'s tasks` : t === 'team' ? 'Team tasks' : t}
          </button>
        ))}
      </div>

      {tab === 'overview' && (
        <div className="space-y-6">
          <section className="space-y-3"><h2 className="text-sm font-semibold text-muted-foreground">Their own tasks</h2><CountTiles c={data.own} /></section>
          <section className="space-y-3"><h2 className="text-sm font-semibold text-muted-foreground">Their team's tasks</h2><CountTiles c={data.team} /></section>
          <div className="grid gap-6 lg:grid-cols-2">
            <PeopleStatusCard title="Team members" description="Tasks per member, by status." people={data.members.map((m) => ({ name: m.full_name, c: m.counts }))} />
            <TrendCard data={data.trend} title="Monthly trend (employee + team)" />
          </div>
        </div>
      )}
      {tab === 'tasks' && <TaskList id={id} scope="own" />}
      {tab === 'team' && (
        <div className="grid gap-6 lg:grid-cols-4">
          <Card className="h-fit">
            <CardHeader><CardTitle>Members</CardTitle></CardHeader>
            <CardContent className="space-y-1 p-2 pt-0">
              <button onClick={() => go('team')} className={cn('w-full rounded-md px-3 py-2 text-left text-sm hover:bg-muted', !memberId && 'bg-accent text-accent-foreground')}>Everyone</button>
              {data.members.map((m) => (
                <button key={m.id} onClick={() => go('team', { member: m.id })} className={cn('w-full rounded-md px-3 py-2 text-left text-sm hover:bg-muted', memberId === m.id && 'bg-accent text-accent-foreground')}>
                  <span className="block truncate font-medium">{m.full_name}</span>
                  <span className="text-xs text-muted-foreground">{m.counts.completed}/{m.counts.total} done{m.counts.overdue ? ` · ${m.counts.overdue} overdue` : ''}</span>
                </button>
              ))}
              {!data.members.length && <p className="px-3 py-4 text-sm text-muted-foreground">No team members.</p>}
            </CardContent>
          </Card>
          <div className="space-y-4 lg:col-span-3">
            {member && (
              <Card className="p-4">
                <MeterList unit="%" max={100} rows={[{ label: 'Completion rate', value: member.counts.completion_rate, sub: `${member.counts.completed}/${member.counts.total}` }, { label: 'On-time rate', value: member.counts.on_time_rate, sub: `${member.counts.completed_on_time} on time` }]} />
              </Card>
            )}
            <TaskList id={id} scope="team" memberId={memberId} showAssignee={!memberId} />
          </div>
        </div>
      )}
      {tab === 'activity' && <ActivityCard items={data.activity} title="Task activity history" taskLink={(tid) => `/inspection/task/${tid}`} />}
    </div>
  );
}

function TaskList({ id, scope, memberId, showAssignee }: { id: string; scope: 'own' | 'team'; memberId?: string; showAssignee?: boolean }) {
  const [page, setPage] = useState(1);
  const { data, isLoading } = useInspectTasks(id, { scope, memberId, page });
  if (isLoading) return <Skeleton className="h-64" />;
  if (!data?.data.length) return <EmptyState icon={ClipboardList} title="No tasks" description={scope === 'own' ? 'No tasks are assigned to this employee.' : 'No tasks are assigned to this team.'} />;
  return (
    <Card className="p-4">
      <Table>
        <thead><tr><Th>Task</Th>{showAssignee && <Th>Assignee</Th>}<Th className="hidden md:table-cell">Priority</Th><Th>Status</Th><Th className="hidden sm:table-cell w-36">Progress</Th><Th className="hidden lg:table-cell">Assigned</Th><Th className="hidden lg:table-cell">Deadline</Th><Th className="hidden xl:table-cell">Completed</Th></tr></thead>
        <tbody>
          {data.data.map((t: PersonTask) => (
            <tr key={t.assignment_id} className="hover:bg-muted/50">
              <Td className="min-w-56 max-w-80"><Link to={`/inspection/task/${t.id}`} className="font-medium hover:underline">{t.title}</Link><p className="truncate font-mono text-xs text-muted-foreground">{ref(t.task_number)} · by {t.creator_name}</p>{t.block_reason && <p className="text-xs text-danger-ink">Blocked: {t.block_reason}</p>}</Td>
              {showAssignee && <Td>{t.assignee_name}</Td>}
              <Td className="hidden md:table-cell"><PriorityBadge p={t.priority} /></Td>
              <Td><StatusBadge s={t.status} /></Td>
              <Td className="hidden sm:table-cell"><div className="flex items-center gap-2"><ProgressBar value={t.progress} /><span className="w-9 text-right text-xs tabular-nums">{t.progress}%</span></div></Td>
              <Td className="hidden whitespace-nowrap text-sm lg:table-cell">{fmtDate(t.assigned_at, false)}</Td>
              <Td className="hidden whitespace-nowrap text-sm lg:table-cell"><Deadline at={t.deadline_at} timeSet={t.deadline_time_set} done={t.status === 'COMPLETED'} overdue={t.is_overdue} className="flex-col items-start gap-0.5" /></Td>
              <Td className="hidden whitespace-nowrap text-sm xl:table-cell">{t.completed_at ? <>{fmtDate(t.completed_at, false)}{t.completed_late && <Badge tone="warning" className="ml-1">late</Badge>}</> : '—'}</Td>
            </tr>
          ))}
        </tbody>
      </Table>
      <Pagination page={data.meta.page} pageSize={data.meta.pageSize} total={data.meta.total} onPage={setPage} />
    </Card>
  );
}
