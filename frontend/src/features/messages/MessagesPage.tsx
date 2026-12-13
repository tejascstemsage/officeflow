import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { format, formatDistanceToNowStrict, isToday, isYesterday } from 'date-fns';
import { ArrowLeft, Check, CheckCheck, Loader2, MessageSquare, MessageSquarePlus, RotateCcw, Search, Send, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/feedback';
import { useAuth } from '@/features/auth/AuthProvider';
import { errorMessage } from '@/lib/api';
import { cn } from '@/lib/utils';
import {
  fetchOlder, roleLabel, useContacts, useConversations, useMessageMutations, useThread,
  type Contact, type ConversationRow, type Message,
} from './api';

/**
 * Messages: quick one-to-one chat with anyone in the organization, for small things that
 * don't need a task. Messages are never emailed. New ones arrive live on every device.
 * Desktop: list + chat side by side. Phone: list, then the chat full screen.
 */
export default function MessagesPage() {
  const { userId } = useParams();
  return (
    <div className="-m-4 flex h-[calc(100dvh-3.5rem)] overflow-hidden md:-m-6 md:h-[calc(100dvh-3.5rem)]">
      <aside className={cn('flex w-full flex-col border-r bg-card md:w-80 md:shrink-0', userId && 'hidden md:flex')}>
        <ConversationList activeId={userId} />
      </aside>
      <section className={cn('min-w-0 flex-1 flex-col', userId ? 'flex' : 'hidden md:flex')}>
        {userId ? <Chat key={userId} userId={userId} /> : <NoChatSelected />}
      </section>
    </div>
  );
}

// ---------------------------------------------------------------- list

function ConversationList({ activeId }: { activeId?: string }) {
  const [picking, setPicking] = useState(false);
  const [q, setQ] = useState('');
  const { data, isLoading } = useConversations();
  const contacts = useContacts(picking || q.length > 0);
  const navigate = useNavigate();

  const term = q.trim().toLowerCase();
  const rows = useMemo(() => (data ?? []).filter((c) => !term || c.full_name.toLowerCase().includes(term)), [data, term]);
  const people = useMemo(() => {
    const have = new Set((data ?? []).map((c) => c.user_id));
    return (contacts.data ?? []).filter((c) => (picking || !have.has(c.id)) && (!term || c.full_name.toLowerCase().includes(term) || (c.designation ?? '').toLowerCase().includes(term)));
  }, [contacts.data, data, term, picking]);

  const open = (id: string) => { setPicking(false); setQ(''); navigate(`/messages/${id}`); };

  return (
    <>
      <div className="space-y-3 border-b p-3">
        <div className="flex items-center justify-between">
          <h1 className="text-lg font-semibold">{picking ? 'New message' : 'Messages'}</h1>
          <Button variant={picking ? 'outline' : 'default'} size="sm" onClick={() => { setPicking((p) => !p); setQ(''); }}>
            {picking ? 'Cancel' : <><MessageSquarePlus /> New</>}
          </Button>
        </div>
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={picking ? 'Search people…' : 'Search chats or people…'} className="pl-8" aria-label="Search" autoFocus={picking} />
        </div>
      </div>
      <div className="flex-1 overflow-y-auto">
        {!picking && (
          isLoading ? <div className="space-y-2 p-3">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-14" />)}</div>
          : rows.length === 0 && !term ? (
            <div className="px-6 py-12 text-center text-sm text-muted-foreground">
              <MessageSquare className="mx-auto mb-3 size-8 opacity-60" />
              <p className="font-medium text-foreground">No messages yet</p>
              <p className="mt-1">Send a quick note to anyone in your team. Messages are not emailed.</p>
              <Button className="mt-4" size="sm" onClick={() => setPicking(true)}><MessageSquarePlus /> Start a chat</Button>
            </div>
          ) : (
            <ul>{rows.map((c) => <ConversationItem key={c.id} c={c} active={c.user_id === activeId} />)}</ul>
          )
        )}
        {(picking || term) && (
          <div>
            {!picking && <p className="px-4 pb-1 pt-3 text-xs font-medium uppercase tracking-wide text-muted-foreground">People</p>}
            {contacts.isLoading ? <div className="space-y-2 p-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-12" />)}</div>
            : people.length === 0 ? <p className="px-4 py-6 text-center text-sm text-muted-foreground">No one found.</p>
            : <ul>{people.map((p) => <PersonItem key={p.id} p={p} onClick={() => open(p.id)} />)}</ul>}
          </div>
        )}
      </div>
    </>
  );
}

