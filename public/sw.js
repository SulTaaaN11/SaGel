/* SaGel Service Worker — Static assets only; strict NetworkOnly for APIs, student data, & Supabase */
const CACHE_NAME = 'sagel-static-v2';

const PRECACHE_ASSETS = [
  '/offline.html',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/apple-touch-icon.png',
  '/brand/sagel-logo.png',
  '/brand/sultex-logo.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_ASSETS))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

function isDynamicOrSensitiveRequest(request, url) {
  if (url.origin !== self.location.origin) return true;
  if (url.pathname.startsWith('/api/')) return true;
  if (url.pathname.startsWith('/admin')) return true;
  if (url.pathname === '/sw.js' || url.pathname === '/manifest.webmanifest') return true;

  const cacheControl = request.headers.get('cache-control') || '';
  if (cacheControl.toLowerCase().includes('no-store')) return true;

  if (
    request.headers.has('rsc') ||
    request.headers.has('next-router-state-tree') ||
    request.headers.has('next-router-prefetch')
  ) {
    return true;
  }

  return false;
}

function isStaticAsset(url) {
  return (
    url.pathname.startsWith('/_next/static/') ||
    url.pathname.startsWith('/icons/') ||
    url.pathname.startsWith('/brand/') ||
    /\.(?:js|css|png|jpg|jpeg|svg|webp|ico|woff2?)$/i.test(url.pathname)
  );
}

self.addEventListener('fetch', (event) => {
  const { request } = event;

  if (request.method !== 'GET') {
    return;
  }

  const url = new URL(request.url);

  // Never cache cross-origin Supabase Auth/REST/Realtime calls
  if (url.origin !== self.location.origin) {
    return;
  }

  // Strict NetworkOnly with no-store for APIs, admin, student/auth checks, and RSC data flights
  if (isDynamicOrSensitiveRequest(request, url)) {
    event.respondWith(
      fetch(new Request(request, { cache: 'no-store' })).catch(() => {
        if (url.pathname.startsWith('/api/')) {
          return new Response(
            JSON.stringify({
              ok: false,
              code: 'OFFLINE',
              message: 'لا يوجد اتصال بالإنترنت حالياً. يرجى المحاولة عند عودة الشبكة.',
            }),
            {
              status: 503,
              headers: {
                'Content-Type': 'application/json; charset=utf-8',
                'Cache-Control': 'no-store',
              },
            },
          );
        }
        return caches.match('/offline.html');
      }),
    );
    return;
  }

  // Static versioned assets only
  if (isStaticAsset(url)) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request).then((res) => {
          if (res && res.ok && res.type === 'basic') {
            const copy = res.clone();
            void caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return res;
        });
      }),
    );
    return;
  }

  // HTML page navigation: always NetworkFirst (no-store) so live SSR/auth state stays current; offline fallback only on network failure
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(new Request(request, { cache: 'no-store' })).catch(async () => {
        const offline = await caches.match('/offline.html');
        return (
          offline ||
          new Response('Offline', {
            status: 503,
            headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
          })
        );
      }),
    );
  }
});
