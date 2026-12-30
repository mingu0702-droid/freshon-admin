import {createHash,randomUUID} from 'node:crypto'
import {commentary73,need,validPack,hash,jobKey,plan,groups,select73} from './common.mjs'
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

const insightInstruction73='한국어로 물류 운영 관리마감을 분석한다. 수치와 영업정보는 계산 근거로만 쓰고 한국어 문장은 직접 작성한다. 원인이나 외부 사정, 증차·이탈·수익성은 추정하지 않는다. 비교대상과 반례를 검토해 보고, 입력에 미리 주어지지 않은 지표 사이 관계의 실무적 의미와 검증할 가설을 찾는다. 각 slot은 독립이다. '+
'행은 [slot,기간종류,범위,시작,끝,비교시작,비교끝,[배송금액,생산성대상금액,누적호차,추정착지]의 각각 [당기,비교기],근거목록,동기간 연도별 요약]이다. 범위 0 전체, 나머지 개별 센터. 연도별 자료는 [연도,실적일,배송금액,대상금액,호차,착지]이며 양력 같은 기간으로 일수·요일 차이 유의. 근거는 [번호,topic,절,주의신호,두 변화율,관련 당기금액,비교금액] 마지막 네 값은 숫자다. '+
'sameWeek는 전주와 과거 동일 요일 평균 대비, routeHistory는 과거 호차당 비교, historical은 일평균과 총액, yearAgo는 전년과 전월 일평균, productivity는 착지 수와 착지당 금액, routeEffect는 호차당 착지와 착지당 금액, exclusion·largestCustomer·bulk는 주요 브랜드·최대 거래처·대량발주 각각 양 기간 동일 제외 전후, customers는 공통 거래처 성장률과 구성 유입·공백 차이, cohort는 거래처 수와 금액, repeatDays와 deliveryGap은 반복 배송일·간격 변화와 전체 금액, event는 특수일 전후, brand·center·type·dayShift는 주요 항목과 반대 항목 또는 전체 증감률이다. 해당 축 첫 항목 금액 차이를 전체 순증감으로 나눠 기여도를 검산할 수 있다. 분류 주의시 성장으로 해석하지 않는다. '+
'각 slot은 한 번. order는 3~6개 근거 번호로 절별 최대 두 개, 첫 번호는 핵심이며 절 1과 classification 금지. 생산성, 기저나 제외 전후의 반례를 다양하게 고려한다. counter는 첫 항목 이외 order 중 REVERSE/OFFSET/CAUTION인 번호 또는 null. action은 null. '+
'narrative.refs에는 첫 항목과 복합 판단에 쓴 order의 번호 2~5개. insight에는 그 근거들을 연결해야 비로소 드러나는 경영 판단 한 문장, contrast에는 기존 해석을 바꾸거나 한정할 반대 근거의 의미 한 문장, check에는 가설을 확인할 구체적인 대조 방법 한 문장을 직접 쓴다. 관점마다 다른 판단을 쓴다. 의미 없는 설명은 빈 문자열. 각 문장에는 한글과 띄어쓰기, 쉼표만 쓰고 존댓말과 마침표로 끝낸다. 수치·날짜·실명·브랜드 고유명·부호 및 증감 방향은 서버가 붙인다. 다시 쓰지 말고 해석과 업무상 우선순위만 쓴다. 과거 사실이나 인과를 단정하지 않는다. 문장당 25~80자. 선택한 근거에 없는 항목을 언급하지 않는다.'
const storyType73={type:'object',additionalProperties:false,required:['refs','insight','contrast','check'],properties:{refs:{type:'array',items:integer},insight:{type:'string'},contrast:{type:'string'},check:{type:'string'}}}
function high73(items,model){
 const base=request73(items,model),req=JSON.parse(base.wire),rows=JSON.parse(req.input)
 for(let i=0;i<items.length;i++)rows[i].push(items[i].years||[])
 req.input=JSON.stringify(rows);req.instructions=insightInstruction73;req.reasoning={effort:'high'}
 req.max_output_tokens=items.length===1?4800:4608+items.length*640
 const obj=req.text.format.schema.properties.items.items
 obj.required.push('narrative');obj.properties.narrative=storyType73
 const wire=JSON.stringify(req),maxIn=Buffer.byteLength(wire)+4096,maxOut=req.max_output_tokens
 need(maxIn<=64000,'INPUT_SIZE')
 return {wire,maxIn,maxOut,max:Math.ceil((maxIn*rates[model][2]+maxOut*rates[model][3])*11/10)}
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
  need(Number.isInteger(i)&&items[i]&&['action,counter,order,slot','action,counter,narrative,order,slot'].includes(Object.keys(row).sort().join())&&x.items.filter(z=>z?.slot===i).length===1)
  const {order,counter,action,narrative}=plan(items[i],row)
  valid[jobKey(items[i])]={order,counter,action,...(narrative?{narrative}:{})}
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
  if(event==='INITIAL_CHECK'){
   const first=await storage.load(false)
   if(first?.doc?.stop)return await settleRecovery73(storage,first,p,items,active)
   if(p.through!=='2026-12-29'||items.length!==16||!sameInput73(first.doc.runs[1],p,items)||
    first.doc.runs[1].event!=='OPERATOR_RECOVERY'||first.doc.runs[1].state!=='VERIFIED'||first.doc.runs.some(z=>z.event==='HIGH_COMPARISON'))return
  }
  const current=await storage.load(true)
  const {doc}=current
  const compare=event==='INITIAL_CHECK'
  const pending=compare?items.filter(x=>x.scope.kind==='week'&&x.scope.c===''):items.filter(x=>!doc.runs.some(r=>(r.project??'REPORT')==='REPORT'&&r.jobs.includes(jobKey(x))))
  if(compare){
   need(pending.length===1&&!doc.runs.some(z=>z.event==='HIGH_COMPARISON')&&doc.picks[jobKey(pending[0])]?.run===doc.runs[1].id,'BASIS')
  }
  if(!pending.length){record('NO_NEW_INPUT',{event,through:p.through,scopes:items.length});return}
  reserve73(doc,Date.now(),0,'REPORT')
  key=normalizeCredential(key)
  const headers={Authorization:'Bearer '+key,'OpenAI-Organization':p.organization,'Content-Type':'application/json'}
  // A project key can be scoped to Responses only. No inventory request
  // or privilege change. POST remains subject to platform authorization,
  // explicit organization routing, the approved price table and durable CAS.
  const model='gpt-6.3-astra'
  need(headers['OpenAI-Organization']===p.organization&&Object.hasOwn(rates,model),'ORGANIZATION')
  const {wire,max,maxIn,maxOut}=high73(pending,model),at=Date.now()
  const budget=reserve73(doc,at,max,'REPORT')
  const run={project:'REPORT',grantStart:budget.grantStart,id:randomUUID(),day:nowDay(at),event,at,model,max,maxIn,maxOut,debit:max,state:'RESERVED',through:p.through,edition:p.release,classification:p.classificationSha,
    source:p.sourceSha,input:hash(wire),jobs:pending.map(jobKey)}
  run.effort='high'
  if(compare){need(max<=450000000,'PROJECT_LIMIT');run.event='HIGH_COMPARISON'}
  run.context=Object.fromEntries(pending.map(x=>[jobKey(x),hash(x.years||[])]))
  doc.runs.push(run)
  await active()
  const held=await storage.save(current)
  const row=held.doc.runs.at(-1)
  await confirmBeforeSend(storage,held,run.id,async()=>{await active();need(gate73(key).ok,'CREDENTIAL_HELD')})
  record('RESERVED',{model,event:row.event,through:p.through,scopes:pending.length,max,ref:hash(run.id).slice(0,12)})
  let paid,got,values={},stage='UNKNOWN'
  try{
   const res=await fetch(api+'/responses',{method:'POST',body:wire,headers:{...headers,'X-Client-Request-Id':run.id},redirect:'error',signal:AbortSignal.timeout(165000)})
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
   if(got.reasoning?.effort&&got.reasoning.effort!=='high')decision={}
   row.confirmedEffort=got.reasoning?.effort==='high';row.audit.reasoning=got.usage?.output_tokens_details?.reasoning_tokens??null
   row.quarantine=decision
   paid=safeUsage73(row,got,model,maxIn,maxOut,max,held.doc).usdNano
   row.debit=paid
   values=Object.fromEntries(Object.entries(decision).filter(([,z])=>!!z.narrative?.insight))
   delete row.quarantine
   stage=Object.keys(values).length?'VERIFIED':'CONTENT_HELD'
  }catch{}
  if(['BILLING','COST_HELD','UNKNOWN','HTTP_HELD','RATE_HELD','ACCESS'].includes(stage))held.doc.stop=stage
  try{await active()}catch{if(stage==='VERIFIED')stage='SUPERSEDED';values={}}
  row.state=stage;row.finished=Date.now()
  if(stage==='VERIFIED')for(const [k,selection] of Object.entries(values)){
   if(compare){
    if(!selection.narrative?.insight)continue
    row.previous=held.doc.picks[k]
   }
   held.doc.picks[k]={run:row.id,selection,proof:hash([row.digest,k,selection])}
  }
  const saved=await storage.save(held)
  need(saved?.doc.runs.at(-1)?.state===stage,'JOURNAL_CONFIRM')
  const count=Object.keys(values).length
  record(stage,{event:row.event,effort:row.effort,effortReturned:row.confirmedEffort,history:pending.map(z=>z.years?.length||0),direct:Object.values(values).reduce((n,z)=>n+['insight','contrast','check'].filter(w=>z.narrative?.[w]).length,0),audit:row.audit,scopes:pending.map(x=>Object.hasOwn(values,jobKey(x))?1:0).join(''),model,through:row.through,http:row.http,asked:pending.length,verified:count,held:pending.length-count,usage:row.usage,reserved:max,debit:row.debit,
   digest:row.digest?.slice(0,16),elapsed:Date.now()-at})
  await active()
  return {state:stage,count}
 }catch(e){record('SERVER_ONLY',{event,reason:known.has(e?.message)?e.message:'PROTECTED'})}
 finally{storage?.close()}
}


