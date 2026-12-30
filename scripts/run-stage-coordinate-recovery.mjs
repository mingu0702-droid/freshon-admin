import {prepareFreshonLogisticsAddress} from '../src/freshonLogisticsAddress.js';
import {officialAddressKey} from '../src/opsmapOfficialAddressLookup.js';
import {coordinateAddressHash} from '../src/opsmap-abc/opsmapAutoCoordinates.js';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {createStageCoordinateRecoveryStore} from '../src/stageCoordinateRecoveryStore.js';
import {openApprovedCoordinateCatalog,runPublishedCoordinateRecovery} from '../src/stageCoordinateRecovery.js';
import {prepareRecoveryCoordinateAddress} from '../src/coordinateLookupOutcome.js';
import {createKakaoCoordinateConnection} from '../src/opsmap-abc/kakaoCoordinateConnection.js';
import {createProductionGeocodeBudgetGithubStore} from '../src/opsmap-abc/manualPinGithubStore.js';
import {opsmapPrimaryCollector} from '../src/stageScope.js';
import {createStageNationalRegistryReader,createStageNationalRegistryStorage,createStageNationalRegistrationSource} from '../src/stageNationalRegistry.js';
import {createStageNightDispatchArchive,createNightDispatchOperatingReader} from '../src/stageNightDispatchArchive.js';
import {createJusoCoordinateReview,createRelatedParcelEvidence,explicitBuildingKeys} from '../src/opsmapJusoCoordinateReview.js';
import {definitiveJusoReview} from '../src/opsmapCoordinateRecoveryQueue.js';
import {ministryConflict} from '../src/opsmapCoordinateFollowup.js';
import {reviewCoordinateSources,recoveryCustomerFetch,recoveryCustomerFailure} from '../src/opsmapCoordinateProviderChain.js';
import {createStageRecentOperationsStore} from '../src/stageRecentOperations.js';
import {createStageWmsDispatchExportReader} from '../src/opsmapWmsDispatchExport.js';
import {syncDigest,syncHash} from '../src/opsmapSyncGeneration.js';
import {checkStageVerifiedBaseline,createOpsmapDurableGeneration,stageOpsmapDurableStorage,
  stageVerifiedBaselineConfig} from '../src/opsmapDurableGeneration.js';

import {createGeoapifyCheckpointQuota,createGeoapifyCoordinateReview,geoapifyAddressRetryMs,storeCoordinateReviewDecision} from '../src/opsmapGeoapifyCoordinateReview.js';

