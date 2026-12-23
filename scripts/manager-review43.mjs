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
const [dir,lab,out,command,...args]=process.argv.slice(2)
const edit43=command.startsWith('43-'),audit41=edit43||command.startsWith('41-'),latest=audit41||command.startsWith('40-'),enhanced=latest||command.startsWith('39-'),mode=enhanced?command.slice(3):command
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

const dir38=join(out,'통합38');fs.mkdirSync(dir38,{recursive:true})
const old=db.read(pointer),basisNames=['미확보','배송 원천','당일 배차표','등록 참고','타일자 참고','공식 기타','충돌 보류']
const registr=new Map(JSON.parse(survey).survey.map(x=>[idOf(x[0]),x[1]]))
const cats=['프랜차이즈','RS','네이버','기타·미분류'],cat=t=>t>=3?0:t===0?3:t
const id38='final38-'+binding


if(mode==='evidence'){
 let total=0,scanned=0
 for(const f of args){
 const code='labels38-'+hash(fs.readFileSync(f))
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
 rows.push([date,id,+String(v).replaceAll(',',''),+count,tag(n),hash(String(n)),/^\s*(?:[([（]\s*RS\s*[)\]）]|RS(?=[ _-]))/i.test(String(n).normalize('NFKC'))?1:0,String(n).normalize('NFKC').replace(/^\s*\(주\)/,'').trim().split(/[ _()]/)[0].replace(/[^가-힣a-zA-Z]/g,'').slice(0,14)])
 }
 if(rows.length){db.put(code,rows);total+=rows.length;scanned++}
 }
 console.log({total,scanned});process.exit()
}

function sheet(book,name,rows){
 const s=X.utils.aoa_to_sheet(rows);s['!autofilter']={ref:s['!ref']};s['!cols']=rows[0].map((h,i)=>({wch:i?Math.max(17,h.length*2+1):30}))
 for(const x of Object.values(s))if(x.t==='n')x.z=Number.isInteger(x.v)?'#,##0':'#,##0.00'
 X.utils.book_append_sheet(book,s,name)
}
function stat(map,k,n,id){
 let x=map.get(k);if(!x)map.set(k,x={n:0,v:0,s:new Set()})
 x.n++;x.v+=n;x.s.add(id)
}
if(mode==='revise'){
 const refs=new Map([...registr].map(([id,name])=>[id,tag(name)]))
 for(const x of JSON.parse(s).rows)if(x.brand==='척척밥상'&&!refs.get(idOf(x.customerCode)))refs.set(idOf(x.customerCode),tag(x.brand))
 const back=new Map(),observed=new Map(),xlMaps=new Map(),prefix=new Map(),byName=new Map(),nameChanges=new Set(),unusual=new Set()
 const unique=(m,k,t)=>m.set(k,m.has(k)&&m.get(k)!==t?-1:t)
 for(const file of xl){
 const id='labels38-'+file.slice(3,-7)
 assert(db.has(id),'배차표 증빙 부족')
 for(const [d,no,v,c,t,h,rs,w] of db.read(id)){
 if(!xlMaps.has(d))xlMaps.set(d,new Map())
 const key=[no,v,c].join('/'),day=xlMaps.get(d)
 const e=day.get(key)??{n:0,t,rs};e.n++;if(t!==e.t)e.t=-1;e.rs=Math.max(e.rs,rs);day.set(key,e)
 if(!back.has(no)||d>back.get(no)[0])back.set(no,[d,t])
 if(t)unique(observed,no,t)
 if(!byName.has(no))byName.set(no,h)
 else if(byName.get(no)!==h)nameChanges.add(no)
 if(!t&&w.length>1)unique(prefix,no,w)
 if(!t&&rs)unusual.add(no)
 }}
 const oldBoth=new Set(),trace=[],sameDate=new Map(),oldLookup=new Map()
 for(const [,block] of old.blocks)for(const [,i,b] of db.read(block).parts){
 const a=Buffer.from(b,'base64')
 for(let j=0;j<a.length;j+=12){
 const id=a.readUInt16LE(j),t=cat(a.readUInt32LE(j+8)>>>12&4095)
 if(oldLookup.has(id)&&oldLookup.get(id)!==t)oldBoth.add(id)
 oldLookup.set(id,t)
 }}
 const detail=new Map(),month=new Map(),causes=new Map(),tops=new Map(),pat=new Map(),checks=new Map(),oldGroups=new Map(),nowGroups=new Map(),last=new Map(),log=[],routes=new Map()
 const blocks=[],rawSum=[0,0,0],comparison=new Map()
 const group=(m,id,t,d)=>{if(!m.has(id))m.set(id,new Map());const x=m.get(id);if(!x.has(t))x.set(t,[d,d,0]);const y=x.get(t);if(y[0]>d)y[0]=d;if(y[1]<d)y[1]=d;y[2]++}
 for(const [ym,code] of old.blocks){
 const {zones,parts}=db.read(code),next=[]
 const monthly=centers.map((_,i)=>{const k='source/'+ym+'/01'+(i+1);return new Map(store.get(k,files[k]).map(x=>[x.date,x]))})
 for(const [date,i,b] of parts){
 const d=monthly[i].get(date),raw=JSON.parse(gunzipSync(Buffer.from(d.blob,'base64')))
 const path='fresh38-'+hash(d.blob),added=db.has(path)?db.read(path):null
 if(added){assert(added.date===date&&added.center==='01'+(i+1));console.log(date,i,added.diff,added.tags.filter(t=>t<0).length)}
 const data=Buffer.from(b,'base64'),day=i===0?xlMaps.get(date):null,keys=new Map(),cars=new Map()
 if(day)for(const [id,,v,c] of raw){const k=[id,v,c].join('/');keys.set(k,(keys.get(k)||0)+1)}
 assert(raw.length*12===data.length)
 const time=ym+' '+centers[i]
 if(!month.has(time))month.set(time,Array(7).fill(0))
 for(const [j,[id,route,v,c]] of raw.entries()){
 const at=j*12,word=data.readUInt32LE(at+8),oldT=word>>>12&4095,r=word&4095
 assert(data.readUInt16LE(at)===id&&data.readUInt32LE(at+4)===v)
 rawSum[0]++;rawSum[1]+=v;if(r)rawSum[2]+=v
 const k=[id,v,c].join('/'),e=day?.get(k),ref=refs.get(id),other=observed.get(id),orig=back.get(id)?.[1]
 const note=x=>stat(checks,x,v,id)
 if(date>(last.get(id)||''))last.set(id,date)
 if(e?.n>1)note('배차표 복수행')
 if(keys.get(k)>1)note('배송행 복수행')
 if(e&&keys.get(k)>1)note('동일 키 복수 배송과 배차표 대조')
 if(e&&e.t<0)note('배차표 간 유형 불일치')
 if(ref===0&&orig>0&&orig!==2&&!e&&oldT===0)note('등록 0이 최근 타일자 분류를 가림')
 if(ref===0&&other>0&&other!==2&&!e&&oldT===0)note('등록 0 및 일관된 타일자 양수')
 if(e&&e.t>0&&ref&&ref!==e.t)note('당일과 등록 상이')
 if(nameChanges.has(id))note('상호 문자열 변동 관측')
 let t=0,basis=0
 if(oldT===2){t=2;basis=1;if(added)assert(added.tags[j]===2)}
 else if(added){
 const mark=added.tags[j]
 if(mark===-1||mark===2)basis=6
 else if(mark){t=mark;basis=1}
 else if(ref>0||other>0)note('원천 명칭 미동정·참고 제외')
 }
 else if(e){
 if(e.t<0||e.t===2||keys.get(k)>1&&keys.get(k)!==e.n){basis=6}
 else if(e.t>0||e.rs){t=e.t||1;basis=2}
 else if(ref>0&&ref!==2)note('당일 표기 미분류·등록 분류 보류')
 }else if(other===-1||ref>0&&other>0&&other!==ref){basis=6}
 else if(ref>0&&ref!==2){t=ref;basis=3}
 else if(other>0&&other!==2&&ref!==2){t=other;basis=4}
 if(oldT===0){
 const why=added&&basis===0?'당일 원천 미분류':basis===6?'충돌':t?'근거 보완':e?'당일 사전 미일치':refs.has(id)?'등록 표기 미일치':byName.has(id)?'타일자만 있고 분류 불가':'연결 명칭 없음'
 stat(causes,why,v,id);stat(tops,id,v,id)
 const w=prefix.get(id)||String(registr.get(id)||'').split(/[ _()]/)[0]
 if(typeof w==='string'&&w.length>=2&&!/\d/.test(w))stat(pat,w,v,id)
 if(unusual.has(id))note('기존 RS 변형 표기 후보')
 }
 if(oldBoth.has(id)){
 trace.push(['#'+id,date,centers[i],cats[cat(oldT)],cats[cat(t)],e?'당일':ref!=null?'등록':orig!=null?'타일자':'미연결',nameChanges.has(id)?'변동 관측':'미확인',v])
 const st=id+'-'+date;if(sameDate.has(st)&&sameDate.get(st)!==cat(oldT))note('기존 동일일 복수유형')
 sameDate.set(st,cat(oldT))
 }
 group(oldGroups,id,cat(oldT),date);group(nowGroups,id,cat(t),date)
 if(r)cars.set(r,(cars.get(r)||0)|(1<<cat(t)))
 stat(comparison,cats[cat(oldT)]+' → '+cats[cat(t)],v,id)
 month.get(time)[basis]+=v
 data.writeUInt32LE(r+t*4096+basis*16777216,at+8)
 }
 for(const mask of cars.values())routes.set(mask,(routes.get(mask)||0)+1)
 next.push([date,i,data.toString('base64')])
 }
 const updated={zones,parts:next},id='class38-'+hash(JSON.stringify(updated))
 if(!db.has(id))db.put(id,updated)
 blocks.push([ym,id])
 }
 const workbook=X.utils.book_new()
 const stats=m=>[...m].sort((a,b)=>b[1].v-a[1].v).map(([k,x])=>[String(k),x.n,x.v,x.s.size])
 const periods=new Map()
 for(const [time,g] of month){
 for(const k of [time,time.slice(0,4)+time.slice(7)]){
 if(!periods.has(k))periods.set(k,Array(7).fill(0))
 g.forEach((v,i)=>periods.get(k)[i]+=v)
 }}
 const total=a=>a.reduce((x,y)=>x+y,0)
 sheet(workbook,'분류율',['기간 센터',...basisNames,'전체 원','당일 근거 %','참고 포함 %'].map((_,i,a)=>i?null:a).slice(0,1).concat([...periods].sort().map(([k,g])=>[k,...g,total(g),total(g.slice(1,3))*100/total(g),total(g.slice(1,6))*100/total(g)])))
 for(const [name,map] of [['기존 기타 사유',causes],['별도 중첩 점검',checks],['유형 이동',comparison]])sheet(workbook,name,[['대상','행','원','고유 개소'],...stats(map)])
 sheet(workbook,'기타 상위',[['내부 별칭','행','원','마지막 배송','명칭 변동','등록 대조'],...stats(tops).slice(0,200).map(([id,n,v])=>['#'+id,n,v,last.get(+id),nameChanges.has(+id)?'관측':'미확인',refs.has(+id)?'보유':'미연결'])])
 sheet(workbook,'미분류 반복 표기',[['표기 후보','행','원','고유 개소'],...stats(pat).filter(x=>x[3]>=5)])
 for(const [label,m] of [['기존 교집합',oldGroups],['수정 교집합',nowGroups]]){
 const overlap=[...m].filter(([,a])=>a.size>1)
 sheet(workbook,label,[['내부 별칭','유형','처음','마지막','행'],...overlap.flatMap(([id,a])=>[...a].map(([t,x])=>['#'+id,cats[t],...x]))])
 console.log(label,overlap.length,overlap.reduce((s,[,g])=>s+g.size-1,0),overlap.slice(0,12).map(([,g])=>[...g.keys()].join('')))
 }
 sheet(workbook,'기존 교집합 일별',[['별칭','일자','센터','기존','수정','기존 근거','상호','금액'],...trace]);sheet(workbook,'호차 혼재',[['참여 유형','누적 호차'],...[...routes].map(([mask,n])=>[cats.filter((_,i)=>mask>>i&1).join(' · '),n])])
 console.log(rawSum,stats(causes),stats(checks),stats(comparison),[...routes].reduce((s,[k,n])=>s+((k&(k-1))?n:0),0))
 assert(rawSum[1]===days.reduce((s,d)=>s+d.amount,0)&&rawSum[2]===days.reduce((s,d)=>s+d.assigned,0))
 X.writeFile(workbook,join(dir38,'분류조사.xlsx'))
 const id='version38-'+hash(JSON.stringify(blocks))
 db.put(id,{blocks,periods:[...periods]});db.put(id38,id);console.log(id);process.exit()
}

