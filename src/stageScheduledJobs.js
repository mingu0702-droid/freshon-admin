import {createHmac,randomUUID,timingSafeEqual} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {PRIMARY_ORIGIN} from './stageScope.js';

const MiB=1024*1024;
const leaseMs=90_000;
const heartbeatMs=25_000;
const memorySampleMs=2000;
const memoryReadMs=5000;
const retentionMs=3*3600_000;
const dayPattern=/^\d{4}-\d{2}-\d{2}$/;
const hash=/^[a-f0-9]{64}$/;
const recentKinds=['recent','recent-delivery','recent-orders','recent-repair'];
const kinds=['generation',...recentKinds,'fixed','national','wms','postal','wms-night'];
const finished=new Set(['PUBLISHED','VERIFIED_NOOP','ALREADY_VERIFIED','SOURCE_UNAVAILABLE',
  'RECOVERY_CHECKPOINTED','ALREADY_ATTEMPTED','RETRY_HELD','BUSY','FAILED','INTERRUPTED','SKIPPED']);
const checkpointRetry=new Set(['FIXED_STORE_CONFLICT','FIXED_STORE_NETWORK','FIXED_STORE_READ','FIXED_STORE_WRITE']);
const registryCountDrift='NATIONAL_REGISTRY_CENTER_TOTAL_DRIFT';
// Recover the already-signed incident once. New jobs retry only an observed count change.
const registryIncidentDate='2026-12-03';
export const windowIncidentError='NATIONAL_REGISTRY_INCREMENTAL_WINDOW_INCOMPLETE';
const windowIncidentDate='2026-12-12';
export function isRegistryWindowIncident(receipt,at){
  const issued=Date.parse(receipt?.issuedAt);
  const slot=Math.floor(Date.parse(windowIncidentDate+'T06:00:00+09:00')/3600_000);
  return receipt?.version===2&&receipt.origin==='APPS_SCRIPT_TIME_TRIGGER'&&receipt.audience===PRIMARY_ORIGIN&&
    receipt.date===windowIncidentDate&&receipt.slot===slot&&Math.floor(issued/3600_000)===slot&&
    at>=issued&&at-issued<retentionMs;
}
const fixedCustomerIncidentDate='2026-12-09';
const registryStorageIncidentDate='2026-12-10';
const unresolvedSource='NATIONAL_REGISTRY_INCREMENTAL_UNRESOLVED';
const fixedStorageFailure='FIXED_STORE_INVALID';
const fixedStorageDependency='NATIONAL_REGISTRY_INCREMENTAL_FIXED_UNAVAILABLE';
const postalStorageDependency='POSTAL_REGISTRY_DEPENDENCY_UNAVAILABLE';
const verifiedPublication=new Set(['PUBLISHED','VERIFIED_NOOP','ALREADY_VERIFIED']);
const publicationRecoveryWindow=(date,at)=>dayPattern.test(date)&&date===kstDay(at)&&
  at>=Date.parse(date+'T06:00:00+09:00')&&at<Date.parse(date+'T20:00:00+09:00');
export const isPublicationCheckpointRetry=(date,at,reason)=>publicationRecoveryWindow(date,at)&&
  reason==='NATIONAL_REGISTRY_INCREMENTAL_UNRESOLVED';
const incrementalRegistryRetry=new Set(['NATIONAL_REGISTRY_DISPLAY_REVIEW',
  'NATIONAL_REGISTRY_INCREMENTAL_PAGE_CHANGED',
  'NATIONAL_REGISTRY_INCREMENTAL_CHECKPOINT_CONFLICT','NATIONAL_REGISTRY_SOURCE_HTTP',
  'NATIONAL_REGISTRY_STORAGE_OBJECT','NATIONAL_REGISTRY_INCREMENTAL_SOURCE_CHANGED',
  'FIXED_STORE_NETWORK','FIXED_STORE_READ','FIXED_STORE_WRITE']);
const dispatchGap='NATIONAL_REGISTRY_DISPATCH_SCOPE_UNAVAILABLE';
const scopeMismatch='NATIONAL_REGISTRY_INCREMENTAL_FIXED_SCOPE_MISMATCH';
function primaryMorning(receipt,at){
  const issued=Date.parse(receipt.issuedAt);
  const slot=Math.floor(Date.parse(receipt.date+'T06:00:00+09:00')/3600_000);
  return receipt.version===2&&receipt.origin==='APPS_SCRIPT_TIME_TRIGGER'&&receipt.audience===PRIMARY_ORIGIN&&
    receipt.date===kstDay(at)&&receipt.slot===slot&&Math.floor(issued/3600_000)===slot&&
    at>=issued&&at-issued<retentionMs;
}
export const nationalRegistryCanRetry=(date,code)=>code===dispatchGap||code===scopeMismatch||code===registryCountDrift||incrementalRegistryRetry.has(code)||
  date===registryIncidentDate&&code==='NATIONAL_REGISTRY_CENTER_INCOMPLETE'||
  date===windowIncidentDate&&code===windowIncidentError||
  dayPattern.test(date)&&(code===fixedStorageDependency||code===unresolvedSource);
const recentRetry=new Set([...checkpointRetry,'OPSMAP_JOBS_WORKER_LOST','OPSMAP_JOBS_MEMORY_GUARD',
  'OPSMAP_WORKER_CGROUP_OOM','OPSMAP_WORKER_UNEXPLAINED_SIGKILL','OPSMAP_WORKER_HEAP_EXHAUSTED',
  'OPSMAP_SCHEDULE_TIMEOUT','RECENT_OPERATIONS_SCOPE_RETRY','RECENT_OPERATIONS_STORAGE_READBACK']);
const checkpointOnlyFailures=new Set(['OPSMAP_JOBS_MEMORY_GUARD','OPSMAP_JOBS_WORKER_LOST',
  'OPSMAP_WORKER_CGROUP_OOM','OPSMAP_WORKER_HEAP_EXHAUSTED','OPSMAP_WORKER_UNEXPLAINED_SIGKILL']);
