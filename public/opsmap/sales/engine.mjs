// Pure calculation only. Feed a single authorised source, one revision per accounting day.
// amount is the source's signed integer net amount. Do not subtract adjustments a second time.
export const dimensions = Object.freeze(['code','brand','channel','type','center','registeredCenter',
  'vehicle','baseVehicle','mode','province','district','town','category','product','status','weekday'])
const DAY = 86400000
const unknown = '미분류'
function requireData(ok,code='INVALID_SALES_INPUT') { if(!ok) throw Error(code) }
const iso = ms => new Date(ms).toISOString().slice(0,10)
function time(date) {
  const t=Date.parse(date)
  requireData(Number.isFinite(t) && iso(t)===date,'INVALID_DATE')
  return t
}
const offset = (date,n) => iso(time(date)+DAY*n)
function range(start,end) {
  const length=(time(end)-time(start))/DAY+1
  requireData(length>0 && length<=3660,'INVALID_PERIOD')
  return Array.from({length},(_,i)=>offset(start,i))
}
export function period(kind,asOf) {
  const t=time(asOf), date=new Date(t)
  if(kind==='day')return {start:asOf,end:asOf,prevStart:offset(asOf,-7),prevEnd:offset(asOf,-7)}
  if(kind==='week') {
    const start=offset(asOf,-((date.getUTCDay()+6)%7))
    return {start,end:asOf,prevStart:offset(start,-7),prevEnd:offset(asOf,-7)}
  }
  requireData(kind==='month')
  const start=asOf.slice(0,7)+'-01', last=offset(start,-1), prevStart=last.slice(0,7)+'-01'
  const cut=offset(prevStart,date.getUTCDate()-1)
  const prevEnd=offset(asOf,1).slice(8)==='01'||cut>last?last:cut
  return {start,end:asOf,prevStart,prevEnd}
}
const fmt=n=>n==null?'미확인':n.toLocaleString('ko-KR')+'원'
const text=x=>String(x??'').trim()
const keyOf=(r,d)=>d==='weekday'?'일월화수목금토'[new Date(r.date).getUTCDay()]:(text(r[d])||unknown)
const divide=(n,d)=>d>0?n/d:null
const integer=n=>{requireData(Number.isSafeInteger(n),'INVALID_AMOUNT');return n}
const sum=list=>list.reduce((n,item)=>integer(n+item),0)
function bucket() {
  return {amount:0,lines:0,stores:new Set(),orders:new Set(),deliveries:new Set(),dates:new Set(),lastDate:null}
}
function add(a,r) {
  a.amount=integer(a.amount+r.amount)
  a.lines++
  if(text(r.code)) a.stores.add(text(r.code))
  a.dates.add(r.date)
  for(const [name,field] of [['orders','orderId'],['deliveries','deliveryId']]){
    if(!text(r[field])) a[name]=null
    else a[name]?.add(text(r[field]))
  }
  if(!a.lastDate || a.lastDate<=r.date) {
    a.lastDate=r.date
    a.name=text(r.name)
  }
}
function summary(a,available) {
  const amount=available?a.amount:null
  const stores=available?a.stores.size:null
  const orders=available&&a.lines?a.orders?.size??null:null
  const deliveries=available&&a.lines?a.deliveries?.size??null:null
  return {amount,stores,orders,deliveries,lines:a.lines,lastDate:a.lastDate,activeDays:a.dates.size,
    avgStore:divide(amount,stores),avgOrder:divide(amount,orders),avgDelivery:divide(amount,deliveries)}
}
function changes(a,b,ok) {
  return ok?{delta:integer(a-b),rate:b>0?(a-b)*100/b:null}:{delta:null,rate:null}
}
function compositionOf(rows,history) {
  const out={common:0,commonDelta:0,commonCurrent:0,commonPrevious:0,onlyCurrent:0,onlyPrevious:0,
    gained:0,lost:0,firstObserved:0,resumed:0,resumedAmount:0,firstObservedAmount:0,
    frequencyEffect:0,ticketEffect:0,unlinkedDelta:0}
  for(const r of rows) {
    if(r.key===unknown){out.unlinkedDelta=r.delta; continue}
    if(r.lines && r.previousLines) {
      out.common++
      out.commonCurrent+=r.amount
      out.commonPrevious+=r.previous
      out.commonDelta+=r.delta
      // Prior ticket × change in frequency. The residual includes the interaction exactly once.
      if(r.orders && r.previousOrders && out.frequencyEffect!==null)
        out.frequencyEffect+=(r.orders-r.previousOrders)*r.previous/r.previousOrders
      else out.frequencyEffect=null
    } else if(r.lines) {
      out.onlyCurrent++
      out.gained+=r.amount
      const key=history.has(r.key)?'resumed':'firstObserved'
      r.cohort=key
      out[key]++
      out[key+'Amount']+=r.amount
    } else {
      out.onlyPrevious++
      out.lost-=r.previous
    }
  }
  out.ticketEffect=out.frequencyEffect===null?null:out.commonDelta-out.frequencyEffect
  return out
}

