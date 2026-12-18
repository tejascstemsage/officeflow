import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, post } from '@/lib/api';
import type { Fix } from '@/lib/location';

export interface Session {
  id: string; user_id: string; work_date: string; punch_in_at: string; punch_out_at: string | null; out_reason: 'MANUAL' | 'AUTO' | null;
  in_lat: number; in_lng: number; in_accuracy_m: number; radius_m: number; out_lat: number | null; out_lng: number | null;
  last_seen_at: string; last_lat: number; last_lng: number; last_accuracy_m: number; last_distance_m: number;
  outside: boolean; signal_lost: boolean; alerts: number; seconds: number;
  events?: { kind: 'EXIT' | 'RETURN' | 'SIGNAL_LOST' | 'SIGNAL_RESTORED'; at: string; lat: number | null; lng: number | null; distance_m: number | null; accuracy_m: number | null }[];
}
export interface MyAttendance { session: Session | null; todaySeconds: number }
export interface BoardRow {
  user_id: string; full_name: string; designation: string | null; employment_type: string; role: string;
  open_session: Session | null; first_in: string | null; today_seconds: number; today_alerts: number;
}
export interface ReportRow {
  user_id: string; full_name: string; employee_code: string; employment_type: string; work_date: string; sessions: number;
  first_in: string; last_out: string; still_in: boolean; seconds: number; alerts: number; auto_closed: boolean;
}
export interface PingResult { distance: number; radius: number; outside: boolean; accuracy: number }

export const useMyAttendance = () =>
  useQuery({ queryKey: ['attendance', 'me'], queryFn: () => api<MyAttendance>('/attendance/me'), refetchInterval: 60_000 });
export const useAttendanceBoard = (enabled = true) =>
  useQuery({ queryKey: ['attendance', 'today'], queryFn: () => api<BoardRow[]>('/attendance/today'), refetchInterval: 60_000, enabled });
export const useAttendanceReport = (from: string, to: string, userId?: string) =>
  useQuery({
    queryKey: ['attendance', 'report', from, to, userId ?? ''],
    queryFn: () => api<ReportRow[]>(`/attendance/report?from=${from}&to=${to}${userId ? `&userId=${userId}` : ''}`),
  });
export const useSessions = (userId?: string, date?: string) =>
  useQuery({ queryKey: ['attendance', 'sessions', userId, date], queryFn: () => api<Session[]>(`/attendance/sessions?userId=${userId}&date=${date}`), enabled: !!userId && !!date });

export const ping = (f: Fix) => post<PingResult>('/attendance/ping', { lat: f.lat, lng: f.lng, accuracy: f.accuracy });

export function useAttendanceMutations() {
  const qc = useQueryClient();
  const done = () => qc.invalidateQueries({ queryKey: ['attendance'] });
  return {
    punchIn: useMutation({ mutationFn: (f: Fix) => post<Session>('/attendance/punch-in', { lat: f.lat, lng: f.lng, accuracy: f.accuracy }), onSuccess: done }),
    punchOut: useMutation({ mutationFn: (f: Partial<Fix>) => post<Session>('/attendance/punch-out', f.lat != null ? { lat: f.lat, lng: f.lng, accuracy: f.accuracy } : {}), onSuccess: done }),
  };
}

export const hm = (seconds: number) => {
  const m = Math.max(0, Math.floor(seconds / 60));
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
};
export const mapUrl = (lat: number, lng: number) => `https://www.google.com/maps?q=${lat},${lng}`;
