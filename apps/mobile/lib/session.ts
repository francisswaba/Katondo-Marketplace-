import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

export type Session = { accessToken: string; refreshToken?: string; idToken?: string; expiresAt: number };

const key = 'katondo.session';

/** Tokens live in the phone's secure storage (Keychain / Keystore). The web build, used only for testing, falls back to localStorage. */
export async function loadSession(): Promise<Session | null> {
  try {
    const raw = Platform.OS === 'web' ? globalThis.localStorage?.getItem(key) ?? null : await SecureStore.getItemAsync(key);
    return raw ? JSON.parse(raw) as Session : null;
  } catch {
    return null;
  }
}

export async function storeSession(session: Session | null) {
  try {
    if (Platform.OS === 'web') {
      if (session) globalThis.localStorage?.setItem(key, JSON.stringify(session)); else globalThis.localStorage?.removeItem(key);
      return;
    }
    if (session) await SecureStore.setItemAsync(key, JSON.stringify(session));
    else await SecureStore.deleteItemAsync(key);
  } catch { /* storage unavailable: the user signs in again next time */ }
}

/** Name and email from the ID token, for greetings only. Never trusted for access decisions. */
export function profileFrom(session: Session | null): { name: string | null; email: string | null } {
  try {
    const part = session?.idToken?.split('.')[1];
    if (!part) return { name: null, email: null };
    const claims = JSON.parse(globalThis.atob(part.replace(/-/g, '+').replace(/_/g, '/'))) as Record<string, unknown>;
    const email = typeof claims.email === 'string' ? claims.email : Array.isArray(claims.emails) && typeof claims.emails[0] === 'string' ? claims.emails[0] : null;
    return { name: typeof claims.name === 'string' ? claims.name : null, email };
  } catch {
    return { name: null, email: null };
  }
}
