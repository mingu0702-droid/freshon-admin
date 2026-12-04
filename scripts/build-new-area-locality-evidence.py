"""Build the new-area lookup from SGIS codes, ePOST and public building locations."""
import argparse
import collections
import csv
import gzip
import hashlib
import io
import json
import math
import pathlib
import zipfile

ROOT = pathlib.Path(__file__).resolve().parents[1]
MANIFEST = ROOT / "integrations/official-boundaries/sgis-adm-20250630-nationwide/manifest.json"

# Entire legal localities from the public ePOST directory. The build takes no
# customer or query list. The second pass checks for duplicate exact keys across
# each included province, including addresses outside these localities.
PUBLIC_ADDRESS_AREAS = {
    ("대구광역시", "동구", "", "신암동"),
    ("전북특별자치도", "전주시 완산구", "", "삼천동1가"),
    ("경상남도", "창녕군", "창녕읍", "술정리"),
    ("경상북도", "구미시", "", "송정동"),
    ("경상북도", "구미시", "", "형곡동"),
    ("경상북도", "구미시", "", "진평동"),
    ("경상북도", "구미시", "", "옥계동"),
    ("대전광역시", "서구", "", "둔산동"),
    ("대전광역시", "서구", "", "도마동"),
    ("대전광역시", "서구", "", "월평동"),
    ("대전광역시", "서구", "", "갈마동"),
    ("대전광역시", "서구", "", "관저동"),
    ("대전광역시", "유성구", "", "궁동"),
    ("충청남도", "논산시", "", "취암동"),
    ("충청북도", "청주시 서원구", "", "산남동"),
    ("충청북도", "청주시 서원구", "", "분평동"),
    ("충청북도", "청주시 상당구", "", "용암동"),
    ("충청북도", "청주시 상당구", "", "남주동"),
}
BUSINESS_REGIONS = {
    "대구광역시": "대구", "전북특별자치도": "전북", "경상남도": "경남",
    "경상북도": "경북", "대전광역시": "대전", "충청남도": "충남", "충청북도": "충북",
}


def compact(value):
    return "".join(value.split())


def union(a, b):
    if a is None:
        return b
    return [min(a[0], b[0]), min(a[1], b[1]), max(a[2], b[2]), max(a[3], b[3])]


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def house_number(main, sub):
    if not main.isdecimal() or main == "0":
        return ""
    return main + ("-" + sub if sub not in ("", "0") else "")


def exact_address_keys(cols):
    province, district, town, road, below, main, sub, dong, village, mountain, lot_main, lot_sub = (
        cols[i] for i in (1, 3, 5, 8, 10, 11, 12, 17, 18, 20, 21, 23)
    )
    house = house_number(main, sub)
    if road and house:
        yield compact(province + district + town + road) + ("지하" if below == "1" else "") + house
    lot = house_number(lot_main, lot_sub)
    place = village or dong or town
    if place and lot:
        prefix = province + district
        if town and town != place:
            prefix += town
        if village and dong and dong != town:
            prefix += dong
        yield compact(prefix + place) + ("산" if mountain == "1" else "") + lot


def selected_address_references(postal, keys):
    buildings = collections.defaultdict(set)
    postcodes = collections.defaultdict(set)
    provinces = {area[0] + ".txt" for area in PUBLIC_ADDRESS_AREAS}
    with zipfile.ZipFile(postal, metadata_encoding="cp949") as archive:
        files = {name for name in archive.namelist() if pathlib.PurePosixPath(name).name in provinces}
        if {pathlib.PurePosixPath(name).name for name in files} != provinces:
            raise ValueError("PUBLIC_ADDRESS_REGION_MISSING")
        for name in sorted(files):
            with archive.open(name) as raw:
                lines = io.TextIOWrapper(raw, encoding="utf-8-sig")
                if not next(lines).startswith("우편번호|시도|"):
                    raise ValueError("POSTAL_HEADERS")
                for line in lines:
                    cols = line.rstrip("\r\n").split("|")
                    if len(cols) < 24:
                        continue
                    for key in exact_address_keys(cols):
                        if key in keys:
                            buildings[key].add(cols[13])
                            postcodes[key].add(cols[0])
    return buildings, postcodes


def public_building_positions(businesses, building_ids):
    positions = collections.defaultdict(set)
    regions = set(BUSINESS_REGIONS.values())
    with zipfile.ZipFile(businesses, metadata_encoding="cp949") as archive:
        files = [name for name in archive.namelist() if name.lower().endswith(".csv") and name.split("_")[-2] in regions]
        if {name.split("_")[-2] for name in files} != regions:
            raise ValueError("PUBLIC_BUILDING_REGION_MISSING")
        for name in files:
            with archive.open(name) as raw:
                rows = csv.reader(io.TextIOWrapper(raw, encoding="utf-8-sig", newline=""))
                header = next(rows)
                b, y, x = (header.index(key) for key in ("건물관리번호", "위도", "경도"))
                for row in rows:
                    if len(row) <= max(b, y, x) or row[b] not in building_ids:
                        continue
                    try:
                        point = round(float(row[y]), 6), round(float(row[x]), 6)
                    except ValueError:
                        continue
                    if 33 <= point[0] <= 39.5 and 124 <= point[1] <= 132:
                        positions[row[b]].add(point)
    return positions


