import {prepareNaver} from './managerNaverTail.mjs'
import {afterCollection} from './managerContinuity.mjs'
import {prepareCounts} from './managerCohort.mjs'
import {connectView} from './managerIncrement.mjs'
import {correctDay} from './managerCorrection.mjs'
import {salesTail} from './managerCollectorTail.mjs'
import {stageView} from './managerIncrement.mjs'
import {stageReview} from './managerReviewFeed.mjs'

// Invoke after the mandatory collection lock is released. No timer, no MIS request.
export function followup({queue,openJournal,ready,base,files,cut,brand,key,release,feed,commit,privacy,previous,correction,counts,naver,prepareCold,now=Date.now}){
 let busy=false,paused=false
 async function permitted(){
  const g=await ready()
  if(g.rssMiB>=320)paused=true
  if(g.rssMiB<304)paused=false
  return !paused&&g.requiredPublished===true&&g.coordinateIdle===true&&g.lockHeld===false&&!g.officialBusy&&g.until>now()+15000&&g.rssMiB>0&&g.rssMiB<320
 }
 const processDay=context=>{
  const append=salesTail(context)
  return async day=>{
   const result=await append(day)
   if(result!=='REVISION_REVIEW'||!correction)return result
   const proof=await correction.proof(day)
   if(!proof)return result
   return correctDay({...context,day,proof,verifyEvidence:correction.verifyEvidence,readSeedDims:correction.readSeedDims})
  }
 }
 const drain=afterCollection({queue,openJournal,ready,processDay,now})
 return async()=>{
  if(busy)return 'BUSY'
  busy=true
  try{
   if(!await permitted())return 'DEFERRED'
   const state=await drain()
   if(!['BATCH_DONE','IDLE'].includes(state))return state
   if(await queue.peek()||!await permitted())return 'DEFERRED'
   const journal=await openJournal(),h=await journal.head()
   if(!h.published||h.version!==h.published||h.review!==h.staged)return 'WAIT_CENTERS'
   const id='ready-'+h.version
   const v=files.has(id)?files.read(id):await stageView(journal,base,files,cut,brand,key)
   if(v.version!==h.version)throw Error('SOURCE')
   if(!files.has(id))files.put(id,v)
   if(!await permitted())return 'DEFERRED'
   if(counts){
    await prepareCounts(connectView(base,files,v.ref),files,counts,()=>{if(process.memoryUsage().rss>=320*1048576)throw Error('DEFERRED')})
    if(!await permitted())return 'DEFERRED'
   }
   const rev=await release.publish(base,v,files,cut,journal.revision)
   try{
    if(!await permitted())return 'REVIEW_DEFERRED'
    const view=await release.retrieve(base,rev)
    if(view.version!==h.version)throw Error('SOURCE')
    await stageReview(feed,view,commit,{ready:permitted,privacy,previous})
    if(naver){
     const candidate=await prepareNaver({journal,view,files:naver.files,seed:await naver.seed(),ready:permitted})
     if(!await permitted())return 'REVIEW_DEFERRED'
     await release.publishNaver(candidate,naver.files,rev)
    }
    if(prepareCold&&await permitted())await prepareCold(view,permitted)
    return 'REVIEW_READY'
   }catch{return 'REVIEW_RETRY'}
  }catch{return 'RETRY_PRIVATE'}finally{busy=false}
 }
}
