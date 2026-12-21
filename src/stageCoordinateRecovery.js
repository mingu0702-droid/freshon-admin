import {releaseReader,automaticSupply} from './opsmapDistrictFeed.js';
import {WMS_OFFICIAL_ROUND_SOURCE} from './stageWmsOfficialRound.js';
import {FRESHON_JSON_WMS_SOURCE} from './stageFreshonWmsDispatch.js';
import {recoveryCustomerCode,runCoordinateRecoveryBatch} from './opsmapCoordinateRecoveryQueue.js';
import {recentOperationsCenters} from './stageRecentOperations.js';
import {coordinateAddressHash} from './opsmap-abc/opsmapAutoCoordinates.js';
import {syncDigest,syncHash} from './opsmapSyncGeneration.js';
import {createFixedCoordinateResolver} from './fixedStoreCoordinates.js';
import path from 'node:path';
import {realpath} from 'node:fs/promises';
import {boundedRead,privateCoverageDirectory} from './shadowCoverage/coverageFiles.js';
import {createOfficialAddressLookup} from './opsmapOfficialAddressLookup.js';
import {openPublicAddressCatalog} from './opsmapPublicAddressCatalog.js';
import {deterministicFreshonSearchAddress} from './freshonLogisticsAddress.js';
import {withOfficialBuildingSupplement} from './opsmapCoordinateOfficialBuildingSupplement.js';

const oneDay=86_400_000, kst=9*3600_000;
const dayAt=at=>new Date(at).toISOString().slice(0,10);
const existingPoint=row=>row.verifiedLocation?.addressHash===row.addressHash?row.verifiedLocation:null;
const publishError=code=>Object.assign(Error(code),{code});

function keyedStops(edition){
  const byCode=new Map();
  for(const {vehicle,details} of edition.vehicles)for(const {customerCode,addressHash} of details){
    if(recoveryCustomerCode(customerCode)!==customerCode)continue;
    const stop={vehicle,addressHash};
    byCode.set(customerCode,byCode.has(customerCode)?null:stop);
  }
  return byCode;
}

export function confirmedRecoveryStops({official,freshon}, date){
  if(official?.source!==WMS_OFFICIAL_ROUND_SOURCE||official.date!==date||official.center!=='osan'||
      official.sourceComplete!==true)throw publishError('COORDINATE_WMS_UNVERIFIED');
  const day=edition=>Math.floor((Date.parse(edition.observedAt)+kst)/oneDay);
  const alternate=freshon?.source===FRESHON_JSON_WMS_SOURCE&&freshon.date===date&&freshon.center==='osan'&&
      freshon.sourceComplete===true&&day(freshon)===day(official)?keyedStops(freshon):new Map();
  const output=[];
  for(const [customerCode,value] of keyedStops(official)){
    if(value?.vehicle==='미배정')continue;
    const other=alternate.get(customerCode);
    const sameVehicle=Boolean(value&&other&&value.vehicle===other.vehicle);
    if(!value) {
      output.push({customerCode,date,center:'osan',finalized:true,deliveryAddressHash:null});
      continue;
    }
    const own=syncHash(value.addressHash)?value.addressHash:null;
    // Monetary mismatches cannot resolve or disprove the delivery address.
    // A conflict between the two independently signed address claims is held.
    const supplemented=sameVehicle&&syncHash(other.addressHash)?other.addressHash:null;
    output.push({customerCode,date,center:'osan',finalized:true,
      deliveryAddressHash:own&&supplemented&&own!==supplemented?null:own||supplemented});
  }
  return output;
}

import {withShopSupply} from './opsmapShopSupply.js';
import {withAddressRepresentatives} from './opsmapAddressRepresentativeSupplement.js';

export async function openApprovedCoordinateCatalog(source,{appRoot=process.cwd(),readToken}={}){
  const base=await openBaseCatalog(source,appRoot);
  const approved=await openRepresentatives(base,source.representativeIndex,appRoot);
  const supply=automaticSupply(source,readToken);
  if(!supply)return approved;
  if(supply.district&&!readToken)return approved;
  return withShopSupply(approved,supply.district&&Object.hasOwn(source,'shopSupply')?{...supply,read:releaseReader(readToken)}:supply,{appRoot});
}