// Authenticated, one-way analysis request. No user strings or store identifiers cross this boundary.
import {wire73,channel} from './assistant.mjs'
const language73='매장 매출 어디 점포 실적 제일 가장 젤 높 큰 많 적 낮 최소 최고 최다 최대 최대치 꼴찌 꼴등 일등 최저 상위 하위 순위 등수 랭킹 순서 거래처 배송처 가게 사업장 매상 돈 금액 일간 주간 월간 연간 누적 누계 전월 전주 전년 대비 금일 어제 오늘 이번 최근 마지막 주 동일 요일 변동 평균 추세 분석 원인 처리 하락 감소 상승 증가 기여 기여도 생산성 착지 호차당 차량 배차 정규 용차 차이 비교 기준 그중 그럼 그곳 거기 여기 그 매장 담당 누구 기사 주변 가까운 인근 거리 시간 길찾기 이동 지도 표시 강조 검색 조회 상세 주소 전화 도로 길 경로 출발 도착 경유 에서 까지 거쳐 들러 지역 시도 지역별 권역 센터 센터별 브랜드 브랜드별 사업별 판매유형 일자 날짜 노선 호차 호차별 차 호점 지점 위치 고객 고객코드 담당자 제외 하면 빼면 빼고 모두 포함 흐름 배송 신규 중단 반복 주차 찾아 보여 알려 설명 현황 떨어 하락 대량 주문 착지수 집계 다시 아까 이전 어느 무슨 어떤 원장 상호 거점 소요 얼마나 누가 곳 곳은 한번 보고 얼마 다량 집중 평소 성장 악화 상쇄 보완 확인 역 평균 단가 새로 거래 관리 마감 잠정 수치 총액 전체 실적일 가장작은 단위 첫 마지막 목록 이거 저기 지역명 점 마다 인가 맞아 찍어 담당하는 다른 매장명 주위 여기서 걸려 왜 추이 달라 비중 어디냐고 했던 같아 어떻게 이었 누적 합계 순증 개별 다시 중 같은 지점명 정렬 비교해 옵션 회사 이전 주소지 기존 지금 타는 해당 배송금액 매출액 줄어 늘어 떨어진 갈때 계정 한달 기간 나머지 가르쳐 줄었 금액이 한곳 모두 증감 줄었나 연속 자료 요약 도움 자세히 부탁 수량 물동량 했어 알려줘 검색해줘 까지 얼마나걸려 안내 점검 가는 가려면 최상 바닥 뒤 순 현재 가장많았던'.split(' ')
const tools73='storeRank groupRank placeSearch routePlan followSite routeSites previous weekly73 weekLoss73 weekWithout73 weekArea73 weekPins73 weekRoute73 sales productivity causes historyAvg routeDrop fleet monthly exclude bulk newArea nplusArea nearby recommend overlap unobserved routeRange charterWeekday routeTrend compareRoutes transfer holiday forecast yearend brandRegion declineRegions regionRouteDrop clarify'.split(' ')
const symbols73=['대상','상호','코드','기간','센터조건','호차번호','수량','지점조건',...new Set(language73)]
const axes73=['store','route','center','brand','type','region','day','total','none']

