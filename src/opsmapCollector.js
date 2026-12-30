import {createStageRecentOperationsStore,syncStageRecentOperations} from './stageRecentOperations.js';
import {readStageDispatchRegistryWindows} from './stageDispatchRegistryWorker.js';
import express from 'express';
import {registerReady65} from './forward65.mjs';
import {createOpsmapTransferAccounting} from './opsmapTransferAccounting.js';
import {checkStageVerifiedBaseline,createOpsmapDurableGeneration,stageOpsmapDurableStorage,stageVerifiedBaselineConfig} from './opsmapDurableGeneration.js';
import {mountOpsmapScheduledRun,opsmapScheduleConfig} from './opsmapScheduledRun.js';
import {mountOpsmapWmsOfficialRoundHandoff} from './opsmapWmsOfficialRoundHandoff.js';
import {createStageWmsReleaseStore} from './stageWmsExportIndex.js';
import {opsmapPrimaryCollector,primaryScheduledArchiveEnv} from './stageScope.js';
import {createStageDailyFixedMasterReader,stageDispatchFixedMasterScope,stageFixedMasterStorage} from './stageFixedMasterSync.js';
import {readRegistryRecoveryBaseline,createStageNationalRegistryStorage,readStageNationalRegistryCompletion,stageNationalRegistryScope} from './stageNationalRegistry.js';
import {nightDispatchOperations,nightDispatchCenters,createNightDispatchOperatingReader,createStageNightDispatchArchive,probeRecoveryDays} from './stageNightDispatchArchive.js';
import {createCoordinateRecoveryPriority} from './opsmapCoordinateRecoveryPriority.js';
import {createGithubArchiveWriteLease} from './githubArchiveWriteLease.js';

const requiredApprovals=[
  'OPSMAP_STAGE_RECENT_OPERATIONS_SYNC_APPROVED',
  'OPSMAP_STAGE_RECENT_OPERATIONS_DELIVERY_APPROVED',
  'OPSMAP_STAGE_RECENT_OPERATIONS_ORDERS_APPROVED',
  'OPSMAP_STAGE_CURRENT_POSTAL_REFRESH_APPROVED',
  'OPSMAP_STAGE_CURRENT_POSTAL_REFRESH_WRITE_APPROVED',
  'OPSMAP_STAGE_WMS_FRESHON_VALIDATION_APPROVED',
  'OPSMAP_STAGE_WMS_FRESHON_JSON_PUBLISH_APPROVED',
  'OPSMAP_STAGE_WMS_NIGHT_SLOT_APPROVED'
];

const dailyJobs=['fixed','national','recent','recent-delivery','recent-orders','recent-repair','wms','postal'];

export async function verifyOpsmapCollectorStorage(env=process.env){
  if(!opsmapPrimaryCollector(env)||env.OPSMAP_GITHUB_WRITE_COORDINATION_REF!=='stage/opsmap-write-coordination')
    throw Error('OPSMAP_COLLECTOR_WRITE_COORDINATION_REQUIRED');
  await Promise.all(['stage/opsmap-snapshots','stage/opsmap-postal-v1','stage/opsmap-wms-exports'].map(branch=>
    createGithubArchiveWriteLease({repo:'mingu0702-droid/freshon-cache',branch,
      controlRef:env.OPSMAP_GITHUB_WRITE_COORDINATION_REF,token:env.OPSMAP_PRIMARY_ARCHIVE_WRITE_TOKEN}).verify()));
}

