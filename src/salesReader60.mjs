import {brotliDecompressSync} from 'node:zlib'
// No imports of the business engine on the staff path. Pins come from this deploy, not from a response.
import { constrainedMemory,memoryUsage } from 'node:process'
import { Worker,workerData,isMainThread,parentPort } from 'node:worker_threads'
import { openSync,closeSync,writeSync,renameSync,mkdtempSync,writeFileSync,mkdirSync,lstatSync } from 'node:fs'
import { join,dirname,isAbsolute } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createHash,createDecipheriv,hkdfSync } from 'node:crypto'
import { gunzipSync } from 'node:zlib'
// Protect the map under cgroup pressure. Only an active report worker may be retired.
const limit=()=>Math.min(constrainedMemory()||Infinity,512*1048576)
const pressure=()=>memoryUsage.rss()>limit()-40*1048576
const commit='05af0895ea03bfceddfaaafea53467f2f061d4b1'
const expected='683b9c53bc280ffb636ec68b146128e7a68ad0af8da971d0cb29292ff6722819'
const runtimeCommit='85aa415bebffd1888a7f0b912ea286bca4ab1e05'
const runtime='caf030e60b5ea9404eb783a01494db8b07303379999690a49b6049f7ebb7ee6f'
const oldRuntime='f3854d21684af2081e50222d914292f8a55f8fc534ad96abd48e55e4011e7cef'
// 실제 배포 승인 후 검토한 런타임 커밋과 SHA-256을 함께 고정한다. 환경이나 응답은 핀을 정하지 않는다.
const approved62=Object.freeze({
 closedBlob:'f16c6f93cba7f8da098558ca71378576797c9af6',
 quickBlob:'8e74cc5f58574c83efbab336e7fb5175babc27d9',
 runtimeBlob:'857224c9a3e716795370a09a1913e3c297396205',frontBlob:'e0bfe6b87cb9ca90d57861ac5d94b0da90664609',
 master:'4ebc52af745b67b891100788d6ac54278bc2fb9e9e562bc2c09826e93e37d9f7',
 commit:'3434515896494d2aeb647c7bdd52c776939adc6a',
 fold:'817d650c1dc512a72daa6b4c437ecaa08d38fc63b30afc483aa6480cca4a5c3b',foldBlob:'d8b8fe0d1090a2eaf4cfa39b8ae220bf0d6779cf',foldLength:10492161,
 sha:'0cb208c06f8e90dae86111808d9558609e39184e24822ec61fd0f1f31a222503',
 front:'50c75932a004c607464dc5894efa5547891fef43c083e682a653e7c8482a9361',
 supplementSha:'edf3c7184adb5f0d1195d20c04110ae3091a64467a94b1b4f70bb92d703aa695'
})
const origin='https://api.github.com/repos/mingu0702-droid/freshon-cache'
const check=x=>{if(!x)throw Error('READER_NOT_VERIFIED')}
const moduleAt=(root,file)=>import(pathToFileURL(join(root,file)).href)
async function unpack({root,transport,secret,prior=false,edition62=false,timing}){
 const url=origin+'/contents/reader60/runtime.bin?ref='+runtimeCommit
 const refUrl=edition62?origin+'/git/blobs/'+approved62.runtimeBlob:prior?origin+'/contents/reader60/runtime.bin?ref='+commit:url
 const start=performance.now()
 const response=await transport(refUrl,{method:'GET',redirect:'error',headers:{Accept:'application/vnd.github.raw+json'},signal:AbortSignal.timeout(15000)})
 check(response.status===200&&!response.redirected&&(!response.url||response.url===refUrl))
 const parts=[]
 let n=0
 for await(const chunk of response.body){n+=chunk.length;check(n<=1048576);parts.push(chunk)}
 timing.runtimeDownloadMs=performance.now()-start
 timing.runtimeBytes=n
 const buf=Buffer.concat(parts)
 const k=hkdfSync('sha256',secret,'reader60.1','supplement',32)
 const decrypt=createDecipheriv('aes-256-gcm',k,buf.subarray(0,12))
 decrypt.setAAD(Buffer.from('reader60-runtime'))
 decrypt.setAuthTag(buf.subarray(12,28))
 const code=Buffer.concat([decrypt.update(buf.subarray(28)),decrypt.final()])
 check(createHash('sha256').update(code).digest('hex')===(edition62?approved62.sha:prior?oldRuntime:runtime))
 const entries=JSON.parse((edition62?brotliDecompressSync:gunzipSync)(code,{maxOutputLength:4194304}))
 const dir=mkdtempSync(join(root,'runtime-'))
 for(const [name,src] of Object.entries(entries)){
  check((name==='package.json'||/^(?:src|public\/opsmap\/sales|scripts)\/[a-zA-Z0-9_./-]+\.(?:mjs|js|json|css)$/.test(name))&&!name.includes('..'))
  const path=join(dir,name)
  mkdirSync(dirname(path),{mode:0o700,recursive:true})
  writeFileSync(path,src,{flag:'wx',mode:0o600})
 }
 timing.runtimeInstallMs=performance.now()-start-timing.runtimeDownloadMs
 return {dir,edition62,edition:edition62?64:prior?60:61}
}
// 보고서 전용 코드의 설치와 저장소 메타데이터 한 건을 겹친다. 조회마다 재검증한다.
// 최초 요청의 수명과 메모리를 제한한다. 원장 파일·참조는 기존 접근 검증을 통과한 후에만 연다.
function earlyGet67(transport,timing,target,onMeta){
 const origin=target
 const start=performance.now(),controller=new AbortController()
 const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(8000)])
 let taken=false
 const pending=(async()=>{
  const r=await transport(origin,{method:'GET',redirect:'error',signal,headers:{Accept:'application/vnd.github+json'}})
  if(r.redirected||r.url&&r.url!==origin||r.status!==200){
   await r.body?.cancel?.().catch(()=>{})
   return {...(r.status!==200?{status:r.status,headers:r.headers}:{status:403}),redirected:!!r.redirected}
  }
  try{
   const length=r.headers?.get('content-length')
   check(!length||Number(length)<=131072)
   const parts=[]
   let size=0
   for await(const b of r.body){size+=b.length;check(size<=131072);parts.push(b)}
   const body=Buffer.concat(parts)
   try{onMeta?.(JSON.parse(body))}catch{}
   return new Response(body)
  }catch(e){controller.abort();throw e}
 })().then(value=>({value}),error=>({error})).finally(()=>{timing.catalogMs=performance.now()-start})
 return {
  async read(url,options){
   if(url!==origin||taken)return transport(url,options)
   check(options.method==='GET'&&options.redirect==='error')
   taken=true
   const t=performance.now(),result=await pending
   timing.catalogWaitMs=performance.now()-t
   options.signal?.throwIfAborted()
   if(result.error){
    if(result.error.name==='TimeoutError')throw Object.assign(Error('READER_META_DELAY'),{safe:'TEMPORARY'})
    throw result.error
   }
   return result.value
  },
  stop(){if(!taken)controller.abort()}
 }
}

// Start the existing ref read during installation only after private repository
// identity is known. restoreFetch60 still checks both responses and the exact SHA.
export function overlapCatalog62(transport,timing,onPinned73){
 const branch='review/reader60',ref=origin+'/git/ref/heads/'+branch
 let ready,closed=false,identity71
 const meta=earlyGet67(transport,timing,origin,v=>{
  if(!closed&&v.private===true&&!v.archived&&v.full_name==='mingu0702-droid/freshon-cache'&&v.default_branch&&v.default_branch!==branch){
   // Keep only the repository attributes actually received in this boot.
   const {full_name,archived,default_branch}=v
   identity71={full_name,archived,default_branch,private:v.private}
   ready=earlyGet67(transport,{},ref,v=>{
    if(!closed&&v.ref==='refs/heads/'+branch&&v.object?.type==='commit'&&v.object.sha===commit)onPinned73?.()
   })
  }
 })
 return {
  identity71:()=>identity71,
  read:(url,o)=>url===ref&&ready?ready.read(url,o):meta.read(url,o),
  stop(){closed=true;meta.stop();ready?.stop()}
 }
}

// Independent authenticated snapshot. Only the exact build, source and classification
// accepted by this release may serve a prepared response. No untrusted paths or code.
async function openFront64(transport,secret){
 const url=origin+'/git/blobs/'+approved62.frontBlob
 const r=await transport(url,{method:'GET',redirect:'error',headers:{Accept:'application/vnd.github.raw+json'},signal:AbortSignal.timeout(8000)})
 check(r.status===200&&!r.redirected&&(!r.url||r.url===url))
 const chunks=[]
 let n=0
 for await(const b of r.body){check((n+=b.length)<=960000);chunks.push(b)}
 const bytes=Buffer.concat(chunks)
 check(createHash('sha256').update(bytes).digest('hex')===approved62.front)
 const key=Buffer.from(hkdfSync('sha256',secret,'reader60.1','front64',32))
 let compressed,raw
 try{
  const c=createDecipheriv('aes-256-gcm',key,bytes.subarray(0,12))
  c.setAuthTag(bytes.subarray(12,28));c.setAAD(Buffer.from('reader60-front64'))
  compressed=Buffer.concat([c.update(bytes.subarray(28)),c.final()])
  raw=gunzipSync(compressed,{maxOutputLength:4194304})
  const data=JSON.parse(raw)
  check(data.schema==='front64.1'&&data.runtime===approved62.sha&&data.supplement===approved62.supplementSha)
  check(typeof data.document==='string'&&data.document.includes('backMap64')&&data.reports.length>0)
  for(const item of data.reports){
   const v=JSON.parse(item.value),s=v.status53
   check(s.fixedRead64&&s.checked64&&!s.review62&&s.revision===data.release&&s.classification62===data.classification)
   check(v.kind62===item.kind&&matches64(item,{...v.scope61,kind:v.kind62}))
  }
  return data
 }finally{key.fill(0);raw?.fill(0);compressed?.fill(0)}
}
const keys64=['lo','hi','bl','bh','c','t','p','q']
function matches64({kind,scope},o){
 return o&&kind===o.kind&&o.confirmed===scope.confirmed&&keys64.every(k=>(o[k]??'')===(scope[k]??''))&&
  (o.k===undefined||['day','week','month','year','cumulative'][o.k]===kind)
}
async function frontReader64({dir,front},getReader){
 const {createSales53Handler,reportReadNames53}=await moduleAt(dir,'src/reportBridge53.mjs')
 const load=async()=>({preview:false,document:front.document,revision:front.release,async attach53(page){
  let bound
  const open=async()=>{
   const reader=await getReader()
   check(reader?.fixedLoad64)
   const full=await reader.fixedLoad64()
   check(full.preview===false&&full.revision===front.release)
   const methods=new Map()
   await full.attach53({route(){},on(){},exposeFunction:(id,fn)=>{methods.set(id,fn)}})
   return methods
  }
  for(const name of [...reportReadNames53,'weeks65'])await page.exposeFunction(name,async(...args)=>{
   const o=args[0]
   if(name==='weeks65'&&args.length===1&&o?.fleet==='all'){
     const found=front.iso?.find(item=>item.year===o.year&&matches64(item,{...o,kind:o.kind??'week'}))
     if(found)return found.value
    }
    if(name==='fetch53'&&args.length===1&&['summary','analysis'].includes(o?.phase61)){
    const match=front.reports.find(item=>matches64(item,o))
    if(match)return match.value
   }
   bound??=open().catch(e=>{bound=null;throw e})
   const method=(await bound).get(name)
   check(typeof method==='function')
   return method(...args)
  })
 }})
 return {handler:createSales53Handler({load,weekAccess65:true,generation:()=>approved62.front})}
}

