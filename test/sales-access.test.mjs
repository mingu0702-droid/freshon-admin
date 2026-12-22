import assert from 'node:assert/strict'
import test from 'node:test'
import {createSalesStore,createSalesAccess,approvedFeedback} from '../src/salesAccess.mjs'

const date='2026-12-22'
const q={start:date,end:date,center:'east'}
const daily={date,version:'a',complete:true,count:2,total:30,observed:10,rows:[
  {date,id:'1',code:'X',center:'east',amount:10,name:'hidden',irrelevant:'forbidden'},
  {date,id:'2',code:'Y',center:'west',amount:20,name:'hidden2'}]}
function fixture(){
  const db={revision:0,days:{},blobs:new Map(),reads:0,checks:0}
  const storage={
    index:async()=>({revision:db.revision,days:db.days}),
    put:async(k,v)=>db.blobs.set(k,v),
    blob:async k=>{db.reads++;return db.blobs.get(k)},
    compareAndSwap:async(rev,days)=>{
      if(rev!==db.revision||db.conflict)return false
      db.days=days
      db.revision++
      return true
    }}
  const store=createSalesStore({storage,source:'test'})
  const user={active:true,staffId:'owner',sessionId:'local',expiresAt:Date.now()+60000,
    grants:['sales.assigned','sales.summary'],centers:['east']}
  const verify=async s=>{db.checks++;return s}
  const {query}=createSalesAccess({store,verify})
  return {db,store,user,query}
}
test('별도 권한과 담당센터 범위, 상세·출력·AI 권한 분리',async()=>{
  const {db,store,user,query}=fixture()
  await store.publish(daily)
  for(const action of ['detail','excel','pdf','insights','settings'])
    await assert.rejects(query(user,{...q,action}),/DENIED/)
  await assert.rejects(query({...user,grants:['map']},q),/DENIED/)
  await assert.rejects(query(user,{...q,center:'west'}),/DENIED/)
  await assert.rejects(query(user,{...q,center:null}),/DENIED/)
  await assert.rejects(query(user,{...q,dimension:'code'}),/DENIED/)
  assert.equal(db.reads,1)
  const summary=await query(user,q)
  assert.equal(summary.current.amount,10)
  assert.doesNotMatch(JSON.stringify(summary),/hidden|forbidden/)
  user.grants.push('sales.all','sales.detail')
  const detail=await query(user,{...q,center:null,dimension:'code',size:1})
  assert.equal(detail.current.amount,30)
  assert.equal(detail.entries.length,1)
  assert.equal(detail.total,2)
  assert.doesNotMatch(JSON.stringify(detail),/forbidden/)
})
test('동시 요청 재사용과 응답 직전 권한 재검증',async()=>{
  const {db,store,user,query}=fixture()
  await store.publish(daily)
  await Promise.all(Array.from({length:20},()=>query(user,q)))
  assert.equal(db.reads,2)
  assert.equal(db.checks,40)
  await query(user,q)
  assert.equal(db.reads,2)
  assert.equal(db.checks,42)
  const gate=createSalesAccess({store,verify:async()=>++db.checks%2?user:null})
  await assert.rejects(gate.query(user,q),/DENIED/)
  await assert.rejects(query({...user,expiresAt:1},q),/DENIED/)
})
test('원천 누락·중복·구판·저장 충돌 차단 및 영향 날짜만 교체',async()=>{
  const {db,store,user,query}=fixture()
  for(const problem of [{total:22},{count:1},{complete:false},{rows:[daily.rows[0],daily.rows[0]],total:20}])
    await assert.rejects(store.publish({...daily,...problem}))
  await store.publish(daily)
  assert.equal((await store.publish(daily)).changed,false)
  const first=await query(user,q)
  const corrected={...daily,version:'b',observed:11,rows:[{...daily.rows[0],amount:12},daily.rows[1]],total:32}
  db.conflict=true
  await assert.rejects(store.publish(corrected),/CONFLICT/)
  assert.equal((await query(user,q)).current.amount,10)
  db.conflict=false
  await store.publish(corrected)
  await assert.rejects(store.publish(daily),/STALE/)
  const second=await query(user,q)
  assert.notEqual(first.version,second.version)
  assert.equal(second.current.amount,12)
  assert.equal(db.blobs.size,2)
})
test('읽는 도중 판본 변경, 가용 메모리 및 AI 장애 보호',async()=>{
  const {store,user}=fixture()
  await store.publish(daily)
  const tiny=createSalesAccess({store,maxInput:1,verify:async()=>user})
  await assert.rejects(tiny.query(user,q),/INPUT_LIMIT/)
  const read=store.read
  store.read=async(...args)=>{
    await store.publish({...daily,version:'b',observed:13})
    return read(...args)
  }
  const gate=createSalesAccess({store,verify:async()=>user})
  await assert.rejects(gate.query(user,q),/REVISION_CHANGED/)
  assert.equal(approvedFeedback({feedback:[]},{}).mode,'rules')
})
test('장기 조회 전환 후 필터, 다중 차원, 미분류, 권한, 증감 및 페이지 유지',async()=>{
  const {store,user}=fixture()
  const days=['2026-12-20','2026-12-21','2026-12-22']
  for(const [i,date] of days.entries()){
    const rows=daily.rows.map(row=>({...row,date,amount:row.amount+i,brand:'brand'+row.id,
      channel:'channel'+row.id,province:'province'+row.id,district:'district'+row.id}))
    await store.publish({...daily,date,rows,total:30+i*2})
  }
  user.grants.push('sales.detail','sales.all','sales.insights')
  const large=createSalesAccess({store,verify:async()=>user})
  const bytes=(await store.index()).days[date].size
  const small=createSalesAccess({store,verify:async()=>user,maxInput:bytes+10})
  const base={start:date,end:date,prevStart:days[1],prevEnd:days[1],size:1}
  for(const dimension of ['code','brand','channel','province','district','type','weekday']){
    for(const opts of [{},{offset:1},{center:'east'},{filters:{channel:['channel1']}}]){
      const params={...base,dimension,...opts}
      const a=await large.query(user,params)
      const b=await small.query(user,params)
      assert.equal(b.mode,'stream-amount')
      assert.equal(b.delta,a.delta)
      assert.equal(b.current.amount,a.current.amount)
      assert.equal(b.current.stores,a.current.stores)
      assert.deepEqual(b.entries.map(r=>[r.key,r.delta,r.amount]),a.entries.map(r=>[r.key,r.delta,r.amount]))
    }
  }
  await assert.rejects(small.query(user,{...base,action:'insights'}),/INPUT_LIMIT/)
})
test('동시 20개 세션 순차 승인, 대기 중 철회 감지 및 무한 대기 방지',async()=>{
  const {store,user}=fixture()
  await store.publish(daily)
  let runs=0,peak=0
  const original=store.read
  store.read=async(...args)=>{
    runs++
    peak=Math.max(peak,runs)
    await new Promise(resolve=>setImmediate(resolve))
    try{return await original(...args)}finally{runs--}
  }
  const query=createSalesAccess({store,verify:async u=>u}).query
  const first=await Promise.all(Array.from({length:20},(_,i)=>query({...user,sessionId:'first'+i},q)))
  assert(first.every(r=>r.current.amount===10))
  assert.equal(peak,2)
  const sessions=Array.from({length:23},(_,i)=>({...user,sessionId:'second'+i}))
  const batch=Promise.allSettled(sessions.map(u=>query(u,q)))
  setImmediate(()=>sessions[19].active=false)
  const results=await batch
  assert.match(results[19].reason.message,/DENIED/)
  assert.match(results[22].reason.message,/BUSY/)
  assert.equal(results.filter(r=>r.status==='fulfilled').length,21)
})
