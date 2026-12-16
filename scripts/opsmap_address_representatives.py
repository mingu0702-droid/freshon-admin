"""승인된 상권 자료의 실제 관측점만 주소 단위로 선택한다. 외부 검색 결과는 입력받지 않는다."""
from collections import Counter
from math import cos, radians, hypot
import re

from opsmap_postal_proof import match_scope, number, road


def parcel(row):
    if (not re.fullmatch('[0-9]{10}', row[16]) or row[20] not in ('0', '1')
            or not re.fullmatch('[1-9][0-9]{0,3}', row[21]) or not re.fullmatch('[0-9]{0,4}', row[23])):
        return None
    return row[16] + str(1 + int(row[20])) + row[21].zfill(4) + row[23].zfill(4)


def choose_observation(counts):
    # 중복 업체 수로 위치의 중심을 바꾸지 않는다. 동률에서만 지지 행 수를 사용한다.
    points = sorted(counts)
    if not 1 <= len(points) <= 128:
        return None
    scale = cos(radians(points[0][0]))

    def distance(a, b):
        return hypot(a[0] - b[0], (a[1] - b[1]) * scale) * 111195

    def score(a):
        distances = [distance(a, b) for b in points]
        return sum(distances), max(distances), -counts[a], a

    selected = min(points, key=score)
    return selected, max(distance(selected, b) for b in points)


def address_review(t, postal, businesses):
    key, lot, postcode = t['key'], t['lot'], t['postal']
    rows = [c for c in postal if match_scope(key, c, lot, False)]
    partial = not rows
    if partial and re.fullmatch('[0-9]{5}', postcode):
        rows = [c for c in postal if match_scope(key, c, lot, True)]
    if not rows:
        return 'NO_BINDING', None
    parcels = {parcel(c) for c in rows}
    zips = {c[0] for c in rows}
    if (None in parcels or len(parcels) != 1 or len(zips) != 1 or postcode and postcode not in zips
            or not all(re.fullmatch('[0-9]{5}', c[0]) and re.fullmatch('[0-9]{25}', c[13])
                       and int(c[13]) and c[10] in ('0', '1') and c[8]
                       and re.fullmatch('[0-9]{12}', c[7]) for c in rows)):
        return 'CONFLICT', None
    parcel_id, = parcels
    if not lot and len({(c[7], c[10], c[11], c[12]) for c in rows}) != 1:
        return 'ROAD_CONFLICT', None
    counts = Counter()
    seen = set()
    for c in rows:
        for b in businesses.get(c[13], ()):
            # 지번의 경우에도 대응 도로와 건물번호가 공식 연결 행과 일치해야 한다.
            if (b[29] != c[13] or b[33] != c[0] or b[25] != c[7] or b[17] != c[16]
                    or b[19] != parcel_id or b[20] != parcel_id[10]
                    or not road(b[26]).endswith(road(c[8]))
                    or number(b[27], b[28]) != number(c[11], c[12])
                    or number(b[22], b[23]) != number(c[21], c[23])):
                continue
            try:
                xy = (float(b[38]), float(b[37]))
            except (TypeError, ValueError):
                continue
            if 33 <= xy[0] <= 39.5 and 124 <= xy[1] <= 132 and (b[0], xy) not in seen:
                counts[xy] += 1
                seen.add((b[0], xy))
    selected = choose_observation(counts)
    if not selected:
        return 'NO_VERIFIED_OBSERVATION', None
    xy, spread = selected
    return 'ADDRESS', dict(xy=xy, points=sorted(counts), spread=round(spread, 2),
                           reference='PNU:' + parcel_id, scope='LOT' if lot else 'ROAD',
                           postal=next(iter(zips)), partial=partial, observations=sum(counts.values()),
                           buildings=len({r[13] for r in rows}))
