import {readFileSync} from 'node:fs'
import {vault,openVault} from '../src/managerVault.mjs'
import {seedHistory} from '../src/managerSeed.mjs'
import {privateBranch} from '../src/managerPrivateBranch.mjs'
import {salesTail} from '../src/managerCollectorTail.mjs'
import {projectedRange} from '../src/managerProjection.mjs'
import {gunzipSync,gzipSync} from 'node:zlib'
import assert from 'node:assert/strict'
const key=Buffer.from(readFileSync(0,'utf8').trim(),'base64'),store=vault(process.argv[2],key)
const {index,files}=store.get('index')
const end=index.end,prev=new Date(Date.parse(end)-86400000).toISOString().slice(0,10)
let sha=process.argv[3]
const start=performance.now(),seed=seedHistory(store,sha,prev)
const refs=new Map(),timings=[],writes=[]
const git={inspect:()=>({private:true,deploys:false,sha}),read:(_,rev,path)=>refs.get(path)??null,commitIfHead:(_,branch,b,m)=>{
 assert.equal(b,sha)
 for(const [k,v] of m)refs.set(k,v)
 writes.push([...m.values()].map(b=>b.length))
 return sha=String(writes.length).repeat(40)
}}
const setup=performance.now()-start
for(const center of ['011','012','013']){
 const k='source/'+end.slice(0,7)+'/'+center
 const d=store.get(k,files[k]).find(t=>t.date===end)
 const snapshot={date:end,center,version:d.chk,amount:d.total,rows:JSON.parse(gunzipSync(Buffer.from(d.blob,'base64')))}
 const t=performance.now()
 const run=salesTail({store:await privateBranch({key,git,seed}),ready:()=>({requiredPublished:true,coordinateIdle:true,rssMiB:process.memoryUsage().rss/1048576})})
 assert.equal(await run(snapshot),'PUBLISHED')
 const h=(await privateBranch({key,git,seed})).head()
 assert.equal(h.published===h.version,center==='013')
 if(center!=='013')assert.equal(h.published,seed.version)
 timings.push(Math.round(performance.now()-t))
}
const reader=await privateBranch({key,git,seed}),head=reader.head(),packet=JSON.parse(gunzipSync(await reader.read(head.review)))
const src=openVault(store)
for(const w of Object.values(packet.windows)){
 assert.equal(w.complete,true)
 const a=await projectedRange(src.index,src.read,w.start,end,['오산','영남','호남'])
 for(const k of ['amount','assigned','pending','excluded','vehicles','stops'])assert.equal(a.a[k],w.available[k])
 const area=new Map(w.dimensions.province)
 for(const r of a.area)assert.equal(area.get(r.key),r.amount)
}
console.log(JSON.stringify({setup,timings,writes,bytes:gzipSync(JSON.stringify(seed)).length,peak:process.resourceUsage().maxRSS/1024,totals:packet.windows.cumulative.available}))
