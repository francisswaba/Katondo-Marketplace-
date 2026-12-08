import { useEffect } from 'react';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import PolicyGate from '../components/PolicyGate';
import PushSetup from '../components/PushSetup';
import { AuthProvider } from '../lib/auth';
import { applySavedTheme } from '../lib/theme';

export default function RootLayout() {
  useEffect(() => { void applySavedTheme(); }, []);
  return (
    <SafeAreaProvider>
      <AuthProvider>
        <StatusBar style="auto" />
        <Stack screenOptions={{ headerShown: false }} />
        <PolicyGate />
        <PushSetup />
      </AuthProvider>
    </SafeAreaProvider>
  );
}
