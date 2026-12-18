import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Fingerprint, LogOut } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { hm } from './api';
import { useTracking } from './tracking';

/** Header control: "Punch in", or a running timer with a status dot and "Punch out". */
export function PunchButton() {
  const t = useTracking();
  const [, tick] = useState(0);
  useEffect(() => { if (!t.session) return; const i = setInterval(() => tick((n) => n + 1), 30_000); return () => clearInterval(i); }, [t.session]);
  if (t.loading) return null;

  if (!t.session) {
    return (
      <Button size="sm" onClick={t.punchIn} loading={t.busy} className="gap-1.5">
        {!t.busy && <Fingerprint />} <span className="hidden sm:inline">Punch in</span><span className="sm:hidden">In</span>
      </Button>
    );
  }
  const elapsed = (Date.now() - new Date(t.session.punch_in_at).getTime()) / 1000;
  const outside = t.last?.outside ?? t.session.outside;
  const state = t.error ? 'error' : outside ? 'outside' : 'ok';
  const label = state === 'error' ? 'Location problem' : state === 'outside' ? 'Out of range' : 'In range';
  return (
    <div className="flex items-center gap-1">
      <Link to="/attendance" className="hidden items-center gap-2 rounded-md px-2 py-1 text-sm hover:bg-muted sm:flex" title={`${label} — open Attendance`}>
        <span className={cn('size-2.5 rounded-full', state === 'ok' ? 'bg-success animate-pulse' : state === 'outside' ? 'bg-danger' : 'bg-warning')} aria-hidden />
        <span className="font-medium tabular-nums">{hm(elapsed)}</span>
        <span className="sr-only">{label}</span>
      </Link>
      <Button size="sm" variant="outline" onClick={t.punchOut} loading={t.busy} className="gap-1.5">
        {!t.busy && <LogOut />} <span className="hidden sm:inline">Punch out</span><span className="sm:hidden">Out</span>
      </Button>
    </div>
  );
}
