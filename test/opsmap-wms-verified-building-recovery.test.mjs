import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {indexArchivedCoordinates} from '../src/opsmapArchivedCoordinates.js';
import {createOpsmapDispatchReferenceReader} from '../src/opsmapDispatchReference.js';
import {projectOpsmapWmsDispatch,withVerifiedWmsAddresses} from '../src/opsmapWmsDispatchExport.js';
import {officialAddressSha256,OFFICIAL_BUSINESS_SOURCE} from '../src/opsmapOfficialAddressLookup.js';
import {coordinateAddressHash} from '../src/opsmap-abc/opsmapAutoCoordinates.js';
import {createWmsOfficialBuildingIndex} from '../src/opsmapWmsOfficialBuildings.js';
import {WMS_OFFICIAL_ROUND_SOURCE} from '../src/stageWmsOfficialRound.js';
import {FRESHON_JSON_WMS_SOURCE} from '../src/stageFreshonWmsDispatch.js';

const day='2026-12-08', observedAt=day+'T01:00:00Z';
const code='S91001', address='서울 관악구 가상검증로 30 (합성동)', point={lat:37.15,lng:127.05};
const addressHash=coordinateAddressHash(address), addressSha256=officialAddressSha256(address);
const current={customerCode:code,customerName:'합성 검증',basicAddress:address,addressHash,lifecycle:'ACTIVE',centerGroup:'osan'};
const roster=(rows,version='a'.repeat(64))=>({ref:{version},rows});
const former={code,name:current.customerName,addressHash,address,center:'yeongnam',hasPoint:true,...point};
const register=entry=>new Map(entry?[[code,entry]]:[]);
const sha=value=>createHash('sha256').update(value).digest('hex');
const wms=(hash=null)=>({date:day,observedAt,roundId:'abcd0123',source:WMS_OFFICIAL_ROUND_SOURCE,
  sourceComplete:true,center:'osan',total:150,deliveryCount:1,vehicles:[{vehicle:'126',amount:150,deliveryCount:1,waypointCount:1,
    details:[{customerCode:code,amount:150,addressHash:hash}],detailTotal:150,difference:0}]});
const building={resolve(query){return officialAddressSha256(query)===addressSha256?{...point,addressSha256}:null;}};

test('signed daily address and authoritative nationwide active registry restore approved building pin',async()=>{
  const released=wms();
  const readExport=async()=>released;
  const evidence={date:day,observedAt,source:FRESHON_JSON_WMS_SOURCE,sourceComplete:true,center:'osan',
    vehicles:[{vehicle:'126',details:[{customerCode:code,amount:151,addressHash:coordinateAddressHash('서울특별시 관악구 가상검증로 30'),
      officialAddressSha256:addressSha256}]}]};
  readExport.addressEvidence=async()=>evidence;
  const publication={generation:'fixture-generation',registry:new Map()};
  let official=roster([current]);
  const read=createOpsmapDispatchReferenceReader({getPublication:()=>publication,readWmsExport:readExport,
    readCurrentRegistry:()=>official,officialBuildings:building});
  const first=await read(day);
  const row=first.route.rows[0];
  assert.deepEqual([row.lat,row.lng,row.coordinateVerified,row.registryMatched,row.coordinateSource],
    [point.lat,point.lng,true,true,'OFFICIAL_ADDRESS_BUILDING']);
  assert.deepEqual(row.amountReview,{state:'SOURCE_AMOUNT_MISMATCH',officialAmount:150,freshonAmount:151});
  assert.equal(first.amounts.vehicles[0].amount,150);
  assert.equal(first.amounts.vehicles[0].waypointCount,1);
  assert(!JSON.stringify(first).includes(addressHash));
  assert.equal(await read(day),first);
  official=roster([{...current,lifecycle:'DELETED'}],'b'.repeat(64));
  assert.equal((await read(day)).route.rows[0].coordinateVerified,false);
});

test('exact verified national point can repair old center scope without allowing mismatch or conflicting point',()=>{
  const currentPoint={...current,verifiedLocation:{...point,addressHash,kind:'BUILDING'}};
  const project=(stored,rows)=>projectOpsmapWmsDispatch(wms(addressHash),register(stored),undefined,
    {currentRegistry:roster(rows),officialBuildings:building}).route.rows[0];
  assert.equal(project(former,[currentPoint]).coordinateSource,'VERIFIED_REGISTRY_POINT');
  assert.equal(project({...former,lat:37.16},[currentPoint]).coordinateVerified,false);
  assert.equal(project({...former,coordinateStatus:'CONFLICT'},[currentPoint]).coordinateVerified,false);
  assert.equal(project({...former,coordinateStatus:'MISSING',addressChanged:true},[currentPoint]).coordinateVerified,false);
  assert.equal(project(undefined,[currentPoint,currentPoint]).coordinateVerified,false);
  assert.equal(project(undefined,[{...currentPoint,addressHash:'b'.repeat(64)}]).coordinateVerified,false);
  assert.equal(project(undefined,[{...currentPoint,basicAddress:'서울 관악구 다른로 1'}]).coordinateVerified,false);
  assert.equal(projectOpsmapWmsDispatch(wms(),new Map(),undefined,{currentRegistry:roster([current]),officialBuildings:building})
    .route.rows[0].coordinateVerified,false);
});

