import test from 'node:test'
import assert from 'node:assert/strict'
import {historyWindow,rollup,resumeHistory} from '../src/managerHistory.mjs'
import {period} from '../public/opsmap/sales/engine.mjs'
import {buildReport} from '../src/managerReport.mjs'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
const sample={date:'2024-01-01',center:'가',vehicles:1,stops:5,amount:300,assigned:240,pending:50,excluded:10}
test('합계 비율과 센터 분리',()=>{
 const b={...sample,center:'나',vehicles:3,stops:3}
 const q={start:sample.date,end:'2024-01-02',centers:['가','나']}
 const x=rollup([sample,b],q)
 assert.equal(x.missing,2)
 assert.equal(x.available.stopsPerVehicle,2)
 assert.equal(x.available.amountPerVehicle,120)
 assert.equal(rollup([],q).available,null)
 assert.throws(()=>rollup([sample,sample],q))
})
test('윤일, 전년 대응 주간, 비교 범위 검증',()=>{
 assert.equal(historyWindow({kind:'year',end:'2024-02-29'},period).prevEnd,'2023-02-28')
 assert.equal(historyWindow({kind:'month',comparison:'year',end:'2025-02-28'},period).prevEnd,'2024-02-29')
 assert.equal(historyWindow({kind:'week',comparison:'year',end:'2026-01-01'},period).prevStart,'2024-12-30')
 assert.throws(()=>historyWindow({kind:'year',end:'2024-01-01',start:'2023-01-01',prevStart:'2023-01-01',prevEnd:'2023-02-01'},period))
})
test('휴무와 정상 무배차 및 누락을 분리하고 재시작 후 완료일 생략',async()=>{
 const root=mkdtempSync(join(tmpdir(),'report-'))
 const plan=['01','02','03'].map(n=>({date:'2024-01-'+n,center:'가'}))
 let calls=0
 const read=(date,center)=>{calls++;if(date.endsWith('03'))return null
 return {date,center,closed:date.endsWith('01'),rows:[],source:'fixture',observedAt:new Date().toISOString(),totals:{confirmedEmpty:true,rows:0,n:0,sum:0}}}
 try{
 await resumeHistory(root,plan,read)
 const saved=await resumeHistory(root,plan,read)
 assert.equal(calls,4)
 const x=rollup(saved,{start:plan[0].date,end:plan[2].date,centers:['가']})
 assert.deepEqual([x.closed,x.empty,x.missing],[1,1,1])
 }finally{rmSync(root,{recursive:true,force:true})}
})
test('기간 자료가 부족할 때 전년 비교 보류, 동일 고객의 센터 호차 분리',()=>{
 const data=['가','나'].map(center=>({date:sample.date,center,vehicle:'척3',code:'점포 0001',amount:50,deliveries:1}))
 const pack={data,totals:[{date:sample.date,sum:100,rows:2,n:2}]}
 const r=buildReport(pack,{kind:'cumulative',end:sample.date})
 assert.equal(r.a.stops,2);assert.equal(r.a.vehicles,2);assert.equal(r.a.stores,1)
 assert.equal(r.current.missing.length,365);assert.equal(r.b,null)
})
