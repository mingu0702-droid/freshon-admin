import {sealedFiles} from '../src/managerLocalGit.mjs'
import {readFileSync,writeFileSync} from 'node:fs'
import {gzipSync} from 'node:zlib'
import {performance} from 'node:perf_hooks'
const [dir,ids,out]=process.argv.slice(2)
const view=Buffer.from(readFileSync(0,'utf8').trim(),'base64')
const db=sealedFiles(dir,view),ptr=JSON.parse(readFileSync(ids)),cache=new Map()
let reads=0,fail=false
function read(k){
 const path=ptr[k]
 if(!cache.has(path)){
 if(fail)throw Error('STORE')
 reads++
 const {rows}=db.read(path)
 const bytes=gzipSync(JSON.stringify(rows.filter(r=>!r.label.startsWith('d'))))
 cache.set(path,bytes)
 }
 return cache.get(path)
}
const reserve=Buffer.alloc(Math.max(0,Math.floor(420*1048576-process.memoryUsage().rss)),1)
const result=[]
for(const n of [1,5,10,20]){
 cache.clear()
 for(const phase of ['cold','warm']){
 const start=performance.now(),calls=reads,cpu=process.cpuUsage(),base=process.memoryUsage().rss
 const batches=await Promise.all(Array.from({length:n},async()=>{
 await new Promise(r=>setImmediate(r))
 return Object.keys(ptr).map(k=>read(k).length)
 }))
 const t=process.cpuUsage(cpu)
 result.push({n,phase,ms:performance.now()-start,requests:reads-calls,rss:base/1048576,peak:process.resourceUsage().maxRSS/1024,cpu:(t.user+t.system)/1000,bytes:batches.flat().reduce((s,x)=>s+x,0),each:batches[0]})
 }
}
fail=true
const saved=read('week');ptr.week='invalid'
try{read('week');throw Error('NO_PROTECTION')}catch(e){if(e.message!=='STORE'||!saved.length)throw e}
console.log(reserve[0],result.map(x=>[x.n,x.phase,x.ms.toFixed(1),x.requests,x.peak.toFixed(1),x.bytes]))
writeFileSync(out,JSON.stringify(result,null,2))
