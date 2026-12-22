import {readFileSync} from 'node:fs'
import {createMapStartupReader} from '../src/opsmapMapStartup.js'
import {managerService} from '../src/managerReport.mjs'
import {digest} from '../src/salesPacket.mjs'
import {gzipSync,gunzipSync} from 'node:zlib'
const mode=process.argv[2],mb=n=>Math.round(n/1048576*10)/10
const sample=()=>[mb(process.memoryUsage().rss),mb(process.memoryUsage().heapUsed)]
const start=sample()
let read,query,key
const now=()=>performance.now()
async function map(){
 if(!read)return null
 const t=now(),v=await read(true)
 if(!v?.compressed?.length||v.retained)throw Error('MAP_UNAVAILABLE')
 await v.identity()
 return now()-t
}
if(mode!=='report'){
 const [k,...inputs]=readFileSync(0,'utf8').trim().split(/\s+/);key=Buffer.from(k,'base64');const [scope,more]=inputs.map(x=>JSON.parse(Buffer.from(x,'base64')))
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
const metrics=a=>[.5,.95,.99,1].map(p=>Math.round(quant(a,p)*100)/100)
const lag=monitorEventLoopDelay({resolution:10});lag.enable()
const cpu=process.cpuUsage(),time=now()
const first=await map()
const v=await read(true)
const cold={first,size:v.compressed.length,hash:digest(v.compressed).slice(0,16),rss:sample()}
import {managerGateway} from '../src/managerGateway.mjs'
import {vault,openVault} from '../src/managerVault.mjs'
const src=mode==='map'?null:openVault(vault(dir,key))
const gateway=managerGateway({verify:async n=>({staffId:'test'+n,sessionId:'trial'+n,active:true,expiresAt:Date.now()+30000,grants:['sales.summary','sales.detail','sales.all','sales.excel','sales.pdf']}),source:()=>src})
const results={}
for(const [kind,count] of [['cumulative',1],['year',1],['month',1],['cumulative',3],['cumulative',5],['cumulative',10],['cumulative',20],['excel',2]]){
 const maps=[],times=[]
 let size=0,gz=0
 for(let i=0;i<(kind==="excel"?10:100);i++){
  const t=now()
  const tasks=src?Array.from({length:count},async(_,n)=>{
   const raw=await gateway(n,{version:src.version,query:{kind:kind==='excel'?'cumulative':kind,end:src.index.end}},"gzip")

   size=Buffer.byteLength(raw)
   if(kind==='excel'&&!n){
    const XLSX=(await import('xlsx')).default
    const wb=XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb,XLSX.utils.json_to_sheet(JSON.parse(gunzipSync(raw)).summary.map(({date,center,amount,assigned,stops,vehicles})=>({date,center,amount,assigned,stops,vehicles}))),"summary")
    XLSX.write(wb,{type:'buffer',bookType:'xlsx'})
   }
   return raw
  }):[]
  const [m,raw]=await Promise.all([map(),...tasks])
  maps.push(m);times.push(now()-t)
  if(!i&&raw)gz=raw.length
 }
 results[kind+count]={map:metrics(maps),all:metrics(times),size,gz}
}
const after=sample()
src?.clear()
global.gc?.()
lag.disable()
const used=process.cpuUsage(cpu)
console.log(JSON.stringify({mode,cold,results,after,recovered:sample(),cpuMs:Math.round((used.user+used.system)/1000),wall:Math.round(now()-time),lag:lag.max/1e6,peak:Math.round(process.resourceUsage().maxRSS/1024)}))
