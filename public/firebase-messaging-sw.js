/* Firebase Cloud Messaging background service worker stub.
 * Receives background push payloads when VAPID / FCM web credentials are configured. */
self.addEventListener('push', (event) => {
  if (!event.data) return;
  let payload = { title: 'Sainik Canteen Barharia', body: 'New order update available.' };
  try {
    const parsed = event.data.json();
    payload = {
      title: parsed.notification?.title || parsed.data?.title || payload.title,
      body: parsed.notification?.body || parsed.data?.body || payload.body,
    };
  } catch {
    payload.body = event.data.text() || payload.body;
  }

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: '/pwa-192x192.png',
      badge: '/pwa-192x192.png',
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      if (clientList.length > 0) {
        return clientList[0].focus();
      }
      return self.clients.openWindow('/');
    })
  );
});
