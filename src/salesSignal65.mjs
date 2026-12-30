// Isolated trigger. Never accepts a query, a file path, a credential or a report from the caller.
import {createHmac,timingSafeEqual,randomBytes,createCipheriv,createDecipheriv,hkdfSync} from 'node:crypto'
import {gzipSync,gunzipSync} from 'node:zlib'
export const route65='/internal/opsmap/scheduled-sync/sales65'
export const collector65='https://freshon-admin-stage-preview-template.onrender.com'
export const reader65='https://freshon-admin-1.onrender.com'
export const demand65=(ok,code='INVALID')=>{if(!ok)throw Error(code)}
const kst=t=>new Date(t+32400000).toISOString()
const matching=(sig,key,x)=>typeof sig==='string'&&/^[0-9a-f]{64}$/.test(sig)&&timingSafeEqual(Buffer.from(sig,'hex'),sign(key,x))
const sign=(key,x)=>createHmac('sha256',key).update(JSON.stringify(x)).digest()
const derive=(env,tag)=>{
 const b=Buffer.from(env.OPSMAP_SHADOW_POSTAL_ASSET_KEY_B64||'','base64')
 demand65(b.length===32)
 return Buffer.from(hkdfSync('sha256',b,'opsmap/sales65/prepare/v1',tag,32))
}
const recent=(t,now,lo)=>{
 if(!Number.isSafeInteger(t)||Math.abs(now-t)>150000)return false
 const local=kst(t),m=local.slice(11,16)
 return local.slice(0,10)===kst(now).slice(0,10)&&m>=lo&&m<'08:00'&&new Date(t+32400000).getUTCDay()!==0
}
export function allowClock65(x,clock,now=Date.now()){
 return !!(x&&Object.keys(x).length===2&&recent(x.at,now,'07:15')&&clock.secret?.length>=32&&clock.scheduleId&&clock.executorHash&&
 matching(x.mac,clock.secret,['sales65-ready-v1',clock.scheduleId,clock.executorHash,x.at,collector65+route65]))
}
// Separate, expiring commissioning check. The normal scheduler contract stays unchanged.
export const pinned73='af889af484be05418ee56a9e5c9b3fcff47940813f8b0855a58362b18fbe638d'
const deadline73=Date.parse('2026-12-31T06:00:00+09:00')
export const window73=(t=Date.now())=>Number.isSafeInteger(t)&&t>=deadline73-21600000&&t<deadline73
export const initialStart73=()=>window73()&&Date.now()+300000<deadline73
export function makeInitial73(env,head){
 demand65(initialStart73())
 const x={at:Date.now(),head,nonce:randomBytes(16).toString('hex'),trigger:'INITIAL_CHECK',inputSha:pinned73}
 x.mac=sign(derive(env,'initial-73'),request(x)).toString('hex')
 return x
}
const request=x=>x.trigger==='INITIAL_CHECK'?['sales73-initial-v1',x.at,x.head,x.nonce,reader65+route65,x.trigger,x.inputSha]:['sales65-stage-v1',x.at,x.head,x.nonce,reader65+route65]
export function makeCall65(env,head,at=Date.now()){
 const x={at,head,nonce:randomBytes(16).toString('hex')}
 x.mac=sign(derive(env,'notify'),request(x)).toString('hex')
 return x
}
export function openCall65(x,env,now=Date.now()){
 if(x?.trigger==='INITIAL_CHECK'){
  demand65(Object.keys(x).length===6&&x.inputSha===pinned73&&window73(now)&&window73(x.at)&&Math.abs(now-x.at)<=150000&&
   typeof x.head==='string'&&/^[a-f0-9]{40}$/.test(x.head)&&typeof x.nonce==='string'&&/^[a-f0-9]{32}$/.test(x.nonce)&&matching(x.mac,derive(env,'initial-73'),request(x)))
  return x.head
 }
 demand65(x&&Object.keys(x).length===4&&recent(x.at,now,'06:00')&&/^[a-f0-9]{40}$/.test(x.head)&&/^[a-f0-9]{32}$/.test(x.nonce)&&matching(x.mac,derive(env,'notify'),request(x)))
 return x.head
}
const aad=x=>Buffer.from(JSON.stringify(request(x)))
export function reply65(env,x,body){
 const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',derive(env,'envelope'),iv)
 cipher.setAAD(aad(x))
 const data=Buffer.from(JSON.stringify(body))
 demand65(data.length<940000,'LIMIT')
 const ct=Buffer.concat([cipher.update(gzipSync(data)),cipher.final()])
 return Buffer.concat([iv,cipher.getAuthTag(),ct])
}
export function unpack65(env,x,b){
 demand65(b.length>28&&b.length<980000)
 const c=createDecipheriv('aes-256-gcm',derive(env,'envelope'),b.subarray(0,12))
 c.setAAD(aad(x));c.setAuthTag(b.subarray(12,28))
 return JSON.parse(gunzipSync(Buffer.concat([c.update(b.subarray(28)),c.final()]),{maxOutputLength:940000}))
}
export function mountSales65(app,express,env,reader){
 if(!reader?.prepare65||env.RENDER_EXTERNAL_URL!==reader65)return
 let running=false,last=0
 const seen=new Set()
 app.post(route65,express.json({limit:'1kb',inflate:false}),async(req,res)=>{
  res.set('Cache-Control','no-store')
  const x=req.body
  try{openCall65(x,env);demand65(!seen.has(x.nonce))}catch{return res.status(403).end()}
  if(running||Date.now()-last<20000)return res.status(429).end()
  if(seen.size>=64)seen.delete(seen.values().next().value)
  seen.add(x.nonce);running=true;last=Date.now()
  try{
   let data=await reader.prepare65(x.head)
   if(x.trigger==='INITIAL_CHECK')demand65(window73()&&data?.ready===true&&data.head===x.head&&data.inputSha===pinned73&&data.through==='2026-12-29')
   if(data?.expert73&&Buffer.byteLength(JSON.stringify(data))>=940000){
    const {expert73,...original}=data;data=original
    console.warn('REPORT_73 EXPERT_SIZE_HELD')
   }
   return res.status(200).type('application/octet-stream').send(reply65(env,x,data))
  }catch{console.warn('REPORT_65 PREPARE_HELD');return res.status(503).end()}
  finally{running=false}
 })
}
