import {salesTail} from './managerCollectorTail.mjs'
import {digest} from './salesPacket.mjs'
import {gunzipSync} from 'node:zlib'
const hash=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)
const requireValid=x=>{if(!x)throw Error('CORRECTION')}
const unpack=b=>JSON.parse(gunzipSync(b,{maxOutputLength:8388608}))

// Use the same effective-date labels as the initial seed. Read only one pinned center-month.
export function seedDayReader(vault,labels=()=>[]){
 const {files}=vault.get('index')
 return ({base,date,center})=>{
  requireValid(base==='source/'+date.slice(0,7)+'/'+center&&hash(files[base]))
  const matches=vault.get(base,files[base]).filter(x=>x.date===date&&x.center===center)
  requireValid(matches.length===1)
  const [{blob,chk,n,total}]=matches
  const rows=unpack(Buffer.from(blob,'base64'))
  requireValid(rows.length===n&&rows.reduce((s,r)=>s+r[2],0)===total)
  const dims={province:new Map(),district:new Map(),brand:new Map(),channel:new Map(),type:new Map()}
  for(const [id,,value,,province,district] of rows){
   const [channel,brand,type]=labels(id,center,date)
   for(const [k,v] of Object.entries({province,district,brand,channel,type})){
    const label=v||'미분류'
    dims[k].set(label,(dims[k].get(label)||0)+value)
   }
  }
  return {date,center,chk,amount:total,dims:Object.fromEntries(Object.entries(dims).map(([k,v])=>[k,[...v]]))}
 }
}

// Collector only. verifyEvidence consults the independent approval/source ledger.
// readSeedDims loads the original verified, dated breakdown for a single seed day.
export async function correctDay({store,ready,day,proof,verifyEvidence,readSeedDims}){
 try{
  day=structuredClone(day)
  requireValid(!day.cachedMonth&&Array.isArray(day.rows)&&Number.isSafeInteger(day.amount)&&day.amount>=0)
  const head=await store.head()
  const {center,date,version,amount,rows}=day
  const k=date+'/'+center,old=head.days[k],prev=head.totals[k],id=digest(day)
  requireValid(old&&prev&&head.published===head.version&&head.review===head.staged)
  if(old.id===id)return 'NO_CHANGE'
  requireValid(hash(proof.evidence)&&hash(version)&&hash(old.id)&&old.version!==version)
  const binding={source:'FreshOn MIS',previous:head.version,previousDay:old.id,day:id,date,center,version,amount,count:rows.length,evidence:proof.evidence}
  requireValid(proof.previous===head.version&&proof.previousDay===old.id&&proof.day===id)
  requireValid(await verifyEvidence({...binding})===true)
  const month=date.slice(0,7)+'/'+center
  const bucket=structuredClone(head.months[month]||{})
  let dims
  if(old.base){
   const seed=await readSeedDims({date,center,base:old.base})
   requireValid(seed.date===date&&seed.center===center&&digest([head.baseVersion,k,seed.chk])===old.id&&seed.amount===prev.amount)
   dims=seed.dims
  }else{
   const summary=unpack(await store.read(old.aggregate))
   requireValid(summary.center===center&&summary.date===date&&summary.amount===prev.amount&&summary.version===old.version&&old.aggregate.endsWith('/'+digest(summary)+'.gz'))
   dims=summary.dims
  }
  for(const name of ['province','district','channel','brand','type']){
   const map=new Map(bucket[name])
   let sum=0
   for(const [label,value] of dims[name]){
    requireValid(Number.isSafeInteger(value)&&value>=0&&map.has(label)&&map.get(label)>=value)
    sum+=value
    const remaining=map.get(label)-value
    if(remaining)map.set(label,remaining)
    else map.delete(label)
   }
   requireValid(sum===prev.amount)
   bucket[name]=[...map]
  }
  const days={...head.days},recent={...head.recent}
  delete days[k];delete recent[k]
  const adapter={...store,
   head:()=>({...head,days,recent,months:{...head.months,[month]:bucket}}),
   async swap(expected,next){
    requireValid(expected===binding.previous&&next.days[k].id===id&&next.version===next.published)
    const packet=unpack(await store.read(next.review))
    requireValid(packet.ready&&packet.version===next.version)
    for(const w of Object.values(packet.windows)){
     requireValid(w.complete)
     for(const name of ['amount','assigned','pending','excluded','vehicles','stops']){
      const total=Object.values(next.totals).reduce((s,t)=>t.date>=w.start&&t.date<=w.end?s+t[name]:s,0)
      requireValid(w.available[name]===total)
     }
    }
    requireValid(await verifyEvidence({...binding})===true)
    const gate=await ready()
    requireValid(gate.requiredPublished===true&&gate.lockHeld===false&&gate.coordinateIdle===true&&!gate.officialBusy&&gate.until>Date.now()+15000&&gate.rssMiB>0&&gate.rssMiB<320)
    return store.swap(expected,{...next,corrections:{...head.corrections,[k]:binding}})
   }}
  return await salesTail({store:adapter,ready:async()=>{
   const state=await ready()
   return {...state,officialBusy:state.officialBusy||state.lockHeld!==false||!(state.until>Date.now()+15000)}
  }})(day)
 }catch{return 'REVISION_REVIEW'}
}
