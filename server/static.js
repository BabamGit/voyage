// Fichiers de l'application (dist/) : compression gzip/brotli, ETag, 404 pour les ressources absentes.
// Une ressource manquante (/assets/x.js, /icons/x.png, tout chemin avec extension) répond 404 :
// renvoyer index.html à la place faisait planter les anciens clients après un déploiement (écran blanc)
// et le service worker gardait ce HTML en cache sous l'adresse du JS.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';

export const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8', '.map': 'application/json', '.wasm': 'application/wasm',
  '.woff2': 'font/woff2', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.bcmap': 'application/octet-stream',
  '.pfb': 'application/octet-stream', '.ttf': 'font/ttf',
};
const COMPRESSIBLE = new Set(['.html', '.js', '.mjs', '.css', '.json', '.webmanifest', '.svg', '.txt', '.map', '.wasm', '.ttf']);
const MIN_BYTES = 1024;
const MAX_CACHED_FILE = 8 * 1024 * 1024;
const MAX_CACHE_BYTES = 48 * 1024 * 1024;

/** Encodage choisi d'après Accept-Encoding : brotli, sinon gzip, sinon rien. */
export function pickEncoding(accept = '') {
  const a = String(accept || '').toLowerCase();
  const ok = (name) => new RegExp(`(^|[\\s,])${name}(?![a-z-])(?!\\s*;\\s*q=0(\\.0*)?(\\s|,|$))`).test(a);
  if (ok('br')) return 'br';
  if (ok('gzip')) return 'gzip';
  return '';
}

/** Chemin « fichier » (avec extension ou dans un dossier de ressources) : jamais remplacé par index.html. */
export function isAssetPath(pathname) {
  if (/^\/(assets|icons|pdfjs)\//.test(pathname)) return true;
  return path.posix.extname(pathname) !== '';
}

export function createStatic({ root }) {
  const ROOT = path.resolve(root);
  const cache = new Map(); // clé fichier|mtime|taille|encodage → Buffer compressé
  let cacheBytes = 0;
  const remember = (k, buf) => {
    while (cacheBytes + buf.length > MAX_CACHE_BYTES && cache.size) {
      const [old, v] = cache.entries().next().value; cache.delete(old); cacheBytes -= v.length;
    }
    cache.set(k, buf); cacheBytes += buf.length;
  };
  const compress = (buf, enc, immutable) => new Promise((resolve, reject) => {
    const done = (err, out) => (err ? reject(err) : resolve(out));
    if (enc === 'br') {
      zlib.brotliCompress(buf, { params: {
        [zlib.constants.BROTLI_PARAM_QUALITY]: immutable ? 9 : 5,
        [zlib.constants.BROTLI_PARAM_SIZE_HINT]: buf.length,
      } }, done);
    } else zlib.gzip(buf, { level: immutable ? 9 : 6 }, done);
  });
  const notFound = (res) => {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end('Introuvable');
  };
  const statFile = async (file) => {
    try { const st = await fs.promises.stat(file); return st.isFile() ? st : null; } catch { return null; }
  };

  /** Sert `pathname` depuis dist/. Retourne une promesse (résolue quand la réponse est partie). */
  async function serve(req, res, pathname) {
    let rel;
    try { rel = decodeURIComponent(pathname); } catch { return notFound(res); }
    if (rel.includes('\0')) return notFound(res);
    let file = path.normalize(path.join(ROOT, rel));
    if (file !== ROOT && !file.startsWith(ROOT + path.sep)) { res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Interdit'); }
    let st = await statFile(file);
    if (!st) {
      if (isAssetPath(pathname)) return notFound(res);
      file = path.join(ROOT, 'index.html'); // route de l'application (SPA)
      st = await statFile(file);
      if (!st) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Build introuvable : lancez "npm run build"'); }
    }
    const ext = path.extname(file).toLowerCase();
    const immutable = file.startsWith(path.join(ROOT, 'assets') + path.sep);
    const etag = `W/"${st.size.toString(36)}-${Math.floor(st.mtimeMs).toString(36)}"`;
    const headers = {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
      ETag: etag,
    };
    const compressible = COMPRESSIBLE.has(ext) && st.size >= MIN_BYTES;
    if (compressible) headers.Vary = 'Accept-Encoding';
    if (!immutable && req.headers['if-none-match'] === etag) { res.writeHead(304, headers); return res.end(); }
    const enc = compressible && st.size <= MAX_CACHED_FILE ? pickEncoding(req.headers['accept-encoding']) : '';
    if (enc) {
      const key = `${file}|${st.mtimeMs}|${st.size}|${enc}`;
      let body = cache.get(key);
      if (!body) {
        try { body = await compress(await fs.promises.readFile(file), enc, immutable); }
        catch { body = null; }
        if (body) remember(key, body);
      }
      if (body) {
        headers['Content-Encoding'] = enc;
        headers['Content-Length'] = body.length;
        res.writeHead(200, headers);
        return res.end(req.method === 'HEAD' ? undefined : body);
      }
    }
    headers['Content-Length'] = st.size;
    res.writeHead(200, headers);
    if (req.method === 'HEAD') return res.end();
    const stream = fs.createReadStream(file);
    stream.on('error', () => res.destroy());
    stream.pipe(res);
  }

  /** Précompresse les fichiers de dist/assets au démarrage (en arrière-plan, sans bloquer). */
  async function warm(encodings = ['br', 'gzip']) {
    const dir = path.join(ROOT, 'assets');
    let names = [];
    try { names = await fs.promises.readdir(dir); } catch { return 0; }
    let n = 0;
    for (const name of names) {
      const file = path.join(dir, name);
      const ext = path.extname(name).toLowerCase();
      const st = await statFile(file);
      if (!st || !COMPRESSIBLE.has(ext) || st.size < MIN_BYTES || st.size > MAX_CACHED_FILE) continue;
      const buf = await fs.promises.readFile(file);
      for (const enc of encodings) {
        const key = `${file}|${st.mtimeMs}|${st.size}|${enc}`;
        if (cache.has(key)) continue;
        try { remember(key, await compress(buf, enc, true)); n++; } catch { /* */ }
      }
    }
    return n;
  }

  return { serve, warm, cacheStats: () => ({ entries: cache.size, bytes: cacheBytes }) };
}
