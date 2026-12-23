import {kinds,sha,validateInput} from './managerContract.mjs'
import {planAnalysis,planNaver} from './managerCadence.mjs'
import {digest} from './salesPacket.mjs'
const check=x=>{if(!x)throw Error('REVIEW_FEED')}
const json=x=>Buffer.from(JSON.stringify(x)+'\n')
const repo='mingu0702-droid/freshon-sales-reports',branch='review/ai',path='long-v4/manifest.json'
// Isolated preflight. An inbox or an approval is never a write target.
export async function stageReview(git,view,commit,{ready,privacy,previous,cadence={}}){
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
  if(!Object.keys(cadence).length)return h.sha
  // A close can arrive after the last observation. Record a decision without rewriting the inputs.
  const decision=json(planAnalysis(old,cadence))
  const file='long-v4/periods/'+asOf+'-'+source+'-'+sha(decision)+'.plan.json'
  const saved=await read(file)
  if(saved){check(saved.equals(decision));return h.sha}
  check(await ready())
  const next=await git.commitIfHead(repo,branch,h.sha,new Map([[file,decision]]))
  check(next&&decision.equals(await git.read(repo,next,file)))
  return next
 }
 check(!old||old.asOf<=asOf&&old.source===previous)
 const m={ready:true,scope:'PRIVATE_REVIEW_ONLY',asOf,source,validator:{schema:4,commit},privacy:'aggregates, suppressed groups and period aliases',createdAt:new Date().toISOString(),inputs}
 const buf=json(m),plan='long-v4/periods/'+asOf+'-'+sha(buf).slice(0,12)+'.json'
 check(!await read(plan))
 files.set(plan,json(planAnalysis(m,cadence)))
 files.set(path,buf)
 check(await ready())
 const rev=await git.commitIfHead(repo,branch,h.sha,files)
 check(rev)
 for(const [p,b] of files)check(b.equals(await git.read(repo,rev,p)))
 return rev
}

// Immutable review batches only. No inbox writes or automatic grants.
export async function stageNaverReview(git,candidate,files,commit,{ready,privacy,asOf,cadence={}}){
 const h=await git.inspect(repo,branch)
 check(h.private===true&&h.deploys===false&&h.defaultBranch!==branch&&h.sha&&/^[a-f0-9]{40}$/.test(commit))
 const root='long-v6-naver/',version=candidate.version
 check(/^[a-f0-9]{64}$/.test(version)&&/^\d{4}-\d\d-\d\d$/.test(asOf))
 const changes=new Map(),entries=[]
 const writeNew=async(path,buf)=>{
  const old=await git.read(repo,h.sha,path)
  if(old)check(old.equals(buf))
  else changes.set(path,buf)
 }
 const packets=[]
 for(const kind of kinds){
  check(await ready())
  const ref=candidate.packets[kind]
  check(/^naver-packet-[a-f0-9]{64}$/.test(ref))
  const p=files.read(ref),{inputDigest,...data}=p
  check(p.kind===kind&&p.ready===true&&p.channel==='네이버'&&p.schema==='long-v6-naver'&&p.version===version&&p.win.end===asOf&&
   ref==='naver-packet-'+inputDigest&&digest(data)===inputDigest&&await privacy(p))
  const input=root+'input/'+kind+'/long-v6-naver-'+kind+'-'+inputDigest.slice(0,12)+'.json'
  const b=Buffer.from(JSON.stringify(p))
  await writeNew(input,b)
  entries.push({kind,ready:true,window:p.win,input,inputDigest,sourceDigest:p.sourceDigest,sha256:sha(b),bytes:b.length,inbox:root+'inbox/'+kind+'/'+inputDigest+'.json'})
  packets.push(p)
 }
 const manifest={schema:'long-v6-naver',scope:'PRIVATE_REVIEW_ONLY',version,ready:true,entries,commit}
 const prefix=root+'periods/'+asOf+'-'+version+'-'+commit
 await writeNew(prefix+'.json',json(manifest))
 const plan=planNaver(packets,cadence),buf=json(plan)
 await writeNew(prefix+'-'+sha(buf)+'.plan.json',buf)
 if(!changes.size)return h.sha
 check(await ready())
 const rev=await git.commitIfHead(repo,branch,h.sha,changes)
 check(rev)
 for(const [path,b] of changes)check(b.equals(await git.read(repo,rev,path)))
 return rev
}
