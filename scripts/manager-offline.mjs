import fs from 'node:fs'
import {join,relative,resolve} from 'node:path'
import {createRequire} from 'node:module'
import {gzipSync} from 'node:zlib'
import {digest} from '../src/salesPacket.mjs'
import X from 'xlsx'
const [input,book,dir]=process.argv.slice(2)
if(![input,book,dir].every(f=>relative(process.cwd(),resolve(f)).startsWith('..')))throw Error('PRIVATE_ONLY')
const read=f=>fs.readFileSync(new URL(f,import.meta.url),'utf8')
const d=JSON.parse(fs.readFileSync(input))
if(!d.data.every(r=>/^점포 \d+$/.test(r.code)))throw Error('ANON_ONLY')
const raw=X.readFile(book),source=X.utils.sheet_to_json(raw.Sheets[raw.SheetNames[0]],{header:1,defval:''})
const latest=source.slice(2,5).map(r=>[r[1],r[5],r[8],r[9],r[10],r[12],r[13]])
if(!latest.every(([k,v,a,b,c])=>v===a+b+c))throw Error('TOTAL')
const extra=join(dir,'prior.json')
const prev=fs.existsSync(extra)?JSON.parse(fs.readFileSync(extra)):null
const prior=prev?latest.map(([k])=>[k,...prev[k]]):null
if(prior&&!prior.every(([k,v,a,b,c,m,n,...rest])=>!rest.length&&[v,a,b,c,m,n].every(Number.isSafeInteger)&&m>0&&n>0&&v===a+b+c))throw Error('PRIOR')
const fields=['date','code','amount','vehicle','baseVehicle','province','district','town','center','deliveries','brand','channel','type','mode']
const data=d.data.map(r=>Object.fromEntries(fields.filter(k=>r[k]!=null).map(k=>[k,r[k]])))
const pack={data,totals:d.totals}
const geo='../public/opsmap/assets/franchise-boundaries-v1/'
const shapes={all:JSON.parse(read(geo+'national.json'))}
shapes.all.forEach(([name],i)=>{if(fs.existsSync(join(dir,'history.json'))||data.some(r=>r.province===name))shapes[name]=JSON.parse(read(geo+'province-'+(i+1)+'.json'))})
const asOf=source[2][0]
const plus=source.slice(2,5).map(r=>[r[1],r[18],r[19],r[5]])
if(!source.slice(2,5).every(r=>r[0]===asOf&&r[5]===r[6]&&!r[7]&&!r[11]))throw Error('SOURCE')
const points=join(dir,'location-scope.json')
const sample=fs.existsSync(points)?JSON.parse(fs.readFileSync(points)).filter(r=>r[3]).map(([id,y,x,,district])=>[id,y,x,district]):[]
if(!sample.every(([id,y,x,district])=>Number.isInteger(id)&&Number.isFinite(y)&&Number.isFinite(x)&&typeof district==='string'))throw Error('SAMPLE')
const sampleFile=join(dir,'samples.json')
const samples=fs.existsSync(sampleFile)?JSON.parse(fs.readFileSync(sampleFile)):[]
const historyFile=join(dir,'history.json')
const history=fs.existsSync(historyFile)?JSON.parse(fs.readFileSync(historyFile)):null
if(history){
 const daily=date=>['오산','영남','호남'].map(k=>{
  const row=history.summary.find(d=>d.center===k&&d.date===date)
  if(!row)throw Error('MISSING_CENTER')
  return [k,row.amount,row.assigned,row.pending,row.excluded,row.vehicles,row.stops]
 })
 if(history.end!==asOf)throw Error('BASIS')
 latest.splice(0,latest.length,...daily(asOf))
 prior.splice(0,prior.length,...daily(new Date(Date.parse(asOf)-86400000).toISOString().slice(0,10)))
 delete history.pending;delete history.summary
 pack.data=[];pack.totals=[{date:asOf}]
 plus.length=0;sample.length=0;samples.length=0
}
const blob=gzipSync(JSON.stringify({pack,history,shapes,samples,sample,latest,prior,stamp:digest(d),asOf,plus,centerVersion:digest({latest,prior,asOf,plus})})).toString('base64')
const engine=read('../public/opsmap/sales/engine.mjs').split('const fmt=')[0]
const model=read('../src/managerReport.mjs')
const hist=read('../src/managerHistory.mjs')
const lib=[read('../src/managerProjection.mjs'),hist.slice(hist.indexOf('const valid='),hist.indexOf('// Only unsaved')),engine,read('../public/opsmap/sales/productivity.mjs'),model.slice(model.indexOf('const dims='),model.indexOf('export function managerService')),model.slice(model.indexOf('export function proximity'),model.indexOf('export async function approveManager'))].join('\n').replaceAll('export ','')
const inline=read('manager26.js').replace('/*LONG*/',()=>read('manager-long.js')).replace('BLOB_DATA',blob).replace('/*MODEL*/',()=>lib)
const xlsx=fs.readFileSync(createRequire(import.meta.url).resolve('xlsx/dist/xlsx.full.min.js'),'utf8')
const html=read('manager26.html').replace('<title>',`<meta http-equiv="Content-Security-Policy" content="default-src 'none';script-src 'unsafe-inline';style-src 'unsafe-inline';img-src data:;connect-src 'none';base-uri 'none';form-action 'none'"><title>`)
 .replace('<script type="module" src="/view.js"></script>',()=>'<script>'+xlsx.replace(/<\/script/gi,'<\\/script')+'</script><script type="module">'+inline+'</script>')
fs.writeFileSync(join(dir,'관리자_통합시안.html'),html)
