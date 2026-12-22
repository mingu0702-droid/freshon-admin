import test from 'node:test'
import assert from 'node:assert/strict'
import {analyze,period,aiFacts,validateSelection,dimensions} from '../public/opsmap/sales/engine.mjs'

const date='2026-12-22', prior='2026-12-15'
const base={start:date,end:date,prevStart:prior,prevEnd:prior}
const row=(id,code,amount,d=date,extra={})=>({id,code,amount,date:d,source:'test',...extra})
const data=[row(1,'A',100,prior,{orderId:'1'}),row(2,'B',300,prior),
  row(3,'A',40,date,{orderId:'2',brand:'testbrand',channel:'네이버'}),
  row(4,'A',20,date,{orderId:'3',channel:'N+',vehicle:'특수'}),
  row(5,'C',130),row(6,'D',-15),row(7,'D',30,'2026-12-01')]

test('두 차원 이상 귀속해도 전체 증감과 구성 효과 일치',()=>{
  const r=analyze(data,base)
  assert.equal(r.current.amount,175)
  assert.equal(r.previous.amount,400)
  assert.equal(r.delta,-225)
  assert.equal(r.composition.commonDelta,-40)
  assert.equal(r.composition.frequencyEffect,100)
  assert.equal(r.composition.ticketEffect,-140)
  assert.equal(r.composition.firstObserved,1)
  assert.equal(r.composition.resumedAmount,-15)
  assert.equal(r.current.orders,null)
  assert.equal(r.current.deliveries,null)
  for(const d of dimensions)assert.equal(r.groups[d].reduce((n,x)=>n+x.delta,0),r.delta)
  assert.equal(analyze(data,{...base,filters:{channel:'네이버'}}).current.amount,40)
  assert.equal(analyze(data,{...base,filters:{channel:['N+','네이버']}}).current.amount,60)
})
test('미수집, 정상 무거래일, 미분류 구별',()=>{
  const result=analyze([row(1,null,30)],{...base,end:'2026-12-23'})
  assert.equal(result.delta,null)
  assert.equal(result.days[1].amount,null)
  assert.equal(result.previous.amount,null)
  assert.equal(result.current.amount,30)
  assert.equal(result.current.stores,0)
  const zero=analyze([],{...base,coveredDates:[date,prior]})
  assert.equal(zero.delta,0)
  assert.equal(zero.rate,null)
  assert.equal(analyze([row(1,null,40)],{...base,coveredDates:[date,prior]}).composition.unlinkedDelta,40)
})
test('중복, 판본 혼합, 금액 손실 차단',()=>{
  for(const row of [data[0],{...data[0],id:88,version:'v2'},{...data[0],source:'second'}, {...data[0],amount:1.4}])
    assert.throws(()=>analyze([...data,row],base))
})
test('기간 선택 및 일요일 포함',()=>{
  assert.deepEqual(period('week','2026-12-20'),{start:'2026-12-14',end:'2026-12-20',prevStart:'2026-12-07',prevEnd:'2026-12-13'})
  assert.equal(period('month','2028-02-29').prevEnd,'2028-01-31')
  assert.equal(period('month','2028-03-15').prevEnd,'2028-02-15')
})
test('개인 식별 필드 전송 방지와 생성 문장 수치 위변조 차단',()=>{
  const report=analyze([...data,row(9,'sensitiveCode',30,date,{name:'sensitiveName'})],base)
  assert.doesNotMatch(JSON.stringify(aiFacts(report)),/sensitive|testbrand/)
  assert.deepEqual(validateSelection(report,{schema:1,ids:[1]}),[report.feedback[1]])
  for(const ids of [[-1],[0,0],[99],['1']])assert.throws(()=>validateSelection(report,{schema:1,ids}))
  assert.throws(()=>validateSelection(report,{schema:1,ids:[1],text:'임의 금액'}))
  assert.throws(()=>aiFacts(analyze([row(null,'A',0)],base)))
})
test('영업일 증빙이 있을 때만 비교하고 주말 거래는 총액에 유지',()=>{
  const calendar={[date]:'open',[prior]:'open','2026-12-23':'closed'}
  const rows=[...data,row(11,'A',50,'2026-12-23')]
  const options={...base,end:'2026-12-23'}
  assert.equal(analyze(rows,options).business,null)
  const r=analyze(rows,{...options,calendar})
  assert.equal(r.current.amount,225)
  assert.equal(r.business.amount,175)
  assert.equal(r.business.delta,-225)
})
test('완료 주 연속 증감과 거래 주기 이탈은 미수집 구간을 건너지 않는다',()=>{
  const dates=Array.from({length:21},(_,i)=>new Date(Date.UTC(2026,10,30+i)).toISOString().slice(0,10))
  const rows=[0,1,2,3,7,14].map(i=>row(i,'A',40-i,dates[i],{brand:'B'}))
  const opts={start:dates[14],end:dates[20],coveredDates:dates}
  const r=analyze(rows,opts)
  assert.equal(r.trend.code[0].key,'A')
  assert.equal(r.trend.brand[0].key,'B')
  assert.equal(r.trend.overdue[0].key,'A')
  const partial=analyze(rows,{...opts,coveredDates:dates.filter((_,i)=>i!==18)})
  assert.equal(partial.trend.code,null)
  assert.deepEqual(partial.trend.overdue,[])
})
