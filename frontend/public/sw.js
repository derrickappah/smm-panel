// Service Worker for offline support and caching
const CACHE_NAME = 'boostup-gh-v8';
const RUNTIME_CACHE = 'boostup-gh-runtime-v8';

// Assets to cache on install (never precache '/' HTML because CRA hashed CSS/JS filenames change every deploy)
const PRECACHE_ASSETS = [
  '/favicon.png',
  '/favicon.svg',
];

// Install event - cache static assets
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => {
        console.log('[Service Worker] Caching static assets');
        return cache.addAll(PRECACHE_ASSETS);
      })
      .catch((error) => {
        console.error('[Service Worker] Cache install failed:', error);
      })
  );
  self.skipWaiting();
});

// Activate event - clean up old caches
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((cacheNames) => {
      return Promise.all(
        cacheNames
          .filter((cacheName) => {
            return cacheName !== CACHE_NAME && cacheName !== RUNTIME_CACHE;
          })
          .map((cacheName) => {
            console.log('[Service Worker] Deleting old cache:', cacheName);
            return caches.delete(cacheName);
          })
      );
    })
  );
  self.clients.claim();
});

// Fetch event - serve from cache, fallback to network
self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // Skip non-GET requests
  if (request.method !== 'GET') {
    return;
  }

  // Skip API calls and external resources
  if (url.pathname.startsWith('/api/') || 
      url.origin !== self.location.origin ||
      url.pathname.includes('_next') ||
      url.pathname.includes('vercel')) {
    return;
  }

  // Strategy: Cache First for static assets, Network First (no HTTP cache) for HTML
  if (request.destination === 'document' || request.mode === 'navigate') {
    // HTML: Always bypass browser HTTP cache so new deployments resolve updated chunk hashes
    event.respondWith(
      fetch(request, { cache: 'no-store' })
        .then((response) => {
          if (response && response.status === 200) {
            const responseToCache = response.clone();
            caches.open(RUNTIME_CACHE).then((cache) => {
              cache.put(request, responseToCache);
            });
          }
          return response;
        })
        .catch(() => {
          return caches.match(request).then((cachedResponse) => {
            if (cachedResponse) {
              return cachedResponse;
            }
            // Fallback to index.html for SPA routing
            return caches.match('/').then((fallback) => {
              return fallback || new Response('Offline — please refresh when connected.', {
                status: 503,
                headers: { 'Content-Type': 'text/plain; charset=utf-8' },
              });
            });
          });
        })
    );
  } else {
    // manifest.json: Network First (always get latest version)
    if (url.pathname === '/manifest.json') {
      event.respondWith(
        fetch(request)
          .then((response) => {
            // Don't cache manifest.json to ensure latest version
            return response;
          })
          .catch(() => {
            // Fallback to cache only if network fails
            return caches.match(request).then((cached) => cached || Response.error());
          })
      );
      return;
    }

    const isJsOrCss = url.pathname.endsWith('.js') || url.pathname.endsWith('.css');

    // Static assets: Cache First, fallback to network
    event.respondWith(
      caches.match(request)
        .then((cachedResponse) => {
          if (cachedResponse) {
            const cachedType = cachedResponse.headers.get('content-type') || '';
            // Evict corrupted/404 text or HTML entries if accidentally cached for JS/CSS
            if (isJsOrCss && (cachedType.includes('text/html') || cachedType.includes('text/plain'))) {
              caches.open(RUNTIME_CACHE).then((cache) => cache.delete(request));
            } else {
              return cachedResponse;
            }
          }
          return fetch(request).then((response) => {
            // Don't cache non-200 or non-basic responses
            if (!response || response.status !== 200 || response.type !== 'basic') {
              return response;
            }
            const contentType = response.headers.get('content-type') || '';
            if (isJsOrCss && (contentType.includes('text/html') || contentType.includes('text/plain'))) {
              return response;
            }
            const responseToCache = response.clone();
            caches.open(RUNTIME_CACHE).then((cache) => {
              cache.put(request, responseToCache);
            });
            return response;
          });
        })
        .catch(() => {
          // Return a placeholder for failed image requests
          if (request.destination === 'image') {
            return new Response(
              '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><rect width="200" height="200" fill="#f3f4f6"/></svg>',
              { headers: { 'Content-Type': 'image/svg+xml' } }
            );
          }
          return Response.error();
        })
    );
  }
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

// Background sync for offline actions (if needed in future)
self.addEventListener('sync', (event) => {
  if (event.tag === 'sync-orders') {
    event.waitUntil(
      // Handle background sync
      console.log('[Service Worker] Background sync:', event.tag)
    );
  }
});

// Push notifications (if needed in future)
self.addEventListener('push', (event) => {
  const data = event.data ? event.data.json() : {};
  const title = data.title || 'BoostUp GH';
  const options = {
    body: data.body || 'You have a new notification',
    icon: '/favicon.svg',
    badge: '/favicon.svg',
  };

  event.waitUntil(
    self.registration.showNotification(title, options)
  );
});

// Notification click handler
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    clients.openWindow('/')
  );
});

