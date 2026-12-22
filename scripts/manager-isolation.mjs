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
import {openProjection,projectedSource} from '../src/managerProjectedSource.mjs'
import {join} from 'node:path'
import {monitorEventLoopDelay} from 'node:perf_hooks'
const dir=process.argv[3]
const quant=(a,p)=>a.slice().sort((a,b)=>a-b)[Math.ceil(a.length*p)-1]
const metrics=a=>[.5,.95,1].map(p=>Math.round(quant(a,p)*100)/100)
const lag=monitorEventLoopDelay({resolution:10});lag.enable()
const cpu=process.cpuUsage(),time=now()
const first=await map()
const v=await read(true)
const cold={first,size:v.compressed.length,hash:digest(v.compressed).slice(0,16),rss:sample()}
const open=()=>{
 const ref=JSON.parse(readFileSync(join(dir,'history.json'))).index
 const data=openProjection(join(dir,'장기검산.mis'),ref)
 return {source:projectedSource(data),data}
}
const setup=mode==='map'?null:open()
const factory=()=>managerService({verify:async n=>({staffId:'test'+n,sessionId:'trial'+n,active:true,expiresAt:Date.now()+30000,grants:['sales.summary','sales.detail','sales.all','sales.excel','sales.pdf']}),source:()=>setup.source})
const results={}
for(const [label,kind,count] of [['base','cumulative',1],['year','year',1],['month','month',1],['multi','cumulative',20],['pair','cumulative',2]]){
 const maps=[],reports=[],size=[],traffic=[]
 for(let i=0;i<10;i++){
  const query=factory()
  const t=now()
  const jobs=setup?Array.from({length:count},(_,n)=>query(n,{kind,end:'2026-12-22',action:label==='pair'?(n?'pdf':'excel'):'summary'})):[]
  const [ms,...raw]=await Promise.all([map(),...jobs])
  maps.push(ms);reports.push(now()-t)
  if(raw.length){size.push(Buffer.byteLength(raw[0]));traffic.push(gzipSync(raw[0]).length)}
 }
 results[label]={map:metrics(maps),all:metrics(reports),size:size[0],gz:traffic[0]}
}
const after=sample()
setup?.data.close()
global.gc?.()
lag.disable()
const used=process.cpuUsage(cpu)
console.log(JSON.stringify({mode,cold,results,after,recovered:sample(),cpuMs:Math.round((used.user+used.system)/1000),wall:Math.round(now()-time),lag:lag.max/1e6,peak:Math.round(process.resourceUsage().maxRSS/1024)}))
