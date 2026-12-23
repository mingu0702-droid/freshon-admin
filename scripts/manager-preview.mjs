import {execFileSync} from 'node:child_process'
import {sha,reviewInboxDraft} from '../src/managerContract.mjs'
import {projectedRange} from '../src/managerProjection.mjs'
// Review only. Reads the exact commit already retrieved by the independent inbox check.
export async function technicalPreview(repo,pin,receipt,base,src){
 const check=x=>{if(!x)throw Error('BINDING')}
 check(receipt.state==='VALIDATED_NOT_APPROVED'&&/^[a-f0-9]{40}$/.test(receipt.remote))
 const get=f=>execFileSync('git',['-C',repo,'cat-file','blob',receipt.remote+':'+f],{windowsHide:true,stdio:['ignore','pipe','ignore'],maxBuffer:1048576})
 const b=get('long-v4/manifest.json')
 check(sha(b)===pin)
 const m=JSON.parse(b),e=m.inputs.find(x=>x.kind==='day')
 check(m.scope==='PRIVATE_REVIEW_ONLY'&&base.version===m.source&&src.index.end===m.asOf&&e.complete&&!e.missing.length)
 const input=get(e.path),packet=JSON.parse(input),result=get(e.inbox)
 check(sha(result)===receipt.hash)
 check(src.version===m.source)
 for(const [prefix,start,end] of [['now',packet.window.start,packet.window.end],['prev',packet.window.prevStart,packet.window.prevEnd]]){
  const result=await projectedRange({...base.index,prepared:{}},base.read,start,end,['오산','영남','호남'])
  check(!result.missing&&!result.mixed)
  for(const k of ['amount','assigned','pending','excluded','vehicles','stops'])check(result.a[k]===packet.metrics[prefix+'_'+k])
 }
 const sections=reviewInboxDraft(m,e,input,JSON.parse(result))
 return {packet,sections:sections.map(section=>({...section,lines:section.lines.map(line=>({...line,proof:line.refs.map(id=>({id,label:packet.dictionary[id].label,value:packet.metrics[id],unit:packet.dictionary[id].unit}))}))}))}
}
