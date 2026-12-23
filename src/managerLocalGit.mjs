import {promisify} from 'node:util'
import {execFile,execFileSync} from 'node:child_process'
import {randomBytes,createCipheriv,createDecipheriv} from 'node:crypto'
import {readFileSync,writeFileSync,readdirSync,mkdirSync,linkSync,unlinkSync,existsSync} from 'node:fs'
import {join} from 'node:path'
import {gzipSync,gunzipSync} from 'node:zlib'
import {digest} from './salesPacket.mjs'
const check=v=>{if(!v)throw Error('ISOLATION')}
export function localGit(dir,review=false){
 const run=async args=>(await promisify(execFile)('git',['-C',dir,...args],{windowsHide:true,encoding:'buffer',maxBuffer:8388608})).stdout
 const stats={reads:0,readBytes:0,writes:0,writeBytes:0,commits:0}
 const git=(args,input,env={})=>execFileSync('git',['-C',dir,'-c','core.hooksPath=NUL','-c','user.name=Review','-c','user.email=review@localhost',...args],{input,stdio:['pipe','pipe','pipe'],env:{...process.env,...env},maxBuffer:8388608})
 const str=(...a)=>git(a).toString().trim()
 check(!str('remote')&&str('rev-parse','--is-bare-repository')==='true')
 const ref=review?'refs/heads/ai-review':'refs/heads/isolated'
 const valid=k=>review?/^long-v4\/(?:manifest|(?:periods|input\/(?:day|week|month|year|cumulative))\/\d{4}-\d\d-\d\d-[a-f0-9]{12})\.json$/.test(k):/^manager-history\/v1\/[a-z0-9./-]+$/.test(k)&&!k.includes('..')
 return {stats,inspect:()=>({sha:str('rev-parse',ref),private:true,deploys:false}),
  async read(_,rev,path){
   check(/^[a-f0-9]{40}$/.test(rev)&&valid(path))
   stats.reads++
   if(!(await run(['ls-tree',rev,'--',path])).length)return null
   const b=await run(['cat-file','blob',rev+':'+path]);stats.readBytes+=b.length;return b
  },
  commitIfHead(_,branch,rev,blobs){
   check(branch===(review?'review/ai':'review/manager-history-data')&&/^[a-f0-9]{40}$/.test(rev))
   const env={GIT_INDEX_FILE:join(dir,randomBytes(12).toString('hex')+'.index')}
   try{
    git(['read-tree',rev],null,env)
    for(const [path,buf] of blobs){
     check(valid(path))
     const hash=git(['hash-object','-w','--stdin'],buf).toString().trim()
     git(['update-index','--add','--cacheinfo','100644',hash,path],null,env)
     stats.writes++;stats.writeBytes+=buf.length
    }
    const tree=git(['write-tree'],null,env).toString().trim()
    const sha=str('commit-tree',tree,'-p',rev,'-m','isolated review')
    git(['update-ref',ref,sha,rev])
    stats.commits++
    return sha
   }finally{if(existsSync(env.GIT_INDEX_FILE))unlinkSync(env.GIT_INDEX_FILE)}
  }}
}
// Only an approved, durable, private working directory can be used. No authentication material is queued.
export function sealedFiles(dir,key){
 mkdirSync(dir,{recursive:true,mode:0o700})
 const path=id=>{check(/^[a-zA-Z0-9_-]+$/.test(id));return join(dir,id+'.sealed')}
 function read(id,binary=false){
  const b=readFileSync(path(id)),d=createDecipheriv('aes-256-gcm',key,b.subarray(0,12))
  d.setAAD(Buffer.from(id));d.setAuthTag(b.subarray(12,28))
  const plain=Buffer.concat([d.update(b.subarray(28)),d.final()])
  return binary?plain:JSON.parse(gunzipSync(plain,{maxOutputLength:16777216}))
 }
 function put(id,data,binary=false){
  const file=path(id)
  if(!existsSync(file)){
   const tmp=file+'.'+randomBytes(10).toString('hex')
   const iv=randomBytes(12),c=createCipheriv('aes-256-gcm',key,iv)
   c.setAAD(Buffer.from(id))
   const buf=Buffer.concat([c.update(binary?data:gzipSync(JSON.stringify(data))),c.final()])
   writeFileSync(tmp,Buffer.concat([iv,c.getAuthTag(),buf]),{flag:'wx',mode:0o600})
   try{linkSync(tmp,file)}catch(e){if(e.code!=='EEXIST')throw e}finally{unlinkSync(tmp)}
  }
  check(binary?read(id,true).equals(data):digest(read(id))===digest(data))
  return id
 }
 return {putBinary:(id,data)=>put(id,data,true),readBinary:id=>read(id,true),put:(id,data)=>put(id,data),read:id=>read(id),has:id=>existsSync(path(id)),enqueue(day){return put(day.date+'-'+day.center+'-'+digest(day),day)},
  peek(){const f=readdirSync(dir).filter(x=>/^\d{4}-\d\d-\d\d-01[123]-[a-f0-9]{64}\.sealed$/.test(x)).sort()[0]
   if(f){const id=f.slice(0,-7);return {id,day:read(id)}}
  },confirm(id){check(/^\d{4}-\d\d-\d\d-01[123]-[a-f0-9]{64}$/.test(id));unlinkSync(path(id))}}
}
