import {kinds,sha,validateInput} from './managerContract.mjs'
import {planAnalysis} from './managerCadence.mjs'
import {digest} from './salesPacket.mjs'
const check=x=>{if(!x)throw Error('REVIEW_FEED')}
const json=x=>Buffer.from(JSON.stringify(x)+'\n')
const repo='mingu0702-droid/freshon-sales-reports',branch='review/ai',path='long-v4/manifest.json'
// Isolated preflight. An inbox or an approval is never a write target.
export async function stageReview(git,view,commit,{ready,privacy,previous}){
 const h=await git.inspect(repo,branch)
 check(h.private===true&&h.deploys===false&&h.defaultBranch!==branch&&h.sha&&/^[a-f0-9]{40}$/.test(commit))
 const read=p=>git.read(repo,h.sha,p)
 const prior=await read(path),old=prior&&JSON.parse(prior)
 const asOf=view.index.end,source=view.version,inputs=[],files=new Map()
 check(/^[a-f0-9]{64}$/.test(source)&&/^\d{4}-\d\d-\d\d$/.test(asOf))
 for(const kind of kinds){
  const item=await view.input(kind),p=item.packet
  validateInput(p)
  check(item.source===source&&item.check===digest([source,p])&&p.window.end===asOf&&p.kind===kind&&await privacy(p))
  const suffix=kind+'/'+asOf+'-'+p.version.slice(0,12)+'.json'
  const f='long-v4/input/'+suffix,b=json(p),existing=await read(f)
  if(existing)check(existing.equals(b))
  else files.set(f,b)
  inputs.push({kind,path:f,source,window:p.window,version:p.version,sha256:sha(b),inbox:'long-v4/inbox/'+suffix,complete:true,observations:p.current.observations,missing:[],active:p.metrics.now_active,noDispatch:p.metrics.now_zero,holiday:null})
 }
 if(old?.source===source){
  check(!files.size&&digest(inputs)===digest(old.inputs)&&old.ready===true)
  return h.sha
 }
 check(!old||old.asOf<=asOf&&old.source===previous)
 const m={ready:true,scope:'PRIVATE_REVIEW_ONLY',asOf,source,validator:{schema:4,commit},privacy:'aggregates, suppressed groups and period aliases',createdAt:new Date().toISOString(),inputs}
 const buf=json(m),plan='long-v4/periods/'+asOf+'-'+sha(buf).slice(0,12)+'.json'
 check(!await read(plan))
 files.set(plan,json(planAnalysis(m)))
 files.set(path,buf)
 check(await ready())
 const rev=await git.commitIfHead(repo,branch,h.sha,files)
 check(rev)
 for(const [p,b] of files)check(b.equals(await git.read(repo,rev,p)))
 return rev
}
