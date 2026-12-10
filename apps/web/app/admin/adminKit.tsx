'use client';

import { useCallback, useEffect, useState } from 'react';

export const apiUrl = (process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000').replace(/\/$/, '');

/** One staff request: JSON in, JSON out, the API's own error message when it fails. */
export async function adminFetch<T>(token: string, path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const response = await fetch(`${apiUrl}${path}`, {
    method: init?.method ?? (init?.body ? 'POST' : 'GET'),
    headers: { Authorization: `Bearer ${token}`, ...(init?.body ? { 'Content-Type': 'application/json' } : {}) },
    body: init?.body ? JSON.stringify(init.body) : undefined,
  }).catch(() => null);
  const payload = await response?.json().catch(() => null);
  if (!response?.ok) throw new Error(payload?.error || 'That didn’t work. Try again.');
  return payload as T;
}

/** The value after the person stops typing for a moment, so a search isn't sent on every key. */
export function useDebounced<T>(value: T, delay = 300) {
  const [settled, setSettled] = useState(value);
  useEffect(() => { const timer = window.setTimeout(() => setSettled(value), delay); return () => window.clearTimeout(timer); }, [value, delay]);
  return settled;
}

/** Runs `load` now and then every `everyMs` while the page is showing; stops while the tab is hidden. */
export function useVisiblePolling(load: () => void | Promise<void>, everyMs: number) {
  const run = useCallback(load, [load]);
  useEffect(() => {
    void run();
    let timer: number | undefined;
    const start = () => { if (timer === undefined && everyMs > 0) timer = window.setInterval(() => { void run(); }, everyMs); };
    const stop = () => { if (timer !== undefined) { window.clearInterval(timer); timer = undefined; } };
    const onVisibility = () => { if (document.visibilityState === 'visible') { void run(); start(); } else stop(); };
    if (document.visibilityState === 'visible') start();
    document.addEventListener('visibilitychange', onVisibility);
    return () => { stop(); document.removeEventListener('visibilitychange', onVisibility); };
  }, [run, everyMs]);
}

export function AdminPager({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (page: number) => void }) {
  if (total <= pageSize) return total > 0 ? <p className="admin-pager-note">{total} in total</p> : null;
  const first = (page - 1) * pageSize + 1; const last = Math.min(total, page * pageSize);
  return (
    <nav className="admin-pager" aria-label="Pages">
      <button type="button" disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</button>
      <span>{first}–{last} of {total}</span>
      <button type="button" disabled={last >= total} onClick={() => onPage(page + 1)}>Next</button>
    </nav>
  );
}

export function friendly(role: string) {
  return role.replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}
