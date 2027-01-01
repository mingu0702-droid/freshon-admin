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
 if(source==='CLOSE_06'||source==='CLOCK_0715')void morning74(env).then(info=>say('REPORT_SNAPSHOT74',info),()=>say('REPORT_SNAPSHOT_HELD74'))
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
  if(doc.conditions===16&&doc.supplement&&verified.expert73)void (async()=>{
   const {inputSha,closureSha,supplement,supplementSha,through}=doc
   const {organization,...expert73}=verified.expert73
   check65(checkedExpert73(expert73,doc)?.items?.length===16,'EXPERT')
   const x={policy:'analysis-v1',head:head.id,through,inputSha,closureSha,supplement,supplementSha,expert73}
   check65(Buffer.byteLength(JSON.stringify(x))<256000,'SIZE')
   const res=await morning74(env,x)
   say('ANALYSIS_CACHE74',{through,result:res.state,size:res.size})
  })().catch(()=>say('ANALYSIS_CACHE_HELD74'))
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

import {createHash as hashMorning74} from 'node:crypto'
async function morning74(env,bundle=null){
 const createHash=hashMorning74
 const file74=prefix65+(bundle?'report74/analysis-v1.bin':'report74/verified.bin')
const policy74='daily-route-stop-74.1'
const sha74=b=>createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex')
const fields74=['amount','assigned','vehicles','stops']
function daily74(e,i){
 if(e.noDispatch){
  check65(e.noDispatch.verified&&e.noDispatch.proof?.state==='ZERO_VERIFIED'&&e.noDispatch.proof.centerKey===['osan','yeongnam','honam'][i],'ZERO')
  return [0,0,0,0]
 }
 if(e.proof){check65(proofOK(e.proof,e.date,e.center,e.version)&&!e.payload,'ZERO_PROOF');return [0,0,0,0]}
 const x=parseHistoryPage(e.payload,e.date,e.center,id=>id)
 check65(x?.rows.length,'EMPTY')
 const routes=new Set(),pairs=new Set(),seen=new Set()
 let b=0,a=0
 for(const row of x.rows){
  const [id,r,v]=row,key=JSON.stringify(row)
  check65(!seen.has(key),'DUPLICATE');seen.add(key);a+=v
  if(classify(r,e.center)[1]!=='assigned')continue
  b+=v;routes.add(r);pairs.add(id+'/'+r)
 }
 check65(a===x.amount&&b<=a&&routes.size<4096,'TOTAL')
 return [a,b,routes.size,pairs.size]
}
const sum74=xs=>fields74.map((_,i)=>xs.reduce((s,x)=>s+x[i],0))
function periods74(days,through){
 const week=day65(through,-((new Date(through).getUTCDay()+6)%7))
 const out={}
 for(const [kind,lo] of Object.entries({day:through,week,month:through.slice(0,7)+'-01',year:through.slice(0,4)+'-01-01',priorDay:day65(through,-7),priorWeek:day65(week,-7)})){
  const hi=kind.startsWith('prior')?day65(through,-7):through
  if(!days[lo])continue
  const groups=[[],[],[]]
  for(let d=lo;d<=hi;d=day65(d,1)){
   check65(!!days[d],'GAP')
   for(let i=0;i<3;i++)groups[i].push(days[d][i].v)
  }
  const c=groups.map(sum74)
  out[kind]={lo,hi,values:[sum74(c),...c]}
 }
 return out
}
async function build74(db,head,old){
 const days={},v=head.value;let confirmed,through,read=0,carried=0,open=false
 for(const d of Object.keys(v.days).filter(d=>d>'2026-12-26').sort()){
  if(d!==day65(through||'2026-12-26',1)||!centers65.every(c=>v.days[d][c]))break
  const refs=v.days[d]
  open||=!centers65.every(c=>closed65(v,d,refs[c]))
  if(!open)confirmed=d
  through=d;days[d]=[]
  for(const [i,c] of centers65.entries()){
   const r=refs[c],last=old?.days?.[d]?.[i]
   if(last?.page===r.page&&old.policy===policy74){days[d].push(last);carried++;continue}
   check65(process.memoryUsage.rss()<370*1048576,'RSS')
   const e=await db.page(d,c,r)
   check65(hash65(e)===r.page&&e.observedAt===r.at&&e.version===r.version,'SOURCE')
   days[d].push({page:r.page,at:r.at,v:daily74(e,i)});read++
  }
 }
 check65(through&&confirmed&&(!old||old.confirmed<=confirmed&&old.through<=through),'NO_REGRESSION')
 const doc={policy:policy74,classification:'all-types-unfiltered',head:head.id,ledger:hash65(v),through,confirmed,days,created:new Date().toISOString(),closed:periods74(days,confirmed),latest:periods74(days,through)}
 return {doc,read,carried}
}
function verified74(envelope){
 const x=envelope?.doc
 if(bundle){
  check65(x?.policy==='analysis-v1'&&hash65(x)===envelope.digest&&x.expert73?.items?.length===16&&x.expert73.through===x.through&&hash65(x.supplement)===x.supplementSha&&x.supplement.basis.inputSha===x.inputSha&&x.supplement.basis.closureSha===x.closureSha,'ANALYSIS')
  return x
 }
 check65(x?.policy===policy74&&hash65(x)===envelope.digest&&x.confirmed<=x.through&&Date.parse(x.created)<=Date.now()+60000,'VERSION')
 for(const [d,rows] of Object.entries(x.days)){
  check65(rows.length===3&&rows.every(r=>/^[0-9a-f]{64}$/.test(r.page)&&r.v.length===4&&r.v.every(n=>Number.isSafeInteger(n)&&n>=0)&&r.v[0]>=r.v[1]),'VALUES')
 }
 for(const [key,date] of [['closed',x.confirmed],['latest',x.through]])check65(hash65(periods74(x.days,date))===hash65(x[key])&&x[key].day.hi===date,'RECONCILE')
 return x
}
async function snapshot74(env,publish=false,http=fetch){
 const start=Date.now(),codec=codec65(env.OPSMAP_SHADOW_POSTAL_ASSET_KEY_B64)
 const read=env.OPSMAP_PRIMARY_ARCHIVE_READ_TOKEN,write=publish&&env.OPSMAP_PRIMARY_ARCHIVE_WRITE_TOKEN
 const get=async(path,body)=>{
  const url='https://api.github.com/repos/'+repo65+path
  const r=await http(url,{redirect:'error',method:body?'PUT':'GET',signal:AbortSignal.timeout(body?12000:publish?8500:2200),headers:{Authorization:'Bearer '+(body?write:read),'User-Agent':'opsmap-report','Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})})
  if(!body&&path&&r.status===404)return null
  check65(r.ok&&(!r.url||r.url===url)&&!r.redirected,'REMOTE')
  let n=0;const parts=[]
  for await(const b of r.body){n+=b.length;check65(n<900000,'LIMIT');parts.push(b)}
  return JSON.parse(Buffer.concat(parts))
 }
 const path='/contents/'+file74
 async function current(){
  const item=await get(path+'?ref='+encodeURIComponent(ref65))
  if(!item)return {}
  const bytes=Buffer.from(item.content,'base64')
  check65(item.type==='file'&&item.path===file74&&bytes.length===item.size&&item.size<500000&&sha74(bytes)===item.sha,'FILE')
  return {doc:verified74(codec.open(file74,bytes)),sha:item.sha,size:bytes.length}
 }
 try{
  check65(read&&(!publish||write&&read!==write),'ROLE')
  const old=await current()
  if(!publish)return old.doc
  const repo=await get('')
  check65(repo.private&&repo.full_name===repo65&&!repo.archived&&repo.default_branch!==ref65,'PRIVATE')
  const db=ledger65(remote65({read,fetchImpl:http}),codec),head=await db.head()
  if(bundle)check65(bundle.head===head.id&&(!old.doc||old.doc.through<=bundle.through),'CHANGED')
  if(old.doc?.head===head.id&&(!bundle||hash65(old.doc)===hash65(bundle)))return {state:'REUSED',size:old.size}
  const {doc,read:reads,carried}=bundle?{doc:bundle}:await build74(db,head,old.doc)
  const body={doc,digest:hash65(doc)}
  verified74(body)
  const bytes=codec.seal(file74,body)
  check65(bytes.length<500000&&hash65(verified74(codec.open(file74,bytes)))===body.digest&&(await db.head()).id===head.id,'CHANGED')
  await get(path,{message:'Persist verified report overview '+doc.through,branch:ref65,content:bytes.toString('base64'),...(old.sha?{sha:old.sha}:{})})
  const saved=await current()
  check65(saved.sha===sha74(bytes)&&hash65(saved.doc)===body.digest,'READBACK')
  return {state:'SAVED',reads,carried,size:bytes.length,through:doc.through,confirmed:doc.confirmed,ms:Date.now()-start}
 }finally{codec.close()}
}



 // Private MIS review. Route spelling is evidence, not an inclusion decision.
const fail=code=>{throw Object.assign(Error(code),{reviewCode:code})}
const n=v=>{
 if(!/^-?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.0+)?$/.test(String(v??'').trim()))fail('NUMBER')
 const x=Number(String(v).replaceAll(',',''))
 if(!Number.isSafeInteger(x))fail('NUMBER')
 return x
}
const clean=s=>String(s??'').trim()

const provinces={서울:'서울특별시',경기:'경기도',인천:'인천광역시',부산:'부산광역시',대구:'대구광역시',대전:'대전광역시',세종:'세종특별자치시',광주:'광주광역시',울산:'울산광역시',강원:'강원특별자치도',충북:'충청북도',충남:'충청남도',전북:'전북특별자치도',전남:'전라남도',경북:'경상북도',경남:'경상남도',제주:'제주특별자치도'}
function region(address){
 const [a,b,c]=clean(address).split(/\s+/)
 const p=provinces[a]||Object.values(provinces).find(x=>a===x)||({'강원도':provinces.강원,'전라북도':provinces.전북})[a]
 if(!p)return ['미분류','미분류']
 const d=/^[가-힣]{1,8}[시군구]$/.test(b)?p+' '+b+(b.endsWith('시')&&/^[가-힣]{1,8}구$/.test(c)?' '+c:''):'미분류'
 return [p,d]
}
function parseHistoryPage(payload,date,center,alias){
 if(!Array.isArray(payload?.data)||payload.data.length>=3000||[payload.status,payload.statusCode].some(x=>x!=null&&String(x)!=='200'))fail('PAGE')
 const totals=[payload.totalCnt,payload.totalCount,payload.totalElements,payload.recordsTotal].filter(v=>v!=null).map(n)
 if(!payload.data.length){if(totals.some(v=>v!==0))fail('COUNT');return null}
 const rows=[],groups=new Set()
 let group,declared,amount=0,deliveries=0
 for(const x of payload.data){
  if(!x||!['false',false].includes(x.isSum)||clean(x.logCd)&&Number(x.logCd)!==Number(center)||clean(x.baecha)&&clean(x.baecha)!=='2')fail('SCOPE')
  const route=clean(x.confirmCarSeq).replace(/호(?:차)?$/,'').trim()||'미배정'
  if(!clean(x.stockDate)){
   if(clean(x.estCd)||!group||n(x.totalCnt)!==0||n(x.maechul)!==group.amount||n(x.baesongCnt)!==group.loads||clean(x.confirmCarSeq)&&!['-','소계',group.route].includes(route))fail('SUBTOTAL')
   groups.add(group.route);group=null;continue
  }
  if(clean(x.stockDate).replace(/[-.]/g,'')!==date.replaceAll('-',''))fail('DATE')
  if(!/^[A-Z]\d{1,20}$/i.test(clean(x.estCd)))fail('CUSTOMER')
  if(!Object.hasOwn(x,'confirmCarSeq')||!/^[가-힣A-Za-z0-9 ._()-]{1,24}$/.test(route)||/\d{9}/.test(route)||['-','소계','합계'].includes(route))fail('ROUTE')
  const v=n(x.maechul),loads=n(x.baesongCnt)
  if(v<0||loads<1)fail('VALUE')
  declared??=n(x.totalCnt)
  if(n(x.totalCnt)!==declared)fail('COUNT')
  if(groups.has(route)||group&&group.route!==route)fail('GROUP')
  group??={route,amount:0,loads:0}
  group.amount+=v;group.loads+=loads;amount+=v;deliveries+=loads
  rows.push([alias(clean(x.estCd).toUpperCase(),x.estName),route,v,loads,...region(x.address)])
 }
 if(totals.some(v=>v!==rows.length))fail('COUNT')
 if(group||!rows.length||rows.length!==declared||!Number.isSafeInteger(amount))fail('INCOMPLETE')
 return {rows,amount,deliveries}
}

// Applies only to the MIS delivery report. Never changes operational dispatch eligibility.
function classify(value,center,mode,nonFleet=false){
 const v=String(value??'').trim()
 const label=v.toUpperCase().replace(/[\s_.()\-]/g,'')
 if(!label||['미배정','미배차','미지정'].includes(label))return ['미배정','pending']
 if(/택배|^CJ(?:대한통운|배송|[0-9]|$)|^씨제이|^대한통운/.test(label)||/택배/.test(mode||''))return ['택배','excluded']
 if(/간선|픽업|PICKUP/.test(label)||/간선|픽업/.test(mode||''))return [label.includes('간선')||mode==='간선'?'간선':'픽업','excluded']
 if(nonFleet===true||['직송','자체배송'].includes(label)||['직송','자체배송'].includes(mode))return ['비대상','excluded']
 if(['011','오산','오산센터','osan'].includes(center)&&v.startsWith('중앙'))return ['중앙냉동','assigned']
 if(/신규|폐점/.test(label))return [label.includes('신규')?'신규':'폐점','assigned']
 const type=/^\d+$/.test(v)?'숫자':/\d+-\d+/.test(v)?'분할표기':
  v.match(/^(용인|용|HY|임시|척척|척|퀵|가평|C|주|예비|제주)/)?.[0]||'기타'
 return [type,'assigned']
}

const sha=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)
const need=(ok,code='INVALID_LEDGER')=>{if(!ok)throw Error('SALES62_'+code)}
const iso=x=>typeof x==='string'&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString()===x
const day=x=>typeof x==='string'&&/^20\d\d-\d\d-\d\d$/.test(x)&&iso(x+'T00:00:00.000Z')
const kst=t=>new Date(t+32400000).toISOString().slice(0,10)
const safe=Number.isSafeInteger
const proofOK=(x,date,center,version)=>{
 if(!Array.isArray(x)||sha(x)!==version||x[0]!==date||x[1]!==center||!hex(x[2]))return false
 if(x.length===5)return center==='011'&&new Date(date).getUTCDay()===0&&(x[3]===null||hex(x[3]))&&
  typeof x[4]==='string'&&/^[a-f0-9]{64}:(?:[a-f0-9]{64})?$/.test(x[4])
 return (x.length===6||x.length===7&&hex(x[6])&&new Date(date).getUTCDay()===0&&
  Date.parse(date)-Date.parse(x[4])===86400000)&&hex(x[3])&&day(x[4])&&x[4]!==date&&
  Math.abs(Date.parse(x[4])-Date.parse(date))<=4*86400000&&safe(x[5])&&x[5]>0&&x[5]<3000
}


 return snapshot74(env,true)
}
