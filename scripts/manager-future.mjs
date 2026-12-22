import {projectDay} from '../src/managerProjection.mjs'
import {classify} from '../src/managerHistoryPage.mjs'
import {salesPeriods} from '../src/managerCollectorTail.mjs'
import {gzipSync} from 'node:zlib'
import assert from 'node:assert/strict'
const years=Number(process.argv[2]),start=performance.now(),cpu=process.cpuUsage()
if(![5,10,15].includes(years))throw Error('YEARS')
const centers=['011','012','013'],days=[],unique=new Set()
let rows=0,total=0
const end=(2022+years)+'-12-31'
for(let i=0;i<years*366;i++){
 const date=new Date(Date.parse('2023-01-01')+86400000*i).toISOString().slice(0,10)
 if(date>end)break
 for(const [j,center] of centers.entries()){
  const n=i%7===0?0:[1830,370,270][j]
  const values=[]
  let amount=0
  for(let k=0;k<n;k++){
   const id=1+(i*107+k+j*2000)%50000,v=5000+(i*317+k*73)%800000
   unique.add(id);amount+=v
   values.push([id,String(101+k%103),v,1,'권역'+k%17,'구'+k%210])
  }
  const a=n?projectDay(date,center,values,amount,classify).items[0]:{b:0,v:0,s:0}
  days.push({date,center,empty:!n,amount,assigned:a.b,vehicles:a.v,stops:a.s,pending:0,excluded:0})
  total+=amount;rows+=n
 }
}
const build=performance.now()-start
const times=[]
let bytes
for(let i=0;i<100;i++){
 const t=performance.now(),r=salesPeriods(days,end,centers)
 assert.equal(r.cumulative.available.amount,total)
 assert(r.cumulative.complete)
 bytes=gzipSync(JSON.stringify(r)).length
 times.push(performance.now()-t)
}
times.sort((a,b)=>a-b)
const used=process.cpuUsage(cpu)
global.gc?.()
console.log(JSON.stringify({years,rows,customers:unique.size,build,ms:[49,94,98,99].map(i=>times[i]),peak:process.resourceUsage().maxRSS/1024,after:process.memoryUsage().rss/1048576,cpuMs:(used.system+used.user)/1000,bytes}))
