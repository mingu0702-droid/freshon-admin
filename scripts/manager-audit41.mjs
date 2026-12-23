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
assert(db.has(surveyId))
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

import {createHmac} from 'node:crypto'
const stamp=x=>createHmac('sha256',view).update(String(x??'')).digest('hex').slice(0,32)
const dest=join(lab,'names39'),ev=sealedFiles(dest,view)


const folder=join(out,'통합41'),inputHash=args[0],safe=sealedFiles(join(lab,'m40'),view),{headers,chunks,n}=safe.read('index-'+inputHash)
const master=function*(){for(const k of chunks)yield*safe.read(k)}
const rows=[...master()]
import {inspectName,alerts,groupCodes,resolve40} from '../src/managerMaster40.mjs'
import {extra40,crossLabel} from '../src/managerMaster40.mjs'
brands.push(...extra40);names.push(...extra40)
const tab={},stats=new Map(),idx=new Map(),hq=new Map(),prefix=new Map(),groups=groupCodes(rows),addresses=new Map(),types=new Map(),deltas=new Map(),active=new Set(JSON.parse(s).rows.map(x=>idOf(x.customerCode)))
const book=(k,h,a)=>tab[k]=[h,...a]
function bump(root,k,id,v=0){
 let g=root.get(k);if(!g)root.set(k,g={ids:new Set(),n:0,v:0})
 g.ids.add(id);g.n++;g.v+=v;return g
}
function each(root){return [...root].map(([k,g])=>[...k.split('|'),g.ids.size,g.n,g.v])}
const known=new Set()
const group=(root,key)=>{if(!root.has(key))root.set(key,{n:0,closed:0,test:0,special:0,head:0,rs:0,team:0,tn:0,money:0,codes:0,centers:new Set(),brands:new Set(),channels:new Set(),titles:new Set(),hqs:new Map(),kinds:new Map(),dates:[],last:'',rsMoney:0,closedMoney:0});return root.get(key)}
const team=x=>x.includes('차별화상회')
const norm=x=>x.replace(/[^가-힣a-zA-Z0-9]/g,'').toLowerCase()
const common=new Map()
let duplicate=0,repeat=0
for(const [cd,list] of groups){
 const x=list[0],id=idOf(cd),[raw,kind,name,head,h,hn,use,cat0,center,operation,dept,state,until,since,big,mid,small,created,updated,routeOff,address]=x
 const conflict=new Set(list.map(r=>r.at(-1))).size>1
 if(conflict)duplicate++;else if(list.length>1)repeat++
 const p=/^[A-Z]+\d+$/.test(cd)?cd.match(/^[A-Z]+/)[0]+' + 숫자':/^\d+$/.test(cd)?'숫자':/^[A-Z0-9]+$/.test(cd)?'영숫자 혼합':'특수문자'
 const a=inspectName(name),extra=!a.tag&&!a.mixed&&crossLabel({name:a.clean,hq:hn,major:big,middle:mid,code:h}),t=a.tag||(extra?names.indexOf(extra):0),b=inspectName(big).tag,m=inspectName(mid).tag,ht=inspectName(hn).tag
 const closed=/폐업|폐점/.test(name)||state==='폐업점',off=state==='중단점'||use==='N'||operation==='N'||routeOff||/중단/.test(name)
 const alert=alerts(name,hn)
 const no=h||'미기재'
 const yy=[group(hq,no),group(prefix,p)]
 for(const g of yy){
 g.n++;if(closed)g.closed++;if(head==='Y')g.head++;if(alert.includes('시험'))g.test++;else if(alert)g.special++
 if(t===1)g.rs++;if(team(dept)){g.team++;if(t===1)g.tn++}
 if(hn)g.titles.add(hn)
 if(t>2)g.brands.add(t)
 g.channels.add(cats[cat(t)])
 g.hqs.set(no,(g.hqs.get(no)||0)+1)
 g.kinds.set(cat0,(g.kinds.get(cat0)||0)+1)
 if(created)g.dates.push(created)
 }
 if(address){if(!addresses.has(address))addresses.set(address,[]);addresses.get(address).push([!!id,closed])}
 if(!id)continue
 const other=[b,m,ht].filter(i=>i>2),contradiction=a.mixed||t>2&&other.some(z=>z!==t)
 const ref=registr.get(id)
 const short=norm(a.clean.replace(/^(?:\(주\)|S[-_])/i,'').split(/[ _([（]/)[0])
 if(!t&&short.length>=2&&short.length<=12&&!/\d/.test(short))bump(common,short,id)
 assert(!idx.has(id),'중복 별칭')
 idx.set(id,{id,cdHash:stamp(cd),use,operation,tn:team(dept),extra,prefix:p,name:stamp(name),a,t,ht,old:tag(name),b,m,alert,closed,off,routeOff,head:head==='Y',contradiction,conflict,created,h:no,yy,state,hub:ref!=null,priorT:ref?inspectName(ref).tag:0,matched:!!ref&&name===ref,had:!!ref,amount:0,count:0,assigned:0,dates:new Set(),channels:new Set(),tags:new Set(),reason:new Map(),site:new Set(),seen:new Set(),history:new Set(),addr:address,periods:new Set(),registered:!!name,mid:/택배/.test(mid)?'택배':/직배/.test(mid)?'직배':'기타',kind:cat0})
}

import {auditPeriods} from '../src/managerAudit41.mjs'
const rev=fs.readFileSync(join(out,'통합40','판본.txt'),'utf8').trim()
const conf=db.read(rev)
assert(rev==='release40-'+hash(JSON.stringify(conf))&&conf.source===inputHash)
const {facts,review,rank,reason}=auditPeriods({conf,db,xl,groups,idx,idOf,norm,bump,days,centers,basisNames,names,cats,cat})
const stamp41=conf.periods.filter(([k])=>k.length===7)
console.log('근거별',stamp41.length,Array.from({length:7},(_,i)=>stamp41.reduce((s,[k,a])=>s+a[i],0)))
const rate=(a,b)=>b?+(100*(a/b-1)).toFixed(3):null,div=(a,b)=>b?+(a/b).toFixed(3):null
const a=facts.get('누계|전체'),out1={},out2={},e=(k,g)=>[...k.split('|'),g.ids.size,g.n,g.v]
const write=(k,h,r)=>out1[k]=[h.split(' '),...r]
const audit=(k,h,r)=>out2[k]=[h.split(' '),...r]
const perf=[],category=[],sensitivity=[],more=[],summary=[]
for(const [k,x] of facts){
 const [p,c]=k.split('|'),row=[p,c,x.a,x.days.size,div(x.a,x.days.size),x.b,x.v,x.s,div(x.s,x.v),div(x.b,x.v),div(x.b,x.s),x.ids.size,[...x.ids.values()].filter(z=>z===1).length,x.t,x.f,x.u,x.z,x.te,x.sp]
 assert(x.t+x.f+x.u===x.a)
 perf.push(row)
  const pk=p==='금주'?'전주':p.replace(/^20\d\d/,s=>String(+s-1)),q=p==='2026'||p==='2026-12'||!p.startsWith('20')&&p!=='금주'?null:facts.get(pk+'|'+c)
 for(const [l,g] of new Map([...(q?.dim||[]),...x.dim])){
 const [type,name]=l.split('|'),r=x.dim.get(l),b=q?.dim.get(l)
 const v=r?.a||0,old=r?.o||0,dr=r?.d||0,py=b?.a||0,op=b?.o||0,dp=b?.d||0
 const status=!q?'단독':Math.sign(v-py)!==Math.sign(dr-dp)?'직접 기준과 상이':v!==dr||py!==dp?'참고 포함':'직접 대조'
 const rr=[p,c,type,name,v,r?.ids.size||0,type==='시도'?null:dr,q?pk:null,q?py:null,q?v-py:null,q?rate(v,py):null,type==='시도'?'지역 합계':status]
 if(type==='유형')category.push(rr);else more.push(rr)
 if(q&&type!=='시도'&&(!p.includes('-')||p==='금주')){
 const s=[p,c,type,name,op,old,rate(old,op),py,v,rate(v,py),v-old,py-op,(v-py)-(old-op),(old-op)*(v-py)<0?'증감 반전':Math.sign(old-op)!==Math.sign(v-py)?'변동 유무 변화':'동일',dp,dr,status]
 sensitivity.push(s)
  }
 }
}
const h='기간 센터 전체원 배송일 일평균원 생산성대상 투입호차 추정착지 호차당착지 호차당금액 착지당금액 고유사업장 반복사업장 직접원 참고원 미분류원 충돌포함분 시험검토 특수검토'
const hn='기간 센터 구분 대상 금액원 고객수 직접원 비교기간 비교원 증감원 증감률% 판정'
write('연간',h,perf.filter(r=>!r[0].includes('-')).sort());write('월간',h,perf.filter(r=>r[0].includes('-')).sort())
write('판매유형',hn,category.sort())
write('장기분석 기준','항목 기준',[
['마감','2023~2025년 전체. 2026년은 12월 22일까지 진행. 동기는 각 연도 12월 22일까지'],['전주·금주','12월 14~15일 및 21~22일. 마감3년은 2023~2025년'],['배송일','해당 센터 배송행 존재일. 전체는 날짜 합집합. 반복은 다른 날짜 2일 이상'],['직접','원천 표기 및 당일표 귀속. 과거 소속의 법적 확정 근거가 아님'],['참고','등록 및 타일자 자료. 고객 연결률과 별개. 공란은 비교 불가'],['생산성','대상 금액 및 호차별 고유 고객 착지 합계 기준. 차량 실물 대수와 구분'],['검토','시험·특수는 기존 분류와 중첩. 충돌은 미분류 내 포함. 제외 시나리오만 별도'],['민감도','동일 배송행 기준. 당기 및 전기 재분류 이동액 차이가 순증 영향. 확정 순위 사용 금지']])
const by=new Map()
for(const [k,g] of reason){
 const h=k.split('|').slice(0,2).join('|')
 if(!by.has(h))by.set(h,{ids:new Set(),v:0,n:0})
 const m=by.get(h);m.n+=g.n;m.v+=g.v;for(const id of g.ids)m.ids.add(id)
}
audit('원인 합산','범위 원인 고객수 행수 금액원',each(by))
const reasons=each(reason)
audit('잔여 세분','범위 원인 세부사유 고객수 배송행 금액원',reasons)
const re=each(review)
audit('26개소 이동','검토 가명 센터 통합40유형 귀속사유 고객수 행수 금액원',re.sort())
const internal=k=>re.filter(r=>r[4]===k).reduce((s,r)=>s+r.at(-1),0)
audit('금액 대조','범위 전행 기타해당사유 타귀속', [['시험',a.te,internal('시험 의심'),a.te-internal('시험 의심')],['특수',a.sp,internal('특수 거래 검토'),a.sp-internal('특수 거래 검토')],['공식 전체',a.a,null,null],['검토 전체',a.te+a.sp,null,null],['제외 가정',a.a-a.te-a.sp,null,null]])
for(const [k,list] of Map.groupBy([...rank],x=>x[0].split('|').slice(0,2).join('|'))){
 const denom=list.reduce((s,x)=>s+x[1].v,0)
 let cum=0
 for(const [j,[label,g]] of list.sort((a,b)=>b[1].v-a[1].v).slice(0,30).entries()){
 cum+=g.v
 const [scope,type,name]=label.split('|')
 summary.push([scope,type,j+1,name,g.ids.size,g.n,g.v,100*cum/denom,100*cum/a.u,g.first,g.last,[...g.centers].join('·'),g.closed||0,g.sheet||0,[...g.reasons].sort((a,b)=>b[1]-a[1])[0][0]])
 }
}
for(const scope of ['전기간','오산 마감3년'])audit(scope,'범위 구분 순위 그룹 고객수 배송행 금액원 범위누적% 전잔여누적% 최초 최종 센터 폐점표기원 당일표연결원 최대사유',summary.filter(x=>x[0]===scope))
audit('검토 순서','항목 검토내용',[['본사','같은 본사에 여러 브랜드가 있을 수 있습니다. 현재 본사만으로 과거 소속을 확정하지 않습니다.'],['명칭','정제 상호 첫 토큰 앞 5자 묶음. 명칭 유사성은 후보 탐색 전용입니다.'],['중복','구분별 독립 집계. 고객 수는 행 간 중복 가능. 현재 폐점 여부는 거래 당시와 별개입니다.'],['필요 판단','본사 단독 거래와 배차표 사전 미일치 중 일반 거래를 확인할 공식 구분값이 있는지 확인합니다.']])
for(const [f,b] of [['지표',out1],['검토',out2]])fs.writeFileSync(join(folder,f+'.json'),JSON.stringify(b))
fs.writeFileSync(join(folder,'조회판.json'),JSON.stringify({rev,annual:out1.연간.filter(x=>/^20\d\d$/.test(x[0]))}))
const wb=X.utils.book_new()
for(const [name,table] of [['브랜드 및 시도',[hn.split(' '),...more.sort()]],['39대40',['기간 센터 구분 대상 39전기 39당기 39증감% 40전기 40당기 40증감% 당기이동 전기이동 순증영향 방향 직접전기 직접당기 판정'.split(' '),...sensitivity.sort((a,b)=>Math.abs(b[12])-Math.abs(a[12]))]]]){
 const sh=X.utils.aoa_to_sheet(table);sh['!cols']=table[0].map(()=>({wch:21}));sh['!autofilter']={ref:sh['!ref']};X.utils.book_append_sheet(wb,sh,name)
}
X.writeFile(wb,join(folder,'브랜드_시도_민감도.xlsx'),{compression:true})
console.log('표',more.length,sensitivity.length,summary.slice(0,1))
