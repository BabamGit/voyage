// Voyage d'exemple (coordonnées en dur : aucun appel réseau nécessaire)
import { iso, addDays } from './plan.js';

export function demoTrip() {
  const d = new Date(); d.setDate(d.getDate() + 14);
  const s = iso(d);
  const day = (n) => addDays(s, n);
  const P = (label, lat, lon, wikipedia = '') => ({ label, lat, lon, ...(wikipedia ? { wiki: { wikipedia, wikidata: '' } } : {}) });
  const NCE = { label: 'Nice-Côte d’Azur Airport, Nice, France', lat: 43.6584, lon: 7.2159, code: 'NCE', tz: 'Europe/Paris' };
  const ORY = { label: 'Paris-Orly Airport, Paris, France', lat: 48.7295, lon: 2.359, code: 'ORY', tz: 'Europe/Paris' };
  return {
    name: 'Week-end à Paris',
    destination: P('Paris, Île-de-France, France', 48.8566, 2.3522, 'fr:Paris'),
    start: s, end: day(2),
    items: [
      { type: 'flight', name: 'Vol AF 6201', flightNo: 'AF 6201', place: NCE, place2: ORY, date: s, time: '07:10', arrTime: '08:35', price: 89, notes: 'Terminal 2 · siège 14A · bagage cabine uniquement', link: '', order: 0 },
      { type: 'flight', name: 'Vol AF 6214', flightNo: 'AF 6214', place: ORY, place2: NCE, date: day(2), time: '19:05', arrTime: '20:30', price: 76, notes: '', link: '', order: 1 },
      { type: 'hotel', name: 'Hôtel du Marais', place: P('Rue de Rivoli, Le Marais, Paris, France', 48.8559, 2.3601), checkIn: s, checkOut: day(2), price: 320, notes: 'Check-in à partir de 15h', link: '' },
      { type: 'activity', name: 'Musée du Louvre', place: P('Musée du Louvre, Rue de Rivoli, Paris, France', 48.8606, 2.3376, 'fr:Musée du Louvre'), date: s, time: '10:00', price: 22, notes: 'Réserver un créneau en ligne', link: 'https://www.louvre.fr', order: 1 },
      { type: 'activity', name: 'Jardin des Tuileries', place: P('Jardin des Tuileries, Paris, France', 48.8635, 2.3275, 'fr:Jardin des Tuileries'), date: s, time: '14:00', price: '', notes: '', link: '', order: 2 },
      { type: 'activity', name: 'Tour Eiffel', place: P('Tour Eiffel, Avenue Anatole France, Paris, France', 48.8584, 2.2945, 'fr:Tour Eiffel'), date: day(1), time: '09:30', price: 29.4, notes: 'Sommet en ascenseur', link: 'https://www.toureiffel.paris', order: 0 },
      { type: 'activity', name: 'Croisière sur la Seine', place: P('Port de la Bourdonnais, Paris, France', 48.8611, 2.2965), date: day(1), time: '12:00', price: 17, notes: '', link: '', order: 1 },
      { type: 'activity', name: 'Montmartre & Sacré-Cœur', place: P('Basilique du Sacré-Cœur, Paris, France', 48.8867, 2.3431, 'fr:Basilique du Sacré-Cœur de Montmartre'), date: day(1), time: '17:00', price: '', notes: 'Coucher de soleil', link: '', order: 2 },
      { type: 'activity', name: 'Brunch au Marché des Enfants Rouges', place: P('Marché des Enfants Rouges, Rue de Bretagne, Paris, France', 48.8629, 2.3618, 'fr:Marché des Enfants-Rouges'), date: day(2), time: '11:00', price: 25, notes: '', link: '', order: 0 },
    ],
  };
}

