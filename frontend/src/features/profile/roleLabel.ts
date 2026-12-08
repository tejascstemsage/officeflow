import type { Role } from '@/components/layout/nav';
export const roleLabel = (r: Role) => ({ SUPER_ADMIN: 'Super Admin', EMPLOYEE: 'Employee', SUB_USER: 'Team Member' })[r];
