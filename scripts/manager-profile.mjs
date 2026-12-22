import {readFileSync} from 'node:fs'
import {vault,openVault} from '../src/managerVault.mjs'
import {historyWindow} from '../src/managerHistory.mjs'
import {projectedRange} from '../src/managerProjection.mjs'
import {period} from '../public/opsmap/sales/engine.mjs'
const store=vault(process.argv[2],Buffer.from(readFileSync(0,'utf8').trim(),'base64'))
const src=openVault(store)
const win=historyWindow({end:src.index.end,kind:'year'},period)
for(const [lo,hi] of [[win.start,win.end],[win.prevStart,win.prevEnd]]){
 const times=[]
 for(let i=0;i<4;i++){
 const t=performance.now()
 let reads=0,ms=0
 const r=await projectedRange(src.index,ref=>{const a=performance.now(),x=src.read(ref);reads++;ms+=performance.now()-a;return x},lo,hi,['오산','영남','호남'])
 times.push([reads,Math.round(ms),Math.round(performance.now()-t)])
 }
 console.log(times)
}
