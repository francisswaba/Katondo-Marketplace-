import { Pressable, Text, View } from 'react-native';
import { router } from 'expo-router';
import { signInAvailable, useAuth } from '../lib/auth';
import type { Theme } from './kit';

/** Sign in (when signed out) or the person's initial, which opens their account page with Sign out. Always in the top bar. */
export default function AccountButton({ theme, isDark }: { theme: Theme; isDark: boolean }) {
  const { ready, signedIn, signIn, name, email } = useAuth();
  if (!ready) return <View style={{ width: 44, height: 44 }} />;
  if (!signedIn) {
    if (!signInAvailable) return null;
    return (
      <Pressable accessibilityRole="button" accessibilityLabel="Sign in or create an account" onPress={() => void signIn()} hitSlop={6}
        style={({ pressed }) => ({ height: 44, paddingHorizontal: 16, borderRadius: 22, backgroundColor: theme.brand, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.85 : 1 })}>
        <Text style={{ color: isDark ? '#08130e' : '#fff', fontSize: 15, fontWeight: '700' }}>Sign in</Text>
      </Pressable>
    );
  }
  const initial = (name || email || 'K').trim().charAt(0).toUpperCase();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel="Your account and sign out" onPress={() => router.navigate('/you')} hitSlop={6}
      style={{ width: 44, height: 44, borderRadius: 22, borderWidth: 1, borderColor: theme.line, backgroundColor: theme.brandPale, alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ color: theme.brand, fontSize: 17, fontWeight: '800' }}>{initial}</Text>
    </Pressable>
  );
}
