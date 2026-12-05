// Idées d'activités pour une destination, depuis Wikivoyage (gratuit, sans clé, CORS ouvert, CC BY-SA).
// Les fiches « À voir » / « À faire » ({{voir}}, {{faire}} ; en anglais {{see}}, {{do}}) de l'article de la
// destination et des articles proches. Ni IA ni clé : du contenu de guide rédigé par des voyageurs.

const KINDS = { voir: 'voir', faire: 'faire', see: 'voir', do: 'faire' };
const LS = 'voyage.sugg.v1';
const TTL = 7 * 864e5;
const mem = new Map();

const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
export const suggestionKey = norm;

/** Découpe « a|b=c|[[x|y]]|{{t|u}} » au niveau 0 (liens et modèles imbriqués respectés). */
function splitParams(s) {
  const out = [];
  let depthT = 0, depthL = 0, cur = '';
  for (let i = 0; i < s.length; i++) {
    const two = s.slice(i, i + 2);
    if (two === '{{') { depthT++; cur += two; i++; continue; }
    if (two === '}}' && depthT) { depthT--; cur += two; i++; continue; }
    if (two === '[[') { depthL++; cur += two; i++; continue; }
    if (two === ']]' && depthL) { depthL--; cur += two; i++; continue; }
    if (s[i] === '|' && !depthT && !depthL) { out.push(cur); cur = ''; continue; }
    cur += s[i];
  }
  out.push(cur);
  return out;
}

