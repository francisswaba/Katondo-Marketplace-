import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Platform } from 'react-native';
import * as AuthSession from 'expo-auth-session';
import * as WebBrowser from 'expo-web-browser';
import { apiUrl } from '../components/kit';
import { loadSession, profileFrom, storeSession, type Session } from './session';

WebBrowser.maybeCompleteAuthSession();

const authority = process.env.EXPO_PUBLIC_AUTH_AUTHORITY?.replace(/\/$/, '');
const clientId = process.env.EXPO_PUBLIC_AUTH_CLIENT_ID;
const scopes = (process.env.EXPO_PUBLIC_AUTH_SCOPE || 'openid profile email offline_access').split(/\s+/).filter(Boolean);
export const signInAvailable = Boolean(process.env.EXPO_PUBLIC_AUTH_ENABLED === 'true' && authority && clientId);
/** Registered on the katondo-app registration in Entra: com.katondo.marketplace://auth */
export const redirectUri = AuthSession.makeRedirectUri({ scheme: 'com.katondo.marketplace', path: 'auth' });

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly payload: Record<string, unknown> | null) { super(message); }
}

type ApiInit = { method?: string; body?: unknown; raw?: { data: Blob; type: string } };
type Counts = { cart: number; unread: number; notifications: number };
type AuthValue = {
  ready: boolean;
  signedIn: boolean;
  name: string | null;
  email: string | null;
  signIn: () => Promise<void>;
  signOut: () => Promise<void>;
  /** Calls the API with the signed-in user's token, refreshing it first when needed. */
  api: <T>(path: string, init?: ApiInit) => Promise<T>;
  /** Raw response with the token, for downloads. */
  apiText: (path: string) => Promise<string>;
  counts: Counts;
  refreshCounts: () => void;
  error: string;
};

const AuthContext = createContext<AuthValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [counts, setCounts] = useState<Counts>({ cart: 0, unread: 0, notifications: 0 });
  const sessionRef = useRef<Session | null>(null);
  const discoveryRef = useRef<AuthSession.DiscoveryDocument | null>(null);
  const refreshing = useRef<Promise<Session | null> | null>(null);

  const remember = useCallback(async (next: Session | null) => {
    sessionRef.current = next;
    setSession(next);
    await storeSession(next);
  }, []);

  const discovery = useCallback(async () => {
    if (!authority) throw new Error('Sign-in isn’t set up in this version of the app.');
    discoveryRef.current ??= await AuthSession.fetchDiscoveryAsync(authority);
    return discoveryRef.current;
  }, []);

  useEffect(() => {
    loadSession().then((stored) => { sessionRef.current = stored; setSession(stored); }).finally(() => setReady(true));
  }, []);

  const refresh = useCallback(async (): Promise<Session | null> => {
    const current = sessionRef.current;
    if (!current?.refreshToken || !clientId) { await remember(null); return null; }
    refreshing.current ??= (async () => {
      try {
        const result = await AuthSession.refreshAsync({ clientId, refreshToken: current.refreshToken, scopes }, await discovery());
        const next: Session = {
          accessToken: result.accessToken,
          refreshToken: result.refreshToken ?? current.refreshToken,
          idToken: result.idToken ?? current.idToken,
          expiresAt: Date.now() + (result.expiresIn ?? 3600) * 1000,
        };
        await remember(next);
        return next;
      } catch {
        await remember(null);
        return null;
      } finally {
        refreshing.current = null;
      }
    })();
    return refreshing.current;
  }, [discovery, remember]);

  const token = useCallback(async () => {
    const current = sessionRef.current;
    if (!current) return null;
    if (current.expiresAt - Date.now() > 60_000) return current.accessToken;
    return (await refresh())?.accessToken ?? null;
  }, [refresh]);

  const signIn = useCallback(async () => {
    setError('');
    if (!signInAvailable || !clientId) { setError('Sign-in isn’t available in this version of the app yet.'); return; }
    try {
      const doc = await discovery();
      const request = new AuthSession.AuthRequest({ clientId, scopes, redirectUri, usePKCE: true, responseType: AuthSession.ResponseType.Code, prompt: AuthSession.Prompt.SelectAccount });
      const result = await request.promptAsync(doc, { preferEphemeralSession: Platform.OS === 'ios' });
      if (result.type !== 'success') { if (result.type === 'error') setError(result.error?.message || 'Sign-in didn’t finish. Try again.'); return; }
      const tokens = await AuthSession.exchangeCodeAsync({ clientId, code: result.params.code, redirectUri, extraParams: { code_verifier: request.codeVerifier ?? '' } }, doc);
      await remember({ accessToken: tokens.accessToken, refreshToken: tokens.refreshToken, idToken: tokens.idToken, expiresAt: Date.now() + (tokens.expiresIn ?? 3600) * 1000 });
    } catch (failure) {
      setError((failure as Error).message || 'Sign-in didn’t finish. Try again.');
    }
  }, [discovery, remember]);

  const signOut = useCallback(async () => {
    await remember(null);
    setCounts({ cart: 0, unread: 0, notifications: 0 });
  }, [remember]);

  const send = useCallback(async (path: string, init: ApiInit | undefined, retry: boolean): Promise<Response> => {
    const access = await token();
    const response = await fetch(`${apiUrl}${path}`, {
      method: init?.method ?? 'GET',
      headers: {
        ...(access ? { Authorization: `Bearer ${access}` } : {}),
        ...(init?.raw ? { 'Content-Type': init.raw.type } : init?.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: init?.raw ? init.raw.data : init?.body !== undefined ? JSON.stringify(init.body) : undefined,
    });
    if (response.status === 401 && retry && sessionRef.current?.refreshToken) {
      const next = await refresh();
      if (next) return send(path, init, false);
    }
    return response;
  }, [token, refresh]);

  const api = useCallback(async <T,>(path: string, init?: ApiInit): Promise<T> => {
    let response: Response;
    try { response = await send(path, init, true); } catch { throw new ApiError('You seem to be offline. Check your connection and try again.', 0, null); }
    const payload = await response.json().catch(() => null) as (Record<string, unknown> | null);
    if (!response.ok) throw new ApiError(typeof payload?.error === 'string' ? payload.error : 'Something went wrong. Try again.', response.status, payload);
    return payload as T;
  }, [send]);

  const apiText = useCallback(async (path: string) => {
    const response = await send(path, undefined, true);
    if (!response.ok) throw new ApiError('That couldn’t be downloaded. Try again.', response.status, null);
    return response.text();
  }, [send]);

  const refreshCounts = useCallback(() => {
    if (!sessionRef.current) { setCounts({ cart: 0, unread: 0, notifications: 0 }); return; }
    Promise.all([
      api<{ count: number }>('/api/cart/count').then((value) => value.count).catch(() => 0),
      api<{ unread: number }>('/api/messages/unread').then((value) => value.unread).catch(() => 0),
      api<{ unread: number }>('/api/notifications/unread').then((value) => value.unread).catch(() => 0),
    ]).then(([cart, unread, notifications]) => setCounts({ cart, unread, notifications }));
  }, [api]);

  useEffect(() => { if (ready) refreshCounts(); }, [ready, session?.accessToken, refreshCounts]);

  const profile = profileFrom(session);
  const value = useMemo<AuthValue>(() => ({
    ready, signedIn: Boolean(session), name: profile.name, email: profile.email,
    signIn, signOut, api, apiText, counts, refreshCounts, error,
  }), [ready, session, profile.name, profile.email, signIn, signOut, api, apiText, counts, refreshCounts, error]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth needs AuthProvider');
  return value;
}