// Carte d'embarquement fictive (PNG dessiné localement) pour montrer la fonctionnalité
export async function demoBoardingPass(f) {
  const W = 1080, H = 1560;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  const font = (w, px) => `${w} ${px}px system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif`;
  g.fillStyle = '#fff'; g.fillRect(0, 0, W, H);
  // bandeau
  const grd = g.createLinearGradient(0, 0, W, 0);
  grd.addColorStop(0, '#1e3a8a'); grd.addColorStop(1, '#0284c7');
  g.fillStyle = grd; g.fillRect(0, 0, W, 190);
  g.fillStyle = '#fff'; g.font = font(800, 44); g.fillText('AIR EXEMPLE', 60, 88);
  g.font = font(600, 28); g.globalAlpha = 0.85; g.fillText('CARTE D’EMBARQUEMENT · BOARDING PASS', 60, 140); g.globalAlpha = 1;
  const label = (t, x, y) => { g.fillStyle = '#64748b'; g.font = font(700, 24); g.fillText(t, x, y); };
  const value = (t, x, y, px = 40) => { g.fillStyle = '#0f172a'; g.font = font(800, px); g.fillText(t, x, y); };
  label('PASSAGER / PASSENGER', 60, 260); value('DUPONT / CAMILLE MME', 60, 310, 42);
  // trajet
  const code2 = f.place2?.code || 'ORY';
  const city = (p) => (p?.label || '').split(',')[1]?.trim() || '';
  value(f.place?.code || 'NCE', 60, 470, 130);
  g.font = font(800, 130); value(code2, W - 60 - g.measureText(code2).width, 470, 130);
  g.fillStyle = '#64748b'; g.font = font(600, 30);
  g.fillText(city(f.place), 66, 520);
  g.fillText(city(f.place2), W - 60 - g.measureText(city(f.place2)).width, 520);
  g.strokeStyle = '#cbd5e1'; g.lineWidth = 4; g.setLineDash([10, 12]);
  g.beginPath(); g.moveTo(370, 425); g.lineTo(700, 425); g.stroke(); g.setLineDash([]);
  g.save(); g.translate(535, 425); g.rotate(Math.PI / 2); g.fillStyle = '#0284c7';
  g.beginPath(); g.moveTo(0, -38); g.lineTo(8, -10); g.lineTo(36, 6); g.lineTo(36, 14); g.lineTo(8, 6); g.lineTo(6, 26); g.lineTo(16, 34); g.lineTo(16, 40); g.lineTo(0, 35); g.lineTo(-16, 40); g.lineTo(-16, 34); g.lineTo(-6, 26); g.lineTo(-8, 6); g.lineTo(-36, 14); g.lineTo(-36, 6); g.lineTo(-8, -10); g.closePath(); g.fill(); g.restore();
  // détails
  const cells = [['VOL / FLIGHT', f.flightNo || 'AF 6201'], ['DATE', f.date ? f.date.split('-').reverse().slice(0, 2).join('/') : '—'], ['DÉPART', f.time || '—'],
    ['EMBARQUEMENT', f.time ? (() => { const [h, m] = f.time.split(':').map(Number); const t = h * 60 + m - 30; return `${String(Math.floor(((t + 1440) % 1440) / 60)).padStart(2, '0')}:${String((t + 1440) % 60).padStart(2, '0')}`; })() : '—'], ['PORTE / GATE', 'B12'], ['SIÈGE / SEAT', '14A']];
  cells.forEach(([l, v], k) => { const x = 60 + (k % 3) * 330, y = 640 + Math.floor(k / 3) * 140; label(l, x, y); value(v, x, y + 56, 52); });
  // perforation
  g.strokeStyle = '#e2e8f0'; g.setLineDash([14, 12]); g.lineWidth = 3; g.beginPath(); g.moveTo(40, 950); g.lineTo(W - 40, 950); g.stroke(); g.setLineDash([]);
  g.fillStyle = '#f1f5f9'; g.beginPath(); g.arc(0, 950, 34, 0, Math.PI * 2); g.arc(W, 950, 34, 0, Math.PI * 2); g.fill();
  // code 2D (motif type Aztec/QR, pseudo-aléatoire)
  const N = 33, S = 13, ox = (W - N * S) / 2, oy = 1010;
  let seed = 1234567;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  g.fillStyle = '#000';
  const finder = (fx, fy) => { for (let y = 0; y < 7; y++) for (let x = 0; x < 7; x++) { const edge = x === 0 || y === 0 || x === 6 || y === 6, core = x >= 2 && x <= 4 && y >= 2 && y <= 4; if (edge || core) g.fillRect(ox + (fx + x) * S, oy + (fy + y) * S, S, S); } };
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const inF = (x < 8 && y < 8) || (x > N - 9 && y < 8) || (x < 8 && y > N - 9);
    if (!inF && rnd() > 0.52) g.fillRect(ox + x * S, oy + y * S, S, S);
  }
  finder(0, 0); finder(N - 7, 0); finder(0, N - 7);
  g.fillStyle = '#e11d48'; g.font = font(800, 30);
  const sp = 'SPÉCIMEN — EXEMPLE, NON VALABLE POUR VOYAGER';
  g.fillText(sp, (W - g.measureText(sp).width) / 2, 1500);
  return new Promise((r) => c.toBlob(r, 'image/png'));
}
