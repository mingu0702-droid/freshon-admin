import {readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {gunzipSync} from 'node:zlib'
import {vault,openVault} from '../src/managerVault.mjs'
import {briefs} from '../src/managerBrief.mjs'
import {classify} from '../public/opsmap/sales/productivity.mjs'
const [dir,out,old]=process.argv.slice(2)
const store=vault(dir,Buffer.from(readFileSync(0,'utf8').trim(),'base64'))
const src=openVault(store),{files}=store.get('index')
const legacy=JSON.parse(readFileSync(old))
const diff=[],other=new Map()
function totals(rows){
 const count=new Map()
 let sum=0,pending=0
 for(const [,v,n] of rows){sum+=n;if(classify(v)[1]==='pending')pending+=n
 const key=JSON.stringify([v,n]);count.set(key,(count.get(key)||0)+1)}
 return {sum,pending,count}
}
const inputs=await briefs(src,consume=>{
 for(const key of Object.keys(files).filter(k=>k.startsWith('source/'))){
  for(const d of store.get(key,files[key])){
   const rows=JSON.parse(gunzipSync(Buffer.from(d.blob,'base64')))
   for(const [id,v,n] of rows){
    consume(d.date,id,n)
    if(classify(v,d.center)[0]==='기타')other.set(v,(other.get(v)||0)+n)
   }
   if(d.center!=='011'||!legacy.totals.some(x=>x.date===d.date))continue
   const prior=legacy.data.filter(x=>x.date===d.date).map(x=>[null,x.vehicle,x.amount])
   const a=totals(rows),b=totals(prior)
   let matched=0
   for(const [k,num] of a.count)matched+=Math.min(num,b.count.get(k)||0)
   diff.push([d.date,b.sum,a.sum,a.sum-b.sum,b.pending,a.pending,a.pending-b.pending,(a.sum-b.sum)-(a.pending-b.pending),prior.length,rows.length,matched,d.ts])
  }
 }
})
for(const x of inputs)writeFileSync(join(out,x.packet.kind+'.json'),JSON.stringify(x))
const header=['배송일','기존판','조회판','총액차','기존 미배정','조회 미배정','미배정 차','미배정 외 차','기존 행','조회 행','호차·금액 일치 행수','조회 시각 UTC']
writeFileSync(join(out,'오산_24일_차이.csv'),'\ufeff'+[header,...diff].map(r=>r.join(',')).join('\r\n'))
console.log(JSON.stringify([diff.length,...[3,6,7,10].map(k=>diff.reduce((a,x)=>a+x[k],0))]))
console.log(JSON.stringify([...other].map(([v,n])=>[/^(오산직송|오산보류|DS\d+)$/.test(v)?v:'기타',n])))
console.log(inputs.map(x=>[x.packet.kind,Object.keys(x.packet.metrics).length]))
