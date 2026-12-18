import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { errorMessage } from '@/lib/api';
import { currentPosition, keepsTrackingInBackground, watchPosition, type Fix, type LocationError } from '@/lib/location';
import { distanceM } from './geo';
import { ping, useAttendanceMutations, useMyAttendance, type PingResult, type Session } from './api';

/**
 * Keeps the punched-in person's location flowing to the server while they're punched in:
 * a reading at least every 30 s, or sooner (≥10 s apart) when they've moved more than 5 m.
 * Mounted once for the whole app, so it keeps running on every page.
 */
interface TrackingState {
  session: Session | null;
  todaySeconds: number;
  loading: boolean;
  last: PingResult | null;
  error: string | null;
  background: boolean;
  busy: boolean;
  punchIn: () => Promise<void>;
  punchOut: () => Promise<void>;
}
const Ctx = createContext<TrackingState | null>(null);
export const useTracking = () => useContext(Ctx)!;

const EVERY_MS = 30_000;
const MIN_GAP_MS = 10_000;
const MOVE_M = 5;

export function AttendanceProvider({ enabled, children }: { enabled: boolean; children: ReactNode }) {
  const qc = useQueryClient();
  const { data, isLoading } = useMyAttendance();
  const m = useAttendanceMutations();
  const [last, setLast] = useState<PingResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const session = enabled ? data?.session ?? null : null;
  const latest = useRef<Fix | null>(null);
  const sent = useRef<{ fix: Fix; at: number } | null>(null);
  const inFlight = useRef(false);

  const send = useCallback(async (force = false) => {
    const f = latest.current;
    if (!f || inFlight.current) return;
    const prev = sent.current;
    const now = Date.now();
    const moved = prev ? distanceM(prev.fix.lat, prev.fix.lng, f.lat, f.lng) : Infinity;
    if (!force && prev && now - prev.at < EVERY_MS && (moved < MOVE_M || now - prev.at < MIN_GAP_MS)) return;
    inFlight.current = true;
    try {
      const r = await ping(f);
      sent.current = { fix: f, at: now };
      setLast((old) => {
        if (old && old.outside !== r.outside) void qc.invalidateQueries({ queryKey: ['attendance'] });
        return r;
      });
      setError(null);
    } catch (e) {
      // 404: punched out elsewhere (another device / auto punch-out) — refresh state.
      if ((e as { status?: number }).status === 404) void qc.invalidateQueries({ queryKey: ['attendance'] });
    } finally { inFlight.current = false; }
  }, [qc]);

  // Watch the position while punched in.
  useEffect(() => {
    if (!session) { setLast(null); sent.current = null; return; }
    const stop = watchPosition(
      (f) => { latest.current = f; setError(null); void send(); },
      (e: LocationError) => setError(e.message),
    );
    const timer = setInterval(() => void send(true), EVERY_MS);
    const onVisible = () => { if (document.visibilityState === 'visible') void send(true); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { stop(); clearInterval(timer); document.removeEventListener('visibilitychange', onVisible); };
  }, [session?.id, send]); // eslint-disable-line react-hooks/exhaustive-deps

  const punchIn = async () => {
    setBusy(true);
    try {
      const f = await currentPosition();
      latest.current = f;
      await m.punchIn.mutateAsync(f);
      sent.current = { fix: f, at: Date.now() };
      toast.success(`Punched in · accurate to about ${Math.round(f.accuracy)} m`);
    } catch (e) { toast.error(e instanceof Error && 'kind' in e ? e.message : errorMessage(e)); }
    finally { setBusy(false); }
  };
  const punchOut = async () => {
    setBusy(true);
    try {
      let f: Partial<Fix> = {};
      try { f = latest.current ?? await currentPosition(); } catch { /* punch out even without a location */ }
      const s = await m.punchOut.mutateAsync(f);
      toast.success(`Punched out · ${Math.floor(s.seconds / 3600)}h ${Math.floor((s.seconds % 3600) / 60)}m this session`);
    } catch (e) { toast.error(errorMessage(e)); }
    finally { setBusy(false); }
  };

  return (
    <Ctx.Provider value={{
      session, todaySeconds: data?.todaySeconds ?? 0, loading: isLoading, last, error,
      background: keepsTrackingInBackground(), busy, punchIn, punchOut,
    }}>{children}</Ctx.Provider>
  );
}
