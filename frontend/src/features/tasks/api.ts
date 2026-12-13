import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, del, getPaged, patch, post, type Paged } from '@/lib/api';

export type Priority = 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';
export type TaskStatus = 'PENDING' | 'IN_PROGRESS' | 'BLOCKED' | 'COMPLETED';
export type Ack = 'UNREAD' | 'READ' | 'ACCEPTED';

export interface Assignment {
  id: string; assignee_id: string; name: string; employee_code: string; role: string; manager_id: string | null;
  status: TaskStatus; ack: Ack; progress: number; block_reason: string | null; read_at: string | null; accepted_at: string | null;
  started_at: string | null; completed_at: string | null; assigned_at: string; is_overdue: boolean; completed_late: boolean | null;
}
export interface Task {
  id: string; task_number: number; title: string; description: string; instructions: string | null; category: string | null;
  task_type: string | null; priority: Priority; estimated_minutes: number | null; start_at: string; start_time_set: boolean;
  deadline_at: string; deadline_time_set: boolean; created_by: string; creator_name: string; creator_role: string;
  created_at: string; updated_at: string; status: TaskStatus; progress: number; is_overdue: boolean; attachment_count: number;
  assignments: Assignment[];
}
export interface Attachment { id: string; kind: 'FILE' | 'DRIVE_LINK'; file_name: string | null; mime_type: string | null; size_bytes: number | null; url: string | null; created_at: string; uploaded_by_name: string }
export interface Activity { id: number; event: string; from_value: unknown; to_value: unknown; created_at: string; actor_name: string | null; assignee_name: string | null }
export interface TaskDetail extends Task { attachments: Attachment[]; activity: Activity[]; my_assignment_id: string | null; can_manage: boolean }
export interface MyTask {
  id: string; task_number: number; title: string; priority: Priority; category: string | null; start_at: string; deadline_at: string;
  deadline_time_set: boolean; creator_name: string; assignment_id: string; status: TaskStatus; ack: Ack; progress: number;
  block_reason: string | null; assigned_at: string; completed_at: string | null; is_overdue: boolean; completed_late: boolean | null; attachment_count: number;
}
export interface MyCounts { active: number; overdue: number; completed: number; unread: number }
export interface Options { assignees: { id: string; full_name: string; employee_code: string; designation: string; role?: string; is_self?: boolean }[]; categories: string[]; taskTypes: string[] }

export interface TaskInput {
  title: string; description: string; instructions: string | null; category: string | null; taskType: string | null; priority: Priority;
  estimatedMinutes: number | null; startAt: string; startTimeSet: boolean; deadlineAt: string; deadlineTimeSet: boolean;
}
export interface TaskListParams { view?: 'all' | 'managed'; search?: string; status?: string; priority?: string; overdue?: string; sort?: string; assigneeId?: string; createdFrom?: string; createdTo?: string; page: number; pageSize: number }

export const ref = (n: number) => `OF-${n}`;
export const priorityLabel: Record<Priority, string> = { LOW: 'Low', MEDIUM: 'Medium', HIGH: 'High', URGENT: 'Urgent' };
export const priorityTone = { LOW: 'neutral', MEDIUM: 'primary', HIGH: 'warning', URGENT: 'danger' } as const;
export const statusLabel: Record<TaskStatus, string> = { PENDING: 'Pending', IN_PROGRESS: 'In progress', BLOCKED: 'Blocked', COMPLETED: 'Completed' };
export const statusTone = { PENDING: 'neutral', IN_PROGRESS: 'primary', BLOCKED: 'danger', COMPLETED: 'success' } as const;

const k = { all: ['tasks'] as const };

export const useTaskOptions = () => useQuery({ queryKey: ['tasks', 'options'], queryFn: () => api<Options>('/tasks/options'), staleTime: 60_000 });
export const useTasks = (p: TaskListParams) => useQuery({ queryKey: ['tasks', 'list', p], queryFn: () => getPaged<Task>('/tasks', { ...p }), placeholderData: keepPreviousData });
export const useMyTasks = (p: { bucket: string; search?: string; priority?: string; page: number; pageSize: number }) =>
  useQuery({ queryKey: ['tasks', 'mine', p], queryFn: () => getPaged<MyTask>('/tasks/mine', { ...p }) as Promise<Paged<MyTask> & { meta: { counts: MyCounts } }>, placeholderData: keepPreviousData, refetchInterval: 60_000 });
export const useTask = (id: string) => useQuery({ queryKey: ['tasks', 'one', id], queryFn: () => api<TaskDetail>(`/tasks/${id}`), retry: false });

/** The state an assignment will have after an action — mirrors the server's rules for instant feedback. */
function optimistic(a: { status: TaskStatus; ack: Ack; progress: number }, action: string, body?: { progress?: number; reason?: string }) {
  switch (action) {
    case 'read': return { ack: a.ack === 'UNREAD' ? 'READ' as Ack : a.ack };
    case 'accept': return { ack: 'ACCEPTED' as Ack };
    case 'start': return { ack: 'ACCEPTED' as Ack, status: 'IN_PROGRESS' as TaskStatus };
    case 'progress': return { progress: body?.progress ?? a.progress, status: a.status === 'PENDING' ? 'IN_PROGRESS' as TaskStatus : a.status };
    case 'block': return { status: 'BLOCKED' as TaskStatus, block_reason: body?.reason ?? null };
    case 'unblock': return { status: 'IN_PROGRESS' as TaskStatus, block_reason: null };
    case 'complete': return { status: 'COMPLETED' as TaskStatus, progress: 100 };
    default: return {};
  }
}

