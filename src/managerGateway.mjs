import {scope} from './salesAccess.mjs'
import {historyWindow} from './managerHistory.mjs'
import {period} from '../public/opsmap/sales/engine.mjs'
import {projectedRange} from './managerProjection.mjs'
import {gzipSync} from 'node:zlib'
import {managerTemplate} from '../scripts/manager-template.mjs'
import {readFileSync} from 'node:fs'
const centers=['오산','영남','호남']
function shell({index,version}){
 const asOf=index.end,day=date=>centers.map(c=>{
  const d=index.summary.find(t=>t.date===date&&t.center===c)
  if(!d)throw Error('INCOMPLETE')
  return [c,d.amount,d.assigned,d.pending,d.excluded,d.vehicles,d.stops]
 })
 const geo=f=>JSON.parse(readFileSync(new URL('../public/opsmap/assets/franchise-boundaries-v1/'+f+'.json',import.meta.url)))
 const shapes={all:geo('national')}
 shapes.all.forEach(([name],i)=>shapes[name]=geo('province-'+(i+1)))
 const pack={data:[],totals:[{date:asOf}]}
 const data={history:{version},pack,shapes,asOf,latest:day(asOf),prior:day(new Date(Date.parse(asOf)-86400000).toISOString().slice(0,10)),stamp:version,centerVersion:version,sample:[],samples:[],plus:[]}
 return managerTemplate(gzipSync(JSON.stringify(data)).toString('base64'),true)
}
// Isolated transport boundary. A trusted route supplies the authenticated staff session.
export function managerGateway({verify,source,approved}){
 let inFlight=0,bytes=0
 const cache=new Map(),pending=new Map()
 async function single(key,make){
  if(cache.has(key))return cache.get(key)
  if(!pending.has(key))pending.set(key,make().then(text=>{
   const size=2*text.length
   if(size<=4194304){
    while(bytes+size>4194304||cache.size>=12){
     const k=cache.keys().next().value
     bytes-=2*cache.get(k).length;cache.delete(k)
    }
    cache.set(key,text);bytes+=size
   }
   return text
  }).finally(()=>pending.delete(key)))
  return pending.get(key)
 }
 return async(session,body,wire=false)=>{
  const q=body?.query||{}
  const action=q.action||((q.path?.length===2)?'detail':'summary')
  if(!['summary','detail','excel','pdf'].includes(action)||q.action&&!['excel','pdf'].includes(action))throw Error('REQUEST')
  const guard=async()=>{
   const id=await verify(session)
   return scope(id,{action,dimension:action==='excel'?'code':'province'})
  }
  const actor=await guard()
  if(inFlight>=8)throw Error('BUSY')
  inFlight++
  try{
   const src=await source()
   const {index,version,read}=src
   if(body&&body.version!==version)throw Error('REVISION')
   let out
   if(!body)out=shell(src)
   else if(q.action)out={ok:true}
   else{
    const {path=[],filters={}}=q
    if(!Array.isArray(path)||path.length>2||path.some(x=>typeof x!=='string'||x.length>64)||q.end>index.end||
      Object.keys(filters).some(k=>k!=='center')||filters.center!=null&&!centers.includes(filters.center))throw Error('SCOPE')
    const keys=filters.center?[filters.center]:centers
    const win=historyWindow(q,period)
    const range=(lo,hi)=>projectedRange(index,async ref=>{
     await new Promise(resolve=>setImmediate(resolve))
     return read(ref)
    },lo,hi,keys,path,path.length===2)
    const make=async()=>{
    const current=await range(win.start,win.end)
    const before=win.noComparison||current.missing?null:await range(win.prevStart,win.prevEnd)
    const summary=path.length?[]:index.summary.filter(d=>keys.includes(d.center)&&d.date>=win.start&&d.date<=win.end)
    return JSON.stringify({current,before,summary,version})
    }
    const key=JSON.stringify([version,win,keys])
    out=path.length?await make():await single(key,make)
    if(approved&&!path.length&&!filters.center&&!q.start&&(!q.comparison||q.comparison==="default")){
     const report=await Promise.resolve().then(()=>approved({version,kind:q.kind,win})).catch(()=>null)
     if(report?.version===version&&report?.validated===true&&report.kind===q.kind&&JSON.stringify(report.win)===JSON.stringify(win))out=out.slice(0,-1)+',"opinion":'+JSON.stringify(report.text)+'}'
    }
   }
   if(actor!==await guard()||version!==(await source()).version)throw Error('REVOKED')
   return body&&!q.action&&!wire?JSON.parse(out):out
  }finally{inFlight--}
 }
}
