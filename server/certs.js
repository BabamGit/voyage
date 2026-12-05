// Certificats TLS locaux sans dépendance : CA « Voyage Local » + certificat pour localhost et les IP LAN.
// Permet d'ouvrir Voyage en HTTPS sur le Wi-Fi domestique (service worker, notifications, PWA).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import os from 'node:os';

/* ----------------------------- ASN.1 DER ----------------------------- */
function lenBytes(n) {
  if (n < 0x80) return Buffer.from([n]);
  const b = [];
  let v = n;
  while (v > 0) { b.unshift(v & 0xff); v >>= 8; }
  return Buffer.from([0x80 | b.length, ...b]);
}
const T = (tag, body) => Buffer.concat([Buffer.from([tag]), lenBytes(body.length), body]);
const SEQ = (...xs) => T(0x30, Buffer.concat(xs));
const SET = (...xs) => T(0x31, Buffer.concat(xs));
const NULL = () => T(0x05, Buffer.alloc(0));
const BOOL = (v) => T(0x01, Buffer.from([v ? 0xff : 0x00]));
const INT = (buf) => {
  if (!Buffer.isBuffer(buf)) buf = Buffer.from([buf]);
  if (buf[0] & 0x80) buf = Buffer.concat([Buffer.from([0x00]), buf]);
  return T(0x02, buf);
};
const BIT = (buf, unused = 0) => T(0x03, Buffer.concat([Buffer.from([unused]), buf]));
const OCT = (buf) => T(0x04, buf);
const UTF8 = (s) => T(0x0c, Buffer.from(s, 'utf8'));
const OID = (s) => {
  const p = s.split('.').map(Number);
  const out = [40 * p[0] + p[1]];
  for (let i = 2; i < p.length; i++) {
    let v = p[i];
    const b = [v & 0x7f];
    v >>= 7;
    while (v > 0) { b.unshift(0x80 | (v & 0x7f)); v >>= 7; }
    out.push(...b);
  }
  return T(0x06, Buffer.from(out));
};
const CTX = (n, body, constructed = true) => T((constructed ? 0xa0 : 0x80) | n, body);
const UTC = (d) => {
  const p = (n) => String(n).padStart(2, '0');
  const y = d.getUTCFullYear() % 100;
  return T(0x17, Buffer.from(`${p(y)}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`, 'ascii'));
};
const ALG_SHA256_RSA = () => SEQ(OID('1.2.840.113549.1.1.11'), NULL());
const DN = (cn) => SEQ(
  SET(SEQ(OID('2.5.4.3'), UTF8(cn))),
  SET(SEQ(OID('2.5.4.10'), UTF8('Voyage'))),
);
const EXT = (oid, critical, value) => SEQ(OID(oid), ...(critical ? [BOOL(true)] : []), OCT(value));

function rsaPair() {
  return crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'der' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
}

function buildCert({ cn, issuerCn, spki, issuerKey, serial, notBefore, notAfter, ca, sans }) {
  // numéro de série sans zéros inutiles (sinon OpenSSL refuse le certificat)
  let serialBuf = Buffer.alloc(4);
  serialBuf.writeUInt32BE((serial >>> 0) || 1, 0);
  while (serialBuf.length > 1 && serialBuf[0] === 0) serialBuf = serialBuf.subarray(1);
  const exts = [];
  if (ca) {
    exts.push(EXT('2.5.29.19', true, SEQ(BOOL(true)))); // basicConstraints CA:TRUE
    // keyCertSign + cRLSign (bits 5,6) → byte 0x06, 1 unused bit
    exts.push(EXT('2.5.29.15', true, BIT(Buffer.from([0x06]), 1)));
  } else {
    exts.push(EXT('2.5.29.19', true, SEQ(BOOL(false))));
    const san = SEQ(...sans.map((s) => (/^\d{1,3}(\.\d{1,3}){3}$/.test(s)
      ? T(0x87, Buffer.from(s.split('.').map(Number)))
      : T(0x82, Buffer.from(s, 'ascii')))));
    exts.push(EXT('2.5.29.17', false, san));
    // digitalSignature (0) + keyEncipherment (2) → 0b10100000 = 0xa0, 5 unused bits
    exts.push(EXT('2.5.29.15', true, BIT(Buffer.from([0xa0]), 5)));
  }
  const tbs = SEQ(
    CTX(0, INT(Buffer.from([0x02]))), // v3
    INT(serialBuf),
    ALG_SHA256_RSA(),
    DN(issuerCn),
    SEQ(UTC(notBefore), UTC(notAfter)),
    DN(cn),
    spki, // SubjectPublicKeyInfo déjà en DER
    CTX(3, SEQ(...exts)),
  );
  const sig = crypto.sign('sha256', tbs, issuerKey);
  return SEQ(tbs, ALG_SHA256_RSA(), BIT(sig, 0));
}