// Optional immutable index. Validate the complete encrypted file before exposing it.
// A missing index falls back to the verified monthly ledger. No network reads on ordinary map views.
async function installIndex67(dir,transport,timing){
 const start=performance.now()
 const url=origin+'/git/blobs/'+approved62.foldBlob
 const r=await transport(url,{method:'GET',redirect:'error',headers:{Accept:'application/vnd.github.raw+json'},signal:AbortSignal.timeout(24000)})
 check(r.status===200&&!r.redirected&&(!r.url||r.url===url)&&r.body)
 const file=join(dir,'scripts/t67/fold67.bin')
 const slab73=Buffer.allocUnsafe(131072)
 const fd=openSync(file+'.staged','wx',0o600)
 const hash=createHash('sha256')
 let n=0,used73=0,writes73=0
 const flush73=()=>{
  for(let i=0;i<used73;){
   const step=writeSync(fd,slab73,i,used73-i)
   check(step>0&&step<=used73-i);i+=step;writes73++
  }
  used73=0
 }
 try{
  for await(const b of r.body){
   n+=b.length
   check(n<=approved62.foldLength)
   hash.update(b)
   for(let offset=0;offset<b.length;){
    const length=Math.min(slab73.length-used73,b.length-offset)
    slab73.set(b.subarray(offset,offset+length),used73)
    used73+=length;offset+=length
    if(used73===slab73.length)flush73()
   }
  }
  check(n===approved62.foldLength&&hash.digest('hex')===approved62.fold)
  flush73()
  timing.indexWrites73=writes73
 }finally{slab73.fill(0);closeSync(fd)}
 renameSync(file+'.staged',file)
 timing.indexMs=performance.now()-start
}
function archive69({root,api,pins,transport,timing,fs,crypto}){
 const fixed=new Map([
  [api+'/contents/reader60/alias65.bin?ref='+pins.commit,['alias65','sha256','261f19af37e0a663c16fbc86a6e03f870161951614367453f0453235b7d7fef3',1000000]],
  [api+'/contents/reader60/master65.bin?ref='+pins.commit,['master65','sha256',pins.master,1000000]],
  [api+'/git/blobs/'+pins.closedBlob,['closed72','sha1',pins.closedBlob,1000000]],
  [api+'/git/blobs/'+pins.quickBlob,['latest68','sha1',pins.quickBlob,1000000]],
  [api+'/git/blobs/'+pins.runtimeBlob,['runtime','sha1',pins.runtimeBlob,1048576]],
  [api+'/git/blobs/'+pins.frontBlob,['front','sha256',pins.front,960000]],
  [api+'/git/blobs/'+pins.foldBlob,['fold','sha256',pins.fold,16777216]],
  [api+'/contents/reader60/fixed64.bin?ref='+pins.commit,['fixed','sha256',pins.supplementSha,8388608]]
 ])
 const trusted=s=>s&&!s.isSymbolicLink()&&(!process.getuid||s.uid===process.getuid()&&!(s.mode&0o077))
 const sized=(n,cap)=>Number.isSafeInteger(n)&&n>28&&n<=cap
 const make=(alg,n)=>alg==='sha1'?crypto.createHash('sha1').update('blob '+n+'\0'):crypto.createHash('sha256')
 const count=(k,n=1)=>{timing[k]=(timing[k]||0)+n}
 return async (url,options)=>{
  const found=fixed.get(url)
  if(!found||!root||options.method!=='GET'||options.redirect!=='error'||options.headers?.Accept!=='application/vnd.github.raw+json')return transport(url,options)
  const [slot,alg,expected,cap]=found
  if(!/^[0-9a-f]+$/.test(expected)||expected.length!==(alg==='sha1'?40:64))return transport(url,options)
  const file=root+'/immutable69-'+slot+'.sealed'
  let ok=false
  try{const s=await fs.promises.lstat(root);ok=trusted(s)&&s.isDirectory()}catch{}
  if(!ok)return transport(url,options)
  // Verify the encrypted object before returning it. The original receiving code
  // still validates content, size, edition and its expected authentication tag.
  try{
   const s=await fs.promises.lstat(file)
   if(trusted(s)&&s.isFile()&&sized(s.size,cap)){
    const digest=make(alg,s.size)
    for await(const b of fs.createReadStream(file,{signal:options.signal}))digest.update(b)
    if(digest.digest('hex')===expected){
     count('sealedHits69');count('sealedBytes69',s.size)
     return {url,status:200,redirected:false,body:fs.createReadStream(file,{signal:options.signal})}
    }
    count('badSealed69')
   }
  }catch{}
  options.signal?.throwIfAborted()
  const remote=await transport(url,options)
  if(remote.redirected||remote.status!==200||remote.url&&remote.url!==url||!remote.body)return remote
  if((slot==='alias65'||slot==='master65'||slot==='closed72'||slot==='latest68')&&remote.url!==url)return remote
  const dir=root+'/immutable69-'+slot+'-'+crypto.randomUUID()+'.tmp'
  async function* tee(){
   let fd,owns=false,n=0,good=true
   const digest=make('sha256')
   try{
    try{fd=await fs.promises.open(dir,'wx',0o600);owns=true}catch{good=false}
    for await(const bytes of remote.body){
     n+=bytes.length
     if(good&&n<=cap)try{
      digest.update(bytes)
      await fd.writeFile(bytes)
     }catch{good=false}
     yield bytes
    }
    if(good&&sized(n,cap))try{
     await fd.close();fd=null
     const h=alg==='sha1'?make(alg,n).update(await fs.promises.readFile(dir)):digest
     if(h.digest('hex')===expected){
      await fs.promises.rename(dir,file);owns=false
      count('sealedStored69')
     }
    }catch{count('writeMiss69')}
   }finally{
    if(fd)await fd.close().catch(()=>{})
    if(owns)await fs.promises.unlink(dir).catch(()=>{})
   }
  }
  return {url,status:200,redirected:false,body:tee()}
 }
}
export async function restore60({root,secret,transport,disableAI,disableEdition,cacheRoot,onFront,deferBrands73=false}){
 // A pin failure holds the report. Only explicit rollback may select the prior edition.
 const timing={}
 if(approved62&&!disableEdition&&cacheRoot&&cacheRoot!==root)
  transport=archive69({root:cacheRoot,api:origin,pins:approved62,transport,timing,fs:await import('node:fs'),crypto:await import('node:crypto')})
 const args={root,secret,transport,timing}
 const original=()=>unpack({...args,prior:true})
 const current=()=>unpack(args).catch(()=>{
  console.warn('REPORT_EDITION_FALLBACK')
  return original()
 })
 const fixed=!!approved62&&!disableEdition
 // Only stage the encrypted snapshot in parallel. Both repository and edition checks precede visibility.
 const early=fixed&&onFront&&!disableAI?openFront64(transport,secret).catch(()=>null):null
 const chosen=fixed?unpack({...args,edition62:true}):current()
 let prepared,retired73=false
 const install73=dir=>{if(!prepared)prepared=installIndex67(dir,transport,timing).catch(()=>{console.warn('REPORT_67 INDEX_UNAVAILABLE')})}
 const catalog=fixed?overlapCatalog62(transport,timing,()=>{
  void chosen.then(x=>{
   if(!retired73&&x.edition62&&!pressure()&&memoryUsage.rss()<Math.min(292*1048576,limit()-96*1048576))install73(x.dir)
  },()=>{})
 }):null
 try{
 const {dir,edition62,edition}=await chosen
 const imported=performance.now()
 const {fetchReader60}=await moduleAt(dir,'scripts/t60/restoreFetch60.mjs')
 const {openReader60}=await moduleAt(dir,'scripts/t60/restoreReader60.mjs')
 const fetching=performance.now()
 const destination=edition62&&cacheRoot?cacheRoot:root
 const supplement=edition62?(async()=>{
  const url=origin+'/contents/reader60/fixed64.bin?ref='+approved62.commit
  const r=await transport(url,{method:'GET',redirect:'error',headers:{Accept:'application/vnd.github.raw+json'},signal:AbortSignal.timeout(30000)})
  check(r.status===200&&!r.redirected&&(!r.url||r.url===url))
  let size=0
  const parts=[]
  for await(const part of r.body){check((size+=part.length)<=8388608);parts.push(part)}
  timing.supplementMs=performance.now()-fetching
  return {blob:Buffer.concat(parts),sha:approved62.supplementSha,commit:approved62.commit}
 })():null
 let ready
 const afterPin=()=>{
  if(onFront&&edition62&&!disableAI&&!ready){
   ready=early.then(front=>{check(front);return onFront({dir,front,identity71:catalog?.identity71()})}).catch(()=>console.warn('REPORT_FRONT_HELD'))
  }
 }
 const pinned=()=>{afterPin();if(edition62)install73(dir)}
 const ledger=fetchReader60({defer72:edition62,deferBrands73:edition62&&deferBrands73,transport:catalog?.read||transport,commit,expected,secret,destination,timing,afterPin:pinned}).catch(failure=>{
  // 손상된 로컬 캐시만 별도 경로에서 다시 받는다. 원격 증빙·핀 실패는 우회하지 않는다.
  if(failure.message!=='READER60_CACHE_CORRUPT'||!edition62||destination===root)throw failure
  timing.cacheRejected=1
  return fetchReader60({defer72:edition62,deferBrands73:edition62&&deferBrands73,transport,commit,expected,secret,destination:root})
 })
 const [fetched,supplement64]=await Promise.all([ledger,supplement])
 await Promise.all([ready,prepared])
 const reading=performance.now()
 const opened=await openReader60({brands73:fetched.brands73,skipped72:fetched.skipped72,archive:fetched.archive,root:join(root,'verified'),secret,disableAI,expected,compact62:edition62,supplement64,transport,timing})
 Object.assign(timing,{edition,importsMs:fetching-imported,fetchMs:reading-fetching,openMs:performance.now()-reading,
  files:opened.count,indexed:opened.config.trial?.segments62?.size||0,requests:fetched.requests,bytes:fetched.bytes,cacheHits:fetched.cacheHits})
 return {late72:(opened.months72||fetched.brands73?.length)?{brands73:fetched.brands73,months72:opened.months72||[],destination:dirname(fetched.archive)}:undefined,dir,config:opened.config,through:opened.through,timing}
 }finally{retired73=true;catalog?.stop()}
}
if(!isMainThread&&workerData?.readerMount60){
 const {token,root,disableAI,disableEdition,cacheRoot}=workerData
 const secret=Buffer.from(workerData.secret)
 const transport=(url,o)=>{
  check(url===origin||url.startsWith(origin+'/'))
  return fetch(url,{...o,method:'GET',redirect:'error',headers:{...o.headers,Authorization:'Bearer '+token,'User-Agent':'opsmap-report-read'}})
 }
 try{parentPort.postMessage(await restore60({root,secret,transport,disableAI,disableEdition,cacheRoot,deferBrands73:workerData.deferBrands73===true,onFront:({dir,front,identity71})=>{
  // The fixed front, approved runtime and private repository branch+commit
  // have all been authenticated. Start I/O while this worker clones the front.
  if(identity71&&front.reports?.length&&front.reports.every(x=>x.scope.hi===front.reports[0].scope.hi)){
   parentPort.postMessage({preload71:true,dir,identity71,base:front.reports[0].scope.hi})
  }
  parentPort.postMessage({dir,front})
 }}))}
 catch{parentPort.postMessage({failed:true})}
 finally{secret.fill(0);workerData.secret.fill(0)}
}
function boot60(options,onFront){
 return new Promise((resolve,reject)=>{
  const worker=new Worker(new URL(import.meta.url),{workerData:{readerMount60:true,...options},env:{},resourceLimits:{maxOldGenerationSizeMb:94,maxYoungGenerationSizeMb:8}})
  const pressureWatch=setInterval(()=>{ if(pressure())worker.terminate().catch(()=>{}) },250)
  const fail=()=>reject(Error('READER_UNAVAILABLE'))
  const timer=setTimeout(()=>{worker.terminate().catch(()=>{});fail()},240000)
  // 복원 전용 힙을 반환한 뒤 조회 작업자를 기동한다.
  let result
  worker.on('message',x=>{if(x.front||x.preload71)onFront?.(x);else result=x})
  worker.once('error',fail)
  worker.once('exit',code=>{clearTimeout(timer);clearInterval(pressureWatch);if(!code&&result?.config)resolve(result);else fail()})
 })
}
// 같은 인스턴스의 재기동 시 밀봉 조각만 재사용한다. 실행 코드·자료 경로는 매번 새로 만들며,
// 저장소·브랜치 증명과 색인·조각의 검증을 생략하지 않는다.
function cache62(root){
 if(!approved62)return root
 const dir=join(dirname(root),'.report62-sealed')
 try{
  mkdirSync(dir,{recursive:true,mode:0o700})
  const s=lstatSync(dir)
  if(s.isDirectory()&&!s.isSymbolicLink()&&(!process.getuid||s.uid===process.getuid()&&!(s.mode&0o077)))return dir
 }catch{}
 return root
}
// 복원에 성공한 부팅 한 번당 한 줄. URL·원장·기간·세션·오류 원문은 허용하지 않는다.
export function bootMetrics62(timing,total){
 if(timing?.edition!==64)return
 const metrics={hostMs:Math.round(total)}
 for(const key of ['runtimeDownloadMs','runtimeInstallMs','indexMs','indexWrites73','catalogWaitMs','importsMs','fetchMs','supplementMs','metadataMs','partsMs','baseVerifyAndMountMs','fixedVerifyAndMountMs','openMs','cacheHits','requests','bytes','deferredBytes72','deferredParts72','indexed','sealedHits69','sealedBytes69','badSealed69','sealedStored69']){
  if(Number.isFinite(timing[key])&&timing[key]>=0)metrics[key]=Math.round(timing[key])
 }
 return metrics
}
function prefetch69({api,ledgerKey,read,readAsset,valid,base,identity71}){
 const {ledger65,codec65,remote65,centers65,day65}=api
 // Share the validated same-token repository identity once. Never cache a
 // mutable head or coalesce its independent before/after confirmation reads.
 const trusted=identity71?.private===true&&!identity71.archived&&
  identity71.full_name===api.repo65&&origin==='https://api.github.com/repos/'+api.repo65&&
  identity71.default_branch&&identity71.default_branch!=='review/reader60'
 let once71=trusted,arrive71
 const requested71=new Promise(ok=>{arrive71=ok})
 const fetchImpl=(url,o)=>{
  if(once71&&url===origin&&o.method==='GET'&&o.redirect==='error'){
   once71=false
   o.signal?.throwIfAborted()
   return Promise.resolve(Response.json(identity71))
  }
  if(url!==origin)arrive71()
  return fetch(url,o)
 }
 const remote=remote65({read,fetchImpl}),queue=new Map(),parts=new Map()
 let total=0,closed=false
 const safe=()=>!closed&&valid()
 const asset=async name=>{
  if(!safe()||!['alias65','master65','latest68','closed72'].includes(name))return readAsset(name)
  if(!parts.has(name))parts.set(name,readAsset(name).catch(e=>{parts.delete(name);throw e}))
  return parts.get(name)
 }
 // The exact version and AEAD must still be checked by the regular journal.
 let allowed,initial
 const claimed73=new Set(),active73=new Map()
 const take=name=>{
  if(active73.has(name))return active73.get(name)
  const value=queue.get(name)??(allowed?.has(name)&&safe()&&total<2097152?loadOne(name):null)
  if(!value)return
  claimed73.add(name)
  const claimed=value.then(page=>{
   if(queue.get(name)===value){
    queue.delete(name)
    if(page)total-=page.data.length
   }
   return page
  }).finally(()=>active73.delete(name))
  active73.set(name,claimed)
  return claimed
 }
 const loadOne=name=>{
  if(queue.has(name))return queue.get(name)
  const task=remote.get(name).then(page=>{
   if(!page||!safe()){queue.delete(name);return}
   if(total+page.data.length>3145728){
    queue.delete(name)
    if(claimed73.has(name))return page
    return
   }
   total+=page.data.length
   return page
  },()=>{queue.delete(name)})
  queue.set(name,task)
  return task
 }
 async function run(){
  if(!safe())return
  const key=codec65(ledgerKey)
  try{
   const db=ledger65(remote,key)
   const head=await (initial=db.head())
   if(!head.id||!safe())return
   if(api.supportedFront72?.(head))for(const key72 of ['closed72','latest68'])void asset(key72).catch(()=>{})
   const pages=[]
   for(let d=day65(base,1);centers65.every(c=>head.value.days[d]?.[c]);d=day65(d,1)){
    for(const c of centers65)pages.push('p-'+head.value.days[d][c].page+'.bin')
    if(pages.length>=24)break
   }
   allowed=new Set(pages)
   const load=async()=>{
    while(safe()&&pages.length&&total<2097152){
     const name=pages.shift()
     if(queue.has(name)||claimed73.has(name))continue
     await loadOne(name)
    }
   }
   const extra73=memoryUsage.rss()<Math.min(270*1048576,limit()-128*1048576)
   await Promise.all([load(),load(),extra73?load():undefined])
  }finally{key.close()}
 }
 let first71=true
 const ready=Promise.allSettled([run(),asset('alias65'),asset('master65')])
 const close=()=>{closed=true;queue.clear();parts.clear();claimed73.clear();active73.clear()}
 return {asset,take,ready,close,origin:{get:remote.get},quickRead:{get:async name=>{
   if(name!=='head.bin')throw Error('SCOPE')
   if(!trusted||!initial){
    if(initial)await initial.catch(()=>{})
    return remote.get(name)
   }
   // Only the first quick read overlaps the authenticated prefetch. A changed
   // id can never trigger the immutable quick payload. The post-decrypt
   // confirmation below is still a separate remote request.
   if(first71){
    first71=false
    await Promise.race([requested71,initial.then(()=>{},()=>{})])
    if(!safe())throw Error('RETIRED')
    const [first,second]=await Promise.all([initial,remote.get(name)])
    if(!safe()||first?.id!==second?.id)throw Error('HEAD_CHANGED')
    return second
   }
   return remote.get(name)
  }}}
}
function loader72({months72,fetchReader60,transport,secret,destination,expected,commit,pressure}){
 const seen=new Set(),month=/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$/
 let tail=Promise.resolve()
 const jobs74=new Map()
 return function ensure({lo,hi}){
  if(typeof lo!=='string'||typeof hi!=='string'||!month.test(lo)||!month.test(hi)||lo>hi||lo<'2023-01-01'||hi>'2100-12-31')throw Error('SCOPE')
  const ids=new Set(months72.filter(([m])=>m>=lo.slice(0,7)&&m<=hi.slice(0,7)).map(x=>x[1]))
  if(!ids.size||Array.from(ids).every(i=>seen.has(i)))return
  // Keep writes serial, but never queue fully verified cache hits behind unrelated downloads.
  const signature=JSON.stringify([...ids])
  if(jobs74.has(signature))return jobs74.get(signature)
  const queued=performance.now()
  const p=tail.then(async()=>{
   const started=performance.now()
   const only72=Array.from(ids).filter(i=>!seen.has(i))
   if(!only72.length)return
   if(pressure())throw Error('DEFER')
   const result=await fetchReader60({transport,commit,expected,secret,destination,only72})
   if(result.parts!==only72.length)throw Error('INCOMPLETE')
   only72.forEach(i=>seen.add(i))
   console.info('REPORT_DETAIL74',JSON.stringify({parts:only72.length,queueMs:Math.round(started-queued),loadMs:Math.round(performance.now()-started)}))
  }).finally(()=>jobs74.delete(signature))
  jobs74.set(signature,p)
  tail=p.catch(()=>{})
  return p
 }
}
function fixed73({brands73,fetchReader60,transport,secret,destination,expected,commit,pressure}){
 let pending,done=false
 const onlyBrands73=brands73.map(([id])=>id)
 return async function ensure(){
  if(done)return
  if(!pending)pending=(async()=>{
   if(pressure())throw Error('READER_BUSY')
   const received=await fetchReader60({transport,commit,expected,secret,destination,onlyBrands73})
   if(received.parts!==onlyBrands73.length||pressure())throw Error('BRANDS_NOT_READY')
   done=true
  })().finally(()=>pending=undefined)
  await pending
 }
}

