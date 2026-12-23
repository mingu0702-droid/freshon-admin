import {stageSalesDay,salesTags} from './managerCollectorTail.mjs'
import {followup} from './managerFollowup.mjs'
const centers=['011','012','013']
// Confined to the existing parent and child. No raw MIS payload, names, street addresses or session material.
export function deliveryMessage(payload){
 const codes=[],ids=new Map()
 const day=stageSalesDay({...payload,alias:code=>{
  if(!ids.has(code)){codes.push(code);ids.set(code,codes.length)}
  return ids.get(code)
 }})
 return {type:'report-day',codes,day}
}
export function zeroMessage({date,centerKey,sourceSha256,state}){
 if(state!=='ZERO_VERIFIED')return
 return {type:'report-day',codes:[],day:{date,center:centers[['osan','yeongnam','honam'].indexOf(centerKey)],version:sourceSha256,amount:0,rows:[],state,evidence:sourceSha256}}
}
export function reportSidecar(services){
 const pending=new Set(),run=followup(services)
 let incomplete=false
 function accept({day,codes}){
  if(!centers.includes(day.center)||!/^\d{4}-\d\d-\d\d$/.test(day.date)||!/^[a-f0-9]{64}$/.test(day.version))throw Error('SCOPE')
  if(!day.rows.length&&(day.state!=='ZERO_VERIFIED'||day.evidence!==day.version||day.amount!==0))throw Error('ZERO')
  const linked=new Set()
  const ids=codes.map(code=>{
   if(!/^[A-Z]\d{1,20}$/.test(code))throw Error('CODE')
   const id=services.alias(code)
   if(!Number.isSafeInteger(id)||id<=0||linked.has(id))throw Error('IDENTITY')
   linked.add(id)
   return id
  })
  const rows=day.rows.map(([i,v,n,h,p,k,channel])=>{
   if(!Number.isSafeInteger(i)||!ids[i-1])throw Error('ALIAS')
   const labels=services.lookup?.(codes[i-1],day.center,day.date)||[]
   return [ids[i-1],v,n,h,p,k,...salesTags(channel,labels,day.date)]
  })
  return services.queue.enqueue({...day,rows})
 }
 return {
  receive(message){
   if(message?.type!=='report-day')return
   const task=Promise.resolve().then(()=>accept(message)).catch(()=>{incomplete=true}).finally(()=>pending.delete(task))
   pending.add(task)
  },
  async afterUnlock(){
   await Promise.all([...pending])
   const result=await run()
   if(incomplete){incomplete=false;return 'STAGE_INCOMPLETE'}
   return result
  }
 }
}
