import * as P from '@radix-ui/react-popover';
import { Check, ChevronsUpDown, Search } from 'lucide-react';
import { forwardRef, useMemo, useState, type SelectHTMLAttributes } from 'react';
import { cn } from '@/lib/utils';

/** Native select styled to match inputs — best for short fixed lists (accessible, mobile-friendly). */
export const NativeSelect = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(({ className, ...p }, ref) => (
  <select ref={ref} className={cn('flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 aria-[invalid=true]:border-danger', className)} {...p} />
));
NativeSelect.displayName = 'NativeSelect';

export interface Option { value: string; label: string; hint?: string }

/** Searchable dropdown for long lists (employees, sub-users). */
export function SearchableSelect({ value, onChange, options, placeholder = 'Select…', invalid, disabled, id }: {
  value: string | null | undefined; onChange: (v: string) => void; options: Option[]; placeholder?: string; invalid?: boolean; disabled?: boolean; id?: string;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const selected = options.find((o) => o.value === value);
  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    return s ? options.filter((o) => `${o.label} ${o.hint ?? ''}`.toLowerCase().includes(s)) : options;
  }, [q, options]);
  return (
    <P.Root open={open} onOpenChange={(o) => { setOpen(o); if (!o) setQ(''); }}>
      <P.Trigger asChild disabled={disabled}>
        <button id={id} type="button" aria-invalid={invalid} role="combobox" aria-expanded={open}
          className="flex h-9 w-full items-center justify-between gap-2 rounded-md border border-input bg-background px-3 text-left text-sm shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 aria-[invalid=true]:border-danger">
          <span className={cn('truncate', !selected && 'text-muted-foreground')}>{selected ? selected.label : placeholder}</span>
          <ChevronsUpDown className="size-4 shrink-0 opacity-50" />
        </button>
      </P.Trigger>
      <P.Portal>
        <P.Content align="start" sideOffset={4} className="z-50 w-[var(--radix-popover-trigger-width)] rounded-md border bg-card p-1 shadow-lg">
          <div className="flex items-center gap-2 border-b px-2 pb-1">
            <Search className="size-4 text-muted-foreground" />
            <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search…" className="h-8 w-full bg-transparent text-sm outline-none" />
          </div>
          <div className="max-h-60 overflow-y-auto pt-1" role="listbox">
            {filtered.length === 0 && <p className="px-2 py-6 text-center text-sm text-muted-foreground">No matches</p>}
            {filtered.map((o) => (
              <button key={o.value} type="button" role="option" aria-selected={o.value === value}
                onClick={() => { onChange(o.value); setOpen(false); }}
                className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm hover:bg-muted">
                <Check className={cn('size-4 shrink-0', o.value === value ? 'opacity-100' : 'opacity-0')} />
                <span className="truncate">{o.label}</span>
                {o.hint && <span className="ml-auto shrink-0 text-xs text-muted-foreground">{o.hint}</span>}
              </button>
            ))}
          </div>
        </P.Content>
      </P.Portal>
    </P.Root>
  );
}
