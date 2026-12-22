"""Offline comparison only. Read a trusted, pinned regional release. No writes or external calls."""
import csv, hashlib, io, json, re, sys, time, zipfile
from collections import defaultdict
from pathlib import Path

aliases = {
    '서울특별시':'서울','서울시':'서울','경기도':'경기','대전광역시':'대전','대구광역시':'대구',
    '인천광역시':'인천','부산광역시':'부산','부산시':'부산','전북특별자치도':'전북','전라북도':'전북',
    '강원특별자치도':'강원','강원도':'강원','세종특별자치시':'세종','세종시':'세종','울산광역시':'울산',
    '전남':'전남광주','전남광주통합특별시':'전남광주','전라남도':'전남광주','광주광역시':'전남광주',
    '충청북도':'충북','충청남도':'충남','경상북도':'경북','경상남도':'경남','제주특별자치도':'제주'
}

def norm(s):
    s=' '.join(s.split())
    prefix=s.split(' ')[0]
    s=aliases.get(prefix,prefix)+s[len(prefix):]
    return s.replace(' ','')

def number(x,y):
    return x+('-'+y if y and y!='0' else '')

def digest(data):
    return hashlib.sha256(data).hexdigest()

def scan(base,pin,items):
    raw=(base/'current.json').read_bytes()
    m=json.loads(raw)
    if digest(raw)!=pin or m['market']['postalSha256']!=m['postal']['sha256'] or m['validThrough']<time.time()*1000:
        raise ValueError()
    def part(kind,key):
        h=m[kind]['parts'][key]['sha256']
        if not re.fullmatch('[a-f0-9]{64}',h):raise ValueError()
        z=(base/'parts'/(h+'.zip')).read_bytes()
        if digest(z)!=h:raise ValueError()
        f=zipfile.ZipFile(io.BytesIO(z))
        if len(f.namelist())!=1:raise ValueError()
        return io.TextIOWrapper(f.open(f.namelist()[0]),encoding='utf-8-sig')
    out={}
    batches=defaultdict(lambda:defaultdict(set))
    for row,queries in items:
        out[row]={'reason':'주소 형식 미확정'}
        for q in queries:
            if not re.fullmatch(r'.+(?:길|로|동|리|가)\s*\d+(?:-\d+)?',q):continue
            text=norm(q)
            if re.match(r'^광주시 (서구|남구|동구|북구|광산구) ',q):text='전남광주'+text[3:]
            if not any(text.startswith(k.split('-')[0]) for k in m['postal']['parts']):
                regions={k.split('-')[0] for k in m['postal']['parts'] if text.startswith(k.split('-')[-1]) and k.split('-')[-1].endswith('시')}
                if len(regions)==1:text=next(iter(regions))+text
            keys=[k for k in m['postal']['parts'] if text.startswith(k.replace('-','')) or k.startswith('세종') and text.startswith('세종')]
            if len(keys)!=1:
                out[row]={'reason':'행정구역 연결 미확인'}
                continue
            batches[keys[0]][text].add(row)
            out[row]={'reason':'우편번호 색인 불일치'}
    found=defaultdict(set)
    coords=defaultdict(set)
    conflicts=set()
    for key,queries in batches.items():
        if key not in m['market']['parts']:continue
        relevant=defaultdict(set)
        with part('postal',key) as f:
            next(f)
            for line in f:
                a=line.rstrip('\r\n').split('|')
                if a[10]!='0':continue
                pre=norm(' '.join([a[1],a[3],a[5]]))
                road=pre+a[8].replace(' ','')+number(a[11],a[12])
                lot=pre+(a[18] or a[17])+('산' if a[20]=='1' else '')+number(a[21],a[23])
                variants={road,lot}
                if ' ' in a[3] and a[3].endswith('구'):
                    variants.update(x.replace(a[3].replace(' ',''),a[3].split()[0],1) for x in (road,lot))
                if a[17] and a[17].endswith('동'):
                    variants.add(pre+a[17]+road[len(pre):])
                for q in variants:
                    if q not in queries:continue
                    proof=(a[13],a[0],a[16]+('2' if a[20]=='1' else '1')+a[21].zfill(4)+a[23].zfill(4),road)
                    relevant[a[13]].add(proof)
                    for row in queries[q]:found[row].add(proof)
        if not relevant:continue
        with part('market',key) as f:
            for a in csv.reader(f):
                if a[29] not in relevant:continue
                bid=a[29]
                if not any(a[33]==h[1] and a[19]==h[2] and norm(a[31])==h[3] for h in relevant[bid]):
                    conflicts.add(bid)
                    continue
                lat,lng=round(float(a[38]),6),round(float(a[37]),6)
                if 33<=lat<=39.5 and 124<=lng<=132:coords[bid].add((lat,lng))
                else:conflicts.add(bid)
    for row,proofs in found.items():
        ids={h[0] for h in proofs}
        points=set().union(*(coords[x] for x in ids))
        info=out[row]={'buildings':len(ids),'points':len(points)}
        if len(ids)!=1:info['reason']='복수 건물'
        elif len({(x[1],x[3]) for x in proofs})>1 or ids & conflicts:info['reason']='필지·주소 증빙 충돌'
        elif not re.fullmatch(r'\d{25}',next(iter(ids))):info['reason']='건물번호 불완전'
        elif not points:info['reason']='건물 좌표 미보유'
        elif len(points)>1:
            info['reason']='동일 건물 좌표 분산'
            info['options']=[dict(lat=y,lng=x) for y,x in sorted(points)]
        else:
            info['reason']='건물·우편번호·필지 일치'
            info['lat'],info['lng']=next(iter(points))
    return out

if __name__=='__main__':
    try:
        print(json.dumps(scan(Path(sys.argv[1]),sys.argv[2],json.load(sys.stdin.buffer))))
    except Exception:
        sys.exit('EVIDENCE_UNAVAILABLE')
