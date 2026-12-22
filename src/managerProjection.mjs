// MIS delivery projections only. Group each scope independently to avoid counting one route twice.
export function projectDay(date,center,rows,total,classify,namespace='history'){
 const nodes=new Map(),fleet=new Map()
 function node(p){
  const key=JSON.stringify(p)
  if(!nodes.has(key))nodes.set(key,{p,a:0,b:0,u:0,x:0,v:0,s:0,h:0,stores:new Map(),vehicles:new Set(),pairs:new Set()})
  return nodes.get(key)
 }
 for(const [id,route,value,,province,district] of rows){
  if(!id||!Number.isSafeInteger(value)||value<0)throw Error('ROW')
  const [group,state]=classify(route,center)
  if(!fleet.has(route))fleet.set(route,{group,state,amount:0,codes:new Set()})
  const f=fleet.get(route)
  f.amount+=value;f.codes.add(id)
  for(const p of [[],[province],[province,district]]){
   const n=node(p),key=JSON.stringify([route,id])
   n.a+=value;n.stores.set(id,(n.stores.get(id)||0)+value)
   if(state==='assigned'){
    n.b+=value;n.vehicles.add(route)
    if(!n.pairs.has(key))n.s++
   }else if(state==='pending')n.u+=value
   else {n.x+=value;if(!n.pairs.has(key))n.h++}
   n.pairs.add(key)
  }
 }
 const items=[...nodes.values()].map(({vehicles,pairs,stores,...n})=>({...n,v:vehicles.size,stores:[...stores]}))
 if(!rows.length||[0,1,2].some(i=>items.filter(n=>n.p.length===i).reduce((s,n)=>s+n.a,0)!==total))throw Error('PROJECTION')
 return {date,center,namespace,items,fleet:[...fleet].map(([v,f])=>[v,f.group,f.state,f.amount,f.codes.size])}
}
export function combine(parts){
 const sums=new Map()
 for(const {items} of parts)for(const n of items){
  const k=JSON.stringify(n.p)
  if(!sums.has(k))sums.set(k,{p:n.p,a:0,b:0,u:0,x:0,v:0,s:0,h:0,stores:new Map()})
  const t=sums.get(k)
  for(const j of ['a','b','u','x','v','s','h'])t[j]+=n[j]
  for(const [id,m] of n.stores)t.stores.set(id,(t.stores.get(id)||0)+m)
 }
 return [...sums.values()].map(({stores,...n})=>{
  if(n.a!==n.b+n.u+n.x||n.a!==[...stores.values()].reduce((a,b)=>a+b,0))throw Error('CHECK')
  return {...n,stores:[...stores]}
 })
}
export function rangeReport(index,{start,end,centers,path=[]}){
 if(!centers.length||new Set(centers).size!==centers.length||start>end||path.length>2)throw Error('WINDOW')
 const seen=new Set(),sources=new Set(),parts=[],daySet=new Set()
 for(const block of index){
  if(!centers.includes(block.center)||block.end<start||block.start>end)continue
  const dates=block.dates.filter(d=>d>=start&&d<=end)
  for(const d of dates){
   const key=d+':'+block.center
   if(seen.has(key))throw Error('DUPLICATE')
   seen.add(key);daySet.add(d)
  }
  if(!dates.length)continue
  if(dates.length!==block.dates.length)throw Error("PARTIAL_MONTH")
  if(block.namespace!=='zero')sources.add(block.namespace)
  for(const n of block.items){
   if(n.p.length<path.length||n.p.length>path.length+1||path.some((v,i)=>v!==n.p[i]))continue
   parts.push({items:[n]})
  }
 }
 const items=combine(parts),x=items.find(n=>n.p.length===path.length)
 const missing=((Date.parse(end)-Date.parse(start))/86400000+1)*centers.length-seen.size
 const mixed=sources.size>1
 const a={amount:x?.a??0,assigned:x?.b??0,pending:x?.u??0,excluded:x?.x??0,vehicles:x?.v??0,stops:x?.s??0,excludedStops:x?.h??0,stores:mixed?null:x?.stores.length??0,stopsPerVehicle:x?.v?x.s/x.v:null,amountPerVehicle:x?.v?x.b/x.v:null,perStop:x?.s?x.b/x.s:null}
 return {a,observations:seen.size,days:daySet.size,missing,mixed,shops:x?.stores||[],area:items.filter(n=>n!==x).map(n=>({key:n.p.at(-1),amount:n.a,stores:mixed?null:n.stores.length}))}
}
// The national view never touches a shop's delivery amounts. A scope uses
// one monthly rollup, except at a partial boundary where daily rollups are used.
export async function projectedRange(index,read,start,end,centers,path=[],detail=false){
 if(!centers.length||new Set(centers).size!==centers.length||start>end||path.length>2)throw Error('WINDOW')
 const ready=index.prepared?.[JSON.stringify([start,end,centers])]
 if(ready&&!path.length&&!detail)return read(ready)
 if(detail&&path.length!==2)throw Error('DISTRICT_REQUIRED')
 const seen=new Set(),dates=new Set(),sources=new Set(),shops=new Map(),area=new Map(),ids=new Map()
 const a={amount:0,assigned:0,pending:0,excluded:0,vehicles:0,stops:0,excludedStops:0}
 for(const m of index.months){
  if(!centers.includes(m.center)||m.end<start||m.start>end)continue
  let included=0
  for(const d of m.dates){
   if(d<start||d>end)continue
   const key=d+':'+m.center
   if(seen.has(key))throw Error('DUPLICATE')
   seen.add(key);dates.add(d);included++
  }
  if(!included||m.namespace==='zero')continue
  const refs=m.scopes[JSON.stringify(path.slice(0,1))]
  if(!refs)continue
  const add=items=>{
   for(const n of items){
    if(!path.every((v,i)=>n.p[i]===v))continue
    if(n.p.length===path.length){
     a.amount+=n.a;a.assigned+=n.b;a.pending+=n.u;a.excluded+=n.x;a.vehicles+=n.v;a.stops+=n.s;a.excludedStops+=n.h
     sources.add(m.namespace)
     for(let i=0;i<n.bits.length;i+=2)ids.set(n.bits[i],(ids.get(n.bits[i])||0)|n.bits[i+1])
    }else if(n.p.length===path.length+1){
     const key=n.p.at(-1)
     area.set(key,(area.get(key)||0)+n.a)
    }
   }
  }
  if(included===m.dates.length)add(await read(refs[0]))
  else for(const [d,items] of await read(refs[1]))if(d>=start&&d<=end)add(items)
  if(detail&&Object.hasOwn(refs[2],path[1]))for(const [d,pairs] of await read(refs[2][path[1]])){
   if(d<start||d>end)continue
   for(const [id,value] of pairs)shops.set(id,(shops.get(id)||0)+value)
  }
 }
 if(a.amount!==a.assigned+a.pending+a.excluded||path.length<2&&[...area.values()].reduce((x,y)=>x+y,0)!==a.amount||
   detail&&[...shops.values()].reduce((x,y)=>x+y,0)!==a.amount)throw Error('CHECK')
 const missing=((Date.parse(end)-Date.parse(start))/86400000+1)*centers.length-seen.size
 const mixed=sources.size>1
 let unique=0
 for(let word of ids.values())while(word){word&=word-1;unique++}
 a.stores=mixed?null:unique
 if(detail&&!mixed&&shops.size!==unique)throw Error('DISTINCT')
 a.stopsPerVehicle=a.vehicles?a.stops/a.vehicles:null
 a.amountPerVehicle=a.vehicles?a.assigned/a.vehicles:null
 a.perStop=a.stops?a.assigned/a.stops:null
 return {a,observations:seen.size,days:dates.size,missing,mixed,shops:[...shops],area:[...area].map(([key,amount])=>({key,amount,stores:null}))}
}
