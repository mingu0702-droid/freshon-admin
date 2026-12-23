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
const coldTest=mode==='cold-test'
const test=coldTest||mode==='meter'||mode==='center-test'||mode==='year-output'||mode==='final-review'||mode==='inspect-test'||mode==='naver-preview'||mode==='verify'||mode==='preview'||mode==='simultaneous'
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
const links=sealedFiles(join(lab,'position33'),view)
if(links.has('verified'))for(const [id,pos] of links.read('verified').pins)points.set(id,pos)
const displayPins=new Map()
if(links.has('display')&&links.has('verified')){
 const d=links.read('display'),v=links.read('verified')
 if(d.registry===v.registry&&d.revision===v.revision)for(const [id,xy] of d.pins)displayPins.set(id,[...xy,'display'])
}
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
   if(mode==='meter')meter().overlay=(meter().overlay||0)+1
   const d=overlays.read(ref)
   if(d.binding!==src.version||src.index.summary.find(x=>x.date===d.date&&x.center===d.center)?.amount!==d.total)continue
   const prev=dayMap.get(d.date+d.center)
   if(prev&&(prev.amount!==d.amount||prev.stores!==d.stores))throw Error('NAVER_REVISION')
   const id='regional2-'+ref
   if(views.has(id)){
    if(mode==='meter')meter().regional=(meter().regional||0)+1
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
 const summaryId=q=>'summary5-'+createHash('sha256').update(JSON.stringify([src.version,src.naverRevision,q.kind,q.win.start,q.win.end,q.win.prevStart,q.win.prevEnd,q.win.noComparison||false,q.keys])).digest('hex')
 src.naver=q=>{
  if(!q.path?.length&&q.kind&&summaries.has(summaryId(q)))return summaries.read(summaryId(q))
  if(!reader){
   dayMap=openNaver()
   reader=naverReader([...dayMap.values()],id=>points.get(id)??displayPins.get(id))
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
 if(mode==='naver-roundtrip'){
  const {prepareNaver,openNaverView}=await import('../src/managerNaverTail.mjs')
  const {naverPacket}=await import('../src/managerNaverInput.mjs')
  const {digest}=await import('../src/salesPacket.mjs')
  const {gzipSync}=await import('node:zlib')
  const {files:refs}=store.get('index')
  const records=new Map(),days={},seed=[]
  for(const d of dayMap.values()){
   if(d.date!==src.index.end||!d.rows.length){seed.push(d);continue}
   const center='01'+(['오산','영남','호남'].indexOf(d.center)+1)
   const name='source/'+d.date.slice(0,7)+'/'+center
   const raw=store.get(name,refs[name]).find(x=>x.date===d.date)
   const hits=new Set(d.hitIndexes)
   const rows=JSON.parse(gunzipSync(Buffer.from(raw.blob,'base64'))).map((x,j)=>[...x.slice(0,6),hits.has(j)?'네이버':'미분류'])
   if(digest(rows)!==d.version)throw Error('SCOPE')
   const obj={date:d.date,center,amount:d.total,rows,version:d.version}
   const id=digest(obj)
   days[d.date+'/'+center]={id,detail:id,version:d.version}
   records.set(id,gzipSync(JSON.stringify(obj)))
  }
  const version=src.version,files=sealedFiles(join(lab,'tail33c'),view)
  const journal={head:()=>({days,version,published:version,review:'ok',staged:'ok'}),read:id=>records.get(id)}
  const ref=await prepareNaver({journal,view:src,files,seed,ready:()=>true})
  const read=openNaverView(ref,files)
  const isolated=localGit(join(lab,'side33.git')),side=releaseStore(isolated,view)
  const rev=await side.publishNaver(ref,files,isolated.inspect().sha)
  const restoredSide=await side.retrieveNaver(version,rev)
  for(const block of Object.values(ref.summaries))if(digest(await restoredSide.get(block))!==digest(files.read(block)))throw Error('RESTORE')
  console.log('side',isolated.stats)
  for(const [kind,id] of Object.entries(ref.packets)){
   const packet=files.read(id),expected=naverPacket(src.naver,src.index.end,kind,version)
   const compare=p=>{
    const data=[]
    for(const item of [...p.series,...p.trends.week,...p.trends.month]){
     for(const [key,ref] of Object.entries(item.evidence))data.push(JSON.stringify([item.center,item.path,item.lo,item.hi,key,p.metrics[ref].value,p.metrics[ref].unit]))
    }
    if(data.length!==Object.keys(p.metrics).length)throw Error('COUNT')
    return digest(data.sort())
   }
   if(compare(packet)!==compare(expected))throw Error('DIFFERENCE')
   console.log(kind,Object.keys(packet.metrics).length,read({win:packet.win}).current.a.amount)
  }
  console.log('changed',records.size,'refs',ref.refs.length,'peak',process.resourceUsage().maxRSS/1024)
  process.exit(0)
 }
 if(mode==='naver-reconcile'){
  const {classify}=await import('../public/opsmap/sales/productivity.mjs')
  const {files}=store.get('index')
  for(const [i,c] of ['오산','영남','호남'].entries()){
   const date=src.index.end,name='source/'+date.slice(0,7)+'/01'+(i+1)
   const raw=store.get(name,files[name]).find(x=>x.date===date)
   const rows=JSON.parse(gunzipSync(Buffer.from(raw.blob,'base64')))
   const active=rows.filter(x=>classify(x[1],c)[1]==='assigned')
   const old=active.filter(x=>/^(?:용|척)?[0-9]+$/.test(x[1]))
   const stats=xs=>[new Set(xs.map(x=>x[1])).size,new Set(xs.map(x=>x[1]+'|'+x[0])).size,xs.reduce((s,x)=>s+x[2],0)]
   console.log(c,stats(old),stats(active),active.filter(x=>!old.includes(x)).map(x=>[classify(x[1],c)[0],x[2]]))
  }
  const prior=links.read('verified'),disp=links.read('display')
  const area=new Map([...prior.areas,...disp.areas]),mismatch=new Set(),all=new Set()
  const fix=s=>s?.replace(/특별자치도|특별자치시|광역시|특별시|도$/g,'').replace('전라북','전북').replace('전라남','전남').replace('경상북','경북').replace('경상남','경남').replace('충청북','충북').replace('충청남','충남')
  for(const d of dayMap.values())for(const [id,,,,p,k] of d.rows){
   all.add(id)
   const [a,b]=area.get(id)??[]
   if(!a||fix(a)!==fix(p)||(!p.includes('세종')&&!k.includes(b)))mismatch.add(id)
  }
  console.log('area',all.size,mismatch.size)
  for(const year of new Set(src.index.summary.map(d=>d.date.slice(0,4)))){
   const records=src.index.summary.filter(d=>d.date.startsWith(year)&&!d.empty)
   const touched=records.filter(d=>d.classes?.some(x=>['신규','폐점','중앙냉동','임시','분할표기'].includes(x[0])))
   const errors=touched.filter(d=>['assigned','vehicles','stops'].some((key,i)=>d.classes.filter(x=>x[1]==='assigned').reduce((s,x)=>s+x[i+2],0)!==d[key]))
   console.log(year,records.length,records.filter(x=>!x.classes).length,touched.length,errors.length)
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
  const selected=JSON.parse(s).rows.map(x=>[ids.get(createHash('sha256').update(meta.salt+x.customerCode.trim().toUpperCase()).digest('hex')),x.customerCode,x.addressHash]).filter(x=>navIds.has(x[0]))
  if(new Set(selected.map(x=>x[0])).size!==selected.length)throw Error('AMBIGUOUS')
  links.put('requested',selected)
  console.log('location' ,points.size,registered.size,navIds.size,[...navIds].filter(x=>registered.has(x)).length,[...navIds].filter(x=>points.has(x)).length)
  console.log('days',t.current.observations,'missing',t.current.missing,'first',JSON.stringify(t.series.first))
  console.log('summary',JSON.stringify(t.current.a))
  console.log('controls',JSON.stringify(days.filter(x=>x.date===win.end).map(x=>[x.center,x.stores,x.amount])))
  console.log('missing',src.index.summary.filter(d=>d.date>=win.start&&!dayMap.has(d.date+d.center)).slice(0,8).map(x=>[x.date,x.center]))
  process.exit(0)
 }
}
const sample=mode==='parallel'||coldTest?[JSON.parse(s),JSON.parse(m)]:null
s.fill(0);m.fill(0)
if(mode==='naver-input'||mode==='naver-v6'){
 const tag=mode==='naver-v6'?'v6':'v5'
 const {naverPacket}=await import('../src/managerNaverInput.mjs')
 const entries=[]
 for(const kind of ['day','week','month','year','cumulative']){
  const packet=naverPacket(src.naver,src.index.end,kind,src.version,'long-'+tag+'-naver')
  const file=join(out,'long-'+tag+'-naver-'+kind+'-'+packet.inputDigest.slice(0,12)+'.json')
  if(!fs.existsSync(file))fs.writeFileSync(file,JSON.stringify(packet),{flag:'wx'})
  const content=fs.readFileSync(file)
  if(content.toString()!==JSON.stringify(packet)||/customerCode|addressHash|S[0-9]{6}|010-\d|password|Bearer|cookie|token/i.test(content.toString()))throw Error('INPUT_PRIVATE')
  entries.push({kind,ready:packet.ready,window:packet.win,input:file.split(/[\\/]/).pop(),inputDigest:packet.inputDigest,sourceDigest:packet.sourceDigest,sha256:createHash('sha256').update(content).digest('hex'),bytes:content.length,inbox:'long-'+tag+'-naver/inbox/'+kind+'/'+packet.inputDigest+'.json'})
  console.log(kind,packet.ready,packet.series.length,Object.keys(packet.metrics).length,packet.metrics.naver_0_now_amount?.value)
 }
 const manifest=JSON.stringify({schema:'long-'+tag+'-naver',scope:'PRIVATE_REVIEW_ONLY',version:src.version,ready:entries.every(e=>e.ready),entries},null,2)
 const filename=join(out,'manifest-'+tag+'-'+createHash('sha256').update(manifest).digest('hex').slice(0,12)+'.json')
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
if(sample&&!coldTest){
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
const reviews=new Map()
const v6=process.argv.includes('--v6')
if(['naver-preview','inspect','inspect-test','final-review'].includes(mode)){
 for(const k of (mode==='naver-preview'?[process.argv[9]]:v6?['day','week','month','year','cumulative']:['week','month','cumulative'])){
 const {execFileSync}=await import('node:child_process')
 const {reviewNaverDraft}=await import('../src/managerNaverInput.mjs')
 const [repo,rev,pin]=process.argv.slice(6),kind=k
 if(!/^[a-f0-9]{40}$/.test(rev))throw Error('REVISION')
 const get=name=>execFileSync('git',['-C',repo,'cat-file','blob',rev+':'+name],{windowsHide:true,stdio:['ignore','pipe','ignore']})
 const sha=b=>createHash('sha256').update(b).digest('hex')
 const raw=get((v6?'long-v6-naver':'long-v5-naver')+'/manifest.json')
 if(sha(raw)!==pin)throw Error('MANIFEST')
 const m=JSON.parse(raw),e=m.entries.find(x=>x.kind===kind)
 const b=get(e.input),p=JSON.parse(b),doc=JSON.parse(get(e.inbox))
 if(p.schema!==(v6?'long-v6-naver':'long-v5-naver')||!m.ready||m.scope!=='PRIVATE_REVIEW_ONLY'||p.version!==src.version||p.kind!==kind||sha(b)!==e.sha256||e.sourceDigest!==p.sourceDigest)throw Error('REVISION')
 reviews.set(kind,{kind,packet:p,sections:reviewNaverDraft(p,doc,e.inputDigest,true)})
 }
}
const navPreview=mode==='naver-preview'?reviews.get(process.argv[9]):null
const {coldSummary}=await import('../src/managerCold.mjs')
const cold=coldSummary(sealedFiles(join(lab,'cold34'),view))
const head=()=>({version:src.version,naverRevision:src.naverRevision,approval:null})
if(mode==='cold-prepare'){
 const run=managerGateway({verify:()=>({sessionId:'isolated',staffId:'isolated',active:true,grants:['sales.all','sales.summary'],expiresAt:Date.now()+30000}),source:()=>src})
 const scoped=managerGateway({verify:center=>({sessionId:'isolated',staffId:'isolated',active:true,centers:[center],grants:['sales.assigned','sales.summary'],expiresAt:Date.now()+30000}),source:()=>src})
 await cold.prepare({...head(),renderAssigned:(center,b)=>scoped(center,b,'gzip'),channels:src.channels,end:src.index.end,head,render:b=>run('isolated',b,'gzip'),ready:()=>true})
 console.log('prepared')
 process.exit(0)
}
const fresh=process.argv[6]==='fresh'
let startup,traffic=0
let map,control=[],mixed=[],reserve=[],startRSS,go
if(coldTest){
 map=await (await import('./manager-parallel.mjs')).parallel(src,...sample,fresh?'fresh':process.argv[6]==='identity'?true:'gzip')
 if(!fresh)for(let i=0;i<12;i++)control.push(await map())
}
const windows=new Set()
let phase='open'
const measurements={}
const meter=()=>measurements[phase]??={responses:0,body:0,reads:0,source:0}
const measured=mode==='meter'?{read:async(...args)=>{meter().reads++;return cold.read(...args)}}:cold
const gateway=managerGateway({cold:measured,verify:p=>windows.has(p)&&!p.isClosed()?{staffId:'isolated-review',sessionId:'desk',active:true,expiresAt:Date.now()+30000,...(mode==='center-test'?{centers:['영남'],grants:['sales.summary','sales.assigned']}:{grants:['sales.summary','sales.detail','sales.all','sales.excel','sales.pdf']})}:null,source:()=>{if(mode==='meter')meter().source++;return src},head:()=>({version:src.version,naverRevision:src.naverRevision,approval:null})})
if(coldTest){
 const {fork}=await import('node:child_process')
 const child=fork(new URL('./manager-cold-browser.mjs',import.meta.url),[],{serialization:'advanced',windowsHide:true,stdio:['ignore','ignore','ignore','ipc']})
 const ids=Array.from({length:5},(_,i)=>({isClosed:()=>false,i}))
 ids.forEach(t=>windows.add(t))
 let loop,started
 child.on('message',async msg=>{
  if(!go){
   if(!fresh)for(let j=0;j<5&&process.memoryUsage().rss<415*1048576;j++)reserve.push(Buffer.alloc(Math.max(0,Math.floor(415.52*1048576-process.memoryUsage().rss)),1))
   startRSS=process.memoryUsage().rss/1048576
   go=performance.now()
   console.log('start',startRSS)
   if(fresh)startup=map()
  }
  if(msg.id){
   let data
   try{data=await gateway(ids[msg.tab],msg.body,'gzip')}catch(e){console.log('blocked',msg.body?.query?.kind,msg.body?.query?.action,e.stack?.split('managerGateway.mjs:')[1]?.split(')')[0],process.memoryUsage().rss/1048576)}
   if(Buffer.isBuffer(data))traffic+=data.length
   if(child.connected)child.send({id:msg.id,data})
  }else if(msg.first)console.log('first',performance.now()-go,process.resourceUsage().maxRSS/1024)
  else if(msg.start){
   started=performance.now()
   loop=(async()=>{for(let j=0;j<12;j++){mixed.push(await map());await new Promise(r=>setImmediate(r))}})()
  }else console.log(msg,performance.now()-started)
 })
 await new Promise(resolve=>child.once('exit',resolve));await loop
 console.log('firstMap',await startup,'reportBytes',traffic)
 console.log('peak',process.resourceUsage().maxRSS/1024,'reserve',reserve.length,'map',JSON.stringify([control,mixed]))
 process.exit(0)
}
const b=await chromium.launch({channel:'chrome',headless:test,args:test?[]:['--start-maximized']})
const ctx=await b.newContext({viewport:test?{width:1536,height:970}:null,serviceWorkers:'block',acceptDownloads:true})
await ctx.route('**/*',async r=>{
 const req=r.request(),u=req.url(),p=req.frame().page()
 if(!windows.has(p)||!['https://review.invalid/manager-report','https://review.invalid/manager-data'].includes(u))return r.abort()
 try{
  const body=req.postDataJSON()
  const initial=mode==='meter'?{...git.stats}:null
  const val=await gateway(p,body,'gzip')
  if(mode==='meter'){
   meter().responses++
   meter().gitReads=(meter().gitReads||0)+git.stats.reads-initial.reads
   meter().gitBytes=(meter().gitBytes||0)+git.stats.readBytes-initial.readBytes
   meter().body+=Buffer.isBuffer(val)?val.length:Buffer.byteLength(typeof val==='string'?val:JSON.stringify(val))
  }
  const headers={'cache-control':'private,no-store'}
  const navPreview=reviews.get(body?.query.kind)
  if(navPreview&&body?.query.end===navPreview.packet.win.end&&body?.query.kind===navPreview.kind&&!body.query.path?.length&&!body.query.start&&!body.query.comparison&&body.query.filters?.channel==='네이버'&&!body.query.filters?.center){
   const result=JSON.parse((await import('node:zlib')).gunzipSync(val))
   const t=navPreview.packet
   if(result.reuse&&!result.current)return r.fulfill({headers,json:result})
   if(result.sourceDigest!==t.sourceDigest||JSON.stringify(result.window)!==JSON.stringify(t.win)||result.current.a.amount!==t.metrics.naver_0_now_amount.value)throw Error('BINDING')
   return r.fulfill({headers,json:{...result,preview:navPreview.sections}})
  }
  if(preview&&body?.query.kind==='day'&&!body.query.path?.length&&!body.query.start&&!body.query.comparison&&!body.query.filters?.channel&&!body.query.filters?.center&&body.query.end===preview.packet.window.end){
   const result=JSON.parse((await import('node:zlib')).gunzipSync(val))
   if(result.current?.a.amount!==preview.packet.metrics.now_amount||result.before?.a.amount!==preview.packet.metrics.prev_amount)throw Error('BINDING')
   return r.fulfill({headers,json:{...result,preview:preview.sections}})
  }
  if(Buffer.isBuffer(val))return r.fulfill({headers,contentType:body?'application/json':'text/html; charset=utf-8',body:(await import('node:zlib')).gunzipSync(val)})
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
 if(mode==='meter'){
  const ready=async()=>p.waitForSelector('#result:not([hidden]) .big')
  for(const kind of ['week','day','week','month','year','cumulative','cumulative','week']){
   phase='to-'+kind+Object.keys(measurements).length
   measurements[phase]={responses:0,body:0,reads:0,source:0}
   await p.click('[data-k="'+kind+'"]');await ready()
  }
  phase='naver'
  await p.selectOption('#channel','네이버');await p.waitForSelector('#period:has-text("네이버")')
  phase='zoom';meter();await p.click('#zoom');await p.click('#zoom')
  phase='province';await p.locator('#regions tbody tr').filter({hasText:'대전'}).first().click()
  await p.waitForSelector('#regions tbody tr:has-text("대덕")')
  phase='detail';await p.locator('#regions tbody tr').filter({hasText:'대덕'}).first().click()
  await p.waitForSelector('#detail tbody tr')
  phase='excel';await Promise.all([p.waitForEvent('download'),p.click('#excel')])
  phase='pdf';await p.click('#pdf');await p.waitForFunction(()=>document.body.dataset.print)
  console.log(JSON.stringify(measurements))
 }else if(mode==='center-test'){
  if(await p.locator('#center option').count()!==1||await p.inputValue('#center')!=='@영남')throw Error('SCOPE')
  for(const channel of ['','네이버']){
   if(channel)await p.selectOption('#channel',channel)
   await p.waitForSelector('#result:not([hidden]) .big')
   if(!(await p.textContent('#period')).includes('영남')||await p.locator('#centers tbody tr').count()!==1)throw Error('CENTER')
  }
  console.log('CENTER_SCOPE_OK')
 }else if(mode==='year-output'){
  await p.click('[data-k="year"]')
  await p.waitForSelector('#result:not([hidden]) .big')
  const folder=join(out,'검토35')
  fs.mkdirSync(folder,{recursive:true})
  const [dl]=await Promise.all([p.waitForEvent('download'),p.click('#excel')])
  await dl.saveAs(join(folder,'year.xlsx'))
  await p.click('#pdf')
  await p.waitForFunction(()=>document.body.dataset.print)
  await p.pdf({path:join(folder,'year.pdf'),format:'A4',printBackground:true})
  const X=(await import('xlsx')).default
  const sheet=X.readFile(join(folder,'year.xlsx')).Sheets['종합']
  const values=X.utils.sheet_to_json(sheet,{header:1}).slice(2,6).map(r=>r[1])
  const screen=await p.locator('#result .big').evaluateAll(nodes=>nodes.map(n=>n.closest('[title]').title))
  const printed=await p.locator('#print table').first().locator('tbody tr td:nth-child(2)').allTextContents()
  const numeric=s=>Number(s.replace(/[,원착]/g,''))
  const checks=values.map((v,i)=>Math.abs(numeric(screen[i])-v)<=(i===1?0.005:0.5)&&Math.abs(numeric(printed[i])-v)<=0.005)
  console.log('KPI',checks)
  if(!checks.every(Boolean))throw Error('OUTPUT')
 }else if(mode==='final-review'){
  p.setDefaultTimeout(9000)
  for(const [width,height] of [[1920,1080],[1366,768]]){
   await p.setViewportSize({width,height})
   const target=join(out,'검토35',width+'x'+height)
   fs.mkdirSync(target,{recursive:true})
   const ready=async()=>{await p.waitForSelector('#result:not([hidden]) .big');await p.evaluate(()=>document.fonts.ready)}
   const pick=async k=>{await p.click('[data-k="'+k+'"]');await ready()}
   const shot=async (name,part)=>{
    await ready()
    await p.evaluate(()=>scrollTo(0,0))
    await p.screenshot({path:join(target,name+'.png')})
    if(part)await p.locator(part).screenshot({path:join(target,name+'-full.png')})
    console.log(width,name)
   }
   await p.reload();await ready()
   await shot('01-week')
   await shot('09-centers','#centers')
   await pick('month');await shot('02-month')
   await pick('year');await shot('03-year')
   await pick('week');await p.selectOption('#channel','네이버')
   await p.waitForSelector('#analysis:has-text("관리자 미승인")')
   await shot('05-naver')
   await p.click('#expand');await p.waitForSelector('#long details')
   await p.evaluate(()=>document.querySelectorAll('#long details').forEach(d=>d.open=true))
   await shot('04-ai','#analysis')
   await p.click('#close')
   await p.click('#zoom');await shot('07-map');await p.click('#zoom')
   await p.locator('#regions tbody tr').filter({hasText:'대전'}).first().click()
   await p.waitForSelector('#regions tbody tr:has-text("대덕")')
   await shot('08-daejeon','#regions')
   await p.locator('#regions tbody tr').filter({hasText:'대덕'}).first().click()
   await p.waitForSelector('#detail tbody tr')
   await shot('08-daedeok','#detailBox')
   await p.click('#home');await ready();await pick('month')
   await p.waitForSelector('#analysis:has-text("관리자 미승인")')
   await p.click('#expand');await p.waitForSelector('#long details')
   await p.evaluate(()=>document.querySelectorAll('#long details').forEach(d=>d.open=true))
   await shot('06-month','#analysis')
  }
 }else if(mode==='inspect-test'){
  await p.selectOption('#channel','네이버')
  for(const k of ['week','month','cumulative','day','year']){
   await p.click('[data-k="'+k+'"]')
   await p.waitForSelector('#result:not([hidden]) .big')
   if((await p.textContent('#analysis')).includes('관리자 미승인')!==reviews.has(k))throw Error('FILTER')
  }
  console.log('REVIEW_SCOPE_OK')
 }else if(navPreview){
  const k=navPreview.kind,prefix=(v6?'naver-v6-ai-':'naver-ai-')+k
  await p.click('[data-k="'+k+'"]')
  await p.waitForSelector('#result:not([hidden]) .big')
  await p.selectOption('#channel','네이버')
  await p.waitForSelector('#analysis:has-text("관리자 미승인")',{timeout:7000})
  await p.click('#expand')
  if(await p.locator('#long details').count()!==10)throw Error('SECTIONS')
  await p.locator('#analysis').screenshot({path:join(out,prefix+'.png')})
  const [dl]=await Promise.all([p.waitForEvent('download'),p.click('#excel')])
  await dl.saveAs(join(out,prefix+'.xlsx'))
  await p.click('#full')
  await p.waitForFunction(()=>document.body.dataset.print)
  await p.pdf({path:join(out,prefix+'.pdf'),format:'A4',printBackground:true})
  console.log(k,'REVIEW_ONLY')
 }else if(mode==='simultaneous'){
  const peers=[p]
  for(let i=0;i<4;i++){
   const tab=await ctx.newPage()
   windows.add(tab);peers.push(tab)
   await tab.goto('https://review.invalid/manager-report')
   await tab.waitForSelector('#result:not([hidden]) .big')
   await tab.addInitScript(()=>window.print=()=>{})
  }
  await Promise.all(peers.map(async(tab,i)=>{
   await tab.evaluate(()=>window.print=()=>document.body.dataset.print='ready')
   if(i%2){await tab.selectOption('#channel','네이버');await tab.waitForSelector('#period:has-text("네이버")')}
  }))
  const t=performance.now()
  const [file,doc]=await Promise.all([
   Promise.all([p.waitForEvent('download'),p.click('#excel')]).then(async([dl])=>fs.statSync(await dl.path()).size),
   (async()=>{await peers[1].click('#pdf');await peers[1].waitForFunction(()=>document.body.dataset.print);return (await peers[1].pdf({format:'A4',printBackground:true})).length})(),
   ...peers.slice(2).map(async(tab,i)=>{await tab.click('[data-k="'+['year','month','cumulative'][i]+'"]');await tab.waitForSelector('#result:not([hidden]) .big')})
  ])
  console.log('mixed',file,doc,Math.round(performance.now()-t),process.resourceUsage().maxRSS/1024)
 }else if(preview){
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
