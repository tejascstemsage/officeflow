import { isNativeApp, saveFileNative } from './native';
const BASE = import.meta.env.VITE_API_URL ?? 'http://localhost:4000/api/v1';

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) {
    super(message);
  }
}

let accessToken: string | null = null; // memory only — never localStorage (XSS-safe)
let onSessionExpired: (() => void) | null = null;
let refreshing: Promise<string | null> | null = null;

export const setAccessToken = (t: string | null) => { accessToken = t; };
export const getAccessToken = () => accessToken;
export const API_BASE = BASE;
export const setSessionExpiredHandler = (fn: () => void) => { onSessionExpired = fn; };

async function raw(path: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  if (init.body && !(init.body instanceof FormData)) headers.set('Content-Type', 'application/json');
  if (accessToken) headers.set('Authorization', `Bearer ${accessToken}`);
  headers.set('X-OfficeFlow', '1');
  return fetch(`${BASE}${path}`, { ...init, headers, credentials: 'include' });
}

/** Exchanges the httpOnly refresh cookie for a new access token. Concurrent callers share one request. */
export function refreshSession(): Promise<string | null> {
  refreshing ??= raw('/auth/refresh', { method: 'POST' })
    .then(async (res) => {
      // 409 = another tab rotated the cookie a moment ago; the browser now holds the new one, so retry once.
      if (res.status === 409) {
        await new Promise((r) => setTimeout(r, 400));
        res = await raw('/auth/refresh', { method: 'POST' });
      }
      if (!res.ok) return null;
      const body = await res.json();
      return body.data.accessToken as string;
    })
    .catch(() => null)
    .then((t) => { setAccessToken(t); return t; })
    .finally(() => { refreshing = null; });
  return refreshing;
}

export async function api<T>(path: string, init: RequestInit = {}, retry = true, whole = false): Promise<T> {
  // App opened from cache: requests made while the session is being resumed wait for the new token.
  if (!accessToken && refreshing && !path.startsWith('/auth/')) await refreshing;
  let res: Response;
  try {
    res = await raw(path, init);
  } catch {
    throw new ApiError(0, 'NETWORK', 'Cannot reach the server. Check your connection — if the server was asleep, try again in a few seconds.');
  }
  if (res.status === 401 && retry && accessToken && !path.startsWith('/auth/')) {
    if (await refreshSession()) return api<T>(path, init, false, whole);
    onSessionExpired?.();
  }
  if (res.status === 204) return undefined as T;
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = body?.error ?? {};
    throw new ApiError(res.status, e.code ?? 'ERROR', e.message ?? 'Request failed', e.details);
  }
  return (whole ? body : body.data) as T;
}

export const post = <T>(path: string, data?: unknown) => api<T>(path, { method: 'POST', body: data === undefined ? undefined : JSON.stringify(data) });
export const patch = <T>(path: string, data: unknown) => api<T>(path, { method: 'PATCH', body: JSON.stringify(data) });
export const del = (path: string) => api<void>(path, { method: 'DELETE' });

/** For list endpoints that also return pagination meta. */
export interface Paged<T> { data: T[]; meta: { page: number; pageSize: number; total: number } }
export async function getPaged<T>(path: string, params: Record<string, string | number | undefined>): Promise<Paged<T>> {
  const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => [k, String(v)]));
  return api<Paged<T>>(`${path}?${qs}`, {}, true, true);
}

/** Server-side field errors (Zod flatten) for wiring into react-hook-form. */
export const fieldErrors = (e: unknown): Record<string, string> => {
  const fe = (e instanceof ApiError && (e.details as { fieldErrors?: Record<string, string[]> })?.fieldErrors) || {};
  return Object.fromEntries(Object.entries(fe).map(([k, v]) => [k, v[0] ?? 'Invalid value']));
};

/** Pulls a readable message out of any thrown error. */
export const errorMessage = (e: unknown) =>
  e instanceof ApiError ? e.message : e instanceof Error ? e.message : 'Something went wrong';

/** Authenticated file download (CSV/PDF) that keeps the access token out of the URL. */
export async function download(path: string, fallbackName: string) {
  const res = await raw(path);
  if (res.status === 401 && (await refreshSession())) return download(path, fallbackName);
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new ApiError(res.status, body?.error?.code ?? 'ERROR', body?.error?.message ?? 'Download failed');
  }
  const name = res.headers.get('content-disposition')?.match(/filename="([^"]+)"/)?.[1] ?? fallbackName;
  const blob = await res.blob();
  if (isNativeApp()) return saveFileNative(blob, name); // phones: save + share sheet (blob links don't download in apps)
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
