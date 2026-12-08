import * as P from '@radix-ui/react-popover';
import { Check, ChevronsUpDown, Search, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { cn } from '@/lib/utils';
import type { Option } from './select';

/** Searchable multi-select with removable chips (task assignees). */
export function MultiSelect({ value, onChange, options, placeholder = 'Select…', invalid, id }: {
  value: string[]; onChange: (v: string[]) => void; options: Option[]; placeholder?: string; invalid?: boolean; id?: string;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    return s ? options.filter((o) => `${o.label} ${o.hint ?? ''}`.toLowerCase().includes(s)) : options;
  }, [q, options]);
  const toggle = (v: string) => onChange(value.includes(v) ? value.filter((x) => x !== v) : [...value, v]);
  const selected = options.filter((o) => value.includes(o.value));
  return (
    <P.Root open={open} onOpenChange={(o) => { setOpen(o); if (!o) setQ(''); }}>
      <P.Trigger asChild>
        <button id={id} type="button" aria-invalid={invalid} role="combobox" aria-expanded={open}
          className="flex min-h-9 w-full items-center gap-2 rounded-md border border-input bg-background px-2 py-1 text-left text-sm shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-[invalid=true]:border-danger">
          <span className="flex flex-1 flex-wrap gap-1">
            {selected.length === 0 && <span className="px-1 text-muted-foreground">{placeholder}</span>}
            {selected.map((o) => (
              <span key={o.value} className="inline-flex items-center gap-1 rounded bg-accent px-1.5 py-0.5 text-xs font-medium text-accent-foreground">
                {o.label}
                <span role="button" tabIndex={-1} aria-label={`Remove ${o.label}`} onPointerDown={(e) => { e.preventDefault(); e.stopPropagation(); toggle(o.value); }} className="rounded hover:bg-background/60"><X className="size-3" /></span>
              </span>
            ))}
          </span>
          <ChevronsUpDown className="size-4 shrink-0 opacity-50" />
        </button>
      </P.Trigger>
      <P.Portal>
        <P.Content align="start" sideOffset={4} className="z-50 w-[var(--radix-popover-trigger-width)] rounded-md border bg-card p-1 shadow-lg">
          <div className="flex items-center gap-2 border-b px-2 pb-1">
            <Search className="size-4 text-muted-foreground" />
            <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search…" className="h-8 w-full bg-transparent text-sm outline-none" />
          </div>
          <div className="max-h-64 overflow-y-auto pt-1" role="listbox" aria-multiselectable>
            {filtered.length === 0 && <p className="px-2 py-6 text-center text-sm text-muted-foreground">No matches</p>}
            {filtered.map((o) => (
              <button key={o.value} type="button" role="option" aria-selected={value.includes(o.value)} onClick={() => toggle(o.value)}
                className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm hover:bg-muted">
                <span className={cn('flex size-4 shrink-0 items-center justify-center rounded border', value.includes(o.value) && 'border-primary bg-primary text-primary-foreground')}>
                  {value.includes(o.value) && <Check className="size-3" />}
                </span>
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
