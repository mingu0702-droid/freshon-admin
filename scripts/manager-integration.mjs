import {readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
import {gunzipSync} from 'node:zlib'
import {vault,openVault} from '../src/managerVault.mjs'
import {enrichInputs} from '../src/managerLongInputs.mjs'
const [dir,out]=process.argv.slice(2)
const [k,scope]=readFileSync(0,'utf8').trim().split(/\s+/)
const key=Buffer.from(k,'base64'),store=vault(dir,key)
const {files,index}=store.get('index')
const {meta,aliases}=store.get('identity',files.identity)
const ids=new Map(aliases.map(x=>[x.h,x.id]))
const r=JSON.parse(Buffer.from(scope,'base64')).rows
const brand=new Set()
for(const x of r)if(x.brand==='척척밥상'){
 const id=ids.get(createHash('sha256').update(meta.salt+x.customerCode.trim().toUpperCase()).digest('hex'))
 if(id)brand.add(id)
}
import {seedHistory} from '../src/managerSeed.mjs'
import {privateBranch} from '../src/managerPrivateBranch.mjs'
import {salesTail} from '../src/managerCollectorTail.mjs'
import {afterCollection} from '../src/managerContinuity.mjs'
import {localGit,sealedFiles} from '../src/managerLocalGit.mjs'
import {stageView,connectView,contributionSeed} from '../src/managerIncrement.mjs'
import {projectedRange} from '../src/managerProjection.mjs'
import {digest} from '../src/salesPacket.mjs'
import assert from 'node:assert/strict'
const lab=process.argv[4],git=localGit(join(lab,'journal.git'))
const data=sealedFiles(join(lab,'data'),key),queue=sealedFiles(join(lab,'queue'),key)
const end=index.end,prev=new Date(Date.parse(end)-86400000).toISOString().slice(0,10)
const original=openVault(store),baseline=git.inspect().sha
const seedId='seed-'+original.version
if(!data.has(seedId)){
 const collector=contributionSeed(data)
 const seed=seedHistory(store,baseline,prev,()=>[],collector.record)
 collector.flush()
 data.put(seedId,seed)
}
const seed=data.read(seedId)
const openJournal=()=>privateBranch({git,key,seed})
const t=performance.now()
if(process.argv[5]!=='project')for(const center of ['011','012','013']){
 const name='source/'+end.slice(0,7)+'/'+center
 const d=store.get(name,files[name]).find(x=>x.date===end)
 queue.enqueue({center,date:end,version:d.chk,rows:JSON.parse(gunzipSync(Buffer.from(d.blob,'base64'))),amount:d.total})
}
const ready=()=>({requiredPublished:true,coordinateIdle:true,lockHeld:false,rssMiB:process.memoryUsage().rss/1048576,until:Date.now()+100000})
const drain=afterCollection({queue,openJournal,ready,processDay:salesTail})
const result=process.argv[5]==='project'?null:await drain()
console.log('queue',result,Math.round(performance.now()-t),git.stats)
if(result!==null)assert.equal(result,'BATCH_DONE')
const j=await openJournal(),version=j.head().version
const start=performance.now()
const view=result!==null&&data.has('ready-'+version)?data.read('ready-'+version):await stageView(j,original,data,prev,brand,key)
const next=connectView(original,data,view.ref)
console.log('view',Math.round(performance.now()-start))
const names=['오산','영남','호남']
for(const [kind,id] of Object.entries(view.inputs)){
 const packet=data.read(id).packet
 const expected=JSON.parse(readFileSync(join(out,kind+'-v4.json'))).packet
 const mismatches=Object.keys(expected.metrics).filter(k=>expected.metrics[k]!==packet.metrics[k])
 console.log(kind,mismatches.length,mismatches.slice(0,3))
 assert.equal(mismatches.length,0)
 const w=packet.window
 const prior=await projectedRange(original.index,original.read,w.start,w.end,names)
 const after=await projectedRange(next.index,next.read,w.start,w.end,names)
 assert.deepEqual(prior.a,after.a)
 assert.deepEqual(new Map(prior.area.map(x=>[x.key,x.amount])),new Map(after.area.map(x=>[x.key,x.amount])))
}
if(result!==null)data.put('ready-'+version,view)
console.log('validated',git.stats,process.resourceUsage().maxRSS/1024)
