import { Link, useSearchParams } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { useAuth } from '@/features/auth/AuthProvider';
import { cn } from '@/lib/utils';
import { MyTaskList } from './MyTaskList';
import { TasksTable } from './TasksTable';

const Header = ({ title, subtitle, action }: { title: string; subtitle: string; action?: boolean }) => (
  <div className="flex flex-wrap items-end justify-between gap-4">
    <div><h1 className="text-2xl font-semibold tracking-tight">{title}</h1><p className="text-sm text-muted-foreground">{subtitle}</p></div>
    {action && <Button asChild><Link to="/tasks/new"><Plus /> Assign Task</Link></Button>}
  </div>
);

/** Admin: every task in the organization. */
export function AllTasksPage() {
  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <Header title="All Tasks" subtitle="Every task across the organization. Open one to see its full history." action />
      <Card className="p-4"><TasksTable view="all" showCreator /></Card>
    </div>
  );
}

/** Employees get two tabs (assigned to me / assigned by me); sub-users only their own list. */
export function MyTasksPage() {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const lead = user?.role === 'EMPLOYEE';
  const tab = lead && params.get('tab') === 'assigned' ? 'assigned' : 'mine';
  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <Header title="My Tasks" subtitle={tab === 'mine' ? 'Work assigned to you. Open a task to accept it, update progress or mark it done.' : "Tasks you've given your team, with their live progress."} action={lead} />
      {lead && (
        <div className="flex gap-6 border-b text-sm" role="tablist">
          {([['mine', 'Assigned to me'], ['assigned', 'Assigned by me']] as const).map(([k, l]) => (
            <button key={k} role="tab" aria-selected={tab === k} onClick={() => setParams(k === 'mine' ? {} : { tab: k })}
              className={cn('-mb-px border-b-2 pb-2 font-medium transition-colors', tab === k ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground')}>{l}</button>
          ))}
        </div>
      )}
      {tab === 'mine' ? <MyTaskList /> : <Card className="p-4"><TasksTable view="managed" /></Card>}
    </div>
  );
}

export function TaskHistoryPage() {
  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <Header title="Task History" subtitle="Tasks you've completed, newest first." />
      <MyTaskList fixedBucket="completed" />
    </div>
  );
}
