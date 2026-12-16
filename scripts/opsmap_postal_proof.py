"""공개 주소 자료 두 종류를 대조하는 오프라인 검토용 판정. 조회와 저장은 호출부에서 수행한다."""
import math
import re


def compact(text):
    return re.sub(r'\s+', '', text)


def road(text):
    return re.sub(r'(?<=\d)[·.ㆍ](?=\d)', '', compact(text))


def number(main, sub):
    return main + ('-' + sub if sub not in ('', '0') else '')


def postal_search_links(rows):
    """검증한 우편번호 원문 행을 검색 전용 색인으로 변환한다. 한 주소의 모든 후보를 함께 전달한다."""
    links = {}
    for row in rows:
        if (len(row) < 24 or not re.fullmatch(r'\d{5}', row[0])
                or not re.fullmatch(r'\d{25}', row[13]) or not row[1] or not row[8]
                or row[10] not in ('0', '1') or row[20] not in ('0', '1')
                or not all(re.fullmatch(r'\d{1,5}', row[i] or '0') for i in (11, 12, 21, 23))
                or not int(row[11] or '0') or not int(row[21] or '0')):
            raise ValueError('INVALID_POSTAL_ROW')
        prefix = [row[1], row[3], row[5]]
        road_parts = prefix + [row[8], '지하' if row[10] == '1' else '', number(row[11], row[12])]
        lot_parts = prefix + [row[17] if row[17] != row[5] else '', row[18],
                              '산' if row[20] == '1' else '', number(row[21], row[23])]
        road_address = ' '.join(filter(None, road_parts))
        lot_address = ' '.join(filter(None, lot_parts))
        if compact(road_address) not in postal_keys(row, False) or compact(lot_address) not in postal_keys(row, True):
            raise ValueError('INCONSISTENT_POSTAL_PAIR')
        key = (row[0], row[13], road_address, lot_address)
        links[key] = dict(postal=row[0], buildingId=row[13], road=road_address, lot=lot_address)
    return [links[key] for key in sorted(links)]


def postal_keys(row, lot, partial=False):
    """우정사업본부 전국 파일. 축약은 시도, 구, 읍면 중 정확히 한 단계만 허용한다."""
    province, district, town = row[1], row[3], row[5]
    provinces = [province]
    if province == '전남광주통합특별시':
        if district in {'북구', '서구', '동구', '남구', '광산구'}:
            provinces.append('광주광역시')
        elif district.endswith(('시', '군')):
            provinces.append('전라남도')
    if lot:
        village = row[18] or row[17] or town
        if not village:
            return set()
        suffix = (row[17] if row[18] and row[17] != town else '') + village
        if village == town:
            town = ''
        suffix += ('산' if row[20] == '1' else '') + number(row[21], row[23])
    else:
        suffix = row[8] + ('지하' if row[10] == '1' else '') + number(row[11], row[12])
    if not partial:
        return {compact(p + district + town + suffix) for p in provinces}
    keys = {compact(district + town + suffix)} if district else set()
    for p in provinces:
        if town and district:
            keys.add(compact(p + district + suffix))
        if district.endswith('구'):
            keys.add(compact(p + ' '.join(district.split()[:-1]) + town + suffix))
    return keys


def match_scope(key, row, lot, partial):
    def normalized(value):
        return value if lot else re.sub(r'(?<=\d)[.ㆍ](?=\d)', '·', value)
    return any(normalized(key) == normalized(k) for k in postal_keys(row, lot, partial))


