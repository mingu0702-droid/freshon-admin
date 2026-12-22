import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {opsmapPrimaryCollector} from './stageScope.js';
import {readMemoryWithin,stageSyncHeadroom,stageSyncMemory} from './stageScheduledJobs.js';
import {githubArchiveStorageDiagnostic} from './githubArchiveWriteLease.js';

const worker=fileURLToPath(new URL('../scripts/run-stage-coordinate-recovery.mjs',import.meta.url));
const MiB=1024*1024;

export function createCoordinateRecoveryPriority({
  env=process.env,launch=spawn,measureMemory=stageSyncMemory,log=console.log,now=Date.now,
  intervalMs=2_000,deadlineMs=env.OPSMAP_JUSO_DAILY_LIMIT==='provider'||Number(env.OPSMAP_JUSO_DAILY_LIMIT)>10?420_000:90_000
}={}){
  if(!opsmapPrimaryCollector(env)||env.OPSMAP_PRIMARY_COORDINATE_RECOVERY_APPROVED!=='1')return null;
  let requested=false,running,child,interruption,generation=0,continued=false,smallerBatch=false;
  const report=payload=>log(JSON.stringify({component:'opsmap-coordinate-recovery',...payload}));
  const abort=reason=>{
    if(!child)return;
    interruption??=reason;
    child.kill('SIGKILL');
  };

  const sampleMemory=pid=>readMemoryWithin(signal=>measureMemory(pid,{signal}));
  const sampleFailure=error=>error?.code==='OPSMAP_JOBS_MEMORY_SAMPLE_TIMEOUT'
    ? 'MEMORY_SAMPLE_TIMEOUT':'MEMORY_SAMPLE_FAILED';
  async function run(){
    const version=generation;
    requested=false;
    let estimate;
    try {
      estimate=await sampleMemory();
    }catch(error){
      if(version===generation)report({state:'DEFERRED',reason:sampleFailure(error)});
      return;
    }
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
    if(smallerBatch)workerEnv.OPSMAP_COORDINATE_WORKER_RETRY='1';
    const handle=launch(process.execPath,['--max-old-space-size=96','--max-semi-space-size=4',worker],
      {env:workerEnv,stdio:['ignore','pipe','pipe'],windowsHide:true});
    let heapExhausted=false;
    handle.stderr?.on('data',chunk=>{if(/heap out of memory|allocation failed/i.test(String(chunk)))heapExhausted=true;});
    child=handle;
    handle.stdout.on('data',chunk=>{
      if(overflow)return;
      output+=String(chunk);
      if(output.length>4096){output='';overflow=true;}
    });
    const completion=new Promise(resolve=>{
      handle.once('close',(code,signal)=>resolve({code,signal}));
      handle.once('error',()=>resolve({code:null,signal:null}));
    });
    const timer=setTimeout(()=>abort('TIME_BUDGET'),deadlineMs);
    const monitor=setInterval(async()=>{
      if(sampling||child!==handle)return;
      sampling=true;
      try {
        const sample=await sampleMemory(handle.pid);
        if(child!==handle)return;
        peak=Math.max(peak,sample.bytes);
        if(sample.bytes>=400*MiB||!stageSyncHeadroom(sample,true))abort('MEMORY_BUDGET');
      }catch(error){if(child===handle)abort(sampleFailure(error));}
      finally{sampling=false;}
    },intervalMs);
    timer.unref();
    monitor.unref();
    const {code:exit,signal}=await completion;
    clearTimeout(timer);
    clearInterval(monitor);
    child=null;
    let result;
    if(!overflow)for(const line of output.split('\n')){
      try{
        const value=JSON.parse(line);
        const storage=githubArchiveStorageDiagnostic(value);
        if(storage)log(JSON.stringify({...storage,job:'coordinate'}));
        else if(value?.state)result=value;
      }catch{/* Worker output other than recognised summaries is private. */}
    }
    const count=n=>Number.isSafeInteger(n)&&n>=0?n:null;
    const safeMetrics=['registered','located','missing','unresolved','todayNew','todayRecovered'];
    const archiveKeys=['history','operationsDay','operationsScope','wmsIndex','wmsRelease','registry','baseline'];
    const common={elapsedMs:Math.max(0,now()-started),cgroupPeakBytes:peak};
    if(exit===0&&result?.state==='VERIFIED'&&!interruption){
      if(env.OPSMAP_JUSO_DAILY_LIMIT==='provider'&&!continued&&result.deadlineReached===true&&generation===version&&
          !result.jusoResults?.QUOTA_BLOCKED&&!result.providerHolds?.juso_HTTP_429&&result.providerReviewed?.first>0){
        continued=true;
        requested=true;
      }
      const final=result.result?.verification;
      const metrics=Object.fromEntries(safeMetrics.map(key=>[key,count(result.result?.[key])]));
      if(final){
        metrics.located=count(final.finalLedgerConnected);
        metrics.missing=count(final.finalMissing);
        metrics.todayRecovered=metrics.missing===null?null:count((result.result?.todayRecovered??0)+result.result.missing-metrics.missing);
      }
      report({state:'VERIFIED',...common,workerPeakRss:count(result.peakRss),providerCalls:count(result.providerCalls),
        ...(result.providerReviewed&&{providerReviewed:{first:count(result.providerReviewed.first),retry:count(result.providerReviewed.retry)}}),
        ...(result.timing&&{setupMs:count(result.setupMs),deadlineReached:result.deadlineReached===true,
          timing:Object.fromEntries(['freshon','addressValidation','quota','search','coordinates','resultStore']
            .filter(key=>result.timing[key]).map(key=>[key,{count:count(result.timing[key].count),ms:count(result.timing[key].ms)}]))}),
        ...(typeof result.geoapifyEnabled==='boolean'&&{geoapifyEnabled:result.geoapifyEnabled,
          geoapifyCalls:count(result.geoapifyCalls),
          geoapifyResults:Object.fromEntries(Object.entries(result.geoapifyResults??{})
            .filter(([k,n])=>/^[A-Z_]{2,48}$/.test(k)&&count(n)!==null)),
          providerCoordinatesSaved:count(result.providerReview?.AWAITING_STAFF_MAP_VERIFICATION??0)}),
        ...(typeof result.jusoEnabled==='boolean'&&{jusoEnabled:result.jusoEnabled,
          jusoCalls:{search:count(result.jusoCalls?.search),coordinates:count(result.jusoCalls?.coordinates)},
          jusoResults:Object.fromEntries(Object.entries(result.jusoResults??{}).filter(([status,n])=>
            /^[A-Z_]{2,64}$/.test(status)&&count(n)!==null))}),
        ...(result.providerHolds&&{providerHolds:Object.fromEntries(Object.entries(result.providerHolds)
          .filter(([k,n])=>/^(juso|geoapify)_(SAME_ADDRESS_COOLDOWN|INTERNAL_DAILY_LIMIT|RESERVED_ADDRESS_LIMIT|RESERVATION_CONFLICT|RESERVATION_FAILED|PROVIDER_BACKOFF|EXECUTION_BUSY|RESERVATION_INVALID|HTTP_429|ROAD_EVIDENCE_REQUIRED)$/.test(k)&&count(n)!==null))}),
        ...(result.result?.verification&&{finalVerification:{
          initialRegistered:count(final.initialRegistered),initialLocated:count(final.initialLocated),
          entered:count(final.entered),changed:count(final.changed),
          finalVerified:count(final.finalVerified),finalRepresentative:count(final.finalRepresentative),
          initialMissing:count(result.result.verification.initialMissing),
          providerSaved:{juso:count(result.providerSaved?.juso),geoapify:count(result.providerSaved?.geoapify)},
          publicSaved:count(result.result.verification.publicSaved),
          finalLedgerConnected:count(result.result.verification.finalLedgerConnected),
          finalMissing:count(result.result.verification.finalMissing),
          sourceDeadlineReached:result.result.verification.sourceDeadlineReached===true,
          finalCheckFailed:result.result.verification.finalCheckFailed===true}}),
        metrics,
        ...(final&&{publicReasons:Object.fromEntries(Object.entries(result.result.shopReview?.reasons??{})
          .filter(([k,n])=>/^[A-Z_]{2,48}$/.test(k)&&count(n)!==null))}),
        ...(result.archives?.shopSupply&&{shopSupply:{
          status:['IDLE','READY','UNAVAILABLE','STALE','DEFERRED'].includes(result.archives.shopSupply.status)?result.archives.shopSupply.status:'UNKNOWN',
          reason:/^[A-Z_0-9]{2,35}$/.test(result.archives.shopSupply.reason??'')?result.archives.shopSupply.reason:null,
          requestedAreas:count(result.archives.shopSupply.requestedAreas),readyAreas:count(result.archives.shopSupply.readyAreas),
          reservedBytes:count(result.archives.shopSupply.reservedBytes),
          expiry:['VALID','EXPIRING','EXPIRED'].includes(result.archives.shopSupply.expiry)?result.archives.shopSupply.expiry:null,
          validThrough:count(result.archives.shopSupply.validThrough),
          ...Object.fromEntries(['marketDate','postalDate'].filter(key=>/^\d{4}-\d\d-\d\d$/.test(result.archives.shopSupply[key])).map(key=>[key,result.archives.shopSupply[key]])),
          offline:result.archives.shopSupply.offline===true,invalid:result.archives.shopSupply.invalid===true,
          githubReads:count(result.archives.shopSupply.githubReads),downloads:count(result.archives.shopSupply.downloads),
          downloadBytes:count(result.archives.shopSupply.downloadBytes),files:count(result.archives.shopSupply.files),bytes:count(result.archives.shopSupply.bytes),
          reviewed:count(result.result?.shopReview?.reviewed),saved:count(result.result?.shopReview?.saved)}}),
        archives:Object.fromEntries(archiveKeys.map(key=>[key,count(result.archives?.[key])]))});
    }else{
      const reason=interruption||(heapExhausted?'HEAP_BUDGET':
        /^(?:COORDINATE|FIXED|WMS_EXPORT|RECENT_OPERATIONS|PUBLIC_ADDRESS)_[A-Z_]{1,60}$/.test(result?.code||'')?
          result.code:'WORKER_EXIT');
      report({state:'DEFERRED',...common,reason,exitCode:count(exit),
        signal:/^SIG[A-Z]{2,8}$/.test(signal??'')?signal:null});
      if(env.OPSMAP_JUSO_DAILY_LIMIT==='provider'&&!continued&&generation===version&&
          ['WORKER_EXIT','HEAP_BUDGET'].includes(reason)){
        continued=true;
        smallerBatch=true;
        requested=true;
      }
    }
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
  return {request(){if(!running){continued=false;smallerBatch=false;}requested=true;start();},pause(){generation++;requested=false;continued=false;smallerBatch=false;abort('OFFICIAL_WORK');}};
}
