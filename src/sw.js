const cacheName = '__CACHE_NAME__';
const files = ['/', '/manifest.webmanifest', '/icon-192.png', '/icon-512.png', ...__ASSET_FILES__];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(files)));
});
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith('gastroflow-shell-') && key !== cacheName) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});
self.addEventListener('message', event => {
  if (event.data === 'ATUALIZAR') void self.skipWaiting();
});
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin || event.request.method !== 'GET') return;
  if (event.request.mode === 'navigate') {
    event.respondWith(fetch(event.request).catch(async () => (await caches.open(cacheName)).match('/')));
  } else if (files.includes(url.pathname)) {
    event.respondWith(caches.open(cacheName).then(async cache => (await cache.match(url.pathname)) || fetch(event.request)));
  }
});
self.addEventListener('push', event => {
  let payload = {};
  try { payload = event.data?.json() ?? {}; } catch { /* Use the generic notification. */ }
  event.waitUntil(self.registration.showNotification('FoodLive', {
    body: payload.body || 'Há uma atualização na operação.', data:{chamada:payload.chamada===true},
    icon:'/icon-192.png', badge:'/icon-192.png', tag:payload.tag || 'gastroflow',
  }));
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil((async () => {
    const tabs = await self.clients.matchAll({type:'window',includeUncontrolled:true});
    const operational = tabs.find(tab=>{
      const url = new URL(tab.url);
      return url.origin===self.location.origin &&
        (/^\/(?:entrar|r\/[^/]+)\/?$/.test(url.pathname) || (url.pathname==='/'&&url.hash.startsWith('#/')));
    });
    if(event.notification.data?.chamada){
      if(operational){operational.postMessage({tipo:'ABRIR_CHAMADOS'});await operational.focus();}
      else await self.clients.openWindow('/entrar#/notices');
      return;
    }
    if (operational) await operational.focus();
    else await self.clients.openWindow('/entrar');
  })());
});
