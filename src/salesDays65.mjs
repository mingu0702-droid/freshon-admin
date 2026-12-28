// Restricted, append-only payloads. The active index is replaced by CAS after remote verification.
import {createHash,createCipheriv,createDecipheriv,hkdfSync,randomBytes} from 'node:crypto'
import {gzipSync,gunzipSync} from 'node:zlib'
export const repo65='mingu0702-droid/freshon-cache',ref65='review/manager-history-data',prefix65='manager-history/v1/integrated65/'
const api='https://api.github.com/repos/'+repo65
export const hash65=b=>createHash('sha256').update(Buffer.isBuffer(b)?b:JSON.stringify(b)).digest('hex')
export const today65=()=>new Date(Date.now()+32400000).toISOString().slice(0,10)
export const day65=(day,n)=>new Date(Date.parse(day)+n*86400000).toISOString().slice(0,10)
export function check65(x,code='INVALID'){if(!x)throw Error('LEDGER65_'+code)}
export function codec65(b64){
 const raw=Buffer.from(b64||'','base64')
 check65(raw.length===32&&raw.toString('base64')===b64,'CONFIG')
 const key=Buffer.from(hkdfSync('sha256',raw,'opsmap/primary/manager-history/v1','sfn-sales65/ledger/pages-v1',32))
 raw.fill(0)
 return {seal(path,obj){
  const iv=randomBytes(12),c=createCipheriv('aes-256-gcm',key,iv)
  c.setAAD(Buffer.from(prefix65+path))
  const data=Buffer.concat([c.update(gzipSync(JSON.stringify(obj))),c.final()])
  return Buffer.concat([iv,c.getAuthTag(),data])
 },open(path,blob){
  const d=createDecipheriv('aes-256-gcm',key,blob.subarray(0,12))
  d.setAAD(Buffer.from(prefix65+path));d.setAuthTag(blob.subarray(12,28))
  return JSON.parse(gunzipSync(Buffer.concat([d.update(blob.subarray(28)),d.final()]),{maxOutputLength:8*1024*1024}))
 },close(){key.fill(0)}}
}
export function remote65({read,write,fetchImpl=fetch}){
 check65(read&&(!write||write!==read),'ROLE')
 let checked=false
 async function api65(uri,data,optional=false){
  const url=api+uri
  const r=await fetchImpl(url,{redirect:'error',signal:AbortSignal.timeout(15000),method:data?'PUT':'GET',
    headers:{'User-Agent':'opsmap-sales65',Authorization:'Bearer '+(data?write:read),Accept:'application/vnd.github+json',...(data?{'Content-Type':'application/json'}:{})},
    ...(data?{body:JSON.stringify(data)}:{})})
  check65(!r.redirected&&(!r.url||r.url===url),'LOCATION')
  if(optional&&r.status===404)return null
  check65(r.ok,r.status===409||r.status===422?'CHANGED':'HTTP'+r.status)
  const parts=[];let size=0
  for await(const p of r.body){size+=p.length;check65(size<1650000,'LIMIT');parts.push(p)}
  return JSON.parse(Buffer.concat(parts))
 }
 async function path(name){
  check65(/^(?:head|p-[a-f0-9]{64})\.bin$/.test(name))
  if(!checked){const r=await api65('');check65(r.private&&r.full_name===repo65,'PRIVATE');checked=true}
  return '/contents/'+prefix65+name
 }
 async function get(name){
  const item=await api65(await path(name)+'?ref='+encodeURIComponent(ref65),null,true)
  if(!item)return null
  check65(item.type==='file'&&item.path===prefix65+name&&item.encoding==='base64','FILE')
  let data=Buffer.from(item.content,'base64')
  check65(/^[a-f0-9]{40}$/.test(item.sha)&&item.size<980000,'BLOB_SIZE')
  if(data.length!==item.size||createHash('sha1').update('blob '+data.length+'\0').update(data).digest('hex')!==item.sha){
   const exact=await api65('/git/blobs/'+item.sha)
   check65(exact.sha===item.sha&&exact.encoding==='base64','REF')
   data=Buffer.from(exact.content,'base64')
  }
  check65(item.size===data.length&&createHash('sha1').update('blob '+data.length+'\0').update(data).digest('hex')===item.sha,'BLOB')
  return {id:item.sha,data}
 }
 async function put(name,data,id){
  check65(write&&data.length<980000&&(!id||name==='head.bin'),'ACCESS')
  await api65(await path(name),{message:'Persist verified dispatch increment',branch:ref65,content:data.toString('base64'),...(id?{sha:id}:{})})
 }
 return {get,put}
}
export const centers65=['011','012','013']
const hex=s=>/^[a-f0-9]{64}$/.test(s)
const iso65=x=>typeof x==='string'&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString()===x
export const driverDigest65=event=>event.driverProof?hash65(event.driverProof):null
// A matching id alone is not a closed center. Timestamps refer to the authenticated KST morning slot.
export function validCycle65(cycle,now=Date.now()){
 if(!cycle||cycle.verified!==true||!hex(cycle.id)||!/^20\d\d-\d\d-\d\d$/.test(cycle.date)||!iso65(cycle.started))return false
 const start=Date.parse(cycle.date+'T06:00:00+09:00'),issued=Date.parse(cycle.started)
 return issued>=start&&issued<start+3600000&&issued<=now
}
export function closed65(value,date,ref,now=Date.now()){
 const cycle=value.runs?.[ref?.cycleDate]
 return !!(ref&&validCycle65(cycle,now)&&cycle.date===ref.cycleDate&&cycle.id===ref.cycle&&cycle.date>date&&
  iso65(ref.at)&&ref.at>=cycle.started&&Date.parse(ref.at)<=now&&Date.parse(ref.at)<Date.parse(cycle.date+'T15:00:00.000Z'))
}
export function ledger65(io,codec){
 const pointer='head.bin'
 async function read(name){
  const r=await io.get(name)
  if(!r)return null
  const value=codec.open(name,r.data)
  if(name!==pointer)check65(name==='p-'+hash65(value)+'.bin','PAGE')
  return {value,id:r.id}
 }
 async function head(){
  const r=await read(pointer)
  if(!r)return {id:null,value:{v:1,days:{},runs:{}}}
  check65(r.value.v===1&&r.value.days&&r.value.runs,'INDEX')
  for(const [d,refs] of Object.entries(r.value.days)){
   check65(/^20\d\d-\d\d-\d\d$/.test(d)&&day65(d,0)===d&&Object.keys(refs).every(c=>centers65.includes(c)&&hex(refs[c].page)),'SCOPE')
  }
  return r
 }
 async function page(d,c,ref){
  check65(hex(ref.page),'REF')
  const obj=(await read('p-'+ref.page+'.bin'))?.value
  check65(obj&&obj.date===d&&obj.center===c&&obj.version===ref.version,'SCOPE')
  return obj
 }
 async function save(value,id){
  await io.put(pointer,codec.seal(pointer,value),id)
  const r=await head()
  check65(hash65(r.value)===hash65(value),'READBACK')
  return r
 }
 async function publish(events,cycle){
  const r=await head(),obj=r.value,prev=hash65(obj)
  if(cycle){
   check65(validCycle65(cycle)&&cycle.date===today65(),'CYCLE')
   const prior=obj.runs[cycle.date]
   check65(!prior||!validCycle65(prior)||prior.id===cycle.id&&prior.started===cycle.started,'CYCLE_CHANGED')
  }
  let linked=false
  for(const event of events){
   const {date:d,center:c,version,observedAt}=event
   check65(centers65.includes(c)&&/^20\d\d-\d\d-\d\d$/.test(d)&&day65(d,0)===d&&d<=today65()&&hex(version)&&
    iso65(observedAt)&&Date.parse(observedAt)<=Date.now()&&
    (event.payload?.data?.length>0||event.proof&&hash65(event.proof)===version||event.noDispatch?.verified===true),'SOURCE')
   const old=(obj.days[d]??={})[c]
   const pageId=hash65(event),name='p-'+pageId+'.bin'
   const closing=cycle&&cycle.date>d&&observedAt>=cycle.started&&!event.noDispatch
   if(cycle)check65(closing,'CYCLE_SCOPE')
   if(old&&old.at>=observedAt){
    check65(old.at!==observedAt||old.page===pageId,'COLLISION')
    if(old.at>observedAt||!closing||closed65(obj,d,old))continue
   }
   const digest=event.payload?hash65(event.payload.data):version
   const driverDigest=driverDigest65(event)
   const changed=old?.digest!==digest||(old?.driverDigest??null)!==driverDigest
   if(!changed&&(!closing||closed65(obj,d,old)))continue
   if(!await read(name))await io.put(name,codec.seal(name,event))
   const ref={version,page:pageId,at:observedAt,digest,prior:(old?.page===pageId?old.prior:old?.page)||null,
     ...(driverDigest?{driverDigest}:{}),revision:(old?.revision||0)+Number(changed),
     ...(closing?{cycle:cycle.id,cycleDate:cycle.date}:{})}
   check65(hash65(await page(d,c,ref))===pageId,'REMOTE_VERIFY')
   obj.days[d][c]=ref
   if(closing)linked=true
  }
  if(linked)obj.runs[cycle.date]=cycle
  if(hash65(obj)===prev)return r
  return save(obj,r.id)
 }
 return {head,page,publish}
}