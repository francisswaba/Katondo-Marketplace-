import { useEffect } from 'react';
import { AppState } from 'react-native';
import { router, type Href } from 'expo-router';
import { useAuth } from '../lib/auth';
import { onNotificationTap, registerPush, setBadge } from '../lib/push';
import { fetchJson } from './kit';

/** Once someone is signed in: keep this phone registered for notifications (if they've allowed them), open the right screen when one is tapped, and keep the counts fresh. */
export default function PushSetup() {
  const { signedIn, api, refreshCounts, counts } = useAuth();
  useEffect(() => onNotificationTap((url) => { refreshCounts(); router.push(url as Href); }), [refreshCounts]);
  useEffect(() => {
    if (!signedIn) return;
    void fetchJson<{ push?: boolean }>('/api/features').then((features) => { if (features?.push) void registerPush(api, false).catch(() => undefined); });
  }, [signedIn, api]);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => { if (state === 'active') refreshCounts(); });
    return () => subscription.remove();
  }, [refreshCounts]);
  useEffect(() => { void setBadge(counts.notifications); }, [counts.notifications]);
  return null;
}
