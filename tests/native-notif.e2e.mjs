// Test bout-en-bout (Chrome headless + faux pont Capacitor Android). Prérequis : npm i -D playwright-core, Chrome,
// build servi sur :5175 :  VITE_API_BASE=http://127.0.0.1:9 npx vite build --outDir /tmp/d && (cd /tmp/d && python3 -m http.server 5175)
import { chromium } from 'playwright-core';
import { demoTrip } from '../src/demo.js';

const ATT = 'e2eboardingpass00000001';
const sample = demoTrip();
const sampleTrip = {
  ...sample,
  id: 'e2edemotrip',
  cover: '',
  createdAt: Date.now(),
  items: sample.items.map((it, i) => ({
    ...it,
    id: `e2eitem${i}`,
    ...(i === 0 ? { attachments: [{ id: ATT, name: 'carte-embarquement-exemple.png', mime: 'image/png', size: 70, kind: 'boarding', at: Date.now() }] } : {}),
  })),
};

const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const ctx = await b.newContext({ viewport: { width: 412, height: 915 } });
await ctx.addInitScript((trip) => {
  localStorage.setItem('voyage.trips.v1', JSON.stringify([trip]));
  const att = trip.items[0].attachments[0];
  const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));
  const open = indexedDB.open('voyage-files', 1);
  open.onupgradeneeded = () => { if (!open.result.objectStoreNames.contains('files')) open.result.createObjectStore('files'); };
  open.onsuccess = () => open.result.transaction('files', 'readwrite').objectStore('files').put(
    { blob: new Blob([png], { type: 'image/png' }), mime: 'image/png', name: att.name, tripId: trip.id, savedAt: Date.now() },
    att.id,
  );
  // Faux pont natif Android : Capacitor croit tourner dans l'app
  window.androidBridge = { postMessage() {} };
  const M = (names) => names.map((name) => ({ name, rtype: name === 'addListener' ? 'callback' : 'promise' }));
  const ln = window.__ln = { perm: 'prompt', requests: 0, pending: [], scheduled: [], cancelled: [], channels: [], listeners: {}, exact: 'denied', calls: [] };
  let cb = 0;
  window.Capacitor = {
    PluginHeaders: [
      { name: 'LocalNotifications', methods: M(['checkPermissions', 'requestPermissions', 'schedule', 'getPending', 'cancel', 'createChannel', 'checkExactNotificationSetting', 'changeExactNotificationSetting', 'addListener', 'removeListener']) },
      ...['StatusBar', 'SplashScreen', 'App', 'Haptics', 'Share', 'Filesystem'].map((name) => ({ name, methods: M(['setStyle', 'setOverlaysWebView', 'hide', 'impact', 'share', 'writeFile', 'exitApp', 'addListener', 'removeListener']) })),
    ],
    nativeCallback(plugin, method, opts, fn) {
      const id = String(++cb);
      if (method === 'addListener') (ln.listeners[`${plugin}:${opts.eventName}`] ||= []).push(fn);
      return id;
    },
    async nativePromise(plugin, method, opts) {
      if (plugin !== 'LocalNotifications') return {};
      ln.calls.push(method);
      switch (method) {
        case 'checkPermissions': return { display: ln.perm };
        case 'requestPermissions': ln.requests++; ln.perm = 'granted'; return { display: 'granted' };
        case 'createChannel': ln.channels.push(opts.id); return {};
        case 'checkExactNotificationSetting': return { exact_alarm: ln.exact };
        case 'changeExactNotificationSetting': ln.exact = 'granted'; return { exact_alarm: 'granted' };
        case 'getPending': return { notifications: ln.pending.map((n) => ({ id: n.id, title: n.title, body: n.body, schedule: n.schedule, extra: n.extra })) };
        case 'schedule': for (const n of opts.notifications) { ln.scheduled.push(n); ln.pending.push(n); } return { notifications: opts.notifications.map((n) => ({ id: n.id })) };
        case 'cancel': { const ids = opts.notifications.map((x) => x.id); ln.cancelled.push(...ids); ln.pending = ln.pending.filter((n) => !ids.includes(n.id)); return {}; }
      }
      return {};
    },
  };
  window.__fire = (event, data) => (ln.listeners[`LocalNotifications:${event}`] || []).forEach((f) => f(data));
}, sampleTrip);
const p = await ctx.newPage();
const errs = [];
p.on('pageerror', (e) => errs.push(e.message));
const ln = () => p.evaluate(() => JSON.parse(JSON.stringify({ ...window.__ln, listeners: Object.keys(window.__ln.listeners) })));
const pend = async () => (await ln()).pending.map((n) => `${new Date(n.schedule.at).toISOString().slice(0, 16)} ${n.title}`);
const ok = (c, m) => { console.log(c ? '✓' : '✗', m); if (!c) process.exitCode = 1; };

await p.goto('http://localhost:5175/');
await p.waitForSelector('.trip-card', { timeout: 15000 });
ok(await p.evaluate(() => document.documentElement.classList.contains('is-native')), 'détecté comme app Android');
ok((await ln()).listeners.includes('LocalNotifications:localNotificationActionPerformed'), 'écoute du toucher de notification enregistrée');
await p.waitForTimeout(2500);
let s = await ln();
ok(s.requests === 0 && s.pending.length === 0, `pas de demande d'autorisation au lancement ni à la création du voyage (requests=${s.requests})`);

