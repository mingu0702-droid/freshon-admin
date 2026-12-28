// Only existing approved primary service and dispatch response. No sales handling in map requests.
import {PRIMARY_ORIGIN,opsmapPrimaryCollector,opsmapArchiveWriteApproved} from './stageScope.js'
import {codec65,remote65,ledger65,hash65,check65,day65,today65,centers65} from './salesDays65.mjs'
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
 data:payload.data.map(r=>compact(r,['stockDate','estCd','estName','address','logCd','baecha','confirmCarSeq','carSeq','isSum','totalCnt','maechul','baesongCnt']))}})})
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
async function flush({codec,ledger}){
 mkdirSync(home,{recursive:true,mode:0o700});check65(!lstatSync(home).isSymbolicLink(),'DIRECTORY')
 const files=[],events=[]
 for(const name of readdirSync(home).filter(n=>/^s-[0-9a-f]{64}\.bin$/.test(n)).sort().slice(0,32)){
  try{
   const file=join(home,name),stat=lstatSync(file)
   check65(!stat.isSymbolicLink()&&stat.size<980000)
   const event=codec.open(name,readFileSync(file))
   check65(name==='s-'+hash65(event)+'.bin')
   files.push(file);events.push(event)
  }catch{info('LOCAL_HOLD')}
 }
 if(!events.length)return
 const next=await ledger.publish([...events].sort((a,b)=>a.observedAt.localeCompare(b.observedAt)))
 for(const [i,e] of events.entries()){
  // Discard only this ephemeral spool copy after a verified durable page exists.
  const entry=next.value.days[e.date][e.center]
  if(entry.page===hash65(e)||entry.digest===(e.payload?hash65(e.payload.data):e.version)||entry.prior===hash65(e)){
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
   if(prev?.cycle&&value.runs[prev.cycleDate]?.id===prev.cycle)continue
   out.push({date,c,name:names[i]})
  }
 }
 return out
}
async function confirm(env,ledger,cycle){
 const old=await ledger.head()
 check65(old.id&&cycle.date===today65(),'BASE')
 const list=pending65(old.value,cycle).slice(0,6).sort((a,b)=>Number(new Date(a.date).getUTCDay()===0)-Number(new Date(b.date).getUTCDay()===0))
 if(!list.length){info('VERIFIED_NOOP');return}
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
 const verified=[]
 for(const {date,c,name} of list){
  if(!read.hasCapacity())break
  // A verified zero on the protected map must still be compared on the next run.
  // Reuse today's actual snapshot where it can serve as zero-check neighbour.
  captured=null
  try{
   const proof=await read(date,name,{neighbor:async()=>{
    for(const n of [-1,1,-2,2,-3,3]){
     const target=day65(date,n)
     if(target>today65())continue
     const s=(await archive.readDay(target)).find(r=>r.centerKey===name&&r.detail>0)
     if(s)return s
    }
   }})
   if(proof&&captured?.center===c&&captured.date===date&&proof.sourceSha256===captured.version)verified.push(captured)
  }catch{info('CENTER_HELD')}
 }
 const updated=verified.length?await ledger.publish(verified,cycle):old
 if(pending65(updated.value,cycle).length||verified.length!==list.length)throw Error('LEDGER65_PARTIAL')
 info(verified.length===list.length?'CHECKED':'PARTIAL',{checked:verified.length,requested:list.length})
}
let flight,scheduled,pending,attempts=0
export function finish65(env,receipt){
 if(!scope(env))return
 if(receipt&&receipt.audience===PRIMARY_ORIGIN&&(receipt.slot+9)%24===6&&receipt.date===today65()&&receipt.origin==='APPS_SCRIPT_TIME_TRIGGER'){
  const cycle={date:receipt.date,started:receipt.issuedAt,id:receipt.runId,verified:true}
  if(scheduled!==cycle.id){
   scheduled=cycle.id;pending=cycle;attempts=0;failures=0
   const at=Date.parse(cycle.date+'T07:15:00+09:00')
   const report=async()=>{try{
    const s=open(env)
    try{const {id,value}=await s.ledger.head(),left=pending65(value,cycle).length
     check65(id&&Object.keys(value.days).length,'MISSING')
     info(left?'CHECK_REQUIRED':'LEDGER_READY',{date:cycle.date,left})
    }finally{s.codec.close()}
   }catch{info('READINESS_HELD')}}
   setTimeout(report,Math.max(0,at-Date.now())).unref()
  }
 }
 if(flight)return
 if(!pending&&!scheduled&&failures>2)return
 flight=(async()=>{
  const state=open(env)
  try{
   await flush(state)
   if(pending&&pending.date===today65()&&attempts<2){
    attempts++
    await confirm(env,state.ledger,pending)
    pending=null
   }
  }finally{state.codec.close()}
 })().then(()=>{flight=null;if(pending&&pending.date===today65()&&attempts<2)finish65(env)},()=>{
   flight=null;info('SAVE_OR_CHECK_HELD')
   if(++failures<=2)setTimeout(()=>finish65(env),60000*failures).unref()
 })
}
let failures=0
