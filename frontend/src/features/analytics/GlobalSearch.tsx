import { useEffect, useRef, useState } from 'react';
import * as P from '@radix-ui/react-popover';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ClipboardList, Search, User } from 'lucide-react';
import { useAuth } from '@/features/auth/AuthProvider';
import { useDebounce } from '@/hooks/useDebounce';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { ref, type Priority, type TaskStatus } from '@/features/tasks/api';
import { StatusBadge } from '@/features/tasks/bits';

interface Results {
  people: { id: string; full_name: string; employee_code: string; designation: string; role: string }[];
  tasks: { id: string; task_number: number; title: string; priority: Priority; status: TaskStatus }[];
}

/** Header search (Ctrl/⌘ K): people and tasks, debounced, filtered by the server's visibility rules. */
export function GlobalSearch() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const term = useDebounce(q.trim(), 250);
  const { data, isFetching } = useQuery({ queryKey: ['search', term], queryFn: () => api<Results>(`/search?q=${encodeURIComponent(term)}`), enabled: term.length >= 2, staleTime: 15_000 });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); input.current?.focus(); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  useEffect(() => setActive(0), [term]);

  const personLink = (id: string) => (user?.role === 'SUPER_ADMIN' ? `/employees/${id}` : `/team/${id}`);
  const results = [
    ...(data?.people ?? []).map((p) => ({ key: `p${p.id}`, to: personLink(p.id), node: <><User className="size-4 text-muted-foreground" /><span className="min-w-0 flex-1 truncate">{p.full_name}</span><span className="text-xs text-muted-foreground">{p.employee_code} · {p.designation}</span></> })),
    ...(data?.tasks ?? []).map((t) => ({ key: `t${t.id}`, to: `/tasks/${t.id}`, node: <><ClipboardList className="size-4 text-muted-foreground" /><span className="font-mono text-xs text-muted-foreground">{ref(t.task_number)}</span><span className="min-w-0 flex-1 truncate">{t.title}</span><StatusBadge s={t.status} /></> })),
  ];
  const go = (to: string) => { setOpen(false); setQ(''); input.current?.blur(); navigate(to); };

  return (
    <P.Root open={open && term.length >= 2} onOpenChange={setOpen}>
      <P.Anchor asChild>
        <div className="relative w-full min-w-24 max-w-sm" title={user?.role === 'SUB_USER' ? 'Search your tasks' : 'Search people and tasks'}>
          <Search className="absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <input ref={input} value={q} placeholder={user?.role === 'SUB_USER' ? 'Search tasks…' : 'Search…'} aria-label="Search"
            onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(a + 1, results.length - 1)); }
              if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
              if (e.key === 'Enter' && results[active]) go(results[active].to);
              if (e.key === 'Escape') { setOpen(false); input.current?.blur(); }
            }}
            className="h-9 w-full rounded-md border border-input bg-background pl-8 pr-12 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
          <kbd className="pointer-events-none absolute right-2 top-1/2 hidden -translate-y-1/2 rounded border px-1.5 text-[10px] text-muted-foreground sm:block">Ctrl K</kbd>
        </div>
      </P.Anchor>
      <P.Portal>
        <P.Content align="start" sideOffset={6} onOpenAutoFocus={(e) => e.preventDefault()} className="z-50 w-[var(--radix-popover-trigger-width)] min-w-80 rounded-lg border bg-card p-1 shadow-xl">
          {results.length === 0 ? <p className="px-3 py-6 text-center text-sm text-muted-foreground">{isFetching ? 'Searching…' : 'No matches'}</p> : (
            <ul role="listbox">
              {results.map((r, i) => (
                <li key={r.key} role="option" aria-selected={i === active}>
                  <button onMouseEnter={() => setActive(i)} onClick={() => go(r.to)} className={cn('flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm', i === active && 'bg-muted')}>{r.node}</button>
                </li>
              ))}
            </ul>
          )}
        </P.Content>
      </P.Portal>
    </P.Root>
  );
}
