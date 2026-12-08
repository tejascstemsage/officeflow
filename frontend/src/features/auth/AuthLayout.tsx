import type { ReactNode } from 'react';
import { branding } from '@/lib/branding';

/** Split-screen layout shared by sign-in, activation and password pages. */
export function AuthLayout({ title, subtitle, children }: { title: string; subtitle?: ReactNode; children: ReactNode }) {
  return (
    <div className="grid min-h-screen lg:grid-cols-2">
      <div className="hidden flex-col justify-between bg-primary p-10 text-primary-foreground lg:flex">
        <div className="flex items-center gap-2 font-semibold">
          <img src={branding.logoUrl} alt="" className="size-8 rounded-md ring-2 ring-white/30" />
          {branding.appName}
        </div>
        <div>
          <h2 className="text-3xl font-semibold leading-tight">Every task, every team,<br />one clear view.</h2>
          <p className="mt-3 max-w-md text-primary-foreground/90">Assign work, track progress and understand team performance across {branding.orgName}.</p>
        </div>
        <p className="text-xs text-primary-foreground/90">© {new Date().getFullYear()} {branding.orgName}</p>
      </div>
      <div className="flex items-center justify-center p-6">
        <div className="w-full max-w-sm space-y-6">
          <div className="flex items-center gap-2 font-semibold lg:hidden">
            <img src={branding.logoUrl} alt="" className="size-7" /> {branding.appName}
          </div>
          <div className="space-y-1">
            <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
            {subtitle && <div className="text-sm text-muted-foreground">{subtitle}</div>}
          </div>
          {children}
        </div>
      </div>
    </div>
  );
}
