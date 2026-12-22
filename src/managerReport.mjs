import {historyWindow} from './managerHistory.mjs'
import {period} from '../public/opsmap/sales/engine.mjs'
import {dailyDelivery,productivity} from '../public/opsmap/sales/productivity.mjs'
import {scope} from './salesAccess.mjs'
import {publish,verify as validate} from './salesPublication.mjs'
import {digest} from './salesPacket.mjs'
const dims=['province','district','town','code']
const attrs=['center','channel','brand','type','mode']
const sum=a=>a.reduce((x,y)=>x+y,0)
const next=(d,n=1)=>new Date(Date.parse(d)+86400000*n).toISOString().slice(0,10)
const check=x=>{if(!x)throw Error('REPORT_SCOPE')}
const name=(r,k)=>r[k]||'미분류'
const diff=(a,b)=>a==null||b==null?null:a-b
function buckets(rows,key){
 const out=new Map()
 for(const r of rows){
  const id=name(r,key)
  if(!out.has(id))out.set(id,[])
  out.get(id).push(r)
 }
 return out
}
function metrics(rows){
 const days=dailyDelivery(rows),routes=days.flatMap(x=>x.routes),p=productivity(routes)
 const amount=sum(days.map(x=>x.total)),assigned=p.amount??0
 const pending=sum(rows.filter(r=>!String(r.vehicle||'').trim()||r.vehicle==='미배정').map(r=>r.amount))
 check(Number.isSafeInteger(amount)&&assigned+pending<=amount)
 return {...p,vehicles:p.vehicles??0,stops:p.stops??0,amount,assigned,pending,excluded:amount-assigned-pending,stores:new Set(rows.map(r=>r.code)).size}
}
export function buildReport({data,totals},q){
 const {kind,end,path=[],filters={},action='summary',page=0}=q
 check(Array.isArray(path)&&path.length<=3&&path.every(x=>typeof x==='string')&&Number.isSafeInteger(page)&&page>=0)
 check(Object.keys(filters).every(k=>attrs.includes(k)&&typeof filters[k]==='string'))
 const win=historyWindow(q,period)
 const days=new Map(totals.map(t=>[t.date,t]))
 check(days.size===totals.length&&days.has(end))
 if(kind==='day'&&q.previousBusiness&&!q.start){
  let d=next(end,-1)
  while(days.get(d)?.closed===true)d=next(d,-1)
  win.prevStart=win.prevEnd=d
 }
 function cover(lo,hi){
  const missing=[],closed=[],open=[]
  for(let d=lo;d<=hi;d=next(d))(!days.has(d)?missing:days.get(d).closed?closed:open).push(d)
  return {missing,closed,open}
 }
 const checks=buckets(data.filter(x=>!x.cancelled),'date')
 for(const [date,items] of checks){
  const t=days.get(date)
  check(t&&!t.closed&&(t.rows==null||t.rows===items.length)&&(t.sum==null||t.sum===sum(items.map(x=>x.amount)))&&(t.n==null||t.n===sum(items.map(x=>x.deliveries))))
 }
 for(const t of totals)check(checks.has(t.date)||(!t.sum&&!t.rows&&!t.n&&(t.closed===true||t.sum===0)))
 const current=cover(win.start,end),before=cover(win.prevStart,win.prevEnd)
 const ok=!win.noComparison&&!current.missing.length&&!before.missing.length
 const rows=data.filter(r=>r.date<=end&&!r.cancelled&&(!filters.center||r.center===filters.center))
 const fields=Object.fromEntries(attrs.map(k=>[k,[...new Set(rows.map(r=>name(r,k)))].sort()]))
 const filtered=rows.filter(r=>Object.keys(filters).every(k=>name(r,k)===filters[k]))
 const within=(r,n)=>path.slice(0,n).every((x,i)=>name(r,dims[i])===x)
 const base=filtered.filter(r=>within(r,path.length))
 const now=base.filter(r=>r.date>=win.start),old=base.filter(r=>r.date>=win.prevStart&&r.date<=win.prevEnd)
 const past=new Set(base.filter(r=>r.date<win.prevStart).map(r=>r.code))
 const a=metrics(now),b=metrics(old)
 const total=sum(rows.filter(r=>r.date>=win.start).map(r=>r.amount))
 const delta=ok?a.amount-b.amount:null
 function changes(x,y){
  const value=sum(x.map(r=>r.amount)),prev=sum(y.map(r=>r.amount))
  const left=new Set(x.map(r=>r.code)),right=new Set(y.map(r=>r.code))
  const first=[...left].filter(k=>!right.has(k)&&!past.has(k)).length
  const resumed=[...left].filter(k=>!right.has(k)&&past.has(k)).length
  const lost=[...right].filter(k=>!left.has(k)).length
  const common=sum(x.filter(r=>right.has(r.code)).map(r=>r.amount))-sum(y.filter(r=>left.has(r.code)).map(r=>r.amount))
  return {amount:value,prev:ok?prev:null,delta:ok?value-prev:null,rate:ok&&prev?(value-prev)*100/prev:null,
   stores:left.size,storeDelta:ok?left.size-right.size:null,first:ok?first:null,resumed:ok?resumed:null,lost:ok?lost:null,
   common:ok?common:null,share:delta?(value-prev)*100/delta:null}
 }
 function group(k){
  const left=buckets(now,k),right=buckets(old,k)
  const result=[...new Set([...left.keys(),...(ok?right.keys():[])])].map(key=>{
   const x=left.get(key)||[],y=right.get(key)||[]
   const m=changes(x,y)
   if(k==='code'&&path.length===3){
    const coords=x.filter(r=>r.confirmed===true&&!r.displayOnly&&Number.isFinite(r.lat)&&Number.isFinite(r.lng))
    if(coords.length===x.length&&new Set(coords.map(r=>r.lat+','+r.lng)).size===1)m.point=[coords[0].lng,coords[0].lat]
   }else if(k!=='code'&&x.length){
    const f=metrics(x);m.stops=f.stops;m.perStop=f.perStop
   }
   return {key,...m}
  }).sort((x,y)=>y.amount-x.amount)
  check(sum(result.map(x=>x.amount))===a.amount&&(!ok||sum(result.map(x=>x.delta))===delta))
  return result
 }
 const detail=action==='detail'||action==='excel'
 const area=path.length===3?[]:group(dims[path.length])
 const head={win,current,before,kind,end,fields,path,filters,a,b:ok?b:null,delta,ok,total,share:total?a.amount*100/total:null,
  avg:current.open.length?a.amount/current.open.length:null,prevAvg:ok&&before.open.length?b.amount/before.open.length:null,
  mix:changes(now,old),area,done:kind==='year'?end.endsWith('-12-31'):kind==='cumulative'?false:kind==='day'||(kind==='month'?next(end).endsWith('-01'):new Date(end).getUTCDay()===0),
  series:[...buckets(now,'date')].map(([d,rs])=>[d,sum(rs.map(x=>x.amount))]).sort()}
 if(detail){
  const list=group('code')
  const history=rows.filter(x=>x.date<win.start)
  const targets=buckets(now,'code')
  if(ok)for(const item of list)if(item.first) item.nearby=proximity(targets.get(item.key),history)
  head.size=list.length
  head.list=action==='excel'?list:list.slice(page*50,page*50+50)
  head.routes=dailyDelivery(now).flatMap(d=>d.routes.map(({date,center,vehicle,amount,stops})=>[date,center,vehicle,amount,stops]))
 }
 return head
}
export function managerService({verify,source,approved}){
 const cache=new Map(),pending=new Map()
 return async(session,q)=>{
  const {action='summary',filters={}}=q
  check(['summary','detail','excel','pdf'].includes(action))
  const guard=async()=>{
   const id=await verify(session)
   return scope(id,{center:filters.center,action,dimension:action==='excel'?'code':'province'})
  }
  const actor=await guard()
  const src=await source()
  check(typeof src.version==='string'&&src.version.length>0)
  // Only the non-personal summary of the identical authorised dataset may be reused.
  // Per-request authorisation and approved narrative are always outside the cache.
  const share=action==='summary'&&src.sharedSummary===true
  const key=digest([share?'summary':actor,src.version,q])
  let item=cache.get(key)
  if(!item||Date.now()-item.time>30000){
   if(!pending.has(key))pending.set(key,Promise.resolve().then(async()=>{
    const report=src.history
     ?await src.history(q):buildReport(await src.load(),q)
    const value={time:Date.now(),body:JSON.stringify({...report,version:src.version})}
    if(value.body.length<120000&&action==='summary'){
     cache.set(key,value)
     if(cache.size>8)cache.delete(cache.keys().next().value)
    }
    return value
   }).finally(()=>pending.delete(key)))
   item=await pending.get(key)
  }
  check((await source()).version===src.version&&actor===await guard())
  if(approved&&!q.previousBusiness&&!q.path?.length){
   const report=JSON.parse(item.body)
   try{
    const doc=await approved(session,report)
    if(doc?.state==='검증 완료'&&doc.kind===q.kind&&digest(doc.window)===digest(report.win)&&doc.binding===binding(report))report.approved=doc
   }catch{}
   check((await source()).version===src.version&&actor===await guard())
   return JSON.stringify(report)
  }
  return item.body
 }
}

