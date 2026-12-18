import { useMemo, useState } from 'react';
import { format, startOfWeek, subDays } from 'date-fns';
import { AlertTriangle, Download, ExternalLink, Fingerprint, LogOut, MapPin, MapPinOff, ShieldCheck, SignalLow } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Badge, EmptyState, Skeleton } from '@/components/ui/feedback';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/select';
import { Table, Td, Th } from '@/components/ui/table';
import { useAuth } from '@/features/auth/AuthProvider';
import { download, errorMessage } from '@/lib/api';
import { employmentLabel, type EmploymentType } from '@/features/people/api';
import { hm, mapUrl, useAttendanceBoard, useAttendanceReport, useSessions, type BoardRow, type Session } from './api';
import { useTracking } from './tracking';

const ymd = (d: Date) => format(d, 'yyyy-MM-dd');
const time = (s: string | null) => (s ? format(new Date(s), 'h:mm a') : '—');

/**
 * Attendance: your own punch in/out and hours for everyone; leads and admins also get the live board
 * (who is in, in range or not) and the hours report for their people.
 */
export default function AttendancePage() {
  const { user } = useAuth();
  const lead = user?.role === 'SUPER_ADMIN' || user?.role === 'EMPLOYEE';
  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Attendance</h1>
        <p className="text-sm text-muted-foreground">
          {lead ? 'Punch in and out, see who is working right now, and how many hours each person worked.' : 'Punch in when you start work and punch out when you finish.'}
        </p>
      </div>
      <MyCard />
      {lead && <LiveBoard admin={user?.role === 'SUPER_ADMIN'} />}
      <Report lead={lead} />
    </div>
  );
}

// ------------------------------------------------------------ me

