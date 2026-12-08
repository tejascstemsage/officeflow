import { useState, type ReactNode } from 'react';
import { BarChart3, Table2 } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { cn } from '@/lib/utils';

export interface TableView { columns: string[]; rows: (string | number)[][] }

/** Card with a Chart/Table toggle — every chart's values are reachable without hovering (accessibility relief). */
export function ChartCard({ title, description, table, children, className, action }: {
  title: string; description?: string; table?: TableView; children: ReactNode; className?: string; action?: ReactNode;
}) {
  const [mode, setMode] = useState<'chart' | 'table'>('chart');
  return (
    <Card className={className}>
      <CardHeader className="flex-row items-start justify-between gap-3">
        <div className="space-y-1"><CardTitle>{title}</CardTitle>{description && <CardDescription>{description}</CardDescription>}</div>
        <div className="flex items-center gap-2">
          {action}
          {table && (
            <div className="flex rounded-md border p-0.5" role="group" aria-label={`${title} view`}>
              {([['chart', BarChart3, 'Chart'], ['table', Table2, 'Table']] as const).map(([m, Icon, l]) => (
                <button key={m} type="button" aria-pressed={mode === m} title={`Show as ${l.toLowerCase()}`} onClick={() => setMode(m)}
                  className={cn('rounded p-1 text-muted-foreground', mode === m && 'bg-accent text-accent-foreground')}><Icon className="size-4" /><span className="sr-only">{l}</span></button>
              ))}
            </div>
          )}
        </div>
      </CardHeader>
      <CardContent>
        {mode === 'table' && table ? (
          <div className="max-h-80 overflow-auto">
            <table className="w-full text-sm">
              <thead><tr>{table.columns.map((c, i) => <th key={c} className={cn('border-b px-2 py-1.5 text-xs font-medium text-muted-foreground', i ? 'text-right' : 'text-left')}>{c}</th>)}</tr></thead>
              <tbody>{table.rows.map((r, i) => <tr key={i}>{r.map((v, j) => <td key={j} className={cn('border-b px-2 py-1.5', j ? 'text-right tabular-nums' : '')}>{v}</td>)}</tr>)}</tbody>
            </table>
          </div>
        ) : children}
      </CardContent>
    </Card>
  );
}

/** Legend that mirrors the mark: rect for bars, short line for lines. Text stays in text ink. */
export function Legend({ items, kind = 'rect' }: { items: { label: string; color: string }[]; kind?: 'rect' | 'line' }) {
  return (
    <ul className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
      {items.map((i) => (
        <li key={i.label} className="flex items-center gap-1.5">
          <span aria-hidden className={kind === 'rect' ? 'size-2.5 rounded-sm' : 'h-0.5 w-3.5 rounded-full'} style={{ background: i.color }} />{i.label}
        </li>
      ))}
    </ul>
  );
}
