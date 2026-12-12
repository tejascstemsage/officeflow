import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api, post, refreshSession, setAccessToken, setSessionExpiredHandler } from '@/lib/api';
import type { Role } from '@/components/layout/nav';

export interface Me {
  id: string;
  email: string;
  role: Role;
  full_name: string | null;
  designation: string | null;
  employee_code: string | null;
  manager_name: string | null;
  whatsapp_number: string | null;
  phone: string | null;
  employment_type: string | null;
  joining_date: string | null;
  organization_name: string;
  team_size: number;
  last_login_at: string | null;
}

interface AuthCtx {
  user: Me | null;
  status: 'loading' | 'authenticated' | 'anonymous';
  /** Store a freshly issued access token (login / activation / password change) and load the profile. */
  establish: (accessToken: string) => Promise<Me>;
  logout: () => Promise<void>;
  reload: () => Promise<void>;
}

const Ctx = createContext<AuthCtx | null>(null);

/** Last signed-in profile, so a returning user sees the app instantly while the session resumes. */
const ME_KEY = 'of-me';
const readCachedMe = (): Me | null => { try { return JSON.parse(localStorage.getItem(ME_KEY) ?? 'null') as Me | null; } catch { return null; } };
const writeCachedMe = (me: Me | null) => { try { if (me) localStorage.setItem(ME_KEY, JSON.stringify(me)); else localStorage.removeItem(ME_KEY); } catch { /* storage unavailable */ } };
const cachedMe = readCachedMe();
// Start resuming the session as soon as the app loads — before any page asks for data.
const bootRefresh = refreshSession();

export const clearPersistedData = new Set<() => void>();

export function AuthProvider({ children }: { children: ReactNode }) {
  // Optimistic start: a returning user goes straight into the app; we sign them out if the session turns out to be gone.
  const [user, setUser] = useState<Me | null>(cachedMe);
  const [status, setStatus] = useState<AuthCtx['status']>(cachedMe ? 'authenticated' : 'loading');
  const qc = useQueryClient();

  const reset = useCallback(() => {
    setAccessToken(null);
    setUser(null);
    setStatus('anonymous');
    writeCachedMe(null);
    clearPersistedData.forEach((fn) => fn());
    qc.clear();
  }, [qc]);

  const establish = useCallback(async (token: string) => {
    setAccessToken(token);
    const me = await api<Me>('/me');
    setUser(me);
    writeCachedMe(me);
    setStatus('authenticated');
    return me;
  }, []);

  // On first load, try to resume the session from the refresh cookie.
  useEffect(() => {
    setSessionExpiredHandler(() => {
      reset();
      toast.warning('Your session expired. Please sign in again.');
    });
    bootRefresh.then((t) => (t ? establish(t).catch(reset) : reset()));
  }, [establish, reset]);

  const logout = useCallback(async () => {
    await post('/auth/logout').catch(() => undefined);
    reset();
  }, [reset]);

  const reload = useCallback(async () => { const me = await api<Me>('/me'); setUser(me); writeCachedMe(me); }, []);

  const value = useMemo(() => ({ user, status, establish, logout, reload }), [user, status, establish, logout, reload]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
