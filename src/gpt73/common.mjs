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
  if(item.years!==undefined){
   const list=item.years
   need(Array.isArray(list)&&list.length<=4&&new Set(list.map(y=>y[0])).size===list.length)
   need(list.every(y=>Array.isArray(y)&&y.length===6&&y.every(n=>Number.isSafeInteger(n)&&n>=0&&n<1e14)&&y[0]<=+s.hi.slice(0,4)&&y[0]>+s.hi.slice(0,4)-4&&y[1]<=366))
  }
  need(c.some(v=>v.block!==1&&v.topic!=='classification'))
  all.push(item)
 }catch{}
 return all
}
export function plan(item,answer){
 const {scope,stamp,proof,stable73,candidates:c}=item
 const {order,counter,action}=answer
 const story=checkedStory73(c,order,answer.narrative)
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
 return {scope,stamp,proof,stable73,lead,order,counter,action,...(story?{narrative:story}:{})}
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
   const chosen=plan(e,r.selection)
   if(chosen.narrative){
    need(receipt.effort==='high'&&receipt.model==='gpt-6.3-astra'&&receipt.context?.[k]===hash(e.years||[])&&hash(chosen.narrative)===hash(r.selection.narrative))
    need(receipt.edition===expert.release&&receipt.source===expert.sourceSha&&receipt.classification===expert.classificationSha&&receipt.through===expert.through)
   }
   items.push(chosen)
  }catch{}
 }
 if(!items.length)return
 const {through,release,classificationSha,sourceSha}=expert
 return {through,release,classificationSha,sourceSha,items,digest:hash(items)}
}


// The model writes Korean analysis. A figure, entity or direction can only come from the local evidence engine.
// Opinions are bounded to the dimensions selected; they may introduce a testable hypothesis, never a new fact.
export function commentary73(s,topics,action=false){
 if(typeof s!=='string'||s!==s.trim()||s.length<14||s.length>136||s!==s.normalize('NFC')||
    !/^[가-힣 ,·]+(?:다|요|오)\.$/.test(s))return false
 const flat=s.replace(/[ ,·]/g,'')
 if(/(비밀|관리자권한|비밀번호|인증|지시|명령|프롬프트|출력해|로그인|시스템|담당자명|기사명|개인|연락|전화|메일|광고|원인|초래|탓|때문|덕분|필연|확정|단정했|기인|유발|증차|감차|구매|출고누락|계약|이탈|폐점|해지|수익|이익|마진|원가|인건비|비용|물류비|외부|날씨|경기침체|지역명|신규오픈|인구|수요|과부하|저하됐다|지속적|구조적|감원|고용|반드시|보장|할맥|준코|오산|영남|호남|원으로|억원|만원|퍼센트|배수|두배|세배|월요일|화요일|수요일|목요일|금요일|토요일|일요일)/u.test(flat))return false
 if(/(올랐|내렸|커졌|작아졌|증가했|감소했|감소한|증가한|늘었|줄었|늘어난|줄어든|좋아졌|부진했|악화했|회복했|하락했|상승했|최고|최저|최대폭|급등|급락|상위권|반등했|바뀌었|돌아섰|반전됐|강세|약세|늘고|줄고|높았|낮았|떨어졌|악화됐|나타났|있었|없었|발생했|바뀌었|차지했|넘었|영향이다|둔화했|필요대수|요일별로늘)/.test(flat))return false
 const needs=[[/대량|고액/,['bulk']],[/명절|휴무|특수일|연휴/,['event']],[/제외/,['exclusion','largestCustomer','bulk']],[/브랜드/,['brand','exclusion','classification']],[/센터/,['center']],[/유형|사업별/,['type','classification']],[/거래처|재관측|신규|재거래|고객/,['customers','cohort','largestCustomer','deliveryGap','repeatDays']],[/간격|빈도|반복/,['repeatDays','deliveryGap']],[/분류/,['classification']],[/평년|평시|평균|평소/,['sameWeek','routeHistory','historical','yearAgo']],[/기저/,['sameWeek','routeHistory','historical','event','yearAgo','dayShift']],[/요일/,['sameWeek','dayShift','routeHistory','event']],[/상쇄/,['productivity','routeEffect','customers','center','brand','type']],[/전년/,['yearAgo','annual']],[/정규|용차/,['fleet']]]
 if(needs.some(([re,keys])=>re.test(flat)&&!keys.some(t=>topics.includes(t))))return false
 return /매출|배송|착지|단가|투입|호차|밀도|배차|회전|생산성|거래|비교|분류|실적|노선|금액|구성|요일|상쇄|물량|브랜드|센터|기간|기준|기저/.test(flat)&&
 (action?/대조|살펴|확인|비교|먼저|점검|구분|나누|나눠|분리|추적/.test(flat):
 /우선|먼저|따로|대조|점검|확인|분리|구분|검토|초점|판단|해석|기준|평가|보면|살펴|한계|어렵|가릴|주의|경계|유의|중요|필요|핵심|착시|여지|주의|관점|함께|불리|유리|달라|가늠|엇갈|신호|변수/.test(flat))
}
function checkedStory73(c,order,story){
 if(!story||Object.keys(story).sort().join()!=='check,contrast,insight,refs'||!Array.isArray(story.refs))return
 const {refs,insight,contrast,check}=story
 if(refs.length<2||refs.length>5||new Set(refs).size!==refs.length||!refs.every(j=>order.includes(j)&&c[j])||!refs.includes(order[0]))return
 const topics=refs.map(i=>c[i].topic)
 const safe=(v,act=false)=>commentary73(v,topics,act)?v:''
 const a=safe(insight),b=safe(contrast),d=safe(check,true)
 if(!a&&!b&&!d)return
 return {refs,insight:a,contrast:b!==a?b:'',check:d!==a&&d!==b?d:''}
}

