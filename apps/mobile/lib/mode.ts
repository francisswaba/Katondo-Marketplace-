import { createContext } from 'react';
import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { router } from 'expo-router';

/**
 * Buying or selling. Remembered on the phone so a seller who left the app in the Seller centre
 * comes back to it. Switching moves to the other mode's first tab.
 */
export type Mode = 'buying' | 'selling';
const KEY = 'katondo.mode';

export async function savedMode(): Promise<Mode> {
  try {
    const value = Platform.OS === 'web' ? globalThis.localStorage?.getItem(KEY) : await SecureStore.getItemAsync(KEY);
    return value === 'selling' ? 'selling' : 'buying';
  } catch { return 'buying'; }
}

async function remember(mode: Mode) {
  try {
    if (Platform.OS === 'web') globalThis.localStorage?.setItem(KEY, mode);
    else await SecureStore.setItemAsync(KEY, mode);
  } catch { /* storage unavailable: the app opens in buying mode next time */ }
}

export function switchTo(mode: Mode) {
  void remember(mode);
  router.replace(mode === 'selling' ? '/today' : '/');
}

/** Sellers' colours: a dark green band that stays green in dark mode, so the two modes never look alike. */
export const sellerBand = (isDark: boolean) => ({ band: isDark ? '#0c2e22' : '#073b2b', line: isDark ? '#1f4d3d' : '#1d5a45', on: '#eef6f2', muted: '#b9d4c7', accent: '#34c48d', onAccent: '#062a1e' });

/** True inside the selling tabs: page frames there show the Seller centre bar and no back button. */
export const SellingTabContext = createContext(false);
