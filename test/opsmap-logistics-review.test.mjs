import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/opsmap/phase2b-ui-helpers.js';
import '../public/opsmap/map-period-ui.js';
import {reviewLogisticsRow,selectLogisticsCandidate} from '../public/opsmap/logistics-review.mjs';

const version = 'a'.repeat(64);
const addressed = {address:'검증 주소',lookupStatus:'SUCCESS',lookupState:'STORED_VERIFIED',lat:37.5,lng:127,
  nearestStoreCode:'S10001',decision:'O'};
const noAssignment = Object.fromEntries(['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map(day=>[day,'_']));
const store = (customerCode, meters, extra = {}) => ({customerCode,customerName:'매장 '+customerCode,
  lat:addressed.lat + meters / 6371000 * 180 / Math.PI,lng:addressed.lng,...extra});
const assignment = (customerCode, baseVehicle, weekdays, extra = {}) => ({customerCode,baseVehicle,baseVehicleGroup:'osan',
  baseVehicleState:'VERIFIED_MASTER',baseVehicleSource:'FIXED_DISPATCH_PRIMARY',baseVehicleVersion:version,
  weekdays:{...noAssignment,...weekdays},...extra});
function evidence(stores, rows, options = {}) {
  return {locationIndex:MapPeriodUi.spatialIndex(stores),assignments:new Map(rows.map(row=>[row.customerCode,row])),
    source:{version,stale:false},localCoverage:{dispatchComplete:true},...options};
}

test('weekday routes remain separate and a route uses one nearest corroborating store',()=>{
  const review = reviewLogisticsRow(addressed,evidence([store('S10001',20),store('S10002',30)],[
    assignment('S10001','101',{Mon:'101',Tue:'102',Wed:'101',Thu:'102',Fri:'101',Sat:'102'}),
    assignment('S10002','101',{Tue:'101',Thu:'101',Sat:'101'})
  ]));
  assert.deepEqual(review.logisticsCandidates.map(({vehicle,frequency,cycle,nearestStoreCode})=>
    [vehicle,frequency,cycle,nearestStoreCode]),[
    ['101','주 3회','월수금','S10001'],['102','주 3회','화목토','S10001']
  ]);
  assert.equal(review.logisticsSelected,'osan:101');
  assert.equal(review.reviewStatus,'READY');
});

test('weekday totals preserve six and seven explicitly verified days and distinct centers for the same route number',()=>{
  const six = {Mon:'101',Tue:'101',Wed:'101',Thu:'101',Fri:'101',Sat:'101'};
  const review = reviewLogisticsRow(addressed,evidence([store('S10001',20),store('S10002',30)],[
    assignment('S10001','101',six),assignment('S10002','101',{...six,Sun:'101'},{baseVehicleGroup:'yeongnam'})
  ]));
  assert.deepEqual(review.logisticsCandidates.map(({key,frequency,cycle})=>[key,frequency,cycle]),[
    ['osan:101','주 6회','월~토'],['yeongnam:101','주 7회','월~일']
  ]);
  assert.equal(selectLogisticsCandidate(review,'yeongnam:101').logisticsSelected,'yeongnam:101');
});

test('distance uses the unrounded measurement and switching candidates updates only candidate-dependent reviews',()=>{
  const review = reviewLogisticsRow({...addressed,facility:true},evidence([store('S10001',100),store('S10002',500.2)],[
    assignment('S10001','101',{Mon:'101'}),assignment('S10002','401',{Tue:'401'},{baseVehicleGroup:'yeongnam'})
  ]));
  const selected = selectLogisticsCandidate(review,'yeongnam:401');
  assert.equal(selected.logisticsCandidates[1].distanceMeters,500);
  assert.match(selected.reviewReason,/특수시설/);
  assert.match(selected.reviewReason,/500m 초과/);
  assert.doesNotMatch(selectLogisticsCandidate(selected,'osan:101').reviewReason,/500m/);
  assert.equal(selectLogisticsCandidate(selected,'unknown'),selected);
});

test('an exact nearest store beyond the indexed radii can remain a distant review candidate',()=>{
  const review = reviewLogisticsRow({...addressed,decision:'X'},evidence([store('S10001',35000)],[
    assignment('S10001','101',{Mon:'101',Wed:'101',Fri:'101'})
  ]));
  assert.equal(review.logisticsSelected,'osan:101');
  assert.equal(review.reviewStatus,'REVIEW');
  assert.match(review.reviewReason,/500m 초과/);
  assert.equal(review.decision,'X');
});

test('verified route with no revealed weekdays remains selectable for review with no zero count',()=>{
  const review = reviewLogisticsRow(addressed,evidence([store('S10001',20)],[
    assignment('S10001','101',{Mon:'',Tue:''})
  ]));
  assert.equal(review.logisticsCandidates[0].count,null);
  assert.equal(review.logisticsCandidates[0].frequency,'');
  assert.match(review.reviewReason,/배송요일 확인 필요/);
  assert.equal(review.reviewStatus,'REVIEW');
});

test('unsupported or stale evidence never supplies a schedule',()=>{
  const storeRow = store('S10001',20);
  const fixed = assignment('S10001','101',{Mon:'101'});
  for (const invalid of [{baseVehicleStale:true},{baseVehicleVersion:'b'.repeat(64)},
    {baseVehicleSource:'DELIVERY_STATUS_RECORD_V1'},{baseVehicleState:'CONFLICT'},{baseVehicleGroup:'unknown'}]) {
    const review = reviewLogisticsRow(addressed,evidence([storeRow],[{...fixed,...invalid}]));
    assert.equal(review.reviewStatus,'REVIEW');
    assert.equal(review.logisticsSelected,'');
    assert.deepEqual(review.logisticsCandidates,[]);
  }
  const stale = reviewLogisticsRow(addressed,evidence([storeRow],[fixed],{source:{version,stale:true}}));
  assert.match(stale.reviewReason,/최신 기준호차/);
});

test('failed or ambiguous input preserves the source candidates and stays in its original row',()=>{
  const candidates = [store('S10001',20),store('S10002',40)];
  const input = {...addressed,lookupStatus:'DEFERRED',candidates,reason:'주소 위치 후보 확인 필요'};
  const review=reviewLogisticsRow(input,evidence(candidates,[assignment('S10001','101',{Mon:'101'})]),{sourceVersion:'fixture'});
  assert.equal(review.address,input.address);
  assert.equal(review.candidates,candidates);
  assert.equal(review.logisticsSourceVersion,'fixture');
  assert.deepEqual(review.logisticsCandidates,[]);
  assert.equal(review.reviewReason,'주소 위치 후보 확인 필요');
});

test('missing 90-day coverage and conflicting or nonregistered locations do not imply delivery denial',()=>{
  const stores = [store('S10001',20),store('S10001',25),store('S10002',30,{deliveryOnly:true}),
    store('S10003',35,{coordinateSource:'KAKAO_ADDRESS_LIVE'}),store('S10004',40,{coordinateStatus:'UNVERIFIED'})];
  const review = reviewLogisticsRow(addressed,evidence(stores,stores.map(row=>assignment(row.customerCode,'101',{Mon:'101'}))),
    {operatingComplete:false});
  assert.equal(review.reviewStatus,'REVIEW');
  assert.deepEqual(review.logisticsCandidates,[]);
  assert.match(review.reviewReason,/최근 90일/);
  assert.doesNotMatch(review.reviewReason,/배송 불가|주 0회/);
});