function ConversationItem({ c, active }: { c: ConversationRow; active: boolean }) {
  return (
    <li>
      <Link to={`/messages/${c.user_id}`} className={cn('flex items-center gap-3 border-b px-3 py-3 transition-colors hover:bg-muted/60', active && 'bg-accent/60')} aria-current={active ? 'page' : undefined}>
        <Avatar name={c.full_name} />
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-2">
            <span className={cn('truncate text-sm', c.unread > 0 ? 'font-semibold' : 'font-medium')}>{c.full_name}</span>
            <span className="shrink-0 text-xs text-muted-foreground">{shortTime(c.last_message_at)}</span>
          </span>
          <span className="flex items-center justify-between gap-2">
            <span className={cn('truncate text-xs', c.unread > 0 ? 'text-foreground' : 'text-muted-foreground')}>{c.last_from_me && 'You: '}{c.last_body}</span>
            {c.unread > 0 && <span className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-primary px-1.5 text-[11px] font-semibold text-primary-foreground" aria-label={`${c.unread} unread`}>{c.unread > 99 ? '99+' : c.unread}</span>}
          </span>
        </span>
      </Link>
    </li>
  );
}

function PersonItem({ p, onClick }: { p: Contact; onClick: () => void }) {
  return (
    <li>
      <button onClick={onClick} className="flex w-full items-center gap-3 border-b px-3 py-2.5 text-left transition-colors hover:bg-muted/60">
        <Avatar name={p.full_name} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">{p.full_name}</span>
          <span className="block truncate text-xs text-muted-foreground">{[roleLabel(p.role), p.designation].filter(Boolean).join(' · ')}</span>
        </span>
      </button>
    </li>
  );
}

function NoChatSelected() {
  return (
    <div className="m-auto max-w-sm px-6 text-center text-sm text-muted-foreground">
      <MessageSquare className="mx-auto mb-3 size-10 opacity-50" />
      <p className="font-medium text-foreground">Pick a chat</p>
      <p className="mt-1">For quick notes that don't need a task. Messages appear instantly and are never emailed.</p>
    </div>
  );
}

// ---------------------------------------------------------------- chat

interface Pending { tempId: string; body: string; created_at: string; failed?: boolean }

function Chat({ userId }: { userId: string }) {
  const { user: me } = useAuth();
  const { data, isLoading, error } = useThread(userId);
  const m = useMessageMutations();
  const [older, setOlder] = useState<Message[]>([]);
  const [olderHasMore, setOlderHasMore] = useState<boolean | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [pending, setPending] = useState<Pending[]>([]);
  const [text, setText] = useState('');
  const scroller = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const stick = useRef(true); // keep the view pinned to the newest message unless the user scrolled up

  const messages = useMemo(() => {
    const seen = new Set<string>();
    return [...older, ...(data?.messages ?? [])].filter((x) => (seen.has(x.id) ? false : (seen.add(x.id), true)));
  }, [older, data?.messages]);
  const hasMore = olderHasMore ?? data?.hasMore ?? false;

  // Mark as read whenever a new message from them is on screen.
  const lastTheirs = [...messages].reverse().find((x) => x.sender_id !== me?.id)?.id;
  useEffect(() => {
    if (!lastTheirs || document.visibilityState !== 'visible') return;
    m.read.mutate(userId);
  }, [lastTheirs, userId]);

  // Scroll to the bottom when messages arrive (if already at the bottom) and on open.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [messages.length, pending.length, isLoading]);
  useEffect(() => { input.current?.focus(); }, []);

  const loadOlder = async () => {
    if (!messages[0]) return;
    const el = scroller.current; const before = el?.scrollHeight ?? 0;
    setLoadingOlder(true);
    try {
      const t = await fetchOlder(userId, messages[0].created_at);
      setOlder((o) => [...t.messages, ...o]);
      setOlderHasMore(t.hasMore);
      requestAnimationFrame(() => { if (el) el.scrollTop = el.scrollHeight - before; }); // keep position
    } catch (e) { toast.error(errorMessage(e)); }
    finally { setLoadingOlder(false); }
  };

  const deliver = (p: Pending) => {
    m.send.mutate({ to: userId, body: p.body, tempId: p.tempId }, {
      onSuccess: () => setPending((l) => l.filter((x) => x.tempId !== p.tempId)),
      onError: (e) => { setPending((l) => l.map((x) => (x.tempId === p.tempId ? { ...x, failed: true } : x))); toast.error(errorMessage(e)); },
    });
  };
  const send = () => {
    const body = text.trim();
    if (!body) return;
    if (body.length > 2000) { toast.error('Messages can be up to 2,000 characters'); return; }
    const p: Pending = { tempId: crypto.randomUUID?.() ?? String(Math.random()), body, created_at: new Date().toISOString() };
    setPending((l) => [...l, p]); // shows instantly
    setText(''); stick.current = true;
    deliver(p);
    input.current?.focus();
  };
  const retry = (p: Pending) => { setPending((l) => l.map((x) => (x.tempId === p.tempId ? { ...x, failed: false } : x))); deliver(p); };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); }
  };

  const other = data?.user;
  const lastMine = [...messages].reverse().find((x) => x.sender_id === me?.id);
  const seen = !!(lastMine && data?.otherReadAt && new Date(data.otherReadAt) >= new Date(lastMine.created_at));
  const canSend = other ? other.status === 'ACTIVE' : true;

  if (error) {
    return (
      <div className="m-auto px-6 text-center text-sm text-muted-foreground">
        <p className="font-medium text-foreground">This chat isn't available</p>
        <p className="mt-1">{errorMessage(error)}</p>
        <Button asChild variant="outline" size="sm" className="mt-4"><Link to="/messages">Back to messages</Link></Button>
      </div>
    );
  }

  return (
    <>
      <div className="flex h-14 shrink-0 items-center gap-2 border-b bg-card px-2 md:px-4">
        <Button asChild variant="ghost" size="icon" className="md:hidden"><Link to="/messages" aria-label="Back to messages"><ArrowLeft /></Link></Button>
        {other ? (
          <>
            <Avatar name={other.full_name} className="size-8" />
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold">{other.full_name}</p>
              <p className="truncate text-xs text-muted-foreground">{[roleLabel(other.role), other.designation].filter(Boolean).join(' · ')}</p>
            </div>
          </>
        ) : <Skeleton className="h-8 w-40" />}
      </div>

      <div
        ref={scroller}
        onScroll={(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80; }}
        className="flex-1 overflow-y-auto bg-muted/30 px-3 py-4 md:px-6"
        role="log" aria-live="polite" aria-label={other ? `Chat with ${other.full_name}` : 'Chat'}
      >
        {isLoading ? (
          <div className="space-y-3">{[0, 1, 2].map((i) => <Skeleton key={i} className={cn('h-10 w-2/3', i % 2 && 'ml-auto')} />)}</div>
        ) : (
          <div className="mx-auto flex max-w-3xl flex-col gap-1">
            {hasMore && (
              <Button variant="ghost" size="sm" className="mx-auto mb-2" onClick={loadOlder} disabled={loadingOlder}>
                {loadingOlder && <Loader2 className="animate-spin" />} Load earlier messages
              </Button>
            )}
            {messages.length === 0 && pending.length === 0 && (
              <p className="py-10 text-center text-sm text-muted-foreground">Say hi to {other?.full_name.split(' ')[0]}. Messages are not emailed.</p>
            )}
            {messages.map((x, i) => {
              const prev = messages[i - 1];
              const newDay = !prev || new Date(prev.created_at).toDateString() !== new Date(x.created_at).toDateString();
              const mine = x.sender_id === me?.id;
              const grouped = !newDay && prev?.sender_id === x.sender_id && +new Date(x.created_at) - +new Date(prev.created_at) < 5 * 60_000;
              return (
                <Fragment key={x.id}>
                  {newDay && <DayDivider at={x.created_at} />}
                  <Bubble mine={mine} grouped={grouped} body={x.body} at={x.created_at}
                    onDelete={mine ? () => m.remove.mutate({ id: x.id, userId }) : undefined}
                    status={mine && x.id === lastMine?.id ? (seen ? 'seen' : 'sent') : undefined} />
                </Fragment>
              );
            })}
            {pending.map((p) => (
              <Bubble key={p.tempId} mine grouped={false} body={p.body} at={p.created_at}
                status={p.failed ? 'failed' : 'sending'} onRetry={p.failed ? () => retry(p) : undefined}
                onDelete={p.failed ? () => setPending((l) => l.filter((x) => x.tempId !== p.tempId)) : undefined} />
            ))}
          </div>
        )}
      </div>

      <form className="shrink-0 border-t bg-card p-2 md:p-3" onSubmit={(e) => { e.preventDefault(); send(); }}>
        {canSend ? (
          <div className="mx-auto flex max-w-3xl items-end gap-2">
            <textarea
              ref={input}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={onKey}
              rows={1}
              maxLength={2000}
              placeholder="Type a message…"
              aria-label="Message"
              className="max-h-40 min-h-10 flex-1 resize-none rounded-2xl border border-input bg-background px-4 py-2.5 text-sm leading-5 shadow-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [field-sizing:content]"
            />
            <Button type="submit" size="icon" className="size-10 shrink-0 rounded-full" disabled={!text.trim()} aria-label="Send"><Send /></Button>
          </div>
        ) : (
          <p className="py-2 text-center text-sm text-muted-foreground">{other?.full_name} can't receive messages right now.</p>
        )}
        {canSend && <p className="mx-auto mt-1 hidden max-w-3xl px-2 text-[11px] text-muted-foreground md:block">Enter to send · Shift + Enter for a new line</p>}
      </form>
    </>
  );
}

