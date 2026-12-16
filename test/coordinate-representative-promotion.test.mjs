import test from 'node:test';
import assert from 'node:assert/strict';
import {coordinateAddressHash} from '../src/opsmap-abc/opsmapAutoCoordinates.js';
import {OFFICIAL_BUSINESS_SOURCE,OFFICIAL_PARCEL_SOURCE,OPEN_BUILDING_SOURCE} from '../src/opsmapOfficialAddressLookup.js';
import {REPRESENTATIVE_POLICY,representativeTypes} from '../src/opsmapCoordinateRepresentative.js';
import {syncDigest} from '../src/opsmapSyncGeneration.js';
import {completeFixedCoordinates} from '../src/fixedCoordinateCompletion.js';
import {createFixedCoordinateResolver,reviseFixedCoordinateLedger} from '../src/fixedStoreCoordinates.js';
import {runCoordinateRecoveryBatch} from '../src/opsmapCoordinateRecoveryQueue.js';

const now=()=>Date.parse('2026-12-16T06:00:00Z');
const updatedAt=new Date(now()).toISOString();
const code='T1',address='경기도 가상시 합성로 11',hash=coordinateAddressHash(address);
const row={customerCode:code,basicAddress:address,currentAddressHash:hash,registered:true,lifecycle:'ACTIVE',centerGroup:'osan'};
const body={schema:'opsmap-fixed-store-coordinates-v1',revision:0,records:{}};
const empty={...body,sha256:syncDigest(body)};
const proof=(kind='ADDRESS',addressText=address)=>{
  const customerAddressHash=coordinateAddressHash(addressText);
  const base={customerAddressHash,lat:kind==='BUILDING'?37.3:37.2,lng:127,
    measurementKind:representativeTypes[kind].measurementKind,
    evidenceSource:'OFFICIAL_ADDRESS_DATA',sourceDataset:OFFICIAL_BUSINESS_SOURCE,
    datasetDate:'2026-12-15',datasetSha256:syncDigest(kind),buildingSha256:syncDigest(addressText),indexSha256:syncDigest(kind)};
  const rep={kind,normalizedAddress:addressText,normalizedAddressHash:customerAddressHash,policy:REPRESENTATIVE_POLICY};
  const parcel='1234567890100110000';
  if(kind==='PARCEL')return {...base,evidenceSource:'OFFICIAL_PARCEL_DATA',sourceDataset:OFFICIAL_PARCEL_SOURCE,
    representative:{...rep,identifier:'PNU:'+parcel,sourceParcel:parcel,sourceCrs:'EPSG:5186',license:'CC-BY-2.0-KR'}};
  if(kind==='CAMPUS')return {...base,evidenceSource:'OPEN_ADDRESS_DATA',sourceDataset:OPEN_BUILDING_SOURCE,
    representative:{...rep,identifier:'OSM:way:1',license:'ODbL-1.0',sourceCrs:'EPSG:4326',parcelIds:[parcel],
      officialReference:'https://example.invalid/1'}};
  return base;
};
const apply=(ledger,evidence,extra={})=>completeFixedCoordinates({ledger,stores:[row],index:{resolve:()=>evidence},now,...extra});
const seed=kind=>apply(empty,proof(kind)).ledger;

