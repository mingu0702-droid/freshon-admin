import {projectedRange} from './managerProjection.mjs'
import {digest} from './salesPacket.mjs'
import {sha,validateInput} from './managerContract.mjs'
import {createCipheriv,createDecipheriv,randomBytes} from 'node:crypto'
import {gzipSync,gunzipSync} from 'node:zlib'
const root='manager-history/v1/views/',pointer=root+'active-v2.bin'
const check=x=>{if(!x)throw Error('RELEASE')}
const path=id=>{check(/^[0-9a-f]{64}$/.test(id));return root+id+'.bin'}
// Use a separate summary key from the source key. The display service cannot open the source journal.
export function releaseStore(git,key){
 const encode=(name,x)=>{
  const iv=randomBytes(12),c=createCipheriv('aes-256-gcm',key,iv)
  c.setAAD(Buffer.from(name))
  const body=Buffer.concat([c.update(gzipSync(JSON.stringify(x))),c.final()])
  return Buffer.concat([iv,c.getAuthTag(),body])
 }
 function decode(name,b){
  check(b&&b.length>=28&&b.length<=4194304)
  const d=createDecipheriv('aes-256-gcm',key,b.subarray(0,12))
  d.setAAD(Buffer.from(name));d.setAuthTag(b.subarray(12,28))
  return JSON.parse(gunzipSync(Buffer.concat([d.update(b.subarray(28)),d.final()]),{maxOutputLength:16777216}))
 }
 const inspect=async()=>{
  const head=await git.inspect('mingu0702-droid/freshon-cache','review/manager-history-data')
  check(head.private===true&&head.deploys===false&&head.sha)
  return head.sha
 }
 const read=(rev,f)=>git.read('mingu0702-droid/freshon-cache',rev,f)
 async function open(base,rev,candidate){
  const ref=candidate??decode(pointer,await read(rev,pointer))
  check(base.version===ref.base)
  const readObject=async id=>{
   const bytes=await read(rev,path(id))
   check(sha(bytes)===id)
   return decode('view-part',bytes)
  }
  const delta=await readObject(ref.outline)
  check(delta.end===ref.end&&delta.version===ref.version)
  const removed=new Set(delta.replaced)
  const replaced=(date,center)=>removed.has(date+'/'+center)
  const index={end:delta.end,prepared:delta.prepared,
   months:[...base.index.months.filter(m=>m.end<=delta.cut&&!m.dates.some(d=>replaced(d,m.center))),...delta.months],
   summary:[...base.index.summary.filter(d=>d.date<=delta.cut&&!replaced(d.date,d.center)),...delta.summary]}
  const blocks=new Map(),pending=new Map()
  async function load(id){
   if(!blocks.has(id)){
    if(!pending.has(id))pending.set(id,readObject(id).finally(()=>pending.delete(id)))
    const data=await pending.get(id)
    if(blocks.size>=2)blocks.delete(blocks.keys().next().value)
    blocks.set(id,data)
   }
   return blocks.get(id)
  }
  return {version:ref.version,index,ref,read:async r=>{
   if(r[0]!=='patch')return base.read(r)
   const data=(await load(delta.parts[r[1]]))[r[1]]
   check('b-'+digest(data)===r[1]);return data
  },input:async kind=>{
   const item=await readObject(ref.ai[kind])
   check(item.source===ref.version&&item.packet.kind===kind&&item.check===digest([ref.version,item.packet]))
   validateInput(item.packet)
   return item
  }}
 }
 async function publish(base,view,files,cut,expected){
  const rev=await inspect()
  check(rev===expected)
  const prior=await read(rev,pointer)
  const index=files.read(view.ref)
  check('view-'+digest(index)===view.ref&&index.base===base.version&&index.version===view.version)
  const corrections=Object.entries(index.corrections||{})
  for(const [k,c] of corrections){
   check(k===c.date+'/'+c.center&&/^01[123]$/.test(c.center)&&c.source==='FreshOn MIS'&&
    [c.evidence,c.day,c.previousDay].every(v=>/^[0-9a-f]{64}$/.test(v))&&c.day!==c.previousDay)
   const rows=index.summary.filter(x=>x.date===c.date&&x.center===['오산','영남','호남'][+c.center-11])
   check(rows.length===1&&rows[0].amount===c.amount&&rows[0].contribution==='change-'+c.date+'-'+c.center+'-'+c.day)
  }
  let reuse={}
  if(prior){
   const p=decode(pointer,prior)
   if(p.version===view.version)return rev
   check(p.base===base.version&&(p.end<index.end||p.end===index.end&&Object.values(index.corrections||{}).some(x=>x.previous===p.version)))
   const bytes=await read(rev,path(p.outline))
   check(sha(bytes)===p.outline)
   reuse=decode('view-part',bytes).parts
  }
  const blobs=new Map()
  const put=x=>{
   const b=encode('view-part',x),id=sha(b)
   check(b.length<=4194304&&digest(decode('view-part',b))===digest(x))
   blobs.set(path(id),b);return id
  }
  const replaced=Object.values(index.corrections||{}).map(x=>x.date+'/'+['오산','영남','호남'][+x.center-11])
  const delta={cut,end:index.end,version:view.version,prepared:index.prepared,parts:{},replaced,
   months:index.months.filter(m=>m.end>cut||m.scopes?.['[]']?.[0]?.[0]==='patch'||m.dates.some(d=>replaced.includes(d+'/'+m.center))||!base.index.months.some(b=>b.center===m.center&&b.start===m.start&&b.end===m.end&&b.end<=cut)),
   summary:index.summary.filter(d=>d.date>cut||replaced.includes(d.date+'/'+d.center))}
  function group(refs){
   refs=refs.filter(r=>{
    check(r[0]==='patch')
    if(!reuse[r[1]])return true
    delta.parts[r[1]]=reuse[r[1]]
    return false
   })
   if(!refs.length)return
   const block={}
   for(const r of refs){
    check(r[0]==='patch')
    const x=files.read(r[1])
    check('b-'+digest(x)===r[1]);block[r[1]]=x
   }
   const id=put(block)
   for(const k of Object.keys(block))delta.parts[k]=id
  }
  group(Object.values(delta.prepared))
  for(const m of delta.months){
   const outline=[],details=[]
   for(const [a,b,c] of Object.values(m.scopes)){
    outline.push(a,b);details.push(...Object.values(c))
   }
   if(outline.length)group(outline)
   if(details.length)group(details)
  }
  const ai={}
  for(const kind of ['day','week','month','year','cumulative']){
   const item=files.read(view.inputs[kind])
   check(item.source===view.version&&item.check===digest([view.version,item.packet])&&item.packet.kind===kind)
   validateInput(item.packet)
   ai[kind]=put(item)
  }
  const obj={version:view.version,end:index.end,base:base.version,outline:put(delta),ai,previous:rev}
  const branch='review/manager-history-data',repo='mingu0702-droid/freshon-cache'
  const staged=await git.commitIfHead(repo,branch,rev,blobs)
  check(staged)
  for(const [f,b] of blobs)check(b.equals(await read(staged,f)))
  const trial=await open(base,staged,obj)
  const centers=[...new Set(index.summary.map(x=>x.center))]
  check(centers.length===3)
  for(const scope of [...centers.map(c=>[c]),centers]){
   const actual=await projectedRange({...trial.index,prepared:{}},trial.read,'2023-01-01',index.end,scope)
   const rows=index.summary.filter(x=>scope.includes(x.center))
   check(!actual.missing&&!actual.mixed&&actual.observations===rows.length)
   for(const k of ['amount','assigned','excluded','pending','stops','vehicles']){
    check(actual.a[k]===rows.reduce((sum,row)=>sum+row[k],0))
   }
  }
  for(const kind of Object.keys(ai))await trial.input(kind)
  const next=await git.commitIfHead(repo,branch,staged,new Map([[pointer,encode(pointer,obj)]]))
  check(next&&digest(decode(pointer,await read(next,pointer)))===digest(obj))
  return next
 }
 // Sidecar follows the verified base revision, with no writes to its active pointer.
 const side='manager-history/v1/naver-v6/'
 async function publishNaver(candidate,files,rev){
  const {version,refs,packets}=candidate
  check(/^[a-f0-9]{64}$/.test(version)&&refs.length&&Object.keys(packets).length===5)
  check(await inspect()===rev)
  const repo='mingu0702-droid/freshon-cache',branch='review/manager-history-data'
  const name=side+version+'.bin'
  const existing=await read(rev,name)
  if(existing){check(digest(decode(name,existing))===digest(candidate));return rev}
  const changes=new Map()
  const priorName=side+'last.bin'
  const saved=await read(rev,priorName)
  const priorIds=new Set(saved?decode(priorName,saved):[])
  const ids=[...refs,...Object.values(packets),...Object.values(candidate.summaries)]
  for(const ref of ids){
   check(/^naver-(block|packet)-[a-f0-9]{64}$/.test(ref))
   if(priorIds.has(ref))continue
   const data=files.read(ref),p=side+ref+'.bin'
   const prior=await read(rev,p)
   if(prior)check(digest(decode(p,prior))===digest(data))
   else changes.set(p,encode(p,data))
  }
  const staged=changes.size?await git.commitIfHead(repo,branch,rev,changes):rev
  check(staged)
  for(const [p,b] of changes)check(b.equals(await read(staged,p)))
  const next=await git.commitIfHead(repo,branch,staged,new Map([[name,encode(name,candidate)],[priorName,encode(priorName,ids)]]))
  check(next&&digest(decode(name,await read(next,name)))===digest(candidate))
  return next
 }
 async function retrieveNaver(version,rev){
  check(/^[a-f0-9]{64}$/.test(version))
  const name=side+version+'.bin',b=await read(rev,name)
  if(!b)return null
  const candidate=decode(name,b)
  check(candidate.version===version)
  const ids=new Set([...candidate.refs,...Object.values(candidate.packets),...Object.values(candidate.summaries)])
  return {candidate,async get(ref){
   check(ids.has(ref)&&/^naver-(block|packet)-[a-f0-9]{64}$/.test(ref))
   const p=side+ref+'.bin'
   return decode(p,await read(rev,p))
  }}
 }
 return {retrieve:(base,rev)=>open(base,rev),publish,publishNaver,retrieveNaver}
}
