"""Builds the small JSON files the FireSight map needs from Aditya's real data.
Inputs: staged copies under /mnt/user-data/uploads (read-only). Output: firesight/data/*.json
"""
import json, sqlite3, struct, math, heapq, sys, csv, collections
import pandas as pd
from shapely import wkb
from shapely.geometry import shape, Point
from shapely.strtree import STRtree
from pyproj import Transformer

# usage: python scripts/build-firesight-data.py <ciphercop-news folder> firesight/data
U = sys.argv[1]
OUT = sys.argv[2]
H = json.load(open(f'{U}/outputs/ui_export/hybrid/ward_hybrid.json'))
WG = json.load(open(f'{U}/outputs/ui_export/hybrid/wards.geojson'))
PL = json.load(open(f'{U}/outputs/ui_export/hybrid/places_top35.geojson'))
RATES = json.load(open(f'{U}/outputs/ui_export/hybrid/place_type_rates.json'))
VAL = json.load(open(f'{U}/outputs/validation_osmania.json'))
places = pd.read_parquet(f'{U}/data/places_hyd.parquet')
fires = pd.read_csv(f'{U}/data/fire_types.csv')
base = json.load(open('data/base.json'))
tr = Transformer.from_crs(32644, 4326, always_xy=True)
R5 = lambda v: round(float(v), 5)

# ---------------- wards ----------------
wpoly = {f['properties']['ward_id']: shape(f['geometry']) for f in WG['features']}
wids = list(wpoly)
wtree = STRtree([wpoly[i] for i in wids])
def ward_of(lon, lat):
    p = Point(lon, lat)
    for j in wtree.query(p):
        if wpoly[wids[j]].contains(p):
            return wids[j]
    return None

# ---------------- road graph (main roads) ----------------
SPEED = {'motorway': 45, 'trunk': 35, 'primary': 30, 'secondary': 25, 'tertiary': 20, 'unclassified': 15, 'residential': 12}
MAIN = {'motorway','trunk','primary','secondary','tertiary'}
c = sqlite3.connect(f'{U}/data/osm_layers.gpkg')
def gpkg_geom(b):
    flags = b[3]; env = (flags >> 1) & 7
    n = {0: 0, 1: 32, 2: 48, 3: 48, 4: 64}[env]
    return wkb.loads(bytes(b[8 + n:]))
nodes, nid, edges = [], {}, []
def node(osm, xy):
    if osm not in nid:
        lon, lat = tr.transform(*xy); nid[osm] = len(nodes); nodes.append([R5(lon), R5(lat)])
    return nid[osm]
ways = []
use = collections.Counter()
bad = 0
for osm, hw, oneway, u, v, nl, g in c.execute("select osm,highway,oneway,u,v,nodes,geom from roads"):
    cls = hw.replace('_link', '')
    if cls not in SPEED: continue
    ids = [int(x) for x in nl.split()]
    co = list(gpkg_geom(g).coords)
    if len(ids) != len(co): bad += 1; continue
    ways.append((cls, ids, co)); use.update(ids)
print('ways', len(ways), 'mismatched', bad)
for cls, ids, co in ways:
    cut = [0] + [i for i in range(1, len(ids) - 1) if use[ids[i]] > 1] + [len(ids) - 1]
    for s0, s1 in zip(cut, cut[1:]):
        seg = co[s0:s1 + 1]
        L = sum(math.dist(seg[i], seg[i + 1]) for i in range(len(seg) - 1))
        if L < 1: continue
        a_, b_ = node(ids[s0], seg[0]), node(ids[s1], seg[-1])
        if a_ == b_: continue
        if cls in MAIN and len(seg) > 2:
            from shapely.geometry import LineString
            sp = list(LineString(seg).simplify(8).coords)[1:-1]
            pts = [[R5(x), R5(y)] for x, y in (tr.transform(*p) for p in sp)]
        else: pts = []
        edges.append([a_, b_, round(L), cls, 0, pts])
print('road nodes', len(nodes), 'edges', len(edges))
# keep the largest connected component (undirected) so routes always exist
adj = collections.defaultdict(list)
for i, (a, b, L, cls, ow, _) in enumerate(edges):
    adj[a].append(b); adj[b].append(a)
seen, best = set(), []
for s in range(len(nodes)):
    if s in seen: continue
    comp, st = [], [s]; seen.add(s)
    while st:
        x = st.pop(); comp.append(x)
        for y in adj[x]:
            if y not in seen: seen.add(y); st.append(y)
    if len(comp) > len(best): best = comp
