import {gzipSync,gunzipSync} from 'node:zlib'
import {createCipheriv,createDecipheriv,randomBytes} from 'node:crypto'

// Inject a read-pinned private Git client. No network client, credentials, branch creation
// or deployment is configured by this module. Each transaction gets a new instance.
export async function privateBranch({git,key,seed,branch='review/manager-history-data'}){
 const repo='mingu0702-droid/freshon-cache'
 if(branch!=='review/manager-history-data'||!Buffer.isBuffer(key)||key.length!==32)throw Error('SCOPE')
 const base=await git.inspect(repo,branch)
 if(!base.private||base.deploys||base.deploys!==false||!base.sha||base.defaultBranch===branch)throw Error('PRIVATE_REQUIRED')
 const queued=new Map()
 const root='manager-history/v1/index.bin'
 const check=p=>{if(!/^manager-history\/v1\/\d{4}-\d{2}\/01[123]\/(detail|summary|analysis-input)\/[0-9a-f]{64}\.gz$/.test(p))throw Error('PATH')}
 const encode=(path,plain)=>{
  if(plain.length>4194304)throw Error('SIZE')
  const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv)
  cipher.setAAD(Buffer.from(path))
  const data=Buffer.concat([cipher.update(plain),cipher.final()])
  return Buffer.concat([iv,cipher.getAuthTag(),data])
 }
 const decode=(path,data)=>{
  if(data.length>4194332||data.length<28)throw Error('SIZE')
  const decipher=createDecipheriv('aes-256-gcm',key,data.subarray(0,12))
  decipher.setAAD(Buffer.from(path));decipher.setAuthTag(data.subarray(12,28))
  return Buffer.concat([decipher.update(data.subarray(28)),decipher.final()])
 }
 const parse=(path,b)=>JSON.parse(gunzipSync(decode(path,b),{maxOutputLength:16777216}))
 let head,checkpoint,month
 const buf=await git.read(repo,base.sha,root)
 if(buf===null&&seed&&base.sha===seed.baseVersion&&seed.version===seed.baseVersion){
  if(!seed.totals||!seed.days||!seed.months||!seed.recent)throw Error('SEED')
  head=seed
 }
 else if(buf===null&&base.empty===true)head={version:null,days:{},totals:{}}
 else {
  const current=parse(root,buf)
  if(current.format===2){
   month=current.month
   if(!/^20\d\d-\d\d$/.test(month))throw Error('MONTH')
   const path='manager-history/v1/checkpoints/'+month+'.bin'
   checkpoint=parse(path,await git.read(repo,base.sha,path))
   if(checkpoint.version!==current.checkpoint)throw Error('CHAIN')
   head={...checkpoint,...current}
   for(const k of ['days','totals','months'])head[k]={...checkpoint[k],...current[k]}
  }else head=current
 }
 return {
  revision:base.sha,head:()=>head,
  async putImmutable(path,plain){
   check(path)
   const old=queued.get(path)??await git.read(repo,base.sha,path)
   if(old!==null){
    if(!decode(path,old).equals(plain))throw Error('IMMUTABLE')
    queued.set(path,old)
    return
   }
   if(queued.size>=3)throw Error('LIMIT')
   queued.set(path,encode(path,plain))
  },
  async read(path){
   check(path)
   return decode(path,queued.get(path)??await git.read(repo,base.sha,path))
  },
  async swap(expected,next){
   if(head.version!==expected||queued.size!==3)return false
   if(head.corrections&&!next.corrections)next={...next,corrections:head.corrections}
   const files=new Map(queued)
   let current=next
   if(next.baseVersion){
    const latest=Object.keys(next.days).sort().at(-1).slice(0,7)
    if(month!==latest){
     const path='manager-history/v1/checkpoints/'+latest+'.bin'
     if(await git.read(repo,base.sha,path)!==null)throw Error('EXISTS')
     checkpoint={...head}
     for(const k of ['format','month','checkpoint'])delete checkpoint[k]
     files.set(path,encode(path,gzipSync(JSON.stringify(checkpoint))))
    }
    current={...next,format:2,month:latest,checkpoint:checkpoint.version}
    for(const k of ['days','totals','months']){
     current[k]=Object.fromEntries(Object.entries(next[k]).filter(([id,v])=>!Object.hasOwn(checkpoint[k],id)||checkpoint[k][id]!==v&&JSON.stringify(checkpoint[k][id])!==JSON.stringify(v)))
    }
   }
   files.set(root,encode(root,gzipSync(JSON.stringify(current))))
   const sha=await git.commitIfHead(repo,branch,base.sha,files)
   if(!sha)return false
   for(const [path,blob] of files)if(!blob.equals(await git.read(repo,sha,path)))throw Error('READBACK')
   return true
  }
 }
}
