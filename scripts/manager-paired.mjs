import {readFileSync} from 'node:fs'
import {createMapStartupReader} from '../src/opsmapMapStartup.js'

import {digest} from '../src/salesPacket.mjs'
import {gzipSync,gunzipSync} from 'node:zlib'
const mode=process.argv[2],mb=n=>Math.round(n/1048576*10)/10
const sample=()=>[mb(process.memoryUsage().rss),mb(process.memoryUsage().heapUsed)]
const start=sample()
let read,query,key,viewKey
const now=()=>performance.now()
async function map(){
 if(!read)return null
 const t=now(),v=await read(true)
 if(!v?.compressed?.length||v.retained)throw Error('MAP_UNAVAILABLE')
 await v.identity()
 return now()-t
}
if(mode!=='report'){
 const [k,...inputs]=readFileSync(0,'utf8').trim().split(/\s+/);if(mode==="release")viewKey=Buffer.from(inputs.pop(),"base64");key=Buffer.from(k,'base64');const [scope,more]=inputs.map(x=>JSON.parse(Buffer.from(x,'base64')))
 const v=digest(scope),rows=scope.rows
 const snap={sourceGeneration:v,rows:more.pts}
 const national={ref:{count:rows.length,version:v,checkedAt:more.checked},rows}
 const report={ok:true,complete:true,verifiedScopes:270,version:v,rows:rows.map(r=>[r.customerCode])}
 const basis='FIXED_DISPATCH_PRIMARY'
 const {fixedTupleData}=await import('../src/fixedVehicleStore.js')
 const data=more.f.map(t=>({customerCode:t[0],...fixedTupleData(t),baseVehicleVersion:v,baseVehicleCheckedAt:more.checked,baseVehicleSource:basis}))
 const fixed={ok:true,transferVersion:v,meta:{version:v,basis,checkedAt:more.checked,stale:false,total:data.length},data}
 read=createMapStartupReader({readRegistry:()=>national,readOperating:()=>report,readSnapshot:()=>snap,snapshotMeta:()=>({version:v}),projectSnapshot:s=>s.rows,readFixed:t=>t===v?{...fixed,notModified:true}:fixed})
}

import {join} from 'node:path'
import {monitorEventLoopDelay} from 'node:perf_hooks'
const dir=process.argv[3]
const quant=(a,p)=>a.slice().sort((a,b)=>a-b)[Math.ceil(a.length*p)-1]
const metrics=a=>[.5,.95,.99,1].map(p=>Math.round(quant(a,p)*100)/100)
const lag=monitorEventLoopDelay({resolution:10});lag.enable()
const cpu=process.cpuUsage(),time=now()
const first=await map()
const v=await read(true)
const cold={first,size:v.compressed.length,hash:digest(v.compressed).slice(0,16),rss:sample()}
import {managerGateway} from '../src/managerGateway.mjs'
import {vault,openVault} from '../src/managerVault.mjs'
let src=mode==='map'?null:openVault(vault(dir,key))
if(mode==='release'){
 const {localGit}=await import('../src/managerLocalGit.mjs')
 const {releaseStore}=await import('../src/managerRelease.mjs')
 const git=localGit(join(process.argv[4],'journal.git'))
 const t=now()
 src=await releaseStore(git,viewKey).retrieve(src,git.inspect().sha)
 lag.reset()
 const coldRead=src.read(Object.values(src.index.prepared)[0])
 const concurrent=await map()
 await coldRead
 console.log('concurrent during cold read',concurrent,lag.max/1e6)
 lag.reset()
 console.log('report-only warmup',Math.round(now()-t),git.stats.readBytes,cold)
}
const gateway=managerGateway({verify:async n=>({staffId:'test'+n,sessionId:'trial'+n,active:true,expiresAt:Date.now()+30000,grants:['sales.summary','sales.detail','sales.all','sales.excel','sales.pdf']}),source:()=>src})

const jobs=['ops17-search-currency','opsmap-session-renewal','opsmap-stage-staff-store-cache','opsmap-new-area-spatial-lookup','opsmap-logistics-review','opsmap-wms-amount-window']
if(process.argv[4]==='regression'){
 const {beforeEach,afterEach}=await import('node:test')
 let active,runs=0
 beforeEach(()=>{active=gateway('staff',{version:src.version,query:{end:src.index.end,kind:'year'}},'gzip');runs++})
 afterEach(async()=>{if(!(await active).length)throw Error('QUERY')})
 for(const j of jobs)await import('../test/'+j+'.test.mjs')
 process.on('exit',()=>console.log('JOINT',runs,process.resourceUsage().maxRSS/1024))
}else{
 if(mode==='release'){
 const t=now()
 const b=await gateway(0,{version:src.version,query:{end:src.index.end,kind:'year'}},'gzip')
 console.log('first year',now()-t,b.length)
}
const result={}
 for(const count of [1,3,5,10,20]){
  const base=[],joint=[],finish=[],wait=[]
  for(let i=0;i<(mode==="release"?20:100);i++){
   const baseline=async()=>base.push(await map())
   if(i%2===0)await baseline()
   const t=now()
   const pending=Array.from({length:count},(_,id)=>gateway(id,{version:src.version,query:{end:src.index.end,kind:'cumulative'}},'gzip').then(r=>{if(!r.length)throw Error('EMPTY');wait.push(now()-t)}))
   const [m]=await Promise.all([map(),...pending])
   joint.push(m);finish.push(now()-t)
   if(i%2)await baseline()
  }
  result[count]={base:metrics(base),joint:metrics(joint),finish:metrics(finish),report:metrics(wait)}
 }
 const pre=sample()
 global.gc?.()
 const used=process.cpuUsage(cpu)
 console.log(JSON.stringify({result,pre,post:sample(),peak:process.resourceUsage().maxRSS/1024,lag:lag.max/1e6,cpu:(used.user+used.system)/1000}))
}
