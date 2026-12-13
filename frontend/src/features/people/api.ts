import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, del, getPaged, patch, post } from '@/lib/api';
import type { Role } from '@/components/layout/nav';

export type Status = 'INVITED' | 'ACTIVE' | 'DEACTIVATED';
export type EmploymentType = 'FULL_TIME' | 'PART_TIME' | 'CONTRACT' | 'INTERN' | 'CONSULTANT';

export interface Person {
  id: string;
  email: string;
  role: Exclude<Role, 'SUPER_ADMIN'>;
  status: Status;
  manager_id: string | null;
  manager_name: string | null;
  last_login_at: string | null;
  created_at: string;
  employee_code: string;
  full_name: string;
  designation: string;
  whatsapp_number: string | null;
  whatsapp_opt_in: boolean;
  phone: string | null;
  address: string | null;
  emergency_contact: string | null;
  employment_type: EmploymentType;
  joining_date: string;
  notes: string | null;
  has_avatar: boolean;
  team_size: number;
}
export interface PersonDetail extends Person { can_manage: boolean; team?: Person[] }
export interface ManagerOption { id: string; full_name: string; employee_code: string; designation: string; status: Status }

export interface PersonInput {
  fullName: string; employeeCode: string; designation: string; email: string;
  whatsappNumber: string; whatsappOptIn: boolean; joiningDate: string; employmentType: EmploymentType;
  phone?: string | null; address?: string | null; emergencyContact?: string | null; notes?: string | null;
  role?: 'EMPLOYEE' | 'SUB_USER'; managerId?: string;
}

export interface ListParams { search?: string; role?: string; status?: string; managerId?: string; page: number; pageSize: number; sort?: string }

export const statusLabel: Record<Status, string> = { INVITED: 'Invited', ACTIVE: 'Active', DEACTIVATED: 'Deactivated' };
export const statusTone = { INVITED: 'warning', ACTIVE: 'success', DEACTIVATED: 'neutral' } as const;
export const employmentLabel: Record<EmploymentType, string> = { FULL_TIME: 'Full-time', PART_TIME: 'Part-time', CONTRACT: 'Contract', INTERN: 'Intern', CONSULTANT: 'Consultant' };
/** Interns and consultants can be converted to employees. */
export const convertible = (t: EmploymentType) => t === 'INTERN' || t === 'CONSULTANT';

const keys = { all: ['people'] as const, list: (p: ListParams) => ['people', 'list', p] as const, one: (id: string) => ['people', 'one', id] as const };

export const usePeople = (p: ListParams) =>
  useQuery({ queryKey: keys.list(p), queryFn: () => getPaged<Person>('/users', { ...p }), placeholderData: keepPreviousData });
export const usePerson = (id: string) => useQuery({ queryKey: keys.one(id), queryFn: () => api<PersonDetail>(`/users/${id}`), retry: false });
export const useManagerOptions = (enabled: boolean) =>
  useQuery({ queryKey: ['people', 'managers'], queryFn: () => api<ManagerOption[]>('/users/options/managers'), enabled, staleTime: 60_000 });

function useInvalidate() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: keys.all });
}

export interface InviteResult { emailSent: boolean; inviteUrl?: string; resetUrl?: string }

export function usePersonMutations() {
  const invalidate = useInvalidate();
  const opts = { onSuccess: invalidate };
  return {
    create: useMutation({ mutationFn: (v: PersonInput) => post<{ user: Person } & InviteResult>('/users', v), ...opts }),
    update: useMutation({ mutationFn: ({ id, ...v }: Partial<PersonInput> & { id: string }) => patch<Person>(`/users/${id}`, v), ...opts }),
    deactivate: useMutation({ mutationFn: (id: string) => post<Person>(`/users/${id}/deactivate`), ...opts }),
    activate: useMutation({ mutationFn: (id: string) => post<Person>(`/users/${id}/activate`), ...opts }),
    remove: useMutation({ mutationFn: (id: string) => del(`/users/${id}`), ...opts }),
    convert: useMutation({
      mutationFn: ({ id, ...v }: { id: string; employmentType: 'FULL_TIME' | 'PART_TIME' | 'CONTRACT'; designation?: string; makeEmployee: boolean }) => post<Person>(`/users/${id}/convert`, v),
      ...opts,
    }),
    resendInvite: useMutation({ mutationFn: (id: string) => post<InviteResult>(`/users/${id}/resend-invite`) }),
    sendReset: useMutation({ mutationFn: (id: string) => post<InviteResult>(`/users/${id}/send-password-reset`) }),
  };
}

