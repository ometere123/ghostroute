/// <reference lib="webworker" />
// GhostRoute service worker (task 35, Requirements 8.x, 15.4). Built by vite-plugin-pwa (injectManifest).
//
// Offline-first rules (architecture.md):
//  - Precache the app shell (JS, CSS, HTML, fonts, illustrations, icons, manifest).
//  - Serve index.html for SPA navigations, but never for /api.
//  - GET /api/routes/*: NetworkFirst with a short network timeout. Journeys read from IndexedDB, so
//    this cache is only a convenience for unauthenticated reads.
//  - Never cache POST/PATCH/DELETE (Workbox only routes GET here, so those always hit the network).
//  - Update flow: the page shows "Reload to update". The new worker waits until it receives
//    SKIP_WAITING from the page, so a journey is never refreshed underneath the traveler.
//
// CACHING DECISION (capability tokens): tokens travel in the Authorization header, not the URL, so a
// cache keyed on URL alone would let one token's response be replayed to another holder of the same
// route URL (for example after a revoke or a different token type). Therefore requests that carry an
// Authorization header are NEVER written to the runtime cache; they go to the network and, offline,
// fail so the app falls back to its own IndexedDB snapshot. Only header-less responses with status 200
// are cached, for at most 1 hour and 30 entries.
//
// MAP TILES: there is deliberately no precache entry or runtime route for third-party tile hosts
// (e.g. OpenStreetMap). A future MapLibre view must not bulk-cache tiles.
import { clientsClaim } from 'workbox-core';
import { ExpirationPlugin } from 'workbox-expiration';
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { NetworkFirst } from 'workbox-strategies';
import type { WorkboxPlugin } from 'workbox-core';

declare const self: ServiceWorkerGlobalScope;

cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);

registerRoute(
  new NavigationRoute(createHandlerBoundToURL('/index.html'), {
    denylist: [/^\/api(\/|$)/],
  }),
);

/** Drops authenticated requests from the cache, and non-200 responses. */
export const noAuthenticatedCaching: WorkboxPlugin = {
  cacheWillUpdate: async ({ request, response }) => {
    if (request.headers.has('Authorization')) return null;
    return response.status === 200 ? response : null;
  },
  cachedResponseWillBeUsed: async ({ request, cachedResponse }) => {
    if (request.headers.has('Authorization')) return null;
    return cachedResponse ?? null;
  },
};

registerRoute(
  ({ url, request }) => request.method === 'GET' && /^\/api\/routes(\/|$)/.test(url.pathname),
  new NetworkFirst({
    cacheName: 'api-routes',
    networkTimeoutSeconds: 4,
    plugins: [
      noAuthenticatedCaching,
      new ExpirationPlugin({ maxEntries: 30, maxAgeSeconds: 60 * 60 }),
    ],
  }),
  'GET',
);

self.addEventListener('message', (event) => {
  if (event.data && (event.data as { type?: string }).type === 'SKIP_WAITING') {
    void self.skipWaiting();
  }
});

// Take control of open pages after an approved update (skipWaiting only runs on user consent).
clientsClaim();
