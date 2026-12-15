/* Always take the newest version when online, so updates show up on their own. Fall back to the saved copy offline. */
const SHELL = ["/", "/app.css", "/web.js", "/app.js",
  "/fonts/cinzel-latin-600-normal.woff2", "/fonts/cinzel-latin-800-normal.woff2", "/fonts/alegreya-sans-latin-400-normal.woff2", "/fonts/alegreya-sans-latin-700-normal.woff2", "/fonts/bricolage-grotesque-latin-500-normal.woff2", "/fonts/bricolage-grotesque-latin-700-normal.woff2", "/fonts/bricolage-grotesque-latin-800-normal.woff2"];
self.addEventListener("install", e => { e.waitUntil(caches.open("shell").then(c => c.addAll(SHELL))); self.skipWaiting(); });
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin || !SHELL.includes(url.pathname)) return;
  e.respondWith(fetch(e.request).then(res => {
    if (res.ok) { const copy = res.clone(); caches.open("shell").then(c => c.put(url.pathname, copy)); }
    return res;
  }).catch(() => caches.match(url.pathname)));
});