// One row ID identifies a source line, not a shop or an order with multiple lines.
// Records lacking IDs stay visible, but must be independently reconciled before publication.
function businessComparison(dates,prior,daily,calendar,covered,current,previous) {
  // Only an explicit open/closed calendar is admissible. Sales activity does not prove open status.
  if(!calendar || ![...dates,...prior].every(d=>['open','closed'].includes(calendar[d])&&covered.has(d)))return null
  const open=ds=>ds.filter(d=>calendar[d]==='open')
  const a=open(dates), b=open(prior), count=Math.min(a.length,b.length)
  const amount=ds=>sum(ds.map(d=>daily.get(d)??0))
  current.businessDays=a.length
  previous.businessDays=b.length
  current.avgBusinessDay=divide(amount(a),a.length)
  previous.avgBusinessDay=divide(amount(b),b.length)
  if(!count)return null
  const now=amount(a.slice(0,count)), old=amount(b.slice(0,count))
  return {count,amount:now,previous:old,...changes(now,old,true)}
}
function trends(rows,end,covered,thresholds) {
  const lastSunday=offset(end,-new Date(end).getUTCDay())
  const first=offset(lastSunday,-20), finished=range(first,lastSunday).every(d=>covered.has(d))
  const weeks={code:new Map(),brand:new Map()}
  const visits=new Map(), floor=offset(end,-179)
  for(const r of rows) {
    const code=text(r.code)
    if(code && r.date>=floor){
      if(!visits.has(code))visits.set(code,new Set())
      visits.get(code).add(r.date)
    }
    if(!finished||r.date<first||r.date>lastSunday)continue
    const i=Math.floor((time(r.date)-time(first))/DAY/7)
    for(const dimension of ['code','brand']){
      const key=keyOf(r,dimension)
      if(key===unknown)continue
      const map=weeks[dimension]
      if(!map.has(key))map.set(key,[0,0,0])
      const totals=map.get(key)
      totals[i]=integer(totals[i]+r.amount)
    }
  }
  let cutoff=end
  while(cutoff>=floor&&covered.has(cutoff))cutoff=offset(cutoff,-1)
  const overdue=[]
  const multiple=thresholds.cycleMultiple??2
  requireData(Number.isFinite(multiple)&&multiple>=1)
  for(const [key,set] of visits){
    if(set.size<4)continue
    const days=[...set].filter(d=>d>cutoff).sort().slice(-9)
    if(days.length<4)continue
    const gaps=days.slice(1).map((d,i)=>(time(d)-time(days[i]))/DAY).sort((a,b)=>a-b)
    const typical=gaps[Math.floor(gaps.length/2)], elapsed=(time(end)-time(days.at(-1)))/DAY
    if(elapsed>typical*multiple)overdue.push({key,typical,elapsed,lastDate:days.at(-1)})
  }
  const direction=map=>finished?[...map].flatMap(([key,amounts])=>{
    const [a,b,c]=amounts
    return (a>b&&b>c)||(a<b&&b<c)?[{key,amounts,delta:c-a}]:[]
  }):null
  return {first,lastSunday,code:direction(weeks.code),brand:direction(weeks.brand),overdue}
}