function collectorRegistry({env,fetchImpl}) {
  const baseline=stageVerifiedBaselineConfig(env);
  if(!baseline)throw Error('OPSMAP_COLLECTOR_BASELINE_REQUIRED');
  const baselineOnly=env.OPSMAP_PRIMARY_BASELINE_ONLY_APPROVED==='1'&&
    !env.OPSMAP_STAGE_SYNC_ARCHIVE_KEY_B64&&!env.OPSMAP_STAGE_SYNC_JOB_SETTINGS_FILE;
  const options={readOnlyView:true,retainCoverageFiles:false};
  const configured=baselineOnly?null:stageOpsmapDurableStorage({env,fetchImpl});
  const seed=stageOpsmapDurableStorage({env,fetchImpl,baselineKey:baseline.baselineKey});
  return async () => {
    const durable=configured&&createOpsmapDurableGeneration({...configured,...options});
    const original=createOpsmapDurableGeneration({...seed,...options});
    try {
      const generation=await durable?.read()??checkStageVerifiedBaseline(await original.readBaseline(baseline.ref));
      return {registry:generation.registry,ledger:generation.ledger,generation:generation.index.sha256,
        expiresAt:Infinity,counts:{registered:generation.registry.size}};
    } finally {
      await durable?.dispose();
      await original.dispose();
    }
  };
}

export function createOpsmapCollectorApp({
  env=process.env, fetchImpl=fetch, now=Date.now, log=console.log, launch, measureMemory, openJobStore,
  readRegistry=collectorRegistry
}={}) {
  if(!opsmapPrimaryCollector(env))throw Error('OPSMAP_COLLECTOR_IDENTITY_REQUIRED');
  if(env===process.env && env.OPSMAP_GITHUB_WRITE_COORDINATION_REF!=='stage/opsmap-write-coordination')
    throw Error('OPSMAP_COLLECTOR_WRITE_COORDINATION_REQUIRED');
  const {OPENAI_API_KEY:apiKey73,...sharedEnv73}=env;
  const archive={...sharedEnv73,...primaryScheduledArchiveEnv(sharedEnv73,true)};
  const clock=opsmapScheduleConfig(archive);
  if(typeof clock.secret!=='string'||clock.secret.length<32||clock.secret.length>512||
      !/^\d{1,30}$/.test(clock.scheduleId||'')||!/^[a-f0-9]{64}$/.test(clock.executorHash||'')||
      clock.secret===env.OPSMAP_STAGE_SYNC_SCHEDULER_SECRET||
      requiredApprovals.some(key=>archive[key]!=='1'))throw Error('OPSMAP_COLLECTOR_SCHEDULE_CONFIG');
  const nationalStore=createStageNationalRegistryStorage({env:archive,fetchImpl,now});
  if(!nationalStore)throw Error('OPSMAP_COLLECTOR_REGISTRY_CONFIG');
  const activeRegistry=readRegistry({env:archive,fetchImpl});
  const readDispatch=createNightDispatchOperatingReader({archive:createStageNightDispatchArchive({env:archive,fetchImpl,now}),now});
  const app=express();
  app.use(createOpsmapTransferAccounting({service:'collector',now,log}).middleware);
  let dailyQueue,scheduled;
  const recovery=createCoordinateRecoveryPriority({env:archive,launch,measureMemory,now,log});
  let officialHandoffActive=false;
  const coordinateRecovery=recovery?{pause:recovery.pause,request(){
    if(!officialHandoffActive)recovery.request();
  }}:null;
  app.disable('x-powered-by');
  registerReady65(app,express,archive,clock,apiKey73);
  // Queue observations are already loaded by the worker. Health never reads a ledger.
  app.get('/api/health',(_req,res)=>res.set('Cache-Control','no-store')
    .json({ok:true,scope:'collector',...(dailyQueue&&{dailyQueue})}));
  if(!createStageWmsReleaseStore({env:archive,fetchImpl,official:true})||
      !mountOpsmapWmsOfficialRoundHandoff(app,{env:archive,clock,fetchImpl,now,log,
        ...(recovery&&{pauseBackground(){officialHandoffActive=true;recovery.pause();},
          resumeBackground(){officialHandoffActive=false;scheduled?.resumeBackgroundAfterOfficialPublish();}})}))
    throw Error('OPSMAP_COLLECTOR_WMS_HANDOFF_REQUIRED');
  scheduled=mountOpsmapScheduledRun(app,{env:archive,now,log,launch,measureMemory,openJobStore,coordinateRecovery,
    requiredDailyJobs:dailyJobs,observeDailyQueue:state=>{dailyQueue=state;},
    openDispatchStore:()=>stageFixedMasterStorage({env:archive,fetchImpl,write:true}),
    async verifyRecoveryScope(receipt,{repairRecent,reason,pendingDay}){
      // A fresh projection must see late archive publications, including yesterday.
      const source=createStageNightDispatchArchive({env:archive,fetchImpl,now});
      const lowerBound=await readRegistryRecoveryBaseline(nationalStore,receipt,reason);
      if(!lowerBound)return null;
      const probe=await probeRecoveryDays(source,receipt.date,pendingDay);
      if(probe.pendingDay)return probe;
      const windows=await readStageDispatchRegistryWindows({archive:probe.archive,date:receipt.date,lowerBound,now})
        .catch(error=>{
          if(/^NATIONAL_REGISTRY_(PREVIOUS_)?DISPATCH_SCOPE_UNAVAILABLE$/.test(error.message))return null;
          throw error;
        });
      if(!windows)return null;
      const {dispatch,previousDispatch}=windows;
      const reader=createStageDailyFixedMasterReader({store:stageFixedMasterStorage({env:archive,fetchImpl}),baseline:{load:async()=>null},now});
      const fixed=await reader.readObservation(receipt.date,[]);
      if(fixed?.meta.state!=='SCHEDULED_OBSERVATION'||fixed.meta.runId!==receipt.runId||
          ![dispatch,previousDispatch].some(w=>w.version===fixed.meta.registryGeneration&&w.rows.length===fixed.meta.registryCount))return null;
      if(!repairRecent)return dispatch;
      const day=new Date(Date.parse(receipt.date)-86400000).toISOString().slice(0,10);
      const scopes=await source.readDay(day);
      const store=createStageRecentOperationsStore({env:archive,fetchImpl,now,coordinateHistory:true});
      if(!store)return null;
      const base=(await store.read())?.ledger;
      if(!base||base.endDate>day||scopes.length!==3||!nightDispatchCenters.every(center=>
          scopes.some(s=>s.date===day&&s.centerKey===center&&['VERIFIED','ZERO_VERIFIED'].includes(s.state))))return null;
      const evidence=nightDispatchOperations(scopes);
      const previous=base.days.filter(s=>s.date===day&&s.source==='wms_dispatch');
      if(previous.some(s=>s.rows.length&&!evidence.find(row=>row.centerKey===s.centerKey)?.rows.length))return null;
      return {...dispatch,recentRevalidated:await revalidateRecentDispatch({receipt,now,day,base,evidence,stored:await store.readDay(day)})};
    },
    readNationalCompletion:receipt=>readStageNationalRegistryCompletion(nationalStore,receipt),
    readNationalScope:async()=>stageNationalRegistryScope(await activeRegistry()),
    readFixedScope:async()=>{
      if(!readDispatch)return null;
      const dispatch=await readDispatch();
      const active=await activeRegistry();
      return stageDispatchFixedMasterScope(active,dispatch);
    }});
  return app;
}

