// Tests « Organise-le pour moi » : validation / nettoyage du programme IA, appel fournisseur simulé,
// conversion au format de l'app, et parcours complet avec le serveur en mode AI_MOCK=1.
// Aucun appel réseau externe, aucune clé nécessaire. Lancer : npm run test:ai
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { aiConfig, validateRequest, sanitizePlan, cleanText, callModel, generatePlan, mockPlan, PLAN_SCHEMA, DEFAULT_MODELS, MESSAGES, splitSegments, applyDayLimit, ACTIVITY_RULE, buildPrompt, geminiEndpoint, mergeSegments, isRoadtripWish, isRoadtrip, coordRadiusKm, GEO_RADIUS_KM, GEO_RADIUS_KM_WIDE, segmentContext, ROADTRIP_INSTRUCTION, INTERESTS, INTEREST_GUIDES, interestsPrompt, isTransientError, AI_CALL_TIMEOUT_MS, AI_ATTEMPTS, isRestaurantActivity, isInternationalFlight, departsFromTrip, airportPlace, transferMinutes, freeBeforeFlight, carFleet, carRequired, carInstruction } from '../server/ai.js';
import { pickDate, rangeSummary } from '../src/calendar.js';
import { planToTrip, geocodeMissing, needsGeocode, fmtDuration, orderByDay } from '../src/aiconvert.js';
import { dayActivities } from '../src/plan.js';
import { cleanTrip } from '../shared/ops.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log('✓', name); };
const iso = (d) => d.toISOString().slice(0, 10);
const inDays = (k) => { const d = new Date(); d.setUTCDate(d.getUTCDate() + k); return iso(d); };
const START = inDays(30), END = inDays(34);
const base = { destination: 'Lisbonne', travelers: 2, start: START, end: END, budget: 'moyen', interests: ['culture'] };
const throws400 = (body, re) => assert.throws(() => validateRequest(body), (e) => e.code === 400 && (!re || re.test(e.message)));

/* ------------------------------ configuration ------------------------------ */
await t('config : openai par défaut, désactivée sans clé, modèles par défaut', () => {
  const c = aiConfig({});
  assert.equal(c.provider, 'openai'); assert.equal(c.enabled, false); assert.equal(c.model, DEFAULT_MODELS.openai);
  assert.equal(aiConfig({ AI_PROVIDER: 'xai', AI_API_KEY: 'k' }).model, DEFAULT_MODELS.xai);
  assert.equal(aiConfig({ AI_PROVIDER: 'anthropic', AI_API_KEY: 'k' }).baseUrl, 'https://api.anthropic.com/v1/messages');
  assert.equal(aiConfig({ AI_PROVIDER: 'inconnu', AI_API_KEY: 'k' }).provider, 'openai');
  assert.equal(aiConfig({ AI_MODEL: 'gpt"; rm -rf' }).model, DEFAULT_MODELS.openai); // modèle invalide ignoré
  assert.equal(aiConfig({ AI_MOCK: '1' }).enabled, true);
  assert.equal(aiConfig({ AI_BASE_URL: 'http://evil' }).baseUrl, 'https://api.openai.com/v1/chat/completions'); // https seulement
});

/* ------------------------------ validation de la demande ------------------------------ */
await t('demande valide : valeurs normalisées (CDG par défaut, envies filtrées, souhaits nettoyés)', () => {
  const r = validateRequest({ ...base, interests: ['culture', 'piratage', 'culture', 'plage'], wishes: '<img src=x onerror=alert(1)>Un resto <b>sympa</b>', from: 'xx' });
  assert.equal(r.from, 'CDG'); assert.equal(r.days, 5);
  assert.deepEqual(r.interests, ['culture', 'plage']);
  assert.equal(r.wishes, 'Un resto sympa');
  assert.equal(validateRequest({ ...base, from: 'lis' }).from, 'LIS');
  assert.equal(validateRequest({ ...base, budget: 'luxe', pace: '???' }).budget, 'moyen');
  assert.equal('pace' in validateRequest({ ...base, pace: 'intense' }), false); // ancien champ « rythme » accepté et ignoré
});
await t('demande invalide refusée (400) : destination, voyageurs, dates', () => {
  throws400(null); throws400([]); throws400({ ...base, destination: ' ' }, /destination/);
  throws400({ ...base, travelers: 0 }); throws400({ ...base, travelers: 21 }); throws400({ ...base, travelers: 'abc' });
  throws400({ ...base, start: '2026-13-45' }); throws400({ ...base, start: END, end: START }, /après/);
  throws400({ ...base, end: inDays(30 + 60) }, /60 jours/); // 61 jours : refusé
  assert.equal(validateRequest({ ...base, end: inDays(30 + 59) }).days, 60); // 60 jours : accepté
  throws400({ ...base, start: '2020-01-01', end: '2020-01-03' }, /passées/);
});
await t('longueurs bornées et caractères de contrôle / bidi supprimés', () => {
  assert.equal(validateRequest({ ...base, destination: 'A'.repeat(500) }).destination.length, 100);
  assert.equal(validateRequest({ ...base, wishes: 'x'.repeat(5000) }).wishes.length, 500);
  assert.equal(cleanText('a\u0000b\u202ec\nd'), 'a b c d');
  assert.equal(cleanText('<script>alert(1)</script>ok'), 'alert(1) ok');
  assert.equal(cleanText('1 < 2 > 0'), '1 2 0');
  assert.equal(cleanText({ toString: () => '<x>' }), '');
});

/* ------------------------------ nettoyage du programme ------------------------------ */
const req = validateRequest({ ...base, destLat: 38.7223, destLon: -9.1393 });
await t('programme : HTML retiré, nombres bornés, coordonnées incohérentes écartées', () => {
  const p = sanitizePlan({
    title: '<script>x</script>' + 'T'.repeat(300), summary: 'ok',
    destination: { name: 'Lisbonne', country: 'Portugal', lat: 38.7, lon: -9.1 },
    flights: [{ from: 'FRA', to: 'LIS', date: START, depart_time: '07:05', arrive_time: '25:99', airline: 'TAP', price_estimate: 1e9, notes: '' },
      { from: 'F<b>', to: 'LIS', date: START }, { from: 'LIS', to: 'LIS', date: END }],
    hotels: [{ name: '<a href="javascript:alert(1)">Hôtel</a>', address: 'Rua', lat: 48.85, lon: 2.35, check_in: '1999-01-01', check_out: START, price_per_night: -5, notes: '' }],
    days: [{ title: 'J0', activities: [] }, { date: 'n’importe', title: 'J1', activities: [
      { name: 'Château', time: '10:00', address: 'x', lat: 38.71, lon: -9.13, duration_min: 90, price_estimate: 15, category: 'culture', notes: '' },
      { name: 'Tôt', time: '08:00', address: '', lat: 'abc', lon: null, duration_min: 99999, price_estimate: 5000, category: '<b>', notes: 'n'.repeat(900) },
      { name: '', time: '09:00' },
    ] }, ...Array.from({ length: 30 }, () => ({ title: 'trop', activities: [] }))],
    tips: Array.from({ length: 20 }, (_, i) => `conseil ${i}`),
  }, req);
  assert.ok(!/[<>]/.test(JSON.stringify(p)));
  assert.ok(p.title.length <= 80 && !p.title.includes('script>'));
  assert.equal(p.flights.length, 1); assert.equal(p.flights[0].price_estimate, null); assert.equal(p.flights[0].arrive_time, '');
  assert.equal(p.hotels[0].name, 'Hôtel'); assert.equal(p.hotels[0].lat, null); // Paris ≠ Lisbonne → à géocoder
  assert.equal(p.hotels[0].price_per_night, null); assert.equal(p.hotels[0].check_in, START);
  assert.equal(p.days.length, 5); assert.deepEqual(p.days.map((d) => d.date), [START, inDays(31), inDays(32), inDays(33), END]);
  const acts = p.days[1].activities; // jour 2 (le jour d'arrivée est limité à 1 activité)
  assert.equal(acts.length, 2); assert.equal(acts[0].name, 'Tôt'); // tri par heure, activité sans nom retirée
  assert.equal(acts[0].lat, null); assert.equal(acts[0].duration_min, null); assert.equal(acts[0].price_estimate, null);
  assert.equal(acts[0].category, 'autre'); assert.equal(acts[0].notes.length, 400);
  assert.equal(acts[1].lat, 38.71);
  assert.equal(p.tips.length, 6);
  assert.equal(p.destination.lat, 38.7223); // la destination choisie dans l'app fait foi
});
await t('programme invalide → erreur', () => { assert.throws(() => sanitizePlan(null, req)); assert.throws(() => sanitizePlan('texte', req)); });
await t('schéma strict : objets fermés, tous les champs requis', () => {
  const walk = (s) => {
    if (s.type === 'object') { assert.equal(s.additionalProperties, false); assert.deepEqual(s.required, Object.keys(s.properties)); Object.values(s.properties).forEach(walk); }
    if (s.type === 'array') walk(s.items);
  };
  walk(PLAN_SCHEMA);
});