def build(manifest, codes, postal, businesses):
    if digest(manifest) != "36e2325be7867461450314b0f3071e11f3e67dce556879b5d5846fa7649a6e2a":
        raise ValueError("BOUNDARY_MANIFEST_HASH")
    source = json.loads(manifest.read_text(encoding="utf-8"))
    with codes.open(encoding="utf-8-sig") as stream:
        names = {row["행정동코드"]: compact(row["행정동명"]) for row in csv.DictReader(stream)
                 if row["행정동코드"] and row["행정동명"]}
    envelopes = {}
    for item in source["entries"]:
        code = item["code"]
        west, south, east, north = item["bbox"]
        box = [math.floor(west * 100000), math.floor(south * 100000),
               math.ceil(east * 100000), math.ceil(north * 100000)]
        envelopes[code] = box
        for parent in (code[:5], code[:2]):
            envelopes[parent] = union(envelopes.get(parent), box)

    provinces = {names[key]: key for key in envelopes if len(key) == 2 and key in names}
    provinces.update({"전라북도": "35", "전라남도": "36", "강원도": "32"})
    counties = {}
    towns = {}
    for code, name in names.items():
        if len(code) == 5:
            province = names.get(code[:2])
            if not province:
                continue
            parent = code[:4] + "0"
            city = names.get(parent, "")
            key = province + (city if code != parent and city.endswith("시") else "") + name
            counties[key] = code
            if parent != code and city.endswith("시"):
                envelopes[parent] = union(envelopes.get(parent), envelopes.get(code)) if code in envelopes else envelopes.get(parent)
        if len(code) == 8:
            towns.setdefault((code[:5], name), set()).add(code)

    posts, legal, public_keys = {}, {}, set()
    public_counts = collections.Counter()
    unbounded_posts, unbounded_legal = set(), set()
    province_bounds = {code: envelopes[code] for code in provinces.values()}
    geo_by_locality = {}
    with zipfile.ZipFile(postal, metadata_encoding="cp949") as archive:
        for entry in archive.infolist():
            if not entry.filename.endswith(".txt"):
                continue
            with archive.open(entry) as byte_stream:
                lines = io.TextIOWrapper(byte_stream, encoding="utf-8-sig")
                if not next(lines).startswith("우편번호|시도|"):
                    raise ValueError("POSTAL_HEADERS")
                for line in lines:
                    cols = line.rstrip("\r\n").split("|")
                    if len(cols) < 24:
                        continue
                    post, province, district, town, dong, village, admin = (cols[i] for i in (0, 1, 3, 5, 17, 18, 19))
                    if len(post) != 5 or not post.isdigit():
                        continue
                    locality = (province, district, town, dong, village, admin)
                    if locality not in geo_by_locality:
                        current = province
                        if province == "전남광주통합특별시":
                            current = "광주광역시" if district in {"동구", "서구", "남구", "북구", "광산구"} else "전라남도"
                        pid = provinces.get(current)
                        official = names.get(pid, current)
                        county_key = official + compact(district)
                        county = counties.get(county_key)
                        atoms = towns.get((county, compact(admin or town)), ())
                        # SGIS and legal-dong names are different systems. Use
                        # the official postal row's administrative-dong field.
                        box = None
                        if atoms and all(code in envelopes for code in atoms):
                            for code in atoms:
                                box = union(box, envelopes[code])
                        if box is None:
                            box = envelopes.get(county) or province_bounds.get(pid)
                        geo_by_locality[locality] = county_key, box
                    county_key, box = geo_by_locality[locality]
                    legal_keys = [county_key + "|" + compact(part) for part in {town, dong, village} - {""}]
                    if box is not None:
                        if posts.get(post) != box:
                            posts[post] = union(posts.get(post), box)
                        for key in legal_keys:
                            if legal.get(key) != box:
                                legal[key] = union(legal.get(key), box)
                    else:
                        unbounded_posts.add(post)
                        unbounded_legal.update(legal_keys)
                    area = province, district, town, village or dong or town
                    if area in PUBLIC_ADDRESS_AREAS:
                        public_keys.update(exact_address_keys(cols))
                        public_counts[area] += 1

    if set(public_counts) != PUBLIC_ADDRESS_AREAS:
        raise ValueError("PUBLIC_ADDRESS_AREA_MISSING")
    building_refs, postcode_refs = selected_address_references(postal, public_keys)
    buildings = {key: building for key, ids in building_refs.items()
                 if len(ids) == 1 and len(building := next(iter(ids))) == 25 and building.isdecimal()}
    positions = public_building_positions(businesses, set(buildings.values()))
    points = {key: next(iter(positions[building])) for key, building in buildings.items()
              if len(positions[building]) == 1}
    address_postcodes = {key: post for key, ids in postcode_refs.items()
                         if len(ids) == 1 and (post := next(iter(ids))) in posts and post not in unbounded_posts}
    return {
        "schema": "opsmap-area-locality-v1",
        "sources": {p.name: digest(p) for p in (manifest, codes, postal, businesses)},
        "counties": {key: envelopes[code] for key, code in counties.items() if envelopes.get(code)},
        "legal": {key: box for key, box in legal.items() if key not in unbounded_legal},
        "postcodes": {key: box for key, box in posts.items() if key not in unbounded_posts},
        "points": points,
        "addressPostcodes": address_postcodes,
        "publicAddressAreas": [[*area, public_counts[area]] for area in sorted(public_counts)],
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("codes", "postal", "business", "output"):
        parser.add_argument(name, type=pathlib.Path)
    args = parser.parse_args()
    value = build(MANIFEST, args.codes, args.postal, args.business)
    payload = json.dumps(value, ensure_ascii=False, separators=(",", ":"), sort_keys=True).encode("utf-8")
    with args.output.open("wb") as written:
        with gzip.GzipFile(filename="", mode="wb", fileobj=written, mtime=0) as stream:
            stream.write(payload)
    print({key: len(value[key]) for key in ("counties", "legal", "postcodes", "points", "addressPostcodes", "publicAddressAreas")})
