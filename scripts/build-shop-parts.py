"""Build immutable city/county parts outside the application. No customer data."""
import csv
import hashlib
import io
import json
import os
import re
import sys
import tempfile
import zipfile
from collections import OrderedDict
from pathlib import Path
from datetime import date

def check(ok):
    if not ok:
        raise ValueError("SUPPLY_INVALID")

def digest(file):
    with open(file,'rb') as f:
        return hashlib.file_digest(f,'sha256').hexdigest() if hasattr(hashlib,'file_digest') else fallback(f)

def fallback(f):
    h=hashlib.sha256()
    for buf in iter(lambda:f.read(262144),b''):
        h.update(buf)
    return h.hexdigest()

def district(province,city):
    for full, short in [('경상북','경북'),('경상남','경남'),('충청북','충북'),('충청남','충남'),
                        ('전라북','전북'),('광주','전남광주'),('전남','전남광주'),('전라남','전남광주')]:
        if province.startswith(full):
            province=short
            break
    else:
        province=province[:2]
    check(province in '서울 경기 인천 강원 충남 충북 세종 대전 경남 경북 대구 제주 부산 울산 전북 전남광주'.split())
    first=city.strip().split(' ')[0]
    if province=='세종':first='세종'
    if province=='인천' and first in ('서구','검단구','서해구'):first='서구'
    if province=='인천' and first in ('중구','영종구'):first='중구'
    check(re.fullmatch('[가-힣]+',first))
    return province+'-'+first

def build(src,root,kind,expected):
    check(digest(src)==expected)
    suffix='.txt' if kind=='postal' else '.csv'
    handles=OrderedDict()
    counts={}
    with tempfile.TemporaryDirectory(dir=root) as tmp:
        def put(area,header,row):
            if area not in handles:
                if len(handles)>=32:
                    handles.popitem(last=False)[1].close()
                handles[area]=open(Path(tmp)/area,'ab')
                if area not in counts:
                    handles[area].write(header)
            counts[area]=counts.get(area,0)+1
            handles[area].write(row)
        try:
            with zipfile.ZipFile(src) as z:
                check(len(z.infolist())<=96)
                for item in z.infolist():
                    if not item.filename.endswith(suffix):continue
                    check(item.file_size<=1024**3)
                    with z.open(item) as f:
                        if kind=='postal':
                            header=f.readline()
                            try:header.decode('utf-8-sig');enc='utf8'
                            except UnicodeDecodeError:enc='cp949'
                            check('건물관리번호' in header.decode(enc).split('|')[13])
                            for raw in f:
                                a=raw.decode(enc).rstrip('\r\n').split('|')
                                check(len(a)>=24)
                                # Keep column positions while stripping unused columns from the public feed.
                                keep={0,1,3,5,8,10,11,12,13,16,17,18,20,21,23}
                                line='|'.join(v if i in keep else '' for i,v in enumerate(a[:24]))
                                put(district(a[1],a[3]),header,(line+'\n').encode(enc))
                        else:
                            reader=csv.reader(io.TextIOWrapper(f,encoding='utf-8-sig',newline=''),strict=True)
                            buf=io.StringIO(newline='')
                            writer=csv.writer(buf)
                            def encode(a):
                                buf.seek(0);buf.truncate();writer.writerow(a)
                                return buf.getvalue().encode('utf8')
                            head=next(reader);check(head[29]=='건물관리번호')
                            header=encode(head)
                            for a in reader:
                                check(len(a)==39)
                                # 도로명 주소와 지번 주소의 지역이 다르면 양쪽에서 충돌을 볼 수 있게 한다.
                                areas=set()
                                for val in [a[24],a[31]]:
                                    parts=val.split()
                                    if len(parts)>=2:
                                        areas.add(district(parts[0],parts[1]))
                                if not areas:areas.add(district(a[12],a[14]))
                                if a[0].strip():a[0]=hashlib.sha256(a[0].encode('utf8')).hexdigest()[:32]
                                row=encode([v if i in {0,1,2,19,24,29,31,33,37,38} else '' for i,v in enumerate(a)])
                                for area in areas:put(area,header,row)
        finally:
            for f in handles.values():f.close()
        check(counts and digest(src)==expected)
        result={}
        for area,count in sorted(counts.items()):
            dest=Path(tmp)/'part.zip'
            with zipfile.ZipFile(dest,'w',zipfile.ZIP_DEFLATED,compresslevel=4) as z:
                name=area.split('-')[0]
                name=name+suffix if kind=='postal' else 'market_'+name+'_data.csv'
                meta=zipfile.ZipInfo(name)
                meta.compress_type=zipfile.ZIP_DEFLATED
                with open(Path(tmp)/area,'rb') as data,z.open(meta,'w') as out:
                    for chunk in iter(lambda:data.read(262144),b''):out.write(chunk)
            size=dest.stat().st_size
            check(0<size<32*1024*1024)
            sha=digest(dest)
            os.replace(dest,root/(sha+'.zip'))
            result[area]={'sha256':sha,'bytes':size,'rows':count}
        return result

def main():
    config=json.load(sys.stdin.buffer)
    root=Path(config['output']).resolve()
    root.mkdir(exist_ok=True,parents=True)
    k=config['kind']
    check(k in ('postal','market'))
    source=config['sha256']
    parts=build(Path(config['file']),root,k,source)
    result={'kind':k,'sha256':source,'parts':parts}
    raw=json.dumps(result,ensure_ascii=False,sort_keys=True,separators=(',',':')).encode()
    with tempfile.NamedTemporaryFile(dir=root,delete=False) as f:
        f.write(raw)
    os.replace(f.name,root/(source+'.json'))
    print(json.dumps([len(parts),sum(p['rows'] for p in parts.values()),sum(p['bytes'] for p in parts.values())]))

if __name__=='__main__':
    try:main()
    except Exception as e:
        t=sys.exc_info()[2]
        while t.tb_next:t=t.tb_next
        print('SUPPLY_INVALID',t.tb_lineno)
        sys.exit(2)