// Never serve a different report while the requested edition is cold.
function warming73(res,target){
 const closed=target==='closed',name=closed?'최근 마감':'잠정 포함',url='/opsmap/sales53?view='+(closed?'closed':'latest')
 const js='('+poll73.toString()+')()',css='body{font:16px/1.65 system-ui;color:#172c46;margin:12vh auto;max-width:34rem;padding:1rem}a{color:#145ba5;margin-right:1em}',pin=t=>createHash('sha256').update(t,'utf8').digest('base64')
 return res.set('Cache-Control','private, no-store').set('Content-Security-Policy',"default-src 'none'; base-uri 'none'; frame-ancestors 'none'; script-src 'sha256-"+pin(js)+"'; style-src 'sha256-"+pin(css)+"' ; connect-src 'self'; form-action 'none'").status(202).type('html').send(
 '<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+name+' · 배송 실적</title>'+
 '<style>'+css+'</style>'+
 '<main><h2>'+name+' 실적</h2><p role="status">요청하신 자료를 확인하고 있습니다. 준비되면 자동으로 열립니다.</p><a id="retry" href="'+url+'">다시 확인</a><a href="/opsmap/sales53?view=fixed">기준 실적 별도 열기</a><a href="/opsmap/">지도</a></main>'+
 '<script>'+js+'</script></html>')
}
async function poll73(){
 const url=document.getElementById('retry').href, status=document.querySelector('[role=status]')
 let stopped=false,controller
 const stop=()=>{stopped=true;controller?.abort()}
 addEventListener('pagehide',stop)
 addEventListener('pageshow',e=>{if(e.persisted)status.textContent='다시 확인을 눌러 최신 실적을 열어 주세요.'})
 document.addEventListener('click',e=>{if(e.target.closest('a')&&!e.ctrlKey&&!e.metaKey&&!e.shiftKey&&!e.altKey)stop()})
 const start=Date.now()
 let suspended=document.hidden
 document.addEventListener('visibilitychange',()=>{if(document.hidden)suspended=true})
 const waiting='요청한 실적을 아직 열 수 없습니다. 다시 확인해 주세요.'
 let errors74=0,stale74=0,stage74='',tries74=0
 const hard74=Date.now()+420000
 const record74=r=>{
   if(!r||[429,500,502,503,504].includes(r.status))return ++errors74>=6
   errors74=0
   const stage=r.headers.get('X-Report-Stage')||'build'
   if(stage!==stage74){stage74=stage;stale74=0}
   return ++stale74>=40
 }
 const check=async()=>{
  controller=new AbortController()
  const timer=setTimeout(()=>controller.abort(),9500)
  try{
   const r=await fetch(url,{cache:'no-store',credentials:'same-origin',redirect:'error',signal:controller.signal,headers:{'X-Report-Ready':'1'}})
   if(stopped)return true
   if([401,403].includes(r.status)){status.textContent='접근 권한을 확인할 수 없습니다. 지도에서 다시 로그인해 주세요.';return true}
   if(r.status===204&&!document.hidden){location.replace(url);return true}
   if(record74(r))return 'exhausted'
   if(![202,204,409,429,500,502,503,504].includes(r.status)){status.textContent=waiting;return true}
  }catch{if(record74(null))return 'exhausted'}finally{clearTimeout(timer)}
 }
 for(;!stopped&&Date.now()<hard74&&tries74<64;){
  await new Promise(done=>setTimeout(done,Math.min(6500,600+stale74*450+errors74*1200)))
  if(stopped)return
  if(document.hidden)continue
  if(Date.now()>=hard74)break
  tries74++
  status.textContent='실적을 검증하고 있습니다. 준비되면 자동으로 열립니다. ('+Math.floor((Date.now()-start)/1000)+'초 경과)'
  const result74=await check();if(result74==='exhausted')break;if(result74)return
 }
 if(stopped)return
 status.textContent=waiting
 // A background tab may sleep through the whole budget. Probe just once on return.
 if(!document.hidden&&suspended){await check();return}
 if(document.hidden)document.addEventListener('visibilitychange',async()=>{
  if(!document.hidden&&!stopped)await check()
 },{once:true})
}