for(const kind of ['ADDRESS','PARCEL','CAMPUS']){
  test(kind+' 대표좌표보다 정확한 동일 주소의 건물 근거만 승인하고 원복할 수 있다',()=>{
    const ledger=seed(kind),prior=ledger.records[code][0].point;
    const stores=createFixedCoordinateResolver(ledger).join([row]);
    assert.equal(apply(ledger,proof('ADDRESS'),{stores}).ledger,ledger);
    const result=apply(ledger,proof('BUILDING'),{stores});
    assert.equal(result.summary.promoted,1);
    assert.equal(result.summary.added,0);
    assert.equal(result.summary.rebound,0);
    assert.equal(result.stores[0].lat,37.3);
    assert.equal(result.stores[0].coordinateSource,'BUILDING_VERIFIED');
    const refreshed=createFixedCoordinateResolver(result.ledger);
    assert.equal(refreshed.join(stores)[0].coordinateSource,'BUILDING_VERIFIED');
    for(const other of [{...stores[0],lat:36.8},{...stores[0],manualProtected:true},
      {...stores[0],coordinateSource:'MANUAL_PIN'},{...stores[0],coordinateSource:'BUILDING_VERIFIED'}])
      assert.equal(refreshed.join([other])[0],other);
    assert.equal(result.ledger.records[code].length,2);
    assert.deepEqual(result.ledger.records[code][0].point,prior);
    assert.equal(apply(result.ledger,proof('ADDRESS')).ledger,result.ledger);
    const reverted=reviseFixedCoordinateLedger(result.ledger,{expectedRevision:2,updatedAt,
      rollbacks:[{customerCode:code,currentAddressHash:hash,toRevision:1}]});
    assert.deepEqual(reverted.records[code].at(-1).point,prior);
    assert.equal(apply(reverted,proof('BUILDING')).ledger,reverted);
  });
}

test('과거 자료·다른 주소·일반 교체·증빙 경합으로는 같은 주소를 승급하지 않는다',()=>{
  const ledger=seed('ADDRESS'), building=proof('BUILDING');
  assert.equal(apply(ledger,{...building,datasetDate:'2026-01-01'}).ledger,ledger);
  assert.throws(()=>apply(ledger,proof('BUILDING',address+'2')),/FIXED_COMPLETION_EVIDENCE/);
  assert.equal(apply(ledger,building,{stores:[{...row,currentAddressHash:syncDigest('changed')}]}).ledger,ledger);
  const point=seed('BUILDING').records[code][0].point;
  const base={expectedRevision:1,updatedAt};
  assert.throws(()=>reviseFixedCoordinateLedger(ledger,{...base,replacements:[
    {point,currentAddressHash:hash,expectedAddressHash:hash}]}),/REBIND_CONFLICT/);
  assert.throws(()=>reviseFixedCoordinateLedger(ledger,{...base,promotions:[
    {point,currentAddressHash:hash,expectedEvidenceSha256:syncDigest('other')}]}),/PROMOTION_CONFLICT/);
});

test('수동 확인과 검토 보류 및 기존 건물은 하위 근거에 의해 바뀌지 않는다',()=>{
  const ledger=seed('ADDRESS');
  const manualRows=[{customerCode:code,originalAddressHash:hash,resolutionStatus:'MANUAL_CONFIRMED',latitude:36.9,longitude:127}];
  const result=apply(ledger,proof('BUILDING'),{manualRows});
  assert.equal(result.ledger,ledger);
  assert.equal(result.stores[0].lat,36.9);
  assert.equal(apply(ledger,proof('BUILDING'),{stores:[{...row,manualProtected:true}]}).ledger,ledger);
  assert.equal(apply(ledger,proof('BUILDING'),{manualRows:[{...manualRows[0],resolutionStatus:'ADDRESS_CHANGED_REVIEW_REQUIRED'}]}).ledger,ledger);
  const building=seed('BUILDING');
  assert.equal(apply(building,proof('CAMPUS')).ledger,building);
});

function collector(ledger){
  let state={ledger,version:1,checkpoint:{archive:{allBindings:{[code]:hash}}}};
  const calls=[];
  let external=0;
  const run=(rows,kind='ADDRESS',version='v1',options={})=>runCoordinateRecoveryBatch({
    store:{read:()=>state,commit:v=>{assert.equal(v.version,state.version);state={...v,version:v.version+1};}},
    now,readInputs:()=>({stores:rows,complete:true,deliveries:[],registryVersion:syncDigest('r'),
      evidenceVersion:syncDigest('local'),dispatchVersion:syncDigest('d'),archiveCheckpoint:{allBindings:{[code]:hash}}}),
    catalog:{evidenceRevision:()=>syncDigest(version),canResolve:()=>true,resolveMany:async(addrs,customers)=>{
      calls.push(customers.map(r=>r.customerCode));
      return {resolve:addr=>proof(kind,addr)};
    }},
    onPendingAddress:async()=>{external++;},reviewBacklog:true,providerConcurrency:2,...options
  });
  return {run,calls,external:()=>external,state:()=>state};
}

