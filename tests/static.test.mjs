// Fichiers de l'application : compression, 404 des ressources absentes, route SPA, ETag.
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { createStatic, pickEncoding, isAssetPath } from '../server/static.js';

let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log('✓', name); };

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'voyage-static-'));
fs.mkdirSync(path.join(dir, 'assets')); fs.mkdirSync(path.join(dir, 'icons'));
const INDEX = '<!doctype html><title>Voyage</title>' + '<p>app</p>'.repeat(300);
const JS = 'export const x = ' + JSON.stringify('voyage '.repeat(20000)) + ';';
fs.writeFileSync(path.join(dir, 'index.html'), INDEX);
fs.writeFileSync(path.join(dir, 'assets', 'index-abc.js'), JS);
fs.writeFileSync(path.join(dir, 'icons', 'a.png'), Buffer.alloc(3000, 7));
fs.writeFileSync(path.join(dir, 'sw.js'), 'self.x=1;' + ' '.repeat(2000));
fs.mkdirSync(path.join(dir + '2'), { recursive: true }); fs.writeFileSync(path.join(dir + '2', 'secret.txt'), 'non');

const st = createStatic({ root: dir });
const server = http.createServer((req, res) => st.serve(req, res, new URL(req.url, 'http://x').pathname));
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
const get = (p, headers = {}, method = 'GET') => new Promise((resolve, reject) => {
  const req = http.request(base + p, { method, headers }, (res) => {
    const chunks = []; res.on('data', (c) => chunks.push(c)); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
  });
  req.on('error', reject); req.end();
});
const rawGet = (rawPath) => new Promise((resolve, reject) => {
  const req = http.request({ host: '127.0.0.1', port: server.address().port, path: rawPath, method: 'GET' }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
  req.on('error', reject); req.end();
});

await t('choix de l’encodage : brotli > gzip > rien ; q=0 refusé', () => {
  assert.equal(pickEncoding('gzip, deflate, br'), 'br');
  assert.equal(pickEncoding('gzip'), 'gzip');
  assert.equal(pickEncoding('br;q=0, gzip'), 'gzip');
  assert.equal(pickEncoding('identity'), '');
  assert.equal(pickEncoding(''), '');
  assert.equal(pickEncoding('brotli'), '');
});

await t('chemins de ressources : extension ou dossier assets/icons/pdfjs', () => {
  assert.ok(isAssetPath('/assets/x.js')); assert.ok(isAssetPath('/icons/a')); assert.ok(isAssetPath('/robots.txt'));
  assert.ok(!isAssetPath('/')); assert.ok(!isAssetPath('/voyage/abc123')); assert.ok(!isAssetPath('/parametres'));
});

await t('JS compressé en brotli puis gzip, en cache immuable, Vary', async () => {
  const br = await get('/assets/index-abc.js', { 'Accept-Encoding': 'gzip, br' });
  assert.equal(br.status, 200); assert.equal(br.headers['content-encoding'], 'br');
  assert.equal(br.headers.vary, 'Accept-Encoding');
  assert.match(br.headers['cache-control'], /immutable/);
  assert.ok(br.body.length < JS.length / 10, `brotli ${br.body.length} / ${JS.length}`);
  assert.equal(zlib.brotliDecompressSync(br.body).toString(), JS);
  const gz = await get('/assets/index-abc.js', { 'Accept-Encoding': 'gzip' });
  assert.equal(gz.headers['content-encoding'], 'gzip'); assert.equal(zlib.gunzipSync(gz.body).toString(), JS);
  const plain = await get('/assets/index-abc.js');
  assert.equal(plain.headers['content-encoding'], undefined); assert.equal(plain.body.toString(), JS);
  assert.equal(+plain.headers['content-length'], Buffer.byteLength(JS));
});

await t('images non recompressées', async () => {
  const r = await get('/icons/a.png', { 'Accept-Encoding': 'br' });
  assert.equal(r.status, 200); assert.equal(r.headers['content-encoding'], undefined); assert.equal(r.body.length, 3000);
});

await t('ressource absente → 404 (jamais index.html) ; route de l’app → index.html', async () => {
  for (const p of ['/assets/missing.js', '/assets/old-123.css', '/icons/nope.png', '/robots.txt', '/x.map']) {
    const r = await get(p, { 'Accept-Encoding': 'br' });
    assert.equal(r.status, 404, p); assert.doesNotMatch(r.headers['content-type'], /html/, p);
    assert.equal(r.headers['cache-control'], 'no-store');
  }
  for (const p of ['/', '/voyage/abc', '/parametres']) {
    const r = await get(p);
    assert.equal(r.status, 200, p); assert.match(r.headers['content-type'], /text\/html/); assert.equal(r.body.toString(), INDEX);
    assert.equal(r.headers['cache-control'], 'no-cache');
  }
});

await t('index.html et sw.js : ETag puis 304 ; HEAD sans corps', async () => {
  const a = await get('/', { 'Accept-Encoding': 'gzip' });
  assert.ok(a.headers.etag); assert.equal(a.headers['content-encoding'], 'gzip');
  const b = await get('/', { 'If-None-Match': a.headers.etag });
  assert.equal(b.status, 304); assert.equal(b.body.length, 0);
  const sw = await get('/sw.js'); const sw2 = await get('/sw.js', { 'If-None-Match': sw.headers.etag });
  assert.equal(sw2.status, 304);
  const h = await get('/assets/index-abc.js', { 'Accept-Encoding': 'br' }, 'HEAD');
  assert.equal(h.status, 200); assert.equal(h.body.length, 0); assert.equal(h.headers['content-encoding'], 'br');
});

await t('pas de sortie du dossier (dossier voisin, .., %00, URI invalide)', async () => {
  assert.notEqual(await rawGet('/../' + path.basename(dir) + '2/secret.txt'), 200);
  assert.notEqual(await rawGet('/%2e%2e/' + path.basename(dir) + '2/secret.txt'), 200);
  assert.equal(await rawGet('/a%00.js'), 404);
  assert.equal(await rawGet('/%E0%A4%A.js'), 404);
});

await t('précompression au démarrage et cache borné', async () => {
  const st2 = createStatic({ root: dir });
  const k = await st2.warm();
  assert.equal(k, 2, 'br + gzip du JS');
  assert.ok(st2.cacheStats().bytes > 0 && st2.cacheStats().bytes < Buffer.byteLength(JS));
});

await t('service worker : jamais de HTML sous l’adresse d’un fichier, cache renouvelé', () => {
  const sw = fs.readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
  assert.match(sw, /voyage-shell-v1[6-9]|voyage-shell-v[2-9]\d/);
  assert.match(sw, /const isHtml = /); assert.match(sw, /htmlAllowed\(url, req\) \|\| !isHtml\(res\)/);
  const main = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.match(main, /vite:preloadError/);
});

server.close();
fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(dir + '2', { recursive: true, force: true });
console.log(`\n${n} tests fichiers statiques OK`);
