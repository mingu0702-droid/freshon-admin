import {classify} from '../public/opsmap/sales/productivity.mjs'
import {createHash} from 'node:crypto'
export const naverMark=value=>/(?:^|[^a-z0-9])n\s*\+|(?:^|[\s[(【])네이버(?:$|[\s)\]】])/iu.test(String(value??'').normalize('NFKC').trim())
const pct=(a,b)=>b&&a!=null?100*a/b:null
const sum=(xs,f)=>xs.reduce((a,x)=>a+f(x),0)
const names=['오산','영남','호남']
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex')

export function compactNaver(d){
 const rows=d.rows.filter(x=>naverMark(x[6]))
 const routes=new Map(),areas=new Map()
 for(const [id,v,n,,p,k] of d.rows){
  if(!routes.has(v))routes.set(v,[0,new Set()])
  routes.get(v)[0]+=n;routes.get(v)[1].add(id)
  if(!areas.has(k+'|'+p))areas.set(k+'|'+p,[p,k,0,new Set()])
  const a=areas.get(k+'|'+p);a[2]+=n;a[3].add(id)
 }
 const vehicles=new Map(rows.map(x=>[x[1],[routes.get(x[1])[0],routes.get(x[1])[1].size]]))
 return {...d,rows,vehicles,areas:[...areas.values()].map(([p,k,n,ids])=>[p,k,n,[...ids]])}
}

