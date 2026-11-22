const CACHE_NAME = "offlineqr-faculty-shell-v3";
const API_CACHE = "offlineqr-api-v1";
const APP_ROUTES = ["/dashboard", "/classes", "/attendance", "/records", "/settings", "/admin", "/admin/students", "/admin/devices", "/admin/faculty", "/login"];
const API_PREFIXES = ["/api/v1/faculty/", "/api/v1/admin/"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      // One failing route (for example a redirect) must not abort the whole install.
      .then((cache) => Promise.all(APP_ROUTES.map((route) => cache.add(route).catch(() => undefined))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME && key !== API_CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

// Signing out must not leave private API responses behind.
self.addEventListener("message", (event) => {
  if (event.data === "clear-api-cache") event.waitUntil(caches.delete(API_CACHE));
});

function isApiGet(request, url) {
  return request.method === "GET" && url.origin !== self.location.origin &&
    API_PREFIXES.some((prefix) => url.pathname.startsWith(prefix)) && !url.pathname.includes("/auth/");
}

/** Last cached API response, marked so the page can show it as stale rather than live. */
async function staleApiResponse(request) {
  const cached = await caches.open(API_CACHE).then((cache) => cache.match(request.url));
  if (!cached) return null;
  const headers = new Headers(cached.headers);
  headers.set("X-OQR-Stale", "1");
  headers.set("X-OQR-Cached-At", cached.headers.get("X-OQR-Cached-At") || "");
  return new Response(await cached.blob(), { status: cached.status, statusText: cached.statusText, headers });
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);

  if (isApiGet(request, url)) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const headers = new Headers(response.headers);
            headers.set("X-OQR-Cached-At", String(Date.now()));
            const copy = response.clone();
            event.waitUntil(copy.blob().then((blob) => caches.open(API_CACHE).then((cache) => cache.put(request.url, new Response(blob, { status: copy.status, headers })))));
          }
          return response;
        })
        .catch(async () => (await staleApiResponse(request)) || Response.error()),
    );
    return;
  }

  if (
    request.method !== "GET" ||
    url.origin !== self.location.origin ||
    url.pathname === "/" ||
    url.pathname.startsWith("/api/") ||
    url.pathname.startsWith("/_next/webpack-hmr")
  ) {
    return;
  }

  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response.ok && response.type === "basic") {
          const copy = response.clone();
          event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)));
        }
        return response;
      })
      .catch(async () => {
        const cached = await caches.match(request);
        if (cached) return cached;
        if (request.mode === "navigate") {
          const fallback = url.pathname.startsWith("/admin") ? "/admin" : "/attendance";
          return (await caches.match(url.pathname)) || (await caches.match(fallback)) || Response.error();
        }
        return Response.error();
      }),
  );
});