/* ------------------------------ fournisseurs (fetch simulé) ------------------------------ */
const fakeFetch = (respond) => { const calls = []; const f = async (url, init) => { calls.push({ url, init, body: JSON.parse(init.body) }); return respond(url, init, calls.length); }; f.calls = calls; return f; };
const resp = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
await t('OpenAI : clé en en-tête, sortie json_schema stricte, réponse nettoyée', async () => {
  const raw = mockPlan(req);
  const f = fakeFetch(() => resp(200, { choices: [{ message: { content: JSON.stringify(raw) } }] }));
  const cfg = aiConfig({ AI_API_KEY: 'sk-test-123' });
  const plan = await generatePlan(req, cfg, { fetchImpl: f });
  assert.equal(f.calls[0].url, 'https://api.openai.com/v1/chat/completions');
  assert.equal(f.calls[0].init.headers.authorization, 'Bearer sk-test-123');
  assert.equal(f.calls[0].body.response_format.json_schema.strict, true);
  assert.equal(f.calls[0].body.model, DEFAULT_MODELS.openai);
  assert.ok(!JSON.stringify(f.calls[0].body).includes('sk-test-123')); // la clé n'est pas dans le corps
  assert.equal(plan.days.length, 5); assert.ok(plan.days[0].activities.length > 0);
});
await t('xAI : même format, URL x.ai', async () => {
  const f = fakeFetch(() => resp(200, { choices: [{ message: { content: '```json\n' + JSON.stringify(mockPlan(req)) + '\n```' } }] }));
  const plan = await generatePlan(req, aiConfig({ AI_PROVIDER: 'xai', AI_API_KEY: 'xai-k' }), { fetchImpl: f });
  assert.equal(f.calls[0].url, 'https://api.x.ai/v1/chat/completions');
  assert.equal(plan.title.startsWith('Lisbonne'), true);
});
await t('Anthropic : outil imposé, repli en mode auto si refusé', async () => {
  const f = fakeFetch((url, init, k) => (k === 1 ? resp(400, { error: {} }) : resp(200, { content: [{ type: 'tool_use', name: 'trip_plan', input: mockPlan(req) }] })));
  const plan = await generatePlan(req, aiConfig({ AI_PROVIDER: 'anthropic', AI_API_KEY: 'ak' }), { fetchImpl: f });
  assert.equal(f.calls[0].init.headers['x-api-key'], 'ak');
  assert.deepEqual(f.calls[0].body.tool_choice, { type: 'tool', name: 'trip_plan' });
  assert.deepEqual(f.calls[1].body.tool_choice, { type: 'auto' });
  assert.ok(plan.hotels.length);
});