test('기존 자료를 반복 읽지 않고 새 증빙만 처리하며 승급을 신규 복구 수에 포함하지 않는다',async()=>{
  const c=collector(seed('ADDRESS'));
  await c.run([row]);
  await c.run([row]);
  assert.equal(c.calls.length,1);
  const m=await c.run([row],'BUILDING','v2');
  assert.deepEqual([m.located,m.missing,m.promoted,m.todayRecovered,m.unresolved],[1,0,1,0,0]);
  await c.run([row],'BUILDING','v3');
  assert.equal(c.calls.length,2);
  assert.equal(c.external(),0);
  assert.equal(c.state().ledger.records[code].length,2);
});

test('신규 편입과 재진입, 주소 변경 시 기존 지점의 무조건 승계를 차단한다',async()=>{
  const c=collector(empty);
  assert.equal((await c.run([row])).todayRecovered,1);
  await c.run([]);
  assert.equal((await c.run([row],'BUILDING','v2')).promoted,1);
  const changed={...row,basicAddress:address+'2',currentAddressHash:coordinateAddressHash(address+'2')};
  const m=await c.run([changed],'ADDRESS','v3');
  assert.equal(m.located,1);
  const resolver=createFixedCoordinateResolver(c.state().ledger);
  assert.equal(resolver.get(code,hash),null);
  assert.equal(resolver.get(code,changed.currentAddressHash).coordinateSource,'ADDRESS_REPRESENTATIVE');
});

test('미확보 작업을 먼저 처리하고 수동 보호 및 원복한 지점은 재승급하지 않는다',async()=>{
  const c=collector(seed('ADDRESS'));
  await c.run([row,{...row,customerCode:'T2'}],'BUILDING','v1',{batchSize:1});
  assert.deepEqual(c.calls,[['T2']]);
  await c.run([{...row,manualProtected:true}],'BUILDING','v2');
  assert.equal(c.calls.length,1);
  const upgraded=apply(seed('ADDRESS'),proof('BUILDING')).ledger;
  const restored=reviseFixedCoordinateLedger(upgraded,{expectedRevision:2,updatedAt,
    rollbacks:[{customerCode:code,currentAddressHash:hash,toRevision:1}]});
  const d=collector(restored);
  await d.run([row],'BUILDING','v2');
  assert.deepEqual(d.calls,[]);
});

test('같은 주소의 별도 고객 중 수동 보호 고객은 유지하고 다른 고객만 승급한다',async()=>{
  const other={...row,customerCode:'T2'};
  const same=apply(empty,proof('ADDRESS'),{stores:[row,other]});
  assert.equal(same.summary.located,2);
  const c=collector(same.ledger);
  const m=await c.run([{...row,manualProtected:true,coordinateSource:'MANUAL_PIN',lat:37.1,lng:127},other],'BUILDING');
  assert.equal(m.promoted,1);
  assert.equal(m.located,2);
  assert.deepEqual(c.calls,[['T2']]);
  const ledger=c.state().ledger;
  assert.equal(ledger.records.T1.length,1);
  assert.equal(ledger.records.T2.at(-1).point.coordinateSource,'BUILDING_VERIFIED');
});

test('동일 원천의 미일치 결과를 재사용하고 사용 가능한 새 자료에서만 재검토한다',async()=>{
  const c=collector(seed('ADDRESS'));
  let checked=0;
  const catalog={canResolve:()=>{checked++;return false;}};
  await c.run([row],'ADDRESS','v1',{catalog});
  await c.run([row],'ADDRESS','v1',{catalog});
  assert.equal(checked,1);
  assert.equal(c.external(),0);
  const m=await c.run([row],'BUILDING','v2');
  assert.equal(m.promoted,1);
});
