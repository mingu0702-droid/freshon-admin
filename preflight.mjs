import {scopes,pointOK,locations} from './contract.mjs'
const requireThat=(condition,code='DENIED')=>{if(!condition)throw Error(code)}
const text=x=>typeof x==='string'&&x.trim().length>0
const version=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)
const number=x=>Number.isSafeInteger(x)&&x>=0
const key=x=>JSON.stringify(x)

// 서버가 검증한 위임과 세션의 비밀이 아닌 식별 참조만 사용한다. 직원 신원 발급 기능 없음.
export async function protectedRead(host, feature, read){
  const required=[scopes.dispatch]
  if(feature==='locations'||feature==='quote')required.push(scopes.coordinates)
  if(feature==='quote')required.push(scopes.road)
  requireThat(['dispatch','locations','quote'].includes(feature),'NOT_OPEN')
  async function check(){
    const grant=structuredClone(await host.verifyGrant())
    requireThat(grant?.audience==='osan-workbench'&&text(grant.sessionRef)&&text(grant.subject))
    const staff=await host.currentStaff(grant.sessionRef)
    requireThat(staff?.personal===true&&staff.subject===host.allowedSubject&&staff.subject===grant.subject&&
      staff.sessionRef===grant.sessionRef)
    const head=await host.verifiedHead()
    requireThat(head?.center==='osan'&&head.verified===true&&head.current===true&&version(head.version)&&
      version(head.sourceVersion)&&text(head.round)&&text(head.date)&&number(head.revision)&&head.revision>0)
    const now=Date.now()
    for(const a of [grant,staff]){
      requireThat(a.verified===true&&a.employee===true&&a.center==='osan'&&a.active===true&&
        Number.isSafeInteger(a.expiresAt)&&a.expiresAt>now&&Array.isArray(a.scopes)&&required.every(s=>a.scopes.includes(s)))
    }
    const pin=[head.date,head.round,head.sourceVersion,head.version,head.revision]
    requireThat(key(grant.pin)===key(pin),'HEAD')
    return {identity:key([staff.subject,staff.sessionRef,pin]),pin:Object.freeze(pin)}
  }
  try{
    const owner=await check()
    const {pin,result}=await read(owner.pin)
    requireThat(key(pin)===key(owner.pin)&&owner.identity===(await check()).identity)
    return result
  }catch{throw Error('READ_DENIED')}
}

const depotId='~osan-depot'
const same=(a,b)=>a.lat===b.lat&&a.lng===b.lng

