import { useState } from 'react';
import { format, formatDistanceToNow } from 'date-fns';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { Bell, CheckCheck, Mail, MessageCircle, RotateCcw, Send } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Badge, EmptyState, Skeleton } from '@/components/ui/feedback';
import { NativeSelect } from '@/components/ui/select';
import { Pagination, Table, Td, Th } from '@/components/ui/table';
import { useAuth } from '@/features/auth/AuthProvider';
import { errorMessage } from '@/lib/api';
import { cn } from '@/lib/utils';
import { useDeliveries, useNotificationMutations, useNotifications, type Notification } from './api';
import { NoteIcon } from './icons';

type Tab = 'all' | 'unread' | 'deliveries';

export default function NotificationsPage() {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const tab = (params.get('tab') as Tab) || 'all';
  const admin = user?.role === 'SUPER_ADMIN';
  const tabs: [Tab, string][] = [['all', 'All'], ['unread', 'Unread'], ...(admin ? [['deliveries', 'Email & WhatsApp log'] as [Tab, string]] : [])];
  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Notifications</h1>
        <p className="text-sm text-muted-foreground">Task assignments, blockers, completions and deadline reminders. Choose what you receive in Settings.</p>
      </div>
      <div className="flex gap-6 border-b text-sm" role="tablist">
        {tabs.map(([k, l]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setParams(k === 'all' ? {} : { tab: k })}
            className={cn('-mb-px border-b-2 pb-2 font-medium transition-colors', tab === k ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground')}>{l}</button>
        ))}
      </div>
      {tab === 'deliveries' && admin ? <DeliveryLog /> : <Inbox filter={tab === 'unread' ? 'unread' : 'all'} />}
    </div>
  );
}

function Inbox({ filter }: { filter: 'all' | 'unread' }) {
  const [page, setPage] = useState(1);
  const navigate = useNavigate();
  const { data, isLoading } = useNotifications({ filter, page, pageSize: 20 });
  const m = useNotificationMutations();
  const open = (n: Notification) => {
    if (!n.read_at) m.read.mutate(n.id);
    if (n.task_id && n.task_available) navigate(`/tasks/${n.task_id}`);
    else if (n.type.startsWith('ATTENDANCE_')) navigate('/attendance');
  };
  if (isLoading) return <div className="space-y-2">{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-16" />)}</div>;
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between text-sm text-muted-foreground">
        <span>{data?.meta.unread ?? 0} unread</span>
        <Button variant="outline" size="sm" disabled={!data?.meta.unread} loading={m.readAll.isPending} onClick={() => m.readAll.mutate(undefined, { onSuccess: (r) => toast.success(`Marked ${r.updated} as read`) })}><CheckCheck /> Mark all read</Button>
      </div>
      {!data?.data.length ? (
        <EmptyState icon={Bell} title={filter === 'unread' ? 'No unread notifications' : 'No notifications yet'} description="When tasks are assigned to you or change, you'll hear about it here." />
      ) : (
        <Card className="divide-y overflow-hidden">
          {data.data.map((n) => (
            <button key={n.id} onClick={() => open(n)} className={cn('flex w-full gap-3 px-4 py-3 text-left transition-colors hover:bg-muted/60', !n.read_at && 'bg-accent/40')}>
              <NoteIcon type={n.type} />
              <span className="min-w-0 flex-1">
                <span className={cn('block text-sm', !n.read_at && 'font-semibold')}>{n.title}</span>
                <span className="block text-sm text-muted-foreground">{n.body}</span>
                <span className="text-xs text-muted-foreground" title={format(new Date(n.created_at), 'd MMM yyyy, h:mm a')}>
                  {formatDistanceToNow(new Date(n.created_at), { addSuffix: true })}{n.task_id && !n.task_available && ' · task no longer available'}
                </span>
              </span>
              {!n.read_at && <span aria-label="Unread" className="mt-2 size-2 shrink-0 rounded-full bg-primary" />}
            </button>
          ))}
        </Card>
      )}
      {data && data.meta.total > 0 && <Pagination page={data.meta.page} pageSize={data.meta.pageSize} total={data.meta.total} onPage={setPage} />}
    </div>
  );
}

const tone = { QUEUED: 'primary', SENT: 'success', FAILED: 'danger', SKIPPED: 'neutral' } as const;

