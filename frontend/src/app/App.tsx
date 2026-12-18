import { lazy, Suspense } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { QueryClient } from '@tanstack/react-query';
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client';
import { createSyncStoragePersister } from '@tanstack/query-sync-storage-persister';
import { clearPersistedData } from '@/features/auth/AuthProvider';
import { useRealtime } from '@/lib/realtime';
import { Toaster, toast } from 'sonner';
import { ThemeProvider } from '@/hooks/useTheme';
import { Skeleton } from '@/components/ui/feedback';
import { AppShell } from '@/components/layout/AppShell';
import { AuthProvider, useAuth } from '@/features/auth/AuthProvider';
import { GuestOnly, RequireAuth } from '@/features/auth/RequireAuth';
import { NotificationBell } from '@/features/notifications/NotificationBell';
import { MessagesButton } from '@/features/messages/MessagesButton';
import { PunchButton } from '@/features/attendance/PunchButton';
import { AttendanceProvider } from '@/features/attendance/tracking';
import { GlobalSearch } from '@/features/analytics/GlobalSearch';
import { ErrorBoundary } from './ErrorBoundary';
import { NotFoundPage, UnauthorizedPage } from './StatusPages';

const LoginPage = lazy(() => import('@/features/auth/LoginPage'));
const ActivatePage = lazy(() => import('@/features/auth/ActivatePage'));
const ForgotPasswordPage = lazy(() => import('@/features/auth/ForgotPasswordPage'));
const ResetPasswordPage = lazy(() => import('@/features/auth/ResetPasswordPage'));
const DashboardPage = lazy(() => import('@/features/dashboard/DashboardPage'));
const ProfilePage = lazy(() => import('@/features/profile/ProfilePage'));
const SettingsPage = lazy(() => import('@/features/profile/SettingsPage'));
const EmployeesPage = lazy(() => import('@/features/people/EmployeesPage'));
const MyTeamPage = lazy(() => import('@/features/people/MyTeamPage'));
const PersonDetailPage = lazy(() => import('@/features/people/PersonDetailPage'));
const AssignTaskPage = lazy(() => import('@/features/tasks/AssignTaskPage'));
const TaskDetailPage = lazy(() => import('@/features/tasks/TaskDetailPage'));
const AllTasksPage = lazy(() => import('@/features/tasks/pages').then((m) => ({ default: m.AllTasksPage })));
const MyTasksPage = lazy(() => import('@/features/tasks/pages').then((m) => ({ default: m.MyTasksPage })));
const TeamPerformancePage = lazy(() => import('@/features/dashboard/TeamPerformancePage'));
const TeamInspectionPage = lazy(() => import('@/features/inspection/TeamInspectionPage'));
const InspectEmployeePage = lazy(() => import('@/features/inspection/InspectEmployeePage'));
const NotificationsPage = lazy(() => import('@/features/notifications/NotificationsPage'));
const MessagesPage = lazy(() => import('@/features/messages/MessagesPage'));
const AttendancePage = lazy(() => import('@/features/attendance/AttendancePage'));
const PerformanceAnalyticsPage = lazy(() => import('@/features/analytics/PerformanceAnalyticsPage'));
const CalendarPage = lazy(() => import('@/features/analytics/CalendarPage'));
const AuditLogsPage = lazy(() => import('@/features/audit/AuditLogsPage'));
const TaskHistoryPage = lazy(() => import('@/features/tasks/pages').then((m) => ({ default: m.TaskHistoryPage })));

const queryClient = new QueryClient({
  // gcTime must outlive the saved copy so restored data isn't thrown away straight after loading.
  defaultOptions: { queries: { staleTime: 60_000, gcTime: 24 * 3600_000, retry: 1, refetchOnWindowFocus: false } },
});

/** Pages show the last data they had instantly (from this browser), then refresh it in the background. Cleared on sign-out. */
const persister = createSyncStoragePersister({ storage: typeof window === 'undefined' ? undefined : window.localStorage, key: 'of-cache', throttleTime: 1000 });
clearPersistedData.add(() => { try { localStorage.removeItem('of-cache'); } catch { /* ignore */ } });
const persistOptions = {
  persister, maxAge: 24 * 3600_000, buster: 'v1',
  dehydrateOptions: { shouldDehydrateQuery: (q: { state: { status: string }; queryKey: readonly unknown[] }) => q.state.status === 'success' && q.queryKey[0] !== 'search' },
};

