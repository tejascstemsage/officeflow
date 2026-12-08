import { Link } from 'react-router-dom';
import { Eye, Users } from 'lucide-react';
import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Badge, EmptyState, ProgressBar, Skeleton } from '@/components/ui/feedback';
import { Table, Td, Th } from '@/components/ui/table';
import { statusLabel, statusTone } from '@/features/people/api';
import { pct, useInspectList } from '@/features/dashboard/api';
import { errorMessage } from '@/lib/api';

export default function TeamInspectionPage() {
  const { data, isLoading, isError, error } = useInspectList();
  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Team Inspection</h1>
        <p className="text-sm text-muted-foreground">Look inside any employee's area — their dashboard, tasks and team — in read-only mode.</p>
      </div>
      <Card className="p-4">
        {isLoading ? <div className="space-y-2">{Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="h-14" />)}</div>
        : isError ? <EmptyState icon={Users} title="Couldn't load employees" description={errorMessage(error)} />
        : !data?.length ? <EmptyState icon={Users} title="No employees yet" description="Add employees first; their teams will appear here." action={<Button asChild><Link to="/employees">Go to Employees</Link></Button>} />
        : (
          <Table>
            <thead><tr>
              <Th>Employee</Th><Th className="hidden md:table-cell">Team</Th><Th className="hidden lg:table-cell">Own tasks</Th>
              <Th className="hidden lg:table-cell">Team tasks</Th><Th className="hidden sm:table-cell w-44">Team completion</Th><Th className="hidden md:table-cell">Overdue</Th><Th><span className="sr-only">Inspect</span></Th>
            </tr></thead>
            <tbody>
              {data.map((e) => (
                <tr key={e.id} className="hover:bg-muted/50">
                  <Td>
                    <div className="flex items-center gap-3">
                      <Avatar name={e.full_name} />
                      <div className="min-w-0"><p className="truncate font-medium">{e.full_name}</p><p className="truncate text-xs text-muted-foreground">{e.designation} {e.status !== 'ACTIVE' && <Badge tone={statusTone[e.status]}>{statusLabel[e.status]}</Badge>}</p></div>
                    </div>
                  </Td>
                  <Td className="hidden md:table-cell">{e.team_size}</Td>
                  <Td className="hidden lg:table-cell tabular-nums">{e.own.completed}/{e.own.total}</Td>
                  <Td className="hidden lg:table-cell tabular-nums">{e.team.completed}/{e.team.total}</Td>
                  <Td className="hidden sm:table-cell"><div className="flex items-center gap-2"><ProgressBar value={e.team.completion_rate ?? 0} /><span className="w-10 text-right text-xs tabular-nums">{pct(e.team.completion_rate)}</span></div></Td>
                  <Td className="hidden md:table-cell">{e.own.overdue + e.team.overdue > 0 ? <Badge tone="danger">{e.own.overdue + e.team.overdue}</Badge> : <span className="text-muted-foreground">0</span>}</Td>
                  <Td className="text-right"><Button asChild size="sm" variant="outline"><Link to={`/inspection/${e.id}`}><Eye /> Inspect Team</Link></Button></Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </div>
  );
}