async function openRepresentatives(base,config,appRoot){
  if(!config)return base;
  if(!path.isAbsolute(config.file||'')||!syncHash(config.sha256))throw Error('ADDRESS_PROOF_CONFIG');
  let file=config.file;
  if(file!=='/etc/secrets/opsmap-coordinate-recovery-addresses.json'){
    const folder=await privateCoverageDirectory(path.dirname(file),appRoot);
    file=await realpath(path.join(folder,path.basename(file)));
    if(path.dirname(file)!==folder)throw Error('ADDRESS_PROOF_PATH');
  }
  return withAddressRepresentatives(base,await boundedRead(file,512*1024),config.sha256);
}

async function openBaseCatalog(source,appRoot){
  const settings=source?.officialCoordinateIndex??source;
  if(!path.isAbsolute(settings?.file||'')||!syncHash(settings?.sha256))throw Error('COORDINATE_CATALOG_CONFIG');
  if(!source.officialCoordinateIndex)return withOfficialBuildingSupplement(await openPublicAddressCatalog(settings,{appRoot}));
  // Render's mounted file may resolve through a managed symlink. Only this
  // exact mount name has that allowance and its complete bytes remain pinned.
  let file=settings.file;
  if (file!=='/etc/secrets/opsmap-coordinate-recovery-official-index.json') {
    const folder=await privateCoverageDirectory(path.dirname(file),appRoot);
    file=await realpath(path.join(folder,path.basename(file)));
    if(path.dirname(file)!==folder)throw Error('COORDINATE_CATALOG_CONFIG');
  }
  const bytes=await boundedRead(file,512*1024);
  const index=createOfficialAddressLookup(bytes,{sha256:settings.sha256});
  const {source:sourceDataset}=JSON.parse(bytes.toString('utf8'));
  function resolve(address) {
    const query=deterministicFreshonSearchAddress(address);
    const point=index.resolve(address)??(query&&query!==address ? index.resolve(query) : null);
    return point&&{...point,sourceDataset,customerAddressHash:coordinateAddressHash(address)};
  }
  return withOfficialBuildingSupplement({canResolve:address=>Boolean(resolve(address)),resolveMany:async()=>({resolve})});
}

