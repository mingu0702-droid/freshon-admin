"""Create Kakao display boundaries from the pinned official SGIS polygons."""
from collections import defaultdict
import gzip
import hashlib
import json
from pathlib import Path

from pyproj import Transformer
from shapely import make_valid, transform, union_all
from shapely.geometry import shape


ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / 'integrations/official-boundaries/sgis-adm-20250630-nationwide'
ASSETS = ROOT / 'public/opsmap/assets'
OUTPUT = ASSETS / 'franchise-boundaries-v1'
MANIFEST_SHA = '36e2325be7867461450314b0f3071e11f3e67dce556879b5d5846fa7649a6e2a'
TO_METRES = Transformer.from_crs(4326, 5179, always_xy=True)
TO_WGS84 = Transformer.from_crs(5179, 4326, always_xy=True)


def polygons(geometry):
    if geometry.geom_type == 'Polygon':
        if not geometry.is_empty:
            yield geometry
    elif hasattr(geometry, 'geoms'):
        for part in geometry.geoms:
            yield from polygons(part)


def read_verified(path, expected):
    raw = path.read_bytes()
    if hashlib.sha256(raw).hexdigest() != expected:
        raise ValueError(f'Unverified boundary file: {path.name}')
    return raw


def to_wire(name, geometry, tolerance):
    simplified = geometry.simplify(tolerance, preserve_topology=True)
    pieces = sorted(polygons(simplified), key=lambda part: part.area, reverse=True)
    anchor = transform(pieces[0].representative_point(), TO_WGS84.transform, interleaved=False)
    paths = []
    for part in pieces:
        # A smaller island is below the useful area at this display scale.
        if paths and part.area < tolerance ** 2:
            break
        polygon = transform(part, TO_WGS84.transform, interleaved=False)
        rings = [polygon.exterior, *polygon.interiors]
        paths.append([[[round(x, 5), round(y, 5)] for x, y in ring.coords] for ring in rings])
    point = anchor
    return [name, [round(point.x, 5), round(point.y, 5)], paths]


def write(name, data):
    (OUTPUT / f'{name}.json').write_text(
        json.dumps(data, ensure_ascii=False, separators=(',', ':')),
        encoding='utf-8',
    )


def main():
    manifest = json.loads(read_verified(SOURCE / 'manifest.json', MANIFEST_SHA))
    index = json.loads((ASSETS / 'administrative-regions-v1.json').read_text(encoding='utf-8'))
    names = {row[7]: row[0].split() for row in index['rows'] if len(row) > 7 and row[7]}
    districts = defaultdict(list)
    for shard in manifest['shards']:
        data = json.loads(gzip.decompress(read_verified(SOURCE / shard['file'], shard['sha256'])))
        for feature in data['features']:
            parts = names[feature['properties']['adm_cd']]
            province_and_district = [parts[0]]
            for part in parts[1:3]:
                if not part.endswith(('시', '군', '구')):
                    break
                province_and_district.append(part)
            geometry = transform(shape(feature['geometry']), TO_METRES.transform, interleaved=False)
            districts[' '.join(province_and_district)].extend(polygons(make_valid(geometry)))

    OUTPUT.mkdir(parents=True, exist_ok=True)
    provinces = defaultdict(list)
    for name, parts in sorted(districts.items()):
        merged = union_all(parts)
        provinces[name.split()[0]].append((name, merged))
    province_rows = []
    for region, items in sorted(provinces.items()):
        province_rows.append(to_wire(region, union_all([geometry for _, geometry in items]), 350))
        write(f'province-{len(province_rows)}', [to_wire(name, geometry, 90) for name, geometry in items])
    write('national', province_rows)
    known = set(provinces) | set(districts) | {' '.join(name.split()[:2]) for name in districts}
    write('regions', [row[:3] for row in index['rows'] if row[0] in known])
    write('source', {'provider': '통계청 SGIS', 'baseDate': index['baseDate'],
                     'sourceManifestSha256': MANIFEST_SHA, 'provinceCount': len(provinces),
                     'districtCount': len(districts), 'simplificationMetres': [350, 90],
                     'minimumIslandAreaM2': [350 ** 2, 90 ** 2]})


if __name__ == '__main__':
    main()
