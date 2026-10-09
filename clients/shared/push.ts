// Web Push for the installed app: register the service worker, subscribe, and
// keep the device token the service worker needs to renew the subscription.

import type { Api } from './api';

const DB = 'life-office';
const STORE = 'kv';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

export async function kvSet(key: string, value: unknown): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function keyBytes(base64url: string): Uint8Array {
  const pad = '='.repeat((4 - (base64url.length % 4)) % 4);
  const raw = atob((base64url + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, c => c.charCodeAt(0));
}

export function pushSupported(): boolean {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

export async function registerServiceWorker(): Promise<void> {
  if ('serviceWorker' in navigator) {
    try { await navigator.serviceWorker.register('/sw.js'); } catch { /* not fatal: the app works without it */ }
  }
}

/** Subscribes this device. Live mode only: demo mode never pushes. */
export async function subscribePush(api: Api, name: string): Promise<void> {
  if (api.mode !== 'live') throw new Error('Pushes are set up in live mode only.');
  if (!pushSupported()) throw new Error('This browser cannot receive pushes. On Android, install the app from Chrome first.');
  const cfg = await api.get<{ vapid_key: string | null; machine_url: string | null }>('/config');
  if (!cfg.vapid_key) throw new Error('The server has no push keys yet (VAPID_PUBLIC_KEY). See the README.');
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') throw new Error('Notifications are blocked for this site. Allow them in the browser’s site settings.');
  await navigator.serviceWorker.register('/sw.js');
  const reg = await navigator.serviceWorker.ready;
  const existing = await reg.pushManager.getSubscription();
  const sub = existing ?? await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(cfg.vapid_key) as BufferSource });
  const r = await api.post<{ device_token: string }>('/push/subscriptions', { subscription: sub.toJSON(), name });
  await kvSet('push', { device_token: r.device_token, machine_url: cfg.machine_url });
}

export function deviceName(): string {
  const ua = navigator.userAgent;
  const os = /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iPhone or iPad' : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'Mac' : 'This device';
  const browser = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'browser';
  return `${os}, ${browser}`;
}
