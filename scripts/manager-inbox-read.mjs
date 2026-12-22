// Read only the pinned input and expected result. No checkout, approval or publish.
import {execFileSync} from 'node:child_process'
import {sha,checkInbox,kinds} from '../src/managerContract.mjs'
export function review(dir,pin,kind){
 const git=(...args)=>execFileSync('git',['-C',dir,...args],{stdio:['ignore','pipe','ignore'],timeout:45000,maxBuffer:1048576,windowsHide:true,env:{...process.env,GIT_TERMINAL_PROMPT:'0',GCM_INTERACTIVE:'Never'}})
 const url=git('remote','get-url','origin').toString().trim()
 if(!/^https:\/\/github\.com\/mingu0702-droid\/freshon-sales-reports(\.git)?$/.test(url)||!kinds.includes(kind))throw Error('TARGET')
 const remote=git('ls-remote','origin','refs/heads/main').toString().split(/\s/)[0]
 if(!/^[a-f0-9]{40}$/.test(remote))throw Error('HEAD')
 if(remote!==git('rev-parse','HEAD').toString().trim())
  git('-c','core.hooksPath=NUL','fetch','--no-write-fetch-head','--no-tags','--no-recurse-submodules','--depth=1','origin',remote)
 const read=f=>git('cat-file','blob',remote+':'+f)
 const b=read('long-v4/manifest.json')
 if(sha(b)!==pin)return {state:'MANIFEST_CHANGED'}
 const m=JSON.parse(b),e=m.inputs.find(i=>i.kind===kind)
 const suffix=kind+'/'+m.asOf+'-'+e.version.slice(0,12)+'.json'
 if(m.scope!=='PRIVATE_REVIEW_ONLY'||!e.complete||e.missing.length||e.path!=='long-v4/input/'+suffix||e.inbox!=='long-v4/inbox/'+suffix)throw Error('SCOPE')
 if(!git('ls-tree',remote,'--',e.inbox).length)return {state:'MISSING'}
 const input=read(e.path),result=read(e.inbox)
 try{
  const sections=checkInbox(m,e,input,JSON.parse(result))
  return {state:'VALIDATED_NOT_APPROVED',sections:sections.length,remote,hash:sha(result)}
 }catch{return {state:'REJECTED',remote,hash:sha(result)}}
}
