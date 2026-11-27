/* Offline cache so the game works with no connection once it has been opened once (needs http/https hosting). */
var CACHE = "mtg-arena-v1";
var FILES = ["./", "index.html", "manifest.webmanifest", "css/styles.css", "js/zip.js", "js/utils.js", "js/assets/land-art.js",
  "js/cards.js", "js/commander.js", "js/engine.js", "js/ai.js", "js/ui.js", "icons/icon-192.png", "icons/icon-512.png"];
self.addEventListener("install", function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(FILES); }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener("activate", function (e) {
  e.waitUntil(caches.keys().then(function (ks) {
    return Promise.all(ks.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});
self.addEventListener("fetch", function (e) {
  if (e.request.method !== "GET") { return; }
  e.respondWith(fetch(e.request).then(function (r) {
    var copy = r.clone(); caches.open(CACHE).then(function (c) { c.put(e.request, copy); }); return r;
  }).catch(function () { return caches.match(e.request); }));
});