await t('Gemini : config (Vertex par défaut, Studio, projet + région UE)', () => {
  const c = aiConfig({ AI_PROVIDER: 'gemini' });
  assert.equal(c.provider, 'gemini'); assert.equal(c.enabled, false);
  assert.equal(c.model, DEFAULT_MODELS.gemini);
  assert.equal(c.geminiBackend, 'vertex');
  assert.equal(c.baseUrl, 'https://aiplatform.googleapis.com/v1/publishers/google/models/gemini-3.8-flash:generateContent');
  assert.equal(c.baseUrl.includes('?'), false);
  const studio = aiConfig({ AI_PROVIDER: 'gemini', GEMINI_BACKEND: 'studio', AI_API_KEY: 'k' });
  assert.equal(studio.geminiBackend, 'studio');
  assert.equal(studio.baseUrl, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent');
  const eu = aiConfig({ AI_PROVIDER: 'gemini', GEMINI_PROJECT: 'voyage-ai-tests', AI_API_KEY: 'k' });
  assert.equal(eu.geminiProject, 'voyage-ai-tests'); assert.equal(eu.geminiLocation, 'eu');
  assert.equal(eu.baseUrl, 'https://aiplatform.eu.rep.googleapis.com/v1/projects/voyage-ai-tests/locations/eu/publishers/google/models/gemini-3.8-flash:generateContent');
  const paris = aiConfig({ AI_PROVIDER: 'gemini', GEMINI_PROJECT: 'voyage-ai-tests', GEMINI_LOCATION: 'europe-west9', AI_API_KEY: 'k' });
  assert.equal(paris.baseUrl, 'https://europe-west9-aiplatform.googleapis.com/v1/projects/voyage-ai-tests/locations/europe-west9/publishers/google/models/gemini-3.8-flash:generateContent');
  const glob = aiConfig({ AI_PROVIDER: 'gemini', GEMINI_PROJECT: 'voyage-ai-tests', GEMINI_LOCATION: 'global', AI_API_KEY: 'k' });
  assert.equal(glob.baseUrl, 'https://aiplatform.googleapis.com/v1/projects/voyage-ai-tests/locations/global/publishers/google/models/gemini-3.8-flash:generateContent');
  assert.equal(aiConfig({ AI_PROVIDER: 'gemini', GEMINI_PROJECT: 'BAD_ID', AI_API_KEY: 'k' }).baseUrl, c.baseUrl); // projet invalide → mode express
  assert.equal(aiConfig({ GEMINI_BACKEND: 'studio' }).provider, 'openai'); // sans AI_PROVIDER=gemini, rien ne change
  assert.equal(geminiEndpoint({ backend: 'vertex', model: 'gemini-3.8-flash' }).includes('key='), false);
});
await t('Gemini : clé en en-tête, schéma JSON, réponse nettoyée (Vertex express)', async () => {
  const raw = mockPlan(req);
  const f = fakeFetch(() => resp(200, { candidates: [{ content: { parts: [{ text: JSON.stringify(raw) }] } }] }));
  const cfg = aiConfig({ AI_PROVIDER: 'gemini', AI_API_KEY: 'AIza-test-123' });
  const plan = await generatePlan(req, cfg, { fetchImpl: f });
  assert.equal(f.calls[0].url, cfg.baseUrl);
  assert.ok(!f.calls[0].url.includes('AIza') && !f.calls[0].url.includes('key='));
  assert.equal(f.calls[0].init.headers['x-goog-api-key'], 'AIza-test-123');
  assert.equal(f.calls[0].init.headers.authorization, undefined);
  const body = f.calls[0].body;
  assert.equal(body.generationConfig.responseMimeType, 'application/json');
  assert.deepEqual(body.generationConfig.responseJsonSchema, PLAN_SCHEMA);
  assert.equal(body.generationConfig.maxOutputTokens, 24576);
  assert.deepEqual(body.generationConfig.thinkingConfig, { thinkingLevel: 'MEDIUM' });
  assert.equal(body.systemInstruction.parts[0].text.length > 20, true);
  assert.equal(body.contents[0].role, 'user');
  assert.ok(!JSON.stringify(body).includes('AIza-test-123'));
  assert.equal(plan.days.length, 5); assert.ok(plan.days[0].activities.length > 0);
});
await t('Gemini Studio : même corps, autre URL ; erreurs HTTP et réponse vide', async () => {
  const raw = mockPlan(req);
  const f = fakeFetch(() => resp(200, { candidates: [{ content: { parts: [{ text: JSON.stringify(raw) }] } }] }));
  const cfg = aiConfig({ AI_PROVIDER: 'gemini', GEMINI_BACKEND: 'studio', AI_API_KEY: 'AIza-studio' });
  const plan = await generatePlan(req, cfg, { fetchImpl: f });
  assert.equal(f.calls[0].url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent');
  assert.equal(f.calls[0].init.headers['x-goog-api-key'], 'AIza-studio');
  assert.ok(plan.hotels.length);
  const g = aiConfig({ AI_PROVIDER: 'gemini', AI_API_KEY: 'k' });
  await assert.rejects(generatePlan(req, g, { fetchImpl: fakeFetch(() => resp(403, { error: { message: 'denied' } })) }));
  await assert.rejects(generatePlan(req, g, { fetchImpl: fakeFetch(() => resp(200, { candidates: [] })) }));
  await assert.rejects(generatePlan(req, g, { fetchImpl: fakeFetch(() => resp(200, { candidates: [{ content: { parts: [{ text: 'pas du json' }] } }] })) }));
});
await t('erreurs fournisseur : HTTP, JSON illisible, programme vide → exception', async () => {
  const cfg = aiConfig({ AI_API_KEY: 'k' });
  await assert.rejects(generatePlan(req, cfg, { fetchImpl: fakeFetch(() => resp(500, {})) }));
  await assert.rejects(generatePlan(req, cfg, { fetchImpl: fakeFetch(() => resp(200, { choices: [{ message: { content: 'pas du json' } }] })) }));
  await assert.rejects(generatePlan(req, cfg, { fetchImpl: fakeFetch(() => resp(200, { choices: [{ message: { content: '{"days":[]}' } }] })) }), /vide/);
  await assert.rejects(generatePlan(req, aiConfig({}), {}), (e) => e.code === 503 && e.message === MESSAGES.disabled);
});
await t('délai dépassé → abandon', async () => {
  const slow = (url, init) => new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' }))));
  await assert.rejects(callModel(req, aiConfig({ AI_API_KEY: 'k' }), { fetchImpl: slow, timeoutMs: 50 }), /abort/);
});

/* ------------------------------ conversion au format de l'app ------------------------------ */
await t('conversion : vols, hôtel, activités → voyage valide (cleanTrip), prix × voyageurs', async () => {
  const plan = await generatePlan(req, aiConfig({ AI_MOCK: '1' }));
  const CDG = { label: 'Paris-Charles de Gaulle', lat: 49.01, lon: 2.55, code: 'CDG', tz: 'Europe/Paris' };
  const trip = planToTrip(plan, { airport: (c) => (c === 'CDG' ? CDG : null) });
  assert.equal(trip.start, START); assert.equal(trip.end, END); assert.equal(trip.travelers, 2);
  const flights = trip.items.filter((i) => i.type === 'flight');
  assert.equal(flights.length, 2);
  assert.equal(flights[0].place.code, 'CDG'); assert.equal(flights[0].place2, null); assert.equal(flights[0].place2Text, 'LIS');
  assert.equal(flights[0].price, 280); assert.equal(flights[0].priceEstimated, true);
  const hotel = trip.items.find((i) => i.type === 'hotel');
  assert.equal(hotel.checkIn, START); assert.equal(hotel.price, 120 * 4);
  const acts = trip.items.filter((i) => i.type === 'activity');
  assert.ok(acts.length >= 8 && acts.every((a) => a.date >= START && a.date <= END && a.place));
  assert.equal(acts[0].duration, '2 h');
  const clean = cleanTrip({ ...trip, items: trip.items.map((it, k) => ({ ...it, id: 'i' + k })) });
  assert.equal(clean.items.length, trip.items.length);
  assert.equal(clean.items[0].place.code, 'CDG');
  assert.equal(fmtDuration(90), '1 h 30'); assert.equal(fmtDuration(45), '45 min');
});
await t('géocodage des lieux manquants (recherche simulée, lieux trop lointains ignorés)', async () => {
  const plan = sanitizePlan({ title: 'T', destination: { name: 'Lisbonne', lat: 38.72, lon: -9.14 }, flights: [], hotels: [],
    days: [{ title: 'J1', activities: [{ name: 'A', address: 'Rua A, Lisboa' }, { name: 'B', address: 'Rua B, Lisboa' }] }] }, validateRequest({ ...base, end: START }));
  const trip = planToTrip(plan, {});
  assert.equal(needsGeocode(trip).length, 2);
  const search = async (q) => (q.startsWith('Rua A') ? [{ label: 'Rua A, Lisboa', lat: 38.71, lon: -9.13 }] : [{ label: 'Paris', lat: 48.85, lon: 2.35 }]);
  await geocodeMissing(trip, search);
  const [a, b] = trip.items;
  assert.equal(a.place.lat, 38.71); assert.equal(a.placeText, '');
  assert.equal(b.place, null); assert.equal(b.placeText, 'Rua B, Lisboa');
});
await t('la clé d’API n’apparaît jamais dans le code du front', () => {
  for (const f of fs.readdirSync(path.join(ROOT, 'src')).filter((x) => x.endsWith('.js'))) {
    assert.ok(!/AI_API_KEY|api\.openai\.com|api\.x\.ai|api\.anthropic\.com/.test(fs.readFileSync(path.join(ROOT, 'src', f), 'utf8')), f);
  }
});

/* ------------------------------ activités par jour (repas non compris) ------------------------------ */
const act = (name, time, category = 'culture') => ({ name, time, address: 'Lisboa', lat: 38.71, lon: -9.13, duration_min: 60, price_estimate: 5, category, notes: '' });
const dayOf = (n, meals = 2) => ({ title: 'J', activities: [
  ...Array.from({ length: n }, (_, i) => act(`Activité ${i}`, `${String(8 + i).padStart(2, '0')}:00`)),
  ...Array.from({ length: meals }, (_, i) => act(`Repas ${i}`, i ? '20:00' : '12:30', 'repas')),
] });
const paceCount = (plan) => plan.days.map((d) => [d.activities.filter((a) => a.category !== 'repas').length, d.activities.filter((a) => a.category === 'repas').length]);
await t('activités imposées côté serveur : 2 par jour au plus, 1 le jour d’arrivée et du départ, sans restaurant', () => {
  const raw = { title: 'T', destination: { name: 'Lisbonne' }, flights: [], hotels: [], days: Array.from({ length: 5 }, () => dayOf(12, 4)) };
  for (const pace of [undefined, 'tranquille', 'intense']) { // l'ancien champ pace ne change rien
    const counts = paceCount(sanitizePlan(raw, validateRequest({ ...base, end: inDays(34), pace })));
    assert.deepEqual(counts, [[1, 0], [2, 0], [2, 0], [2, 0], [1, 0]], `${pace} ${JSON.stringify(counts)}`);
  }
  // voyage d'un jour : 2 activités ; un jour sans activité (grand trajet) reste valide ; les restaurants sont retirés
  assert.deepEqual(paceCount(sanitizePlan({ ...raw, days: [dayOf(5, 2)] }, validateRequest({ ...base, end: inDays(30) }))), [[2, 0]]);
  const calm = sanitizePlan({ ...raw, days: [dayOf(1, 2), dayOf(0, 2), dayOf(1, 2)] }, validateRequest({ ...base, end: inDays(32) }));
  assert.deepEqual(paceCount(calm), [[1, 0], [0, 0], [1, 0]]);
  // tri par heure conservé
  const d = sanitizePlan(raw, validateRequest({ ...base, end: inDays(34) })).days[1].activities.map((a) => a.time);
  assert.deepEqual(d, [...d].sort());
  // en tranches, le jour d'arrivée / de départ se juge sur le voyage complet
  const seg = { ...validateRequest({ ...base, end: inDays(34) }), segment: { index: 1, count: 2, offset: 3, tripDays: 5 } };
  assert.equal(applyDayLimit(dayOf(5, 0).activities, seg, 3).length, 2);
  assert.equal(applyDayLimit(dayOf(5, 0).activities, seg, 4).length, 1);
});
await t('long voyage : total par jour borné pour rester sous la limite d’éléments de l’app', () => {
  const r60 = validateRequest({ ...base, end: inDays(89) });
  const p = sanitizePlan({ title: 'T', destination: { name: 'L' }, flights: [], hotels: [], days: Array.from({ length: 60 }, () => dayOf(12, 3)) }, r60);
  assert.ok(p.days.every((x) => x.activities.length <= 2));
  assert.ok(p.days.reduce((n, x) => n + x.activities.length, 0) <= 470);
  assert.equal(applyDayLimit([act('a', '10:00', 'repas')], { days: 1 }).length, 0);
  assert.equal(applyDayLimit([act('a', '10:00')], { days: 1 }).length, 1);
});
await t('consigne d’activités : pas de restaurant, temps libre avant un vol international', () => {
  { // goûts tirés des notes : liste blanche, textes nettoyés, ligne dédiée dans la consigne ; l'ancien rythme du profil est ignoré
    const req = validateRequest({ ...base, profile: { liked: ['nature', 'x'], disliked: ['vie-nocturne'], pace: 'intense', budget: 'sensible', loved: ['Sintra <script>'], avoid: ['Bar Y'] } });
    assert.deepEqual(req.profile.liked, ['nature']);
    assert.equal(req.profile.pace, undefined);
    const u = buildPrompt(req).user;
    assert.match(u, /Notes des voyages passés.*a aimé : nature.*a moins aimé : vie-nocturne.*trop chers.*Sintra.*ne pas reproposer\) : Bar Y/);
    assert.ok(!/<script/.test(u));
    assert.ok(!/rythme/i.test(u));
    assert.equal(validateRequest({ ...base, profile: 'x' }).profile, null);
    assert.doesNotMatch(buildPrompt(validateRequest(base)).user, /Notes des voyages/);
  }
  const u = buildPrompt(validateRequest({ ...base, pace: 'intense' })).user;
  assert.ok(u.includes(ACTIVITY_RULE));
  assert.match(u, /1 à 2 par jour/); assert.match(u, /0 à 1 les jours de grand trajet/); assert.match(u, /2 les jours pleins/);
  assert.match(u, /n’utilise pas la catégorie "repas"/); assert.match(u, /aucun restaurant/i); assert.match(u, /plus 2 h/); assert.match(u, /intérieur ou international/);
  assert.doesNotMatch(u, /propose un lieu pour le déjeuner|Rythme|autant d’activités|2 à 3 activités/);
  assert.ok(PLAN_SCHEMA.properties.days.items.properties.activities.items.properties.category.enum.includes('repas'));
  assert.ok(!JSON.stringify(PLAN_SCHEMA).includes('pace'));
  // budget : mêmes repères que l'écran du questionnaire (hébergement par personne et par nuit)
  assert.match(buildPrompt(validateRequest({ ...base, budget: 'petit' })).user, /Budget : petit budget.*25 à 50 € par personne et par nuit/);
  assert.match(buildPrompt(validateRequest({ ...base, budget: 'confort' })).user, /Budget : confort.*plus de 100 € par personne et par nuit/);
  const ob = fs.readFileSync(path.join(ROOT, 'src', 'onboarding.js'), 'utf8');
  assert.ok(ob.includes('Combien voulez-vous dépenser sur place ?') && ob.includes('Hôtels 3★ bien placés') && !ob.includes('par personne et par nuit')); // prix seulement dans la consigne
});

/* ------------------------------ longs voyages : tranches ------------------------------ */
await t('découpage : 10 jours = 1 appel, 11 = 6+5, 60 = 6×10 contigus', () => {
  assert.equal(splitSegments(validateRequest({ ...base, end: inDays(39) })).length, 1);
  assert.deepEqual(splitSegments(validateRequest({ ...base, end: inDays(40) })).map((x) => x.days), [6, 5]);
  const s60 = splitSegments(validateRequest({ ...base, end: inDays(89) }));
  assert.deepEqual(s60.map((x) => x.days), [10, 10, 10, 10, 10, 10]);
  assert.equal(s60[0].start, inDays(30)); assert.equal(s60[5].end, inDays(89));
  s60.forEach((x, i) => { if (i) assert.equal(x.start, inDays(30 + i * 10)); assert.equal(x.segment.tripDays, 60); });
});
// fournisseur simulé (format OpenAI) : relit la tranche demandée dans le prompt et répond avec le programme démo de cette tranche
const segFromPrompt = (rq, body) => {
  const u = body.messages[1].content;
  const m = u.match(/PARTIE (\d+) sur (\d+) : du (\S+) au (\S+) \((\d+) jour/);
  if (!m) return rq;
  const [, i, n, start, end, days] = m;
  const offset = Math.round((Date.parse(start) - Date.parse(rq.start)) / 864e5);
  return { ...rq, start, end, days: +days, segment: { index: i - 1, count: +n, offset, tripStart: rq.start, tripEnd: rq.end, tripDays: rq.days } };
};
await t('60 jours (fournisseur simulé) : 6 appels, consignes par tranche, contexte transmis, programme complet assemblé', async () => {
  const r60 = validateRequest({ ...base, end: inDays(89), destLat: 38.7223, destLon: -9.1393 });
  const f = fakeFetch((url, init) => {
    const seg = segFromPrompt(r60, JSON.parse(init.body));
    const raw = mockPlan(seg);
    // le modèle propose aussi des vols en trop : seuls l'aller (1re tranche) et le retour (dernière) sont gardés
    raw.flights = [{ from: 'CDG', to: 'LIS', date: seg.start, depart_time: '08:00', arrive_time: '09:50', airline: 'X', price_estimate: 100, notes: '' },
      { from: 'LIS', to: 'CDG', date: seg.end, depart_time: '18:00', arrive_time: '21:50', airline: 'X', price_estimate: 100, notes: '' }];
    return resp(200, { choices: [{ message: { content: JSON.stringify(raw) } }] });
  });
  const plan = await generatePlan(r60, aiConfig({ AI_API_KEY: 'k' }), { fetchImpl: f });
  assert.equal(f.calls.length, 6);
  const prompts = f.calls.map((c) => c.body.messages[1].content);
  prompts.forEach((u, i) => assert.match(u, new RegExp(`PARTIE ${i + 1} sur 6`)));
  assert.match(prompts[0], /uniquement le vol ALLER/); assert.match(prompts[5], /uniquement le vol RETOUR/); assert.match(prompts[2], /aucun vol/);
  assert.ok(!/Déjà prévu/.test(prompts[0]));
  assert.match(prompts[1], /Déjà prévu \(ne pas répéter\) : .*Castelo de São Jorge/); // en série : la 2e tranche voit déjà la 1re
  assert.match(prompts[3], /Déjà prévu \(ne pas répéter\) : .*Castelo de São Jorge/);
  assert.equal(plan.days.length, 60);
  plan.days.forEach((d, i) => assert.equal(d.date, inDays(30 + i)));
  assert.equal(plan.flights.length, 2);
  assert.deepEqual([plan.flights[0].from, plan.flights[0].date, plan.flights[1].to, plan.flights[1].date], ['CDG', inDays(30), 'CDG', inDays(89)]);
  assert.ok(plan.hotels.length >= 2 && plan.hotels.length <= 20);
  const names = plan.hotels.map((h) => `${h.name}|${h.check_in}`);
  assert.equal(new Set(names).size, names.length);
  for (let i = 1; i < plan.hotels.length; i++) assert.ok(plan.hotels[i].check_in >= plan.hotels[i - 1].check_out, 'hôtels sans chevauchement'); // fusion des séjours coupés par les tranches
  assert.equal(plan.start, inDays(30)); assert.equal(plan.end, inDays(89));
  assert.ok(paceCount(plan).every(([a]) => a <= 2));
});
await t('tranche en échec : 1 nouvelle tentative, puis échec propre de toute la génération (autres tranches annulées)', async () => {
  const r30 = validateRequest({ ...base, end: inDays(59) });
  const okRaw = (seg) => mockPlan(seg);
  let calls = 0, failed = 0;
  const flaky = await generatePlan(r30, aiConfig({ AI_API_KEY: 'k' }), { callSegment: async (seg) => { calls++; if (seg.segment.index === 1 && !failed++) throw new Error('HTTP 500'); return okRaw(seg); } });
  assert.equal(calls, 4); assert.equal(flaky.days.length, 30);
  const seen = [];
  await assert.rejects(generatePlan(r30, aiConfig({ AI_API_KEY: 'k' }), { callSegment: async (seg) => {
    seen.push(seg.segment.index);
    if (seg.segment.index === 1) throw new Error('HTTP 500');
    await new Promise((r) => setTimeout(r, 30));
    return okRaw(seg);
  } }), /HTTP 500/);
  // en série : la tranche 0 aboutit, la 1 échoue (2 tentatives), la 2 n'est pas lancée
  assert.deepEqual(seen, [0, 1, 1]);
  // tranche vide (sans activités) = échec aussi
  await assert.rejects(generatePlan(r30, aiConfig({ AI_API_KEY: 'k' }), { callSegment: async (seg) => ({ ...okRaw(seg), days: seg.segment.index === 2 ? [] : okRaw(seg).days }) }), /vide/);
});
await t('voyage court (≤ 10 jours) : tranche unique relancée une fois sur erreur passagère (délai, 429, 5xx, réseau)', async () => {
  const cfg = aiConfig({ AI_API_KEY: 'k' });
  for (const err of [Object.assign(new Error('aborted'), { name: 'AbortError' }), Object.assign(new Error('HTTP 429'), { status: 429 }), Object.assign(new Error('HTTP 503'), { status: 503 }), new TypeError('fetch failed')]) {
    const seen = [], tries = [];
    const plan = await generatePlan(req, cfg, { onAttempt: (n, i) => tries.push([n, i]), callSegment: async (seg) => { seen.push(seg.segment); if (seen.length === 1) throw err; return mockPlan(seg); } });
    assert.deepEqual(seen, [null, null], err.message); assert.deepEqual(tries, [[1, 0], [2, 0]]);
    assert.equal(plan.days.length, req.days);
  }
  // via le vrai appel : 1re réponse 500, 2e réponse correcte
  let n = 0;
  const f = fakeFetch(() => (++n === 1 ? resp(500, {}) : resp(200, { choices: [{ message: { content: JSON.stringify(mockPlan(req)) } }] })));
  const plan = await generatePlan(req, cfg, { fetchImpl: f });
  assert.equal(n, 2); assert.ok(plan.days.length);
  // deux échecs passagers : échec propre après 2 tentatives, pas plus
  const seen = [];
  await assert.rejects(generatePlan(req, cfg, { callSegment: async (seg) => { seen.push(seg.segment); throw Object.assign(new Error('HTTP 502'), { status: 502 }); } }), /HTTP 502/);
  assert.equal(seen.length, 2);
});
await t('pas de relance sur une erreur 4xx (requête refusée, clé invalide)', async () => {
  for (const status of [400, 401, 403, 404, 422]) {
    let n = 0;
    await assert.rejects(generatePlan(req, aiConfig({ AI_API_KEY: 'k' }), { callSegment: async () => { n++; throw Object.assign(new Error(`HTTP ${status}`), { status }); } }), new RegExp(`HTTP ${status}`));
    assert.equal(n, 1, String(status));
  }
  // via le vrai appel Gemini : clé refusée (400 / 403) → un seul appel
  for (const status of [400, 403]) {
    let n = 0;
    await assert.rejects(generatePlan(req, aiConfig({ AI_PROVIDER: 'gemini', AI_API_KEY: 'k' }), { fetchImpl: fakeFetch(() => { n++; return resp(status, { error: { message: 'API key not valid' } }); }) }));
    assert.equal(n, 1, String(status));
  }
  assert.equal(isTransientError({ status: 429 }), true); assert.equal(isTransientError({ status: 500 }), true); assert.equal(isTransientError({ status: 401 }), false);
});
await t('délais : 120 s par appel, 2 tentatives, délai global 4 min pour une tranche unique', async () => {
  assert.equal(AI_CALL_TIMEOUT_MS, 120000); assert.equal(AI_ATTEMPTS, 2);
  const t0 = Date.now(), seen = [];
  await assert.rejects(generatePlan(req, aiConfig({ AI_API_KEY: 'k' }), { timeoutMs: 40, callSegment: (seg, ctx, o) => new Promise((_, reject) => {
    seen.push(o.timeoutMs);
    setTimeout(() => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })), o.timeoutMs);
  }) }));
  assert.equal(seen.length, 2); assert.ok(seen[0] === 40 && seen[1] <= 40);
  assert.ok(Date.now() - t0 < 1000);
  const src = fs.readFileSync(new URL('../src/onboarding.js', import.meta.url), 'utf8');
  assert.match(src, /Encore un instant…/);
  assert.doesNotMatch(src.slice(src.indexOf("fetch('./api/ai/plan'"), src.indexOf("fetch('./api/ai/plan'") + 200), /timeout/i);
});
await t('délai global proportionnel aux lots : une tranche bloquée fait échouer la génération à temps', async () => {
  const r60 = validateRequest({ ...base, end: inDays(89) });
  const t0 = Date.now();
  await assert.rejects(generatePlan(r60, aiConfig({ AI_API_KEY: 'k' }), { timeoutMs: 60, callSegment: (seg, ctx, o) => new Promise((resolve, reject) => {
    if (seg.segment.index !== 4) return resolve(mockPlan(seg));
    setTimeout(() => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })), o.timeoutMs);
  }) }));
  assert.ok(Date.now() - t0 < 1500, `${Date.now() - t0} ms`);
});
await t('démo 60 jours : programme varié, 1 à 2 activités par jour, hôtels alternés, sous la limite d’éléments', async () => {
  for (const pace of [undefined, 'intense']) { // ancien champ ignoré
    const r60 = validateRequest({ ...base, end: inDays(89), pace });
    const p = await generatePlan(r60, aiConfig({ AI_MOCK: '1' }));
    assert.equal(p.days.length, 60); assert.equal(p.flights.length, 2); assert.equal(p.title, 'Lisbonne en 60 jours');
    assert.ok(p.hotels.length >= 4, pace);
    const counts = paceCount(p);
    assert.ok(counts.every(([a, m]) => a >= 1 && a <= 2 && m === 0), pace);
    assert.equal(counts[0][0], 1); assert.equal(counts[59][0], 1); // arrivée et départ plus légers
    assert.ok(counts.filter(([a]) => a === 2).length > 40, 'jours pleins à 2 activités');
    assert.ok(new Set(p.days.map((d) => d.title)).size >= 8, 'journées variées');
    const trip = planToTrip(p, {});
    assert.ok(trip.items.length <= 470, `${trip.items.length} éléments`);
    assert.equal(cleanTrip({ ...trip, items: trip.items.map((it, k) => ({ ...it, id: 'x' + k })) }).items.length, trip.items.length);
  }
});

