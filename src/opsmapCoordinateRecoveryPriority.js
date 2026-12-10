import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {opsmapPrimaryCollector} from './stageScope.js';
import {stageSyncHeadroom,stageSyncMemory} from './stageScheduledJobs.js';

const worker=fileURLToPath(new URL('../scripts/run-stage-coordinate-recovery.mjs',import.meta.url));
const MiB=1024*1024;

export function createCoordinateRecoveryPriority({
  env=process.env,launch=spawn,measureMemory=stageSyncMemory,log=console.log,now=Date.now,
  intervalMs=2_000,deadlineMs=env.OPSMAP_JUSO_DAILY_LIMIT==='provider'||Number(env.OPSMAP_JUSO_DAILY_LIMIT)>10?420_000:90_000
}={}){
  if(!opsmapPrimaryCollector(env)||env.OPSMAP_PRIMARY_COORDINATE_RECOVERY_APPROVED!=='1')return null;
  let requested=false,running,child,interruption,generation=0,continued=false;
  const report=payload=>log(JSON.stringify({component:'opsmap-coordinate-recovery',...payload}));
  const abort=reason=>{
    if(!child)return;
    interruption??=reason;
    child.kill('SIGKILL');
  };

  async function run(){
    const version=generation;
    requested=false;
    const estimate=await measureMemory();
    if(version!==generation)return;
    // The separate child is limited to 96 MiB old-space. Start only with
    // sufficient cgroup room and preempt it for any official publication.
    if(!stageSyncHeadroom(estimate)||estimate.bytes>275*MiB){
      report({state:'DEFERRED_MEMORY',bytes:estimate.bytes});
      return;
    }
    interruption=null;
    const started=now();
    let peak=estimate.bytes, sampling=false, output='', overflow=false;
    const {OPSMAP_CHARTER_REPO_KEY_B64:tariffs,...workerEnv}=env;
    const handle=launch(process.execPath,['--max-old-space-size=96','--max-semi-space-size=4',worker],
      {env:workerEnv,stdio:['ignore','pipe','ignore'],windowsHide:true});
    child=handle;
    handle.stdout.on('data',chunk=>{
      if(overflow)return;
      output+=String(chunk);
      if(output.length>4096){output='';overflow=true;}
    });
    const completion=new Promise(resolve=>{
      handle.once('close',code=>resolve(code));
      handle.once('error',()=>resolve(null));
    });
    const timer=setTimeout(()=>abort('TIME_BUDGET'),deadlineMs);
    const monitor=setInterval(async()=>{
      if(sampling||child!==handle)return;
      sampling=true;
      try {
        const sample=await measureMemory(handle.pid);
        if(child!==handle)return;
        peak=Math.max(peak,sample.bytes);
        if(sample.bytes>=400*MiB||!stageSyncHeadroom(sample,true))abort('MEMORY_BUDGET');
      }catch{if(child===handle)abort('MEMORY_SAMPLE_FAILED');}
      finally{sampling=false;}
    },intervalMs);
    timer.unref();
    monitor.unref();
    const exit=await completion;
    clearTimeout(timer);
    clearInterval(monitor);
    child=null;
    let result;
    if(!overflow)try{result=JSON.parse(output);}catch{}
    const count=n=>Number.isSafeInteger(n)&&n>=0?n:null;
    const safeMetrics=['registered','located','missing','unresolved','todayNew','todayRecovered'];
    const archiveKeys=['history','operationsDay','operationsScope','wmsIndex','wmsRelease','registry','baseline'];
    const common={elapsedMs:Math.max(0,now()-started),cgroupPeakBytes:peak};
    if(exit===0&&result?.state==='VERIFIED'&&!interruption){
      if(env.OPSMAP_JUSO_DAILY_LIMIT==='provider'&&!continued&&result.deadlineReached===true&&generation===version&&
          !result.jusoResults?.QUOTA_BLOCKED&&result.providerReviewed?.first>0){
        continued=true;
        requested=true;
      }
      report({state:'VERIFIED',...common,workerPeakRss:count(result.peakRss),providerCalls:count(result.providerCalls),
        ...(result.providerReviewed&&{providerReviewed:{first:count(result.providerReviewed.first),retry:count(result.providerReviewed.retry)}}),
        ...(result.timing&&{setupMs:count(result.setupMs),deadlineReached:result.deadlineReached===true,
          timing:Object.fromEntries(['freshon','addressValidation','quota','search','coordinates','resultStore']
            .filter(key=>result.timing[key]).map(key=>[key,{count:count(result.timing[key].count),ms:count(result.timing[key].ms)}]))}),
        ...(typeof result.geoapifyEnabled==='boolean'&&{geoapifyEnabled:result.geoapifyEnabled,
          geoapifyCalls:count(result.geoapifyCalls),
          providerCoordinatesSaved:count(result.providerReview?.AWAITING_STAFF_MAP_VERIFICATION??0)}),
        ...(typeof result.jusoEnabled==='boolean'&&{jusoEnabled:result.jusoEnabled,
          jusoCalls:{search:count(result.jusoCalls?.search),coordinates:count(result.jusoCalls?.coordinates)},
          jusoResults:Object.fromEntries(Object.entries(result.jusoResults??{}).filter(([status,n])=>
            /^[A-Z_]{2,64}$/.test(status)&&count(n)!==null))}),
        metrics:Object.fromEntries(safeMetrics.map(key=>[key,count(result.result?.[key])])),
        archives:Object.fromEntries(archiveKeys.map(key=>[key,count(result.archives?.[key])]))});
    }else report({state:'DEFERRED',...common,reason:interruption||
      (/^(?:COORDINATE|FIXED|WMS_EXPORT|RECENT_OPERATIONS|PUBLIC_ADDRESS)_[A-Z_]{1,60}$/.test(result?.code||'')?
        result.code:'WORKER_EXIT')});
  }
  function start(){
    if(running)return;
    running=Promise.resolve().then(run)
      .catch(()=>report({state:'DEFERRED',reason:'WORKER_START_FAILED'}))
      .finally(()=>{
        running=null;
        if(requested)start();
      });
  }
  return {request(){if(!running)continued=false;requested=true;start();},pause(){generation++;requested=false;continued=false;abort('OFFICIAL_WORK');}};
}
