/* Service worker: answer from the copy already on the device, refresh it behind.
 *
 * GitHub Pages lets a browser keep a file for ten minutes, then every file costs a
 * round trip again, and its edge sometimes sits on a request for seconds. So pages
 * and their static files (CSS, scripts, fonts, images) are served from this cache
 * at once and re-fetched in the background; the next view gets the new copy.
 *
 * NOT cached here, always straight from the network: data (json, csv, txt), video,
 * anything on another host, and any page opened with a query other than ?v=.
 * The numbers on the stats pages come from those data files, so they are never stale.
 *
 * To switch this off: replace the body with
 *   self.addEventListener('install',()=>self.skipWaiting());
 *   self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(k=>Promise.all(k.map(c=>caches.delete(c)))).then(()=>self.registration.unregister())));
 */
var CACHE = "site-v1";
var STATIC = /\.(?:css|js|woff2|png|webp|avif|jpe?g|svg|ico)$/;

self.addEventListener("install", function () { self.skipWaiting(); });
self.addEventListener("activate", function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

function onlyV(url) {
  var n = 0, ok = true;
  url.searchParams.forEach(function (_, k) { n++; if (k !== "v") ok = false; });
  return ok && n <= 1;
}

// Keep one copy per path: a new ?v= replaces the old one instead of piling up.
function store(cache, req, res, url) {
  return cache.put(req, res).then(function () {
    if (!url.search) return;
    return cache.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) {
        var u = new URL(k.url);
        return u.pathname === url.pathname && u.search !== url.search;
      }).map(function (k) { return cache.delete(k); }));
    });
  });
}

self.addEventListener("fetch", function (e) {
  var req = e.request;
  if (req.method !== "GET" || req.headers.has("range")) return;
  var url = new URL(req.url);
  if (url.origin !== self.location.origin || !onlyV(url)) return;
  var path = url.pathname;
  var page = req.mode === "navigate" && (path.slice(-1) === "/" || /\.html$/.test(path));
  if (!page && !STATIC.test(path)) return;
  if (path === "/sw.js") return;

  e.respondWith(caches.open(CACHE).then(function (cache) {
    return cache.match(req).then(function (hit) {
      // `no-cache` makes the refresh a conditional request: an unchanged file costs
      // a 304, and a changed one is never hidden by the browser's ten-minute copy.
      var fresh = fetch(req.url, { cache: "no-cache", credentials: "same-origin" }).then(function (res) {
        if (res && res.ok && res.type === "basic" && !res.redirected) {
          return store(cache, req, res.clone(), url).then(function () { return res; });
        }
        return res;
      });
      if (hit) { e.waitUntil(fresh.catch(function () {})); return hit; }
      return fresh;
    });
  }));
});
