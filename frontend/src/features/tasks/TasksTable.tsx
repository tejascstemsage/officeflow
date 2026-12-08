import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ClipboardList, Paperclip, Plus, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { EmptyState, ProgressBar, Skeleton } from '@/components/ui/feedback';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/select';
import { Pagination, Table, Td, Th } from '@/components/ui/table';
import { useDebounce } from '@/hooks/useDebounce';
import { errorMessage } from '@/lib/api';
import { ref, useTasks, type TaskListParams } from './api';
import { useCalendarPeople } from '@/features/analytics/api';
import { Input as DateInput } from '@/components/ui/input';
import { Deadline, fmtDate, PriorityBadge, StatusBadge } from './bits';

/** Server-filtered, paginated task table. `view="all"` = whole org (admin); `managed` = tasks I created or my team's. */
export function TasksTable({ view, showCreator }: { view: 'all' | 'managed'; showCreator?: boolean }) {
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [f, setF] = useState<Omit<TaskListParams, 'search' | 'view'>>({ page: 1, pageSize: 20, sort: 'deadline' });
  const set = (p: Partial<TaskListParams>) => setF((x) => ({ ...x, ...p, page: p.page ?? 1 }));
  const q = { ...f, view, search: useDebounce(search.trim()) || undefined };
  const { data, isLoading, isError, error, refetch, isFetching } = useTasks(q);
  const filtered = Boolean(q.search || f.status || f.priority || f.overdue || f.assigneeId || f.createdFrom || f.createdTo);
  const { data: people = [] } = useCalendarPeople();
  const [month, setMonth] = useState('');
  const [range, setRange] = useState({ from: '', to: '' });
  /** Month or custom range → server filter on when the task was assigned (local midnight boundaries). */
  const applyDates = (from: string, to: string) => set({ createdFrom: from ? new Date(`${from}T00:00:00`).toISOString() : undefined, createdTo: to ? new Date(new Date(`${to}T00:00:00`).getTime() + 86_400_000).toISOString() : undefined });
  const pickMonth = (m: string) => {
    setMonth(m); setRange({ from: '', to: '' });
    if (!m) return applyDates('', '');
    const [y, mo] = m.split('-').map(Number) as [number, number];
    const last = new Date(y, mo, 0).getDate();
    applyDates(`${m}-01`, `${m}-${String(last).padStart(2, '0')}`);
  };
  const pickRange = (r: { from: string; to: string }) => { setRange(r); setMonth(''); applyDates(r.from, r.to); };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <div className="relative min-w-56 flex-1">
          <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={search} onChange={(e) => { setSearch(e.target.value); set({}); }} placeholder="Search title or task ID (e.g. OF-12)…" className="pl-9" aria-label="Search tasks" />
        </div>
        <NativeSelect className="w-auto" value={f.status ?? ''} onChange={(e) => set({ status: e.target.value || undefined })} aria-label="Status">
          <option value="">Any status</option><option value="PENDING">Pending</option><option value="IN_PROGRESS">In progress</option><option value="BLOCKED">Blocked</option><option value="COMPLETED">Completed</option>
        </NativeSelect>
        <NativeSelect className="w-auto" value={f.priority ?? ''} onChange={(e) => set({ priority: e.target.value || undefined })} aria-label="Priority">
          <option value="">Any priority</option><option value="URGENT">Urgent</option><option value="HIGH">High</option><option value="MEDIUM">Medium</option><option value="LOW">Low</option>
        </NativeSelect>
        <NativeSelect className="w-auto" value={f.overdue ?? ''} onChange={(e) => set({ overdue: e.target.value || undefined })} aria-label="Overdue">
          <option value="">Overdue or not</option><option value="true">Overdue only</option><option value="false">Not overdue</option>
        </NativeSelect>
        <NativeSelect className="w-auto" value={f.assigneeId ?? ''} onChange={(e) => set({ assigneeId: e.target.value || undefined })} aria-label="Assigned to">
          <option value="">Anyone</option>
          {people.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
        </NativeSelect>
        <NativeSelect className="w-auto" value={f.sort} onChange={(e) => set({ sort: e.target.value })} aria-label="Sort">
          <option value="deadline">Sort: Deadline</option><option value="priority">Sort: Priority</option><option value="created">Sort: Newest</option>
        </NativeSelect>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-muted-foreground">Assigned in</span>
        <DateInput type="month" value={month} onChange={(e) => pickMonth(e.target.value)} className="w-40" aria-label="Assigned in month" />
        <span className="text-muted-foreground">or between</span>
        <DateInput type="date" value={range.from} onChange={(e) => pickRange({ ...range, from: e.target.value })} className="w-40" aria-label="Assigned from" />
        <span className="text-muted-foreground">and</span>
        <DateInput type="date" value={range.to} min={range.from || undefined} onChange={(e) => pickRange({ ...range, to: e.target.value })} className="w-40" aria-label="Assigned to date" />
        {(month || range.from || range.to) && <Button variant="ghost" size="sm" onClick={() => pickMonth('')}>Clear dates</Button>}
      </div>
      <div className={isFetching && !isLoading ? 'opacity-60 transition-opacity' : ''}>
        {isLoading ? <div className="space-y-2">{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-14" />)}</div>
        : isError ? <EmptyState icon={ClipboardList} title="Couldn't load tasks" description={errorMessage(error)} action={<Button variant="outline" onClick={() => refetch()}>Try again</Button>} />
        : !data?.data.length ? (filtered
            ? <EmptyState icon={Search} title="No tasks match" description="Try different filters." action={<Button variant="outline" onClick={() => { setSearch(''); setMonth(''); setRange({ from: '', to: '' }); setF({ page: 1, pageSize: 20, sort: 'deadline' }); }}>Clear filters</Button>} />
            : <EmptyState icon={ClipboardList} title="No tasks yet" description="Tasks you assign will appear here with live progress." action={<Button asChild><Link to="/tasks/new"><Plus /> Assign a task</Link></Button>} />)
        : (
          <>
            <Table>
              <thead><tr>
                <Th>Task</Th><Th>Assigned to</Th>{showCreator && <Th className="hidden xl:table-cell">Created by</Th>}
                <Th className="hidden md:table-cell">Priority</Th><Th>Status</Th><Th className="hidden sm:table-cell w-40">Progress</Th>
                <Th className="hidden lg:table-cell">Deadline</Th><Th className="hidden xl:table-cell">Completed</Th>
              </tr></thead>
              <tbody>
                {data.data.map((t) => {
                  const completed = t.status === 'COMPLETED' ? t.assignments.map((a) => a.completed_at).filter(Boolean).sort().at(-1) : null;
                  return (
                    <tr key={t.id} onClick={() => navigate(`/tasks/${t.id}`)} className="cursor-pointer transition-colors hover:bg-muted/50">
                      <Td className="max-w-80">
                        <Link to={`/tasks/${t.id}`} onClick={(e) => e.stopPropagation()} className="font-medium hover:underline">{t.title}</Link>
                        <p className="flex items-center gap-2 text-xs text-muted-foreground"><span className="font-mono">{ref(t.task_number)}</span>{t.attachment_count > 0 && <span className="inline-flex items-center gap-0.5"><Paperclip className="size-3" />{t.attachment_count}</span>}</p>
                      </Td>
                      <Td className="max-w-48"><span className="line-clamp-2">{t.assignments.map((a) => a.name).join(', ') || '—'}</span></Td>
                      {showCreator && <Td className="hidden xl:table-cell">{t.creator_name}</Td>}
                      <Td className="hidden md:table-cell"><PriorityBadge p={t.priority} /></Td>
                      <Td><StatusBadge s={t.status} /></Td>
                      <Td className="hidden sm:table-cell"><div className="flex items-center gap-2"><ProgressBar value={t.progress} /><span className="w-9 text-right text-xs tabular-nums">{t.progress}%</span></div></Td>
                      <Td className="hidden whitespace-nowrap text-sm lg:table-cell"><Deadline at={t.deadline_at} timeSet={t.deadline_time_set} done={t.status === 'COMPLETED'} overdue={t.is_overdue} className="flex-col items-start gap-0.5" /></Td>
                      <Td className="hidden whitespace-nowrap text-sm xl:table-cell">{completed ? fmtDate(completed, false) : '—'}</Td>
                    </tr>
                  );
                })}
              </tbody>
            </Table>
            <Pagination page={data.meta.page} pageSize={data.meta.pageSize} total={data.meta.total} onPage={(page) => set({ page })} />
          </>
        )}
      </div>
    </div>
  );
}