/* ------------------------------ ordre des trajets dans la journée (bug des « 3 trajets ») ------------------------------ */
await t('orderByDay : trains et vols rangés à leur heure parmi les activités du jour (le retour ne coupe plus la journée)', () => {
  const items = [
    { id: 't1', type: 'transport', mode: 'train', date: '2027-03-01', time: '08:25', order: 0 },
    { id: 't2', type: 'transport', mode: 'train', date: '2027-03-05', time: '17:30', order: 1 },
    { id: 'a', type: 'activity', date: '2027-03-05', time: '09:30', order: 0 },
    { id: 'b', type: 'activity', date: '2027-03-05', time: '', order: 1 },
    { id: 'c', type: 'activity', date: '2027-03-05', time: '15:00', order: 2 },
    { id: 'd', type: 'activity', date: '2027-03-01', time: '', order: 0 },
    { id: 'h', type: 'hotel', checkIn: '2027-03-01', order: 0 },
  ];
  orderByDay(items, '2027-03-01', '2027-03-05');
  const day = (d) => items.filter((i) => i.date === d).sort((x, y) => x.order - y.order).map((i) => i.id);
  assert.deepEqual(day('2027-03-05'), ['a', 'b', 'c', 't2']);
  assert.deepEqual(day('2027-03-01'), ['t1', 'd']);
  // retour sans heure : en fin de dernier jour
  const j = [{ id: 'x', type: 'activity', date: '2027-03-05', time: '' }, { id: 'f', type: 'flight', date: '2027-03-05', time: '' }, { id: 'y', type: 'activity', date: '2027-03-05', time: '' }];
  orderByDay(j, '2027-03-01', '2027-03-05');
  assert.equal(j.find((i) => i.id === 'f').order, 2);
});