function MyCard() {
  const t = useTracking();
  const s = t.session;
  const outside = t.last?.outside ?? s?.outside;
  return (
    <Card>
      <CardContent className="flex flex-col gap-5 p-5 md:flex-row md:items-center md:justify-between">
        <div className="space-y-1">
          <p className="text-sm text-muted-foreground">Today</p>
          <p className="text-3xl font-semibold tabular-nums">{hm(t.todaySeconds)}</p>
          {s ? (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span>Punched in at <strong>{time(s.punch_in_at)}</strong></span>
              {t.error ? <Badge tone="warning"><SignalLow className="size-3" /> Location problem</Badge>
                : outside ? <Badge tone="danger"><MapPinOff className="size-3" /> Out of range</Badge>
                : <Badge tone="success"><MapPin className="size-3" /> In range</Badge>}
              {t.last && <span className="text-muted-foreground">{t.last.distance} m from punch-in point (±{t.last.accuracy} m, allowed {t.last.radius} m)</span>}
            </div>
          ) : <p className="text-sm text-muted-foreground">You're not punched in.</p>}
          {t.error && <p className="flex items-start gap-1.5 text-sm text-danger-ink"><AlertTriangle className="mt-0.5 size-4 shrink-0" />{t.error}</p>}
        </div>
        <div className="flex flex-col items-start gap-2 md:items-end">
          {s ? <Button size="lg" variant="outline" onClick={t.punchOut} loading={t.busy}>{!t.busy && <LogOut />} Punch out</Button>
            : <Button size="lg" onClick={t.punchIn} loading={t.busy}>{!t.busy && <Fingerprint />} Punch in</Button>}
        </div>
      </CardContent>
      <div className="flex items-start gap-2 border-t px-5 py-3 text-xs text-muted-foreground">
        <ShieldCheck className="mt-0.5 size-3.5 shrink-0" />
        <span>
          Your location is shared only while you're punched in, and only with your lead and the admins. If you move away from where you punched in, they get an alert.{' '}
          {t.background ? 'The app keeps checking in the background — you can lock your phone.' : 'Keep this tab (or the OfficeFlow app) open while you work; closing it stops location updates and your lead is told after 10 minutes.'}
        </span>
      </div>
    </Card>
  );
}

// ------------------------------------------------------------ live board

function status(r: BoardRow): { tone: 'success' | 'danger' | 'warning' | 'neutral'; label: string; icon?: typeof MapPin } {
  const s = r.open_session;
  if (!s) return r.today_seconds > 0 ? { tone: 'neutral', label: 'Punched out' } : { tone: 'neutral', label: 'Not in today' };
  if (s.signal_lost) return { tone: 'warning', label: 'Location not updating', icon: SignalLow };
  if (s.outside) return { tone: 'danger', label: 'Out of range', icon: MapPinOff };
  return { tone: 'success', label: 'In · in range', icon: MapPin };
}

function LiveBoard({ admin }: { admin: boolean }) {
  const { data, isLoading } = useAttendanceBoard();
  const [open, setOpen] = useState<{ userId: string; name: string; date: string } | null>(null);
  // Problems first, then people who are in, then everyone else (alphabetical within each group).
  const rank = (r: BoardRow) => (!r.open_session ? (r.today_seconds ? 2 : 3) : r.open_session.outside || r.open_session.signal_lost ? 0 : 1);
  const rows = [...(data ?? [])].sort((a, b) => rank(a) - rank(b) || a.full_name.localeCompare(b.full_name));
  const inNow = rows.filter((r) => r.open_session).length;
  const alertsNow = rows.filter((r) => r.open_session && (r.open_session.outside || r.open_session.signal_lost)).length;
  return (
    <Card>
      <CardHeader className="flex-row flex-wrap items-start justify-between gap-2 space-y-0">
        <div>
          <CardTitle>Right now</CardTitle>
          <CardDescription>{admin ? 'Everyone in the organization.' : 'You and your team.'} Updates live.</CardDescription>
        </div>
        <div className="flex gap-2">
          <Badge tone="success">{inNow} in</Badge>
          {alertsNow > 0 && <Badge tone="danger">{alertsNow} need attention</Badge>}
        </div>
      </CardHeader>
      <CardContent>
        {isLoading ? <Skeleton className="h-40" /> : rows.length === 0 ? <p className="text-sm text-muted-foreground">No one to show.</p> : (
          <div className="relative overflow-x-auto">
            <Table>
              <thead><tr><Th>Name</Th><Th>Status</Th><Th>First in</Th><Th>Today</Th><Th>Alerts</Th><Th className="text-right">Location</Th></tr></thead>
              <tbody>
                {rows.map((r) => {
                  const st = status(r); const s = r.open_session; const Icon = st.icon;
                  return (
                    <tr key={r.user_id} className="cursor-pointer border-t hover:bg-muted/40" onClick={() => r.first_in && setOpen({ userId: r.user_id, name: r.full_name, date: s?.work_date ?? ymd(new Date()) })}>
                      <Td><div className="font-medium">{r.full_name}</div><div className="text-xs text-muted-foreground">{[employmentLabel[r.employment_type as EmploymentType], r.designation].filter(Boolean).join(' · ')}</div></Td>
                      <Td><Badge tone={st.tone}>{Icon && <Icon className="size-3" />}{st.label}</Badge>
                        {s && st.tone !== 'success' && <div className="mt-1 text-xs text-muted-foreground">last update {time(s.last_seen_at)}{s.outside ? ` · ${Math.round(s.last_distance_m)} m away` : ''}</div>}</Td>
                      <Td className="tabular-nums">{time(r.first_in)}</Td>
                      <Td className="font-medium tabular-nums">{r.today_seconds ? hm(r.today_seconds) : '—'}</Td>
                      <Td>{r.today_alerts ? <Badge tone="danger">{r.today_alerts}</Badge> : <span className="text-muted-foreground">0</span>}</Td>
                      <Td className="text-right">
                        {s ? <a href={mapUrl(s.last_lat, s.last_lng)} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} className="inline-flex items-center gap-1 text-sm text-primary hover:underline">Map <ExternalLink className="size-3" /></a> : <span className="text-muted-foreground">—</span>}
                      </Td>
                    </tr>
                  );
                })}
              </tbody>
            </Table>
          </div>
        )}
      </CardContent>
      {open && <DayDialog {...open} onClose={() => setOpen(null)} />}
    </Card>
  );
}

