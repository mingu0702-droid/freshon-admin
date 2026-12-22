import {readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {digest} from './salesPacket.mjs'
import {verify} from './salesPublication.mjs'

// Only locally approved immutable files. The GitHub inbox never grants read authority.
export function reportReader({authorize,resolvePacket,read=readFile}){
 const cache=new Map()
 return async function lookup(req,{kind,end,version}){
  const denied={state:'권한 없음'}
  if(typeof end!=='string'||typeof version!=='string'||!['day','week','month'].includes(kind)||!/^\d{4}-\d\d-\d\d$/.test(end)||!/^[a-f0-9]{64}$/.test(version))return denied
  const access=()=>authorize(req,'sales.read.all')
  try{
   const user=await access()
   if(typeof user!=='string'||!user)return denied
   const packet=()=>resolvePacket(kind,end)
   const source=await packet()
   if(!source)return denied
   const {root,p}=source
   if(p.kind!==kind||p.window.end!==end||p.version!==version)return {state:'재분석 필요'}
   const dir=join(root,(kind==='day'?'daily':kind+'ly'),end)
   const index=async()=>JSON.parse(await read(join(dir,'index.json'),'utf8'))
   let idx
   try{idx=await index()}catch(e){if(e.code==='ENOENT')return {state:'생성 전'};throw e}
   const id=idx.active
   if(!/^[a-f0-9]{64}$/.test(id)||!Array.isArray(idx.history)||!idx.history.includes(id))return {state:'분석 실패'}
   const key=JSON.stringify([root,kind,end,version,id])
   let report,raw
   try{raw=await read(join(dir,id+'.json'),'utf8')}
   catch(e){
    if(!['EBUSY','EIO','ETIMEDOUT','EAGAIN'].includes(e.code)||!cache.has(key))throw e
    report={...cache.get(key),previous:true}
   }
   if(!report){
    const doc=JSON.parse(raw)
    if(digest(doc)!==id)throw Error()
    if(doc.version!==version)return {state:'재분석 필요'}
    report={state:'검증 완료',kind,window:p.window,version,writtenAt:doc.writtenAt,sections:verify(p,doc)}
    cache.set(key,report)
    if(cache.size>12)cache.delete(cache.keys().next().value)
   }
   const latest=await packet(),final=await index()
   if(latest?.root!==root||latest.p.version!==version||final.active!==id||!final.history.includes(id))return {state:'재분석 필요'}
   if(await access()!==user)return denied
   return structuredClone(report)
  }catch{return {state:'분석 실패'}}
 }
}