await t('Strasbourg / Colmar en train (mode test) : le train du retour est le dernier élément du dernier jour', async () => {
  const r = validateRequest({ ...base, destination: 'Strasbourg', transport: 'train' });
  const p = await generatePlan(r, aiConfig({ AI_MOCK: '1' }));
  const trip = planToTrip(p, {});
  trip.items.forEach((it, k) => { it.id = it.id || 'i' + k; });
  const last = dayActivities(trip, END);
  assert.ok(last.length >= 2);
  const tr = last.filter((i) => i.type === 'transport' && i.mode === 'train');
  assert.equal(tr.length, 1, 'un seul train le dernier jour');
  assert.equal(last[last.length - 1], tr[0], 'le train du retour termine la journée');
  const first = dayActivities(trip, START);
  assert.equal(first[0].type, 'transport', 'le train aller ouvre le premier jour');
});

/* ------------------------------ calendrier de période ------------------------------ */
await t('calendrier : départ puis retour, réinitialisation avant le départ, jours passés et au-delà de 60 jours ignorés', () => {
  const min = '2026-11-16', o = { min, maxDays: 60 };
  let s = { start: '', end: '' };
  s = pickDate(s, '2026-11-10', o); assert.deepEqual(s, { start: '', end: '' }); // passé
  s = pickDate(s, '2026-11-19', o); assert.deepEqual(s, { start: '2026-11-19', end: '' });
  s = pickDate(s, '2026-11-17', o); assert.deepEqual(s, { start: '2026-11-17', end: '' }); // avant le départ → nouveau départ
  assert.deepEqual(pickDate(s, '2027-01-16', o), s); // 61 jours : ignoré
  s = pickDate(s, '2027-01-15', o); assert.deepEqual(s, { start: '2026-11-17', end: '2027-01-15' }); // 60 jours : accepté
  s = pickDate(s, '2026-12-01', o); assert.deepEqual(s, { start: '2026-12-01', end: '' }); // période complète → recommence
  assert.deepEqual(pickDate(s, '2026-12-01', o), { start: '2026-12-01', end: '2026-12-01' }); // voyage d'un jour
  assert.equal(rangeSummary('2026-11-19', '2026-11-27'), '19 nov. → 27 nov. · 9 jours');
  assert.equal(rangeSummary('2027-02-09', '2027-02-09'), '9 févr. → 9 févr. · 1 jour');
  assert.match(rangeSummary('2026-11-19', ''), /choisissez la date de retour/);
});

/* ------------------------------ serveur : parcours complet ------------------------------ */
function request(port, { method = 'GET', path: p = '/', headers = {}, body, raw } = {}) {
  return new Promise((resolve, reject) => {
    const data = raw ?? (body === undefined ? null : JSON.stringify(body));
    const r = http.request({ host: '127.0.0.1', port, method, path: p, headers: { ...(data ? { 'Content-Type': 'application/json' } : {}), ...headers } }, (res) => {
      let text = ''; res.setEncoding('utf8');
      res.on('data', (c) => { text += c; });
      res.on('end', () => { let json = null; try { json = JSON.parse(text); } catch { /* */ } resolve({ status: res.statusCode, text, json }); });
    });
    r.on('error', (e) => (e.code === 'ECONNRESET' || e.code === 'EPIPE' ? resolve({ status: 413, text: '', json: null }) : reject(e)));
    if (data) r.write(data);
    r.end();
  });
}
async function startServer(env) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'voyage-ai-'));
  const port = 20000 + Math.floor(Math.random() * 20000);
  const child = spawn(process.execPath, [path.join(ROOT, 'server/index.js')], {
    env: { PATH: process.env.PATH, DATA_DIR: dataDir, PORT: String(port), HOST: '127.0.0.1', LOCAL_HTTPS: 'off', NO_OPEN: '1', PUSH: 'off', STATIC_DIR: path.join(dataDir, 'nodist'), ...env },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  for (let i = 0; i < 50; i++) {
    try { await request(port, { path: '/api/health' }); return { port, stop: () => child.kill() }; } catch { await new Promise((r) => setTimeout(r, 100)); }
  }
  child.kill(); throw new Error('serveur non démarré');
}
const PASSWORD = 'test-' + crypto.randomBytes(6).toString('hex');
function loginCookie(port) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify({ password: PASSWORD });
    const r = http.request({ host: '127.0.0.1', port, method: 'POST', path: '/api/auth/login', headers: { 'Content-Type': 'application/json' } }, (res) => {
      res.resume(); res.on('end', () => resolve(String(res.headers['set-cookie']?.[0] || '').split(';')[0]));
    });
    r.on('error', reject); r.write(data); r.end();
  });
}

{
  await t('AI_MOCK : les goûts des voyages notés arrivent jusqu’au programme généré', async () => {
    const plan = await generatePlan(validateRequest({ ...base, profile: { liked: ['nature', 'plage', 'pirate'] } }), aiConfig({ AI_MOCK: '1' }));
    assert.match(plan.tips[0], /notes de voyage : plus de nature et plage/);
  });
  const s = await startServer({ AI_MOCK: '1', APP_PASSWORD: PASSWORD });
  try {
    const Cookie = await loginCookie(s.port);
    assert.ok(Cookie.startsWith('voyage_sid='));
    const H = { Cookie };
    await t('serveur AI_MOCK : connexion requise (401 sans session)', async () => {
      assert.equal((await request(s.port, { method: 'POST', path: '/api/ai/plan', body: base })).status, 401);
      assert.equal((await request(s.port, { path: '/api/ai/status' })).status, 401);
    });
    await t('serveur AI_MOCK : statut activé + programme réaliste renvoyé', async () => {
      const st = await request(s.port, { path: '/api/ai/status', headers: H });
      assert.equal(st.json.enabled, true); assert.equal(st.json.mock, true);
      assert.equal(st.json.usage.limit, 10); assert.equal(typeof st.json.usage.used, 'number');
      const r = await request(s.port, { method: 'POST', path: '/api/ai/plan', headers: H, body: { ...base, wishes: '<script>alert(1)</script>' } });
      assert.equal(r.status, 200); assert.equal(r.json.mock, true);
      const p = r.json.plan;
      assert.equal(p.days.length, 5); assert.equal(p.flights[0].from, 'CDG'); assert.equal(p.flights[0].to, 'LIS');
      assert.ok(p.hotels[0].lat && p.days[1].activities.every((a) => Number.isFinite(a.lat)));
      assert.ok(!/[<>]/.test(r.text));
      // le programme reçu se convertit en voyage valide pour l'app
      const trip = planToTrip(p, {});
      assert.ok(cleanTrip({ ...trip, items: trip.items.map((it, k) => ({ ...it, id: 'x' + k })) }).items.length > 10);
    });
    await t('serveur : demande invalide → 400, mauvais type → 415, trop gros → 413', async () => {
      const bad = await request(s.port, { method: 'POST', path: '/api/ai/plan', headers: H, body: { ...base, travelers: 99 } });
      assert.equal(bad.status, 400); assert.match(bad.json.error, /voyageurs/);
      assert.equal((await request(s.port, { method: 'POST', path: '/api/ai/plan', headers: { ...H, 'Content-Type': 'text/plain' }, raw: 'x' })).status, 415);
      const big = await request(s.port, { method: 'POST', path: '/api/ai/plan', headers: H, body: { ...base, wishes: 'x'.repeat(20000) } });
      assert.equal(big.status, 413);
    });
    await t('serveur : voyage de 60 jours accepté (démo), 61 jours refusé', async () => {
      const ok = await request(s.port, { method: 'POST', path: '/api/ai/plan', headers: H, body: { ...base, end: inDays(89) } });
      assert.equal(ok.status, 200); assert.equal(ok.json.plan.days.length, 60); assert.equal(ok.json.plan.flights.length, 2);
      const ko = await request(s.port, { method: 'POST', path: '/api/ai/plan', headers: H, body: { ...base, end: inDays(90) } });
      assert.equal(ko.status, 400); assert.match(ko.json.error, /60 jours/);
    });
    await t('serveur : limite par session (429 après quelques générations)', async () => {
      const codes = [];
      for (let i = 0; i < 6; i++) codes.push((await request(s.port, { method: 'POST', path: '/api/ai/plan', headers: H, body: base })).status);
      assert.ok(codes.includes(429), codes.join(','));
      const r = await request(s.port, { method: 'POST', path: '/api/ai/plan', headers: H, body: base });
      assert.equal(r.status, 429); assert.ok(r.json.error.length > 5);
    });
  } finally { s.stop(); }
}
{
  const s = await startServer({ APP_PASSWORD: PASSWORD, AI_API_KEY: '' });
  try {
    const H = { Cookie: await loginCookie(s.port) };
    await t('serveur sans clé : 503 et message clair en français', async () => {
      const st = await request(s.port, { path: '/api/ai/status', headers: H });
      assert.equal(st.json.enabled, false); assert.equal(st.json.mock, false);
      const r = await request(s.port, { method: 'POST', path: '/api/ai/plan', headers: H, body: base });
      assert.equal(r.status, 503); assert.equal(r.json.code, 'ai_disabled');
      assert.equal(r.json.error, 'La création par IA n’est pas encore activée sur ce serveur');
    });
  } finally { s.stop(); }
}
{
  // une vraie clé factice + fournisseur injoignable (AI_BASE_URL local refusé car non https) : échec propre, clé jamais renvoyée
  const s = await startServer({ APP_PASSWORD: PASSWORD, AI_API_KEY: 'sk-secret-ne-pas-divulguer', AI_BASE_URL: 'https://127.0.0.1:1/v1/chat/completions' });
  try {
    const H = { Cookie: await loginCookie(s.port) };
    await t('serveur : fournisseur en échec → 502 générique, clé jamais divulguée', async () => {
      const r = await request(s.port, { method: 'POST', path: '/api/ai/plan', headers: H, body: base });
      assert.equal(r.status, 502); assert.equal(r.json.code, 'ai_failed');
      assert.ok(!r.text.includes('sk-secret'));
      assert.ok(!(await request(s.port, { path: '/api/ai/status', headers: H })).text.includes('sk-secret'));
    });
  } finally { s.stop(); }
}

