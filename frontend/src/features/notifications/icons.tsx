import { AlarmClock, AlertTriangle, Ban, Bell, MapPinCheck, MapPinOff, SignalLow, CheckCircle2, ClipboardPlus, Pencil, RefreshCw, TrendingUp, Unlock, XCircle } from 'lucide-react';
import { cn } from '@/lib/utils';

const map: Record<string, [typeof Bell, string]> = {
  TASK_ASSIGNED: [ClipboardPlus, 'text-primary'], TASK_REASSIGNED: [RefreshCw, 'text-primary'], TASK_BLOCKED: [Ban, 'text-warning-ink'],
  TASK_UNBLOCKED: [Unlock, 'text-success-ink'], TASK_COMPLETED: [CheckCircle2, 'text-success-ink'], TASK_UPDATED: [Pencil, 'text-muted-foreground'],
  TASK_DELETED: [XCircle, 'text-muted-foreground'], TASK_PROGRESS: [TrendingUp, 'text-primary'], DEADLINE_REMINDER: [AlarmClock, 'text-warning-ink'],
  TASK_OVERDUE: [AlertTriangle, 'text-danger-ink'],
  ATTENDANCE_OUT_OF_RANGE: [MapPinOff, 'text-danger-ink'], ATTENDANCE_BACK_IN_RANGE: [MapPinCheck, 'text-success-ink'],
  ATTENDANCE_SIGNAL_LOST: [SignalLow, 'text-warning-ink'],
};
export function NoteIcon({ type, className }: { type: string; className?: string }) {
  const [Icon, tone] = map[type] ?? [Bell, 'text-muted-foreground'];
  return <span className={cn('flex size-8 shrink-0 items-center justify-center rounded-full bg-muted', className)}><Icon className={cn('size-4', tone)} /></span>;
}
