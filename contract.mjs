// 메모리에 검증된 회차를 받는 격리 모듈. HTTP, 자격증명, 원장 읽기·쓰기 인터페이스 없음.
import {createHash} from 'node:crypto'
const digest = data => createHash('sha256').update(data).digest('hex')
const key = (...parts) => JSON.stringify(parts)
const hash = x => typeof x === 'string' && /^[a-f0-9]{64}$/.test(x)
const id = x => typeof x === 'string' && x.trim() === x && x.length > 0 && x.length <= 160 && !/[\x00-\x1f]/.test(x)
const ok = (condition, code) => { if (!condition) throw Error(code) }
const sum = (x,y) => {
  ok(Number.isSafeInteger(y) && Number.isSafeInteger(x+y), 'AMOUNT')
  return x+y
}

export const scopes = Object.freeze({
  dispatch:'wms.osan.dispatch.read',
  coordinates:'wms.osan.coordinates.read',
  history:'wms.osan.history.read',
  road:'wms.osan.road.compare'
})

// 원천 행과 게시자가 검증한 착지 구성의 1:1 대응을 확인한다. 임의 착지 생성 금지.
export function audit(raw, groups) {
  ok(raw?.warehouse==='011' && Array.isArray(raw.dispatch) && raw.dispatch.length>0 &&
    raw.dispatch.length<=6000 && Array.isArray(raw.plans) && raw.plans.length>0, 'ROUND')
  const vehicles=new Map(), plans=new Map(), deliveries=new Map()
  let hold=0, heldAmount=0, heldPlan=0
  for(const p of raw.plans){
    if(!p.DISPATCH_NO && p.DISPATCH_YN==='N' && p.ROUTE_NM==='미배정'){
      heldPlan=sum(heldPlan,p.SELL_AMT)
      continue
    }
    const v=p.ROUTE_NM
    ok(id(v) && v!=='미배정' && id(p.DISPATCH_NO) && !plans.has(p.DISPATCH_NO) && !vehicles.has(v),'PLAN')
    plans.set(p.DISPATCH_NO,v)
    vehicles.set(v,{stops:0,amount:0,deliveries:0})
  }
  for(const row of raw.dispatch){
    const i=row.DLVRY_NO
    ok(id(i) && !deliveries.has(i) && id(row.CUST_CD), 'DELIVERY_ID')
    const v=plans.get(row.DISPATCH_NO)
    deliveries.set(i,{row,v})
    if(row.DISPATCH_YN==='N' && !row.DISPATCH_NO){
      heldAmount=sum(heldAmount,row.SELL_AMT); hold++; continue
    }
    ok(v && row.DISPATCH_YN==='Y' && (!row.ROUTE_NM || row.ROUTE_NM===v),'ROUTE')
    const totals=vehicles.get(v)
    totals.deliveries++
    totals.amount=sum(totals.amount,row.SELL_AMT)
  }
  const seen=new Set(), labels=new Set()
  ok(Array.isArray(groups) && groups.length<=deliveries.size, 'GROUPS')
  for(const g of groups){
    const label=key(g.vehicle,g.group)
    ok(vehicles.has(g.vehicle) && id(g.group) && !labels.has(label) &&
      Array.isArray(g.sourceDeliveryIds) && g.sourceDeliveryIds.length, 'GROUP')
    labels.add(label)
    let customer
    for(const i of g.sourceDeliveryIds){
      const source=deliveries.get(i)
      ok(!seen.has(i) && source?.v===g.vehicle && (!customer||customer===source.row.CUST_CD),'MEMBERSHIP')
      seen.add(i); customer=source.row.CUST_CD
    }
    vehicles.get(g.vehicle).stops++
  }
  ok(seen.size+hold===deliveries.size && heldAmount===heldPlan,'INCOMPLETE')
  for(const p of raw.plans){
    if(!p.DISPATCH_NO)continue
    const stat=vehicles.get(p.ROUTE_NM)
    ok(stat.deliveries && stat.stops===p.STOP_LOC_CNT && stat.amount===p.SELL_AMT,'VEHICLE_TOTAL')
  }
  return {official:Object.fromEntries(vehicles),hold,heldAmount}
}

