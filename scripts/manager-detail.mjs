import {vault} from '../src/managerVault.mjs'
import {sealedFiles} from '../src/managerLocalGit.mjs'
import {classifyFranchise} from '../public/opsmap/franchise-layer.mjs'
import {brandAliases} from '../public/opsmap/franchise-brands.mjs'
import {classify} from '../public/opsmap/sales/productivity.mjs'
import {createHash} from 'node:crypto'
import fs from 'node:fs'
import {join,basename} from 'node:path'
import {gzipSync,gunzipSync} from 'node:zlib'
import X from 'xlsx'
const [dir,lab,out,mode,...args]=process.argv.slice(2)
const [key,view,s,m]=fs.readFileSync(0,'utf8').trim().split(/\s+/).map(x=>Buffer.from(x,'base64'))
const store=vault(dir,key), {index,version,files}=store.get('index'), {meta,aliases}=store.get('identity',files.identity)
const hash=x=>createHash('sha256').update(x).digest('hex'),ids=new Map(aliases.map(x=>[x.h,x.id]))
const idOf=c=>ids.get(hash(meta.salt+String(c).trim().toUpperCase()))
const db=sealedFiles(join(lab,'review37'),view)
const brands=Object.keys(brandAliases).map(x=>x==='역전할머니맥주'?'할맥':x)
const names=['기타·미분류','RS','네이버',...brands]
function tag(name){
 const x=String(name??'').normalize('NFKC').trim()
 if(/^(?:\(RS\)|\[RS\]|RS[_ -])/i.test(x))return 1
 if(/^(?:[([]?N\+|네이버플러스)/i.test(x))return 2
 const b=classifyFranchise(x)
 return b?names.indexOf(b==='역전할머니맥주'?'할맥':b):0
}


if(mode==='evidence'){
 let total=0,scanned=0
 for(const f of args){
 const code='xl-'+hash(fs.readFileSync(f))
 if(db.has(code))continue
 const w=X.readFile(f,{sheets:0}),a=X.utils.sheet_to_json(w.Sheets[w.SheetNames[0]],{header:1})
 const h=a.findIndex(r=>r.includes('확정호차'))
 if(h<0)continue
 const cols=['고객','고객명','매출금액','배송건수','입고요청일'].map(k=>a[h].indexOf(k))
 if(cols.slice(0,4).includes(-1))continue
 const md=basename(f).match(/^(\d{1,2})\.(\d\d)/),ym=join(f,'..').match(/(\d\d)\d\d월 배차현황/)
 const rows=[]
 for(const row of a.slice(h+1)){
 const [c,n,v,count,d]=cols.map(i=>row[i]),id=idOf(c)
 if(!id||!n)continue
 const date=d?String(d).slice(0,10):md&&ym?'20'+ym[1]+'-'+md[1].padStart(2,'0')+'-'+md[2]:''
 if(!/^\d{4}-\d\d-\d\d$/.test(date)||date>index.end)continue
 rows.push([date,id,+String(v).replaceAll(',',''),+count,tag(n)])
 }
 if(rows.length){db.put(code,rows);total+=rows.length;scanned++}
 }
 console.log({total,scanned});process.exit()
}

import {openVault} from '../src/managerVault.mjs'
import {releaseStore} from '../src/managerRelease.mjs'
import {localGit} from '../src/managerLocalGit.mjs'

const centers=['오산','영남','호남'],days=index.summary,first=days.map(x=>x.date).sort()[0],end=index.end
const assert=(v,msg='검산 실패')=>{if(!v)throw Error(msg)}
const source=JSON.parse(fs.readFileSync(join(lab,'naver','ready.json'))).refs
// Pin the reference file once. A different reference must be explicitly supplied on preparation.
const reviewRoot=join(out,'../..')
const registryDirs=fs.readdirSync(reviewRoot).filter(d=>/^franchise-audit-\d{8}$/.test(d))
const surveyFile=mode==='prepare'&&args[0]?args[0]:registryDirs.length===1?join(reviewRoot,registryDirs[0],'analysis.json'):null
const surveyId='reference-'+hash(version)
if(!db.has(surveyId)&&surveyFile)db.putBinary(surveyId,fs.readFileSync(surveyFile))
const survey=db.readBinary(surveyId)
if(mode==='prepare'&&args[0])assert(hash(fs.readFileSync(args[0]))===hash(survey),'등록 판본 불일치')
const xl=fs.readdirSync(join(lab,'review37')).filter(x=>x.startsWith('xl-')).sort()
const binding=hash(JSON.stringify([version,hash(survey),hash(s),xl,source,names,'detail-4']))
const pointer='bundle-'+binding
const short=x=>x.replace('충청북도','충북').replace('충청남도','충남').replace('경상남도','경남').replace('경상북도','경북').replace('전라남도','전남').replace('전라북도','전북').replace('미분류','미분류').replace(/^([가-힣]{2})(?:특별.*|광역시|도)$/,'$1')
if(mode==='prepare'&&!db.has(pointer)){
 const git=localGit(join(lab,'journal.git')),current=await releaseStore(git,view).retrieve(openVault(store),git.inspect().sha)
 const overlay=sealedFiles(join(lab,'naver'),view),checked=new Map(),ref=new Map(),backup=new Map(),proof=new Map()
 for(const x of JSON.parse(survey).survey){const id=idOf(x[0]);if(id)ref.set(id,tag(x[1]))}
 for(const x of JSON.parse(s).rows)if(x.brand==='척척밥상'&&!ref.get(idOf(x.customerCode)))ref.set(idOf(x.customerCode),tag(x.brand))
 for(const code of xl){
 for(const [d,id,v,count,t] of db.read(code.slice(0,-7))){
 if(!proof.has(d))proof.set(d,new Map())
 const map=proof.get(d),k=[id,v,count].join('/')
 map.set(k,map.has(k)&&map.get(k)!==t?-1:t)
 if(!backup.has(id)||d>backup.get(id)[0])backup.set(id,[d,t])
 }}
 for(const r of source){const n=overlay.read(r);assert(n.binding===current.version);checked.set(n.date+n.center,n)}
 const blocks=[],counts=new Map()
 for(const ym of [...new Set(days.map(d=>d.date.slice(0,7)))].sort()){
 const monthKey=monthIdentity(ym,[...checked.values()])
 if(db.has(monthKey)){
 const old=db.read(monthKey)
 assert(db.has(old.id))
 blocks.push([ym,old.id])
 for(const [k,g] of old.coverage)counts.set(k,g.map((x,i)=>x+(counts.get(k)?.[i]||0)))
 continue
 }
 const prev=new Map([...counts].map(([k,v])=>[k,v.slice()]))
 const parts=[],zones=[],zoneIds=new Map()
 for(const [i,c] of centers.entries()){
 const name='source/'+ym+'/01'+(i+1)
 for(const d of store.get(name,files[name])){
 const check=days.find(x=>x.date===d.date&&x.center===c),n=checked.get(d.date+c)
 if(n)assert(hash(d.blob)===n.sourceHash);if(!d.blob){assert(check.empty);continue}
 const hit=new Set(n?.hitIndexes),fleet=new Map(),pairs=new Set(),data=[],tot=[0,0,0],ev=proof.get(d.date)
 let nv=0
 const raw=JSON.parse(gunzipSync(Buffer.from(d.blob,'base64')))
 for(const [j,[id,route,v,count,p,q]] of raw.entries()){
 const a=i===0?ev?.get([id,v,count].join('/')):undefined
 const b=ref.get(id)??backup.get(id)?.[1]
 let t=hit.has(j)?2:a>=0?a:b??0
 if(t===2&&!hit.has(j))t=0
 const basis=hit.has(j)||a>=0&&t?1:t?2:0
 if(t===2)nv+=v
 const key=p+'|'+q
 if(!zoneIds.has(key)){zoneIds.set(key,zones.length);zones.push([short(p),q.replace(p+' ','')])}
 const z=zoneIds.get(key)
 if(!fleet.has(route))fleet.set(route,classify(route,c)[1]==='assigned'?fleet.size+1:0)
 const r=fleet.get(route)
 if(r){pairs.add(id*4096+r);tot[1]+=v}
 tot[0]+=v
 assert(t>=0&&id<65536&&r<4096&&t<4096&&z<65536&&v>=0&&v<=4294967295)
 data.push(id+z*65536,v,r+t*4096+basis*16777216)
 const k=d.date.slice(0,4)+' '+c
 if(!counts.has(k))counts.set(k,[0,0,0])
 counts.get(k)[basis]+=v
 }
 assert(tot[0]===check.amount&&tot[1]===check.assigned&&pairs.size===check.stops&&[...fleet.values()].filter(Boolean).length===check.vehicles&&(!n||nv===n.amount),d.date+c)
 parts.push([d.date,i,Buffer.from(new Uint32Array(data).buffer).toString('base64')])
 }}
 const block={zones,parts},id='areas-'+hash(JSON.stringify(block))
 if(!db.has(id))db.put(id,block)
 blocks.push([ym,id]);db.put(monthKey,{id,coverage:[...counts].map(([k,g])=>[k,g.map((x,i)=>x-(prev.get(k)?.[i]||0))]).filter(([,g])=>g.some(Boolean))})
 }
 assert(blocks.length&&days.length===new Set(days.map(x=>x.date)).size*3)
 db.put(pointer,{blocks,coverage:[...counts],end,version})
}
const {blocks,coverage}=db.read(pointer)
const scope=JSON.parse(s).rows,addr=new Map(scope.map(x=>[x.customerCode,x.addressHash]))
const pins=new Map()
for(const x of JSON.parse(m).pts)if(x.addressHash&&addr.get(x.customerCode)===x.addressHash&&x.coordinateStatus==='CONFIRMED'&&x.lat>32&&x.lat<39&&x.lng>124&&x.lng<132)pins.set(idOf(x.customerCode),[+x.lng,+x.lat])
const links=sealedFiles(join(lab,'position33'),view),verified=links.read('verified'),rep=links.read('display')
for(const [id,xy] of verified.pins)pins.set(id,xy)
if(verified.registry===rep.registry&&verified.revision===rep.revision)for(const [id,xy] of rep.pins)pins.set(id,[...xy,'대표'])
function monthIdentity(ym,proof){
 return 'month-index-'+hash(JSON.stringify([ym,hash(meta.salt),centers.map((_,i)=>files['source/'+ym+'/01'+(i+1)]),proof.filter(x=>x.date.startsWith(ym)).map(x=>[x.date,x.center,x.version]),hash(survey),hash(s),xl,names,'detail-4']))
}
if(mode==='catalog'){
 const overlays=sealedFiles(join(lab,'naver'),view),proof=source.map(r=>overlays.read(r))
 for(const [ym,id] of blocks){
 const k=monthIdentity(ym,proof)
 if(db.has(k))continue
 const a=centers.map(()=>[0,0,0])
 for(const [,i,b] of db.read(id).parts){
 const r=Buffer.from(b,'base64')
 for(let x=0;x<r.length;x+=12)a[i][r[x+11]]+=r.readUInt32LE(x+4)
 }
 db.put(k,{id,coverage:a.map((g,i)=>[ym.slice(0,4)+' '+centers[i],g])})
 }
 console.log('월별 색인',blocks.length);process.exit()
}
if(mode==='prepare'){console.log({first,end,blocks:blocks.length,pins:pins.size,brands:brands.length,coverage:coverage.slice(-3)});process.exit()}


const allDates=[...new Set(days.map(x=>x.date))].sort(),active=new Set(days.filter(x=>!x.empty).map(x=>x.date))
const types=['프랜차이즈','RS','네이버',names[0]],type=t=>t>2?types[0]:names[t]
const cache=new Map(),memo=new Map()
let reads=0
function block(id){
 if(!cache.has(id)){
  reads++
  if(cache.size>=4)cache.delete(cache.keys().next().value)
  const {zones,parts}=db.read(id)
  cache.set(id,parts.map(([date,i,b])=>{const u=Buffer.from(b,'base64');return [date,i,new Uint32Array(u.buffer,u.byteOffset,u.length/4),zones]}))
 }
 return cache.get(id)
}
const empty=()=>({a:0,b:0,v:0,s:0,h:0,f:0,ids:new Map(),r:new Set(),pairs:new Set(),days:new Set()})
function add(g,date,id,amt,r,basis){
 g.a+=amt;g.days.add(date)
 if(basis===1)g.h+=amt
 if(basis===2)g.f+=amt
 let value=g.ids.get(id)
 if(!value)g.ids.set(id,value=[0,date,false])
 value[0]+=amt;if(value[1]!==date)value[2]=true
 if(r){
 g.b+=amt
 if(!g.r.has(r)){g.v++;g.r.add(r)}
 const key=id*4096+r
 if(!g.pairs.has(key)){g.s++;g.pairs.add(key)}
 }
}
function scan(ym,code,c,t,p,q,lo,hi){
 const token='fold-'+hash(JSON.stringify([code,c,t,p,q,names,4]))
 const full=lo<=ym+'-01'&&hi>=allDates.findLast(x=>x.startsWith(ym))
 if(full&&db.has(token))return db.read(token)
 const map=new Map(),daily=[]
 for(const [date,i,data,zones] of block(code)){
 if(date<lo||date>hi||c&&centers[i]!==c)continue
 const touched=new Set()
 function node(label){
 let g=map.get(label)
 if(!g)map.set(label,g=empty())
 touched.add(g);return g
 }
 const top=node('*'),center=node('c'+centers[i]),day=empty()
 for(let j=0;j<data.length;j+=3){
 const id=data[j]&65535,[city,town]=zones[data[j]>>>16],amt=data[j+1],r=data[j+2]&4095,k=data[j+2]>>>12&4095,basis=data[j+2]>>>24
 if(p&&city!==p||q&&town!==q)continue
 const ch=type(k),brand=names[k]
 add(node('t'+ch),date,id,amt,r,basis)
 if(k>2)add(node('b'+brand),date,id,amt,r,basis)
 if(t&&t!==ch&&t!==brand)continue
 add(top,date,id,amt,r,basis);add(center,date,id,amt,r,basis);add(day,date,id,amt,r,basis)
 add(node('z'+(q?id:p?town:city)),date,id,amt,r,basis)
 }
 daily.push([date,day.a,day.b,day.v,day.s,day.ids.size,i])
 for(const g of touched){g.r.clear();g.pairs.clear()}
 }
 const result=[daily,[...map].map(([k,g])=>[k,g.a,g.b,g.v,g.s,g.h,g.f,[...g.days],[...g.ids].map(([id,[v,d,b]])=>[id,v,d,b])])]
 if(full&&!q)db.put(token,result)
 return result
}
function collect(lo,hi,c,t,p,q){
 const map=new Map(),daily={}
 for(const [ym,code] of blocks){
 if(ym<lo.slice(0,7)||ym>hi.slice(0,7))continue
 const [series,items]=scan(ym,code,c,t,p,q,lo,hi)
 for(const [d,a,b,v,s] of series){
 const row=daily[d]??=[0,0,0,0];row[0]+=a;row[1]+=b;row[2]+=v;row[3]+=s
 }
 for(const [k,a,b,v,s,h,f,dates,ids] of items){
 let g=map.get(k)
 if(!g)map.set(k,g=empty())
 g.a+=a;g.b+=b;g.v+=v;g.s+=s;g.h+=h;g.f+=f
 for(const d of dates)g.days.add(d)
 for(const [id,val,d,rep] of ids){
 const x=g.ids.get(id)
 if(!x)g.ids.set(id,[val,d,rep])
 else {x[0]+=val;x[2]||=rep||x[1]!==d}
 }
 }
 }
 return {map,daily}
}
function report({lo,hi,bl,bh,c='',t='',p='',q='',history=false}){
 assert([lo,hi].every(d=>allDates.includes(d))&&hi>=lo&&(!bl||allDates.includes(bl)&&allDates.includes(bh)&&bl<=bh))
 assert((!c||centers.includes(c))&&(!t||[...names,...types].includes(t))&&(!q||p))
 const key=JSON.stringify([lo,hi,bl,bh,c,t,p,q,history])
 if(memo.has(key))return memo.get(key)
 const now=collect(lo,hi,c,t,p,q),before=bl?collect(bl,bh,c,t,p,q):{map:new Map()}
 const older=prior(lo,c,t,p,q,now.map)
 const rows=[]
 const labels=new Set(['*',...types.map(x=>'t'+x),...brands.map(x=>'b'+x),...now.map.keys(),...before.map.keys()])
 for(const label of labels){
 const x=now.map.get(label)??empty(),y=before.map.get(label)??empty(),old=older.get(label)
 const row={label,a:x.a,b:x.b,v:x.v,s:x.s,h:x.h,f:x.f,days:x.days.size,y:y.a,yv:y.v,ys:y.s,yb:y.b,n:x.ids.size,m:y.ids.size,common:0,change:0,fresh:0,ret:0,repeat:0,max:0,checked:0,representative:0,prevDays:y.days.size,old:!!old?.ids.size}
 for(const [id,[amt,,rep]] of x.ids){
 if(rep)row.repeat++
 if(y.ids.has(id)){row.common++;row.change+=amt-y.ids.get(id)[0]}
 else if(old?.ids.has(id))row.ret++
 else row.fresh++
 if(pins.has(id))pins.get(id).length>2?row.representative++:row.checked++
 row.max=Math.max(row.max,amt)
 }
 if(q&&label.startsWith('z'))row.xy=pins.get(+label.slice(1))
 rows.push(row)
 }
 const sum=k=>rows.filter(x=>x.label[0]===k).reduce((s,x)=>s+x.a,0)
 assert(sum('b')===rows.find(x=>x.label==='t프랜차이즈').a&&sum('z')===rows[0].a&&sum('c')===rows[0].a)
 if(!t)assert(sum('t')===rows[0].a)
 const result={rows,daily:now.daily}
 if(q){
 const path='public/opsmap/assets/franchise-boundaries-v1/'
 const i=JSON.parse(fs.readFileSync(path+'national.json')).findIndex(x=>short(x[0])===p)
 if(i>=0)result.shape=JSON.parse(fs.readFileSync(path+'province-'+(i+1)+'.json')).find(r=>r[0].split(' ').slice(1).join('')===q.replaceAll(' ',''))?.[2]
 }
 if(memo.size>=6)memo.delete(memo.keys().next().value)
 if(!q)memo.set(key,result)
 return result
}

const priorIndex=new Map()
const pastId='history-'+hash(JSON.stringify(blocks))
if(!db.has(pastId)){
 const bundled=blocks.map(([ym,code])=>{
 const token='seen-'+code
 if(!db.has(token))makeHistory(code)
 return [token,gzipSync(JSON.stringify(db.read(token))).toString('base64')]
 })
 db.put(pastId,bundled)
}
const priorArchive=new Map(db.read(pastId))

function readPrior(key){
 if(!priorIndex.has(key)){
 const [zones,seen]=JSON.parse(gunzipSync(Buffer.from(priorArchive.get(key),'base64')))
 const buf=new Float64Array(seen.length)
 for(let i=0;i<seen.length;i++)buf[i]=seen[i][0]*32+seen[i][1]
 if(priorIndex.size>=60)priorIndex.delete(priorIndex.keys().next().value)
 priorIndex.set(key,[zones,buf])
 }
 return priorIndex.get(key)
}
function prior(lo,c,t,p,q,now){
 const map=new Map()
 const remember=(label,id)=>{
 if(!now.has(label))return
 if(!map.has(label))map.set(label,{ids:new Set()})
 map.get(label).ids.add(id)
 }
 for(const [ym,code] of blocks){
 if(ym>lo.slice(0,7))break
 const k='seen-'+code
 const [regions,seen]=readPrior(k)
 for(const pair of seen){const n=Math.floor(pair/32),d=pair%32
 if(ym===lo.slice(0,7)&&d>=+lo.slice(-2))continue
 const id=n&65535,z=(n>>>16),v=Math.floor(n/4294967296),i=v>>>12,b=v&4095
 const [city,town]=regions[z]
 if(c&&centers[i]!==c||p&&city!==p||q&&town!==q)continue
 const ch=type(b)
 remember('t'+ch,id);if(b>2)remember('b'+names[b],id)
 if(t&&ch!==t&&names[b]!==t)continue
 remember('*',id);remember('c'+centers[i],id);remember('z'+(q?id:p?town:city),id)
 }
 }
 return map
}

function makeHistory(code){const k='seen-'+code;
 const seen=new Map(),regions=[]
 for(const [date,i,data,zones] of block(code)){
 for(let j=0;j<data.length;j+=3){
 const id=data[j]&65535,z=data[j]>>>16,b=data[j+2]>>>12&4095
 const token=((i*4096+b)*65536+z)*65536+id
 if(!seen.has(token)){seen.set(token,+date.slice(-2));regions[z]=zones[z]}
 }}
 db.put(k,[regions,[...seen]])
}

import {chromium} from 'playwright'
const dest=join(out,'통합37');fs.mkdirSync(dest,{recursive:true})
const save=(name,data)=>fs.writeFileSync(join(dest,name),data)
const tpl='approved-html-'+binding
if(mode==='verify'&&!db.has(tpl))db.put(tpl,fs.readFileSync(args[0],'utf8'))
const html=db.read(tpl).replaceAll('\r','')
const navId='start-'+binding
if(!db.has(navId)){const evidence=sealedFiles(join(lab,'naver'),view);db.put(navId,source.map(r=>evidence.read(r).date).sort()[0])}
const navStart=db.read(navId)
if(mode==='audit'){
 const hist=new Map(),sums=new Map(),byTown=new Map(),byType=new Map()
 for(const [ym,code] of blocks){
 const {zones,parts}=db.read(code)
 for(const [d,c,data] of parts){
 const b=Buffer.from(data,'base64')
 for(let j=0;j<b.length;j+=12){
 const [p,q]=zones[b.readUInt16LE(j+2)],amt=b.readUInt32LE(j+4),t=b.readUInt32LE(j+8)>>>12&4095
 if(t===2&&(!hist.has(c)||hist.get(c)>d))hist.set(c,d)
 const k=p+' '+q
 byTown.set(k,(byTown.get(k)||0)+amt)
 byType.set(t,(byType.get(t)||0)+amt)
 }
 }
 }
 const all=report({lo:first,hi:end})
 for(const [k,v] of byTown){const p=k.split(' ')[0];sums.set(p,(sums.get(p)||0)+v)}
 for(const x of all.rows.filter(r=>r.label.startsWith('z')))assert(sums.get(x.label.slice(1))===x.a)
 const b=X.utils.book_new(),a=X.utils.aoa_to_sheet([['시도','시군구','누계 원'],...[...byTown].sort().map(([s,v])=>[s.split(' ')[0],s.slice(s.indexOf(' ')+1),v])])
 a['!cols']=[{wch:15},{wch:35},{wch:23}]
 X.utils.book_append_sheet(b,a,'시군구 누계')
 save('시군구.xlsx',X.write(b,{type:'buffer',bookType:'xlsx'}))
 console.log([...hist],sums.size,byTown.size,[...sums.values()].reduce((x,y)=>x+y),navStart)
 process.exit()
}
const calendar=Object.fromEntries(centers.map(c=>[c,days.filter(d=>d.center===c&&!d.empty).map(d=>d.date)]))
calendar.all=[...active]
const extract=(a,b)=>{const i=html.indexOf(a),j=html.indexOf(b,i);assert(i>=0&&j>i);return html.slice(i,j)}
const geo=JSON.parse(extract(', geo=', '\nconst $').slice(6)),shapes=JSON.parse(extract('const shapes=',',towns=').slice(13))
const src=fs.readFileSync('scripts/manager-detail-ui.js','utf8')
const template=html.slice(0,html.indexOf('<script>')).replace('<em>사내 검토용 시안</em>','<em id=status>사내 검토</em>')
const document=template+'<style>body{background:white}.range{margin:0 0 12px;gap:9px;flex-wrap:wrap}.range small{margin-left:auto}input,select{font:inherit;color:#123453;border:1px solid #cfdfeb;border-radius:6px;padding:6px;background:white}.strip{padding:9px;justify-content:space-between;flex-wrap:wrap;gap:4px;margin-top:12px}.strip button{flex:1;white-space:nowrap}.strip button:last-child{flex:.5}#regionBox td{padding:5px 8px}.paragraph{font-size:16px;border-bottom:1px solid #e4ebf3;padding-bottom:12px}details{margin:12px 0}summary{cursor:pointer}.map [data-name]{cursor:pointer}dialog{max-width:96vw;width:1340px}#content{overflow:auto}#content th,#content td{white-space:nowrap;padding:8px}.history td{font-size:14px}#app .strong{background:#143957;color:white}.metric{cursor:pointer}.metric .big{font-size:clamp(20px,1.7vw,32px)}.tabs button{padding:7px 10px} @media print{.range input{border:none}.strip button,#regionBox button{display:inline-block;padding:1px;border:none}.list{max-height:none!important;overflow:visible!important}.lower .panel table tbody tr{display:table-row!important}.lower{display:block}.panel{break-inside:auto}.panel:first-child{break-inside:avoid}tr{break-inside:avoid}}</style><script>const '+Object.entries({geo,shapes,first,end,types,brands,centers,calendar,navStart}).map(([k,v])=>k+'='+JSON.stringify(v)).join(',')+';\n'+extract('const pos=', '\n')+'\n'+extract('function drawCountry(', 'function exportRows(').split('\n}')[0]+'\n}\n'+extract('function drawDistrict(', '\n}').concat('\n}\n')+src+'</script></body></html>'
function book(opts){
 const a=report(opts),b=X.utils.book_new()
 function sheet(name,headers,rows){
 const s=X.utils.aoa_to_sheet([headers,...rows]);s['!autofilter']={ref:s['!ref']};s['!cols']=headers.map((x,i)=>({wch:i?Math.max(17,x.length*2+2):32}))
 for(const cell of Object.values(s))if(cell.t==='n')cell.z=Number.isInteger(cell.v)?'#,##0':'#,##0.00'
 X.utils.book_append_sheet(b,s,name)
 }
 sheet('조회 조건',['구분','조건'],Object.entries(opts).map(([k,v])=>[({lo:'시작',hi:'종료',bl:'비교 시작',bh:'비교 종료',p:'시도',q:'시군구',t:'유형',c:'센터'})[k],v||'전체 / 해당 없음']))
 for(const [prefix,name] of Object.entries({'*':'선택 실적',c:'센터',z:'권역 상세',t:'판매유형',b:'브랜드 전체'})){
 sheet(name,['구분','현재 원','이전 원','증감 원','증감률 %','개소','이전 개소','대상 원','호차','착지','착지 생산성','금액 생산성','착지당','당일 분류 원','참고 분류 원','기타 원','공통 개소','공통 증감','첫 관측','재개','미거래','반복','검증 위치','대표 위치'],a.rows.filter(r=>r.label[0]===prefix).map(r=>[r.label.slice(1)||'합계',r.label==='t네이버'&&opts.hi<navStart?'미확보':r.a,opts.bl?r.y:null,opts.bl?r.a-r.y:null,r.y?(r.a/r.y-1)*100:null,r.n,opts.bl?r.m:null,r.b,r.v,r.s,r.v?r.s/r.v:null,r.v?r.b/r.v:null,r.s?r.b/r.s:null,r.h,r.f,r.a-r.h-r.f,opts.bl?r.common:null,opts.bl?r.change:null,r.fresh,r.ret,opts.bl?r.m-r.common:null,r.repeat,r.checked,r.representative]))
 }
 if(!opts.t&&!opts.p)sheet('연도 전체 분류',['연도 센터','기타·미분류','당일 근거','참고 분류','분류 비율 %'],coverage.filter(([k])=>!opts.p&&!opts.t&&(!opts.c||k.endsWith(opts.c))&&k.slice(0,4)>=opts.lo.slice(0,4)&&k.slice(0,4)<=opts.hi.slice(0,4)).map(([k,[u,h,f]])=>[k,u,h,f,(h+f)*100/(h+f+u)]))
 if(!opts.t&&!opts.p)sheet('센터별 일계',['일자','센터','상태','배송금액','생산성 대상','미배정','기타 제외','호차','착지','착지 생산성','금액 생산성','착지당'],days.filter(d=>!opts.t&&!opts.p&&(!opts.c||d.center===opts.c)&&d.date>=opts.lo&&d.date<=opts.hi).map(d=>[d.date,d.center,d.empty?new Date(d.date).getUTCDay()?'무배차':'휴무':'실적',d.amount,d.assigned,d.pending,d.excluded,d.vehicles,d.stops,d.vehicles?d.stops/d.vehicles:null,d.vehicles?d.assigned/d.vehicles:null,d.stops?d.assigned/d.stops:null]))
 return X.write(b,{type:'buffer',bookType:'xlsx',compression:true})
}
const browser=await chromium.launch({channel:'chrome',headless:mode!=='open',args:['--start-maximized']})
const page=await browser.newPage({viewport:mode==='open'?null:{width:1920,height:1080}})
await page.route('**/*',r=>r.abort())
page.on('pageerror',e=>console.log('JS',e.message.slice(0,100),e.stack.split('\n')[1]))
await page.exposeFunction('query',o=>report(o))
await page.exposeFunction('trend',o=>collect(o.lo,o.hi,o.c,o.t,o.p,o.q).daily)
await page.exposeFunction('saveBook',o=>book(o).toString('base64'))
await page.setContent(document)
await page.waitForSelector('.metric',{timeout:8000}).catch(async()=>{console.log(await page.locator('#app').innerText().then(s=>s.slice(0,40)));process.exit(2)})
if(mode==='click'){
 await page.locator('.strip button').last().click()
 await page.locator('#content button').filter({hasText:'할맥'}).first().click()
 await page.waitForFunction(()=>t==='할맥'&&!$('app').inert)
 await page.locator('.strip button').filter({hasText:'네이버'}).click()
 await page.waitForFunction(()=>t==='네이버'&&!$('app').inert)
 for(const area of ['대전','대덕구']){
 await page.locator('#regionBox button').filter({hasText:area}).click()
 await page.waitForFunction(()=>!$('app').inert)
 }
 await page.locator('.map g[data-name]').first().click()
 assert((await page.locator('#title').textContent()).includes('사업장'))
 await page.keyboard.press('Escape');await page.locator('button:has-text("이전")').first().click()
 await page.waitForFunction(()=>!q&&!$('app').inert)
 console.log('브랜드 → 네이버 → 대전 → 대덕구 → 핀 → 이전 확인')
 await browser.close();process.exit()
}
if(mode==='smoke'){await page.click('.metric');await page.waitForSelector('.history');await page.keyboard.press('Escape')
 await page.evaluate('hi=first;t="네이버";period(0)')
 await page.waitForFunction(()=>document.getElementById('app').innerText.includes('분류 자료가 없습니다'))
 console.log('OK');await browser.close();process.exit()}
if(mode==='open'){await page.waitForEvent('close',{timeout:0});await browser.close();process.exit()}
const audit=[]
const run=async (name,js='')=>{
 const at=performance.now()
 if(js)await page.evaluate(js)
 await page.waitForFunction(()=>!document.querySelector('#app').inert&&document.querySelector('.metric')&& !document.getElementById('content').textContent.startsWith('기간별 실적 조회 중'),null,{timeout:45000})
 await page.waitForTimeout(120)
 const data=await page.evaluate(()=>[R.rows[0].a,R.rows[0].v,R.rows[0].s,document.documentElement.scrollWidth-innerWidth,document.querySelectorAll('.map [data-name]').length])
 audit.push([name,...data,Math.round(performance.now()-at),reads,Math.round(process.memoryUsage().rss/1048576)])
 console.log(audit.at(-1).join(' '))
 await page.screenshot({path:join(dest,name+'.png'),fullPage:!await page.locator('dialog').evaluate(x=>x.open)})
}
await run('통합')
assert((await page.locator('.brief').innerText()).includes('7호차'))
await page.pdf({path:join(dest,'주간보고.pdf'),format:'A4',landscape:true,printBackground:true,margin:{top:'9mm',left:'8mm',right:'8mm',bottom:'9mm'}})
const [dl]=await Promise.all([page.waitForEvent('download'),page.click('button:has-text("Excel")')]);await dl.saveAs(join(dest,'주간.xlsx'))
await run('종합분석','details()')
await run('브랜드','sales()')
await run('주간비교','historyView(1)')
await run('일간','period(0)')
await run('일간7일','historyView(0)')
await run('월간','period(2)')
await run('월별추이','historyView(2)')
await run('연간','period(3)')
await run('누계','period(4)')
const full=report({lo:first,hi:end})
save('누계검산.xlsx',book({lo:first,hi:end}))
const start=shiftEnd(8)
function shiftEnd(n){return new Date(Date.parse(end)-86400000*n).toISOString().slice(0,10)}
save('센터별검산.xlsx',book({lo:start,hi:end}))
const fixture=JSON.parse(extract('const data=', '\n, geo').slice(11))
for(const prev of [true,false]){
 const f=fixture[1],g=fixture[0],key=prev?'prev':'now'
 const d=f.s[prev?'prevStart':'start']
 const actual=report({lo:d,hi:d}).rows[0]
 console.log(d,['amount','assigned','vehicles','stops'].map((x,i)=>[actual.a,actual.b,actual.v,actual.s][i]-(f.v[key+'_'+x]-g.v[key+'_'+x])))
}
await page.setViewportSize({width:1366,height:768})
await run('통합1366','period(1)')
await run('RS','choose("RS")')
await run('할맥','choose("할맥")')
await run('네이버','choose("네이버")')
await run('대전','p="대전";load()')
await run('사업장','q="대덕구";load()')
await run('서울','p="서울";q=t="";load()')
await run('부산','p="부산";load()')
await run('영남','p="";c="영남";load()')
await run('호남','c="호남";load()')
await run('직접','c="오산";k=5;load()')
save('measure.json',JSON.stringify(audit))
await browser.close()
