
import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/opsmap/phase2b-ui-helpers.js';
import '../public/opsmap/map-period-ui.js';
import {applyLogisticsCharterRate,createLogisticsTerritoryIndex,logisticsOperatingCenter,logisticsUnlocatedStore,logisticsResultCells,reviewLogisticsRow,reviewLogisticsBuildingOptions,selectLogisticsCandidate} from '../public/opsmap/logistics-review.mjs';

const version='a'.repeat(64);
const addressed={address:'경기도 수원시 장안구 수성로 1',lookupStatus:'SUCCESS',lookupState:'STORED_VERIFIED',
  lat:37.5,lng:127,decision:'O'};
const noAssignment=Object.fromEntries(['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map(day=>[day,'_']));
const store=(customerCode,meters,extra={})=>({customerCode,customerName:'테스트 '+customerCode,meters,
  lat:addressed.lat+meters/6371000*180/Math.PI,lng:addressed.lng,address:addressed.address,center:'osan',...extra});
const assignment=(customerCode,baseVehicle,weekdays,extra={})=>({customerCode,baseVehicle,baseVehicleGroup:'osan',
  baseVehicleState:'VERIFIED_MASTER',baseVehicleSource:'FIXED_DISPATCH_PRIMARY',baseVehicleVersion:version,
  weekdays:{...noAssignment,...weekdays},...extra});
const price=amount=>({amount,version,verifiedAt:'2026-12-05T01:20:00+09:00'});
function evidence(stores,rows,options={}){
  return {locationIndex:MapPeriodUi.spatialIndex(stores),assignments:new Map(rows.map(row=>[row.customerCode,row])),
    source:{version,stale:false},territoryCenterFor:()=> 'osan',
    localCoverage:{dispatchComplete:true},locationCoverageComplete:true,...options};
}
const measure={distanceKm:(_point,reference)=>reference.meters/1000};
const review=(row,stores,rows,options={})=>reviewLogisticsRow(row,evidence(stores,rows,options),measure);
const three=vehicle=>({Mon:vehicle,Wed:vehicle,Fri:vehicle});

test('territory uses recent dispatch and current assigned weekdays; nearby fallback needs corroboration',()=>{
  const current=store('S10001',250), other=store('S10002',380);
  const historical=store('S10003',120,{center:'yeongnam',customerName:'(중단)과거 매장'});
  const currentFixed=assignment(current.customerCode,'101',three('101'));
  const otherFixed=assignment(other.customerCode,'102',{Tue:'102',Thu:'102',Sat:'102'});
  const oldFixed=assignment(historical.customerCode,'영남신규',{Mon:'영남신규'},{baseVehicleGroup:'yeongnam'});
  const source={version,stale:false}, fixed=new Map([currentFixed,otherFixed,oldFixed].map(row=>[row.customerCode,row]));
  assert.equal(logisticsOperatingCenter(historical,oldFixed,source),null);
  assert.equal(logisticsOperatingCenter(current,currentFixed,source),'osan');
  const operating=new Set([current.customerCode,other.customerCode]);
  const territoryCenterFor=createLogisticsTerritoryIndex([current,other,historical],row=>
    operating.has(row.customerCode)?logisticsOperatingCenter(row,fixed.get(row.customerCode),source):null);
  const args=[currentFixed,otherFixed,oldFixed];
  assert.equal(review(addressed,[current,other,historical],args,{territoryCenterFor}).logisticsCenter,'osan');
  assert.equal(review(addressed,[current],args,{territoryCenterFor:()=>null}).logisticsCenter,null);
  const result=review(addressed,[current,other],args,{territoryCenterFor:()=>null});
  assert.equal(result.logisticsCenter,'osan');
  assert.equal(applyLogisticsCharterRate(result,null).logisticsAdditionalCharterCost,0);
});

test('500, 999, 1000, 1001, 4999, 5000 and 5001 metres use unrounded distance',()=>{
  for(const [meters,band] of [[500,'WITHIN_1KM'],[999,'WITHIN_1KM'],[1000,'WITHIN_1KM'],
    [1000.1,'WITHIN_5KM'],[1001,'WITHIN_5KM'],[4999,'WITHIN_5KM'],[5000,'WITHIN_5KM'],[5000.1,'FAR'],[5001,'FAR']]){
    const result=review(addressed,[store('S10001',meters)],[assignment('S10001','101',three('101'))]);
    assert.equal(result.logisticsBand,band,meters+' m');
    assert.equal(result.logisticsCandidates.length,band==='FAR'?0:1);
    const priced=applyLogisticsCharterRate(result,()=>price(100000));
    assert.equal(priced.logisticsCharterUnitRate,100000);
  }
});

test('within 1 km all routes contribute once per Monday–Saturday day, including a second store served by the same route',()=>{
  const stores=[store('S10001',500),store('S10002',800),store('S10003',980)];
  const fixed=[assignment('S10001','101',three('101')),assignment('S10002','102',{Tue:'102',Thu:'102'}),
    assignment('S10003','102',{Sat:'102',Sun:'102'})];
  const result=review(addressed,stores,fixed);
  assert.equal(result.reviewStatus,'READY');
  assert.equal(result.logisticsWeek.frequency,'주 6회');
  assert.deepEqual(result.logisticsCandidates.map(r=>[r.vehicle,r.weekdays]),
    [['101',['월','수','금']],['102',['화','목','토']]]);
  assert.equal(result.logisticsRouteStores.length,3);
  assert.equal(selectLogisticsCandidate(result,'osan:102').logisticsWeek.requiredTrips,0);
  const priced=applyLogisticsCharterRate(result,()=>price(120000));
  assert.equal(priced.logisticsAdditionalCharterCost,0);
  assert.equal(priced.logisticsCharterUnitRate,120000);
});

test('five, four, and three known days keep the same per-trip rate and separate missing weekdays',()=>{
  for(const [second,missing] of [[{Tue:'102',Thu:'102'},['토']],[{Tue:'102'},['목','토']],
    [{...three('102')},['화','목','토']]]){
    const result=review(addressed,[store('S10001',650),store('S10002',800)],
      [assignment('S10001','101',three('101')),assignment('S10002','102',second)]);
    assert.deepEqual(result.logisticsWeek.missingDays,missing);
    const priced=applyLogisticsCharterRate(result,()=>price(120000));
    assert.equal(priced.logisticsCharterUnitRate,120000);
    assert.equal(priced.logisticsWeek.requiredTrips,missing.length);
    assert.equal(Object.hasOwn(priced,'logisticsWeeklyEstimateAmount'),false);
  }
});

test('a route beyond 1 km cannot fill a missing day or turn a confirmed per-trip rate into zero',()=>{
  const result=review(addressed,[store('S10001',500),store('S10002',1001)],
    [assignment('S10001','101',{...three('101'),Tue:'101',Thu:'101'}),assignment('S10002','102',{Sat:'102'})]);
  assert.deepEqual(result.logisticsWeek.missingDays,['토']);
  assert.deepEqual(result.logisticsCandidates.map(c=>c.vehicle),['101']);
  assert.equal(applyLogisticsCharterRate(result,()=>price(170000)).logisticsCharterUnitRate,170000);
});

test('every route between 1 and 5 km quotes the per-trip rate',()=>{
  const all=Object.fromEntries(Object.keys(noAssignment).slice(0,6).map(day=>[day,'101']));
  const result=review(addressed,[store('S10001',3200),store('S10002',3800)],
    [assignment('S10001','101',all),assignment('S10002','102',{Sat:'102'})]);
  assert.equal(result.logisticsWeek.requiredTrips,0);
  const quoted=applyLogisticsCharterRate(result,()=>price(120000));
  assert.equal(quoted.logisticsCharterUnitRate,120000);
  const alternative=selectLogisticsCandidate(result,'osan:102');
  assert.equal(alternative.logisticsWeek.requiredTrips,5);
  assert.equal(applyLogisticsCharterRate(alternative,()=>price(120000)).logisticsCharterUnitRate,120000);
});

test('a verified territory registration controls the center regardless of the nearest store',()=>{
  const registered=[
    {address:'경기도 수원시 권선구 수성로 20',center:'honam'},
    {address:'경기도 수원시 장안구 수성로 30',center:'osan'}
  ];
  const territoryCenterFor=createLogisticsTerritoryIndex(registered,row=>row.center);
  const result=review(addressed,[store('S10001',100,{center:'honam'}),store('S10002',850)],
    [assignment('S10001','101',{Tue:'101',Thu:'101',Sat:'101'},{baseVehicleGroup:'honam'}),
      assignment('S10002','101',three('101'))],{territoryCenterFor});
  assert.equal(result.logisticsCenter,'osan');
  assert.deepEqual(result.logisticsCandidates.map(c=>c.key),['osan:101']);
  assert.deepEqual(result.logisticsWeek.weekdays,['월','수','금']);
  const ambiguous=createLogisticsTerritoryIndex([...registered,{address:addressed.address,center:'yeongnam'}],row=>row.center);
  const held=review(addressed,[],[],{territoryCenterFor:ambiguous});
  assert.equal(held.reviewStatus,'REVIEW');
  assert.match(held.reviewReason,/담당 물류센터 확인/);
});

test('Sunday does not fill a missing Saturday even in a center with verified Sundays',()=>{
  const fixed=assignment('S10001','101',{...three('101'),Tue:'101',Thu:'101',Sun:'101'},
    {baseVehicleGroup:'yeongnam'});
  const result=review(addressed,[store('S10001',650,{center:'yeongnam'})],[fixed],
    {territoryCenterFor:()=> 'yeongnam'});
  assert.deepEqual(result.logisticsWeek.missingDays,['토']);
  assert.equal(result.logisticsWeek.frequency,'주 5회');
});

test('missing weekdays, an unverified rate, or an incomplete 90-day view never supplies a fabricated zero',()=>{
  const nearby=store('S10001',900);
  const partial=review(addressed,[nearby],[assignment('S10001','101',{Mon:'101',Tue:''})]);
  assert.match(partial.reviewReason,/일부 요일 배정 미확인/);
  assert.equal(partial.logisticsWeek.requiredTrips,null);
  assert.equal(applyLogisticsCharterRate(partial,null).logisticsCharterUnitRate,null);
  const valid=review(addressed,[nearby],[assignment('S10001','101',three('101'))]);
  for(const candidate of [null,{...price(120000),amount:'120000'},{...price(120000),version:''},price(0)]){
    assert.equal(applyLogisticsCharterRate(valid,()=>candidate).logisticsCharterRateUnconfirmed,true);
  }
  const lastVerified=applyLogisticsCharterRate(valid,()=>({...price(120000),stale:true}));
  assert.equal(lastVerified.logisticsCharterUnitRate,120000);
  assert.equal(lastVerified.charterRate.stale,true);
  const noLocal=review(addressed,[],[],{locationCoverageComplete:false,localCoverage:{dispatchComplete:false}});
  assert.equal(noLocal.reviewStatus,'REVIEW');
  assert.match(noLocal.reviewReason,/90일.*5km/);
  const reference=applyLogisticsCharterRate(noLocal,()=>price(120000));
  assert.equal(reference.logisticsAdditionalCharterCost,null);
  assert.equal(reference.logisticsCharterUnitRate,120000);
});

test('unconfirmed assignments within 1 km prevent claiming only 1–5 km support',()=>{
  const result=review(addressed,[store('S10001',800),store('S10002',1300)],
    [assignment('S10002','101',three('101'))]);
  assert.equal(result.logisticsBand,'WITHIN_5KM');
  assert.equal(result.reviewStatus,'REVIEW');
  assert.match(result.reviewReason,/1km 이내.*기준호차 자료 확인 필요/);
  assert.equal(applyLogisticsCharterRate(result,null).logisticsCharterUnitRate,null);
  const reference=applyLogisticsCharterRate(result,()=>price(120000));
  assert.equal(reference.logisticsCharterUnitRate,120000);
  const sourceUnavailable=review(addressed,[],[],{source:null});
  assert.equal(sourceUnavailable.logisticsCenter,'osan');
  assert.equal(applyLogisticsCharterRate(sourceUnavailable,()=>price(120000)).logisticsCharterUnitRate,120000);
  const noCenter=review(addressed,[],[],{territoryCenterFor:()=>null});
  assert.equal(applyLogisticsCharterRate(noCenter,()=>assert.fail('unknown center cannot quote')).logisticsCharterUnitRate,null);
});

test('a nearby unlocated store prevents confirming a shortfall but cannot undo six verified workdays',()=>{
  const nearby=store('S10001',700), options={coverageFor:()=>({nearbyUnlocated:1,complete:false})};
  const partial=review(addressed,[nearby],[assignment('S10001','101',three('101'))],options);
  assert.equal(partial.logisticsWeek.requiredTrips,null);
  assert.equal(partial.logisticsWeek.observedCycle,'월수금');
  assert.deepEqual(partial.logisticsWeek.uncoveredDays,['화','목','토']);
  assert.match(partial.reviewReason,/운영 매장 위치 확인 필요/);
  const rated=applyLogisticsCharterRate(partial,()=>price(240000));
  assert.equal(rated.logisticsAdditionalCharterCost,null);
  assert.equal(rated.logisticsCharterUnitRate,240000);
  assert.equal(Object.hasOwn(rated,'logisticsTentativeWeeklyAmount'),false);
  const all={...three('101'),Tue:'101',Thu:'101',Sat:'101'};
  const confirmed=review(addressed,[nearby],[assignment('S10001','101',all)],options);
  assert.equal(confirmed.reviewStatus,'READY');
  assert.equal(applyLogisticsCharterRate(confirmed,null).logisticsAdditionalCharterCost,0);
});

test('unlocated comparison only counts recently dispatched eligible customers, once across intersecting envelopes',()=>{
  const row=store('S10001',0), fixed=assignment(row.customerCode,'101',three('101'));
  const source={version,stale:false};
  const active=logisticsUnlocatedStore(row,fixed,source,'2026-12-07');
  assert.deepEqual(active.weekdays,['월','수','금']);
  assert.equal(active.latest,'2026-12-07');
  assert.equal(logisticsUnlocatedStore(row,fixed,source,undefined),null);
  assert.equal(logisticsUnlocatedStore({...row,customerName:'(중단) 매장'},fixed,source,active.latest),null);
  assert.equal(logisticsUnlocatedStore(row,assignment(row.customerCode,'오산신규',{}),source,active.latest),null);
  assert.equal(logisticsUnlocatedStore(row,undefined,source,active.latest).canResolve,false);
  const boxes=new Map([
    [[126.998,37.498,127.002,37.502],[active,{...active,customerCode:'S10002',center:'honam'}]],
    [[126.999,37.499,127.001,37.501],[active]]
  ]);
  const evidence={dispatchComplete:true,missingEnvelopes:boxes,missingStores:boxes,unlocatedRegion:0,center:'osan'};
  const pending=MapPeriodUi.areaLocationCoverage(addressed,evidence,1);
  assert.deepEqual(pending.stores,[active]);
  assert.equal(pending.nearbyUnlocated,1);
  assert.equal(MapPeriodUi.areaLocationCoverage(addressed,{...evidence,recovered:new Set([active.customerCode])},1).complete,true);
});


test('verified and explicit Jeju addresses receive the terminal exception before any route or price lookup',()=>{
  const unavailable = {locationIndex:{query(){assert.fail('Jeju route search must be skipped');}}};
  for(const input of [
    {address:'제주특별자치도 제주시 관덕로 25',lookupStatus:'DEFERRED'},
    {address:'간단 입력',officialLot:'제주특별자치도 서귀포시 천지동 1',lookupStatus:'SUCCESS'},
    {...addressed,logisticsOperationalExclusion:'제주도'}
  ]){
    const result = reviewLogisticsRow(input,unavailable);
    assert.equal(result.logisticsJejuExcluded,true);
    assert.equal(result.reviewStatus,'UNDELIVERABLE');
    assert.equal(result.reviewReason,'제주도 배송불가');
    assert.equal(result.logisticsOutside,false);
    assert.equal(result.logisticsSelected,'');
    assert.deepEqual(result.logisticsCandidates,[]);
    assert.equal(applyLogisticsCharterRate(result,()=>assert.fail('Jeju has no automatic rate')).logisticsCharterUnitRate,null);
  }
});

test('an exact registered code uses its own verified address for pricing',()=>{
  const ownAddress='경기도 수원시 장안구 정조로 4';
  const row={...addressed,originalAddress:'B4685',address:'B4685',resolvedAddress:'B4685',
    customerCode:'B4685',nearestStoreCode:'B4685',nearestDistanceMeters:0};
  const all=evidence([store('B4685',0,{address:ownAddress})],[assignment('B4685','101',{Mon:'101',Wed:'101',Fri:'101'})]);
  const exact=reviewLogisticsRow(row,all);
  assert.equal(exact.logisticsExactRegisteredAddress,ownAddress);
  const estimator=(address,center)=>{assert.equal(address,ownAddress);assert.equal(center,'osan');
    return {amount:150000,version,verifiedAt:'2026-12-05T01:20:00+09:00'};};
  assert.equal(applyLogisticsCharterRate(exact,estimator).logisticsCharterUnitRate,150000);
  const wrong=reviewLogisticsRow({...row,originalAddress:'B4686'},all);
  assert.equal(wrong.logisticsExactRegisteredAddress,'');
  assert.equal(applyLogisticsCharterRate(wrong,()=>assert.fail('another store must not supply the quote')).logisticsCharterUnitRate,null);
});

test('an exact operating address keeps the verified store schedule with or without map coordinates',()=>{
  const address='대전 서구 사마7길 5 (도마동)';
  const matched={customerCode:'S271884',customerName:'기존 매장',address,center:'osan'};
  const weekdays={Mon:'124',Tue:'124',Wed:'124',Thu:'124',Fri:'124',Sat:'125'};
  const official=evidence([], [assignment(matched.customerCode,'124',weekdays)]);
  const result=reviewLogisticsRow({address,lookupStatus:'DEFERRED',lookupState:'SOURCE_NOT_COVERED',
    customerCode:matched.customerCode,logisticsExactStore:matched},official,{operatingComplete:false});
  assert.equal(result.reviewStatus,'READY');
  assert.equal(result.logisticsSelected,'osan:124');
  assert.equal(result.logisticsExactRegisteredAddress,address);
  const [route]=result.logisticsCandidates;
  assert.equal(route.exactAddressMatch,true);
  assert.equal(route.referenceAddress,address);
  assert.equal(route.center,'osan');
  assert.equal(result.logisticsWeek.frequency,'주 6회');
  assert.equal(result.logisticsWeek.cycle,'월~토');
  assert.equal(route.frequency,'주 5회');
  assert.deepEqual(route.routeWeekdays,['월','화','수','목','금']);
  assert.deepEqual(route.weekdayRoutes,[...route.routeWeekdays.map(day=>({day,vehicle:'124'})),{day:'토',vehicle:'125'}]);
  assert.deepEqual([route.lat,route.lng,route.distanceMeters],[null,null,null]);
  assert.equal(applyLogisticsCharterRate(result,()=>price(120000)).logisticsAdditionalCharterCost,0);

  const located=store(matched.customerCode,0,{address,customerName:matched.customerName});
  const checked=reviewLogisticsRow({...addressed,address,customerCode:matched.customerCode,logisticsExactStore:matched},
    evidence([located],[assignment(matched.customerCode,'124',weekdays)]));
  assert.equal(checked.reviewStatus,'READY');
  assert.equal(checked.logisticsWeek.frequency,'주 6회');
  assert.deepEqual([checked.logisticsCandidates[0].lat,checked.logisticsCandidates[0].lng,
    checked.logisticsCandidates[0].distanceMeters],[located.lat,located.lng,0]);
});

test('a nearby Saturday route counts in the weekly union without changing the other route schedule',()=>{
  const weekdays={Mon:'124',Tue:'124',Wed:'124',Thu:'124',Fri:'124',Sat:'125'};
  const result=reviewLogisticsRow(addressed,evidence([store('S10001',500)],
    [assignment('S10001','124',weekdays)]));
  assert.equal(result.reviewStatus,'READY');
  assert.equal(result.logisticsSelected,'osan:124');
  assert.equal(result.logisticsCandidates[0].exactAddressMatch,false);
  assert.equal(result.logisticsCandidates[0].frequency,'주 5회');
  assert.equal(result.logisticsCandidates[0].cycle,'월~금');
  assert.equal(selectLogisticsCandidate(result,'osan:125').logisticsSelected,'osan:125');
  assert.equal(result.logisticsWeek.frequency,'주 6회');
});

test('a regional rate is independent of pin and delivery assignment, including verified municipality prefixes',()=>{
  const pending={address:'용인시 기흥구 가상로 10',lookupState:'CANDIDATE_REVIEW',lookupStatus:'DEFERRED',
    candidates:[{address:'경기 용인시 기흥구 가상로 10'}]};
  const result=applyLogisticsCharterRate(review(pending,[],[]),(address,center)=>{
    assert.match(address,/(?:경기|경기도) 용인시 기흥구/);
    assert.equal(center,'osan');
    return {...price(160000),rateRegion:'경기/용인'};
  });
  assert.equal(result.reviewStatus,'REVIEW');
  assert.equal(result.logisticsWeek,null);
  assert.equal(result.logisticsSelected,'');
  assert.equal(result.logisticsAdditionalCharterCost,null);
  assert.equal(result.logisticsRateReference,true);
  assert.equal(logisticsResultCells(result)[6],160000);assert.match(logisticsResultCells(result)[4],/단가 참고/);
  const mismatch=review({...pending,candidates:[{address:'경기 용인시 처인구 가상로 10'}]},[],[]);
  assert.equal(applyLogisticsCharterRate(mismatch,()=>assert.fail('district mismatch')).logisticsCharterUnitRate,null);
  const ambiguous=review({...pending,address:'고성군 가상로 10'},[],[]);
  assert.equal(applyLogisticsCharterRate(ambiguous,()=>assert.fail('ambiguous municipality')).logisticsCharterUnitRate,null);
  const zoneMismatch=review({...pending,address:'인천 중구 가상로 10',
    candidates:[{address:'인천 중구 가상로 10 (운서동)'}]},[],[]);
  assert.equal(applyLogisticsCharterRate(zoneMismatch,address=>price(address.includes('운서동')?240000:180000)).logisticsCharterUnitRate,null);
});

test('unavailable tariff names its source gap without blanking verified delivery information',()=>{
  const result=applyLogisticsCharterRate(
    review(addressed,[store('S10001',100)],[assignment('S10001','124',{Mon:'124',Tue:'124',Wed:'124',Thu:'124',Fri:'124',Sat:'124'})]),
    ()=>({...price(null),basis:'기본운임 적용 종료 (2026-11-30)'}));
  assert.equal(result.reviewStatus,'READY');
  assert.equal(result.logisticsCharterUnitRate,null);
  const cells=logisticsResultCells(result);
  assert.equal(cells.length,8);
  assert.deepEqual(cells.slice(2,7),['주 6회','월~토','단가 미확인','124',null]);
  assert.match(result.charterRate.basis,/기본운임 적용 종료/);
});

test('the nearest route breaks a tie after the number of verified days, while the same address overrides both',()=>{
  const near=store('S10001',200), wide=store('S10002',400), other=store('S10003',500);
  const fixed=[assignment(near.customerCode,'101',three('101')),
    assignment(wide.customerCode,'102',{Tue:'102',Wed:'102',Thu:'102',Sat:'102'}),
    assignment(other.customerCode,'103',{Tue:'103',Wed:'103',Thu:'103',Sat:'103'})];
  assert.equal(review(addressed,[near,wide,other],fixed).logisticsSelected,'osan:102');
  const exact=review({...addressed,logisticsExactStore:{...near,center:'osan'}},[near,wide,other],fixed);
  assert.equal(exact.logisticsSelected,'osan:101');
  assert.equal(exact.logisticsWeek.frequency,'주 6회');
});

test('conflicting matched addresses cannot select or price a nearby reference',()=>{
  const address=addressed.address;
  const match={customerCode:'S10001',customerName:'등록 매장',address,center:'osan'};
  const input={...addressed,logisticsExactStore:match,logisticsExactStoreConflict:true};
  const result=reviewLogisticsRow(input,evidence([store('S10001',50)],
    [assignment('S10001','124',{Mon:'124',Wed:'124',Fri:'124'})]));
  assert.equal(result.reviewStatus,'REVIEW');
  assert.equal(result.logisticsSelected,'');
  assert.match(result.reviewReason,/등록 매장 또는 주소 변경/);
  assert.deepEqual(result.logisticsCandidates,[]);
  assert.equal(selectLogisticsCandidate(result,'osan:124').logisticsSelected,'');
  assert.equal(applyLogisticsCharterRate(result,()=>assert.fail('address conflict cannot use a rate')).logisticsCharterUnitRate,null);
});

test('an exact address with incomplete or mismatched fixed data exposes only verified fields',()=>{
  const address='대전 서구 사마7길 5 (도마동)';
  const customerCode='S271884';
  const input={address,lookupStatus:'DEFERRED',customerCode,logisticsExactStore:{address,customerCode,center:'osan'}};
  const fixed=assignment(customerCode,'124',{Mon:'124',Tue:'124',Wed:'124',Thu:'124',Fri:'124',Sat:''});
  const partial=reviewLogisticsRow(input,evidence([], [fixed]));
  assert.equal(partial.reviewStatus,'REVIEW');
  assert.equal(partial.logisticsSelected,'osan:124');
  assert.equal(partial.logisticsCandidates[0].exactAddressMatch,true);
  assert.equal(partial.logisticsWeek.requiredTrips,null);
  assert.deepEqual(partial.logisticsCandidates[0].routeWeekdays,['월','화','수','목','금']);
  assert.match(partial.reviewReason,/운영 매장 위치 확인 필요/);
  const mismatch=reviewLogisticsRow(input,evidence([],[{...fixed,baseVehicleGroup:'yeongnam'}]));
  assert.equal(mismatch.reviewStatus,'REVIEW');
  assert.deepEqual(mismatch.logisticsCandidates,[]);
});

test('an exact address can preserve a verified contract route with complete weekday evidence',()=>{
  for(const vehicle of ['용01','척01']){
    const address=addressed.address;
    const customerCode='S10001';
    const match={address,customerCode,center:'osan'};
    const result=reviewLogisticsRow({address,lookupStatus:'DEFERRED',logisticsExactStore:match},
      evidence([], [assignment(customerCode,vehicle,{Mon:vehicle,Wed:vehicle,Fri:vehicle})]));
    assert.equal(result.reviewStatus,'REVIEW');
    assert.equal(result.logisticsSelected,'osan:'+vehicle);
    assert.equal(result.logisticsCandidates[0].exactAddressMatch,true);
    assert.equal(result.logisticsCandidates[0].cycle,'월수금');
  }
});

test('verified route with no revealed weekdays remains selectable for review with no zero count',()=>{
  const review = reviewLogisticsRow(addressed,evidence([store('S10001',20)],[
    assignment('S10001','101',{Mon:'',Tue:''})
  ]));
  assert.equal(review.logisticsCandidates[0].count,null);
  assert.equal(review.logisticsCandidates[0].frequency,'');
  assert.match(review.reviewReason,/요일 배정 미확인/);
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

test('an unlocated operating store cannot add a missing day when its verified routes match',()=>{
  const located=store('S10201',150);
  const notLocated={customerCode:'S10202',address:addressed.address};
  const primary=assignment(located.customerCode,'101',three('101'));
  const source={version,stale:false};
  for(const [fixed,complete] of [
    [assignment(notLocated.customerCode,'101',three('101')),true],
    [assignment(notLocated.customerCode,'101',{...three('101'),Tue:'101'}),false],
    [assignment(notLocated.customerCode,'102',three('102')),false],
    [assignment(notLocated.customerCode,'101',{...three('101'),Tue:''}),false]
  ]){
    const pending=logisticsUnlocatedStore(notLocated,fixed,source,'2026-12-11');
    const result=review(addressed,[located],[primary],{
      coverageFor:()=>({nearbyUnlocated:1,stores:[pending]})});
    assert.equal(result.logisticsWeek.complete,complete);
    assert.deepEqual(result.logisticsWeek.missingDays,complete?['화','목','토']:[]);
  }
});

test('independent building positions can confirm identical delivery evidence without assigning a pin',()=>{
  const rates=()=>price(170000);
  const row={...addressed,lat:null,lng:null,lookupStatus:'DEFERRED',lookupState:'CANDIDATE_REVIEW',
    candidates:[addressed],reason:'복수 위치'};
  const nearby=store('S10203',200);
  const allDays={Mon:'101',Tue:'101',Wed:'101',Thu:'101',Fri:'101',Sat:'101'};
  const options={road:row.address,lot:'경기도 수원시 장안구 정자동 7',
    points:[addressed,{lat:37.50001,lng:127.00001}]};
  const fixed=assignment(nearby.customerCode,'101',allDays);
  const one=point=>review(point,[nearby],[fixed]);
  const decided=reviewLogisticsBuildingOptions(row,options,one);
  assert.equal(decided.lat,null);
  assert.equal(decided.lng,null);
  assert.equal(decided.logisticsSelected,'osan:101');
  const priced=applyLogisticsCharterRate(decided,rates);
  assert.equal(priced.logisticsCharterUnitRate,170000);
  assert.equal(priced.logisticsAdditionalCharterCost,0);
  const conflicting=point=>review(point,point.lat===addressed.lat?[nearby]:[],[fixed]);
  assert.equal(reviewLogisticsBuildingOptions(row,options,conflicting).reviewStatus,'REVIEW');
});

test('same county across province aliases and conflicting assignments',()=>{
  const resolver=createLogisticsTerritoryIndex([{address:'전남 완도군 완도읍 중앙길 1'}],()=> 'honam');
  assert.equal(resolver({province:'전남광주통합특별시',municipality:'완도군'}),'honam');
  const mixed=createLogisticsTerritoryIndex([{address:'전남 완도군 완도읍 중앙길 1',c:'honam'},
    {address:'전남광주통합특별시 완도군 약산면 당목길 142',c:'osan'}],r=>r.c);
  assert.equal(mixed({province:'전라남도',municipality:'완도군'}),null);
});
test('a current address scoped point cannot disappear from the 1km schedule or become a stored exact match',()=>{
 const h='a'.repeat(64);
 const temp=store('S19999',130,{coordinateStatus:'MISSING',customerRegistryStatus:'ACTIVE',currentAddressHash:h,
    customerRegistryAddressHash:h,coordinateSource:'KAKAO_ADDRESS_TEMPORARY'});
 const fixed=[assignment('S19999','102',three('102'))];
 const r=review(addressed,[temp],fixed,{comparisonPoints:new Map([[temp.customerCode,temp]])});
 assert.equal(r.logisticsBand,'WITHIN_1KM');
 assert.equal(r.logisticsExactRegisteredAddress,'');
 assert.equal(review(addressed,[temp],fixed).logisticsBand,'FAR');
});
test('a single verified regional rate over 5km is a note only, not a center assignment',()=>{
 const held=review({...addressed,nearestDistance:9},[],[],{territoryCenterFor:()=>null});
 const r=applyLogisticsCharterRate(held,(_,c)=>c==='honam'?{...price(200000),center:c,rateRegion:'전북/무주'}:null);
 assert.equal(r.logisticsCenter,null);
 assert.equal(r.logisticsCharterUnitRate,null);
 assert.equal(r.reviewStatus,'REVIEW');
 assert.equal(logisticsResultCells(r)[6],200000);assert.match(logisticsResultCells(r)[4],/센터 미확인.*단가 참고/);
});

test('dedicated Osan exact address cannot supply a route or fill a regular route gap',()=>{
  const special=store('S10001',0), regular=store('S10002',480);
  const direct=assignment(special.customerCode,'오산직송',{Mon:'오산직송',Sat:'102'});
  const input={...addressed,logisticsExactStore:special};
  const result=review(input,[special,regular],[direct,assignment(regular.customerCode,'101',three('101'))]);
  assert.equal(result.logisticsExactRegisteredAddress,special.address);
  assert.equal(result.logisticsWeek.frequency,'주 3회');
  assert.deepEqual(result.logisticsCandidates.map(r=>r.vehicle),['101']);
  assert.equal(result.logisticsRouteStores.length,1);
  assert.equal(review(input,[special],[direct]).logisticsCandidates.length,0);
});
