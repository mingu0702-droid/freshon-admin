import {gzipSync} from 'node:zlib'
import {digest} from './salesPacket.mjs'
// Encrypted store and caller are server-side only. No browser credentials in persisted keys.
export function coldSummary(files){
 const key=({version,naverRevision,approval},q)=>'cold-'+digest(['report-fact1',version,q?.kind,q?.end,q?.center,q?.channel,naverRevision,approval])
 async function prepare({version,end,naverRevision,channels,render,head,ready,renderAssigned}){
  const queries=[null,...(channels?[{kind:"classification"}]:[]),...['day','week','month','year','cumulative'].flatMap(kind=>[undefined,...(naverRevision?['네이버']:[])].map(channel=>({kind,end,channel})))]
  if(renderAssigned)for(const center of ['오산','영남','호남']){
   queries.push({kind:'shell',center},...queries.filter(q=>q?.end&&!q.center).map(q=>({...q,center})))
  }
  for(const q of queries){
   if(!await ready())throw Error('DEFERRED')
   const h=await head(q||{}),id=key(h,q)
   if(!h.version||h.version!==version||h.stale||h.naverRevision!==naverRevision)throw Error('REVISION')
   if(files.has(id))continue
   const shell=!q||q.kind==='shell'
   const filters={...(q?.channel?{channel:q.channel}:{}),...(q?.center?{center:q.center}:{})}
   const request=shell?null:{version,query:q.kind==='classification'?{action:'classification'}:{kind:q.kind,end,filters}}
   const data=q?.center?await renderAssigned(q.center,request):await render(request)
   const b=shell?gzipSync(data):data
   if(!Buffer.isBuffer(b)||key(await head(q||{}),q)!==id)throw Error('REVISION')
   files.putBinary(id,b)
  }
 }
 return {prepare,read(h,q){
  const id=key(h,q)
  if(!files.has(id))return
  return files.readBinary(id)
 }}
}