keep = set(best)
remap = {o: i for i, o in enumerate(sorted(keep))}
nodes2 = [nodes[o] for o in sorted(keep)]
edges2 = [[remap[a], remap[b], L, cls, ow, pts] for a, b, L, cls, ow, pts in edges if a in keep and b in keep]
print('component nodes', len(nodes2), 'edges', len(edges2))
# degree on the main network: junctions where signals usually are
deg = collections.Counter()
for a, b, *_ in edges2: deg[a] += 1; deg[b] += 1
BROWSER = MAIN | {'unclassified'}
bnodes = sorted({x for a, b, L, cls, ow, pts in edges2 if cls in BROWSER for x in (a, b)})
# largest component of the browser graph
badj = collections.defaultdict(list)
for a, b, L, cls, ow, pts in edges2:
    if cls in BROWSER: badj[a].append(b); badj[b].append(a)
seen, bestc = set(), []
for s0 in bnodes:
    if s0 in seen: continue
    comp, stck = [], [s0]; seen.add(s0)
    while stck:
        x = stck.pop(); comp.append(x)
        for y in badj[x]:
            if y not in seen: seen.add(y); stck.append(y)
    if len(comp) > len(bestc): bestc = comp
bk = set(bestc)
# contract chains of degree-2 nodes so the file stays small
bdeg = collections.Counter()
bedges = [[a, b, L, cls, pts] for a, b, L, cls, ow, pts in edges2 if cls in BROWSER and a in bk and b in bk]
for a, b, *_ in bedges: bdeg[a] += 1; bdeg[b] += 1
inc = collections.defaultdict(list)
for i, e in enumerate(bedges): inc[e[0]].append(i); inc[e[1]].append(i)
used = [False] * len(bedges); merged = []
def walk(start, ei):
    path = [start]; L = 0; pts = []; cls = bedges[ei][3]; cur = start
    while True:
        used[ei] = True; a, b, l, c2, p = bedges[ei]
        nxt = b if a == cur else a
        seg = p if a == cur else p[::-1]
        pts += seg; L += l
        if c2 != cls and MAIN.__contains__(c2): cls = c2
        if bdeg[nxt] != 2 or nxt == start:
            return [start, nxt, L, cls, pts]
        pts.append(nodes2[nxt]); cur = nxt
        ei = next((j for j in inc[nxt] if not used[j]), None)
        if ei is None: return [start, nxt, L, cls, pts]
for n0 in list(inc):
    if bdeg[n0] == 2: continue
    for ei in inc[n0]:
        if not used[ei]: merged.append(walk(n0, ei))
for ei in range(len(bedges)):
    if not used[ei]: merged.append(walk(bedges[ei][0], ei))
keepn = sorted({x for m in merged for x in m[:2]})
rm = {o: i for i, o in enumerate(keepn)}
edges3 = [[rm[a], rm[b], L, cls, 0, pts] for a, b, L, cls, pts in merged if a != b]
nodes3 = [nodes2[o] for o in keepn]
print('browser graph nodes', len(nodes3), 'edges', len(edges3))
deg = collections.Counter()
for a, b, *_ in edges3: deg[a] += 1; deg[b] += 1
nodes2_full, edges2_full = nodes2, edges2
nodes2, edges2 = nodes3, edges3
CL = list(SPEED)
roads = {'note': 'OSM roads (motorway to residential), largest connected part; interior points only on main roads. (c) OpenStreetMap contributors, ODbL.',
         'classes': CL, 'speed_kmh': SPEED,
         'lon': [round((n[0]-78)*1e5) for n in nodes2], 'lat': [round((n[1]-17)*1e5) for n in nodes2],
         'e': [x for a, b, L, cls, ow, pts in edges2 for x in (a, b, L, CL.index(cls))],
         'pts': {i: [[round((p[0]-78)*1e5), round((p[1]-17)*1e5)] for p in pts] for i, (a, b, L, cls, ow, pts) in enumerate(edges2) if pts},
         'junctions': sorted(i for i, d in deg.items() if d >= 3 and any(True for _ in [0]))}
json.dump(roads, open(f'{OUT}/roads_main.json', 'w'), separators=(',', ':'))
nodes2, edges2 = nodes2_full, edges2_full

# ---------------- points of interest ----------------
def pts_from(df, kind):
    out = []
    for r in df.itertuples():
        if not (17.2 < r.lat < 17.65 and 78.2 < r.lon < 78.7): continue
        out.append({'k': kind, 'n': (r.name or '').strip() if isinstance(r.name, str) else '', 'll': [R5(r.lon), R5(r.lat)]})
    return out
