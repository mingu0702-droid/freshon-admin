// The caller supplies pinned, verified snapshots. No credential, session or AI fallback here.
export function lastVerified({latest,previous,verify,now=Date.now,ttl=60000}){
 let current,expires=0,running
 async function open(){
  try{
   const x=await latest()
   if(!await verify(x)||current&&x.index.end<current.index.end)throw Error('REVISION')
   current=x
   expires=now()+ttl
   return x
  }catch{
   const x=current||await previous()
   if(!x||!await verify(x))throw Error('UNAVAILABLE')
   current={...x,stale:true}
   expires=now()+Math.min(ttl,10000)
   return current
  }
 }
 return ()=>{
  if(current&&expires>now())return Promise.resolve(current)
  return running??=open().finally(()=>{running=null})
 }
}
// Called only after the mandatory job and its lock have completed.
// openJournal must pin a fresh head for each replay. Queue is private and durable.
export function afterCollection({queue,openJournal,ready,processDay,now=Date.now}){
 let busy=false
 return async function drain(){
  if(busy)return 'BUSY'
  busy=true
  try{
   for(let i=0;i<3;i++){
    const g=await ready()
    if(!g.requiredPublished||!g.coordinateIdle||g.lockHeld!==false||g.officialBusy||!(g.rssMiB>0&&g.rssMiB<320)||!(g.until>now()+15000))return 'DEFERRED'
    const item=await queue.peek()
    if(!item)return 'IDLE'
    const run=processDay({store:await openJournal(),ready:async()=>{
     const next=await ready()
     return {...next,officialBusy:next.officialBusy||next.lockHeld!==false||!(next.until>now()+15000)}
    }})
    const state=await run(item.day)
    if(!['NO_CHANGE','PUBLISHED'].includes(state))return state
    await queue.confirm(item.id)
   }
   return 'BATCH_DONE'
  }catch{return 'RETRY_PRIVATE'}finally{busy=false}
 }
}
