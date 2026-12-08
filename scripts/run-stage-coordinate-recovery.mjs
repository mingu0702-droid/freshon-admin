import {fileURLToPath} from 'node:url';
import {createStageCoordinateRecoveryStore} from '../src/stageCoordinateRecoveryStore.js';
import {openApprovedCoordinateCatalog,runPublishedCoordinateRecovery} from '../src/stageCoordinateRecovery.js';
import {opsmapPrimaryCollector} from '../src/stageScope.js';
import {createStageNationalRegistryReader,createStageNationalRegistryStorage,createStageNationalRegistrationSource} from '../src/stageNationalRegistry.js';
import {createStageRecentOperationsStore} from '../src/stageRecentOperations.js';
import {createStageWmsDispatchExportReader} from '../src/opsmapWmsDispatchExport.js';
import {syncDigest,syncHash} from '../src/opsmapSyncGeneration.js';
import {checkStageVerifiedBaseline,createOpsmapDurableGeneration,stageOpsmapDurableStorage,
  stageVerifiedBaselineConfig} from '../src/opsmapDurableGeneration.js';

import {createGeoapifyCheckpointQuota,createGeoapifyCoordinateReview,storeGeoapifyReviewCandidate} from '../src/opsmapGeoapifyCoordinateReview.js';

const env=process.env;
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
  if(!opsmapPrimaryCollector(env)||env.OPSMAP_PRIMARY_COORDINATE_RECOVERY_APPROVED!=='1')
    throw Error('COORDINATE_WORKER_APPROVAL');
  const raw=env.OPSMAP_PRIMARY_COORDINATE_RECOVERY_CATALOG_JSON;
  if(typeof raw!=='string'||raw.length>8*1024)throw Error('COORDINATE_CATALOG_UNAVAILABLE');
  const source=JSON.parse(raw);
  const approved=stageVerifiedBaselineConfig(env);
  if(!approved)throw Error('COORDINATE_BASELINE_UNAVAILABLE');
  const config={
    state:createStageCoordinateRecoveryStore({env,write:true}),
    national:createStageNationalRegistryReader({store:createStageNationalRegistryStorage({env})}),
    history:createStageRecentOperationsStore({env,coordinateHistory:true}),
    wms:createStageWmsDispatchExportReader({env})
  };
  if(Object.values(config).some(value=>!value))throw Error('COORDINATE_ARCHIVE_UNAVAILABLE');
  const catalog=await openApprovedCoordinateCatalog(source,{appRoot});
  const review=createGeoapifyCoordinateReview({env,quota:createGeoapifyCheckpointQuota(config.state)});
  const readCustomer=review&&createStageNationalRegistrationSource({env}).readCustomer;
  const reviewMissingAddress=review&&readCustomer ? async target=>{
    const customer=await readCustomer(target.row.customerCode);
    if (customer?.lifecycle!=='ACTIVE'||customer.centerGroup!==target.row.centerGroup||
        customer.addressHash!==target.addressHash||!customer.postalCode) return {status:'ADDRESS_UNVERIFIED'};
    const result=await review({address:customer.basicAddress,postcode:customer.postalCode,newOrChanged:true});
    return storeGeoapifyReviewCandidate(config.state,customer,result);
  } : null;
  const result=await runPublishedCoordinateRecovery({...config,catalog,reviewMissingAddress,evidenceVersion:syncDigest(source),
    baselineVersion:syncDigest(approved.ref),readBaselinePoints:()=>baselinePoints(approved)});
  console.log(JSON.stringify({state:'VERIFIED',...result}));
}
main().catch(error=>{
  const code=error?.code||error?.message;
  console.log(JSON.stringify({state:'FAILED',code:/^(?:COORDINATE|FIXED|WMS_EXPORT|RECENT_OPERATIONS|PUBLIC_ADDRESS)_[A-Z_]{1,60}$/.test(code||'')
    ?code:'COORDINATE_WORKER_FAILED'}));
  process.exitCode=1;
});