// No arbitrary string, site code, scope id, name or geo value is permitted in the projection.
function toolArgs73(values,options,kind){
 need(kind==='day'&&Array.isArray(values)&&values.length>0&&values.length<=56&&Array.isArray(options)&&options.length===3)
 const [prev,level,mode]=options
 need((tools73.includes(prev)||prev==='start')&&['general','complex'].includes(level)&&['plan','interpret'].includes(mode))
 if(mode==='plan')need(values.every(n=>Number.isInteger(n)&&n>=0&&n<symbols73.length))
 else need(level==='complex'&&['weekly73','weekLoss73','weekWithout73','weekRoute73','causes','historyAvg','exclude','fleet','bulk','forecast'].includes(prev)&&values.length%4===0&&values.length>=8&&values.every((n,i)=>Number.isSafeInteger(n)&&n>=0&&n<(i%4>=2?20000000:1e14)))
 return {values,options}
}
async function reason73({env,key,org,id,args}){
 const [prev,level,mode]=args.options
 const insight=mode==='interpret',model=level==='complex'?'gpt-6.3-astra':'gpt-6.2-sol'
 const fn=insight?'interpret_verified_metrics':'choose_logistics_query'
 const props=insight?{text:{type:'string'}}:{task:{type:'string',enum:tools73},axis:{type:'string',enum:axes73},direction:{type:'string',enum:['high','low','none']}}
 const schema={type:'object',properties:props,additionalProperties:false,required:Object.keys(props)}
 const masked=insight?args.values:args.values.map(i=>symbols73[i])
 const spec={model,store:false,prompt_cache_options:{mode:'explicit'},service_tier:'default',reasoning:{effort:level==='complex'?'high':'low'},max_output_tokens:insight?2100:level==='complex'?1450:650,
  input:JSON.stringify({previous:prev,ordered:masked}),parallel_tool_calls:false,tools:[{type:'function',name:fn,description:insight?'검증된 지표 사이 관계의 업무적 해석':'사용자가 의도한 읽기 전용 업무 조회와 집계 단위 선택',strict:true,parameters:schema}],tool_choice:{type:'function',name:fn},
  instructions:insight?'각 네 값은 배송금액, 생산성 대상금액, 추정 착지, 누적 투입 호차다. weekly 및 week 계열은 과거부터 최근 순, 나머지는 당기와 비교기 순이다. 호차당 착지와 착지당 금액, 총액을 대조해서 이 실적을 어떻게 해석해야 하는지 직접 한 문장으로 작성한다. 수치·방향은 서버가 따로 적는다. 원인 추정, 지명, 업체명, 수치와 기호를 사용하지 않는다. 한국어와 공백, 쉼표만 쓰고 존댓말 마침표로 마친다. 중복 없이 25~90자. 판단이 어려우면 빈 문자열.':
  '사내 물류 자연어 도구 선택기다. 개인정보는 상호, 대상 등으로 치환된 발화 순서가 주어진다. 직전 의도를 이어가되 새 질문 우선. 특정 매장의 최고 최저 순위·금액은 storeRank와 store, 전체는 sales, 그 외 집단별 순위는 groupRank와 해당 축, 매장 검색은 placeSearch, 앞선 장소는 followSite, 길찾기 및 경유지는 routePlan, 호차별 매장은 routeSites. 최근 여러 주 흐름은 weekly73, 가장 하락한 주차 weekLoss73, 그 주 브랜드 제외 weekWithout73, 지역 감소 지도 weekArea73, 해당 지역 호차 매장 weekPins73, 그 호차 추이 weekRoute73. 그 외에는 의도에 가장 잘 맞는 도구. 매장 질문을 총액으로 답하지 않는다. 불명확하면 clarify. 오름차순 low, 내림차순 high, 그 외 none.'}
 const wire=JSON.stringify(spec),maxIn=Buffer.byteLength(wire)+4096,maxOut=spec.max_output_tokens,at=Date.now()
 const max=Math.ceil((maxIn*rates[model][2]+maxOut*rates[model][3])*11/10)
 const db=store73({ledgerKey:env.OPSMAP_SHADOW_POSTAL_ASSET_KEY_B64,token:env.OPSMAP_PRIMARY_ARCHIVE_WRITE_TOKEN,read:env.OPSMAP_PRIMARY_ARCHIVE_READ_TOKEN})
 try{
  const first=await db.load(true),doc=first.doc
  const matches=doc.runs.filter(x=>x.project==='LOGISTICS'&&x.jobs.includes(id))
  if(matches.length)return matches.length===1&&matches[0].state==='VERIFIED'&&matches[0].input===hash(wire)&&matches[0].tool?{...matches[0].tool,cost:0,cached:true,model}:null
  const budget=reserve73(doc,at,max,'LOGISTICS')
  const row={id:randomUUID(),project:'LOGISTICS',grantStart:budget.grantStart,at,day:nowDay(at),model,effort:spec.reasoning.effort,max,debit:max,state:'RESERVED',jobs:[id],input:hash(wire)}
  doc.runs.push(row)
  const hold=await db.save(first),r=hold.doc.runs.at(-1)
  await confirmBeforeSend(db,hold,row.id,()=>need(gate73(key).ok,'CREDENTIAL_HELD'))
  let stage='UNKNOWN'
  try{
   const res=await fetch(api+'/responses',{method:'POST',body:wire,headers:{Authorization:'Bearer '+normalizeCredential(key),'OpenAI-Organization':org,'Content-Type':'application/json','X-Client-Request-Id':row.id},redirect:'error',signal:AbortSignal.timeout(26000)})
   r.http=res.status
   if([401,403].includes(res.status))authHeld73=true
   const got=await res.json()
   if(!res.ok)reportAccess73(res,got)
   if(billing(got)||res.status===402){stage='BILLING';throw Error()}
   need(res.ok);stage='COST_HELD';observe73(r,got,res,model)
   const u=safeUsage73(r,got,model,maxIn,maxOut,max,hold.doc)
   r.debit=u.usdNano;stage='CONTENT_HELD'
   const calls=got.output.filter(t=>t.type!=='reasoning')
   need(got.status==='completed'&&calls.length===1&&calls[0].type==='function_call'&&calls[0].name===fn)
   const pick=JSON.parse(calls[0].arguments)
   need(Object.keys(pick).sort().join()===Object.keys(props).sort().join())
   if(insight)need(commentary73(pick.text,['routeEffect','productivity']))
   else need(tools73.includes(pick.task)&&axes73.includes(pick.axis)&&props.direction.enum.includes(pick.direction))
   r.tool=pick;stage='VERIFIED'
  }catch{}
  if(['UNKNOWN','BILLING','COST_HELD'].includes(stage))hold.doc.stop=stage
  r.state=stage;r.finished=Date.now()
  await db.save(hold)
  record('LOGISTICS',{model,effort:r.effort,mode,state:stage,task:r.tool?.task||null,usage:r.usage,debit:r.debit,elapsed:r.finished-r.at})
  return r.tool?{...r.tool,cost:r.debit,cached:false,model}:null
 }finally{db.close()}
}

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
   if(intent==='tools'){
    const args=toolArgs73(values,options,kind)
    need(id===hash(['intent-v2',args]),'TOOL_DIGEST')
    seen73.set(nonce,t+60000);serving73=true;claimed=true
    const tool=await reason73({env,key,org,id,args})
    if(!tool)return hold()
    return res.json({box:wire.seal('reply',{nonce,id,tool})})
   }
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
