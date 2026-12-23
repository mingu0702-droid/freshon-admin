import {createMapStartupReader} from '../src/opsmapMapStartup.js'
import {digest} from '../src/salesPacket.mjs'
import {managerGateway} from '../src/managerGateway.mjs'
export async function parallel(src,scope,more,onlyMap=false){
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
 const gateway=managerGateway({head:()=>({version:src.version,naverRevision:src.naverRevision,approval:null}),verify:id=>({sessionId:id,staffId:id,active:true,grants:['sales.summary','sales.all','sales.detail','sales.excel','sales.pdf'],expiresAt:Date.now()+30000}),source:()=>src})
 const map=async()=>{const t=performance.now(),v=await read(true);if(!v?.compressed?.length||v.retained)throw Error('MAP');if(onlyMap!=='gzip'&&onlyMap!=='fresh')await v.identity();return [performance.now()-t,v.compressed.length]}
 if(onlyMap==='fresh')return map
 await map()
 if(onlyMap)return map
 const q=(a,p)=>+a.sort((x,y)=>x-y)[Math.ceil(p*a.length)-1].toFixed(2)
 let reserve
 for(const mode of ['control','annual','naver','control','warm-annual','warm-naver']){
  if(mode==='warm-annual'){
   reserve=Buffer.alloc(Math.max(0,Math.floor(415.52*1048576-process.memoryUsage().rss)),1)
   const chunks=[reserve]
   for(let j=0;j<4&&process.memoryUsage().rss<415*1048576;j++)chunks.push(Buffer.alloc(Math.max(0,Math.floor(415.52*1048576-process.memoryUsage().rss)),1))
   reserve=chunks
   console.log('pressure MiB',process.memoryUsage().rss/1048576)
  }
  const times=[],report=[],bytes=[],cpu=process.cpuUsage()
  for(let i=0;i<20;i++){
   const req=async id=>{
    const t=performance.now()
    const answer=await gateway('p'+id,{version:src.version,query:{kind:mode.endsWith('annual')?'year':'week',end:src.index.end,filters:mode.endsWith('naver')?{channel:'네이버'}:{}}},'gzip')
    if(id<2&&reserve)await gateway('p'+id,{version:src.version,query:{action:id?'excel':'pdf'}},'gzip')
    report.push(performance.now()-t)
    return answer.length
   }
   const [[ms,n]]=await Promise.all([map(),...Array.from({length:mode==='control'?0:5},(_,id)=>req(id))])
   times.push(ms);bytes.push(n)
   await new Promise(resolve=>setImmediate(resolve))
  }
  if(reserve&&reserve.length&&reserve.at(-1).length&&reserve.at(-1)[0]!==1)throw Error('RESERVE')
  const delta=process.cpuUsage(cpu)
  console.log(mode,'map',q(times,.5),q(times,.95),Math.max(...bytes),'report',report.length&&q(report,.5),report.length&&q(report,.95),'cpuMs',Math.round((delta.user+delta.system)/1000),'peakMiB',Math.round(process.resourceUsage().maxRSS/1024))
 }
}
