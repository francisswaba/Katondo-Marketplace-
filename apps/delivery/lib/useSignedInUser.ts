'use client';

import { useCallback, useEffect, useState } from 'react';
import type { User } from 'oidc-client-ts';
import { getUserManager, isCurrentUser } from './oidc';

export const apiUrl = (process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000').replace(/\/$/, '');

export type ApiError = Error & { status?: number };

/** The signed-in user, whether the check has finished, and fetch helpers that add their token. */
export function useSignedInUser() {
  const [user, setUser] = useState<User | null>(null);
  const [checked, setChecked] = useState(false);

  useEffect(() => {
    const manager = getUserManager();
    if (!manager) { setChecked(true); return; }
    manager.getUser().then((current) => setUser(isCurrentUser(current) ? current : null)).catch(() => setUser(null)).finally(() => setChecked(true));
  }, []);

  const send = useCallback(async <T,>(path: string, init: { method?: string; body?: BodyInit; json?: unknown; type?: string }): Promise<T> => {
    const response = await fetch(`${apiUrl}${path}`, {
      method: init.method ?? 'GET',
      headers: {
        ...(user?.access_token ? { Authorization: `Bearer ${user.access_token}` } : {}),
        ...(init.json !== undefined ? { 'Content-Type': 'application/json' } : init.type ? { 'Content-Type': init.type } : {}),
      },
      body: init.json !== undefined ? JSON.stringify(init.json) : init.body,
    });
    const payload = await response.json().catch(() => null) as (T & { error?: string }) | null;
    if (!response.ok) throw Object.assign(new Error(payload?.error || 'Something went wrong. Try again.'), { status: response.status });
    return payload as T;
  }, [user]);

  const api = useCallback(<T,>(path: string, init?: { method?: string; body?: unknown }) => send<T>(path, { method: init?.method, json: init?.body }), [send]);
  const upload = useCallback(<T,>(path: string, file: Blob) => send<T>(path, { method: 'POST', body: file, type: file.type || 'image/jpeg' }), [send]);
  const signIn = useCallback((returnTo: string) => getUserManager()?.signinRedirect({ state: { returnTo } }), []);
  const signOut = useCallback(() => { void getUserManager()?.removeUser().then(() => window.location.replace('/')); }, []);

  return { user, checked, api, upload, signIn, signOut, signInAvailable: Boolean(getUserManager()) };
}