export function host60(env=process.env,boot=boot60){
 if(env.SFN_REPORT60_ENABLED!=='1'||env.OPSMAP_PRIMARY_COLLECTOR_APPROVED==='1')return
 const secret=Buffer.from(env.SFN_READER60_KEY||'','base64')
 const token=env.OPSMAP_PRIMARY_ARCHIVE_READ_TOKEN
 if(!token||secret.length!==32||!env.OPSMAP_SALES53_ACCOUNTS_JSON){console.warn('REPORT_60_NOT_CONFIGURED');return}
 // Only a separately enabled, fully provisioned reader may consume the signed sales queue.
 // Selection happens after the report permission check. No imports or archive reads on the staff path.
 const enabled65=env.SFN_DISABLE_TOOBI61!=='1'&&env.SFN_SALES65_HOLD!=='1'
 let editions,tick65,freed65=0
 // Only at a report transition under pressure. No timer and no work on staff requests.
 const reclaim65=async()=>{
  if(!globalThis.gc||memoryUsage.rss()<260*1048576||Date.now()-freed65<15000)return
  freed65=Date.now()
  await globalThis.gc({type:'major',execution:'async'})
 }
 let detail72
 let root,loading,first64,blockedUntil=0,failures=0,mounted=false
 // Only sealed, content-pinned inputs. A flight never owns a session, a
 // report, an AI response or head.bin. Every mount revalidates those.
 const flights72=new Map()
 let archive72
 const readPart65=async name=>{
  check(name==='closed72'||name==='latest68'||name==='alias65'||name==='master65')
  if(flights72.has(name))return flights72.get(name)
  const flight=receive72(name).finally(()=>{flights72.delete(name)})
  flights72.set(name,flight)
  return flight
 }
 const receive72=async name=>{
  archive72??=(async()=>{
   const folder=root&&cache62(root)
   if(!folder||folder===root)return fetch
   return archive69({root:folder,api:origin,pins:approved62,transport:fetch,timing:{},fs:await import('node:fs'),crypto:await import('node:crypto')})
  })()
  const transport=await archive72
  const url=name==='closed72'?origin+'/git/blobs/'+approved62.closedBlob:name==='latest68'?origin+'/git/blobs/'+approved62.quickBlob:origin+'/contents/reader60/'+name+'.bin?ref='+approved62.commit
  const r=await transport(url,{method:'GET',redirect:'error',signal:AbortSignal.timeout(name==='latest68'||name==='closed72'?12000:18000),
   headers:{'User-Agent':'opsmap-report-read',Accept:'application/vnd.github.raw+json',Authorization:'Bearer '+token}})
  check(r.status===200&&!r.redirected&&r.url===url)
  const parts=[];let n=0
  for await(const b of r.body){n+=b.length;check(n<=1000000);parts.push(b)}
  return Buffer.concat(parts)
 }
 // The provisional head may be read before full restoration only for the same
 // authenticated edition. Hand it to the regular loader without changing tickets.
 const fastReaders=new WeakSet()
 let preload69,loading71
 const preloadAt69=(dir,base,identity71)=>{
  const gen=ready68
  const valid=()=>!!loading&&!mounted&&gen===ready68&&!pressure()
  if(preload69||loading71||!valid())return
  loading71=moduleAt(dir,'scripts/t65/close/salesDays65.mjs').then(api=>{
   if(!valid()||preload69)return
   preload69=prefetch69({api,base,identity71,read:token,ledgerKey:env.OPSMAP_SHADOW_POSTAL_ASSET_KEY_B64,
    valid:()=>!!loading&&!pressure(),readAsset:readPart65})
  }).catch(()=>{})
 }
 let quickSlot,ready68,wake68,early68,latestExpires20,observed20
 // The full worker mounts before both editions have been read. Never queue a verified
 // provisional opening behind analysis of a different edition.
 function discard20(){
  clearTimeout(latestExpires20);latestExpires20=undefined
  const stale=quickSlot;quickSlot=undefined;stale?.reader.close()
 }
 function watch20(id){
  observed20=id||false
  if(quickSlot&&quickSlot.id!==observed20)discard20()
 }
 const room20=()=>!pressure()&&memoryUsage.rss()<limit()-78*1048576
 const front20=()=>quickSlot&&room20()&&(!editions?.current("latest"))&&
    (observed20===undefined||observed20===quickSlot.id)?quickSlot:null
 // A separately authenticated management snapshot can only serve this
 // reader generation. Retire on any observed head drift or failed activation.
 const closedFast72=new WeakSet()
 let closedState72
 function armClosed72(){
  const x={}
  x.front=new Promise(resolve=>{x.ready=resolve})
  closedState72=x
 }
 function retireClosed72(){
  const x=closedState72
  closedState72=undefined
  if(!x)return
  x.ready(null)
  clearTimeout(x.expiry)
  x.slot?.reader.close()
  x.slot=undefined
 }
 function observeClosed72(id){
  watch20(id)
  const x=closedState72
  if(!x)return
  if(!id||x.id&&x.id!==id||x.slot&&x.slot.id!==id){retireClosed72();return}
  x.id=id
 }
 function acceptClosed72(head,next,job,verified){
  const x=closedState72
  if(!x)return
  let reader
  if(!verified&&!pressure()&&x.slot?.id===head.id&&x.id===head.id){
   try{reader=x.slot.accept72(next,job);x.slot=undefined}catch{}
  }
  retireClosed72()
  return reader
 }
 function openingClosed72(x){
  if(x.pending)return x.pending
  const valid=()=>closedState72===x&&!!loading&&!editions?.current('closed')&&!pressure()&&memoryUsage.rss()<limit()-70*1048576
  const start=performance.now()
  x.pending=x.front.then(async meta=>{
   if(!meta||!valid())return
   const {quickClosed72}=await moduleAt(meta.dir,'scripts/t68/closed72.mjs')
   if(loading71)await loading71
   if(!valid())return
   const slot=await quickClosed72({secret,read:token,ledgerKey:env.OPSMAP_SHADOW_POSTAL_ASSET_KEY_B64,
    readAsset:preload69?.asset||readPart65,io:preload69?.origin,base:meta.base,valid})
   if(!slot)return
   if(!valid()||x.id&&x.id!==slot.id){slot.reader.close();return}
   x.slot=slot
   closedFast72.add(slot.reader)
   x.expiry=setTimeout(()=>{if(x===closedState72)retireClosed72()},150000).unref()
   console.info('REPORT_FIRST_CLOSED72',Math.round(performance.now()-start))
   return slot
  }).catch(()=>{console.warn('REPORT_CLOSED72_HELD')})
  return x.pending
 }
 const reset68=()=>{
  retireClosed72()
  preload69?.close();preload69=undefined;loading71=undefined
  wake68?.(null);wake68=undefined;ready68=undefined;early68=undefined
  discard20();observed20=undefined
 }
 function opening68(){
  if(!ready68)return null
  if(!early68){
   const generation=ready68,start=performance.now()
   early68=generation.then(async meta=>{
    const valid=()=>!!loading&&ready68===generation&&observed20!==false&&!editions?.current("latest")&&room20()
    if(!meta||!valid())return
    const {quick68}=await moduleAt(meta.dir,'scripts/t68/early.mjs')
    if(loading71)await loading71
    if(!valid())return
    const x=await quick68({secret,read:token,ledgerKey:env.OPSMAP_SHADOW_POSTAL_ASSET_KEY_B64,readAsset:preload69?.asset||readPart65,io:preload69?.quickRead,valid,base:meta.base})
    if(!x)return
    if(!valid()||observed20!==undefined&&observed20!==x.id){x.reader.close();return}
    quickSlot=x
    latestExpires20=setTimeout(()=>{if(quickSlot===x)discard20()},150000).unref()
    x.base68=meta.base
    fastReaders.add(x.reader)
    console.info('REPORT_FIRST_LATEST68',Math.round(performance.now()-start))
    return true
   }).catch(()=>false)
  }
  return early68.then(ok=>ok?quickSlot:null)
 }
 function take68(head,base,alias){
  const slot=quickSlot
  clearTimeout(latestExpires20);latestExpires20=undefined
  quickSlot=undefined;wake68?.(null);ready68=undefined;wake68=undefined;early68=undefined
  if(!slot)return
  if(slot.id===head.id&&!pressure()&&base===slot.base68&&
     createHash('sha256').update(alias.master).digest('hex')===approved62.master)return slot
  slot.reader.close()
 }

 async function initialize(notify){
  let remoteClosed74
  if(enabled65&&!env.SFN_SALES_CHANNEL62&&!pressure())void overview74(env,true)().then(x=>{if(x)remoteClosed74=x}).catch(()=>{})
  const start=performance.now()
  root??=mkdtempSync(join(process.cwd(),'.report60-'))
  const {dir,config,timing,late72}=await boot({root,cacheRoot:cache62(root),token,secret,deferBrands73:enabled65&&!env.SFN_SALES_CHANNEL62,disableAI:env.SFN_REPORT60_AI_DISABLED==='1',disableEdition:env.SFN_DISABLE_TOOBI61==='1'},message=>{
    if(pressure())return
    if(message.dir)assistantRoot73=message.dir
    if(message.preload71){
     if(enabled65&&!env.SFN_SALES_CHANNEL62&&!mounted&&loading)preloadAt69(message.dir,message.base,message.identity71)
     return
    }
    const frontSummary14=message.front?.closedSummary14
    views74=message.front?.views74
    closedCache74=message.front?.closedCache74
   if(firstSummary5&&typeof frontSummary14==='string'&&frontSummary14.length===4*Math.ceil(summaryPin14.size/3)&&/^[A-Za-z0-9+/]*={0,2}$/.test(frontSummary14)){
    const candidate14=Buffer.from(frontSummary14,'base64')
    if(candidate14.length===summaryPin14.size&&createHash('sha256').update(candidate14).digest('hex')===summaryPin14.cipherSha)summary14Cipher=candidate14
   }
   frontReader64(message,()=>loading).then(reader=>{
     if(!mounted&&loading){if(enabled65&&!env.SFN_SALES_CHANNEL62&&!message.front.reports.some(x=>x.scope.hi!==message.front.reports[0].scope.hi)){
     const base=message.front.reports[0].scope.hi
     preloadAt69(message.dir,base)
     wake68?.({dir:message.dir,base})
     closedState72?.ready({dir:message.dir,base})
    }console.info('REPORT_FIRST64',Math.round(performance.now()-start));notify(reader)}
    }).catch(()=>console.warn('REPORT_FRONT_BIND_HELD'))
  })
  await reclaim65()
  let ensureFixed73
  detail72=undefined
  if(late72){
   const {fetchReader60}=await moduleAt(dir,'scripts/t60/restoreFetch60.mjs')
   const transport=(url,o)=>{
    check(url===origin||url.startsWith(origin+"/"))
    return fetch(url,{...o,method:"GET",redirect:"error",headers:{...o.headers,Authorization:"Bearer "+token,"User-Agent":"opsmap-report-read"}})
   }
   const context73={...late72,fetchReader60,transport,secret,commit,expected,pressure}
   detail72=loader72(context73)
   if(late72.brands73?.length)ensureFixed73=fixed73(context73)
  }
  const channel=env.SFN_SALES_CHANNEL62
  if(timing?.edition===62&&config.trial&&channel&&isAbsolute(channel))config.trial.channel62=channel
  const {isolatedSales53,withEditions62}=await moduleAt(dir,'scripts/bind53.mjs')
  let watch,expiry
  const release=()=>{
   clearInterval(watch);clearTimeout(expiry)
   watch=undefined
   editions?.pause62()
   if(reader.pause62)reader.pause62()
   else{reader.close();loading=undefined;mounted=false}
   blockedUntil=Date.now()+30000
   console.warn('REPORT_60_MEMORY_PAUSE')
  }
  function onActivity61(){
   if(pressure()){discard20();release();throw Error('READER_BUSY')}
   watch??=setInterval(()=>{if(pressure())release()},200).unref()
   clearTimeout(expiry);expiry=setTimeout(()=>{clearInterval(watch);watch=undefined},timing?.edition===64?60000:150000).unref()
  }
  const settings={...config,allowFixed72:env.SFN_REPORT60_AI_DISABLED!=='1'&&env.SFN_DISABLE_TOOBI61!=='1',view:Buffer.from(config.view),reviewSelections:false}
  const fixed=timing?.edition===64&&settings.trial?.fixed64&&!settings.trial.channel62
  if(fixed)settings.trial.reader65={mode:'fixed',home:join(root,'summaries65'),hold:settings.disableAI,
   key:Buffer.from(hkdfSync('sha256',settings.view,'sales65','prepared',32)),pins:{runtime:approved62.sha,supplement:approved62.supplementSha}}
  check(!ensureFixed73||fixed&&enabled65)
  const reader=settings.trial?.channel62?withEditions62(settings,onActivity61):isolatedSales53({...settings,onActivity61},onActivity61,undefined,ensureFixed73)
  if(fixed&&enabled65){
   try{
    const {editions65}=await moduleAt(dir,'scripts/t65/close/mount65.mjs')
    const readAlias=async()=>{
     const [alias,master]=await Promise.all(['alias65','master65'].map(preload69?.asset||readPart65))
     check(createHash('sha256').update(master).digest('hex')===approved62.master)
     return {alias,master}
    }
    editions=editions65({settings:{...settings,closedCache74,views74,remoteClosed74},root,take68,acceptClosed72,observeClosed72,prefetched69:preload69,create:isolatedSales53,onActivity:onActivity61,token,
     ledgerKey:env.OPSMAP_SHADOW_POSTAL_ASSET_KEY_B64,readBrief:env.SFN_SALES65_BRIEF_READ_TOKEN||token,
     secret,readAlias,drain:async()=>{await reader.drain65?.();await reclaim65()},pressure:()=>memoryUsage.rss()>limit()-70*1048576})
    const sync=()=>{if(!pressure()){void editions.refresh('latest');void editions.refresh('closed')}}
    if(demand73==='closed'&&!pressure()){void editions.refresh('closed');void editions.refresh('latest')}else sync()
    demand73=''
    if(!settings.disableAI)void editions.fixedBrief().then(value=>{
      if(value){settings.trial.reader65.mode='verified';settings.trial.reader65.verified=value;reader.drain65?.();reader.hasBrief65=true}
    }).catch(()=>console.warn('REPORT_65_BRIEF_HELD'))
    clearInterval(tick65)
    tick65=setInterval(()=>{const t=new Date(Date.now()+32400000),m=t.getUTCHours()*60+t.getUTCMinutes()
     if((m>=380&&m<=470&&m%5===0)||m===515)sync()
    },60000).unref()
   }catch{console.warn('REPORT_65_FIXED_RETAINED')}
  }
  const transfer69=preload69
  if(transfer69)setTimeout(()=>{transfer69.close();if(preload69===transfer69)preload69=undefined},30000).unref()
  config.view.fill(0)
  failures=0;mounted=true
  try{
   const metrics=bootMetrics62(timing,performance.now()-start)
   if(metrics)console.info('REPORT_RESTORE64',JSON.stringify(metrics))
  }catch{}
  return reader
 }
 const getMorning74=overview74(env)
 // Match the probe's active readers. Otherwise 204 -> reload -> same saved summary.
 const usable74=target=>editions?.current(target)||(target==='closed'?closedState72?.slot:front20())
 async function saved74(req,res,session,target,start){
  if(pressure()||usable74(target))return false
  const overview=await getMorning74().catch(()=>null)
  if(!overview||pressure()||usable74(target)||res.destroyed)return false
  const sent=await serveMorning74(req,res,session,overview,target).catch(()=>{console.warn('REPORT_74 OVERVIEW_HELD');return res.headersSent})
  if(sent&&res.statusCode===200)console.info('REPORT_74 OVERVIEW',target,overview[target].day.hi,Date.now()-start)
  return sent
 }
 let summary14Cipher,firstSummary5,closedCache74,views74
 if(enabled65&&!env.SFN_SALES_CHANNEL62&&summaryPin14)try{
  firstSummary5=previousClose({
   pin:summaryPin14,
   readSealed:async size=>{
    const end=Date.now()+4500
    while(!summary14Cipher&&!pressure()&&Date.now()<end)await new Promise(r=>setTimeout(r,50))
    check(summary14Cipher?.length===size)
    return Buffer.from(summary14Cipher)
   },
   open:cipher=>openSummary14(cipher,secret),
   pressure:()=>pressure()||Date.now()<blockedUntil,
   hasCurrent:()=>!!(editions?.current('closed')||closedState72?.slot),
   loadCurrent:()=>{if(!mounted)demand73='closed';return initializeSignal()}
  })
 }catch{console.warn('REPORT_FIRST_SUMMARY_HELD')}
 let demand73=''
 const initializeSignal=()=>{
  if(Date.now()<blockedUntil||pressure())return
  if(!loading){
   let notify
   const first=new Promise(resolve=>{notify=resolve})
   reset68()
   ready68=new Promise(resolve=>{wake68=resolve})
   if(enabled65&&!env.SFN_SALES_CHANNEL62&&env.SFN_REPORT60_AI_DISABLED!=='1')armClosed72()
   loading=initialize(notify).catch(()=>{
    reset68()
    failures++;blockedUntil=Date.now()+Math.min(900000,30000*2**Math.min(5,failures-1))
    loading=undefined
    console.warn('REPORT_60_RESTORE_HELD')
    return null
   })
   first64=Promise.race([first,loading])
  }
  return loading
 }
 let assistantRoot73,assistantModule73,assistantRetry73=0
 async function getAssistant73(){
  if(Date.now()<assistantRetry73)throw Error('ASSISTANT_HELD')
  if(!assistantModule73)assistantModule73=(async()=>{
   if(!assistantRoot73){
    root??=mkdtempSync(join(process.cwd(),'.report60-'))
    const transport=(url,opts)=>{
     check(url===origin+'/git/blobs/'+approved62.runtimeBlob)
     return fetch(url,{...opts,method:'GET',redirect:'error',headers:{...opts.headers,Authorization:'Bearer '+token,'User-Agent':'opsmap-report-read'}})
    }
    const {dir}=await unpack({root,secret,edition62:true,transport,timing:{}})
    assistantRoot73??=dir
   }
   return moduleAt(assistantRoot73,'scripts/t73/assistant/host.mjs')
  })().catch(()=>{assistantModule73=undefined;assistantRetry73=Date.now()+30000;throw Error('ASSISTANT_HELD')})
  return assistantModule73
 }
 // A foreground assistant-open can wake the existing processor. No question, session or API key leaves this service.
 // Only collector health. Never infer sales edition readiness or GPT availability from this probe.
 let prepareUntil22=0,preparing22=null,healthy74=false
 function prepareProcessor22(){
  const now=Date.now(),minute=Math.floor((now+32400000)/60000)%1440
  if(minute>=345&&minute<=485)return {state:'POLICY',retryMs:Math.min(120000,(486-minute)*60000-(now%60000))}
  if(env.SFN_REPORT60_AI_DISABLED==='1'||env.SFN_SALES65_HOLD==='1'||!env.OPSMAP_SHADOW_POSTAL_ASSET_KEY_B64)
   return {state:'POLICY',retryMs:120000}
  if(preparing22)return {state:'PENDING',task:preparing22}
  const cached=()=>({state:healthy74?'READY':'FAILED',retryMs:Math.max(0,prepareUntil22-Date.now())})
  if(now<prepareUntil22)return cached()
  preparing22=Promise.resolve().then(async()=>{
   let ok=false
   try{
    const reply=await fetch('https://freshon-admin-stage-preview-template.onrender.com/api/health',
      {method:'GET',redirect:'error',credentials:'omit',cache:'no-store',signal:AbortSignal.timeout(85000)})
    const health=reply.status===200&&await reply.json()
    ok=health?.ok===true&&health.scope==='collector'
   }catch{}finally{
    healthy74=ok;prepareUntil22=Date.now()+(ok?600000:120000)
    preparing22=null
    console.log('REPORT_ASSISTANT_OPEN22 '+JSON.stringify({ok,ms:Date.now()-now}))
   }
   return cached()
  })
  return {state:'PENDING',task:preparing22}
 }
 const entry=async(req,res,session)=>{
  const entryStarted14=Date.now()
  if(!session.canView||!session.isLocalCurrent())return res.status(403).end()
  if(req.originalUrl==='/api/opsmap/sales53/assistant73.js'||req.originalUrl==='/api/opsmap/sales53/assistant73'){
   if(env.SFN_ASSISTANT73_DISABLED==='1'||env.SFN_DISABLE_TOOBI61==='1'||env.SFN_SALES_CHANNEL62)return res.status(404).end()
   if(pressure())return res.status(503).end()
   if(req.method==='POST'&&req.originalUrl==='/api/opsmap/sales53/assistant73'&&req.body?.prepareMap22===true){
    if(Object.keys(req.body).length!==1)return res.status(400).end()
    if(!session.sessionKey||!(session.expiresAt>Date.now())||!await session.isCurrent()||!session.isLocalCurrent()||
      !(session.expiresAt>Date.now())||res.destroyed)return res.status(403).end()
    if(pressure())return res.status(503).end()
    const warm74=prepareProcessor22()
    // Authenticated foreground open requests can join the same health promise without blocking panel import.
    const joining=warm74.state==='PENDING'&&req.get?.('X-Assistant-Ready')==='wait'
    const result=joining?await warm74.task:warm74
    if(res.destroyed)return
    if(joining&&(!(session.expiresAt>Date.now())||!session.isLocalCurrent()||!await session.isCurrent()||!session.isLocalCurrent()||
        !(session.expiresAt>Date.now())||res.destroyed))return res.status(403).end()
    res.set('X-Assistant-Processor',result.state)
    if(result.retryMs!=null)res.set('X-Assistant-Cache-Ms',String(result.retryMs))
    return res.status(result.state==='READY'?204:result.state==='FAILED'?503:202).end()
   }
   const {serve73}=await getAssistant73()
   // Opening the map assistant must not load all report editions. Authenticated data73 opens the verified sales reader on demand.
   return serve73(req,res,session,{sales:q=>entry.data73(q,session,{stamp:q.epoch||'',checked:inner73}),
    ledgerKey:env.OPSMAP_SHADOW_POSTAL_ASSET_KEY_B64,allowAI:env.SFN_REPORT60_AI_DISABLED!=='1',pressure})
  }
  // An authenticated saved summary is independent of ledger restoration backoff.
  const savedMode74=enabled65&&!env.SFN_SALES_CHANNEL62&&req.method==='GET'&&
   !req.get?.('X-Report-Ready')&&(previousClose.reqValid(req)?'closed':req.originalUrl==='/opsmap/sales53?view=latest'?'latest':null)
  if(savedMode74&&Date.now()<blockedUntil&&await saved74(req,res,session,savedMode74,entryStarted14))return
  const passive=mounted&&req.method==='GET'&&req.originalUrl==='/api/opsmap/sales53/session'
  if(!passive&&(Date.now()<blockedUntil||pressure()))return res.status(503).send('매출 자료 연결을 재확인하고 있습니다. 잠시 후 다시 조회해 주세요.')
  // Record the first authorized cold report request before the restore can queue work.
  // An explicit latest request must never be silently queued behind the default close.
  if(!loading&&enabled65&&req.method==='GET'&&req.originalUrl.startsWith('/opsmap/sales53')){
   const url15=new URL(req.originalUrl,'https://local.invalid'),mode15=url15.searchParams.get('view')||'closed'
   if(url15.pathname==='/opsmap/sales53'&&(mode15==='closed'||mode15==='latest'))demand73=mode15
  }
  if(!loading)initializeSignal()
  if(!loading)return res.status(503).end()
  const html=req.method==='GET'&&req.originalUrl.startsWith('/opsmap/sales53')
  const probe=html&&req.get?.('X-Report-Ready')==='1'
  let timer
  const mode=html?(new URL(req.originalUrl,'https://local.invalid').searchParams.get('view')||(enabled65&&(closedState72||editions?.current('closed'))?'closed':null)):(req.get?.('X-Sales-View')||'fixed')
  // The edition queue is serial: honor a cold admin report request while restore is pending.
  if(html&&enabled65&&!mounted&&!demand73&&(mode==='closed'||mode==='latest'))demand73=mode
  if(savedMode74&&await saved74(req,res,session,savedMode74,entryStarted14))return
  if(html&&mode==='closed'&&!probe&&firstSummary5&&!editions?.current('closed')&&!closedState72?.slot){
   if(await firstSummary5(req,res,session))return
  }
  if(probe)res.set('X-Report-Stage',!mounted?'restore':editions?.current(mode)?'ready':editions?.current(mode==='closed'?'latest':'closed')?'peer':'build')
  const pick=async()=>{
   if(html&&mounted&&!probe&&!pressure()){
    const preferred=mode==='latest'?'latest':'closed'
    void editions?.refresh(preferred)
    void editions?.refresh(preferred==='latest'?'closed':'latest')
   }
   if(!mode&&(editions?.current('closed')||closedState72?.slot))return (editions?.current('closed')||closedState72.slot).reader
   // The preferred edition was already requested above.
   if(mode!=='latest'&&mode!=='closed'){
    if(mode==='verified'||(html&&mounted&&(await loading)?.hasBrief65))return loading
    return first64
   }
   if(mode==='closed'&&closedState72&&!editions?.current('closed')&&!pressure()){
    const active72=closedState72
    const first=await Promise.race([openingClosed72(active72),loading.then(()=>editions?.initial68?.('closed'))])
    if(first&&active72===closedState72&&first===active72.slot&&!editions?.current('closed')&&!pressure())return first.reader
   }
   if(mode==='latest'&&enabled65&&ready68&&!editions?.current(mode)&&room20()&&!env.SFN_SALES_CHANNEL62&&env.SFN_REPORT60_AI_DISABLED!=='1'){
     const staged=await Promise.race([opening68(),loading.then(()=>editions?.initial68?.('latest'))])
     if(staged&&staged===front20())return staged.reader
    }
   await loading
   if(!editions)return null
   const ready=editions.current(mode)
   // Refresh requested above.
   return (ready||await (editions.initial68?.(mode)??editions.refresh(mode)))?.reader||null
  }
  const selected=pick()
  const wants72=mode==='latest'||mode==='closed'
  const read72=html&&(probe||wants72)
  let reader=await (read72?Promise.race([selected,new Promise(r=>{timer=setTimeout(()=>r('wait'),probe?5800:Math.max(0,Math.min(1600,4700-(Date.now()-entryStarted14))))})]):selected)
  clearTimeout(timer)
  if(!session.isLocalCurrent())return res.status(401).end()
  if(reader==='wait'){
   if(!await session.isCurrent()||!session.isLocalCurrent())return res.status(403).end()
   if(probe)return res.set('Cache-Control','private, no-store').status(202).end()
   return warming73(res,mode)
  }
  if(!reader&&html&&mounted&&mode){
   if(!await session.isCurrent()||!session.isLocalCurrent())return res.status(403).end()
   if(probe)return res.set('Cache-Control','private, no-store').status(503).end()
   return res.status(200).type('html').send('<!doctype html><html lang="ko"><meta charset=utf-8><title>배송 실적</title><p>새 판본의 '+(mode==='closed'?'마감 근거가 아직 확인되지 않았습니다.':'3센터 원장을 확인하지 못했습니다.')+'</p><a href="/opsmap/sales53?view=fixed">기준 실적 열기</a> · <a href="/opsmap/sales53?view=latest">잠정 포함 조회</a> · <a href="/opsmap/">지도로 돌아가기</a></html>')
  }
  if(!reader)return res.status(503).send('매출 자료를 확인할 수 없습니다. 잠시 후 다시 조회해 주세요.')

  const closed=editions?.current('closed')||closedState72?.slot,latest=editions?.current('latest')||front20()
  if(html&&wants72&&reader!==(mode==='closed'?closed:latest)?.reader)return res.set('Cache-Control','private, no-store').status(409).end()
  if(closedFast72.has(reader)&&(reader!==closed?.reader||pressure()))return res.status(409).end()
  if(fastReaders.has(reader)&&reader!==latest?.reader)return res.status(409).end()
  if(probe)return res.set('Cache-Control','private, no-store').status(await session.isCurrent()&&session.isLocalCurrent()?204:403).end()
  const active=reader===latest?.reader?latest:reader===closed?.reader?closed:null
  if(active?.bodyOnly15&&!html&&req.originalUrl.startsWith('/api/opsmap/sales53/saveBook')){
   if(!await session.isCurrent()||!session.isLocalCurrent())return res.status(403).end()
   return res.set('Cache-Control','private, no-store').status(503).json({error:'REPORT_ANALYSIS_PREPARING'})
  }

  const key=active?active.sync+'-'+approved62.sha+'-'+(active.gpt73?.digest?active.gpt73.digest+'-':'')+(active.verified?.responseSha||'server'):reader.hasBrief65?'direct-'+approved62.sha:'fixed-'+approved62.front
  res.locals.fixedAllowed72=!!active&&!active.verified&&env.SFN_REPORT60_AI_DISABLED!=='1'&&env.SFN_DISABLE_TOOBI61!=='1'
  res.locals.edition65={stamp:key,closed:closed?.status.through,latest:latest?.status.through}

  if(active?.status&&active.sync){
   const mode73=active===closed?'closed':'latest',s73=active.status
   if(s73.release&&s73.classificationSha&&s73.through&&s73.state){
    const starting=!editions?.current(mode73)||!!active.link
    res.locals.edition65.gathering73=starting
    if(html)res.locals.view73={mode:mode73,keys:[approved62.sha,active.sync,s73.release,s73.classificationSha,s73.state,s73.through],starting}
   }
  }

  if(passive&&!pressure()){
   void editions?.refresh('closed')
   if(latest)void editions?.refresh('latest')
  }
  if(!html&&req.get?.('X-Report-Edition')&&key!==req.get('X-Report-Edition')){
   if(!await session.isCurrent()||!session.isLocalCurrent())return res.status(403).end()
   return res.set('Cache-Control','no-store').status(409).json({error:'EDITION_REPLACED'})
  }
  if(html&&!probe&&(!mode||mode==='fixed')&&!mounted&&ready68&&!early68&&enabled65&&
     env.SFN_REPORT60_AI_DISABLED!=='1'&&!env.SFN_SALES_CHANNEL62){
   const generation=ready68
   res.once?.('finish',()=>{
    if(res.statusCode!==200||mounted||!loading||early68||ready68!==generation||pressure())return
    if(!session.canView||!session.isLocalCurrent())return
    void opening68()
   })
  }
  if(req.method==="POST"&&req.originalUrl==="/api/opsmap/sales53/open44"){
   const generation=loading
   res.locals.detail72=async scope=>{
    if(!await generation||loading!==generation||!session.isLocalCurrent())throw Error("STALE")
    await detail72?.(scope)
    if(loading!==generation||!session.isLocalCurrent())throw Error("STALE")
   }
  }
  return reader.handler(req,res,session)
 }
 // Internal-only capability. Never register a second HTTP endpoint on the report reader.
 let dataBusy73=false
 const cache73=new Map(),inner73=Symbol('authorized in serve73')
 if(enabled65)entry.data73=async(q,session,{stamp='',checked}={})=>{
  const no=(code,answer)=>({code,answer,evidence:[],unavailable:true})
  const denied=()=>no('FORBIDDEN','매출 열람 권한을 확인할 수 없습니다.')
  const busy=()=>no('BUSY','지도와 실적 조회 보호를 위해 계산을 보류했습니다. 잠시 후 다시 요청해 주세요.')
  const wait=()=>no('NOT_READY','요청한 판본의 원장 검증이 끝나지 않았습니다.')
  const stale=()=>no('EDITION_REPLACED','실적 판본이 바뀌었습니다. 새 대화에서 조회 조건을 다시 선택해 주세요.')
  // serve73 performs fresh authoritative checks at ingress, before AI and at final delivery.
  // Direct invocations still require the authority on every boundary. Recheck a queued
  // request if waiting for the report could have taken it beyond the initial admission.
  const started73=Date.now()
  const local=()=>!!session?.canView&&session.isLocalCurrent()&&session.expiresAt>Date.now()
  const allowed=async()=>local()&&(checked===inner73&&Date.now()-started73<1500||await session.isCurrent())&&local()
  try{
   if(!await allowed())return denied()
   const mode=q?.view
   if(!['latest','closed'].includes(mode)||typeof stamp!=='string'||stamp&&!/^[a-f0-9]{64}$/.test(stamp))return no('INVALID','마감 또는 잠정 실적을 선택해 주세요.')
   for(let i=0;i<80&&dataBusy73;i++)await new Promise(resolve=>setTimeout(resolve,40))
   if(dataBusy73||Date.now()<blockedUntil||pressure())return busy()
   dataBusy73=true
   try{
    if(!loading&&mode==='closed')demand73=mode
    const generation=initializeSignal()
    if(generation&&(q.productivityRank73===true||q.waitForEdition74===true)&&q.intent==='query73'&&!q.epoch&&!editions?.current(mode)){
     const cold=await Promise.race([generation.then(()=>!!editions?.current(mode)),new Promise(r=>setTimeout(()=>r(false),400))])
     if(!cold&&loading===generation&&!pressure()&&!editions?.current(mode))return no('WARMING73','마감 원장을 준비 중입니다.')
    }
    if(!generation||!await generation||!editions)return wait()
    const owner=editions
    if(q.waitForEdition74===true){
     q={...q};delete q.waitForEdition74
     if(!owner.current(mode)){
      void Promise.resolve(owner.initial68(mode)).catch(()=>{})
      return no('WARMING73','조회 원장을 준비 중입니다.')
     }
    }
    const x=owner.current(mode)||await owner.initial68(mode)
    if(!x?.reader?.prepared68||!x.sync||!x.status?.release||!x.status.classificationSha||mode==='closed'&&
      (x.status.state!=='MANAGEMENT'||x.status.confirmed!==x.status.through)||mode==='latest'&&x.status.state!=='PROVISIONAL')return wait()
    const id=createHash('sha256').update(JSON.stringify([approved62.sha,mode,x.sync,x.status.release,x.status.through,x.status.classificationSha])).digest('hex')
    const valid=()=>owner===editions&&generation===loading&&owner.current(mode)===x
    if(stamp&&id!==stamp||!valid())return stale()
    if(!await allowed())return denied()
    if(pressure()||memoryUsage.rss()>365*1048576)return busy()
    const key=createHash('sha256').update(JSON.stringify([session.sessionKey,id,{...q,epoch:''}])).digest('hex')
    const now=Date.now()
    for(const [k,x]of cache73)if(x.until<=now)cache73.delete(k)
    let result=cache73.get(key)?.result
    if(!result){
     const view=await x.reader.prepared68()
     if(!view?.data73)return wait()
     if(!valid()||view.revision!==x.status.release)return stale()
     if(!local())return denied()
     if(q.intent==='storeRank'||q.intent==='query73'){
      const rank=await owner.rank73(mode,x)
      const request=rank.bind(q)
      if(!local()||!valid())return stale()
      const raw=await view.data73(request)
      if(!local()||!valid())return stale()
      result=await rank.resolve(raw,()=>session.readMap73?.({fixed73:false,history73:false}))
     }else result=await view.data73(q)
    }
    if(!await allowed())return denied()
    if(!valid())return stale()
    if(!result?.answer||!Array.isArray(result.evidence))return wait()
    if(!result.unavailable&&session.sessionKey&&!(q.intent==='query73'&&(q.pins||q.axis==='store'))&&JSON.stringify(result).length<(q.productivityRank73===true?28000:12000)){
     if(cache73.size>=24)cache73.delete(cache73.keys().next().value)
     cache73.set(key,{result,until:Math.min(session.expiresAt,now+(q.productivityRank73===true?600000:180000))})
    }
    return {...result,edition:id,report:'/opsmap/sales53?view='+mode,source:(mode==='closed'?'관리마감':'잠정')+' · '+x.status.through}
   }finally{dataBusy73=false}
  }catch{return session?.canView?no('UNAVAILABLE','원장과 조회 조건을 대조하지 못해 계산을 중단했습니다.'):denied()}
 }

 if(enabled65)entry.prepare65=async head=>{
  check(await initializeSignal()&&editions)
  return editions.prepared(head)
 }
 return entry
}

