import { lazy, Suspense } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Toaster, toast } from 'sonner';
import { ThemeProvider } from '@/hooks/useTheme';
import { Skeleton } from '@/components/ui/feedback';
import { AppShell } from '@/components/layout/AppShell';
import { AuthProvider, useAuth } from '@/features/auth/AuthProvider';
import { GuestOnly, RequireAuth } from '@/features/auth/RequireAuth';
import { NotificationBell } from '@/features/notifications/NotificationBell';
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
const PerformanceAnalyticsPage = lazy(() => import('@/features/analytics/PerformanceAnalyticsPage'));
const CalendarPage = lazy(() => import('@/features/analytics/CalendarPage'));
const AuditLogsPage = lazy(() => import('@/features/audit/AuditLogsPage'));
const TaskHistoryPage = lazy(() => import('@/features/tasks/pages').then((m) => ({ default: m.TaskHistoryPage })));

const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 60_000, retry: 1, refetchOnWindowFocus: false } },
});

const PageFallback = () => (
  <div className="space-y-4 p-6"><Skeleton className="h-8 w-48" /><div className="grid gap-4 sm:grid-cols-3"><Skeleton className="h-28" /><Skeleton className="h-28" /><Skeleton className="h-28" /></div></div>
);

function Shell() {
  const { user, logout } = useAuth();
  return <AppShell role={user!.role} userName={user!.full_name ?? user!.email} orgName={user!.organization_name} bell={<NotificationBell />} search={<GlobalSearch />} onLogout={() => logout().then(() => toast.success('Signed out'))} />;
}

const ADMIN = ['SUPER_ADMIN'] as const;
const LEADS = ['SUPER_ADMIN', 'EMPLOYEE'] as const;
const EMP = ['EMPLOYEE'] as const;
const WORKERS = ['EMPLOYEE', 'SUB_USER'] as const;

export default function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider>
        <QueryClientProvider client={queryClient}>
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
                        <Route path="tasks/new" element={<AssignTaskPage />} />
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
        </QueryClientProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}
