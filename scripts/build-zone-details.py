"""Build data/zone-details.json for Roads zones: layout slots, resources and mobs (static game data).
Usage: build-zone-details.py <ao-bin-dumps>/cluster data/zone-details.json"""
import json, os, re, sys
import xml.etree.ElementTree as ET
cdir, out = sys.argv[1], sys.argv[2]
cl = json.load(open(os.path.join(cdir, 'world.json')))['world']['clusters']['cluster']
L = lambda x: x if isinstance(x, list) else ([x] if x else [])
ROMAN = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII']

def slot_kind(ref):
    r = ref.upper()
    # ROAD_* are terrain tiles, not slots. Some are named like ROAD_M2_S11_P4_HIDEOUT_01 and used to be
    # counted as a phantom hideout plot in 100 zones.
    if r.startswith('ROAD_'): return None, None
    if 'PORTAL_MISTCITY' in r: return 'mists', None
    if 'PORTAL' in r: return 'portal', None
    if 'HIDEOUT' in r: return 'hideout', None
    if 'DNG_RAID' in r: return 'dungeon_raid', None
    if 'DNG_GROUP' in r: return 'dungeon_group', None
    if 'DNG_SOLO' in r: return 'dungeon_solo', None
    if 'PVE_RAID' in r: return 'boss', None
    if 'PVE_GROUP' in r: return 'camp_group', None
    if 'PVE_SOLO' in r or 'PVE_ENCOUNTER' in r: return 'camp_solo', None
    m = re.search(r'RES_([A-Z][a-z]+)([A-Z][a-z]+)?', ref)
    if m: return 'resource', [g.lower() for g in m.groups() if g]
    if 'RES_' in r: return 'resource', None
    return None, None

def tiers(ts):
    ts = sorted(set(ts))
    return ROMAN[ts[0]] if len(ts) == 1 else f'{ROMAN[ts[0]]}–{ROMAN[ts[-1]]}'

def pretty_mob(name):
    n = re.sub(r'^MOB_', '', name)
    n = n.replace('CRITTER_', 'Critter ').replace('MINIGUARDIAN_', 'Mini-guardian ').replace('GUARDIAN_', 'Guardian ')
    n = re.sub(r'_(ROADS|FOREST|MISTS?)_', ' ', n)
    return n.replace('_', ' ').title().replace('Critter ', 'Critter ').replace('Mistcougar', 'Mist cougar')

details = {}
for c in cl:
    if not c.get('@type', '').startswith('TUNNEL_') or c.get('@enabled') == 'false': continue
    f = os.path.join(cdir, c['@file'])
    root = ET.parse(f).getroot()
    bmin = [float(v) for v in root.get('minimapBoundsMin', c.get('@minimapBoundsMin', '0 0')).split()]
    bmax = [float(v) for v in root.get('minimapBoundsMax', c.get('@minimapBoundsMax', '0 0')).split()]
    slots = []
    for t in root.iter('templateinstance'):
        kind, extra = slot_kind(t.get('ref', ''))
        if not kind: continue
        x, _, z = (float(v) for v in t.get('pos').split())
        s = {'k': kind, 'x': round(x), 'y': round(z)}
        if extra: s['res'] = extra
        # Chest size: M_ templates spawn a large gold chest / a bigger green camp, S_ the small one
        if kind in ('boss', 'camp_solo') and t.get('ref').startswith('M_'): s['lg'] = 1
        slots.append(s)
    res = {}
    for r in L((c.get('distribution') or {}).get('resource')):
        res.setdefault(r['@name'].title(), []).append(int(r['@tier']))
    mobs = {}
    for m in L((c.get('mobcounts') or {}).get('mob')):
        mt = re.match(r'T(\d)_(.*)', m['@name'])
        if not mt: continue
        mobs.setdefault(pretty_mob(mt.group(2)), []).append(int(mt.group(1)))
    details[c['@id']] = {
        'bounds': [bmin[0], bmin[1], bmax[0], bmax[1]],
        'slots': slots,
        'resources': [{'name': k, 'tiers': tiers(v)} for k, v in sorted(res.items())],
        'mobs': [{'name': k, 'tiers': tiers(v)} for k, v in sorted(mobs.items())],
    }
json.dump(details, open(out, 'w'), separators=(',', ':'))
print(len(details), 'zones', os.path.getsize(out) // 1024, 'KB')
s = next(d for i, d in details.items() if i == 'TNL-183'); print(json.dumps(s)[:900])
