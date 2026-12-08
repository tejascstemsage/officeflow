import { format } from 'date-fns';
import { Ban, Bell, CheckCircle2, Eye, Pencil, PlayCircle, Plus, RefreshCw, ThumbsUp, Trash2, TrendingUp, Unlock, UserPlus, type LucideIcon } from 'lucide-react';
import type { Activity } from './api';

const meta: Record<string, { icon: LucideIcon; tone: string; text: (a: Activity) => string }> = {
  CREATED: { icon: Plus, tone: 'text-primary', text: (a) => `${a.actor_name} created the task` },
  ASSIGNED: { icon: UserPlus, tone: 'text-primary', text: (a) => `Assigned to ${a.assignee_name}` },
  NOTIFICATION_SENT: { icon: Bell, tone: 'text-muted-foreground', text: (a) => `${a.assignee_name} was notified` },
  READ: { icon: Eye, tone: 'text-muted-foreground', text: (a) => `${a.actor_name} opened the task` },
  ACCEPTED: { icon: ThumbsUp, tone: 'text-primary', text: (a) => `${a.actor_name} accepted the task` },
  STARTED: { icon: PlayCircle, tone: 'text-primary', text: (a) => `${a.actor_name} started working` },
  PROGRESS_CHANGED: { icon: TrendingUp, tone: 'text-primary', text: (a) => `${a.actor_name} updated progress ${a.from_value ?? 0}% → ${a.to_value}%` },
  BLOCKED: { icon: Ban, tone: 'text-danger-ink', text: (a) => `${a.actor_name} is blocked: “${(a.to_value as { reason?: string })?.reason ?? ''}”` },
  UNBLOCKED: { icon: Unlock, tone: 'text-success-ink', text: (a) => `${a.actor_name} unblocked the task` },
  COMPLETED: { icon: CheckCircle2, tone: 'text-success-ink', text: (a) => `${a.actor_name} completed the task` },
  REASSIGNED: { icon: RefreshCw, tone: 'text-warning-ink', text: (a) => `${a.actor_name} reassigned from ${(a.from_value as { name?: string })?.name} to ${(a.to_value as { name?: string })?.name}` },
  UPDATED: { icon: Pencil, tone: 'text-muted-foreground', text: (a) => `${a.actor_name} edited ${Object.keys((a.to_value as object) ?? {}).map((k) => ({ deadlineAt: 'deadline', startAt: 'start', estimatedMinutes: 'effort', taskType: 'type', startTimeSet: 'start time', deadlineTimeSet: 'deadline time' } as Record<string, string>)[k] ?? k).join(', ')}` },
  DELETED: { icon: Trash2, tone: 'text-danger-ink', text: (a) => `${a.actor_name} deleted the task` },
};

/** Every event with who did it and when (spec §8). */
export function Timeline({ items }: { items: Activity[] }) {
  return (
    <ol className="relative space-y-4 border-l pl-6">
      {items.map((a) => {
        const m = meta[a.event] ?? { icon: Bell, tone: 'text-muted-foreground', text: () => a.event };
        const Icon = m.icon;
        return (
          <li key={a.id} className="relative">
            <span className={`absolute -left-[33px] flex size-6 items-center justify-center rounded-full border bg-card ${m.tone}`}><Icon className="size-3.5" /></span>
            <p className="text-sm">{m.text(a)}</p>
            <time className="text-xs text-muted-foreground" dateTime={a.created_at}>{format(new Date(a.created_at), 'd MMM yyyy, h:mm a')}</time>
          </li>
        );
      })}
    </ol>
  );
}
