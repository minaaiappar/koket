// Cachar appens filer så att den startar utan nät. Produktuppslag mot Open Food Facts cachas inte.
// N05: samma fil fungerar både som test (/koket/test/) och, efter produktionssättning, i roten (/koket/).
// Rollen avgörs av service workerns omfång. Varje roll rör BARA cacheminnen med sitt eget prefix,
// och produktionsrollen hanterar inte förfrågningar under test/ (de tillhör testversionens omfång).
const SCOPE = new URL(self.registration.scope);
const IS_TEST = SCOPE.pathname.endsWith('/test/');
const PREFIX = IS_TEST ? 'koket-002-test-' : 'koket-002-v';
const CACHE = PREFIX + '16';
const FILES = ['./', 'index.html', 'app.js', 'core.js', 'style.css', 'manifest.webmanifest', 'icon.svg', 'recipes.js', 'recipes-core.js'];
const TEST_PATH = new URL('test/', SCOPE).pathname;
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES))); self.skipWaiting(); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith(PREFIX) && k !== CACHE).map(k => caches.delete(k)))));
  self.clients.claim();
});
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (u.origin !== location.origin || e.request.method !== 'GET') return;
  if (!IS_TEST && u.pathname.startsWith(TEST_PATH)) return; // testversionens filer hamnar aldrig i produktionens cache
  // Nät först (nya versioner), cache som reserv offline.
  e.respondWith(fetch(e.request).then(r => { const c = r.clone(); caches.open(CACHE).then(ch => ch.put(e.request, c)); return r; }).catch(() => caches.match(e.request)));
});
