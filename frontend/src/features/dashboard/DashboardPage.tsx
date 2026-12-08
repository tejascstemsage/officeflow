import { useRef, useState } from 'react';
import { format } from 'date-fns';
import { Link } from 'react-router-dom';
import { ClipboardList, Plus, UserPlus, Users, UsersRound } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge, EmptyState, Skeleton } from '@/components/ui/feedback';
import { NativeSelect } from '@/components/ui/select';
import { Stat } from '@/components/ui/stat';
import { MeterList } from '@/components/charts/Charts';
import { ChartCard } from '@/components/charts/ChartCard';
import { useAuth } from '@/features/auth/AuthProvider';
import { roleLabel } from '@/features/profile/roleLabel';
import { errorMessage } from '@/lib/api';
import { pct, presetRange, useAdminDashboard, useMyDashboard } from './api';
import { ActivityCard, CountTiles, DistributionCard, NotificationsCard, PeopleStatusCard, PriorityCard, TrendCard, UpcomingCard } from './widgets';

const greeting = () => { const h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'; };
const Loading = () => <div className="mx-auto max-w-7xl space-y-4"><Skeleton className="h-8 w-64" /><div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-24" />)}</div><Skeleton className="h-72" /></div>;

export default function DashboardPage() {
  const { user } = useAuth();
  if (!user) return null;
  return user.role === 'SUPER_ADMIN' ? <AdminDashboard /> : <PersonalDashboard />;
}

export const PRESETS = [['all', 'All time'], ['month', 'This month'], ['30d', 'Last 30 days'], ['90d', 'Last 90 days'], ['year', 'This year']] as const;

function AdminDashboard() {
  const { user } = useAuth();
  const [preset, setPreset] = useState('all');
  const [employeeId, setEmployeeId] = useState('');
  const { data, isLoading, isError, error, isFetching } = useAdminDashboard({ ...presetRange(preset), employeeId: employeeId || undefined });
  // The employee list comes from the unfiltered response, so picking one doesn't shrink the options.
  const options = useRef<{ id: string; full_name: string }[]>([]);
  if (data && !employeeId) options.current = data.employees.map((e) => ({ id: e.id, full_name: e.full_name }));
  const employeeOptions = options.current;

  if (isLoading) return <Loading />;
  if (isError || !data) return <EmptyState icon={ClipboardList} title="Couldn't load the dashboard" description={errorMessage(error)} />;
  const d = data;
  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{greeting()}, {user?.full_name?.split(' ')[0]}</h1>
          <p className="text-sm text-muted-foreground">{format(new Date(), 'EEEE, d MMMM yyyy')} · Organization overview</p>
        </div>
        <Button asChild><Link to="/tasks/new"><Plus /> Assign New Task</Link></Button>
      </div>

      {/* Filters: one row, above everything they affect */}
      <div className={`flex flex-wrap items-center gap-2 ${isFetching ? 'opacity-70' : ''}`}>
        <NativeSelect className="w-auto" value={preset} onChange={(e) => setPreset(e.target.value)} aria-label="Date range (by assignment date)">
          {PRESETS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </NativeSelect>
        <NativeSelect className="w-auto" value={employeeId} onChange={(e) => setEmployeeId(e.target.value)} aria-label="Employee">
          <option value="">All employees</option>
          {employeeOptions.map((e) => <option key={e.id} value={e.id}>{e.full_name} + team</option>)}
        </NativeSelect>
        <span className="text-xs text-muted-foreground">Counts are per person assigned · dates filter by when work was assigned</span>
      </div>

      <CountTiles c={d.totals} extra={<>
        <Stat label="Employees" value={d.people.employees} icon={Users} to="/employees" />
        <Stat label="Sub-users" value={d.people.sub_users} icon={UsersRound} to="/employees" />
      </>} />

      {d.totals.total === 0 ? (
        <EmptyState icon={ClipboardList} title="No tasks in this view yet" description="Once tasks are assigned, distribution, trends and employee performance appear here." action={<Button asChild><Link to="/tasks/new"><Plus /> Assign a task</Link></Button>} />
      ) : (
        <>
          <div className="grid gap-6 lg:grid-cols-2">
            <DistributionCard c={d.totals} />
            <PriorityCard data={d.priority} />
          </div>
          <TrendCard data={d.trend} />
          <div className="grid gap-6 lg:grid-cols-5">
            <PeopleStatusCard className="lg:col-span-3" title="Employee performance" description="Tasks assigned to each employee, by current status."
              people={d.employees.map((e) => ({ name: e.full_name, c: e.own }))} />
            <ChartCard className="lg:col-span-2" title="Team productivity" description="Share of each team's tasks completed (team = the employee's sub-users)."
              table={{ columns: ['Team of', 'Team tasks', 'Completed', 'On time', 'Completion'], rows: d.employees.map((e) => [e.full_name, e.team.total, e.team.completed, e.team.completed_on_time, pct(e.team.completion_rate)]) }}>
              <MeterList unit="%" max={100} empty="No teams yet"
                rows={d.employees.filter((e) => e.team.total > 0).sort((a, b) => (b.team.completion_rate ?? 0) - (a.team.completion_rate ?? 0))
                  .map((e) => ({ label: e.full_name, value: e.team.completion_rate, sub: `${e.team.completed}/${e.team.total}` }))} />
              <p className="mt-4 text-xs text-muted-foreground">Rates count tasks, not their size or difficulty — use them to start a conversation, not to rank people.</p>
            </ChartCard>
          </div>
        </>
      )}
    </div>
  );
}

function PersonalDashboard() {
  const { user } = useAuth();
  const { data, isLoading, isError, error } = useMyDashboard();
  if (!user) return null;
  if (isLoading) return <Loading />;
  if (isError || !data) return <EmptyState icon={ClipboardList} title="Couldn't load your dashboard" description={errorMessage(error)} />;
  const lead = user.role === 'EMPLOYEE';
  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{greeting()}, {user.full_name?.split(' ')[0]}</h1>
          <p className="text-sm text-muted-foreground">{format(new Date(), 'EEEE, d MMMM yyyy')} · {user.organization_name}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline"><Link to="/my-tasks"><ClipboardList /> My Tasks</Link></Button>
          {lead && <Button asChild variant="outline"><Link to="/team"><UserPlus /> Add team member</Link></Button>}
          {lead && <Button asChild><Link to="/tasks/new"><Plus /> Assign Task</Link></Button>}
        </div>
      </div>

      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-muted-foreground">My tasks</h2>
        <CountTiles c={data.my} />
      </section>

      {lead && data.team && (
        <section className="space-y-3">
          <div className="flex items-center justify-between"><h2 className="text-sm font-semibold text-muted-foreground">My team · {data.team.size} member{data.team.size === 1 ? '' : 's'}</h2><Link to="/team/performance" className="text-sm font-medium text-primary hover:underline">Team performance →</Link></div>
          <CountTiles c={data.team.totals} />
        </section>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          {lead && data.team && (
            <Card>
              <CardHeader><CardTitle>Team productivity</CardTitle><CardDescription>Share of each member's tasks completed.</CardDescription></CardHeader>
              <CardContent>
                {data.team.members.length === 0
                  ? <EmptyState icon={Users} title="No team members yet" description="Add the interns and team members who report to you." action={<Button asChild><Link to="/team"><UserPlus /> Add team member</Link></Button>} />
                  : <MeterList unit="%" max={100} rows={data.team.members.map((m) => ({ label: m.full_name, value: m.counts.completion_rate, sub: `${m.counts.completed}/${m.counts.total}` }))} />}
              </CardContent>
            </Card>
          )}
          <ActivityCard items={data.activity} />
        </div>
        <div className="order-first space-y-6 lg:order-none">
          <Card>
            <CardHeader><CardTitle>Profile</CardTitle><CardDescription>{user.designation}</CardDescription></CardHeader>
            <CardContent className="space-y-2 text-sm">
              <Row k="Role" v={<Badge tone="primary">{roleLabel(user.role)}</Badge>} />
              <Row k="Employee ID" v={user.employee_code} />
              <Row k="Reports to" v={user.manager_name} />
              {lead && <Row k="Team members" v={String(user.team_size)} />}
            </CardContent>
          </Card>
          <UpcomingCard items={data.upcoming} />
          <NotificationsCard items={data.notifications} />
        </div>
      </div>
    </div>
  );
}

const Row = ({ k, v }: { k: string; v: React.ReactNode }) => (
  <div className="flex items-center justify-between gap-4"><span className="text-muted-foreground">{k}</span><span className="truncate font-medium">{v || <span className="text-muted-foreground">Not set</span>}</span></div>
);
