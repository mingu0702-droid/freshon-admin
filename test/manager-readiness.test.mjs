import test from 'node:test'
import assert from 'node:assert/strict'
import {managerGateway} from '../src/managerGateway.mjs'
import {managerIdentity,requireReportApproval} from '../src/managerBinding.mjs'
import {planNaver} from '../src/managerCadence.mjs'
import {digest} from '../src/salesPacket.mjs'
const end='2023-01-01',version='v'
function fixture(){
 const person={sessionId:'id',staffId:'reader',active:true,individual:true,credentialVersion:'x',expiresAt:Date.now()+60000}
 const grant={...person,view:true,centers:['영남'],approve:true}
 const resolve=managerIdentity({readPerson:()=>person,readGrant:()=>grant})
 return {grant,resolve,verify:()=>resolve('id','x')}
}
test('assigned center cannot retrieve national totals or delegate approval',async()=>{
 const {grant,resolve,verify}=fixture()
 const summary=['오산','영남','호남'].map((center,i)=>({date:end,center,amount:i+1,assigned:i+1,vehicles:1,stops:1}))
 const ready=JSON.stringify(['2023-01-01',end,['영남']])
 const source=()=>({index:{end,summary,prepared:{[ready]:'region'}},version,read:id=>{assert.equal(id,'region');return {a:{amount:2}}}})
 const gateway=managerGateway({source,verify,rss:()=>90})
 const get=q=>gateway('id',{version,query:{kind:'cumulative',end,...q}})
 for(const q of [{},{filters:{center:'오산'}},{action:'classification'},{action:'excel'},{action:'pdf'},{filters:{center:'영남'},path:['도','군']}])await assert.rejects(get(q))
 const r=await get({filters:{center:'영남'}})
 assert.deepEqual(r.comparison,[['영남',[2,2,1,1],null]])
 assert.equal(r.summary.length,1)
 await assert.rejects(requireReportApproval(resolve,'id','x'))
 grant.allCenters=true
 assert.equal(await requireReportApproval(resolve,'id','x'),'reader')
 grant.active=false
 await assert.rejects(requireReportApproval(resolve,'id','x'))
})
test('prefer prepared summary at normal RSS, deduplicate delayed reads, reject switched revision and recover after pressure',async()=>{
 const {grant,verify}=fixture()
 grant.allCenters=true
 let reads=0,rss=80,v=version,t=0,swap=false
 const get=managerGateway({verify,rss:()=>rss,now:()=>t,head:()=>({version:v,approval:null}),source:()=>{throw Error('UNEXPECTED_SOURCE')},
 cold:{read:async()=>{reads++;await new Promise(r=>setTimeout(r,12));if(swap)v='new';return Buffer.from('ok')}}})
 const load=kind=>get('id',{version,query:{kind,end}},'gzip')
 await Promise.all([load('year'),load('year')])
 assert.equal(reads,1)
 rss=440
 await assert.rejects(load('year'),/BUSY/)
 rss=350
 await load('year')
 t=31000
 swap=true
 await assert.rejects(load('week'),/REVOKED/)
 await assert.rejects(load('year'),/REVISION/)
})
test('shared annual draft requires identical period, source and evidence and never shares approval',()=>{
 const packet=(kind,start)=>{const data={version,sourceDigest:'source',kind,win:{start,end},metrics:{},channel:'네이버',schema:'long-v6-naver',ready:true};return {...data,inputDigest:digest(data)}}
 const y=packet('year','2026-10-01'),a=packet('cumulative','2026-10-01')
 const run=b=>planNaver([y,b],{closed:['month']})[1]
 assert.equal(run(a).sharedDraft,'year')
 assert.equal(run(a).approval,'ABSENT')
 assert.equal(run(packet('cumulative','2025-10-01')).request,true)
 assert.throws(()=>run({...a,version:'old'}))
})

test('private Naver inputs are written once and a visibility or privacy failure blocks writes',async()=>{
 const {stageNaverReview}=await import('../src/managerReviewFeed.mjs')
 const {kinds}=await import('../src/managerContract.mjs')
 const packets={},source=new Map(),items=new Map(),version='a'.repeat(64)
 for(const kind of kinds){
  const payload={version,kind,ready:true,channel:'네이버',schema:'long-v6-naver',sourceDigest:'b'.repeat(64),win:{end}}
  const inputDigest=digest(payload)
  packets[kind]='naver-packet-'+inputDigest
  source.set(packets[kind],{...payload,inputDigest})
 }
 let writes=0,privateRepo=false,safe=false
 const git={inspect:()=>({private:privateRepo,defaultBranch:'main',sha:'base',deploys:false}),read:(r,s,f)=>items.get(f),
 commitIfHead:(repo,branch,sha,batch)=>{
  assert.equal(branch,'review/ai')
  for(const [k,b] of batch){assert.ok(!items.has(k)&&!k.includes('inbox/'));items.set(k,b)}
  writes++;return 'new'
 }}
 const stage=()=>stageNaverReview(git,{version,packets},{read:k=>source.get(k)},'a'.repeat(40),{asOf:end,ready:()=>true,privacy:()=>safe})
 await assert.rejects(stage())
 privateRepo=true
 await assert.rejects(stage())
 assert.equal(writes,0)
 safe=true
 await stage()
 await stage()
 assert.equal(writes,1)
 assert.equal(items.size,7)
})