await t('hébergement : liste blanche, défaut « mix », prompt et mock Airbnb', () => {
  assert.equal(validateRequest({ ...base, accommodation: 'hotel' }).accommodation, 'hotel');
  assert.equal(validateRequest({ ...base, accommodation: 'airbnb' }).accommodation, 'airbnb');
  assert.equal(validateRequest({ ...base }).accommodation, 'mix');
  assert.equal(validateRequest({ ...base, accommodation: 'palace' }).accommodation, 'mix');
  assert.match(buildPrompt(validateRequest({ ...base, accommodation: 'airbnb' })).user, /Airbnb/);
  assert.match(buildPrompt(validateRequest({ ...base, accommodation: 'hotel' })).user, /hôtels/i);
  const plan = mockPlan(validateRequest({ ...base, accommodation: 'airbnb' }));
  assert.match(plan.hotels[0].name + plan.hotels[0].notes, /Airbnb|Appartement|Maison/i);
});

await t('trains : préférence, schéma, nettoyage et conversion en étape « train »', () => {
  assert.equal(validateRequest({ ...base, transport: 'train' }).transport, 'train');
  assert.equal(validateRequest({ ...base, transport: 'fusée' }).transport, 'auto');
  assert.ok(PLAN_SCHEMA.required.includes('trains'));
  const req = validateRequest({ ...base, transport: 'train' });
  assert.match(buildPrompt(req).user || JSON.stringify(buildPrompt(req)), /TRAIN/);
  const plan = sanitizePlan(mockPlan(req), req);
  assert.equal(plan.trains.length, 1);
  const bad = sanitizePlan({ ...mockPlan(req), trains: [{ from: 'A', to: 'A' }, { from: '<b>Gare</b>', to: 'Lyon', from_lat: 999, date: '1990-01-01' }] }, req);
  assert.equal(bad.trains.length, 1); assert.equal(bad.trains[0].from_lat, null); assert.equal(bad.trains[0].date, END);
  const trip = planToTrip(plan, {});
  const tr = trip.items.find((i) => i.type === 'transport');
  assert.equal(tr.mode, 'train'); assert.equal(tr.flightNo, 'AP 123'); assert.equal(tr.place.label, 'Lisboa Santa Apolónia'); assert.equal(tr.price, 64);
});

await t('gare de départ : gardée pour le train, ignorée sinon, et donnée à l’IA', () => {
  const req = validateRequest({ ...base, transport: 'train', fromStation: '  Strasbourg <b>Gare</b> ' });
  assert.equal(req.fromStation, 'Strasbourg Gare');
  assert.match(buildPrompt(req).user, /Gare de départ : Strasbourg Gare/);
  assert.equal(validateRequest({ ...base, transport: 'avion', fromStation: 'Strasbourg' }).fromStation, '');
  assert.doesNotMatch(buildPrompt(validateRequest({ ...base, transport: 'auto' })).user, /Gare de départ/);
});

await t('roadtrip : détecté dans les souhaits (casse, accents, tirets), pas dans les formulations négatives', () => {
  for (const w of ['Roadtrip', 'road trip', 'ROAD-TRIP', 'un roadtrip au Québec', 'en voiture', 'En Voiture', 'circuit', ' Circùit ', 'par la route', 'voyage en voiture', 'itinérance']) {
    assert.equal(isRoadtripWish(w), true, w);
  }
  for (const w of ['', 'un restaurant romantique', 'pas en voiture', 'sans voiture', 'éviter la voiture', 'pas de roadtrip', 'sans circuit']) {
    assert.equal(isRoadtripWish(w), false, w);
  }
  const viaField = validateRequest({ ...base, transport: 'roadtrip' });
  assert.equal(viaField.transport, 'roadtrip');
  assert.equal(viaField.roadtrip, true);
  const viaWish = validateRequest({ ...base, end: inDays(43), wishes: 'Roadtrip' });
  assert.equal(viaWish.transport, 'auto');
  assert.equal(viaWish.roadtrip, true);
  assert.equal(isRoadtrip(viaWish), true);
  assert.equal(isRoadtrip(validateRequest(base)), false);
});

await t('roadtrip : consigne de circuit, pas « garde le même hôtel », contexte d’étape transmis en série', async () => {
  const req = validateRequest({ ...base, end: inDays(43), destination: 'Québec', wishes: 'Roadtrip', destLat: 46.8139, destLon: -71.208 });
  assert.equal(req.days, 14);
  assert.equal(splitSegments(req).length, 2);
  const { system, user } = buildPrompt(req);
  assert.match(user, /ROADTRIP/);
  assert.match(user, /3 à 4 h/);
  assert.match(user, /jamais tout le séjour/);
  assert.equal(user.includes(ROADTRIP_INSTRUCTION.slice(0, 40)), true);
  assert.match(system, /noms officiels|quartier/);
  assert.doesNotMatch(user, /Garde le même hébergement/);
  const withCtx = buildPrompt(req, {
    hotels: ['Auberge du Vieux-Québec (Québec), du 2027-06-01 au 2027-06-08'],
    lastHotel: 'Auberge du Vieux-Québec (Québec), du 2027-06-01 au 2027-06-08',
    lastCity: 'Québec',
    cities: ['Québec'],
    activities: ['Château Frontenac'],
  });
  assert.doesNotMatch(withCtx.user, /Garde le même hébergement/);
  assert.match(withCtx.user, /Change d’hébergement dès que tu changes d’étape/);
  assert.match(withCtx.user, /Dernière ville : Québec/);
  assert.match(withCtx.user, /Villes déjà visitées : Québec/);
  assert.match(withCtx.user, /Poursuis le circuit/);
  assert.match(buildPrompt(validateRequest({ ...base, end: inDays(43) }), { hotels: ['Hôtel X (Lisboa)'] }).user, /Garde le même hébergement si la zone ne change pas/);

  const ctxSeen = [];
  const plan = await generatePlan(req, aiConfig({ AI_API_KEY: 'k' }), { callSegment: async (seg, ctx) => {
    ctxSeen.push(ctx);
    const raw = mockPlan(seg);
    if (seg.segment.index === 0) {
      raw.hotels = [{ name: 'Auberge du Vieux-Québec', address: '12 rue Sainte-Anne, Québec', lat: 46.813, lon: -71.208, check_in: seg.start, check_out: seg.end, price_per_night: 140, notes: '' }];
      const last = raw.days[raw.days.length - 1];
      last.activities = [
        { name: 'Promenade', time: '18:00', address: 'Petit-Champlain, Québec', lat: 46.812, lon: -71.203, duration_min: 60, price_estimate: 0, category: 'visite', notes: '' },
      ];
    }
    return raw;
  } });
  assert.equal(ctxSeen[0], null);
  assert.ok(ctxSeen[1]);
  assert.match(ctxSeen[1].lastHotel || '', /Auberge du Vieux-Québec/);
  assert.match(ctxSeen[1].lastCity || '', /Québec/i);
  assert.ok((ctxSeen[1].cities || []).some((c) => /québec/i.test(c)));
  assert.equal(plan.days.length, 14);
  assert.equal(plan.roadtrip, true);
  assert.equal(plan.geoMaxKm, GEO_RADIUS_KM_WIDE);
});

await t('fusion des hôtels : même nom dans deux villes reste deux séjours ; même ville et dates contiguës fusionnent', () => {
  const req = validateRequest({ ...base, end: inDays(43), wishes: 'Roadtrip', destination: 'Québec' });
  const blank = { title: 'T', summary: 'S', destination: { name: 'Québec', country: 'Canada', lat: 46.81, lon: -71.21 }, flights: [], trains: [], tips: [], travelers: 2 };
  const h = (name, address, lat, lon, check_in, check_out) => ({ name, address, lat, lon, check_in, check_out, price_per_night: 100, notes: '' });
  const p1 = { ...blank, start: req.start, end: inDays(36), days: [{ date: req.start, title: 'J', activities: [{ name: 'A', time: '10:00', address: 'Québec', lat: 46.81, lon: -71.21, duration_min: 60, price_estimate: 0, category: 'visite', notes: '' }] }],
    hotels: [h('Hôtel du Parc', '12 rue X, Québec, QC', 46.81, -71.21, req.start, inDays(36))] };
  const p2 = { ...blank, start: inDays(36), end: inDays(43), days: [{ date: inDays(36), title: 'J', activities: [{ name: 'B', time: '10:00', address: 'Montréal', lat: 45.5, lon: -73.57, duration_min: 60, price_estimate: 0, category: 'visite', notes: '' }] }],
    hotels: [h('Hôtel du Parc', '99 rue Y, Montréal, QC', 45.50, -73.57, inDays(36), inDays(43))] };
  const merged = mergeSegments([p1, p2], req);
  assert.equal(merged.hotels.length, 2, 'même nom, villes différentes');
  const sameCity = mergeSegments([
    { ...p1, hotels: [h('Hôtel du Parc', '12 rue X, Québec, QC', 46.81, -71.21, req.start, inDays(36))] },
    { ...p2, hotels: [h('Hôtel du Parc', '12 rue X, Québec, QC', 46.81, -71.21, inDays(36), inDays(43))] },
  ], req);
  assert.equal(sameCity.hotels.length, 1);
  assert.equal(sameCity.hotels[0].check_in, req.start);
  assert.equal(sameCity.hotels[0].check_out, inDays(43));
});