export async function runPublishedCoordinateRecovery({
  state, national, history, wms, catalog, evidenceVersion, baselineVersion, readBaselinePoints, now=Date.now, batchSize=50, reviewMissingAddress, readOperating, reviewBacklog, providerBatchSize, providerConcurrency, expandedRecovery=false, flushProviderResults, shopReview
}){
  const started=now(), kstNow=started+kst;
  const through=dayAt(kstNow), oldest=dayAt(kstNow-90*oneDay);
  const archives={history:0,operationsDay:0,operationsScope:0,wmsIndex:0,wmsRelease:0,registry:0,baseline:0};
  const bootstrapBatchSize=typeof catalog.canResolve==='function'?750:batchSize;
  const providerReview={},providerSaved={juso:0,geoapify:0};
  const countSave=result=>{if(Object.hasOwn(providerSaved,result?.savedProvider))providerSaved[result.savedProvider]++;};
  // 정기 공급자 저장이 끝난 뒤 실제 미확보 대상의 시군구만 읽는다.
  const deferred=catalog.deferDistrict&&shopReview&&reviewMissingAddress;
  if(deferred){
    archives.shopSupply=await catalog.prepareForMissing([],now(),shopReview.deadline);
    shopReview.refresh?.(catalog);
    shopReview={...shopReview,async prepareDistrict(rows){
      archives.shopSupply=await catalog.prepareForMissing(rows,now(),shopReview.deadline);
      shopReview.refresh?.(catalog);
      return archives.shopSupply;
    }};
  }
  const onPendingAddress=reviewMissingAddress && (async target=>{
    try {
      const reviewed=await reviewMissingAddress(target);
      if(reviewed===false)return false;
      countSave(reviewed);
      const status=reviewed?.status ?? 'PROVIDER_UNAVAILABLE';
      if(status!=='PENDING_BATCH_WRITE')providerReview[status]=(providerReview[status]??0)+1;
    } catch {
      providerReview.PROVIDER_UNAVAILABLE=(providerReview.PROVIDER_UNAVAILABLE??0)+1;
    }
  });
  const afterProviderGroup=flushProviderResults&&async function(progress){
    const results=await flushProviderResults(progress);
    for(const result of results){
      countSave(result);
      const status=result?.status??'PROVIDER_UNAVAILABLE';
      providerReview[status]=(providerReview[status]??0)+1;
    }
  };
  const result=await runCoordinateRecoveryBatch({store:state,catalog,now,batchSize,bootstrapBatchSize,onPendingAddress,reviewBacklog,providerBatchSize,providerConcurrency,expandedRecovery,afterProviderGroup,shopReview,async readInputs(old,ledger){
    const recent=old?.archive;
    const active=new Map(Object.entries(recent?.activity||{}).filter(([,last])=>last>=oldest));
    const scopes=new Set((recent?.scopes||[]).filter(name=>name.slice(0,10)>=oldest));
    const observed=new Map(Object.entries(recent?.wms||{}).filter(([date])=>date>=oldest));
    function visit(scope){
      if(scope.date<oldest||scope.date>through||!['freshon_orders','wms_dispatch','delivery_admin'].includes(scope.source)||
          !recentOperationsCenters.includes(scope.centerKey))return;
      for(const row of scope.rows){
        if(!['order_confirmed','dispatch_confirmed','delivery_completed'].includes(row.evidence)||
            recoveryCustomerCode(row.customerCode)!==row.customerCode)continue;
        const key=scope.centerKey+':'+row.customerCode;
        if((active.get(key)||'')<scope.date)active.set(key,scope.date);
      }
      if(active.size>90_000)throw publishError('COORDINATE_ACTIVITY_SCOPE');
    }
    let historyVersion=recent?.historyVersion;
    if(!syncHash(historyVersion)){
      archives.history++;
      const initial=await history.scanCoordinateHistory(visit);
      if(!syncHash(initial?.version))throw publishError('COORDINATE_HISTORY_UNAVAILABLE');
      historyVersion=initial.version;
    }
    for(const date of [dayAt(kstNow-2*oneDay),dayAt(kstNow-oneDay)]){
      const daily=date+':day';
      if(!scopes.has(daily)){
        archives.operationsDay++;
        const rows=await history.readDay(date);
        for(const scope of rows||[])visit(scope);
        if(rows)scopes.add(daily);
      }
      for(const centerKey of recentOperationsCenters)for(const source of ['freshon_orders','delivery_admin']){
        const id=[date,centerKey,source].join(':');
        if(scopes.has(id))continue;
        archives.operationsScope++;
        const saved=await history.readCoordinateScope({date,centerKey,source});
        if(saved?.evidence)visit(saved.evidence);
        if(saved)scopes.add(id);
      }
    }
    for(const date of [dayAt(kstNow-oneDay),through,dayAt(kstNow+oneDay)]){
      archives.wmsIndex++;
      const release=await wms.coordinateEvidenceVersion(date);
      if(!release||observed.get(date)?.version===release.version)continue;
      archives.wmsRelease++;
      const stops=confirmedRecoveryStops(await release.read(),date);
      observed.set(date,{version:release.version,stops});
    }
    archives.registry++;
    const registry=await national.read();
    if(!syncHash(registry?.ref?.version)||!Array.isArray(registry.rows)||registry.rows.length>30_000)
      throw publishError('COORDINATE_REGISTRY_UNAVAILABLE');

    let baseline=recent?.baseline;
    if (baselineVersion&&baseline?.version!==baselineVersion) {
      archives.baseline++;
      baseline={version:baselineVersion,points:await readBaselinePoints()};
    }
    let operating=recent?.operating;
    const due=dayAt(kstNow-7*3600_000);
    const currentWindow=operating?.endDate>=due;
    const checkedRecently=Number.isSafeInteger(operating?.checkedAt)&&
      started>=operating.checkedAt&&started-operating.checkedAt<15*60_000;
    const publishedScope=registry.ref.dispatchVersion;
    const scopeChanged=publishedScope&&publishedScope!==operating?.version;
    if (readOperating && (scopeChanged||!currentWindow&&!checkedRecently)) {
      const report=await readOperating();
      if (!report?.complete||report.verifiedScopes!==270||!syncHash(report.version)||
          !/^\d{4}-\d{2}-\d{2}$/.test(report.endDate)||report.endDate>through||
          !Array.isArray(report.rows))
        throw publishError('COORDINATE_OPERATING_SCOPE_UNVERIFIED');
      if(operating?.endDate>report.endDate)throw publishError('COORDINATE_OPERATING_SCOPE_UNVERIFIED');
      operating={through,endDate:report.endDate,checkedAt:started,version:report.version,rows:report.rows};
    }
    if(publishedScope&&publishedScope!==operating?.version)
      throw publishError('COORDINATE_OPERATING_SCOPE_UNVERIFIED');
    const operatingDates=operating&&new Map(operating.rows);

    const allBindings={}, stores=[], currentPoints=new Map();
    const recovered=createFixedCoordinateResolver(ledger);
    const dated=[...observed.values()].flatMap(set=>set.stops);
    const datedCodes=new Set(dated.map(row=>row.customerCode));
    for(const row of registry.rows){
      if(row.lifecycle!=='ACTIVE'||operatingDates&&!operatingDates.has(row.customerCode)||
          recoveryCustomerCode(row.customerCode)!==row.customerCode||
          coordinateAddressHash(row.basicAddress)!==row.addressHash)continue;
      allBindings[row.customerCode]=row.addressHash;
      const previousPoint=baseline?.points[row.customerCode];
      const point=existingPoint(row);
      const locatedInBaseline=previousPoint?.[0]===row.addressHash;
      const recoveredPoint=recovered.get(row.customerCode,row.addressHash);
      if(point||locatedInBaseline||recoveredPoint)
        currentPoints.set(row.customerCode,{center:row.centerGroup,hash:row.addressHash});
      const alreadyProtected=previousPoint?.[1]===true;
      const previous=recent?.allBindings?.[row.customerCode];
      const previousCandidate=old?.bindings?.[row.customerCode];
      if(!operatingDates&&!active.has(row.centerGroup+':'+row.customerCode)&&!datedCodes.has(row.customerCode)&&
          !previousCandidate&&(!recent||previous===row.addressHash))continue;
      const coordinates=point??(locatedInBaseline?{lat:previousPoint[2],lng:previousPoint[3]}:null);
      const historicalAddressMismatch=Boolean(previousPoint&&!locatedInBaseline&&!point&&!recoveredPoint&&
        (!recent||!previous||previous===row.addressHash));
      stores.push({...row,...(coordinates?{lat:coordinates.lat,lng:coordinates.lng}:{}),
        ...(alreadyProtected&&{manualProtected:true}),...(historicalAddressMismatch&&{historicalAddressMismatch:true}),
        currentAddressHash:row.addressHash,lastDeliveryDate:operatingDates?.get(row.customerCode),
        ...(previous&&previous!==row.addressHash&&!coordinates&&{addressChanged:true})});
    }
    if(catalog.prepareForMissing&&!deferred){
      const pending=stores.filter(row=>!currentPoints.has(row.customerCode)&&!row.manualProtected&&row.coordinateSource!=='MANUAL_PIN');
      archives.shopSupply=await catalog.prepareForMissing(pending,now(),shopReview?.deadline);
      shopReview?.refresh?.(catalog);
    }
    const missing=({customerCode,center,deliveryAddressHash})=>{
      const point=currentPoints.get(customerCode);
      return point?.center!==center||point.hash!==deliveryAddressHash;
    };
    const deliveries=dated.filter(stop=>(!operatingDates||operatingDates.has(stop.customerCode))&&missing(stop));
    for(const [date,entry] of observed)observed.set(date,{...entry,stops:entry.stops.filter(missing)});
    return {stores,deliveries,registryVersion:registry.ref.version,
      dispatchVersion:syncDigest([...observed].map(([date,entry])=>[date,entry.version]).sort()),
      complete:true,evidenceVersion,
      archiveCheckpoint:{historyVersion,scopes:[...scopes].sort(),activity:Object.fromEntries(active),
        allBindings,wms:Object.fromEntries(observed),...(baseline&&{baseline}),...(operating&&{operating})}};
  }});
  return {result,archives,elapsedMs:Math.max(0,now()-started),peakRss:process.resourceUsage().maxRSS*1024,...(reviewMissingAddress?{providerReview,providerSaved}:{providerCalls:0})};
}
