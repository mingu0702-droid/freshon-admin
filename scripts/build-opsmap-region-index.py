"""Derive display points from the approved SGIS geometry, offline, one shard at a time."""
import gzip
import json
import pathlib
import runpy
import sys

root = pathlib.Path(__file__).resolve().parents[1]
builder = runpy.run_path(str(root / 'scripts/build-new-area-locality-evidence.py'))
directory = builder['MANIFEST'].parent
codes = pathlib.Path(sys.argv[1])
if builder['digest'](codes) != 'd32f0bc337b39eb768d5bc53a0ac0563b7f139648bc53406f6ce923f831dc806':
    raise ValueError('ADMINISTRATIVE_NAMES_HASH')
manifest = json.loads(builder['MANIFEST'].read_bytes())
if builder['digest'](builder['MANIFEST']) != '36e2325be7867461450314b0f3071e11f3e67dce556879b5d5846fa7649a6e2a':
    raise ValueError('BOUNDARY_MANIFEST_HASH')
entries = {e['code']: e for e in manifest['entries']}
parents = {prefix for code in entries for prefix in (code[:2], code[:5], code[:4] + '0')}
names = builder['administrative_names'](codes, manifest['metadata']['baseDate'], set(entries) | parents)


def interior(geometry):
    polygons = ([geometry['coordinates']] if geometry['type'] == 'Polygon' else geometry['coordinates'])
    def area(poly):
        ring = poly[0]
        return abs(sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(ring, ring[1:])))
    for polygon in sorted(polygons, key=area, reverse=True):
        ys = [p[1] for p in polygon[0]]
        south, north = min(ys), max(ys)
        for ratio in (0.5, 0.43, 0.57, 0.31, 0.69):
            y = south + (north - south) * ratio
            cuts = sorted(a[0] + (y - a[1]) * (b[0] - a[0]) / (b[1] - a[1])
                          for ring in polygon for a, b in zip(ring, ring[1:]) if (a[1] > y) != (b[1] > y))
            if len(cuts) >= 2 and len(cuts) % 2 == 0:
                west, east = max(zip(cuts[::2], cuts[1::2]), key=lambda span: span[1] - span[0])
                if east > west:
                    return [y, (west + east) / 2]
    raise ValueError('ADMIN_POINT_UNAVAILABLE')


def parts(code):
    if len(code) == 2:
        return [names[code]]
    prefix = code[:5]
    city = code[:4] + '0'
    labels = [names[code[:2]]]
    if city != prefix and names.get(city, '').endswith('시'):
        labels.append(names[city])
    labels.append(names[prefix])
    if len(code) == 8:
        labels.append(names[code])
    return labels


rows, groups = {}, {}
for shard in manifest['shards']:
    source = directory / shard['file']
    if builder['digest'](source) != shard['sha256']:
        raise ValueError('BOUNDARY_SHARD_HASH')
    for feature in json.loads(gzip.decompress(source.read_bytes()))['features']:
        code = feature['properties']['adm_cd']
        box = entries[code]['bbox']
        point = interior(feature['geometry'])
        rows[' '.join(parts(code))] = [point, box, code]
        keys = {code[:2], code[:5], code[:4]+'0'} & names.keys()
        for key in keys:
            groups.setdefault(key, []).append((point, box))
for code, children in groups.items():
    box = [min(b[0] for _, b in children), min(b[1] for _, b in children),
           max(b[2] for _, b in children), max(b[3] for _, b in children)]
    x, y = (box[0]+box[2])/2, (box[1]+box[3])/2
    point = min((p for p, _ in children), key=lambda p: (p[0]-y)**2 + (p[1]-x)**2)
    rows[' '.join(parts(code))] = [point, box, None]

# Include exact legal names even when the SGIS administrative district uses a
# different name. These need an exact REGION result, never the county midpoint.
localities = json.loads((root/'src/opsmap-abc/administrative-localities.json').read_bytes())
provinces = sorted((names[c] for c in groups if len(c) == 2), key=len, reverse=True)
county_names = {''.join(label.split()): label for label in rows if not rows[label][2]}
for county, places in localities:
    province = next((p for p in provinces if county.startswith(p)), None)
    if not province:
        continue
    parent = county_names.get(county, province + ' ' + county[len(province):])
    for place in places:
        rows.setdefault(parent + ' ' + place, None)

def record(label, info):
    if info is None:
        return [label]
    point, box, code = info
    return [label, *[round(v, 6) for v in point + box], code or '']

out = root/'public/opsmap/assets/administrative-regions-v1.json'
out.write_text(json.dumps({'baseDate':manifest['metadata']['baseDate'], 'rows':[record(label, info) for label, info in sorted(rows.items())]},
                         ensure_ascii=False, separators=(',', ':'))+'\n', encoding='utf-8')
print(f'{len(rows)} names, {sum(info is not None for info in rows.values())} official representative points')
