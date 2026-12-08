import {createStageNightDispatchArchive,createNightDispatchOperatingReader} from './stageNightDispatchArchive.js';
import {createStageDailyFixedMasterReader,stageFixedMasterStorage,stageFixedMasterBaseline} from './stageFixedMasterSync.js';
import {createStageNationalRegistrationSource,createStageNationalRegistryReader,createStageNationalRegistryStorage,
  planDispatchScopedNationalRegistry,publishDispatchScopedRegistryRefresh} from './stageNationalRegistry.js';
import {opsmapPrimaryCollector} from './stageScope.js';

export async function prepareStageDispatchRegistry({
  env,receipt,previous,ref,lowerBound,checkpoint,saveCheckpoint
}) {
  const readDispatch=createNightDispatchOperatingReader({archive:createStageNightDispatchArchive({env})});
  const dispatch=await readDispatch?.();
  if(!dispatch?.complete||dispatch.endDate!==receipt.date||dispatch.verifiedScopes!==270)
    throw Error('NATIONAL_REGISTRY_DISPATCH_SCOPE_UNAVAILABLE');
  const codes=new Set(dispatch.rows.map(([code])=>code));
  const fixedStore=stageFixedMasterStorage({env});
  const reader=createStageDailyFixedMasterReader({store:fixedStore,baseline:stageFixedMasterBaseline({env,store:fixedStore})});
  const currentFixed=await reader.readObservation(receipt.date,[...codes]);
  if(currentFixed?.meta.state!=='SCHEDULED_OBSERVATION'||currentFixed.meta.runId!==receipt.runId)
    throw Error('NATIONAL_REGISTRY_INCREMENTAL_FIXED_UNAVAILABLE');
  const calls={pages:0,customers:0,details:0};
  const source=createStageNationalRegistrationSource({env,fetchImpl(input,options){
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
  const projected=await planDispatchScopedNationalRegistry({dispatch,previousRows:previous,window,currentFixed,
    readCustomer:source.readScopedCustomer,targetCheckpoint:progress.targeted,targetCheckpointInterval:25,
    async saveTargetCheckpoint(next,expected){
      if(Object.keys(progress.targeted?.outcomes??{}).length!==expected)return false;
      await persist({...progress,targeted:next});
      return true;
    }});
  return {...projected,calls,scanned:window.scanned,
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
