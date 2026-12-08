import { useState } from 'react';
import { Link } from 'react-router-dom';
import { MoreHorizontal, Search, UserPlus, Users } from 'lucide-react';
import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Badge, EmptyState, Skeleton } from '@/components/ui/feedback';
import { Input } from '@/components/ui/input';
import { Menu } from '@/components/ui/menu';
import { NativeSelect } from '@/components/ui/select';
import { Pagination, Table, Td, Th } from '@/components/ui/table';
import { useDebounce } from '@/hooks/useDebounce';
import { errorMessage } from '@/lib/api';
import { statusLabel, statusTone, usePeople, type ListParams } from './api';
import { usePersonActions } from './usePersonActions';

/** Searchable, filterable, paginated people list. Admin sees everyone; employees see only their team (enforced server-side). */
export function PeopleDirectory({ scope, title, subtitle, detailBase }: { scope: 'admin' | 'employee'; title: string; subtitle: string; detailBase: string }) {
  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState<Omit<ListParams, 'search'>>({ page: 1, pageSize: 20, sort: 'name' });
  const q = { ...filters, search: useDebounce(search.trim()) || undefined };
  const { data, isLoading, isError, error, refetch, isFetching } = usePeople(q);
  const actions = usePersonActions(scope);
  const set = (patch: Partial<ListParams>) => setFilters((f) => ({ ...f, ...patch, page: patch.page ?? 1 }));
  const filtered = Boolean(q.search || filters.role || filters.status);

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
          <p className="text-sm text-muted-foreground">{subtitle}</p>
        </div>
        <Button onClick={() => actions.openCreate()}><UserPlus /> {scope === 'admin' ? 'Add Team Member' : 'Add Sub-user'}</Button>
      </div>

      <Card className="p-4">
        <div className="flex flex-wrap gap-2">
          <div className="relative min-w-56 flex-1">
            <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input value={search} onChange={(e) => { setSearch(e.target.value); set({}); }} placeholder="Search name, employee ID, designation, email…" className="pl-9" aria-label="Search people" />
          </div>
          {scope === 'admin' && (
            <NativeSelect className="w-auto" value={filters.role ?? ''} onChange={(e) => set({ role: e.target.value || undefined })} aria-label="Filter by role">
              <option value="">All roles</option><option value="EMPLOYEE">Employees</option><option value="SUB_USER">Team members</option>
            </NativeSelect>
          )}
          <NativeSelect className="w-auto" value={filters.status ?? ''} onChange={(e) => set({ status: e.target.value || undefined })} aria-label="Filter by status">
            <option value="">Any status</option><option value="ACTIVE">Active</option><option value="INVITED">Invited</option><option value="DEACTIVATED">Deactivated</option>
          </NativeSelect>
          <NativeSelect className="w-auto" value={filters.sort} onChange={(e) => set({ sort: e.target.value })} aria-label="Sort">
            <option value="name">Sort: Name</option><option value="code">Sort: Employee ID</option><option value="joined">Sort: Newest joiners</option><option value="created">Sort: Recently added</option>
          </NativeSelect>
        </div>

        <div className={`mt-4 transition-opacity ${isFetching && !isLoading ? 'opacity-60' : ''}`}>
          {isLoading ? (
            <div className="space-y-2">{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-12" />)}</div>
          ) : isError ? (
            <EmptyState icon={Users} title="Couldn't load people" description={errorMessage(error)} action={<Button variant="outline" onClick={() => refetch()}>Try again</Button>} />
          ) : !data?.data.length ? (
            filtered ? (
              <EmptyState icon={Search} title="No matches" description="Try a different search or clear the filters." action={<Button variant="outline" onClick={() => { setSearch(''); setFilters({ page: 1, pageSize: 20, sort: 'name' }); }}>Clear filters</Button>} />
            ) : (
              <EmptyState icon={Users} title={scope === 'admin' ? 'No team members yet' : 'Your team is empty'}
                description={scope === 'admin' ? 'Add your first employee. They\'ll receive an invitation to set their password.' : 'Add the interns and team members who report to you, so you can assign them tasks.'}
                action={<Button onClick={() => actions.openCreate()}><UserPlus /> {scope === 'admin' ? 'Add Team Member' : 'Add Sub-user'}</Button>} />
            )
          ) : (
            <>
              <Table>
                <thead><tr>
                  <Th>Name</Th><Th className="hidden md:table-cell">Employee ID</Th>{scope === 'admin' && <Th className="hidden lg:table-cell">Reports to</Th>}
                  {scope === 'admin' && <Th className="hidden xl:table-cell">Team</Th>}
                  <Th>Status</Th><Th className="w-10"><span className="sr-only">Actions</span></Th>
                </tr></thead>
                <tbody>
                  {data.data.map((p) => (
                    <tr key={p.id} className="transition-colors hover:bg-muted/50">
                      <Td>
                        <Link to={`${detailBase}/${p.id}`} className="flex items-center gap-3">
                          <Avatar name={p.full_name} />
                          <div className="min-w-0">
                            <p className="truncate font-medium hover:underline">{p.full_name}</p>
                            <p className="truncate text-xs text-muted-foreground">{p.designation}{scope === 'admin' && ` · ${p.role === 'EMPLOYEE' ? 'Employee' : 'Team member'}`}</p>
                          </div>
                        </Link>
                      </Td>
                      <Td className="hidden font-mono text-xs md:table-cell">{p.employee_code}</Td>
                      {scope === 'admin' && <Td className="hidden lg:table-cell">{p.role === 'SUB_USER' ? p.manager_name : <span className="text-muted-foreground">Admin</span>}</Td>}
                      {scope === 'admin' && <Td className="hidden xl:table-cell">{p.role === 'EMPLOYEE' ? p.team_size : <span className="text-muted-foreground">—</span>}</Td>}
                      <Td><Badge tone={statusTone[p.status]}>{statusLabel[p.status]}</Badge></Td>
                      <Td>
                        <Menu trigger={<Button variant="ghost" size="icon" aria-label={`Actions for ${p.full_name}`}><MoreHorizontal /></Button>} items={actions.itemsFor(p)} />
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
              <Pagination page={data.meta.page} pageSize={data.meta.pageSize} total={data.meta.total} onPage={(page) => set({ page })} />
            </>
          )}
        </div>
      </Card>
      {actions.dialogs}
    </div>
  );
}
