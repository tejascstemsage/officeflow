import * as M from '@radix-ui/react-dropdown-menu';
import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

export interface MenuItem { label: string; icon?: LucideIcon; onSelect: () => void; danger?: boolean; hidden?: boolean }

export function Menu({ trigger, items }: { trigger: ReactNode; items: MenuItem[] }) {
  const visible = items.filter((i) => !i.hidden);
  if (!visible.length) return null;
  return (
    <M.Root>
      <M.Trigger asChild>{trigger}</M.Trigger>
      <M.Portal>
        <M.Content align="end" sideOffset={4} className="z-50 min-w-48 rounded-md border bg-card p-1 shadow-lg data-[state=open]:animate-in data-[state=open]:fade-in-0">
          {visible.map(({ label, icon: Icon, onSelect, danger }) => (
            <M.Item key={label} onSelect={onSelect}
              className={cn('flex cursor-pointer select-none items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-none data-[highlighted]:bg-muted', danger && 'text-danger-ink')}>
              {Icon && <Icon className="size-4" />}{label}
            </M.Item>
          ))}
        </M.Content>
      </M.Portal>
    </M.Root>
  );
}
