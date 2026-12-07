"""Build a WMS-only public building index from entire official postal areas."""
import argparse
import collections
import hashlib
import importlib.util
import io
import json
import pathlib
import struct
import zipfile


def load_public_builder():
    module_path = pathlib.Path(__file__).with_name("build-new-area-locality-evidence.py")
    spec = importlib.util.spec_from_file_location("opsmap_locality_builder", module_path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


OFFICIAL_REGIONS = {"서울특별시": "서울", "경기도": "경기", "인천광역시": "인천", "강원특별자치도": "강원",
                    "충청남도": "충남", "충청북도": "충북", "대전광역시": "대전"}
LOT_MUNICIPALITIES = {("강원특별자치도", "춘천시"), ("대전광역시", "중구"), ("경기도", "파주시"),
                      ("충청북도", "청주시"), ("서울특별시", "송파구")}
BUSINESS_SHA256 = "c83b30e7a1d1144864a91d0e1818abf360f565972878d6e3c88d75ceafe2286a"
POSTAL_SHA256 = "0063c1405794e9d44bb4b97084b34609089d1487dfaa31ff5a3df0169efe7edf"
SOURCE = "https://www.data.go.kr/data/15083033/fileData.do"


def encode(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode("utf-8")


def build(postal, businesses):
    public = load_public_builder()
    if public.digest(postal) != POSTAL_SHA256 or public.digest(businesses) != BUSINESS_SHA256:
        raise ValueError("WMS_BUILDING_SOURCE_HASH")
    public.BUSINESS_REGIONS = OFFICIAL_REGIONS
    positions = public.public_building_positions(businesses, EveryBuilding())
    position_by_building = {key: next(iter(points)) for key, points in positions.items()
                            if len(points) == 1 and len(key) == 25 and key.isdecimal()}
    del positions

    def postal_rows():
        with zipfile.ZipFile(postal, metadata_encoding="cp949") as archive:
            files = {pathlib.PurePosixPath(name).stem: name for name in archive.namelist()
                     if pathlib.PurePosixPath(name).name.endswith(".txt")}
            if not OFFICIAL_REGIONS.keys() <= files.keys():
                raise ValueError("WMS_BUILDING_AREA_MISSING")
            for region in OFFICIAL_REGIONS:
                with archive.open(files[region]) as raw:
                    lines = io.TextIOWrapper(raw, encoding="utf-8-sig")
                    if not next(lines).startswith("우편번호|시도|"):
                        raise ValueError("POSTAL_HEADERS")
                    for line in lines:
                        cols = line.rstrip("\r\n").split("|")
                        if len(cols) >= 24 and cols[1] == region:
                            yield cols

    by_key = {}
    def included_keys(cols, check_collisions=False):
        if cols[8] and public.house_number(cols[11], cols[12]):
            if cols[1] != "인천광역시":
                yield next(public.exact_address_keys(cols, check_collisions=check_collisions))
            else:
                road = cols.copy()
                road[21] = ""
                yield from public.exact_address_keys(road, check_collisions=check_collisions)
        area = cols[1], cols[3].split(" ", 1)[0]
        if area in LOT_MUNICIPALITIES and public.house_number(cols[21], cols[23]) and (cols[17] or cols[18] or cols[5]):
            lot = cols.copy()
            lot[11] = ""
            yield from public.exact_address_keys(lot, check_collisions=check_collisions)

    for cols in postal_rows():
        building = cols[13]
        if building not in position_by_building:
            continue
        for key in included_keys(cols):
            old = by_key.setdefault(key, building)
            if old != building:
                by_key[key] = None
    # A registered key must also be unambiguous against postal buildings without
    # a commercial coordinate. Only checking the coordinate subset is insufficient.
    for cols in postal_rows():
        if cols[13] not in position_by_building or cols[1] == "인천광역시":
            for key in included_keys(cols, check_collisions=True):
                if key in by_key and by_key[key] != cols[13]:
                    by_key[key] = None

    rows = collections.defaultdict(list)
    for key, building in by_key.items():
        if building is None:
            continue
        address = hashlib.sha256(key.encode("utf-8")).digest()
        lat, lng = position_by_building[building]
        rows[f"{address[0]:02x}"].append(address + struct.pack(">II", round(lat * 1_000_000), round(lng * 1_000_000)))
    return rows


class EveryBuilding:
    """Supply every public building to the shared official-source scanner."""

    def __contains__(self, item):
        return bool(item)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--postal", required=True, type=pathlib.Path)
    parser.add_argument("--businesses", required=True, type=pathlib.Path)
    parser.add_argument("--output", required=True, type=pathlib.Path)
    args = parser.parse_args()
    rows = build(args.postal, args.businesses)
    if not rows:
        raise ValueError("WMS_BUILDING_EMPTY")
    args.output.mkdir(parents=True, exist_ok=True)
    files = []
    for prefix, shard in sorted(rows.items()):
        if len(shard) > 5000:
            raise ValueError("WMS_BUILDING_SHARD_SIZE")
        raw = b"".join(sorted(shard))
        (args.output / f"{prefix}.bin").write_bytes(raw)
        files.append({"prefix": prefix, "sha256": hashlib.sha256(raw).hexdigest(), "count": len(shard)})
    manifest = {"schema": "opsmap-wms-official-building-index-v1", "source": SOURCE, "businessDay": "2026-09-30",
                "businessSha256": BUSINESS_SHA256, "postalSha256": POSTAL_SHA256, "postalMonth": "2026-11",
                "regions": sorted(OFFICIAL_REGIONS), "lotMunicipalities": sorted(LOT_MUNICIPALITIES), "files": files}
    raw = encode(manifest)
    (args.output / "manifest.json").write_bytes(raw)
    print(json.dumps({"addressCount": sum(len(shard) for shard in rows.values()),
                      "bytes": sum(len(shard) * 40 for shard in rows.values()),
                      "manifestSha256": hashlib.sha256(raw).hexdigest()}))


if __name__ == "__main__":
    main()
