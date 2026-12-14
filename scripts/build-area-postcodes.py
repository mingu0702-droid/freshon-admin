from pathlib import Path
import collections,gzip,hashlib,io,json,runpy,sys,zipfile

root=Path(__file__).resolve().parents[1]
exact=runpy.run_path(str(root/'scripts/build-new-area-locality-evidence.py'))['exact_address_keys']
src=Path(sys.argv[1])
sha=hashlib.sha256(src.read_bytes()).hexdigest()
if sha!='0063c1405794e9d44bb4b97084b34609089d1487dfaa31ff5a3df0169efe7edf':raise ValueError('Unexpected official postal version')
dest=root/'public/opsmap/assets/area-postal-202611'
dest.mkdir(exist_ok=True)
parts=collections.defaultdict(dict)
with zipfile.ZipFile(src,metadata_encoding='cp949') as z:
 with z.open('서울특별시.txt') as raw:
  lines=io.TextIOWrapper(raw,encoding='utf-8-sig')
  assert next(lines).startswith('우편번호|시도|')
  for line in lines:
   c=line.rstrip('\r\n').split('|')
   assert len(c)>=24 and c[1]=='서울특별시' and len(c[0])==5 and c[0].isdigit()
   part=parts[c[3]]
   for key in exact(c):
    if part.setdefault(key,c[0])!=c[0]:part[key]=''
assert len(parts)==25
for district,part in parts.items():
 data=dict(source=sha,district=district,postcodes={k:v for k,v in sorted(part.items()) if v})
 (dest/(district+'.json.gz')).write_bytes(gzip.compress(json.dumps(data,ensure_ascii=False,separators=(',',':')).encode(),compresslevel=6,mtime=0))
print(sha,len(parts),sum(p.stat().st_size for p in dest.glob('*.gz')),sum(len(s) for s in parts.values()))

