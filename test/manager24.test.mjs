import test from 'node:test'
import assert from 'node:assert/strict'
import {buildReport,managerService,managerPacket,proximity} from '../src/managerReport.mjs'
import {period} from '../public/opsmap/sales/engine.mjs'
const end='2025-03-04',kind='day',q={kind,end}
const row={center:'가',code:'A',date:end,vehicle:'101',deliveries:1,amount:101,channel:'네이버',province:'가',brand:'예시'}
const prev={...row,date:'2025-02-25',amount:0}
const pack={data:[prev,row,{...row,code:'B',channel:'일반',amount:30},{...row,vehicle:'미배정',amount:20},{...row,center:'나',amount:1},{...row,vehicle:'직송',amount:5}],totals:[{date:prev.date,sum:0},{date:end,sum:157}]}
test('일간·주간·완료 월말 경계와 미수집 보호',()=>{
 assert.equal(period('day',end).prevEnd,prev.date)
 assert.equal(period('month','2024-03-31').prevEnd,'2024-02-29')
 const r=buildReport(pack,{...q,kind:'week'})
 assert.equal(r.ok,false);assert.equal(r.delta,null);assert.equal(r.avg,157)
 const closed=buildReport({...pack,totals:[...pack.totals,{date:'2025-03-03',closed:true},{date:'2025-02-24',closed:true}]},{...q,kind:'week'})
 assert.equal(closed.ok,true);assert.equal(closed.a.stores,2);assert.equal(closed.before.open.length,1)
 assert.throws(()=>buildReport({...pack,data:[...pack.data,row]},q))
})
test('혼합 호차와 센터 중복 번호, 총액 분리와 채널 귀속',()=>{
 const {a,area}=buildReport(pack,q)
 assert.deepEqual([a.amount,a.assigned,a.pending,a.excluded,a.vehicles,a.stops],[157,132,20,5,2,3])
 assert.equal(area[0].rate,null)
 const result=buildReport(pack,{...q,filters:{channel:'네이버',brand:'예시'}})
 assert.equal(result.a.amount,127);assert.equal(result.a.amountPerVehicle,51)
 const p=managerPacket({...result,version:'v1'},new Set(['네이버','예시']))
 assert.equal(p.metrics.now_stops,2);assert.equal(JSON.stringify(p).includes('"code"'),false)
})
test('가용 권한, 응답 직전 철회, 캐시 및 판본 보호',async()=>{
 let n=0,id={active:true,staffId:'sim',sessionId:'s',expiresAt:Date.now()+90000,grants:['sales.all','sales.summary']}
 const service=managerService({verify:async()=>id,source:async()=>({version:'v1',load:async()=>{n++;return pack}})})
 await Promise.all(Array.from({length:20},()=>service(null,q)))
 assert.equal(n,1)
 for(const action of ['excel','pdf','detail'])await assert.rejects(service(null,{...q,action}))
 const revoked=managerService({verify:async()=>id,source:async()=>({version:'v1',load:async()=>{id.active=false;return pack}})})
 await assert.rejects(revoked(null,q))
})
test('자기 위치·대표 좌표·현재 주소 배제',()=>{
 const a={...row,confirmed:true,historicalAddress:true,lat:37,lng:127}
 const b={...a,date:prev.date,code:'B'}
 assert.equal(proximity([a],[{...b,code:'A'}]),'비교 좌표 부족')
 assert.equal(proximity([a],[{...b,displayOnly:true}]),'비교 좌표 부족')
 assert.equal(proximity([a],[b]),'500m 이내')
 assert.equal(proximity([a],[{...b,lat:37.06}]),'5km 초과')
 assert.equal(proximity([{...a,historicalAddress:false}],[b]),'위치 근거 부족')
})

test('주기와 채널을 고정하고 별도 승인 권한으로만 격리 게시',async t=>{
 const {approveManager}=await import('../src/managerReport.mjs')
 const {mkdtempSync,rmSync}=await import('node:fs')
 const {join}=await import('node:path')
 const root=mkdtempSync(join((await import('node:os')).tmpdir(),'manager-'))
 t.after(()=>rmSync(root,{recursive:true,force:true}))
 const allowed=new Set(['네이버']),identity={active:true,staffId:'sim',sessionId:'s',expiresAt:Date.now()+90000,grants:['sales.all','sales.summary']}
 const verify=async()=>identity,query=managerService({verify,source:async()=>({version:'sample',load:async()=>pack})})
 const selection={...q,filters:{channel:'네이버'}}
 const p=managerPacket(JSON.parse(await query(null,selection)),allowed)
 const doc={kind,window:p.window,version:p.version,writtenAt:new Date().toISOString(),sections:Array.from({length:10},()=>[{text:'배송금액 {now_amount}원',refs:['now_amount']}])}
 const options={verify,session:null,query,selection,allowed,root:()=>root,doc}
 await assert.rejects(approveManager(options))
 identity.grants.push('sales.ai.approve')
 await assert.rejects(approveManager({...options,selection:q}))
 assert.equal(await approveManager(options),await approveManager(options))
})
