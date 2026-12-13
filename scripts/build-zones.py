"""Build data/zones.json from ao-bin-dumps cluster/world.json (static game data)."""
import json, re, sys
src, out = sys.argv[1], sys.argv[2]
cl = json.load(open(src))['world']['clusters']['cluster']
def kind(t):
    if t.startswith('TUNNEL_'): return 'road'
    if 'TUTORIAL' in t: return None
    if t.startswith(('OPENPVP_', 'SAFEAREA', 'STARTAREA', 'PASSAGE_', 'PLAYERCITY_')): return 'world'
    return None
def color(t):
    if 'BLACK' in t: return 'black'
    if 'RED' in t: return 'red'
    if 'YELLOW' in t: return 'yellow'
    if t.startswith(('SAFEAREA','STARTAREA','PASSAGE_SAFE','PLAYERCITY_SAFE')): return 'blue'
    if t.startswith('PLAYERCITY') : return 'city'
    return 'blue'
zones = {}
for c in cl:
    t = c.get('@type',''); k = kind(t)
    if not k or c.get('@enabled') == 'false': continue
    name = c.get('@displayname') or ''
    if not name: continue
    f = c.get('@file','')
    tier = re.search(r'_T(\d)', f)
    pos = c.get('@worldmapposition')
    exits = c.get('exits',{}).get('exit',[]) if c.get('exits') else []
    if isinstance(exits, dict): exits=[exits]
    nb = sorted({e['@targetid'].split('@')[1] for e in exits if '@' in e.get('@targetid','')})
    zones[c['@id']] = dict(id=c['@id'], name=name, kind=k, type=t, color=color(t) if k=='world' else 'road',
        tier=int(tier.group(1)) if tier else None,
        city=t.startswith('PLAYERCITY') or None,
        hideout=('HIDEOUT' in t) or None,
        pos=[float(v) for v in pos.split()] if pos else None, nb=nb)
for z in zones.values():
    z['nb'] = [n for n in z['nb'] if n in zones and zones[n]['kind']=='world'] if z['kind']=='world' else []
    for k in ('city','hideout'):
        if z[k] is None: del z[k]
# Drop unplaced world zones (banks, halls, dens); keep Brecilien (5003, Mists city with no continent pos).
placed = {i for i,z in zones.items() if z['kind']=='road' or z['pos'] or i == '5003'}
extra = {}
for i,z in zones.items():
    if z['kind']=='world' and not z['pos'] and z['type'].startswith('PASSAGE_'):
        ends=[n for n in z['nb'] if n in placed]
        for a in ends:
            for b in ends:
                if a!=b: extra.setdefault(a,set()).add(b)
zones = {i:z for i,z in zones.items() if i in placed}
for i,z in zones.items():
    z['nb'] = sorted(set(n for n in z['nb'] if n in zones) | extra.get(i,set()))
# Royal cities link to their Outlands portal towns (travel portal in town)
byname = {z['name']: i for i, z in zones.items()}
for city in ['Thetford', 'Lymhurst', 'Bridgewatch', 'Martlock', 'Fort Sterling']:
    a, b = byname.get(city), byname.get(city + ' Portal')
    if a and b:
        zones[a]['nb'] = sorted(set(zones[a]['nb']) | {b}); zones[b]['nb'] = sorted(set(zones[b]['nb']) | {a})
json.dump(sorted(zones.values(), key=lambda z:z['name']), open(out,'w'), separators=(',',':'))
from collections import Counter
print(Counter(z['kind'] for z in zones.values()), Counter(z['color'] for z in zones.values()))
print('world w/o pos', sum(1 for z in zones.values() if z['kind']=='world' and not z['pos']))
print('road w/ pos', sum(1 for z in zones.values() if z['kind']=='road' and z['pos']))
names=Counter(z['name'] for z in zones.values()); print('dup names', [n for n,c in names.items() if c>1][:15])
print([z for z in zones.values() if z['kind']=='road'][:2])