export const binding=r=>digest([r.version,r.kind,r.win,r.filters,r.path,r.a,r.b])
// Separate compatible candidate. Raw addresses, store codes and vehicle labels never leave this boundary.
export function managerPacket(r,allowed){
 const metrics={},names={}
 const add=(k,n,label)=>{if(Number.isFinite(n)){metrics[k]=n;names[k]=label}}
 for(const [id,korean] of Object.entries({amount:'전체 배송금액',assigned:'배정액',excluded:'기타 제외액',pending:'미배정액',vehicles:'누적 투입 호차',stops:'추정 착지수',perStop:'추정 착지당 금액',stopsPerVehicle:'호차당 추정 착지',amountPerVehicle:'호차당 배송금액',stores:'거래 점포'})){
  add('now_'+id,r.a[id],korean)
  if(!r.ok)continue
  add('prev_'+id,r.b[id],'비교 '+korean)
  add('diff_'+id,diff(r.a[id],r.b[id]),korean+' 증감')
  if(r.b[id]&&r.a[id]!=null)add('pct_'+id,100*(r.a[id]/r.b[id]-1),korean+' 증감률')
 }
 if(r.ok&&r.b.perStop!=null&&r.a.stops){
  const volume=(r.a.stops-r.b.stops)*r.b.perStop
  add('stopEffect',volume,'추정 착지수 변화 기여')
  add('ticketEffect',r.a.assigned-r.b.assigned-volume,'착지당 금액 변화 기여')
 }
 if(r.ok){
  add('commonDelta',r.mix.common,'공통 고객 배송금액 증감')
  add('mix',r.delta-r.mix.common,'거래 구성 변화액')
  add('firstObserved',r.mix.first,'관측 첫 거래')
  add('resumed',r.mix.resumed,'재거래')
  add('onlyPrevious',r.mix.lost,'비교기에만 거래')
 }
 add('now_avg',r.avg,'영업일 평균')
 add('prev_avg',r.prevAvg,'비교 영업일 평균')
 add('channel_share',r.share,'선택 범위 비중')
 for(const [i,x] of r.area.entries()){
  const label=allowed.has(x.key)?x.key:'지역 '+(i+1)
  for(const [k,title] of Object.entries({amount:'배송금액',delta:'증감',first:'처음 관측',resumed:'재거래',lost:'비교기에만 거래',share:'순증 기여율'})){
   add('region'+i+'_'+k+(['first','resumed','lost'].includes(k)?'_stores':''),x[k],label+' '+title)
  }
 }
 return {schema:2,kind:r.kind,window:r.win,source:'FreshOn MIS',scope:Object.fromEntries(Object.entries(r.filters).map(([k,v])=>[k,allowed.has(v)?v:'선택 범위'])),version:binding(r),metrics,names,current:r.current,before:r.before,comparable:r.ok}
}