const retryDelayMs=60_000;
// Cumulative quiet time 1, 5, 15, 30, 60, 90 minutes. No lease during waits.
const createBackoff=[1,4,10,15,30,30];
const evidenceMinutes=[10,30,60,90];
const recoverableWorkerLoss=new Set(['fixed','national','postal','wms','wms-night']);
const signedWorkerRecovery=new Set(['fixed','national']);
const kstDay=at=>new Date(at+9*3600_000).toISOString().slice(0,10);
const error=code=>Object.assign(Error(code),{code});
export async function readMemoryWithin(read,timeoutMs=memoryReadMs){
  const controller=new AbortController();
  let timer;
  try{
    const deadline=new Promise((_,reject)=>{
      timer=setTimeout(()=>{
        const reason=error('OPSMAP_JOBS_MEMORY_SAMPLE_TIMEOUT');
        reject(reason);
        controller.abort(reason);
      },timeoutMs);
    });
    return await Promise.race([deadline,read(controller.signal)]);
  }finally{clearTimeout(timer);}
}
const inRegistryStorageRecoveryWindow=(date,at)=>date===registryStorageIncidentDate&&
  at>=Date.parse(date+'T22:00:00+09:00')&&at<Date.parse(date+'T23:55:00+09:00');
export const isNationalRegistryLateSourceRetry=(date,at,reason)=>inRegistryStorageRecoveryWindow(date,at)&&
  reason==='NATIONAL_REGISTRY_INCREMENTAL_SOURCE_CHANGED';

// The existing hourly tick may arrive before 21:10. Its signed receipt can
// queue the due time, but cannot change either the next date or the window.
export function stageWmsNightWindow(receipt) {
  if(!dayPattern.test(receipt?.date||''))return null;
  const midnight=Date.parse(receipt.date+'T00:00:00+09:00');
  const issued=Date.parse(receipt.issuedAt);
  if(!Number.isFinite(midnight)||kstDay(midnight)!==receipt.date||
      !Number.isFinite(issued)||issued<midnight+20*3600_000||issued>=midnight+22*3600_000)return null;
  return {dueAt:midnight+(21*60+10)*60_000,expiresAt:midnight+22*3600_000,date:kstDay(midnight+24*3600_000)};
}

export function stageWmsNightDate(receipt,at=Date.now()) {
  const slot=stageWmsNightWindow(receipt);
  if(!slot||at<slot.dueAt||at>=slot.expiresAt)throw error('WMS_NIGHT_WINDOW_MISSED');
  return slot.date;
}

const taskStamp=(receipt,kind,secret,retry=false,checkpointOnly=false,workerRecovery=false)=>createHmac('sha256',secret)
  .update('opsmap-stage-jobs-task-v1\0')
  .update(JSON.stringify(checkpointOnly?[receipt,kind,'checkpoint-only']:workerRecovery?[receipt,kind,'worker-recovery']:retry?[receipt,kind,2]:[receipt,kind])).digest();
export function signStageScheduledTask(receipt,kind,secret,retry=false,checkpointOnly=false,workerRecovery=false) {
  return taskStamp(receipt,kind,secret,retry,checkpointOnly,workerRecovery).toString('hex');
}
export function verifyStageScheduledTask({receipt,scheduledKind,taskProof,nationalRetry=false,postalRebind=false,
  checkpointOnly=false,workerRecovery=false}={},secret,now=Date.now) {
  const issued=Date.parse(receipt?.issuedAt);
  const nowAt=now();
  const lateNationalRetry=nationalRetry===true&&scheduledKind==='national'&&inRegistryStorageRecoveryWindow(receipt?.date,nowAt);
  const publicationRecovery=receipt?.version!==2&&publicationRecoveryWindow(receipt?.date,nowAt)&&
    (nationalRetry===true&&scheduledKind==='national'||workerRecovery===true&&scheduledKind==='fixed');
  if(typeof secret!=='string'||secret.length<32||!kinds.includes(scheduledKind)||!hash.test(taskProof||'')||
      !hash.test(receipt?.runId||'')||receipt.date!==kstDay(nowAt)||
      !Number.isFinite(issued)||issued>nowAt+10*60_000||
      nowAt-issued>(checkpointOnly||lateNationalRetry||publicationRecovery?24*3600_000:retentionMs+10*60_000)||
      typeof nationalRetry!=='boolean'||nationalRetry&&scheduledKind!=='national'||
      typeof postalRebind!=='boolean'||postalRebind&&(scheduledKind!=='postal'||receipt.date!==registryIncidentDate)||
      typeof checkpointOnly!=='boolean'||checkpointOnly&&scheduledKind!=='recent-delivery'||
      typeof workerRecovery!=='boolean'||workerRecovery&&(!signedWorkerRecovery.has(scheduledKind)||nationalRetry||postalRebind||checkpointOnly)||
      !timingSafeEqual(Buffer.from(taskProof,'hex'),taskStamp(receipt,scheduledKind,secret,nationalRetry||postalRebind,checkpointOnly,workerRecovery))) {
    throw error('OPSMAP_JOBS_TASK_AUTH');
  }
  if(scheduledKind==='wms-night')stageWmsNightDate(receipt,now());
  return receipt;
}

export async function stageSyncMemory(workerPid,{signal}={}) {
  const readInt=async file=>{
    try {
      const value=Number((await readFile(file,{encoding:'utf8',signal})).trim());
      return Number.isSafeInteger(value)&&value>0?value:null;
    } catch {return null;}
  };
  for (const [used,limit] of [
    ['/sys/fs/cgroup/memory.current','/sys/fs/cgroup/memory.max'],
    ['/sys/fs/cgroup/memory/memory.usage_in_bytes','/sys/fs/cgroup/memory/memory.limit_in_bytes']
  ]) {
    const [bytes,max]=await Promise.all([readInt(used),readInt(limit)]);
    if(bytes!==null&&max!==null&&max<=1024*MiB){
      const webRss=process.memoryUsage.rss();
      let workerRss;
      if(Number.isSafeInteger(workerPid)&&workerPid>0){
        try{
          const field=/^VmRSS:\s+(\d+) kB$/m.exec(await readFile(`/proc/${workerPid}/status`,{encoding:'utf8',signal}));
          if(field)workerRss=Number(field[1])*1024;
        }catch{/* The worker may have exited between samples. */}
      }
      return {bytes,limit:max,measured:'cgroup',webRss,...(workerRss!==undefined&&{workerRss})};
    }
  }
  return {bytes:process.memoryUsage.rss(),limit:512*MiB,measured:'web-rss'};
}

