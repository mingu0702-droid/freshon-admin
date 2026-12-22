import {classify} from './managerHistoryPage.mjs'
import {digest} from './salesPacket.mjs'
import {createHmac} from 'node:crypto'
const add=(m,k,n)=>m.set(k,(m.get(k)||0)+n)
const bucket=()=>({n:0,amount:0,assigned:0,v:0,s:0})
const plus=(t,d)=>{t.n++;t.amount+=d.amount;t.assigned+=d.assigned;t.v+=d.vehicles;t.s+=d.stops}
const turn=t=>[t.amount,t.assigned,t.v,t.s,t.v?t.s/t.v:null,t.v?t.assigned/t.v:null,t.s?t.assigned/t.s:null]
const fields=['amount','assigned','vehicles','stops','stopsPerVehicle','amountPerVehicle','perStop']
export function enrichInputs(inputs,index,brand,key){
 const trend=new Map(),state=inputs.map(({packet:p})=>({p,counts:[{pending:0,excluded:0},{pending:0,excluded:0}],now:new Map(),old:new Map(),prior:new Set(),regions:new Map(),types:new Map()}))
 for(const d of index.summary){
  const y=d.date.slice(0,4)
  for(const k of [y,y+'Q'+Math.ceil(Number(d.date.slice(5,7))/3),d.date.slice(0,7)]){
   if(!trend.has(k))trend.set(k,bucket())
   plus(trend.get(k),d)
  }
 }
 function feed(date,center,rows,counts){
  for(const x of state){
   const w=x.p.window
   const i=date>=w.start&&date<=w.end?0:!w.noComparison&&date>=w.prevStart&&date<=w.prevEnd?1:-1
   if(i<0){if(date<w.start)for(const [id] of rows)x.prior.add(id);continue}
   if(counts){x.counts[i].pending+=counts.pending;x.counts[i].excluded+=counts.excluded}
   for(const [id,route,v,,province,district] of rows){
    const state=counts?'assigned':classify(route,center)[1]
    if(state!=='assigned')x.counts[i][state==='pending'?'pending':'excluded']++
    add(i?x.old:x.now,id,v)
    const k=district==='미분류'?province+' 미분류':district
    if(!x.regions.has(k))x.regions.set(k,[new Map(),new Map()])
    add(x.regions.get(k)[i],id,v)
    const label=brand.has(id)?'척척밥상':'미분류'
    if(!x.types.has(label))x.types.set(label,[new Map(),new Map()])
    add(x.types.get(label)[i],id,v)
   }
  }
 }
 function finish(){
  const sum=m=>[...m.values()].reduce((s,v)=>s+v,0)
  for(const x of state){
   const p=x.p,w=p.window,metrics=p.metrics,now=x.now,old=x.old
   const addMetric=(id,label,value,unit)=>{
    if(value==null)return
    if(!Number.isFinite(value))throw Error('METRIC')
    metrics[id]=value;p.dictionary[id]={label,unit}
   }
   const stats=(list,id,title)=>{
    fields.forEach((f,i)=>addMetric(id+'_'+f,title+' '+p.dictionary['now_'+f].label,list[i],p.dictionary['now_'+f].unit))
   }
   const roll=(k,title,a,b)=>{
    addMetric(k+'_amount',title+' 배송금액',a,'원')
    if(!w.noComparison&&b!=null){
     addMetric(k+'_previous',title+' 비교 배송금액',b,'원')
     addMetric(k+'_delta',title+' 증감액',a-b,'원')
    }
   }
   if(sum(now)!==metrics.now_amount||!w.noComparison&&sum(old)!==metrics.prev_amount)throw Error('MIX')
   for(const [i,c] of ['오산','영남','호남'].entries()){
    const list=index.summary.filter(t=>t.center===c),a=bucket(),b=bucket()
    for(const d of list){
     if(d.date>=w.start&&d.date<=w.end)plus(a,d)
     if(!w.noComparison&&d.date>=w.prevStart&&d.date<=w.prevEnd)plus(b,d)
    }
    stats(turn(a),'center'+i,c)
    if(!w.noComparison){
     stats(turn(b),'prevcenter'+i,c+' 비교')
     addMetric('center'+i+'_delta',c+' 증감',a.amount-b.amount,'원')
    }
   }
   for(const [tag,lo,hi] of [['now',w.start,w.end],...(!w.noComparison?[['prev',w.prevStart,w.prevEnd]]:[])]){
    const counts=x.counts[tag==='now'?0:1]
    for(const [name,label] of [['pending','미배정'],['excluded','기타 제외']])addMetric(tag+'_'+name+'Rows',(tag==='now'?'현재 ':'비교 ')+label+' 상세행',counts[name],'건')
    const d=index.summary.filter(t=>t.date>=lo&&t.date<=hi)
    const active=new Set(d.filter(t=>!t.empty).map(t=>t.date))
    addMetric(tag+'_active',tag==='now'?'실적 관측일':'비교 실적 관측일',active.size,'일')
    addMetric(tag+'_zero',tag==='now'?'전 센터 무배차일':'비교 전 센터 무배차일',new Set(d.map(t=>t.date)).size-active.size,'일')
   }
   for(const [k,t] of trend)stats(turn(t),'t'+k.replace('-',''),k)
   for(const k of ['now','prev']){
    if(k==='prev'&&w.noComparison)continue
    const a=metrics[k+'_amount'],days=metrics[k+'_active']
    if(days)addMetric(k+'_dailyMean',(k==='now'?'현재':'비교')+' 실적 관측일 평균',a/days,'원')
   }
   const preceding=index.summary.filter(d=>d.date<w.end&&!d.empty).map(d=>d.date).sort().at(-1)
   if(p.kind==='day'&&preceding){
    const t=bucket()
    index.summary.filter(d=>d.date===preceding).forEach(d=>plus(t,d))
    stats(turn(t),'priorActive',preceding+' 직전 실적 관측일')
   }
   if(p.kind==='week'||p.kind==='month'){
    const lag=day=>p.kind==='week'?new Date(Date.parse(day)-364*86400000).toISOString().slice(0,10):(+day.slice(0,4)-1)+day.slice(4)
    const a=bucket()
    for(const d of index.summary)if(d.date>=lag(w.start)&&d.date<=lag(w.end))plus(a,d)
    stats(turn(a),'yearAgo',lag(w.start)+'~'+lag(w.end)+' 전년 대응')
   }
   const compare=!w.noComparison
   for(const [label,items] of [['district',x.regions],['brand',x.types]]){
    let i=0,rest=[0,0]
    for(const [name,[a,b]] of [...items].sort(([a],[b])=>a.localeCompare(b))){
     if(a.size<5||compare&&b.size<5){rest[0]+=sum(a);rest[1]+=sum(b);continue}
     roll(label+(i++),name+(label==='brand'?' (현행 등록 재분류)':''),sum(a),sum(b))
    }
    roll(label+'Other',label==='brand'?'소수 분류 통합':'소수 시군구 통합',rest[0],rest[1])
   }
   if(compare){
    const mix={first:0,resumed:0,lost:0,commonNow:0,commonOld:0}
    for(const [id,v] of now)mix[old.has(id)?'commonNow':x.prior.has(id)?'resumed':'first']+=v
    for(const [id,v] of old)mix[now.has(id)?'commonOld':'lost']+=v
    for(const [k,l] of Object.entries({first:'첫 관측',resumed:'재거래',lost:'비교기에만 거래',commonNow:'공통 거래처 현재',commonOld:'공통 거래처 비교'}))addMetric('mix_'+k,l+' 금액',mix[k],'원')
    if(mix.first+mix.resumed-mix.lost+mix.commonNow-mix.commonOld!==metrics.diff_amount)throw Error('CONTRIBUTION')
    const ranked=[...new Set([...now.keys(),...old.keys()])].map(id=>[id,(now.get(id)||0)-(old.get(id)||0)]).sort((a,b)=>b[1]-a[1])
    for(const [i,[id,v]] of [...ranked.filter(x=>x[1]>0).slice(0,5),...ranked.filter(x=>x[1]<0).slice(-5)].entries()){
     const alias=createHmac('sha256',key).update(p.version+'-'+id).digest('hex').slice(0,10)
     addMetric('store'+i+'_delta','비식별 기여점 '+alias+' 증감',Math.round(v/10000),'만원')
    }
   }
   p.schema=4;p.sourceBasis='FreshOn MIS 배차현황 · 호차별 고유 고객 · 영업일은 실적 관측일 · 실제 휴무 미확인'
   p.limits=['현행 척척밥상 표기는 등록 시점 기준 재분류이며 네이버·N+·RS·기타 과거 공식 귀속 미확인','소수 지역 및 브랜드 통합, 기여점은 기간 한정 별칭 및 만원 반올림','누계는 전체 기간만 표시, 전년 대비는 동일한 경과 기간에 한정','연간·분기·월간 마지막 구간은 기준일까지만 집계']
   p.version=digest([p.version,p.dictionary,p.metrics,p.limits])
   const record=inputs.find(r=>r.packet===p)
   record.check=digest([record.source,p])
  }
  return inputs
 }
 return {feed,finish}
}