// Distances describe historical coverage only. Never use this to change delivery eligibility.
export function proximity(target,history){
 const valid=x=>x.confirmed===true&&!x.displayOnly&&x.historicalAddress===true&&Number.isFinite(x.lat)&&Number.isFinite(x.lng)&&x.lat>=33&&x.lat<=39.5&&x.lng>=124&&x.lng<=132
 if(!target?.length||target.some(r=>!valid(r))||new Set(target.map(x=>x.lat+','+x.lng)).size!==1)return '위치 근거 부족'
 const a=target[0],rad=Math.PI/180
 let distance=Infinity,missing=false
 for(const b of history){
  if(a.code===b.code||b.date>=a.date)continue
  if(!valid(b)){missing=true;continue}
  const h=Math.sin((a.lat-b.lat)*rad/2)**2+Math.cos(a.lat*rad)*Math.cos(b.lat*rad)*Math.sin((a.lng-b.lng)*rad/2)**2
  distance=Math.min(distance,12742000*Math.asin(Math.sqrt(h)))
 }
 return distance<=500?'500m 이내':missing||!Number.isFinite(distance)?'비교 좌표 부족':distance<=1000?'1km 이내':distance<=5000?'5km 이내':'5km 초과'
}

// Trusted local review only. No HTTP endpoint and no access to the remote inbox.
export async function approveManager({verify,session,query,selection,allowed,root,doc,previous=null}){
 const q={...selection,action:'summary'}
 check(!q.path?.length&&!q.previousBusiness)
 const checkActor=async()=>{
  const id=await verify(session)
  check(id?.grants?.includes('sales.ai.approve'))
  return scope(id,{center:q.filters?.center,action:'summary',dimension:'province'})
 }
 const who=await checkActor()
 const packet=managerPacket(JSON.parse(await query(session,q)),allowed)
 validate(packet,doc)
 check(who===await checkActor())
 return publish(root(digest(q.filters||{})),packet,doc,{approved:true,previous})
}
