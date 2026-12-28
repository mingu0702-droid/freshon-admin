import {githubArchiveStorageDiagnostic} from './githubArchiveWriteLease.js';
import {createHmac,randomUUID,timingSafeEqual} from 'node:crypto';
import {spawn} from 'node:child_process';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import express from 'express';
import {syncDigest,syncHash} from './opsmapSyncGeneration.js';
import {opsmapArchiveSite,opsmapArchiveWriteApproved,PRIMARY_ORIGIN} from './stageScope.js';
import {FIXED_MASTER_WORKER_LIMIT, stageFixedMasterStorage, stageFixedMasterSyncEnabled} from './stageFixedMasterSync.js';
import {NATIONAL_REGISTRY_WORKER_LIMIT, stageNationalRegistryEnabled} from './stageNationalRegistry.js';
import {stageRecentOperationsSyncEnabled} from './stageRecentOperations.js';
import {createStageScheduledJobs,signStageScheduledTask,stageSyncMemory,stageSyncMemoryEvents,stageWmsNightWindow} from './stageScheduledJobs.js';

export const OPSMAP_SCHEDULED_ROUTE='/internal/opsmap/scheduled-sync';
export const OPSMAP_WMS_NIGHT_SCHEDULED_ROUTE=OPSMAP_SCHEDULED_ROUTE+'/wms-night';
const maxDelay=10*60_000;
const HOUR=3_600_000;
const maxRuntime=18*60_000;
const kstDate=ms=>new Date(ms+9*HOUR).toISOString().slice(0,10);
const jobFile=fileURLToPath(new URL('../scripts/run-opsmap-data-sync.mjs',import.meta.url));
const fixedJobFile=fileURLToPath(new URL('../scripts/run-stage-fixed-master.mjs',import.meta.url));
const sourceKeys=new Set(['customerRegistry','delivery:1','delivery:2','delivery:3','delivery:4']);
const fixedCenters=['011','012','013'];
const boundedCount=(value,max=120_000)=>Number.isSafeInteger(value)&&value>=0&&value<=max?value:null;
const fixedError=value=>/^FIXED_(?:MASTER|STORE)_[A-Z_]{1,70}$/.test(value||'')?value:null;
const recentOrderStates=new Set(['VERIFIED','ALREADY_OBSERVED','AUTH_UNAVAILABLE','SOURCE_FORBIDDEN','HTTP_REJECTED','READ_FAILED',
  'BUDGET_EXHAUSTED','RESPONSE_INVALID','SOURCE_EMPTY','COUNT_UNVERIFIED','ROW_DATE_MISMATCH','ROW_CENTER_MISMATCH',
  'ROW_NOT_CONFIRMED','ROW_DISPATCH_SCOPE_MISMATCH','ROW_CUSTOMER_INVALID','ROW_ORDER_KEY_INVALID','ROW_DUPLICATE','ROW_QUANTITY_INVALID']);
const recentDeliveryStates=new Set(['VERIFIED_PARTIAL','ALREADY_OBSERVED','CARRIER_CENTER_UNVERIFIED','NO_CONFIRMED_EVIDENCE',
  'SOURCE_EMPTY','DELIVERY_SOURCE_READ_ONLY','DELIVERY_SOURCE_SESSION_REQUIRED','DELIVERY_SOURCE_AUTH_REQUIRED',
  'DELIVERY_SOURCE_FORBIDDEN','DELIVERY_SOURCE_TIMEOUT','DELIVERY_SOURCE_RATE_LIMITED','DELIVERY_SOURCE_IDENTITY_UNVERIFIED',
  'DELIVERY_SOURCE_INCOMPLETE','DELIVERY_SOURCE_PAGE_DUPLICATE','DELIVERY_SOURCE_SCOPE','DELIVERY_SOURCE_CUSTOMER_CONFLICT',
  'DELIVERY_SOURCE_READ_UNAVAILABLE']);
const receiptFields=({version,origin,triggerId,principal,issuedAt,slot,date,runId,audience})=>
  [version,origin,triggerId,principal,issuedAt,slot,date,runId,...(version===2?[audience]:[])];
const signReceipt=(value,secret,domain='')=>createHmac('sha256',secret)
  .update(domain).update(JSON.stringify(receiptFields(value))).digest();
const queueDomain='opsmap-stage-private-dispatch-v1\0';

function fixedScanSummary(value) {
  if (!fixedCenters.includes(value.center) || ![1,2].includes(value.scan) || !['VERIFIED','REJECTED'].includes(value.state)) return null;
  const change=value.countChange;
  const planned=value.retryBudget;
  const retryBudget=planned&&typeof planned.canRetry==='boolean'?{
    rescanRequests:boundedCount(planned.rescanRequests,240),remainingCenterRequests:boundedCount(planned.remainingCenterRequests,240),
    availableRequests:boundedCount(planned.availableRequests,240),canRetry:planned.canRetry
  }:null;
  const verification=Array.isArray(value.verification)?value.verification.slice(0,2).flatMap(page=>{
    if (!page || !['SAME','COUNT_CHANGED','CUSTOMERS_CHANGED','ORDER_CHANGED','ASSIGNMENTS_CHANGED','REQUEST_FAILED'].includes(page.state)) return [];
    return [{page:boundedCount(page.page,119),declaredRows:boundedCount(page.declaredRows),rows:boundedCount(page.rows,1000),state:page.state}];
  }):[];
  return {center:value.center,scan:value.scan,state:value.state,error:fixedError(value.error),
    firstDeclaredRows:boundedCount(value.firstDeclaredRows),followupDeclaredRows:boundedCount(value.followupDeclaredRows),
    acceptedPages:boundedCount(value.acceptedPages,120),acceptedRows:boundedCount(value.acceptedRows),
    failedPage:boundedCount(value.failedPage,119),sourceHttp:Number.isSafeInteger(value.sourceHttp)&&value.sourceHttp>=100&&value.sourceHttp<=599?value.sourceHttp:null,
    countChange:change&&['READ','VERIFY'].includes(change.phase)?{phase:change.phase,page:boundedCount(change.page,119),
      expectedRows:boundedCount(change.expectedRows),declaredRows:boundedCount(change.declaredRows)}:null,verification,
    ...(retryBudget?{retryBudget}:{})};
}

