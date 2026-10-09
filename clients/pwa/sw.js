// Service worker for the installed app: shows pushes and renews the push
// subscription when the browser rotates it. It does not cache pages.

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));

self.addEventListener('push', event => {
  let data = { title: 'Life Office', body: '' };
  try { data = { ...data, ...event.data.json() }; } catch { if (event.data) data.body = event.data.text(); }
  event.waitUntil(self.registration.showNotification(data.title || 'Life Office', {
    body: data.body,
    tag: data.tag,
    data: { url: data.url || '/' },
    icon: '/icons/icon-192.png',
    badge: '/icons/badge-96.png',
  }));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || '/';
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const w of windows) {
      if ('focus' in w) { await w.focus(); if ('navigate' in w) await w.navigate(url).catch(() => {}); return; }
    }
    await self.clients.openWindow(url);
  })());
});

function kvGet(key) {
  return new Promise(resolve => {
    const open = indexedDB.open('life-office', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('kv');
    open.onerror = () => resolve(null);
    open.onsuccess = () => {
      const tx = open.result.transaction('kv', 'readonly');
      const get = tx.objectStore('kv').get(key);
      get.onsuccess = () => resolve(get.result || null);
      get.onerror = () => resolve(null);
    };
  });
}

// The renewal goes to the machine Worker with the device token, so it still
// works after the web login has expired.
self.addEventListener('pushsubscriptionchange', event => {
  event.waitUntil((async () => {
    const kv = await kvGet('push');
    if (!kv || !kv.machine_url || !kv.device_token) return;
    const sub = event.newSubscription || await self.registration.pushManager.subscribe(
      (event.oldSubscription && event.oldSubscription.options) || { userVisibleOnly: true });
    await fetch(`${kv.machine_url.replace(/\/$/, '')}/push/renew`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ device_token: kv.device_token, subscription: sub.toJSON() }),
    });
  })());
});
