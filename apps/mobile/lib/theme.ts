import { Appearance, Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

export type ThemeChoice = 'light' | 'dark' | 'system';
const key = 'katondo.theme';

const read = async (): Promise<ThemeChoice> => {
  try {
    const raw = Platform.OS === 'web' ? globalThis.localStorage?.getItem(key) ?? null : await SecureStore.getItemAsync(key);
    return raw === 'dark' || raw === 'system' ? raw : 'light';
  } catch {
    return 'light';
  }
};

/** Applies a choice to the app and remembers it on this phone. */
export async function chooseTheme(choice: ThemeChoice) {
  Appearance.setColorScheme(choice === 'system' ? 'unspecified' : choice);
  try {
    if (Platform.OS === 'web') globalThis.localStorage?.setItem(key, choice);
    else await SecureStore.setItemAsync(key, choice);
  } catch { /* the choice still applies for this visit */ }
}

/** Katondo opens in light mode unless the person picked dark or "match phone". Call once at start-up. */
export async function applySavedTheme() {
  const choice = await read();
  Appearance.setColorScheme(choice === 'system' ? 'unspecified' : choice);
}
