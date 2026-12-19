/*
 * OfflineQR student app service worker. Scope: /student.
 * - Precaches the app shell (every student page) and the hashed scripts, styles and fonts those pages use,
 *   including the scanner bundle, so the app opens and scans with no signal.
 * - Never caches API responses: the API is on another origin and every request here is same-origin GET only.
 * - Pages are network-first (short timeout) so a new deploy is picked up as soon as the phone is online.
 * - A new worker takes over as soon as it is installed; open pages are not reloaded, so a scan is never interrupted.
 * Bump VERSION when this file changes in a way that needs old caches dropped.
 */
const VERSION = "hf989f44b";
const SHELL = `student-shell-${VERSION}`;
const STATIC = `student-static-${VERSION}`;
const ROUTES = ["/student", "/student/scan", "/student/history", "/student/settings", "/student/attendance", "/student/attendance/course", "/student/portals", "/student/profile", "/student/receipt", "/student/sign-in", "/student/password", "/student/enrol", "/student/install"];
const FILES = ["/student-silk.webp", "/student-manifest.json", "/student-icon-180.png", "/student-icon-192.png", "/student-icon-512.png"];
const ASSET_PATTERN = /\/_next\/static\/[^"'\\\s)]+\.(?:js|css|woff2?)/g;
const PAGE_TIMEOUT_MS = 9000;
const STATIC_SOFT_LIMIT = 150;

async function precache() {
  const shell = await caches.open(SHELL);
  const statics = await caches.open(STATIC);
  const assets = new Set();
  await Promise.all(ROUTES.map(async (route) => {
    try {
      const response = await fetch(route, { cache: "reload", credentials: "same-origin" });
      if (!response.ok || response.redirected) return;
      const html = await response.clone().text();
      for (const match of html.match(ASSET_PATTERN) || []) assets.add(match);
      await shell.put(route, response);
    } catch { /* offline during install: the page is cached on first visit instead */ }
  }));
  await Promise.all([...assets, ...FILES].map(async (url) => {
    try {
      if (await statics.match(url)) return;
      const response = await fetch(url, { credentials: "same-origin" });
      if (response.ok) await statics.put(url, response);
    } catch { /* fetched and cached when first used */ }
  }));
  return assets;
}

async function pruneStatic(current) {
  const statics = await caches.open(STATIC);
  const keys = await statics.keys();
  if (keys.length <= STATIC_SOFT_LIMIT) return;
  await Promise.all(keys.filter((request) => {
    const path = new URL(request.url).pathname;
    return path.startsWith("/_next/static/") && !current.has(path);
  }).map((request) => statics.delete(request)));
}

self.addEventListener("install", (event) => {
  // Take over as soon as the new files are saved, so a phone never keeps showing an old version. An open page keeps
  // running its current scripts until it is next opened, so a scan in progress is not interrupted.
  self.skipWaiting();
  event.waitUntil(precache());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keep = new Set([SHELL, STATIC]);
    const names = await caches.keys();
    await Promise.all(names.filter((name) => name.startsWith("student-") && !keep.has(name)).map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener("message", (event) => {
  const type = event.data && event.data.type;
  if (type === "skip-waiting") self.skipWaiting();
  else if (type === "refresh-shell") event.waitUntil(precache().then(pruneStatic).catch(() => undefined));
});

// Background Sync: wake any open page so it uploads saved scans. The worker holds no sign-in token by design.
self.addEventListener("sync", (event) => {
  if (event.tag !== "student-proofs") return;
  event.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
    clients.forEach((client) => client.postMessage({ type: "sync-proofs" }));
  }));
});

function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), ms);
    promise.then((value) => { clearTimeout(timer); resolve(value); }, (error) => { clearTimeout(timer); reject(error); });
  });
}

async function pageResponse(request, url, event) {
  const cache = await caches.open(SHELL);
  const key = url.pathname.replace(/\/$/, "") || "/student";
  try {
    const response = await withTimeout(fetch(request), PAGE_TIMEOUT_MS);
    if (response.ok && !response.redirected && ROUTES.includes(key)) event.waitUntil(cache.put(key, response.clone()));
    return response;
  } catch {
    return (await cache.match(key)) || (await cache.match("/student")) || Response.error();
  }
}

async function staticResponse(request) {
  const cache = await caches.open(STATIC);
  const hit = await cache.match(request);
  if (hit) return hit;
  const response = await fetch(request);
  if (response.ok) await cache.put(request, response.clone());
  return response;
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;           // the API and the room beacon are never touched
  if (request.headers.has("authorization")) return;
  if (request.headers.get("RSC") || url.searchParams.has("_rsc")) return; // client navigation payloads come from the network
  if (url.pathname.startsWith("/_next/static/") || FILES.includes(url.pathname)) { event.respondWith(staticResponse(request)); return; }
  if (request.mode === "navigate" && (url.pathname === "/student" || url.pathname.startsWith("/student/"))) { event.respondWith(pageResponse(request, url, event)); }
});
