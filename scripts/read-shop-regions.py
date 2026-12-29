"""기존 승인 ZIP 두 종류에서 요청한 지역의 공개 행만 추출한다."""
import csv
import hashlib
import io
import json
import os
import re
import sys
import time
import zipfile


def region(name):
    for full, short in [('경상북', '경북'), ('경상남', '경남'), ('충청북', '충북'),
                        ('충청남', '충남'), ('전라북', '전북'), ('광주', '전남광주'), ('전남', '전남광주'), ('전라남', '전남광주')]:
        if name.startswith(full):
            return short
    return name[:2]


def member_paths(z, areas, suffix):
    found = {}
    for item in z.infolist():
        name = item.filename if item.flag_bits & 2048 else item.filename.encode('cp437').decode('cp949')
        if not name.endswith(suffix):
            continue
        key = region(name.split('_')[-2] if suffix == '.csv' else name)
        if key in areas:
            if key in found or item.file_size > 1024**3:
                raise ValueError()
            found[key] = item
    if set(found) != areas:
        raise ValueError()
    return found.values()


def files(q,kind,areas,suffix):
    for part in q.get('packs',[q]):
        k=kind
        file=open(part[k]['file'],'rb')
        with file:
            h=hashlib.sha256()
            for chunk in iter(lambda:file.read(262144),b''):
                h.update(chunk)
            if h.hexdigest()!=part[k]['sha256']:
                raise ValueError()
            file.seek(0)
            with zipfile.ZipFile(file) as z:
                required={part['region']} if 'region' in part else areas
                for item in member_paths(z,required,suffix):
                    yield z,item


def scan(q):
    areas = {region(x) for x in q['regions']}
    areas.intersection_update('서울 경기 인천 강원 충남 충북 세종 대전 경남 경북 대구 제주 부산 울산 전북 전남광주'.split())
    if not areas or len(areas) > 17:
        raise ValueError()
    names, wanted = set(q['names']), set(q['tails'])
    def number(a, b):
        return a + ('-' + b if b and b != '0' else '')
    ids, pnus, underground = set(), set(), set()
    deadline = time.monotonic() + q['seconds']
    def check(i):
        if i % 4096 == 0 and (time.monotonic() > deadline or os.getppid() != q['parent']):
            raise ValueError()
    def send(row):
        print(json.dumps(row, ensure_ascii=False, separators=(',', ':')))
    for z,item in files(q,'postal',areas,'.txt'):
            with z.open(item) as stream:
                header = stream.readline()
                try:
                    header.decode('utf-8-sig')
                    enc = 'utf8'
                except UnicodeDecodeError:
                    enc = 'cp949'
                if '건물관리번호' not in header.decode(enc).split('|')[13]:
                    raise ValueError()
                for i, raw in enumerate(stream):
                    check(i)
                    a = raw.decode(enc).rstrip('\r\n').split('|')
                    if len(a) < 24:
                        raise ValueError()
                    if a[10] not in ('0', '1'):
                        continue
                    road = a[8] + ' ' + number(a[11], a[12])
                    lot = (a[18] or a[17]) + ' ' + ('산' if a[20] == '1' else '') + number(a[21], a[23])
                    if road.replace(' ', '') not in wanted and lot.replace(' ', '') not in wanted:
                        continue
                    prefix = ' '.join(x for x in (a[1], a[3], a[5]) if x)
                    pnu = a[16] + ('2' if a[20] == '1' else '1') + a[21].zfill(4) + a[23].zfill(4)
                    if a[10] == '1':
                        # 전용 자료에 분리한다. 지상 도로명·지번·매장명 색인에는 절대로 넣지 않는다.
                        if road.replace(' ', '') not in wanted:
                            continue
                        actual = prefix+' '+a[8]+' 지하 '+number(a[11], a[12])
                        send(['U', actual, prefix+' '+lot, a[13], a[0], pnu])
                        underground.add(a[13])
                        if len(underground) > 1500:
                            raise ValueError()
                        continue
                    send(['L', prefix+' '+road, prefix+' '+lot, a[13], a[0], pnu])
                    ids.add(a[13])
                    pnus.add(pnu)
                    if len(ids) > 12000:
                        raise ValueError()
    for z,item in files(q,'market',areas,'.csv'):
            with z.open(item) as stream:
                reader = csv.reader(io.TextIOWrapper(stream, encoding='utf-8-sig'))
                if next(reader)[29] != '건물관리번호':
                    raise ValueError()
                for i, a in enumerate(reader):
                    check(i)
                    if len(a) != 39:
                        raise ValueError()
                    if a[29] in underground:
                        send(['Q', a[31], a[24], a[29], a[33], a[19], None, None, a[38], a[37],
                              hashlib.sha256(a[0].encode('utf8')).hexdigest() if a[0].strip() else None])
                    if a[29] not in ids and a[19] not in pnus and re.sub(r'[\s._,·()\-]', '', a[1]+a[2]).lower() not in names:
                        continue
                    send(['M', a[31], a[24], a[29], a[33], a[19], a[1], a[2], a[38], a[37],
                          hashlib.sha256(a[0].encode('utf8')).hexdigest() if a[0].strip() else None])


if __name__ == '__main__':
    try:
        request = json.load(sys.stdin.buffer)
        if not request.get('packs'):
            scan(request)
        else:
            # 한 지역의 검증된 두 파일만 한 단위로 전달한다.
            until = time.monotonic() + request['seconds']
            for pack in request['packs']:
                remaining = until - time.monotonic()
                result = 'PARSE_TIMEOUT'
                if remaining > 0:
                    try:
                        scan(dict(request, packs=[pack], seconds=remaining))
                        result = 'OK'
                    except UnicodeError:
                        result = 'PART_ENCODING'
                    except zipfile.BadZipFile:
                        result = 'ZIP_CORRUPT'
                    except OSError:
                        result = 'STORAGE_READ'
                    except (ValueError, IndexError, csv.Error):
                        if time.monotonic() < until:
                            result = 'PART_FORMAT'
                print(json.dumps(['PACK_END', result]))
    except Exception:
        sys.exit(2)