// rows are the complete verified day. The channel is a single attribute, never an appended sale.
export function concentration(A,B,past=new Set()){
 const ranked=[...A].sort(([i,a],[j,b])=>b-a||i-j)
 if(!ranked.length)return {}
 const total=sum(ranked,x=>x[1]),[top,amount]=ranked[0]
 const share=n=>pct(sum(ranked.slice(0,n),x=>x[1]),total)
 const result={topShare:share(1),fiveShare:share(5),tenShare:share(10),rest:total-amount}
 if(!B)return result
 const prior=sum([...B.values()],x=>x),restBefore=prior-(B.get(top)??0)
 let commonA=0,commonB=0,freshAmount=0
 for(const [id,v] of ranked){
  if(B.has(id)){commonA+=v;commonB+=B.get(id)}
  else if(!past.has(id))freshAmount+=v
 }
 return {...result,restBefore,restChange:result.rest-restBefore,restRate:pct(result.rest-restBefore,restBefore),
  commonRate:pct(commonA-commonB,commonB),freshAmount,freshShare:pct(freshAmount,total-prior)}
}
export function naverReader(days,position=()=>null){
 const seen=new Set()
 for(const d of days){
  const k=d.date+d.center
  if(seen.has(k)||!names.includes(d.center)||!Number.isSafeInteger(d.total))throw Error('DAY')
  seen.add(k)
  if(d.areas&&sum(d.areas,a=>a[2])!==d.total)throw Error('AREA_TOTAL')
  if(d.rows){
   if(d.rows.some(x=>!Number.isSafeInteger(x[0])||!Number.isSafeInteger(x[2])||typeof x[6]!=='string')||sum(d.rows,x=>x[2])!==(d.areas?d.amount:d.total))throw Error('ROWS')
   const hits=d.rows.filter(x=>naverMark(x[6]))
   if(d.amount!==sum(hits,x=>x[2])||new Set(hits.map(x=>x[0])).size!==d.stores)throw Error('RECONCILE')
  }
  if(![d.stores,d.amount].every(Number.isSafeInteger)||d.amount>d.total)throw Error('AMOUNT')
 }
 return ({win,keys=names,path=[],skipComparison=false,kind})=>{
 const first=days.filter(d=>d.stores>0&&keys.includes(d.center)&&d.date<=win.end).map(d=>d.date).sort()[0]
 const floor='2026-09-01'
 if(!skipComparison&&['year','cumulative'].includes(kind)&&win.end>=floor&&win.start<(first||floor)){
  win={...win,start:first||floor,noComparison:true}
 }
 const select=(lo,hi,cs)=>days.filter(x=>x.date>=lo&&x.date<=hi&&cs.includes(x.center))
 function snapshot(lo,hi,cs){
  const list=select(lo,hi,cs),missing=(1+(Date.parse(hi)-Date.parse(lo))/86400000)*cs.length-list.length
  const full=!!list.length&&list.every(d=>d.rows||!d.stores)
  const groups=new Map(),routes=new Map()
  const matches=(row,p)=>p.every((v,i)=>row[4+i]===v)
  const pick=(k='')=>{
   if(!groups.has(k))groups.set(k,{amount:0,assigned:0,excluded:0,pending:0,total:0,all:new Set(),shops:new Map(),routes:new Set(),stops:new Set()})
   return groups.get(k)
  }
  const root=pick()
  for(const d of list){
   if(!d.rows)continue
   if(d.areas&&(!skipComparison||!path.length))for(const [p,k,n,ids] of d.areas){
    if(path.length&&p!==path[0]||path.length===2&&k!==path[1])continue
    for(const g of path.length===2?[root]:[root,pick(path.length?k:p)]){
     g.total+=n
     for(const id of ids)g.all.add(id)
    }
   }
   for(const row of d.rows){
    const [id,v,n]=row,route=d.date+' '+d.center+' '+v,status=classify(v,d.center)[1]
    let t=routes.get(route)
    if(!t)routes.set(route,t={route,amount:0,ids:new Set(),nav:0,navIds:new Set()})
    if(d.vehicles){[t.amount,t.count]=d.vehicles.get(v)}else{t.amount+=n;t.ids.add(id)}
    if(!matches(row,path))continue
    for(const g of path.length===2?[root]:[root,pick(row[4+path.length])]){
     if(!d.areas){g.all.add(id);g.total+=n}
     if(!naverMark(row[6]))continue
     g.amount+=n;g[status]+=n;g.shops.set(id,(g.shops.get(id)||0)+n)
     if(status==='assigned'){g.routes.add(route);g.stops.add(route+'#'+id)}
    }
    if(naverMark(row[6])&&status==='assigned'){t.nav+=n;t.navIds.add(id)}
   }
  }
  function stats(g){
   const {amount,assigned,pending,excluded}=g,vehicles=g.routes.size,stops=g.stops.size
   return {amount,assigned,pending,excluded,vehicles,stops,stores:g.shops.size,stopsPerVehicle:vehicles?stops/vehicles:null,amountPerVehicle:vehicles?assigned/vehicles:null,perStop:stops?assigned/stops:null,share:pct(amount,g.total),reach:pct(g.shops.size,g.all.size)}
  }
  const active=[...routes.values()].filter(x=>x.navIds.size)
  const a=full?stats(root):{amount:sum(list,x=>x.amount),stores:list.filter(x=>x.stores).length<=1?sum(list,x=>x.stores):null}
  if(!path.length)a.share=pct(a.amount,sum(list,x=>x.total))
  if(full){
   a.routeShare=pct(a.assigned,sum(active,x=>x.amount));a.stopShare=pct(a.stops,sum(active,x=>x.count??x.ids.size))
  }
  const area=full?[...groups].filter(([k,g])=>k&&g.shops.size).map(([key,g])=>({key,...stats(g)})):[]
  return {groups,list,result:{a,observations:list.length,missing,area,full,shops:path.length===2&&full?[...root.shops]:[],routes:active.map(t=>[t.route,t.nav,t.navIds.size,t.amount,t.count??t.ids.size]).sort((a,b)=>b[1]-a[1]).slice(0,20)}}
 }
 const now=snapshot(win.start,win.end,keys),old=win.noComparison?null:snapshot(win.prevStart,win.prevEnd,keys)
 const current=now.result,before=!current.missing&&old&&!old.result.missing?old.result:null
 if(path.length&&(!current.full||before&&!before.full))throw Error('NO_DETAIL')
 const comparable=!!(current.full&&before?.full)
 const cohorts={area:[],shops:[]}
 const past=days.filter(d=>d.date<win.start&&keys.includes(d.center)&&d.rows&&d.stores)
 const previous=new Map()
 for(const d of past)for(const x of d.rows)if(naverMark(x[6])&&path.every((p,i)=>p===x[i+4])){
  for(const k of ['',x[4+path.length]]){
   if(!previous.has(k))previous.set(k,new Set())
   previous.get(k).add(x[0])
  }
 }
 function cohort(k){
  const A=now.groups.get(k)?.shops||new Map(),B=old?.groups.get(k)?.shops||new Map()
  const prev=previous.get(k)||new Set()
  let first=0,resumed=0,common=0,shared=0
  for(const id of new Set([...A.keys(),...(comparable?B.keys():[])])){
   let label='관측'
   if(comparable){
    if(!A.has(id))label='비교기만'
    else if(B.has(id)){shared++;common+=A.get(id)-B.get(id);label=A.get(id)<B.get(id)?'공통 감소':'공통'}
    else if(prev.has(id)){resumed++;label='재거래'}
    else{first++;label='확보분 첫 관측'}
   }
   if(!k&&path.length===2)cohorts.shops.push([id,label,position(id)])
  }
  return {stores:A.size,...(comparable?{prevStores:B.size,storeDelta:A.size-B.size,first,resumed,lost:B.size-shared,shared,common,state:!B.size&&A.size?(prev.size?'재진입':'첫 관측'):!A.size&&B.size?'당기 미거래':''}:{})}
 }
 if(current.full&&(!before||before.full)){
  if(!current.missing)current.focus=concentration(now.groups.get('').shops,comparable?old.groups.get('').shops:null,previous.get(''))
  if(comparable)cohorts.mix=cohort('');else if(path.length===2)cohort('')
  for(const k of new Set([...current.area,...(comparable?before.area:[])].map(x=>x.key))){
   const a=current.area.find(x=>x.key===k),b=before?.area.find(x=>x.key===k)
   cohorts.area.push([k,{...cohort(k),stops:a?.stops||0,stopDelta:comparable?(a?.stops||0)-(b?.stops||0):null,perStop:a?.perStop??null,share:a?.share,reach:a?.reach}])
  }
 }
 if(!current.full||before&&!before.full){current.area=[];if(before)before.area=[]}
 const comparison=path.length||skipComparison?null:[...keys,...(keys.length>1?['전체']:[])].map(c=>{
  const scope=c==='전체'?keys:[c]
  const pack=t=>t.observations?[t.a.amount,t.a.assigned,t.a.vehicles,t.a.stops,t.a.stores,t.a.share,t.a.reach,t.missing]:null
  return [c,pack(snapshot(win.start,win.end,scope).result),before?pack(snapshot(win.prevStart,win.prevEnd,scope).result):null]
 })
 const summary=now.list.sort((a,b)=>a.date.localeCompare(b.date)||a.center.localeCompare(b.center)).map(({date,center,amount,stores,total})=>({date,center,amount,stores,total}))
 const series=!path.length&&!skipComparison?naverTimeline(days.filter(d=>keys.includes(d.center)&&d.date<=win.end),keys,win.end):null
 return {naver:true,window:win,first,floor,series,current,before,comparison,summary,cohorts,sourceDigest:hash([win,keys,path,now.list.map(d=>d.version),old?.list.map(d=>d.version),summary,current.a,before?.a])}
 }
}

