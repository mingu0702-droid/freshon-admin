// The scheduler never consumes source payloads or credentials supplied by a remote request.
import {makeInitial73,initialStart73,window73,pinned73,makeCall65,route65,reader65,unpack65,allowClock65} from './salesSignal65.mjs'
import {today65,day65,closed65,codec65,ledger65,remote65,centers65,hash65,check65,repo65,ref65,prefix65} from './salesDays65.mjs'
import {opsmapPrimaryCollector,opsmapArchiveWriteApproved} from './stageScope.js'
const reports='mingu0702-droid/freshon-sales-reports'
const say=(state,data={})=>console.info(JSON.stringify({component:'sales65',state,...data}))
const hex=x=>/^[a-f0-9]{64}$/.test(x||'')
export function validateReady65(doc,head,date){
 const {value,id}=head,day=day65(date,-1),refs=value.days[day]
 check65(doc?.schema==='ready65.2'&&doc.head===id&&doc.through===day&&doc.ready===true&&doc.autoRuns===0&&doc.publishable===false,'MISMATCH')
 check65(centers65.every(c=>closed65(value,day,refs?.[c])&&refs[c].cycleDate===date),'UNCONFIRMED')
 const bytes=Buffer.from(doc.input,'base64')
 check65(hash65(bytes)===doc.inputSha&&doc.input.length<840000,'INPUT')
 const {basis,jobs,schema}=JSON.parse(bytes)
 check65(schema==='briefInput65.2'&&basis.status==='MANAGEMENT_CLOSED'&&jobs.length===doc.conditions&&jobs.length>0,'BRIEF')
 for(const k of ['release','sourceSha','classificationSha','through'])check65(basis[k]===doc[k]&&(k==='through'||hex(doc[k])),'PIN')
 const receipts=centers65.map(center=>{
  const ref=refs[center]
  return {center,date:day,version:ref.version,proof:hash65([ref.cycle,ref.page,ref.version,day,center])}
 })
 check65(doc.closures?.length===3&&receipts.every((r,i)=>typeof doc.closures[i].zero==='boolean'&&Object.entries(r).every(([k,v])=>doc.closures[i][k]===v))&&
  !doc.closures.every(r=>r.zero)&&hash65(doc.closures)===doc.closureSha,'CLOSURE')
 if(doc.supplement!=null){
  const s=doc.supplement
  check65(hash65(s)===doc.supplementSha&&s.schema==='support65.2'&&s.source==='SERVER'&&s.ready===false&&s.publishable===false&&
   s.autoRuns===0&&s.status===basis.status&&s.basis?.status===s.status&&['through','classificationSha','sourceSha','release','inputSha','closureSha'].every(k=>s.basis[k]===doc[k]),'EVIDENCE')
 }else check65(!doc.supplementSha,'MISSING')
 // No forwarding arbitrary fields, names or additional source records.
 const stable={schema:doc.schema,through:day,release:doc.release,sourceSha:doc.sourceSha,classificationSha:doc.classificationSha,
  closureSha:doc.closureSha,closures:doc.closures,inputSha:doc.inputSha,conditions:doc.conditions,ready:true,publishable:false,autoRuns:0,
  input:bytes.toString('utf8'),supplement:doc.supplement??null,supplementSha:doc.supplementSha??null}
 check65(Buffer.byteLength(JSON.stringify(stable))<900000,'SIZE')
 return stable
}
export async function deliverReady65({env,doc,codec,active,http=fetch}){
 const writer=env.OPSMAP_PRIMARY_ARCHIVE_WRITE_TOKEN,read=env.OPSMAP_PRIMARY_ARCHIVE_READ_TOKEN
 check65(writer&&read&&writer!==read,'ACCESS')
 // Optional existing report-specific writer. Do not install a key to select the exchange.
 const dedicated=env.SFN_SALES65_BRIEF_WRITE_TOKEN
 check65(!dedicated||dedicated!==read,'ACCESS')
 const reportsWriter=dedicated||writer
 const job=hash65([doc.inputSha,doc.supplementSha,doc.closureSha])
 async function api(channel,repo,path,body,optional=false,stage='REPOSITORY'){
  const url='https://api.github.com/repos/'+repo+path
  const r=await http(url,{redirect:'error',signal:AbortSignal.timeout(18000),method:body?'PUT':'GET',
   headers:{'User-Agent':'opsmap-management-ready',Authorization:'Bearer '+(repo===reports?reportsWriter:body?writer:read),Accept:'application/vnd.github+json',...(body?{'Content-Type':'application/json'}:{})},
   ...(body?{body:JSON.stringify(body)}:{})})
  check65(!r.redirected&&(!r.url||r.url===url),'LOCATION')
  // 경로·응답 본문·계정은 남기지 않는다. 파일 사전 확인과 저장 후 확인 실패를 구별한다.
  if(!r.ok){
   await r.body?.cancel?.().catch(()=>{})
   if(optional&&stage==='PROBE'&&r.status===404)return null
   say('BRIEF_GITHUB_STAGE',{channel,stage:body?'CREATE':stage,status:r.status,missingBeforeCreate:false})
   // Do not duplicate an acknowledged write, retry a rate limit elsewhere, or interpret a
   // provenance failure or the active-ledger callback's errors as route unavailability.
   const denied=[401,403,404].includes(r.status)&&stage!=='READBACK'&&
    !r.headers?.get?.('retry-after')&&r.headers?.get?.('x-ratelimit-remaining')!=='0'
   throw Object.assign(Error('LEDGER65_GITHUB_'+r.status),{routeUnavailable70:denied})
  }
  let n=0
  const chunks=[]
  for await(const b of r.body){n+=b.length;check65(n<=1550000,'LIMIT');chunks.push(b)}
  return JSON.parse(Buffer.concat(chunks))
 }
 const store=async(repo,branch,name,sealed)=>{
  const channel=sealed?'ARCHIVE_SEALED':repo===reports?'REPORTS_PRIVATE':'PRIVATE_EXCHANGE'
  const call=(...args)=>api(channel,repo,...args)
  const meta=await call('')
  check65(meta.private===true&&meta.full_name===repo&&!meta.archived&&meta.default_branch&&meta.default_branch!==branch,'PRIVATE')
  const path='/contents/'+name
  const readBack=async(stage='PROBE')=>{
   const item=await call(path+'?ref='+encodeURIComponent(branch),null,true,stage)
   if(!item)return false
   check65(item.path===name&&item.encoding==='base64'&&item.type==='file','FILE')
   const bytes=Buffer.from(item.content,'base64')
   check65(item.size===bytes.length&&hash65(sealed?codec.open(name,bytes):JSON.parse(bytes))===hash65(doc),'READBACK')
   return true
  }
  const exists=await readBack()
  if(!exists){
   // Contents 404 may also mean an absent branch. Never create or change branches.
   const ref=await call('/git/ref/heads/'+branch,null,false,'BRANCH')
   check65(ref.ref==='refs/heads/'+branch&&ref.object?.type==='commit'&&/^[0-9a-f]{40}$/.test(ref.object.sha),'BRANCH')
   await active()
   const bytes=sealed?codec.seal(name,doc):Buffer.from(JSON.stringify(doc))
   await call(path,{message:'Queue verified management brief '+doc.through,branch,content:bytes.toString('base64')})
   check65(await readBack('READBACK'),'MISSING')
  }
  await active()
  return {job,existing:exists,channel}
 }
 const name='integrated65/ready/'+doc.through+'/'+job+'.json'
 const report=()=>store(reports,'review/integrated65',name,false)
 const exchange=()=>store(repo65,'review/toobi-integrated65',name,false)
 for(const send of dedicated&&dedicated!==writer?[report,exchange]:[exchange,report]){
  try{return await send()}
  catch(error){
   if(error?.routeUnavailable70!==true)throw error
   say('BRIEF_WRITE_UNAVAILABLE',{reason:error.message})
  }
 }
 return store(repo65,ref65,prefix65+'ready/'+job+'.bin',true)
}
let inflight
export function notify65(env,source){
 if(source==='INITIAL_CHECK'){
  if(!keys73.has(env)||initials73.has(env)||!initialStart73()||inflight)return Promise.resolve(false)
  initials73.add(env)
  return asyncNotice65(env,source).catch(()=>{say('GPT73_INITIAL_HELD',{autoRuns:0});return false})
 }
 if(inflight)return inflight
 inflight=asyncNotice65(env,source).catch(e=>{
  say('READY_HOLD',{source,reason:/^LEDGER65_[A-Z_0-9]+$/.test(e.message)?e.message:'SERVICE'})
  return false
 }).finally(()=>{inflight=null})
 return inflight
}
async function asyncNotice65(env,source){
 check65(opsmapPrimaryCollector(env)&&opsmapArchiveWriteApproved(env)&&env.SFN_SALES65_PAUSE!=='1','SCOPE')
 const codec=codec65(env.OPSMAP_SHADOW_POSTAL_ASSET_KEY_B64),initial=source==='INITIAL_CHECK',date=initial?'2026-12-30':today65(),at=Date.now()
 try{
  const ledger=ledger65(remote65({read:env.OPSMAP_PRIMARY_ARCHIVE_READ_TOKEN}),codec)
  const head=await ledger.head(),day=day65(date,-1)
  const left=centers65.filter(c=>!closed65(head.value,day,head.value.days[day]?.[c]))
  if(!head.id||left.length){say('CLOSE_INCOMPLETE',{date,source,left:left.length});return false}
  const x=initial?makeInitial73(env,head.id):makeCall65(env,head.id)
  const r=await fetch(reader65+route65,{method:'POST',body:JSON.stringify(x),redirect:'error',signal:AbortSignal.timeout(144000),
   headers:{'Content-Type':'application/json','User-Agent':'opsmap-sales65'}})
  check65(r.status===200&&r.url===reader65+route65&&!r.redirected,'PREPARE_'+r.status)
  let n=0;const parts=[]
  for await(const b of r.body){n+=b.length;check65(n<=980000,'LIMIT');parts.push(b)}
  const verified=unpack65(env,x,Buffer.concat(parts))
  const active=async()=>check65((await ledger.head()).id===head.id,'HEAD_CHANGED')
  const doc=validateReady65(verified,head,date)
  if(initial){
   check65(window73()&&doc.inputSha===pinned73&&doc.through==='2026-12-29','INITIAL_MISMATCH')
   return await afterClosed73(env,source,head.id,doc,verified.expert73)
  }
  void afterClosed73(env,source,head.id,doc,verified.expert73).catch(()=>say('GPT73_HELD'))
  const trace=await deliverReady65({env,doc,codec,active})
  say('READY_READBACK',{source,day,conditions:doc.conditions,inputSha:doc.inputSha,extra:!!doc.supplementSha,...trace,ms:Date.now()-at,autoRuns:0})
  return true
 }finally{codec.close()}
}
export function registerReady65(app,express,env,clock,key73){
 if(!opsmapPrimaryCollector(env)||!opsmapArchiveWriteApproved(env))return
 attach73(env,key73)
 void import('./gpt73/collector.mjs').then(m=>m.mountAdvice73(app,express,env,key73)).catch(()=>say('ASSISTANT73_HELD'))
 let last=0
 app.post(route65,express.json({limit:'1kb',inflate:false}),async(req,res)=>{
  res.set('Cache-Control','no-store')
  if(!allowClock65(req.body,clock)||req.body.at<=last||req.body.at-last<240000)return res.status(403).end()
  last=req.body.at
  say('CLOCK_READY_CHECK',{at:new Date(last).toISOString()})
  const saved=await notify65(env,'CLOCK_0715')
  return res.status(saved?204:503).end()
 })
}

