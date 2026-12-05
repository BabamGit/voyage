// Photos de lieux depuis Wikipédia / Wikimedia Commons (gratuit, sans clé, CORS ouvert).
// Best effort : en cas d'échec ou de limite de débit, l'app affiche une vignette illustrée.
const cache = new Map();
const LS = 'voyage.photos.v1';
let saved = {};
try { saved = JSON.parse(localStorage.getItem(LS)) || {}; } catch { saved = {}; }

async function getJson(url) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 8000);
  try {
    const r = await fetch(url, { signal: ctrl.signal });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.json();
  } finally { clearTimeout(t); }
}

const norm = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

async function fromWikipedia(tag) {
  const m = /^([a-z-]{2,12}):(.+)$/.exec(tag);
  if (!m) return '';
  const d = await getJson(`https://${m[1]}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(m[2].replace(/ /g, '_'))}`);
  return d.thumbnail?.source || d.originalimage?.source || '';
}

async function fromWikidata(q) {
  if (!/^Q\d+$/.test(q)) return '';
  const d = await getJson(`https://www.wikidata.org/w/api.php?action=wbgetclaims&entity=${q}&property=P18&format=json&origin=*`);
  const file = d.claims?.P18?.[0]?.mainsnak?.datavalue?.value;
  return file ? `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(file)}?width=640` : '';
}

// Recherche géographique : seulement si une page proche porte (presque) le même nom
async function fromGeo(name, lat, lon) {
  const d = await getJson(`https://fr.wikipedia.org/w/api.php?action=query&generator=geosearch&ggscoord=${lat}|${lon}&ggsradius=150&ggslimit=8&prop=pageimages&piprop=thumbnail&pithumbsize=640&format=json&origin=*`);
  const n = norm(name);
  if (n.length < 4) return '';
  for (const p of Object.values(d.query?.pages || {})) {
    const t = norm(p.title);
    const src = p.thumbnail?.source || '';
    if (!src || /\.svg|logo|blason|flag|drapeau/i.test(src)) continue;
    const close = t === n || (t.startsWith(n) && t.length <= n.length + 14) || (n.startsWith(t) && t.length >= 6);
    if (close) return src;
  }
  return '';
}

export async function findPhoto({ wikipedia, wikidata, name, lat, lon }) {
  const key = wikipedia || wikidata || `${name}|${lat?.toFixed?.(4)},${lon?.toFixed?.(4)}`;
  if (key in saved) return saved[key];
  if (cache.has(key)) return cache.get(key);
  const p = (async () => {
    let url = '';
    try {
      if (wikipedia) url = await fromWikipedia(wikipedia);
      if (!url && wikidata) url = await fromWikidata(wikidata);
      if (!url && name && Number.isFinite(lat)) url = await fromGeo(name, lat, lon);
      saved[key] = url; // on mémorise aussi « pas de photo »
      const keys = Object.keys(saved);
      if (keys.length > 300) delete saved[keys[0]];
      try { localStorage.setItem(LS, JSON.stringify(saved)); } catch { /* quota */ }
    } catch { /* réseau / limite : on réessaiera plus tard */ }
    return url;
  })();
  cache.set(key, p);
  return p;
}