import {compareBasis,schema39} from '../src/managerVerify39.mjs'
const classRev=enhanced?fs.readFileSync(join(out,latest?'통합40':'통합39','판본.txt'),'utf8').trim():db.read(id38)
if(enhanced)assert(classRev===(latest?'release40-':'release39-')+hash(JSON.stringify(db.read(classRev))))
const {blocks,periods:classTimes}=db.read(classRev)
const conf=latest?db.read(classRev):null
if(latest){
 brands.push(...conf.extra40);names.push(...conf.extra40)
 assert(conf.prev===fs.readFileSync(join(out,'통합39','판본.txt'),'utf8').trim())
 basisNames[1]='원천 표기';basisNames[2]='당일 귀속';basisNames[3]='등록 참고'
}
if(enhanced&&!latest){
 const original=new Map(db.read(db.read(id38)).blocks)
 assert(original.size===blocks.length)
 for(const [month,code] of blocks)if(original.get(month)!==code){
 const change=sealedFiles(join(lab,'names39'),view).read(code)
 assert(change.ref===original.get(month)&&change.patch.length>0,'원천 판본 불일치')
 }
}
const coverage=classTimes.filter(([k])=>k.length===7).map(([k,g])=>[k,[g[0]+g[6],g[1]+g[2],g[3]+g[4]]])

const scope=JSON.parse(s).rows,addr=new Map(scope.map(x=>[x.customerCode,x.addressHash]))
const pins=new Map()
for(const x of JSON.parse(m).pts)if(x.addressHash&&addr.get(x.customerCode)===x.addressHash&&x.coordinateStatus==='CONFIRMED'&&x.lat>32&&x.lat<39&&x.lng>124&&x.lng<132)pins.set(idOf(x.customerCode),[+x.lng,+x.lat])
const links=sealedFiles(join(lab,'position33'),view),verified=links.read('verified'),rep=links.read('display')
for(const [id,xy] of verified.pins)pins.set(id,xy)
if(verified.registry===rep.registry&&verified.revision===rep.revision)for(const [id,xy] of rep.pins)pins.set(id,[...xy,'대표'])