// 합산 전 원본과 결합하는 내부 사전 검사. 이 함수의 통과만으로 권한이나 게시 승인이 생기지 않는다.
export function checkProjection(input, producer, verifyBinding, verifyCase){
  const {index,proof,bytes}=input
  ok(Buffer.isBuffer(bytes)&&bytes.length<=12*1024**2&&digest(bytes)===index?.sha256,'DIGEST')
  let raw
  try {raw=JSON.parse(bytes)} catch {throw Error('ROUND')}
  ok(raw.warehouse==='011' && index.verified===true && raw.date===index.date &&
    raw.roundId===proof.round && raw.observedAt===index.observedAt && proof.sourceVersion===index.sha256,'ROUND')
  if(proof.sourceGroups!==undefined){
    const summary=audit(raw,proof.sourceGroups)
    ok(!summary.hold,'UNASSIGNED')
  }else{
    // 규칙 산출은 중복 행에 대해 미분할 확인도 필요하다.
    const multi=new Map()
    for(const row of raw.dispatch){
      const link=key(row.CUST_CD,row.DISPATCH_NO)
      const others=multi.get(link)??[]
      others.push(row); multi.set(link,others)
    }
    const evidence=new Map((proof.destinations??[]).map(x=>[x.sourceDeliveryId,x]))
    for(const members of multi.values()){
      if(members.length<2)continue
      const destination=members.every(r=>id(evidence.get(r.DLVRY_NO)?.destinationKey)&&evidence.get(r.DLVRY_NO)?.officialSplit===false)
      const full=proof.addressScope==='shipment-full-with-unit' && members.every(r=>hash(r.addressHash)&&r.officialSplit===false)
      ok(destination||full,'DESTINATION_OR_SPLIT')
    }
  }
  let result,body
  try {
    const fresh={...input.fresh,vehicles:input.fresh.vehicles.map(({vehicle,tons})=>({vehicle,tons}))}
    result=producer.projectConfirmedRound({...input,fresh},verifyBinding,verifyCase)
    body=JSON.parse(producer.verifiedBaseline(result.bytes,result.entry))
  } catch {throw Error('PUBLISHER_REJECTED')}
  ok(!Object.values(body.roster.vehicles).some(v=>v.driver),'PERSONAL')
  const stats=audit(raw,body.sourceGroups)
  ok(stats.hold===0 && body.sourceVersion===index.sha256 && body.date===raw.date &&
    body.round===raw.roundId && body.observedAt===raw.observedAt && body.rows.length===raw.dispatch.length,'PUBLICATION')
  const sources=new Map(raw.dispatch.map(r=>[r.DLVRY_NO,r]))
  const routes=new Map(raw.plans.map(r=>[r.DISPATCH_NO,r.ROUTE_NM]))
  for(const r of body.rows){
    const d=sources.get(r.sourceDeliveryId)
    ok(d && d.CUST_CD===r.code && d.SELL_AMT===r.amount && routes.get(d.DISPATCH_NO)===r.vehicle,'ROW')
    sources.delete(r.sourceDeliveryId)
  }
  ok(Object.keys(body.official).length===Object.keys(stats.official).length,'STATS')
  for(const [v,stat] of Object.entries(stats.official)){
    ok(Object.hasOwn(body.official,v)&&Object.entries(stat).every(([k,n])=>body.official[v][k]===n),'STATS')
  }
  // 기존 본문·해시를 다시 만들지 않는다. 검증기 결과 자체를 직원에게 전송하지 않는다.
  return {entry:result.entry,bytes:result.bytes,binding:result.binding}
}

const precise=new Set(['MANUAL_PIN','BUILDING_VERIFIED'])
const representative=new Set(['ADDRESS_REPRESENTATIVE','PARCEL_REPRESENTATIVE','CAMPUS_REPRESENTATIVE'])
export const pointOK = p => Number.isFinite(p?.lat)&&p.lat>=33&&p.lat<=39.5&&Number.isFinite(p?.lng)&&p.lng>=124&&p.lng<=132

// 게시자가 검증한 배송별 주소 근거에만 연결한다. 좌표 권한이 없는 기본 응답에는 이 자료를 섞지 않는다.
export function locations(day, ledger){
  ok(ledger?.verified===true && ledger.center==='osan' && day.warehouse==='011' && ledger.date===day.date &&
    ledger.round===day.roundId && ledger.sourceVersion===digest(day.original) && hash(ledger.registryVersion) &&
    Number.isSafeInteger(ledger.revision) && ledger.revision>0 && ledger.points instanceof Map,'LEDGER')
  const raw=JSON.parse(day.original)
  ok(raw.date===day.date&&raw.roundId===day.roundId&&raw.warehouse===day.warehouse,'ROUND')
  const points=raw.dispatch.map(r=>{
    const p=ledger.points.get(r.DLVRY_NO)
    const match=hash(r.addressHash)&&p?.addressHash===r.addressHash&&p.code===r.CUST_CD&&p.addressVerified===true
    const base={sourceDeliveryId:r.DLVRY_NO,code:r.CUST_CD,addressState:match?'MATCH':p?'UNCONFIRMED':'MISSING'}
    if(!match||p.verified!==true||!pointOK(p)||(!precise.has(p.kind)&&!representative.has(p.kind))){
      return {...base,kind:'MISSING',origin:null,lat:null,lng:null,coordinateVerified:false,routeEligible:false}
    }
    const exact=precise.has(p.kind)
    ok(['MANUAL_PIN','OFFICIAL_ADDRESS_DATA','OFFICIAL_PARCEL_DATA','OPEN_ADDRESS_DATA','VERIFIED_REGISTRY','GEOAPIFY_OPENSTREETMAP'].includes(p.origin) &&
      (p.kind==='MANUAL_PIN')===(p.origin==='MANUAL_PIN'),'POINT_SOURCE')
    return {...base,kind:p.kind,origin:p.origin,lat:p.lat,lng:p.lng,coordinateVerified:exact,routeEligible:exact&&p.routeApproved===true}
  })
  return {sourceVersion:ledger.sourceVersion,revision:ledger.revision,registryVersion:ledger.registryVersion,points}
}
