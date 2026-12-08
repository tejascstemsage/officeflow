import { useEffect, useState } from 'react';
import { format, formatDistanceToNow } from 'date-fns';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, MoreHorizontal, UserPlus, UserX } from 'lucide-react';
import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge, EmptyState, Skeleton } from '@/components/ui/feedback';
import { Menu } from '@/components/ui/menu';
import { Table, Td, Th } from '@/components/ui/table';
import { api } from '@/lib/api';
import { employmentLabel, statusLabel, statusTone, usePerson } from './api';
import { usePersonActions } from './usePersonActions';
import { usePersonOverview } from '@/features/dashboard/api';
import { CountTiles } from '@/features/dashboard/widgets';
import { ref } from '@/features/tasks/api';
import { Deadline, PriorityBadge, StatusBadge } from '@/features/tasks/bits';
import { ProgressBar } from '@/components/ui/feedback';

export default function PersonDetailPage({ scope, backTo, backLabel }: { scope: 'admin' | 'employee'; backTo: string; backLabel: string }) {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const { data: p, isLoading, isError } = usePerson(id);
  const actions = usePersonActions(scope, () => navigate(backTo));
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  useEffect(() => {
    setAvatarUrl(null);
    if (p?.has_avatar) api<{ url: string }>(`/users/${p.id}/avatar`).then((r) => setAvatarUrl(r.url)).catch(() => undefined);
  }, [p?.id, p?.has_avatar]);

  if (isLoading) return <div className="mx-auto max-w-5xl space-y-4"><Skeleton className="h-8 w-40" /><Skeleton className="h-40" /><Skeleton className="h-64" /></div>;
  if (isError || !p)
    return <div className="mx-auto max-w-lg pt-10"><EmptyState icon={UserX} title="Person not found" description="They may have been removed, or they're outside your team." action={<Button asChild variant="outline"><Link to={backTo}>{backLabel}</Link></Button>} /></div>;

  const rows: [string, React.ReactNode][] = [
    ['Employee ID', <span className="font-mono">{p.employee_code}</span>], ['Designation', p.designation],
    ['Account type', p.role === 'EMPLOYEE' ? 'Employee' : 'Team member'], ['Reports to', p.manager_name ?? 'Administrator'],
    ['Employment type', employmentLabel[p.employment_type]], ['Joining date', format(new Date(p.joining_date), 'd MMM yyyy')],
    ['Email', p.email],
    ['WhatsApp', <>{p.whatsapp_number}{p.whatsapp_opt_in && <Badge className="ml-2">opted in</Badge>}</>],
    ['Phone', p.phone], ['Emergency contact', p.emergency_contact], ['Address', p.address],
    ['Last sign-in', p.last_login_at ? formatDistanceToNow(new Date(p.last_login_at), { addSuffix: true }) : 'Never'],
  ];

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <Link to={backTo} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="size-4" /> {backLabel}</Link>
      <div className="flex flex-wrap items-center gap-4">
        <Avatar name={p.full_name} url={avatarUrl} className="size-16 text-lg" />
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-2xl font-semibold tracking-tight">{p.full_name}</h1>
          <p className="text-sm text-muted-foreground">{p.designation}</p>
        </div>
        <Badge tone={statusTone[p.status]}>{statusLabel[p.status]}</Badge>
        {p.can_manage && <Menu trigger={<Button variant="outline"><MoreHorizontal /> Actions</Button>} items={actions.itemsFor(p)} />}
      </div>

      <Card>
        <CardHeader><CardTitle>Details</CardTitle></CardHeader>
        <CardContent>
          <dl className="grid gap-x-8 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
            {rows.map(([k, v]) => (
              <div key={k}><dt className="text-xs text-muted-foreground">{k}</dt><dd className="mt-0.5 break-words text-sm font-medium">{v || <span className="font-normal text-muted-foreground">Not set</span>}</dd></div>
            ))}
          </dl>
          {p.notes && <div className="mt-6 rounded-md bg-muted p-3 text-sm"><p className="mb-1 text-xs text-muted-foreground">Notes</p>{p.notes}</div>}
        </CardContent>
      </Card>

      {p.team && (
        <Card>
          <CardHeader className="flex-row items-center justify-between">
            <CardTitle>Team ({p.team.length})</CardTitle>
            {scope === 'admin' && <Button size="sm" variant="outline" onClick={() => actions.openCreate(p.id)}><UserPlus /> Add to this team</Button>}
          </CardHeader>
          <CardContent>
            {p.team.length === 0 ? <p className="py-6 text-center text-sm text-muted-foreground">No team members yet.</p> : (
              <Table>
                <thead><tr><Th>Name</Th><Th className="hidden sm:table-cell">Employee ID</Th><Th>Status</Th></tr></thead>
                <tbody>{p.team.map((m) => (
                  <tr key={m.id} className="hover:bg-muted/50">
                    <Td><Link to={`${backTo}/${m.id}`} className="flex items-center gap-3"><Avatar name={m.full_name} className="size-8" /><div><p className="font-medium hover:underline">{m.full_name}</p><p className="text-xs text-muted-foreground">{m.designation}</p></div></Link></Td>
                    <Td className="hidden font-mono text-xs sm:table-cell">{m.employee_code}</Td>
                    <Td><Badge tone={statusTone[m.status]}>{statusLabel[m.status]}</Badge></Td>
                  </tr>
                ))}</tbody>
              </Table>
            )}
          </CardContent>
        </Card>
      )}
      <PersonWork id={p.id} name={p.full_name} />
      {actions.dialogs}
    </div>
  );
}

/** Their task numbers and assigned tasks (visible to their manager and the admin). */
function PersonWork({ id, name }: { id: string; name: string }) {
  const { data, isLoading } = usePersonOverview(id);
  if (isLoading) return <Skeleton className="h-48" />;
  if (!data) return null;
  return (
    <div className="space-y-4">
      <h2 className="text-sm font-semibold text-muted-foreground">{name.split(' ')[0]}'s tasks</h2>
      <CountTiles c={data.counts} />
      <Card>
        <CardContent className="pt-5">
          {data.tasks.length === 0 ? <p className="py-6 text-center text-sm text-muted-foreground">No tasks assigned yet.</p> : (
            <Table>
              <thead><tr><Th>Task</Th><Th className="hidden md:table-cell">Priority</Th><Th>Status</Th><Th className="hidden sm:table-cell w-36">Progress</Th><Th className="hidden lg:table-cell">Deadline</Th></tr></thead>
              <tbody>{data.tasks.map((t) => (
                <tr key={t.id} className="hover:bg-muted/50">
                  <Td className="max-w-80"><Link to={`/tasks/${t.id}`} className="font-medium hover:underline">{t.title}</Link><p className="font-mono text-xs text-muted-foreground">{ref(t.task_number)} · by {t.creator_name}</p></Td>
                  <Td className="hidden md:table-cell"><PriorityBadge p={t.priority} /></Td>
                  <Td><StatusBadge s={t.status} /></Td>
                  <Td className="hidden sm:table-cell"><div className="flex items-center gap-2"><ProgressBar value={t.progress} /><span className="w-9 text-right text-xs tabular-nums">{t.progress}%</span></div></Td>
                  <Td className="hidden whitespace-nowrap text-sm lg:table-cell"><Deadline at={t.deadline_at} timeSet={t.deadline_time_set} done={t.status === 'COMPLETED'} overdue={t.is_overdue} className="flex-col items-start gap-0.5" /></Td>
                </tr>
              ))}</tbody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
