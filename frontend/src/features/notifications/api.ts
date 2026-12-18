import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, getPaged, post, type Paged } from '@/lib/api';

export interface Notification { id: string; type: string; title: string; body: string; task_id: string | null; task_number: number | null; task_available: boolean; read_at: string | null; created_at: string }
export interface Delivery {
  id: string; channel: 'EMAIL' | 'WHATSAPP'; recipient: string; status: 'QUEUED' | 'SENT' | 'FAILED' | 'SKIPPED'; attempts: number;
  last_error: string | null; skip_reason: string | null; provider_message_id: string | null; created_at: string; updated_at: string;
  next_attempt_at: string; title: string; type: string; recipient_name: string;
}
export interface Prefs {
  in_app: boolean; email: boolean; whatsapp: boolean; progress_updates: boolean; deadline_reminders: boolean;
  whatsapp_number: string | null; whatsapp_opt_in: boolean; org_email: boolean; org_whatsapp: boolean; deadline_reminder_hours: number;
  available: { email: boolean; whatsapp: boolean };
}
export interface OrgSettings {
  name: string; timezone: string; email_enabled: boolean; whatsapp_enabled: boolean; deadline_reminder_hours: number; max_upload_mb: number; attendance_radius_m: number;
  configured: { storage: boolean; email: boolean; whatsapp: boolean };
}

export const useUnreadCount = (enabled = true) =>
  useQuery({ queryKey: ['notifications', 'count'], queryFn: () => api<{ unread: number }>('/notifications/unread-count'), refetchInterval: 30_000, enabled });
export const useNotifications = (p: { filter: 'all' | 'unread'; page: number; pageSize?: number }, enabled = true) =>
  useQuery({
    queryKey: ['notifications', 'list', p],
    queryFn: () => getPaged<Notification>('/notifications', { ...p }) as Promise<Paged<Notification> & { meta: { unread: number } }>,
    placeholderData: keepPreviousData, enabled, refetchInterval: 30_000,
  });
export const useDeliveries = (p: { status?: string; channel?: string; page: number }) =>
  useQuery({
    queryKey: ['notifications', 'deliveries', p],
    queryFn: () => getPaged<Delivery>('/notifications/deliveries', { ...p }) as Promise<Paged<Delivery> & { meta: { last30Days: Record<string, number>; channels: OrgSettings['configured'] } }>,
    placeholderData: keepPreviousData,
  });
export const usePrefs = () => useQuery({ queryKey: ['settings', 'notifications'], queryFn: () => api<Prefs>('/settings/notifications') });
export const useOrgSettings = (enabled: boolean) => useQuery({ queryKey: ['settings', 'organization'], queryFn: () => api<OrgSettings>('/settings/organization'), enabled });

export function useNotificationMutations() {
  const qc = useQueryClient();
  const onSuccess = () => qc.invalidateQueries({ queryKey: ['notifications'] });
  return {
    read: useMutation({
      mutationFn: (id: string) => post(`/notifications/${id}/read`),
      onMutate: async (id) => {
        await qc.cancelQueries({ queryKey: ['notifications'] });
        const snap = qc.getQueriesData({ queryKey: ['notifications'] });
        const now = new Date().toISOString();
        let changed = false;
        qc.setQueriesData<Paged<Notification>>({ queryKey: ['notifications', 'list'] }, (d) => d && {
          ...d, data: d.data.map((n) => (n.id === id && !n.read_at ? ((changed = true), { ...n, read_at: now }) : n)),
        });
        if (changed) qc.setQueryData<{ unread: number }>(['notifications', 'count'], (c) => c && { unread: Math.max(0, c.unread - 1) });
        return { snap };
      },
      onError: (_e, _v, ctx) => ctx?.snap.forEach(([key, data]) => qc.setQueryData(key, data)),
      onSettled: onSuccess,
    }),
    readAll: useMutation({
      mutationFn: () => post<{ updated: number }>('/notifications/read-all'),
      onMutate: async () => {
        await qc.cancelQueries({ queryKey: ['notifications'] });
        const snap = qc.getQueriesData({ queryKey: ['notifications'] });
        const now = new Date().toISOString();
        qc.setQueriesData<Paged<Notification>>({ queryKey: ['notifications', 'list'] }, (d) => d && { ...d, data: d.data.map((n) => ({ ...n, read_at: n.read_at ?? now })) });
        qc.setQueryData<{ unread: number }>(['notifications', 'count'], (c) => c && { unread: 0 });
        return { snap };
      },
      onError: (_e, _v, ctx) => ctx?.snap.forEach(([key, data]) => qc.setQueryData(key, data)),
      onSettled: onSuccess,
    }),
    retry: useMutation({ mutationFn: (id: string) => post(`/notifications/deliveries/${id}/retry`), onSuccess }),
    savePrefs: useMutation({
      mutationFn: (v: Partial<{ inApp: boolean; email: boolean; whatsapp: boolean; progressUpdates: boolean; deadlineReminders: boolean }>) =>
        api('/settings/notifications', { method: 'PUT', body: JSON.stringify(v) }),
      onSuccess: () => qc.invalidateQueries({ queryKey: ['settings', 'notifications'] }),
    }),
    saveOrg: useMutation({
      mutationFn: (v: Partial<{ name: string; emailEnabled: boolean; whatsappEnabled: boolean; deadlineReminderHours: number; maxUploadMb: number; attendanceRadiusM: number }>) =>
        api('/settings/organization', { method: 'PUT', body: JSON.stringify(v) }),
      onSuccess: () => qc.invalidateQueries({ queryKey: ['settings'] }),
    }),
  };
}
