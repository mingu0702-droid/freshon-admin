import {createCipheriv,createDecipheriv,hkdfSync,randomBytes} from 'node:crypto'
import {gzipSync,gunzipSync} from 'node:zlib'
import {need} from './common.mjs'
const repo='mingu0702-droid/freshon-cache',branch='review/manager-history-data',file='manager-history/v1/integrated73/journal.bin'
const api='https://api.github.com/repos/'+repo,location='/contents/'+file,bind=Buffer.from([repo,branch,file].join('/'))
export function store73({ledgerKey,token,read=token}){
 const secret=Buffer.from(ledgerKey||'','base64')
 need(secret.length===32&&read,'STORAGE_CONFIG')
 const key=Buffer.from(hkdfSync('sha256',secret,bind,'GPT73/journal/1',32));secret.fill(0)
 let checked=false
 async function call(suffix,body,missing=false){
  const credential=body?token:read
  need(credential,'READ_ONLY')
  const res=await fetch(api+suffix,{method:body?'PUT':'GET',body:body?JSON.stringify(body):undefined,
   redirect:'error',signal:AbortSignal.timeout(8500),headers:{Authorization:'Bearer '+credential,Accept:'application/vnd.github+json','Content-Type':'application/json','Cache-Control':'no-cache'}})
  if(missing&&res.status===404)return null
  need(res.ok,res.status===409||res.status===422?'CONFLICT':'JOURNAL_HTTP')
  return res.json()
 }
 async function verify(){
  if(checked)return
  const r=await call('')
  need(r.private===true&&!r.archived&&r.full_name===repo&&r.default_branch!==branch,'PRIVATE')
  checked=true
 }
 async function load(create=false){
  await verify()
  const r=await call(location+'?ref='+encodeURIComponent(branch),null,true)
  if(!r){
   if(!create)return
   const prior=await call('/commits?sha='+encodeURIComponent(branch)+'&per_page=1&path='+encodeURIComponent(file))
   need(Array.isArray(prior)&&prior.length===0,'JOURNAL_MISSING')
   return {doc:{version:1,runs:[],picks:{}}}
  }
  need(r.type==='file'&&r.path===file&&r.encoding==='base64'&&r.size<950000&&/^[a-f0-9]{40}$/.test(r.sha))
  const b=Buffer.from(r.content,'base64'),d=createDecipheriv('aes-256-gcm',key,b.subarray(0,12))
  d.setAAD(bind);d.setAuthTag(b.subarray(12,28))
  const doc=JSON.parse(gunzipSync(Buffer.concat([d.update(b.subarray(28)),d.final()]),{maxOutputLength:6000000}))
  need(doc?.version===1&&Array.isArray(doc.runs)&&doc.picks&&doc.runs.every(z=>Number.isSafeInteger(z.max)&&z.max>0&&Number.isSafeInteger(z.debit)&&z.debit>=0&&z.day&&z.id),'JOURNAL_DATA')
  return {doc,sha:r.sha}
 }
 async function save({doc,sha}){
  await verify()
  const iv=randomBytes(12),enc=createCipheriv('aes-256-gcm',key,iv)
  enc.setAAD(bind)
  const bytes=Buffer.from(JSON.stringify(doc))
  need(bytes.length<5800000)
  const data=Buffer.concat([enc.update(gzipSync(bytes)),enc.final()])
  need(data.length<940000)
  const content=Buffer.concat([iv,enc.getAuthTag(),data]).toString('base64')
  const r=await call(location,{message:'Persist verified summary transaction',branch,content,...(sha?{sha}:{})})
  const check=await load()
  need(check?.sha===r.content?.sha&&JSON.stringify(check.doc)===bytes.toString(),'JOURNAL_CONFIRM')
  return check
 }
 return {load,save,close:()=>key.fill(0)}
}
