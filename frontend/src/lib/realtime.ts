import { useEffect } from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { API_BASE, getAccessToken, refreshSession } from './api';

/**
 * Live updates: keeps one connection to the server's event stream. When anyone changes something,
 * the server sends a topic ("tasks", "notifications", ...) and we refresh just the matching data on screen.
 * Polling still runs underneath as a safety net, so nothing breaks if the stream can't connect.
 *
 * VITE_REALTIME_URL can point straight at the API server (recommended in production, because some
 * proxies hold streams back); it defaults to the normal API address.
 */
const STREAM_URL = `${import.meta.env.VITE_REALTIME_URL ?? API_BASE}/events`;

const KEYS: Record<string, string[][]> = {
  tasks: [['tasks'], ['calendar'], ['dashboard'], ['inspect'], ['analytics'], ['search']],
  notifications: [['notifications']],
  people: [['people'], ['messages', 'contacts'], ['inspect'], ['dashboard'], ['calendar'], ['tasks', 'options']],
  settings: [['settings']],
  messages: [['messages']],
  attendance: [['attendance']],
};

function makeRefresher(qc: QueryClient) {
  const pending = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  return (topic: string | 'all') => {
    if (topic === 'all') Object.keys(KEYS).forEach((t) => pending.add(t)); else pending.add(topic);
    timer ??= setTimeout(() => {
      // Bursts (e.g. a task assigned to 5 people) collapse into one refresh.
      const keys = [...pending].flatMap((t) => KEYS[t] ?? []);
      pending.clear(); timer = null;
      keys.forEach((queryKey) => qc.invalidateQueries({ queryKey }));
    }, 250);
  };
}

export function useRealtime(enabled: boolean) {
  const qc = useQueryClient();
  useEffect(() => {
    if (!enabled || typeof fetch === 'undefined' || typeof TextDecoder === 'undefined') return;
    const refresh = makeRefresher(qc);
    let stopped = false;
    let ctrl: AbortController | null = null;
    let delay = 2000;
    let connectedBefore = false;

    const connect = async () => {
      while (!stopped) {
        try {
          let token = getAccessToken() ?? (await refreshSession());
          if (!token) { await sleep(5000); continue; }
          ctrl = new AbortController();
          let res = await fetch(STREAM_URL, { headers: { Authorization: `Bearer ${token}` }, signal: ctrl.signal, cache: 'no-store' });
          if (res.status === 401) {
            token = await refreshSession();
            if (!token) { await sleep(5000); continue; }
            res = await fetch(STREAM_URL, { headers: { Authorization: `Bearer ${token}` }, signal: ctrl.signal, cache: 'no-store' });
          }
          if (!res.ok || !res.body) throw new Error(`stream ${res.status}`);
          delay = 2000;
          // After a reconnect we may have missed changes: refresh everything on screen once.
          if (connectedBefore) refresh('all');
          connectedBefore = true;
          await read(res.body, (event, data) => {
            if (event === 'change') { try { refresh((JSON.parse(data) as { topic: string }).topic); } catch { /* ignore */ } }
          });
        } catch {
          if (stopped) return;
        }
        if (!stopped) { await sleep(delay); delay = Math.min(delay * 2, 30_000); }
      }
    };

    // Phones suspend background connections: when the screen comes back, reconnect and catch up.
    const onVisible = () => { if (document.visibilityState === 'visible') { ctrl?.abort(); refresh('all'); } };
    const onOnline = () => ctrl?.abort();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onOnline);
    void connect();
    return () => {
      stopped = true; ctrl?.abort();
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', onOnline);
    };
  }, [enabled, qc]);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Minimal Server-Sent Events reader (fetch is used instead of EventSource so we can send the access token). */
async function read(body: ReadableStream<Uint8Array>, on: (event: string, data: string) => void) {
  const reader = body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    buf += dec.decode(value, { stream: true }).replace(/\r\n/g, '\n');
    let i: number;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const block = buf.slice(0, i); buf = buf.slice(i + 2);
      let event = 'message'; const data: string[] = [];
      for (const line of block.split('\n')) {
        if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) data.push(line.slice(5).trimStart());
      }
      if (data.length) on(event, data.join('\n'));
    }
  }
}