// Independent previously verified close summary. Trusted material must be provided by release builder.
const previousClose=(()=>{
const hex=/^[0-9a-f]{64}$/
const date=/^\d{4}-\d{2}-\d{2}$/
const digest=b=>createHash('sha256').update(b).digest('hex')
const safe=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const fail=()=>{throw Error('VERIFIED_CLOSE_HELD')}
const reqValid=(req)=>{const u=new URL(req.originalUrl,'https://local.invalid');return req.method==='GET'&&u.pathname==='/opsmap/sales53'&&!req.get?.('X-Report-Ready')&&[...u.searchParams.keys()].every(k=>k==='view')&&u.searchParams.getAll('view').length<=1&&(!u.searchParams.get('view')||u.searchParams.get('view')==='closed')}
// Trusted release pin supplied by deployment, not from HTTP, local envelope, or request.
// open() must exclusively read bounded local ciphertext and use existing authenticated decryption.
// No local artifact is created by this reader. No network/archive fallback.
function previousClose({pin,open,readSealed,loadCurrent,hasCurrent,pressure}){
 if(!pin||![pin.cipherSha,pin.plainSha,pin.sync,pin.classification,pin.release,pin.proof].every(x=>hex.test(x))||!date.test(pin.through)||!Number.isFinite(Date.parse(pin.collectedAt))||!Number.isSafeInteger(pin.size)||pin.size<1||pin.size>1048576)fail()
 pin=Object.freeze({...pin})
 const valid=()=>!pressure()&&!hasCurrent()&&Date.now()>=Date.parse(pin.collectedAt)&&Date.now()-Date.parse(pin.collectedAt)<72*3600*1000
 const text=(x,n)=>typeof x==='string'&&x.length>0&&x.length<=n
 async function serve(req,res,session){
  if(!reqValid(req)||!valid())return false
  const until14=Math.min(session.expiresAt,session.idleExpiresAt??session.expiresAt,res.locals?.staffSession?.idleExpiresAt??session.expiresAt)
  if(!Number.isFinite(until14)||until14<=Date.now()||!session.canView||!session.isLocalCurrent()||!await session.isCurrent()||!session.isLocalCurrent()){
   res.status(403).end();return true
  }
  if(!valid())return false
  // Initiate the original verified restore, before waiting for its sealed front.
  Promise.resolve().then(loadCurrent).catch(()=>{})
  let raw,body
  try{
   const cipher=await readSealed(pin.size)
   if(!Buffer.isBuffer(cipher)||cipher.length!==pin.size||digest(cipher)!==pin.cipherSha)fail()
   raw=await open(cipher,pin)
   if(!Buffer.isBuffer(raw)||raw.length>1048576||digest(raw)!==pin.plainSha)fail()
   const x=JSON.parse(raw)
   if(x.schema!==1||x.state!=='MANAGEMENT'||x.confirmed!==pin.through||x.through!==pin.through||x.collectedAt!==pin.collectedAt||x.sync!==pin.sync||x.classification!==pin.classification||x.release!==pin.release||x.proof!==pin.proof||!text(x.scope,100)||!Array.isArray(x.rows)||!x.rows.length||x.rows.length>80)fail()
   if(!x.rows.every(r=>Array.isArray(r)&&r.length===2&&text(r[0],120)&&text(r[1],300)))fail()
   body='<main data-expires="'+String(until14)+'"><h1>이전 마감 요약</h1><p><strong>기준일 '+safe(x.through)+'</strong> · '+safe(x.scope)+' · 원천 수집 '+safe(x.collectedAt)+'</p><p role="status">최신 마감을 확인 중입니다. 준비되면 상세 조회와 다운로드가 가능한 전체 리포트로 자동 전환합니다.</p><table><tbody>'+x.rows.map(r=>'<tr><th scope="row">'+safe(r[0])+'</th><td>'+safe(r[1])+'</td></tr>').join('')+'</tbody></table><p><a id="retry" href="/opsmap/sales53?view=closed">최신 리포트 열기</a> · <a href="/opsmap/sales53?view=latest">잠정 포함 조회</a> · <a href="/opsmap/">지도</a></p></main>'
  }catch{return false}finally{if(Buffer.isBuffer(raw))raw.fill(0)}
  if(session.expiresAt<=Date.now()||!session.isLocalCurrent()||!await session.isCurrent()||!session.isLocalCurrent()){res.status(403).end();return true}
  if(!valid()||!session.canView||until14<=Date.now())return false
  const js='('+poll.toString()+')()',css='body{background:#f3f6fb;font:15px/1.65 system-ui,sans-serif;color:#162e4c;max-width:48rem;margin:7vh auto;padding:16px;word-break:keep-all}main{background:white;border:1px solid #dde5f0;border-radius:18px;padding:clamp(18px,4vw,36px)}h1{font-size:24px;margin:0}p{color:#506682}strong{color:#152d50}p[role=status]{background:#eff5ff;color:#24489d;padding:12px;border-radius:10px}table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}th,td{padding:15px 0;border-bottom:1px solid #dee6f1}th{text-align:left}td{text-align:right;font-weight:600}a{color:#184ab4}p:last-child{margin-bottom:0}@media(max-width:560px){body{margin:0 auto}th,td{display:block;text-align:left;padding:6px 0}th{border:0;padding-top:15px}td{padding-bottom:15px}}',hash=x=>createHash('sha256').update(x).digest('base64')
  res.set('Cache-Control','private, no-store').set('Content-Security-Policy',"default-src 'none';base-uri 'none';frame-ancestors 'none';script-src 'sha256-"+hash(js)+"';style-src 'sha256-"+hash(css)+"';connect-src 'self';form-action 'none'").status(200).type('html').send('<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>검증된 마감 실적</title><style>'+css+'</style>'+body+'<script>'+js+'</script></html>')
  return true
 }
 return serve
}
async function poll(){
 const status=document.querySelector('[role=status]'),url=document.getElementById('retry').href
 let stopped=false,ctrl
 const main=document.querySelector('main')
 const hide=()=>{main.hidden=true;stopped=true;ctrl?.abort()}
 const expiry=Number(main.dataset.expires)
 if(!Number.isFinite(expiry)||expiry<=Date.now()){hide();return}
 setTimeout(hide,Math.min(2147483647,expiry-Date.now()))
 addEventListener('pagehide',hide)
 addEventListener('pageshow',e=>{if(e.persisted)location.reload()})
 document.addEventListener('visibilitychange',()=>{if(document.hidden)hide();else if(stopped)location.reload()})
 if(document.hidden){hide();return}
 let suspended=document.hidden
 document.addEventListener('visibilitychange',()=>{if(document.hidden)suspended=true})
 const cutoff74=expiry
 let errors74=0,stale74=0,stage74='',tries74=0
 const hard74=Date.now()+420000
 const record74=r=>{
   if(!r||[429,500,502,503,504].includes(r.status))return ++errors74>=6
   errors74=0
   const stage=r.headers.get('X-Report-Stage')||'build'
   if(stage!==stage74){stage74=stage;stale74=0}
   return ++stale74>=40
 }
 const check=async()=>{
  ctrl=new AbortController()
  const id=setTimeout(()=>ctrl.abort(),9500)
  try{
   const r=await fetch(url,{cache:'no-store',credentials:'same-origin',redirect:'error',signal:ctrl.signal,headers:{'X-Report-Ready':'1'}})
   if(stopped)return true
   if([401,403].includes(r.status)){main.textContent='세션이 만료되었거나 접근 권한이 없습니다. 지도에서 다시 로그인해 주세요.';return true}
   if(r.status===204&&!document.hidden){location.replace(url);return true}
   if(record74(r))return 'exhausted'
   if(![202,204,409,429,500,502,503,504].includes(r.status))return true
  }catch{if(record74(null))return 'exhausted'}finally{clearTimeout(id)}
 }
 for(;!stopped&&Date.now()<Math.min(hard74,cutoff74)&&tries74<64;){
  await new Promise(r=>setTimeout(r,Math.min(6500,700+stale74*450+errors74*1200)))
  if(stopped||Date.now()>=Math.min(hard74,cutoff74))break
  tries74++
  if(document.hidden)continue
  const result74=await check();if(result74==='exhausted')break;if(result74)return
 }
 if(stopped)return
 status.textContent='최신 판본을 아직 확인하지 못했습니다. 기준일은 그대로입니다. 최신 리포트를 다시 확인해 주세요.'
 if(!document.hidden&&suspended){await check();return}
 if(document.hidden)document.addEventListener('visibilitychange',async()=>{if(!document.hidden&&!stopped)await check()},{once:true})
}
return Object.assign(previousClose,{safe,poll,reqValid})
})()

