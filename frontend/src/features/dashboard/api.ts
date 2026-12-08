import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { api, getPaged } from '@/lib/api';
import type { Person } from '@/features/people/api';
import type { Priority, TaskStatus } from '@/features/tasks/api';

export interface Counts {
  total: number; pending: number; in_progress: number; blocked: number; completed: number; overdue: number;
  completed_on_time: number; completed_late: number; completion_rate: number | null; on_time_rate: number | null;
}
export interface TrendPoint { month: string; assigned: number; completed: number; overdue: number; blocked: number }
export interface ActivityItem { id: number; event: string; created_at: string; to_value: unknown; task_id: string; task_number: number; title: string; actor_name: string | null; assignee_name: string | null }
export interface AdminDashboard {
  people: { employees: number; sub_users: number }; totals: Counts; priority: { priority: Priority; count: number }[];
  employees: { id: string; full_name: string; designation: string; status: string; own: Counts; team: Counts }[]; trend: TrendPoint[];
}
export interface Member { id: string; full_name: string; designation: string; status: string; counts: Counts }
export interface MyDashboard {
  my: Counts; team: { size: number; totals: Counts; members: Member[] } | null;
  upcoming: { id: string; task_number: number; title: string; priority: Priority; deadline_at: string; deadline_time_set: boolean; status: TaskStatus; progress: number; is_overdue: boolean }[];
  notifications: { id: string; type: string; title: string; body: string; task_id: string | null; read_at: string | null; created_at: string }[];
  activity: ActivityItem[];
}
export interface TeamDashboard { totals: Counts; priority: AdminDashboard['priority']; trend: TrendPoint[]; members: Member[] }
export interface PersonTask { id: string; task_number: number; title: string; priority: Priority; deadline_at: string; deadline_time_set: boolean; status: TaskStatus; progress: number; assigned_at: string; completed_at: string | null; is_overdue: boolean; completed_late: boolean | null; creator_name: string; assignee_name?: string; assignment_id?: string; block_reason?: string | null }
export interface InspectEmployee extends Person { own: Counts; team: Counts }
export interface InspectDetail { employee: Person; own: Counts; team: Counts; members: (Person & { counts: Counts })[]; trend: TrendPoint[]; activity: ActivityItem[] }

export interface Range { from?: string; to?: string; employeeId?: string }

/** Date presets for the filter row. Values are ISO timestamps for the server. */
export function presetRange(p: string): { from?: string; to?: string } {
  const now = new Date();
  const start = (d: Date) => d.toISOString();
  switch (p) {
    case 'month': return { from: start(new Date(now.getFullYear(), now.getMonth(), 1)) };
    case '30d': return { from: start(new Date(Date.now() - 30 * 86_400_000)) };
    case '90d': return { from: start(new Date(Date.now() - 90 * 86_400_000)) };
    case 'year': return { from: start(new Date(now.getFullYear(), 0, 1)) };
    default: return {};
  }
}
const qs = (o: Record<string, string | undefined>) => new URLSearchParams(Object.entries(o).filter(([, v]) => v) as [string, string][]).toString();

export const useAdminDashboard = (r: Range) =>
  useQuery({ queryKey: ['dashboard', 'admin', r], queryFn: () => api<AdminDashboard>(`/dashboard/admin?${qs({ ...r })}`), placeholderData: keepPreviousData, refetchInterval: 60_000 });
export const useMyDashboard = () => useQuery({ queryKey: ['dashboard', 'me'], queryFn: () => api<MyDashboard>('/dashboard/me'), refetchInterval: 60_000 });
export const useTeamDashboard = (r: Range) =>
  useQuery({ queryKey: ['dashboard', 'team', r], queryFn: () => api<TeamDashboard>(`/dashboard/team?${qs({ ...r })}`), placeholderData: keepPreviousData });
export const usePersonOverview = (id: string, enabled = true) =>
  useQuery({ queryKey: ['dashboard', 'person', id], queryFn: () => api<{ counts: Counts; tasks: PersonTask[] }>(`/dashboard/person/${id}`), enabled });
export const useInspectList = () => useQuery({ queryKey: ['inspect', 'list'], queryFn: () => api<InspectEmployee[]>('/inspect/employees') });
export const useInspect = (id: string) => useQuery({ queryKey: ['inspect', id], queryFn: () => api<InspectDetail>(`/inspect/employees/${id}`), retry: false });
export const useInspectTasks = (id: string, p: { scope: 'own' | 'team'; memberId?: string; page: number }) =>
  useQuery({ queryKey: ['inspect', id, 'tasks', p], queryFn: () => getPaged<PersonTask>(`/inspect/employees/${id}/tasks`, { ...p, pageSize: 20 }), placeholderData: keepPreviousData });

export const pct = (v: number | null) => (v == null ? '—' : `${v}%`);