/** Wikitexte → texte simple (liens, gras, modèles courants, références, balises). */
export function cleanWiki(s) {
  let t = String(s || '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<ref[^>]*\/>/gi, '')
    .replace(/<ref[^>]*>[\s\S]*?<\/ref>/gi, '');
  // modèles, du plus intérieur au plus extérieur
  for (let k = 0; k < 8 && /\{\{[^{}]*\}\}/.test(t); k++) {
    t = t.replace(/\{\{([^{}]*)\}\}/g, (_, body) => {
      const [name, ...args] = body.split('|').map((x) => x.trim());
      const pos = args.filter((a) => !/^[\w ]+=/.test(a));
      const n = name.toLowerCase();
      if (['unité', 'unite', 'prix', 'heure', 'nombre', 'formatnum', 'nobr', 'nowrap', 'date'].includes(n)) return pos.join(' ');
      if (['lang', 'langue', 'w', 'lien', 'nom local', 'citation', 'japonais'].includes(n)) return pos[pos.length - 1] || '';
      if (n === 's' || n === 'sp' || n === 'siècle') return (pos[0] || '') + 'e siècle';
      return '';
    });
  }
  t = t
    .replace(/\[\[(?:fichier|file|image|catégorie|category):[^\]]*\]\]/gi, '')
    .replace(/\[\[[^\]|]*\|([^\]]*)\]\]/g, '$1')
    .replace(/\[\[([^\]]*)\]\]/g, '$1')
    .replace(/\[https?:\/\/\S+\s+([^\]]+)\]/g, '$1')
    .replace(/\[https?:\/\/[^\]\s]+\]/g, '')
    .replace(/'{2,}/g, '')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/?[a-z][^>]*>/gi, '')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
    .replace(/[<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return t;
}

const num = (v) => { const x = parseFloat(String(v || '').replace(',', '.')); return Number.isFinite(x) ? x : null; };
const httpUrl = (u) => (/^https?:\/\/[^\s<>"]+$/i.test(String(u || '').trim()) ? String(u).trim() : '');

/** Fiches « À voir » / « À faire » d'un wikitexte Wikivoyage (fonction pure). */
export function parseListings(text) {
  const out = [];
  const re = /\{\{\s*(voir|faire|see|do|listing)\s*(?=[|}])/gi;
  let m;
  while ((m = re.exec(text))) {
    // fin du modèle : accolades équilibrées
    let depth = 0, i = m.index, end = -1;
    for (; i < text.length - 1; i++) {
      if (text[i] === '{' && text[i + 1] === '{') { depth++; i++; } else if (text[i] === '}' && text[i + 1] === '}') { depth--; i++; if (!depth) { end = i + 1; break; } }
    }
    if (end < 0) break;
    const body = text.slice(m.index + 2, end - 2);
    re.lastIndex = end;
    const [, ...parts] = splitParams(body);
    const p = {};
    for (const part of parts) {
      const k = part.indexOf('=');
      if (k > 0) p[part.slice(0, k).trim().toLowerCase()] = part.slice(k + 1).trim();
    }
    let kind = KINDS[m[1].toLowerCase()];
    if (!kind) kind = KINDS[(p.type || '').toLowerCase()];
    if (!kind) continue;
    const name = cleanWiki(p.nom || p.name).slice(0, 120);
    if (!name || name.length < 2) continue;
    const lat = num(p.latitude ?? p.lat), lon = num(p.longitude ?? p.long ?? p.lon);
    const okCoord = lat != null && lon != null && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && !(lat === 0 && lon === 0);
    out.push({
      kind,
      name,
      alt: cleanWiki(p.alt).slice(0, 120),
      description: cleanWiki(p.description ?? p.content).slice(0, 1500),
      address: cleanWiki(p.adresse ?? p.address).slice(0, 200),
      hours: cleanWiki(p.horaire ?? p.hours).slice(0, 200),
      price: cleanWiki(p.prix ?? p.price).slice(0, 200),
      url: httpUrl(p.url),
      lat: okCoord ? lat : null,
      lon: okCoord ? lon : null,
    });
  }
  return out;
}

const distKm = (a, b) => {
  const r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
};

/**
 * Classe et filtre (fonction pure) : doublons retirés, lieux trop loin (> 60 km) écartés,
 * « À voir » avec description en tête, puis le reste.
 */
export function rankSuggestions(list, center, { max = 40 } = {}) {
  const seen = new Set();
  const out = [];
  for (const s of list) {
    const k = norm(s.name);
    if (!k || seen.has(k)) continue;
    if (center?.lat != null && s.lat != null && distKm(center, s) > 60) continue;
    seen.add(k);
    out.push({ ...s, dist: center?.lat != null && s.lat != null ? Math.round(distKm(center, s) * 10) / 10 : null });
  }
  const score = (s) => (s.description.length > 40 ? 2 : 0) + (s.lat != null ? 1 : 0) + (s.kind === 'voir' ? 0.5 : 0);
  return out.map((s, i) => ({ s, i })).sort((a, b) => score(b.s) - score(a.s) || a.i - b.i).map((x) => x.s).slice(0, max);
}

async function getJson(url, { fetchImpl = fetch, signal, timeoutMs = 10000 } = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  const onAbort = () => ctrl.abort();
  signal?.addEventListener('abort', onAbort);
  try {
    const r = await fetchImpl(url, { signal: ctrl.signal });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.json();
  } finally { clearTimeout(t); signal?.removeEventListener('abort', onAbort); }
}

async function fromWiki(lang, name, center, opts) {
  const api = `https://${lang}.wikivoyage.org/w/api.php`;
  const titles = [name];
  if (center?.lat != null) {
    const g = await getJson(`${api}?action=query&list=geosearch&gscoord=${center.lat}|${center.lon}&gsradius=10000&gslimit=8&format=json&origin=*`, opts).catch(() => null);
    for (const p of g?.query?.geosearch || []) if (!titles.includes(p.title)) titles.push(p.title);
  }
  const d = await getJson(`${api}?action=query&prop=revisions&rvprop=content&rvslots=main&redirects=1&format=json&formatversion=2&origin=*&titles=${encodeURIComponent(titles.slice(0, 9).join('|'))}`, opts);
  const pages = (d?.query?.pages || []).filter((p) => !p.missing && p.revisions?.[0]);
  const target = norm((d?.query?.redirects || []).find((r) => norm(r.from) === norm(name))?.to || name);
  pages.sort((a, b) => (norm(b.title) === target) - (norm(a.title) === target));
  const all = [];
  let source = null;
  for (const p of pages) {
    const ls = parseListings(p.revisions[0].slots?.main?.content ?? p.revisions[0].content ?? '');
    if (ls.length && !source) source = { lang, title: p.title, url: `https://${lang}.wikivoyage.org/wiki/${encodeURIComponent(p.title.replace(/ /g, '_'))}` };
    all.push(...ls);
  }
  return { source, items: rankSuggestions(all, center) };
}

function readCache(key) {
  if (mem.has(key)) return mem.get(key);
  try {
    const c = JSON.parse(localStorage.getItem(LS) || '{}')[key];
    if (c && Date.now() - c.at < TTL) { mem.set(key, c.v); return c.v; }
  } catch { /* */ }
  return null;
}
function writeCache(key, v) {
  mem.set(key, v);
  try {
    const all = JSON.parse(localStorage.getItem(LS) || '{}');
    all[key] = { at: Date.now(), v };
    const keys = Object.keys(all).sort((a, b) => all[b].at - all[a].at);
    for (const k of keys.slice(8)) delete all[k];
    localStorage.setItem(LS, JSON.stringify(all));
  } catch { /* stockage plein : cache mémoire seulement */ }
}

/**
 * Idées d'activités pour une destination { label, lat, lon } → { source, items }.
 * Wikivoyage en français, sinon en anglais. Mis en cache 7 jours.
 */
export async function fetchActivitySuggestions(dest, { fetchImpl, signal, cache = true } = {}) {
  const name = String(dest?.label || '').split(',')[0].trim();
  if (!name) return { source: null, items: [] };
  const center = Number.isFinite(+dest?.lat) && Number.isFinite(+dest?.lon) && dest.lat !== '' ? { lat: +dest.lat, lon: +dest.lon } : null;
  const key = `${norm(name)}|${center ? center.lat.toFixed(2) + ',' + center.lon.toFixed(2) : ''}`;
  if (cache) { const c = readCache(key); if (c) return c; }
  const opts = { fetchImpl, signal };
  let res = await fromWiki('fr', name, center, opts);
  if (res.items.length < 3) {
    const en = await fromWiki('en', name, center, opts).catch(() => null);
    if (en && en.items.length > res.items.length) res = en;
  }
  if (cache && res.items.length) writeCache(key, res);
  return res;
}

/** Préremplissage du formulaire « Activité » à partir d'une idée. */
export function suggestionToPreset(s, dest) {
  const city = String(dest?.label || '').split(',')[0].trim();
  const where = s.address ? `${s.address}${city && !s.address.includes(city) ? `, ${city}` : ''}` : [s.name, city].filter(Boolean).join(', ');
  const notes = [
    s.description,
    s.hours ? `Horaires : ${s.hours}` : '',
    s.price ? `Prix : ${s.price}` : '',
    'Idée : Wikivoyage',
  ].filter(Boolean).join('\n');
  return {
    type: 'activity',
    name: s.name,
    notes: notes.slice(0, 3900),
    link: s.url || '',
    ...(s.lat != null ? { place: { label: where, title: s.name, lat: s.lat, lon: s.lon } } : { placeText: where }),
  };
}

/** Nom de voyage → ville probable (« Voyage à Lisbonne » → « Lisbonne »). */
export const cityFromTripName = (n) => String(n || '').trim().replace(/^(voyage|séjour|sejour|vacances|week-?end|road ?trip|trip|escapade|virée)\s+(à|a|en|au|aux|dans|de|du|sur)\s+/i, '').trim();

/** Ville d'une adresse « Lieu, Rue, Ville, Pays » (≤ 2 parties : la première). */
export function cityFromLabel(label) {
  const parts = String(label || '').split(',').map((v) => v.trim()).filter(Boolean);
  if (parts.length <= 2) return parts[0] || '';
  // Nominatim : « Nom, n°, rue, quartier, Ville, Région, CP, Pays » → on cherche la ville avant région/CP/pays
  const rest = parts.slice(1, -1).filter((x) => !/^\d[\d\s-]*$/.test(x));
  return rest.length >= 3 ? rest[rest.length - 2] : rest[rest.length - 1] || parts[0];
}

/**
 * Destination des idées d'un voyage (fonction pure) : destination du voyage > premier lieu localisé
 * (hors vols ; sinon arrivée d'un vol) > lieu saisi en texte > nom du voyage.
 */
export function ideasDestination(trip) {
  const d = trip?.destination;
  if (d?.label) return { label: d.label, lat: d.lat, lon: d.lon, from: 'dest' };
  const items = trip?.items || [];
  const p = items.find((i) => i.type !== 'flight' && i.place?.lat != null)?.place
    || items.filter((i) => i.type === 'flight').map((i) => (i.place2?.lat != null ? i.place2 : i.place)).find((x) => x?.lat != null);
  if (p) return { label: cityFromLabel(p.label) || 'ce lieu', lat: p.lat, lon: p.lon, from: 'items' };
  const txt = items.find((i) => i.placeText)?.placeText;
  if (txt) return { label: cityFromLabel(txt), from: 'items' };
  const name = cityFromTripName(trip?.name);
  return name ? { label: name, from: 'name' } : null;
}
