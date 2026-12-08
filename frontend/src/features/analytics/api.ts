import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import type { Priority, TaskStatus } from '@/features/tasks/api';
import type { TrendPoint } from '@/features/dashboard/api';

export interface MonthMetrics {
  workload: number; assigned: number; carried: number; completed: number; on_time: number; late: number;
  open: number; pending: number; in_progress: number; blocked: number; overdue: number;
  avg_completion_hours: number | null; completion_rate: number | null; on_time_rate: number | null;
}
export interface PersonMonth extends MonthMetrics {
  id: string; full_name: string; employee_code: string; designation: string; role: 'EMPLOYEE' | 'SUB_USER';
  manager_id: string | null; manager_name: string | null; status: string; deleted: boolean;
}
export interface Monthly {
  period: { start: string; end: string; cutoff: string; current: boolean; label: string; year: number; month: number };
  totals: MonthMetrics; people: PersonMonth[]; teams: (MonthMetrics & { id: string; full_name: string; members: number })[];
  ranking: { rank: number; id: string; full_name: string; role: string; workload: number; completed: number; completion_rate: number | null; on_time_rate: number | null }[];
  minWorkloadForRanking: number; trend: TrendPoint[];
}
export interface CalEvent {
  id: string; task_number: number; title: string; priority: Priority; start_at: string; start_time_set: boolean; deadline_at: string;
  deadline_time_set: boolean; status: TaskStatus; is_overdue: boolean; completed_at: string | null; assignees: string | null;
}

export const qs = (o: Record<string, string | number | undefined>) => new URLSearchParams(Object.entries(o).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => [k, String(v)])).toString();
export const useMonthly = (p: { year: number; month: number; role?: string; userId?: string }) =>
  useQuery({ queryKey: ['analytics', 'monthly', p], queryFn: () => api<Monthly>(`/analytics/monthly?${qs(p)}`), placeholderData: keepPreviousData });
export const useCalendar = (p: { from: string; to: string; assigneeId?: string; priority?: string }) =>
  useQuery({ queryKey: ['calendar', p], queryFn: () => api<CalEvent[]>(`/calendar?${qs(p)}`), placeholderData: keepPreviousData });
export const useCalendarPeople = () => useQuery({ queryKey: ['calendar', 'people'], queryFn: () => api<{ id: string; full_name: string; role: string }[]>('/calendar/people'), staleTime: 300_000 });

export const fmtHours = (h: number | null) => (h == null ? '—' : h < 48 ? `${h} h` : `${Math.round((h / 24) * 10) / 10} days`);
export const pct = (v: number | null) => (v == null ? '—' : `${v}%`);
