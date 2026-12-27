import {createHmac,randomBytes} from 'node:crypto'
const url='/api/opsmap/sales53/'
export const reportReadNames53=Object.freeze(['business55','fetch53','site53','annual','trend','residual41','saveBook','overview41','read43','open44','annual45','read46'])
const rpc=new Set(reportReadNames53)
function guard53(ticket,ttl){
 const prefix='/api/opsmap/sales53/'
 // Keep the document masked until a current session is confirmed. Compute
 // the lease on a monotonic clock, independent of the browser's time zone
 // and wall-clock offset. Replies from an earlier lease cannot reopen it.
 const clock=()=>globalThis.performance?.now()??Date.now()
 let closed=false,timer,epoch=0,verification=0,until=0,deadline=0,checked=0,checking=false,watch
 document.documentElement.style.visibility='hidden'
 function purge(){
 if(closed)return
 closed=true;clearTimeout(timer);clearInterval(watch)
 document.documentElement.style.visibility='hidden'
 document.body?.replaceChildren()
 window.stop()
 location.replace('/opsmap/')
 }
 function request(name,args){
 if(closed)throw Error('세션 종료')
 const owner=epoch,started=clock()
 return fetch(prefix+name,{signal:name==='session'&&AbortSignal.timeout?AbortSignal.timeout(10000):undefined,credentials:'same-origin',cache:'no-store',redirect:'error',method:args?'POST':'GET',headers:{'X-Report-Session':ticket,...(args?{'Content-Type':'application/json'}:{})},body:args?JSON.stringify({args}):undefined})
 .then(async r=>{
 if([401,403,409].includes(r.status)||closed){purge();throw Error('세션 종료')}
 if(!r.ok)throw Error('조회 실패')
 const data=await r.json()
 if(closed||data.ticket!==ticket){purge();throw Error('다시 로그인하세요')}
 if(owner!==epoch)throw Error('세션 재확인 중')
 const now=clock(),remaining=data.until-data.serverNow-(now-started)
 if(!Number.isFinite(remaining)||remaining<=0)throw Error('세션 재확인 필요')
 if(data.until>until){
 until=data.until
 deadline=now+remaining
 clearTimeout(timer);timer=setTimeout(expire,Math.min(remaining,2147483647))
 }
 if(now>=deadline)throw Error('세션 재확인 필요')
 checked=now
 return data.value
 })
 }
 for(const id of RPC_NAMES)window[id]=(...args)=>request(id,args)
 const verify=async()=>{
 if(closed)return
 const owner=epoch,check=++verification
 document.documentElement.style.visibility='hidden'
 try{await request('session');if(owner===epoch&&check===verification&&!closed&&!document.hidden&&clock()<deadline)document.documentElement.style.visibility=''}
 catch{if(owner===epoch&&check===verification)purge()}
 }
 // Revalidate an idle, visible report even if entitlement is revoked in another session.
 // A session check is read-only. It never renews the staff idle lease.
 watch=setInterval(async()=>{
 if(closed||checking||document.hidden||clock()-checked<60000)return
 checking=true
 const owner=epoch,check=verification
 try{await request('session')}catch{if(owner===epoch&&check===verification&&!document.hidden)purge()}
 finally{checking=false}
 },10000)
 addEventListener('focus',verify)
 addEventListener('pageshow',e=>{if(e.persisted)location.replace('/opsmap/')})
 addEventListener('pagehide',()=>{closed=true;document.documentElement.style.visibility='hidden';document.body?.replaceChildren();clearTimeout(timer);clearInterval(watch)})
 addEventListener('storage',e=>{if(e.key==='opsmap.session53')purge()})
 if('BroadcastChannel' in window){
 const channel=new BroadcastChannel('map-staff-session')
 channel.onmessage=e=>{if(['logout','logout-pending','session-changed'].includes(e.data))purge()}
 }
 document.addEventListener('visibilitychange',()=>{
 verification++
 document.documentElement.style.visibility='hidden'
 if(!document.hidden)verify()
 })
 addEventListener('DOMContentLoaded',()=>{
 document.body.dataset.session53='active'
 if(!document.hidden)verify()
 })
 window.printAllowed53=async()=>{
 const owner=epoch
 try{return await request('print53',[])&&owner===epoch&&!closed&&!document.hidden&&document.documentElement.style.visibility!=='hidden'&&clock()<deadline}
 catch{return false}
 }
 function expire(){
 if(closed)return
 epoch++;until=deadline=0
 document.documentElement.style.visibility='hidden'
 if(!document.hidden)verify()
 }
 if(ttl>0)timer=setTimeout(expire,Math.min(ttl,2147483647))
}
// No route receives an approval or mutation capability. Caller is the existing staff middleware.
export function createSales53Handler({load,generation=()=>'',onReport59}){
 const key=randomBytes(32)
 let pending,version
 const runtime=()=>{
 if(pending)return pending
 const opening=Promise.resolve().then(load).then(async a=>{
 if(a.preview!==false)throw Error('REVIEW_ONLY')
 const api=new Map()
 await a.attach53({route(){},on(){},exposeFunction:(id,fn)=>{if(rpc.has(id))api.set(id,fn)}})
 if(api.size!==rpc.size)throw Error('REPORT_BINDINGS')
 return {api,document:a.document,release:a.revision}
 }).catch(e=>{if(pending===opening)pending=undefined;throw e})
 return pending=opening
 }
 return async function sales53(req,res,session){
 res.set({'Cache-Control':'private, no-store, max-age=0','Pragma':'no-cache','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY'}).vary('Cookie')
 const deny=(n=403)=>res.status(n).end()
 try{
 if(!session?.canView||!session.sessionKey||!session.isLocalCurrent())return deny()
 const next=generation()
 if(next!==version){version=next;pending=undefined}

 const ticket=createHmac('sha256',key).update(JSON.stringify([session.sessionKey,version])).digest('hex')
 const until=Number(res.locals.staffSession?.idleExpiresAt||session.expiresAt)
 if(!Number.isFinite(until)||until<=0)return deny()
 // A publication or logout can finish while the durable check is pending.
 // Make the last check synchronously, immediately before committing a reply.
 const current=()=>session.isLocalCurrent()&&next===version&&next===generation()
 const route=req.originalUrl.split('?')[0]
 if(req.method==='GET'&&['/opsmap/sales53','/opsmap/sales53/'].includes(route)){
 const doc=(await runtime()).document
 if(!await session.isCurrent()||!current())return deny()
 const script='('+guard53.toString().replace('RPC_NAMES',JSON.stringify([...rpc]))+')('+JSON.stringify(ticket)+','+Math.max(0,until-Date.now())+')'
 return res.type('html').set('Content-Security-Policy',"default-src 'none'; base-uri 'none'; frame-ancestors 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; form-action 'none'").send(
 doc.replace(/<head([^>]*)>/i,h=>h+'<script>'+script+'</script>').replace('function print53(){if(canExport53())window.print()}','async function print53(){const owner=seq;if(canExport53()&&await printAllowed53()&&owner===seq&&canExport53())window.print()}'))
 }
 if(req.get('X-Report-Session')!==ticket)return deny()
 const id=route.slice(url.length)
 if(!route.startsWith(url))return deny(404)
 if(req.method==='GET'&&id==='session')return !await session.isCurrent()||!current()?deny():res.json({ticket,until,serverNow:Date.now(),value:true})
 const args=req.body?.args
 if(req.method!=='POST'||!Array.isArray(args)||args.length>2)return deny(400)
 if(['saveBook','print53'].includes(id)&&!session.canDownload)return deny()
 if(!rpc.has(id)&&id!=='print53')return deny(404)
 const step=onReport59&&({business55:'report',saveBook:'excel',print53:'print'})[id]
 const run=id==='print53'&&!step?null:await runtime()
 if(step){
  // Browser print approval is observable here. PDF rendering is client-side.
  const request=randomBytes(32).toString('hex')
  const emit=(state,status)=>{
   try{Promise.resolve(onReport59({step,state,status,request,release:run.release})).catch(()=>{})}catch{}
  }
  emit('START')
  res.once('finish',()=>emit(res.statusCode===200?'DONE':'FAILED',
   res.statusCode===200?(id==='print53'?'AUTHORIZED_PRINT':'RESPONSE_FINISHED'):'UNAVAILABLE'))
  res.once('close',()=>{if(!res.writableFinished)emit('FAILED','RESPONSE_CLOSED')})
 }
 const value=id==='print53'?true:await run.api.get(id)(...args)
 if(!await session.isCurrent()||!current())return deny()
 res.json({ticket,until,serverNow:Date.now(),value})
 }catch{if(!res.headersSent)deny(503)}
 }
}