const pem = (type, der) => `-----BEGIN ${type}-----\n${der.toString('base64').match(/.{1,64}/g).join('\n')}\n-----END ${type}-----\n`;

export function lanAddresses() {
  const out = new Set(['127.0.0.1']);
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) {
      if ((a.family === 'IPv4' || a.family === 4) && !a.internal) out.add(a.address);
    }
  }
  return [...out];
}

export function ensureCerts(dataDir) {
  const dir = path.join(dataDir, 'certs');
  fs.mkdirSync(dir, { recursive: true });
  const caCertPath = path.join(dir, 'ca.crt');
  const caKeyPath = path.join(dir, 'ca-key.pem');
  const srvKeyPath = path.join(dir, 'server-key.pem');
  const srvCertPath = path.join(dir, 'server.crt');
  const metaPath = path.join(dir, 'meta.json');
  const ips = lanAddresses();
  const sans = ['localhost', ...ips];
  let meta = {};
  try { meta = JSON.parse(fs.readFileSync(metaPath, 'utf8')); } catch { /* */ }
  const same = Array.isArray(meta.sans) && meta.sans.length === sans.length && sans.every((s) => meta.sans.includes(s));
  if (same && [caCertPath, srvCertPath, srvKeyPath].every((f) => fs.existsSync(f))) {
    return {
      caCertPem: fs.readFileSync(caCertPath, 'utf8'), caCertPath,
      key: fs.readFileSync(srvKeyPath, 'utf8'),
      cert: fs.readFileSync(srvCertPath, 'utf8'),
      sans, dir,
    };
  }
  const now = new Date();
  const ca = rsaPair();
  const caUntil = new Date(now); caUntil.setFullYear(caUntil.getFullYear() + 10);
  const caDer = buildCert({
    cn: 'Voyage Local CA', issuerCn: 'Voyage Local CA', spki: ca.publicKey, issuerKey: ca.privateKey,
    serial: Date.now() & 0xffffffff, notBefore: new Date(now - 60e3), notAfter: caUntil, ca: true, sans: [],
  });
  const srv = rsaPair();
  const srvUntil = new Date(now); srvUntil.setFullYear(srvUntil.getFullYear() + 2);
  const srvDer = buildCert({
    cn: 'Voyage', issuerCn: 'Voyage Local CA', spki: srv.publicKey, issuerKey: ca.privateKey,
    serial: (Date.now() + 1) & 0xffffffff, notBefore: new Date(now - 60e3), notAfter: srvUntil, ca: false, sans,
  });
  fs.writeFileSync(caKeyPath, ca.privateKey, { mode: 0o600 });
  fs.writeFileSync(caCertPath, pem('CERTIFICATE', caDer));
  fs.writeFileSync(srvKeyPath, srv.privateKey, { mode: 0o600 });
  fs.writeFileSync(srvCertPath, pem('CERTIFICATE', srvDer));
  fs.writeFileSync(metaPath, JSON.stringify({ sans, createdAt: Date.now() }));
  return {
    caCertPem: fs.readFileSync(caCertPath, 'utf8'), caCertPath,
    key: fs.readFileSync(srvKeyPath, 'utf8'),
    cert: fs.readFileSync(srvCertPath, 'utf8'),
    sans, dir,
  };
}
