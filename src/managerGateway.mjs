import {digest} from './salesPacket.mjs'
import {approvedNaver} from './managerNaverInput.mjs'
import {scope} from './salesAccess.mjs'
import {historyWindow} from './managerHistory.mjs'
import {period} from '../public/opsmap/sales/engine.mjs'
import {projectedRange} from './managerProjection.mjs'
import {gzipSync,gzip} from 'node:zlib'
import {promisify} from 'node:util'
const compress=promisify(gzip)
import {managerTemplate} from '../scripts/manager-template.mjs'
import {readFileSync} from 'node:fs'
const centers=['오산','영남','호남']
function shell({index,version,channels,naver},assigned){
 const asOf=index.end,day=date=>(assigned?[assigned]:centers).map(c=>{
  const d=index.summary.find(t=>t.date===date&&t.center===c)
  if(!d)throw Error('INCOMPLETE')
  return [c,d.amount,d.assigned,d.pending,d.excluded,d.vehicles,d.stops]
 })
 const geo=f=>JSON.parse(readFileSync(new URL('../public/opsmap/assets/franchise-boundaries-v1/'+f+'.json',import.meta.url)))
 const shapes={all:geo('national')}
 shapes.all.forEach(([name],i)=>shapes[name]=geo('province-'+(i+1)))
 const pack={data:[],totals:[{date:asOf}]}
 const data={naver:!!naver,assigned,classification:!assigned&&!!channels,history:{version},pack,shapes,asOf,latest:day(asOf),prior:day(new Date(Date.parse(asOf)-86400000).toISOString().slice(0,10)),stamp:version,centerVersion:version,sample:[],samples:[],plus:[]}
 return managerTemplate(gzipSync(JSON.stringify(data)).toString('base64'),true)
}
// Isolated transport boundary. A trusted route supplies the authenticated staff session.
export function managerGateway({verify,source,approved,head,cold,now=Date.now,rss=()=>process.memoryUsage().rss/1048576}){
 let inFlight=0,bytes=0
 const cache=new Map(),pending=new Map(),queue=[],active=new Map()
 let timer,limited=false,since=null
 const warm=new Map()
 function pressure(){
  const n=rss()
  if(!Number.isFinite(n)||n>=432){clear();limited=true;since=null;throw Error('BUSY')}
  if(n>=384){limited=true;since=null}
  if(limited&&n<368){
   since??=now()
   if(now()-since>=30000){limited=false;since=null}
  }else since=null
  return limited
 }
 function clear(){
  cache.clear();warm.clear();bytes=0
 }
 function checkPressure(){
  if(pressure())throw Error('BUSY')
 }
 async function enter(id){
  checkPressure()
  if((active.get(id)||0)>=2||queue.length>=16)throw Error('BUSY')
  active.set(id,(active.get(id)||0)+1)
  if(inFlight<4){inFlight++;return}
  await new Promise((resolve,reject)=>{
   const wake=()=>{clearTimeout(timeout);resolve()}
   const timeout=setTimeout(()=>{
    queue.splice(queue.indexOf(wake),1);release(id,false);reject(Error('BUSY'))
   },3000)
   queue.push(wake)
  })
 }
 function release(id,occupied=true){
  if(active.get(id)===1)active.delete(id)
  else active.set(id,active.get(id)-1)
  if(occupied){
   if(queue.length)queue.shift()()
   else inFlight--
  }
 }
 async function single(key,make){
  clearTimeout(timer)
  timer=setTimeout(clear,60000);timer.unref()
  if(cache.has(key))return cache.get(key)
  if(!pending.has(key))pending.set(key,make().then(text=>{
   const size=Buffer.isBuffer(text)?text.length:2*text.length
   if(size<=4194304){
    while(bytes+size>4194304||cache.size>=12){
     const k=cache.keys().next().value
     for(const [id,x] of warm)if(x.slot===k)warm.delete(id);bytes-=(Buffer.isBuffer(cache.get(k))?1:2)*cache.get(k).length;cache.delete(k)
    }
    cache.set(key,text);bytes+=size
   }
   return text
  }).finally(()=>pending.delete(key)))
  return pending.get(key)
 }
 return async(session,body,wire=false)=>{
  const q=body?.query||{}
  const channel=q.action==='classification'
  const action=channel?'summary':q.action||((q.path?.length===2)?'detail':'summary')
  if(!['summary','detail','excel','pdf'].includes(action)||q.action&&!channel&&!['excel','pdf'].includes(action))throw Error('REQUEST')
  if(body&&(!q.action&&(!['day','week','month','year','cumulative'].includes(q.kind)||typeof q.end!=='string')&&q.path!==undefined||q.filters!==undefined&&(!q.filters||Array.isArray(q.filters)||typeof q.filters!=='object')))throw Error('REQUEST')
  let person,assigned
  const guard=async()=>{
   const id=await verify(session)
   const center=id?.grants?.includes('sales.all')?undefined:id?.centers?.length===1?id.centers[0]:undefined
   if(center&&(!centers.includes(center)||channel||body&&!q.action&&q.filters?.center!==center||q.filters?.center&&q.filters.center!==center))throw Error('SALES_DENIED')
   assigned=center
   person??=scope(id,{action:"summary",dimension:"province",center})
   return scope(id,{action,center,dimension:action==='excel'?'code':'province'})
  }
  const actor=await guard()
  if(q.filters&&Object.keys(q.filters).some(k=>k!=='channel'&&k!=='center')||
     q.filters?.center!=null&&!centers.includes(q.filters.center)||q.filters?.channel!=null&&q.filters.channel!=='네이버')throw Error('SCOPE')
  const limitedNow=pressure()
  const preferCold=cold&&head&&wire==='gzip'&&(!body||(!q.filters?.center||assigned)&&(!q.action||channel||q.action==='excel'||q.action==='pdf')&&!q.start&&!q.prevStart&&!q.prevEnd&&!q.path?.length&&(!q.comparison||q.comparison==='default'))
  if(limitedNow||preferCold)try{
   const shellQuery=assigned?{kind:'shell',center:assigned}:null
   // Under pressure never call the vault, recompute, or look up a new opinion.
   if(!body&&cold&&head&&wire==='gzip'){
    const h=await head(shellQuery||{})
    if(!h?.version||h.stale)throw Error('REVISION')
    const file=await single('cold-shell-'+digest([h.version,h.naverRevision,assigned]),async()=>{
     const data=await cold.read(h,shellQuery)
     if(!data||data.length>4194304)throw Error('BUSY')
     return data
    })
    if(!file||file.length>4194304)throw Error('BUSY')
    const next=await head(shellQuery||{})
    if(next?.version!==h.version||next.stale||next.naverRevision!==h.naverRevision||actor!==await guard())throw Error('REVOKED')
    pressure()
    return file
   }
   if(!body||!head||q.prevStart||q.prevEnd||wire!=='gzip'||q.path?.length||q.start||q.comparison&&q.comparison!=='default'||Object.keys(q.filters||{}).some(k=>k!=='channel'&&k!=='center'))throw Error('BUSY')
   // Browser-side exports need only a fresh authorization, never a new aggregation.
   if(q.action==='excel'||q.action==='pdf'){
    const h=await head({action:q.action})
    if(h?.version!==body.version||h.stale||actor!==await guard())throw Error('REVOKED')
    return {ok:true}
   }
   if(q.action&&!channel)throw Error('BUSY')
   const key=JSON.stringify([body.version,q.kind,q.end,q.filters?.center,q.filters?.channel])
   const hit=!assigned&&warm.get(key)
   if(!hit&&cold){
    if(!channel&&!['day','week','month','year','cumulative'].includes(q.kind))throw Error('REQUEST')
    const params=channel?{kind:'classification'}:{kind:q.kind,end:q.end,channel:q.filters?.channel,center:q.filters?.center}
    const h=await head(params)
    if(!h?.version||h.version!==body.version||h.stale||params.channel&&!h.naverRevision)throw Error('REVISION')
    const slot='cold-ready-'+digest([key,params,h.naverRevision,h.approval])
    const repeat=!channel&&!params.channel&&q.reuse&&!h.approval&&cache.has(slot)&&
     q.reuse===JSON.stringify([h.version,q.kind,historyWindow(q,period),assigned?[assigned]:centers,assigned,false,undefined,undefined])
    const b=repeat?await compress(JSON.stringify({version:h.version,reuse:q.reuse})):await single(slot,async()=>{
     const data=await cold.read(h,params)
     if(!data||data.length>196608)throw Error('BUSY')
     return data
    })
    if(!b||b.length>196608)throw Error('BUSY')
    const next=await head(params)
    if(next?.version!==h.version||next.stale||next.approval!==h.approval||next.naverRevision!==h.naverRevision||actor!==await guard())throw Error('REVOKED')
    pressure()
    return b
   }
   if(!hit||!cache.has(hit.slot)||hit.bytes.length>196608)throw Error('BUSY')
   {
    const current=await head({kind:q.kind,end:q.end,channel:q.filters?.channel,center:q.filters?.center})
    if(q.filters?.channel&&(!current?.naverRevision||current.naverRevision!==hit.naverRevision))throw Error('REVISION')
    if(current?.version!==body.version||current.stale||current.approval!==hit.approval||actor!==await guard())throw Error('REVOKED')
    pressure()
    return hit.bytes
   }
  }catch(e){
   // Only a missing prepared object can fall through. Never bypass a failed revision or grant check.
   if(limitedNow||e.message!=='BUSY'||pressure())throw e
  }

  await enter(person)
  try{
   checkPressure()
   if(body&&body.version&&actor!==await guard())throw Error('REVOKED')
   const src=await source()
   const {index,version,read,stale=false}=src
   if(body&&body.version!==version)throw Error('REVISION')
   let out
   if(!body)out=shell(src,assigned)
   else if(channel){
    if(!src.channels)throw Error('UNAVAILABLE')
    out=wire==='gzip'?await compress(JSON.stringify({version,channels:src.channels})):JSON.stringify({version,channels:src.channels})
   }else if(q.action)out={ok:true}
   else{
    const {path=[],filters={}}=q
    if(!Array.isArray(path)||path.length>2||path.some(x=>typeof x!=='string'||x.length>64)||q.end>index.end||
      Object.keys(filters).some(k=>k!=='center'&&k!=='channel')||('channel' in filters&&(filters.channel!=='네이버'||!src.naver))||filters.center!=null&&!centers.includes(filters.center))throw Error('SCOPE')
    const keys=filters.center?[filters.center]:centers
    const win=historyWindow(q,period)
    const range=(lo,hi)=>projectedRange(index,async ref=>{
     await new Promise(resolve=>setImmediate(resolve))
     checkPressure();return read(ref)
    },lo,hi,keys,path,path.length===2)
    let selected
    const selectNaver=()=>selected??=Promise.resolve(src.naver({win,keys,path,kind:q.start?'custom':q.kind}))
    const make=async()=>{
    if(filters.channel)return JSON.stringify({...await selectNaver(),version,stale})
    const current=await range(win.start,win.end)
    const before=win.noComparison||current.missing?null:await range(win.prevStart,win.prevEnd)
    const summary=path.length?[]:index.summary.filter(d=>keys.includes(d.center)&&d.date>=win.start&&d.date<=win.end).map(({contribution,...safe})=>safe)
    const cohorts=src.cohorts&&!current.missing?await src.cohorts({index,win,keys,path,current,before,guard:checkPressure}):null
    const totals=(start,end,center)=>{
     const days=index.summary.filter(t=>(!center||t.center===center)&&t.date>=start&&t.date<=end)
     if(days.length!==(1+(Date.parse(end)-Date.parse(start))/86400000)*(center?1:3))return null
     return ['amount','assigned','vehicles','stops'].map(k=>days.reduce((v,t)=>v+t[k],0))
    }
    const comparison=path.length?null:(assigned?[assigned]:[...centers,null]).map(c=>[c||'전체',totals(win.start,win.end,c),win.noComparison?null:totals(win.prevStart,win.prevEnd,c)])
    return JSON.stringify({current,before,summary,version,stale,comparison,cohorts,...(!path.length?{reuse:key}:{})})
    }
    const key=JSON.stringify([version,q.kind,win,keys,assigned,stale,filters.channel,filters.channel&&src.naverRevision])
    let opinion
    if(!stale&&approved&&!path.length&&!filters.center&&!filters.channel&&!q.start&&(!q.comparison||q.comparison==="default")){
     const report=await Promise.resolve().then(()=>approved({version,kind:q.kind,win})).catch(()=>null)
     if(report?.version===version&&report?.validated===true&&report.kind===q.kind&&JSON.stringify(report.win)===JSON.stringify(win))opinion=report.text
    }
    if(!stale&&filters.channel&&src.readApprovedNaver&&!filters.center&&!path.length&&!q.start&&!q.prevStart&&!q.prevEnd&&(!q.comparison||q.comparison==='default')){
     const t=await selectNaver()
     opinion=await approvedNaver(src.readApprovedNaver,{version,kind:q.kind,win:t.window,sourceDigest:t.sourceDigest,revision:src.naverRevision}).catch(()=>null)
    }
    const encoded=wire==='gzip'
    const storageKey=(encoded?'gzip':'json')+key+(opinion?digest(opinion):'')
    const encode=text=>encoded?compress(text):text
    if(!path.length&&q.reuse===key&&cache.has(storageKey))out=await encode(JSON.stringify({reuse:key,version,opinion}))
    else if(opinion)out=await single(storageKey,async()=>encode((await make()).slice(0,-1)+',"opinion":'+JSON.stringify(opinion)+'}'))
    else out=path.length||filters.channel&&!src.naverRevision?await encode(await make()):await single(storageKey,async()=>encode(await make()))
    if(!assigned&&encoded&&!stale&&!q.reuse&&!path.length&&!q.start&&(!q.comparison||q.comparison==='default')&&cache.has(storageKey)&&out.length<=196608){
     warm.set(JSON.stringify([version,q.kind,q.end,filters.center,filters.channel]),{naverRevision:src.naverRevision,slot:storageKey,bytes:out,approval:opinion?digest(opinion):null})
    }
   }
   const final=await source()
   if(version!==final.version||q.filters?.channel&&src.naverRevision!==final.naverRevision||actor!==await guard())throw Error('REVOKED')
   return body&&!q.action&&!wire?JSON.parse(out):out
  }finally{release(person)}
 }
}
