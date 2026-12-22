import {createHash,createCipheriv,createDecipheriv,randomBytes} from 'node:crypto'
import {gzipSync,gunzipSync} from 'node:zlib'
import {join} from 'node:path'
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs'
const hash=b=>createHash('sha256').update(b).digest('hex')
export function vault(root,key){
 if(!Buffer.isBuffer(key)||key.length!==32)throw Error('BINDING')
 function path(name){
  if(!/^(?:index|identity|evidence|prepared|(?:source|rollup|detail)\/20\d\d-\d\d\/01[123])$/.test(name))throw Error('PATH')
  return join(root,name+'.bin')
 }
 function put(name,value){
  const data=gzipSync(JSON.stringify(value))
  const iv=randomBytes(12),c=createCipheriv('aes-256-gcm',key,iv)
  c.setAAD(Buffer.from(name))
  const body=Buffer.concat([c.update(data),c.final()])
  const file=path(name)
  mkdirSync(join(file,'..'),{recursive:true})
  const bytes=Buffer.concat([iv,c.getAuthTag(),body])
  writeFileSync(file,bytes,{flag:'wx',mode:0o600})
  return hash(bytes)
 }
 function get(name,digest){
  const b=readFileSync(path(name))
  if(b.length>8388608||digest&&hash(b)!==digest)throw Error('REVISION')
  const d=createDecipheriv('aes-256-gcm',key,b.subarray(0,12))
  d.setAAD(Buffer.from(name));d.setAuthTag(b.subarray(12,28))
  return JSON.parse(gunzipSync(Buffer.concat([d.update(b.subarray(28)),d.final()]),{maxOutputLength:33554432}))
 }
 return {put,get}
}
export function openVault(store){
 const head=store.get('index')
 const index=head.index
 const stats={loads:0,raw:0}
 let cached
 const read=([offset,len,expected,name])=>{
  if(!/^(?:prepared|rollup\/|detail\/)/.test(name)||!head.files[name])throw Error('UNAVAILABLE')
  if(cached?.name!==name){
   cached={name,data:store.get(name,head.files[name])}
   stats.loads++
  }
  const bytes=Buffer.from(cached.data[offset],'base64')
  if(bytes.length!==len||hash(bytes)!==expected)throw Error('BLOCK')
  return JSON.parse(gunzipSync(bytes,{maxOutputLength:16777216}))
 }
 return {index,version:head.version,stats,read,clear(){cached=null}}
}
