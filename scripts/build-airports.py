#!/usr/bin/env python3
"""Génère src/data/airports.json à partir d'OurAirports (domaine public).
Fuseaux horaires : mwgg/Airports (licence MIT), au plus proche si l'aéroport n'y figure pas.
Usage : curl -sSLo airports.csv https://davidmegginson.github.io/ourairports-data/airports.csv
        curl -sSLo tz.json https://raw.githubusercontent.com/mwgg/Airports/master/airports.json
        python3 scripts/build-airports.py airports.csv tz.json
Format : [iata, nom, ville, pays (ISO), lat, lon, taille (2 grand, 1 moyen, 0 petit), mots-clés, fuseau IANA]"""
import csv, json, re, sys, os
src = sys.argv[1] if len(sys.argv) > 1 else 'airports.csv'
rows = []
for r in csv.DictReader(open(src, encoding='utf-8')):
    if r['scheduled_service'] != 'yes' or len(r['iata_code']) != 3: continue
    size = {'large_airport': 2, 'medium_airport': 1, 'small_airport': 0}.get(r['type'])
    if size is None: continue
    city = re.sub(r'\s*\(.*?\)', '', r['municipality']).split(',')[0].strip()
    rows.append([r['iata_code'], r['name'], city, r['iso_country'], round(float(r['latitude_deg']), 4), round(float(r['longitude_deg']), 4), size, r['keywords'][:80]])
# fuseau horaire IANA de chaque aéroport
import math
tzsrc = json.load(open(sys.argv[2] if len(sys.argv) > 2 else 'tz.json', encoding='utf-8')).values()
by_iata = {a['iata']: a['tz'] for a in tzsrc if a.get('iata') and a.get('tz')}
pts = [(math.radians(a['lat']), math.radians(a['lon']), a['tz']) for a in tzsrc if a.get('tz')]
def nearest(lat, lon):
    la, lo = math.radians(lat), math.radians(lon)
    return min(pts, key=lambda p: (p[0] - la) ** 2 + ((p[1] - lo) * math.cos(la)) ** 2)[2]
for r in rows: r.append(by_iata.get(r[0]) or nearest(r[4], r[5]))
rows.sort(key=lambda x: (-x[6], x[0]))
out = os.path.join(os.path.dirname(__file__), '..', 'src', 'data', 'airports.json')
json.dump(rows, open(out, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
print(len(rows), 'aéroports →', out)
