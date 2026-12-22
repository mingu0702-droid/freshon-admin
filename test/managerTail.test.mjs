import test from 'node:test'
import assert from 'node:assert/strict'
import {salesTail,stageSalesDay,salesPeriods} from '../src/managerCollectorTail.mjs'
const date='2023-01-02',center='011'
const x={stockDate:date,estCd:'A1',isSum:false,totalCnt:1,confirmCarSeq:'101',maechul:200,baesongCnt:1}
const input={date,center,version:'a'.repeat(64),payload:{data:[x,{...x,stockDate:'',estCd:'',totalCnt:0}]},alias:()=>2}
const day=stageSalesDay(input)
const ready=()=>({requiredPublished:true,coordinateIdle:true,rssMiB:200})
function memory(){
 let head={version:'v',days:{},totals:{}}
 const blobs=new Map()
 return {head:()=>head,putImmutable:(k,v)=>blobs.set(k,v),read:k=>blobs.get(k),swap:(v,h)=>{if(head.version!==v)return false;head=h;return true}}
}
test('no current labels projected backwards',()=>{
 const d=stageSalesDay({...input,lookup:()=>[{verified:true,channel:'네이버',from:'2026-01-01',until:'2026-12-31'}]})
 assert.equal(d.rows[0][6],'미분류')
 assert.equal(JSON.stringify(d).includes(x.estCd),false)
})
test('mandatory work preempts and failure is isolated',async()=>{
 const store=memory()
 for(const change of [{requiredPublished:false},{coordinateIdle:false},{officialBusy:true},{rssMiB:390}]){
  assert.equal(await salesTail({store,ready:()=>({...ready(),...change})})(day),'DEFERRED')
 }
 assert.equal(await salesTail({store:{...store,read:()=>null},ready})(day),'RETRY_PRIVATE')
 assert.equal(store.head().version,'v')
 const run=salesTail({store,ready})
 assert.deepEqual(await Promise.all([run(day),run(day)]),['PUBLISHED','BUSY'])
 assert.equal(await salesTail({store,ready})(day),'NO_CHANGE')
 assert.equal(await run({...day,version:'b'.repeat(64)}),'REVISION_REVIEW')
})
test('conflicting writers do not replace publication',async()=>{
 const store=memory()
 assert.equal(await salesTail({store:{...store,swap:()=>false},ready})(day),'CONFLICT')
 assert.equal(store.head().version,'v')
})
test('periods weight trips and keep missing center-days',()=>{
 const a={date,center,amount:100,assigned:100,stops:1,vehicles:1,excluded:0,pending:0}
 const r=salesPeriods([a,{...a,center:'012',vehicles:3,stops:5}],date,['011','012','013'])
 assert.equal(r.day.available.amountPerVehicle,50)
 assert.equal(r.day.available.stopsPerVehicle,1.5)
 assert.equal(r.day.missing,1)
 assert.equal(r.cumulative.missing,4)
})

import {privateBranch} from '../src/managerPrivateBranch.mjs'
import {randomBytes} from 'node:crypto'
import {createStageFreshonNightDispatchReader} from '../src/stageFreshonNightDispatch.js'
test('private branch is pinned and verified; no written plaintext or live service',async()=>{
 const key=randomBytes(32),files=new Map()
 let revision='old'
 const git={inspect:()=>({private:true,deploys:false,sha:revision,empty:!files.size}),read:(_,sha,path)=>files.get(path)??null,
  commitIfHead:(_,branch,sha,blobs)=>{
   if(sha!==revision)return false
   for(const [path,b] of blobs)files.set(path,b)
   return revision='next'
  }}
 const run=salesTail({store:await privateBranch({git,key}),ready})
 assert.equal(await run(day),'PUBLISHED')
 assert.equal(files.size,4)
 const next=await privateBranch({git,key})
 assert.equal(await salesTail({store:next,ready})(day),'NO_CHANGE')
 await assert.rejects(privateBranch({git,key:randomBytes(32)}))
 await assert.rejects(privateBranch({git,key,branch:'main'}))
 await assert.rejects(privateBranch({git:{...git,inspect:()=>({private:false})},key}))
})
test('existing MIS response reused once and report failure does not fail the map',async()=>{
 let count=0,n=0,deferred=0
 const read=createStageFreshonNightDispatchReader({
 login:async()=>({cookie:'fixture=1'}),fetchImpl:async()=>{count++;return Response.json({status:200,data:input.payload.data})},
 stageSales:v=>{n=stageSalesDay({...v,alias:()=>1}).amount;throw Error('offline')},
 onSalesDeferred:()=>deferred++})
 const result=await read(date,'osan')
 assert.equal(result.state,'VERIFIED')
 assert.deepEqual([count,n,deferred],[1,200,1])
})
