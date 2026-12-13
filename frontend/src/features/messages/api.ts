import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, del, post } from '@/lib/api';

/** Direct messages. Never emailed; updates arrive live through the realtime stream (topic "messages"). */
export interface Contact { id: string; full_name: string; designation: string | null; role: 'SUPER_ADMIN' | 'EMPLOYEE' | 'SUB_USER'; has_avatar?: boolean; status?: string }
export interface ConversationRow extends Omit<Contact, 'id'> {
  id: string; user_id: string; last_message_at: string; last_body: string; last_from_me: boolean; unread: number;
}
export interface Message { id: string; sender_id: string; body: string; created_at: string }
export interface Thread { user: Contact; messages: Message[]; hasMore: boolean; otherReadAt: string | null }

export const roleLabel = (r: Contact['role']) => (r === 'SUPER_ADMIN' ? 'Admin' : r === 'EMPLOYEE' ? 'Employee' : 'Team member');

export const useMessageUnread = () =>
  useQuery({ queryKey: ['messages', 'count'], queryFn: () => api<{ unread: number }>('/messages/unread-count'), refetchInterval: 60_000 });
export const useConversations = () =>
  useQuery({ queryKey: ['messages', 'conversations'], queryFn: () => api<ConversationRow[]>('/messages/conversations'), refetchInterval: 60_000 });
export const useContacts = (enabled: boolean) =>
  useQuery({ queryKey: ['messages', 'contacts'], queryFn: () => api<Contact[]>('/messages/contacts'), enabled, staleTime: 5 * 60_000 });
export const useThread = (userId?: string) =>
  useQuery({
    queryKey: ['messages', 'thread', userId],
    queryFn: () => api<Thread>(`/messages/with/${userId}`),
    enabled: !!userId,
    refetchInterval: 30_000, // safety net; live updates normally arrive within a second
  });
export const fetchOlder = (userId: string, before: string) =>
  api<Thread>(`/messages/with/${userId}?before=${encodeURIComponent(before)}`);

export function useMessageMutations() {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: ['messages'] });
  return {
    send: useMutation({
      mutationFn: ({ to, body }: { to: string; body: string; tempId: string }) => post<Message>(`/messages/with/${to}`, { body }),
      onSuccess: (msg, { to }) => {
        // Put the real message in place right away (the live refresh follows).
        qc.setQueryData<Thread>(['messages', 'thread', to], (t) => t && (t.messages.some((m) => m.id === msg.id) ? t : { ...t, messages: [...t.messages, msg] }));
        void refresh();
      },
    }),
    read: useMutation({
      mutationFn: (userId: string) => post(`/messages/with/${userId}/read`),
      onMutate: (userId) => {
        const was = qc.getQueryData<ConversationRow[]>(['messages', 'conversations'])?.find((c) => c.user_id === userId)?.unread ?? 0;
        qc.setQueryData<ConversationRow[]>(['messages', 'conversations'], (l) => l?.map((c) => (c.user_id === userId ? { ...c, unread: 0 } : c)));
        qc.setQueryData<{ unread: number }>(['messages', 'count'], (c) => c && { unread: Math.max(0, c.unread - was) });
      },
      onSettled: () => qc.invalidateQueries({ queryKey: ['messages', 'count'] }),
    }),
    remove: useMutation({
      mutationFn: ({ id }: { id: string; userId: string }) => del(`/messages/${id}`),
      onMutate: ({ id, userId }) => {
        qc.setQueryData<Thread>(['messages', 'thread', userId], (t) => t && { ...t, messages: t.messages.filter((m) => m.id !== id) });
      },
      onSettled: refresh,
    }),
  };
}
