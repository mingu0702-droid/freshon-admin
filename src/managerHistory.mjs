import {readRevision,saveDay} from './managerLedger.mjs'
import {existsSync} from 'node:fs'
import {join} from 'node:path'
import {digest} from './salesPacket.mjs'

const valid=x=>typeof x==='string'&&/^\d{4}-\d\d-\d\d$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString().slice(0,10)===x
const requireValid=x=>{if(!x)throw Error('HISTORY_INVALID')}
const plus=(date,n)=>new Date(Date.parse(date)+86400000*n).toISOString().slice(0,10)
export function historyWindow(q,basic){
 const {kind,end,comparison,start,prevStart,prevEnd}=q
 requireValid(valid(end)&&end>='2023-01-01')
 let w
 if(kind==='year'||kind==='cumulative'){
  const y=Number(end.slice(0,4))-1
  const until=end.endsWith('02-29')?y+'-02-28':y+end.slice(4)
  w={start:kind==='year'?end.slice(0,4)+'-01-01':'2023-01-01',end,prevStart:y+'-01-01',prevEnd:comparison==='full'?y+'-12-31':until}
  if(kind==='cumulative')w.noComparison=true
 }else{
  w=basic(kind,end)
  if(comparison==='year'&&kind==='week'){
   w.prevStart=plus(w.start,-364);w.prevEnd=plus(end,-364)
  }
  if(comparison==='year'&&kind==='month'){
   w.prevStart=(+end.slice(0,4)-1)+end.slice(4,7)+'-01'
   const limit=new Date(Date.UTC(+end.slice(0,4)-1,+end.slice(5,7),0)).toISOString().slice(0,10)
   w.prevEnd=plus(end,1).endsWith('-01')?limit:plus(w.prevStart,Math.min(+limit.slice(8),+end.slice(8))-1)
  }
 }
 if(start||prevStart||prevEnd){
  requireValid(valid(start)&&start>='2023-01-01'&&start<=end&&valid(prevStart)&&valid(prevEnd)&&prevStart>='2023-01-01'&&prevStart<=prevEnd&&prevEnd<start)
  w={start,end,prevStart,prevEnd}
 }
 return w
}
export function rollup(days,{start,end,centers}){
 requireValid(valid(start)&&valid(end)&&start>='2023-01-01'&&start<=end&&centers.length>0&&new Set(centers).size===centers.length)
 const seen=new Set(),keys=['amount','assigned','pending','excluded','vehicles','stops']
 const totals=Object.fromEntries(keys.map(k=>[k,0]))
 let closed=0,empty=0
 for(const row of days){
  if(row.date<start||row.date>end||!centers.includes(row.center))continue
  const id=JSON.stringify([row.date,row.center])
  requireValid(valid(row.date)&&!seen.has(id)&&keys.every(k=>Number.isSafeInteger(row[k])&&row[k]>=0)&&row.amount===row.assigned+row.pending+row.excluded)
  seen.add(id)
  if(row.closed||row.empty){requireValid(!keys.some(k=>row[k])&&!(row.closed&&row.empty));row.closed?closed++:empty++}
  for(const k of keys)totals[k]+=row[k]
 }
 const missing=((Date.parse(end)-Date.parse(start))/86400000+1)*centers.length-seen.size
 const n=totals.vehicles
 return {start,end,missing,closed,empty,observations:seen.size,complete:!missing,available:seen.size?{...totals,stopsPerVehicle:n?totals.stops/n:null,amountPerVehicle:n?totals.assigned/n:null,perStop:totals.stops?totals.assigned/totals.stops:null}:null}
}
// Only unsaved center-days are read. Revisions require a separate explicit correction.
export async function resumeHistory(root,plan,readDay){
 const index=[]
 for(const {date,center} of plan){
  requireValid(valid(date)&&date>='2023-01-01'&&typeof center==='string'&&center)
  const key=[date,center]
  if(!existsSync(join(root,digest(key),'index.json'))){
   const input=await readDay(date,center)
   if(!input)continue
   requireValid(input.date===date&&input.center===center&&input.source)
   await saveDay(root,input)
  }
  const {id,item}=readRevision(root,key)
  requireValid(item.date===date&&item.center===center)
  const {details,...head}=item
  index.push({...head,empty:!head.closed&&!details.length,id})
 }
 return index
}
