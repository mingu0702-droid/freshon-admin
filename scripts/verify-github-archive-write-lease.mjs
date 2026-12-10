import assert from 'node:assert/strict';
import {execFileSync,spawn} from 'node:child_process';
import {randomBytes,randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {archiveWriteLeasePath,createGithubArchiveWriteLease} from '../src/githubArchiveWriteLease.js';
import {createPrivateGithubJsonStore} from '../src/fixedVehicleStore.js';

const repo='mingu0702-droid/freshon-cache';
const root='https://api.github.com/repos/'+repo;
const script=fileURLToPath(import.meta.url);
const [mode,...args]=process.argv.slice(2);
const token=execFileSync('gh',['auth','token'],{encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim();
const headers={Authorization:'Bearer '+token,Accept:'application/vnd.github+json','Content-Type':'application/json',
  'User-Agent':'freshon-isolated-archive-write-verification'};
async function api(path,method='GET',data,signal=AbortSignal.timeout(12_000)){
  const reply=await fetch(root+path,{method,headers,redirect:'error',signal,...(data&&{body:JSON.stringify(data)})});
  const json=reply.status===204?null:await reply.json().catch(()=>null);
  return {status:reply.status,json};
}
const content=value=>Buffer.from(JSON.stringify(value)).toString('base64');
const put=(branch,name,value,timeout=12_000)=>api('/contents/'+name,'PUT',{branch,message:'Isolated archive write test',
  content:content(value)},AbortSignal.timeout(timeout));
const read=(branch,name)=>api('/contents/'+name+'?ref='+encodeURIComponent(branch));

function isolated(branch,control){
  assert.match(branch,/^stage\/opsmap-write-test-data-[0-9a-f]+$/);
  assert.match(control,/^stage\/opsmap-write-test-lock-[0-9a-f]+$/);
}
if(mode==='worker'){
  const [branch,control,label,holdText,deadlineText]=args;
  isolated(branch,control);
  assert.match(label,/^[a-z-]+$/);
  const hold=Number(holdText);
  const entered=Date.now();
  const lease=createGithubArchiveWriteLease({repo,branch,controlRef:control,token});
  const result=await lease(async timeout=>{
    console.log(JSON.stringify({event:'entered',label,at:Date.now(),waitMs:Date.now()-entered}));
    if(label==='crash-before')await delay(30_000);
    if(hold)await delay(hold);
    const result=label==='invalid'
      ?await api('/contents/'+label+'.json','PUT',{branch,content:'invalid'},AbortSignal.timeout(timeout))
      :await put(branch,label+'.json',{label},timeout);
    if(label==='crash-after'){
      console.log(JSON.stringify({event:'committed',label,status:result.status,at:Date.now()}));
      await delay(30_000);
    }
    return result.status;
  },{priority:label==='heartbeat',notAfter:Number(deadlineText)||Infinity});
  console.log(JSON.stringify({event:'finished',label,status:result,at:Date.now(),elapsedMs:Date.now()-entered,
    peakRssMiB:Math.round(process.resourceUsage().maxRSS/1024)}));
}else{
  if(!['--isolated','--latency'].includes(mode)||args.length)throw Error('Run with --isolated or --latency to use temporary branches with synthetic files');
  assert.equal((await api('')).json?.private,true);
  const stamp=randomBytes(6).toString('hex');
  const main='stage/opsmap-write-test-data-'+stamp;
  const crashBefore='stage/opsmap-write-test-data-'+stamp+'a';
  const crashAfter='stage/opsmap-write-test-data-'+stamp+'b';
  const control='stage/opsmap-write-test-lock-'+stamp;
  const provisioned=[];
  const successful=async(path,method,data,expected)=>{
    const result=await api(path,method,data);
    assert.equal(result.status,expected,method+' fixture operation failed');
    return result.json;
  };
  function spawnWorker(branch,label,{hold=0,deadline=0}={}){
    isolated(branch,control);
    const child=spawn(process.execPath,[script,'worker',branch,control,label,String(hold),String(deadline)],
      {stdio:['ignore','pipe','ignore'],windowsHide:true});
    let pending='';
    const events=[];
    child.stdout.setEncoding('utf8').on('data',chunk=>{
      pending+=chunk;
      const lines=pending.split('\n');
      pending=lines.pop();
      for(const line of lines)if(line.trim())events.push(JSON.parse(line));
    });
    const closed=once(child,'close');
    async function until(event){
      for(let i=0;i<240;i++){
        const found=events.find(e=>e.event===event);
        if(found)return found;
        if(child.exitCode!==null)break;
        await delay(200);
      }
      throw Error(label+' did not reach '+event);
    }
    return {child,closed,until,events};
  }
  async function ensure(worker,status){
    const result=await worker.until('finished');
    assert.equal(result.status,status);
    assert.equal((await worker.closed)[0],0);
    return result;
  }
  async function crashThenRestore(branch,label){
    const crash=spawnWorker(branch,label);
    const event=await crash.until(label==='crash-before'?'entered':'committed');
    if(event.status!==undefined)assert.equal(event.status,201);
    crash.child.kill('SIGKILL');
    await crash.closed;
    const survivor=spawnWorker(branch,'restored');
    const restored=await ensure(survivor,201);
    assert.ok(survivor.events.find(e=>e.event==='entered').at-event.at>=25_000);
    assert.equal((await read(branch,label+'.json')).status,label==='crash-before'?404:200);
    return {interruption:label,restartWriteMs:restored.elapsedMs,peakRssMiB:restored.peakRssMiB};
  }
  try{
    const tree=await successful('/git/trees','POST',{tree:[{
      path:'isolation.json',mode:'100644',type:'blob',content:'synthetic isolated fixture'
    }]},201);
    const parent=await successful('/git/commits','POST',{message:'Synthetic archive verification',tree:tree.sha},201);
    const dataBranches=mode==='--latency'?[main]:[main,crashBefore,crashAfter];
    for(const branch of [...dataBranches,control]){
      await successful('/git/refs','POST',{ref:'refs/heads/'+branch,sha:parent.sha},201);
      provisioned.push(branch);
    }
    for(const branch of dataBranches)
      assert.equal((await put(control,archiveWriteLeasePath(branch),{
        schema:1,owner:null,generation:randomUUID(),expiresAt:0
      })).status,201);

    if(mode==='--latency'){
      const writeLease=createGithubArchiveWriteLease({repo,branch:main,controlRef:control,token});
      const options={env:{GITHUB_CACHE_REPO:repo,GITHUB_CACHE_BRANCH:main,GITHUB_CACHE_DIR:'fixture',GITHUB_TOKEN:token}};
      const direct=createPrivateGithubJsonStore(options);
      const guarded=createPrivateGithubJsonStore({...options,writeLease});
      await direct.read('warm.json');
      await guarded.read('warm.json');
      const times={direct:[],coordinated:[]};
      for(let i=0;i<3;i++){
        for(const [label,store] of [['direct',direct],['coordinated',guarded]]){
          const start=performance.now();
          const commit=await store.write(label+'-'+i+'.json',{scope:'synthetic'},null,{confirmCommit:true});
          assert.match(commit,/^[0-9a-f]{40}$/);
          assert.deepEqual((await store.read(label+'-'+i+'.json',{ref:commit})).value,{scope:'synthetic'});
          times[label].push(Math.round(performance.now()-start));
        }
      }
      console.log(JSON.stringify({stage:'three-paired-write-readback',times,peakRssMiB:Math.round(process.resourceUsage().maxRSS/1024)}));
    }else{
      const overlap=await Promise.all(Array.from({length:4},(_,i)=>put(main,'parallel-'+i+'.json',{fixture:i})));
      console.log(JSON.stringify({stage:'direct-parallel',http:overlap.map(x=>x.status)}));

      const start=Date.now(), expires=start+90_000;
      await delay(22_000);
      const fixed=spawnWorker(main,'fixed',{hold:4300});
      await delay(1500);
      const national=spawnWorker(main,'national',{hold:350});
      await delay(Math.max(0,start+25_000-Date.now()));
      const heartbeat=spawnWorker(main,'heartbeat',{deadline:expires});
      const results=await Promise.all([ensure(fixed,201),ensure(national,201),ensure(heartbeat,201)]);
      for(const label of ['fixed','national','heartbeat'])assert.equal((await read(main,label+'.json')).status,200);
      assert.ok(results.find(row=>row.label==='heartbeat').at<expires);
      console.log(JSON.stringify({stage:'serialized-25-second-heartbeat',results}));

      const bad=await ensure(spawnWorker(main,'invalid'),422);
      const afterValidation=await ensure(spawnWorker(main,'after-validation'),201);
      console.log(JSON.stringify({stage:'validation',status:bad.status,nextStatus:afterValidation.status}));

      const restarts=await Promise.all([crashThenRestore(crashBefore,'crash-before'),crashThenRestore(crashAfter,'crash-after')]);
      console.log(JSON.stringify({stage:'crash-and-restart',restarts}));
    }
  }finally{
    for(const branch of provisioned.reverse()){
      assert.match(branch,/^stage\/opsmap-write-test-(data|lock)-[0-9a-f]+$/);
      const cleanup=await api('/git/refs/heads/'+branch,'DELETE');
      console.log(JSON.stringify({stage:'fixture-cleanup',status:cleanup.status}));
    }
  }
}