// Only an approved collector creates this association. The shared environment passed to
// capture, map, transport and worker processes never contains the API credential.
const keys73=new WeakMap(),initials73=new WeakSet()
const gateReasons73=new Set(['KEY_MISSING','GRANT_EXPIRED','GRANT_PENDING','ELIGIBLE'])
function attach73(env,key){
 if(keys73.has(env))return
 const configured=typeof key==='string'&&Boolean(key.trim())
 keys73.set(env,configured?key:undefined)
 void import('./gpt73/collector.mjs').then(async ({gate73})=>{
  const {ok,reason}=await gate73(keys73.get(env))
  say('GPT73_GATE',{configured,eligible:configured&&ok===true,reason:gateReasons73.has(reason)?reason:'HELD'})
  if(configured&&ok===true&&initialStart73())setTimeout(()=>{void notify65(env,'INITIAL_CHECK')},2000).unref()
 }).catch(()=>say('GPT73_GATE',{configured,eligible:false,reason:'MODULE_UNAVAILABLE'}))
}
function checkedExpert73(packet,doc){
 const same=['through','release','sourceSha','classificationSha']
 if(packet?.version!==1||!same.every(k=>packet[k]===doc[k])||!Array.isArray(packet.items)||!packet.items.length||packet.items.length>16)return
 const {jobs,basis}=JSON.parse(doc.input)
 if(basis.status!=='MANAGEMENT_CLOSED'||!same.every(k=>basis[k]===doc[k])||jobs.length!==doc.conditions||jobs.length>16)return
 const dates=['kind','lo','hi','bl','bh','c','t','p','q','confirmed']
 const match=(x,y)=>dates.every(k=>x?.[k]===y?.[k])
 const items=[]
 for(const item of packet.items){
  const s=item?.scope
  if(!s||!['day','week','month','year'].includes(s.kind)||s.hi!==doc.through||!['','오산','영남','호남'].includes(s.c)||
   s.t!==''||s.p!==''||s.q!==''||s.confirmed!==false||s.fleet&&s.fleet!=='all'||packet.items.filter(i=>match(i?.scope,s)).length!==1)continue
  const matches=jobs.filter(j=>match(j.scope,s))
  if(matches.length!==1||matches[0].scope.fleet!=='all')continue
  const job=matches[0],m=item.metrics
  const {stamp,proof,stable73,candidates}=item
  if(![stamp,proof,stable73].every(v=>typeof v==='string'&&hex(v))||!Array.isArray(candidates)||!candidates.length||candidates.length>40)continue
  const metrics={},rows=['amount','assigned','routes','stops']
  if(!rows.every(k=>{
   const src=k==='stops'?'drops':k,pair=m?.[k]
   if(!Array.isArray(pair)||pair.length!==2||!pair.every(Number.isSafeInteger)||pair[0]!==job.current?.[src]||pair[1]!==job.previous?.[src])return false
   metrics[k]=pair
   return true
  }))continue
  if(!candidates.every((entry,i)=>entry?.id===hash65([stamp,proof,stable73,i])))continue
  // Only comparison dimensions and verified fields. No READY input, token or raw rows.
  const scope=Object.fromEntries(dates.map(k=>[k,s[k]]))
  items.push({scope,stamp,proof,stable73,metrics,...(item.deep73?{deep73:item.deep73}:{}),...(item.years?{years:item.years}:{}),candidates:candidates.map(({id,topic,block,signal,rank,facts})=>({id,topic,block,signal,rank,facts}))})
 }
 if(items.length)return {version:1,through:doc.through,release:doc.release,classificationSha:doc.classificationSha,sourceSha:doc.sourceSha,items,
  ...(packet.organization===undefined?{}:{organization:packet.organization})}
}
async function afterClosed73(env,source,head,doc,packet){
 if(!keys73.has(env)||!['CLOSE_06','CLOCK_0715','INITIAL_CHECK'].includes(source))return false
 let codec
 try{
  const expert73=checkedExpert73(packet,doc)
  if(!expert73){say('GPT73_NO_MATCH');return false}
  const {gate73,run73}=await import('./gpt73/collector.mjs')
  const key=keys73.get(env)
  if(!key||(await gate73(key)).ok!==true){say('GPT73_SERVER_ONLY',{conditions:expert73.items.length});return false}
  const ledgerKey=env.OPSMAP_SHADOW_POSTAL_ASSET_KEY_B64
  codec=codec65(ledgerKey)
  const ledger=ledger65(remote65({read:env.OPSMAP_PRIMARY_ARCHIVE_READ_TOKEN}),codec)
  const active=async()=>check65((await ledger.head()).id===head&&(source!=='INITIAL_CHECK'||window73()),'HEAD_CHANGED')
  await active()
  await run73({expert73,active,ledgerKey,key,token:env.OPSMAP_PRIMARY_ARCHIVE_WRITE_TOKEN,read:env.OPSMAP_PRIMARY_ARCHIVE_READ_TOKEN,trigger:source})
  return true
 }catch{say('GPT73_HELD');return false}
 finally{codec?.close()}
}
