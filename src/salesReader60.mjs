// No imports of the business engine on the staff path. Pins come from this deploy, not from a response.
import { constrainedMemory,memoryUsage } from 'node:process'
import { Worker,workerData,isMainThread,parentPort } from 'node:worker_threads'
import { mkdtempSync,writeFileSync,mkdirSync } from 'node:fs'
import { join,dirname } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createHash,createDecipheriv,hkdfSync } from 'node:crypto'
import { gunzipSync } from 'node:zlib'
// Protect the map under cgroup pressure. Only an active report worker may be retired.
const limit=()=>Math.min(constrainedMemory()||Infinity,512*1048576)
const pressure=()=>memoryUsage.rss()>limit()-40*1048576
const commit='05af0895ea03bfceddfaaafea53467f2f061d4b1'
const expected='683b9c53bc280ffb636ec68b146128e7a68ad0af8da971d0cb29292ff6722819'
const runtimeCommit='2800cf464441f7ffea02fbad824b66fd7640142c'
const runtime='90d0e3822cfadac7df4f065300c95b944546c8c2f15d81324b5c3e396573d9a9'
const oldRuntime='f3854d21684af2081e50222d914292f8a55f8fc534ad96abd48e55e4011e7cef'
const origin='https://api.github.com/repos/mingu0702-droid/freshon-cache'
const check=x=>{if(!x)throw Error('READER_NOT_VERIFIED')}
const moduleAt=(root,file)=>import(pathToFileURL(join(root,file)).href)
async function unpack({root,transport,secret,prior=false}){
 const url=origin+'/contents/reader60/runtime.bin?ref='+runtimeCommit
 const refUrl=prior?origin+'/contents/reader60/runtime.bin?ref='+commit:url
 const response=await transport(refUrl,{headers:{Accept:'application/vnd.github.raw+json'},signal:AbortSignal.timeout(15000)})
 check(response.status===200&&!response.redirected&&(!response.url||response.url===refUrl))
 const parts=[]
 let n=0
 for await(const chunk of response.body){n+=chunk.length;check(n<=1048576);parts.push(chunk)}
 const buf=Buffer.concat(parts)
 const k=hkdfSync('sha256',secret,'reader60.1','supplement',32)
 const decrypt=createDecipheriv('aes-256-gcm',k,buf.subarray(0,12))
 decrypt.setAAD(Buffer.from('reader60-runtime'))
 decrypt.setAuthTag(buf.subarray(12,28))
 const code=Buffer.concat([decrypt.update(buf.subarray(28)),decrypt.final()])
 check(createHash('sha256').update(code).digest('hex')===(prior?oldRuntime:runtime))
 const entries=JSON.parse(gunzipSync(code,{maxOutputLength:4194304}))
 const dir=mkdtempSync(join(root,'runtime-'))
 for(const [name,src] of Object.entries(entries)){
  check((name==='package.json'||/^(?:src|public\/opsmap\/sales|scripts)\/[a-zA-Z0-9_./-]+\.(?:mjs|js|json|css)$/.test(name))&&!name.includes('..'))
  const path=join(dir,name)
  mkdirSync(dirname(path),{mode:0o700,recursive:true})
  writeFileSync(path,src,{flag:'wx',mode:0o600})
 }
 return dir
}
export async function restore60({root,secret,transport,disableAI,disableEdition}){
 // An unavailable or disabled edition falls back to the verified reader on the same ledger.
 const args={root,secret,transport}
 const original=()=>unpack({...args,prior:true})
 const dir=(disableAI||disableEdition)?await original():await unpack(args).catch(()=>{
  console.warn('REPORT_EDITION_FALLBACK')
  return original()
 })
 const {fetchReader60}=await moduleAt(dir,'scripts/t60/restoreFetch60.mjs')
 const {openReader60}=await moduleAt(dir,'scripts/t60/restoreReader60.mjs')
 const {archive}=await fetchReader60({transport,commit,expected,secret,destination:root})
 const opened=await openReader60({archive,root:join(root,'verified'),secret,disableAI,expected})
 return {dir,config:opened.config,through:opened.through}
}
if(!isMainThread&&workerData?.readerMount60){
 const {token,root,disableAI,disableEdition}=workerData
 const secret=Buffer.from(workerData.secret)
 const transport=(url,o)=>{
  check(url===origin||url.startsWith(origin+'/'))
  return fetch(url,{...o,method:'GET',redirect:'error',headers:{...o.headers,Authorization:'Bearer '+token,'User-Agent':'opsmap-report-read'}})
 }
 try{parentPort.postMessage(await restore60({root,secret,transport,disableAI,disableEdition}))}
 catch{parentPort.postMessage({failed:true})}
 finally{secret.fill(0);workerData.secret.fill(0)}
}
function boot60(options){
 return new Promise((resolve,reject)=>{
  const worker=new Worker(new URL(import.meta.url),{workerData:{readerMount60:true,...options},env:{},resourceLimits:{maxOldGenerationSizeMb:94,maxYoungGenerationSizeMb:8}})
  const pressureWatch=setInterval(()=>{ if(pressure())worker.terminate().catch(()=>{}) },250)
  const fail=()=>reject(Error('READER_UNAVAILABLE'))
  const timer=setTimeout(()=>{worker.terminate().catch(()=>{});fail()},240000)
  worker.once('message',x=>x?.config?resolve(x):fail())
  worker.once('error',fail)
  worker.once('exit',()=>{clearTimeout(timer);clearInterval(pressureWatch);fail()})
 })
}
export function host60(env=process.env,boot=boot60){
 if(env.SFN_REPORT60_ENABLED!=='1')return
 const secret=Buffer.from(env.SFN_READER60_KEY||'','base64')
 const token=env.OPSMAP_PRIMARY_ARCHIVE_READ_TOKEN
 if(!token||secret.length!==32||!env.OPSMAP_SALES53_ACCOUNTS_JSON){console.warn('REPORT_60_NOT_CONFIGURED');return}
 let root,loading,blockedUntil=0,failures=0
 async function initialize(){
  root??=mkdtempSync(join(process.cwd(),'.report60-'))
  const {dir,config}=await boot({root,token,secret,disableAI:env.SFN_REPORT60_AI_DISABLED==='1',disableEdition:env.SFN_DISABLE_TOOBI61==='1'})
  const {isolatedSales53}=await moduleAt(dir,'scripts/bind53.mjs')
  let watch,expiry
  const release=()=>{
   clearInterval(watch);clearTimeout(expiry)
   reader.close();loading=undefined
   blockedUntil=Date.now()+30000
   console.warn('REPORT_60_MEMORY_PAUSE')
  }
  const reader=isolatedSales53({...config,view:Buffer.from(config.view),reviewSelections:false},()=>{
   // Stop monitoring when the idle report worker has retired.
   watch??=setInterval(()=>{if(pressure())release()},200).unref()
   clearTimeout(expiry);expiry=setTimeout(()=>{clearInterval(watch);watch=undefined},150000).unref()
  })
  return reader
 }
 return async(req,res,session)=>{
  if(!session.canView||!session.isLocalCurrent())return res.status(403).end()
  if(Date.now()<blockedUntil||pressure())return res.status(503).send('매출 자료 연결을 재확인하고 있습니다. 잠시 후 다시 조회해 주세요.')
  loading??=initialize().catch(()=>{
    failures++;blockedUntil=Date.now()+Math.min(900000,30000*2**Math.min(5,failures-1))
    loading=undefined
    console.warn('REPORT_60_RESTORE_HELD')
    return null
  })
  const html=req.method==='GET'&&req.originalUrl.startsWith('/opsmap/sales53')
  let timer
  const reader=await (html?Promise.race([loading,new Promise(r=>{timer=setTimeout(()=>r('wait'),2500)})]):loading)
  clearTimeout(timer)
  if(!session.isLocalCurrent())return res.status(401).end()
  if(reader==='wait')return res.status(202).type('html').send('<!doctype html><html lang="ko"><meta charset="UTF-8"><meta http-equiv="refresh" content="4"><title>관리자 리포트</title><p>검증된 매출 자료를 불러오는 중입니다. 준비되면 자동으로 열립니다.</p></html>')
  if(!reader)return res.status(503).send('매출 자료를 확인할 수 없습니다. 잠시 후 다시 조회해 주세요.')
  return reader.handler(req,res,session)
 }
}
