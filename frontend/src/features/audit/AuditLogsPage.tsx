import { Fragment, useState } from 'react';
import { format } from 'date-fns';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ChevronDown, ChevronRight, ScrollText, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Badge, EmptyState, Skeleton } from '@/components/ui/feedback';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/select';
import { Pagination, Table, Td, Th } from '@/components/ui/table';
import { api, getPaged } from '@/lib/api';
import { cn } from '@/lib/utils';

interface Entry {
  id: number; action: string; entity_type: string; entity_id: string | null; entity_label: string | null;
  previous_value: unknown; new_value: unknown; ip: string | null; created_at: string; actor_id: string | null; actor_name: string | null; actor_role: string | null;
}
const nice = (a: string) => a.toLowerCase().replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
const tone = (a: string) => (/DELETED|DEACTIVATED|REUSE|FAILED/.test(a) ? 'danger' : /CREATED|ACTIVATED|REACTIVATED/.test(a) ? 'success' : /LOGIN|LOGOUT/.test(a) ? 'neutral' : 'primary') as 'danger' | 'success' | 'neutral' | 'primary';
const HIDE = new Set(['updated_at', 'created_at', 'id', 'organization_id', 'user_id', 'has_avatar', 'team_size', 'last_login_at']);

/** Only the fields that actually changed, side by side. */
function Diff({ before, after }: { before: unknown; after: unknown }) {
  const b = (before && typeof before === 'object' ? before : {}) as Record<string, unknown>;
  const a = (after && typeof after === 'object' ? after : {}) as Record<string, unknown>;
  const keys = [...new Set([...Object.keys(b), ...Object.keys(a)])].filter((k) => !HIDE.has(k) && JSON.stringify(b[k]) !== JSON.stringify(a[k]));
  const show = (v: unknown) => (v == null || v === '' ? <span className="text-muted-foreground">—</span> : typeof v === 'object' ? <code className="text-xs">{JSON.stringify(v)}</code> : String(v));
  if (!keys.length && (before != null || after != null))
    return <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded bg-muted p-2 text-xs">{JSON.stringify(after ?? before, null, 2)}</pre>;
  if (!keys.length) return <p className="text-xs text-muted-foreground">No field values recorded for this event.</p>;
  return (
    <table className="w-full text-xs">
      <thead><tr className="text-muted-foreground"><th className="py-1 pr-4 text-left font-medium">Field</th><th className="py-1 pr-4 text-left font-medium">Before</th><th className="py-1 text-left font-medium">After</th></tr></thead>
      <tbody>{keys.map((k) => <tr key={k} className="align-top"><td className="py-1 pr-4 font-medium">{k}</td><td className="py-1 pr-4 text-danger-ink/90">{show(b[k])}</td><td className="py-1 text-success-ink">{show(a[k])}</td></tr>)}</tbody>
    </table>
  );
}

export default function AuditLogsPage() {
  const [f, setF] = useState<{ action?: string; entityType?: string; actorId?: string; from?: string; to?: string; page: number }>({ page: 1 });
  const [open, setOpen] = useState<number | null>(null);
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p, page: p.page ?? 1 }));
  const { data: opts } = useQuery({ queryKey: ['audit', 'options'], queryFn: () => api<{ actions: string[]; entityTypes: string[]; actors: { id: string; full_name: string }[] }>('/audit-logs/options') });
  const { data, isLoading, isFetching } = useQuery({
    queryKey: ['audit', f], placeholderData: keepPreviousData,
    queryFn: () => getPaged<Entry>('/audit-logs', { ...f, from: f.from ? new Date(`${f.from}T00:00:00`).toISOString() : undefined, to: f.to ? new Date(new Date(`${f.to}T00:00:00`).getTime() + 86_400_000).toISOString() : undefined }),
  });

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Audit Logs</h1>
        <p className="flex items-center gap-1.5 text-sm text-muted-foreground"><ShieldCheck className="size-4" /> Every sign-in and change, with who did it and when. Entries can't be edited or deleted — not even by an administrator.</p>
      </div>
      <div className={cn('flex flex-wrap gap-2', isFetching && 'opacity-70')}>
        <NativeSelect className="w-auto" value={f.action ?? ''} onChange={(e) => set({ action: e.target.value || undefined })} aria-label="Action">
          <option value="">All actions</option>{opts?.actions.map((a) => <option key={a} value={a}>{nice(a)}</option>)}
        </NativeSelect>
        <NativeSelect className="w-auto" value={f.entityType ?? ''} onChange={(e) => set({ entityType: e.target.value || undefined })} aria-label="Record type">
          <option value="">All records</option>{opts?.entityTypes.map((a) => <option key={a} value={a}>{nice(a)}</option>)}
        </NativeSelect>
        <NativeSelect className="w-auto" value={f.actorId ?? ''} onChange={(e) => set({ actorId: e.target.value || undefined })} aria-label="Done by">
          <option value="">Anyone</option>{opts?.actors.map((a) => <option key={a.id} value={a.id}>{a.full_name}</option>)}
        </NativeSelect>
        <Input type="date" className="w-40" value={f.from ?? ''} onChange={(e) => set({ from: e.target.value || undefined })} aria-label="From date" />
        <Input type="date" className="w-40" value={f.to ?? ''} min={f.from} onChange={(e) => set({ to: e.target.value || undefined })} aria-label="To date" />
        {(f.action || f.entityType || f.actorId || f.from || f.to) && <Button variant="ghost" onClick={() => setF({ page: 1 })}>Clear</Button>}
      </div>
      <Card className="p-4">
        {isLoading ? <Skeleton className="h-96" /> : !data?.data.length ? <EmptyState icon={ScrollText} title="No matching entries" description="Try different filters." /> : (
          <>
            <Table>
              <thead><tr><Th className="w-8"><span className="sr-only">Details</span></Th><Th>When</Th><Th>Who</Th><Th>Action</Th><Th className="hidden md:table-cell">Record</Th><Th className="hidden lg:table-cell">IP</Th></tr></thead>
              <tbody>
                {data.data.map((e) => (
                  <Fragment key={e.id}>
                    <tr className="cursor-pointer hover:bg-muted/50" onClick={() => setOpen(open === e.id ? null : e.id)}>
                      <Td><button aria-expanded={open === e.id} aria-label="Show details" className="text-muted-foreground">{open === e.id ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}</button></Td>
                      <Td className="whitespace-nowrap text-sm">{format(new Date(e.created_at), 'd MMM yyyy, h:mm:ss a')}</Td>
                      <Td>{e.actor_name ?? <span className="text-muted-foreground">System</span>}</Td>
                      <Td><Badge tone={tone(e.action)}>{nice(e.action)}</Badge></Td>
                      <Td className="hidden max-w-72 truncate md:table-cell"><span className="text-muted-foreground">{nice(e.entity_type)}</span>{e.entity_label && <> · {e.entity_label}</>}</Td>
                      <Td className="hidden font-mono text-xs lg:table-cell">{e.ip ?? '—'}</Td>
                    </tr>
                    {open === e.id && (
                      <tr><td colSpan={6} className="border-b bg-muted/30 px-6 py-3"><Diff before={e.previous_value} after={e.new_value} />{e.entity_id && <p className="mt-2 font-mono text-[11px] text-muted-foreground">Record ID: {e.entity_id}</p>}</td></tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </Table>
            <Pagination page={data.meta.page} pageSize={data.meta.pageSize} total={data.meta.total} onPage={(page) => set({ page })} />
          </>
        )}
      </Card>
    </div>
  );
}
