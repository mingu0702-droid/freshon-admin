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
  if(item.deep73!==undefined)dimensions73(item)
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
 let story
 if(answer.narrative?.format==='sections73'){
  const pick=compile73(item,answer.narrative.lines)
  need(pick&&hash(pick.narrative)===hash(answer.narrative)&&hash(pick.order)===hash(order)&&counter===null&&action===null)
  story=pick.narrative
 }else story=checkedStory73(c,order,answer.narrative)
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


// Bounded anonymous dimensions. No source text or store/driver IDs go into this projection.
export function dimensions73(i){
 const x=i.deep73||{}
 if(i.deep73)need(hex(x.labelSha))
 const out={}
 for(const [k,n] of Object.entries({brands:[3,2],exclude:6,mix:4,visits:4,days:[7,5],centers:[3,5],week8:1,bulk:4,reclass:[2,2]})){
  if(!Object.hasOwn(x,k))continue
  const v=x[k],row=(r,N)=>Array.isArray(r)&&r.length===N&&r.every(a=>Number.isSafeInteger(a)&&Math.abs(a)<1e14)
  need(Array.isArray(n)?Array.isArray(v)&&v.length>0&&v.length<=n[0]&&v.every(r=>row(r,n[1])):row(v,n))
  out[k]=v
 }
 const {amount:[a,b],stops:[s,t]}=i.metrics
 if(out.mix){
  const [c,d,ent,lost]=out.mix
  need(a===c+ent&&b===d+lost)
  if(out.visits)need(out.visits[2]+out.visits[3]===c-d)
 }else need(!out.visits)
 if(out.exclude){
  const [n,m,c,d,e,f]=out.exclude
  need(n>0&&n<=2&&m>=0&&m<=1&&n+m===out.brands?.length)
  for(const [j,A,B]of [[n,c,d],[n+m,e,f]])need(out.brands.slice(0,j).reduce((z,r)=>z-r[0],a)===A&&out.brands.slice(0,j).reduce((z,r)=>z-r[1],b)===B)
 }
 for(const k of ['days','centers'])if(out[k]){
  const rows=out[k]
  need(rows.every(r=>r[0]>0&&r[0]<=(k==='days'?7:3))&&new Set(rows.map(r=>r[0])).size===rows.length)
  need([a,b,s,t].every((n,j)=>rows.reduce((u,r)=>u+r[j+1],0)===n))
 }
 if(out.bulk)need(out.bulk.every(x=>x>=0)&&out.bulk[0]+out.bulk[2]<=a&&out.bulk[1]+out.bulk[3]<=b)
 return out
}
export const bindEdition73=i=>hash(['analysis73.sections',i.scope,i.metrics,i.stable73,i.deep73||null])
export function facts73(i,labels){
 const {amount:[a,b],assigned:[p,q],routes:[r,y],stops:[s,t]}=i.metrics,o=dimensions73(i),f={}
 if(i.deep73&&labels)need(hash(labels)===i.deep73.labelSha)
 const delta=a-b,pct=(a,b)=>b>0?+(100*(a-b)/b).toFixed(6):null
 const add=(key,topic,nums,sign=nums[0])=>{if(nums.every(Number.isFinite))f[key]={topic,nums,sign:Math.sign(sign)}}
 add('S','historical',[delta,pct(a,b)])
 if(o.week8)add('W','sameWeek',[o.week8[0]/1e6])
 add('R','routeEffect',[r-y,r,y]);add('L','routeEffect',[s-t,s,t]);add('D','routeEffect',[pct(s/r,t/y)])
 add('U','routeEffect',[pct(p/s,q/t)]);add('P','routeEffect',[pct(p/r,q/y)])
 const contribution=n=>delta?[n,pct(n+Math.abs(delta),Math.abs(delta))*Math.sign(delta)]:[n]
 for(const [j,[c,d]] of (o.brands||[]).entries())add('B'+(j+1),'brand',contribution(c-d))
 if(o.exclude){
  const [j,h,c,d,e,g]=o.exclude
  add('X','exclusion',[pct(c,d),c,d,j])
  if(h)add('Y','exclusion',[pct(e,g),e,g,j+h])
 }
 if(o.mix){
  const [c,d,x,y]=o.mix
  add('M','customers',contribution(c-d));add('N','customers',contribution(x-y))
 }
 if(o.visits){
  const [c,d,x,y]=o.visits
  add('F','repeatDays',[x,c,d]);add('G','repeatDays',[y])
 }
 for(const [tag,k] of [['T','days'],['C','centers']]){
  for(const [j,c,d,x,y] of o[k]||[])add(tag+j,k==='days'?'dayShift':'center',[c-d,x-y,...contribution(c-d).slice(1)])
 }
 if(o.bulk){
  const [u,v,h,j]=o.bulk
  if(u||v)add('K','bulk',[pct(a-u,b-v),u,v]);if(h||j)add('Q','bulk',[h,j],0)
 }
 for(const [j,[c,d]] of (o.reclass||[]).entries())add('A'+(j+1),'classification',[c-d,c,d])
 for(const [topic,key]of [['largestCustomer','I'],['event','E'],['historical','H'],['yearAgo','J'],['repeatDays','V'],['deliveryGap','GAP']]){
  const z=i.candidates.find(c=>c.topic===topic)
  if(z)add(key,topic,z.facts.slice(0,2),z.facts[key==='I'?1:0])
 }
 return f
}
export const tokenPattern73=/\[([A-Z]+[1-9]?)\]/g
export const tokens73=s=>[...s.matchAll(tokenPattern73)].map(m=>m[1])
// A positive indicator elsewhere in the sentence cannot validate a reversed
// claim about a named measure. Pairs keep their two distinct observations.
const up73=/증가|상승|늘(?:어|었|고|면|지|어난|었으|린|리)|올랐|오른|올라|높(?:아|았|습|게|은)|반등|증액|강세|플러스|개선됐|상회|웃돌|급증|급등|넘었|넘어섰/
const down73=/감소|하락|줄(?:어|었|고|면|지|인|이)|낮(?:아|았|습|게|은)|내려|내렸|악화됐|마이너스|(?<!증)감액|밑돌|하회|급감|급락|못미|떨어졌|떨어진/
function signs73(f,k){
 const v=f[k]
 return /^[CTE]/.test(k)?[v.sign,Math.sign(v.nums[1])]:[v.sign]
}
function aligned73(line,keys,f){
 const signs=new Set(keys.flatMap(k=>signs73(f,k)))
 const raw=line.replace(/[ ·]/g,'')
 // Removing an offsetting business is distinct from the remaining growth rate.
 const clean=s=>s.replace(/(?:증가|감소)(?:주도|기여|쪽|브랜드|분)(?=까지|마저|도|을|를|의|제외|빼|뺀)/g,'')
 const s=keys.some(k=>k==='X'||k==='Y')?clean(raw):raw
 if(up73.test(s)&&!signs.has(1)||down73.test(s)&&!signs.has(-1))return false
 if(/반전|엇갈|방향이달|상쇄|방향이반대/.test(s)&&!(signs.has(1)&&signs.has(-1)))return false
 for(const m of s.matchAll(tokenPattern73)){
  const k=m[1],tail=s.slice(m.index+m[0].length).split(/[,[]/)[0]
  const subject=/^(?:은|는|가|이|에서|으로|로|의)?(?:(?:금액|매출|배송금액|착지|실적|배송|평시|평균|전주|전월|전년|평소|수준|같은요일|대비|보다|더|으?로|는|이|을|를|은|가|크게|오히려|소폭)){0,8}/.exec(tail)[0]
  const pred=tail.slice(subject.length)
  if(!pred||/^(?:증가|감소|상승|하락)(?:세)?(?:로|로는|를|가|하지|한것은|분)/.test(pred))continue
  let allowed=signs73(f,k)
  if(/^[CT]/.test(k)){
   if(/착지/.test(subject))allowed=allowed.slice(1)
   else if(/금액|매출/.test(subject))allowed=allowed.slice(0,1)
  }
  if(pred.search(up73)===0&&!allowed.includes(1)||pred.search(down73)===0&&!allowed.includes(-1))return false
 }
 return true
}
function readLines73(i,lines){
 const f=facts73(i),seen=new Set(),result=[]
 if(!Array.isArray(lines)||lines.length>32)return
 for(const raw of lines){
  if(typeof raw!=='string'||raw.length>260)continue
  const line=raw.trim().normalize('NFC'),keys=tokens73(line)
  if(!keys.length||keys.length>9||keys.some(k=>!f[k])||new Set(keys).size!==keys.length)continue
  const s=line.replace(tokenPattern73,'').replaceAll(' ','')
  if(!/^[가-힣 ,·]+(?:다|요)\.$/.test(line.replace(tokenPattern73,'값'))||s.length<9||result.includes(line))continue
  if(/비밀|비밀번호|시스템|인증|지시|담당자|기사|개인정보|수수료|고객명|우편|전화|주소|판촉|경기침체|날씨|급여|계약|단종|폐점|실패|수익|이익|원가|이탈|매입|증차|감차|배차확정|신규개점|정책|휴점|실제주문|재고|예측|가격인상|단가인상|할인|결품|물가|판매량|광고|휴가|때문|초래|무조건|확실히|(?<!투)입증|인과|원인입|원인이었|원인으로|인력부족|인건비|영업중단|덕분|탓입|반드시|발주량|생산량|할맥|준코|척척밥상|킹콩부대찌개|후참잘|후라이드참잘하는집|순수덮밥|오산|영남|호남|억원|만원|퍼센트|배이상|배미만|절반|(?:두|세|네|다섯|여섯|일곱|여덟|아홉|열)배|매주|매달|분석하겠|해야합|하십시|확인해|확인할|필요합|필요가|비교합니다|살펴|점검합|검토합|살피|대조합|확인합니다|조사합|주요브랜드|특정브랜드|등입니다/.test(s))continue
  const has=re=>keys.some(k=>re.test(k))
  const checks=[[/브랜드|상표|가맹/,/^(B|A|X|Y)/],[/평시|평소|평균대비|통상|기저|평년/,/^(W|E|H|J)$/],[/대량|고액/,/^[KQ]$/],[/빈도|반복|일당규모|거래간격|배송주기/,/^(F|G|V|GAP)$/],[/공통|미관측|거래처|고객/,/^(M|N|F|G|V|GAP|I)$/],[/센터/,/^C/],[/요일/,/^[TW]/],[/권역|시군구/,/^never$/],[/호차|착지|투입|밀도|생산성/,/^[RLDUPCT]/],[/제외/,/^[XYIK]/],[/분류|복구/,/^A/],[/특수일|연휴|명절/,/^E/]]
  if(checks.some(([sre,kre])=>sre.test(s)&&!has(kre)))continue
  if(/전년|작년|지난해/.test(s)&&i.scope.kind!=='year'&&!has(/^J$/))continue
  if((/전주|지난주/.test(s)&&!['day','week'].includes(i.scope.kind))||
     (/전월|지난달/.test(s)&&i.scope.kind!=='month'))continue
  if(/(월|화|수|목|금|토|일)요일|첫째|둘째|해당지점|최초고객|상호명/.test(s))continue
  if(!aligned73(line,keys,f))continue
  if(!keys.some(k=>!seen.has(k)))continue
  keys.forEach(k=>seen.add(k))
  result.push(line)
 }
 if(result.length)return result
}
export function compile73(i,lines){
 const valid=readLines73(i,lines)
 if(!valid?.length)return
 const f=facts73(i),keys=valid.flatMap(tokens73)
 const topics=new Set(keys.map(k=>f[k].topic))
 const lead=i.candidates.findIndex(c=>c.block!==1&&c.topic!=='classification'&&topics.has(c.topic))
 const other=i.candidates.findIndex(c=>c.block!==1&&c.topic!=='classification')
 const order=[lead>=0?lead:other]
 return {order,counter:null,action:null,narrative:{format:'sections73',basis:bindEdition73(i),lines:valid}}
}
