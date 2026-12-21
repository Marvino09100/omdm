import { useCallback, useEffect, useRef, useState } from 'react';

const TOKEN_KEY = 'mdm.token';
const USER_KEY = 'mdm.user';

export interface User { id: number; username: string; role: 'admin' | 'operator' | 'viewer' }

export const auth = {
  get token() { return localStorage.getItem(TOKEN_KEY); },
  get user(): User | null { try { return JSON.parse(localStorage.getItem(USER_KEY) ?? 'null'); } catch { return null; } },
  set(token: string, user: User) { localStorage.setItem(TOKEN_KEY, token); localStorage.setItem(USER_KEY, JSON.stringify(user)); },
  clear() { localStorage.removeItem(TOKEN_KEY); localStorage.removeItem(USER_KEY); },
  can(role: User['role']) {
    const rank = { viewer: 0, operator: 1, admin: 2 };
    return rank[auth.user?.role ?? 'viewer'] >= rank[role];
  },
};

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

export async function api<T = unknown>(path: string, opts: { method?: string; body?: unknown; form?: FormData } = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (auth.token) headers.Authorization = `Bearer ${auth.token}`;
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`/api${path}`, {
    method: opts.method ?? (opts.body !== undefined || opts.form ? 'POST' : 'GET'),
    headers,
    body: opts.form ?? (opts.body !== undefined ? JSON.stringify(opts.body) : undefined),
  });
  const data = res.headers.get('content-type')?.includes('json') ? await res.json() : await res.text();
  if (res.status === 401 && path !== '/auth/login') {
    auth.clear();
    window.location.href = '/login';
  }
  if (!res.ok) throw new ApiError(res.status, (data as { error?: string })?.error ?? `Fehler ${res.status}`);
  return data as T;
}

/** Upload mit Fortschrittsanzeige (fetch unterstützt keinen Upload-Fortschritt). */
export function uploadFile<T>(path: string, form: FormData, onProgress: (pct: number) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api${path}`);
    if (auth.token) xhr.setRequestHeader('Authorization', `Bearer ${auth.token}`);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(Math.round((e.loaded / e.total) * 100));
    xhr.onload = () => {
      let data: { error?: string } = {};
      try { data = JSON.parse(xhr.responseText); } catch { /* leer */ }
      if (xhr.status >= 200 && xhr.status < 300) resolve(data as T);
      else reject(new ApiError(xhr.status, data.error ?? `Fehler ${xhr.status}`));
    };
    xhr.onerror = () => reject(new ApiError(0, 'Netzwerkfehler'));
    xhr.send(form);
  });
}

// ---------- Live-Aktualisierung über WebSocket ----------
type LiveMsg = { type: string; deviceId?: string; online?: boolean; [k: string]: unknown };
const listeners = new Set<(m: LiveMsg) => void>();
let socket: WebSocket | null = null;
let retry = 0;

function connectLive() {
  if (!auth.token || socket) return;
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  socket = new WebSocket(`${proto}://${location.host}/ws/admin?token=${encodeURIComponent(auth.token)}`);
  socket.onopen = () => { retry = 0; };
  socket.onmessage = (e) => {
    try { const m = JSON.parse(e.data); listeners.forEach((l) => l(m)); } catch { /* ignorieren */ }
  };
  socket.onclose = () => {
    socket = null;
    if (auth.token) setTimeout(connectLive, Math.min(30_000, 1000 * 2 ** retry++));
  };
}

export function useLive(handler: (m: LiveMsg) => void, types?: string[]) {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => {
    connectLive();
    const l = (m: LiveMsg) => { if (!types || types.includes(m.type)) ref.current(m); };
    listeners.add(l);
    return () => { listeners.delete(l); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [types?.join(',')]);
}

/** Lädt Daten und lädt bei passenden Live-Ereignissen automatisch nach (gedrosselt). */
export function useApi<T>(path: string | null, liveTypes?: string[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const timer = useRef<number | undefined>(undefined);

  const reload = useCallback(async () => {
    if (!path) return;
    try {
      setData(await api<T>(path));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [path]);

  useEffect(() => { setLoading(true); reload(); }, [reload]);
  useLive(() => {
    clearTimeout(timer.current);
    timer.current = window.setTimeout(reload, 400);
  }, liveTypes ?? ['__none__']);

  return { data, error, loading, reload, setData };
}

// ---------- Formatierung ----------
export function fmtBytes(n?: number | null): string {
  if (n == null) return '–';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return `${v.toFixed(v < 10 && i > 0 ? 1 : 0)} ${u[i]}`;
}

export function fmtDate(ts?: number | null): string {
  if (!ts) return '–';
  return new Date(ts).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' });
}

export function fmtAgo(ts?: number | null): string {
  if (!ts) return 'nie';
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 60) return 'gerade eben';
  if (s < 3600) return `vor ${Math.floor(s / 60)} Min.`;
  if (s < 86400) return `vor ${Math.floor(s / 3600)} Std.`;
  return `vor ${Math.floor(s / 86400)} Tagen`;
}

/** Datei mit Anmeldung herunterladen (Tokens gehören nicht in URLs). */
export async function downloadFile(path: string, filename: string): Promise<void> {
  const res = await fetch(`/api${path}`, { headers: auth.token ? { Authorization: `Bearer ${auth.token}` } : {} });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new ApiError(res.status, (data as { error?: string }).error ?? `Fehler ${res.status}`);
  }
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
