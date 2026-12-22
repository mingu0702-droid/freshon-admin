import {digest} from './salesPacket.mjs'
import {scope} from './salesAccess.mjs'
import {historyWindow} from './managerHistory.mjs'
import {period} from '../public/opsmap/sales/engine.mjs'
import {projectedRange} from './managerProjection.mjs'
import {gzipSync,gzip} from 'node:zlib'
import {promisify} from 'node:util'
const compress=promisify(gzip)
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
export function managerGateway({verify,source,approved,rss=()=>process.memoryUsage().rss/1048576}){
 let inFlight=0,bytes=0
 const cache=new Map(),pending=new Map(),queue=[],active=new Map()
 let timer
 function clear(){
  cache.clear();bytes=0
 }
 function checkPressure(){
  if(rss()>=384){clear();throw Error('BUSY')}
 }
 async function enter(id){
  checkPressure()
  if((active.get(id)||0)>=2||queue.length>=16)throw Error('BUSY')
  active.set(id,(active.get(id)||0)+1)
  if(inFlight<4){inFlight++;return}
  await new Promise((resolve,reject)=>{
   const wake=()=>{clearTimeout(timeout);resolve()}
   const timeout=setTimeout(()=>{
    queue.splice(queue.indexOf(wake),1);release(id,false);reject(Error('BUSY'))
   },3000)
   queue.push(wake)
  })
 }
 function release(id,occupied=true){
  if(active.get(id)===1)active.delete(id)
  else active.set(id,active.get(id)-1)
  if(occupied){
   if(queue.length)queue.shift()()
   else inFlight--
  }
 }
 async function single(key,make){
  clearTimeout(timer)
  timer=setTimeout(clear,60000);timer.unref()
  if(cache.has(key))return cache.get(key)
  if(!pending.has(key))pending.set(key,make().then(text=>{
   const size=Buffer.isBuffer(text)?text.length:2*text.length
   if(size<=4194304){
    while(bytes+size>4194304||cache.size>=12){
     const k=cache.keys().next().value
     bytes-=(Buffer.isBuffer(cache.get(k))?1:2)*cache.get(k).length;cache.delete(k)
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
  let person
  const guard=async()=>{
   const id=await verify(session)
   person??=scope(id,{action:"summary",dimension:"province"})
   return scope(id,{action,dimension:action==='excel'?'code':'province'})
  }
  const actor=await guard()
  await enter(person)
  try{
   checkPressure()
   if(body&&body.version&&actor!==await guard())throw Error('REVOKED')
   const src=await source()
   const {index,version,read,stale=false}=src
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
     checkPressure();return read(ref)
    },lo,hi,keys,path,path.length===2)
    const make=async()=>{
    const current=await range(win.start,win.end)
    const before=win.noComparison||current.missing?null:await range(win.prevStart,win.prevEnd)
    const summary=path.length?[]:index.summary.filter(d=>keys.includes(d.center)&&d.date>=win.start&&d.date<=win.end)
    return JSON.stringify({current,before,summary,version,stale,...(!path.length?{reuse:key}:{})})
    }
    const key=JSON.stringify([version,win,keys,stale])
    let opinion
    if(!stale&&approved&&!path.length&&!filters.center&&!q.start&&(!q.comparison||q.comparison==="default")){
     const report=await Promise.resolve().then(()=>approved({version,kind:q.kind,win})).catch(()=>null)
     if(report?.version===version&&report?.validated===true&&report.kind===q.kind&&JSON.stringify(report.win)===JSON.stringify(win))opinion=report.text
    }
    const encoded=wire==='gzip'
    const storageKey=(encoded?'gzip':'json')+key+(opinion?digest(opinion):'')
    const encode=text=>encoded?compress(text):text
    if(!path.length&&q.reuse===key&&cache.has(storageKey))out=await encode(JSON.stringify({reuse:key,version,opinion}))
    else if(opinion)out=await single(storageKey,async()=>encode((await make()).slice(0,-1)+',"opinion":'+JSON.stringify(opinion)+'}'))
    else out=path.length?await encode(await make()):await single(storageKey,async()=>encode(await make()))
   }
   if(actor!==await guard()||version!==(await source()).version)throw Error('REVOKED')
   return body&&!q.action&&!wire?JSON.parse(out):out
  }finally{release(person)}
 }
}
