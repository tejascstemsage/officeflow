import { cn } from '@/lib/utils';
const initials = (name?: string | null) => (name ?? '?').split(/\s+/).filter(Boolean).map((p) => p[0]).slice(0, 2).join('').toUpperCase();
export function Avatar({ name, url, className }: { name?: string | null; url?: string | null; className?: string }) {
  return url ? (
    <img src={url} alt={name ?? ''} className={cn('size-9 shrink-0 rounded-full object-cover', className)} />
  ) : (
    <div aria-hidden className={cn('flex size-9 shrink-0 items-center justify-center rounded-full bg-accent text-xs font-semibold text-accent-foreground', className)}>{initials(name)}</div>
  );
}
