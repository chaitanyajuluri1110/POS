const CACHE_PREFIX = "saree-pos-";
const SHELL_CACHE = `${CACHE_PREFIX}shell-v1`;
const STATIC_CACHE = `${CACHE_PREFIX}static-v1`;
const SCAN_URL = new URL("/scan", self.location.origin).toString();

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      try {
        const response = await fetch(SCAN_URL, { cache: "reload" });
        if (response.ok) {
          const shellCache = await caches.open(SHELL_CACHE);
          await shellCache.put(SCAN_URL, response.clone());

          const html = await response.text();
          const staticPaths = [
            ...new Set(
              [...html.matchAll(/(?:src|href)=["']([^"']*\/_next\/static\/[^"']+)["']/g)]
                .map((match) => new URL(match[1], self.location.origin).toString()),
            ),
          ];
          const staticCache = await caches.open(STATIC_CACHE);
          await Promise.all(
            staticPaths.map(async (assetUrl) => {
              try {
                const assetResponse = await fetch(assetUrl);
                if (assetResponse.ok) {
                  await staticCache.put(assetUrl, assetResponse);
                }
              } catch (error) {
                console.warn("Could not precache a scan app asset.", error);
              }
            }),
          );
        }
      } catch (error) {
        console.warn("Could not precache the scan app shell.", error);
      }

      await self.skipWaiting();
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const cacheNames = await caches.keys();
      await Promise.all(
        cacheNames
          .filter(
            (cacheName) =>
              cacheName.startsWith(CACHE_PREFIX) &&
              cacheName !== SHELL_CACHE &&
              cacheName !== STATIC_CACHE,
          )
          .map((cacheName) => caches.delete(cacheName)),
      );
      await self.clients.claim();
    })(),
  );
});

function serveStaticAsset(request, event) {
  const cachePromise = caches.open(STATIC_CACHE);
  const updatePromise = cachePromise
    .then((cache) =>
      fetch(request).then(async (response) => {
        if (response.ok) {
          await cache.put(request, response.clone());
        }
        return response;
      }),
    )
    .catch(() => null);
  event.waitUntil(updatePromise.then(() => undefined));

  return cachePromise
    .then((cache) => cache.match(request))
    .then((cachedResponse) => cachedResponse || updatePromise)
    .then(
      (response) =>
        response || new Response("Asset unavailable offline.", { status: 503 }),
    );
}

function serveScanNavigation(request, event) {
  const cachePromise = caches.open(SHELL_CACHE);
  const updatePromise = cachePromise
    .then((cache) =>
      fetch(request).then(async (response) => {
        if (response.ok) {
          await cache.put(SCAN_URL, response.clone());
        }
        return response;
      }),
    )
    .catch(() => null);
  event.waitUntil(updatePromise.then(() => undefined));

  return cachePromise
    .then((cache) => cache.match(SCAN_URL, { ignoreVary: true }))
    .then((cachedResponse) => cachedResponse || updatePromise)
    .then(async (response) => {
      if (response) return response;
      const shellCache = await cachePromise;
      return (
        (await shellCache.match(SCAN_URL, { ignoreVary: true })) ||
        new Response(
          "POS is not available offline yet. Open /scan while online first.",
          {
            status: 503,
            headers: { "Content-Type": "text/plain; charset=utf-8" },
          },
        )
      );
    });
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(serveStaticAsset(request, event));
    return;
  }

  if (
    request.mode === "navigate" &&
    (url.pathname === "/scan" || url.pathname === "/scan/")
  ) {
    event.respondWith(serveScanNavigation(request, event));
  }
});