// réglages notifications → Activer (moment explicite)
await p.goto('http://localhost:5175/#/rappels');
await p.waitForSelector('#remSettings'); await p.click('#remSettings');
await p.waitForSelector('#nsEnable'); await p.click('#nsEnable');
await p.waitForTimeout(1500);
s = await ln();
ok(s.requests === 1 && s.perm === 'granted', 'autorisation demandée au clic « Activer »');
ok(s.channels.includes('voyage-rappels'), 'canal Android « voyage-rappels » créé');
console.log('  en attente :', await pend());
ok(s.pending.length === 2 && s.pending.every((n) => n.title.includes('Demain')), 'récaps de la veille programmés (aller + retour)');
const status = await p.textContent('#nsStatus');
ok(/même application fermée/.test(status) && /Heure exacte non autorisée/.test(status), 'réglages : statut natif + avertissement heure exacte Android');
ok(!(await p.$('#nsChanges')), 'option « Modifications des voyages » (Web Push) masquée dans l’app');
await p.click('#nsExact'); await p.waitForTimeout(400);
ok(!/Heure exacte non autorisée/.test(await p.textContent('#nsStatus')), 'bouton « Autoriser » → réglage alarmes exactes');
await p.keyboard.press('Escape'); await p.waitForTimeout(300);

// rappel 3 h avant le vol aller via la cloche
await p.click('.trip-card'); await p.waitForTimeout(1200);
await p.locator('text=Tout déplier').first().click().catch(() => {}); await p.waitForTimeout(800);
const bells = p.locator('[data-act="remind"]:visible');
console.log("  hash", await p.evaluate(() => location.hash), "bells total", await p.locator("[data-act=remind]").count());
ok((await bells.count()) >= 2, `cloches de rappel visibles (${await bells.count()})`);
await bells.first().click();
await p.waitForSelector('[data-lead="180"]'); await p.click('[data-lead="180"]');
await p.waitForTimeout(1500);
console.log('  en attente :', await pend());
s = await ln();
const fl = s.pending.find((n) => /^✈️ Vol AF 6201/.test(n.title));
ok(!!fl, 'rappel du vol AF 6201 programmé');
ok(fl && fl.extra.url.includes('/embarquement/'), `toucher → carte d’embarquement (${fl?.extra.url})`);
ok(/même application fermée et hors-ligne/.test(await p.textContent('#permBox')), 'feuille Rappel : « programmé sur ce téléphone »');
// vol aller 07:10 Europe/Paris, rappel 3 h avant = 04:10 Paris = 03:10 UTC (hiver)
ok(fl && new Date(fl.schedule.at).toISOString().slice(11, 16) === '03:10', `heure du rappel : ${fl && new Date(fl.schedule.at).toISOString()} (04:10 heure de Paris)`);
await p.keyboard.press('Escape'); await p.waitForTimeout(400);

// édition du vol : 07:10 → 09:40 → reprogrammation
const before = fl.id, itemId = fl.extra.id;
await p.locator(`[data-id="${itemId}"] [data-act="edit"]:visible`).first().click();
await p.waitForSelector('input[name="time"]');
await p.fill('input[name="time"]', '09:40');
await p.locator('.sheet form [type="submit"]').last().click();
await p.waitForTimeout(2500);
s = await ln();
const nfl = s.pending.find((n) => /^✈️ Vol AF 6201/.test(n.title));
ok(s.cancelled.includes(before) && nfl && nfl.id !== before && new Date(nfl.schedule.at).toISOString().slice(11, 16) === '05:40', `vol modifié 07:10 → 09:40 : ancien annulé, nouveau à ${nfl && new Date(nfl.schedule.at).toISOString()} (06:40 Paris)`);
console.log('  en attente :', await pend());

// changement venu d'ailleurs (temps réel) : on simule la suppression du vol retour dans les données → le récap du retour change
// toucher la notification depuis l'accueil → ouvre la carte d'embarquement
await p.goto('http://localhost:5175/#/'); await p.waitForTimeout(1200);
const cur = (await ln()).pending.find((n) => /^✈️ Vol AF 6201/.test(n.title));
await p.evaluate((n) => window.__fire('localNotificationActionPerformed', { actionId: 'tap', notification: n }), cur);
await p.waitForTimeout(1500);
ok(!!(await p.$('.viewer')), `toucher la notification → visionneuse de la carte d’embarquement ouverte (${await p.evaluate(() => location.hash)})`);
await p.keyboard.press('Escape'); await p.waitForTimeout(300);

// suppression du voyage → notifications annulées
await p.goto('http://localhost:5175/#/'); await p.waitForTimeout(800);
await p.locator('.trip-card [data-del]').first().click({ force: true }); await p.waitForTimeout(600);
const confirm = p.locator('.btn.danger:visible').last();
if (await confirm.count()) await confirm.click();
await p.waitForTimeout(2000);
s = await ln();
ok(s.pending.filter((n) => n.extra?.voyage).length === 0, `voyage supprimé → plus aucune notification en attente (annulées : ${s.cancelled.length})`);
ok(!s.calls.includes('nonexistent') && errs.length === 0, `aucune erreur JS ${errs.length ? JSON.stringify(errs) : ''}`);
await b.close();