test('building index loads only a requested pinned shard and fails closed on corruption',()=>{
  const prefix=addressSha256.slice(0,2);
  const bytes=Buffer.alloc(40);
  Buffer.from(addressSha256,'hex').copy(bytes);
  bytes.writeUInt32BE(point.lat*1e6,32);
  bytes.writeUInt32BE(point.lng*1e6,36);
  const manifest=Buffer.from(JSON.stringify({schema:'opsmap-wms-official-building-index-v1',
    source:OFFICIAL_BUSINESS_SOURCE,businessSha256:'a'.repeat(64),postalSha256:'b'.repeat(64),
    regions:['서울특별시'],files:[{prefix,sha256:sha(bytes),count:1}]}));
  const called=[];
  const open=bad=>createWmsOfficialBuildingIndex({expected:sha(manifest),readFile(url){
    const basename=url.pathname.split('/').at(-1);called.push(basename);
    if(basename==='manifest.json')return manifest;
    assert.equal(basename,prefix+'.bin');
    return bad?Buffer.alloc(40):bytes;
  }});
  const exact=open(false);
  assert.deepEqual(called,['manifest.json']);
  assert.equal(exact.resolve('전라남도 순천시 예시로 10'),null);
  assert.deepEqual(exact.resolve(address),{...point,addressSha256});
  assert.deepEqual(exact.resolve(address),{...point,addressSha256});
  assert.deepEqual(called,['manifest.json',prefix+'.bin']);
  assert.equal(open(true).resolve(address),null);
});

test('a verified legacy parcel key preserves district, mountain flag and sub-lot',()=>{
  const original='서울특별시 송파구 가상동 산 26-3';
  const key=officialAddressSha256(original), prefix=key.slice(0,2);
  const bytes=Buffer.alloc(40);
  Buffer.from(key,'hex').copy(bytes);
  bytes.writeUInt32BE(point.lat*1e6,32);
  bytes.writeUInt32BE(point.lng*1e6,36);
  const manifest=Buffer.from(JSON.stringify({schema:'opsmap-wms-official-building-index-v1',
    source:OFFICIAL_BUSINESS_SOURCE,businessSha256:'a'.repeat(64),postalSha256:'b'.repeat(64),
    regions:['서울특별시'],files:[{prefix,sha256:sha(bytes),count:1}]}));
  const index=createWmsOfficialBuildingIndex({expected:sha(manifest),readFile(url){
    return url.pathname.endsWith('manifest.json')?manifest:bytes;
  }});
  assert.deepEqual(index.resolve('서울 송파구 가상동 산26-3 (합성상가)'),{...point,addressSha256:key});
  assert.equal(index.resolve('서울 송파구 가상동 26-3'),null);
  assert.equal(index.resolve('서울 송파구 가상동 산 26-4'),null);
  assert.equal(index.resolve('서울 강동구 가상동 산 26-3'),null);
});