const summaryPin14=Object.freeze({"sync":"4ae80149da0e52b7f2d43314760044d8cdf3edc696f35c297bc5616918bec10f","classification":"81980ad203361f8cb359eafadef41d7e9340dd56eeee26ed5b691aa92d2d8839","release":"ea79523e6cea406fd0c891024e802041f62a4964ea3dd8b44fdc095eb828c8c6","proof":"441636222be134703a4be2aced24c6bde5ff633a2e6064f49ee9f588fb1fb168","through":"2026-12-31","collectedAt":"2027-01-01T06:23:11+09:00","cipherSha":"480a63d2d7ee10b0d87504ce2f3939f8805f97b3b2b386ad78c28974a2dfe5ba","plainSha":"519269bc7bd43b996863e5a44f0ed8ad47af906ec315ea82e3dd403c417559d2","size":1212})
function openSummary14(cipher,secret){
 const key=Buffer.from(hkdfSync('sha256',secret,'reader60.1','verified-management-summary-14',32))
 try{
  const a=createDecipheriv('aes-256-gcm',key,cipher.subarray(0,12))
  a.setAuthTag(cipher.subarray(12,28))
  a.setAAD(Buffer.from('verified-management-summary-14'))
  return Buffer.concat([a.update(cipher.subarray(28)),a.final()])
 }finally{key.fill(0)}
}