export function analyze(rows,options) {
  const {start,end,prevStart,prevEnd,filters={},coveredDates,thresholds={}}=options
  const dates=range(start,end), prior=prevStart&&prevEnd?range(prevStart,prevEnd):[]
  requireData(!prior.length || prevEnd<start,'OVERLAPPING_PERIODS')
  const covered=new Set(coveredDates??rows.map(r=>r.date))
  const checks=Object.entries(filters).map(([field,value])=>{
    requireData(dimensions.includes(field),'INVALID_FILTER')
    return [field,new Set((Array.isArray(value)?value:[value]).map(text))]
  })
  const missing=dates.filter(d=>!covered.has(d)), previousMissing=prior.filter(d=>!covered.has(d))
  const complete=!missing.length, comparable=complete&&prior.length>0&&!previousMissing.length
  const available=missing.length<dates.length, priorAvailable=previousMissing.length<prior.length
  const historyRows=[], periods=[[],[]], totals=[bucket(),bucket()], history=new Set(), daily=new Map()
  const versions=new Map(), ids=new Set(), seenDates=new Set(), mostRecent=new Map()
  let unkeyed=0, unlinked=0, source
  for(const r of rows) {
    if(!seenDates.has(r.date)){time(r.date); seenDates.add(r.date)}
    if(r.date>end) continue
    integer(r.amount)
    source??=text(r.source)
    requireData(source===text(r.source),'MIXED_SOURCES')
    const revision=text(r.version)
    requireData(!versions.has(r.date)||versions.get(r.date)===revision,'MIXED_REVISIONS')
    versions.set(r.date,revision)
    if(text(r.id)){
      const id=r.date+'|'+text(r.id)
      requireData(!ids.has(id),'DUPLICATE_SOURCE_LINE')
      ids.add(id)
    } else unkeyed++
    if(!covered.has(r.date)||checks.some(([d,list])=>list.size&&!list.has(keyOf(r,d))))continue
    const code=text(r.code)
    historyRows.push(r)
    if(code && (!mostRecent.has(code)||mostRecent.get(code)<r.date))mostRecent.set(code,r.date)
    if(r.date<prevStart && code)history.add(code)
    const p=r.date>=start?0:prior.length&&r.date>=prevStart&&r.date<=prevEnd?1:-1
    if(p<0)continue
    if(!code) unlinked++
    add(totals[p],r)
    periods[p].push(r)
    daily.set(r.date,integer((daily.get(r.date)??0)+r.amount))
  }
  const current=summary(totals[0],available), previous=summary(totals[1],priorAvailable)
  const {delta,rate}=changes(current.amount,previous.amount,comparable)
  const groups={}
  for(const d of dimensions) {
    const map=new Map()
    for(const [p,records] of periods.entries())for(const r of records){
      const key=keyOf(r,d)
      if(!map.has(key))map.set(key,[bucket(),bucket()])
      add(map.get(key)[p],r)
    }
    const result=[]
    for(const [key,[a,b]] of map) {
      const now=summary(a,available), old=summary(b,priorAvailable)
      result.push({key,label:d==='code'?(a.name||b.name||key):key,...now,
        lastDate:a.lastDate||b.lastDate,previous:old.amount,previousStores:old.stores,
        previousLines:b.lines,previousOrders:old.orders,previousDeliveries:old.deliveries,
        share:current.amount>0?now.amount*100/current.amount:null,
        previousShare:previous.amount>0?old.amount*100/previous.amount:null,
        ...changes(now.amount,old.amount,comparable)})
    }
    requireData((!available||sum(result.map(r=>r.amount))===current.amount) &&
      (!priorAvailable||sum(result.map(r=>r.previous))===previous.amount) &&
      (!comparable||sum(result.map(r=>r.delta))===delta),'SALES_MISMATCH')
    groups[d]=result.sort((a,b)=>b.amount-a.amount||a.key.localeCompare(b.key))
  }
  const days=dates.map(date=>({date,amount:covered.has(date)?daily.get(date)??0:null}))
  const composition=comparable?compositionOf(groups.code,history):null
  if(composition)requireData(composition.commonDelta+composition.gained+composition.lost+composition.unlinkedDelta===delta,'COHORT_MISMATCH')
  const top={}
  for(const n of [10,50,100])top[n]=current.amount>0?sum(groups.code.filter(r=>r.key!==unknown).slice(0,n).map(r=>r.amount))*100/current.amount:null
  const inactivity={}
  for(const n of new Set([7,14,30,thresholds.days??14])){
    requireData(Number.isInteger(n)&&n>0&&n<=366)
    const first=offset(end,1-n)
    inactivity[n]=range(first,end).every(d=>covered.has(d))?
      [...mostRecent].filter(([,date])=>date<first).map(([key,lastDate])=>({key,lastDate})):null
  }
  const business=businessComparison(dates,prior,daily,options.calendar,covered,current,previous)
  const trend=trends(historyRows,end,covered,thresholds)
  const report={business,trend,start,end,prevStart,prevEnd,source,complete,comparable,missing,previousMissing,
    current,previous,delta,rate,groups,days,composition,top,inactivity,unkeyed,unlinked}
  return {...report,...describe(report,thresholds)}
}
function describe(report,{days=14,minAmount=0,minOrders=0,dropPercent=20}={}) {
  const {groups,composition:c,delta,rate,current,complete,comparable,missing,inactivity}=report
  const feedback=[],questions=[]
  const note=(text,evidence='code',key=null)=>feedback.push({text,evidence,key})
  const ask=(title,dimension,items,answer)=>questions.push({title,dimension,keys:items.map(r=>r.key),answer})
  const lack='기간 자료가 부족해 비교를 보류합니다.'
  const shops=groups.code.filter(r=>r.key!==unknown)
  const up=(d,sign)=>groups[d].filter(r=>r.delta*sign>0 && r.key!==unknown).sort((a,b)=>sign*(b.delta-a.delta))
  const change=r=>r.label+' '+fmt(Math.abs(r.delta))+(r.delta>0?' 증가':' 감소')
  const ranking=(title,d,items)=>{
    const answer=!comparable?lack:items.length?change(items[0]):'확인된 해당 항목 없음'
    ask(title,d,items,answer)
    if(comparable&&items.length)note(answer,d,items[0].key)
  }
  note((complete?'기간 합계 ':'확보일 소계 ')+fmt(current.amount)+' · 확인 거래처 '+(current.stores??'미확인')+'곳')
  if(!complete) note('미수집 '+missing.length+'일을 합계에서 제외했습니다.')
  if(comparable) {
    note('비교 기간 대비 '+fmt(delta)+(rate==null?'':' ('+rate.toFixed(1)+'%)'))
    note('공통 '+c.common+'곳 변동 '+fmt(c.commonDelta)+' · 이번 기간만 '+fmt(c.gained)+' · 이전 기간만 '+fmt(c.lost))
    note('관측 내 첫 거래 '+c.firstObserved+'곳 · 이전 이력 후 재거래 '+c.resumed+'곳')
  } else note(lack)
  ranking('어디에서 가장 많이 증가했나요?','code',up('code',1))
  ranking('가장 큰 감소 거래처는 어디인가요?','code',up('code',-1))
  ranking('가장 많이 증가한 브랜드는?','brand',up('brand',1))
  ranking('감소액이 가장 큰 브랜드는?','brand',up('brand',-1))
  ranking('어느 지역에서 감소했나요?','district',up('district',-1))
  ranking('어느 지역에서 증가했나요?','district',up('district',1))
  ranking('어느 채널이 증가했나요?','channel',up('channel',1))
  ranking('어느 채널이 감소했나요?','channel',up('channel',-1))
  for(const key of ['척척밥상','네이버','N+','RS']){
    const rows=groups.channel.filter(r=>r.key===key)
    ask(key+' 실적은?','channel',rows,rows.length?fmt(rows[0].amount):'해당 채널 근거 미확인')
    if(rows.length)note(key+' '+fmt(rows[0].amount)+' · 증감 '+fmt(rows[0].delta),'channel',key)
    ask(key+' 제외 금액은?','channel',rows.length?groups.channel.filter(r=>r.key!==key):[],
      rows.length&&complete&&!groups.channel.some(r=>r.key===unknown)?fmt(current.amount-rows[0].amount):'채널별 근거 부족')
  }
  ask('공통 거래점 실적 변화는?','code',shops.filter(r=>r.lines&&r.previousLines),c?fmt(c.commonDelta):lack)
  ask('이번 기간에만 거래한 점포는?','code',shops.filter(r=>r.cohort),c?fmt(c.gained):lack)
  const {trend,business}=report
  if(business)note('동일 영업일 '+business.count+'일 기준 증감 '+fmt(business.delta))
  for(const d of ['code','brand'])for(const sign of [1,-1]){
    const matches=trend[d]?.filter(r=>r.delta*sign>0)??[]
    ask('최근 3개 완료 주에 연속 '+(sign>0?'증가':'감소')+'한 '+(d==='code'?'점포':'브랜드')+'는?',d,matches,
      trend[d]?matches.length+'건':'3주 수집자료 부족')
  }
  ask('기존 거래 주기보다 지연된 곳은?','code',trend.overdue,trend.overdue.length+'곳 · 연속 관측 4일 이상 거래점 기준')
  const fewer=shops.filter(r=>r.orders!=null&&r.previousOrders!=null&&r.orders<r.previousOrders)
  ask('거래 횟수가 줄었나요?','code',fewer,comparable&&current.orders&&report.previous.orders?fewer.length+'곳':'거래 ID 또는 비교 자료 부족')
  const quiet=inactivity[days]
  ask('최근 '+days+'일 미거래처는?','code',quiet??[],quiet?quiet.length+'곳':lack)
  if(quiet)note('관측 이력 중 최근 '+days+'일 미거래 '+quiet.length+'곳')
  const frequency=shops.filter(r=>r.deliveries!=null&&r.previousDeliveries!=null&&r.deliveries>r.previousDeliveries&&r.delta<0)
  ask('배송이 늘고 금액이 줄었나요?','code',frequency,!comparable||!current.deliveries||!report.previous.deliveries?
    '배송 ID 또는 비교 자료 부족':frequency.length+'곳')
  const watch=up('code',-1).filter(r=>r.previous>=minAmount&&r.rate!=null&&r.rate<=-dropPercent&&
    (!minOrders||r.previousOrders>=minOrders))
  ask('우선 확인할 감소 거래처는?','code',watch,comparable?watch.length+'곳':lack)
  if(watch.length)note('우선 확인 대상 '+watch.length+'곳 · '+change(watch[0]),'code',watch[0].key)
  const concentration=report.top[10]==null?'산출 보류':'상위 10곳 비중 '+report.top[10].toFixed(1)+'%'
  ask('상위 거래처 집중도는?','code',shops.slice(0,10),concentration)
  note(concentration)
  if(report.unkeyed)note('원천 행 식별자가 없는 자료가 포함되어 중복 여부 추가 확인이 필요합니다.')
  if(report.unlinked)note('고객코드 미확인 행은 총액에 포함하고 거래처 수에서 제외했습니다.')
  note('금액 변화의 영업상 원인은 별도 확인이 필요합니다.')
  return {feedback,questions}
}

// External transport is intentionally absent. A future ranker can only select fact IDs.
// No labels, source keys, dates or free text cross this boundary.
export function aiFacts(report) {
  requireData(report.complete && report.comparable && !report.unkeyed && !report.unlinked,'INCOMPLETE_EVIDENCE')
  return {schema:1,current:report.current.amount,previous:report.previous.amount,
    delta:report.delta,stores:report.current.stores,
    facts:report.feedback.map(({evidence,key},id)=>{
      const row=report.groups[evidence]?.find(r=>r.key===key)
      return {id,dimension:evidence,amount:row?.amount??null,delta:row?.delta??null}
    })}
}
export function validateSelection(report,response) {
  const facts=aiFacts(report)
  requireData(response?.schema===1 && Object.keys(response).sort().join(',')==='ids,schema' &&
    Array.isArray(response.ids)&&response.ids.length>0&&response.ids.length<=facts.facts.length&&
    new Set(response.ids).size===response.ids.length&&response.ids.every(id=>Number.isInteger(id)&&id>=0&&id<facts.facts.length),
    'INVALID_AI_OUTPUT')
  return response.ids.map(id=>report.feedback[id])
}