def verify_building(key, lot, postcode, hints, postal_rows, businesses):
    """전체 일치 후보를 전달받아 건물 하나, 원천 좌표 하나만 허용한다. 부분 행만 전달하면 안 된다."""
    exact = [r for r in postal_rows if match_scope(key, r, lot, False)]
    mode = 'EXACT'
    if not exact:
        if not re.fullmatch(r'[0-9]{5}', postcode):
            return 'SCOPE_UNPROVEN', None
        exact = [r for r in postal_rows if match_scope(key, r, lot, True)]
        mode = 'ZIP_SCOPE'
    if not exact or any(not re.fullmatch(r'[0-9]{25}', r[13]) or not int(r[13])
                        or not re.fullmatch(r'[0-9]{5}', r[0]) for r in exact):
        return 'UNPROVEN', None
    ids = {r[13] for r in exact}
    if len(ids) > 1:
        if mode != 'EXACT' or any(not compact(r[15]) for r in exact):
            return 'MULTIPLE', None
        named = {r[13] for r in exact if compact(r[15]) in hints and len(compact(r[15])) >= 3
                 and compact(r[15]) not in {r[17], r[18]}}
        if len(named) != 1:
            return 'MULTIPLE', None
        other_names = {compact(r[15]) for r in exact if r[13] not in named}
        exact = [r for r in exact if r[13] in named]
        if any(compact(row[15]) in other_names for row in exact):
            return 'MULTIPLE', None
        mode = 'NAMED'
    if len({tuple(r[i] for i in (0, 7, 8, 10, 11, 12, 13, 16, 20, 21, 23)) for r in exact}) != 1:
        return 'CONFLICT', None
    r = exact[0]  # 위에서 모든 식별 속성의 유일성을 확인했다.
    if postcode and postcode != r[0]:
        return 'POSTAL_CONFLICT', None
    if (r[10] != '0' or r[20] not in ('0', '1') or not re.fullmatch(r'[0-9]{12}', r[7])
            or not re.fullmatch(r'[0-9]{10}', r[16]) or not r[8]
            or any(not re.fullmatch(r'[1-9][0-9]*', r[i]) for i in (11, 21))
            or any(not re.fullmatch(r'[0-9]*', r[i]) for i in (12, 23))):
        return 'INCOMPLETE', None
    points = set()
    for b in businesses.get(r[13], []):
        if mode == 'NAMED' and (not compact(b[30]) or compact(b[30]) != compact(r[15])):
            return 'NAME_CONFLICT', None
        if (b[29] != r[13] or b[33] != r[0] or b[25] != r[7] or b[17] != r[16]
                or b[20] != str(1 + int(r[20])) or not road(b[26]).endswith(road(r[8]))
                or number(b[27], b[28]) != number(r[11], r[12])
                or number(b[22], b[23]) != number(r[21], r[23])):
            return 'SOURCE_CONFLICT', None
        try:
            lat, lng = float(b[38]), float(b[37])
        except (TypeError, ValueError):
            return 'BAD_POINT', None
        if not (math.isfinite(lat) and math.isfinite(lng) and 33 <= lat <= 39.5 and 124 <= lng <= 132):
            return 'BAD_POINT', None
        points.add((lat, lng))
    if len(points) != 1:
        return 'POINT_CONFLICT' if points else 'NO_POINT', None
    point, = points
    return mode, (r[13], point)


def review_archives(targets, postal, commerce, postal_sha, commerce_sha, *, representatives=False):
    """누락분의 승인된 검색 키만 대조한다. 두 파일은 호출자가 고정한 공개 스냅샷이다."""
    import csv
    import hashlib
    import io
    import zipfile
    from collections import defaultdict
    if not targets or len(targets) > 500:
        raise ValueError('PROOF_BATCH')
    for path, expected in ((postal, postal_sha), (commerce, commerce_sha)):
        with path.open('rb') as stream:
            if hashlib.file_digest(stream, 'sha256').hexdigest() != expected:
                raise ValueError('PROOF_DIGEST')
    groups, candidates, businesses = (defaultdict(list) for _ in range(3))
    for code, t in targets.items():
        suffix = re.search(r'(\d+)(?:-(\d+))?$', t['key'])
        if not suffix or not isinstance(t['lot'], bool):
            raise ValueError('PROOF_TARGET')
        groups[(t['lot'], suffix[1], suffix[2] or '0')].append(code)
    wanted = set()
    with zipfile.ZipFile(postal, metadata_encoding='cp949') as z:
        for name in z.namelist():
            if not name.endswith('.txt'):
                continue
            with z.open(name) as src:
                lines = io.TextIOWrapper(src, encoding='utf-8-sig')
                header = next(lines).rstrip().split('|')
                if len(header) < 24 or header[13] != '건물관리번호' or header[23] != '지번부번':
                    raise ValueError('POSTAL_SCHEMA')
                for line in lines:
                    r = line.rstrip('\r\n').split('|')
                    if len(r) < 24:
                        raise ValueError('POSTAL_ROW')
                    for lot, main, sub in ((False, r[11], r[12]), (True, r[21], r[23])):
                        for code in groups.get((lot, main, sub or '0'), ()):
                            key = targets[code]['key']
                            token = (r[18] or r[17] or r[5]) if lot else r[8]
                            if compact(token).replace('ㆍ', '·').replace('.', '·') not in key.replace('ㆍ', '·').replace('.', '·'):
                                continue
                            if match_scope(key, r, lot, False) or match_scope(key, r, lot, True):
                                candidates[code].append(r)
                                wanted.add(r[13])
    with zipfile.ZipFile(commerce, metadata_encoding='cp949') as z:
        for name in z.namelist():
            if not name.endswith('.csv'):
                continue
            with z.open(name) as src:
                rows = csv.reader(io.TextIOWrapper(src, encoding='utf-8-sig', newline=''))
                header = next(rows)
                if len(header) < 39 or header[29] != '건물관리번호' or header[37:39] != ['경도', '위도']:
                    raise ValueError('BUSINESS_SCHEMA')
                for b in rows:
                    if len(b) < 39:
                        raise ValueError('BUSINESS_ROW')
                    if b[29] in wanted:
                        businesses[b[29]].append(b)
    result = {}
    for code, t in targets.items():
        decision = verify_building(t['key'], t['lot'], t['postal'], t['hints'], candidates[code], businesses)
        if representatives and not decision[1]:
            from opsmap_address_representatives import address_review
            fallback = address_review(t, candidates[code], businesses)
            if fallback[1]:
                decision = fallback
        result[code] = decision
    return result
