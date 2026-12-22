import {readFileSync} from 'node:fs'
import {gzipSync} from 'node:zlib'
import {compactDay} from '../src/managerLedger.mjs'
import {rollup} from '../src/managerHistory.mjs'
const input=readFileSync(process.argv[2]),{data,totals}=JSON.parse(input)
const head=[],zip=x=>gzipSync(JSON.stringify(x)).length
let compressed=0,n=0
for(const t of totals){
 const rows=data.filter(x=>x.date===t.date)
 if(!rows.length)continue
 const {details,...item}=compactDay({date:t.date,center:rows[0].center,source:'sample',observedAt:t.observedAt,rows,totals:t})
 head.push(item);compressed+=zip(details);n+=rows.length
}
console.log('sample',head.length,n,input.length,gzipSync(input).length,compressed,zip(head))
const start='2023-01-01',centers=['가','나','다']
for(const count of [90,365,1461]){
 const items=[]
 for(let i=0;i<count;i++)for(const center of centers)items.push({...head[i%head.length],center,date:new Date(Date.parse(start)+86400000*i).toISOString().slice(0,10)})
 const end=items.at(-1).date
 const times=[];let answer
 for(let i=0;i<20;i++){
 const t=performance.now()
 answer=rollup(items,{start,end,centers})
 times.push(performance.now()-t)
 }
 times.sort((a,b)=>a-b)
 console.log('model',count,zip(items),zip(answer),times[10].toFixed(2),times[18].toFixed(2),process.resourceUsage().maxRSS/1024)
}
