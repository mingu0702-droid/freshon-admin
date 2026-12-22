import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import {gunzipSync,gzipSync} from 'node:zlib'
import {digest} from '../src/salesPacket.mjs'
import {salesTail} from '../src/managerCollectorTail.mjs'
import {privateBranch} from '../src/managerPrivateBranch.mjs'
import {correctDay,seedDayReader} from '../src/managerCorrection.mjs'
import {projectedRange} from '../src/managerProjection.mjs'
import {releaseStore} from '../src/managerRelease.mjs'
import {rebuild,produce} from '../src/managerIncrement.mjs'

const ready=()=>({until:Date.now()+60000,rssMiB:100,requiredPublished:true,coordinateIdle:true,lockHeld:false})
const centers=['011','012','013']
const entry=(date,center,amount)=>({date,center,version:digest([date,center,amount]),amount,rows:[[1,'중앙01',amount,1,'경기도','테스트시']]})
function sandbox(){
 const key=randomBytes(32),data=new Map()
 let sha='0'.repeat(40)
 const git={inspect:()=>({sha,private:true,deploys:false,empty:!data.size}),
 read:(_,rev,path)=>{assert.equal(rev,sha);return data.get(path)??null},
 commitIfHead:(_,branch,expected,files)=>{
  if(expected!==sha)return false
  for(const [k,b] of files)data.set(k,b)
  return sha=digest(sha).slice(0,40)
 }}
 return seed=>privateBranch({key,git,seed})
}
function proof(head,day){
 return {previous:head.version,previousDay:head.days[day.date+'/'+day.center].id,day:digest(day),evidence:digest('verified correction')}
}
test('correction requires exact authority and recomputes all periods with the corrected center only',async()=>{
 const open=sandbox()
 for(const c of centers)assert.equal(await salesTail({store:await open(),ready})(entry('2023-01-01',c,50)),'PUBLISHED')
 const original=(await open()).head()
 const day=entry('2023-01-01','011',65)
 const run=async options=>correctDay({store:await open(),ready,day,proof:proof(original,day),verifyEvidence:()=>true,...options})
 assert.equal(await run({verifyEvidence:()=>false}),'REVISION_REVIEW')
 assert.equal(await run({proof:{...proof(original,day),previous:'bad'}}),'REVISION_REVIEW')
 let checks=0
 assert.equal(await run({verifyEvidence:()=>++checks===1}),'RETRY_PRIVATE')
 assert.equal((await open()).head().version,original.version)
 assert.equal(await run(),'PUBLISHED')
 const next=await open(),head=next.head()
 assert.equal(head.corrections['2023-01-01/011'].previous,original.version)
 const packet=JSON.parse(gunzipSync(await next.read(head.review)))
 for(const w of Object.values(packet.windows)){
  assert.equal(w.available.amount,165)
  assert.equal(w.available.vehicles,3)
  assert.equal(w.dimensions.province[0][1],165)
 }
 assert.equal(await run(),'NO_CHANGE')
 const another=entry('2023-01-01','011',80)
 assert.equal(await run({day:another,proof:proof(original,another)}),'REVISION_REVIEW')
 assert.equal(await salesTail({store:await open(),ready})(entry('2023-01-02','011',10)),'PUBLISHED')
 const partial=(await open()).head()
 assert.equal(partial.published,head.version)
 assert.deepEqual(partial.corrections,head.corrections)
})
test('prior month changed from seed survives private Git checkpoint and restart',async()=>{
 const open=sandbox(),seed={days:{},months:{},totals:{},recent:{},baseVersion:'0'.repeat(40),version:'0'.repeat(40),published:'0'.repeat(40)}
 const dims=n=>({province:[['경기도',n]],district:[['테스트시',n]],brand:[['미분류',n]],channel:[['미분류',n]],type:[['미분류',n]]})
 for(const center of centers){
  seed.months['2023-01/'+center]=dims(31)
  for(let d=1;d<=31;d++){
   const date='2023-01-'+String(d).padStart(2,'0'),k=date+'/'+center
   seed.days[k]={id:digest([seed.version,k,'seed']),base:'source/2023-01/'+center}
   seed.totals[k]={date,center,amount:1,assigned:1,excluded:0,pending:0,vehicles:1,stops:1}
   seed.recent[k]=dims(1)
  }
 }
 for(const c of centers)assert.equal(await salesTail({store:await open(seed),ready})(entry('2023-02-01',c,1)),'PUBLISHED')
 const store=await open(),day=entry('2023-01-14','012',5)
 assert.equal(await correctDay({store,day,proof:proof(store.head(),day),ready,verifyEvidence:()=>true,
  readSeedDims:seedDayReader({get:(path,hash)=>{
   const name='source/2023-01/012'
   if(path==='index')return {files:{[name]:digest(name)}}
   assert.equal(path,name)
   assert.equal(hash,digest(name))
   return [{date:day.date,center:day.center,chk:'seed',total:1,n:1,
    blob:gzipSync(JSON.stringify(entry(day.date,day.center,1).rows)).toString('base64')}]
  }})}),'PUBLISHED')
 const next=(await open()).head()
 assert.equal(next.totals['2023-01-14/012'].amount,5)
 assert.deepEqual(next.months['2023-01/012'],dims(35))
 assert.deepEqual(next.months['2023-02/012'],dims(1))
 assert.equal(next.days['2023-01-14/012'].id,digest(day))
})
test('monthly projections remove the replaced day including district shop details',async()=>{
 const records=new Map(),files={put(id,x){records.set(id,x);return id},read:id=>records.get(id)}
 const end='2024-02-02',baseEnd='2022-12-31',changes=[]
 for(let i=Date.parse('2023-01-01');i<=Date.parse(end);i+=86400000){
  for(const c of centers)changes.push(entry(new Date(i).toISOString().slice(0,10),c,1))
 }
 changes.sort((a,b)=>a.center.localeCompare(b.center))
 const {src:base}=await rebuild({base:{version:'base',index:{months:[],summary:[]}},files,baseEnd,changes,version:'original',until:end})
 for(const m of base.index.months)for(const [a,b,details] of Object.values(m.scopes)){
  for(const r of [a,b,...Object.values(details)])r[0]='seed'
 }
 base.read=ref=>files.read(ref[1])
 const day=entry('2023-01-12','011',10)
 day.rows[0][0]=2
 const {src,ref}=await rebuild({base,files,baseEnd:end,changes:[day],version:'updated',until:end,corrections:{'2023-01-12/011':{source:'FreshOn MIS',amount:day.amount,evidence:digest('approval'),previousDay:digest('before'),day:digest(day),date:day.date,center:day.center,previous:base.version}}})
 const result=await projectedRange(src.index,src.read,'2023-01-01','2023-01-31',['오산'],['경기도','테스트시'],true)
 assert.equal(result.a.amount,40)
 assert.equal(result.a.stores,2)
 assert.deepEqual(new Map(result.shops),new Map([[1,30],[2,10]]))
 assert.equal(result.missing,0)
 assert.equal(result.a.vehicles,31)
 const key=randomBytes(32),brand=new Set()
 const original=await rebuild({base,files,baseEnd:end,changes:[],version:base.version,until:end})
 const storage=new Map()
 let head='initial'
 const git={inspect:()=>({sha:head,private:true,deploys:false}),read:(_,rev,k)=>storage.get(k),
  commitIfHead:(_,branch,version,changes)=>{
   assert.equal(version,head)
   for(const [k,v] of changes)storage.set(k,v)
   return head=digest(version)
  }}
 const release=releaseStore(git,key)
 for(const v of [original,{ref,src}]){
  const inputs=await produce({src:v.src,files,brand,key})
  const view={version:v.src.version,inputs,ref:v.ref}
  if(v!==original){
   const stale=structuredClone(v.src.index)
   stale.corrections['2023-01-12/011'].previous='other'
   const bad={...view,ref:files.put('view-'+digest(stale),stale)}
   await assert.rejects(release.publish(base,bad,files,end,head),/RELEASE/)
   assert.equal((await release.retrieve(base,head)).version,base.version)
  }
  await release.publish(base,view,files,end,head)
  const opened=await release.retrieve(base,head)
  assert.equal(opened.version,v.src.version)
  const check=await projectedRange(opened.index,opened.read,'2023-01-01','2023-01-31',['오산'],['경기도','테스트시'],true)
  assert.equal(check.a.amount,v===original?31:40)
  assert.equal((await opened.input('cumulative')).packet.metrics.now_amount,changes.length+(v===original?0:9))
 }
})
