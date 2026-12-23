import {createStageFreshonNightDispatchReader} from './stageFreshonNightDispatch.js'
import {stageSalesDay} from './managerCollectorTail.mjs'
import {followup} from './managerFollowup.mjs'
import {lastVerified} from './managerContinuity.mjs'
import {mountManager} from './managerBoundary.mjs'
import {digest} from './salesPacket.mjs'
import {approvedBrief} from './managerBrief.mjs'
const centers={osan:'011',yeongnam:'012',honam:'013'}
// Inject into the existing daily reader factory only. The tail never invokes the reader.
export function managerCollector(readerOptions,services){
 const {queue,alias,lookup}=services,pending=new Set()
 let deferred=false
 const save=day=>{
  const job=Promise.resolve().then(()=>queue.enqueue(day)).catch(()=>{deferred=true}).finally(()=>pending.delete(job))
  pending.add(job)
 }
 const read=createStageFreshonNightDispatchReader({...readerOptions,
  stageSales:payload=>save(stageSalesDay({...payload,alias,lookup})),
  onSalesDeferred:()=>{deferred=true}
 })
 const finish=followup(services)
 return {
  async read(...args){
   const result=await read(...args)
   if(result?.state==='ZERO_VERIFIED'){
    const {date,centerKey,sourceSha256}=result
    save({date,center:centers[centerKey],version:sourceSha256,amount:0,rows:[],state:'ZERO_VERIFIED',evidence:sourceSha256})
   }
   return result
  },
  async afterUnlock(){
   try{
    await Promise.all([...pending])
    const state=await finish()
    return deferred?'STAGE_INCOMPLETE':state
   }catch{return 'RETRY_PRIVATE'}
  }
 }
}
// No activation at import. The application supplies actual individual grants and a read-only
// source of independently approved content. Every data request pins the same validated view.
export function managerReader(app,{release,base,activeRevision,previousRevision,approvedRoot,extensions,verifyView,...auth}){
 const load=async get=>{
  const rev=await get()
  const src=await release.retrieve(base,rev)
  const extra=await Promise.resolve().then(()=>extensions(src.version)).catch(()=>({}))
  // Keep the channel archive independent of the operating map and overall sales.
  let side
  const naver=async q=>{
   if(release.retrieveNaver){
    side??=release.retrieveNaver(src.version,rev).catch(()=>{side=null;return null})
    const archive=await side
    const ref=!q.path?.length&&archive?.candidate.summaries[digest([q.kind,q.win,q.keys])]
    if(ref){
     const result=await archive.get(ref)
     if('naver-block-'+digest(result)!==ref)throw Error('REVISION')
     return result
    }
   }
   if(!extra.naver)throw Error('UNAVAILABLE')
   return extra.naver(q)
  }
  return {...src,revision:rev,channels:extra.channels,cohorts:extra.cohorts,naver:extra.naver?naver:undefined,naverRevision:extra.naverRevision,readApprovedNaver:extra.readApprovedNaver}
 }
 const source=lastVerified({latest:()=>load(activeRevision),previous:()=>load(previousRevision),verify:verifyView})
 const approved=approvedRoot?async req=>{
  const current=await source()
  if(current.stale||current.version!==req.version)return null
  return approvedBrief(approvedRoot,kind=>current.input(kind))(req)
 }:undefined
 mountManager(app,{...auth,source,approved})
}
