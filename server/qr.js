// Affichage QR + cadre LAN. Utilise qrcode-generator (MIT, Kazuhiko Arase), vendu dans qrcode-lib.js.
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import vm from 'node:vm';

const dir = path.dirname(fileURLToPath(import.meta.url));
const src = fs.readFileSync(path.join(dir, 'qrcode-lib.js'), 'utf8');
const sandbox = { module: { exports: {} }, exports: {}, console };
vm.runInNewContext(src + '\nmodule.exports = qrcode;', sandbox);
const qrcode = sandbox.module.exports;

export function qrMatrix(text, typeNumber = 0, errorCorrection = 'M') {
  const q = qrcode(typeNumber, errorCorrection);
  q.addData(String(text));
  q.make();
  const n = q.getModuleCount();
  const m = [];
  for (let y = 0; y < n; y++) {
    const row = [];
    for (let x = 0; x < n; x++) row.push(q.isDark(y, x));
    m.push(row);
  }
  return m;
}

export function qrAscii(text) {
  const m = qrMatrix(text);
  // demi-blocs Unicode (lisible sous Windows Terminal / PowerShell 7 / Windows 11)
  const lines = [];
  for (let y = 0; y < m.length; y += 2) {
    let s = '  ';
    for (let x = 0; x < m[y].length; x++) {
      const t = m[y][x], b = m[y + 1] ? m[y + 1][x] : false;
      s += t && b ? '█' : t ? '▀' : b ? '▄' : ' ';
    }
    lines.push(s);
  }
  return lines.join('\n');
}

export function qrSvg(text, { scale = 4, margin = 2 } = {}) {
  const m = qrMatrix(text);
  const n = m.length;
  const size = (n + margin * 2) * scale;
  let path = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (m[y][x]) {
    path += `M${(x + margin) * scale},${(y + margin) * scale}h${scale}v${scale}h-${scale}z`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="#fff"/><path fill="#0b1020" d="${path}"/></svg>`;
}

export function printLanBox({ localHttp, localHttps, lanHttp, lanHttps }) {
  const L = (s) => '│ ' + s.padEnd(58) + '│';
  const lines = [
    '┌────────────────────────────────────────────────────────────┐',
    L('Voyage est prêt'),
    '├────────────────────────────────────────────────────────────┤',
    L('Sur ce PC :'),
    L('  ' + localHttp),
  ];
  if (localHttps) lines.push(L('  ' + localHttps + '  (recommandé)'));
  lines.push(L(''));
  lines.push(L('Sur votre téléphone (même Wi-Fi) :'));
  if (lanHttps) lines.push(L('  ' + lanHttps));
  if (lanHttp) lines.push(L('  ' + lanHttp + (lanHttps ? '  (limité)' : '')));
  lines.push(L(''));
  lines.push(L('Scannez le QR ci-dessous, ou ouvrez /connexion'));
  lines.push(L('pour installer le certificat HTTPS (Android / iPhone).'));
  lines.push('└────────────────────────────────────────────────────────────┘');
  return lines.join('\n');
}