/** Download every page's code while the browser is idle, so moving between pages never waits on the network. */
const preloadPages = () => [
  () => import('@/features/dashboard/DashboardPage'), () => import('@/features/tasks/pages'), () => import('@/features/tasks/TaskDetailPage'),
  () => import('@/features/tasks/AssignTaskPage'), () => import('@/features/analytics/CalendarPage'), () => import('@/features/notifications/NotificationsPage'), () => import('@/features/messages/MessagesPage'), () => import('@/features/attendance/AttendancePage'),
  () => import('@/features/people/EmployeesPage'), () => import('@/features/people/MyTeamPage'), () => import('@/features/people/PersonDetailPage'),
  () => import('@/features/analytics/PerformanceAnalyticsPage'), () => import('@/features/inspection/TeamInspectionPage'),
  () => import('@/features/inspection/InspectEmployeePage'), () => import('@/features/dashboard/TeamPerformancePage'),
  () => import('@/features/profile/ProfilePage'), () => import('@/features/profile/SettingsPage'), () => import('@/features/audit/AuditLogsPage'),
].forEach((load) => load().catch(() => undefined));
if (typeof window !== 'undefined') {
  const idle = (window as Window & { requestIdleCallback?: (cb: () => void) => void }).requestIdleCallback;
  window.addEventListener('load', () => (idle ? idle(preloadPages) : setTimeout(preloadPages, 1500)));
}

const PageFallback = () => (
  <div className="space-y-4 p-6"><Skeleton className="h-8 w-48" /><div className="grid gap-4 sm:grid-cols-3"><Skeleton className="h-28" /><Skeleton className="h-28" /><Skeleton className="h-28" /></div></div>
);

function Shell() {
  const { user, logout } = useAuth();
  useRealtime(!!user);
  return <AttendanceProvider enabled={!!user}><AppShell role={user!.role} userName={user!.full_name ?? user!.email} orgName={user!.organization_name} bell={<><PunchButton /><MessagesButton /><NotificationBell /></>} search={<GlobalSearch />} onLogout={() => logout().then(() => toast.success('Signed out'))} /></AttendanceProvider>;
}

const ADMIN = ['SUPER_ADMIN'] as const;
const LEADS = ['SUPER_ADMIN', 'EMPLOYEE'] as const;
const EMP = ['EMPLOYEE'] as const;
const WORKERS = ['SUPER_ADMIN', 'EMPLOYEE', 'SUB_USER'] as const; // admins can receive tasks from employees

export default function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider>
        <PersistQueryClientProvider client={queryClient} persistOptions={persistOptions}>
          <BrowserRouter>
            <AuthProvider>
              <Suspense fallback={<PageFallback />}>
                <Routes>
                  <Route element={<GuestOnly />}>
                    <Route path="/login" element={<LoginPage />} />
                    <Route path="/forgot-password" element={<ForgotPasswordPage />} />
                  </Route>
                  <Route path="/activate" element={<ActivatePage />} />
                  <Route path="/reset-password" element={<ResetPasswordPage />} />

                  <Route element={<RequireAuth />}>
                    <Route element={<Shell />}>
                      <Route index element={<DashboardPage />} />
                      <Route path="profile" element={<ProfilePage />} />
                      <Route path="settings" element={<SettingsPage />} />
                      <Route path="notifications" element={<NotificationsPage />} />
                      <Route path="attendance" element={<AttendancePage />} />
                      <Route path="messages" element={<MessagesPage />} />
                      <Route path="messages/:userId" element={<MessagesPage />} />
                      <Route path="tasks/:id" element={<TaskDetailPage />} />

                      <Route element={<RequireAuth roles={[...ADMIN]} />}>
                        <Route path="employees" element={<EmployeesPage />} />
                        <Route path="employees/:id" element={<PersonDetailPage scope="admin" backTo="/employees" backLabel="All employees" />} />
                        <Route path="tasks" element={<AllTasksPage />} />
                        <Route path="inspection" element={<TeamInspectionPage />} />
                        <Route path="inspection/task/:id" element={<TaskDetailPage inspect />} />
                        <Route path="inspection/:id" element={<InspectEmployeePage />} />
                        <Route path="audit-logs" element={<AuditLogsPage />} />
                      </Route>
                      <Route element={<RequireAuth roles={[...LEADS]} />}>
                        <Route path="calendar" element={<CalendarPage />} />
                        <Route path="analytics" element={<PerformanceAnalyticsPage />} />
                      </Route>
                      <Route element={<RequireAuth roles={[...EMP]} />}>
                        <Route path="team" element={<MyTeamPage />} />
                        <Route path="team/:id" element={<PersonDetailPage scope="employee" backTo="/team" backLabel="My team" />} />
                        <Route path="team/performance" element={<TeamPerformancePage />} />
                      </Route>
                      <Route element={<RequireAuth roles={[...WORKERS]} />}>
                        <Route path="my-tasks" element={<MyTasksPage />} />
                        <Route path="tasks/new" element={<AssignTaskPage />} /> {/* team members: personal tasks only */}
                        <Route path="history" element={<TaskHistoryPage />} />
                      </Route>
                      <Route path="unauthorized" element={<UnauthorizedPage />} />
                    </Route>
                  </Route>
                  <Route path="*" element={<NotFoundPage />} />
                </Routes>
              </Suspense>
            </AuthProvider>
          </BrowserRouter>
          <Toaster richColors position="top-right" closeButton />
        </PersistQueryClientProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}
