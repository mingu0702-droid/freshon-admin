import {openProjection} from '../src/managerProjectedSource.mjs'
import {projectedRange} from '../src/managerProjection.mjs'
import {classify} from '../src/managerHistoryPage.mjs'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {gunzipSync,gzipSync} from 'node:zlib'
import {DatabaseSync} from 'node:sqlite'
const [mode,dir,legacyFile]=process.argv.slice(2)
const mb=n=>+(n/1048576).toFixed(1)
const sample=()=>[mb(process.memoryUsage().rss),mb(process.memoryUsage().heapUsed)]
const initial=sample()
const head=JSON.parse(readFileSync(join(dir,'history.json')))
const {end}=head
const centers=['오산','영남','호남']
let db,source,legacy
if(mode==='A'){
 db=new DatabaseSync(join(process.env.LOCALAPPDATA,'OpsmapSalesReview27','history.sqlite'),{readOnly:true})
 legacy=JSON.parse(readFileSync(legacyFile))
}else{
 source=openProjection(join(dir,'장기검산.mis'),head.index)
 if(mode==='C')source.index.prepared=null
}
function direct(){
 const a={amount:0,assigned:0,pending:0,excluded:0,vehicles:0,stops:0}
 const area=new Map(),ids=new Set(),sources=new Set()
 let bytes=0
 function add(rows,namespace){
  const routes=new Map()
  for(const [id,v,n,,p] of rows){
   sources.add(namespace);ids.add(id)
   area.set(p,(area.get(p)||0)+n);a.amount+=n
   const [,state]=classify(v)
   if(state==='assigned'){
    a.assigned+=n
    if(!routes.has(v))routes.set(v,new Set())
    routes.get(v).add(id)
   }else if(state==='pending')a.pending+=n
   else a.excluded+=n
  }
  a.vehicles+=routes.size
  for(const set of routes.values())a.stops+=set.size
 }
 for(const {date,center,rows} of head.summary){
  if(!rows)continue
  const b=db.prepare('SELECT blob FROM d WHERE date=? AND center=?').get(date,['011','012','013'][centers.indexOf(center)])?.blob
  if(b){bytes+=b.length;add(JSON.parse(gunzipSync(b)),'history')}
  else{
   if(center!=='오산')throw Error('MISSING')
   const list=legacy.data.filter(x=>x.date===date).map(x=>[x.code,x.vehicle||'미배정',x.amount,x.deliveries,x.province||'미분류'])
   bytes+=gzipSync(JSON.stringify(list)).length
   add(list,'legacy')
  }
 }
 a.stores=sources.size>1?null:ids.size
 return {a,area:[...area].map(([key,amount])=>({key,amount})),bytes}
}
const count=mode==='A'?3:20
const times=[],cpu=[],sizes=[]
let size
for(let i=0;i<count;i++){
 const t=performance.now(),start=process.cpuUsage(),prior=source?.stats.bytes||0
 const result=mode==='A'?direct():await projectedRange(source.index,source.read,'2023-01-01',end,centers)
 times.push(performance.now()-t)
 const used=process.cpuUsage(start)
 cpu.push((used.user+used.system)/1000)
 sizes.push(result.bytes||source.stats.bytes-prior)
 const {a,area}=result
 for(const k of ['amount','assigned','pending','excluded','vehicles','stops'])if(head.summary.reduce((s,x)=>s+x[k],0)!==a[k])throw Error('SUM')
 if(area.reduce((s,x)=>s+x.amount,0)!==a.amount)throw Error('REGIONS')
 size=gzipSync(JSON.stringify({area:area.map(({key,amount})=>[key,amount]).sort(),a:[a.amount,a.assigned,a.stops,a.vehicles,a.stores]})).length
}
const after=sample()
global.gc?.()
const stats=list=>[.5,.95,1].map(p=>+list.sort((x,y)=>x-y)[Math.ceil(p*count)-1].toFixed(2))
console.log(JSON.stringify({mode,count,ms:stats(times),cpu:stats(cpu),bytes:sizes[0],size,initial,after,gc:sample(),peak:Math.round(process.resourceUsage().maxRSS/1024)}))
source?.close();db?.close()
