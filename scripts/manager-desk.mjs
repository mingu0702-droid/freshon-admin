// Local isolated review, no listener or network. The launcher's Windows account opens its own protected files.
import {gunzipSync} from 'node:zlib'
import {naverReader,compactNaver} from '../src/managerNaver.mjs'
import fs from 'node:fs'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
import {chromium} from 'playwright'
import {managerGateway} from '../src/managerGateway.mjs'
import {openVault,vault} from '../src/managerVault.mjs'
import {cohorts,prepareCounts,countReader} from '../src/managerCohort.mjs'
import {localGit,sealedFiles} from '../src/managerLocalGit.mjs'
import {releaseStore} from '../src/managerRelease.mjs'

const [dir,lab,out,mode]=process.argv.slice(2)
const test=mode==='verify'||mode==='preview'
const [key,view,s,m]=fs.readFileSync(0,'utf8').trim().split(/\s+/).map(x=>Buffer.from(x,'base64'))
const store=vault(dir,key),base=openVault(store),git=localGit(join(lab,'journal.git'))
const latest=async()=>releaseStore(git,view).retrieve(base,git.inspect().sha)
const restored=await latest()
const src=mode==='preview'?base:restored
const channels=JSON.parse(fs.readFileSync(join(out,'channels-v2.json')))
if(channels.version===base.version&&channels.end===src.index.end)src.channels=channels
function positions(){
 const {files}=store.get('index'),{meta,aliases}=store.get('identity',files.identity)
 const ids=new Map(aliases.map(x=>[x.h,x.id]))
 const addresses=new Map(JSON.parse(s).rows.map(x=>[x.customerCode,x.addressHash]))
 const result=new Map()
 for(const x of JSON.parse(m).pts){
  if(!x.addressHash||addresses.get(x.customerCode)!==x.addressHash||x.coordinateStatus!=='CONFIRMED'||!(x.lat>32&&x.lat<39&&x.lng>124&&x.lng<132))continue
  const id=ids.get(createHash('sha256').update(meta.salt+x.customerCode.trim().toUpperCase()).digest('hex'))
  if(id)result.set(id,[+x.lng,+x.lat])
 }
 return result
}
const points=positions()
const evidence=JSON.parse(fs.readFileSync(join(out,'naver-evidence.json')))
if(mode!=='preview'&&evidence.version===base.version&&evidence.days.every(d=>src.index.summary.find(x=>x.date===d.date&&x.center===d.center)?.amount===d.total)){
 function openNaver(){
 const dayMap=new Map(evidence.days.map(x=>[x.date+x.center,x]))
 const overlays=sealedFiles(join(lab,'naver'),view)
 if(fs.existsSync(join(lab,'naver','ready.json'))){
  const manifest=JSON.parse(fs.readFileSync(join(lab,'naver','ready.json')))
  const {files:refs}=store.get('index')
  const cache=new Map()
  const views=sealedFiles(join(lab,'naver-view'),view)
  for(const item of src.index.summary)if(item.date>='2026-09-01'&&item.empty&&item.amount===0)dayMap.set(item.date+item.center,{...item,stores:0,total:0,rows:[],version:src.version})
  for(const ref of manifest.refs){
   const d=overlays.read(ref)
   if(d.binding!==src.version||src.index.summary.find(x=>x.date===d.date&&x.center===d.center)?.amount!==d.total)continue
   const prev=dayMap.get(d.date+d.center)
   if(prev&&(prev.amount!==d.amount||prev.stores!==d.stores))throw Error('NAVER_REVISION')
   const id='regional2-'+ref
   if(views.has(id)){
    const item=views.read(id)
    if(item.version!==d.version||item.binding!==src.version||item.amount!==d.amount||item.total!==d.total)throw Error('NAVER_VIEW')
    item.vehicles=new Map(item.vehicles)
    dayMap.set(d.date+d.center,item)
    continue
   }
   const name='source/'+d.date.slice(0,7)+'/01'+(['오산','영남','호남'].indexOf(d.center)+1)
   if(!cache.has(name)){
    if(cache.size>=3)cache.delete(cache.keys().next().value)
    cache.set(name,store.get(name,refs[name]))
   }
   const raw=cache.get(name).find(x=>x.date===d.date)
   if(createHash('sha256').update(raw.blob).digest('hex')!==d.sourceHash)throw Error('SOURCE')
   const hits=new Set(d.hitIndexes)
   const rows=JSON.parse(gunzipSync(Buffer.from(raw.blob,'base64'))).map((x,j)=>[...x.slice(0,6),hits.has(j)?'네이버':'미분류'])
   if(createHash('sha256').update(JSON.stringify(rows)).digest('hex')!==d.version)throw Error('BINDING')
   const item=compactNaver({...d,rows})
   views.put(id,{...item,vehicles:[...item.vehicles],areas:item.areas.map(([p,k,n,a])=>[p,k,n,[...a]])})
   dayMap.set(d.date+d.center,item)
  }
 }
 return dayMap
 }
 let dayMap,reader
 const manifestFile=join(lab,'naver','ready.json')
 if(fs.existsSync(manifestFile))src.naverRevision=createHash('sha256').update(fs.readFileSync(manifestFile)).digest('hex')
 const summaries=sealedFiles(join(lab,'naver-summaries'),view)
 const summaryId=q=>'summary4-'+createHash('sha256').update(JSON.stringify([src.version,src.naverRevision,q.kind,q.win.start,q.win.end,q.win.prevStart,q.win.prevEnd,q.win.noComparison||false,q.keys])).digest('hex')
 src.naver=q=>{
  if(!q.path?.length&&q.kind&&summaries.has(summaryId(q)))return summaries.read(summaryId(q))
  if(!reader){
   dayMap=openNaver()
   reader=naverReader([...dayMap.values()],id=>points.get(id))
  }
  return reader(q)
 }
 if(mode?.startsWith('naver-'))src.naver({win:{start:src.index.end,end:src.index.end,noComparison:true}})
 if(mode==='naver-prepare'){
  const {period}=await import('../public/opsmap/sales/engine.mjs')
  const {historyWindow}=await import('../src/managerHistory.mjs')
  for(const kind of ['day','week','month','year','cumulative']){
   const win=historyWindow({kind,end:src.index.end},period)
   const names=['오산','영남','호남']
   for(const keys of [names,...names.map(n=>[n])]){
    const q={kind,win,keys,path:[]},result=reader(q)
    if(result.current.missing||!result.current.full)continue
    const normalized=JSON.parse(JSON.stringify(result))
    summaries.put(summaryId(q),normalized)
    if(JSON.stringify(summaries.read(summaryId(q)))!==JSON.stringify(normalized))throw Error('CHECK')
   }
   console.log('prepared',kind)
  }
  process.exit(0)
 }
 if(mode==='naver-audit'){
  const {exportNaver}=await import('./manager-naver-audit.mjs')
  exportNaver(src,[...dayMap.values()],out)
  process.exit(0)
 }
 if(mode==='naver-check'){
  const {naverPacket}=await import('../src/managerNaverInput.mjs')
  const win={start:'2026-09-01',end:src.index.end,noComparison:true}
  const t=src.naver({win}),days=[...dayMap.values()]
  const {files:refs}=store.get('index'),{meta,aliases}=store.get('identity',refs.identity)
  const ids=new Map(aliases.map(x=>[x.h,x.id]))
  const registered=new Set(JSON.parse(s).rows.map(x=>ids.get(createHash('sha256').update(meta.salt+x.customerCode.trim().toUpperCase()).digest('hex'))))
  const navIds=new Set(days.flatMap(d=>d.rows?.map(x=>x[0])||[]))
  console.log('location',points.size,registered.size,navIds.size,[...navIds].filter(x=>registered.has(x)).length,[...navIds].filter(x=>points.has(x)).length)
  console.log('days',t.current.observations,'missing',t.current.missing,'first',JSON.stringify(t.series.first))
  console.log('summary',JSON.stringify(t.current.a))
  console.log('controls',JSON.stringify(days.filter(x=>x.date===win.end).map(x=>[x.center,x.stores,x.amount])))
  console.log('missing',src.index.summary.filter(d=>d.date>=win.start&&!dayMap.has(d.date+d.center)).slice(0,8).map(x=>[x.date,x.center]))
  process.exit(0)
 }
}
const sample=mode==='parallel'?[JSON.parse(s),JSON.parse(m)]:null
s.fill(0);m.fill(0)
if(mode==='naver-input'){
 const {naverPacket}=await import('../src/managerNaverInput.mjs')
 const entries=[]
 for(const kind of ['day','week','month','year','cumulative']){
  const packet=naverPacket(src.naver,src.index.end,kind,src.version)
  const file=join(out,'long-v5-naver-'+kind+'-'+packet.inputDigest.slice(0,12)+'.json')
  if(!fs.existsSync(file))fs.writeFileSync(file,JSON.stringify(packet),{flag:'wx'})
  const content=fs.readFileSync(file)
  if(content.toString()!==JSON.stringify(packet)||/customerCode|addressHash|S[0-9]{6}|010-\d|password|Bearer|cookie|token/i.test(content.toString()))throw Error('INPUT_PRIVATE')
  entries.push({kind,ready:packet.ready,window:packet.win,input:file.split(/[\\/]/).pop(),inputDigest:packet.inputDigest,sourceDigest:packet.sourceDigest,sha256:createHash('sha256').update(content).digest('hex'),bytes:content.length,inbox:'long-v5-naver/inbox/'+kind+'/'+packet.inputDigest+'.json'})
  console.log(kind,packet.ready,packet.series.length,Object.keys(packet.metrics).length,packet.metrics.naver_0_now_amount?.value)
 }
 const manifest=JSON.stringify({schema:'long-v5-naver',scope:'PRIVATE_REVIEW_ONLY',version:src.version,ready:entries.every(e=>e.ready),entries},null,2)
 const filename=join(out,'manifest-v5-'+createHash('sha256').update(manifest).digest('hex').slice(0,12)+'.json')
 if(!fs.existsSync(filename))fs.writeFileSync(filename,manifest,{flag:'wx'})
 process.exit(0)
}
const files=sealedFiles(join(lab,'data'),key)
const counts=sealedFiles(join(lab,'counts'),view)
if(mode==='prepare'){
 console.log('prepared',await prepareCounts(src,files,counts,()=>{if(process.memoryUsage().rss>320*1048576)throw Error('DEFERRED')}))
 process.exit(0)
}
if(mode!=='preview')src.cohorts=countReader(src,counts,cohorts(files,id=>points.get(id)))
if(sample){
 const {parallel}=await import('./manager-parallel.mjs')
 await parallel(src,...sample)
 process.exit(0)
}
if(mode==='stress'){
 const {performance}=await import('node:perf_hooks')
 const gateway=managerGateway({verify:id=>({sessionId:id,staffId:id,active:true,grants:['sales.summary','sales.all'],expiresAt:Date.now()+30000}),source:()=>src})
 for(const n of [1,5,10,20]){
  const times=[]
  const jobs=Array.from({length:n},async(_,i)=>{
   const start=performance.now()
   const result=await gateway('admin'+i,{version:src.version,query:{kind:['day','week','month','year','cumulative'][i%5],end:src.index.end}},'gzip')
   times.push(Math.round(performance.now()-start))
   return result.length
  })
  const values=await Promise.allSettled(jobs)
  times.sort((a,b)=>a-b)
  console.log(n,'errors',values.filter(x=>x.status!=='fulfilled').length,'ms',times[Math.ceil(n*.5)-1],times[Math.ceil(n*.95)-1],times.at(-1),'peak',Math.round(process.resourceUsage().maxRSS/1024))
 }
 process.exit(0)
}
let preview
if(mode==='preview'){
 const {technicalPreview}=await import('./manager-preview.mjs')
 const [repo,pin,log]=process.argv.slice(6)
 const receipt=JSON.parse(fs.readFileSync(log,'utf8').trim().split('\n').at(-1))
 preview=await technicalPreview(repo,pin,receipt,base,src)
}
const windows=new Set()
const gateway=managerGateway({verify:p=>windows.has(p)&&!p.isClosed()?{staffId:'isolated-review',sessionId:'desk',active:true,expiresAt:Date.now()+30000,grants:['sales.summary','sales.detail','sales.all','sales.excel','sales.pdf']}:null,source:()=>src,head:()=>({version:src.version,approval:null})})
const b=await chromium.launch({channel:'chrome',headless:test,args:test?[]:['--start-maximized']})
const ctx=await b.newContext({viewport:test?{width:1536,height:970}:null,serviceWorkers:'block',acceptDownloads:true})
await ctx.route('**/*',async r=>{
 const req=r.request(),u=req.url(),p=req.frame().page()
 if(!windows.has(p)||!['https://review.invalid/manager-report','https://review.invalid/manager-data'].includes(u))return r.abort()
 try{
  const body=req.postDataJSON()
  const val=await gateway(p,body,'gzip')
  const headers={'cache-control':'private,no-store'}
  if(preview&&body?.query.kind==='day'&&!body.query.path?.length&&!body.query.start&&!body.query.comparison&&!body.query.filters?.channel&&!body.query.filters?.center&&body.query.end===preview.packet.window.end){
   const result=JSON.parse((await import('node:zlib')).gunzipSync(val))
   if(result.current?.a.amount!==preview.packet.metrics.now_amount||result.before?.a.amount!==preview.packet.metrics.prev_amount)throw Error('BINDING')
   return r.fulfill({headers,json:{...result,preview:preview.sections}})
  }
  if(Buffer.isBuffer(val))return r.fulfill({headers,contentType:'application/json',body:(await import('node:zlib')).gunzipSync(val)})
  return r.fulfill(body?{headers,json:val}:{headers,contentType:'text/html; charset=utf-8',body:val})
 }catch(e){
  if(test)console.log('failed',String(e.message).replace(/[^A-Z_]/g,'').slice(0,25),e.stack?.split('\n')[1]?.split('/').at(-1))
  return r.fulfill({status:e.message==='BUSY'?429:403,json:{error:'UNAVAILABLE'}})
 }
})
const p=await ctx.newPage()
windows.add(p)
if(test){
 p.on('pageerror',e=>console.log(e.name,e.message.slice(0,95)))
 await p.addInitScript(()=>window.print=()=>document.body.dataset.print='ready')
}else{
 p.on('download',async d=>{
  const file=join(out,'Report-'+Date.now()+'.xlsx')
  await d.saveAs(file)
  await p.evaluate(f=>alert('Excel 저장 완료\n'+f),file)
 })
 p.on('close',()=>b.close())
}
try{
 await p.goto('https://review.invalid/manager-report')
 await p.waitForSelector('#result:not([hidden]) .big',{timeout:15000})
 if(preview){
  await p.click('[data-k="day"]')
  await p.waitForSelector('#analysis:has-text("관리자 미승인")')
  await p.click('#expand')
  if(await p.locator('#long details').count()!==10)throw Error('SECTIONS')
  await p.locator('#analysis').screenshot({path:join(out,'review-ai.png')})
  const [dl]=await Promise.all([p.waitForEvent('download'),p.click('#excel')])
  await dl.saveAs(join(out,'review-ai.xlsx'))
  await p.click('#full')
  await p.waitForFunction(()=>document.body.dataset.print)
  await p.pdf({path:join(out,'review-ai.pdf'),format:'A4',printBackground:true})
  console.log('REVIEW_ONLY')
 }else if(test)await (await import('./manager-capture.mjs')).capture(p,out)
}catch(e){console.log('REVIEW_FAILED',e.name,test?e.stack?.split('\n').filter(x=>x.includes('manager-')).slice(-2):'');process.exitCode=1;await b.close()}
finally{if(test)await b.close()}
