import test from 'node:test'
import assert from 'node:assert/strict'
import {verify,headings} from '../src/salesPublication.mjs'
import {managerGateway} from '../src/managerGateway.mjs'
import {kinds} from '../src/managerContract.mjs'
for(const kind of kinds)test('v4 '+kind,()=>{
 const p={kind,schema:4,version:'a'.repeat(64),window:{end:'2025-01-01'},metrics:{now_pending:123,now_vehicles:3,now_excluded:100},dictionary:{now_pending:{label:'미배정',unit:'원'},now_vehicles:{label:'호차',unit:'개'},now_excluded:{label:'제외',unit:'원'}}}
 const doc={kind,version:p.version,window:p.window,writtenAt:new Date().toISOString(),sections:headings.map(()=>[{text:'{now_vehicles}와 {now_pending}을 확인합니다.',refs:['now_vehicles','now_pending']}])}
 assert.match(verify(p,doc)[0].lines[0].text,/3개와 미배정 123원/)
 for(const [id,tail] of [['now_pending','건'],['now_excluded','건'],['now_vehicles','회'],['unknown',''],['now_pending','<script>'],['now_pending','123']]){
  doc.sections[0]=[{text:'{'+id+'}'+tail,refs:[id]}]
  assert.throws(()=>verify(p,doc))
 }
})
test('gateway rejects missing grants, stale versions and revocation',async()=>{
 let n=0
 const ok={active:true,staffId:'a',sessionId:'b',expiresAt:Date.now()+5000,grants:['sales.summary','sales.all','sales.pdf']}
 const app=managerGateway({source:()=>({version:'v'}),verify:()=>++n<=5?ok:null})
 await assert.rejects(app('',{version:'v',query:{action:'excel'}}),/DENIED/)
 await assert.rejects(app('',{version:'x',query:{action:'pdf'}}),/REVISION/)
 await assert.rejects(app('',{version:'v',query:{action:'pdf'}}),/DENIED/)
 await assert.rejects(app(''),/DENIED/)
})
