import {createStageNightDispatchArchive,createNightDispatchOperatingReader} from './stageNightDispatchArchive.js';
import {createStageFixedMasterCustomerReader} from './stageFixedMasterExcel.js';
import {reconcileDispatchFixedScope,createStageDailyFixedMasterReader,stageFixedMasterStorage,stageFixedMasterBaseline} from './stageFixedMasterSync.js';
import {createStageNationalRegistrationSource,createStageNationalRegistryReader,createStageNationalRegistryStorage,
  planDispatchScopedNationalRegistry,publishDispatchScopedRegistryRefresh} from './stageNationalRegistry.js';
import {opsmapPrimaryCollector} from './stageScope.js';

export async function readStageDispatchRegistryWindows({archive,date,lowerBound,now=Date.now}) {
  const baselineAt=Date.parse(lowerBound);
  if(!Number.isFinite(baselineAt))throw Error('NATIONAL_REGISTRY_INCREMENTAL_BASELINE');
  const baselineDay=new Date(baselineAt+9*3_600_000).toISOString().slice(0,10);
  if(baselineDay>date)throw Error('NATIONAL_REGISTRY_INCREMENTAL_BASELINE');
  // A same-day full-registry receipt does not establish an earlier operating cohort.
  const previousEndDate=baselineDay===date?new Date(Date.parse(date)-86_400_000).toISOString().slice(0,10):baselineDay;
  const read=createNightDispatchOperatingReader({archive,previousEndDate,now});
  const dispatch=await read?.();
  if(!dispatch?.complete||dispatch.endDate!==date||dispatch.verifiedScopes!==270)
    throw Error('NATIONAL_REGISTRY_DISPATCH_SCOPE_UNAVAILABLE');
  const previousDispatch=await read.previousWindow();
  if(!previousDispatch?.complete||previousDispatch.endDate!==previousEndDate||previousDispatch.verifiedScopes!==270)
    throw Error('NATIONAL_REGISTRY_PREVIOUS_DISPATCH_SCOPE_UNAVAILABLE');
  return {dispatch,previousDispatch};
}

export async function prepareStageDispatchRegistry({
  env,receipt,previous,ref,lowerBound,checkpoint,saveCheckpoint,retryUnresolved=false,reconcileScope=false,allowCurrentExactRecovery=false,checkpointReplay=false,allowFullScopeScan=true
}) {
  if(checkpointReplay&&(Object.keys(checkpoint?.window?.completed??{}).length!==6||!checkpoint.targeted?.outcomes))
    throw Error('NATIONAL_REGISTRY_INCREMENTAL_CHECKPOINT');
  const {dispatch,previousDispatch}=await readStageDispatchRegistryWindows({
    archive:createStageNightDispatchArchive({env}),date:receipt.date,lowerBound});
  const codes=new Set(dispatch.rows.map(([code])=>code));
  const fixedStore=stageFixedMasterStorage({env});
  const reader=createStageDailyFixedMasterReader({store:fixedStore,baseline:stageFixedMasterBaseline({env,store:fixedStore})});
  let currentFixed=await reader.readObservation(receipt.date,[...codes]);
  if(currentFixed?.meta.state!=='SCHEDULED_OBSERVATION'||currentFixed.meta.runId!==receipt.runId)
    throw Error('NATIONAL_REGISTRY_INCREMENTAL_FIXED_UNAVAILABLE');
  if(reconcileScope&&!checkpointReplay&&currentFixed.meta.registryGeneration!==dispatch.version){
    await reconcileDispatchFixedScope({store:stageFixedMasterStorage({env,write:true,retryReads:true}),
      receipt,dispatch,previousDispatch,readCustomer:createStageFixedMasterCustomerReader({env})});
    currentFixed=await reader.readObservation(receipt.date,[...codes]);
  }
  if(currentFixed?.meta.runId!==receipt.runId||currentFixed.meta.registryGeneration!==dispatch.version||currentFixed.meta.registryCount!==codes.size)
    throw Error('NATIONAL_REGISTRY_INCREMENTAL_FIXED_SCOPE_MISMATCH');
  const calls={pages:0,customers:0,details:0};
  const source=createStageNationalRegistrationSource({env,allowFullScopeScan,scopeFirst:true,fetchImpl(input,options){
    if(checkpointReplay)throw Error('NATIONAL_REGISTRY_INCREMENTAL_CHECKPOINT');
    const url=new URL(input);
    const params=options?.body?new URLSearchParams(options.body):url.searchParams;
    if(url.pathname.endsWith('/getDetailInfoForSOSTCU001Page'))calls.details++;
    else if(params.has('estCd'))calls.customers++;
    else calls.pages++;
    return fetch(input,options);
  }});
  const upperBound=checkpoint?.upperBound??new Date().toISOString();
  let progress=checkpoint??{upperBound};
  const persist=async next=>{await saveCheckpoint(next);progress=next;};
  const window=await source.readIncrementalWindow({lowerBound,upperBound,baseRegistryVersion:ref.version,
    dispatchVersion:dispatch.version,operatingCodes:codes,checkpoint:progress.window,
    async saveCheckpoint(next,expected){
      if(Object.keys(progress.window?.completed??{}).length!==expected)return false;
      await persist({...progress,window:next});
      return true;
    }});
  const projected=await planDispatchScopedNationalRegistry({dispatch,previousDispatch,previousRows:previous,window,currentFixed,
    ...((checkpointReplay||allowCurrentExactRecovery)&&{verifiedTargetThrough:new Date().toISOString()}),
    retryUnresolved,readCustomer:source.readScopedCustomer,targetCheckpoint:progress.targeted,targetCheckpointInterval:25,
    async saveTargetCheckpoint(next,expected){
      if(Object.keys(progress.targeted?.outcomes??{}).length!==expected)return false;
      await persist({...progress,targeted:next});
      return true;
    }});
  return {...projected,dispatchVersion:dispatch.version,calls,upperBound,scanned:window.scanned,
    pages:Object.values(window.checkpoint.completed).reduce((n,scope)=>n+scope.pages,0)};
}

export async function publishStageDispatchRegistryAfterFixed({env,receipt,log=console.info}) {
  if(!opsmapPrimaryCollector(env))return;
  const started=Date.now();
  const store=createStageNationalRegistryStorage({env,write:true});
  const current=await createStageNationalRegistryReader({store}).read();
  if(!current?.lastSuccessAt||new Date(Date.parse(current.lastSuccessAt)+9*3600_000).toISOString().slice(0,10)!==receipt.date)
    throw Error('NATIONAL_REGISTRY_INCREMENTAL_BASELINE');
  const result=await prepareStageDispatchRegistry({env,receipt,previous:current.rows,ref:current.ref,
    lowerBound:current.lastSuccessAt,saveCheckpoint:async()=>{}});
  const published=await publishDispatchScopedRegistryRefresh({store,expectedVersion:current.ref.version,
    expectedSuccessAt:current.lastSuccessAt,projected:result});
  log(JSON.stringify({component:'opsmap-national-registry-followup',runId:receipt.runId,...published,
    cohort:result.operatingCodes.size,rowsRead:result.scanned,...result.calls,
    elapsedMs:Date.now()-started,peakRss:process.resourceUsage().maxRSS*1024}));
  return published;
}
