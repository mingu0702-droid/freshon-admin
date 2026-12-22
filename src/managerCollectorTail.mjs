import {parseHistoryPage,classify} from './managerHistoryPage.mjs'
import {projectDay} from './managerProjection.mjs'
import {rollup} from './managerHistory.mjs'
import {digest} from './salesPacket.mjs'
import {gzipSync,gunzipSync} from 'node:zlib'

const check=x=>{if(!x)throw Error('SALES_REVIEW')}
const centers=['011','012','013']
const pack=x=>gzipSync(JSON.stringify(x))
const unpack=x=>JSON.parse(gunzipSync(x,{maxOutputLength:8388608}))
const firstMonday=d=>new Date(Date.parse(d)-(new Date(d).getUTCDay()+6)%7*86400000).toISOString().slice(0,10)
function datedLabel(key,labels,date){
 const names=new Set(labels.filter(x=>x.verified===true&&x.from<=date&&date<=x.until).map(x=>x[key]).filter(Boolean))
 const [v]=names
 return names.size===1&&typeof v==='string'&&/^[가-힣A-Za-z0-9 +·-]{1,30}$/.test(v)&&!/[0-9]{5}/.test(v)?v:'미분류'
}
// Bind to the exact successful single-day response only. Never acquire credentials or call MIS.
export function stageSalesDay({date,center,payload,version,alias,lookup=()=>[]}){
 check(centers.includes(center)&&/^\d{4}-\d\d-\d\d$/.test(date)&&new Date(date).toISOString().startsWith(date)&&/^[a-f0-9]{64}$/.test(version))
 const ids=new Map(),labels=new Map()
 const parsed=parseHistoryPage(payload,date,center,code=>{
  const id=alias(code)
  check(Number.isSafeInteger(id)&&id>0&&(!ids.has(id)||ids.get(id)===code))
  ids.set(id,code)
  const matches=lookup(code,center,date)
  labels.set(id,['channel','brand','type'].map(k=>datedLabel(k,matches,date)))
  return id
 })
 check(parsed)
 return {date,center,version,amount:parsed.amount,rows:parsed.rows.map(row=>[...row,...labels.get(row[0])])}
}
function daily(day){
 const {date,center,version,rows,amount}=day
 const {items}=projectDay(date,center,rows,amount,classify)
 const {b:assigned,u:pending,x:excluded,v:vehicles,s:stops,h:excludedStops}=items[0]
 const dims={}
 for(const [key,i] of [['province',4],['district',5],['channel',6],['brand',7],['type',8]]){
  const totals=new Map()
  for(const row of rows)totals.set(row[i]||'미분류',(totals.get(row[i]||'미분류')||0)+row[2])
  check([...totals.values()].reduce((a,b)=>a+b,0)===amount)
  dims[key]=[...totals]
 }
 return {date,center,version,amount,assigned,pending,excluded,vehicles,stops,excludedStops,dims}
}
export function salesPeriods(summaries,end,centers){
 const result={}
 for(const [kind,start] of Object.entries({day:end,week:firstMonday(end),month:end.slice(0,7)+'-01',year:end.slice(0,4)+'-01-01',cumulative:'2023-01-01'})){
  const lo=start<'2023-01-01'?'2023-01-01':start
  const totals=rollup(summaries,{start:lo,end,centers})
  const dims=new Map()
  for(const row of summaries){
   if(row.date<lo||row.date>end||!centers.includes(row.center))continue
   for(const key of Object.keys(row.dims||{})){
    if(!dims.has(key))dims.set(key,new Map())
    const m=dims.get(key)
    for(const [name,n] of row.dims[key])m.set(name,(m.get(name)||0)+n)
   }
  }
  result[kind]={...totals,dimensions:Object.fromEntries([...dims].map(([k,v])=>[k,[...v]]))}
 }
 return result
}
// The private store supplies immutable objects and a single compare-and-swap head.
// Any failure leaves the previous head available. Requeue from staging, never from MIS.
export function salesTail({store,ready,signal}){
 let running=false
 const canRun=async()=>{
  const g=await ready()
  return !signal?.aborted&&g.requiredPublished===true&&g.coordinateIdle===true&&!g.officialBusy&&g.rssMiB>0&&g.rssMiB<320
 }
 return async function run(day){
  if(running)return 'BUSY'
  running=true
  try{
   if(!await canRun())return 'DEFERRED'
   const summary=daily(day),{center,date}=day
   check(centers.includes(center)&&/^\d{4}-\d\d-\d\d$/.test(date))
   const prefix='manager-history/v1/'+date.slice(0,7)+'/'+center+'/'
   const head=await store.head()
   const key=date+'/'+center,old=head.days[key],id=digest(day)
   if(old)return old.id===id?'NO_CHANGE':'REVISION_REVIEW'
   const put=async(kind,data)=>{
    const ref=prefix+kind+'/'+digest(data)+'.gz'
    await store.putImmutable(ref,pack(data))
    check(digest(unpack(await store.read(ref)))===digest(data))
    return ref
   }
   const detail=await put('detail',day)
   if(!await canRun())return 'DEFERRED'
   const aggregate=await put('summary',summary)
   const days={...head.days,[key]:{id,detail,aggregate,version:day.version}}
   const totals={...head.totals,[key]:{...summary,dims:undefined}}
   const end=Object.keys(totals).sort().at(-1).slice(0,10)
   const windows=salesPeriods(Object.values(totals),end,centers)
   const packet={source:'FreshOn MIS',end,windows,version:digest(days)}
   const review=await put('analysis-input',packet)
   if(!await canRun())return 'DEFERRED'
   return await store.swap(head.version,{days,totals,review,version:packet.version})?'PUBLISHED':'CONFLICT'
  }catch{return 'RETRY_PRIVATE'}
  finally{running=false}
 }
}
