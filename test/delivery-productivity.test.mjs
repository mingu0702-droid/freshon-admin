import test from 'node:test'
import assert from 'node:assert/strict'
import {dailyDelivery,productivity} from '../public/opsmap/sales/productivity.mjs'
const r={date:'2026-01-01',center:'A',code:'a',vehicle:'101',revision:'v1',deliveries:1,amount:100}
test('미배정, 직송, 취소 분리 및 착지 추정',()=>{
 const [d]=dailyDelivery([r,{...r,amount:50},{...r,vehicle:''},{...r,mode:'직송'},{...r,cancelled:true}])
 assert.deepEqual([d.total,d.unlinked,d.routes[0].stops,d.routes[0].deliveries],[350,200,1,2])
 assert.equal(productivity(d.routes).perStop,150)
 assert.equal(productivity(d.routes,{physical:true}).vehicles,null)
})
test('판본과 배송 식별자 충돌 차단',()=>{
 const a={...r,deliveryId:'A'}
 assert.throws(()=>dailyDelivery([a,a]),/DUPLICATE/)
 assert.throws(()=>dailyDelivery([r,{...r,revision:'v2'}]),/MIXED/)
 assert.throws(()=>dailyDelivery([{...r,amount:null}]),/INVALID/)
})
test('실차와 회전 및 기간별 분모 분리',()=>{
 const routes=dailyDelivery([1,2].map(trip=>({...r,trip,physicalId:'p'}))).flatMap(d=>d.routes)
 const p=productivity(routes,{physical:true})
 assert.deepEqual([p.trucks,p.trips,p.stops,p.amountPerVehicle],[1,2,2,200])
 assert.equal(productivity([]).perStop,null)
 assert.equal(productivity(dailyDelivery([{...r,amount:0}])[0].routes).perStop,0)
})
