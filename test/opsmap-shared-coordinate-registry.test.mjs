import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import {createSharedCoordinateRegistry} from '../src/opsmapSharedCoordinateRegistry.js';
import {coordinateAddressHash} from '../src/opsmap-abc/opsmapAutoCoordinates.js';
import {GEOAPIFY_BUILDING_DATASET,GEOAPIFY_BUILDING_EVIDENCE,reviseFixedCoordinateLedger} from '../src/fixedStoreCoordinates.js';
import {projectOpsmapWmsDispatch} from '../src/opsmapWmsDispatchExport.js';
import {OFFICIAL_ADDRESS_COORDINATE_API,officialAddressSha256} from '../src/opsmapOfficialAddressLookup.js';
import {WMS_OFFICIAL_ROUND_SOURCE} from '../src/stageWmsOfficialRound.js';
import {OFFICIAL_BUSINESS_SOURCE,OFFICIAL_BUILDING_SOURCE,OPEN_BUILDING_SOURCE} from '../src/opsmapOfficialAddressLookup.js';
import {DISPLAY_REPRESENTATIVE_POLICY,REPRESENTATIVE_POLICY,representativeTypes} from '../src/opsmapCoordinateRepresentative.js';
import {resolvePreservedAddressBatch,targetedRegisteredCustomers} from '../src/privateCustomerSearch.js';

const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const seed = {schema:'opsmap-fixed-store-coordinates-v1',revision:0,records:{}};
const empty = {...seed,sha256:hash(seed)};
const time = '2026-12-07T00:00:00Z';
const customer = (n, centerGroup = 'osan', address = '경기도 오산시 경기대로 '+n) => ({
  customerCode:'S'+n, customerName:'합성 매장 '+n, sourceUpdatedAt:time, basicAddress:address,
  addressHash:coordinateAddressHash(address), lifecycle:'ACTIVE', centerGroup
});
const proof = (row, fields={}) => ({
  customerCode:row.customerCode, addressHash:row.addressHash, lat:37.03,lng:127.01,
  evidenceSource:'OFFICIAL_ADDRESS_DATA', evidenceSha256:'d'.repeat(64), measurementKind:'BUILDING_LOCATION',
  coordinateSource:'BUILDING_VERIFIED',coordinateAccuracy:'BUILDING',observedAt:time,verifiedAt:time,...fields
});
const update = (ledger,rows) => reviseFixedCoordinateLedger(ledger,{expectedRevision:ledger.revision,rows,updatedAt:time});
const published = (rows, version='a'.repeat(64)) => ({
  rows, ref:{version,count:rows.length,checkedAt:time}, lastSuccessAt:time
});

test('shared projection reads all three centers, rejects historical, manual and GPS points, and preserves original rows',async()=>{
  const [os, ye, ho, moved, manual, oldGps, existing] = [
    customer(101),customer(102,'yeongnam'),customer(103,'honam'),customer(104),
    customer(105),customer(106),customer(107)
  ];
  const raw=published([os,ye,ho,{...moved,basicAddress:'경기도 오산시 테스트로 104',
    addressHash:coordinateAddressHash('경기도 오산시 테스트로 104')},manual,oldGps,existing]);
  const ledger=update(empty,[
    ...[os,ye,ho,moved,manual,existing].map(row=>proof(row)),
    proof(oldGps,{evidenceSource:'HISTORICAL_GPS',measurementKind:'DELIVERY_COMPLETION_GPS',
      coordinateSource:'RAW_GPS',coordinateAccuracy:'UNVERIFIED'})
  ]);
  const reader=createSharedCoordinateRegistry({baseReader:{read:async()=>raw,lastVerified:()=>raw},
    recoveryStore:{read:async()=>({ledger})},
    getSnapshot:()=>snapshot,getPublication:()=>mapPublication});
  const snapshot={rows:[{customerCode:manual.customerCode,coordinateSource:'MANUAL_PIN'}]};
  const mapPublication={registry:new Map([[existing.customerCode,{addressHash:existing.addressHash,lat:37.04,lng:127.11}]])};
  await reader.refresh();
  const result=await reader.read();
  assert.deepEqual(result.rows.filter(row=>row.verifiedLocation).map(row=>row.centerGroup),['osan','yeongnam','honam']);
  assert.notEqual(result.ref.version,raw.ref.version);
  assert.equal(result.ref.registrationVersion,raw.ref.version);
  assert.equal(raw.rows.some(row=>row.verifiedLocation),false);
  assert.equal(await reader.read(),result);
});

