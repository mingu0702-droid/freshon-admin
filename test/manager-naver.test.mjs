import test from 'node:test'
import assert from 'node:assert/strict'
import {naverReader,naverMark,compactNaver} from '../src/managerNaver.mjs'
import {naverPacket,verifyNaver} from '../src/managerNaverInput.mjs'
const day=(date,rows)=>({date,center:'오산',version:date,rows,total:rows.reduce((a,b)=>a+b[2],0),stores:new Set(rows.filter(x=>naverMark(x[6])).map(x=>x[0])).size,amount:rows.filter(x=>naverMark(x[6])).reduce((s,x)=>s+x[2],0)})
const row=(id,amount,channel='N+',province='가',v='101')=>[id,v,amount,1,province,province+'구',channel]
const days=[day('2026-12-08',[row(3,1,'N+','나')]),day('2026-12-15',[row(1,80),row(2,25,'네이버','다')]),day('2026-12-22',[row(1,20),row(1,10,'네이버'),row(2,70,'일반'),row(3,100,'N+','나','중앙02'),row(4,10,'N+','가','픽업')])]
const win={start:'2026-12-22',end:'2026-12-22',prevStart:'2026-12-15',prevEnd:'2026-12-15'}
test('one delivery, one channel and mixed participating routes',()=>{
 assert.ok(naverMark('[Ｎ＋] 테스트'));assert.ok(naverMark('네이버'));assert.ok(!naverMark('PLAN+'))
 const read=naverReader(days),q={keys:['오산'],win}
 const t=read(q),a=t.current.a
 assert.deepEqual([a.amount,a.stores,a.assigned,a.excluded,a.vehicles,a.stops,a.stopShare,a.routeShare],[140,3,130,10,2,2,200/3,65])
 assert.deepEqual(naverReader(days.map(compactNaver))(q).current,t.current)
 assert.equal(t.cohorts.mix.common,-50)
 assert.equal(t.cohorts.mix.first,1);assert.equal(t.cohorts.mix.lost,1)
 assert.equal(new Map(t.cohorts.area).get('나').state,'재진입')
 assert.equal(new Map(t.cohorts.area).get('다').state,'당기 미거래')
 assert.deepEqual(read({...q,path:['가','가구']}).current.shops,[[1,30],[4,10]])
 assert.equal(read({win}).before,null)
 assert.throws(()=>naverReader([...days,days[0]]))
 assert.throws(()=>naverReader([{...days[0],amount:999}]))
})
test('partial data cannot be used as a full comparison or authorized AI input',()=>{
 const read=naverReader(days)
 for(const kind of ['day','week','month','year','cumulative']){
  const p=naverPacket(read,win.end,kind,'v')
  assert.equal(p.ready,false);assert.equal(p.metrics.naver_0_now_amount.unit,'원')
  assert.ok(!JSON.stringify(p).includes('중앙02'))
 }
})

test('separate Naver contract binds coverage, direction, period and signed-off input',()=>{
 const full=[]
 for(let i=15;i<=22;i++)for(const center of ['오산','영남','호남'])full.push({...day('2026-12-'+i,[row(1,i)]),center})
 const packet=naverPacket(naverReader(full),win.end,'day','view')
 const doc={window:packet.win,kind:'day',version:packet.inputDigest,writtenAt:new Date().toISOString(),sections:packet.headings.map(()=>[{text:'{naver_0_change_delta} 증가했습니다.',refs:['naver_0_change_delta']}])}
 assert.equal(verifyNaver(packet,doc,packet.inputDigest).length,10)
 doc.sections[0][0].text='{naver_0_change_delta} 감소했습니다.'
 assert.throws(()=>verifyNaver(packet,doc,packet.inputDigest))
 assert.throws(()=>verifyNaver(packet,doc,'another'))
})

import {managerGateway} from '../src/managerGateway.mjs'
test('sales data, exports, revocation, approval and channel never share scope',async()=>{
 let approvals=0,grants=['sales.all','sales.summary'],calls=0
 const src={version:'revision',index:{end:win.end},naverRevision:'n1',naver:q=>{calls++;return naverReader(days)(q)}}
 const gateway=managerGateway({verify:()=>({active:true,sessionId:'review',staffId:'person',expiresAt:Date.now()+60000,grants}),source:()=>src,approved:()=>{approvals++;return null}})
 const request=opts=>gateway('session',{version:'revision',query:{kind:'day',end:win.end,filters:{channel:'네이버',center:'오산'},...opts}})
 for(const opts of [{action:'excel'},{action:'pdf'},{path:['가','가구']},{filters:{channel:'N+'}}])await assert.rejects(request(opts))
 const x=await request()
 assert.equal(x.current.a.amount,140)
 assert.equal(x.opinion,undefined)
 await request()
 assert.equal(calls,1)
 src.naverRevision='n2'
 await request()
 assert.equal(calls,2)
 grants.push('sales.detail','sales.pdf')
 assert.equal((await request({path:['가','가구']})).current.shops.length,2)
 assert.deepEqual(await request({action:'pdf'}),{ok:true})
 await assert.rejects(request({action:'excel'}))
 grants=[]
 await assert.rejects(request())
 assert.equal(approvals,0)
})
