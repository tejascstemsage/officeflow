import { differenceInCalendarDays, format, formatDistanceToNowStrict, isPast } from 'date-fns';
import { AlertTriangle, Clock } from 'lucide-react';
import { Badge } from '@/components/ui/feedback';
import { cn } from '@/lib/utils';
import { priorityLabel, priorityTone, statusLabel, statusTone, type Priority, type TaskStatus } from './api';

export const PriorityBadge = ({ p }: { p: Priority }) => <Badge tone={priorityTone[p]}>{priorityLabel[p]}</Badge>;
export const StatusBadge = ({ s }: { s: TaskStatus }) => <Badge tone={statusTone[s]}>{statusLabel[s]}</Badge>;

export const fmtDate = (iso: string, withTime: boolean) => format(new Date(iso), withTime ? 'd MMM yyyy, h:mm a' : 'd MMM yyyy');

/** Deadline with countdown, overdue badge and days overdue (spec §9). Completed tasks are never shown as overdue. */
export function Deadline({ at, timeSet, done, overdue, className }: { at: string; timeSet: boolean; done: boolean; overdue: boolean; className?: string }) {
  const d = new Date(at);
  const daysLate = differenceInCalendarDays(new Date(), d);
  const soon = !done && !isPast(d) && d.getTime() - Date.now() < 48 * 3_600_000;
  return (
    <span className={cn('inline-flex flex-wrap items-center gap-1.5', className)}>
      <span className={cn(overdue && 'text-danger-ink', soon && 'text-warning-ink')}>{fmtDate(at, timeSet)}</span>
      {overdue ? (
        <Badge tone="danger"><AlertTriangle className="size-3" /> {daysLate <= 0 ? 'Overdue' : `${daysLate} day${daysLate === 1 ? '' : 's'} overdue`}</Badge>
      ) : !done ? (
        <span className={cn('inline-flex items-center gap-1 text-xs text-muted-foreground', soon && 'font-medium text-warning-ink')}>
          <Clock className="size-3" /> {formatDistanceToNowStrict(d, { addSuffix: true })}
        </span>
      ) : null}
    </span>
  );
}

export const fmtEffort = (m: number | null) => (m == null ? null : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`);
export const fmtBytes = (b: number | null) => (b == null ? '' : b < 1024 ? `${b} B` : b < 1048576 ? `${(b / 1024).toFixed(0)} KB` : `${(b / 1048576).toFixed(1)} MB`);