// Run the actual merge and validation path without any writer, source reader,
// checkpoint or network capability. Missing evidence alone never authorizes a retry.
export async function revalidateRecentDispatch({receipt,now,day,base,evidence,stored}){
  if(evidence.length!==nightDispatchCenters.length||!nightDispatchCenters.every(center=>
      evidence.some(s=>s.date===day&&s.centerKey===center&&s.source==='wms_dispatch')))return false;
  let ledger=base;
  try{
    const result=await syncStageRecentOperations({receipt,now,store:{
      read:async()=>({ledger}),readDay:async()=>stored,write:async next=>{ledger=next;}
    },readNightDispatch:async()=>({scopes:evidence})});
    if(result.state!=='PUBLISHED'||result.endDate!==day)return false;
    return evidence.every(scope=>{
      const matches=rows=>rows.find(s=>s.source===scope.source&&s.centerKey===scope.centerKey&&s.date===day);
      const actual=matches(ledger.days);
      if(!actual)return false;
      const codes=new Set(actual.rows.map(row=>row.customerCode));
      return [...(matches(base.days)?.rows??[]),...scope.rows].every(row=>codes.has(row.customerCode));
    })&&base.days.filter(s=>s.date===day&&s.source==='wms_dispatch').length<3;
  }catch{return false;}
}
