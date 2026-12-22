import test from 'node:test'
import assert from 'node:assert/strict'
import {managerCollector} from '../src/managerRuntime.mjs'
const date='2026-11-25'
test('reuse official response for all centers; only drain after unlock without another request',async()=>{
 let requests=0,unlocked=false
 const rows=[]
 const runtime=managerCollector({
  login:async()=>({cookie:'fixture=1'}),now:()=>Date.parse('2026-11-25T21:15:00.000Z'),
  fetchImpl:async(_,o)=>{
   requests++
   const logCd=new URLSearchParams(o.body).get('logCd')
   return Response.json({status:200,data:[
    {logCd,stockDate:date,isSum:false,estCd:'S1',estName:'[N+] 표본',confirmCarSeq:'101',totalCnt:1,maechul:21,baesongCnt:1},
    {stockDate:'',estCd:'',isSum:false,confirmCarSeq:'소계',totalCnt:0,maechul:21,baesongCnt:1}]})
  }
 },{alias:()=>1,queue:{enqueue:r=>rows.push(r),peek:()=>rows.length?{day:rows[0],id:1}:null,confirm:()=>rows.shift()},
 ready:()=>({rssMiB:120,requiredPublished:unlocked,coordinateIdle:true,lockHeld:!unlocked,until:Date.now()+60000}),
 openJournal:async()=>({head:()=>({days:{},version:null}),putImmutable:()=>{throw Error('isolated')}})})
 for(const c of ['osan','yeongnam','honam'])assert.equal((await runtime.read(date,c)).state,'VERIFIED')
 assert.equal(await runtime.afterUnlock(),'DEFERRED')
 assert.deepEqual(rows.map(x=>[x.center,x.amount]),[['011',21],['012',21],['013',21]])
 assert.ok(rows.every(d=>d.rows[0][6]==='네이버'))
 unlocked=true
 assert.equal(await runtime.afterUnlock(),'RETRY_PRIVATE')
 assert.equal(rows.length,3)
 assert.equal(requests,3)
})