function overview74(env,analysis=false){
 const token74=env.OPSMAP_PRIMARY_ARCHIVE_READ_TOKEN
 const repo65='mingu0702-droid/freshon-cache',ref65='review/manager-history-data',prefix65='manager-history/v1/integrated65/'
 const hash65=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
 const day65=(d,n)=>new Date(Date.parse(d)+n*86400000).toISOString().slice(0,10)
 const check65=v=>{if(!v)throw Error('REPORT_OVERVIEW')}
 const file74=prefix65+(analysis?'report74/analysis-v1.bin':'report74/verified.bin')
const policy74='daily-route-stop-74.1'
const sha74=b=>createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex')
const fields74=['amount','assigned','vehicles','stops']
const sum74=xs=>fields74.map((_,i)=>xs.reduce((s,x)=>s+x[i],0))
function periods74(days,through){
 const week=day65(through,-((new Date(through).getUTCDay()+6)%7))
 const out={}
 for(const [kind,lo] of Object.entries({day:through,week,month:through.slice(0,7)+'-01',year:through.slice(0,4)+'-01-01',priorDay:day65(through,-7),priorWeek:day65(week,-7)})){
  const hi=kind.startsWith('prior')?day65(through,-7):through
  if(!days[lo])continue
  const groups=[[],[],[]]
  for(let d=lo;d<=hi;d=day65(d,1)){
   check65(!!days[d],'GAP')
   for(let i=0;i<3;i++)groups[i].push(days[d][i].v)
  }
  const c=groups.map(sum74)
  out[kind]={lo,hi,values:[sum74(c),...c]}
 }
 return out
}
function verified74(envelope){
 const x=envelope?.doc
 if(analysis){
  check65(x?.policy==='analysis-v1'&&hash65(x)===envelope.digest&&x.expert73?.items?.length===16&&x.through===x.expert73.through&&hash65(x.supplement)===x.supplementSha&&x.supplement.basis.inputSha===x.inputSha&&x.supplement.basis.closureSha===x.closureSha&&Buffer.byteLength(JSON.stringify(x))<256000)
  return x
 }
 check65(x?.policy===policy74&&hash65(x)===envelope.digest&&x.confirmed<=x.through&&Date.parse(x.created)<=Date.now()+60000,'VERSION')
 for(const [d,rows] of Object.entries(x.days)){
  check65(rows.length===3&&rows.every(r=>/^[0-9a-f]{64}$/.test(r.page)&&r.v.length===4&&r.v.every(n=>Number.isSafeInteger(n)&&n>=0)&&r.v[0]>=r.v[1]),'VALUES')
 }
 for(const [key,date] of [['closed',x.confirmed],['latest',x.through]])check65(hash65(periods74(x.days,date))===hash65(x[key])&&x[key].day.hi===date,'RECONCILE')
 return x
}

 let flight,validUntil=0,last
 async function get(){
  const url='https://api.github.com/repos/'+repo65+'/contents/'+file74+'?ref='+encodeURIComponent(ref65)
  const r=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(2200),headers:{Authorization:'Bearer '+token74,'User-Agent':'opsmap-report'}})
  check65(r.ok&&r.url===url&&!r.redirected)
  const chunks=[];let n=0
  for await(const b of r.body){n+=b.length;check65(n<900000);chunks.push(b)}
  const item=JSON.parse(Buffer.concat(chunks)),blob=Buffer.from(item.content,'base64')
  check65(item.type==='file'&&item.path===file74&&blob.length===item.size&&item.size<500000&&sha74(blob)===item.sha)
  const b64=env.OPSMAP_SHADOW_POSTAL_ASSET_KEY_B64
   const raw=Buffer.from(b64||'','base64')
 check65(raw.length===32&&raw.toString('base64')===b64,'CONFIG')
 const key=Buffer.from(hkdfSync('sha256',raw,'opsmap/primary/manager-history/v1','sfn-sales65/ledger/pages-v1',32))
 raw.fill(0)

  try{
   const d=createDecipheriv('aes-256-gcm',key,blob.subarray(0,12))
   d.setAAD(Buffer.from(prefix65+file74));d.setAuthTag(blob.subarray(12,28))
   return verified74(JSON.parse(gunzipSync(Buffer.concat([d.update(blob.subarray(28)),d.final()]),{maxOutputLength:2000000})))
  }finally{key.fill(0)}
 }
 return async()=>{
  if(Date.now()<validUntil)return last
  if(!flight)flight=get().then(x=>{
   check65(!last||x.confirmed>=last.confirmed&&x.through>=last.through&&Date.parse(x.created)>=Date.parse(last.created))
   last=x;validUntil=Date.now()+60000;return x
  }).catch(()=>{validUntil=Date.now()+20000;return last}).finally(()=>{flight=null})
  // Show an explicitly dated verified copy during a single-flight refresh.
  return last||flight
 }
}