const allDates=[...new Set(days.map(x=>x.date))].sort(),active=new Set(days.filter(x=>!x.empty).map(x=>x.date))
const types=['프랜차이즈','RS','네이버',names[0]],type=t=>t>2?types[0]:names[t]
const cache=new Map(),memo=new Map()
let reads=0
function block(id){
 if(!cache.has(id)){
  reads++
  if(cache.size>=4)cache.delete(cache.keys().next().value)
  const {zones,parts,reasonsByDay}=db.read(id)
  cache.set(id,parts.map(([date,i,b],pos)=>{const u=Buffer.from(b,'base64');return [date,i,new Uint32Array(u.buffer,u.byteOffset,u.length/4),zones,latest?Buffer.from(reasonsByDay[pos],'base64'):null]}))
 }
 return cache.get(id)
}
let strict=false
const empty=()=>({proof:Array(7).fill(0),a:0,b:0,v:0,s:0,h:0,f:0,ids:new Map(),r:new Set(),pairs:new Set(),days:new Set()})
function add(g,date,id,amt,r,basis){
 g.a+=amt;g.days.add(date)
 g.proof[basis]+=amt
 if(basis===1||basis===2)g.h+=amt
 if(basis===3||basis===4)g.f+=amt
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
 const token='fold-'+hash(JSON.stringify([code,c,t,p,q,names,strict,38]))
 const full=lo<=ym+'-01'&&hi>=allDates.findLast(x=>x.startsWith(ym))
 if(full&&db.has(token))return db.read(token)
 const map=new Map(),daily=[]
 for(const [date,i,data,zones,why] of block(code)){
 if(date<lo||date>hi||c&&centers[i]!==c)continue
 const touched=new Set()
 function node(label){
 let g=map.get(label)
 if(!g)map.set(label,g=empty())
 touched.add(g);return g
 }
 const top=node('*'),center=node('c'+centers[i]),day=empty()
 for(let j=0;j<data.length;j+=3){
 const id=data[j]&65535,[city,town]=zones[data[j]>>>16],amt=data[j+1],r=data[j+2]&4095,basis=data[j+2]>>>24,k=strict&&(basis===3||basis===4)?0:data[j+2]>>>12&4095
 if(p&&city!==p||q&&town!==q)continue
 const ch=type(k),brand=names[k]
 if(latest&&!k)add(node('m'+(why[j/3]||7)),date,id,amt,r,basis)
 add(node('t'+ch),date,id,amt,r,basis)
 if(k>2)add(node('b'+brand),date,id,amt,r,basis)
 if(t&&t!==ch&&t!==brand)continue
 if(!p)add(node('d'+city+'|'+town),date,id,amt,r,basis)
 add(top,date,id,amt,r,basis);add(center,date,id,amt,r,basis);add(day,date,id,amt,r,basis)
 add(node('z'+(q?id:p?town:city)),date,id,amt,r,basis)
 }
 daily.push([date,day.a,day.b,day.v,day.s,day.ids.size,i])
 for(const g of touched){g.r.clear();g.pairs.clear()}
 }
 const result=[daily,[...map].map(([k,g])=>[k,g.a,g.b,g.v,g.s,g.h,g.f,g.proof,[...g.days],[...g.ids].map(([id,[v,d,b]])=>[id,v,d,b])])]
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
 for(const [k,a,b,v,s,h,f,proof,dates,ids] of items){
 let g=map.get(k)
 if(!g)map.set(k,g=empty())
 proof.forEach((x,i)=>g.proof[i]+=x);g.a+=a;g.b+=b;g.v+=v;g.s+=s;g.h+=h;g.f+=f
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
function report({lo,hi,bl,bh,c='',t='',p='',q='',history=false,confirmed=false}){
 strict=confirmed
 assert([lo,hi].every(d=>allDates.includes(d))&&hi>=lo&&(!bl||allDates.includes(bl)&&allDates.includes(bh)&&bl<=bh))
 assert((!c||centers.includes(c))&&(!t||[...names,...types].includes(t))&&(!q||p))
 const key=JSON.stringify([lo,hi,bl,bh,c,t,p,q,history,strict])
 if(memo.has(key))return memo.get(key)
 const now=collect(lo,hi,c,t,p,q),before=bl?collect(bl,bh,c,t,p,q):{map:new Map()}
 const older=prior(lo,c,t,p,q,now.map)
 const rows=[]
 const labels=new Set(['*',...types.map(x=>'t'+x),...brands.map(x=>'b'+x),...now.map.keys(),...before.map.keys()])
 for(const label of labels){
 const x=now.map.get(label)??empty(),y=before.map.get(label)??empty(),old=older.get(label)
 const ranking=[...x.ids].sort((a,b)=>b[1][0]-a[1][0]),largest=ranking[0]?.[0]
 const row={label,proof:x.proof,prevProof:y.proof,rest:x.a-(ranking[0]?.[1][0]||0),restBefore:y.a-(y.ids.get(largest)?.[0]||0),top5:ranking.slice(0,5).reduce((a,r)=>a+r[1][0],0),top10:ranking.slice(0,10).reduce((a,r)=>a+r[1][0],0),a:x.a,b:x.b,v:x.v,s:x.s,h:x.h,f:x.f,days:x.days.size,y:y.a,yv:y.v,ys:y.s,yb:y.b,n:x.ids.size,m:y.ids.size,common:0,change:0,fresh:0,ret:0,repeat:0,max:0,checked:0,representative:0,prevDays:y.days.size,old:!!old?.ids.size}
 for(const [id,[amt,,rep]] of x.ids){
 if(rep){row.repeat++;if(enhanced)row.repeatAmount=(row.repeatAmount||0)+amt}
 if(y.ids.has(id)){row.common++;row.change+=amt-y.ids.get(id)[0]}
 else if(old?.ids.has(id))row.ret++
 else row.fresh++
 if(pins.has(id))pins.get(id).length>2?row.representative++:row.checked++
 row.max=Math.max(row.max,amt)
 }
 if(q&&label.startsWith('z'))row.xy=pins.get(+label.slice(1))
 if(enhanced&&bl&&(label.startsWith('b')||label==='tRS')) Object.assign(row,compareBasis(row))
 rows.push(row)
 }
 const sum=k=>rows.filter(x=>x.label[0]===k).reduce((s,x)=>s+x.a,0)
 assert(sum('b')===rows.find(x=>x.label==='t프랜차이즈').a&&sum('z')===rows[0].a&&sum('c')===rows[0].a)
 if(!t)assert(sum('t')===rows[0].a)
 if(enhanced&&bl&&brands.includes(t)){
 const current=rows.find(x=>x.label==='b'+t)
 if(confirmed&&strict){
 const both=report({lo,hi,bl,bh,c,t,p,q,confirmed:false}).rows.find(x=>x.label==='b'+t)
 if(both?.hold)Object.assign(current,{hold:true,dh:both.dh,d:both.d})
 strict=true
 }
 if(current?.hold)Object.assign(rows[0],{hold:true,dh:current.dh,d:current.d})
 }
 if(enhanced&&confirmed&&bl&&!brands.includes(t)){
 const both=new Map(report({lo,hi,bl,bh,c,t,p,q}).rows.filter(r=>r.hold).map(r=>[r.label,r]))
 for(const row of rows)if(both.has(row.label)){const {d,dh}=both.get(row.label);Object.assign(row,{hold:true,d,dh})}
 strict=true
 }
 if(latest){
 for(const row of rows)if(row.label[0]==='b'&&conf.suspect.includes(names.indexOf(row.label.slice(1))))row.caution=true
 }
 const result={rows,daily:now.daily}
 if(latest)result.reasons=conf.reasons.map((reason,i)=>{
 const match=rows.find(x=>x.label==='m'+(i+1));return [reason,match?.n??null,match?.a??null]
 })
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
 const token='seen38-'+code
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
 const k='seen38-'+code
 const [regions,seen]=readPrior(k)
 for(const pair of seen){const n=Math.floor(pair/32),d=pair%32
 if(ym===lo.slice(0,7)&&d>=+lo.slice(-2))continue
 const id=n&65535,z=(n>>>16),v=Math.floor(n/4294967296),i=v>>>12,b=strict&&(v&2048)?0:v&2047
 const [city,town]=regions[z]
 if(c&&centers[i]!==c||p&&city!==p||q&&town!==q)continue
 const ch=type(b)
 remember('t'+ch,id);if(b>2)remember('b'+names[b],id)
 if(t&&ch!==t&&names[b]!==t)continue
 remember('d'+city+'|'+town,id);remember('*',id);remember('c'+centers[i],id);remember('z'+(q?id:p?town:city),id)
 }
 }
 return map
}

function makeHistory(code){const k='seen38-'+code;
 const seen=new Map(),regions=[]
 for(const [date,i,data,zones] of block(code)){
 for(let j=0;j<data.length;j+=3){
 const id=data[j]&65535,z=data[j]>>>16,b=data[j+2]>>>12&4095
 const tag=b+(data[j+2]>>>24===3||data[j+2]>>>24===4?2048:0)
 const token=((i*4096+tag)*65536+z)*65536+id
 if(!seen.has(token)){seen.set(token,+date.slice(-2));regions[z]=zones[z]}
 }}
 db.put(k,[regions,[...seen]])
}


const iso=x=>new Date(x).toISOString().slice(0,10),shift=(d,n)=>iso(Date.parse(d)+86400000*n)
const wk=shift(end,-((new Date(end).getUTCDay()+6)%7)),mo=end.slice(0,7)+'-01',yr=end.slice(0,4)+'-01-01'
function offset(d,n){
 const a=new Date(d.slice(0,7)+'-01')
 a.setUTCMonth(a.getUTCMonth()+n)
 const start=iso(a);a.setUTCMonth(a.getUTCMonth()+1)
 return shift(start,Math.min(+d.slice(-2),+shift(iso(a),-1).slice(-2))-1)
}
const ranges={day:[end,shift(end,-7),shift(end,-7)],week:[wk,shift(wk,-7),shift(end,-7)],month:[mo,offset(mo,-1),offset(end,-1)],year:[yr,offset(yr,-12),offset(end,-12)],cumulative:[first,'','']}
const opts=(k,c='')=>({lo:ranges[k][0],hi:end,bl:ranges[k][1],bh:ranges[k][2],c})
function getReport(o){
 const key='view-'+hash(JSON.stringify([classRev,o,'r38b']))
 if(!db.has(key))db.put(key,report(o))
 return db.read(key)
}
if(mode==='views'){
 for(const c of ['',...centers])for(const kind of Object.keys(ranges)){
 const a=getReport(opts(kind,c)),x=a.rows[0],ts=a.rows.slice(1,5)
 assert(ts.reduce((s,r)=>s+r.b,0)===x.b)
 if(!c)console.log(kind,x.a,x.proof,ts.map(r=>[r.label,r.a,r.n,r.y,r.v]),a.rows.filter(r=>r.label.startsWith('b')&&r.n).length)
 }
 process.exit()
}

const navStart=db.read('start-'+binding)

import {verify38,topics} from '../src/managerVerify38.mjs'
const schema=latest?'long-v9-integrated':enhanced?schema39:'long-v7-integrated'
const root38=join(lab,latest?'release40':enhanced?'release39':'.',schema)
const dict={
 a:['배송금액','원'],y:['비교 배송금액','원'],delta:['배송금액 증감','원',1],rate:['증감률','%',1],net:['순증 기여율','%'],n:['거래','개소'],m:['비교 거래','개소'],dn:['거래 증감','개소',1],b:['생산성 대상','원'],v:['참여 호차','호차'],s:['추정 착지','착'],sv:['착지 생산성','착/호차'],bv:['배송금액 생산성','원/호차'],bs:['착지당','원/착'],mean:['사업장당','원/개소'],dv:['호차 증감','호차',1],ds:['착지 증감','착',1],dsv:['착지 생산성 증감','착/호차',1],dbv:['금액 생산성 증감','원/호차',1],common:['공통','개소'],change:['공통 증감','원',1],fresh:['처음 관측','개소'],ret:['재거래','개소'],lost:['당기 미거래','개소'],repeat:['반복 배송','개소'],direct:['원천 및 당일 대조','원'],ref:['참고','원'],rest:['당기 최대 고객 제외 약액','백만원'],restBefore:['동일 고객 제외 비교 약액','백만원'],top:['최대 집중도 근사','%'],top5:['상위 5 집중도 근사','%'],top10:['상위 10 집중도 근사','%'],pending:['미배정','원'],excluded:['기타 생산성 제외','원'],days:['실적일','일'],yearAgo:['전년 동기','원'],yoy:['전년 동기 증감','원',1]
}
if(enhanced)Object.assign(dict,{
 previousDirect:['이전 직접','원'],previousRef:['이전 참고','원'],unknown:['미확인·충돌 제외','원'],previousUnknown:['이전 미확인·충돌 제외','원'],conflict:['분류 충돌','원'],previousConflict:['이전 분류 충돌','원'],dd:['직접 증감','원',1],dr:['참고 증감','원',1],du:['미확인 증감','원',1],dc:['충돌 증감','원',1],repeatAmount:['반복 배송처 기간금액','원']})
const columns=Object.keys(dict)
const ratio38=(a,b)=>b?a/b:null
const activeCount=r=>!!(r.n||r.m)
const protected38=r=>r.n>0&&r.n<5||r.m>0&&r.m<5
function safeGroup(list){
 const xs=list.filter(activeCount),ok=xs.filter(r=>!protected38(r))
 if(xs.length-ok.length===1&&ok.length)ok.splice(ok.indexOf(ok.slice().sort((a,b)=>a.n+a.m-b.n-b.m)[0]),1)
 return ok
}
function calendar38(lo,hi,c){
 const totals={a:0,b:0,s:0,v:0,pending:0,excluded:0},map=new Map()
 for(const d of days)if(d.date>=lo&&d.date<=hi&&(!c||c===d.center)){
 for(const [f,k] of Object.entries({a:'amount',b:'assigned',v:'vehicles',s:'stops',pending:'pending',excluded:'excluded'}))totals[f]+=d[k]
 map.set(d.date,(map.get(d.date)||0)+Number(!d.empty))
 }
 const coverage={실적일:0,일요무배차:0,평일무배차:0,일요실적:0,미수집:0}
 for(let date=lo;date<=hi;date=shift(date,1)){
 const sun=!new Date(date).getUTCDay()
 if(!map.has(date))coverage.미수집++
 else if(map.get(date)){coverage.실적일++;if(sun)coverage.일요실적++}
 else if(sun)coverage.일요무배차++
 else coverage.평일무배차++
 }
 return {...totals,days:coverage.실적일,coverage}
}
function build38(kind,generatedAt){
 const {lo,hi,bl,bh}=opts(kind),rows=[],hidden={},cals={},policy={}
 const add=(label,r,cmp=false,net=null,focus=false)=>{
 const x={a:r.a,b:r.b,v:r.v,s:r.s,n:r.n,sv:ratio38(r.s,r.v),bv:ratio38(r.b,r.v),bs:ratio38(r.b,r.s),mean:ratio38(r.a,r.n),days:r.days,pending:r.pending,excluded:r.excluded,repeat:r.repeat,yearAgo:r.yearAgo}
 if(Number.isFinite(r.yearAgo))x.yoy=r.a-r.yearAgo
 if(r.proof){x.direct=r.h;x.ref=r.f}
 if(cmp)Object.assign(x,{y:r.y,delta:r.a-r.y,rate:ratio38(100*(r.a-r.y),r.y),net:ratio38((r.a-r.y)*100,net),m:r.m,dn:r.n-r.m,dv:r.v-r.yv,ds:r.s-r.ys,dsv:r.v&&r.yv?x.sv-r.ys/r.yv:null,dbv:r.v&&r.yv?x.bv-r.yb/r.yv:null,common:r.common,change:r.common>=5?r.change:null,fresh:r.fresh,ret:r.ret,lost:r.m-r.common})
 if(enhanced&&r.proof){
 const [u,,,f,g,,h]=r.proof,[pu,pa,pb,pf,pg,,ph]=r.prevProof
 const hold=!!r.hold||!!r.caution
 policy[rows.length]={hold,comparison:hold?'판단 보류':!cmp?'비교 없음':r.f||pf||pg?'참고 포함':'동일 기준',basis:r.f?'참고 포함':u||h?'미확인 포함':'직접',previousBasis:!cmp?'비교 없음':pf||pg?'참고 포함':pu||ph?'미확인 포함':'직접',protected:false}
 Object.assign(x,{unknown:u,conflict:h,repeatAmount:r.repeat>=5?r.repeatAmount:null})
 if(cmp)Object.assign(x,{previousDirect:pa+pb,previousRef:pf+pg,previousUnknown:pu,previousConflict:ph,dd:r.h-pa-pb,dr:f+g-pf-pg,du:u-pu,dc:h-ph})
 if(label.includes(' / ')&&(r.n<10||cmp&&r.m<10)){
 for(const k of ['direct','ref','conflict','unknown','previousDirect','previousRef','previousUnknown','previousConflict','dd','dr','du','dc'])x[k]=null
 policy[rows.length].hiddenBreakdown=true
 }
 if(hold)for(const k of ['delta','net','rate','dd','dr','du','dc','change'])x[k]=null
 }
 if(focus&&r.n>=20&&r.a>0){
 x.rest=Math.round(r.rest/1e6);if(cmp&&r.m>=20)x.restBefore=Math.round(r.restBefore/1e6)
 for(const k of ['top','top5','top10'])x[k]=Math.round(100*(k==='top'?r.max:r[k])/r.a)
 }
 rows.push([label,...columns.map(k=>Number.isFinite(x[k])?Number(x[k].toFixed(5)):null)])
 }
 for(const c of ['',...centers]){
 const title=c||'전체',a=getReport(opts(kind,c)),top=a.rows[0],total=calendar38(lo,hi,c)
 const previous=offset(lo,-12)>=first?calendar38(offset(lo,-12),offset(hi,-12),c):null
 assert(total.a===top.a&&total.b===top.b&&total.v===top.v&&total.s===top.s&&!total.coverage.미수집)
 cals[title]=total.coverage
 if(enhanced){
 const dates=(start,stop)=>{const s=calendar38(start,stop,c);return {start,stop,...s.coverage,amountKRW:s.a,wonPerActiveDay:s.days?Math.round(s.a/s.days):null}}
 cals[title]={current:dates(lo,hi),previous:bl?dates(bl,bh):null,yearDate:previous?dates(offset(lo,-12),offset(hi,-12)):null,yearWeekday:shift(lo,-364)>=first?dates(shift(lo,-364),shift(hi,-364)):null}
 }
 add(title,{...top,pending:total.pending,excluded:total.excluded,yearAgo:previous?.a},!!bl,null,true)
 for(const prefix of ['t','b','z','d']){
 const list=a.rows.filter(x=>x.label.startsWith(prefix)&&activeCount(x))
 const groups=Map.groupBy(list,x=>prefix==='d'?x.label.split('|')[0]:prefix)
 let count=0
 for(const g of groups.values())for(const x of safeGroup(g)){
 const name=x.label.slice(1)
 if(prefix==='d'&&(!name.includes('|')||!a.rows.some(r=>r.label==='z'+name.split('|')[0]&&!protected38(r))))continue
 add(title+' / '+({t:'판매유형',b:'브랜드',z:'시도',d:'시군구'})[prefix]+' / '+name.replace('|',' '),x,!!bl&&!(name==='네이버'&&bl<navStart),top.a-top.y,prefix==='t'&&!c)
 count++
 }
 hidden[title+prefix]=list.length-count
 }
 }
 const groups={day:[7,1],weekday:[4,7],week:[8,7],month:[12,1]}
 for(const [group,[n,step]] of Object.entries(groups))for(let j=n-1;j>=0;j--){
 const d=group==='month'?offset(mo,-j):shift(group==='week'?wk:end,-j*step)
 const to=group==='week'?shift(hi,-j*7):group==='month'?offset(hi,-j):d
 const t=calendar38(d,to,'')
 if(t.days)add(group+' '+d+'~'+to,t)
 else rows.push([group+' '+d+' 무배차',...columns.map(()=>null)])
 }
 const ranking=rows.filter(x=>x[0].startsWith('전체 / 브랜드')&&x[3]!==null).sort((a,b)=>b[3]-a[3])
 const refs=xs=>xs.map(x=>'r'+rows.indexOf(x)+'.delta')
 return {schema,kind,...(enhanced?{policy,centers}:{}),scope:'전체·참고 포함',window:{lo,hi,bl:bl||null,bh:bh||null},ready:true,generatedAt,sourceDigest:hash(version),classification:classRev,columns,dictionary:dict,rows,hidden,coverage:cals,ranking:{증가:refs(ranking.filter(x=>x[3]>0).slice(0,5)),감소:refs(ranking.filter(x=>x[3]<0).reverse().slice(0,5))}}
}

function repeat38(naver=false){
 const ids=new Map()
 for(const [,code] of blocks)for(const [date,i,data] of block(code)){
 for(let j=0;j<data.length;j+=3){
 if(naver&&((data[j+2]>>>12)&4095)!==2)continue
 const id=data[j]&65535
 let g=ids.get(id);if(!g)ids.set(id,g=[date,null])
 if(g[0]>date)g.unshift(date)
 if(date>g[0]&&(!g[1]||date<g[1]))g[1]=date
 }}
 return [7,14,30].map(n=>{
 const list=[...ids.values()].filter(x=>shift(x[0],n)<=end)
 return {days:n,denominator:list.length,...(enhanced?{insufficient:ids.size-list.length}:{}),returned:list.filter(([d,d2])=>d2&&d2<=shift(d,n)).length}
 })
}
if(audit41)assert(['open','deliver','focus'].includes(mode))
if(mode==='packet'){
 const generatedAt=new Date().toISOString(),manifest={schema,generatedAt,inputs:[],production:false}
 const filesOut=(path,b)=>{fs.mkdirSync(join(root38,path,'..'),{recursive:true});fs.writeFileSync(join(root38,path),b,{flag:'wx'})}
 const follow=enhanced?{전체:repeat38(),네이버:repeat38(true)}:repeat38()
 for(const kind of Object.keys(ranges)){
 const a=build38(kind,generatedAt)
 if(latest)a.guidance='현재 등록 참고는 과거 확정이 아님. 원장 총액에 검토 후보 포함. 보류 브랜드 순위 및 해설 금지. 구조화 지표만 인용.'
 if(enhanced){
 a.recurrenceSinceFirst={through:end,naverObservation:navStart,cohorts:follow}
 a.holds=Object.values(a.policy).filter(x=>x.hold).length
 a.protection='소수 집단 및 일부 근거 세부금액 보호. 빈 값은 0이 아님'
 }
 if(!enhanced&&kind==='cumulative')a.recurrence=follow
 const bytes=JSON.stringify(a),sha=hash(bytes)
 const path='input/'+kind+'/'+sha.slice(0,16)+'.json',inbox='inbox/'+kind+'/'+sha+'.json'
 assert(!/S\d{6}|주소|연락처|@|https?:/.test(bytes))
 const doc={schema,kind,scope:a.scope,window:a.window,sourceDigest:a.sourceDigest,classification:a.classification,inputSha:sha,writtenAt:generatedAt,sections:topics.map((topic,i)=>({topic,facts:['r0.'+['a','n','v','s','b','days','mean','sv','top','bv'][i]],review:''}))}
 if(!enhanced)assert(verify38(bytes,doc,sha).length===10)
 if(!enhanced)for(const bad of [{kind:'invalid'},{inputSha:'bad'},{sections:doc.sections.map((x,i)=>i?x:{...x,facts:['r0.a 감소']})}]){
 let rejected=false;try{verify38(bytes,{...doc,...bad},sha)}catch{rejected=true}assert(rejected)
 }
 filesOut(path,bytes);filesOut('inbox/'+kind+'/.gitkeep','')
 manifest.inputs.push({kind,path,inbox,sha,bytes:Buffer.byteLength(bytes),rows:a.rows.length,window:a.window,sourceDigest:a.sourceDigest,classification:a.classification,ready:true})
 console.log(kind,a.rows.length,Buffer.byteLength(bytes))
 }
 filesOut('manifest.json',JSON.stringify(manifest,null,2))
 process.exit()
}

import {chromium} from 'playwright'
const dest=join(out,audit41?'통합41':latest?'통합40':enhanced?'통합39':'통합38');fs.mkdirSync(dest,{recursive:true})
const save=(name,data)=>fs.writeFileSync(join(dest,name),data)
const tpl='approved-html-'+binding
if(mode==='verify'&&!db.has(tpl))db.put(tpl,fs.readFileSync(args[0],'utf8'))
const html=db.read(tpl).replaceAll('\r','')
function lookup(o){
 const data=baseLookup(o)
 if(!edit43||!o.lo.endsWith('-01-01')||!o.bl||!o.bl.endsWith('-01-01')||o.hi.slice(5)!==o.bh.slice(5)||+o.hi.slice(0,4)!==+o.bh.slice(0,4)+1||!['12-22','12-31'].includes(o.hi.slice(5)))return data
 const held=blocked43[o.hi.slice(0,4)+(o.hi.endsWith('12-22')?' 동기':'')]||[]
 return {...data,rows:data.rows.map((r,i)=>held.includes(i?r.label.startsWith('b')?r.label.slice(1):'':o.t)?{...r,hold:true}:r)}
}
function baseLookup(o){
 const k=Object.keys(ranges).find(k=>{const x=opts(k);return x.lo===o.lo&&x.hi===o.hi&&x.bl===o.bl&&x.bh===o.bh})
 if(!k||o.confirmed||o.t||o.p||o.q||o.c&&!centers.includes(o.c))return report(o)
 const data=getReport(opts(k,o.c||''))
 if(!enhanced&&!o.c)try{
 const item=JSON.parse(fs.readFileSync(join(root38,'manifest.json'))).inputs.find(x=>x.kind===k)
 const path=join(root38,'inbox',k,item.sha+'.json'),packet=fs.readFileSync(join(root38,'input',k,item.sha.slice(0,16)+'.json'))
 assert(JSON.parse(packet).classification===classRev)
 if(fs.existsSync(path))data.ai=verify38(packet,JSON.parse(fs.readFileSync(path)),item.sha)
 }catch{}
 return data
}
const calendar=Object.fromEntries(centers.map(c=>[c,days.filter(d=>d.center===c&&!d.empty).map(d=>d.date)]))
calendar.all=[...active]
const extract=(a,b)=>{const i=html.indexOf(a),j=html.indexOf(b,i);assert(i>=0&&j>i);return html.slice(i,j)}
const geo=JSON.parse(extract(', geo=', '\nconst $').slice(6)),shapes=JSON.parse(extract('const shapes=',',towns=').slice(13))
let src=fs.readFileSync('scripts/manager-review38-ui.js','utf8')
let blocked43={}
if(edit43){
 const index43=JSON.parse(fs.readFileSync(join(out,'통합43','목록.json')))
 const block= index43.tabs['브랜드 양방향']
 const history43=sealedFiles(join(lab,'m40'),view).read(block)
 assert(block==='block43-'+hash(JSON.stringify(history43)))
 const hold43=history43.slice(1).filter(r=>r[2]*r[3]<0)
 blocked43=Object.fromEntries([...Map.groupBy(hold43,r=>r[0])].map(([k,v])=>[k,v.map(r=>r[1])]))
 src=src.replace("btn('3개년 마감 · 네이버 재배송','review41()')","btn('3개년 경영분석','overview43()')+btn('분류 검토','overview43(&quot;본사 영향순&quot;)')")
 .replace("j?shift(week,6-7*j):hi","mode===2?shift(hi,-7*j):j?shift(week,6-7*j):hi")
 .replace("j?shift(month(mon,1-j),-1):hi","mode===3?month(hi,-j):j?shift(month(mon,1-j),-1):hi")
 .replace("get('t').map(r=>label","get('t').sort((a,b)=>types.indexOf(label(a))-types.indexOf(label(b))).map(r=>label")
 .replace('휴무 예정 · 예외 배송','예외 배송')
 .replace('상세 분석 ↗','종합분석 ↗')
 .replace("const headline=label(r)","const headline=(label(r)==='기타·미분류'?'기타·분류 확인 필요':label(r))")
 .replaceAll('검산자료 해설','실적 해설 · 뚜비 승인 전')
 .replace("function flip(){","function flip(){if($('dlg').open&&/^(관리자 분류|3개년 경영)/.test($('title').textContent)){exact=!exact;overview43(tab43,true);return}")
 .replace("btn(label(r),'choose(R.rows","btn(label(r)==='기타·미분류'?'기타·분류 확인 필요':label(r),'choose(R.rows")
 .replace("function draw(){","function draw(){queueMicrotask(()=>{for(const o of document.querySelectorAll('#app option'))if(o.textContent==='기타·미분류'){o.value=o.textContent;o.textContent='기타·분류 확인 필요'}});")
 + '\n'+fs.readFileSync('scripts/manager-review43-ui.js','utf8')
}
const template=html.slice(0,html.indexOf('<script>')).replace('<em>사내 검토용 시안</em>','<em id=status>사내 검토</em>')
if(mode==='traffic'){
 const refs=Object.fromEntries(Object.keys(ranges).map(k=>[k,'view-'+hash(JSON.stringify([classRev,opts(k),'r38b']))]))
 fs.writeFileSync(join(lab,'views38.json'),JSON.stringify(refs))
 process.exit()
}
const document=template+'<style>body{background:white}.strip button small b{display:inline!important;font-size:12px}.strip .strong small b{color:white!important}.strip button small{display:inline-block;margin-top:3px}.range{margin:0 0 12px;gap:9px;flex-wrap:wrap}.range small{margin-left:auto}input,select{font:inherit;color:#123453;border:1px solid #cfdfeb;border-radius:6px;padding:6px;background:white}.strip{padding:9px;justify-content:space-between;flex-wrap:wrap;gap:4px;margin-top:12px}.strip button{flex:1;white-space:nowrap}.strip button:last-child{flex:.5}#regionBox td{padding:5px 8px}.paragraph{font-size:16px;border-bottom:1px solid #e4ebf3;padding-bottom:12px}details{margin:12px 0}summary{cursor:pointer}.map [data-name]{cursor:pointer}dialog{max-width:96vw;width:1340px}#content{overflow:auto}#content th,#content td{white-space:nowrap;padding:8px}.history td{font-size:14px}#app .strong{background:#143957;color:white}.metric{cursor:pointer}.metric .big{font-size:clamp(20px,1.7vw,32px)}.tabs button{padding:7px 10px} @media print{.range input{border:none}.strip button,#regionBox button{display:inline-block;padding:1px;border:none}.list{max-height:none!important;overflow:visible!important}.lower .panel table tbody tr{display:table-row!important}.lower{display:block}.panel{break-inside:auto}.panel:first-child{break-inside:avoid}tr{break-inside:avoid}}</style><script>const '+Object.entries({geo,shapes,basisNames,first,end,types,brands,centers,calendar,navStart,audit41}).map(([k,v])=>k+'='+JSON.stringify(v)).join(',')+';\n'+extract('const pos=', '\n')+'\n'+extract('function drawCountry(', 'function exportRows(').split('\n}')[0]+'\n}\n'+extract('function drawDistrict(', '\n}').concat('\n}\n')+src+'</script></body></html>'
function book(opts){
 const a=lookup(opts),b=X.utils.book_new()
 function sheet(name,headers,rows){
 const s=X.utils.aoa_to_sheet([headers,...rows]);s['!autofilter']={ref:s['!ref']};s['!cols']=headers.map((x,i)=>({wch:i?Math.max(17,x.length*2+2):32}))
 for(const cell of Object.values(s))if(cell.t==='n')cell.z=Number.isInteger(cell.v)?'#,##0':'#,##0.00'
 X.utils.book_append_sheet(b,s,name)
 }
 sheet('조회 조건',['구분','조건'],Object.entries(opts).map(([k,v])=>[({confirmed:'당일만',lo:'시작',hi:'종료',bl:'비교 시작',bh:'비교 종료',p:'시도',q:'시군구',t:'유형',c:'센터'})[k],v||'전체 / 해당 없음']))
 for(const [prefix,name] of Object.entries({'*':'선택 실적',c:'센터',z:'권역 상세',t:'판매유형',b:'브랜드 전체'})){
 sheet(name,['구분','현재 원','이전 원','증감 원','증감률 %','개소','이전 개소','대상 원','호차','착지','착지 생산성','금액 생산성','착지당','당일 분류 원','참고 분류 원','기타 원','공통 개소','공통 증감','첫 관측','재개','미거래','반복','검증 위치','대표 위치'],a.rows.filter(r=>r.label[0]===prefix).map(r=>[r.label.slice(1)||'합계',r.label==='t네이버'&&opts.hi<navStart?'미확보':r.a,opts.bl?r.y:null,r.hold||a.rows[0].hold?'판단 보류':opts.bl?r.a-r.y:null,!a.rows[0].hold&&!r.hold&&r.y?(r.a/r.y-1)*100:null,r.n,opts.bl?r.m:null,r.b,r.v,r.s,r.v?r.s/r.v:null,r.v?r.b/r.v:null,r.s?r.b/r.s:null,r.h,r.f,r.a-r.h-r.f,opts.bl?r.common:null,opts.bl?r.change:null,r.fresh,r.ret,opts.bl?r.m-r.common:null,r.repeat,r.checked,r.representative]))
 }
 sheet('근거',['대상',...basisNames],a.rows.filter(r=>r.label[0]!=='d').map(r=>[r.label,...r.proof]));if(!opts.t&&!opts.p)sheet('연도 전체 분류',['연도 센터','기타·미분류','당일 근거','참고 분류','분류 비율 %'],coverage.filter(([k])=>!opts.p&&!opts.t&&(!opts.c||k.endsWith(opts.c))&&k.slice(0,4)>=opts.lo.slice(0,4)&&k.slice(0,4)<=opts.hi.slice(0,4)).map(([k,[u,h,f]])=>[k,u,h,f,(h+f)*100/(h+f+u)]))
 if(!opts.t&&!opts.p)sheet('센터별 일계',['일자','센터','상태','배송금액','생산성 대상','미배정','기타 제외','호차','착지','착지 생산성','금액 생산성','착지당'],days.filter(d=>!opts.t&&!opts.p&&(!opts.c||d.center===opts.c)&&d.date>=opts.lo&&d.date<=opts.hi).map(d=>[d.date,d.center,d.empty?new Date(d.date).getUTCDay()?'무배차':'휴무':'실적',d.amount,d.assigned,d.pending,d.excluded,d.vehicles,d.stops,d.vehicles?d.stops/d.vehicles:null,d.vehicles?d.assigned/d.vehicles:null,d.stops?d.assigned/d.stops:null]))
 if(latest)sheet('기타 사유',['구분','고유 고객','배송금액'],a.reasons)
 if(enhanced)sheet('판단 보류',['브랜드','참고 포함 차액','직접 차액','사유'],a.rows.filter(x=>x.hold&&x.label.startsWith('b')).map(x=>[x.label.slice(1),x.d,x.dh,'분류 근거에 따라 방향이 다름']))
 return X.write(b,{type:'buffer',bookType:'xlsx',compression:true})
}
const browser=await chromium.launch({channel:'chrome',headless:mode!=='open'||process.env.OPS_REVIEW43_SMOKE==='1',args:['--start-maximized']})
const page=await browser.newPage({viewport:mode==='open'&&process.env.OPS_REVIEW43_SMOKE!=='1'?null:{width:1920,height:1080}})
await page.route('**/*',r=>r.abort())
page.on('pageerror',e=>console.log('JS',e.message.slice(0,100),e.stack.split('\n')[1]))
await page.exposeFunction('query',o=>{const a=lookup(o);return {...a,rows:a.rows.filter(r=>r.label[0]!=='d')}})
if(audit41){
 const manifest=JSON.parse(fs.readFileSync(join(root38,'manifest.json')))
 const pin=manifest.inputs.find(x=>x.kind==='week'),raw=fs.readFileSync(join(root38,pin.path))
 assert(hash(raw)===pin.sha&&pin.classification===classRev)
 const snapshot=JSON.parse(fs.readFileSync(join(dest,'조회판.json')))
 assert(snapshot.rev===classRev&&snapshot.annual.length===16)
 await page.exposeFunction('overview41',()=>({
  annual:snapshot.annual,
  cohorts:JSON.parse(raw).recurrenceSinceFirst
 }))
 await page.exposeFunction('residual41',({lo,hi,c,t,p,q,confirmed},index)=>{
 assert(Number.isInteger(index)&&conf.reasons[index]&&t===types[3])
 report({lo,hi,c,t,p,q,confirmed})
 strict=confirmed
 const ids=collect(lo,hi,c,t,p,q).map.get('m'+(index+1))?.ids
 return [...ids||[]].map(([id,[amount]])=>['검토 '+id,amount]).sort((a,b)=>b[1]-a[1])
 })
}
await page.exposeFunction('annual',o=>{
 const list=[]
 for(let i=+o.lo.slice(0,4);i<=+o.hi.slice(0,4);i++){
 const x=report({...o,lo:o.lo>i+'-01-01'?o.lo:i+'-01-01',hi:o.hi<i+'-12-31'?o.hi:i+'-12-31',bl:'',bh:''})
 list.push({...x.rows[0],label:'y'+i})
 }
 return list
})
await page.exposeFunction('trend',o=>{strict=o.confirmed;return collect(o.lo,o.hi,o.c,o.t,o.p,o.q).daily})
await page.exposeFunction('saveBook',o=>book(o).toString('base64'))
import {gzipSync as gzipSync43} from 'node:zlib'
if(edit43){
 const manifest=JSON.parse(fs.readFileSync(join(out,'통합43','목록.json')))
 assert(manifest.rev===classRev)
 const store43=sealedFiles(join(lab,'m40'),view)
 await page.exposeFunction('read43',name=>{
 assert(typeof name==='string'&&Object.hasOwn(manifest.tabs,name))
 const key=manifest.tabs[name];assert(/^block43-[a-f0-9]{64}$/.test(key))
 const data=store43.read(key);assert(key==='block43-'+hash(JSON.stringify(data)))
 return data
 })
}
await page.setContent(document)
await page.waitForSelector('.metric',{timeout:8000}).catch(async()=>{console.log(await page.locator('#app').innerText().then(s=>s.slice(0,40)));process.exit(2)})
if(process.env.OPS_REVIEW43_SMOKE==='1'&&mode==='open'){
 const times=[]
 for(let i=0;i<7;i++){
 const x=await page.evaluate(async()=>{const a=performance.now();await Promise.all([query(scope()),query(scope()),query(scope()),saveBook(scope())]);return performance.now()-a})
 times.push(Math.round(x))
 }
 if(edit43){
 await page.getByRole('button',{name:'3개년 경영분석',exact:true}).click()
 await page.waitForSelector('#body43')
 await page.evaluate("overview43('후보 확인')")
 assert(await page.locator('#body43 tbody tr').count()===2)
 await page.evaluate('$("dlg").close()')
 await page.getByRole('button',{name:'분류 검토',exact:true}).click()
 await page.waitForSelector('#body43')
 assert(await page.locator('#body43 tbody tr').count()===29)
 }
 console.log('측정',times.sort((a,b)=>a-b),process.resourceUsage().maxRSS/1024)
 await browser.close();process.exit()
}
if(mode==='focus'&&process.env.CHECK43==='1'){
 const dir=join(out,'통합43'),stats={bytes:Buffer.byteLength(document),gz:gzipSync43(document).length},baseline=process.memoryUsage().rss
 const cmd=async expr=>{await page.evaluate(expr);await page.waitForFunction(()=>!document.querySelector('#app').inert)}
 const snap43=async name=>{if(edit43)await page.screenshot({path:join(dir,name+'.png')})}
 for(const width of [1366,1920]){
 await page.setViewportSize({width,height:width===1366?768:1080})
 await cmd('c=t=p=q="";period(1)')
 await snap43(width+'-주간')
 const sample=await page.evaluate(async()=>{const start=performance.now(),arr=await Promise.all([query(scope()),query(scope()),query(scope()),saveBook(scope())]);return [performance.now()-start,JSON.stringify(arr[0]),arr[3].length,document.body.scrollWidth]})
 stats[width]=[sample[0],gzipSync43(sample[1]).length,sample[2],sample[3]]
 stats['peak'+width]=process.resourceUsage().maxRSS/1024
 if(!edit43&&width===1920){await page.pdf({format:'A4',landscape:true,printBackground:true})}
 if(width===1920){
 const [file]=await Promise.all([page.waitForEvent('download'),page.click('button:has-text("Excel")')]);await file.saveAs(join(dir,'주간.xlsx'))
 await page.pdf({path:join(dir,'주간보고.pdf'),format:'A4',landscape:true,printBackground:true})
 }
 for(const [k,e] of Object.entries({'일간':'period(0);','주간추이':'period(1);','월간':'period(2);','센터':'c="오산";period(1)','프랜차이즈':'c="";period(1)','RS':'choose("RS")','네이버':'choose("네이버")','서울':'t="";p="서울";load()','대전':'p="대전";load()','분석':'p="";period(1)','경영':'overview43()','검토':'overview43("본사 영향순")'})){
 if(!edit43&&['경영','검토'].includes(k))continue
 await cmd('$("dlg").close();'+e)
 if(['일간','주간추이','월간'].includes(k))await cmd('historyView(1)')
 if(k==='프랜차이즈')await cmd('sales()')
 if(k==='분석')await cmd('details()')
 await snap43(width+'-'+k)
 if(edit43&&k==='검토'){
 await cmd("overview43('후보 확인')");console.log('표본',await page.locator('#body43 tbody tr').count())
 await cmd("overview43('브랜드 양방향')")
 }
 if(['서울','대전'].includes(k)){
 await page.locator('#regionBox tbody button').first().click();await page.waitForFunction('!!q&&!document.querySelector("#app").inert')
 await snap43(width+'-'+k+'사업장')
 await page.locator('#regionBox tbody button').first().click();assert(await page.evaluate('$("dlg").open&&$("title").textContent.startsWith("사업장")'))
 console.log(k,'사업장 확인');await cmd('q="";p="";load()')
 }
 }
 }
 stats.rss=[baseline,process.memoryUsage().rss,process.resourceUsage().maxRSS*1024].map(n=>Math.round(n/10485.76)/100)
 console.log('metrics',stats);fs.writeFileSync(join(dir,edit43?'후.json':'전.json'),JSON.stringify(stats))
 await browser.close();process.exit()
}
if(enhanced&&mode==='focus'){
 const ask=async expr=>{await page.evaluate(expr);await page.waitForFunction(()=>!document.querySelector('#app').inert)}
 const held=await page.evaluate('R.rows.filter(x=>x.hold).map(x=>x.label.slice(1))')
 assert(held.length)
 for(const label of held){
 await ask('choose('+JSON.stringify(label)+')')
 assert(await page.evaluate('!!R.rows[0].hold&&!compare'))
 }
 await ask('t="";confirmed=true;load()')
 assert(await page.evaluate('R.rows.filter(x=>x.hold).length')===held.length)
 await ask('confirmed=false;p="서울";load()')
 await ask('go(R.rows.findIndex(r=>r.label[0]==="z"&&r.checked))')
 assert(await page.evaluate('!!q&&R.rows.some(x=>x.xy)'))
 await page.screenshot({path:join(dest,'사업장.png'),fullPage:true})
 console.log('권역, 고정핀, 보류 통과',held.length)
 await browser.close();process.exit()
}
if(enhanced&&mode==='deliver'){
 const snap=async(name)=>page.screenshot({path:join(dest,name+'.png'),fullPage:true})
 await snap('통합')
 if(audit41){
 await page.evaluate('review41()')
 await snap('마감과재배송')
 await page.evaluate('$("dlg").close()')
 }
 const [file]=await Promise.all([page.waitForEvent('download'),page.click('button:has-text("Excel")')])
 await file.saveAs(join(dest,'주간.xlsx'))
 await page.pdf({path:join(dest,'주간보고.pdf'),format:'A4',landscape:true,printBackground:true})
 await page.evaluate('sales()')
 console.log('판단 보류',await page.evaluate('R.rows.filter(x=>x.hold).length'))
 await snap('브랜드')
 if(latest){
 await page.evaluate('$("dlg").close();choose(types[3])')
 await page.waitForFunction(()=>document.querySelector('#dlg').open)
 await snap('기타')
 if(audit41){
 await page.evaluate('group41(R.reasons.findIndex(x=>x[1]>0))')
 await snap('원인상세')
 }
 await page.evaluate('$("dlg").close();t="";period(4)')
 await page.waitForFunction(()=>!document.querySelector('#app').inert)
 assert(await page.evaluate('R.rows[0].a')===sumAll())
 await snap('누계')
 await page.evaluate('period(1)')
 await page.waitForFunction(()=>!document.querySelector('#app').inert)
 }
 function sumAll(){return days.reduce((s,x)=>s+x.amount,0)}
 await page.evaluate('$("dlg").close();p="서울";load()')
 await page.waitForFunction(()=>!document.querySelector('#app').inert)
 await snap('서울')
 await browser.close();process.exit()
}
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
const paired=performance.now();const [download]=await Promise.all([page.waitForEvent('download'),page.click('button:has-text("Excel")'),page.pdf({path:join(dest,'주간보고.pdf'),format:'A4',landscape:true,printBackground:true,margin:{top:'9mm',left:'8mm',right:'8mm',bottom:'9mm'}})])
await download.saveAs(join(dest,'주간.xlsx'));console.log('동시 출력 ms',performance.now()-paired)
await run('근거','proof()')
await run('당일기준','confirmed=true;load()')
await page.evaluate('confirmed=false;load()')
await page.waitForFunction(()=>!$('app').inert)
await run('종합분석','details()')
await run('브랜드','sales()')
await run('주간비교','historyView(1)')
await run('일간','period(0)')
await run('일간7일','historyView(0)')
await run('월간','period(2)')
await run('월별추이','historyView(2)')
await run('연간','period(3)')
await run('누계','period(4)')
const full=lookup(opts('cumulative'))
save('누계검산.xlsx',book(opts('cumulative')))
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
