// Only existing approved primary service and dispatch response. No sales handling in map requests.
import {PRIMARY_ORIGIN,opsmapPrimaryCollector,opsmapArchiveWriteApproved} from './stageScope.js'
import {codec65,remote65,ledger65,hash65,check65,day65,today65,centers65,closed65,validCycle65,driverDigest65} from './salesDays65.mjs'
import {mkdirSync,readFileSync,readdirSync,writeFileSync,unlinkSync,lstatSync} from 'node:fs'
import {join} from 'node:path'
const home=join(process.cwd(),'.dispatch-sealed65')
import {driverProof65} from './driverProof65.mjs'
const names=['osan','yeongnam','honam']
const info=(state,data={})=>console.info(JSON.stringify({component:'sales65',state,...data}))
const scope=env=>opsmapPrimaryCollector(env)&&opsmapArchiveWriteApproved(env)&&env.SFN_SALES65_PAUSE!=='1'
function compact(src,keys){
 const out={}
 for(const k of keys)if(Object.hasOwn(src,k)){
  const x=src[k]
  check65(x==null||['string','number','boolean'].includes(typeof x),'FIELD');out[k]=x
 }
 return out
}
const select=({date,center,observedAt,version,proof,payload})=>({date,center,observedAt,version,
 ...(proof?{proof}:{payload:{...compact(payload,['status','statusCode','totalCnt','totalCount','totalElements','recordsTotal']),
 data:payload.data.map(r=>compact(r,['stockDate','estCd','estName','address','logCd','baecha','confirmCarSeq','carSeq','isSum','totalCnt','maechul','baesongCnt','largeGbn']))}})})
