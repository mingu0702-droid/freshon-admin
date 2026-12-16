import test from 'node:test';
import assert from 'node:assert/strict';
import {coordinateAddressHash} from '../src/opsmap-abc/opsmapAutoCoordinates.js';
import {OFFICIAL_BUSINESS_SOURCE} from '../src/opsmapOfficialAddressLookup.js';
import {syncDigest,syncSha256} from '../src/opsmapSyncGeneration.js';
import {withAddressRepresentatives,buildAddressRepresentativeIndex} from '../src/opsmapAddressRepresentativeSupplement.js';
import {completeFixedCoordinatesFromCatalog} from '../src/fixedCoordinateCompletion.js';
import {prepareRecoveryCoordinateAddress} from '../src/coordinateLookupOutcome.js';
const basicAddress='경기도 가상시 합성로 11', addressHash=coordinateAddressHash(basicAddress);
const source={sourceDataset:OFFICIAL_BUSINESS_SOURCE,datasetSha256:syncDigest('a'),postalSha256:syncDigest('b'),datasetDate:'2025-03-05'};
const proof={basicAddress,addressHash,queryHash:prepareRecoveryCoordinateAddress(basicAddress).queryHash,
  reference:'PNU:1234567890100110000',scope:'ROAD',postal:'12345',postalCode:'12345',xy:[37,127],points:[[37,127]],partial:false};
const base={canResolve:()=>false,resolveMany:async()=>({resolve:()=>null})};
const build=p=>buildAddressRepresentativeIndex(p,source);
const open=b=>withAddressRepresentatives(base,b.bytes,b.sha256);

test('동일 주소의 고객을 각각 유지하고 재진입 시 저장한 좌표를 사용한다',async()=>{
  const file=build([proof,proof]);
  assert.equal(JSON.parse(file.bytes).rows.length,1);
  assert.ok(!file.bytes.toString().includes(basicAddress));
  const catalog=open(file);
  const body={schema:'opsmap-fixed-store-coordinates-v1',revision:0,records:{}};
  const stores=['T1','T2','T3','T4'].map(customerCode=>({customerCode,basicAddress,currentAddressHash:addressHash,registered:true}));
  stores[2].manualProtected=true;
  stores[3].postalCode='54321';
  const first=await completeFixedCoordinatesFromCatalog({stores,ledger:{...body,sha256:syncDigest(body)}},catalog);
  assert.equal(first.summary.added,2);
  assert.deepEqual(Object.keys(first.ledger.records),['T1','T2']);
  const again=await completeFixedCoordinatesFromCatalog({stores,ledger:first.ledger},catalog);
  assert.equal(first.ledger.sha256,again.ledger.sha256);
  assert.equal(again.summary.added,0);
  assert.ok(!catalog.evidenceRevision(basicAddress+'2'));
});
test('원천 변조와 다른 건물, 우편·범위·관측 불일치를 거부한다',()=>{
  const b=build([proof]);
  assert.throws(()=>open({...b,sha256:syncDigest('other')}));
  for (const delta of [{basicAddress:basicAddress+'2'},{scope:'LOT'},{xy:[37,127.1]},{reference:'CENTROID'},{addressHash:null}])
    assert.throws(()=>build([{...proof,...delta}]));
  assert.throws(()=>build([proof,{...proof,reference:'PNU:1234567890100120000'}]));
  const f=JSON.parse(b.bytes);
  f.rows[0].sourceDataset='UNVERIFIED';
  const bytes=Buffer.from(JSON.stringify(f));
  assert.throws(()=>open({bytes,sha256:syncSha256(bytes)}));
});
test('기존 건물 증빙 우선 및 다른 고객과 변경 주소로의 재사용 차단',async()=>{
  const b=build([{...proof,partial:true}]);
  const prior={measurementKind:'BUILDING_LOCATION'};
  const catalog=withAddressRepresentatives({resolveMany:async()=>({resolve:()=>prior})},b.bytes,b.sha256);
  const match=await catalog.resolveMany([basicAddress],[{customerCode:'T1',address:basicAddress}]);
  assert.equal(match.resolve(basicAddress,'T1'),prior);
  assert.equal(match.resolve(basicAddress,'T2'),null);
  assert.equal(match.resolve(basicAddress+'2','T1'),null);
});
