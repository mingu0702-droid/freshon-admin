// Read the existing private clone after fetch. Never write to the remote or replace a result.
import {execFileSync} from 'node:child_process'
import {readFileSync,existsSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {verify38,digest} from '../src/managerVerify38.mjs'
const [repo,root,pin]=process.argv.slice(2)
const git=(...args)=>execFileSync('git',['-C',repo,...args],{stdio:['ignore','pipe','ignore'],maxBuffer:1048576})
const base='long-v7-integrated/'
const read=p=>git('show','FETCH_HEAD:'+base+p)
const manifest=read('manifest.json')
if(!/^[0-9a-f]{40}$/.test(pin)||!manifest.equals(git('show',pin+':'+base+'manifest.json'))||JSON.stringify(JSON.parse(manifest))!==JSON.stringify(JSON.parse(readFileSync(join(root,'manifest.json')))))throw Error('MANIFEST')
const paths=new Set(git('ls-tree','-r','--name-only','FETCH_HEAD',base+'inbox').toString().split('\n'))
for(const {kind,inbox,path,sha} of JSON.parse(manifest).inputs){
 if(!paths.has(base+inbox)){console.log(kind,'대기');continue}
 try{
 if(!['day','week','month','year','cumulative'].includes(kind)||inbox!=='inbox/'+kind+'/'+sha+'.json'||path!=='input/'+kind+'/'+sha.slice(0,16)+'.json')throw Error()
 const bytes=read(inbox),input=read(path),target=join(root,inbox)
 if(bytes.length>65536||!input.equals(readFileSync(join(root,path)))||digest(input)!==sha)throw Error()
 verify38(input,JSON.parse(bytes),sha)
 if(!existsSync(target))writeFileSync(target,bytes,{flag:'wx',mode:0o600})
 if(!bytes.equals(readFileSync(target)))throw Error()
 console.log(kind,'기술 검증 · 승인 대기')
 }catch{console.log(kind,'보류')}
}
