import {observedTag,dictionary,inspectName} from './managerChannel38.mjs'
const revision=digest({dictionary,rule:'dispatch-observed-2'})
import {naverMark} from './managerNaver.mjs'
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
export function salesTags(name,matches,date){
 const tags=['channel','brand','type'].map(k=>datedLabel(k,matches,date))
 if(naverMark(name)||naverMark(tags[0]))tags[0]='네이버'
 return tags
}
// Bind to the exact successful single-day response only. Never acquire credentials or call MIS.
export function stageSalesDay({date,center,payload,version,alias,lookup=()=>[],nameArchive}){
 check(centers.includes(center)&&/^\d{4}-\d\d-\d\d$/.test(date)&&new Date(date).toISOString().startsWith(date)&&/^[a-f0-9]{64}$/.test(version))
 const ids=new Map(),labels=[],evidence=[],privateNames=[]
 const parsed=parseHistoryPage(payload,date,center,(code,name)=>{
  const id=alias(code)
  check(Number.isSafeInteger(id)&&id>0&&(!ids.has(id)||ids.get(id)===code))
  ids.set(id,code)
  const matches=lookup(code,center,date)
  const tags=salesTags(name,matches,date)
  const {states,mixed}=inspectName(name)
  const mark=mixed?null:naverMark(name)?'네이버':observedTag(name)
  if(mixed)tags[0]=tags[1]='미분류'
  const basis=mark?'조회 시점 표기':String(name??'').trim()?'사전 미일치':'명칭 없음'
  evidence.push({mark,states,basis:mixed?'근거 충돌':basis})
  if(nameArchive)privateNames.push(String(name??''))
  labels.push(tags)
  return id
 })
 check(parsed)
 const annotation={revision,evidence}
 if(nameArchive){
  const ref='labels-'+digest({date,center,version})
  if(!nameArchive.has(ref))nameArchive.put(ref,privateNames)
  check(digest(nameArchive.read(ref))===digest(privateNames))
  annotation.ref=ref
 }
 return {date,center,version,annotation,amount:parsed.amount,rows:parsed.rows.map((row,i)=>[...row,...labels[i]])}
}
function daily(day){
 const {date,center,version,rows,amount}=day
 if(!rows.length){
  check(amount===0&&day.state==='ZERO_VERIFIED'&&/^[a-f0-9]{64}$/.test(day.evidence))
  return {date,center,version,amount,assigned:0,pending:0,excluded:0,vehicles:0,stops:0,excludedStops:0,dims:{province:[],district:[],channel:[],brand:[],type:[]}}
 }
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
 let running=false,blocked=false
 const canRun=async()=>{
  const g=await ready()
  if(g.rssMiB>=320)blocked=true
  if(g.rssMiB<304)blocked=false
  return !blocked&&!signal?.aborted&&g.requiredPublished===true&&g.coordinateIdle===true&&!g.officialBusy&&g.rssMiB>0&&g.rssMiB<320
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
   const totals={...head.totals,[key]:{...summary,dims:undefined,empty:day.rows.length===0}}
   // Compact additive buckets. Do not read historical details on daily rollover.
   const months={...head.months}
   const month=date.slice(0,7)+'/'+center
   const bucket=structuredClone(months[month]||{})
   for(const [name,entries] of Object.entries(summary.dims)){
    const m=new Map(bucket[name])
    for(const [label,value] of entries)m.set(label,(m.get(label)||0)+value)
    bucket[name]=[...m]
   }
   months[month]=bucket
   const end=Object.keys(totals).sort().at(-1).slice(0,10)
   const windows=salesPeriods(Object.values(totals),end,centers)
   for(const w of Object.values(windows)){
    const result={}
    const append=dims=>{
     for(const [name,list] of Object.entries(dims)){
      const m=result[name]??=new Map()
      for(const [label,value] of list)m.set(label,(m.get(label)||0)+value)
     }
    }
    for(const [month,dims] of Object.entries(months)){
     const ym=month.slice(0,7)
     if(ym+'-01'>=w.start&&ym<=end.slice(0,7))append(dims)
    }
    for(const [k,d] of Object.entries(totals)){
     if(d.date<w.start||d.date.slice(0,7)+'-01'>=w.start)continue
     append(k===key?summary.dims:head.recent?.[k]??unpack(await store.read(days[k].aggregate)).dims)
    }
    w.dimensions=Object.fromEntries(Object.entries(result).map(([k,m])=>[k,[...m]]))
    if(w.available)for(const entries of Object.values(w.dimensions))check(entries.reduce((s,x)=>s+x[1],0)===w.available.amount)
   }
   const recent=Object.fromEntries(Object.entries(head.recent||{}).filter(([k])=>k.slice(0,10)>=firstMonday(end)))
   const packet={source:'FreshOn MIS',end,windows,version:digest(days),ready:Object.values(windows).every(w=>w.complete)}
   const staged=await put('analysis-input',packet)
   const review=packet.ready?staged:head.review
   const published=packet.ready?packet.version:head.published
   if(!await canRun())return 'DEFERRED'
   return await store.swap(head.version,{days,totals,months,recent,baseVersion:head.baseVersion,review,staged,published,version:packet.version})?'PUBLISHED':'CONFLICT'
  }catch{return 'RETRY_PRIVATE'}
  finally{running=false}
 }
}
