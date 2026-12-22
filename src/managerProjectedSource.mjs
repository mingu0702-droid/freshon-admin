import {projectedRange} from './managerProjection.mjs'
import {historyWindow} from './managerHistory.mjs'
import {period} from '../public/opsmap/sales/engine.mjs'
import {openSync,readSync,fstatSync,closeSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {gunzipSync} from 'node:zlib'

// Only open on entering the report. The trusted manifest is separate from the local binary.
export function openProjection(file,ref){
 const fd=openSync(file,'r'),size=fstatSync(fd).size
 const stats={blocks:0,bytes:0}
 function read([offset,length,hash]){
  if(!Number.isSafeInteger(offset)||offset<0||!Number.isSafeInteger(length)||length<1||length>4194304||offset+length>size)throw Error('RANGE')
  const bytes=Buffer.allocUnsafe(length)
  if(readSync(fd,bytes,0,length,offset)!==length||createHash('sha256').update(bytes).digest('hex')!==hash)throw Error('REVISION')
  stats.blocks++;stats.bytes+=length
  return JSON.parse(gunzipSync(bytes,{maxOutputLength:33554432}))
 }
 try{return {index:read(ref),read,version:ref[2],stats,close:()=>closeSync(fd)}}
 catch(e){closeSync(fd);throw e}
}

// Only behind managerService. Summary never loads shop amounts. Limit serialized disk work.
export function projectedSource({version,index,read}){
 let busy=0,tail=Promise.resolve()
 async function query(q){
  const {filters={},path=[],kind,action='summary'}=q
  if(Object.keys(filters).some(k=>k!=='center')||!Array.isArray(path)||path.length>2||path.some(s=>typeof s!=='string'||s.length>80)||q.previousBusiness)throw Error('SCOPE')
  const all=['오산','영남','호남']
  const centers=filters.center==null?all:[filters.center]
  if(!centers.every(c=>all.includes(c)))throw Error('CENTER')
  const win=historyWindow(q,period)
  if(win.end>index.end)throw Error('WINDOW')
  const detail=action==='detail'||action==='excel'&&path.length===2
  const get=(start,end)=>projectedRange(index,async ref=>{
   await new Promise(resolve=>setImmediate(resolve))
   return read(ref)
  },start,end,centers,path,detail)
  const current=await get(win.start,win.end)
  const before=win.noComparison||current.missing?null:await get(win.prevStart,win.prevEnd)
  const ok=!!before&&!before.missing&&!!before.observations
  const cover=x=>x&&({missing:x.missing,observations:x.observations,mixed:x.mixed})
  return {kind,win,path,filters,current:cover(current),before:cover(before),ok,
   a:current.observations?current.a:null,b:ok?before.a:null,area:current.area,
   ...(detail?{shops:current.shops}:{})}
 }
 return {version,sharedSummary:true,history(q){
  if(busy>=24)throw Error('BUSY')
  busy++
  const next=tail.then(()=>query(q)).finally(()=>busy--)
  tail=next.then(()=>{},()=>{})
  return next
 }}
}