const dateOf=ts=>new Date(ts).toISOString().slice(0,10)
export function naverTimeline(days,keys,end){
 const seen=new Map(),events=[]
 let earliest
 for(const d of days.slice().sort((a,b)=>a.date.localeCompare(b.date))){
  if(!d.stores)continue
  earliest??=d.date
  for(const x of d.rows||[]){
   if(!naverMark(x[6]))continue
   for(const k of [d.center,x[4],x[5]])if(!seen.has(k))seen.set(k,d.date)
  }
 }
 for(const [key,date] of seen)events.push({key,date})
 function timeline(month){
  const list=[],acc=new Set()
  let prev,complete=true
  for(let lo=earliest;lo&&lo<=end;){
   const dt=new Date(lo),stop=month?Date.UTC(dt.getUTCFullYear(),dt.getUTCMonth()+1,1):Date.parse(lo)+(7-(dt.getUTCDay()+6)%7)*86400000
   const hi=dateOf(Math.min(stop-86400000,Date.parse(end)))
   const rows=days.filter(d=>d.date>=lo&&d.date<=hi)
   const missing=((Date.parse(hi)-Date.parse(lo))/86400000+1)*keys.length-rows.length
   const ids=new Set(),vehicles=new Set(),stops=new Set()
   let assigned=0,ok=rows.length>0
   for(const d of rows){
    if(!d.rows&&d.stores)ok=false
    for(const x of d.rows||[]){
     if(!naverMark(x[6]))continue
     ids.add(x[0])
     if(classify(x[1],d.center)[1]==='assigned'){
      const route=d.date+' '+d.center+' '+x[1]
      vehicles.add(route);stops.add(route+' '+x[0]);assigned+=x[2]
     }
    }
   }
   const amount=rows.length?sum(rows,x=>x.amount):null
   const total=sum(rows,x=>x.total),fresh=[...ids].filter(id=>!acc.has(id)).length
   for(const id of ids)acc.add(id)
   complete=complete&&ok&&!missing
   const comparable=ok&&!missing&&prev?.valid&&prev.length===1+(Date.parse(hi)-Date.parse(lo))/86400000
   const item={lo,hi,amount,missing,stores:ok?ids.size:null,first:complete?fresh:null,cumulative:complete?acc.size:null,vehicles:ok?vehicles.size:null,stops:ok?stops.size:null,perStop:ok&&stops.size?assigned/stops.size:null,share:pct(amount,total),delta:comparable?amount-prev.amount:null,storeDelta:comparable?ids.size-prev.stores:null,rate:comparable?pct(amount-prev.amount,prev.amount):null}
   list.push(item)
   prev={...item,valid:ok&&!missing,length:1+(Date.parse(hi)-Date.parse(lo))/86400000}
   lo=dateOf(stop)
  }
  return list
 }
 return {events,week:timeline(false),month:timeline(true),first:keys.map(center=>{
  const d=days.filter(x=>x.center===center&&x.stores).sort((a,b)=>a.date.localeCompare(b.date))[0]
  return {center,date:d?.date,stores:d?.stores,amount:d?.amount,districts:d?.rows?[...new Set(d.rows.filter(x=>naverMark(x[6])).map(x=>x[5]))]:[],regions:d?.rows?[...new Set(d.rows.filter(x=>naverMark(x[6])).map(x=>x[4]))]:[]}
 })}
}
