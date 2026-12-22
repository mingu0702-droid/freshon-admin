import {execFileSync} from 'node:child_process'
import {readFileSync} from 'node:fs'
import {isAbsolute,relative,resolve} from 'node:path'
import {verify,publish} from '../src/salesPublication.mjs'
import {digest} from '../src/salesPacket.mjs'
const repo='repos/mingu0702-droid/freshon-sales-reports'
const api=path=>JSON.parse(execFileSync('gh',['api',repo+path],{
 timeout:15000,maxBuffer:1500000,encoding:'utf8',stdio:['ignore','pipe','ignore']
}))
const assert=x=>{if(!x)throw Error()}
let stage='저장소 확인'
async function run(){
 const [freq,out,approvedHash]=process.argv.slice(2)
 assert(['weekly','monthly'].includes(freq)&&api('').private===true)
 const pin=api('/commits/main').sha
 assert(/^[a-f0-9]{40}$/.test(pin))
 const get=path=>api('/contents/'+path+'?ref='+pin)
 const read=path=>{
  const file=get(path)
  assert(file.path===path&&file.type==='file'&&!file.target&&file.encoding==='base64'&&file.size<=500000)
  return JSON.parse(Buffer.from(file.content,'base64'))
 }
 stage='합성 판본 대조'
 const local=f=>JSON.parse(readFileSync(new URL('../review/sales-reports/'+f,import.meta.url)))
 const input='input/'+freq+'/sample.json',p=read(input)
 assert(digest(p)===digest(local(input))&&digest(read('schema/result.schema.json'))===digest(local('result.schema.json')))
 const dir='inbox/'+freq,path=dir+'/'+p.window.end+'-'+p.version.slice(0,8)+'.json'
 stage='수신함 조회'
 if(!get(dir).some(x=>x.path===path))return console.log(freq,pin,path,'대기')
 stage='신규 생성 이력'
 const edits=api('/commits?sha='+pin+'&path='+path+'&per_page=2')
 assert(edits.length===1&&api('/commits/'+edits[0].sha).files.some(x=>x.filename===path&&x.status==='added'))
 stage='보고서 검증'
 const doc=read(path),hash=digest(doc)
 verify(p,doc)
 assert(hash===digest(read(path)))
 console.log(freq,pin,path,'검증 완료',hash)
 if(out){
  stage='격리 승인'
  assert(isAbsolute(out)&&relative(process.cwd(),resolve(out)).startsWith('..')&&hash===approvedHash)
  publish(out,p,doc,{approved:true})
  console.log('로컬 승인본 저장 완료')
 }
}
run().catch(()=>{console.error('차단',stage);process.exitCode=1})