export function hook65(env){
 if(!scope(env))return {}
 const codec=codec65(env.OPSMAP_SHADOW_POSTAL_ASSET_KEY_B64)
 mkdirSync(home,{recursive:true,mode:0o700})
 check65(!lstatSync(home).isSymbolicLink(),'DIRECTORY')
 return {stageSales(event){
  const data={...select(event),driverProof:driverProof65(event,env.OPSMAP_SHADOW_POSTAL_ASSET_KEY_B64)},name='s-'+hash65(data)+'.bin'
  writeFileSync(join(home,name),codec.seal(name,data),{flag:'wx',mode:0o600})
 },onSalesDeferred(){info('WAIT_SOURCE')}}
}
function open(env){
 check65(scope(env),'ROLE')
 const codec=codec65(env.OPSMAP_SHADOW_POSTAL_ASSET_KEY_B64)
 return {codec,ledger:ledger65(remote65({read:env.OPSMAP_PRIMARY_ARCHIVE_READ_TOKEN,write:env.OPSMAP_PRIMARY_ARCHIVE_WRITE_TOKEN}),codec)}
}
export async function flush65({codec,ledger}){
 mkdirSync(home,{recursive:true,mode:0o700});check65(!lstatSync(home).isSymbolicLink(),'DIRECTORY')
 const files=[],events=[]
 const names=readdirSync(home).filter(n=>/^s-[0-9a-f]{64}\.bin$/.test(n)).sort()
 if(!names.length)return
 // The map may also repair an earlier day in its independent 90-day window.
 // Never let a map backfill move the approved sales start backwards.
 const {value}=await ledger.head()
 const first=Object.keys(value.days).sort()[0]
 for(const name of names){
  if(events.length>=32)break
  try{
   const file=join(home,name),stat=lstatSync(file)
   check65(!stat.isSymbolicLink()&&stat.size<980000)
   const event=codec.open(name,readFileSync(file))
   check65(name==='s-'+hash65(event)+'.bin')
   if(first&&event.date<first){info('HISTORY_OUTSIDE_INCREMENT');continue}
   files.push(file);events.push(event)
  }catch{info('LOCAL_HOLD')}
 }
 if(!events.length)return
 const next=await ledger.publish([...events].sort((a,b)=>a.observedAt.localeCompare(b.observedAt)))
 for(const [i,e] of events.entries()){
  // Discard only this ephemeral spool copy after a verified durable page exists.
  const entry=next.value.days[e.date][e.center]
  if(entry.page===hash65(e)||entry.prior===hash65(e)||
     entry.digest===(e.payload?hash65(e.payload.data):e.version)&&(entry.driverDigest??null)===driverDigest65(e)){
   unlinkSync(files[i])
  }
 }
 info('REMOTE_SAVED',{pages:events.length})
}
export function pending65(value,cycle){
 const keys=Object.keys(value.days).sort(),out=[]
 if(!keys.length)return out
 for(let date=keys[0];date<cycle.date;date=day65(date,1)){
  for(const [i,c] of centers65.entries()){
   const prev=value.days[date]?.[c]
   if(closed65(value,date,prev))continue
   out.push({date,c,name:names[i]})
  }
 }
 return out
}
// Journal each center before the remote CAS. Only an authenticated retry of the same queue
// can consume a sealed closing page. Ordinary map spools cannot receive a closing proof.
export async function settle65({codec,ledger},cycle,collect){
 check65(validCycle65(cycle)&&cycle.date===today65(),'BASE')
 mkdirSync(home,{recursive:true,mode:0o700})
 check65(!lstatSync(home).isSymbolicLink(),'DIRECTORY')
 const prefix='c-'+hash65(cycle)+'-'
 const stage=event=>{
  check65(event.date<cycle.date&&event.observedAt>=cycle.started&&centers65.includes(event.center)&&!event.noDispatch,'DEFER')
  const record={cycle,event},name=prefix+hash65(record)+'.bin'
  writeFileSync(join(home,name),codec.seal(name,record),{flag:'wx',mode:0o600,flush:true})
 }
 const restore=async()=>{
  const items=[]
  for(const name of readdirSync(home).filter(n=>n.startsWith(prefix)&&/^[a-f0-9]{64}\.bin$/.test(n.slice(prefix.length))).slice(0,24)){
   try{
    const file=join(home,name),stat=lstatSync(file)
    check65(!stat.isSymbolicLink()&&stat.size>28&&stat.size<980000)
    const record=codec.open(name,readFileSync(file))
    check65(name===prefix+hash65(record)+'.bin'&&hash65(record.cycle)===hash65(cycle),'BOUND')
    items.push({file,event:record.event})
   }catch{info('CLOSE_LOCAL_HOLD')}
  }
  if(!items.length)return ledger.head()
  // Never use the last page as sole evidence for an older event with other contents.
  const next=await ledger.publish(items.map(x=>x.event).sort((a,b)=>a.observedAt.localeCompare(b.observedAt)),cycle)
  for(const {file,event} of items){
   const ref=next.value.days[event.date]?.[event.center],page=hash65(event)
   if(!closed65(next.value,event.date,ref)||ref.page!==page&&ref.prior!==page)continue
   try{unlinkSync(file)}catch{info('CLOSE_LOCAL_RETAINED')}
  }
  info('CLOSE_READBACK',{pages:items.length})
  return next
 }
 const old=await restore()
 check65(old.id&&Object.keys(old.value.days).length,'MISSING')
 const list=pending65(old.value,cycle).slice(0,6).sort((a,b)=>Number(new Date(a.date).getUTCDay()===0)-Number(new Date(b.date).getUTCDay()===0))
 if(!list.length){info('VERIFIED_NOOP');return}
 await collect(list,stage)
 const updated=await restore()
 const remaining=pending65(updated.value,cycle)
 info(remaining.length?'PARTIAL':'CHECKED',{requested:list.length,left:remaining.length})
 if(remaining.length)throw Error('LEDGER65_PARTIAL')
}
async function confirm(env,list,stage){
 const {createStageFreshonNightDispatchReader}=await import('./stageFreshonNightDispatch.js')
 const {createStageNightDispatchArchive}=await import('./stageNightDispatchArchive.js')
 const {config}=await import('./config.js')
 const {loginFreshonOverHttp}=await import('./scraper/freshonHttpSession.js')
 const origin='https://mis.freshon.co.kr'
 check65(new URL(config.freshonBaseUrl).origin===origin&&config.freshonId&&config.freshonPassword,'ORIGIN')
 const archive=createStageNightDispatchArchive({env,write:false})
 let captured
 const read=createStageFreshonNightDispatchReader({login:({signal})=>loginFreshonOverHttp({origin,userId:config.freshonId,password:config.freshonPassword,signal}),
  stageSales(event){captured={...select(event),driverProof:driverProof65(event,env.OPSMAP_SHADOW_POSTAL_ASSET_KEY_B64)}}})
 const neighbors=new Map()
 for(const {date,c,name} of list){
  if(!read.hasCapacity(new Date(date).getUTCDay()===0?2:1))break
  // A verified zero on the protected map must still be compared on the next run.
  // Reuse today's actual snapshot where it can serve as zero-check neighbour.
  captured=null
  const startedAt=new Date().toISOString()
  info('CENTER_STARTED',{date,center:c,startedAt})
  const timing=()=>({date,center:c,startedAt,finishedAt:new Date().toISOString()})
  try{
   const proof=await read(date,name,{neighbor:async()=>{
    for(const n of [-1,1,-2,2,-3,3]){
     const target=day65(date,n)
     if(target>today65())continue
     if(!neighbors.has(target))neighbors.set(target,(await archive.readDay(target))
       .filter(x=>x.date===target&&x.state==='VERIFIED'&&x.detail>0)
       .map(({date,centerKey,detail})=>({date,centerKey,detail})))
     const s=neighbors.get(target).find(r=>r.centerKey===name)
     if(s)return s
    }
   }})
   if(proof&&captured?.center===c&&captured.date===date&&proof.sourceSha256===captured.version){
    stage(captured)
    info('CENTER_STAGED',{...timing(),state:proof.state,rows:proof.detail})
   }else info('CENTER_HELD',timing())
  }catch{info('CENTER_HELD',timing())}
 }
}
let flight,scheduled,pending,attempts=0
export function finish65(env,receipt){
 if(!scope(env))return
 if(receipt&&receipt.audience===PRIMARY_ORIGIN&&(receipt.slot+9)%24===6&&receipt.date===today65()&&receipt.origin==='APPS_SCRIPT_TIME_TRIGGER'){
  const cycle={date:receipt.date,started:receipt.issuedAt,id:receipt.runId,verified:true}
  if(scheduled!==cycle.id){
   scheduled=cycle.id;pending=cycle;attempts=0;failures=0

  }
 }
 if(flight)return
 if(!pending&&!scheduled&&failures>2)return
 flight=(async()=>{
  const state=open(env)
  try{
   await flush65(state)
   if(pending&&pending.date===today65()&&failures<=2){
    const active=pending
    await settle65(state,active,(list,stage)=>{
     // Last retry may flush a CAS failure, but cannot start a third MIS session.
     check65(attempts<2,'REVIEW')
     attempts++
     return confirm(env,list,stage)
    })
    if(pending===active){
     pending=null
     // The existing 07:15 clock independently retries even after a cold restart.
     void import('./forward65.mjs').then(m=>m.notify65(env,'CLOSE_06')).catch(()=>info('NOTICE_HELD'))
    }
   }
  }finally{state.codec.close()}
 })().then(()=>{flight=null;if(pending&&pending.date===today65()&&attempts<2)finish65(env)},()=>{
   flight=null;info('SAVE_OR_CHECK_HELD')
   if(++failures<=2)setTimeout(()=>finish65(env),60000*failures).unref()
 })
}
let failures=0
