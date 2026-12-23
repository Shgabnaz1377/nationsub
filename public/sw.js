/* NationSub service worker: the page itself works offline once it has been opened (models are kept by the app in
 * their own cache, see src/lib/modelCache.ts). Same-origin files only; nothing else is touched.
 *  - the page (navigation): network first, so an update shows at once; the saved copy when offline
 *  - hashed build files (/assets/…): cache first, kept when first used (the 27 MB speech runtime too)
 * Old versions' caches are removed when a new version takes over. */
const VERSION = new URL(self.location.href).searchParams.get('v') || 'dev'
const CACHE = `nationsub-app-${VERSION}`

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(['./'])).then(() => self.skipWaiting()))
})

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('nationsub-app-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (e) => {
  const req = e.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (url.origin !== self.location.origin) return // models, AI providers: never through here
  const scope = new URL(self.registration.scope)
  if (!url.pathname.startsWith(scope.pathname)) return
  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put('./', copy)) }
          return res
        })
        .catch(() => caches.open(CACHE).then((c) => c.match('./')).then((r) => r || Response.error())),
    )
    return
  }
  if (url.pathname.includes('/assets/') || url.pathname.endsWith('.svg')) {
    e.respondWith(
      caches.open(CACHE).then((c) =>
        c.match(req).then((hit) => hit || fetch(req).then((res) => {
          if (res.ok && res.type === 'basic') c.put(req, res.clone())
          return res
        })),
      ),
    )
  }
})