test('signed same-date building evidence repairs historical or unlinked WMS stops without copying current registration',()=>{
  const primary=wms(addressHash);
  const lookup={resolveSha256:hash=>hash===addressSha256?{...point,addressSha256}:null};
  const evidence={date:day,observedAt,source:FRESHON_JSON_WMS_SOURCE,sourceComplete:true,center:'osan',
    vehicles:[{vehicle:'126',details:[{customerCode:code,amount:151,addressHash,officialAddressSha256:addressSha256}]}]};
  const project=(value,registry=register(),extra={})=>
    projectOpsmapWmsDispatch(value,registry,undefined,{officialBuildings:lookup,...extra});
  const trusted=withVerifiedWmsAddresses(primary,evidence);
  const located=project(trusted);
  assert.deepEqual([located.route.rows[0].lat,located.route.rows[0].lng,located.route.rows[0].coordinateVerified,
    located.route.rows[0].registryMatched,located.route.rows[0].coordinateSource],
    [point.lat,point.lng,true,false,'OFFICIAL_ADDRESS_BUILDING']);
  assert(!JSON.stringify(located).includes(addressSha256));
  assert.equal(located.amounts.vehicles[0].detailTotal,150);
  assert.equal(project(trusted,register(),{isManualProtected:()=>true}).route.rows[0].coordinateVerified,false);
  assert.equal(project(trusted,register({...former,coordinateSource:'MANUAL_PIN'})).route.rows[0].coordinateVerified,false);
  assert.equal(project(trusted,register({...former,lat:37.7})).route.rows[0].coordinateVerified,false);
  assert.equal(project(trusted,register({...former,center:'osan',lat:37.7})).route.rows[0].lat,37.7);
  const moved={...current,basicAddress:'서울 관악구 다른로 1',addressHash:coordinateAddressHash('서울 관악구 다른로 1')};
  assert.equal(project(trusted,register(),{currentRegistry:roster([moved])}).route.rows[0].coordinateVerified,true);
  const raw={...primary,vehicles:primary.vehicles.map(route=>({...route,details:route.details.map(stop=>
    ({...stop,freshonOfficialAddressSha256:addressSha256}))}))};
  assert.equal(project(raw).route.rows[0].coordinateVerified,false);
  for(const bad of [
    {...evidence,date:'2026-12-07'},
    {...evidence,vehicles:evidence.vehicles.map(route=>({...route,vehicle:'165'}))},
    {...evidence,vehicles:evidence.vehicles.map(route=>({...route,details:[...route.details,...route.details]}))},
    {...evidence,vehicles:evidence.vehicles.map(route=>({...route,details:route.details.map(stop=>({...stop,addressHash:'f'.repeat(64)}))}))}
  ]) assert.equal(project(withVerifiedWmsAddresses(primary,bad)).route.rows[0].coordinateVerified,false);
});

test('dated building lookup reuses the requested official shard and rejects an unknown digest',()=>{
  const index=createWmsOfficialBuildingIndex();
  assert.equal(index.resolveSha256('a'.repeat(63)),null);
  assert.equal(index.resolveSha256('z'.repeat(64)),null);
});


test('staff read links the archived address without current registration and preserves official totals',async()=>{
  const proof={...point,customerCode:code,addressHash,coordinateSource:'BUILDING_VERIFIED',
    measurementKind:'BUILDING_LOCATION',evidenceSource:'OFFICIAL_ADDRESS_DATA',evidenceSha256:'e'.repeat(64),
    observedAt:'2026-11-07T01:00:00Z',verifiedAt:'2026-11-07T01:00:00Z'};
  const archive=registry=>indexArchivedCoordinates({registry,index:{asOf:'2026-11-07'}});
  const prior=archive(register({...former,proof}));
  assert.equal(prior.get(code,addressHash,'2026-11-06'),null);
  assert.equal(prior.get(code,'a'.repeat(64),day),null);
  assert.equal(archive(register({...former,proof:{...proof,evidenceSource:'HISTORICAL_GPS'}})).get(code,addressHash,day),null);
  const primary=wms(addressHash);
  const evidence={date:day,observedAt,source:FRESHON_JSON_WMS_SOURCE,sourceComplete:true,center:'osan',
    vehicles:[{vehicle:'126',details:[{customerCode:code,amount:151,addressHash,officialAddressSha256:addressSha256}]}]};
  const readWmsExport=Object.assign(async()=>primary,{addressEvidence:async()=>evidence});
  const publication={generation:'fixture-generation',registry:register()};
  let index=null;
  const read=createOpsmapDispatchReferenceReader({getPublication:()=>publication,readWmsExport,getArchivedCoordinates:()=>index});
  assert.equal((await read.day(day)).route.rows[0].coordinateVerified,false);
  index=prior;
  const result=await read.day(day);
  assert.equal(result.route.rows[0].coordinateSource,'VERIFIED_HISTORICAL_ADDRESS');
  assert.equal(result.route.rows[0].registryMatched,false);
  assert.equal(result.amounts.vehicles[0].waypointCount,1);
  assert.equal(result.amounts.vehicles[0].amount,150);
  assert.equal(projectOpsmapWmsDispatch(primary,register(),undefined,{archivedCoordinates:prior})
    .route.rows[0].coordinateVerified,false);
  const signed=withVerifiedWmsAddresses(primary,evidence);
  assert.equal(projectOpsmapWmsDispatch(signed,register(),undefined,{archivedCoordinates:prior,isManualProtected:()=>true})
    .route.rows[0].coordinateVerified,false);
  assert.equal(projectOpsmapWmsDispatch(signed,register({...former,center:'osan',lat:37.7}),undefined,{archivedCoordinates:prior})
    .route.rows[0].lat,37.7);
});