await t('rayon des coordonnées : 150 km par défaut, ~1000 km pour un roadtrip ou une région/un pays', () => {
  const tad = { name: 'Tadoussac', address: 'Tadoussac, QC', time: '11:00', lat: 48.1436, lon: -69.7178, duration_min: 90, price_estimate: 0, category: 'nature', notes: '' };
  const raw = (req) => sanitizePlan({
    title: 'T', destination: { name: 'Québec', country: 'Canada', lat: 46.8139, lon: -71.208 }, flights: [], hotels: [],
    days: [{ title: 'J1', activities: [tad] }],
  }, req);
  const city = raw(validateRequest({ ...base, end: START, destination: 'Québec', destLat: 46.8139, destLon: -71.208 }));
  assert.equal(city.days[0].activities[0].lat, null); // ~185 km, filtré
  assert.equal(city.geoMaxKm, GEO_RADIUS_KM);
  const road = raw(validateRequest({ ...base, end: START, destination: 'Québec', destLat: 46.8139, destLon: -71.208, wishes: 'Roadtrip' }));
  assert.equal(road.days[0].activities[0].lat, 48.1436);
  assert.equal(road.geoMaxKm, GEO_RADIUS_KM_WIDE);
  const area = raw(validateRequest({ ...base, end: START, destination: 'Québec', destLat: 46.8139, destLon: -71.208, destArea: true }));
  assert.equal(area.days[0].activities[0].lat, 48.1436);
  const byName = raw(validateRequest({ ...base, end: START, destination: 'Canada', destLat: 46.8139, destLon: -71.208 }));
  assert.equal(byName.geoMaxKm, GEO_RADIUS_KM_WIDE);
  const typed = validateRequest({ ...base, end: START, destination: 'Québec', destLat: 46.8139, destLon: -71.208, destTypes: ['administrative_area_level_1'] });
  assert.equal(typed.destArea, true);
  assert.equal(raw(typed).geoMaxKm, GEO_RADIUS_KM_WIDE);
  assert.equal(coordRadiusKm(validateRequest({ ...base, destination: 'Lisbonne' })), GEO_RADIUS_KM);
});

await t('géocodage : un lieu à ~200 km est retenu si maxKm est élargi (roadtrip)', async () => {
  const plan = sanitizePlan({ title: 'T', destination: { name: 'Québec', lat: 46.8139, lon: -71.208 }, flights: [], hotels: [],
    days: [{ title: 'J1', activities: [{ name: 'Tadoussac', address: 'Tadoussac, QC' }] }] },
    validateRequest({ ...base, end: START, destination: 'Québec', destLat: 46.8139, destLon: -71.208, wishes: 'Roadtrip' }));
  const trip = planToTrip(plan, {});
  const search = async () => [{ label: 'Tadoussac, QC', lat: 48.1436, lon: -69.7178 }];
  const activity = (t) => t.items.find((i) => i.type === 'activity');
  const kept = { ...trip, items: trip.items.map((it) => ({ ...it })) };
  await geocodeMissing(kept, search, { maxKm: GEO_RADIUS_KM_WIDE });
  assert.equal(activity(kept).place.lat, 48.1436);
  const dropped = { ...trip, items: trip.items.map((it) => ({ ...it })) };
  await geocodeMissing(dropped, search, { maxKm: GEO_RADIUS_KM });
  assert.equal(activity(dropped).place, null);
});

await t('prompt : envies détaillées, priorité aux envies parmi les 1 à 2 activités, incontournables conservés', () => {
  assert.deepEqual(Object.keys(INTEREST_GUIDES), INTERESTS);
  const u = buildPrompt(validateRequest({ ...base, interests: ['nature', 'sport'] })).user;
  assert.match(u, /Envies \(à respecter en priorité\)/);
  assert.match(u, /parcs, jardins, randonnées/);
  assert.match(u, /vélo.*kayak.*surf|kayak.*vélo.*surf/);
  assert.match(u, /parmi les 1 à 2 activités du jour/);
  assert.match(u, /must_see/);
  assert.match(u, /incontournables/);
  assert.ok(u.includes(ACTIVITY_RULE));
  assert.doesNotMatch(u, /deux activités sur trois|au moins une activité pour chaque envie|Rythme/);
  assert.doesNotMatch(u, /Envies : nature, sport/);
  const none = buildPrompt(validateRequest({ ...base, interests: [] })).user;
  assert.match(none, /aucune préférence/);
  assert.match(none, /équilibré/);
  assert.match(none, /incontournables/);
  assert.equal(interestsPrompt(validateRequest({ ...base, interests: [] })).startsWith('Envies : aucune préférence'), true);
  assert.ok(PLAN_SCHEMA.properties.days.items.properties.activities.items.properties.must_see);
  assert.ok(PLAN_SCHEMA.properties.days.items.properties.activities.items.required.includes('must_see')); // schéma strict (OpenAI)
});

await t('activités du jour : incontournables d’abord, puis envies, sans dépasser 2 (1 le jour d’arrivée / départ)', () => {
  const items = [
    act('Boutique A', '09:00', 'shopping'),
    act('Boutique B', '10:00', 'shopping'),
    act('Boutique C', '11:00', 'shopping'),
    act('Boutique D', '12:00', 'shopping'),
    { ...act('Tour de Belém', '14:00', 'culture'), must_see: true },
    act('Kayak sur le Tage', '16:00', 'sport'),
    act('Déjeuner', '13:00', 'repas'),
    act('Dîner', '20:00', 'repas'),
  ];
  const r5 = validateRequest({ ...base, end: inDays(34), interests: ['sport'] });
  const names = (kept) => kept.filter((a) => a.category !== 'repas').map((a) => a.name);
  const full = applyDayLimit(items, r5, 2); // jour plein : incontournable + envie, repas retirés
  assert.deepEqual(names(full).sort(), ['Kayak sur le Tage', 'Tour de Belém']);
  assert.equal(full.filter((a) => a.category === 'repas').length, 0);
  assert.deepEqual(names(applyDayLimit(items, r5, 0)), ['Tour de Belém']); // arrivée : l'incontournable seul
  // sans envies ni incontournable : les premières, comme avant
  const r0 = validateRequest({ ...base, end: inDays(34), interests: [] });
  assert.deepEqual(names(applyDayLimit(items.filter((a) => !a.must_see && a.category !== 'sport'), r0, 2)), ['Boutique A', 'Boutique B']);
  // sans envies : un incontournable plus loin dans la liste est tout de même gardé
  const later = names(applyDayLimit(items.filter((a) => a.category !== 'sport'), r0, 2));
  assert.ok(later.includes('Tour de Belém')); assert.equal(later.length, 2);
  // l'envie passe avant l'ordre d'origine
  assert.deepEqual(names(applyDayLimit(items.filter((a) => !a.must_see), r5, 0)), ['Kayak sur le Tage']);
  // sanitizePlan transmet must_see et applique le même tri (voyage d'un jour : 2 activités)
  const plan = sanitizePlan({
    title: 'T', destination: { name: 'Lisbonne' }, flights: [], hotels: [],
    days: [{ title: 'J1', activities: items }],
  }, validateRequest({ ...base, end: START, interests: ['sport'] }));
  assert.deepEqual(names(plan.days[0].activities).sort(), ['Kayak sur le Tage', 'Tour de Belém']);
  assert.equal(plan.days[0].activities.find((a) => a.name === 'Tour de Belém').must_see, true);
  assert.equal(sanitizePlan({ title: 'T', destination: { name: 'L' }, flights: [], hotels: [], days: [{ title: 'J', activities: [{ ...act('X', '10:00'), must_see: 'oui' }] }] }, validateRequest({ ...base, end: START })).days[0].activities[0].must_see, false);
});

