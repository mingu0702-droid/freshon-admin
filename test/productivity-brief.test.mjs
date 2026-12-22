import test from 'node:test'
import assert from 'node:assert/strict'
import {analyzeProductivity,createBriefService} from '../src/productivityBrief.mjs'

const previous={vehicles:20,assignedAmount:20000,stops:100,sales:22000,stores:85,smallStops:12,largeDeliveries:5000}
const current={vehicles:23,assignedAmount:21600,stops:125,sales:23500,stores:90,smallStops:18,largeDeliveries:4200}
const input={kind:'week',start:'2026-11-02',end:'2026-11-08',scope:'internal',revision:'r1',
  verified:true,closed:true,comparable:true,current,previous}
for(const [stops,assignedAmount,expected] of [[120,24000,'UP_UP'],[120,18000,'UP_DOWN'],[80,24000,'DOWN_UP'],[80,18000,'DOWN_DOWN']]){
  test('착수와 차량당 금액 증감 '+expected,()=>{
    const facts=analyzeProductivity({...input,current:{...current,stops,assignedAmount}})
    assert.equal(facts[0].code,expected)
    assert.equal(facts[0].metrics.amountPerVehicle.current,assignedAmount/current.vehicles)
    assert.equal(facts[1].metrics.perStop.current,assignedAmount/stops)
  })
}
test('총 배송금액과 투입 증가율, 거래처, 소액과 고액, 권역별 분석',()=>{
  for(const dimension of ['region','brand','center','vehicleType','channel','weekday']){
    const facts=analyzeProductivity({...input,groups:[{dimension,key:'분류',current:{...current,sales:19000},previous}]})
    for(const code of ['FLEET_FASTER','SMALL','LARGE','CUSTOMERS','SALES'])assert.ok(facts.some(f=>f.code===code))
    assert.ok(facts.some(f=>f.code==='SALES_DOWN' && f.dimension===dimension))
  }
})
test('미확인·무배차·비교 불가와 모순 입력',()=>{
  for(const override of [{current:null},{current:{vehicles:0,assignedAmount:0,stops:0}},{comparable:false}]){
    const facts=analyzeProductivity({...input,...override})
    assert.equal(facts.length,1)
    assert.equal(facts[0].metrics.amountPerVehicle.delta,null)
  }
  assert.throws(()=>analyzeProductivity({...input,current:{vehicles:0,assignedAmount:2}}))
})
const plan=({digest,facts})=>({digest,sections:facts.filter(f=>f.dimension==='overall').map(f=>({focus:f.id,ids:[f.id]}))})
test('기본 비활성 및 마감 증빙 필요',async()=>{
  let calls=0
  const s=createBriefService({generate(){calls++}})
  assert.equal((await s.prepare(input)).mode,'rules')
  assert.equal(await s.read(input),null)
  await assert.rejects(s.prepare({...input,closed:false}))
  await assert.rejects(s.prepare({...input,verified:false}))
  assert.equal(calls,0)
})
test('동일 판본 생성 공유와 재조회, 새 판본 교체 및 실패 보존',async()=>{
  let calls=0
  const store=new Map()
  const generate=async payload=>{
    calls++
    assert.doesNotMatch(JSON.stringify(payload),/비공개|internal|개별점포/)
    return plan(payload)
  }
  const options={approved:true,store,generate}
  const service=createBriefService(options)
  const sample={...input,kind:'month',groups:[{dimension:'region',key:'비공개',current,previous}],customer:'개별점포'}
  const reports=await Promise.all(Array.from({length:20},()=>service.prepare(sample)))
  assert.equal(calls,1)
  const latest=await createBriefService(options).prepare(sample)
  assert.equal(calls,1)
  assert.deepEqual(latest,reports[0])
  assert.equal(await service.read({...sample,scope:'other'}),null)
  const replaced=await service.prepare({...sample,revision:'r2'})
  assert.notEqual(replaced.version,latest.version)
  assert.equal(calls,2)
  for(const generate of [
    p=>({...plan(p),text:'원문'}),p=>({...plan(p),digest:'wrong'}),
    p=>({digest:p.digest,sections:[{ids:[0,0],focus:0}]}),
    p=>({digest:p.digest,sections:[{ids:[0],focus:0}]}),
    p=>({digest:p.digest,sections:[{ids:[9999],focus:9999}]}),
    ()=>{throw Error('비공개')}
  ]){
    const bad=createBriefService({...options,generate})
    await assert.rejects(bad.prepare({...sample,revision:'r3'}),/BRIEF_NOT_PUBLISHED/)
    assert.deepEqual(await bad.read(sample),replaced)
  }
})
