import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/opsmap/phase2b-ui-helpers.js';
import '../public/opsmap/map-period-ui.js';
import {applyLogisticsCharterRate,reviewLogisticsRow,selectLogisticsCandidate} from '../public/opsmap/logistics-review.mjs';

const version = 'a'.repeat(64);
const addressed = {address:'경기도 수원시 장안구 수성로 1',lookupStatus:'SUCCESS',lookupState:'STORED_VERIFIED',lat:37.5,lng:127,
  nearestStoreCode:'S10001',decision:'O'};
const excludedRoute = {...addressed,logisticsOperationalExclusion:'배송동선 맞지않음'};
const noAssignment = Object.fromEntries(['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map(day=>[day,'_']));
const store = (customerCode, meters, extra = {}) => ({customerCode,customerName:'매장 '+customerCode,
  lat:addressed.lat + meters / 6371000 * 180 / Math.PI,lng:addressed.lng,address:addressed.address,...extra});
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

test('crossing 500 metres preserves the facility review and the verified candidate weekday',()=>{
  const review = reviewLogisticsRow({...addressed,facility:true},evidence([store('S10001',100),store('S10002',500.2)],[
    assignment('S10001','101',{Mon:'101'}),assignment('S10002','401',{Tue:'401'},{baseVehicleGroup:'yeongnam'})
  ]));
  const selected = selectLogisticsCandidate(review,'yeongnam:401');
  assert.equal(selected.logisticsCandidates[1].distanceMeters,500);
  assert.equal(selected.logisticsCandidates[1].cycle,'화');
  assert.equal(selected.reviewReason,'특수시설의 차량 진입 확인 필요');
  assert.equal(selectLogisticsCandidate(selected,'osan:101').reviewReason,selected.reviewReason);
  assert.equal(selectLogisticsCandidate(selected,'unknown'),selected);
});

test('a verified nearest store in the same territory can provide a route beyond the index search radii',()=>{
  const review = reviewLogisticsRow({...addressed,decision:'X'},evidence([store('S10001',35000)],[
    assignment('S10001','101',{Mon:'101',Wed:'101',Fri:'101'})
  ]));
  assert.equal(review.logisticsSelected,'osan:101');
  assert.equal(review.reviewStatus,'READY');
  assert.equal(review.reviewReason,'');
  assert.equal(review.decision,'X');
});

test('explicit operating exclusion keeps the verified center and weekday cycle independent from distance',()=>{
  const outside = excludedRoute;
  const stores = [store('S10001',935)];
  const fields = {Mon:'101',Wed:'101',Fri:'101'};
  const confirmed = reviewLogisticsRow(outside,evidence(stores,[assignment('S10001','101',fields)]),{operatingComplete:false});
  assert.equal(confirmed.reviewStatus,'OUTSIDE');
  assert.equal(confirmed.reviewReason,'');
  assert.equal(confirmed.logisticsCandidates[0].centerLabel,'오산센터');
  assert.equal(confirmed.logisticsCandidates[0].cycle,'월수금');

  const partial = reviewLogisticsRow(outside,evidence(stores,[assignment('S10001','101',{...fields,Thu:''})]));
  assert.equal(partial.reviewStatus,'REVIEW');
  assert.match(partial.reviewReason,/일부 요일 배정 미확인/);
  assert.equal(partial.logisticsCandidates[0].count,null);
  assert.equal(partial.logisticsCandidates[0].cycle,'');
  assert.deepEqual(partial.logisticsCandidates[0].weekdays,['월','수','금']);

  const excluded = reviewLogisticsRow({...outside,logisticsOperationalExclusion:'아파트'},
    evidence(stores,[assignment('S10001','101',fields)]));
  assert.equal(excluded.reviewStatus,'REVIEW');
  assert.match(excluded.reviewReason,/아파트/);
});

test('an explicit exclusion requires local operating evidence to confirm the responsible center',()=>{
  const outside={...excludedRoute,
    address:'전북특별자치도 무주군 무주읍 한풍루로 1'};
  const nearby = [store('S10001',6400,{address:'충청남도 금산군 금산읍 금산로 1'}),
    store('S10002',9600,{address:'충청북도 영동군 영동읍 영동로 1'}),
    store('S10003',31900,{address:'전라북도 진안군 진안읍 진안로 1'})];
  const verified = [assignment('S10001','101',{Mon:'101',Tue:'102'}), assignment('S10002','104',{Wed:'104',Thu:'105'}),
    assignment('S10003','521',{Tue:'521',Thu:'521',Sat:'521'},{baseVehicleGroup:'honam'})];
  const result=reviewLogisticsRow(outside,evidence(nearby,verified));
  assert.equal(result.reviewStatus,'REVIEW');
  assert.equal(result.logisticsSelected,'');
  assert.equal(result.logisticsCandidates[0].cycle,'화목토');
  assert.equal(result.logisticsCandidates[0].distanceMeters,31900);
  assert.equal(result.logisticsCandidates.find(route=>route.key==='osan:101').territoryQualified,false);
  assert.equal(selectLogisticsCandidate(result,'osan:101'),result);
  assert.equal(applyLogisticsCharterRate(result,()=>assert.fail('unknown center must not quote')).charterRate,null);

  const sameCounty=store('S10004',2000,{address:'전라북도 무주군 무주읍 무주로 1'});
  const countyFixed=assignment('S10004','201',{Mon:'201',Fri:'201'});
  const ready = reviewLogisticsRow(outside,evidence([...nearby,sameCounty],[...verified,countyFixed]));
  assert.equal(ready.reviewStatus,'OUTSIDE');
  assert.equal(ready.logisticsSelected,'osan:201');
  const conflict=reviewLogisticsRow(outside,evidence([...nearby,store('S10004',2000,
    {address:'전북특별자치도 무주군 무주읍 단천로 1'}),store('S10005',2400,
    {address:'전북특별자치도 무주군 적상면 적상로 1'})],[...verified,countyFixed,
    assignment('S10005','521',{Tue:'521',Thu:'521',Sat:'521'},{baseVehicleGroup:'honam'})]));
  assert.equal(conflict.reviewStatus,'REVIEW');
  assert.equal(conflict.logisticsSelected,'');
  assert.match(conflict.reviewReason,/담당 물류센터가 여러 곳/);
  assert.equal(applyLogisticsCharterRate(conflict,()=>assert.fail('an unknown center cannot price')).charterRate,null);
});

test('official district evidence ranks the same district ahead of the rest of a multi-district city',()=>{
  const outside={...addressed,decision:'X',eligibilityBasis:'NIGHT_DISPATCH_90D_500M_OUTSIDE',
    officialRoad:'경기도 수원시 수성로 1',officialLot:'경기도 수원시 장안구 영화동 1'};
  const stores=[store('S10001',1500,{address:'경기도 수원시 권선구 권선로 1'}),
    store('S10002',3500,{address:'경기도 수원시 장안구 수성로 4'})];
  const assignments=[assignment('S10001','101',{Mon:'101'}),
    assignment('S10002','521',{Tue:'521'},{baseVehicleGroup:'honam'})];
  assert.equal(reviewLogisticsRow(outside,evidence(stores,assignments)).logisticsSelected,'honam:521');
  const conflict={...outside,officialRoad:'경기도 수원시 권선구 권선로 1'};
  assert.equal(reviewLogisticsRow(conflict,evidence(stores,assignments)).reviewStatus,'REVIEW');
});

test('the recorded Boryeong 102 itinerary automatically uses the official three-trip quote',()=>{
  const outside500m={...addressed,decision:'X',reason:'배송동선 맞지않음',
    eligibilityBasis:'NIGHT_DISPATCH_90D_500M_OUTSIDE',
    address:'충청남도 보령시 대해로 409, 3층 302호(남곡동)',resolvedAddress:'충남 보령시 대해로 409',
    nearestStoreCode:'S194327'};
  // The prior staff export supplies the 12/4 dispatch and measured distance.
  // This fixture uses representative coordinates and an address in the same municipality.
  const proof=store('S194327',3447,{address:'충남 보령시 대해로 1'});
  const closer=store('S10001',900,{address:'충남 홍성군 홍성읍 홍성로 1'});
  const result=reviewLogisticsRow(outside500m,evidence([proof,closer],[
    assignment('S194327','102',{Tue:'102',Thu:'102',Sat:'102'}),
    assignment('S10001','119',{Mon:'119',Wed:'119',Fri:'119'})
  ]));
  assert.equal(result.decision,'X');
  assert.equal(result.logisticsOutside,false);
  assert.equal(result.reviewStatus,'READY');
  assert.equal(result.reviewReason,'');
  assert.equal(result.logisticsSelected,'osan:102');
  const unavailable=applyLogisticsCharterRate(result,null);
  assert.equal(unavailable.logisticsEstimateAmount,null);
  assert.equal(unavailable.logisticsCharterRateUnconfirmed,true);
  const supportingRoute=result.logisticsCandidates[0];
  assert.deepEqual([supportingRoute.nearestStoreCode,supportingRoute.distanceMeters,supportingRoute.frequency,supportingRoute.cycle],
    ['S194327',3447,'주 3회','화목토']);
  const estimate=()=>({version,verifiedAt:'2026-12-05T02:39:33+09:00',amount:250000});
  const prepared=applyLogisticsCharterRate(result,estimate);
  assert.equal(prepared.logisticsEstimateNormal,true);
  assert.equal(prepared.logisticsEstimateAmount,250000);
  assert.equal(selectLogisticsCandidate(result,'osan:119').reviewStatus,'REVIEW');
});

test('an address supported only by a different municipality remains unconfirmed without claiming delivery exclusion',()=>{
  const areaResult={...addressed,decision:'X',reason:'배송동선 맞지않음',
    eligibilityBasis:'NIGHT_DISPATCH_90D_500M_OUTSIDE'};
  const reference=store('S10001',800,{address:'경기도 용인시 수지구 수지로 1'});
  const result=reviewLogisticsRow(areaResult,evidence([reference],[assignment('S10001','101',{Mon:'101'})]));
  assert.equal(result.reviewStatus,'REVIEW');
  assert.equal(result.logisticsOutside,false);
  assert.equal(result.logisticsSelected,'');
  assert.equal(result.logisticsCandidates[0].territoryQualified,false);
  assert.equal(result.reviewReason,'동일 시·군·구의 운영 호차 확인 필요');
  assert.equal(applyLogisticsCharterRate(result,()=>assert.fail('unconfirmed coverage must not quote')).logisticsEstimateAmount,null);
});

test('a nearby store across a district boundary can corroborate a route in the same municipality',()=>{
  const positive={...addressed,decision:'X',eligibilityBasis:'NIGHT_DISPATCH_90D_500M_OUTSIDE',
    nearbyRegistered:[{customerCode:'S10001'}]};
  const nearby=store('S10001',200,{address:'경기도 수원시 팔달구 덕영대로 1'});
  const result=reviewLogisticsRow(positive,evidence([nearby],[assignment('S10001','101',{Mon:'101',Wed:'101'})]));
  assert.equal(result.reviewStatus,'READY');
  assert.equal(result.logisticsSelected,'osan:101');
  assert.equal(result.logisticsCandidates[0].cycle,'월수');
});

test('a different municipality is still unconfirmed even if a prior lookup supplied a positive 500 metre result',()=>{
  const positive={...addressed,eligibilityBasis:'NIGHT_DISPATCH_90D_500M',
    nearbyRegistered:[{customerCode:'S10001'}]};
  const close=store('S10001',20,{address:'경기도 용인시 수지구 수지로 1'});
  const result=reviewLogisticsRow(positive,evidence([close],[assignment('S10001','101',{Mon:'101',Wed:'101'})]));
  assert.equal(result.reviewStatus,'REVIEW');
  assert.equal(result.logisticsSelected,'');
  assert.equal(result.logisticsOutside,false);
  assert.equal(result.logisticsCandidates[0].distanceMeters,20);
});

test('verified rates apply automatically to three trips or a documented operating exclusion',()=>{
  const normal = reviewLogisticsRow({...addressed,resolvedAddress:'정규화 주소',officialRoad:'공식 도로명 주소',officialLot:'공식 지번주소'},evidence([store('S10001',90)],[
    assignment('S10001','101',{Mon:'101',Wed:'101',Fri:'101'})
  ]));
  const calls = [];
  const verifiedAt='2026-12-05T01:10:00+09:00';
  const rate={amount:162000,stale:false,version,verifiedAt};
  const estimator = (address, center, official) => {
    calls.push([address, center, official]);
    return rate;
  };
  assert.equal(applyLogisticsCharterRate(normal,estimator).logisticsEstimateAmount,162000);
  assert.equal(applyLogisticsCharterRate({...normal,reviewStatus:'OUTSIDE'},estimator).logisticsEstimateAmount,null);
  const outside = reviewLogisticsRow({...excludedRoute,officialRoad:'공식 도로명 주소',officialLot:'공식 지번주소',
    resolvedAddress:'정규화 주소'},evidence([store('S10001',90)],[assignment('S10001','101',{Tue:'101'})]));
  assert.equal(outside.reviewStatus,'OUTSIDE');
  assert.equal(outside.logisticsCandidates[0].cycle,'화');
  assert.equal(applyLogisticsCharterRate(outside,estimator).logisticsEstimateAmount,162000);
  assert.deepEqual(calls, Array(2).fill(['정규화 주소','osan',{officialRoad:'공식 도로명 주소',officialLot:'공식 지번주소'}]));
  const lastVerified=applyLogisticsCharterRate(normal,()=>({...rate,stale:true}));
  assert.equal(lastVerified.logisticsEstimateAmount,162000);
  assert.equal(lastVerified.charterRate.stale,true);
  assert.equal(lastVerified.charterRate.verifiedAt,verifiedAt);
  for(const invalid of [{amount:'162000'},{amount:0},{version:''},{verifiedAt:'미확인'}]){
    assert.equal(applyLogisticsCharterRate(normal,()=>({...rate,...invalid})).logisticsEstimateAmount,null);
  }
  assert.equal(applyLogisticsCharterRate({...normal,reviewStatus:'REVIEW'},estimator).logisticsEstimateAmount,null);
  assert.equal(calls.length,2);
});

test('other verified weekly frequencies bypass the estimator and leave the automatic quote blank',()=>{
  for (const count of [1,2,4,5,6,7]) {
    const weekdays=Object.fromEntries(Object.keys(noAssignment).slice(0,count).map(day=>[day,'401']));
    const result=reviewLogisticsRow(addressed,evidence([store('S10001',200)],[
      assignment('S10001','401',weekdays,{baseVehicleGroup:'yeongnam'})
    ]));
    assert.equal(result.logisticsCandidates[0].count,count);
    assert.equal(result.reviewStatus,'READY');
    assert.equal(applyLogisticsCharterRate(result,()=>assert.fail('approved frequency required')).logisticsEstimateAmount,null);
  }
});

test('a verified three-trip record requests its own center price and leaves a missing official quote blank',()=>{
  for (const center of ['yeongnam','honam']) {
    const result=reviewLogisticsRow(addressed,evidence([store('S10001',200)],[
      assignment('S10001','401',{Mon:'401',Wed:'401',Fri:'401'},{baseVehicleGroup:center})
    ]));
    const priced=applyLogisticsCharterRate(result,(_address,requestedCenter)=>{
      assert.equal(requestedCenter,center);
      return {version,verifiedAt:'2026-12-05T01:10:00+09:00',amount:null,reason:'단가 확인 필요'};
    });
    assert.equal(priced.logisticsEstimateAmount,null);
    assert.equal(priced.charterRate.reason,'단가 확인 필요');
  }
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
    assert.equal(applyLogisticsCharterRate(result,()=>assert.fail('Jeju has no automatic rate')).logisticsEstimateAmount,null);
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
  assert.equal(applyLogisticsCharterRate(exact,estimator).logisticsEstimateAmount,150000);
  const wrong=reviewLogisticsRow({...row,originalAddress:'B4686'},all);
  assert.equal(wrong.logisticsExactRegisteredAddress,'');
  assert.equal(applyLogisticsCharterRate(wrong,()=>assert.fail('another store must not supply the quote')).logisticsEstimateAmount,null);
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
  assert.equal(route.frequency,'주 6회');
  assert.equal(route.cycle,'월~토');
  assert.deepEqual(route.routeWeekdays,['월','화','수','목','금']);
  assert.deepEqual(route.weekdayRoutes,[...route.routeWeekdays.map(day=>({day,vehicle:'124'})),{day:'토',vehicle:'125'}]);
  assert.deepEqual([route.lat,route.lng,route.distanceMeters],[null,null,null]);
  assert.equal(applyLogisticsCharterRate(result,()=>assert.fail('verified six-trip store must not quote')).logisticsEstimateAmount,null);

  const located=store(matched.customerCode,0,{address,customerName:matched.customerName});
  const checked=reviewLogisticsRow({...addressed,address,customerCode:matched.customerCode,logisticsExactStore:matched},
    evidence([located],[assignment(matched.customerCode,'124',weekdays)]));
  assert.equal(checked.reviewStatus,'READY');
  assert.equal(checked.logisticsCandidates[0].frequency,'주 6회');
  assert.deepEqual([checked.logisticsCandidates[0].lat,checked.logisticsCandidates[0].lng,
    checked.logisticsCandidates[0].distanceMeters],[located.lat,located.lng,0]);
});

test('an ordinary nearby recommendation keeps the selected route schedule separate from another Saturday route',()=>{
  const weekdays={Mon:'124',Tue:'124',Wed:'124',Thu:'124',Fri:'124',Sat:'125'};
  const result=reviewLogisticsRow(addressed,evidence([store('S10001',500)],
    [assignment('S10001','124',weekdays)]));
  assert.equal(result.reviewStatus,'READY');
  assert.equal(result.logisticsSelected,'osan:124');
  assert.equal(result.logisticsCandidates[0].exactAddressMatch,undefined);
  assert.equal(result.logisticsCandidates[0].frequency,'주 5회');
  assert.equal(result.logisticsCandidates[0].cycle,'월~금');
  assert.equal(selectLogisticsCandidate(result,'osan:125').logisticsSelected,'osan:125');
});

test('conflicting matched addresses keep nearby schedules as references without a selection or price',()=>{
  const address=addressed.address;
  const match={customerCode:'S10001',customerName:'등록 매장',address,center:'osan'};
  const input={...addressed,logisticsExactStore:match,logisticsExactStoreConflict:true};
  const result=reviewLogisticsRow(input,evidence([store('S10001',50)],
    [assignment('S10001','124',{Mon:'124',Wed:'124',Fri:'124'})]));
  assert.equal(result.reviewStatus,'REVIEW');
  assert.equal(result.logisticsSelected,'');
  assert.match(result.reviewReason,/등록 매장 또는 주소 변경/);
  assert.equal(result.logisticsCandidates[0].vehicle,'124');
  assert.equal(selectLogisticsCandidate(result,'osan:124').logisticsSelected,'');
  assert.equal(applyLogisticsCharterRate(result,()=>assert.fail('address conflict cannot use a rate')).logisticsEstimateAmount,null);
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
  assert.equal(partial.logisticsCandidates[0].count,null);
  assert.deepEqual(partial.logisticsCandidates[0].routeWeekdays,['월','화','수','목','금']);
  assert.match(partial.reviewReason,/일부 요일 배정 미확인/);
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
    assert.equal(result.reviewStatus,'READY');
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