await t('pas de restaurant, et trajet + 2 h avant tout vol, intérieur compris', () => {
  assert.equal(isRestaurantActivity(act('Déjeuner chez Fialho', '13:00', 'repas')), true);
  assert.equal(isRestaurantActivity(act('Restaurant Belcanto', '20:00', 'gastronomie')), true);
  assert.equal(isRestaurantActivity(act('Winstub S’Kaechele', '12:30', 'gastronomie')), true);
  assert.equal(isRestaurantActivity(act('Dégustation au Domaine Bruno Sorg', '14:30', 'gastronomie')), false);
  assert.equal(isRestaurantActivity(act('Pastéis de Belém', '11:15', 'gastronomie')), false);
  assert.equal(isInternationalFlight({ from: 'CDG', to: 'LIS' }), true);
  assert.equal(isInternationalFlight({ from: 'CDG', to: 'NCE' }), false);
  assert.equal(departsFromTrip({ from: 'LIS', to: 'CDG', date: END }, 'CDG', START), true);
  assert.equal(departsFromTrip({ from: 'ORY', to: 'LIS', date: START }, 'CDG', START), false); // aller du premier jour, même via Orly
  assert.equal(departsFromTrip({ from: 'NCE', to: 'CDG', date: END }, 'CDG', START), true);
  assert.equal(departsFromTrip({ from: 'CDG', to: 'NCE', date: END }, 'CDG', START), false);
  const nce = airportPlace('NCE');
  const near = { lat: nce.lat + 0.02, lon: nce.lon };
  const far = { lat: nce.lat + 0.7, lon: nce.lon };
  assert.ok(transferMinutes(near, nce) < transferMinutes(far, nce));
  const domestic = [
    { ...act('Matin à Nice', '09:00', 'culture'), ...near, duration_min: 90 },
    { ...act('Après-midi à Nice', '16:30', 'visite'), ...near, duration_min: 90 },
    act('Sans heure', '', 'visite'),
  ];
  assert.deepEqual(freeBeforeFlight(domestic, [{ from: 'NCE', to: 'CDG', depart_time: '18:40' }]).map((a) => a.name), ['Matin à Nice']);
  const at = (name, place) => ({ ...act(name, '11:00', 'visite'), ...place, duration_min: 60 });
  assert.deepEqual(freeBeforeFlight([at('Loin', far)], [{ from: 'NCE', to: 'CDG', depart_time: '15:00' }]).map((a) => a.name), []);
  assert.deepEqual(freeBeforeFlight([at('Près', near)], [{ from: 'NCE', to: 'CDG', depart_time: '15:00' }]).map((a) => a.name), ['Près']);
  const noPlace = { name: 'Visite', time: '14:00', duration_min: 60, lat: null, lon: null, category: 'visite' };
  assert.equal(freeBeforeFlight([noPlace], [{ from: 'NCE', to: 'CDG', depart_time: '18:00' }], { hotel: far }).length, 0);
  assert.equal(freeBeforeFlight([noPlace], [{ from: 'NCE', to: 'CDG', depart_time: '18:00' }], { hotel: near }).length, 1);
  const req = validateRequest(base);
  const mid = inDays(32);
  const plan = sanitizePlan({
    title: 'T', destination: { name: 'Lisbonne' },
    flights: [
      { from: 'ORY', to: 'LIS', date: START, depart_time: '07:05', arrive_time: '09:10' },
      { from: 'LIS', to: 'JFK', date: mid, depart_time: '18:40', arrive_time: '22:00' },
    ],
    hotels: [],
    days: [
      { title: 'A', activities: [act('Après l’arrivée', '15:00', 'visite'), act('Dîner', '20:30', 'repas')] },
      { title: 'B', activities: [act('Musée', '10:00')] },
      { title: 'C', activities: [
        { ...act('Matin au château', '09:00', 'culture'), duration_min: 90 },
        act('Restaurant Belcanto', '13:00', 'gastronomie'),
        { ...act('Après-midi au mirador', '16:00', 'visite'), duration_min: 60 },
      ] },
      { title: 'D', activities: [act('Dégustation au domaine', '11:00', 'gastronomie')] },
      { title: 'E', activities: [act('Marché', '10:00', 'shopping')] },
    ],
  }, req);
  assert.deepEqual(plan.days[0].activities.map((a) => a.name), ['Après l’arrivée']);
  assert.deepEqual(plan.days[2].activities.map((a) => a.name), ['Matin au château']);
  assert.deepEqual(plan.days[3].activities.map((a) => a.name), ['Dégustation au domaine']);
  assert.equal(plan.days.some((d) => d.activities.some(isRestaurantActivity)), false);
  const nice = validateRequest({ ...base, destination: 'Nice', end: inDays(34) });
  const back = sanitizePlan({
    title: 'T', destination: { name: 'Nice', lat: nce.lat, lon: nce.lon },
    flights: [{ from: 'NCE', to: 'CDG', date: mid, depart_time: '18:40', arrive_time: '20:00' }],
    hotels: [{ name: 'Hôtel Nice', address: 'Promenade des Anglais, Nice', lat: near.lat, lon: near.lon, check_in: START, check_out: inDays(34) }],
    days: Array.from({ length: 5 }, (_, i) => ({ title: 'J', activities: i === 2 ? [
      { name: 'Matin à Nice', time: '09:00', address: 'Nice', lat: near.lat, lon: near.lon, duration_min: 90, category: 'visite' },
      { name: 'Après-midi à Nice', time: '16:30', address: 'Nice', lat: near.lat, lon: near.lon, duration_min: 90, category: 'visite' },
    ] : [] })),
  }, nice);
  assert.deepEqual(back.days[2].activities.map((a) => a.name), ['Matin à Nice']);
});

await t('location : quand il en faut une, taille selon le groupe et le type de voyage', async () => {
  const city = validateRequest(base);
  assert.equal(carRequired(city), false);
  assert.equal(carFleet(city)[0].category, 'citadine');
  assert.equal(sanitizePlan(mockPlan(city), city).cars.length, 0);
  assert.match(buildPrompt(city).user, /citadine/);
  assert.match(buildPrompt(city).user, /Laisse "cars" vide/);
  assert.ok(PLAN_SCHEMA.required.includes('cars'));
  assert.ok(PLAN_SCHEMA.properties.cars.items.properties.category.enum.includes('familiale'));

  const nature = validateRequest({ ...base, interests: ['nature'] });
  assert.equal(carRequired(nature), false);
  assert.equal(carFleet(nature)[0].category, 'compacte');
  assert.match(carInstruction(nature), /compacte/);

  const road = validateRequest({ ...base, transport: 'roadtrip' });
  assert.equal(carRequired(road), true);
  assert.equal(carFleet(road)[0].category, 'compacte');
  assert.match(buildPrompt(road).user, /a besoin d'une location/);
  const added = sanitizePlan({ title: 'T', destination: { name: 'Lisbonne', lat: 38.72, lon: -9.14 }, flights: [], hotels: [], days: [{ title: 'J', activities: [] }] }, road);
  assert.equal(added.cars.length, 1);
  assert.equal(added.cars[0].category, 'compacte');
  assert.equal(added.cars[0].seats, 5);
  assert.equal(added.cars[0].pickup_time, '10:00');
  assert.equal(mockPlan(road).cars.length, 1);

  const five = validateRequest({ ...base, travelers: 5, transport: 'roadtrip' });
  assert.equal(carFleet(five)[0].category, 'familiale');
  const small = sanitizePlan({
    title: 'T', destination: { name: 'Lisbonne' }, flights: [], hotels: [],
    cars: [{ category: 'citadine', example: 'Fiat 500', seats: 4, pickup: 'Aéroport LIS', pickup_date: START, dropoff: 'Aéroport LIS', dropoff_date: END, price_per_day: 40 }],
    days: [],
  }, five);
  assert.equal(small.cars[0].category, 'familiale');
  assert.match(small.cars[0].example, /5008/);

  assert.equal(carFleet(validateRequest({ ...base, travelers: 4 }))[0].category, 'berline');
  assert.equal(carFleet(validateRequest({ ...base, travelers: 4, destArea: true }))[0].category, 'suv');
  assert.equal(carFleet(validateRequest({ ...base, travelers: 1 }))[0].category, 'citadine');
  assert.equal(carFleet(validateRequest({ ...base, travelers: 1, transport: 'roadtrip' }))[0].category, 'compacte');
  assert.equal(carFleet(validateRequest({ ...base, travelers: 8 }))[0].category, 'minibus');
  assert.equal(carFleet(validateRequest({ ...base, travelers: 8 }))[0].seats, 9);
  assert.equal(carFleet(validateRequest({ ...base, travelers: 12 })).length, 2);
  assert.equal(carFleet(validateRequest({ ...base, travelers: 3, interests: ['plage'] }))[0].category, 'berline');

  const no = validateRequest({ ...base, transport: 'roadtrip', wishes: 'sans voiture' });
  assert.equal(carRequired(no), false);
  const stripped = sanitizePlan({
    title: 'T', destination: { name: 'Lisbonne' }, flights: [], hotels: [],
    cars: [{ category: 'suv', example: '3008', pickup: 'Agence', pickup_date: START, dropoff: 'Agence', dropoff_date: END }],
    days: [],
  }, no);
  assert.equal(stripped.cars.length, 0);
  assert.match(buildPrompt(no).user, /n'en veut pas/);

  const kept = sanitizePlan({
    title: 'T', destination: { name: 'Lisbonne', lat: 38.72, lon: -9.14 },
    flights: [
      { from: 'CDG', to: 'LIS', date: START, depart_time: '07:05', arrive_time: '09:10' },
      { from: 'LIS', to: 'CDG', date: END, depart_time: '18:40', arrive_time: '22:45' },
    ],
    hotels: [],
    cars: [{
      category: 'citadine', example: 'Peugeot 208 ou équivalent', seats: 4,
      pickup: 'Aéroport LIS', pickup_lat: 38.7742, pickup_lon: -9.1342,
      dropoff: 'Aéroport LIS', dropoff_lat: 38.7742, dropoff_lon: -9.1342,
      pickup_date: START, pickup_time: '08:00', dropoff_date: END, dropoff_time: '18:00', price_per_day: 40,
    }],
    days: [],
  }, city);
  assert.equal(kept.cars.length, 1);
  assert.equal(kept.cars[0].category, 'citadine');
  assert.equal(kept.cars[0].pickup_time, '09:55');
  assert.equal(kept.cars[0].dropoff_time, '16:40');
  const trip = planToTrip(kept, {});
  const car = trip.items.find((i) => i.mode === 'car');
  assert.equal(car.type, 'transport');
  assert.match(car.name, /208/);
  assert.equal(car.date, START);
  assert.equal(car.arrDate, END);
  assert.equal(car.price, 40 * 4);
  assert.equal(car.place.lat, 38.7742);
  assert.match(car.notes, /4 places/);
  const bare = planToTrip({ ...kept, cars: [{ ...kept.cars[0], pickup_lat: null, pickup_lon: null, dropoff_lat: null, dropoff_lon: null }] }, {});
  const bareCar = bare.items.find((i) => i.mode === 'car');
  assert.equal(needsGeocode(bare).some((i) => i.mode === 'car'), true);
  await geocodeMissing(bare, async () => [{ label: 'Aéroport LIS', lat: 38.77, lon: -9.13 }]);
  assert.equal(bareCar.place.lat, 38.77);
  assert.equal(bareCar.place2.lat, 38.77);

  const bigger = sanitizePlan({
    title: 'T', destination: { name: 'Lisbonne' }, flights: [], hotels: [],
    cars: [{ category: 'suv', example: 'Dacia Duster', pickup: 'Agence du centre', pickup_date: START, dropoff: 'Agence du centre', dropoff_date: END, price_per_day: 70 }],
    days: [],
  }, city);
  assert.equal(bigger.cars[0].category, 'suv');
  assert.equal(bigger.cars[0].example, 'Dacia Duster');
});

console.log(`\n${n} tests IA OK`);
