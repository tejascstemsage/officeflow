import {
  BarChart3, Bell, MessageSquare, Fingerprint, CalendarDays, ClipboardList, Eye, LayoutDashboard, ListChecks, PlusSquare, ScrollText, Settings, User, Users, History,
  type LucideIcon,
} from 'lucide-react';

export type Role = 'SUPER_ADMIN' | 'EMPLOYEE' | 'SUB_USER';
export interface NavItem { label: string; to: string; icon: LucideIcon }

/** Sidebar per role (spec §21). The backend enforces access independently; this only controls what is shown. */
export const navByRole: Record<Role, NavItem[]> = {
  SUPER_ADMIN: [
    { label: 'Overview', to: '/', icon: LayoutDashboard },
    { label: 'Employees', to: '/employees', icon: Users },
    { label: 'Assign Tasks', to: '/tasks/new', icon: PlusSquare },
    { label: 'My Tasks', to: '/my-tasks', icon: ClipboardList },
    { label: 'All Tasks', to: '/tasks', icon: ListChecks },
    { label: 'Team Inspection', to: '/inspection', icon: Eye },
    { label: 'Performance Analytics', to: '/analytics', icon: BarChart3 },
    { label: 'Task Calendar', to: '/calendar', icon: CalendarDays },
    { label: 'Attendance', to: '/attendance', icon: Fingerprint },
    { label: 'Messages', to: '/messages', icon: MessageSquare },
    { label: 'Notifications', to: '/notifications', icon: Bell },
    { label: 'Audit Logs', to: '/audit-logs', icon: ScrollText },
    { label: 'Settings', to: '/settings', icon: Settings },
  ],
  EMPLOYEE: [
    { label: 'My Dashboard', to: '/', icon: LayoutDashboard },
    { label: 'My Tasks', to: '/my-tasks', icon: ClipboardList },
    { label: 'My Team', to: '/team', icon: Users },
    { label: 'Assign Task', to: '/tasks/new', icon: PlusSquare },
    { label: 'Team Performance', to: '/team/performance', icon: BarChart3 },
    { label: 'Task Calendar', to: '/calendar', icon: CalendarDays },
    { label: 'Attendance', to: '/attendance', icon: Fingerprint },
    { label: 'Messages', to: '/messages', icon: MessageSquare },
    { label: 'Notifications', to: '/notifications', icon: Bell },
    { label: 'My Profile', to: '/profile', icon: User },
    { label: 'Settings', to: '/settings', icon: Settings },
  ],
  SUB_USER: [
    { label: 'My Dashboard', to: '/', icon: LayoutDashboard },
    { label: 'My Tasks', to: '/my-tasks', icon: ClipboardList },
    { label: 'Task History', to: '/history', icon: History },
    { label: 'Attendance', to: '/attendance', icon: Fingerprint },
    { label: 'Messages', to: '/messages', icon: MessageSquare },
    { label: 'Notifications', to: '/notifications', icon: Bell },
    { label: 'My Profile', to: '/profile', icon: User },
    { label: 'Settings', to: '/settings', icon: Settings },
  ],
};
