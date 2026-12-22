import {readFileSync} from 'node:fs'
import {createMapStartupReader} from '../src/opsmapMapStartup.js'
import {managerService} from '../src/managerReport.mjs'
import {digest} from '../src/salesPacket.mjs'
import {gzipSync} from 'node:zlib'
const mode=process.argv[2],mb=n=>Math.round(n/1048576*10)/10
const sample=()=>[mb(process.memoryUsage().rss),mb(process.memoryUsage().heapUsed)]
const start=sample()
let read,query
const now=()=>performance.now()
async function map(){
 if(!read)return null
 const t=now(),v=await read(true)
 if(!v?.compressed?.length||v.retained)throw Error('MAP_UNAVAILABLE')
 await v.identity()
 return Math.round(now()-t)
}
if(mode!=='report'){
 const [scope,more]=readFileSync(0,'utf8').trim().split(/\s+/).map(x=>JSON.parse(Buffer.from(x,'base64')))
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
const first=await map()
let loaded,version
const load=async()=>{
 if(!loaded){loaded=JSON.parse(readFileSync(process.argv[3]));version=digest(loaded)}
 return {version,sharedSummary:true,load:async()=>loaded}
}
if(mode!=='map')query=managerService({verify:async n=>({staffId:'test'+n,sessionId:'trial'+n,active:true,expiresAt:Date.now()+30000,grants:['sales.summary','sales.detail','sales.all','sales.excel','sales.pdf']}),source:load})
const runs=[]
for(let i=0;i<4;i++){
 const t=now()
 const jobs=Array.from({length:mode==='multi'?10:1},(_,n)=>query?.(n,{kind:process.argv[5]||'month',end:process.argv[4],action:mode==='export'?(i%2?'pdf':'excel'):'summary'}))
 const [ms,...raw]=await Promise.all([map(),...jobs])
 runs.push([ms,Math.round(now()-t),raw[0]?gzipSync(raw[0]).length:0])
}
const after=sample()
global.gc()
console.log(JSON.stringify({mode,first,start,runs,after,recovered:sample(),peak:Math.round(process.resourceUsage().maxRSS/1024)}))