function DayDivider({ at }: { at: string }) {
  const d = new Date(at);
  const label = isToday(d) ? 'Today' : isYesterday(d) ? 'Yesterday' : format(d, 'EEE, d MMM yyyy');
  return <div className="my-3 flex justify-center"><span className="rounded-full bg-card px-3 py-0.5 text-xs text-muted-foreground shadow-sm">{label}</span></div>;
}

function Bubble({ mine, grouped, body, at, status, onDelete, onRetry }: {
  mine: boolean; grouped: boolean; body: string; at: string;
  status?: 'sending' | 'sent' | 'seen' | 'failed'; onDelete?: () => void; onRetry?: () => void;
}) {
  return (
    <div className={cn('group flex items-end gap-1', mine ? 'justify-end' : 'justify-start', !grouped && 'mt-2')}>
      {mine && onDelete && (
        <button type="button" onClick={onDelete} className="mb-1 rounded p-1 text-muted-foreground opacity-0 transition-opacity hover:text-danger focus-visible:opacity-100 group-hover:opacity-100" aria-label="Delete message" title="Delete">
          <Trash2 className="size-3.5" />
        </button>
      )}
      <div className={cn('max-w-[80%] md:max-w-[70%]')}>
        <div className={cn(
          'whitespace-pre-wrap break-words rounded-2xl px-3.5 py-2 text-sm shadow-sm',
          mine ? 'rounded-br-md bg-primary text-primary-foreground' : 'rounded-bl-md bg-card text-card-foreground',
          status === 'sending' && 'opacity-70', status === 'failed' && 'bg-danger/90',
        )}>{body}</div>
        <div className={cn('mt-0.5 flex items-center gap-1 px-1 text-[11px] text-muted-foreground', mine ? 'justify-end' : 'justify-start')}>
          <time dateTime={at} title={format(new Date(at), 'PPpp')}>{format(new Date(at), 'h:mm a')}</time>
          {status === 'sending' && <Loader2 className="size-3 animate-spin" aria-label="Sending" />}
          {status === 'sent' && <Check className="size-3.5" aria-label="Sent" />}
          {status === 'seen' && <><CheckCheck className="size-3.5 text-primary" aria-hidden /><span>Seen</span></>}
          {status === 'failed' && (
            <button type="button" onClick={onRetry} className="flex items-center gap-1 font-medium text-danger-ink hover:underline"><RotateCcw className="size-3" /> Not sent — retry</button>
          )}
        </div>
      </div>
    </div>
  );
}

function shortTime(at: string) {
  const d = new Date(at);
  if (isToday(d)) return format(d, 'h:mm a');
  if (isYesterday(d)) return 'Yesterday';
  if (Date.now() - +d < 6 * 86_400_000) return format(d, 'EEE');
  return Date.now() - +d < 300 * 86_400_000 ? format(d, 'd MMM') : formatDistanceToNowStrict(d, { addSuffix: true });
}