st = pd.read_csv(f'{U}/data/stations_merged.csv')
fire = [{'k': 'fire', 'n': r.name, 'll': [R5(r.lon), R5(r.lat)], 'src': r.source} for r in st.itertuples()]
for s in base['fire']:  # add OSM fire stations not already within 400 m
    ll = [R5(s['pos'][1]), R5(s['pos'][0])]
    if all(math.hypot((ll[0] - f['ll'][0]) * 106000, (ll[1] - f['ll'][1]) * 111000) > 400 for f in fire):
        fire.append({'k': 'fire', 'n': s['name'] if s['name'].lower() != 'fire station' else 'Fire station (OSM)', 'll': ll, 'src': 'OSM'})
police = [{'k': 'police', 'n': s['name'], 'll': [R5(s['pos'][1]), R5(s['pos'][0])]} for s in base['stations']]
pp = places[places.amenity == 'police']
for p in pts_from(pp, 'police'):
    if p['n'] and all(math.hypot((p['ll'][0] - q['ll'][0]) * 106000, (p['ll'][1] - q['ll'][1]) * 111000) > 300 for q in police):
        police.append(p)
hosp = pts_from(places[(places.amenity == 'hospital') & places.name.fillna('').str.len().gt(2)], 'hospital')
school = pts_from(places[places.amenity.isin(['school', 'college', 'kindergarten'])], 'school')
fuel = pts_from(places[places.place_type == 'fuel station'], 'fuel')
trans = pts_from(places[places.place_type == 'transformer/substation'], 'power')
for p in school:
    if not p['n']: p['n'] = 'School'
for p in fuel:
    if not p['n']: p['n'] = 'Fuel station'
pois = {'note': 'Fire stations: OpenCity 2018 (public domain, credit Vaidyanathan R) + OSM. Others: OpenStreetMap (ODbL).',
        'fire': fire, 'police': police, 'hospital': hosp, 'school': school, 'fuel': fuel, 'power': trans}
print({k: len(v) for k, v in pois.items() if isinstance(v, list)})
json.dump(pois, open(f'{OUT}/pois.json', 'w'), separators=(',', ':'))

# ---------------- response time per ward (centroid -> nearest station on roads) ----------------
N = len(nodes2)
g = collections.defaultdict(list)
for a, b, L, cls, ow, _ in edges2:
    t = L / (SPEED[cls] * 1000 / 60)
    g[a].append((b, t)); g[b].append((a, t))  # tenders may use both directions
import numpy as np
NA = np.array(nodes2)
def nearest_node(ll):
    d = (NA[:, 0] - ll[0]) ** 2 * 0.91 + (NA[:, 1] - ll[1]) ** 2
    i = int(d.argmin()); return i, math.sqrt(d[i]) * 111000
dist = [math.inf] * N; pq = []
for s in fire:
    i, off = nearest_node(s['ll'])
    t0 = 1 + off / (12 * 1000 / 60)
    if t0 < dist[i]: dist[i] = t0; heapq.heappush(pq, (t0, i))
while pq:
    d, x = heapq.heappop(pq)
    if d > dist[x]: continue
    for y, t in g[x]:
        if d + t < dist[y]: dist[y] = d + t; heapq.heappush(pq, (d + t, y))

# ---------------- ward model ----------------
cnt = collections.defaultdict(collections.Counter)
for k, arr in (('school', school), ('hospital', hosp), ('fuel', fuel), ('power', trans)):
    for p in arr:
        w = ward_of(*p['ll'])
        if w: cnt[w][k] += 1
mult = H['multipliers'] if isinstance(H['multipliers'], list) else eval(H['multipliers'])
sig = [m for m in mult if not m['term'].startswith('year_')]
PLAIN = {'old_built_share': 'Buildings from before 1990', 'built_frac': 'Built-up density', 'log_pop_density': 'Population density',
         'ob_height_p90_2023': 'Tall buildings', 'wide_road_share': 'Main roads (share of streets)'}
