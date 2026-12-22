import {test} from 'node:test'
import assert from 'node:assert/strict'
import {planAnalysis} from '../src/managerCadence.mjs'
import {kinds} from '../src/managerContract.mjs'
import {salesTail} from '../src/managerCollectorTail.mjs'
import {privateBranch} from '../src/managerPrivateBranch.mjs'
import {managerGateway} from '../src/managerGateway.mjs'
import {randomBytes} from 'node:crypto'
const ready=()=>({requiredPublished:true,coordinateIdle:true,rssMiB:200})
const day={center:'011',date:'2025-05-03',version:'d'.repeat(64),amount:10,rows:[[1,'101',10,1,'서울','서울 중구']]}
function fixture(){
 const key=randomBytes(32)
 let sha='a',data=new Map(),fault=null
 const git={inspect:()=>({private:true,deploys:false,sha,empty:!data.size}),read:(_,rev,k)=>data.get(k)??null,commitIfHead:(_,branch,rev,blobs)=>{
  if(rev!==sha)return false
  if(typeof fault==='number')throw Error(String(fault))
  if(fault==='incomplete'){const [k,v]=[...blobs][0];data.set(k,v);return false}
  for(const [k,v] of blobs)data.set(k,v)
  sha+='b'
  if(fault==='lost')throw Error('response')
  return sha
 }}
 return {open:()=>privateBranch({git,key}),fault:v=>fault=v,run:async d=>salesTail({store:await privateBranch({git,key}),ready})(d)}
}
for(const fault of [429,500,502,503,504,'lost','incomplete'])test('isolated recovery '+fault,async()=>{
 const f=fixture()
 assert.equal(await f.run(day),'PUBLISHED')
 const old=await f.open()
 const next={...day,date:'2025-05-04'}
 f.fault(fault)
 assert.equal(await f.run(next),fault==='incomplete'?'CONFLICT':'RETRY_PRIVATE')
 f.fault(null)
 assert.equal(Object.keys((await f.open()).head().days).length,fault==='lost'?2:1)
 assert.equal(await salesTail({store:old,ready})(next),fault==='lost'?'CONFLICT':'PUBLISHED')
 assert.equal(await f.run(next),'NO_CHANGE')
})
test('monthly review and immutable approvals',()=>{
 const m={ready:true,asOf:day.date,source:'a',inputs:kinds.map(kind=>({kind,source:'a',window:{end:day.date},complete:true,missing:[],inbox:kind}))}
 const plans=planAnalysis(m).periods
 assert.deepEqual(plans.filter(p=>p.request).map(p=>p.kind),['day','week'])
 assert.equal(planAnalysis(m,{closed:['month']}).periods.filter(p=>p.request).length,5)
 const approved={day:{sourceDigest:plans[0].sourceDigest,approved:true,validated:true}}
 assert.equal(planAnalysis(m,{approved}).periods[0].request,false)
 m.inputs[0].sha256='changed'
 assert.equal(planAnalysis(m,{approved}).periods[0].approval,'STALE')
 assert.equal(planAnalysis(m,{inbox:{day:{path:'day'}}}).periods[0].request,false)
})
test('high RSS and missing authorization do not load any report data',async()=>{
 let count=0
 const app=managerGateway({source:()=>count++,rss:()=>425,verify:()=>({staffId:'a',sessionId:'s',active:true,expiresAt:Date.now()+3000,grants:['sales.all','sales.summary']})})
 await assert.rejects(app('a'),/BUSY/)
 assert.equal(count,0)
})

import {lastVerified,afterCollection} from '../src/managerContinuity.mjs'
test('restart, unavailable head, failed integrity check and old head retain known publication',async()=>{
 const good={version:'known',index:{end:day.date}}
 let fail=true,t=0
 const source=lastVerified({now:()=>t,previous:()=>good,verify:v=>v.version==='known',latest:()=>{if(fail)throw Error('503');return good}})
 assert.equal((await source()).stale,true)
 t+=11000;fail=false
 assert.equal((await source()).stale,undefined)
 t+=61000;fail=true
 assert.equal((await source()).version,'known')
 const restart=lastVerified({latest:()=>({version:'corrupt'}),previous:()=>good,verify:v=>v.version==='known'})
 assert.equal((await restart()).stale,true)
})
test('independent queue reopens after success with lost acknowledgment and yields to primary work',async()=>{
 const f=fixture()
 let lockHeld=true,item={id:'one',day},lose=true
 const opts={queue:{peek:()=>item,confirm:()=>{if(lose)throw Error('stop');item=null}},ready:()=>({...ready(),until:Date.now()+30000,lockHeld}),openJournal:f.open,processDay:salesTail}
 assert.equal(await afterCollection(opts)(),'DEFERRED')
 lockHeld=false
 assert.equal(await afterCollection(opts)(),'RETRY_PRIVATE')
 lose=false
 assert.equal(await afterCollection(opts)(),'IDLE')
 assert.equal(Object.keys((await f.open()).head().days).length,1)
})

test('summary cache cannot leak an approval across filter, outage, revocation or version',async()=>{
 const end='2025-05-03',centers=['오산','영남','호남']
 const prepared=Object.fromEntries([centers,['오산']].map(c=>[JSON.stringify(['2023-01-01',end,c]),[1]]))
 let version='a',valid=true,fail=false,reads=0
 const source=()=>({index:{end,summary:[],prepared},version,read:()=>{reads++;return {observations:1}}})
 const app=managerGateway({source,verify:()=>({staffId:'a',sessionId:'s',active:valid,expiresAt:Date.now()+3000,grants:['sales.all','sales.summary']}),approved:args=>{
  if(fail)throw Error('AI_MISSING')
  return {...args,text:['approved'],validated:true}
 }})
 const body={version,query:{kind:'cumulative',end}}
 const [first]=await Promise.all([app('s',body),app('s',body)])
 assert.deepEqual(first.opinion,['approved'])
 assert.equal(reads,1)
 assert.equal((await app('s',{version,query:{...body.query,filters:{center:'오산'}}})).opinion,undefined)
 fail=true
 assert.equal((await app('s',body)).opinion,undefined)
 valid=false
 await assert.rejects(app('s',body),/DENIED/)
 valid=true;version='b'
 await assert.rejects(app('s',body),/REVISION/)
})
