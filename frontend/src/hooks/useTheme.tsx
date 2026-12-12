import { createContext, useContext, useEffect, useLayoutEffect, useState, type ReactNode } from 'react';

type Theme = 'light' | 'dark' | 'system';
type ResolvedTheme = 'light' | 'dark';

const Ctx = createContext<{
  theme: Theme;
  resolvedTheme: ResolvedTheme;
  isDark: boolean;
  setTheme: (t: Theme) => void;
}>({ theme: 'system', resolvedTheme: 'light', isDark: false, setTheme: () => {} });

const read = (): Theme => {
  try {
    const v = localStorage.getItem('of-theme');
    return v === 'light' || v === 'dark' || v === 'system' ? v : 'system';
  } catch {
    return 'system';
  }
};

const getSystemDark = () =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-color-scheme: dark)').matches
    : false;

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<Theme>(read);
  const [systemDark, setSystemDark] = useState<boolean>(getSystemDark);

  const isDark = theme === 'dark' || (theme === 'system' && systemDark);
  const resolvedTheme: ResolvedTheme = isDark ? 'dark' : 'light';

  useLayoutEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
  }, [isDark]);

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    setSystemDark(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const setTheme = (t: Theme) => {
    const nextDark = t === 'dark' || (t === 'system' && systemDark);
    document.documentElement.classList.toggle('dark', nextDark);
    setThemeState(t);
    try { localStorage.setItem('of-theme', t); } catch { /* preference only */ }
  };

  return <Ctx.Provider value={{ theme, resolvedTheme, isDark, setTheme }}>{children}</Ctx.Provider>;
}

export const useTheme = () => useContext(Ctx);