function recordSource(sources,key,date,error,evidence) {
  if(!sourceKeys.has(key))return;
  const at=new Date().toISOString();
  const code=error?.code||error?.message;
  const observation={...sources[key],checkedAt:at,checkedDate:/^\d{4}-\d{2}-\d{2}$/.test(date||'')?date:null};
  sources[key]=error?{...observation,lastFailureAt:at,error:/^[A-Z][A-Z_0-9]{1,95}$/.test(code||'')?code:'OPSMAP_SOURCE_FAILED'}:
    {...observation,lastSuccessAt:at,lastSuccessDate:observation.checkedDate,error:null,
      ...(evidence?.complete===true?{pages:evidence.pages,sourceRows:evidence.rawRows,uniqueDeliveries:evidence.responseRows,complete:true}:{})};
}

export function verifyOpsmapScheduleReceipt(value,{secret,scheduleId,executorHash,now=Date.now,night=false,audience,allowDailyRetry=false}={}) {
  const {version,origin,triggerId,principal,issuedAt,slot,date,runId,signature}=value || {};
  const time=typeof issuedAt==='string'?Date.parse(issuedAt):NaN;
  const retry=Object.hasOwn(value??{},'retryAt'),at=now();
  if(retry&&(!allowDailyRetry||night||!audience||!Number.isSafeInteger(value.retryAt)||
      (slot+9)%24!==6||value.retryAt<time+65_000||Math.abs(at-value.retryAt)>maxDelay||
      Math.max(value.retryAt,at)>=slot*HOUR+76*60_000))throw Error('OPSMAP_SCHEDULE_RECEIPT');
  if (typeof secret!=='string'||secret.length<32||secret.length>512||!/^\d{1,30}$/.test(scheduleId || '')||
      !syncHash(executorHash)||version!==(audience?2:1)||value?.audience!==audience||
      origin!==(night?'APPS_SCRIPT_TIME_TRIGGER_WMS_NIGHT':'APPS_SCRIPT_TIME_TRIGGER')||triggerId!==scheduleId||principal!==executorHash||
      !Number.isFinite(time)||!retry&&Math.abs(at-time)>maxDelay||slot!==Math.floor(time/HOUR)||date!==kstDate(time)||
      runId!==syncDigest([version,origin,triggerId,principal,slot,...(audience?[audience]:[])])||
      !syncHash(signature)||Object.keys(value).length!==(retry?11:audience?10:9)) {
    throw Error('OPSMAP_SCHEDULE_RECEIPT');
  }
  const expected=signReceipt(value,secret,retry?'opsmap-daily-retry-v1:'+value.retryAt+':':'');
  if (!timingSafeEqual(Buffer.from(signature,'hex'),expected)) throw Error('OPSMAP_SCHEDULE_SIGNATURE');
  return {version,origin,triggerId,principal,issuedAt,slot,date,runId,...(audience?{audience}:{})};
}

export function opsmapScheduleConfig(env) {
  if(opsmapArchiveSite(env)==='primary')return {secret:env.OPSMAP_PRIMARY_CLOCK_SECRET,
    scheduleId:env.OPSMAP_PRIMARY_CLOCK_TRIGGER_ID,executorHash:env.OPSMAP_PRIMARY_CLOCK_EXECUTOR_SHA256,
    audience:PRIMARY_ORIGIN};
  return {secret:env.OPSMAP_STAGE_SYNC_SCHEDULER_SECRET,scheduleId:env.OPSMAP_STAGE_SYNC_TRIGGER_ID,
    executorHash:env.OPSMAP_STAGE_SYNC_EXECUTOR_SHA256};
}

export const independentStageSync = env => stageFixedMasterSyncEnabled(env) &&
  env.OPSMAP_STAGE_SYNC_SCHEDULER_APPROVED==='1' &&
  env.OPSMAP_STAGE_SYNC_EXECUTION_OWNER==='independent';

function dispatchFile(date) {
  return 'fixed-master-daily-v1/dispatch-'+date+'.json';
}

function verifyQueuedReceipt(value,config) {
  const {stamp,claim,...receipt}=value || {};
  const {secret}=config;
  if (typeof secret!=='string'||!syncHash(stamp)||claim!==undefined&&
      (!/^[a-f0-9-]{36}$/.test(claim?.id||'')||!Number.isFinite(Date.parse(claim?.at)))||
      !timingSafeEqual(Buffer.from(stamp,'hex'),signReceipt(receipt,secret,queueDomain)))
    throw Error('OPSMAP_SCHEDULE_DISPATCH_SIGNATURE');
  return verifyOpsmapScheduleReceipt({...receipt,signature:signReceipt(receipt,secret).toString('hex')},config);
}

export async function claimQueuedOpsmapSchedule({store,config,prepare=()=>null,now=Date.now}) {
  const date=kstDate(now());
  const file=dispatchFile(date);
  const {value,sha}=await store.read(file);
  if (!value) return null;
  const options={...config,now};
  const receipt=verifyQueuedReceipt(value,options);
  if (receipt.date!==date) throw Error('OPSMAP_SCHEDULE_RECEIPT');
  if (value.claim) return null;
  const input=await prepare(receipt);
  verifyQueuedReceipt(value,options);
  const claim={id:randomUUID(),at:new Date(now()).toISOString()};
  try {await store.write(file,{...value,claim},sha);}
  catch (error) {
    const recorded=(await store.read(file)).value;
    if (!recorded?.claim) throw error;
    if (recorded.claim.id!==claim.id) return null;
  }
  const recorded=(await store.read(file)).value;
  if (recorded?.claim?.id!==claim.id || verifyQueuedReceipt(recorded,options).runId!==receipt.runId)
    throw Error('OPSMAP_SCHEDULE_DISPATCH_READBACK');
  return {receipt,input};
}

