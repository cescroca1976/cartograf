# Explode admin-1 multipolygons so large islands/enclaves become their own units (id-2, id-3...)
import json, sys
src, dst = sys.argv[1], sys.argv[2]
d = json.load(open(src))
def area(ring):
    a = 0
    for i in range(len(ring) - 1):
        x1, y1 = ring[i]; x2, y2 = ring[i + 1]; a += x1 * y2 - x2 * y1
    return abs(a) / 2
out = []
for f in d['features']:
    p = f['properties']; g = f['geometry']
    base = {'id': p['adm1_code'], 'n': p['name'] or p['name_en'] or p['gn_name'], 'c': p['adm0_a3'], 'r': p['region'] or ''}
    if g['type'] == 'MultiPolygon' and len(g['coordinates']) > 1:
        parts = sorted(g['coordinates'], key=lambda pl: -area(pl[0]))
        big = area(parts[0][0]); main = [parts[0]]; k = 2
        for pl in parts[1:]:
            a = area(pl[0])
            if a > 0.005 and a > 0.004 * big:
                q = dict(base); q['id'] = f"{base['id']}-{k}"; q['n'] = f"{base['n']} ({k})"; k += 1
                out.append({'type': 'Feature', 'properties': q, 'geometry': {'type': 'Polygon', 'coordinates': pl}})
            else:
                main.append(pl)
        out.append({'type': 'Feature', 'properties': base, 'geometry': {'type': 'MultiPolygon', 'coordinates': main}})
    else:
        out.append({'type': 'Feature', 'properties': base, 'geometry': g})
json.dump({'type': 'FeatureCollection', 'features': out}, open(dst, 'w'))
print(len(out))
