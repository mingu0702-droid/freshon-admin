import {createHash} from 'node:crypto'
import {analyze,period} from '../public/opsmap/sales/engine.mjs'
import {dailyDelivery,productivity} from '../public/opsmap/sales/productivity.mjs'
export const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
const check=x=>{if(!x)throw Error('INPUT_REJECTED')}
const round=x=>Number.isFinite(x)?Math.round(x*100)/100:null
export function packet({data,totals},kind,date,{catalog={},smallLimit=null}={}){
 const window=period(kind,date), dates=totals.map(t=>t.date)
 check(new Set(dates).size===dates.length&&dates.includes(date))
 const rows=data.filter(r=>r.date<=date&&!r.cancelled)
 const seen=new Set(),byDate=new Map()
 for(const r of rows){
  const identity=[r.date,r.center,r.deliveryId||[r.vehicle,r.code,r.baseVehicle,r.amount,r.deliveries]]
  const id=JSON.stringify(identity)
  check(dates.includes(r.date)&&!seen.has(id));seen.add(id)
  if(!byDate.has(r.date))byDate.set(r.date,[])
  byDate.get(r.date).push(r)
 }
 const source=totals.filter(t=>t.date<=date).map(t=>{
  const a=byDate.get(t.date)||[]
  check(Number.isFinite(Date.parse(t.observedAt))&&t.rows===a.length&&t.sum===a.reduce((s,r)=>s+r.amount,0)&&t.n===a.reduce((s,r)=>s+r.deliveries,0))
  return [t.date,t.observedAt,digest(a)]
 })
 const r=analyze(rows,{...window,coveredDates:dates}), daily=dailyDelivery(rows)
 const metrics={},names={}
 function add(id,value,label=id){if(value!=null){check(Number.isFinite(value));metrics[id]=round(value);names[id]=label}}
 function summarize(lo,hi,prefix){
  const d=daily.filter(x=>x.date>=lo&&x.date<=hi),routes=d.flatMap(x=>x.routes)
  const items=rows.filter(x=>x.date>=lo&&x.date<=hi)
  if(!items.length)return
  const total=d.reduce((s,x)=>s+x.total,0),stores=new Set(items.map(x=>x.code)).size
  const a={...productivity(routes),total,stores,storeAvg:total/stores,excluded:d.reduce((s,x)=>s+x.unlinked,0),
   unassigned:items.filter(x=>!x.vehicle||x.vehicle==='미배정').reduce((s,x)=>s+x.amount,0)}
  for(const [k,v] of Object.entries(a))add(prefix+k,v)
  for(const [name,re] of [['regular',/^\d/],['charter',/^용/],['cheok',/^척/]]){
   const group=routes.filter(x=>re.test(x.vehicle)),p=productivity(group)
   for(const [k,v] of Object.entries(p))add(prefix+name+'_'+k,v)
   if(group.length){
    const amounts=group.map(x=>x.amount).sort((a,b)=>a-b)
    for(const i of [10,50,90])add(prefix+name+'_p'+i,amounts[Math.ceil(i*amounts.length/100)-1])
   }
  }
  check(a.amount+a.excluded===a.total)
  const accepted=items.filter(x=>!x.nonFleet&&!['택배','직송','자체배송'].includes(x.mode)&&/^(?:용|척)?[0-9]+$/.test(String(x.vehicle||'').trim()))
  const amounts=new Map()
  for(const x of accepted){
   const id=JSON.stringify([x.date,x.center,String(x.vehicle).trim(),x.trip??null,x.code])
   amounts.set(id,(amounts.get(id)||0)+x.amount)
  }
  check(amounts.size===a.stops)
  const dist=[...amounts.values()].sort((x,y)=>x-y)
  if(dist.length)for(const q of [10,50,90])add(prefix+'stopP'+q,dist[Math.ceil(q*dist.length/100)-1],'착지당 배송금액 백분위 '+q)
  for(const [i,[key,label]] of Object.entries(catalog.province||{}).entries()){
   const sub=accepted.filter(x=>x.province===key)
   if(!sub.length)continue
   const profile=productivity(dailyDelivery(sub).flatMap(x=>x.routes))
   for(const k of ['vehicles','amount','stops','amountPerVehicle','stopsPerVehicle'])add(prefix+'region'+i+'_'+k,profile[k],label+' 권역 내 '+k)
  }
  if(Number.isSafeInteger(smallLimit)&&smallLimit>0){
   add(prefix+'smallStops',dist.filter(x=>x<smallLimit).length)
  }
  return a
 }
 const a=summarize(window.start,date,'now_'),b=summarize(window.prevStart,window.prevEnd,'prev_')
 if(r.comparable&&a&&b){
  for(const k of Object.keys(a))if(a[k]!=null&&b[k]!=null){
   add('diff_'+k,a[k]-b[k]);if(b[k])add('pct_'+k,100*(a[k]/b[k]-1))
  }
  if(a.perStop!=null&&b.perStop!=null){
   const volume=Math.round((a.stops-b.stops)*b.perStop)
   add('stopEffect',volume);add('ticketEffect',a.amount-b.amount-volume)
  }
  for(const k of ['common','commonDelta','onlyCurrent','onlyPrevious','gained','lost','resumed','resumedAmount','firstObserved','firstObservedAmount'])add(k,r.composition[k])
  add('mix',r.delta-r.composition.commonDelta)
 }
 // Use only locally approved dimension dictionaries. Never emit source values for stores.
 const groups={}
 const declines={}
 if(r.comparable){
  const sums=new Map()
  for(const x of rows){
   if(!Object.hasOwn(catalog.province||{},x.province))continue
   const sign=x.date>=window.start?1:x.date>=window.prevStart&&x.date<=window.prevEnd?-1:0
   if(!sign)continue
   if(!sums.has(x.province))sums.set(x.province,new Map())
   const bag=sums.get(x.province)
   bag.set(x.code,(bag.get(x.code)||0)+sign*x.amount)
  }
  for(const [key,bag] of sums){
   const label=catalog.province[key]
   const negatives=[...bag.values()].filter(x=>x<0).sort((a,b)=>a-b).slice(0,3)
   const net=[...bag.values()].reduce((x,y)=>x+y,0)
   if(net<0){
    const idx=Object.keys(declines).length
    add('loss'+idx+'_share',100*negatives.reduce((x,y)=>x+y,0)/net,label+' 상위 감소 점포 순감 대비')
    const districts=new Map()
    for(const x of rows)if(x.province===key&&Object.hasOwn(catalog.district||{},x.district)){
     const sign=x.date>=window.start?1:x.date>=window.prevStart&&x.date<=window.prevEnd?-1:0
     districts.set(x.district,(districts.get(x.district)||0)+sign*x.amount)
    }
    const worst=[...districts].sort((a,b)=>a[1]-b[1])[0]
    if(worst?.[1]<0)add('districtLoss'+idx+'_share',100*worst[1]/net,label+' '+catalog.district[worst[0]]+' 순감 대비')
   }
   declines[label]=negatives.map((n,i)=>{
    const id='decrease_'+Object.keys(declines).length+'_'+i
    add(id,n,label+' 하락 '+(i+1));return id
   })
  }
 }
 for(const dim of ['center','province','district','brand','channel','type','code']){
  const list=r.groups[dim].filter(x=>x.key!=='미분류')
  const clean=list.filter(x=>dim==='code'||Object.hasOwn(catalog[dim]||{},x.key))
  const byChange=(x,y)=>(y.delta??y.amount)-(x.delta??x.amount)
  const sorted=clean.sort(byChange)
  const take=dim==='code'?[...new Set([...sorted.slice(0,5),...sorted.slice(-5)])]:sorted
  groups[dim]=take.map((x,i)=>{
   const id=dim+'_'+i,label=dim==='code'?'거래처 '+(i+1):catalog[dim][x.key]
   check(/^[가-힣A-Za-z0-9 +·-]{1,30}$/.test(label)&&!/[0-9]{5}/.test(label))
   add(id,x.amount,label);add(id+'_diff',x.delta,label+' 증감')
   if(r.delta)add(id+'_share',100*x.delta/r.delta,label+' 순증기여율')
   return id
  })
 }
 return {schema:1,kind,window,source:'FreshOn MIS',version:digest({source,window,kind,metrics,names,smallLimit}),
  covered:source.map(x=>x[0]).filter(d=>d>=window.start||d>=window.prevStart&&d<=window.prevEnd),
  missing:r.missing,previousMissing:r.previousMissing,comparable:r.comparable,historyStart:source[0]?.[0],
  checks:{amount:true,rows:true,deliveries:true,deliveryId:rows.every(x=>!!x.deliveryId),stops:'일자·센터·호차별 고유 고객 추정'},
  smallLimit,declines,groups,metrics,names}
}
