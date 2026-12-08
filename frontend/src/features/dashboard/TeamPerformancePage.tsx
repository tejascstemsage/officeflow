import { useState } from 'react';
import { Users } from 'lucide-react';
import { Link } from 'react-router-dom';
import { EmptyState, Skeleton } from '@/components/ui/feedback';
import { NativeSelect } from '@/components/ui/select';
import { errorMessage } from '@/lib/api';
import { presetRange, useTeamDashboard } from './api';
import { PRESETS } from './DashboardPage';
import { CountTiles, PeopleStatusCard, PriorityCard, TrendCard } from './widgets';

export default function TeamPerformancePage() {
  const [preset, setPreset] = useState('all');
  const { data, isLoading, isError, error, isFetching } = useTeamDashboard(presetRange(preset));
  if (isLoading) return <div className="mx-auto max-w-7xl space-y-4"><Skeleton className="h-8 w-56" /><Skeleton className="h-28" /><Skeleton className="h-72" /></div>;
  if (isError || !data) return <EmptyState icon={Users} title="Couldn't load team performance" description={errorMessage(error)} />;
  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Team Performance</h1>
        <p className="text-sm text-muted-foreground">How tasks you've assigned to your team are going. <Link to="/analytics" className="font-medium text-primary hover:underline">Monthly report & downloads →</Link></p>
      </div>
      <div className={`flex flex-wrap items-center gap-2 ${isFetching ? 'opacity-70' : ''}`}>
        <NativeSelect className="w-auto" value={preset} onChange={(e) => setPreset(e.target.value)} aria-label="Date range">{PRESETS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</NativeSelect>
      </div>
      {data.members.length === 0 ? (
        <EmptyState icon={Users} title="No team members yet" description="Add sub-users from My Team to see their performance here." />
      ) : (
        <>
          <CountTiles c={data.totals} />
          <PeopleStatusCard title="By team member" description="Tasks assigned to each member, by current status." people={data.members.map((m) => ({ name: m.full_name, c: m.counts }))} />
          <div className="grid gap-6 lg:grid-cols-3">
            <div className="lg:col-span-2"><TrendCard data={data.trend} /></div>
            <PriorityCard data={data.priority} />
          </div>
        </>
      )}
    </div>
  );
}
