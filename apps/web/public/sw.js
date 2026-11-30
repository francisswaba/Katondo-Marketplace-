/* Katondo notifications: shows a push from Katondo and opens the right page when it's tapped. */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = { title: 'Katondo', body: event.data && event.data.text() }; }
  const title = data.title || 'Katondo';
  event.waitUntil(self.registration.showNotification(title, {
    body: data.body || '',
    icon: '/apple-icon.png',
    badge: '/apple-icon.png',
    tag: data.id || undefined,
    data: { url: typeof data.url === 'string' && data.url.startsWith('/') ? data.url : '/notifications' },
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = new URL(event.notification.data && event.notification.data.url || '/notifications', self.location.origin).href;
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => {
    for (const client of windows) {
      if (client.url === target && 'focus' in client) return client.focus();
    }
    return self.clients.openWindow(target);
  }));
});
