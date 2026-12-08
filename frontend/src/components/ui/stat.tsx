import type { LucideIcon } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Card } from './card';
import { cn } from '@/lib/utils';

/** KPI tile: one headline number. Status-coloured tiles always carry an icon + label, never colour alone. */
export function Stat({ label, value, icon: Icon, tone, hint, to }: { label: string; value: string | number; icon?: LucideIcon; tone?: 'danger' | 'warning' | 'success'; hint?: string; to?: string }) {
  const body = (
    <Card className={cn('h-full p-4 transition-colors', to && 'hover:border-primary/50')}>
      <div className="flex items-center justify-between gap-2 text-xs font-medium text-muted-foreground">
        <span>{label}</span>{Icon && <Icon className={cn('size-4', tone === 'danger' && 'text-danger-ink', tone === 'warning' && 'text-warning-ink', tone === 'success' && 'text-success-ink')} />}
      </div>
      <p className={cn('mt-2 text-2xl font-semibold tabular-nums tracking-tight', tone === 'danger' && Number(value) > 0 && 'text-danger-ink')}>{value}</p>
      {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
    </Card>
  );
  return to ? <Link to={to}>{body}</Link> : body;
}