test('shared restored location reaches existing map and logistics customer registry, and the official WMS binding',async()=>{
  const row=customer(200);
  const day='2026-12-08';
  const base=published([row]);
  const publicPoint=update(empty,[proof(row,{sourceDataset:OFFICIAL_ADDRESS_COORDINATE_API,
    sourceDatasetSha256:'e'.repeat(64)})]);
  const publicReader=createSharedCoordinateRegistry({baseReader:{read:async()=>base},recoveryStore:{read:async()=>({ledger:publicPoint})}});
  await publicReader.refresh();
  assert.equal((await publicReader.read()).rows[0].verifiedLocation.lat,37.03);
  const ledger=update(empty,[proof(row,{evidenceSource:GEOAPIFY_BUILDING_EVIDENCE,
    sourceDataset:GEOAPIFY_BUILDING_DATASET,sourceDatasetSha256:'d'.repeat(64)})]);
  const html=await readFile(new URL('../public/opsmap/map-phase2b-preview.html',import.meta.url),'utf8');
  assert.match(html,/www\.openstreetmap\.org\/copyright/);
  assert.match(html,/www\.geoapify\.com\//);
  const reader=createSharedCoordinateRegistry({baseReader:{read:async()=>base},recoveryStore:{read:async()=>({ledger})}});
  await reader.refresh();
  const recovery=await reader.read();
  const version=recovery.ref.version;
  const runtime={crypto:globalThis.crypto,TextEncoder,structuredClone,AbortController};
  runInNewContext(await readFile(new URL('../public/opsmap/customer-registry.js',import.meta.url),'utf8'),runtime);
  const registry=runtime.MapCustomerRegistry.create({authenticated:()=>true});
  await registry.installVerifiedComplete({contract:'customer-registry-v1',version,sourceVersion:version, mode:'FULL',
    complete:true,deletionPolicy:'EXPLICIT_ONLY',afterCursor:null,nextCursor:null,total:1,rows:recovery.rows.map(row=>({...row,nationalRegistry:true}))},()=>true);
  const mapRow=registry.merge([])[0];
  assert.equal(mapRow?.lat,37.03);
  assert.equal(mapRow?.centerGroup,'osan');
  assert.equal(mapRow?.coordinateStatus,'CONFIRMED');
  assert.equal(mapRow.coordinateRecoverySource,'SHARED_FIXED_COORDINATE_LEDGER');
  const nextVersion='f'.repeat(64);
  await registry.installVerifiedComplete({contract:'customer-registry-v1',version:nextVersion,sourceVersion:nextVersion,mode:'FULL',
    complete:true,deletionPolicy:'EXPLICIT_ONLY',afterCursor:null,nextCursor:null,total:1,rows:[{...row,nationalRegistry:true}]},()=>true);
  assert.equal(registry.merge([mapRow])[0].lat,null);
  assert.equal(registry.merge([{...mapRow,coordinateSource:'MANUAL_PIN'}])[0].lat,37.03);


  const signedAlias=officialAddressSha256(row.basicAddress);
  const wms={date:day,observedAt:day+'T01:00:00Z',source:WMS_OFFICIAL_ROUND_SOURCE,sourceComplete:true,
    center:'osan',total:300,deliveryCount:3,vehicles:[{vehicle:'126',amount:300,deliveryCount:3,
      waypointCount:3,detailTotal:300,difference:0,details:[
        {customerCode:row.customerCode,amount:100,addressHash:row.addressHash},
        {customerCode:row.customerCode,amount:100,addressHash:'e'.repeat(64),freshonOfficialAddressSha256:signedAlias},
        {customerCode:row.customerCode,amount:100,addressHash:'e'.repeat(64)}
      ]}]};
  const projections=projectOpsmapWmsDispatch(wms,new Map(),undefined,{currentRegistry:recovery});
  assert.deepEqual(projections.route.rows.map(row=>row.lat),[37.03,37.03,null]);
  assert.deepEqual(projections.route.rows.map(row=>row.coordinateVerified),[true,true,false]);
  assert.equal(projections.amounts.vehicles[0].amount,300);
});

test('coordinate reads do not block base reads, retain valid points on outage, and coalesce requests',async()=>{
  let now=Date.parse(time), readCount=0, endpoint, resolve;
  const source=new Promise(complete=>{resolve=complete;});
  const row=customer(300), raw=published([row]), valid=update(empty,[proof(row)]);
  endpoint=()=>source;
  const reader=createSharedCoordinateRegistry({baseReader:{read:async()=>raw},now:()=>now,
    recoveryStore:{read(){++readCount;return endpoint();}}});
  const results=await Promise.all(Array.from({length:40},()=>reader.read()));
  assert(results.every(result=>result===raw));
  assert.equal(readCount,1);
  resolve({ledger:valid});
  await reader.refresh();
  const recovered=await reader.read();
  assert.equal(recovered.rows[0].verifiedLocation.lat,37.03);
  now+=60_001;
  endpoint=()=>Promise.reject(Error('outage'));
  await reader.refresh();
  assert.equal(await reader.read(),recovered);
  now+=60_001;
  endpoint=()=>Promise.resolve({ledger:empty});
  await reader.refresh();
  assert.equal(await reader.read(),recovered);
  assert.equal(readCount,3);
});

function representativePoint(row,kind='ADDRESS',policy=DISPLAY_REPRESENTATIVE_POLICY) {
  const campus=kind==='CAMPUS', parcel='4136010100101000002';
  return proof(row,{...representativeTypes[kind],evidenceSource:campus?'OPEN_ADDRESS_DATA':'OFFICIAL_ADDRESS_DATA',
    sourceDataset:campus?OPEN_BUILDING_SOURCE:OFFICIAL_BUSINESS_SOURCE,sourceDatasetSha256:'d'.repeat(64),
    representative:{policy,kind,normalizedAddress:row.basicAddress,normalizedAddressHash:row.addressHash,
      sourceCrs:'EPSG:4326',...(campus
        ?{identifier:'OSM:way:90',license:'ODbL-1.0',parcelIds:[parcel],officialReference:'https://example.invalid/test'}
        :{identifier:'PNU:'+parcel,license:'PUBLIC_DATA_UNRESTRICTED'})}});
}

test('새 주소 정책은 기존 증빙과 구분하고 단지 및 출처별 증빙 요건을 유지한다',()=>{
  const row=customer(990100),p=representativePoint(row);
  assert.doesNotThrow(()=>update(empty,[{...p,sourceDataset:OFFICIAL_BUILDING_SOURCE,representative:{
    ...p.representative,identifier:'BUILDING:'+'1'.repeat(25)}}]));
  for(const other of [{...p,sourceDataset:OFFICIAL_ADDRESS_COORDINATE_API},
    {...p,representative:{...p.representative,identifier:'PNU:111'}},
    {...p,representative:{...p.representative,normalizedAddressHash:'e'.repeat(64)}},
    representativePoint(row,'CAMPUS'),representativePoint(row,'BUILDING')]){
    assert.throws(()=>update(empty,[other]),/FIXED_COORDINATE_EVIDENCE/);
  }
});

test('공통 주소와 단지 대표점은 직원 지도에 연결하고 과거 주소·업무 판정에는 단독 적용하지 않는다',async()=>{
  const a=customer(990101,'osan','경기도 합성시 합성동 100-2'),b=customer(990102),old=customer(990103);
  const base=published([a,b,old]);
  const ledger=update(empty,[representativePoint(a),representativePoint(b,'CAMPUS',REPRESENTATIVE_POLICY),
    representativePoint(old,'ADDRESS',REPRESENTATIVE_POLICY)]);
  const reader=createSharedCoordinateRegistry({baseReader:{read:async()=>base},recoveryStore:{read:async()=>({ledger})}});
  await reader.refresh();
  const recovery=await reader.read(), version=recovery.ref.version;
  assert.deepEqual(recovery.rows.map(r=>[r.verifiedLocation.kind,!!r.verifiedLocation.displayOnly]),
    [['ADDRESS',true],['CAMPUS',true],['ADDRESS',false]]);
  const runtime={crypto:globalThis.crypto,TextEncoder,structuredClone,AbortController};
  runInNewContext(await readFile(new URL('../public/opsmap/customer-registry.js',import.meta.url),'utf8'),runtime);
  const registry=runtime.MapCustomerRegistry.create({authenticated:()=>true});
  const page={contract:'customer-registry-v1',version,sourceVersion:version,mode:'FULL',complete:true,
    deletionPolicy:'EXPLICIT_ONLY',afterCursor:null,nextCursor:null,total:3,rows:recovery.rows.map(r=>({...r,nationalRegistry:true}))};
  await assert.rejects(registry.installVerifiedComplete({...page,rows:page.rows.map(r=>({...r,coordinateRecoverySource:undefined}))},()=>true));
  await registry.installVerifiedComplete(page,()=>true);
  const mapped=new Map(registry.merge([]).map(r=>[r.customerCode,r]));
  assert.deepEqual([...mapped.values()].map(r=>r.coordinateAccuracy),['ADDRESS_APPROXIMATE','CAMPUS','ADDRESS']);
  const queries=base.rows.map(r=>[r.customerCode]);
  const targets=targetedRegisteredCustomers({groups:queries},recovery,{rows:[]},version);
  assert.deepEqual(targets.groups.map(r=>r.rows[0].lat),[37.03,37.03,37.03]);
  const decisions=resolvePreservedAddressBatch(queries,{rows:[]},null,{master:recovery});
  assert.deepEqual(decisions.map(r=>r.status),['STORED_COORDINATE_UNVERIFIED','STORED_COORDINATE_UNVERIFIED','STORED']);
  const day='2026-12-08';
  const wms={date:day,observedAt:day+'T01:00:00Z',source:WMS_OFFICIAL_ROUND_SOURCE,sourceComplete:true,
    center:'osan',total:300,deliveryCount:3,vehicles:[{vehicle:'126',amount:300,deliveryCount:3,
      waypointCount:3,detailTotal:300,difference:0,details:[
        {customerCode:a.customerCode,amount:100,addressHash:a.addressHash},
        {customerCode:b.customerCode,amount:100,addressHash:b.addressHash},
        {customerCode:b.customerCode,amount:100,addressHash:'f'.repeat(64),freshonOfficialAddressSha256:officialAddressSha256(b.basicAddress)}
      ]}]};
  const projected=projectOpsmapWmsDispatch(wms,new Map(),undefined,{currentRegistry:recovery});
  assert.deepEqual(projected.route.rows.map(r=>r.lat),[37.03,37.03,null]);
  assert.equal(projected.amounts.vehicles[0].amount,300);
  const script=await readFile(new URL('../public/opsmap/map-phase2b-runtime.js',import.meta.url),'utf8');
  const section=(begin,end)=>script.slice(script.indexOf('  function '+begin+'('),script.indexOf('  function '+end+'('));
  const context={generalRegistryRows:mapped,coordinateByCode:new Map([[a.customerCode,{lat:null,lng:null}]]),
    numberOrNull:n=>n,installDaily:payload=>{context.dated=payload.data;}};
  runInNewContext(section('hasMapCoordinates','staffRegistrationScope')+section('installRoster','ensureRosterCoordinates')+
    section('coordinateEvidenceLabel','refreshCoordinateEvidence'),context);
  for(const row of [a,b]){
    const r=mapped.get(row.customerCode);
    assert(context.hasVerifiedStageStorePoint(r));
    assert.match(context.coordinateEvidenceLabel(r),row===b?/단지/:/주소 대표/);
    context.installRoster({date:day,scopes:new Map([['osan',{}]])},
      [row.addressHash,'f'.repeat(64),null].map(deliveryAddressHash=>({customerCode:row.customerCode,deliveryAddressHash})));
    assert.deepEqual(context.dated.map(x=>x.lat),[37.03,undefined,undefined]);
  }
});
