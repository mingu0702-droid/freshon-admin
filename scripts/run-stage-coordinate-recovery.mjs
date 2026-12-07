import path from 'node:path';
import {realpath} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {openPublicAddressCatalog} from '../src/opsmapPublicAddressCatalog.js';
import {createStageCoordinateRecoveryStore} from '../src/stageCoordinateRecoveryStore.js';
import {runPublishedCoordinateRecovery} from '../src/stageCoordinateRecovery.js';
import {opsmapPrimaryCollector} from '../src/stageScope.js';
import {createStageNationalRegistryReader,createStageNationalRegistryStorage} from '../src/stageNationalRegistry.js';
import {createStageRecentOperationsStore} from '../src/stageRecentOperations.js';
import {createStageWmsDispatchExportReader} from '../src/opsmapWmsDispatchExport.js';
import {syncDigest,syncHash} from '../src/opsmapSyncGeneration.js';
import {createOfficialAddressLookup} from '../src/opsmapOfficialAddressLookup.js';
import {coordinateAddressHash} from '../src/opsmap-abc/opsmapAutoCoordinates.js';
import {boundedRead,privateCoverageDirectory} from '../src/shadowCoverage/coverageFiles.js';
import {checkStageVerifiedBaseline,createOpsmapDurableGeneration,stageOpsmapDurableStorage,
  stageVerifiedBaselineConfig} from '../src/opsmapDurableGeneration.js';

const env=process.env;
const appRoot=fileURLToPath(new URL('../',import.meta.url));
async function approvedCatalog(source){
  const settings=source?.officialCoordinateIndex??source;
  if(!path.isAbsolute(settings?.file||'')||!syncHash(settings?.sha256))throw Error('COORDINATE_CATALOG_CONFIG');
  if(!source.officialCoordinateIndex)return openPublicAddressCatalog(settings,{appRoot});
  const folder=await privateCoverageDirectory(path.dirname(settings.file),appRoot);
  const file=await realpath(path.join(folder,path.basename(settings.file)));
  if(path.dirname(file)!==folder)throw Error('COORDINATE_CATALOG_CONFIG');
  const bytes=await boundedRead(file,512*1024);
  const index=createOfficialAddressLookup(bytes,{sha256:settings.sha256});
  const {source:sourceDataset}=JSON.parse(bytes.toString('utf8'));
  return {resolveMany:async()=>({
    resolve(address){
      const point=index.resolve(address);
      return point&&{...point,sourceDataset,customerAddressHash:coordinateAddressHash(address)};
    }
  })};
}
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
  const catalog=await approvedCatalog(source);
  const result=await runPublishedCoordinateRecovery({...config,catalog,evidenceVersion:syncDigest(source),
    baselineVersion:syncDigest(approved.ref),readBaselinePoints:()=>baselinePoints(approved)});
  console.log(JSON.stringify({state:'VERIFIED',...result}));
}
main().catch(error=>{
  const code=error?.code||error?.message;
  console.log(JSON.stringify({state:'FAILED',code:/^(?:COORDINATE|FIXED|WMS_EXPORT|RECENT_OPERATIONS|PUBLIC_ADDRESS)_[A-Z_]{1,60}$/.test(code||'')
    ?code:'COORDINATE_WORKER_FAILED'}));
  process.exitCode=1;
});