async function enqueueOpsmapSchedule(store, receipt, config) {
  const file=dispatchFile(receipt.date);
  const confirm=async()=>{
    const {value}=await store.read(file);
    if (!value) return false;
    const recorded=verifyQueuedReceipt(value,config);
    if (recorded.runId!==receipt.runId) throw Error('OPSMAP_SCHEDULE_DISPATCH_CONFLICT');
    return true;
  };
  if (await confirm()) return;
  const value={...receipt,stamp:signReceipt(receipt,config.secret,queueDomain).toString('hex')};
  try {await store.write(file,value,null);}
  catch (error) {
    // A competing request, or a lost write acknowledgement, may have queued this run.
    if (await confirm()) return;
    throw error;
  }
  if (!await confirm()) throw Error('OPSMAP_SCHEDULE_DISPATCH_READBACK');
}

export function mountOpsmapScheduledRun(app,{env=process.env,launch=spawn,now=Date.now,log=console.log,readFixedScope,readNationalScope,
  readNationalCompletion,verifyRecoveryScope,openDispatchStore=()=>stageFixedMasterStorage({env,write:true}),openJobStore,measureMemory=stageSyncMemory,
  observeDailyQueue,requiredDailyJobs,coordinateRecovery}={}) {
  const settings=env.OPSMAP_STAGE_SYNC_JOB_SETTINGS_FILE;
  const fullJob=path.isAbsolute(settings || '');
  const independent=independentStageSync(env);
  const nationalJob=stageNationalRegistryEnabled(env);
  const fixedJob=stageFixedMasterSyncEnabled(env) && typeof readFixedScope==='function';
  const recentJob=stageRecentOperationsSyncEnabled(env);
  const scopedRegistry=nationalJob && typeof readNationalScope==='function';
  const sourceJobs=nationalJob||fixedJob||recentJob;
  if (!opsmapArchiveWriteApproved(env)||
      env.OPSMAP_STAGE_SYNC_SCHEDULER_APPROVED!=='1'||env.OPSMAP_STAGE_SYNC_PUBLISH_APPROVED!=='1'||
      env.OPSMAP_STAGE_SYNC_REMOTE_APPROVED!=='1'||
      !fullJob&&!sourceJobs&&!independent) {
    if(requiredDailyJobs)throw Error('OPSMAP_COLLECTOR_QUEUE_SCOPE');
    return;
  }
  let child, starting=false, jobTimer, jobFlight, jobWake=false, dailyQueueRevision=0, acceptingOfficial=0;
  let queueReadFailures=0;
  const writerConfigured=env.OPSMAP_STAGE_SYNC_WRITE_TOKEN ||
    env.OPSMAP_STAGE_SYNC_USE_SNAPSHOT_WRITER==='1'&&env.OPSMAP_SNAPSHOT_STORE_TOKEN;
  const durable=!independent&&fixedJob&&env.OPSMAP_STAGE_SYNC_DURABLE_DISABLED!=='1'&&
    (openJobStore||writerConfigured)&&opsmapScheduleConfig(env).secret?.length>=32;
  const nightWms=env.OPSMAP_STAGE_WMS_NIGHT_SLOT_APPROVED==='1';
  const wmsPublish=env.OPSMAP_STAGE_WMS_FRESHON_JSON_PUBLISH_APPROVED==='1';
  const primaryRecent=recentJob&&opsmapArchiveSite(env)==='primary';
  const splitRecent=primaryRecent?[
    ...(env.OPSMAP_STAGE_RECENT_OPERATIONS_DELIVERY_APPROVED==='1'?['recent-delivery']:[]),
    ...(env.OPSMAP_STAGE_RECENT_OPERATIONS_ORDERS_APPROVED==='1'?['recent-orders']:[]),
    ...(env.OPSMAP_STAGE_RECENT_OPERATIONS_AUTO_REPAIR_APPROVED==='1'?['recent-repair']:[])
  ]:[];
  // The collector needs the official dispatch archive before selecting fixed-master customers.
  // Preserve the existing priority on other deployment paths.
  const primaryFixed=fixedJob&&opsmapArchiveSite(env)==='primary'&&!requiredDailyJobs;
  const jobPlan=[...(fullJob?['generation']:[]),...(primaryFixed?['fixed']:[]),...(recentJob?['recent']:[]),
    ...(fixedJob&&!primaryFixed?['fixed']:[]),...(nationalJob?['national']:[]),
    ...(wmsPublish?['wms']:[]),
    ...(env.OPSMAP_STAGE_CURRENT_POSTAL_REFRESH_APPROVED==='1'&&nationalJob?['postal']:[]),...splitRecent];
  if(requiredDailyJobs&&(!durable||!nightWms||requiredDailyJobs.some(kind=>!jobPlan.includes(kind))))
    throw Error('OPSMAP_COLLECTOR_QUEUE_SCOPE');
  let jobs;
  if(durable){
    const secret=opsmapScheduleConfig(env).secret;
    jobs=createStageScheduledJobs({store:(openJobStore||openDispatchStore)(),secret,now,log,
      measure:(_pid,options)=>measureMemory(child?.pid,options),
      namespace:opsmapArchiveSite(env)==='primary'?'primary-jobs':'jobs',
      verifyRecoveryScope,readNationalCompletion:nationalJob?readNationalCompletion:undefined,
      allowWindowRecovery:Boolean(requiredDailyJobs)&&env.OPSMAP_STAGE_NATIONAL_REGISTRY_INCREMENTAL_APPROVED==='1'&&
        env.OPSMAP_OPERATING_REGISTRY_OVERLAY_APPROVED==='1'&&env.OPSMAP_GITHUB_WRITE_COORDINATION_REF==='stage/opsmap-write-coordination',
      allowPublicationRecovery:Boolean(requiredDailyJobs)&&env.OPSMAP_20261211_PUBLICATION_RECOVERY_APPROVED==='1'&&
        env.OPSMAP_GITHUB_WRITE_COORDINATION_REF==='stage/opsmap-write-coordination',
      allowDeliveryCheckpointRecovery:splitRecent.includes('recent-delivery'),recoverInterruptedJobs:Boolean(requiredDailyJobs),
      requireCoherentPublication:Boolean(requiredDailyJobs),
      async execute({receipt,kind,signal,nationalRetry,postalRebind,checkpointOnly,workerRecovery}) {
        const scope=kind==='fixed'?await readFixedScope():null;
        const registryScope=kind==='national'&&scopedRegistry?await readNationalScope():null;
        signal.throwIfAborted();
        if(kind==='fixed'&&!scope)return {state:'FAILED',error:'FIXED_MASTER_DAILY_SCOPE_UNAVAILABLE'};
        return launchJob(receipt,{receipt,fixedScope:scope,registryScope,scheduledKind:kind,
          ...(nationalRetry?{nationalRetry}:{}),
          ...(postalRebind?{postalRebind}:{}),
          ...(checkpointOnly?{checkpointOnly}:{}),...(workerRecovery?{workerRecovery}:{}),
          taskProof:signStageScheduledTask(receipt,kind,secret,nationalRetry||postalRebind,checkpointOnly,workerRecovery)},signal);
      }});
    app.once('opsmap-stage-listening',()=>scheduleJobs(0));
  }
  function scheduleJobs(delay) {
    clearTimeout(jobTimer);
    jobTimer=setTimeout(async()=>{
      if(jobFlight)return;
      jobFlight=(async()=>{
        const revision=dailyQueueRevision;
        const daily=await jobs.drain(undefined,{observeQueue:state=>{
          if(revision===dailyQueueRevision)observeDailyQueue?.(state);
        }});
        if(requiredDailyJobs&&daily.done&&env.OPSMAP_PRIMARY_COLLECTOR_APPROVED==='1'){
          void import('./salesCapture65.mjs').then(m=>m.finish65(env,daily.verifiedSalesCycle65))
            .catch(()=>log(JSON.stringify({component:'sales65',state:'HOLD'})))
        }
        if(!nightWms||!wmsPublish||!daily.done)return daily;
        const night=await jobs.drain(undefined,{night:true});
        return daily.publicationBlocked?{...night,publicationBlocked:true}:night;
      })();
      try{
        const result=await jobFlight;
        queueReadFailures=0;
        if(!result.done)scheduleJobs(Math.max(250,result.nextAt-now()));
        else if(!jobWake&&!acceptingOfficial&&!result.publicationBlocked)coordinateRecovery?.request();
      }catch(error){
        const code=/^(?:OPSMAP_JOBS|FIXED_STORE)_[A-Z_]{1,60}$/.test(error?.code||'')?error.code:null;
        const retry=!requiredDailyJobs||(code!=='OPSMAP_JOBS_INTEGRITY'&&error?.fixedDiagnostic?.retryable!==false&&++queueReadFailures<=3);
        log(JSON.stringify({component:'opsmap-stage-jobs',state:retry?'CHECKPOINT_UNAVAILABLE':'CHECKPOINT_RECOVERY_STOPPED',code}));
        if(retry)scheduleJobs(code==='FIXED_STORE_CONFLICT'?1000:60_000);
      }finally{
        jobFlight=null;
        if(jobWake){jobWake=false;scheduleJobs(0);}
      }
    },delay);
    jobTimer.unref();
  }
  async function acceptNight(receipt,res){
    if(!jobs||!nightWms||!wmsPublish)return res.status(503).json({error:'WMS_NIGHT_QUEUE_UNAVAILABLE'});
    let runId;
    coordinateRecovery?.pause();
    acceptingOfficial++;
    try {runId=await jobs.accept(receipt,['wms-night'],{night:true});}
    catch{return res.status(503).json({error:'WMS_NIGHT_QUEUE_UNCONFIRMED'});}
    finally{acceptingOfficial--;}
    queueReadFailures=0;
    if(jobFlight)jobWake=true;
    else scheduleJobs(0);
    return res.status(202).json({state:'WMS_NIGHT_ACCEPTED',runId});
  }
  app.post(OPSMAP_WMS_NIGHT_SCHEDULED_ROUTE,express.json({limit:'2kb',inflate:false}),async(req,res)=>{
    res.set('Cache-Control','no-store');
    let receipt;
    try{
      receipt=verifyOpsmapScheduleReceipt(req.body,{...opsmapScheduleConfig(env),now,night:true});
      if(!stageWmsNightWindow(receipt))throw Error('WMS_NIGHT_WINDOW_MISSED');
    }catch{return res.status(403).json({error:'OPSMAP_SCHEDULE_REJECTED'});}
    return acceptNight(receipt,res);
  });
  app.post(OPSMAP_SCHEDULED_ROUTE,express.json({limit:'2kb',inflate:false}), async (req,res)=>{
    res.set('Cache-Control','no-store');
    let receipt;
    const config={...opsmapScheduleConfig(env),now,allowDailyRetry:Boolean(requiredDailyJobs&&jobs&&observeDailyQueue&&!independent)};
    try {receipt=verifyOpsmapScheduleReceipt(req.body,config);}
    catch {return res.status(403).json({error:'OPSMAP_SCHEDULE_REJECTED'});}
    if((nightWms||opsmapArchiveSite(env)==='primary')&&(receipt.slot+9)%24!==6)
      return res.status(403).json({error:'OPSMAP_SCHEDULE_REJECTED'});
    if (independent) {
      try {await enqueueOpsmapSchedule(openDispatchStore(),receipt,config);}
      catch {return res.status(503).json({error:'OPSMAP_SCHEDULE_DISPATCH_UNCONFIRMED'});}
      log(JSON.stringify({component:'opsmap-scheduled-dispatch',state:'QUEUED',runId:receipt.runId}));
      return res.status(202).json({state:'QUEUED',runId:receipt.runId});
    }
    if(jobs){
      coordinateRecovery?.pause();
      let accepted;
      acceptingOfficial++;
      try{accepted=await jobs.accept(receipt,jobPlan,{includeExpiry:!!observeDailyQueue,capAtIssue:req.body.retryAt!==undefined});}
      catch{return res.status(503).json({error:'OPSMAP_JOBS_NOT_CONFIRMED'});}
      finally{acceptingOfficial--;}
      if(observeDailyQueue){
        dailyQueueRevision++;
        observeDailyQueue({expiresAt:accepted.expiresAt,pending:true});
      }
      queueReadFailures=0;
      if(jobFlight)jobWake=true;
      else scheduleJobs(0);
      return res.status(202).json({state:'ACCEPTED',runId:receipt.runId,
        ...(observeDailyQueue?{expiresAt:accepted.expiresAt}:{})});
    }
    if (child || starting) return res.status(409).json({error:'OPSMAP_SCHEDULE_BUSY'});
    let scope=null,registryScope=null;
    if (fixedJob || scopedRegistry) {
      starting=true;
      try {
        [scope,registryScope]=await Promise.all([
          fixedJob?Promise.resolve().then(readFixedScope).catch(()=>null):null,
          scopedRegistry?Promise.resolve().then(readNationalScope).catch(()=>null):null
        ]);
      }
      finally {starting=false;}
      if (fixedJob && !scope && !fullJob && !nationalJob && !recentJob)
        return res.status(503).json({error:'FIXED_MASTER_DAILY_SCOPE_UNAVAILABLE'});
    }
    const input=fixedJob||scopedRegistry?{receipt:req.body,fixedScope:scope,...(scopedRegistry?{registryScope}:{})}:req.body;
    try{launchJob(receipt,input);}
    catch{return res.status(503).json({error:'OPSMAP_SCHEDULE_LAUNCH'});}
    return res.status(202).json({state:'ACCEPTED',runId:receipt.runId});
  });

  function resumeBackgroundAfterOfficialPublish(){
    if(!jobs||!coordinateRecovery)return;
    if(jobFlight)jobWake=true;
    else scheduleJobs(0);
  }

  function launchJob(receipt,input,signal) {
    const monitorMemory=signal&&/^recent(?:-|$)/.test(input.scheduledKind);
    if(monitorMemory)return stageSyncMemoryEvents().then(events=>startJob(receipt,input,signal,events));
    return startJob(receipt,input,signal);
  }

  function startJob(receipt,input,signal,memoryStart) {
    signal?.throwIfAborted();
    if(child)throw Error('OPSMAP_SCHEDULE_BUSY');
    const args=input.scheduledKind==='fixed' ? [fixedJobFile,'scheduled-task'] :
      fullJob?[jobFile,'scheduled',settings]:[jobFile,'fixed-scheduled'];
    if(signal)args.unshift('--max-old-space-size=144','--max-semi-space-size=8');
    if(signal&&['national','recent-delivery','recent-orders'].includes(input.scheduledKind))args.unshift('--expose-gc');
    const {OPSMAP_CHARTER_REPO_KEY_B64: tariffKey,...workerEnv}=env;
    const processHandle=launch(process.execPath,args,{env:workerEnv,stdio:['pipe',sourceJobs?'pipe':'ignore','pipe'],windowsHide:true});
    let settle, jobResult, stopReason;
    const completion=new Promise(resolve=>{settle=resolve;});
    const stop=reason=>{stopReason??=reason;processHandle.kill('SIGKILL');};
    const abort=()=>stop(signal.reason?.code==='OPSMAP_JOBS_MEMORY_GUARD'?'OPSMAP_JOBS_MEMORY_GUARD':'OPSMAP_JOBS_LEASE_LOST');
    if(signal?.aborted)abort();
    else signal?.addEventListener('abort',abort,{once:true});
    child=processHandle;
    let diagnostic='';
    // The child emits aggregate evidence only. Never forward raw output.
    if (sourceJobs && processHandle.stdout) {
      let line='', discarded=false;
      processHandle.stdout.on('data',chunk=>{
        for (const c of String(chunk)) {
          if (c!=='\n') {if (!discarded) {line+=c;if(line.length>1024)discarded=true;} continue;}
          try {
            const value=!discarded&&JSON.parse(line);
            const storage=githubArchiveStorageDiagnostic(value);
            if(storage)log(JSON.stringify({...storage,runId:receipt.runId,job:input.scheduledKind}));
            if(value?.component==='opsmap-stage-job-result'&&value.runId===receipt.runId&&value.job===input.scheduledKind){
              jobResult={state:value.state,error:value.error};
            }
            if(value?.component==='opsmap-stage-job-memory'&&value.runId===receipt.runId&&
                (['START','AFTER_NIGHT_DISPATCH','AFTER_DELIVERY','AFTER_ORDERS','END','AFTER_SCOPE_INDEX',
                  'AFTER_SCOPE_CHECKPOINTS','BEFORE_LEDGER_WRITE','AFTER_LEDGER_READBACK','REGISTRY_BEFORE_COMMIT'].includes(value.phase)||
                  /^REGISTRY_(?:OSAN|YEONGNAM|HONAM)_(?:START|END)$/.test(value.phase))){
              const memory=Object.fromEntries(['rss','heapUsed','external','arrayBuffers','peakRss']
                .map(key=>[key,boundedCount(value[key],1024*1024*1024)]));
              log(JSON.stringify({component:value.component,runId:receipt.runId,job:input.scheduledKind||null,phase:value.phase,...memory}));
            }
            if(value?.component==='opsmap-national-registry-sync'&&value.runId===receipt.runId&&
                ['PUBLISHED','VERIFIED_NOOP'].includes(value.state)&&boundedCount(value.count,30_000)!==null){
              log(JSON.stringify({component:value.component,runId:receipt.runId,state:value.state,
                count:value.count,checkedAt:value.checkedAt}));
            }
            if(value?.component==='opsmap-fixed-master-pages' && value.runId===receipt.runId) {
              const scan=fixedScanSummary(value);
              if(scan)log(JSON.stringify({component:value.component,runId:receipt.runId,...scan}));
            }
            if(value?.component==='opsmap-fixed-master-page-progress' && value.runId===receipt.runId &&
               fixedCenters.includes(value.center) && [1,2].includes(value.scan) &&
               boundedCount(value.page,119)!==null && boundedCount(value.rows,1000)!==null) {
              log(JSON.stringify({component:value.component,runId:receipt.runId,center:value.center,scan:value.scan,
                page:value.page,rows:value.rows,declaredRows:boundedCount(value.declaredRows),
                acceptedRows:boundedCount(value.acceptedRows)}));
            }
            if(value?.component==='opsmap-fixed-master-excel-center'&&value.runId===receipt.runId&&
                fixedCenters.includes(value.center)&&boundedCount(value.sourceRows,120_000)>0){
              log(JSON.stringify({component:value.component,runId:receipt.runId,center:value.center,
                sourceRows:value.sourceRows}));
            }
            if(value?.component==='opsmap-national-registry-followup'&&value.runId===receipt.runId&&
                ['PUBLISHED','VERIFIED_NOOP','FAILED'].includes(value.state)){
              const counts={};
              for(const field of ['cohort','rowsRead','pages','customers','details','admitted','updated','elapsedMs','peakRss']){
                if(Number.isSafeInteger(value[field])&&value[field]>=0)counts[field]=value[field];
              }
              log(JSON.stringify({component:value.component,runId:receipt.runId,state:value.state,...counts,
                ...(/^(?:NATIONAL_REGISTRY|FIXED_STORE)_[A-Z_]+$/.test(value.error||'')&&{error:value.error})}));
            }
            if(value?.component==='opsmap-fixed-master-targeted'&&value.runId===receipt.runId&&
               ['targetedReads','recovered','unverified'].every(field=>Number.isSafeInteger(value[field])&&value[field]>=0)){
              log(JSON.stringify({component:value.component,runId:receipt.runId,targetedReads:value.targetedReads,
                recovered:value.recovered,unverified:value.unverified}));
            }
            if(value?.component==='opsmap-fixed-master-failure'&&value.runId===receipt.runId&&
               /^FIXED_(?:MASTER|STORE)_[A-Z_]+$/.test(value.code||'')){
              log(JSON.stringify({component:value.component,runId:receipt.runId,code:value.code,
                ...(/^[A-Z_]{2,30}$/.test(value.phase||'')&&{phase:value.phase}),
                ...(/^[A-Z_]{2,40}$/.test(value.reason||'')&&{reason:value.reason}),
                ...(/^(?:011|012|013)$/.test(value.center||'')&&{center:value.center}),
                ...(/^(?:estCd|logCd|mainCarSeqNm|carSeq(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)Nm|totalCnt)$/.test(value.field||'')&&{field:value.field})}));
            }
            if(value?.component==='opsmap-fixed-master-sync' && value.runId===receipt.runId &&
               ['PUBLISHED','VERIFIED_NOOP','ALREADY_VERIFIED','BUSY','RETRY_HELD','FAILED'].includes(value.state)) {
              log(JSON.stringify({component:value.component,runId:receipt.runId,state:value.state,
                version:syncHash(value.version)?value.version:null,
                checkedAt:Number.isFinite(Date.parse(value.checkedAt))?value.checkedAt:null,
                matchedCount:boundedCount(value.matchedCount),
                ...(value.source==='FRESHON_FIXED_DISPATCH_EXCEL'?{source:value.source,
                  observedMatchedCount:boundedCount(value.observedMatchedCount),
                  retainedUnconfirmedCount:boundedCount(value.retainedUnconfirmedCount)}:{}),
                error:fixedError(value.error)}));
            }
            if(value?.component==='opsmap-national-registry-sync' && value.runId===receipt.runId &&
               ['PUBLISHED','VERIFIED_NOOP','ALREADY_VERIFIED','BUSY','ALREADY_ATTEMPTED','FAILED'].includes(value.state)) {
              const changes=value.changes&&Object.fromEntries(
                ['admitted','addressChanged','centerMoved','centerMoveUnconfirmed'].map(key=>[key,boundedCount(value.changes[key],30_000)]));
              if(changes&&value.changes.addressUnconfirmed!==undefined)
                changes.addressUnconfirmed=boundedCount(value.changes.addressUnconfirmed,30_000);
              log(JSON.stringify({component:value.component,runId:receipt.runId,state:value.state,
                count:Number.isSafeInteger(value.count)?value.count:null,
                checkedAt:Number.isFinite(Date.parse(value.checkedAt))?value.checkedAt:null,
                matchedByCenter:value.matchedByCenter?Object.fromEntries(['osan','yeongnam','honam'].map(center=>[center,
                  Number.isSafeInteger(value.matchedByCenter[center])?value.matchedByCenter[center]:null])):null,
                ...(changes&&Object.values(changes).every(count=>count!==null)?{changes}:{}),
                error:/^(?:NATIONAL_REGISTRY|FIXED_STORE)_[A-Z_]+$/.test(value.error||'')?value.error:null}));
            }
            if(value?.component==='opsmap-national-registry-source'&&value.runId===receipt.runId&&
               ['osan','yeongnam','honam'].includes(value.center)&&
               (['Y','N'].includes(value.status)&&(value.state==='VERIFIED'||value.state==='FAILED'&&
                ['TOTAL_CHANGED','PAGE_LIMIT','COUNT_EXCEEDED','EMPTY_PAGE','PAGE_SIZE','REPEATED_PAGE','FULL_SHORT','SCAN_LIMIT',
                 'WINDOW_SCOPE_INVALID','WINDOW_BOUNDARY_CHANGED','WINDOW_CONTENT_CHANGED'].includes(value.reason))||
                value.state==='FAILED'&&value.status===null&&['CENTER_RESULT','ACTIVE_SCOPE'].includes(value.reason))) {
              const counts=Object.fromEntries(['page','pages','expectedTotal','reportedTotal','collectedRows','pageRows']
                .map(key=>[key,boundedCount(value[key])]));
              log(JSON.stringify({component:value.component,runId:receipt.runId,state:value.state,
                center:value.center,status:value.status,reason:value.state==='FAILED'?value.reason:null,...counts}));
            }
            if(input.postalRebind&&value?.component==='opsmap-postal-registration-rebind'&&value.runId===receipt.runId&&
                ['PUBLISHED','VERIFIED_NOOP'].includes(value.state)&&syncHash(value.registry)){
              const counts=Object.fromEntries(['matchedCount','reusedCount','changedCount'].map(key=>[key,boundedCount(value[key],30_000)]));
              log(JSON.stringify({component:value.component,state:value.state,registry:value.registry,...counts}));
            }
            if(value?.component==='opsmap-night-order-review'&&value.runId===receipt.runId&&
               boundedCount(value.proposed,30_000)>0&&syncHash(value.sha256)) {
              log(JSON.stringify({component:value.component,runId:receipt.runId,job:input.scheduledKind,
                proposed:value.proposed,sha256:value.sha256}));
            }
            if(value?.component==='opsmap-recent-operations-sync' && value.runId===receipt.runId &&
               ['PUBLISHED','VERIFIED_NOOP','RECOVERY_CHECKPOINTED','SOURCE_UNAVAILABLE','BUSY','FAILED'].includes(value.state)) {
              const attempts=Array.isArray(value.recoveryBatch)&&value.recoveryBatch.length<=3?value.recoveryBatch:[value.recovery];
              const recovery=attempts.filter(attempt=>attempt&&/^\d{4}-\d{2}-\d{2}$/.test(attempt.date||'') &&
                ['osan','yeongnam','honam'].includes(attempt.centerKey) &&
                ['freshon_orders','delivery_admin'].includes(attempt.source) &&
                ['VERIFIED','NO_ACCEPTED_EVIDENCE','READ_FAILED','RETRY_LATER','SCOPE_BLOCKED'].includes(attempt.state) &&
                attempt.attemptedOn===receipt.date).map(attempt=>({date:attempt.date,centerKey:attempt.centerKey,source:attempt.source,
                state:attempt.state,attemptCount:[1,2,3].includes(attempt.attemptCount)?attempt.attemptCount:null,
                nextEligibleOn:/^\d{4}-\d{2}-\d{2}$/.test(attempt.nextEligibleOn||'')?attempt.nextEligibleOn:null}));
              const scopes=input.checkpointOnly&&Array.isArray(value.scopes)&&value.scopes.length<=3?
                value.scopes.filter(scope=>fixedCenters.includes(scope?.centerKey)&&
                  ['VERIFIED','NO_ACCEPTED_EVIDENCE'].includes(scope.state)).map(scope=>({
                    centerKey:scope.centerKey,state:scope.state,customers:boundedCount(scope.customers,30_000)
                  })):[];
              log(JSON.stringify({component:value.component,runId:receipt.runId,state:value.state,
                endDate:/^\d{4}-\d{2}-\d{2}$/.test(value.endDate||'')?value.endDate:null,
                ...(recovery.length?{recovery}:{}),
                ...(scopes.length?{scopes}:{}),
                error:/^(?:RECENT_OPERATIONS|FIXED_STORE)_[A-Z_]+$/.test(value.error||'')?value.error:null}));
            }
            if(value?.component==='opsmap-recent-orders-source' && value.runId===receipt.runId &&
               /^\d{4}-\d{2}-\d{2}$/.test(value.date||'') && ['osan','yeongnam','honam'].includes(value.centerKey) &&
               recentOrderStates.has(value.state)) {
              log(JSON.stringify({component:value.component,runId:receipt.runId,date:value.date,
                centerKey:value.centerKey,state:value.state}));
            }
            if(value?.component==='opsmap-recent-delivery-source' && value.runId===receipt.runId &&
               /^\d{4}-\d{2}-\d{2}$/.test(value.date||'') && ['osan','yeongnam','honam'].includes(value.centerKey) &&
               recentDeliveryStates.has(value.state)) {
              log(JSON.stringify({component:value.component,runId:receipt.runId,date:value.date,
                centerKey:value.centerKey,state:value.state}));
            }
            if(value?.component==='opsmap-freshon-night-dispatch'&&value.runId===receipt.runId&&
                /^\d{4}-\d{2}-\d{2}$/.test(value.date||'')&&
                ['CLOSED_DAY_PROOF','ALREADY_ARCHIVED','VERIFIED','ZERO_VERIFIED','SOURCE_UNAVAILABLE','SOURCE_UNCONFIRMED','CONFIRMED_PENDING_PEERS',
                  'ARCHIVE_UNAVAILABLE','CHECKPOINT_UNAVAILABLE','CHECKPOINT','DEFERRED_BUDGET','PUBLISHED','VERIFIED_NOOP'].includes(value.state)){
              log(JSON.stringify({component:value.component,runId:receipt.runId,date:value.date,state:value.state,
                centerKey:['osan','yeongnam','honam',...fixedCenters].includes(value.centerKey)?value.centerKey:null,
                ...(['EMPTY_PENDING','UNASSIGNED','CONFIRMED_ON_RECHECK'].includes(value.reason)?{reason:value.reason}:{}),
                ...(value.state==='CLOSED_DAY_PROOF'?{anchorRows:boundedCount(value.anchorRows),adjacent:boundedCount(value.adjacent),
                  target:boundedCount(value.target),rangeRows:boundedCount(value.rangeRows),comparisonRows:boundedCount(value.comparisonRows),matched:value.matched===true,officialZero:value.officialZero===true,
                  archiveType:['OFFICIAL','MIS'].includes(value.archiveType)?value.archiveType:'OTHER',vehicles:boundedCount(value.vehicles)}:{}),
                customers:boundedCount(value.customers),pendingScopes:boundedCount(value.pendingScopes),
                error:/^(?:NIGHT_DISPATCH|FRESHON_NIGHT_DISPATCH|FIXED_STORE)_[A-Z_]+$/.test(value.error||'')?value.error:null}));
            }
          } catch {/* Ignore unrelated stdout and malformed lines. */}
          line='';discarded=false;
        }
      });
    }
    let errorTail='',heapExhausted=false;
    processHandle.stderr.on('data',chunk=>{
      if(diagnostic.length<100) diagnostic=(diagnostic+chunk).slice(0,100);
      const combined=errorTail+String(chunk);
      heapExhausted ||= /FATAL ERROR:[^\r\n]*(?:heap out of memory|allocation failed)/i.test(combined);
      errorTail=combined.slice(-256);
    });
    const limits={generation:maxRuntime,fixed:FIXED_MASTER_WORKER_LIMIT,national:NATIONAL_REGISTRY_WORKER_LIMIT,
      recent:3*60_000,'recent-orders':3*60_000,'recent-delivery':3*60_000,'recent-repair':3*60_000,
      wms:2*60_000,'wms-night':2*60_000,postal:4*60_000};
    const timeout=setTimeout(()=>stop('OPSMAP_SCHEDULE_TIMEOUT'),limits[input.scheduledKind]??((fullJob?maxRuntime:0)+
      (fixedJob?FIXED_MASTER_WORKER_LIMIT:0)+(nationalJob?NATIONAL_REGISTRY_WORKER_LIMIT:0)+
      (recentJob?3*60_000:0)));
    timeout.unref();
    const release=async(exitCode,error,exitSignal)=>{
      if(child!==processHandle)return;
      child=null;
      clearTimeout(timeout);
      signal?.removeEventListener('abort',abort);
      const memoryEnd=memoryStart?await stageSyncMemoryEvents():null;
      const memoryEvents=memoryEnd&&Object.fromEntries(Object.keys(memoryStart).map(key=>[
        key,Math.max(0,memoryEnd[key]-memoryStart[key])
      ]));
      const failure=stopReason||(memoryEvents?.oom_kill>0&&exitSignal==='SIGKILL'?'OPSMAP_WORKER_CGROUP_OOM':
        exitSignal==='SIGKILL'?'OPSMAP_WORKER_UNEXPLAINED_SIGKILL':error);
      settle(exitCode===0&&jobResult&&!stopReason?jobResult:{state:'FAILED',error:failure||'OPSMAP_SYNC_FAILED'});
      log(JSON.stringify({component:'opsmap-scheduled-run',runId:receipt.runId,job:input.scheduledKind,exitCode,
        ...(typeof exitSignal==='string'&&/^SIG[A-Z0-9]+$/.test(exitSignal)?{exitSignal}:{}),
        ...(memoryStart!==undefined?{memoryEvents}:{}),error:failure || null}));
    };
    processHandle.once('error',()=>release(null,'OPSMAP_SCHEDULE_LAUNCH'));
    processHandle.once('close',(code,exitSignal)=>{
      const value=diagnostic.trim();
      const error=heapExhausted?'OPSMAP_WORKER_HEAP_EXHAUSTED':
        /^[A-Z][A-Z_0-9]{1,95}$/.test(value)?value:'OPSMAP_SYNC_FAILED';
      release(code,code===0?null:error,exitSignal);
    });
    processHandle.stdin.on('error',()=>{});
    processHandle.stdin.end(JSON.stringify(input));
    return completion;
  }
  return {resumeBackgroundAfterOfficialPublish};
}

export async function publishOpsmapScheduledRun({createWorker,durable,receipt}) {
  const reservation=await durable.reserve(receipt);
  if (reservation.state!=='STARTED') return {state:reservation.state,runId:receipt.runId};
  const {run}=reservation;
  const sources={};
  try {
    const worker=await createWorker((...args)=>recordSource(sources,...args));
    const result=await worker.sync({scheduledRun:run,durableActive:reservation.active});
    if (result.sourceReadComplete!==true) throw Error('OPSMAP_SCHEDULE_SOURCE_INCOMPLETE');
    const generation=await worker.read();
    if (!generation || generation.index.sha256!==result.generation) throw Error('OPSMAP_SCHEDULE_GENERATION');
    return result.state==='NOOP' ? await durable.confirmUnchanged(run,generation,result.observationHash,sources)
      : await durable.commit(run,generation,sources);
  } catch(error) {
    await durable.fail(run,error,sources).catch(()=>{});
    throw error;
  }
}
