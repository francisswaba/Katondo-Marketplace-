'use client';

import { apiUrl } from './catalogue';

const toKey = (base64: string) => {
  const padded = (base64 + '='.repeat((4 - (base64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(padded), (char) => char.charCodeAt(0));
};

export function browserPushSupported() {
  return typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

export async function browserPushState(): Promise<'unsupported' | 'blocked' | 'on' | 'off'> {
  if (!browserPushSupported()) return 'unsupported';
  if (Notification.permission === 'denied') return 'blocked';
  const registration = await navigator.serviceWorker.getRegistration('/sw.js').catch(() => undefined);
  const subscription = await registration?.pushManager.getSubscription().catch(() => null);
  return subscription ? 'on' : 'off';
}

/** Asks the browser for permission and registers it with Katondo. */
export async function enableBrowserPush(token: string) {
  if (!browserPushSupported()) throw new Error('This browser can’t show notifications. On an iPhone, add Katondo to your home screen first.');
  const key = await fetch(`${apiUrl}/api/push/web-key`).then((response) => response.json() as Promise<{ enabled: boolean; publicKey: string | null }>);
  if (!key.enabled || !key.publicKey) throw new Error('Notifications aren’t switched on yet.');
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') throw new Error('Notifications are blocked for Katondo in this browser. Allow them in the browser’s site settings.');
  const registration = await navigator.serviceWorker.register('/sw.js');
  await navigator.serviceWorker.ready;
  const subscription = await registration.pushManager.getSubscription() ?? await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: toKey(key.publicKey) });
  const json = subscription.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } };
  const response = await fetch(`${apiUrl}/api/push/subscriptions`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ kind: 'web', endpoint: json.endpoint, keys: json.keys, deviceLabel: navigator.userAgent.includes('Mobile') ? 'Phone browser' : 'Computer browser' }),
  });
  if (!response.ok) throw new Error(((await response.json().catch(() => null)) as { error?: string } | null)?.error || 'Notifications couldn’t be switched on.');
}

export async function disableBrowserPush(token: string) {
  const registration = await navigator.serviceWorker.getRegistration('/sw.js').catch(() => undefined);
  const subscription = await registration?.pushManager.getSubscription().catch(() => null);
  if (!subscription) return;
  await fetch(`${apiUrl}/api/push/subscriptions`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ endpoint: subscription.endpoint }) }).catch(() => undefined);
  await subscription.unsubscribe().catch(() => undefined);
}
