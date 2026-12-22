// Offline, pseudonymised MIS review copy only. Do not place output in the application.
import fs from 'node:fs'
import {createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'
import {resolve,relative,isAbsolute} from 'node:path'
import {analyze,period} from '../public/opsmap/sales/engine.mjs'
const read=p=>fs.readFileSync(new URL(p,import.meta.url),'utf8')
const root=fileURLToPath(new URL('../',import.meta.url))
const [input,output,review]=process.argv.slice(2)
const check=ok=>{if(!ok)throw Error('PREVIEW_VALIDATION')}
check(input&&output&&[input,output].every(p=>relative(root,resolve(p)).startsWith('..')||isAbsolute(relative(root,resolve(p)))))
const {data,totals}=JSON.parse(fs.readFileSync(input,'utf8'))
const dates=totals.map(x=>x.date)
check(dates.length&&new Set(dates).size===dates.length&&dates.join()===dates.slice().sort().join())
const keys=new Set()
for(const r of data){
 check(Object.keys(r).every(k=>['date','code','amount','vehicle','baseVehicle','province','district','town','center','deliveries','brand','channel','type'].includes(k)))
 check(/^점포 [0-9]{4,8}$/.test(r.code)&&dates.includes(r.date)&&Number.isSafeInteger(r.amount)&&Number.isSafeInteger(r.deliveries))
 check([r.vehicle,r.baseVehicle,r.province,r.district,r.town,r.center,r.brand,r.channel,r.type].every(x=>!x||typeof x==='string'&&x.length<=32&&!/[<>@]|[0-9]{7}/.test(x)))
 const k=JSON.stringify([r.date,r.code,r.vehicle,r.baseVehicle,r.amount,r.deliveries])
 check(!keys.has(k));keys.add(k)
}
for(const t of totals){
 check(Object.keys(t).every(k=>['date','sum','n','m','u','rows','routes','observedAt'].includes(k))&&Number.isFinite(Date.parse(t.observedAt)))
 const list=data.filter(x=>x.date===t.date)
 check(list.length===t.rows&&list.reduce((s,x)=>s+x.amount,0)===t.sum&&list.reduce((s,x)=>s+x.deliveries,0)===t.n)
}
const shapes=JSON.parse(read('../public/opsmap/assets/franchise-boundaries-v1/national.json')).map(([name,,polygons])=>[name,polygons.map(poly=>poly.map(ring=>'M'+ring.map(([x,y])=>[(x-124.45)*53+5,(38.8-y)*72+10].map(z=>z.toFixed(1)).join(',')).join(' ')+'Z').join('')).join('')])
const dynamic=process.argv.includes('--live-review')
const reports=[]
if(review){
 const {packet}=await import('../src/salesPacket.mjs')
 const {display}=await import('../src/salesPublication.mjs')
 const {catalog,history}=JSON.parse(fs.readFileSync(resolve(review,'approved.json'),'utf8'))
 for(const [kind,date] of history){
  const p=packet({data,totals},kind,date,{catalog})
  if(dynamic){
   const folder=resolve(review,'packets')
   check(relative(root,folder).startsWith('..')&&['week','month'].includes(kind)&&/^\d{4}-\d{2}-\d{2}$/.test(date))
   fs.mkdirSync(folder,{recursive:true,mode:0o700})
   const file=resolve(folder,kind+'-'+date+'.json')
   fs.writeFileSync(file+'.next',JSON.stringify(p),{mode:0o600})
   fs.renameSync(file+'.next',file)
  }
  const report=dynamic?{}:display(resolve(review,"analysis"),p)
  reports.push({...report,kind,window:p.window,version:p.version})
 }
}
const html=dynamic?read('sales-preview.html').replace("connect-src 'none';","").replace("default-src 'none';","default-src 'none'; connect-src 'self';"):read('sales-preview.html')
const xlsx=fs.readFileSync(createRequire(import.meta.url).resolve('xlsx/dist/xlsx.full.min.js'),'utf8')
const scripts={PRODUCTIVITY:read('../public/opsmap/sales/productivity.mjs'),FLEET:read('sales-fleet.mjs'),ENGINE:read('../public/opsmap/sales/engine.mjs'),UI:read('sales-view.mjs'),SHAPES:JSON.stringify(shapes),PAYLOAD:JSON.stringify({data,totals,reports,dynamic}).replaceAll('<','\\u003c'),XLSX:xlsx}
fs.writeFileSync(output,html.replace(/\/\*([A-Z]+)\*\//g,(_,name)=>scripts[name]),{flag:'wx'})
for(const kind of ['week','month']){
 const r=analyze(data,{...period(kind,dates.at(-1)),coveredDates:dates})
 console.log(kind,r.current.amount,r.current.stores,r.delta,r.rate,r.composition,r.top,r.groups.province.slice(0,3).map(x=>[x.key,x.amount,x.delta]))
}
