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

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<Me | null>(null);
  const [status, setStatus] = useState<AuthCtx['status']>('loading');
  const qc = useQueryClient();

  const reset = useCallback(() => {
    setAccessToken(null);
    setUser(null);
    setStatus('anonymous');
    qc.clear();
  }, [qc]);

  const establish = useCallback(async (token: string) => {
    setAccessToken(token);
    const me = await api<Me>('/me');
    setUser(me);
    setStatus('authenticated');
    return me;
  }, []);

  // On first load, try to resume the session from the refresh cookie.
  useEffect(() => {
    setSessionExpiredHandler(() => {
      reset();
      toast.warning('Your session expired. Please sign in again.');
    });
    refreshSession().then((t) => (t ? establish(t).catch(reset) : reset()));
  }, [establish, reset]);

  const logout = useCallback(async () => {
    await post('/auth/logout').catch(() => undefined);
    reset();
  }, [reset]);

  const reload = useCallback(async () => setUser(await api<Me>('/me')), []);

  const value = useMemo(() => ({ user, status, establish, logout, reload }), [user, status, establish, logout, reload]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
