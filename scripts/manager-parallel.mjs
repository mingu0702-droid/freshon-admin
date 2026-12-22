import {createMapStartupReader} from '../src/opsmapMapStartup.js'
import {digest} from '../src/salesPacket.mjs'
import {managerGateway} from '../src/managerGateway.mjs'
export async function parallel(src,scope,more){
 let read
 const v=digest(scope),rows=scope.rows
 const snap={sourceGeneration:v,rows:more.pts}
 const national={ref:{count:rows.length,version:v,checkedAt:more.checked},rows}
 const report={ok:true,complete:true,verifiedScopes:270,version:v,rows:rows.map(r=>[r.customerCode])}
 const basis='FIXED_DISPATCH_PRIMARY'
 const {fixedTupleData}=await import('../src/fixedVehicleStore.js')
 const data=more.f.map(t=>({customerCode:t[0],...fixedTupleData(t),baseVehicleVersion:v,baseVehicleCheckedAt:more.checked,baseVehicleSource:basis}))
 const fixed={ok:true,transferVersion:v,meta:{version:v,basis,checkedAt:more.checked,stale:false,total:data.length},data}
 read=createMapStartupReader({readRegistry:()=>national,readOperating:()=>report,readSnapshot:()=>snap,snapshotMeta:()=>({version:v}),projectSnapshot:s=>s.rows,readFixed:t=>t===v?{...fixed,notModified:true}:fixed})
 const gateway=managerGateway({verify:id=>({sessionId:id,staffId:id,active:true,grants:['sales.summary','sales.all'],expiresAt:Date.now()+30000}),source:()=>src})
 const map=async()=>{const t=performance.now(),v=await read(true);if(!v?.compressed?.length||v.retained)throw Error('MAP');await v.identity();return [performance.now()-t,v.compressed.length]}
 await map()
 const q=(a,p)=>+a.sort((x,y)=>x-y)[Math.ceil(p*a.length)-1].toFixed(2)
 for(const mode of ['control','annual','naver','control']){
  const times=[],report=[],bytes=[],cpu=process.cpuUsage()
  for(let i=0;i<20;i++){
   const req=async id=>{
    const t=performance.now()
    const answer=await gateway('p'+id,{version:src.version,query:{kind:mode==='annual'?'year':'week',end:src.index.end,filters:mode==='naver'?{channel:'네이버'}:{}}},'gzip')
    report.push(performance.now()-t)
    return answer.length
   }
   const [[ms,n]]=await Promise.all([map(),...Array.from({length:mode==='control'?0:5},(_,id)=>req(id))])
   times.push(ms);bytes.push(n)
   await new Promise(resolve=>setImmediate(resolve))
  }
  const delta=process.cpuUsage(cpu)
  console.log(mode,'map',q(times,.5),q(times,.95),Math.max(...bytes),'report',report.length&&q(report,.5),report.length&&q(report,.95),'cpuMs',Math.round((delta.user+delta.system)/1000),'peakMiB',Math.round(process.resourceUsage().maxRSS/1024))
 }
}
