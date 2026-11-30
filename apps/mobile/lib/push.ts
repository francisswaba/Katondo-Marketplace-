import { Platform } from 'react-native';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';

type Api = <T>(path: string, init?: { method?: string; body?: unknown }) => Promise<T>;

if (Platform.OS !== 'web') {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: true }),
  });
}

/** Links in notifications are website paths; this turns them into the app's own screens. */
export function appPath(url: string | null | undefined) {
  if (!url || !url.startsWith('/')) return '/notifications';
  const [path, query = ''] = url.split('?');
  const params = new URLSearchParams(query);
  if (path === '/messages' && params.get('c')) return `/messages/${params.get('c')}`;
  if (path === '/messages' && params.get('listing')) return `/messages/new?listing=${params.get('listing')}`;
  if (path.startsWith('/help/cases/')) return `/help/${path.slice('/help/cases/'.length)}`;
  if (path === '/account') return '/settings';
  if (path.startsWith('/orders/') && path.endsWith('/review')) return `/orders/review/${path.split('/')[2]}`;
  return url;
}

export async function pushState(): Promise<'unsupported' | 'granted' | 'denied' | 'undetermined'> {
  if (Platform.OS === 'web' || !Device.isDevice) return 'unsupported';
  const permission = await Notifications.getPermissionsAsync();
  return permission.granted ? 'granted' : permission.canAskAgain ? 'undetermined' : 'denied';
}

/** Gets this phone's push token and gives it to Katondo. With `ask`, shows the phone's permission prompt first. */
export async function registerPush(api: Api, ask: boolean) {
  if (Platform.OS === 'web' || !Device.isDevice) return 'unsupported' as const;
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('default', { name: 'Katondo', importance: Notifications.AndroidImportance.HIGH, vibrationPattern: [0, 200, 120, 200], lightColor: '#0d7a55' });
  }
  let permission = await Notifications.getPermissionsAsync();
  if (!permission.granted && ask && permission.canAskAgain) permission = await Notifications.requestPermissionsAsync();
  if (!permission.granted) return permission.canAskAgain ? 'undetermined' as const : 'denied' as const;
  const projectId = (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId ?? Constants.easConfig?.projectId;
  const token = (await Notifications.getExpoPushTokenAsync(projectId ? { projectId } : undefined)).data;
  await api('/api/push/subscriptions', { method: 'POST', body: { kind: 'expo', endpoint: token, deviceLabel: `${Device.manufacturer ?? ''} ${Device.modelName ?? 'phone'}`.trim().slice(0, 100) } });
  return 'granted' as const;
}

export function onNotificationTap(handler: (url: string) => void) {
  if (Platform.OS === 'web') return () => undefined;
  const subscription = Notifications.addNotificationResponseReceivedListener((response) => {
    const url = (response.notification.request.content.data as { url?: string } | undefined)?.url;
    handler(appPath(url));
  });
  return () => subscription.remove();
}

export async function setBadge(count: number) {
  if (Platform.OS !== 'web') await Notifications.setBadgeCountAsync(count).catch(() => undefined);
}