// ------------------------------------------------------------ report

function Report({ lead }: { lead: boolean }) {
  const { user } = useAuth();
  const [from, setFrom] = useState(ymd(startOfWeek(new Date(), { weekStartsOn: 1 })));
  const [to, setTo] = useState(ymd(new Date()));
  const [person, setPerson] = useState('');
  const board = useAttendanceBoard(lead);
  const { data, isLoading, error } = useAttendanceReport(from, to, lead ? person || undefined : user?.id);
  const [open, setOpen] = useState<{ userId: string; name: string; date: string } | null>(null);
  const rows = data ?? [];
  const totals = useMemo(() => {
    const m = new Map<string, { name: string; seconds: number; days: number; alerts: number }>();
    for (const r of rows) {
      const t = m.get(r.user_id) ?? { name: r.full_name, seconds: 0, days: 0, alerts: 0 };
      t.seconds += r.seconds; t.days += 1; t.alerts += r.alerts; m.set(r.user_id, t);
    }
    return [...m.entries()].sort((a, b) => b[1].seconds - a[1].seconds);
  }, [rows]);

  const preset = (days: number) => { setFrom(ymd(subDays(new Date(), days - 1))); setTo(ymd(new Date())); };
  const exportCsv = () => download(`/attendance/report?from=${from}&to=${to}${person ? `&userId=${person}` : ''}&format=csv`, `attendance_${from}_to_${to}.csv`).catch((e) => toast.error(errorMessage(e)));

  return (
    <Card>
      <CardHeader className="space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <CardTitle>{lead ? 'Hours worked' : 'My hours'}</CardTitle>
            <CardDescription>Time between punch in and punch out, per day.</CardDescription>
          </div>
          {lead && <Button variant="outline" size="sm" onClick={exportCsv}><Download /> Export CSV</Button>}
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <label className="space-y-1 text-xs text-muted-foreground">From<Input type="date" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} className="w-40" /></label>
          <label className="space-y-1 text-xs text-muted-foreground">To<Input type="date" value={to} min={from} onChange={(e) => e.target.value && setTo(e.target.value)} className="w-40" /></label>
          {lead && (
            <label className="space-y-1 text-xs text-muted-foreground">Person
              <NativeSelect value={person} onChange={(e) => setPerson(e.target.value)} className="w-52">
                <option value="">Everyone</option>
                {(board.data ?? []).map((b) => <option key={b.user_id} value={b.user_id}>{b.full_name}</option>)}
              </NativeSelect>
            </label>
          )}
          <div className="flex gap-1">
            <Button variant="ghost" size="sm" onClick={() => preset(1)}>Today</Button>
            <Button variant="ghost" size="sm" onClick={() => preset(7)}>7 days</Button>
            <Button variant="ghost" size="sm" onClick={() => preset(30)}>30 days</Button>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-5">
        {error ? <p className="text-sm text-danger-ink">{errorMessage(error)}</p>
        : isLoading ? <Skeleton className="h-48" />
        : rows.length === 0 ? <EmptyState icon={Fingerprint} title="No attendance in this period" description="Hours appear here once people punch in." />
        : (
          <>
            {lead && totals.length > 1 && (
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {totals.map(([id, t]) => (
                  <button key={id} onClick={() => setPerson(id)} className="rounded-lg border p-3 text-left transition-colors hover:bg-muted/50">
                    <div className="truncate text-sm font-medium">{t.name}</div>
                    <div className="text-xl font-semibold tabular-nums">{hm(t.seconds)}</div>
                    <div className="text-xs text-muted-foreground">{t.days} day{t.days === 1 ? '' : 's'} · avg {hm(t.seconds / t.days)}/day{t.alerts ? ` · ${t.alerts} alert${t.alerts === 1 ? '' : 's'}` : ''}</div>
                  </button>
                ))}
              </div>
            )}
            <div className="relative overflow-x-auto">
              <Table>
                <thead><tr><Th>Date</Th>{lead && <Th>Name</Th>}<Th>First in</Th><Th>Last out</Th><Th>Hours</Th><Th>Sessions</Th><Th>Alerts</Th></tr></thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={`${r.user_id}-${r.work_date}`} className="cursor-pointer border-t hover:bg-muted/40" onClick={() => setOpen({ userId: r.user_id, name: r.full_name, date: r.work_date })}>
                      <Td className="whitespace-nowrap">{format(new Date(`${r.work_date}T00:00:00`), 'EEE, d MMM')}</Td>
                      {lead && <Td className="font-medium">{r.full_name}</Td>}
                      <Td className="tabular-nums">{time(r.first_in)}</Td>
                      <Td className="tabular-nums">{r.still_in ? <Badge tone="success">Still in</Badge> : <>{time(r.last_out)}{r.auto_closed && <span className="ml-1 text-xs text-warning-ink" title="Not punched out — closed automatically at the last known location time">(auto)</span>}</>}</Td>
                      <Td className="font-semibold tabular-nums">{hm(r.seconds)}</Td>
                      <Td className="tabular-nums">{r.sessions}</Td>
                      <Td>{r.alerts ? <Badge tone="danger">{r.alerts}</Badge> : <span className="text-muted-foreground">0</span>}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </div>
          </>
        )}
      </CardContent>
      {open && <DayDialog {...open} onClose={() => setOpen(null)} />}
    </Card>
  );
}

