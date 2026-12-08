import { Bar, BarChart, CartesianGrid, LabelList, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis, type TooltipProps } from 'recharts';
import { format } from 'date-fns';
import { cn } from '@/lib/utils';
import { Legend } from './ChartCard';

/** Status series in a fixed order; colors follow the entity, never its rank. */
export const STATUS_SERIES = [
  { key: 'completed', label: 'Completed', color: 'var(--series-1)' },
  { key: 'in_progress', label: 'In progress', color: 'var(--series-2)' },
  { key: 'pending', label: 'Pending', color: 'var(--series-3)' },
  { key: 'blocked', label: 'Blocked', color: 'var(--series-4)' },
] as const;
export const TREND_SERIES = [
  { key: 'assigned', label: 'Assigned', color: 'var(--series-1)' },
  { key: 'completed', label: 'Completed', color: 'var(--series-2)' },
  { key: 'overdue', label: 'Overdue', color: 'var(--series-3)' },
  { key: 'blocked', label: 'Blocked', color: 'var(--series-4)' },
] as const;

const axis = { stroke: 'var(--chart-grid)', tick: { fill: 'var(--chart-ink-2)', fontSize: 12 }, tickLine: false };

/** Tooltip: value leads (strong), series name follows; keyed with a short line, not a box. */
function Tip({ active, payload, label, labelFormat }: TooltipProps<number, string> & { labelFormat?: (l: string) => string }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-md border bg-card px-3 py-2 text-xs shadow-md">
      <p className="mb-1 font-medium">{labelFormat ? labelFormat(String(label)) : label}</p>
      {payload.map((p) => (
        <p key={String(p.dataKey)} className="flex items-center gap-2">
          <span aria-hidden className="h-0.5 w-3 rounded-full" style={{ background: p.color }} />
          <b className="tabular-nums text-foreground">{p.value}</b><span className="text-muted-foreground">{p.name}</span>
        </p>
      ))}
    </div>
  );
}

/** Horizontal stacked bars, one row per person. 2px surface gaps between segments, ≤ 24px thick. */
export function StackedStatusBars({ rows }: { rows: { name: string; completed: number; in_progress: number; pending: number; blocked: number }[] }) {
  const height = Math.max(120, rows.length * 40 + 40);
  const last = (r: Record<string, number | string>) => [...STATUS_SERIES].reverse().find((s) => Number(r[s.key]) > 0)?.key;
  return (
    <div>
      <Legend items={STATUS_SERIES.map((s) => ({ label: s.label, color: s.color }))} />
      <div style={{ height }} role="img" aria-label="Tasks per person by status">
        <ResponsiveContainer>
          <BarChart data={rows} layout="vertical" margin={{ left: 8, right: 16, top: 0, bottom: 0 }} barCategoryGap="30%">
            <CartesianGrid horizontal={false} stroke="var(--chart-grid)" />
            <XAxis type="number" allowDecimals={false} {...axis} />
            <YAxis type="category" dataKey="name" width={120} {...axis} axisLine={false} />
            <Tooltip cursor={{ fill: 'hsl(var(--muted))', opacity: 0.6 }} content={<Tip />} />
            {STATUS_SERIES.map((s) => (
              <Bar key={s.key} dataKey={s.key} name={s.label} stackId="s" fill={s.color} maxBarSize={24} isAnimationActive={false} stroke="var(--chart-surface)" strokeWidth={2}
                shape={(raw: unknown) => {
                  const p = raw as { x: number; y: number; width: number; height: number; fill: string; payload: Record<string, number | string> };
                  if (!p.width) return <g />;
                  const r = last(p.payload) === s.key ? Math.max(0, Math.min(4, p.width / 2, p.height / 2)) : 0; // rounded data-end only, square at the baseline
                  const { x, y, width: w, height: h } = p;
                  return <path d={`M${x},${y} h${w - r} a${r},${r} 0 0 1 ${r},${r} v${h - 2 * r} a${r},${r} 0 0 1 -${r},${r} h-${w - r} z`} fill={p.fill} stroke="var(--chart-surface)" strokeWidth={2} />;
                }} />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

/** Month-by-month lines, 2px, with an end label naming each series (≤ 4 series → direct labels + legend). */
export function TrendLines({ data }: { data: { month: string; assigned: number; completed: number; overdue: number; blocked: number }[] }) {
  const fmt = (m: string) => format(new Date(`${m}-01T00:00:00`), 'MMM yy');
  const lastIdx = data.length - 1;
  return (
    <div>
      <Legend kind="line" items={TREND_SERIES.map((s) => ({ label: s.label, color: s.color }))} />
      <div className="h-64" role="img" aria-label="Monthly task trend">
        <ResponsiveContainer>
          <LineChart data={data} margin={{ left: -8, right: 72, top: 8, bottom: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
            <XAxis dataKey="month" tickFormatter={fmt} {...axis} />
            <YAxis allowDecimals={false} {...axis} axisLine={false} />
            <Tooltip cursor={{ stroke: 'var(--chart-ink-2)', strokeWidth: 1 }} content={<Tip labelFormat={fmt} />} />
            {TREND_SERIES.map((s) => (
              <Line key={s.key} type="linear" dataKey={s.key} name={s.label} stroke={s.color} strokeWidth={2}
                dot={false} activeDot={{ r: 5, stroke: 'var(--chart-surface)', strokeWidth: 2 }} isAnimationActive={false}>
                <LabelList dataKey={s.key} content={(p) => (p.index === lastIdx ? <text x={Number(p.x) + 8} y={Number(p.y) + 4} fontSize={11} fill="var(--chart-ink-2)">{s.label}</text> : null)} />
              </Line>
            ))}
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

/** Meter list: name, bar and figure per row — for shares and rates (instead of donuts). */
export function MeterList({ rows, max, unit = '', empty = 'No data yet' }: {
  rows: { label: string; value: number | null; sub?: string; icon?: React.ReactNode }[]; max?: number; unit?: string; empty?: string;
}) {
  const top = max ?? Math.max(1, ...rows.map((r) => r.value ?? 0));
  if (!rows.length) return <p className="py-6 text-center text-sm text-muted-foreground">{empty}</p>;
  return (
    <ul className="space-y-3">
      {rows.map((r) => (
        <li key={r.label} className="grid grid-cols-[minmax(0,10rem)_1fr_auto] items-center gap-3 text-sm max-sm:grid-cols-[1fr_auto]">
          <span className="flex min-w-0 items-center gap-1.5 truncate">{r.icon}<span className="truncate">{r.label}</span></span>
          <div className="h-2 rounded-full bg-muted max-sm:order-3 max-sm:col-span-2" title={`${r.label}: ${r.value ?? '—'}${unit}`}>
            <div className={cn('h-full rounded-full bg-[var(--series-1)]')} style={{ width: `${r.value == null ? 0 : Math.max(r.value > 0 ? 2 : 0, (r.value / top) * 100)}%` }} />
          </div>
          <span className="text-right tabular-nums"><b>{r.value == null ? '—' : `${r.value}${unit}`}</b>{r.sub && <span className="ml-1 text-xs text-muted-foreground">{r.sub}</span>}</span>
        </li>
      ))}
    </ul>
  );
}
