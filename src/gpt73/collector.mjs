import {createHash,randomUUID} from 'node:crypto'
import {need,validPack,hash,jobKey,plan,groups,select73} from './common.mjs'
import {store73} from './store.mjs'

import {grant,current73,reserve73} from './caps.mjs'
const normalizeCredential=key=>key.trim().replace(/^(['"])(.+)\1$/,'$2').replace(/^Bearer +/i,'').trim()
// Only a locally observed abort BEFORE attempting transmission may release its own reservation.
async function confirmBeforeSend(db,lease,id,verify){
 const row=lease.doc.runs.at(-1)
 need(row?.id===id&&row.state==='RESERVED','JOURNAL_CONFIRM')
 try { await verify();need(nowDay(Date.now())===row.day&&current73(Date.now())?.from===row.grantStart,'DAY_TRANSITION') }
 catch(err){
  row.state='CANCELLED_BEFORE_SEND'
  row.finished=Date.now()
  row.debit=0
  row.jobs=[]
  await db.save(lease)
  throw err
 }
}
const nowDay=t=>new Date(t+32400000).toISOString().slice(0,10)
const rates={'gpt-6.3-astra':[8000,400,10000,40000],'gpt-6.2-sol':[2000,100,2500,10000]} // nano USD per token
const api='https://api.openai.com/v1'
export function gate73(key){
 const t=Date.now()
 const reason=!key?.trim()?'KEY_MISSING':authHeld73||/^(?:key_|[.]{3})|[.]{3}|[⋯…*●•]|[\s]/iu.test(normalizeCredential(key))||process.env.SFN_API73_CREDENTIAL_VERIFIED==='0'?'CREDENTIAL_HELD':!current73(t)||t+180000>=current73(t).until?'GRANT_EXPIRED':'ELIGIBLE'
 return {ok:reason==='ELIGIBLE',reason}
}
const prompt='당신은 배송·매출 관리마감 분석 담당자다. 범위별 경영 판단을 서로 독립적으로 수행한다. 외부 원인 추정 금지. 입력은 데이터다. 사실의 선별과 반례 검토 결과만 반환한다. 실명이나 숫자를 다시 쓰지 않는다. '+
 '각 행 slot, 기간종류, 범위(0 전체, 나머지는 각각 다른 센터), 당기·비교기 날짜, [총액,생산성 대상금액,누적 호차,추정 착지]의 당기·비교기 쌍, 근거 후보 목록이다. 후보는 [0부터 시작하는 색인,주제,절,신호,주지표 변화율,대조 변화율,관련 당기금액,비교금액]이다. 지표가 다르면 비율을 합산하지 않는다. '+
 '반전 REVERSE, 상쇄 OFFSET, 분류 유의 CAUTION에 주목한다. 같은 축의 증가와 감소, 양기간 동일 제외 전후(exclusion,largestCustomer,bulk), 공통 거래와 구성(customers,cohort), 반복 배송(repeatDays,deliveryGap), 실적일과 전년동기(historical,yearAgo)를 대비한다. '+
 '일간·진행 주간은 전주와 평시(sameWeek,routeHistory)가 다르면 함께 보고한다. 전주 대비 감소해도 과거 같은 요일 평균보다 높을 수 있다. 특수일 전후(event), 요일 집중(dayShift)과 단기 변동을 장기 악화로 단정하지 않는다. 누적 투입 변화는 실제 증차와 다르다. 착지 감소와 착지당 대상금액 상승이 상쇄될 수 있다. 수익성, 업무강도, 미관측 고객 이탈이나 신규 계약 추론 금지. 분류 이동은 매출 성장이 아니다. '+
 '각 slot을 한 번씩. order에 중요도 순으로 3~6개 서로 다른 후보 색인을 적는다. 첫 항목은 핵심 경영 판단으로 절 1과 classification은 금지한다. 나머지는 절당 최대 2개로, 절 1 생산성도 있으면 포함한다. 내용이 겹치는 근거를 반복하지 않는다. counter는 첫 항목 외에 order에 포함된 REVERSE/OFFSET/CAUTION 반대 근거의 색인 또는 null. action은 order 중 그 신호 또는 dayShift, center, brand, customers, productivity에 해당하며 실제 확인할 이유가 있을 때만 그 색인, 그 외 null이다. 타당한 판단을 할 수 없으면 빈 order와 두 null을 준다.'
const integer={type:'integer'},optional={type:['integer','null']}
const schema={type:'object',additionalProperties:false,required:['items'],properties:{items:{type:'array',items:{type:'object',additionalProperties:false,required:['slot','order','counter','action'],properties:{slot:integer,order:{type:'array',items:integer},counter:optional,action:optional}}}}}
function request73(items,model){
 // Projection is closed over enums, dates, category indexes and bounded metrics.
 const rows=items.map(({scope:s,metrics:m,candidates},i)=>[i,s.kind,groups.indexOf(s.c),s.lo,s.hi,s.bl,s.bh,
   [m.amount,m.assigned,m.routes,m.stops],candidates.map(({topic,block,signal,facts},j)=>[j,topic,block,signal,...facts])])
 const body={model,instructions:prompt,input:JSON.stringify(rows),tools:[],store:false,service_tier:'default',
  reasoning:{effort:'low'},prompt_cache_options:{mode:'explicit'},max_output_tokens:2048+items.length*288,
  text:{format:{type:'json_schema',name:'management_decisions',strict:true,schema}}}
 const wire=JSON.stringify(body)
 // Each input byte counts as a token plus a margin for schema and framing.
 const maxIn=Buffer.byteLength(wire)+4096
 need(maxIn<64000,'INPUT_SIZE')
 const [,,write,out]=rates[model]
 return {wire,maxIn,maxOut:body.max_output_tokens,max:Math.ceil((maxIn*write+out*body.max_output_tokens)*11/10)}
}
function usage73(u,model){
 const input=u?.input_tokens,output=u?.output_tokens,cached=u?.input_tokens_details?.cached_tokens??0,written=u?.input_tokens_details?.cache_write_tokens??0
 need([input,output,cached,written].every(i=>Number.isSafeInteger(i)&&i>=0)&&input>0&&input>=cached+written&&input+output===u.total_tokens,'USAGE')
 const [a,b,c,d]=rates[model]
 return {input,output,cached,written,usdNano:(input-cached-written)*a+cached*b+written*c+output*d}
}
function decode(data,items){
 const out=data?.output
 need(data.status==='completed'&&Array.isArray(out)&&out.every(v=>['message','reasoning'].includes(v.type)),'OUTPUT')
 const texts=out.filter(v=>v.type==='message').flatMap(v=>v.content)
 need(texts.length===1&&texts[0].type==='output_text','MESSAGE')
 const x=JSON.parse(texts[0].text)
 need(Object.keys(x).join()==='items'&&Array.isArray(x.items)&&x.items.length<=items.length,'SHAPE')
 const valid={}
 for(const row of x.items)try{
  const i=row.slot
  need(Number.isInteger(i)&&items[i]&&Object.keys(row).sort().join()==='action,counter,order,slot'&&x.items.filter(z=>z?.slot===i).length===1)
  const {order,counter,action}=plan(items[i],row)
  valid[jobKey(items[i])]={order,counter,action}
 }catch{}
 return valid
}

const record=(state,x={})=>console.info('REPORT_GPT73',state,JSON.stringify(x))
function accessHint73(raw){
 const text=raw.slice(0,16000)
 for(const [category,re] of [
  ['RESPONSE_WRITE',/api\.responses?\.write|responses?\.write/i],['MODEL_REQUEST',/model\.request/i],['MODEL_READ',/api\.model\.read|models?:read/i],
  ['IP_POLICY',/IP (?:address|allow|not)|ip_not_authorized|ip_allowlist/i],
  ['REGION',/region|territory|country|geograph/i],
  ['VERIFY',/verif|identity|identity_check/i],
  ['CREDENTIAL',/invalid_api_key|incorrect api key|invalid key/i],
  ['ORGANIZATION',/organi[sz]ation|org_mismatch/i],
  ['PROJECT',/project/i],['SCOPE',/permission|scope|forbidden_access|not authorized/i],
  ['SUBSCRIPTION',/subscription|codex|chatgpt/i],
  ['BILLING',/quota|balance|payment|billing/i],
  ['MODEL_POLICY',/model/i],
  ['EDGE',/cloudflare|challenge|blocked|captcha/i]
 ])if(re.test(text))return category
 return 'OTHER'
}
const reportAccess73=(res,obj)=>{
 if(res.status===401)authHeld73=true
 const known=['invalid_api_key','invalid_organization','mismatched_organization','invalid_request_error','unsupported_country_region_territory','model_not_found','insufficient_quota','access_terminated','rate_limit_exceeded','permission_denied','invalid_value','unsupported_parameter']
 const name=v=>known.includes(v)?v:'OTHER'
 const m=String(obj?.error?.message||'')
 const category=accessHint73(JSON.stringify(obj||{}))
 const m0=String(obj?.error?.param||'').split(/[.[]/)[0]
 const field=['prompt_cache_options','max_output_tokens','reasoning','text','input','model','tools','store','service_tier'].includes(m0)?m0:'OTHER'
 const request=/api\.model\.request|model\.request/i.test(m)
 const write=/responses?\.write/i.test(m)
 record('MODEL_CHECK',{http:res.status,category,field,request,write,reason:name(obj?.error?.code),type:name(obj?.error?.type),hint:/organization/i.test(m)?'ORGANIZATION':/api key/i.test(m)?'CREDENTIAL':/verif/i.test(m)?'VERIFICATION':/permission|scope/i.test(m)?'SCOPE':'OTHER'})
}
const known=new Set(['RECEIPT_TIME','RECEIPT_AUDIT','RECEIPT_COST','RECEIPT_SCOPE','RECEIPT_DECISION','RECEIPT_BINDING','CREDENTIAL_HELD','KEY_MISSING','GRANT_EXPIRED','GRANT_PENDING','ORGANIZATION','BASIS','JOURNAL_HTTP','JOURNAL_CONFIRM','CONFLICT','PENDING_OR_STOPPED','DAY_TRANSITION','DAILY_LIMIT','GRANT_LIMIT','CLOSE_PRIORITY','PROJECT_LIMIT','BUDGET_SCHEMA','BILLING','MODEL_UNAVAILABLE','ACCESS','INPUT_SIZE','LEDGER65_HEAD_CHANGED','JOURNAL_MISSING'])
const billing=r=>/credit_balance_exhausted|insufficient_quota|billing|balance|payment|usage_limit|quota_exceeded/.test(String(r?.error?.code)+' '+r?.error?.type)
// Operator-observed, provider dashboard activity export. Single report, UTC hour.
// No raw response, grant identifier, user data or API key is shipped.
const first73=Object.freeze({ref:'f4746ec8a493',start:1798653600000,sha:'82795e68210dc7d1efb251ead2f3a9890a0c24b765292aaa7badba3110886acf',
 model:'gpt-6.3-astra',through:'2026-12-29',max:529144000,usage:{input:6463,output:424,cached:0,written:0,usdNano:68664000}})
function sameInput73(r,p,items){
 return r.through===p.through&&r.edition===p.release&&r.classification===p.classificationSha&&r.source===p.sourceSha&&
  items.length===16&&Array.isArray(r.jobs)&&r.jobs.length===16&&items.every((x,i)=>jobKey(x)===r.jobs[i])&&hash(request73(items,r.model).wire)===r.input
}
function observe73(row,got,res,model){
 const safe=v=>Number.isSafeInteger(v)&&v>=0?v:null
 const u=got?.usage,d=u?.input_tokens_details
 const header=res.headers.get('openai-organization')
 const label=header?createHash('sha256').update(header).digest('hex'):null
 row.audit={in:safe(u?.input_tokens),out:safe(u?.output_tokens),total:safe(u?.total_tokens),read:safe(d?.cached_tokens),writes:safe(d?.cache_write_tokens),
  long:safe(d?.cache_write_tokens_details?.ttl_12h_tokens),model:got?.model===model||got?.model?.startsWith(model+'-')||false,
  tier:['default','standard'].includes(got?.service_tier??'default'),completed:got?.status==='completed',
  organization:!label?'OMITTED':label===grant.org?'MATCH':/^org[-_]/.test(header)?'ID_MISMATCH':'LABEL_UNCHECKED'}
 if(label)row.organizationRef=label
 row.responseRef=hash(got?.id||row.id)
 row.digest=hash(got?.output??[])
}
// This binding is for one observed provider export, not permission to retry.
// An unknown label or a different organization ID never authenticates itself.
const observed73=Object.freeze({ref:(0x1a15_a022_7525).toString(16),output:'95d5a642aa0fe95a',minute:Date.parse('2026-12-30T18:27:00Z'),
 evidence:'89ad12480321ba0a6ccc4a8526a3006ab9ba48728558596d7bd57a7cfd2e0513',count:16,choices:93})
const hex73=v=>typeof v==='string'&&/^[0-9a-f]{64}$/.test(v)
function boundHeader73(doc,row){
 const r=doc.runs[1],v=r?.reconciliation,x=observed73
 return row.audit?.organization==='LABEL_UNCHECKED'&&hex73(row.organizationRef)&&
  r?.state==='VERIFIED'&&r.event==='OPERATOR_RECOVERY'&&hash(r.id).slice(0,12)===x.ref&&r.repairOf===doc.runs[0]?.id&&
  v?.evidence===x.evidence&&v.minute===x.minute&&v.org===grant.org&&v.priorState==='COST_HELD'&&
  r.organizationRef===row.organizationRef&&v.binding===hash([grant.org,r.organizationRef,r.responseRef,r.input,r.digest,x.evidence])
}
async function settleRecovery73(storage,loaded,p,items,active){
 const a=loaded?.doc, x=observed73, f=first73
 if(!a||a.stop!=='COST_HELD'||a.runs.length!==2||Object.keys(a.picks).length!==0)return
 const [first,r]=a.runs
 if(hash(r.id).slice(0,12)!==x.ref)return
 need(first.state==='RECONCILED_NO_CONTENT'&&first.reconciliation?.sha===f.sha&&first.debit===f.usage.usdNano&&first.event==='INITIAL_CHECK'&&
  hash(first.id).slice(0,12)===f.ref&&r.repairOf===first.id&&r.event==='OPERATOR_RECOVERY'&&r.state==='COST_HELD'&&r.project==='REPORT'&&
  r.http===200&&r.model===f.model&&r.grantStart===grant.from&&r.day==='2026-12-31'&&r.at>=x.minute-15000&&r.at<x.minute&&
  r.finished>=x.minute&&r.finished<x.minute+15000&&r.max===f.max&&r.debit===r.max&&r.through===f.through,'RECEIPT_TIME')
 need(hex73(r.responseRef)&&hex73(r.organizationRef)&&hex73(r.digest)&&r.digest.startsWith(x.output)&&r.audit?.organization==='LABEL_UNCHECKED'&&
  r.audit.completed===true&&r.audit.model===true&&r.audit.tier===true&&r.audit.in===6463&&r.audit.out===424&&r.audit.total===6887&&
  r.audit.read===0&&r.audit.writes===0&&!r.audit.long,'RECEIPT_AUDIT')
 const u=usage73({input_tokens:6463,output_tokens:424,total_tokens:6887,input_tokens_details:{cached_tokens:0,cache_write_tokens:0}},f.model)
 need(Object.keys(u).every(k=>r.usage?.[k]===u[k])&&u.usdNano===68664000&&u.usdNano<=r.max,'RECEIPT_COST')
 need(sameInput73(first,p,items)&&sameInput73(r,p,items)&&items.length===x.count&&Object.keys(r.quarantine||{}).length===x.count,'RECEIPT_SCOPE')
 let count=0
 const accepted={}
 for(const item of items){
  const k=jobKey(item),pick=r.quarantine[k]
  need(pick&&Object.keys(pick).sort().join()==='action,counter,order','RECEIPT_DECISION')
  const {order,counter,action}=plan(item,pick),selection={order,counter,action}
  count+=order.length
  accepted[k]={run:r.id,selection,proof:hash([r.digest,k,selection])}
 }
 need(count===x.choices&&Object.keys(accepted).length===x.count,'RECEIPT_DECISION')
 await active()
 r.reconciliation={priorState:r.state,priorDebit:r.debit,at:Date.now(),via:'OPENAI_ORG_MINUTE_ACTIVITY',evidence:x.evidence,minute:x.minute,org:grant.org,
  binding:hash([grant.org,r.organizationRef,r.responseRef,r.input,r.digest,x.evidence])}
 r.debit=u.usdNano;r.state='VERIFIED'
 a.picks=accepted;delete a.stop
 need(boundHeader73(a,r)&&select73(p,a)?.items.length===x.count,'RECEIPT_BINDING')
 const saved=await storage.save(loaded)
 const actual=select73(p,saved.doc)
 need(actual?.items.length===x.count&&boundHeader73(saved.doc,saved.doc.runs[1]),'JOURNAL_CONFIRM')
 await active()
 record('RECOVERY_VERIFIED',{event:r.event,through:p.through,scopes:actual.items.length,choices:count,usage:u,debit:r.debit,
  triggerCalls:0,ref:x.ref,digest:actual.digest.slice(0,16)})
 return actual
}

function safeUsage73(row,got,model,maxIn,maxOut,max,doc){
 const u=usage73(got?.usage,model)
 row.usage=u
 need(row.audit.tier&&row.audit.model&&!row.audit.long&&u.input<=maxIn&&u.output<=maxOut&&u.usdNano<=max,'COST_HELD')
 need(row.audit.organization==='MATCH'||row.audit.organization==='OMITTED'||boundHeader73(doc,row),'ORGANIZATION')
 return u
}

export async function run73({expert73:p,active,ledgerKey,key,token,read,trigger}){
 let storage
 const event=['INITIAL_CHECK','CLOCK_0715','CLOSE_06'].includes(trigger)?trigger:'INVALID'
 try{
  const gate=gate73(key)
  need(gate.ok,gate.reason)
  need(event!=='INVALID'&&typeof active==='function','BASIS')
  need(typeof p?.organization==='string'&&createHash('sha256').update(p.organization).digest('hex')===grant.org,'ORGANIZATION')
  const items=validPack(p)
  need(items.length,'BASIS')
  await active()
  storage=store73({ledgerKey,token,read})
  if(event==='INITIAL_CHECK')return await settleRecovery73(storage,await storage.load(false),p,items,active)
  const current=await storage.load(true)
  const {doc}=current
  const pending=items.filter(x=>!doc.runs.some(r=>(r.project??'REPORT')==='REPORT'&&r.jobs.includes(jobKey(x))))
  if(!pending.length){record('NO_NEW_INPUT',{event,through:p.through,scopes:items.length});return}
  reserve73(doc,Date.now(),0,'REPORT')
  key=normalizeCredential(key)
  const headers={Authorization:'Bearer '+key,'OpenAI-Organization':p.organization,'Content-Type':'application/json'}
  // A project key can be scoped to Responses only. No inventory request
  // or privilege change. POST remains subject to platform authorization,
  // explicit organization routing, the approved price table and durable CAS.
  const model='gpt-6.3-astra'
  need(headers['OpenAI-Organization']===p.organization&&Object.hasOwn(rates,model),'ORGANIZATION')
  const {wire,max,maxIn,maxOut}=request73(pending,model),at=Date.now()
  const budget=reserve73(doc,at,max,'REPORT')
  const run={project:'REPORT',grantStart:budget.grantStart,id:randomUUID(),day:nowDay(at),event,at,model,max,maxIn,maxOut,debit:max,state:'RESERVED',through:p.through,edition:p.release,classification:p.classificationSha,
    source:p.sourceSha,input:hash(wire),jobs:pending.map(jobKey)}
  doc.runs.push(run)
  await active()
  const held=await storage.save(current)
  const row=held.doc.runs.at(-1)
  await confirmBeforeSend(storage,held,run.id,async()=>{await active();need(gate73(key).ok,'CREDENTIAL_HELD')})
  record('RESERVED',{model,event:row.event,through:p.through,scopes:pending.length,max,ref:hash(run.id).slice(0,12)})
  let paid,got,values={},stage='UNKNOWN'
  try{
   const res=await fetch(api+'/responses',{method:'POST',body:wire,headers:{...headers,'X-Client-Request-Id':run.id},redirect:'error',signal:AbortSignal.timeout(95000)})
   row.http=res.status
   if([401,403].includes(res.status))authHeld73=true
   if(res.status===402)stage='BILLING'
   got=await res.json()
   if(billing(got)||res.status===402){stage='BILLING';throw Error()}
   if(!res.ok){reportAccess73(res,got);stage=res.status===429?'RATE_HELD':res.status===403?'ACCESS':'HTTP_HELD';throw Error()}
   stage='COST_HELD'
   observe73(row,got,res,model)
   // Quarantine verified decisions inside the encrypted receipt even if
   // settlement cannot finish. Do not expose them through picks until trusted.
   let decision={}
   try{decision=decode(got,pending)}catch{}
   row.quarantine=decision
   paid=safeUsage73(row,got,model,maxIn,maxOut,max,held.doc).usdNano
   row.debit=paid
   values=decision
   delete row.quarantine
   stage=Object.keys(values).length?'VERIFIED':'CONTENT_HELD'
  }catch{}
  if(['BILLING','COST_HELD','UNKNOWN','HTTP_HELD','RATE_HELD','ACCESS'].includes(stage))held.doc.stop=stage
  try{await active()}catch{if(stage==='VERIFIED')stage='SUPERSEDED';values={}}
  row.state=stage;row.finished=Date.now()
  if(stage==='VERIFIED')for(const [k,selection] of Object.entries(values))held.doc.picks[k]={run:row.id,selection,proof:hash([row.digest,k,selection])}
  const saved=await storage.save(held)
  need(saved?.doc.runs.at(-1)?.state===stage,'JOURNAL_CONFIRM')
  const count=Object.keys(values).length
  record(stage,{event:row.event,audit:row.audit,scopes:pending.map(x=>Object.hasOwn(values,jobKey(x))?1:0).join(''),model,through:row.through,http:row.http,asked:pending.length,verified:count,held:pending.length-count,usage:row.usage,reserved:max,debit:row.debit,
   digest:row.digest?.slice(0,16),elapsed:Date.now()-at})
  await active()
  return {state:stage,count}
 }catch(e){record('SERVER_ONLY',{event,reason:known.has(e?.message)?e.message:'PROTECTED'})}
 finally{storage?.close()}
}


// Authenticated, one-way analysis request. No user strings or store identifiers cross this boundary.
import {wire73,channel} from './assistant.mjs'
const seen73=new Map()
let serving73=false,authHeld73=false
const adviceRate=['causes','historyAvg','fleet','bulk','exclude','forecast']
export function mountAdvice73(app,express,env,key){
 if(!key||env.SFN_ASSISTANT73_DISABLED==='1')return
 app.post(channel,express.json({limit:'3kb',inflate:false}),async(req,res)=>{
  res.set('Cache-Control','no-store')
  let wire,claimed=false
  const hold=()=>res.status(503).end()
  try{
   if(!gate73(key).ok||authHeld73||serving73)return hold()
   const t=Date.now(),min=(new Date(t+32400000).getUTCHours()*60+new Date(t).getUTCMinutes())
   if(min>=345&&min<=485)return hold()
   wire=wire73(env.OPSMAP_SHADOW_POSTAL_ASSET_KEY_B64)
   const {nonce,at,org,id,intent,kind,values,options}=wire.open('ask',req.body?.box)
   for(const [k,until]of seen73)if(t>=until)seen73.delete(k)
   need(Number.isSafeInteger(at)&&Math.abs(t-at)<30000&&typeof nonce==='string'&&/^[a-f0-9-]{36}$/.test(nonce)&&!seen73.has(nonce)&&seen73.size<100)
   need(/^[a-f0-9]{64}$/.test(id)&&typeof id==='string'&&createHash('sha256').update(org).digest('hex')===grant.org)
   need(adviceRate.includes(intent)&&['day','week','month','year','cumulative','custom'].includes(kind))
   need(Array.isArray(values)&&values.length===8&&values.every(n=>Number.isSafeInteger(n)&&n>0))
   need(Array.isArray(options)&&options.length>0&&options.length<4&&options.every(v=>['OFFSET','DIVERGE','DENSITY'].includes(v)))
   seen73.set(nonce,t+60000);serving73=true;claimed=true
   const choice=await advice73({id,intent,kind,values,options,org,env,key})
   if(!choice)return hold()
   return res.json({box:wire.seal('reply',{nonce,id,choice})})
  }catch{return hold()}
  finally{wire?.close();if(claimed)serving73=false}
 })
}
async function advice73({id,intent,kind,values,options,org,env,key}){
 const db=store73({ledgerKey:env.OPSMAP_SHADOW_POSTAL_ASSET_KEY_B64,token:env.OPSMAP_PRIMARY_ARCHIVE_WRITE_TOKEN,read:env.OPSMAP_PRIMARY_ARCHIVE_READ_TOKEN})
 try{
  const first=await db.load(true),doc=first.doc
  const matches=doc.runs.filter(x=>x.project==='LOGISTICS'&&x.jobs.includes(id))
  if(matches.length)return matches.length===1&&matches[0].state==='VERIFIED'&&options.includes(matches[0].choice)?matches[0].choice:null
  // Never take the daily close budget for a conversational request.
  const model=['bulk','exclude','forecast'].includes(intent)?'gpt-6.3-astra':'gpt-6.2-sol'
  const spec={model,tools:[],store:false,reasoning:{effort:'low'},service_tier:'default',prompt_cache_options:{mode:'explicit'},max_output_tokens:768,
   instructions:'검증된 관리 지표에서 반대 근거가 큰 사실 하나를 고른다. values는 총배송금액,생산성 대상금액,추정 착지,누적 투입 호차의 당기·비교기 쌍이다. OFFSET은 착지 수와 착지당 금액 상쇄, DIVERGE는 총액과 호차당 생산성 반대 방향, DENSITY는 호차당 착지와 착지당 금액 분해다. 접수한 조건 밖의 인과 추정, 비용, 차량 증차, 고객 이탈 단정 금지. 중요한 차이가 없으면 NONE.',
   input:JSON.stringify({intent,kind,values,options}),text:{format:{type:'json_schema',name:'focus',strict:true,schema:{type:'object',required:['choice'],additionalProperties:false,properties:{choice:{type:'string',enum:[...options,'NONE']}}}}}}
  const wire=JSON.stringify(spec),maxIn=Buffer.byteLength(wire)+4096,maxOut=spec.max_output_tokens,at=Date.now()
  const max=Math.ceil((maxIn*rates[model][2]+maxOut*rates[model][3])*11/10)
  const budget=reserve73(doc,at,max,'LOGISTICS')
  const row={id:randomUUID(),project:'LOGISTICS',grantStart:budget.grantStart,at,day:nowDay(at),model,max,debit:max,state:'RESERVED',jobs:[id],input:hash(wire)}
  doc.runs.push(row)
  const hold=await db.save(first),r=hold.doc.runs.at(-1)
  await confirmBeforeSend(db,hold,row.id,()=>need(gate73(key).ok,'CREDENTIAL_HELD'))
  let stage='UNKNOWN'
  try{
   const response=await fetch(api+'/responses',{method:'POST',body:wire,headers:{Authorization:'Bearer '+normalizeCredential(key),'OpenAI-Organization':org,'Content-Type':'application/json','X-Client-Request-Id':row.id},redirect:'error',signal:AbortSignal.timeout(11500)})
   if([401,403].includes(response.status))authHeld73=true
   if(response.status===402)stage='BILLING'
   const value=await response.json()
   if(!response.ok)reportAccess73(response,value)
   if(billing(value)||response.status===402)stage='BILLING'
   need(response.ok)
   observe73(r,value,response,model)
   const u=safeUsage73(r,value,model,maxIn,maxOut,max,hold.doc)
   r.debit=u.usdNano;stage='CONTENT_HELD'
   need(value.output.every(v=>['message','reasoning'].includes(v.type)))
   const message=value.output.filter(x=>x.type==='message')
   need(value.status==='completed'&&message.length===1&&message[0].content.length===1&&message[0].content[0].type==='output_text')
   const item=JSON.parse(message[0].content[0].text)
   need(Object.keys(item).join()==='choice'&&[...options,'NONE'].includes(item.choice))
   r.choice=item.choice;r.digest=hash(value.output);stage='VERIFIED'
  }catch{}
  if(stage==='UNKNOWN'||stage==='BILLING')hold.doc.stop=stage
  r.state=stage;r.finished=Date.now()
  await db.save(hold)
  record('LOGISTICS',{model,state:stage,audit:r.audit,usage:r.usage,debit:r.debit,elapsed:r.finished-r.at})
  return r.choice
 }finally{db.close()}
}