// ------------------------------------------------------------ day detail

const EVENT: Record<string, { label: string; tone: 'danger' | 'success' | 'warning' | 'neutral' }> = {
  EXIT: { label: 'Left the range', tone: 'danger' }, RETURN: { label: 'Back in range', tone: 'success' },
  SIGNAL_LOST: { label: 'Location stopped updating', tone: 'warning' }, SIGNAL_RESTORED: { label: 'Location updating again', tone: 'neutral' },
};

function DayDialog({ userId, name, date, onClose }: { userId: string; name: string; date: string; onClose: () => void }) {
  const { data, isLoading } = useSessions(userId, date);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={name} description={format(new Date(`${date}T00:00:00`), 'EEEE, d MMMM yyyy')} className="max-w-xl">
      {isLoading ? <Skeleton className="h-32" /> : !data?.length ? <p className="text-sm text-muted-foreground">No sessions.</p> : (
        <ol className="space-y-4">
          {data.map((s: Session, i) => (
            <li key={s.id} className="rounded-lg border p-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium">Session {i + 1}: {time(s.punch_in_at)} – {s.punch_out_at ? time(s.punch_out_at) : 'now'}</span>
                <span className="font-semibold tabular-nums">{hm(s.seconds)}</span>
              </div>
              <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                <a className="inline-flex items-center gap-1 text-primary hover:underline" href={mapUrl(s.in_lat, s.in_lng)} target="_blank" rel="noreferrer">Punch-in location <ExternalLink className="size-3" /></a>
                {s.out_lat != null && s.out_lng != null && <a className="inline-flex items-center gap-1 text-primary hover:underline" href={mapUrl(s.out_lat, s.out_lng)} target="_blank" rel="noreferrer">Punch-out location <ExternalLink className="size-3" /></a>}
                <span>Range {s.radius_m} m</span>
                {s.out_reason === 'AUTO' && <span className="text-warning-ink">Punched out automatically</span>}
              </div>
              {s.events && s.events.length > 0 && (
                <ul className="mt-2 space-y-1 border-t pt-2">
                  {s.events.map((e, j) => (
                    <li key={j} className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="w-16 tabular-nums text-muted-foreground">{time(e.at)}</span>
                      <Badge tone={EVENT[e.kind]?.tone ?? 'neutral'}>{EVENT[e.kind]?.label ?? e.kind}</Badge>
                      {e.distance_m != null && e.kind !== 'SIGNAL_RESTORED' && <span className="text-muted-foreground">{Math.round(e.distance_m)} m away</span>}
                      {e.lat != null && e.lng != null && <a className="text-primary hover:underline" href={mapUrl(e.lat, e.lng)} target="_blank" rel="noreferrer">map</a>}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ol>
      )}
    </Dialog>
  );
}
