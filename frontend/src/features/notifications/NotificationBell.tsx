import { useState } from 'react';
import * as P from '@radix-ui/react-popover';
import { formatDistanceToNow } from 'date-fns';
import { Link, useNavigate } from 'react-router-dom';
import { Bell, CheckCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/feedback';
import { cn } from '@/lib/utils';
import { useNotificationMutations, useNotifications, useUnreadCount, type Notification } from './api';
import { NoteIcon } from './icons';

/** Header bell: unread badge (polled), latest notifications, mark read, jump to the task. */
export function NotificationBell() {
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const { data: count } = useUnreadCount();
  const { data, isLoading } = useNotifications({ filter: 'all', page: 1, pageSize: 8 }, open);
  const m = useNotificationMutations();
  const unread = count?.unread ?? 0;

  const openNote = (n: Notification) => {
    if (!n.read_at) m.read.mutate(n.id);
    setOpen(false);
    if (n.task_id && n.task_available) navigate(`/tasks/${n.task_id}`);
    else if (n.type.startsWith('ATTENDANCE_')) navigate('/attendance');
  };

  return (
    <P.Root open={open} onOpenChange={setOpen}>
      <P.Trigger asChild>
        <Button variant="ghost" size="icon" aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'} className="relative">
          <Bell />
          {unread > 0 && <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-danger px-1 text-[10px] font-semibold text-white">{unread > 99 ? '99+' : unread}</span>}
        </Button>
      </P.Trigger>
      <P.Portal>
        <P.Content align="end" sideOffset={8} className="z-50 w-[min(24rem,calc(100vw-1rem))] rounded-lg border bg-card shadow-xl data-[state=open]:animate-in data-[state=open]:fade-in-0">
          <div className="flex items-center justify-between border-b px-4 py-3">
            <p className="text-sm font-semibold">Notifications</p>
            <Button variant="ghost" size="sm" disabled={!unread || m.readAll.isPending} onClick={() => m.readAll.mutate()}><CheckCheck /> Mark all read</Button>
          </div>
          <div className="max-h-[60vh] overflow-y-auto">
            {isLoading ? <div className="space-y-2 p-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-14" />)}</div>
            : !data?.data.length ? <p className="px-4 py-10 text-center text-sm text-muted-foreground">You're all caught up.</p>
            : (
              <ul>
                {data.data.map((n) => (
                  <li key={n.id}>
                    <button onClick={() => openNote(n)} className={cn('flex w-full gap-3 border-b px-4 py-3 text-left transition-colors hover:bg-muted/60', !n.read_at && 'bg-accent/40')}>
                      <NoteIcon type={n.type} />
                      <span className="min-w-0 flex-1">
                        <span className={cn('block truncate text-sm', !n.read_at && 'font-semibold')}>{n.title}</span>
                        <span className="line-clamp-2 text-xs text-muted-foreground">{n.body}</span>
                        <span className="text-xs text-muted-foreground">{formatDistanceToNow(new Date(n.created_at), { addSuffix: true })}</span>
                      </span>
                      {!n.read_at && <span aria-label="Unread" className="mt-1.5 size-2 shrink-0 rounded-full bg-primary" />}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <Link to="/notifications" onClick={() => setOpen(false)} className="block border-t px-4 py-2.5 text-center text-sm font-medium text-primary hover:bg-muted/60">View all notifications</Link>
        </P.Content>
      </P.Portal>
    </P.Root>
  );
}