export function useTaskMutations() {
  const qc = useQueryClient();
  // Task changes affect lists, the calendar, dashboards and the bell — refresh them all.
  const onSuccess = () => Promise.all([k.all, ['calendar'], ['dashboard'], ['notifications'], ['inspect'], ['analytics']].map((queryKey) => qc.invalidateQueries({ queryKey })));
  return {
    create: useMutation({ mutationFn: (v: TaskInput & { assigneeIds: string[]; driveLinks: string[] }) => post<Task>('/tasks', v), onSuccess }),
    update: useMutation({ mutationFn: ({ id, ...v }: Partial<TaskInput> & { id: string }) => patch<Task>(`/tasks/${id}`, v), onSuccess }),
    reassign: useMutation({ mutationFn: ({ id, ...v }: { id: string; fromAssigneeId: string; toAssigneeId: string }) => post<Task>(`/tasks/${id}/reassign`, v), onSuccess }),
    remove: useMutation({
      mutationFn: (id: string) => del(`/tasks/${id}`),
      onMutate: async (id) => {
        await qc.cancelQueries({ queryKey: k.all });
        const snap = qc.getQueriesData({ queryKey: k.all });
        qc.setQueriesData<Paged<Task | MyTask>>({ queryKey: ['tasks', 'list'] }, (d) => d && { ...d, data: d.data.filter((t) => t.id !== id) });
        qc.setQueriesData<Paged<Task | MyTask>>({ queryKey: ['tasks', 'mine'] }, (d) => d && { ...d, data: d.data.filter((t) => t.id !== id) });
        return { snap };
      },
      onError: (_e, _v, ctx) => ctx?.snap.forEach(([key, data]) => qc.setQueryData(key, data)),
      onSettled: onSuccess,
    }),
    upload: useMutation({
      mutationFn: ({ id, files }: { id: string; files: File[] }) => {
        const fd = new FormData();
        files.forEach((f) => fd.append('files', f));
        return api<{ uploaded: number }>(`/tasks/${id}/attachments`, { method: 'POST', body: fd });
      },
      onSuccess,
    }),
    addLink: useMutation({ mutationFn: ({ id, url }: { id: string; url: string }) => post(`/tasks/${id}/links`, { url }), onSuccess }),
    removeAttachment: useMutation({ mutationFn: ({ id, attachmentId }: { id: string; attachmentId: string }) => del(`/tasks/${id}/attachments/${attachmentId}`), onSuccess }),
    act: useMutation({
      mutationFn: ({ assignmentId, action, body }: { assignmentId: string; action: 'read' | 'accept' | 'start' | 'progress' | 'block' | 'unblock' | 'complete'; body?: object }) =>
        post(`/assignments/${assignmentId}/${action}`, body ?? {}),
      // Show the change immediately; the server's answer then replaces it (or it's rolled back on error).
      onMutate: async ({ assignmentId, action, body }) => {
        await qc.cancelQueries({ queryKey: k.all });
        const snap = qc.getQueriesData({ queryKey: k.all });
        const apply = <T extends { status: TaskStatus; ack: Ack; progress: number; block_reason: string | null }>(a: T): T =>
          ({ ...a, ...optimistic(a, action, body as { progress?: number; reason?: string } | undefined) });
        qc.setQueriesData<Paged<MyTask>>({ queryKey: ['tasks', 'mine'] }, (d) =>
          d && { ...d, data: d.data.map((t) => (t.assignment_id === assignmentId ? apply(t) : t)) });
        qc.setQueriesData<TaskDetail>({ queryKey: ['tasks', 'one'] }, (d) =>
          d && d.assignments?.some((a) => a.id === assignmentId) ? { ...d, assignments: d.assignments.map((a) => (a.id === assignmentId ? apply(a) : a)) } : d);
        return { snap };
      },
      onError: (_e, _v, ctx) => ctx?.snap.forEach(([key, data]) => qc.setQueryData(key, data)),
      onSettled: onSuccess,
    }),
  };
}

export const attachmentUrl = (taskId: string, attachmentId: string, download = false) =>
  api<{ url: string }>(`/tasks/${taskId}/attachments/${attachmentId}/url${download ? '?download=1' : ''}`).then((r) => r.url);

/** Client-side mirror of the server rules, so problems show before uploading. */
export const ALLOWED_EXT = ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'csv', 'png', 'jpg', 'jpeg', 'gif', 'webp'];
export const MAX_FILE_MB = 10;
export const isDriveUrl = (u: string) => {
  try { const x = new URL(u.trim()); return x.protocol === 'https:' && ['drive.google.com', 'docs.google.com'].includes(x.hostname); } catch { return false; }
};
