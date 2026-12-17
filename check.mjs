// 로컬 합성자료 전용. 경로 인수는 기존 운영지도, TMS ready15 소스 폴더 순서다.
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
import {checkProjection,locations,audit,scopes} from './contract.mjs'
import {preview,protectedRead,readPacket} from './preflight.mjs'
const hash=s=>createHash('sha256').update(s).digest('hex')
const load=(root,name)=>import(pathToFileURL(join(root,name)))
let attempts=0,step='연결 준비',passed=0
globalThis.fetch=()=>{attempts++;throw Error('OFFLINE')}
async function check(label,fn){step=label;await fn();passed++}

async function main(){
  const [map,tms]=process.argv.slice(2)
  const {encodeWmsOfficialRound,decodeWmsOfficialRound}=await load(map,'src/stageWmsOfficialRound.js')
  const {projectOpsmapWmsDispatch}=await load(map,'src/opsmapWmsDispatchExport.js')
  const {projectConfirmedRound}=await load(tms,'link17/dispatch-link.mjs')
  const {verifiedBaseline}=await load(tms,'runtime/publication.mjs')
  const producer={projectConfirmedRound,verifiedBaseline}
  const date='2026-12-17',observedAt=date+'T00:30:00.000Z',roundId=hash(observedAt).slice(0,32)
  const header={date,warehouse:'011',observedAt,roundId}
  const plans=['126','165','187'].map((v,i)=>({WH_CD:'011',DLVRY_DATE:date,DISPATCH_NO:'T'+v,
    ROUTE_NM:v,ROUTE_CD:'V'+v,STOP_LOC_CNT:1,SELL_AMT:[30,44,55][i]}))
  const rows=[10,20,44,55].map((n,i)=>{
    const p=plans[Math.max(0,i-1)]
    return {...p,DLVRY_NO:'D'+i,CUST_CD:'T'+p.ROUTE_NM,ROUTE_CD_ORG:p.ROUTE_NM,DISPATCH_YN:'Y',SELL_AMT:n}
  })
  const bytes=encodeWmsOfficialRound({plan:{...header,rows:plans},dispatch:{...header,rows}},date)
  const raw=JSON.parse(bytes)
  const fresh={date,version:hash('test'),rows:rows.map(r=>({vehicle:r.ROUTE_NM,code:r.CUST_CD,deliveries:1,name:'모의'})),
    vehicles:[{vehicle:'126',tons:2,driver:'REDACT'}]}
  const index={center:'osan',date,observedAt,verified:true,sha256:hash(bytes)}
  const proof={...index,round:roundId,sourceVersion:index.sha256,registryVersion:hash('registry'),
    freshVersion:fresh.version,freshOnVerifiedForOsan:true,
    destinations:rows.slice(0,2).map(r=>({sourceDeliveryId:r.DLVRY_NO,destinationKey:'site',officialSplit:false}))}
  const args={index,bytes,proof,today:date,decodeWmsOfficialRound,projectOpsmapWmsDispatch,registry:new Map(),postcodes:new Map(),fresh}
  const verify=b=>b.sourceVersion===hash(bytes)&&b.destinationDigest===hash(JSON.stringify(proof.destinations))
  let result,doc
  await check('기존 디코더와 TMS 생산자 연결',()=>{
    result=checkProjection(args,producer,verify)
    doc=JSON.parse(verifiedBaseline(result.bytes,result.entry))
    assert.equal(doc.rows.length,4)
    assert.equal(doc.sourceGroups.length,3)
    assert.equal(doc.official['126'].amount,30)
    assert.equal(result.bytes.includes('REDACT'),false)
  })
  await check('서명 검증 실패',()=>assert.throws(()=>checkProjection(args,producer,()=>false)))
  await check('회차 변조',()=>assert.throws(()=>checkProjection({...args,bytes:Buffer.from('[]')},producer,verify)))
  await check('동일 배송처 근거 부재',()=>assert.throws(()=>checkProjection({...args,proof:{...proof,destinations:[]}},producer,verify)))
  await check('공식 분할 증빙',()=>{
    const split=structuredClone(raw)
    split.plans.find(p=>p.ROUTE_NM==='126').STOP_LOC_CNT=2
    const groups=rows.map((r,i)=>({vehicle:r.ROUTE_NM,group:'g'+i,sourceDeliveryIds:[r.DLVRY_NO]}))
    assert.equal(audit(split,groups).official['126'].stops,2)
    const changed=plans.map(p=>({...p,STOP_LOC_CNT:p.ROUTE_NM==='126'?2:1}))
    assert.throws(()=>{
      const b=encodeWmsOfficialRound({plan:{...header,rows:changed},dispatch:{...header,rows}},date)
      decodeWmsOfficialRound(b,{date,observedAt})
    },e=>/STOP_MATCH/.test([e.code,e.message].join(' ')))
  })
  await check('원천 중복',()=>assert.throws(()=>audit({...raw,dispatch:[...raw.dispatch,raw.dispatch[0]]},doc.sourceGroups)))
  await check('금액 1원 차이',()=>{
    const wrong=structuredClone(raw);wrong.dispatch[0].SELL_AMT++
    assert.throws(()=>audit(wrong,doc.sourceGroups))
  })
  await check('배송번호 중복 소속',()=>assert.throws(()=>audit(raw,[...doc.sourceGroups,{...doc.sourceGroups[0],group:'other'}])))
  await check('미배정 검산 후 분리',()=>{
    const held=structuredClone(raw)
    held.plans.push({DISPATCH_YN:'N',ROUTE_NM:'미배정',SELL_AMT:1})
    held.dispatch.push({DLVRY_NO:'D4',CUST_CD:'T8',DISPATCH_YN:'N',SELL_AMT:1})
    const stats=audit(held,doc.sourceGroups)
    assert.equal(stats.hold,1);assert.equal(stats.heldAmount,1)
  })
  const day={...header,original:Buffer.from(JSON.stringify({...raw,dispatch:raw.dispatch.map(r=>({...r,addressHash:hash(r.CUST_CD)}))}))}
  const ledger={verified:true,date,center:'osan',sourceVersion:hash(day.original),registryVersion:proof.registryVersion,
    round:roundId,revision:7,points:new Map(rows.map(r=>[r.DLVRY_NO,{code:r.CUST_CD,addressHash:hash(r.CUST_CD),
      verified:true,addressVerified:true,lat:36,lng:127,kind:'BUILDING_VERIFIED',origin:'OFFICIAL_ADDRESS_DATA',routeApproved:true}]))}
  const read=()=>locations(day,ledger)
  const p=ledger.points.get('D0')
  await check('동일 위치 개별 배송',()=>assert.equal(read().points.length,4))
  await check('주소 불일치',()=>{
    p.addressHash=hash('elsewhere');assert.equal(read().points[0].lat,null);p.addressHash=hash(p.code)
  })
  for(const [kind,origin] of [['ADDRESS_REPRESENTATIVE','OFFICIAL_ADDRESS_DATA'],['PARCEL_REPRESENTATIVE','OFFICIAL_PARCEL_DATA'],
     ['CAMPUS_REPRESENTATIVE','OPEN_ADDRESS_DATA'],['MANUAL_PIN','MANUAL_PIN']]){
    await check(kind,()=>{
      Object.assign(p,{kind,origin})
      const q=read().points[0]
      assert.equal(q.routeEligible,kind==='MANUAL_PIN');assert.equal(q.lat,36)
    })
  }
  await check('좌표 원장 시점 오류',()=>assert.throws(()=>locations(day,{...ledger,date:'2026-12-15'})))
  const pin=[date,roundId,doc.sourceVersion,doc.version,7]
  const grant={employee:true,subject:'sample',verified:true,personal:true,sessionRef:'sample-ref',active:true,expiresAt:Date.now()+60000,
    scopes:Object.values(scopes),center:'osan',audience:'osan-workbench',pin}
  const head={date,round:roundId,sourceVersion:doc.sourceVersion,version:doc.version,revision:7,current:true,center:'osan',verified:true}
  const host={allowedSubject:grant.subject,verifyGrant:()=>grant,currentStaff:()=>grant,verifiedHead:()=>head}
  const reply=()=>({pin,result:'OK'})
  const reader={...host,verifiedBaseline,loadVerified:()=>({publication:result,raw:bytes,ledger:{...ledger,sourceVersion:proof.sourceVersion}})}
  await check('기본 색인 본문 분리',async()=>{
    const info=await readPacket(reader,'dispatch')
    assert.deepEqual(Object.keys(info).sort(),['date','version','round','observedAt','official','sha256'].sort())
  })
  await check('좌표 권한이 없는 직원',()=>assert.rejects(readPacket({...reader,currentStaff:()=>({...grant,scopes:[scopes.dispatch]})},'locations')))
  await check('배송 당시 주소 미확보 시 현재 좌표 사용 금지',async()=>{
    const x=await readPacket(reader,'locations')
    assert.ok(x.location.points.every(p=>p.lat===null&&p.kind==='MISSING'))
    assert.equal(hash(x.bytes),result.entry.sha256)
  })
  await check('기준 원장 세대 다름',async()=>{
    const ref=reader.loadVerified()
    ref.ledger.revision++
    await assert.rejects(readPacket({...reader,loadVerified:()=>ref},'locations'))
  })
  await check('직원 위임 검증',async()=>assert.equal(await protectedRead(host,'dispatch',reply),'OK'))
  await check('개인 미식별',()=>assert.rejects(protectedRead({...host,currentStaff:()=>({...grant,personal:false})},'dispatch',reply)))
  await check('이력 미개방',()=>assert.rejects(protectedRead(host,'history',reply)))
  await check('출발 전 권한 분리',()=>assert.rejects(protectedRead({...host,verifyGrant:()=>({...grant,scopes:[scopes.dispatch]})},'quote',reply)))
  for(const [label,patch] of [['로그아웃',{active:false}],['권한 철회',{scopes:[]}],['다른 직원',{subject:'other'}],['세션 만료',{expiresAt:0}]]){
    await check(label,async()=>{
      let staff=grant
      await assert.rejects(protectedRead({...host,currentStaff:()=>staff},'dispatch',()=>{staff={...grant,...patch};return reply()}))
    })
  }
  await check('회차 변경',()=>assert.rejects(protectedRead(host,'dispatch',()=>({...reply(),pin:[...pin,8]}))))
  const location=read()
  // 경로 시험은 별도의 합성 원본이며, 원천 검증을 통과한 실자료로 사용하지 않는다.
  const routeDoc={...doc,sourceVersion:ledger.sourceVersion,rows:doc.rows.map(r=>({...r,coordinateVerified:true,lat:36,lng:127}))}
  const depot={lat:35,lng:127,revision:'local',center:'osan',verified:true}
  const referenceOrder=Object.fromEntries(plans.map(p=>[p.ROUTE_NM,doc.rows.filter(r=>r.vehicle===p.ROUTE_NM).map(r=>r.id)]))
  const orders=Object.entries(referenceOrder).flatMap(([vehicle,ids])=>['A','B','C'].map(phase=>({vehicle,phase,
    vehicleProfileVersion:'demo',optionsVersion:'demo',ids:['~osan-depot',...ids,'~osan-depot']})))
  const b={left:12,staffReserve:2},policy={at:new Date().toISOString(),directions:b,waypoints:b,month:b,healthy:true,durable:true,reserveEnforced:true,
    freeOnly:true,verified:true,paidDisabled:true,allowLocalProof:true,maxLegs:31,maxPoints:80,maxBatch:12}
  const approved={verified:true,version:doc.version,revision:ledger.revision,depotRevision:depot.revision,expiresAt:Date.now()+60000,
    date,round:roundId,orders:structuredClone(orders),referenceOrder}
  const quote=extra=>preview({doc:routeDoc,location,depot,policy,approved,orders,chunks:globalThis.UltraSolver.kakaoChunks,...extra})
  await check('9경로 중복 보호',()=>{
    const q=quote()
    assert.equal(q.executionAllowed,false);assert.equal(q.fits,true);assert.equal(q.repeated,8);assert.equal(q.estimate.directions,1);assert.equal(q.upperBound.directions,9)
  })
  await check('사용량 미확인',()=>assert.equal(quote({policy:{...policy,month:null}}).fits,false))
  await check('직원 예비량 보호',()=>assert.equal(quote({policy:{...policy,month:{...b,left:2}}}).fits,false))
  await check('오래된 한도 확인 차단',()=>assert.throws(()=>quote({policy:{...policy,at:new Date(Date.now()-61000).toISOString()}})))
  await check('직원 예비량 적용 여부 미확인',()=>assert.throws(()=>quote({policy:{...policy,reserveEnforced:false}})))
  await check('반복 구간 재사용 실패에 대비해 상한 보호',()=>assert.equal(quote({policy:{...policy,maxBatch:3}}).fits,false))
  await check('부정확한 좌표 거부',()=>{
    const alt=structuredClone(location);alt.points[0].kind='ADDRESS_REPRESENTATIVE'
    assert.throws(()=>quote({location:alt}))
  })
  await check('승인 순서 변경',()=>assert.throws(()=>quote({orders:orders.slice().reverse()})))
  await check('위임 상한',()=>assert.throws(()=>quote({policy:{...policy,maxPoints:3}})))
  await check('31구간 단위 분할',()=>{
    const coords=Array.from({length:80},(_,i)=>({lat:36+i/1000,lng:127}))
    assert.deepEqual(globalThis.UltraSolver.kakaoChunks(coords,31).map(({start,end})=>end-start),[31,31,17])
  })
  await check('외부 호출 없음',()=>assert.equal(attempts,0))
  console.log(JSON.stringify({passed,attempts}))
}
main().catch(e=>{console.log(JSON.stringify({passed,step,error:e.name}));process.exitCode=1})