/** Admin delivery log: every email/WhatsApp attempt with status, attempts, errors and skip reasons. */
function DeliveryLog() {
  const [f, setF] = useState<{ status?: string; channel?: string; page: number }>({ page: 1 });
  const { data, isLoading } = useDeliveries(f);
  const m = useNotificationMutations();
  const retry = async (id: string) => { try { await m.retry.mutateAsync(id); toast.success('Queued for another try'); } catch (e) { toast.error(errorMessage(e)); } };
  const s = data?.meta.last30Days ?? {};
  return (
    <div className="space-y-4">
      {data && (
        <div className="flex flex-wrap gap-2 text-sm">
          <Badge tone={data.meta.channels.email ? 'success' : 'neutral'}><Mail className="size-3" /> Email {data.meta.channels.email ? 'configured' : 'not configured'}</Badge>
          <Badge tone={data.meta.channels.whatsapp ? 'success' : 'neutral'}><MessageCircle className="size-3" /> WhatsApp {data.meta.channels.whatsapp ? 'configured' : 'not configured'}</Badge>
          <span className="text-muted-foreground">Last 30 days: {s.SENT ?? 0} sent · {s.FAILED ?? 0} failed · {s.QUEUED ?? 0} queued · {s.SKIPPED ?? 0} skipped</span>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <NativeSelect className="w-auto" value={f.status ?? ''} onChange={(e) => setF({ ...f, status: e.target.value || undefined, page: 1 })} aria-label="Status">
          <option value="">Any status</option><option value="SENT">Sent</option><option value="QUEUED">Queued</option><option value="FAILED">Failed</option><option value="SKIPPED">Skipped</option>
        </NativeSelect>
        <NativeSelect className="w-auto" value={f.channel ?? ''} onChange={(e) => setF({ ...f, channel: e.target.value || undefined, page: 1 })} aria-label="Channel">
          <option value="">All channels</option><option value="EMAIL">Email</option><option value="WHATSAPP">WhatsApp</option>
        </NativeSelect>
      </div>
      <Card className="p-4">
        {isLoading ? <Skeleton className="h-64" /> : !data?.data.length ? <EmptyState icon={Send} title="Nothing delivered yet" description="Emails and WhatsApp messages appear here as they are sent." /> : (
          <>
            <Table>
              <thead><tr><Th>Message</Th><Th className="hidden md:table-cell">To</Th><Th>Status</Th><Th className="hidden lg:table-cell">Attempts</Th><Th className="hidden sm:table-cell">When</Th><Th><span className="sr-only">Retry</span></Th></tr></thead>
              <tbody>
                {data.data.map((d) => (
                  <tr key={d.id}>
                    <Td className="max-w-72">
                      <span className="flex items-center gap-1.5 text-xs text-muted-foreground">{d.channel === 'EMAIL' ? <Mail className="size-3" /> : <MessageCircle className="size-3" />}{d.channel === 'EMAIL' ? 'Email' : 'WhatsApp'}</span>
                      <p className="truncate font-medium">{d.title}</p>
                      {(d.last_error || d.skip_reason) && <p className={cn('text-xs', d.status === 'FAILED' || d.status === 'QUEUED' ? 'text-danger-ink' : 'text-muted-foreground')}>{d.skip_reason ?? d.last_error}</p>}
                    </Td>
                    <Td className="hidden md:table-cell"><p>{d.recipient_name}</p><p className="text-xs text-muted-foreground">{d.recipient}</p></Td>
                    <Td><Badge tone={tone[d.status]}>{d.status.charAt(0) + d.status.slice(1).toLowerCase()}</Badge>{d.status === 'QUEUED' && d.attempts > 0 && <p className="text-xs text-muted-foreground">retry {formatDistanceToNow(new Date(d.next_attempt_at), { addSuffix: true })}</p>}</Td>
                    <Td className="hidden lg:table-cell tabular-nums">{d.attempts}</Td>
                    <Td className="hidden whitespace-nowrap text-sm sm:table-cell">{format(new Date(d.created_at), 'd MMM, h:mm a')}</Td>
                    <Td className="text-right">{d.status === 'FAILED' && <Button size="sm" variant="outline" onClick={() => retry(d.id)}><RotateCcw /> Retry</Button>}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
            <Pagination page={data.meta.page} pageSize={data.meta.pageSize} total={data.meta.total} onPage={(page) => setF({ ...f, page })} />
          </>
        )}
      </Card>
    </div>
  );
}
