// Read Git objects, never working-tree JSON or executable files from the reports repository.
import {execFileSync} from 'node:child_process'
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,dirname} from 'node:path'
import {pathToFileURL} from 'node:url'
const [repo,revision,contract,pin]=process.argv.slice(2)
const legacy='312e39b582030d15c2791909c9808cc10cdad454'
const code=contract==='long-v6-naver'?process.argv[6]:legacy
const check=x=>{if(!x)throw Error('INVALID')}
const git=(dir,...args)=>execFileSync('git',['-C',dir,...args],{stdio:['ignore','pipe','ignore'],maxBuffer:2097152,windowsHide:true})
const dir=mkdtempSync(join(tmpdir(),'sales-verify-'))
try{
 check(['long-v4','long-v5-naver','long-v6-naver'].includes(contract)&&[code,revision].every(x=>/^[a-f0-9]{40}$/.test(x))&&/^[a-f0-9]{64}$/.test(pin))
 for(const f of ['managerNaverInput','managerHistory','managerLedger','managerReport','managerContract','salesPacket','salesPublication','salesAccess','engine','productivity']){
  const path=(['engine','productivity'].includes(f)?'public/opsmap/sales/':'src/')+f+'.mjs'
  mkdirSync(dirname(join(dir,path)),{recursive:true})
  writeFileSync(join(dir,path),git('.', 'cat-file','blob',code+':'+path))
 }
 const module=name=>import(pathToFileURL(join(dir,'src',name+'.mjs')).href)
 const {checkInbox,sha}=await module('managerContract')
 const {verifyNaver}=await module('managerNaverInput')
 const read=f=>git(repo,'cat-file','blob',revision+':'+f)
 const raw=read(contract+'/manifest.json')
 check(sha(raw)===pin)
 const m=JSON.parse(raw),list=m.inputs||m.entries
 check(m.ready===true&&m.scope==='PRIVATE_REVIEW_ONLY'&&list.length===5&&new Set(list.map(e=>e.kind)).size===5)
 const paths=new Set(git(repo,'ls-tree','-r','--name-only',revision,'--',contract+'/inbox').toString().split('\n'))
 for(const e of list){
  const file=e.input||e.path
  check(['day','week','month','year','cumulative'].includes(e.kind)&&file.startsWith(contract+'/input/'+e.kind+'/')&&e.inbox.startsWith(contract+'/inbox/'+e.kind+'/'))
  const b=read(file),p=JSON.parse(b)
  check(sha(b)===e.sha256&&p.kind===e.kind)
  if(e.input)check(p.schema===contract&&p.version===m.version&&p.ready&&p.channel==='네이버'&&p.inputDigest===e.inputDigest&&p.sourceDigest===e.sourceDigest&&JSON.stringify(p.win)===JSON.stringify(e.window))
  if(!paths.has(e.inbox)){console.log(e.kind,'미도착');continue}
  const doc=JSON.parse(read(e.inbox))
  const result=e.input?verifyNaver(p,doc,e.inputDigest):checkInbox(m,e,b,doc)
  check(result.length===10)
  console.log(e.kind,'기술검증 통과 · 내용 승인 별도',result.length)
 }
}catch{console.error('검증 실패 · 게시 보류');process.exitCode=1}
finally{rmSync(dir,{recursive:true,force:true})}
