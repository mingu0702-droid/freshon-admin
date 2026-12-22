import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,rmSync,mkdirSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {packet} from '../src/salesPacket.mjs'
import {publish,rollback,display,verify} from '../src/salesPublication.mjs'
const read=(dir,k='weekly')=>JSON.parse(readFileSync(new URL('../review/sales-reports/'+dir+'/'+k+'/sample.json',import.meta.url)))
const p=read('input'),r=read('analysis')
test('주간·월간 합성 문서 검산과 교차 혼입 거절',()=>{
 for(const k of ['weekly','monthly'])assert.equal(verify(read('input',k),read('analysis',k)).length,10)
 assert.throws(()=>verify(p,read('analysis','monthly')))
})
test('임의 금액, 단위, 없는 지표, 실행 코드와 다른 판본 거절',()=>{
 for(const text of ['900원','삼억원','{now_total}%','<script>','{wrong}원','https://example.com','９원']){
  const d=structuredClone(r);d.sections[0][0].text=text
  assert.throws(()=>verify(p,d))
 }
 assert.throws(()=>verify(p,{...r,version:'0'.repeat(64)}))
 assert.throws(()=>verify(p,{...r,window:{...r.window,start:'2020-01-01'}}))
 const d=structuredClone(r);d.sections[1][0].refs=['missing'];assert.throws(()=>verify(p,d))
})
test('승인·중복·충돌·교체·원복·판본 변경·손상 및 잠금',t=>{
 const root=mkdtempSync(join(tmpdir(),'report-test-'));t.after(()=>rmSync(root,{recursive:true,force:true}))
 assert.equal(display(root,p).state,'생성 전')
 assert.throws(()=>publish(root,p,r))
 const a=publish(root,p,r,{approved:true})
 assert.equal(a,publish(root,p,r,{approved:true}))
 const other=structuredClone(r);other.sections[0][0].text='금액 검산이 필요합니다.'
 assert.throws(()=>publish(root,p,other,{approved:true}))
 const b=publish(root,p,other,{approved:true,previous:a})
 assert.equal(rollback(root,p,a,b),a)
 assert.equal(display(root,p).state,'검증 완료')
 assert.equal(display(root,{...p,version:'0'.repeat(64)}).state,'재분석 필요')
 const dir=join(root,'weekly',p.window.end)
 mkdirSync(join(dir,'.lock'));assert.throws(()=>publish(root,p,r,{approved:true}))
 writeFileSync(join(dir,a+'.json'),'{}');assert.equal(display(root,p).state,'분석 실패')
})
test('원문 배제와 누락일 보존, 합계 오류 차단',()=>{
 const date='2025-01-03',data=[{date,vehicle:'101',code:'PERSONAL',amount:2000,center:'A',deliveries:1,address:'SECRET'}]
 const totals=[{date,rows:1,n:1,sum:2000,observedAt:date}]
 const x=packet({data,totals},'month',date)
 assert.equal(x.missing.length,2)
 assert.doesNotMatch(JSON.stringify(x),/PERSONAL|SECRET/)
 totals[0].sum++;assert.throws(()=>packet({data,totals},'month',date))
})
