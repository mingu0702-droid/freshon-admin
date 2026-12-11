import express from 'express';
import {createOpsmapTransferAccounting} from './opsmapTransferAccounting.js';
import {checkStageVerifiedBaseline,createOpsmapDurableGeneration,stageOpsmapDurableStorage,stageVerifiedBaselineConfig} from './opsmapDurableGeneration.js';
import {mountOpsmapScheduledRun,opsmapScheduleConfig} from './opsmapScheduledRun.js';
import {mountOpsmapWmsOfficialRoundHandoff} from './opsmapWmsOfficialRoundHandoff.js';
import {createStageWmsReleaseStore} from './stageWmsExportIndex.js';
import {opsmapPrimaryCollector,primaryScheduledArchiveEnv} from './stageScope.js';
import {stageDispatchFixedMasterScope,stageFixedMasterStorage} from './stageFixedMasterSync.js';
import {createStageNationalRegistryStorage,readStageNationalRegistryCompletion,stageNationalRegistryScope} from './stageNationalRegistry.js';
import {createNightDispatchOperatingReader,createStageNightDispatchArchive} from './stageNightDispatchArchive.js';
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
  const archive={...env,...primaryScheduledArchiveEnv(env,true)};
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
