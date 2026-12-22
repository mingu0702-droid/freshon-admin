// One daily MIS snapshot per center. Customer/route pairs are a proxy, not physical stops.
export function dailyDelivery(rows){
 const dates=new Map(), ids=new Set()
 for(const r of rows){
  if(!r.code||!r.date||!r.center||!Number.isSafeInteger(r.amount)||r.amount<0||
    !Number.isSafeInteger(r.deliveries)||r.deliveries<=0)throw Error('INVALID_DELIVERY')
  const key=JSON.stringify([r.date,r.center])
  let day=dates.get(key)
  if(!day)dates.set(key,day={date:r.date,center:r.center,revision:r.revision,total:0,unlinked:0,excluded:{},byRoute:new Map()})
  if(day.revision!==r.revision)throw Error('MIXED_REVISION')
  if(r.deliveryId){
   const id=JSON.stringify([key,r.deliveryId])
   if(ids.has(id))throw Error('DUPLICATE_DELIVERY')
   ids.add(id)
  }
  if(r.cancelled===true)continue
  day.total+=r.amount
  const vehicle=String(r.vehicle||'').trim()
  if(!/^(?:용|척)?[0-9]+$/.test(vehicle)||r.nonFleet===true||['택배','직송','자체배송'].includes(r.mode)){
   const reason=r.mode||vehicle||'미배정'
   day.excluded[reason]=(day.excluded[reason]||0)+r.amount
   day.unlinked+=r.amount
   continue
  }
  const routeKey=JSON.stringify([vehicle,r.trip??null])
  let z=day.byRoute.get(routeKey)
  if(!z)day.byRoute.set(routeKey,z={date:r.date,center:r.center,vehicle,trip:r.trip??null,physicalId:r.physicalId??null,amount:0,deliveries:0,customers:new Set()})
  if(z.physicalId!==(r.physicalId??null))throw Error('VEHICLE_CONFLICT')
  z.amount+=r.amount;z.deliveries+=r.deliveries;z.customers.add(r.code)
 }
 return [...dates.values()].map(({byRoute,...d})=>{
  const routes=[...byRoute.values()].map(({customers,...z})=>({...z,stops:customers.size}))
  if(!Number.isSafeInteger(d.total)||d.total!==d.unlinked+routes.reduce((s,r)=>s+r.amount,0))throw Error('TOTAL')
  return {...d,routes}
 })
}
export function productivity(rows,{physical=false}={}){
 const trips=new Set(),routes=new Set(),fleet=new Set()
 let stops=0,amount=0,known=true,rotations=true
 for(const r of rows){
  if(!r.date||!r.center||!r.vehicle||![r.stops,r.amount].every(n=>Number.isSafeInteger(n)&&n>=0))throw Error('INVALID_ASSIGNMENT')
  const route=JSON.stringify([r.date,r.center,r.vehicle]),key=JSON.stringify([route,r.trip??null])
  if(trips.has(key))throw Error('DUPLICATE_TRIP')
  trips.add(key);routes.add(route)
  if(r.physicalId)fleet.add(JSON.stringify([r.date,r.physicalId]))
  else known=false
  if(!r.trip)rotations=false
  stops+=r.stops;amount+=r.amount
 }
 const trucks=known&&rows.length?fleet.size:null
 const vehicles=physical?trucks:routes.size||null
 return {vehicles,trucks,routes:routes.size||null,trips:rotations&&rows.length?trips.size:null,
 stops:rows.length?stops:null,amount:rows.length?amount:null,
 stopsPerVehicle:vehicles?stops/vehicles:null,amountPerVehicle:vehicles?amount/vehicles:null,perStop:stops?amount/stops:null}
}
