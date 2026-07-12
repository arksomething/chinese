const SW_CACHE = "mandarin-reader-v2";

const CORE_ASSETS = ["/", "/manifest.webmanifest", "/icon.svg"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(SW_CACHE).then((cache) => {
      return cache.addAll(CORE_ASSETS);
    }).then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    Promise.all([
      caches.keys().then((keys) =>
        Promise.all(
          keys.map((key) => {
            if (key !== SW_CACHE) {
              return caches.delete(key);
            }
            return Promise.resolve();
          }),
        ),
      ),
      self.clients.claim(),
    ]),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;

  if (request.method !== "GET") {
    return;
  }

  const url = new URL(request.url);
  const isSameOrigin = url.origin === self.location.origin;

  if (!isSameOrigin) {
    return;
  }

  event.respondWith(
    (async () => {
      if (request.mode === "navigate") {
        try {
          const response = await fetch(request);
          const cache = await caches.open(SW_CACHE);
          cache.put("/", response.clone());
          return response;
        } catch {
          const fallback = await caches.match("/");
          return fallback || Response.error();
        }
      }

      const shouldCacheStatic =
        request.destination === "style" ||
        request.destination === "script" ||
        request.destination === "font" ||
        request.destination === "image" ||
        url.pathname.startsWith("/_next/static") ||
        url.pathname === "/manifest.webmanifest" ||
        url.pathname === "/icon.svg" ||
        url.pathname === "/cedict_ts.u8";

      if (!shouldCacheStatic) {
        return fetch(request);
      }

      const cache = await caches.open(SW_CACHE);
      const cached = await caches.match(request);
      if (cached) {
        return cached;
      }

      try {
        const response = await fetch(request);
        cache.put(request, response.clone());
        return response;
      } catch {
        return cached || Response.error();
      }
    })(),
  );
});
