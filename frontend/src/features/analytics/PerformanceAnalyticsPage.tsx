import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Link } from 'react-router-dom';
import { AlertTriangle, ArrowDownUp, Ban, BarChart3, CheckCircle2, CircleDashed, ClipboardList, Clock, FileDown, FileSpreadsheet, History, Info, Loader, Percent, Timer, Trophy } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge, EmptyState, Skeleton } from '@/components/ui/feedback';
import { Input, Label } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/select';
import { Stat } from '@/components/ui/stat';
import { Table, Td, Th } from '@/components/ui/table';
import { MeterList, StackedStatusBars, TrendLines } from '@/components/charts/Charts';
import { ChartCard } from '@/components/charts/ChartCard';
import { useAuth } from '@/features/auth/AuthProvider';
import { download, errorMessage } from '@/lib/api';
import { cn } from '@/lib/utils';
import { fmtHours, pct, qs, useMonthly, type PersonMonth } from './api';

const thisMonth = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
type SortKey = 'full_name' | 'workload' | 'completed' | 'completion_rate' | 'on_time_rate' | 'overdue' | 'avg_completion_hours';

export default function PerformanceAnalyticsPage() {
  const { user } = useAuth();
  const admin = user?.role === 'SUPER_ADMIN';
  const [ym, setYm] = useState(thisMonth());
  const [role, setRole] = useState('');
  const [userId, setUserId] = useState('');
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: 'workload', desc: true });
  const [busy, setBusy] = useState<'csv' | 'pdf' | null>(null);
  const [year, month] = ym.split('-').map(Number) as [number, number];
  const params = { year, month, role: role || undefined, userId: userId || undefined };
  const { data, isLoading, isError, error, isFetching } = useMonthly(params);

  // People list for the filter comes from the unfiltered view so it doesn't shrink when one is picked.
  const { data: all } = useMonthly({ year, month, role: role || undefined });
  const people = useMemo(() => {
    const rows = [...(data?.people ?? [])].filter((p) => p.workload > 0);
    return rows.sort((a, b) => {
      const av = a[sort.key] ?? -1; const bv = b[sort.key] ?? -1;
      const c = typeof av === 'string' ? av.localeCompare(bv as string) : (av as number) - (bv as number);
      return sort.desc ? -c : c;
    });
  }, [data, sort]);

  const exportFile = async (fmt: 'csv' | 'pdf') => {
    setBusy(fmt);
    try { await download(`/analytics/monthly.${fmt}?${qs(params)}`, `OfficeFlow-performance-${ym}.${fmt}`); }
    catch (e) { toast.error(errorMessage(e)); }
    finally { setBusy(null); }
  };

  const th = (key: SortKey, label: string, cls = '') => (
    <Th className={cls}><button className="inline-flex items-center gap-1 uppercase hover:text-foreground" onClick={() => setSort((s) => ({ key, desc: s.key === key ? !s.desc : key !== 'full_name' }))}>{label}{sort.key === key && <ArrowDownUp className="size-3" />}</button></Th>
  );

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Performance Analytics</h1>
          <p className="text-sm text-muted-foreground">{admin ? 'Monthly performance across the organization.' : 'Monthly performance of your team.'} Based on task history, so past months never change.</p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" loading={busy === 'csv'} onClick={() => exportFile('csv')}><FileSpreadsheet /> CSV</Button>
          <Button variant="outline" loading={busy === 'pdf'} onClick={() => exportFile('pdf')}><FileDown /> PDF report</Button>
        </div>
      </div>

      <div className={cn('flex flex-wrap items-end gap-3', isFetching && 'opacity-70')}>
        <div className="space-y-1"><Label htmlFor="ym" className="text-xs text-muted-foreground">Month</Label>
          <Input id="ym" type="month" value={ym} max={thisMonth()} onChange={(e) => e.target.value && setYm(e.target.value)} className="w-44" /></div>
        {admin && (
          <div className="space-y-1"><Label htmlFor="role" className="text-xs text-muted-foreground">People</Label>
            <NativeSelect id="role" className="w-44" value={role} onChange={(e) => { setRole(e.target.value); setUserId(''); }}>
              <option value="">Everyone</option><option value="EMPLOYEE">Employees</option><option value="SUB_USER">Team members</option>
            </NativeSelect></div>
        )}
        <div className="space-y-1"><Label htmlFor="person" className="text-xs text-muted-foreground">Person</Label>
          <NativeSelect id="person" className="w-56" value={userId} onChange={(e) => setUserId(e.target.value)}>
            <option value="">All</option>
            {(all?.people ?? []).filter((p) => p.workload > 0).map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
          </NativeSelect></div>
        {data?.period.current && <Badge tone="warning"><Clock className="size-3" /> Month in progress — open-task figures are as of now</Badge>}
      </div>

      {isLoading ? <div className="space-y-4"><Skeleton className="h-28" /><Skeleton className="h-80" /></div>
      : isError || !data ? <EmptyState icon={BarChart3} title="Couldn't load analytics" description={errorMessage(error)} />
      : data.totals.workload === 0 ? (
        <EmptyState icon={BarChart3} title={`No tasks in ${data.period.label}`} description="Pick another month, or assign tasks to see performance here."
          action={admin ? <Button asChild><Link to="/tasks/new">Assign a task</Link></Button> : undefined} />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <Stat label="Workload" value={data.totals.workload} icon={ClipboardList} hint="assigned + carried forward" />
            <Stat label="Assigned this month" value={data.totals.assigned} icon={ClipboardList} />
            <Stat label="Carried forward" value={data.totals.carried} icon={History} />
            <Stat label="Completed" value={data.totals.completed} icon={CheckCircle2} tone="success" hint={`${data.totals.on_time} on time · ${data.totals.late} late`} />
            <Stat label="Completion rate" value={pct(data.totals.completion_rate)} icon={Percent} hint="completed ÷ workload" />
            <Stat label="On-time rate" value={pct(data.totals.on_time_rate)} icon={Timer} hint="on time ÷ completed" />
            <Stat label="Pending at month end" value={data.totals.pending} icon={CircleDashed} />
            <Stat label="In progress at month end" value={data.totals.in_progress} icon={Loader} />
            <Stat label="Blocked at month end" value={data.totals.blocked} icon={Ban} tone="warning" />
            <Stat label="Overdue at month end" value={data.totals.overdue} icon={AlertTriangle} tone="danger" />
            <Stat label="Completed after deadline" value={data.totals.late} icon={Clock} tone="warning" />
            <Stat label="Avg completion time" value={fmtHours(data.totals.avg_completion_hours)} icon={Timer} hint="assignment → completion" />
          </div>

          <div className="grid gap-6 lg:grid-cols-5">
            <ChartCard className="lg:col-span-3" title="Employee comparison" description={`Each person's ${data.period.label} workload, by state at month end.`}
              table={{ columns: ['Name', 'Workload', 'Completed', 'In progress', 'Pending', 'Blocked'], rows: people.map((p) => [p.full_name, p.workload, p.completed, p.in_progress, p.pending, p.blocked]) }}>
              <StackedStatusBars rows={[...people].sort((a, b) => b.workload - a.workload).slice(0, 15).map((p) => ({ name: p.full_name, completed: p.completed, in_progress: p.in_progress, pending: p.pending, blocked: p.blocked }))} />
            </ChartCard>
            <Card className="lg:col-span-2">
              <CardHeader><CardTitle className="flex items-center gap-2"><Trophy className="size-4" /> Completion ranking</CardTitle></CardHeader>
              <CardContent>
                {data.ranking.length === 0 ? <p className="py-6 text-sm text-muted-foreground">Nobody had {data.minWorkloadForRanking}+ tasks this month, so there's no fair ranking.</p> : (
                  <ol className="space-y-2">
                    {data.ranking.slice(0, 10).map((r) => (
                      <li key={r.id} className="flex items-center gap-3 text-sm">
                        <span className="w-6 text-right font-semibold tabular-nums text-muted-foreground">{r.rank}</span>
                        <span className="min-w-0 flex-1 truncate">{r.full_name}</span>
                        <span className="tabular-nums"><b>{pct(r.completion_rate)}</b><span className="ml-2 text-xs text-muted-foreground">{pct(r.on_time_rate)} on time · {r.workload} tasks</span></span>
                      </li>
                    ))}
                  </ol>
                )}
                <p className="mt-4 flex gap-1.5 text-xs text-muted-foreground"><Info className="mt-0.5 size-3 shrink-0" />Only people with at least {data.minWorkloadForRanking} tasks are ranked, by completion rate then on-time rate. It counts tasks — not their size, difficulty or quality.</p>
              </CardContent>
            </Card>
          </div>

          <div className="grid gap-6 lg:grid-cols-5">
            <ChartCard className="lg:col-span-3" title="12-month trend" description="Assigned and completed each month; overdue = deadline that month not met; blocked = times blocked."
              table={{ columns: ['Month', 'Assigned', 'Completed', 'Overdue', 'Blocked'], rows: data.trend.map((t) => [t.month, t.assigned, t.completed, t.overdue, t.blocked]) }}>
              <TrendLines data={data.trend} />
            </ChartCard>
            {admin ? (
              <ChartCard className="lg:col-span-2" title="Team productivity" description="Each employee's team (their sub-users), rolled up."
                table={{ columns: ['Team of', 'Members', 'Workload', 'Completed', 'Completion', 'On time'], rows: data.teams.map((t) => [t.full_name, t.members, t.workload, t.completed, pct(t.completion_rate), pct(t.on_time_rate)]) }}>
                <MeterList unit="%" max={100} empty="No team tasks this month" rows={[...data.teams].sort((a, b) => (b.completion_rate ?? 0) - (a.completion_rate ?? 0)).map((t) => ({ label: t.full_name, value: t.completion_rate, sub: `${t.completed}/${t.workload}` }))} />
              </ChartCard>
            ) : (
              <ChartCard className="lg:col-span-2" title="Task distribution" description="Workload by state at month end.">
                <MeterList max={Math.max(1, data.totals.workload)} rows={[
                  { label: 'Completed', value: data.totals.completed }, { label: 'In progress', value: data.totals.in_progress },
                  { label: 'Pending', value: data.totals.pending }, { label: 'Blocked', value: data.totals.blocked }, { label: 'Overdue', value: data.totals.overdue },
                ]} />
              </ChartCard>
            )}
          </div>

          <Card>
            <CardHeader><CardTitle>Comparison table — {data.period.label}</CardTitle></CardHeader>
            <CardContent>
              <Table>
                <thead><tr>
                  {th('full_name', 'Name')}{th('workload', 'Workload', 'text-right')}<Th className="hidden text-right md:table-cell">Assigned</Th><Th className="hidden text-right md:table-cell">Carried</Th>
                  {th('completed', 'Completed', 'text-right')}<Th className="hidden text-right lg:table-cell">Pending</Th><Th className="hidden text-right lg:table-cell">In prog.</Th>
                  <Th className="hidden text-right lg:table-cell">Blocked</Th>{th('overdue', 'Overdue', 'text-right')}{th('completion_rate', 'Completion', 'text-right')}
                  {th('on_time_rate', 'On time', 'hidden text-right sm:table-cell')}{th('avg_completion_hours', 'Avg time', 'hidden text-right xl:table-cell')}
                </tr></thead>
                <tbody>
                  {people.map((p: PersonMonth) => (
                    <tr key={p.id} className="hover:bg-muted/50">
                      <Td><p className="font-medium">{p.full_name}{(p.deleted || p.status === 'DEACTIVATED') && <Badge className="ml-2">inactive</Badge>}</p><p className="text-xs text-muted-foreground">{p.role === 'EMPLOYEE' ? 'Employee' : `Team of ${p.manager_name ?? '—'}`}</p></Td>
                      <Td className="text-right tabular-nums">{p.workload}</Td>
                      <Td className="hidden text-right tabular-nums md:table-cell">{p.assigned}</Td><Td className="hidden text-right tabular-nums md:table-cell">{p.carried}</Td>
                      <Td className="text-right tabular-nums">{p.completed}{p.late > 0 && <span className="ml-1 text-xs text-warning-ink">({p.late} late)</span>}</Td>
                      <Td className="hidden text-right tabular-nums lg:table-cell">{p.pending}</Td><Td className="hidden text-right tabular-nums lg:table-cell">{p.in_progress}</Td>
                      <Td className="hidden text-right tabular-nums lg:table-cell">{p.blocked}</Td>
                      <Td className={cn('text-right tabular-nums', p.overdue > 0 && 'text-danger-ink')}>{p.overdue}</Td>
                      <Td className="text-right font-semibold tabular-nums">{pct(p.completion_rate)}</Td>
                      <Td className="hidden text-right tabular-nums sm:table-cell">{pct(p.on_time_rate)}</Td>
                      <Td className="hidden text-right tabular-nums xl:table-cell">{fmtHours(p.avg_completion_hours)}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
              <p className="mt-4 text-xs text-muted-foreground">
                <b>How these are counted.</b> Each task given to a person counts once for that person. <b>Workload</b> = tasks assigned before the month ended and not finished before it began
                (assigned this month + carried forward). <b>Completion</b> = completed ÷ workload. <b>On time</b> = completed by the deadline ÷ completed. Pending, in progress, blocked and overdue
                describe unfinished workload at the end of the month{data.period.current ? ' (now, for the current month)' : ''}. A late completion is never counted as overdue.
              </p>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
