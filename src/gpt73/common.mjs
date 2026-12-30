import {createHash} from 'node:crypto'
export const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
export function need(v,message='INVALID'){if(!v)throw Error(message)}
const hex=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s)
const topics=['productivity routeHistory routeEffect','center','type brand classification bulk exclusion','customers repeatDays deliveryGap largestCustomer cohort','sameWeek dayShift event historical yearAgo'].map(g=>g.split(' '))
const signals=['REVERSE','OFFSET','CAUTION','UP','DOWN','FLAT']
export const families=['day','week','month','year'],groups=['','오산','영남','호남']
const axis=['amount','assigned','routes','stops']
const day=d=>new Date(d).toISOString().slice(0,10)
function dates(s,date){
 const t=Date.parse(date),prior=day(t-604800000)
 let lo=date,bl=prior,bh=prior
 if(s.kind==='week'){const offset=(new Date(t).getUTCDay()+6)%7;lo=day(t-offset*86400000);bl=day(t-offset*86400000-604800000)}
 if(s.kind==='month'||s.kind==='year'){
  lo=date.slice(0,s.kind==='year'?4:7)+(s.kind==='year'?'-01-01':'-01')
  const minus=d=>{const [y,m,n]=d.split('-').map(Number),i=m-(s.kind==='year'?13:2);return day(Math.min(Date.UTC(y,i,n),Date.UTC(y,i+1,0)))}
  bl=minus(lo);bh=minus(date)
 }
 return s.lo===lo&&s.hi===date&&s.bl===bl&&s.bh===bh&&bh<lo&&bl<=bh
}
export function validPack(p){
 need(p?.version===1&&[p.sourceSha,p.classificationSha,p.release].every(hex)&&day(p.through)===p.through&&Array.isArray(p.items)&&p.items.length>0&&p.items.length<=16,'BASIS')
 const all=[]
 for(const item of p.items)try{
  const {scope:s,stamp,proof,stable73,metrics:m,candidates:c}=item
  need(families.includes(s.kind)&&groups.includes(s.c)&&s.t===''&&s.p===''&&s.q===''&&s.confirmed===false&&dates(s,p.through))
  need(p.items.filter(j=>j?.scope?.kind===s.kind&&j.scope.c===s.c).length===1)
  need([stamp,proof,stable73].every(hex)&&axis.every(k=>Array.isArray(m[k])&&m[k].length===2&&m[k].every(n=>Number.isSafeInteger(n)&&n>0)))
  need(Array.isArray(c)&&c.length>0&&c.length<=24&&new Set(c.map(v=>v.topic)).size===c.length)
  need(c.every(({id,topic,block,rank,signal,facts},i)=>id===hash([stamp,proof,stable73,i])&&Number.isInteger(block)&&topics[block-1]?.includes(topic)&&rank===i+1&&signals.includes(signal)&&Array.isArray(facts)&&facts.length===4&&facts.every(Number.isFinite)&&facts.slice(2).every(Number.isSafeInteger)))
  need(c.some(v=>v.block!==1&&v.topic!=='classification'))
  all.push(item)
 }catch{}
 return all
}
export function plan(item,answer){
 const {scope,stamp,proof,stable73,candidates:c}=item
 const {order,counter,action}=answer
 need(Array.isArray(order)&&order.length>=1&&order.length<=9&&new Set(order).size===order.length)
 const lead=order[0],counts={}
 for(const i of order){
  need(Number.isInteger(i)&&i>=0&&i<c.length)
  if(i===lead)need(c[i].block!==1&&c[i].topic!=='classification')
  else need((counts[c[i].block]=(counts[c[i].block]||0)+1)<=2)
 }
 const caution=i=>signals.slice(0,3).includes(c[i]?.signal)
 need(counter===null||counter!==lead&&order.includes(counter)&&caution(counter))
 need(action===null||order.includes(action)&&(caution(action)||['dayShift','center','brand','customers','productivity'].includes(c[action].topic)))
 return {scope,stamp,proof,stable73,lead,order,counter,action}
}
// Changing any decision input, including an unselected candidate, invalidates reuse.
// A byte-identical fact set can be rebound to a corrected edition after a fresh scope check.
export const jobKey=x=>hash(['decision73.1',x.scope,x.stable73,x.metrics,x.candidates.map(({topic,block,signal,rank,facts})=>[topic,block,signal,rank,facts])])
export function select73(expert,ledger){
 const items=[]
 for(const e of validPack(expert)){
  const k=jobKey(e),r=ledger.picks[k]
  if(!r)continue
  const receipt=ledger.runs.find(z=>z.id===r.run)
  try{
   need(receipt?.state==='VERIFIED'&&receipt.jobs.includes(k)&&hex(receipt.digest)&&r.proof===hash([receipt.digest,k,r.selection]))
   items.push(plan(e,r.selection))
  }catch{}
 }
 if(!items.length)return
 const {through,release,classificationSha,sourceSha}=expert
 return {through,release,classificationSha,sourceSha,items,digest:hash(items)}
}
