import {digest} from './salesPacket.mjs'
import {scope} from './salesAccess.mjs'
import {buildReport,binding} from './managerReport.mjs'
import {dailyDelivery,productivity} from '../public/opsmap/sales/productivity.mjs'
import {join} from 'node:path'
import {existsSync,readFileSync,mkdirSync,writeFileSync,renameSync,rmdirSync} from 'node:fs'
const check=x=>{if(!x)throw Error('REVIEW_REQUIRED')}
const read=p=>JSON.parse(readFileSync(p,'utf8'))
// The index is a single atomic pointer. Each revision includes the observations and approved narrative together.
function append(root,key,item,expected){
 const dir=join(root,digest(key)),lock=join(dir,'.lock'),path=join(dir,'index.json')
 mkdirSync(dir,{recursive:true,mode:0o700});mkdirSync(lock)
 try{
  const history=existsSync(path)?read(path):[]
  const rev=digest(item)
  if(history.at(-1)===rev)return rev
  check((history.at(-1)??null)===expected&&!history.includes(rev))
  const file=join(dir,rev+'.json')
  if(!existsSync(file))writeFileSync(file,JSON.stringify(item),{flag:'wx',mode:0o600})
  check(digest(read(file))===rev)
  writeFileSync(path+'.next',JSON.stringify([...history,rev]),{mode:0o600})
  renameSync(path+'.next',path)
  return rev
 }finally{rmdirSync(lock)}
}
export function readRevision(root,key,revision){
 const dir=join(root,digest(key)),history=read(join(dir,'index.json'))
 const id=revision??history.at(-1)
 check(/^[a-f0-9]{64}$/.test(id)&&history.includes(id))
 const item=read(join(dir,id+'.json'))
 check(digest(item)===id)
 return {history,id,item}
}
export function compactDay({date,center,observedAt,rows,source,totals,closed=false}){
 check(/^\d{4}-\d\d-\d\d$/.test(date)&&center&&source&&Number.isFinite(Date.parse(observedAt)))
 check(rows.length===totals.rows&&rows.every(x=>x.center===center&&x.date===date&&!x.cancelled))
 check(rows.length?!closed:closed||totals.confirmedEmpty===true)
 const days=dailyDelivery(rows),routes=days.flatMap(x=>x.routes),p=productivity(routes)
 const amount=days[0]?.total??0,assigned=p.amount??0
 const pending=rows.reduce((s,r)=>s+(!String(r.vehicle||'').trim()||r.vehicle==='미배정'?r.amount:0),0)
 check(amount===totals.sum&&rows.reduce((s,r)=>s+r.deliveries,0)===totals.n&&amount>=pending+assigned)
 const details=rows.map(r=>{
  check(/^점포 [0-9]{4,10}$/.test(r.code))
  return [r.code,r.vehicle,r.amount,r.deliveries,r.province,r.district,r.town,r.channel,r.brand,r.type,r.mode,r.trip,r.nonFleet]
 })
 return {date,center,observedAt,source,closed,amount,assigned,pending,excluded:amount-assigned-pending,vehicles:p.vehicles??0,stops:p.stops??0,details}
}
export function saveDay(root,observation,expected=null){
 const day=compactDay(observation)
 return append(root,[day.date,day.center],day,expected)
}
export function combineDay(records,centers){
 check(records.length===centers.length&&centers.length&&new Set(centers).size===centers.length&&new Set(records.map(r=>r.center)).size===centers.length)
 check(records.every(r=>centers.includes(r.center)&&r.date===records[0].date))
 const data=records.flatMap(r=>r.details.map(([code,vehicle,amount,deliveries,province,district,town,channel,brand,type,mode,trip,nonFleet])=>({date:r.date,center:r.center,code,vehicle,amount,deliveries,province,district,town,channel,brand,type,mode,trip,nonFleet,revision:r.source})))
 const totals=[{date:records[0].date,closed:records.every(r=>r.closed),sum:records.reduce((s,r)=>s+r.amount,0),rows:data.length,n:data.reduce((s,r)=>s+r.deliveries,0),observations:records.map(r=>[r.center,r.observedAt,r.source])}]
 const report=buildReport({data,totals},{kind:'day',end:totals[0].date})
 for(const k of ['amount','assigned','pending','excluded','vehicles','stops'])check(report.a[k]===records.reduce((s,r)=>s+r[k],0))
 return {data,totals}
}
export function bridge(r){
 if(!r.ok)return null
 const a=r.a,b=r.b,changes=Object.fromEntries(['amount','assigned','pending','excluded'].map(k=>[k,a[k]-b[k]]))
 check(changes.assigned+changes.pending+changes.excluded===changes.amount)
 if(b.stops&&a.stops){
  changes.volume=(a.stops-b.stops)*b.assigned/b.stops
  changes.ticket=changes.assigned-changes.volume
 }
 return changes
}
export function issuance({verify,query,root}){
 return async function issue(session,q,{previous=null,reason='',readOnly=false,revision}={}){
  const actor=async()=>{
   const id=await verify(session)
   if(!readOnly)check(id?.grants?.includes('sales.ai.approve')&&id.grants.includes('sales.issue'))
   return scope(id,{center:q.filters?.center,action:'summary',dimension:'province'})
  }
  const who=await actor()
  const key=[q.kind,q.end,q.filters||{},q.path||[],!!q.previousBusiness]
  if(q.comparison||q.start)key.push(q.comparison||'custom',q.start||null,q.prevStart||null,q.prevEnd||null)
  if(readOnly){
   const stored=readRevision(root,key,revision)
   check(await actor()===who)
   return stored
  }
  const result=JSON.parse(await query(session,{...q,action:'summary'}))
  check(result.approved?.binding===binding(result)&&result.approved.state==='검증 완료')
  check(!previous||reason.trim().length>0)
  const first=previous?readRevision(root,key,previous).item.report:null
  const diff=first?Object.fromEntries(['amount','assigned','pending','excluded','stops','vehicles'].map(k=>[k,result.a[k]-first.a[k]])):null
  check(await actor()===who)
  return append(root,key,{report:result,previous,reason,diff,issuedAt:new Date().toISOString()},previous)
 }
}
