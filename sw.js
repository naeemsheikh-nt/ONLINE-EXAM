// Online Exam service worker
// - the app opens fast: page from the network if it answers within 1.2 s, otherwise the saved copy
// - icons, fonts, KaTeX: saved on the phone after the first visit (no repeat downloads)
// - study content saved by the page itself lives in 'oe-data-*' and is kept across updates
// - exam answers, results and logins (POST to Apps Script) always go straight to the server
const CACHE = 'oe-shell-202612272200';
const SHELL = ['./', './index.html', './manifest.webmanifest', './icons/student-192.png', './icons/student-512.png'];
const STATIC = 'oe-static-v1'; // letters (fonts) and the formula tool: kept across updates, never downloaded again
const KX = 'https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/';
const STATIC_HOSTS = ['fonts.googleapis.com', 'fonts.gstatic.com', 'cdn.jsdelivr.net'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE)
    .then(c => Promise.all(SHELL.map(u => c.add(u).catch(() => {})))) // a missing icon must not stop the install
    .then(() => self.skipWaiting()));
  // formula tool ready before the first formula is needed; does not hold up the install
  caches.open(STATIC).then(c => ['katex.min.css', 'katex.min.js', 'contrib/auto-render.min.js'].forEach(f => c.match(KX + f).then(h => h || c.add(KX + f)).catch(() => {}))).catch(() => {});
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(k => Promise.all(k.filter(x => x !== CACHE && x !== STATIC && !x.startsWith('oe-data-')).map(x => caches.delete(x))))
    .then(() => self.clients.claim()));
});

const timeout = (p, ms) => new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('timeout')), ms); p.then(r => { clearTimeout(t); res(r); }, e => { clearTimeout(t); rej(e); }); });

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return; // API (POST) goes straight to the network
  const u = new URL(req.url);
  if (u.hostname.includes('script.google') || u.hostname.includes('googleusercontent')) return;
  if (u.pathname.includes('/__oe_data/')) return; // page-side data cache, never fetched

  const isDoc = req.mode === 'navigate' || req.destination === 'document';
  const sameOrigin = u.origin === self.location.origin;
  if (!isDoc && !sameOrigin && !STATIC_HOSTS.includes(u.hostname)) return;

  e.respondWith(caches.open(sameOrigin || isDoc ? CACHE : STATIC).then(async c => {
    const hit = await c.match(req, { ignoreSearch: isDoc }) || (isDoc && !u.pathname.includes('/teacher') ? await c.match('./index.html') || await c.match('./') : null);
    if (hit && !sameOrigin && !isDoc && hit.type !== 'opaque') return hit; // fonts and formulas never change at the same address
    const net = fetch(req).then(r => { if (r && (r.ok || r.type === 'opaque')) c.put(req, r.clone()); return r; });
    if (isDoc) {
      // fresh page when the internet is good, saved page when it is slow or off
      try { return await timeout(net, hit ? 1200 : 15000); }
      catch (err) { if (hit) { net.catch(() => {}); return hit; } return net; }
    }
    if (hit) { net.catch(() => {}); return hit; } // assets: saved copy now, update quietly
    return net;
  }));
});
