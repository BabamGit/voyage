// Faux Google Places API (New) pour les tests et les captures d'écran (aucun appel réel, aucune vraie clé).
// Usage CLI : node tests/places-mock.mjs 8790  → puis PLACES_BASE_URL=http://127.0.0.1:8790/v1 GOOGLE_MAPS_API_KEY=fake-key-123456
import http from 'node:http';

export const PLACES = {
  alsace: { id: 'ChIJ_alsace_region_FR01', main: 'Alsace', sec: 'France', addr: 'Alsace, France', lat: 48.3181, lon: 7.4416, types: ['administrative_area_level_1', 'political'] },
  colmar: { id: 'ChIJ_colmar_city_FR0002', main: 'Colmar', sec: 'France', addr: '68000 Colmar, France', lat: 48.0794, lon: 7.3585, types: ['locality', 'political'] },
  route: { id: 'ChIJ_route_vins_alsace03', main: 'Route des Vins d’Alsace', sec: 'Bas-Rhin, France', addr: 'Route des Vins d’Alsace, France', lat: 48.25, lon: 7.4, types: ['tourist_attraction', 'point_of_interest'] },
  gare: { id: 'ChIJ_gare_strasbourg_004', main: 'Gare de Strasbourg', sec: 'Place de la Gare, Strasbourg, France', addr: '20 Pl. de la Gare, 67000 Strasbourg, France', lat: 48.585, lon: 7.7346, types: ['train_station', 'transit_station'] },
};
// hôtels de Lisbonne (Text Search « lodging ») : un hôtel bien noté, un sans photo, un loin (écarté), un moyen
const ph = (id, n) => Array.from({ length: n }, (_, i) => ({ name: `places/${id}/photos/PHOTO_${id.slice(5)}_${i}_abcdef`, authorAttributions: [{ displayName: `Auteur ${i + 1}` }] }));
export const HOTELS = [
  { id: 'ChIJ_hotel_lisboa_0001', displayName: { text: 'Hotel Avenida Palace' }, formattedAddress: 'R. 1º de Dezembro 123, 1200-359 Lisboa, Portugal', location: { latitude: 38.7146, longitude: -9.1405 }, rating: 4.6, userRatingCount: 3120, priceLevel: 'PRICE_LEVEL_EXPENSIVE', googleMapsUri: 'https://maps.google.com/?cid=1', photos: ph('ChIJ_hotel_lisboa_0001', 4) },
  { id: 'ChIJ_hotel_lisboa_0002', displayName: { text: 'Pensão sans photo' }, formattedAddress: 'R. Augusta 2, 1100-053 Lisboa', location: { latitude: 38.71, longitude: -9.137 }, rating: 4.9, userRatingCount: 8 },
  { id: 'ChIJ_hotel_porto_00003', displayName: { text: 'Hotel trop loin (Porto)' }, formattedAddress: 'Porto', location: { latitude: 41.15, longitude: -8.61 }, rating: 4.8, userRatingCount: 900, photos: ph('ChIJ_hotel_porto_00003', 1) },
  { id: 'ChIJ_hotel_lisboa_0004', displayName: { text: 'My Story Hotel Rossio, un nom assez long pour passer à la ligne' }, formattedAddress: 'Praça Dom Pedro IV 59, 1100-200 Lisboa', location: { latitude: 38.7139, longitude: -9.1394 }, rating: 4.2, userRatingCount: 2450, googleMapsUri: 'javascript:alert(1)', photos: ph('ChIJ_hotel_lisboa_0004', 2) },
];
export const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xd9]);
const pred = (p) => ({ placePrediction: { place: `places/${p.id}`, placeId: p.id, text: { text: `${p.main}, ${p.sec}` }, structuredFormat: { mainText: { text: p.main }, secondaryText: { text: p.sec } }, types: p.types } });
const find = (q) => Object.values(PLACES).filter((p) => (p.main + ' ' + p.sec).toLowerCase().includes(q.toLowerCase().replace(/^gare (de )?/, '')));

export function startPlacesMock(port = 0, { key = null } = {}) {
  const log = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const entry = { method: req.method, url: req.url, headers: req.headers, body: body ? JSON.parse(body) : null };
      log.push(entry);
      const send = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
      if (key && !req.url.startsWith('/img/') && req.headers['x-goog-api-key'] !== key) return send(403, { error: { code: 403, status: 'PERMISSION_DENIED', message: 'project 123 key denied' } });
      if (req.method === 'POST' && req.url === '/v1/places:autocomplete') {
        const b = entry.body;
        let list = find(b.input);
        if (b.includedPrimaryTypes) list = list.filter((p) => p.types.some((t) => b.includedPrimaryTypes.includes(t)));
        return send(200, { suggestions: [...list.map(pred), { queryPrediction: { text: { text: b.input + ' restaurants' } } }] });
      }
      if (req.method === 'POST' && req.url === '/v1/places:searchText' && entry.body?.includedType === 'lodging') {
        return send(200, { places: HOTELS });
      }
      const media = req.url.match(/^\/v1\/(places\/[^/]+\/photos\/[^/]+)\/media\?(.*)$/);
      if (req.method === 'GET' && media) {
        const w = new URLSearchParams(media[2]).get('maxWidthPx');
        return send(200, { name: media[1], photoUri: `http://127.0.0.1:${server.address().port}/img/${media[1].split('/').pop()}.jpg?w=${w}` });
      }
      if (req.method === 'GET' && req.url.startsWith('/img/')) {
        res.writeHead(200, { 'Content-Type': 'image/jpeg' }); return res.end(JPEG);
      }
      if (req.method === 'POST' && req.url === '/v1/places:searchText') {
        const [p] = find(entry.body.textQuery);
        return send(200, p ? { places: [{ id: p.id }] } : {});
      }
      const m = req.url.match(/^\/v1\/places\/([^?]+)/);
      if (req.method === 'GET' && m) {
        const p = Object.values(PLACES).find((x) => x.id === decodeURIComponent(m[1]));
        if (!p) return send(404, { error: { status: 'NOT_FOUND' } });
        return send(200, { id: p.id, formattedAddress: p.addr, location: { latitude: p.lat, longitude: p.lon }, types: p.types, displayName: { text: 'NE DOIT PAS ÊTRE DEMANDÉ' } });
      }
      send(404, { error: { status: 'NOT_FOUND' } });
    });
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve({ port: server.address().port, log, stop: () => server.close() })));
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  const m = await startPlacesMock(+process.argv[2] || 8790);
  console.log(`faux Google Places sur http://127.0.0.1:${m.port}/v1`);
}