async function serveMorning74(req,res,session,x,mode){
 const {safe,poll}=previousClose
 const until14=Math.min(session.expiresAt,session.idleExpiresAt??session.expiresAt,res.locals?.staffSession?.idleExpiresAt??session.expiresAt)
 const latest=mode==='latest',panel=x[mode],label=latest&&x.through!==x.confirmed?'잠정':'관리마감'
 const fmt=n=>n.toLocaleString('ko-KR')
 if(!session.canView||!session.isLocalCurrent()||!await session.isCurrent()||!session.isLocalCurrent()||!(until14>Date.now())){res.status(403).end();return true}
 const list=[]
 for(const [k,name] of [['week','주간'],['day','일간'],['month','월간'],['year','연간']]){
  const s=panel[k];if(!s)continue
  const p=panel[k==='week'?'priorWeek':k==='day'?'priorDay':'none']
  list.push('<tr><th colspan="2">'+name+' · '+safe(s.lo)+' ~ '+safe(s.hi)+(p?' / 비교 '+safe(p.lo)+' ~ '+safe(p.hi):'')+'</th></tr>')
  s.values.forEach(([a,b,v,n],i)=>{
   const delta=p?a-p.values[i][0]:0
   list.push('<tr><th>'+['전체','오산','영남','호남'][i]+'</th><td>'+fmt(a)+'원'+(p?' ('+(delta>0?'+':'')+fmt(delta)+'원)':'')+'<br>'+fmt(v)+'호차 · '+fmt(n)+'착'+(v?' · '+(n/v).toFixed(2)+'착/호차 · '+fmt(Math.round(b/v))+'원/호차':'')+'</td></tr>')
  })
 }
 const body='<main data-expires="'+String(until14)+'"><h1>'+label+' 실적 요약</h1><p><strong>기준일 '+safe(panel.day.hi)+'</strong> · 전체 판매유형 · 저장본 '+safe(new Date(Date.parse(x.created)+32400000).toISOString().slice(0,16).replace('T',' '))+' KST</p><p role="status">저장된 실적입니다. 최신 판본을 확인한 뒤 전체 리포트로 자동 전환합니다.</p><p><a id="retry" href="/opsmap/sales53?view='+mode+'">전체 리포트 열기</a> · <a href="/opsmap/sales53?view='+(latest?'closed':'latest')+'">'+(latest?'관리마감':'잠정 포함')+'</a> · <a href="/opsmap/">지도</a></p><table><tbody>'+list.join('')+'</tbody></table></main>'
  const js='('+poll.toString()+')()',css='body{background:#f3f6fb;font:15px/1.65 system-ui,sans-serif;color:#162e4c;max-width:48rem;margin:7vh auto;padding:16px;word-break:keep-all}main{background:white;border:1px solid #dde5f0;border-radius:18px;padding:clamp(18px,4vw,36px)}h1{font-size:24px;margin:0}p{color:#506682}strong{color:#152d50}p[role=status]{background:#eff5ff;color:#24489d;padding:12px;border-radius:10px}table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}th,td{padding:15px 0;border-bottom:1px solid #dee6f1}th{text-align:left}td{text-align:right;font-weight:600}a{color:#184ab4}p:last-child{margin-bottom:0}@media(max-width:560px){body{margin:0 auto}th,td{display:block;text-align:left;padding:6px 0}th{border:0;padding-top:15px}td{padding-bottom:15px}}',hash=x=>createHash('sha256').update(x).digest('base64')
  res.set('Cache-Control','private, no-store').set('Content-Security-Policy',"default-src 'none';base-uri 'none';frame-ancestors 'none';script-src 'sha256-"+hash(js)+"';style-src 'sha256-"+hash(css)+"';connect-src 'self';form-action 'none'").status(200).type('html').send('<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>배송·생산성 리포트</title><style>'+css+'</style>'+body+'<script>'+js+'</script></html>')

 return true
}
