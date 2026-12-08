import { useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, ClipboardList, Inbox, Paperclip, Search } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Badge, EmptyState, ProgressBar, Skeleton } from '@/components/ui/feedback';
import { Input } from '@/components/ui/input';
import { Pagination } from '@/components/ui/table';
import { useDebounce } from '@/hooks/useDebounce';
import { cn } from '@/lib/utils';
import { ref, useMyTasks } from './api';
import { Deadline, fmtDate, PriorityBadge, StatusBadge } from './bits';

type Bucket = 'active' | 'overdue' | 'completed';

/** The assignee's own tasks as cards, split into Active / Overdue / Completed. */
export function MyTaskList({ fixedBucket }: { fixedBucket?: Bucket }) {
  const [bucket, setBucket] = useState<Bucket>(fixedBucket ?? 'active');
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const q = { bucket, page, pageSize: 20, search: useDebounce(search.trim()) || undefined };
  const { data, isLoading } = useMyTasks(q);
  const counts = data?.meta.counts;

  const tabs: { key: Bucket; label: string; icon: typeof Inbox; n?: number }[] = [
    { key: 'active', label: 'Active', icon: Inbox, n: counts?.active },
    { key: 'overdue', label: 'Overdue', icon: AlertTriangle, n: counts?.overdue },
    { key: 'completed', label: 'Completed', icon: CheckCircle2, n: counts?.completed },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {!fixedBucket && (
          <div className="flex max-w-full overflow-x-auto rounded-md border p-0.5" role="tablist">
            {tabs.map(({ key, label, icon: Icon, n }) => (
              <button key={key} role="tab" aria-selected={bucket === key} onClick={() => { setBucket(key); setPage(1); }}
                className={cn('flex items-center gap-1.5 rounded px-3 py-1.5 text-sm font-medium transition-colors', bucket === key ? 'bg-accent text-accent-foreground' : 'text-muted-foreground hover:text-foreground')}>
                <Icon className="size-4" /> {label}
                {n !== undefined && <span className={cn('rounded-full px-1.5 text-xs', key === 'overdue' && n > 0 ? 'bg-danger text-white' : 'bg-muted')}>{n}</span>}
              </button>
            ))}
          </div>
        )}
        <div className="relative min-w-48 flex-1">
          <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} placeholder="Search your tasks…" className="pl-9" aria-label="Search your tasks" />
        </div>
      </div>
      {counts && counts.unread > 0 && bucket === 'active' && <p className="text-sm text-primary">You have {counts.unread} new task{counts.unread === 1 ? '' : 's'} you haven't opened yet.</p>}

      {isLoading ? <div className="grid gap-3">{Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-24" />)}</div>
      : !data?.data.length ? (
        <EmptyState icon={bucket === 'completed' ? CheckCircle2 : ClipboardList}
          title={q.search ? 'No matching tasks' : { active: "You're all caught up", overdue: 'Nothing overdue', completed: 'No completed tasks yet' }[bucket]}
          description={q.search ? 'Try a different search.' : { active: 'New tasks assigned to you will appear here.', overdue: 'Great — every task is on schedule.', completed: 'Tasks you finish will be listed here.' }[bucket]} />
      ) : (
        <>
          <div className="grid gap-3">
            {data.data.map((t) => (
              <Link key={t.assignment_id} to={`/tasks/${t.id}`}>
                <Card className={cn('p-4 transition-colors hover:border-primary/50', t.ack === 'UNREAD' && 'border-l-4 border-l-primary', t.is_overdue && 'border-l-4 border-l-danger')}>
                  <div className="flex flex-wrap items-start gap-3">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs text-muted-foreground">{ref(t.task_number)}</span>
                        {t.ack === 'UNREAD' && <Badge tone="primary">New</Badge>}
                        <PriorityBadge p={t.priority} /><StatusBadge s={t.status} />
                        {t.attachment_count > 0 && <span className="inline-flex items-center gap-0.5 text-xs text-muted-foreground"><Paperclip className="size-3" />{t.attachment_count}</span>}
                      </div>
                      <p className="truncate font-medium">{t.title}</p>
                      <p className="text-xs text-muted-foreground">From {t.creator_name}</p>
                      {t.status === 'BLOCKED' && <p className="text-xs text-danger-ink">Blocked: {t.block_reason}</p>}
                    </div>
                    <div className="w-full space-y-2 text-sm sm:w-56">
                      {t.status === 'COMPLETED'
                        ? <p className="text-muted-foreground">Completed {fmtDate(t.completed_at!, true)}{t.completed_late && <span className="text-warning-ink"> · late</span>}</p>
                        : <Deadline at={t.deadline_at} timeSet={t.deadline_time_set} done={false} overdue={t.is_overdue} />}
                      <div className="flex items-center gap-2"><ProgressBar value={t.progress} /><span className="w-9 text-right text-xs tabular-nums">{t.progress}%</span></div>
                    </div>
                  </div>
                </Card>
              </Link>
            ))}
          </div>
          <Pagination page={data.meta.page} pageSize={data.meta.pageSize} total={data.meta.total} onPage={setPage} />
        </>
      )}
    </div>
  );
}
