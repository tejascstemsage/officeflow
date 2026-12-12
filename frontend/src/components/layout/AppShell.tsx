import { useState } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import { ChevronsLeft, LogOut, Menu, Moon, Sun, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { branding } from '@/lib/branding';
import { useTheme } from '@/hooks/useTheme';
import { cn } from '@/lib/utils';
import { navByRole, type Role } from './nav';

export function AppShell({ role, userName, orgName, onLogout, bell, search }: { role: Role; userName?: string | null; orgName?: string; onLogout?: () => void; bell?: React.ReactNode; search?: React.ReactNode }) {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const { theme, isDark, setTheme } = useTheme();
  const items = navByRole[role];

  const nav = (
    <nav className="flex flex-col gap-0.5 p-2" aria-label="Main">
      {items.map(({ label, to, icon: Icon }) => (
        <NavLink
          key={to}
          to={to}
          end={to === '/'}
          onClick={() => setMobileOpen(false)}
          title={collapsed ? label : undefined}
          className={({ isActive }) =>
            cn(
              'flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground',
              isActive && 'bg-accent text-accent-foreground hover:bg-accent',
              collapsed && 'justify-center px-0',
            )
          }
        >
          <Icon className="size-4 shrink-0" />
          {!collapsed && <span className="truncate">{label}</span>}
        </NavLink>
      ))}
    </nav>
  );

  const brand = (
    <div className="flex h-14 items-center gap-2 border-b px-4">
      <img src={branding.logoUrl} alt="" className="size-7" />
      {!collapsed && <span className="font-semibold tracking-tight">{branding.appName}</span>}
    </div>
  );

  return (
    <div className="flex min-h-screen">
      <aside className={cn('sticky top-0 hidden h-screen flex-col border-r bg-card transition-[width] duration-200 md:flex', collapsed ? 'w-16' : 'w-60')}>
        {brand}
        <div className="flex-1 overflow-y-auto">{nav}</div>
        <button
          onClick={() => setCollapsed((c) => !c)}
          className="m-2 flex items-center justify-center gap-2 rounded-md p-2 text-xs text-muted-foreground hover:bg-muted"
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        >
          <ChevronsLeft className={cn('size-4 transition-transform', collapsed && 'rotate-180')} />
          {!collapsed && 'Collapse'}
        </button>
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-40 md:hidden">
          <div className="absolute inset-0 bg-black/40" onClick={() => setMobileOpen(false)} />
          <aside className="absolute inset-y-0 left-0 w-64 bg-card shadow-xl animate-in slide-in-from-left">
            <div className="flex items-center justify-between pr-2">{brand}<Button variant="ghost" size="icon" onClick={() => setMobileOpen(false)} aria-label="Close menu"><X /></Button></div>
            {nav}
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b bg-background/80 px-4 backdrop-blur">
          <Button variant="ghost" size="icon" className="md:hidden" onClick={() => setMobileOpen(true)} aria-label="Open menu"><Menu /></Button>
          <span className="hidden truncate text-sm text-muted-foreground lg:inline">{orgName ?? branding.orgName}</span>
          {search && <div className="flex min-w-0 flex-1 justify-center px-2">{search}</div>}
          <div className={search ? "flex items-center gap-1" : "ml-auto flex items-center gap-1"}>
            <Button
              variant="ghost"
              size="icon"
              aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
              title={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
              onClick={() => setTheme(isDark ? 'light' : 'dark')}
              data-theme={theme}
            >
              {isDark ? <Sun /> : <Moon />}
            </Button>
            {bell}
            {userName && (
              <NavLink to="/profile" className="ml-1 flex size-8 items-center justify-center rounded-full bg-accent text-xs font-semibold text-accent-foreground" title={userName}>
                {userName.split(' ').map((p) => p[0]).slice(0, 2).join('').toUpperCase()}
              </NavLink>
            )}
            {onLogout && (
              <Button variant="ghost" size="icon" aria-label="Sign out" title="Sign out" onClick={onLogout}><LogOut /></Button>
            )}
          </div>
        </header>
        <main className="flex-1 p-4 md:p-6"><Outlet /></main>
      </div>
    </div>
  );
}