wards = []
for w in H['wards']:
    wid = w['ward_id']; poly = wpoly[wid]; ctr = poly.representative_point()
    i, off = nearest_node([ctr.x, ctr.y])
    resp = dist[i] + off / (12 * 1000 / 60)
    reasons = [r for r in w['top_reasons']]
    wards.append({'id': wid, 'name': w['name'].split(' ', 2)[2] if w['name'].startswith('Ward ') else w['name'], 'no': wid,
                  'rank': w['rank'], 'exp': round(w['expected_fires_per_year'], 2), 'obs': w['observed_fires_2016_2025'],
                  'trank': w['type_only_rank'], 'texp': round(w['type_only_expected_fires_per_year'], 2),
                  'own': round(w['weight_on_own_fires'], 2), 'sheds': w['shed_like_buildings'],
                  'why': reasons, 'types': [{'t': t['place_type'], 'e': round(t['expected_fires_per_year_type_only'], 2), 'low': t['low_confidence']} for t in w['top_place_types']],
                  'places': [{'t': p['place_type'], 'n': p['name'], 'll': [R5(p['lon']), R5(p['lat'])], 'why': p['reasons']} for p in w['top_places']],
                  'resp': round(resp, 1), 'schools': cnt[wid]['school'], 'hosp': cnt[wid]['hospital'], 'fuel': cnt[wid]['fuel'], 'power': cnt[wid]['power'],
                  'ctr': [R5(ctr.x), R5(ctr.y)]})
tt = H['time_test']
rates = [{'t': r['place_type'], 'unit': r['unit'], 'rate': r['rate_per_year'], 'ci': r['ci95'], 'fires': r['fires'], 'low': r['low_confidence'], 'why_low': r['why_low'], 'group': r['group']}
         for r in RATES['rates']]
model = {'model': H['model'], 'note': H['data_note'],
         'test': {k: (round(v['value'], 3), [round(x, 3) for x in v['ci95']]) for k, v in tt.items() if isinstance(v, dict)},
         'factors': [{'name': PLAIN.get(m['term'], m['label']), 'rr': m['rate_ratio'], 'ci': [m['ci_low'], m['ci_high']], 'sig': m['p_bh'] < 0.05} for m in sig],
         'rates': rates, 'osmania': {'hit': VAL['winner']['in_top35'], 'of': VAL['winner']['countable'], 'rows': [x for x in VAL['winner']['rows'] if x['rank']]},
         'fires_used': int(((fires.kept == True) & fires.ghmc_ward_no.notna()).sum()), 'wards': sorted(wards, key=lambda x: x['rank'])}
json.dump(model, open(f'{OUT}/ward_model.json', 'w'), separators=(',', ':'))
for f in WG['features']:
    w = next(x for x in wards if x['id'] == f['properties']['ward_id'])
    f['properties'] = {'id': w['id'], 'rank': w['rank'], 'trank': w['trank'], 'resp': w['resp']}
WG.pop('metadata', None)
json.dump(WG, open(f'{OUT}/wards.json', 'w'), separators=(',', ':'))

# ---------------- risky places (top 35 wards) ----------------
pf = []
for f in PL['features']:
    p = f['properties']
    pf.append({'type': 'Feature', 'geometry': {'type': 'Point', 'coordinates': [R5(x) for x in f['geometry']['coordinates']]},
               'properties': {'t': p['place_type'], 'n': p['name'] or '', 'w': p['ward_id'], 'e': p['expected_fires_per_year'], 'why': p['reason'], 'shed': p['kind'] == 'shed_like'}})
# rank within ward -> score 0..1 for styling
byw = collections.defaultdict(list)
for f in pf: byw[f['properties']['w']].append(f)
for arr in byw.values():
    arr.sort(key=lambda f: -f['properties']['e'])
    for i, f in enumerate(arr): f['properties']['r'] = i + 1
json.dump({'type': 'FeatureCollection', 'features': pf}, open(f'{OUT}/places.json', 'w'), separators=(',', ':'))

# ---------------- past fires (real, reported) ----------------
pfz = []
for r in fires.itertuples():
    if not (r.kept == True) or pd.isna(r.lat) or r.area_only == True: continue
    if not (17.2 < r.lat < 17.65): continue
    head = str(r.headlines).split(' || ')[0][:140] if isinstance(r.headlines, str) else ''
    url = str(r.url).split(' ')[0] if isinstance(r.url, str) else ''
    pfz.append({'type': 'Feature', 'geometry': {'type': 'Point', 'coordinates': [R5(r.lon), R5(r.lat)]},
                'properties': {'d': r.date, 'y': int(r.year), 't': r.place_type, 'c': r.cause, 'h': head, 'u': url, 'p': r.geocode_precision}})
print('past fires', len(pfz))
json.dump({'type': 'FeatureCollection', 'features': pfz}, open(f'{OUT}/past_fires.json', 'w'), separators=(',', ':'))