// 게시자가 인증한 작업 목록 전용. 서버 내 자료에서 좌표를 찾고 브라우저가 내민 좌표는 받지 않는다.
// 견적 계산에 실제 TMS 분할기만 의존한다. 도로 요청·예약 인터페이스를 주입받지 않는다.
export function preview({doc,location,depot,policy,approved,orders,chunks}) {
  requireThat(doc.center==='osan'&&version(doc.version)&&version(doc.sourceVersion)&&
    location.sourceVersion===doc.sourceVersion&&number(location.revision)&&location.revision>0&&
    depot.verified===true&&depot.center==='osan'&&text(depot.revision)&&pointOK(depot),'BINDING')
  requireThat(Array.isArray(orders)&&orders.length>0&&orders.length<=9&&
    approved.verified===true&&approved.version===doc.version&&approved.revision===location.revision&&
    approved.depotRevision===depot.revision&&approved.date===doc.date&&approved.round===doc.round&&
    Number.isSafeInteger(approved.expiresAt)&&approved.expiresAt>Date.now()&&key(orders)===key(approved.orders),'ORDER')
  const points=new Map(location.points.map(p=>[p.sourceDeliveryId,p]))
  const rows=new Map(doc.rows.map(r=>[r.id,r]))
  const requests=new Set(), labels=new Set(), estimate={directions:0,waypoints:0}
  let repeated=0,zero=0
  const upperBound={directions:0,waypoints:0}
  const safe=policy?.verified===true&&policy.freeOnly===true&&policy.paidDisabled===true&&
    policy.durable===true&&policy.reserveEnforced===true&&policy.healthy===true&&policy.allowLocalProof===true&&
    Number.isFinite(Date.parse(policy.at))&&Date.now()>=Date.parse(policy.at)&&
    Date.now()-Date.parse(policy.at)<=60_000
  requireThat(safe&&number(policy.maxBatch)&&number(policy.maxPoints)&&
    [6,31].includes(policy.maxLegs),'POLICY')
  for(const {ids,phase,vehicle,vehicleProfileVersion,optionsVersion} of orders){
    const label=key([phase,vehicle])
    requireThat(!labels.has(label)&&['126','165','187'].includes(vehicle)&&['A','B','C'].includes(phase)&&
      text(vehicleProfileVersion)&&text(optionsVersion)&&Object.hasOwn(doc.official,vehicle),'VEHICLE')
    labels.add(label)
    requireThat(ids.length>=3&&ids.length<=Math.min(policy.maxPoints,80)&&ids[0]===depotId&&ids.at(-1)===depotId,'TERMINAL')
    const inner=ids.slice(1,-1), members=new Set()
    const coords=inner.map(id=>{
      const row=rows.get(id),p=points.get(row?.sourceDeliveryId)
      requireThat(row&&p&&row.coordinateVerified===true&&pointOK(row)&&same(p,row)&&p.code===row.code&&
        p.addressState==='MATCH'&&p.coordinateVerified===true&&p.routeEligible===true&&
        ['MANUAL_PIN','BUILDING_VERIFIED'].includes(p.kind)&&!members.has(row.sourceDeliveryId),'LOCATION')
      members.add(row.sourceDeliveryId)
      return {lat:p.lat,lng:p.lng}
    })
    for(const {sourceDeliveryIds:g} of doc.sourceGroups){
      const n=g.filter(i=>members.has(i)).length
      requireThat(n===0||n===g.length,'PARTIAL_STOP')
    }
    if(phase!=='C'){
      const original=doc.rows.filter(r=>r.vehicle===vehicle)
      requireThat(original.length===inner.length&&original.every(r=>members.has(r.sourceDeliveryId)),'ORIGINAL')
      // A의 순서는 공식 증빙 또는 별도 승인된 기준 순서와 일치해야 한다.
      if(phase==='A')requireThat(key(approved.referenceOrder?.[vehicle])===key(inner),'SEQUENCE')
    }
    const route=[depot,...coords,depot].map(({lat,lng})=>({lat,lng}))
    for(const {start,end,plan} of chunks(route,policy.maxLegs)){
      if(plan.method==='NONE'){zero++;continue}
      requireThat(['POST','GET'].includes(plan.method),'METHOD')
      const kind=plan.method==='POST'?'waypoints':'directions'
      upperBound[kind]++
      // 호출 관점에서만 제자리 구간을 없앤다. 원본 배송과 착지 수는 유지한다.
      const points=route.slice(start,end+1).filter((p,i,a)=>i===0||!same(p,a[i-1]))
      const k=key([kind,vehicleProfileVersion,optionsVersion,points])
      if(requests.has(k)){repeated++;continue}
      requests.add(k);estimate[kind]++
    }
  }
  // 검사 이후 중복 제거가 보장되지 않으므로 캐시가 없을 때의 상한으로 보호한다.
  const total=upperBound.directions+upperBound.waypoints
  const fits=policy.maxBatch>=total&&Object.entries({...upperBound,month:total}).every(([k,count])=>{
    const b=policy[k]
    return number(b?.left)&&number(b?.staffReserve)&&b.staffReserve>0&&b.left-b.staffReserve>=count
  })
  return {type:'quote',estimate,upperBound,fits,repeated,zero,executionAllowed:false,externalCalls:0,reservations:0}
}

// 격리용 응답 생성기. 외부 요청에서 버전, 발신지, 작업 권한을 가져오지 않는다.
// loadVerified는 서명 검증이 끝난 게시자 내부 메모리에서만 공급한다.
export async function readPacket(host,feature){
  return protectedRead(host,feature,async bound=>{
    const {publication,raw,ledger}=await host.loadVerified(bound)
    const {entry,bytes,binding}=publication
    const doc=JSON.parse(host.verifiedBaseline(bytes,entry))
    const pin=[entry.date,entry.round,binding.sourceVersion,entry.version,ledger.revision]
    requireThat(key(bound)===key(pin)&&doc.sourceVersion===binding.sourceVersion&&
      binding.registryVersion===ledger.registryVersion&&ledger.sourceVersion===doc.sourceVersion&&
      doc.center==='osan'&&doc.version===entry.version&&doc.date===entry.date&&doc.round===entry.round)
    if(feature==='dispatch'){
      const {date,version,round,observedAt,official,sha256}=entry
      return {pin,result:{date,version,round,observedAt,official,sha256}}
    }
    const location=locations({original:raw,date:entry.date,warehouse:'011',roundId:entry.round},ledger)
    const lookup=new Map(location.points.map(p=>[p.sourceDeliveryId,p]))
    for(const row of doc.rows){
      const p=lookup.get(row.sourceDeliveryId)
      requireThat(p?.code===row.code && (!row.coordinateVerified||
        (p.coordinateVerified&&pointOK(row)&&same(p,row))))
    }
    if(feature==='locations')return {pin,result:{entry,bytes:Buffer.from(bytes),location}}
    const job=await host.verifiedEstimate(bound)
    const result=preview({...job,doc,location,chunks:host.chunks})
    return {pin,result}
  })
}
