// Service worker simple : app shell en cache + tuiles OSM déjà vues (consultation hors-ligne).
const CACHE = 'voyage-shell-v17'; // v17 : refonte mobile (icônes, manifeste, interface) ; v16 : purge des pages HTML mises en cache à la place de fichiers JS/CSS (écran blanc)
const SHARE = 'voyage-share-v1'; // contenu reçu par le share_target, lu puis effacé par la page
const META = 'voyage-meta-v1'; // petites données partagées avec la page (rappels push)
const TILES = 'voyage-tiles-v1';
const MAX_TILES = 600;
const SHELL = ['./', './index.html', './manifest.webmanifest', './icons/icon-192.png', './icons/icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)));
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE && k !== TILES && k !== META && k !== SHARE).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

// Une réponse HTML n'est acceptable que pour une page (/, /index.html), jamais pour un .js, .css, une image…
const isHtml = (res) => /text\/html/i.test(res.headers.get('content-type') || '');
const htmlAllowed = (url, req) => req.destination === 'document' || /(^|\/)(index\.html)?$/.test(url.pathname);

async function trimTiles() {
  const c = await caches.open(TILES);
  const keys = await c.keys();
  for (let i = 0; i < keys.length - MAX_TILES; i++) await c.delete(keys[i]);
}

// « Partager » → Voyage (PWA installée) : texte / PDF / image gardés en cache, puis ouverture de l'écran d'import
async function receiveShare(req) {
  const back = new URL('./?import=partage', self.registration.scope).href;
  try {
    const form = await req.formData();
    const c = await caches.open(SHARE);
    await c.delete('./__partage/file');
    const str = (k) => String(form.get(k) || '').slice(0, 60000);
    await c.put('./__partage/meta', new Response(JSON.stringify({ subject: str('title'), text: str('text'), url: str('url') }), { headers: { 'content-type': 'application/json' } }));
    const file = form.getAll('file').find((f) => f && typeof f === 'object' && f.size > 0);
    if (file && file.size <= 6 * 1024 * 1024) {
      await c.put('./__partage/file', new Response(file, { headers: { 'content-type': file.type || 'application/octet-stream', 'x-name': encodeURIComponent(String(file.name || 'document').slice(0, 80)) } }));
    }
  } catch { /* écran d'import vide */ }
  return Response.redirect(back, 303);
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method === 'POST' && new URL(req.url).pathname.endsWith('/partage-reservation')) { e.respondWith(receiveShare(req)); return; }
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  if (url.origin === self.location.origin) {
    // API (partage, temps réel) : jamais de cache
    if (url.pathname.includes('/api/')) return;
    // liens de partage /t/<id> : redirection gérée par le serveur, sans intervention du SW
    if (/\/t\/[A-Za-z0-9_-]+\/?$/.test(url.pathname)) return;
    // pages d'auth et textes légaux : jamais de cache (une page /mentions ne doit pas remplacer l'appli)
    if (/^\/(login|setup|connexion|mentions|conditions|confidentialite)(\/|$)/.test(url.pathname) || url.pathname === '/auth.css' || url.pathname === '/ca.crt') return;
    if (req.mode === 'navigate') {
      // réseau d'abord, repli sur le cache hors-ligne (session déjà ouverte sur cet appareil)
      e.respondWith(
        fetch(req)
          .then((res) => {
            if (res.redirected || !res.ok) return res;
            const finalUrl = new URL(res.url);
            if (/\/(login|setup|mentions|conditions|confidentialite)(\/|$)/.test(finalUrl.pathname)) return res;
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put('./index.html', copy));
            return res;
          })
          .catch(async () => (await caches.match('./index.html')) || (await caches.match('./')))
      );
      return;
    }
    // stale-while-revalidate pour les assets ; jamais de HTML sous l'adresse d'un fichier (sinon écran blanc après une mise à jour)
    e.respondWith(
      caches.match(req).then((hit) => {
        const bad = hit && !htmlAllowed(url, req) && isHtml(hit);
        if (bad) caches.open(CACHE).then((c) => c.delete(req));
        const good = bad ? undefined : hit;
        const net = fetch(req)
          .then((res) => {
            if (res.ok && (htmlAllowed(url, req) || !isHtml(res))) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
            return res;
          })
          .catch(() => good || Response.error());
        return good || net;
      })
    );
    return;
  }

  if (url.hostname.endsWith('tile.openstreetmap.org')) {
    e.respondWith(
      caches.open(TILES).then(async (c) => {
        const hit = await c.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok || res.type === 'opaque') { c.put(req, res.clone()); trimTiles(); }
        return res;
      })
    );
  }
  // Nominatim : jamais mis en cache par le SW (cache mémoire côté app)
});

// Clic sur un rappel de vol : ouvre (ou ramène au premier plan) l'application sur la carte d'embarquement
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL(e.notification.data?.url || './', self.registration.scope).href;
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const win = wins.find((w) => w.url.startsWith(self.registration.scope));
    if (win) {
      await win.focus().catch(() => {});
      win.postMessage({ type: 'open', url });
      return;
    }
    await self.clients.openWindow(url);
  })());
});

// Rappel envoyé par le serveur (Web Push) : affiché même si l'application est fermée
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { body: e.data?.text?.() || '' }; }
  e.waitUntil((async () => {
    // mémorise le déclenchement : la page ne refera pas la même notification
    if (d.id && d.key) await caches.open(META).then((c) => c.put(`./__fired/${encodeURIComponent(d.id)}`, new Response(d.key))).catch(() => {});
    await self.registration.showNotification(d.title || 'Voyage', {
      body: d.body || '', tag: d.tag || 'voyage', renotify: true, requireInteraction: d.kind !== 'changes',
      icon: './icons/icon-192.png', badge: './icons/icon-192.png', vibrate: [120, 60, 120],
      data: { url: d.url || './' },
      actions: d.hasPass ? [{ action: 'open', title: 'Carte d’embarquement' }] : [],
    });
    for (const c of await self.clients.matchAll({ type: 'window', includeUncontrolled: true })) c.postMessage({ type: 'fired', id: d.id, key: d.key });
  })());
});

// Abonnement renouvelé par le navigateur : on renvoie le nouveau au serveur avec les rappels connus
self.addEventListener('pushsubscriptionchange', (e) => {
  e.waitUntil((async () => {
    const hit = await (await caches.open(META)).match('./__push-device');
    if (!hit) return;
    const saved = await hit.json();
    const sub = e.newSubscription || await self.registration.pushManager.subscribe(e.oldSubscription?.options || { userVisibleOnly: true });
    await fetch(saved.url, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ subscription: sub.toJSON(), reminders: saved.reminders.filter((r) => r.until > Date.now()), follow: saved.follow || [], prefs: saved.prefs }) });
  })().catch(() => {}));
});

// Déconnexion : vider les caches pour ne pas laisser de pages protégées
self.addEventListener('message', (e) => {
  if (e.data?.type !== 'clear-caches') return;
  e.waitUntil((async () => {
    const keys = await caches.keys();
    // les tuiles de carte ne sont pas liées au compte : les effacer bloque longtemps la déconnexion
    await Promise.all(keys.filter((k) => k !== TILES).map((k) => caches.delete(k)));
    const clients = await self.clients.matchAll({ type: 'window' });
    for (const c of clients) c.postMessage({ type: 'caches-cleared' });
  })());
});
