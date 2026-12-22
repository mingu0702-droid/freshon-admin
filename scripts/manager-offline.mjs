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
shapes.all.forEach(([name],i)=>{if(data.some(r=>r.province===name))shapes[name]=JSON.parse(read(geo+'province-'+(i+1)+'.json'))})
const blob=gzipSync(JSON.stringify({pack,shapes,latest,prior,stamp:digest(d),marks:JSON.parse(fs.readFileSync(join(dir,'location-scope.json')))})).toString('base64')
const engine=read('../public/opsmap/sales/engine.mjs').split('const fmt=')[0]
const model=read('../src/managerReport.mjs')
const lib=[engine,read('../public/opsmap/sales/productivity.mjs'),model.slice(model.indexOf('const dims='),model.indexOf('export function managerService')),model.slice(model.indexOf('export function proximity'),model.indexOf('export async function approveManager'))].join('\n').replaceAll('export ','')
const ui=read('manager24.js').replace(/async function get[\s\S]*?const input=/,'const input=')
const inline=read('manager-standalone.js').replace('BLOB_DATA',blob).replace('/*MODEL*/',()=>lib).replace('/*UI*/',()=>ui)
const xlsx=fs.readFileSync(createRequire(import.meta.url).resolve('xlsx/dist/xlsx.full.min.js'),'utf8')
const html=read('manager24.html').replace('<title>',`<meta http-equiv="Content-Security-Policy" content="default-src 'none';script-src 'unsafe-inline';style-src 'unsafe-inline';img-src data:;connect-src 'none';base-uri 'none';form-action 'none'"><title>`)
 .replace('<main>',`<nav style="padding:10px 3%;background:white"><button class="on" id="archive">오산 보관판</button><button id="current">3센터 현행판</button><button id="points">점포 위치 연결 검토</button><small class="push">내부 검토 전용 · 외부 전송 금지</small></nav><section id="additional" hidden style="margin:18px 3%"></section><main>`)
 .replace('<script type="module" src="/view.js"></script>',()=>'<script>'+xlsx.replace(/<\/script/gi,'<\\/script')+'</script><script type="module">'+inline+'</script>')
fs.writeFileSync(join(dir,'관리자_통합시안.html'),html)