export function stageSyncHeadroom({bytes,limit,measured},running=false) {
  if(measured==='web-rss')return false;
  return limit-bytes >= (running?56:180)*MiB;
}

export async function stageSyncMemoryEvents() {
  try {
    const events=await readMemoryWithin(signal=>readFile('/sys/fs/cgroup/memory.events',{encoding:'utf8',signal}),memoryReadMs);
    const counts=Object.fromEntries([...events.matchAll(/^(oom|oom_kill|max) (\d+)$/gm)]
      .map(([,key,value])=>[key,Number(value)]));
    if(!['oom','oom_kill','max'].every(key=>Number.isSafeInteger(counts[key])))return null;
    return counts;
  }catch{return null;}
}

export function createStageScheduledJobs({store,secret,now=Date.now,execute,measure=stageSyncMemory,
  log=console.log,intervalMs=heartbeatMs,memoryTimeoutMs=memoryReadMs,namespace='jobs',readNationalCompletion,verifyRecoveryScope,allowWindowRecovery=false,allowDeliveryCheckpointRecovery=false,recoverInterruptedJobs=false,allowPublicationRecovery=false,requireCoherentPublication=false}={}) {
  if(typeof secret!=='string'||secret.length<32||!store?.read||!store?.write||
      !['jobs','primary-jobs'].includes(namespace))throw error('OPSMAP_JOBS_CONFIG');
  const stateFile=(date,night)=>'fixed-master-daily-v1/'+namespace+'-'+(night?'wms-night-':'')+date+'.json';
  const measureMemory=()=>readMemoryWithin(signal=>measure(undefined,{signal}),memoryTimeoutMs);
  let uncommittedNational,lastDailyReport;
  const stamp=data=>createHmac('sha256',secret).update('opsmap-stage-jobs-v1\0').update(JSON.stringify(data)).digest();
  function verify(value,date,night) {
    if(!value)return null;
    const {proof,...data}=value;
    if(!hash.test(proof||'')||!timingSafeEqual(Buffer.from(proof,'hex'),stamp(data))||
        data.version!==1||data.receipt?.date!==date||!hash.test(data.receipt.runId||'')||
        !Number.isSafeInteger(data.expiresAt)||!Array.isArray(data.jobs)||!data.jobs.length||
        (night?(data.jobs.length!==1||data.jobs[0]?.kind!=='wms-night'||
          data.expiresAt!==stageWmsNightWindow(data.receipt)?.expiresAt):data.jobs.some(job=>job.kind==='wms-night'))||
        data.jobs.some((job,index)=>!kinds.includes(job.kind)||
          data.jobs.findIndex(row=>row.kind===job.kind)!==index||
          !['PENDING','RUNNING'].includes(job.state)&&!finished.has(job.state))||
        data.lease&&(!data.jobs.some(job=>job.kind===data.lease.kind&&job.state==='RUNNING')||
          !Number.isSafeInteger(data.lease.until)))throw error('OPSMAP_JOBS_INTEGRITY');
    return data;
  }
  const read=async(date,night)=>{
    const {value,sha}=await store.read(stateFile(date,night));
    return {sha,record:verify(value,date,night)};
  };
  async function write(record,expected,night,options) {
    await store.write(stateFile(record.receipt.date,night),{...record,proof:stamp(record).toString('hex')},expected,options);
  }
  async function confirmReservation(date,night,lease,runId) {
    let failure=error('OPSMAP_JOBS_RESERVATION_READBACK');
    for(const wait of [0,250,750]){
      if(now()+wait>=lease.until)break;
      if(wait)await delay(wait);
      try{
        const saved=(await read(date,night)).record;
        if(saved?.receipt.runId===runId&&saved.lease?.id===lease.id&&saved.lease.kind===lease.kind&&
           saved.lease.until===lease.until&&
           Boolean(saved.lease.checkpointOnly)===Boolean(lease.checkpointOnly)&&
           Boolean(saved.lease.publicationRecovery)===Boolean(lease.publicationRecovery)&&
           (saved.expiresAt>now()||lease.checkpointOnly||
             lease.publicationRecovery&&allowPublicationRecovery&&publicationRecoveryWindow(date,now())||lease.kind==='national'&&
             inRegistryStorageRecoveryWindow(date,now()))&&lease.until>now())return;
        if(saved?.lease&&saved.lease.id!==lease.id)throw error('FIXED_STORE_CONFLICT');
        failure=error('OPSMAP_JOBS_RESERVATION_READBACK');
      }catch(problem){
        if(!['FIXED_STORE_READ','FIXED_STORE_NETWORK'].includes(problem.code))throw problem;
        failure=problem;
      }
    }
    throw failure;
  }
  async function confirmResult(date,night,runId,kind,result,prior) {
    let failure=error('OPSMAP_JOBS_RESULT_READBACK');
    for(const wait of [0,250,750]){
      if(wait)await delay(wait);
      try{
        const saved=(await read(date,night)).record;
        if(saved&&saved.receipt.runId!==runId)throw error('OPSMAP_JOBS_RESULT_READBACK');
        const job=saved?.jobs.find(job=>job.kind===kind);
        if(job&&(finished.has(job.state)||job.state==='PENDING'&&result.state==='PENDING')){
          if(job.state===result.state&&job.error===result.error&&job.finishedAt===result.finishedAt&&
             job.retryAt===result.retryAt&&JSON.stringify(job.memory)===JSON.stringify(result.memory))return;
          if(prior&&job.state===prior.state&&job.finishedAt===prior.finishedAt&&job.attempts===prior.attempts)continue;
          throw error('OPSMAP_JOBS_RESULT_READBACK');
        }
        failure=error('OPSMAP_JOBS_RESULT_READBACK');
      }catch(problem){
        if(!['FIXED_STORE_READ','FIXED_STORE_NETWORK'].includes(problem.code))throw problem;
        failure=problem;
      }
    }
    throw failure;
  }
  const output=(runId,kind,state,fields={})=>{
    // MIS provides a separate fallback. Only the signed WMS handoff can
    // certify the official amount and stops from a single round.
    const misOnly=recoverInterruptedJobs&&(kind==='wms'||kind==='wms-night')&&
      ['PUBLISHED','VERIFIED_NOOP','ALREADY_VERIFIED'].includes(state);
    log(JSON.stringify({component:'opsmap-stage-jobs',runId,job:kind,
      state:misOnly?'MIS_'+state:state,...fields}));
  };
  function nextAttempt(job,reason,expiresAt) {
    const createRetry=job.kind==='fixed'&&recoverInterruptedJobs&&requireCoherentPublication&&reason==='FIXED_STORE_CREATE_TRANSIENT';
    if(createRetry){
      const delay=createBackoff[(job.attempts??1)-1];
      const at=now()+delay*60_000;
      return delay&&at<expiresAt?at:null;
    }
    const retryAt=now()+retryDelayMs;
    const eligible=job.kind==='national'&&requireCoherentPublication&&recoverInterruptedJobs&&namespace==='primary-jobs'&&reason===unresolvedSource||
      job.kind==='wms'&&['WMS_EXPORT_FRESHON_SNAPSHOT_CHANGED','WMS_EXPORT_FRESHON_TEMPORARY'].includes(reason)||
      recentKinds.includes(job.kind)&&recentRetry.has(reason)||
      job.kind==='national'&&(reason===registryCountDrift||incrementalRegistryRetry.has(reason))||
      recoverInterruptedJobs&&reason==='OPSMAP_JOBS_WORKER_LOST'&&recoverableWorkerLoss.has(job.kind);
    return eligible&&(job.attempts??1)<2&&retryAt<expiresAt?retryAt:null;
  }

  async function accept(receipt,plan,{night=false,includeExpiry=false,capAtIssue=false}={}) {
    const date=receipt?.date;
    const slot=night?stageWmsNightWindow(receipt):null;
    if(!dayPattern.test(date||'')||date!==kstDay(now())||!hash.test(receipt.runId||'')||
        !Array.isArray(plan)||!plan.length||new Set(plan).size!==plan.length||plan.some(kind=>!kinds.includes(kind))||
        (night?(!slot||now()>=slot.expiresAt||plan.length!==1||plan[0]!=='wms-night'):plan.includes('wms-night'))) {
      throw error('OPSMAP_JOBS_RECEIPT');
    }
    const base=capAtIssue?Math.min(now(),Date.parse(receipt.issuedAt)):now();
    if(capAtIssue&&(!Number.isFinite(base)||base+retentionMs<=now()))throw error('OPSMAP_JOBS_RECEIPT');
    const candidate={version:1,receipt,expiresAt:slot?.expiresAt??base+retentionMs,lease:null,
      jobs:plan.map(kind=>({kind,state:'PENDING'}))};
    let existing=await read(date,night);
    if(!existing.record){
      try {await write(candidate,existing.sha,night);}
      catch(problem) {if(problem.code!=='FIXED_STORE_CONFLICT')throw problem;}
      existing=await read(date,night);
    }
    const accepted=existing.record?.receipt.runId;
    if(!accepted||!night&&accepted!==receipt.runId)throw error('OPSMAP_JOBS_RECEIPT_CONFLICT');
    return includeExpiry?{runId:accepted,expiresAt:existing.record.expiresAt}:accepted;
  }

  async function reserve(date,night,observeExpiry) {
    let {record,sha}=await read(date,night);
    if(!record)return {done:true};
    observeExpiry?.(record.expiresAt,record.jobs.some(job=>job.attempts>0));
    if(!night&&namespace==='primary-jobs'&&requireCoherentPublication){
      const tasks=record.jobs.map(j=>({kind:j.kind,state:j.state,
        ...(Number.isSafeInteger(j.retryAt)&&{retryAt:j.retryAt}),
        ...(/^[A-Z][A-Z0-9_]{1,95}$/.test(j.error??'')&&{error:j.error})}));
      const verified=['recent','fixed','national','postal'].every(k=>
        tasks.some(j=>j.kind===k&&verifiedPublication.has(j.state)));
      const summary=JSON.stringify({component:'opsmap-daily-publication-status',date,
        state:verified?'DEPENDENCIES_VERIFIED':'INCOMPLETE',tasks});
      if(summary!==lastDailyReport){lastDailyReport=summary;log(summary);}
    }
    const oldLease=record.lease;
    if(oldLease?.until>now())return {nextAt:oldLease.until+1000};
    const national=record.jobs.find(job=>job.kind==='national');
    const nationalObservation=national&&[record.receipt.runId,national.state,national.attempts,national.finishedAt].join(':');
    if(!night&&readNationalCompletion&&national&&uncommittedNational!==nationalObservation&&
       !national.scopedFollowupAt&&
       (national.state==='INTERRUPTED'||national.state==='FAILED'||
        national.state==='RUNNING'&&oldLease?.kind==='national')){
      const committed=await readNationalCompletion(record.receipt);
      if(committed&&['VERIFIED_NOOP','PUBLISHED'].includes(committed.state)){
        const prior={state:national.state,finishedAt:national.finishedAt,attempts:national.attempts};
        Object.assign(national,{state:committed.state,error:null,retryAt:null,
          finishedAt:Date.parse(committed.checkedAt),reconciledAt:now()});
        if(oldLease?.kind==='national')record.lease=null;
        await write(record,sha,night);
        await confirmResult(date,night,record.receipt.runId,national.kind,national,prior);
        output(record.receipt.runId,national.kind,national.state,{reconciled:true,version:committed.version});
        return {nextAt:now()};
      }
      uncommittedNational=nationalObservation;
    }
    const checkpointRecovery=!night&&namespace==='primary-jobs'&&allowDeliveryCheckpointRecovery&&
      record.jobs.every(job=>finished.has(job.state))&&record.jobs.find(job=>job.kind==='recent-delivery'&&
        (!job.checkpointRecoveryAt&&['INTERRUPTED','FAILED'].includes(job.state)&&checkpointOnlyFailures.has(job.error)||
         job.checkpointRecoveryAt&&!job.checkpointVerificationAt&&job.state==='SOURCE_UNAVAILABLE'&&!job.error));
    const storageRecovery=!night&&namespace==='primary-jobs'&&inRegistryStorageRecoveryWindow(date,now())&&
      national?.state==='FAILED'&&
      (national.attempts===1&&national.error==='NATIONAL_REGISTRY_STORAGE_OBJECT'||
       national.attempts===2&&isNationalRegistryLateSourceRetry(date,now(),national.error))&&
      record.jobs.every(job=>finished.has(job.state))?national:null;
    const fixed=record.jobs.find(job=>job.kind==='fixed');
    // Reopen only the failed signed morning receipt. Never add this error to generic retries.
    const validPrerequisite=kind=>record.jobs.some(job=>job.kind===kind&&!job.error&&
      ['PUBLISHED','VERIFIED_NOOP','ALREADY_VERIFIED'].includes(job.state));
    const windowRecovery=allowWindowRecovery&&recoverInterruptedJobs&&readNationalCompletion&&
      !night&&namespace==='primary-jobs'&&!oldLease&&record.expiresAt>now()&&
      isRegistryWindowIncident(record.receipt,now())&&national&&!national.retryAt&&
      (national.state==='FAILED'&&national.attempts===1&&national.error===windowIncidentError||
       national.state==='INTERRUPTED'&&national.attempts===2&&national.windowRepairAt&&
         ['OPSMAP_JOBS_WORKER_LOST','OPSMAP_JOBS_MEMORY_GUARD'].includes(national.error))&&record.jobs.every(job=>finished.has(job.state))&&
      validPrerequisite('recent')&&validPrerequisite('fixed')?national:null;
    const canRecoverPublication=allowPublicationRecovery&&!night&&namespace==='primary-jobs'&&publicationRecoveryWindow(date,now());
    const coherent=requireCoherentPublication&&!night;
    const publicationBlocked=()=>coherent&&[fixed,national].some(job=>job&&!verifiedPublication.has(job.state));
    const done=()=>{
      const result={done:true,...(publicationBlocked()&&{publicationBlocked:true})}
      if(coherent&&namespace==='primary-jobs'&&!record.lease&&
        ['recent','fixed','national','postal'].every(k=>record.jobs.some(j=>j.kind===k&&verifiedPublication.has(j.state)))&&
        primaryMorning(record.receipt,now())&&record.jobs.every(j=>verifiedPublication.has(j.state)||j.state==='RECOVERY_CHECKPOINTED')){
        const {issuedAt,runId,origin,slot,date,audience}=record.receipt
        Object.defineProperty(result,'verifiedSalesCycle65',{value:{issuedAt,runId,origin,slot,date,audience}})
      }
      return result
    };
    const needsNationalRecovery=national?.state==='FAILED'&&national.attempts===1&&national.error===fixedStorageDependency;
    let publicationRecovery;
    if(canRecoverPublication&&record.receipt.version!==2&&record.jobs.every(job=>finished.has(job.state))){
      if(needsNationalRecovery&&fixed?.state==='FAILED'&&fixed.attempts===1&&fixed.error===fixedStorageFailure)
        publicationRecovery=fixed;
      if(fixed?.publicationRecoveryAt&&fixed.attempts===2&&['PUBLISHED','VERIFIED_NOOP'].includes(fixed.state)){
        const checkpointRetry=national?.state==='FAILED'&&national.attempts===2&&national.publicationRecoveryAt&&
          isPublicationCheckpointRetry(date,now(),national.error);
        if(needsNationalRecovery||checkpointRetry)publicationRecovery=national;
      }
    }
    if(record.expiresAt<=now()&&!checkpointRecovery&&!oldLease?.checkpointOnly&&!storageRecovery&&!publicationRecovery&&
        !(oldLease?.publicationRecovery&&canRecoverPublication)){
      const missed=night&&record.jobs[0].state==='PENDING';
      if(missed){
        Object.assign(record.jobs[0],{state:'SKIPPED',error:'WMS_NIGHT_WINDOW_MISSED',finishedAt:now()});
        await write(record,sha,night);
        output(record.receipt.runId,'wms-night','SKIPPED',{error:'WMS_NIGHT_WINDOW_MISSED'});
      }
      return done();
    }
    if(night){
      const starts=stageWmsNightWindow(record.receipt).dueAt;
      if(now()<starts)return {nextAt:starts};
    }
    if(oldLease){
      const old=record.jobs.find(job=>job.kind===oldLease.kind);
      const reason='OPSMAP_JOBS_WORKER_LOST',retryAt=oldLease.checkpointOnly?null:nextAttempt(old,reason,record.expiresAt);
      Object.assign(old,{state:retryAt?'PENDING':'INTERRUPTED',error:reason,finishedAt:now(),retryAt});
      record.lease=null;
      await write(record,sha,night);
      output(record.receipt.runId,old.kind,retryAt?'RETRY_QUEUED':old.state,{error:reason});
      return {nextAt:now()};
    }
    const pending=record.jobs.filter(job=>job.state==='PENDING');
    const incidentComplete=!night&&namespace==='primary-jobs'&&date===registryIncidentDate&&
      record.jobs.every(job=>finished.has(job.state));
    const recovery=incidentComplete&&national?.state==='FAILED'&&national.attempts===1&&
      national.error==='NATIONAL_REGISTRY_CENTER_INCOMPLETE'?national:null;
    const fixedFieldRecovery=!night&&namespace==='primary-jobs'&&recoverInterruptedJobs&&
      record.jobs.every(job=>finished.has(job.state)||coherent&&job.state==='PENDING'&&['national','postal'].includes(job.kind))&&
      record.jobs.find(job=>job.kind==='fixed'&&job.state==='FAILED'&&
        (job.attempts===1&&job.error==='FIXED_MASTER_EXCEL_FIELD'||
         date===fixedCustomerIncidentDate&&job.attempts===2&&job.error==='FIXED_MASTER_EXCEL_HTTP'));
    // The follow-up needs its own verified publish, not just a readback of the morning receipt.
    const scopedRegistryFollowup=!night&&namespace==='primary-jobs'&&date===fixedCustomerIncidentDate&&
      national?.state==='PUBLISHED'&&!national.scopedFollowupAt&&national.attempts<=2&&
      record.jobs.every(job=>finished.has(job.state))&&
      record.jobs.some(job=>job.kind==='fixed'&&job.state==='PUBLISHED'&&job.attempts===3)
        ?national:null;
    const postalRebind=incidentComplete&&national?.state==='PUBLISHED'&&national.attempts===2&&
      record.jobs.find(job=>job.kind==='postal'&&job.state==='VERIFIED_NOOP'&&job.attempts===1);
    const recent=record.jobs.find(job=>job.kind==='recent');
    const postal=record.jobs.find(job=>job.kind==='postal');
    let gapRepair;
    // The durable queue is signed. Reconcile a missed dependency only under its
    // original live lease window, never by re-opening a successful publication.
    if(coherent&&recoverInterruptedJobs&&namespace==='primary-jobs'&&primaryMorning(record.receipt,now())&&
        validPrerequisite('fixed')&&recent&&national&&record.jobs.every(job=>finished.has(job.state))&&
        (!postal||postal.state==='SKIPPED'&&postal.error===postalStorageDependency&&!postal.attempts)){
      if(validPrerequisite('recent')&&national.state==='FAILED'&&national.attempts===1&&!national.retryAt&&
          national.error===unresolvedSource&&Number.isFinite(national.finishedAt)){
        const retryAt=national.finishedAt+retryDelayMs;
        if(retryAt>=record.expiresAt)return done();
        if(now()<retryAt)return {nextAt:retryAt};
        gapRepair=national;
      }else if(national.state==='FAILED'&&national.attempts===1&&!national.retryAt&&
          [dispatchGap,scopeMismatch].includes(national.error)){
        const repairRecent=recent.state==='FAILED'&&recent.attempts===1&&
          recent.error==='RECENT_OPERATIONS_EVIDENCE_INVALID'&&national.error===dispatchGap;
        if((repairRecent||validPrerequisite('recent'))&&verifyRecoveryScope){
          const wait=national.scopeWait;
          if(wait&&!wait.nextAt)return done();
          if(wait?.nextAt>now())return {nextAt:wait.nextAt};
          try{
            if(!stageSyncHeadroom(await measureMemory()))return {nextAt:Math.min(record.expiresAt,now()+retryDelayMs)};
          }catch(problem){
            if(problem.code==='OPSMAP_JOBS_MEMORY_SAMPLE_TIMEOUT')return {nextAt:Math.min(record.expiresAt,now()+retryDelayMs)};
            throw problem;
          }
          const end=Math.min(record.expiresAt,Date.parse(record.receipt.issuedAt)+retentionMs);
          const nextProbe=started=>evidenceMinutes.map(m=>started+m*60_000).find(at=>at>now()&&at<end)??null;
          if(now()>=end)return done();
          if(wait){
            // Consume this slot with a signed CAS before a potentially costly
            // revalidation. A crash keeps the next slot, never a new budget.
            wait.nextAt=nextProbe(wait.started);
            await write(record,sha,night,{notAfter:end});
            const saved=await read(date,night);
            if(!saved.record||!timingSafeEqual(stamp(saved.record),stamp(record)))throw error('FIXED_STORE_CONFLICT');
            sha=saved.sha;
            if(now()>=end)return done();
          }
          const proof=await verifyRecoveryScope(record.receipt,{repairRecent,reason:national.error,pendingDay:wait?.day});
          if(proof?.pendingDay){
            const started=wait?.started??now();
            const nextAt=nextProbe(started);
            if(wait?.day!==proof.pendingDay||wait.nextAt!==nextAt){
              national.scopeWait={started,day:proof.pendingDay,nextAt};
              if(now()<end)await write(record,sha,night,{notAfter:end});
            }
            return nextAt?{nextAt}:done();
          }
          if(proof?.endDate===date&&proof.verifiedScopes===270&&proof.complete===true&&hash.test(proof.version||'')&&
              (!repairRecent||proof.recentRevalidated===true))gapRepair=repairRecent?recent:national;
          if(wait&&!gapRepair){
            wait.nextAt=null;
            await write(record,sha,night);
            return done();
          }
          if(gapRepair)delete national.scopeWait;
        }
      }else if(postal&&validPrerequisite('national')&&validPrerequisite('recent')&&
          national.attempts<=2&&recent.attempts<=2)gapRepair=postal;
    }
    function dependency(job) {
      if(coherent&&['fixed','national'].includes(job.kind)&&recent?.state==='PENDING'&&
          recent.error==='RECENT_OPERATIONS_SCOPE_RETRY')return [recent,dispatchGap];
      if(job.kind==='national'&&coherent&&fixed)return [fixed,fixedStorageDependency];
      if(job.kind==='postal'&&national)return [national,postalStorageDependency];
      return [];
    }
    const readyPlan=pending.filter(job=>{
      const [upstream]=dependency(job);
      return !upstream||(coherent?verifiedPublication.has(upstream.state):upstream.state!=='PENDING');
    });
    const next=(record.expiresAt>now()&&(readyPlan.find(job=>(job.retryAt??0)<=now())||recovery||postalRebind||fixedFieldRecovery||scopedRegistryFollowup||windowRecovery||gapRepair))||checkpointRecovery||storageRecovery||publicationRecovery;
    if(!next){
      if(readyPlan.length)return {nextAt:Math.min(...readyPlan.map(job=>job.retryAt??now()))};
      // Only finalize dependents after eligible upstream recovery and independent jobs have run.
      const blocked=new Map();
      for(const job of pending){
        const [upstream,reason]=dependency(job);
        if(coherent&&upstream&&finished.has(upstream.state)&&!verifiedPublication.has(upstream.state))
          blocked.set(job,upstream.error==='NATIONAL_REGISTRY_DISPATCH_DAY_PENDING'?upstream.error:reason);
      }
      // The plan is signed, but need not be ordered by dependency.
      if(blocked.size){
        for(const [job,reason] of blocked)Object.assign(job,{state:'SKIPPED',error:reason,finishedAt:now(),retryAt:null});
        await write(record,sha,night);
        for(const [job,reason] of blocked)output(record.receipt.runId,job.kind,'SKIPPED',{error:reason});
        return {nextAt:now()};
      }
      return done();
    }
    const dailyDeadline=next===storageRecovery?Date.parse(date+'T23:55:00+09:00'):
      next===publicationRecovery?Date.parse(date+'T20:00:00+09:00'):
      next===checkpointRecovery?Date.parse(date+'T00:00:00+09:00')+86_400_000:record.expiresAt;
    let memory;
    try{memory=await measureMemory();}
    catch(problem){
      if(problem.code!=='OPSMAP_JOBS_MEMORY_SAMPLE_TIMEOUT')throw problem;
      output(record.receipt.runId,next.kind,'WAITING_MEMORY_SAMPLE',{error:problem.code});
      return now()>=dailyDeadline?done():{nextAt:Math.min(now()+retryDelayMs,dailyDeadline)};
    }
    // A delayed sample must not reserve a fresh lease after the run has expired.
    if(now()>=dailyDeadline||next===gapRepair&&!primaryMorning(record.receipt,now()))return done();
    if(!stageSyncHeadroom(memory)){
      output(record.receipt.runId,next.kind,'WAITING_MEMORY',{...memory});
      return {nextAt:Math.min(now()+60_000,dailyDeadline)};
    }
    if(next===windowRecovery&&(record.expiresAt<=now()||!isRegistryWindowIncident(record.receipt,now())))return {done:true};
    const checkpointOnly=next===checkpointRecovery;
    const isPublicationRecovery=next===publicationRecovery;
    const lease={id:randomUUID(),kind:next.kind,until:now()+leaseMs,...(checkpointOnly&&{checkpointOnly:true}),
      ...(isPublicationRecovery&&{publicationRecovery:true})};
    const isScopedRegistryFollowup=next===scopedRegistryFollowup;
    record.lease=lease;
    const resumeWindow=next===windowRecovery&&next.attempts===2;
    if(next===windowRecovery&&!resumeWindow){
      next.windowRepairAt=now();
      next.initialFailure={error:next.error,finishedAt:next.finishedAt};
    }
    const workerRecovery=resumeWindow||next===fixedFieldRecovery||isPublicationRecovery&&next.kind==='fixed'||recoverInterruptedJobs&&signedWorkerRecovery.has(next.kind)&&(
        next.attempts===1&&next.error==='OPSMAP_JOBS_WORKER_LOST'||
        requireCoherentPublication&&next.kind==='fixed'&&next.error==='FIXED_STORE_CREATE_TRANSIENT'&&
        next.attempts>=1&&next.attempts<=createBackoff.length);
    const nationalRetry=isScopedRegistryFollowup||next===storageRecovery||next.kind==='national'&&(isPublicationRecovery||next.attempts===1&&!workerRecovery);
    next.state='RUNNING';
    if(isPublicationRecovery)next.publicationRecoveryAt=now();
    if(isScopedRegistryFollowup)next.scopedFollowupAt=now();
    if(checkpointOnly){
      next.checkpointRecoveryAt??=now();
      next.checkpointVerificationAt=now();
    }
    else next.attempts=(next.attempts??0)+1;
    try{await write(record,sha,night);}
    catch(problem){
      // A failed write response can arrive after the CAS was applied. Confirm
      // this exact lease before any source starts, without reissuing the write.
      if(!['FIXED_STORE_WRITE','FIXED_STORE_NETWORK'].includes(problem.code))throw problem;
    }
    await confirmReservation(date,night,lease,record.receipt.runId);
    return {lease,receipt:record.receipt,memory,nationalRetry,postalRebind:next===postalRebind,checkpointOnly,workerRecovery};
  }

  async function drain(date=kstDay(now()),{night=false,observeQueue}={}) {
    if(date!==kstDay(now()))return {done:true};
    let reservation,expiresAt,started;
    try {reservation=await reserve(date,night,(value,active)=>{expiresAt=value;started=active;});}
    catch(problem) {if(problem.code==='FIXED_STORE_CONFLICT'&&!requireCoherentPublication)return {nextAt:now()+1000};throw problem;}
    if(expiresAt)observeQueue?.({expiresAt,pending:!reservation.done,started:started||Boolean(reservation.lease)});
    if(!reservation.lease)return reservation;
    const {receipt,lease,memory,nationalRetry,postalRebind,checkpointOnly,workerRecovery}=reservation;
    const controller=new AbortController();
    let heartbeat=null,alive=true,renewing=Promise.resolve(),sampling=null;
    const memorySummary={measured:memory.measured,limitBytes:memory.limit,startBytes:memory.bytes,
      peakSampledBytes:memory.bytes,endBytes:null,samples:1,sampleIntervalMs:memorySampleMs};
    if(Number.isSafeInteger(memory.webRss))memorySummary.startWebRss=memorySummary.peakWebRss=memory.webRss;
    async function sampleMemory() {
      const usage=await measureMemory();
      if(usage.measured===memory.measured&&usage.limit===memory.limit&&Number.isSafeInteger(usage.bytes)){
        memorySummary.peakSampledBytes=Math.max(memorySummary.peakSampledBytes,usage.bytes);
        if(Number.isSafeInteger(usage.webRss))memorySummary.peakWebRss=Math.max(memorySummary.peakWebRss??0,usage.webRss);
        if(Number.isSafeInteger(usage.workerRss))memorySummary.peakWorkerRss=Math.max(memorySummary.peakWorkerRss??0,usage.workerRss);
        memorySummary.samples++;
      }
      return usage;
    }
    output(receipt.runId,lease.kind,'RUNNING',{...memory,...(checkpointOnly&&{checkpointOnly:true})});
    async function mutate(change,applied) {
      let failure;
      for(const wait of [0,250,750]){
        if(wait)await delay(wait);
        try{
          const {record,sha}=await read(date,night);
          if(applied?.(record))return;
          if(record?.lease?.id!==lease.id||record.lease.until<=now())throw error('OPSMAP_JOBS_LEASE_LOST');
          const notAfter=record.lease.until;
          change(record);
          await write(record,sha,night,{notAfter,priority:true});
          return;
        }catch(problem){
          if(!checkpointRetry.has(problem.code)||problem.fixedDiagnostic?.retryable===false)throw problem;
          failure=problem;
          output(receipt.runId,lease.kind,'CHECKPOINT_RETRY',{error:problem.code});
        }
      }
      throw failure;
    }
    const lose=problem=>{
      output(receipt.runId,lease.kind,'LEASE_RENEW_FAILED',
        {error:checkpointRetry.has(problem?.code)?problem.code:'OPSMAP_JOBS_LEASE_LOST'});
      controller.abort(error('OPSMAP_JOBS_LEASE_LOST'));
    };
    function renew() {
      if(!alive)return;
      renewing=(async()=>{
        try {
          const usage=await sampleMemory().catch(problem=>{
            if(problem.code!=='OPSMAP_JOBS_MEMORY_SAMPLE_TIMEOUT')throw problem;
            if(alive&&!controller.signal.aborted){
              output(receipt.runId,lease.kind,'MEMORY_SAMPLE_TIMEOUT',{error:problem.code});
              controller.abort(error('OPSMAP_JOBS_MEMORY_GUARD'));
            }
            return null;
          });
          if(!alive||controller.signal.aborted||!usage)return;
          if(!stageSyncHeadroom(usage,true)){
            output(receipt.runId,lease.kind,'MEMORY_GUARD',usage);
            controller.abort(error('OPSMAP_JOBS_MEMORY_GUARD'));
            return;
          }
          const until=now()+leaseMs;
          await mutate(record=>{record.lease.until=until;},
            record=>record?.lease?.id===lease.id&&record.lease.until===until&&until>now());
          lease.until=until;
        } catch(problem) {lose(problem);}
        finally {if(alive&&!controller.signal.aborted){heartbeat=setTimeout(renew,intervalMs);heartbeat.unref?.();}}
      })();
    }
    heartbeat=setTimeout(renew,intervalMs);
    heartbeat.unref?.();
    const memoryWatch=setInterval(()=>{
      if(!alive||controller.signal.aborted||sampling)return;
      sampling=(async()=>{
        try{
          const usage=await sampleMemory();
          if(alive&&!stageSyncHeadroom(usage,true)){
            output(receipt.runId,lease.kind,'MEMORY_GUARD',usage);
            controller.abort(error('OPSMAP_JOBS_MEMORY_GUARD'));
          }
        }catch{/* The heartbeat still verifies the lease. */}
        finally{sampling=null;}
      })();
    },memorySampleMs);
    memoryWatch.unref?.();
    let result;
    try {result=await execute({receipt,kind:lease.kind,signal:controller.signal,nationalRetry,postalRebind,checkpointOnly,workerRecovery});}
    catch(problem){result={state:'FAILED',error:problem.code||problem.message};}
    finally {
      alive=false;
      clearTimeout(heartbeat);
      clearInterval(memoryWatch);
      await Promise.all([renewing,sampling]);
      try {
        const usage=await sampleMemory();
        if(usage.measured===memory.measured&&usage.limit===memory.limit&&Number.isSafeInteger(usage.bytes)){
          memorySummary.endBytes=usage.bytes;
        }
      } catch {/* A failed final measurement cannot turn a completed job into a source failure. */}
    }
    const reason=controller.signal.reason?.code;
    if(reason==='OPSMAP_JOBS_LEASE_LOST')return {nextAt:lease.until+1000};
    const state=reason?'INTERRUPTED':finished.has(result?.state)?result.state:'FAILED';
    const rawError=reason||result?.error;
    const failure=/^[A-Z][A-Z0-9_]{2,95}$/.test(rawError||'')?rawError:null;
    let completion;
    try{
      await mutate(record=>{
        const job=record.jobs.find(value=>value.kind===lease.kind);
        const retryAt=!checkpointOnly&&['FAILED','INTERRUPTED'].includes(state)?
          nextAttempt(job,failure,record.expiresAt):null;
        completion={state:retryAt?'PENDING':state,error:failure,finishedAt:now(),memory:memorySummary,retryAt};
        Object.assign(job,completion);
        record.lease=null;
      },record=>{
        const saved=record?.jobs.find(job=>job.kind===lease.kind);
        return Boolean(completion&&record?.receipt.runId===receipt.runId&&!record.lease&&
          saved?.finishedAt===completion.finishedAt&&saved.state===completion.state&&saved.error===completion.error&&
          saved.retryAt===completion.retryAt);
      });
    }catch(problem){
      // A lost CAS response may still have committed the result. Never repeat the write or the source read.
      if(!completion||!['FIXED_STORE_WRITE','FIXED_STORE_NETWORK'].includes(problem.code))throw problem;
    }
    await confirmResult(date,night,receipt.runId,lease.kind,completion);
    output(receipt.runId,lease.kind,completion.retryAt?'RETRY_QUEUED':state,{error:failure,memory:memorySummary,
      ...(completion.retryAt&&{retryAt:completion.retryAt}),...(checkpointOnly&&{checkpointOnly:true})});
    return {nextAt:now()};
  }

  return {accept,drain};
}