const env=process.env;
const timing={};
async function measure(phase,work){
  const began=performance.now();
  try{return await work();}
  finally{
    const stats=timing[phase]??={count:0,ms:0};
    stats.count++;
    stats.ms+=Math.round(performance.now()-began);
  }
}
const appRoot=fileURLToPath(new URL('../',import.meta.url));
async function baselinePoints(approved){
  const seed=stageOpsmapDurableStorage({env,baselineKey:approved.baselineKey});
  const reader=createOpsmapDurableGeneration({...seed,readOnlyView:true,retainCoverageFiles:false});
  try{
    const generation=checkStageVerifiedBaseline(await reader.readBaseline(approved.ref));
    return Object.fromEntries([...generation.registry].filter(([,row])=>row.hasPoint&&syncHash(row.addressHash))
      .map(([code,row])=>[code,[row.addressHash,row.coordinateSource==='MANUAL_PIN',Number(row.lat),Number(row.lng)]]));
  }finally{await reader.dispose();}
}
async function main(){
  const started=Date.now();
  if(!opsmapPrimaryCollector(env)||env.OPSMAP_PRIMARY_COORDINATE_RECOVERY_APPROVED!=='1')
    throw Error('COORDINATE_WORKER_APPROVAL');
  const raw=env.OPSMAP_PRIMARY_COORDINATE_RECOVERY_CATALOG_JSON;
  if(typeof raw!=='string'||raw.length>8*1024)throw Error('COORDINATE_CATALOG_UNAVAILABLE');
  const source=JSON.parse(raw);
  const approved=stageVerifiedBaselineConfig(env);
  if(!approved)throw Error('COORDINATE_BASELINE_UNAVAILABLE');
  // This process runs one plan. Keep archive readers (and their complete caches)
  // scoped to the one projection, not to the lifetime of the provider loop.
  const nationalStore=createStageNationalRegistryStorage({env});
  const dispatchArchive=createStageNightDispatchArchive({env});
  if(!nationalStore)throw Error('COORDINATE_ARCHIVE_UNAVAILABLE');
  if(!dispatchArchive)throw Error('COORDINATE_OPERATING_SCOPE_UNVERIFIED');
  const config={
    state:createStageCoordinateRecoveryStore({env,write:true,workerSession:true}),
    national:{read:()=>createStageNationalRegistryReader({store:nationalStore}).read()},
    history:createStageRecentOperationsStore({env,coordinateHistory:true}),
    wms:createStageWmsDispatchExportReader({env})
  };
  if(Object.values(config).some(value=>!value))throw Error('COORDINATE_ARCHIVE_UNAVAILABLE');
  const catalog=await openApprovedCoordinateCatalog(source,{appRoot,readToken:env.OPSMAP_PRIMARY_ARCHIVE_READ_TOKEN});
  // 보완 색인 변경은 해당 주소의 evidenceRevision만 갱신한다.
  const {representativeIndex:unusedIndex,shopSupply:unusedSupply,...baseSource}=source;
  const providerApproved=env.OPSMAP_COORDINATE_EXTERNAL_ADDRESS_TRANSFER_APPROVED==='1';
  let geoapifyCalls=0;
  const geoapifyExecution={id:randomUUID(),until:started+420_000};
  const geoapify=providerApproved?createGeoapifyCoordinateReview({env,quota:createGeoapifyCheckpointQuota(config.state,{execution:geoapifyExecution}),
    fetchImpl(...args){
      geoapifyCalls++;
      return fetch(...args);
    }}):null;
  const jusoCalls={search:0,coordinates:0};
  const jusoResults={};
  const useProviderLimit=env.OPSMAP_JUSO_DAILY_LIMIT==='provider';
  const ministryQuota=createGeoapifyCheckpointQuota(config.state,{source:'juso'});
  const priorReviews=useProviderLimit?(await config.state.read()).checkpoint?.providerReviews?.candidates:null;
  const lastJuso=new Map();
  for(const review of Object.values(priorReviews??{})){
    for(const {addressHash,at} of review.jusoAttempts??[]){
      if(at>(lastJuso.get(addressHash)??0))lastJuso.set(addressHash,at);
    }
  }
  const jusoReviewMemo=new Map();
  const attemptsByCode=new Map();
  const relatedParcels=createRelatedParcelEvidence();
  const juso=await createJusoCoordinateReview({env,relatedParcels,collectEvidence:true,
    canContinue:()=>Date.now()<reviewDeadline,async allowRequest(request,onDenied){
    const {addressHash}=request;
    const at=Date.now();
    const until=(lastJuso.get(addressHash)??-Infinity)+geoapifyAddressRetryMs;
    if(at<until){
      onDenied?.('SAME_ADDRESS_COOLDOWN',until);
      return false;
    }
    // The address reservation survives a shutdown between the provider call and the result save.
    beginProviderResultFlush();
    const allowed=await measure('quota',()=>ministryQuota.reserve(request,onDenied));
    if(allowed)lastJuso.set(addressHash,at);
    return allowed;
  },quota:{...ministryQuota,
    reserve:(request,onDenied)=>measure('quota',()=>ministryQuota.reserve(request,onDenied))},
    fetchImpl(url,options){
      const phase=url.endsWith('/addrCoordApi.do')?'coordinates':'search';
      jusoCalls[phase]++;
      return measure(phase,()=>fetch(url,options));
    }}).catch(()=>null);
  const fullRecovery=!!juso&&useProviderLimit;
  const providerBatchSize=fullRecovery?250:juso&&Number(env.OPSMAP_JUSO_DAILY_LIMIT)>10?50:5;
  const reviewDeadline=started+(providerBatchSize>5?380_000:50_000);
  // Keep time for an in-flight group, one bounded district read and verified persistence.
  const providerStartDeadline=reviewDeadline-(fullRecovery&&catalog.deferDistrict?100_000:0);
  const providerConcurrency=fullRecovery?(env.OPSMAP_COORDINATE_WORKER_RETRY==='1'?2:4):1;
  let pendingResults=[], resultFlushes=[];
  function saveReview(customer,result,approvals){
    const save=()=>measure('resultStore',()=>storeCoordinateReviewDecision(config.state,customer,result,approvals));
    if(!fullRecovery)return save();
    pendingResults.push(save);
    return {status:'PENDING_BATCH_WRITE'};
  }
  function beginProviderResultFlush(){
    if(!pendingResults.length)return;
    const pending=pendingResults;
    pendingResults=[];
    // Register result mutations before the next reservation joins the same store batch.
    resultFlushes.push(Promise.all(pending.map(save=>save().catch(()=>({status:'PROVIDER_UNAVAILABLE'})))));
  }
  async function flushProviderResults({hasNext}){
    // Keep at most one completed group pending if the next group can combine its writes.
    if(!hasNext||pendingResults.length>providerConcurrency)beginProviderResultFlush();
    const flushed=resultFlushes;
    resultFlushes=[];
    return (await Promise.all(flushed)).flat();
  }
  const providerReviewed={first:0,retry:0};
  let setupMs=null, deadlineReached=false;
  const reviewJuso=juso&&(async input=>{
    if(input.priorJuso)return input.priorJuso;
    const key=JSON.stringify([officialAddressKey(input.address),input.postcode,officialAddressKey(input.verifiedLotAddress),
      input.officialSearch?.hash,input.addressLink?.buildingId,input.buildingKeys]);
    let lookup=fullRecovery?jusoReviewMemo.get(key):null;
    if(!lookup){
      lookup=juso({...input,onAttempt(addressHash,credits){
        if(!fullRecovery)return;
        const recorded=attemptsByCode.get(input.customerCode)??[];
        recorded.push({addressHash,credits,at:Date.now()});
        attemptsByCode.set(input.customerCode,recorded);
      }});
      if(fullRecovery)jusoReviewMemo.set(key,lookup);
    }
    const result=await lookup;
    const status=result?.status==='BUILDING_UNVERIFIED'&&result.reason||result?.status||'INVALID_RESPONSE';
    jusoResults[status]=(jusoResults[status]??0)+1;
    return result;
  });
  let kakao=null;
  if(providerApproved&&env.OPSMAP_KAKAO_COORDINATE_CORROBORATION_APPROVED==='1'&&
     env.OPSMAP_COORDINATE_KAKAO_BUDGET_WRITER&&env.OPSMAP_PIN_STORE_REPO&&env.OPSMAP_PIN_STORE_BRANCH) {
    try {
      const store=createProductionGeocodeBudgetGithubStore({repo:env.OPSMAP_PIN_STORE_REPO,
        token:env.OPSMAP_COORDINATE_KAKAO_BUDGET_WRITER,branch:env.OPSMAP_PIN_STORE_BRANCH});
      if(store)kakao=createKakaoCoordinateConnection({env,store});
    } catch {
      // Invalid optional provider configuration must not block recovery from local data.
    }
  }
  const deliveryDays=new Map();
  const readDelivery=async input=>{
    if(input.centerGroup!=='osan'||!input.lastDeliveryDate) return {status:'OUTSIDE_DELIVERY_SCOPE'};
    const date=input.lastDeliveryDate;
    if(!deliveryDays.has(date))deliveryDays.set(date,Promise.resolve(
      config.history.readCoordinateScope({date,centerKey:'osan',source:'delivery_admin'})
    ).then(saved=>new Set((saved?.evidence?.rows??[])
      .filter(row=>row.evidence==='delivery_completed').map(row=>row.customerCode))));
    const confirmed=(await deliveryDays.get(date)).has(input.customerCode);
    return {status:confirmed?'DELIVERY_ACTIVITY_CONFIRMED_NO_COORDINATE':'DELIVERY_EVIDENCE_UNAVAILABLE'};
  };
  const kakaoReview=kakao?async ({address},{checked})=>{
    if(checked.some(ministryConflict))return {status:'NOT_ELIGIBLE'};
    const access=await kakao.status();
    const input=prepareRecoveryCoordinateAddress(address);
    if(!access.enabled||!input.query) return {status:'KAKAO_BUDGET_UNAVAILABLE'};
    const outcome=await kakao.lookup(input.query);
    return {status:outcome.data?.exact?'KAKAO_REQUEST_ONLY_MATCH':'NO_VERIFIED_BUILDING'};
  }:null;
  const reviewGeoapify=geoapify&&((input,{checked})=>checked.some(x=>x.provider==='juso'&&x.reason==='BUILDING_NAME_MISMATCH')?
    {status:'NOT_ELIGIBLE'}:geoapify({...input,reviewedBacklog:fullRecovery&&
    env.OPSMAP_COORDINATE_EXISTING_BACKLOG_APPROVED==='1'&&checked.some(entry=>entry.provider==='juso'&&
      definitiveJusoReview(entry.status))}));
  const providerHolds={};
  const providers=[['juso',reviewJuso],['geoapify',reviewGeoapify],['kakao',kakaoReview],['delivery',readDelivery]];
  const readCustomerLogistics=(juso||geoapify||kakao)&&createStageNationalRegistrationSource({env,fetchImpl:recoveryCustomerFetch(fetch)})?.readCustomerLogistics;
  const reviewMissingAddress=readCustomerLogistics ? async target=>{
    if(Date.now()>=(target.officialSearch?reviewDeadline:providerStartDeadline)){deadlineReached=true;return false;}
    setupMs??=Date.now()-started;
    providerReviewed[target.previousReview?'retry':'first']++;
    // Scope comes from the active registry and the verified 90-day dispatch population.
    let customer;
    let failure;
    try {
      customer=await measure('freshon',()=>readCustomerLogistics(target.row.customerCode));
    } catch (error) {
      failure=recoveryCustomerFailure(error);
    }
    const fail=status=>saveReview({
      customerCode:target.row.customerCode,addressHash:target.addressHash,lastDeliveryDate:target.row.lastDeliveryDate,
      binding:target.binding,officialRecheck:Boolean(target.officialSearch)
    },{checked:[{provider:'freshon',status}]});
    if (failure) return fail(failure);
    if (!customer||customer.customerCode!==target.row.customerCode||target.row.lifecycle!=='ACTIVE'||
        customer.centerGroup!==target.row.centerGroup) return fail('ADDRESS_UNVERIFIED');
    const validateStarted=performance.now();
    const fresh=prepareFreshonLogisticsAddress(customer.basicAddress,customer.postalCode,customer.detailAddress);
    const registered=prepareFreshonLogisticsAddress(target.row.basicAddress,target.row.postalCode);
    const addressKey=officialAddressKey(fresh.queries[0]);
    const sameRegistration=!registered.requiresBuildingProof&&registered.queries.some(query=>officialAddressKey(query)===addressKey);
    const sameOriginalAddress=coordinateAddressHash(customer.basicAddress)===target.addressHash;
    const stats=timing.addressValidation??={count:0,ms:0};
    stats.count++;
    stats.ms+=Math.round(performance.now()-validateStarted);
    if (fresh.postalConflict||registered.postalConflict||registered.postcode&&fresh.postcode&&registered.postcode!==fresh.postcode)
      return fail('POSTCODE_MISMATCH');
    if (!fresh.postcode||fresh.requiresBuildingProof||fresh.queries.length!==1||!addressKey||
        !(sameRegistration||sameOriginalAddress))
      return fail('ADDRESS_UNVERIFIED');
    const alternate=prepareFreshonLogisticsAddress(customer.detailAddress);
    const verifiedLotAddress=fresh.addressKind==='ROAD'&&alternate.addressKind==='LOT'&&
      !alternate.requiresBuildingProof&&alternate.queries.length===1?alternate.queries[0]:undefined;
    const addressLink=catalog.addressLink?.(fresh.queries[0],fresh.postcode);
    const {officialSearch}=target;
    const officialProviders=[['juso',reviewJuso]];
    if(!target.candidateRecheck&&officialSearch&&reviewGeoapify&&
        addressLink?.buildingId===officialSearch.buildingId&&coordinateAddressHash(addressLink.road)===officialSearch.hash){
      officialProviders.push(['geoapify',(input,context)=>{
        const decision=context.checked[0];
        if(!definitiveJusoReview(decision?.status)||ministryConflict(decision))return {status:'NOT_ELIGIBLE'};
        return reviewGeoapify(input,context);
      }]);
    }
    const result=await reviewCoordinateSources({addressLink,address:fresh.queries[0],postcode:fresh.postcode,verifiedLotAddress,officialSearch,
      buildingKeys:explicitBuildingKeys(customer.basicAddress,target.row.basicAddress),
      customerCode:customer.customerCode,centerGroup:customer.centerGroup,lastDeliveryDate:target.row.lastDeliveryDate,
      priorJuso:target.priorJuso,
      newOrChanged:target.newOrChanged===true},target.candidateRecheck||officialSearch?officialProviders:providers);
    for(const {provider,status,reason} of result.checked){
      if(provider==='geoapify'&&status==='ROAD_EVIDENCE_REQUIRED'){
        providerHolds.geoapify_ROAD_EVIDENCE_REQUIRED=(providerHolds.geoapify_ROAD_EVIDENCE_REQUIRED??0)+1;
      }else if(reason&&['QUOTA_UNAVAILABLE','QUOTA_BLOCKED','REQUEST_BLOCKED'].includes(status)){
        const label=provider+'_'+reason;
        providerHolds[label]=(providerHolds[label]??0)+1;
      }
    }
    return saveReview({customerCode:customer.customerCode,binding:target.binding,
      addressLink,lifecycle:target.row.lifecycle,basicAddress:fresh.queries[0],postcode:fresh.postcode,addressHash:target.addressHash,
      officialRecheck:Boolean(officialSearch),
      lastDeliveryDate:target.row.lastDeliveryDate},result,{
      jusoAttempts:attemptsByCode.get(customer.customerCode),jusoAttemptsReserved:fullRecovery,
      rebindCurrentAddress:fullRecovery,
      publishJuso:env.OPSMAP_JUSO_COORDINATE_PUBLISH_APPROVED==='1'&&env.OPSMAP_COORDINATE_PROVIDER_READER_CONFIRMED==='1',
      publishGeoapify:!!geoapify&&env.OPSMAP_GEOAPIFY_COORDINATE_PUBLISH_APPROVED==='1'&&
        env.OPSMAP_COORDINATE_PROVIDER_READER_CONFIRMED==='1'
    });
  } : null;
  const readOperating=()=>createNightDispatchOperatingReader({archive:dispatchArchive})();
  const {createPublishedShopReview}=await import('../src/opsmapPublishedShopReview.js');
  const shopReview=createPublishedShopReview({catalog,relatedParcels,deadline:reviewDeadline,reviewJuso,
    publishJuso:env.OPSMAP_JUSO_COORDINATE_PUBLISH_APPROVED==='1'&&env.OPSMAP_COORDINATE_PROVIDER_READER_CONFIRMED==='1'});
  const result=await runPublishedCoordinateRecovery({...config,catalog,expandedRecovery:fullRecovery,shopReview,reviewMissingAddress,readOperating,providerBatchSize,providerConcurrency,flushProviderResults:fullRecovery?flushProviderResults:null,
    reviewBacklog:env.OPSMAP_COORDINATE_EXISTING_BACKLOG_APPROVED==='1',evidenceVersion:syncDigest(baseSource),
    baselineVersion:syncDigest(approved.ref),readBaselinePoints:()=>baselinePoints(approved)});
  if(result.result.shopReview?.stale)throw Error('COORDINATE_RECOVERY_STALE');
  if(result.result.missing>0&&Date.now()>=providerStartDeadline)deadlineReached=true;
  console.log(JSON.stringify({state:result.result.missing>0?'PARTIAL':'VERIFIED',...result,geoapifyEnabled:!!geoapify,geoapifyCalls,
    jusoEnabled:!!juso,jusoCalls,jusoResults,providerHolds,providerReviewed,setupMs,deadlineReached,timing}));
}
main().catch(error=>{
  const code=error?.code||error?.message;
  console.log(JSON.stringify({state:'FAILED',code:/^(?:COORDINATE|FIXED|WMS_EXPORT|RECENT_OPERATIONS|PUBLIC_ADDRESS)_[A-Z_]{1,60}$/.test(code||'')
    ?code:'COORDINATE_WORKER_FAILED'}));
  process.exitCode=1;
});
