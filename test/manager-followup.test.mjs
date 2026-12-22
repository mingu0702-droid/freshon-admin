import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import express from 'express'
import {mountManagerRead} from '../src/managerGuard.mjs'
import {managerService,binding,buildReport} from '../src/managerReport.mjs'
import {saveDay,readRevision,combineDay,compactDay,issuance,bridge} from '../src/managerLedger.mjs'
import {compileOpinion,languagePacket} from '../src/managerLanguage.mjs'
const day='2025-02-08',prior='2025-02-01',query={kind:'day',end:day,action:'summary'}
const a={date:day,center:'가',code:'점포 0001',amount:300,vehicle:'101',deliveries:1}
const data=[a,{...a,vehicle:'미배정',amount:45},{...a,vehicle:'직송',amount:65},{...a,date:prior,amount:270}]
const pack={data,totals:[{date:day,sum:410,n:3,rows:3},{date:prior,sum:270,n:1,rows:1}]}
const snapshot=()=>({...buildReport(pack,query),version:'one'})
const temp=t=>{const root=mkdtempSync(join(tmpdir(),'sales-test-'));t.after(()=>rmSync(root,{recursive:true,force:true}));return root}
test('센터별 일계 보관, 누락·충돌·불일치 차단',t=>{
 const root=temp(t)
 const o={date:day,center:'가',source:'a',observedAt:new Date().toISOString(),rows:data.slice(0,3),totals:pack.totals[0]}
 const first=saveDay(root,o)
 assert.equal(saveDay(root,o),first)
 assert.throws(()=>saveDay(root,{...o,source:'b'}))
 const changed=saveDay(root,{...o,source:'b'},first)
 assert.notEqual(first,changed)
 const old=readRevision(root,[day,'가'],first).item
 assert.equal(old.source,'a')
 assert.throws(()=>combineDay([old],['가','나']))
 assert.throws(()=>compactDay({...o,rows:o.rows.slice(1)}))
 const other=compactDay({...o,center:'나',rows:o.rows.map(x=>({...x,center:'나'}))})
 assert.equal(combineDay([old,other],['가','나']).totals[0].sum,820)
 assert.deepEqual(bridge(snapshot()),{amount:140,assigned:30,pending:45,excluded:65,volume:0,ticket:30})
})
test('비영 금액을 건수로 오해하거나 차량으로 치환한 자유 문장 차단',()=>{
 const p=languagePacket(snapshot(),new Set())
 const doc={kind:p.kind,version:p.version,window:p.window,writtenAt:new Date().toISOString(),sections:p.headings.map(()=>({refs:['now_pending','now_excluded','now_stops'],action:'check'}))}
 const line=compileOpinion(p,doc).sections[0][0]
 assert.match(line.text,/미배정금액 \{now_pending\}원/)
 assert.match(line.text,/기타 생산성 제외금액 \{now_excluded\}원/)
 assert.match(line.text,/추정 착지수 \{now_stops\}착/)
 for(const text of ['미배정 건수 {now_pending}원','차량 수 {now_stops}착','운행 {now_vehicles}개']){
  const d=structuredClone(doc);d.sections[0].text=text;assert.throws(()=>compileOpinion(p,d))
 }
})
test('발행 후 원천 변경에도 원본 집계와 승인 의견이 함께 보존된다',async t=>{
 let r=snapshot()
 const who={staffId:'a',sessionId:'a',active:true,expiresAt:Date.now()+30000,grants:['sales.summary','sales.ai.approve','sales.issue','sales.all']}
 const issue=issuance({root:temp(t),verify:()=>who,query:()=>JSON.stringify({...r,approved:{state:'검증 완료',binding:binding(r),review:r.version}})})
 const id=await issue(null,query)
 r.version='two'
 await assert.rejects(issue(null,query))
 await issue(null,query,{previous:id,reason:'재검산'})
 const old=await issue(null,query,{readOnly:true,revision:id})
 assert.equal(old.item.report.approved.review,'one')
 assert.equal(old.history.length,2)
})
test('직접 HTTP 호출에서 일반 직원·상세·출력·타센터·철회 차단',async t=>{
 const app=express();app.use(express.json())
 let grants=[],active=true
 const requireStaff=(req,res,next)=>{res.locals.staffSession={key:'test'};next()}
 const service=managerService({verify:f=>f(),source:async()=>({version:'v',load:()=>pack})})
 mountManagerRead(app,{requireStaff,service,isSessionCurrent:()=>active,resolveStaff:()=>({staffId:'a',sessionId:'test',active:true,grants,centers:['가'],expiresAt:Date.now()+60000})})
 const server=app.listen(0,'127.0.0.1')
 await new Promise(r=>server.once('listening',r));t.after(()=>server.close())
 async function check(action,center,status){
  const res=await fetch('http://127.0.0.1:'+server.address().port+'/api/map-phase2b/private/manager-review',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({...query,action,filters:{center}})})
  assert.equal(res.status,status)
  if(status!==200)assert.deepEqual(await res.json(),{error:'REPORT_ACCESS_UNAVAILABLE'})
 }
 await check('summary','가',403)
 grants=['sales.assigned','sales.summary']
 await check('summary','가',200);await check('summary','나',403)
 for(const op of ['excel','detail','pdf'])await check(op,'가',403)
 active=false;await check('summary','가',403)
})
