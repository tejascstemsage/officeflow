import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '@/features/auth/AuthProvider';
import { AssignTaskForm } from './AssignTaskForm';
import { todayYmd } from './TaskFields';

export default function AssignTaskPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const rawDue = params.get('due'); // e.g. /tasks/new?due=2026-12-20
  const due = rawDue && rawDue >= todayYmd() ? rawDue : undefined;
  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Assign a new task</h1>
        <p className="text-sm text-muted-foreground">{user?.role === 'SUPER_ADMIN' ? 'Assign work to one or more employees.' : 'Assign work to members of your team, or to the admin.'} They'll be notified straight away.</p>
      </div>
      <AssignTaskForm initial={due ? { deadlineDate: due } : undefined} onDone={(t) => navigate(`/tasks/${t.id}`)} onCancel={() => navigate(-1)} />
    </div>
  );
}
