import test,{afterEach} from 'node:test';

// A discarded map frame must not keep the test worker alive after the case ends.
const clocks=new Set();
function frameTimer(fn,ms,...args){
  const id=setTimeout(()=>{clocks.delete(id);fn(...args);},ms);
  clocks.add(id);return id;
}
afterEach(()=>{for(const id of clocks)clearTimeout(id);clocks.clear();});
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {gunzipSync} from 'node:zlib';
import '../public/opsmap/map-period-ui.js';
import '../public/opsmap/phase2b-ui-helpers.js';
import '../public/opsmap/manual-waypoints.js';
import '../public/opsmap/new-area-requests.js';
import * as recentOperations from '../public/opsmap/recent-operations.mjs';
import * as fixedWeekdays from '../public/opsmap/fixed-delivery-weekdays.mjs';
import * as logisticsReview from '../public/opsmap/logistics-review.mjs';
import {batchDomNode,batchDomTemplate} from './fixtures/new-area-dom.mjs';

const source = fs.readFileSync(new URL('../public/opsmap/map-phase2b-runtime.js',import.meta.url),'utf8');
const exposure = `
  window.test={state,areaBatchCells,areaActivity,confirmDecisionStoreLocations,setNearbyRead:fn=>fetchJson=fn,judgeNewAreaPoint,judgeNewAreaRow,runNewArea,clearNewAreaBatch,exportNewArea,rankSearchRows,newAreaEvidence,nightOperatingRows,recentOperationsNotice,filteredPeriodStores,changePeriod,logisticsExport,logisticsExactMatch,
    logisticsRow(row){newAreaWorkflow='logistics';const list=$('#newAreaBatchResults');appendBatchResult(list,row,0);return list.children[0].html;},
    operating(report){recentOperationsReport=report;recentOperationsState=report?'ready':'error';},
    setup(rows=[],meta={},snapshot=rows){state.rangeStart='2026-09-01';state.rangeEnd='2026-11-02';dateReady=false;
      periodRows=rows;periodMeta={startDate:state.rangeStart,endDate:state.rangeEnd,complete:false,...meta};
      latestSnapshotRows=snapshot;allStores=rows;storesByCode.clear();coordinateByCode.clear();
      for(const row of [...snapshot,...rows]){storesByCode.set(row.customerCode,row);coordinateByCode.set(row.customerCode,row);}
      baseVehicles.clear();baseVehicleMeta=null;},
    assign(rows,meta={checkedAt:'2026-09-24T04:37:59.102Z',stale:true}){baseVehicles=new Map(rows.map(row=>[row.customerCode,row]));baseVehicleMeta=meta;},
    holdOperations(task){recentOperationsFlight={promise:task.then(report=>{window.test.operating(report);recentOperationsFlight=null;})};},
    startLogistics(engine){newAreaWorkflow='logistics';logisticsEngine=engine;document.body.dataset.mapStaffState='authenticated';},
    waitForAssignment(result){baseVehicleRequest=result.then(rows=>{window.test.assign(rows);baseVehicleRequest=null;});return baseVehicleRequest;},
    ready(){dateReady=true;},generation(value){snapshotMeta={source:'STAGE_VERIFIED_REGISTRY',sourceGeneration:value};},manual:point=>manualDraft.add(point),
    publishNationwide(rows,version){customerRegistrySource='STAGE_FRESHON_NATIONAL_REGISTRY';window.registryVersion=version;
      generalRegistryRows=new Map(rows.map(row=>[row.customerCode,row]));},
    confirmFullNationwide(version,generation,codes){newAreaFullRegistry={version,generation,codes:new Set(codes)};},
    setJudge:fn=>judgeNewAreaRow=fn, cancelNewAreaWork, newAreaOutputSelection, coordinateChanged(){areaCoordinateRevision++;}, setCharterLoader:fn=>loadLogisticsCharterEstimator=fn, confirmLogisticsStoreLocations,preferVerifiedDecisionBuilding,
    locality(value){newAreaLocality=value;},
    setLogisticsLocationLookup:fn=>stageBatchAddressEvidence=fn};
})();`;
export const newAreaTestRuntime = source.slice(0,source.indexOf('\n  initVehicles();')) + exposure;
const near = {customerCode:'S990001',customerName:'합성 인근 배송처',address:'경기도 화성시 합성로 1',lat:37.2,lng:127,vehicle:'101',deliveryPattern:'월수금',lastDeliveryDate:'2026-11-02'};
const assigned={customerCode:near.customerCode,baseVehicle:'101',baseVehicleGroup:'osan',
  baseVehicleState:'VERIFIED_MASTER',baseVehicleSource:'FIXED_DISPATCH_PRIMARY'};
const completed={...near,history:[
  {kind:'COMPLETED',vehicle:'101',center:'osan',deliveryDate:'2026-11-02',address:near.address},
  {kind:'ASSIGNED',vehicle:'122',center:'osan',deliveryDate:'2026-10-31',address:near.address},
  {kind:'COMPLETED',vehicle:'202',center:'osan',deliveryDate:'2026-10-31',address:'경기도 화성시 다른로 1'}
]};
function fixture({location,fetch,nightDispatch=false} = {}) {
  const nodes=new Map();
  const node=id=>{if(!nodes.has(id))nodes.set(id,batchDomNode());return nodes.get(id);};
  let calls=0;
  const window={addEventListener(){},VEHICLE_AREA_DATA:{vehicles:[]},ManualWaypoints:globalThis.ManualWaypoints,KAKAO_MAP_CONFIG:{allowExternalAddressLookup:false},kakaoGeocoder:{addressSearch(){calls++;throw Error('EXTERNAL_LOOKUP_FORBIDDEN');}}};
  window.MapCustomerRegistry={create:()=>({currentVersion:()=>window.registryVersion,isRetired:()=>false})};
  window.MapFixedDeliveryWeekdays=fixedWeekdays;
  if(nightDispatch)window.MapRecentOperations=recentOperations;
  window.location=location;
  const ctx=vm.createContext({window,location,fetch,document:{querySelector:node,querySelectorAll:()=>[],addEventListener(){},createElement:batchDomTemplate,body:{dataset:{}},documentElement:{dataset:{opsmapArchive:'primary'}}},MapPeriodUi:globalThis.MapPeriodUi,Phase2bUi:globalThis.Phase2bUi,NewAreaRequests:globalThis.NewAreaRequests,Map,Set,URL,URLSearchParams,AbortController,AbortSignal,btoa,Date,Intl,Number,performance,TextEncoder,setTimeout:frameTimer,clearTimeout,setInterval:(...args)=>setInterval(...args).unref(),clearInterval,innerWidth:1440});
  vm.runInContext(newAreaTestRuntime,ctx);
  return {...window.test,node,externalCalls:()=>calls,window};
}
test('logistics renders and exports the eight result cells and four paste columns',()=>{
  const f=fixture(); f.startLogistics(logisticsReview);
  const route={key:'osan:101',centerLabel:'오산센터',vehicle:'101',frequency:'주 3회',cycle:'월수금',weekdays:['월','수','금']};
  const row={address:'경기도 화성시 합성로 2',logisticsCandidates:[route],logisticsSelected:route.key,
    reviewStatus:'REVIEW',logisticsBand:'WITHIN_5KM',logisticsCenter:'osan',logisticsWeek:{complete:true,frequency:'주 3회',cycle:'월수금'},
    nearestStore:'상세에만 표시',nearestDistanceMeters:1420,logisticsCharterUnitRate:250000};
  const cells=logisticsReview.logisticsResultCells(row);
  assert.deepEqual(cells,[row.address,'오산센터','주 3회','월수금','인근호차','101',250000,'']);
  const html=f.logisticsRow(row);
  assert.equal((html.match(/<td>/g)||[]).length,8);
  assert.match(html,/<details class="areaLogisticsDetails"><summary>경기도 화성시 합성로 2<\/summary>/);
  assert.match(html,/상세에만 표시.*\n.*직선거리 1,420m/u);
  assert.match(html,/<\/details><\/td><td>오산센터<\/td><td>주 3회<\/td><td>월수금<\/td><td>인근호차<\/td><td>101<\/td><td>250,000<\/td>/u);
  const excluded={...row,logisticsBand:'EXCLUDED',logisticsOutside:true,logisticsCharterUnitRate:null};
  const jeju={...row,address:'제주특별자치도 제주시 법원로 1',logisticsJejuExcluded:true,reviewStatus:'UNDELIVERABLE'};
  const blank={address:'',blankInput:true};
  const input=[row,blank,row,excluded,jeju];
  assert.equal(logisticsReview.logisticsClipboardText(input).split('\r\n')[1],'\t\t\t');
  const detail=f.logisticsExport(input).detailRows;
  for(const [index,r] of input.entries()){
    assert.equal(detail[index].length,19);
    assert.deepEqual([1,3,4,5,6,9].map(col=>detail[index][col]),[0,1,5,2,3,4].map(i=>logisticsReview.logisticsResultCells(r)[i]));
  }
  assert.match(detail[3][9],/배송동선 외/);
  assert.deepEqual([detail[4][4],detail[4][9],detail[4][14]],['','배송불가','제주도 배송 제외']);
});

test('decision address variants retain the input and permit independent checks only for eligible stored outcomes',()=>{
  const {decisionAddressQueries,parseAreaInput,canSupplementDecisionAddress}=globalThis.NewAreaRequests;
  const address='세종틀별자치시 한누리대로 2165, A도 207호 (보람동)';
  const staged=parseAreaInput(address)[0];
  assert.equal(staged.originalAddress,address);
  assert.deepEqual(decisionAddressQueries(address),['세종특별자치시 한누리대로 2165']);
  assert.deepEqual(decisionAddressQueries('서울시 성북구 한천로 713, 제상가516동 105,106호'),['서울시 성북구 한천로 713']);
  assert.equal(canSupplementDecisionAddress({status:'OFFICIAL_ADDRESS_REVIEW_REQUIRED',officialLot:'서울 성북구 장위동 7'}),true);
  assert.equal(canSupplementDecisionAddress({status:'STORED_COORDINATE_UNVERIFIED',externalEligible:true}),true);
  for(const status of ['ADDRESS_AMBIGUOUS','LOOKUP_BLOCKED','CUSTOMER_CODE_NOT_FOUND']){
    assert.equal(canSupplementDecisionAddress({status,officialLot:'서울 성북구 장위동 7'}),false);
  }
});

test('public building points for a requested address require an exact postal identity',()=>{
  const address='경기도 수원시 영통구 합성로 124';
  const key='경기도수원시영통구합성로124';
  const base={schema:'opsmap-area-locality-v1',counties:{},legal:{},postcodes:{},
    points:{[key]:[37.25,127.02]}};
  assert.equal(MapPeriodUi.prepareAreaLocalityEvidence(base).verifiedQueryBuilding(address),null);
  const evidence=MapPeriodUi.prepareAreaLocalityEvidence({...base,addressPostcodes:{[key]:'16499'}});
  const point=evidence.verifiedQueryBuilding(address);
  assert.equal(point.lat,37.25);
  assert.equal(point.coordinateSource,'OFFICIAL_PUBLIC_BUILDING');
  assert.equal(evidence.verifiedQueryBuilding(address.replace('124','125')),null);
});

test('logistics reuses terminal coordinate checks for the same evidence and separates lookup and address failures',async()=>{
  const f=fixture();
  const hash='a'.repeat(64);
  const stores=[
    {customerCode:'S10001',address:'경기도 화성시 합성로 1',canResolve:true},
    {customerCode:'S10002',address:'경기도 화성시 합성로 2',canResolve:true},
    {customerCode:'S10003',address:'경기도 화성시 합성로 3 (상가',canResolve:true}
  ];
  const newEvidence=()=>({unlocatedStores:new Map(stores.map(store=>[store.customerCode,{registered:{
    ...store,coordinateStatus:'MISSING',customerRegistryStatus:'ACTIVE',currentAddressHash:hash,customerRegistryAddressHash:hash
  }}]))});
  const calls=[];
  f.setLogisticsLocationLookup(async rows=>{
    calls.push(Array.from(rows,row=>row.customerCode));
    return rows.map(store=>store.customerCode==='S10001'?{status:'OFFICIAL_ADDRESS_AMBIGUOUS'}:{error:'REQUEST_TIMEOUT'});
  });
  const controller=new AbortController(),evidence=newEvidence();
  const judged=[{logisticsUnlocatedStores:stores},{logisticsUnlocatedStores:stores.slice(0,1)}];
  const run=(input,request)=>f.confirmLogisticsStoreLocations(judged,input,controller.signal,request,()=>true);
  await run(evidence,1);
  assert.deepEqual(Array.from(judged[0].logisticsUnlocatedStores,store=>store.recheck),[
    '공식 주소의 위치 후보가 여러 곳','공식 주소 조회 결과 미확인','등록 주소 형식 확인 필요'
  ]);
  assert.equal(judged[1].logisticsUnlocatedStores[0].recheck,'공식 주소의 위치 후보가 여러 곳');
  await run(evidence,2);
  await run(newEvidence(),3);
  assert.deepEqual(calls,[['S10001','S10002'],['S10002'],['S10001','S10002']]);
});

test('logistics finds an exact operating address without a verified pin, but holds shared or changed addresses',()=>{
  const f=fixture({location:{origin:'https://freshon-admin-1.onrender.com'},nightDispatch:true});
  const store={customerCode:'S271884',customerName:'등록 매장',address:'대전 서구 사마7길 5 (도마동)',
    coordinateStatus:'MISSING',raw:{nationalRegistry:true,centerGroup:'osan'},staffRegistrationOnly:true};
  const operating={latest:new Map([[store.customerCode,'2026-12-03']])};
  f.setup([store]);f.generation('a'.repeat(64));f.publishNationwide([store],'a'.repeat(64));f.operating(operating);
  const query={address:'대전광역시 서구 사마7길 5'};
  assert.equal(f.logisticsExactMatch(query).customerCode,store.customerCode);
  assert.equal(f.logisticsExactMatch({...query,address:query.address+' 305호'}),null);
  assert.equal(f.logisticsExactMatch(query,{lookupState:'USER_SELECTED_LOCATION'}),null);
  assert.equal(f.logisticsExactMatch({address:store.customerCode}).customerCode,store.customerCode);
  assert.equal(f.logisticsExactMatch({address:'대전 동구 사마7길 5'}),null);
  const sameBuilding={...store,customerCode:'S271885'};
  f.publishNationwide([store,sameBuilding],'b'.repeat(64));
  assert.equal(f.logisticsExactMatch(query).conflict,true);
  f.publishNationwide([{...store,addressChanged:true}],'c'.repeat(64));
  assert.equal(f.logisticsExactMatch(query).conflict,true);
});

test('first logistics lookup waits for the active dispatch roster before joining an exact address',async()=>{
  const f=fixture({location:{origin:'https://freshon-admin-1.onrender.com'},nightDispatch:true,fetch:async()=>{throw Error('UNEXPECTED_FETCH');}});
  const version='d'.repeat(64);
  const store={customerCode:'S271884',customerName:'등록 매장',address:'대전 서구 사마7길 5 (도마동)',
    coordinateStatus:'MISSING',raw:{nationalRegistry:true,centerGroup:'osan'},staffRegistrationOnly:true};
  f.setup([store]);f.generation('a'.repeat(64));f.publishNationwide([store],'a'.repeat(64));
  f.assign([{customerCode:store.customerCode,baseVehicle:'124',baseVehicleGroup:'osan',baseVehicleState:'VERIFIED_MASTER',
    baseVehicleSource:'FIXED_DISPATCH_PRIMARY',baseVehicleVersion:version,weekdays:{Mon:'124',Tue:'124',Wed:'124',Thu:'124',Fri:'124',Sat:'124'}}],
    {version,stale:false});
  f.startLogistics(logisticsReview);
  let receive;
  f.holdOperations(new Promise(resolve=>{receive=resolve;}));
  f.node('#newAreaBatchInput').value=store.address;
  const processing=f.runNewArea('#newAreaBatchInput','#newAreaBatchStatus','#newAreaBatchResults');
  assert.equal(f.state.newAreaResults.length,0);
  receive({latest:new Map([[store.customerCode,'2026-12-03']]),complete:true,version:'c'.repeat(64),startDate:'2026-09-05',endDate:'2026-12-03'});
  await processing;
  const [result]=f.state.newAreaResults;
  assert.equal(result.logisticsSelected,'osan:124');
  assert.deepEqual([1,5,2,3].map(i=>logisticsReview.logisticsResultCells(result)[i]),['오산센터','124','주 6회','월~토']);
  assert.equal(f.externalCalls(),0);
});

test('500 m includes an undelivered fixed registration and preserves legacy exclusions',()=>{
  const f=fixture();f.setup([],{},[{...near,lastDeliveryDate:''}]);f.generation('a'.repeat(64));
  const at=meters=>({lat:near.lat+meters/6371000*180/Math.PI,lng:near.lng});
  const request={address:'경기도 화성시 합성로 2'};
  const qualifies=f.judgeNewAreaPoint(request,at(500));
  assert.equal(qualifies.decision,'O');assert.equal(qualifies.eligibilityBasis,'FIXED_REGISTRY_500M');
  assert.equal(qualifies.nearestDistanceMeters,500);assert.equal(qualifies.nearestStoreCode,near.customerCode);
  assert.equal(qualifies.nearestDispatchLabel,'미확인');assert.equal(Object.hasOwn(qualifies,'dispatchVehicles'),false);
  assert.match(qualifies.evidence,/실제 수락·배송일 별도 확인/);
  const outside=f.judgeNewAreaPoint(request,at(500.0000005));
  assert.equal(outside.nearestDistanceMeters,500);
  assert.ok(outside.nearestDistance>0.5);
  assert.equal(outside.decision,'X','the unrounded distance is outside the limit');
  assert.equal(outside.reason,'배송동선 맞지않음');
  for(const [row,reason] of [
    [{address:'경기도 화성시 합성아파트',customer:'101동 102호'},'아파트'],
    [{...request,customer:'동선외'},'배송동선 맞지않음'],
    [{address:'제주특별자치도 합성로 2'},'제주도']
  ]){
    assert.equal(f.judgeNewAreaPoint(row,at(383)).decision,'X');
    assert.equal(f.judgeNewAreaPoint(row,at(775)).reason,reason);
    assert.equal(f.judgeNewAreaPoint(row,null).reason,reason);
  }
  assert.equal(f.judgeNewAreaPoint(request,{...at(218),coordinateSource:'MAP_CLICK_TEMPORARY'}).decision,'검토');
  assert.equal(f.judgeNewAreaPoint({address:'S990001'},{...at(218),address:'제주특별자치도 합성로 2'}).reason,'제주도');
  assert.equal(f.judgeNewAreaPoint({...request,customer:'합성상가 101동 102호'},at(218)).decision,'O');
  const facility={...request,customer:'지하 하역장'};
  assert.match(f.judgeNewAreaPoint(facility,at(218)).evidence,/차량 진입 별도 확인/);
  const outsideFacility=f.judgeNewAreaPoint(facility,at(775));
  assert.equal(outsideFacility.decision,'X');
  assert.equal(outsideFacility.reason,'배송동선 맞지않음');
});
test('production fixes the map and area checks to verified dispatch customers',async()=>{
  const f=fixture({location:{origin:'https://freshon-admin-1.onrender.com'},nightDispatch:true});
  const registry=[
    {...near,raw:{nationalRegistry:true,centerGroup:'osan'},coordinateSource:'STAGE_REGISTERED_OFFICIAL',coordinateStatus:'CONFIRMED',originalAddressHash:'b'.repeat(64),coordinateEvidence:'STAGE_REGISTRY_POINT',staffRegistrationOnly:true},
    {...near,customerCode:'S990002',lat:37.22,raw:{nationalRegistry:true,centerGroup:'honam'},coordinateSource:'STAGE_REGISTERED_OFFICIAL',coordinateStatus:'CONFIRMED',originalAddressHash:'b'.repeat(64),coordinateEvidence:'STAGE_REGISTRY_POINT',staffRegistrationOnly:true},
    {...near,customerCode:'S990003',customerRegistryStatus:'DELETED'}
  ];
  f.setup(registry,{},registry);f.generation('a'.repeat(64));f.publishNationwide(registry,'b'.repeat(64));f.ready();
  const report={...recentOperations.readNightDispatchOperations({ok:true,version:'c'.repeat(64),
    startDate:'2026-08-05',endDate:'2026-11-02',expectedEndDate:'2026-11-02',complete:true,verifiedScopes:270,
    rows:[['S990002','2026-11-02']],centers:{osan:0,yeongnam:0,honam:1}})};
  const input={address:'경기도 화성시 합성로 2'};
  f.operating(report);
  assert.deepEqual(Array.from(f.filteredPeriodStores(),row=>row.customerCode),['S990002']);
  assert.equal(f.recentOperationsNotice(),'배차 기준 기간 2026.08.05 ~ 2026.11.02');
  assert.equal(f.judgeNewAreaPoint(input,registry[1]).eligibilityBasis,'NIGHT_DISPATCH_90D_500M');
  const outside=f.judgeNewAreaPoint(input,registry[0]);
  assert.equal(outside.decision,'X');
  assert.equal(outside.nearestStoreCode,'S990002','order-only closer customer is excluded');
  await f.changePeriod('2026-11-01','2026-11-02');
  assert.equal(f.state.rangeStart,'2026-09-01');
  assert.deepEqual(Array.from(f.filteredPeriodStores(),row=>row.customerCode),['S990002']);
  f.operating({...report,staleWindow:true});
  assert.equal(f.recentOperationsNotice(),'배차 기준 기간 2026.08.05 ~ 2026.11.02 · 최신 야간 확정배차 확인 필요');
  assert.equal(f.judgeNewAreaPoint(input,registry[0]).decision,'검토');
  assert.equal(f.nightOperatingRows(registry).length,1);
  assert.equal(f.judgeNewAreaPoint({address:'제주특별자치도 합성로 2'},registry[0]).decision,'X');
  f.operating(null);
  assert.equal(f.filteredPeriodStores().length,0);
  assert.equal(f.judgeNewAreaPoint(input,registry[0]).decision,'검토');
});

test('새 주소·단지 대표점은 단독 배송 판정 근거에서 제외하고 기존 주소·지번 판정은 보존한다',()=>{
  const f=fixture(), request={address:near.address},point={lat:near.lat,lng:near.lng};
  for(const coordinateAccuracy of ['CAMPUS','ADDRESS_APPROXIMATE','ADDRESS','PARCEL']){
    const store={...near,coordinateSource:'STAGE_REGISTERED_OFFICIAL',coordinateAccuracy};
    f.setup([],{},[store]);
    const usable=['ADDRESS','PARCEL'].includes(coordinateAccuracy);
    assert.equal(f.judgeNewAreaPoint(request,point).decision==='O',usable);
    assert.equal(f.judgeNewAreaPoint(request,store).decision==='O',usable);
    assert.equal(f.judgeNewAreaPoint(request,store).lookupStatus,usable?'SUCCESS':'DEFERRED');
  }
});

test('temporary, invalid, deleted and delivery-only coordinates cannot provide 500 m eligibility',()=>{
  const f=fixture();
  f.setup([],{},[{...near,coordinateSource:'KAKAO_ADDRESS_LIVE'},
    {...near,customerCode:'S990003',customerRegistryStatus:'DELETED'},
    {...near,customerCode:'S990004',deliveryOnly:true},
    {...near,customerCode:'S990005',coordinateStatus:'CONFLICT'},
    {...near,customerCode:'S990006',lat:null},{...near,customerCode:'S990007',lat:0},
    {...near,customerCode:'S990002',lat:37.21,coordinateSource:'ADDRESS_REPRESENTATIVE'}]);
  const row=f.judgeNewAreaPoint({address:near.address},{lat:37.2,lng:127});
  assert.equal(row.nearestStoreCode,'S990002');
  assert.equal(row.decision,'검토');
  assert.equal(row.reason,'등록 매장 좌표 확인 필요');
  assert.equal(f.judgeNewAreaPoint({address:near.address},{lat:NaN,lng:127}).reason,'주소 확인 필요');
});

test('regional evidence rules out remote coordinate gaps but holds gaps near a boundary or without an address',()=>{
  const ui=globalThis.MapPeriodUi;
  const d=ui.areaMissingLocationEnvelope('대구 서구 합성로 1');
  const i=ui.areaMissingLocationEnvelope('인천광역시 연수구 합성로 1');
  assert.ok(d&&i);
  assert.deepEqual(ui.areaMissingLocationEnvelope('41197 대구 동구 건물번호 미확인'),d);
  assert.deepEqual(ui.areaMissingLocationEnvelope('전남광주 광산구 합성로 1'),ui.areaMissingLocationEnvelope('광주 광산구 합성로 1'));
  assert.deepEqual(ui.areaMissingLocationEnvelope('전남광주 순천시 합성로 1'),ui.areaMissingLocationEnvelope('전남 순천시 합성로 1'));
  assert.ok(ui.areaMissingLocationEnvelope('부산광역시 합성대로1길 1'));
  assert.ok(ui.areaMissingLocationEnvelope('세종특별자치시, 합성대로1길 1'));
  assert.equal(ui.areaMissingLocationEnvelope('확인할 수 없는 주소'),null);
  const point={lat:35.86,lng:128.55};
  const coverage={dispatchComplete:true,missingEnvelopes:new Map([[i,19]]),unlocatedRegion:0};
  assert.equal(ui.areaLocationCoverage(point,coverage).complete,true);
  assert.equal(ui.areaLocationCoverage(point,{...coverage,dispatchComplete:false}).complete,false);
  assert.equal(ui.areaLocationCoverage(point,{...coverage,unlocatedRegion:1}).complete,false);
  coverage.missingEnvelopes.set(d,2);
  assert.equal(ui.areaLocationCoverage({lat:35.86,lng:d[0]-0.002},coverage).nearbyUnlocated,2);
  assert.equal(ui.areaLocationCoverage(point,coverage).complete,false);
  const [unlocated,outside]=ui.areaExportRows([
    {decision:'검토',reason:'주소 복수 후보'},
    {decision:'검토',reason:'500m 초과 · 주변 좌표 확인 필요',nearestDistanceMeters:829}
  ]);
  assert.equal(unlocated[3],'주소 후보 확인');assert.match(unlocated[14],/거리 미확인/);
  assert.equal(outside[3],'주변 매장 위치 미확인');assert.match(outside[14],/최근접 직선 829m/);
});

test('a locality in the bounding square corner cannot block a verified 500 m circle',()=>{
  const ui=globalThis.MapPeriodUi, point={lat:35.86,lng:128.55};
  const corner=[128.5548,35.864,128.555,35.8642];
  const acrossBorder=[128.553,35.861,128.559,35.866];
  const coverage={dispatchComplete:true,missingEnvelopes:new Map([[corner,2]]),unlocatedRegion:0};
  assert.equal(ui.areaLocationCoverage(point,coverage).complete,true);
  coverage.missingEnvelopes.set(acrossBorder,1);
  assert.equal(ui.areaLocationCoverage(point,coverage).nearbyUnlocated,1);
});

test('official postal and locality envelopes narrow a current registered address conservatively',()=>{
  const source=globalThis.MapPeriodUi.prepareAreaLocalityEvidence({
    schema:'opsmap-area-locality-v1',
    counties:{대구광역시동구:[12858000,3585000,12880000,3605000]},
    legal:{'대구광역시동구|신암동':[12861000,3588000,12863000,3591000]},
    postcodes:{'41197':[12861600,3588200,12862000,3588600],'12345':[12680000,3745000,12690000,3750000]},
    points:{대구광역시동구아양로7길12:[35.882338,128.617686]}
  });
  const addressHash='a'.repeat(64);
  const row={address:'대구 동구 아양로7길 12 (신암동)',currentAddressHash:addressHash,
    customerRegistryAddressHash:addressHash,customerRegistryStatus:'ACTIVE',coordinateStatus:'MISSING'};
  assert.deepEqual(source.forStore(row),[128.61,35.88,128.63,35.91]);
  assert.deepEqual(source.forStore({...row,postalEvidence:{addressHash,postalCode:'41197'}}),[128.616,35.882,128.62,35.886]);
  assert.equal(source.forStore({...row,postalEvidence:{addressHash,postalCode:'12345'}}),null);
  assert.deepEqual(source.forStore({...row,postalEvidence:{addressHash:'b'.repeat(64),postalCode:'12345'}}),[128.61,35.88,128.63,35.91]);
  assert.deepEqual(source.forStore({...row,address:'대구 동구 아양로7길 12'}),[128.58,35.85,128.8,36.05]);
  assert.deepEqual(source.forStore({...row,address:'대구 동구 주소 상세 미확인'}),[128.58,35.85,128.8,36.05]);
  assert.equal(source.verifiedBuilding(row).lat,35.882338);
  assert.equal(source.verifiedBuilding({...row,customerRegistryAddressHash:'b'.repeat(64)}),null);
  assert.equal(source.verifiedBuilding({...row,coordinateStatus:'CONFIRMED'}),null);
});

test('a town and village narrow a locality only when their official envelopes intersect',()=>{
  const source=globalThis.MapPeriodUi.prepareAreaLocalityEvidence({
    schema:'opsmap-area-locality-v1',counties:{경상남도창녕군:[12830000,3500000,12980000,3690000]},
    legal:{'경상남도창녕군|남지읍':[12840000,3520000,12880000,3550000],
      '경상남도창녕군|남지리':[12840000,3510000,12860000,3530000],
      '경상남도창녕군|다른리':[12850000,3560000,12880000,3570000]},postcodes:{},points:{}
  });
  assert.deepEqual(source.forStore({address:'경남 창녕군 남지읍 남지리 100'}),[128.4,35.2,128.6,35.3]);
  assert.deepEqual(source.forStore({address:'경남 창녕군 남지읍 다른리 100'}),[128.3,35,129.8,36.9]);
});

test('unique official lot evidence requires the active current address hash and a missing coordinate',()=>{
  const hash='a'.repeat(64), address='경남 창녕군 남지읍 남지리 100';
  const source=globalThis.MapPeriodUi.prepareAreaLocalityEvidence({
    schema:'opsmap-area-locality-v1',counties:{경상남도창녕군:[12830000,3500000,12980000,3690000]},
    legal:{},postcodes:{50357:[12840000,3520000,12880000,3550000]},
    addressPostcodes:{'경상남도창녕군남지읍남지리100':'50357'},
    points:{'경상남도창녕군남지읍남지리100':[35.26,128.48]}
  });
  const active={address,currentAddressHash:hash,customerRegistryAddressHash:hash,customerRegistryStatus:'ACTIVE',coordinateStatus:'MISSING'};
  assert.equal(source.verifiedBuilding(active)?.lng,128.48);
  assert.deepEqual(source.forStore(active),[128.4,35.2,128.8,35.5]);
  assert.equal(source.verifiedBuilding({...active,coordinateStatus:'CONFLICT'}),null);
  const changed={...active,customerRegistryAddressHash:'b'.repeat(64)};
  assert.equal(source.verifiedBuilding(changed),null);
  assert.deepEqual(source.forStore(changed),[128.3,35,129.8,36.9]);
});

test('an unlinked dispatch code only stops blocking a local absence with the matching full national registry',()=>{
  const f=fixture({location:{origin:'https://freshon-admin-1.onrender.com'},nightDispatch:true});
  const generation='a'.repeat(64),version='b'.repeat(64),retainedCode='S990088';
  const registry=[{...near,customerRegistryStatus:'ACTIVE',originalAddressHash:generation,currentAddressHash:generation,
    coordinateStatus:'CONFIRMED',coordinateEvidence:'SOURCE',raw:{centerGroup:'osan',nationalRegistry:true}}];
  f.setup(registry,{},registry);f.generation(generation);f.publishNationwide(registry,version);
  const latest=new Map(registry.map(row=>[row.customerCode,'2026-11-02']));
  latest.set(retainedCode,'2026-11-02');
  f.operating({version,latest,complete:true});
  const address={address:'경기도 화성시 합성로 99'},point={lat:near.lat+.011,lng:near.lng};
  assert.equal(f.judgeNewAreaPoint(address,point).locationReviewGaps.unlinkedCustomers,1);
  f.confirmFullNationwide('c'.repeat(64),generation,[near.customerCode]);
  assert.equal(f.judgeNewAreaPoint(address,point).decision,'검토');
  f.confirmFullNationwide(version,'c'.repeat(64),[near.customerCode]);
  assert.equal(f.judgeNewAreaPoint(address,point).decision,'검토');
  f.confirmFullNationwide(version,generation,[near.customerCode,retainedCode]);
  assert.equal(f.judgeNewAreaPoint(address,point).decision,'검토');
  // A full projection of the same registry refreshes the comparison index.
  f.confirmFullNationwide(version,generation,[near.customerCode]);
  const outside=f.judgeNewAreaPoint(address,point);
  assert.equal(outside.decision,'X');
  assert.equal(outside.eligibilityBasis,'NIGHT_DISPATCH_90D_500M_OUTSIDE');
  assert.ok(latest.has(retainedCode));
  assert.equal(f.judgeNewAreaPoint({address:'제주특별자치도 합성로 2'},point).eligibilityBasis,undefined);
});
test('completed visits, archive coverage, and nearby dispatch vehicles cannot decide O/X',()=>{
  const f=fixture(), request={address:'경기도 화성시 합성로 2'};
  const fixed={...near,lastDeliveryDate:'',lat:37.2};
  const point={lat:37.207,lng:127};
  f.generation('a'.repeat(64));
  f.setup([],{},[fixed]);f.state.rangeStart='2026-08-05';
  const before=f.judgeNewAreaPoint(request,point);
  assert.equal(before.decision,'X');
  assert.equal(before.reason,'배송동선 맞지않음');
  const archive={start:f.state.rangeStart,end:f.state.rangeEnd,days:76,unknownDays:14,vehicleStatus:'READY',
    vehicles:[{...near,vehicle:'999',center:'osan',mask:2}],observed:[],fixed:[]};
  f.setup([completed],{complete:true,coverageComplete:true},[fixed]);f.ready();
  f.assign([{...assigned,weekdays:{Mon:'101',Tue:'122'}}]);
  const after=f.judgeNewAreaPoint(request,point,{archive});
  assert.equal(after.decision,before.decision);
  assert.equal(after.reason,before.reason);
  assert.equal(after.evidence,before.evidence);
  assert.equal(after.nearestDistanceMeters,778);
  assert.deepEqual(Array.from(after.nearestDispatch,item=>[item.vehicle,item.weekdays.join('')]),[['101','월'],['122','화']]);
  assert.equal(f.judgeNewAreaPoint(request,{lat:37.201,lng:127},{archive}).decision,'O');
});
test('new area displays the nearby fixed schedule without changing the nearest-store decision',()=>{
  const f=fixture();
  const second={...near,customerCode:'S990002',lat:near.lat+.002};
  const held={...near,customerCode:'S990003',lat:near.lat+.003};
  const far={...near,customerCode:'S990004',lat:near.lat+.006};
  f.setup([],{},[near,second,held,far]);f.generation('a'.repeat(64));
  f.assign([{...assigned,weekdays:{Mon:'101',Sun:'101'}},
    {...assigned,customerCode:second.customerCode,weekdays:{Wed:'122'}},
    {...assigned,customerCode:held.customerCode,baseVehicle:'오산보류',weekdays:{Thu:'122'}},
    {...assigned,customerCode:far.customerCode,weekdays:{Sat:'122'}}]);
  const row=f.judgeNewAreaPoint({address:near.address},near);
  assert.equal(row.decision,'O');
  assert.deepEqual(row.fixedNearbyWeekdays,['월','수']);
  assert.equal(row.fixedNearbyWeekdayState,'PARTIAL');
  const column=MapPeriodUi.areaExportHeadings.indexOf('500m 내 등록 매장 배송요일');
  assert.match(MapPeriodUi.areaExportRows([row])[0][column],/^월 수/);
});
test('a distant assignment and missing delivery history leave the 500 m decisions unchanged',()=>{
  const f=fixture();
  const distant={...near,customerCode:'S990002',lat:37.59};
  const request={address:'경기도 화성시 합성로 2'};
  f.generation('a'.repeat(64));
  const scenarios=[
    [request,{lat:37.201,lng:127}],
    [{...request,customer:'동선외'},{lat:37.201,lng:127}],
    [request,{lat:37.207,lng:127}],
    [request,null]
  ];
  for(const history of [[completed],[]]){
    const snapshot=[near,distant].map(row=>({...row,lastDeliveryDate:history.length?row.lastDeliveryDate:'',history}));
    f.setup(history,{complete:!!history.length},snapshot);
    f.assign([{...assigned,weekdays:{Mon:'101'}},{...assigned,customerCode:distant.customerCode,baseVehicle:'122'}]);
    const rows=scenarios.map(([row,point])=>f.judgeNewAreaPoint(row,point));
    assert.deepEqual(rows.map(row=>row.decision),['O','X','X','검토']);
    assert.deepEqual(rows.map(row=>row.nearestDistanceMeters??null),[111,111,778,null]);
    assert.equal(rows[2].reason,'배송동선 맞지않음');
    assert.equal(rows[0].nearestStoreCode,near.customerCode);
  }
});
test('nearest registered store comes from the fixed registry even when a period row is closer',()=>{
  const f=fixture();
  f.setup([near],{},[{...near,customerCode:'S990002',customerName:'배송 이력 없는 매장',lat:37.2015,lastDeliveryDate:''},
    {...near,customerCode:'S990003',customerName:'배송 전용',lat:37.2016,deliveryOnly:true}]);
  const row=f.judgeNewAreaPoint({address:'경기도 화성시 합성로 2'},{lat:37.2016,lng:127});
  assert.equal(row.nearestStore,'배송 이력 없는 매장');
  assert.equal(row.nearestStoreCode,'S990002');assert.equal(row.nearestDistanceMeters,11);
});
test('national registration is unfiltered and an incomplete coordinate scope cannot prove an out-of-range delivery',()=>{
  const f=fixture({location:{origin:'https://freshon-admin-1.onrender.com'}});
  f.setup([near]);f.generation('a'.repeat(64));
  const hash='b'.repeat(64);
  const registered=(code,lat,center,extra={})=>({...near,customerCode:code,lat,
    currentAddressHash:hash,originalAddressHash:hash,coordinateStatus:'CONFIRMED',coordinateEvidence:'STAGE_REGISTRY_POINT',
    raw:{nationalRegistry:true,centerGroup:center},...extra});
  const osan=registered('S990101',37.2,'osan');
  const yeongnam=registered('S990102',35.2,'yeongnam');
  const honam=registered('S990103',35.1,'honam');
  const unverified=registered('S990104',35.101,'honam',{coordinateStatus:'CONFLICT'});
  const removed=registered('S990105',35.102,'honam',{raw:{deliveryOnly:true}});
  f.publishNationwide([osan,yeongnam,honam,unverified,removed],'first');
  f.state.centerFilter='osan';
  f.state.selectedVehicles=['101'];
  f.assign([{...assigned,customerCode:yeongnam.customerCode,baseVehicle:'307',weekdays:{Mon:'307',Wed:'307'}},
    {...assigned,customerCode:honam.customerCode,baseVehicle:'호남신규',baseVehicleGroup:'honam'}]);
  const points=()=>f.newAreaEvidence().locationRows;
  assert.deepEqual(Array.from(points(),row=>row.customerCode),['S990101','S990102','S990103']);
  const nearYeongnam=f.judgeNewAreaPoint({address:'경남 진주시 합성로 2'},{lat:35.201,lng:127});
  assert.equal(nearYeongnam.decision,'O');
  assert.equal(nearYeongnam.nearestStoreCode,yeongnam.customerCode);
  assert.equal(nearYeongnam.nearestBaseVehicle,'307');
  assert.deepEqual(Array.from(nearYeongnam.nearestDispatch[0].weekdays),['월','수']);
  const outside=f.judgeNewAreaPoint({address:'전남 광양시 합성로 2'},{lat:35.107,lng:127});
  assert.equal(outside.nearestStoreCode,honam.customerCode);
  assert.equal(outside.nearestBaseVehicle,'호남신규');
  assert.equal(outside.nearestDispatch.length,0);
  assert.equal(outside.decision,'검토');
  assert.match(outside.evidence,/500m 밖/);
  assert.equal(f.newAreaEvidence().centers.honam.registered,2);
  assert.equal(f.newAreaEvidence().centers.honam.compared,1);
  f.publishNationwide([osan,yeongnam,honam,registered(unverified.customerCode,35.107,'honam')],'second');
  assert.equal(f.judgeNewAreaPoint({address:'전남 광양시 합성로 2'},{lat:35.107,lng:127}).decision,'O');
});
test('staff weekday formatting expands ranges and keeps the order and unknown values',()=>{
  for(const [input, expected] of [
    ['월·화·수·목·금·토','월 화 수 목 금 토'],
    ['월~금','월 화 수 목 금'], ['월요일 ～ 금요일','월 화 수 목 금'],
    ['월수금','월 수 금'], ['화 목 토','화 목 토'], ['월','월'],
    ['토~월','토 일 월'], ['미확인','미확인'], ['월~','월~'], ['', '']
  ]) assert.equal(MapPeriodUi.formatDeliveryWeekdays(input), expected);
  const observed=['일','수','월'];
  assert.equal(MapPeriodUi.formatDeliveryWeekdays(observed),'일 수 월');
  assert.deepEqual(observed,['일','수','월']);
});
test('verified dispatch days stay with their weekday vehicle and exclude Sunday',()=>{
  const f=fixture();
  f.setup([],{},[near]);
  f.assign([{...assigned,weekdays:{Tue:'122',Sun:'202'}}]);
  const row=f.judgeNewAreaPoint({address:near.address},{lat:near.lat,lng:near.lng});
  assert.equal(row.decision,'O');
  assert.deepEqual(Array.from(row.nearestDispatch,item=>[item.vehicle,MapPeriodUi.areaDispatchDays(item)]),
    [['101','미확인'],['122','화']]);
  const cells=MapPeriodUi.areaExportRows([row])[0];
  assert.equal(cells[6],'101호 · 122호');
  assert.equal(cells[MapPeriodUi.areaExportHeadings.indexOf('최근접 매장 배정 요일')],'101호 미확인 122호 화');
  assert.equal(cells[MapPeriodUi.areaExportHeadings.indexOf('배차표 기준일·확인 상태')],'배차표 기준일 2026-09-24 · 최신 배정 미확인');
  assert.equal(MapPeriodUi.areaExportHeadings.some(heading=>/\b(?:30|40|50)km/.test(heading)),false);
  f.assign([{...assigned,baseVehicleState:'CONFLICT'}]);
  const unknown=f.judgeNewAreaPoint({address:near.address},{lat:near.lat,lng:near.lng});
  assert.equal(unknown.decision,'O');assert.equal(unknown.nearestDispatch.length,0);
  f.assign([{...assigned,baseVehicle:'',baseVehicleState:'UNASSIGNED'}]);
  assert.equal(f.judgeNewAreaPoint({address:near.address},{lat:near.lat,lng:near.lng}).nearestDispatchLabel,'미배정');
});
test('dispatch source day uses Korea time and missing provenance stays unconfirmed',()=>{
  assert.equal(MapPeriodUi.areaDispatchReference({dispatchCheckedAt:'2026-11-10T16:00:00Z',dispatchStale:false}),
    '배차표 기준일 2026-11-11 · 배정 자료 확인');
  assert.equal(MapPeriodUi.areaDispatchReference({}), '배차표 기준일 미확인 · 최신 배정 미확인');
});
test('search rebuilds for a new registration and drops a moved store’s prior address aliases',async()=>{
  const f=fixture();
  const oldAlias='경기도 화성시 합성동 111';
  const old={...near,jibunAddress:oldAlias};
  const moved={...near,address:'경기도 화성시 이동로 6',jibunAddress:oldAlias,lat:null,lng:null,
    addressChanged:true,resolutionStatus:'ADDRESS_CHANGED_REVIEW_REQUIRED'};
  const added={...near,customerCode:'S990002',customerName:'합성 추가 매장',address:'경기도 화성시 추가로 9',lat:37.201};
  f.setup([old]);
  assert.equal(f.rankSearchRows(oldAlias)[0].customerCode,old.customerCode);
  assert.equal(f.rankSearchRows(added.address).length,0);
  f.setup([old],{},[moved,added]); // A period row can still contain the old address and GPS.
  assert.equal(f.rankSearchRows(oldAlias).length,0);
  assert.equal(f.rankSearchRows(old.address).length,0);
  assert.equal(f.rankSearchRows(moved.address)[0].address,moved.address);
  assert.equal(f.rankSearchRows(added.address)[0].customerCode,added.customerCode);
  const row=f.judgeNewAreaPoint({address:'경기도 화성시 문의로 9'},{lat:near.lat,lng:near.lng});
  assert.equal(row.nearestStoreCode,added.customerCode);
  assert.equal(row.nearestDistanceMeters,111);
  assert.equal((await f.judgeNewAreaRow({address:oldAlias})).lookupStatus,'DEFERRED');
});
test('customer code, stored address and existing manual coordinate input require zero lookup calls',async()=>{
  const f=fixture();f.setup([near]);
  assert.equal((await f.judgeNewAreaRow({address:near.customerCode,customer:''})).nearestStoreCode,near.customerCode);
  assert.equal((await f.judgeNewAreaRow({address:near.address,customer:''})).nearestStoreCode,near.customerCode);
  f.manual({label:'대구광역시 동구 합성로 2',lat:35.9,lng:128.65});
  assert.equal((await f.judgeNewAreaRow({address:'대구광역시 동구 합성로 2'})).coordinateSource,'MANUAL_WAYPOINT');
  const unknown=await f.judgeNewAreaRow({address:'서울특별시 영등포구 합성로 2'});assert.equal(unknown.reason,'주소 확인 필요');assert.equal(unknown.lookupError,undefined);
  assert.equal(f.externalCalls(),0);
});
test('confirmed manual pin projection is reused without pin writes',async()=>{
  const f=fixture();f.setup([{...near,lat:null,lng:null}]);f.window.MapManualPins={apply(row){row.lat=near.lat;row.lng=near.lng;row.coordinateStatus='CONFIRMED';row.coordinateSource='MANUAL_PIN';}};
  assert.equal((await f.judgeNewAreaRow({address:near.customerCode})).nearestStoreCode,near.customerCode);assert.equal(f.externalCalls(),0);
});
test('approval blank spacers preserve both clipboard ranges and all 18 evidence columns',async()=>{
  const f=fixture();f.setup([near]);
  const code=near.customerCode;
  f.node('#newAreaBatchInput').value=[code+'\t상세','\t',code+'\t상세','\t상세만','\t\t'].join('\r\n');
  await f.runNewArea('#newAreaBatchInput','#newAreaBatchStatus','#newAreaBatchResults');
  const rows=f.state.newAreaResults,ui=globalThis.MapPeriodUi,date='2026-12-12';
  assert.equal(rows.length,5);
  assert.deepEqual(ui.areaExportRows(rows,date)[1],Array(18).fill(''));
  for(const [kind,empty] of [['matching','\t'],['decision','\t\t\t']]){
    const out=ui.areaTsv(rows,date,kind).split('\r\n');
    assert.equal(out.length,5);assert.equal(out[1],empty);assert.equal(out[0],out[2]);
    if(kind==='decision'){
      assert.match(out[0],/^O\t/);
      assert.match(out[3],/^미확인\t/);
      assert.match(out[4],/^미확인\t/);
    }
  }
});
test('TSV multiline preserves X/Y order and separates invalid addresses and row errors',async()=>{
  const f=fixture();f.setup([near]);f.node('#newAreaBatchInput').value=`${near.customerCode}\t"합성 고객\n상세주소"\n서울특별시 영등포구 합성로 2\t합성 고객2\n잘못된 입력\t오류\t추가열`;
  await f.runNewArea('#newAreaBatchInput','#newAreaBatchStatus','#newAreaBatchResults');
  const rows=f.state.newAreaResults;assert.equal(rows.length,3);assert.equal(rows[0].originalCustomer,'합성 고객\n상세주소');assert.equal(rows[1].reason,'주소 확인 필요');assert.equal(rows[2].reason,'입력 열 확인 필요');
  assert.equal(f.node('#exportNewAreaCsv').disabled,false);assert.doesNotMatch(f.node('#newAreaBatchResults').innerHTML,/30km 내 참고 배차호차/);
  const output=globalThis.MapPeriodUi.areaExportRows(rows,'2026-11-02');assert.equal(output[0][0],near.customerCode);assert.equal(output[0][2],'O');assert.equal(output[0][1],'합성 고객\n상세주소');
  assert.match(output[0][MapPeriodUi.areaExportHeadings.indexOf('판정 근거')],/500m 이내/);
  assert.equal(output[0][MapPeriodUi.areaExportHeadings.indexOf('위치 조회 상태')],'STORED_VERIFIED');
  assert.equal(globalThis.MapPeriodUi.areaTsv(rows,'2026-11-02','decision').split('\r\n').length,3);
  f.setJudge(async row=>{if(row.address==='실패')throw Error('SYNTHETIC_ROW_FAILURE');return {...row,decision:'검토',reason:'주소 확인 필요',nearby:[]};});
  f.node('#newAreaBatchInput').value='실패\t고객1\n경기도 화성시 합성로 2\t고객2';await f.runNewArea('#newAreaBatchInput','#newAreaBatchStatus','#newAreaBatchResults');
  assert.equal(f.state.newAreaResults.length,2);assert.equal(f.state.newAreaResults[0].lookupError,true);assert.equal(f.state.newAreaResults[1].lookupError,undefined);assert.match(f.node('#newAreaBatchStatus').textContent,/실패 1/);
});
test('Stage recovers 57 failed rows in one retry and keeps the already located row',async()=>{
  const origin='https://freshon-admin-stage-preview-template.onrender.com', requests=[];
  const f=fixture({location:{origin,href:origin},fetch:async(url,{body})=>{
    assert.equal(url,'/api/map-phase2b/private/stage-address-evidence');
    const {generation,rows}=JSON.parse(body);requests.push(rows);
    const data=rows.map(([query])=>query===near.customerCode||requests.length>1
      ?{status:'STORED',point:{lat:near.lat,lng:near.lng}}:{status:'OFFICIAL_ADDRESS_INDEX_UNAVAILABLE'});
    return Response.json({generation,data});
  }});
  const original=[near.customerCode,...Array.from({length:57},(_,i)=>'경기도 오산시 합성로 '+(i+1))];
  f.setup([near]);f.node('#newAreaBatchInput').value=original.join('\n');
  const run=retry=>f.runNewArea('#newAreaBatchInput','#newAreaBatchStatus','#newAreaBatchResults',retry);
  await run(false);
  const first=f.state.newAreaResults[0];
  assert.match(f.node('#newAreaBatchStatus').textContent,/위치 확인 1 .*조회 실패 57/);
  await run(true);
  assert.deepEqual(requests.map(rows=>rows.length),[58,57]);
  assert.equal(f.state.newAreaResults[0],first);
  assert.equal(f.state.newAreaResults.map(row=>row.originalAddress).join('\n'),original.join('\n'));
  assert.match(f.node('#newAreaBatchStatus').textContent,/위치 확인 58 .*조회 실패 0/);
  assert.equal(f.externalCalls(),0);
});
test('Stage preserves HTTP status even when a gateway sends HTML',async()=>{
  const origin='https://freshon-admin-stage-preview-template.onrender.com';
  const f=fixture({location:{origin,href:origin},fetch:async()=>new Response('<html>denied</html>',{status:403})});
  f.setup([]);f.node('#newAreaBatchInput').value=near.customerCode;
  await f.runNewArea('#newAreaBatchInput','#newAreaBatchStatus','#newAreaBatchResults');
  const result=f.state.newAreaResults[0];
  assert.equal(result.lookupState,'LOOKUP_BLOCKED');assert.equal(result.lookupHttpStatus,403);
  assert.match(MapPeriodUi.areaExportRows([result])[0][14],/HTTP 403/);
});
test('Stage never requests completed-delivery records and retries only missing addresses',async()=>{
  const origin='https://freshon-admin-stage-preview-template.onrender.com', generation='a'.repeat(64);
  const requests=[];
  const f=fixture({location:{origin,href:origin},fetch:async(url,{body})=>{
    assert.equal(url,'/api/map-phase2b/private/stage-address-evidence');
    const {rows}=JSON.parse(body);requests.push(rows);
    return Response.json({generation,data:rows.map(([query])=>query===near.customerCode||requests.length>1
      ?{status:'STORED',point:{lat:near.lat,lng:near.lng}}:{status:'OFFICIAL_ADDRESS_UNAVAILABLE'})});
  }});
  f.setup([],{},[near]);f.generation(generation);
  f.node('#newAreaBatchInput').value=near.customerCode+'\n경기도 오산시 합성로 100';
  const run=retry=>f.runNewArea('#newAreaBatchInput','#newAreaBatchStatus','#newAreaBatchResults',retry);
  await run(false);
  assert.deepEqual(Array.from(f.state.newAreaResults,row=>row.lookupStatus),['SUCCESS','FAILED']);
  const verified=f.state.newAreaResults[0];assert.equal(verified.decision,'O');assert.equal(verified.nearestDispatchLabel,'미확인');
  await run(true);
  assert.deepEqual(requests.map(rows=>rows.length),[2,1]);
  assert.deepEqual(Array.from(f.state.newAreaResults,row=>row.lookupStatus),['SUCCESS','SUCCESS']);
  assert.equal(f.state.newAreaResults[0],verified);
});
test('waiting for the dispatch master hides results until the verdict and schedule can publish together',async()=>{
  const f=fixture();f.setup([near]);
  let resolve;
  const waiting=f.waitForAssignment(new Promise(done=>{resolve=done;}));
  f.node('#newAreaBatchInput').value=near.customerCode;
  const running=f.runNewArea('#newAreaBatchInput','#newAreaBatchStatus','#newAreaBatchResults');
  try {
    await new Promise(setImmediate);
    assert.equal(f.node('#newAreaProgressStage').textContent,'기준호차·배송요일 확인 중');
    assert.equal(f.state.newAreaResults.length,0);
    assert.equal(f.node('#newAreaBatchResults').children.length,0);
    assert.equal(f.node('#exportNewAreaExcel').disabled,true);
  } finally {
    resolve([{...assigned,weekdays:{Mon:'101'}}]);
  }
  await Promise.all([waiting,running]);
  const after=f.state.newAreaResults[0];
  assert.equal(after.decision,'O');
  assert.match(after.evidence,/500m 이내/);
  assert.equal(after.nearestDistanceMeters,0);
  assert.equal(after.nearestDispatch[0].weekdays.join(''),'월');
  assert.equal(f.node('#retryNewAreaBatch').disabled,true);
});
test('cancel pending batch then rerun keeps input and suppresses stale completion',async()=>{
  const f=fixture();f.setup([near]);f.node('#newAreaBatchInput').value=near.customerCode;
  let finish;f.setJudge(row=>new Promise(resolve=>{finish=()=>resolve({...row,decision:'검토',nearby:[]});}));
  const pending=f.runNewArea('#newAreaBatchInput','#newAreaBatchStatus','#newAreaBatchResults');f.clearNewAreaBatch(false);finish();await pending;
  assert.equal(f.state.newAreaResults.length,0);assert.equal(f.node('#newAreaBatchInput').value,near.customerCode);
  f.setJudge(async row=>({...row,decision:'검토',nearby:[]}));await f.runNewArea('#newAreaBatchInput','#newAreaBatchStatus','#newAreaBatchResults');assert.equal(f.state.newAreaResults.length,1);
});



test('same input continues after explicit cancellation and keeps finalized area rows',async()=>{
  const f=fixture();f.setup([near]);
  const addresses=['경기도 화성시 합성로 1','경기도 화성시 합성로 2','경기도 화성시 합성로 3'];
  f.node('#newAreaBatchInput').value=addresses.join('\n');
  const started=[],settle=[];
  const judged=row=>({...row,decision:'검토',lookupStatus:'SUCCESS',nearby:[]});
  f.setJudge(row=>{
    started.push(row.address);
    if(row.address===addresses[0])return Promise.resolve(judged(row));
    return new Promise(resolve=>settle.push(()=>resolve(judged(row))));
  });
  const run=(retry=false)=>f.runNewArea('#newAreaBatchInput','#newAreaBatchStatus','#newAreaBatchResults',retry);
  const initial=run();
  await new Promise(setImmediate);
  f.cancelNewAreaWork();
  assert.equal(f.state.newAreaResults.length,1);
  const first=f.state.newAreaResults[0];
  assert.match(f.node('#newAreaBatchStatus').textContent,/처리 1 · 남은 2 · 조회 실패 0/);
  f.setJudge(async row=>{started.push(row.address);return judged(row);});
  await run();
  assert.equal(f.state.newAreaResults[0],first);
  assert.equal(f.state.newAreaResults.length,3);
  assert.deepEqual(started,[...addresses,...addresses.slice(1)]);
  settle.forEach(resolve=>resolve());
  await initial;
  assert.equal(f.state.newAreaResults[0],first);
  await run(true);
  assert.equal(started.length,5);
});

test('a logistics row waiting on tariffs remains incomplete and resumes without address lookup',async()=>{
  const f=fixture();f.setup([near]);f.startLogistics(logisticsReview);
  const addresses=['경기도 화성시 합성로 1','경기도 화성시 합성로 2'];
  f.node('#newAreaBatchInput').value=addresses.join('\n');
  const addressCalls=[];
  f.setJudge(async row=>{
    addressCalls.push(row.address);
    return f.judgeNewAreaPoint(row,near);
  });
  let finishTariffs;
  f.setCharterLoader(()=>new Promise(resolve=>{finishTariffs=resolve;}));
  const run=(retry=false)=>f.runNewArea('#newAreaBatchInput','#newAreaBatchStatus','#newAreaBatchResults',retry);
  const first=run();
  await new Promise(setImmediate);
  assert.equal(f.node('#newAreaProgressStage').textContent,'용차비 단가 확인 중');
  f.cancelNewAreaWork();
  assert.equal(f.state.newAreaResults.length,0);
  assert.equal(f.node('#exportNewAreaExcel').disabled,true);
  assert.match(f.node('#newAreaBatchStatus').textContent,/처리 0 · 남은 2 · 조회 실패 0/);
  f.setCharterLoader(async()=>null);
  await run(true);
  assert.equal(f.state.newAreaResults.length,2);
  assert.deepEqual(addressCalls,addresses);
  finishTariffs(null);
  await first;
  assert.equal(f.state.newAreaResults.length,2);
});


test('same-generation coordinate refresh discards interrupted area rows and blocks output until a fresh run',async()=>{
  const f=fixture();f.setup([near]);f.generation('a'.repeat(64));
  const addresses=['경기도 화성시 합성로 1','경기도 화성시 합성로 2'];
  f.node('#newAreaBatchInput').value=addresses.join('\n');
  let late;
  const result=(row,version)=>({...row,decision:'O',lookupStatus:'SUCCESS',reason:version,nearby:[]});
  f.setJudge(row=>row.address===addresses[0]?Promise.resolve(result(row,'old')):
    new Promise(resolve=>{late=()=>resolve(result(row,'old'));}));
  const run=(retry=false)=>f.runNewArea('#newAreaBatchInput','#newAreaBatchStatus','#newAreaBatchResults',retry);
  const original=run().catch(error=>{throw error;});
  await new Promise(setImmediate);
  f.coordinateChanged();
  f.cancelNewAreaWork();
  assert.equal(f.state.newAreaResults.length,0);
  assert.equal(f.newAreaOutputSelection(),null);
  await run(true);
  assert.equal(f.state.newAreaResults.length,0);
  f.setJudge(async row=>result(row,'fresh'));
  await run();
  const output=f.newAreaOutputSelection();
  assert.deepEqual(Array.from(output.rows,row=>row.reason),['fresh','fresh']);
  late();
  await original;
  assert.equal(output.current(),true);
  f.coordinateChanged();
  assert.equal(output.current(),false);
  assert.equal(f.newAreaOutputSelection(),null);
});

test('version change while pricing rebuilds the draft, retaining logistics blank and duplicate positions',async()=>{
  const f=fixture();f.setup([near]);f.startLogistics(logisticsReview);
  const address='경기도 화성시 합성로 1';
  f.node('#newAreaBatchInput').value=address+'\n\n'+address;
  const calls=[];
  f.setJudge(async row=>{calls.push(row.address);return f.judgeNewAreaPoint(row,near);});
  let finishTariffs;
  f.setCharterLoader(()=>new Promise(resolve=>{finishTariffs=resolve;}));
  const run=()=>f.runNewArea('#newAreaBatchInput','#newAreaBatchStatus','#newAreaBatchResults');
  const old=run();
  await new Promise(setImmediate);
  assert.equal(f.node('#newAreaProgressStage').textContent,'용차비 단가 확인 중');
  f.generation('b'.repeat(64));
  f.cancelNewAreaWork();
  f.setCharterLoader(async()=>null);
  await run();
  const output=f.newAreaOutputSelection();
  assert.deepEqual(Array.from(output.rows,row=>row.address),[address,'',address]);
  assert.equal(output.rows[1].blankInput,true);
  assert.deepEqual(calls,[address,address,address,address]);
  finishTariffs(null);
  await old;
  assert.equal(output.current(),true);
});

test('approved production batch resolves only distinct address misses through the protected proxy',async()=>{
  const origin='https://freshon-admin-1.onrender.com', generation='a'.repeat(64);
  const storedRequests=[],external=[];
  const f=fixture({location:{origin,href:origin},fetch:async(url,{body})=>{
    assert.equal(url,'/api/map-phase2b/private/stage-address-evidence');
    const {rows}=JSON.parse(body);storedRequests.push(rows);
    return Response.json({generation,data:rows.map(([query])=>query===near.customerCode
      ?{status:'STORED',state:'STORED_VERIFIED',point:{lat:near.lat,lng:near.lng}}
      :query.endsWith(' 1')?{status:'OFFICIAL_ADDRESS_AMBIGUOUS',state:'CANDIDATE_REVIEW',
        points:[{lat:37.201,lng:127},{lat:37.251,lng:127}]}
      :{status:'ADDRESS_NOT_MATCHED',state:'SOURCE_NOT_COVERED'})});
  }});
  f.setup([],{},[near]);f.generation(generation);
  f.assign([{...assigned,weekdays:{Mon:'101',Wed:'101'}}]);
  f.window.KAKAO_MAP_CONFIG={allowExternalAddressLookup:true,allowExternalBatchAddressLookup:true,supportsPipelinedAddressLookup:true};
  let active=0, peak=0;
  f.window.kakaoGeocoder={serverProxy:true,addressSearch(query,callback,{mode}){
    assert.equal(mode,'address');external.push(query);peak=Math.max(peak,++active);
    setImmediate(()=>{active--;callback([{x:'127',y:'37.201',address_name:query}],'OK',{resolution:{kind:'EXACT'}});});
  }};
  const road=n=>'경기도 화성시 가상로 '+n;
  const original=[near.customerCode,road(1),...Array.from({length:18},(_,i)=>road(i+2)),road(2)+'\t다른 상세'];
  f.node('#newAreaBatchInput').value=original.join('\n');
  await f.runNewArea('#newAreaBatchInput','#newAreaBatchStatus','#newAreaBatchResults');
  assert.equal(f.state.newAreaResults.length,21);
  assert.equal(storedRequests.length,1);assert.equal(storedRequests[0].length,20);
  assert.equal(external.length,18);
  assert.equal(new Set(external).size,18);
  assert.equal(peak,2,'two staff proxy requests at most, distinct from the serialized provider queue');
  assert.equal(f.state.newAreaResults[0].lookupState,'STORED_VERIFIED');
  assert.equal(f.state.newAreaResults[1].lookupState,'CANDIDATE_REVIEW');
  const resolved=f.state.newAreaResults.slice(2);
  assert.ok(resolved.every(row=>row.lookupState==='EXTERNAL_VERIFIED'&&row.nearestStoreCode===near.customerCode&&
    row.nearestBaseVehicle==='101'&&row.nearestDistanceMeters===111));
  assert.match(f.node('#newAreaBatchStatus').textContent,/입력 21 .*위치 확인 20 .*후보·입력 검토 1 .*권역 판단 가능 20/);
});

test('production batch requires the batch grant and stops new provider work on a quota or transport error',async()=>{
  const origin='https://freshon-admin-1.onrender.com';
  let calls=0;
  for(const [code,pipeline] of [[null,true],['GEOCODE_DAILY_LIMIT',false],['GEOCODE_DAILY_LIMIT',true],
    ['KAKAO_TIMEOUT',false],['KAKAO_TIMEOUT',true]]){
    const before=calls;
    const f=fixture({location:{origin,href:origin},fetch:async(_url,{body})=>{
      const {generation,rows}=JSON.parse(body);
      return Response.json({generation,data:rows.map(()=>({status:'ADDRESS_NOT_MATCHED',state:'SOURCE_NOT_COVERED'}))});
    }});
    f.setup([],{},[near]);
    f.window.KAKAO_MAP_CONFIG={allowExternalAddressLookup:true,allowExternalBatchAddressLookup:code!==null,
      supportsPipelinedAddressLookup:pipeline};
    f.window.kakaoGeocoder={serverProxy:true,addressSearch(_query,callback){calls++;callback([],'ERROR',{code});}};
    f.node('#newAreaBatchInput').value='경기도 화성시 가상로 8\n경기도 화성시 가상로 9\n경기도 화성시 가상로 10';
    await f.runNewArea('#newAreaBatchInput','#newAreaBatchStatus','#newAreaBatchResults');
    const state=code==='GEOCODE_DAILY_LIMIT'?'LOOKUP_BLOCKED':code?'LOOKUP_FAILED':'SOURCE_NOT_COVERED';
    assert.deepEqual(Array.from(f.state.newAreaResults,row=>row.lookupState),[state,state,state]);
    assert.equal(calls-before,code?(pipeline?2:1):0,
      'no proxy without approval, serial without the capability, and no replacement after the first failure');
  }
});

test('batch place names use the unified provider and stay unjudged until a position is confirmed',async()=>{
  const origin='https://freshon-admin-1.onrender.com', generation='a'.repeat(64);
  const f=fixture({location:{origin,href:origin},fetch:async(_url,{body})=>{
    const {rows}=JSON.parse(body);
    assert.deepEqual(rows,[[near.customerCode]]);
    return Response.json({generation,data:[{status:'STORED',state:'STORED_VERIFIED',point:near}]});
  }});
  f.setup([],{},[near]);f.generation(generation);
  f.window.KAKAO_MAP_CONFIG={
    allowExternalAddressLookup:true,allowExternalBatchAddressLookup:true,allowExternalPlaceLookup:true
  };
  const lookups=[];
  f.window.kakaoGeocoder={serverProxy:true,addressSearch(query,callback,{mode}){
    lookups.push([query,mode]);
    callback([{x:'127',y:'37.2',address_name:near.address,place_name:query}],'OK');
  }};
  f.node('#newAreaBatchInput').value='오산역\n'+near.customerCode;
  await f.runNewArea('#newAreaBatchInput','#newAreaBatchStatus','#newAreaBatchResults');
  assert.deepEqual(lookups,[['오산역','place']]);
  assert.deepEqual(Array.from(f.state.newAreaResults,row=>[row.decision,row.lookupState]),[
    ['검토','CANDIDATE_REVIEW'],['O','STORED_VERIFIED']
  ]);
});

test('official building envelopes require the current registered address and respect postal conflicts',()=>{
  const key='경기도화성시동탄순환대로878';
  const version='a'.repeat(64);
  const locality=MapPeriodUi.prepareAreaLocalityEvidence({schema:'opsmap-area-locality-v1',counties:{},legal:{},
    postcodes:{},points:{},buildingBounds:{[key]:{buildingId:'1'.repeat(25),postal:'18469',
      box:[12709074,3720918,12709206,3720975]}}});
  const row={address:'경기 화성시 동탄순환대로 878',customerRegistryStatus:'ACTIVE',coordinateStatus:'MISSING',
    currentAddressHash:version,customerRegistryAddressHash:version};
  const box=locality.verifiedStoreBuildingBounds(row);
  assert.ok(box);
  assert.equal(MapPeriodUi.areaLocationCoverage({lat:37.152819,lng:127.170046},{dispatchComplete:true,
    unlocatedRegion:0,missingEnvelopes:new Map([[box,1]])},1).nearbyUnlocated,0);
  assert.equal(locality.verifiedStoreBuildingBounds({...row,customerRegistryAddressHash:'b'.repeat(64)}),null);
  assert.equal(locality.verifiedStoreBuildingBounds({...row,postalEvidence:{addressHash:version,postalCode:'18480'}}),null);
  assert.equal(locality.verifiedStoreBuildingBounds({...row,address:'경기 화성시 동탄순환대로 879'}),null);
});


test('archived official building evidence accepts verified address aliases and rejects version or postal conflicts',()=>{
  const payload=gunzipSync(fs.readFileSync(new URL('../public/opsmap/assets/new-area-localities-v1.json.gz',import.meta.url)));
  const source=MapPeriodUi.prepareAreaLocalityEvidence(JSON.parse(payload));
  const addressHash='a'.repeat(64);
  const row={customerRegistryStatus:'ACTIVE',coordinateStatus:'MISSING',
    currentAddressHash:addressHash,customerRegistryAddressHash:addressHash};
  for(const [address,postal,lat] of [
    ['부산 진구 당감서로 56','47145',35.165506],
    ['전남광주 광산구 소촌로152번길 5','62383',35.159339]
  ]){
    const current={...row,address,postalEvidence:{addressHash,postalCode:postal}};
    assert.equal(source.verifiedBuilding(current)?.lat,lat);
    assert.equal(source.verifiedBuilding({...current,customerRegistryAddressHash:'b'.repeat(64)}),null);
    assert.equal(source.verifiedBuilding({...current,postalEvidence:{addressHash,postalCode:'00000'}}),null);
    assert.equal(source.verifiedBuilding({...current,coordinateStatus:'CONFIRMED'}),null);
  }
  const earlier='용인시 처인구 양지면 양지리 493, 102호';
  const verified=source.verifiedQueryBuilding(earlier);
  assert.equal(verified?.lat,37.231178);
  assert.match(verified.officialRoad,/양지읍 남평로 33/u);
  assert.equal(source.verifiedQueryBuilding('서울 마포구 신촌로 21'),null);

  for(const address of [
    '전남광주통합특별시 광산구 황룡동 1',
    '대구 동구 입석동 930-37',
    '전남광주통합특별시 목포시 하당로213번길 5',
    '부산 동래구 충렬대로457번길 28',
    '부산 동구 증산로 181-1'
  ]){
    const point=source.verifiedQueryBuilding(address);
    assert.equal(point?.coordinateSource,'OFFICIAL_PUBLIC_BUILDING',address);
    assert.ok(point.officialRoad&&point.officialLot,address);
  }

  const f=fixture();f.locality(source);
  const row290=NewAreaRequests.parseAreaInput('경기 부천시 중동로279번길 24')[0];
  const missed={status:'ADDRESS_NOT_MATCHED',state:'SOURCE_NOT_COVERED'};
  assert.equal(source.verifiedQueryBuilding(row290.address),null);
  const evidence=f.preferVerifiedDecisionBuilding(row290,missed,true);
  assert.equal(evidence.state,'CANDIDATE_REVIEW');
  assert.equal(evidence.points.length,2);
  assert.equal(evidence.point,undefined);
  assert.equal(f.preferVerifiedDecisionBuilding(row290,missed,false),missed);
  const blocked={...missed,state:'LOOKUP_BLOCKED'};
  assert.equal(f.preferVerifiedDecisionBuilding(row290,blocked,true),blocked);
});

test('delivery exclusions distinguish address subnumbers from actual building and unit details',()=>{
  const f=fixture();
  f.setup([near]);
  f.generation('a'.repeat(64));
  const point={lat:near.lat,lng:near.lng};
  const normal=[
    '경기 남양주시 별내중앙로 36-31 1층 105호(별내동, 별내 백상열리츠오피스텔2차)',
    '경기 남양주시 별내중앙로36 ‐ 31(별내동, 오피스텔)',
    '부산 동래구 온천천로399번길29-3 (낙민동, 합성아파트)',
    '전북 전주시 완산구 효자동1가 14-223번지 (합성아파트)',
    '서울 관악구 봉천동 산 127-20 (합성아파트)',
    '경기 남양주시 별내중앙로 36-31 (지번 별내동 824-15, 합성오피스텔)',
    '경기 남양주시 별내중앙로 36-31 별도 출입구 (합성상가)'
  ];
  const excluded=[
    '경기 수원시 장안구 서부로2126번길 24 (율전동), B동 101호',
    '인천 계양구 봉오대로651번길 9 (힐스테이트자이계양), 202동 206호',
    '서울 관악구 봉천동 223-16번지 (합성아파트) 101-1203',
    '경기 남양주시 별내중앙로 36-31 (합성아파트 101/1203)',
    '서울 관악구 봉천동 223-16번지 (합성아파트) 101동1203',
    '경기 남양주시 별내중앙로 36-31 (합성오피스텔), B동 201호'
  ];
  for(const address of normal)assert.equal(f.judgeNewAreaPoint({address},point).decision,'O',address);
  for(const address of excluded)assert.equal(f.judgeNewAreaPoint({address},point).reason,'아파트',address);
  assert.notEqual(f.judgeNewAreaPoint({address:'합성아파트 상가동 102호 101동 102호'},point).reason,'아파트');
  assert.equal(f.judgeNewAreaPoint({address:'합성아파트 101동 102호 상가 옆'},point).reason,'아파트');
  assert.equal(f.judgeNewAreaPoint({address:'S990001'},{...point,address:normal[0]}).decision,'O');
  assert.equal(f.judgeNewAreaPoint({address:'S990001'},{...point,address:excluded[0]}).reason,'아파트');
  f.startLogistics(logisticsReview);
  for(const address of normal)assert.equal(f.judgeNewAreaPoint({address},point).logisticsOperationalExclusion,'',address);
  for(const address of excluded)assert.equal(f.judgeNewAreaPoint({address},point).logisticsOperationalExclusion,'아파트',address);
});

test('nearby evidence uses only exact single-address responses and never writes provider results into the evidence cache',async()=>{
  const f=fixture(),h='e'.repeat(64);
  Object.assign(f.window.KAKAO_MAP_CONFIG,{allowExternalAddressLookup:true,allowExternalBatchAddressLookup:true,supportsAreaAddressBatch:true});
  f.window.kakaoGeocoder.serverProxy=true;
  const rows=[1,1,2,3].map((n,i)=>({customerCode:'S1000'+i,address:'경북 구미시 송정동 '+n,canResolve:true}));
  const evidence={locationRows:[],unlocatedStores:new Map(rows.map(r=>[r.customerCode,{registered:{...r,
    coordinateStatus:'MISSING',customerRegistryStatus:'ACTIVE',currentAddressHash:h,customerRegistryAddressHash:h}}]))};
  f.setLogisticsLocationLookup(async items=>items.map(()=>({status:'STORED_COORDINATE_UNVERIFIED',externalEligible:true})));
  let queries=0;
  f.setNearbyRead(async(_,opts)=>{
    const plans=JSON.parse(opts.body).areaBatch;
    queries+=plans.length;
    return {ok:true,rows:plans.map(({addresses:[a]},i)=>({mode:'address',data:{status:'OK',exact:true,
      resolution:{kind:i===1?'MULTIPLE_CANDIDATES':'EXACT'},documents:[{address_name:i===2?'경북 구미시 송정동 9':a,x:'128.4',y:'36.1'}]}}))};
  });
  const res=await f.confirmDecisionStoreLocations(new Map(rows.map(r=>[r.customerCode,r])),evidence,new AbortController().signal,1,()=>true,
    {queriedAddresses:new Set(),recordProvider(){}});
  assert.equal(queries,3);
  assert.equal(res.located.size,2);
  for(const item of evidence.decisionLocationRechecks.values())assert.equal(item.point,undefined);
});

test('area-only postal, originals, direct center and unverified jurisdiction',()=>{
  const ui=globalThis.MapPeriodUi;
  assert.equal(ui.areaPostcode(6126),'06126');
  assert.equal(ui.areaPostcode('12-34'),'');
  const raw='[6126] 서울 강남구 시험로 12';
  const item=ui.parseAreaInput(raw)[0];
  assert.equal(item.originalAddress,raw);
  assert.equal(item.postalInputRaw,'6126');
  assert.equal(item.address,'서울 강남구 시험로 12');
  assert.equal(ui.parseAreaInput(raw,{addressOnly:true})[0].address,raw);
  const row={address:'부산 해운대구 시험로 1',decision:'O'};
  assert.equal(ui.approvalRegion(row),'미확인');
  assert.equal(ui.approvalRegion({...row,areaCenter:'osan'}),'오산');
  assert.equal(ui.approvalRegion({...row,actualDispatchCenter:{state:'LATEST_VERIFIED',code:'013'}}),'호남권');
  assert.equal(ui.approvalRegion({...row,address:'제주도 제주시 시험로 1'}),'제주도');
});
test('area-only center-scoped weekday evidence and exact boundary decisions',()=>{
  const version='c'.repeat(64);
  const input={address:'전남광주통합특별시 광산구 시험로 3'};
  const point={lat:37.2,lng:127};
  function judge(specs,locality){
    const f=fixture({location:{origin:'https://freshon-admin-1.onrender.com'},nightDispatch:true});
    const stores=specs.map(([m,days,center='osan',vehicle='125',other],i)=>({...near,customerCode:'S99'+String(i).padStart(4,'0'),
      raw:{nationalRegistry:true,centerGroup:other||center},lat:point.lat+m*180/(Math.PI*6371000),
      originalAddressHash:version,coordinateEvidence:'STAGE_REGISTRY_POINT',coordinateStatus:'CONFIRMED',staffRegistrationOnly:true}));
    f.setup(stores,{},stores);f.generation('a'.repeat(64));f.publishNationwide(stores,'b'.repeat(64));f.ready();
    f.operating({complete:true,version,startDate:'2026-09-16',endDate:'2026-12-14',expectedEndDate:'2026-12-14',
      latest:new Map(stores.map(s=>[s.customerCode,'2026-12-14']))});
    f.assign(specs.map(([,days,center='osan',vehicle='125'],i)=>({...assigned,customerCode:stores[i].customerCode,
      baseVehicleGroup:center,baseVehicleVersion:version,baseVehicle:vehicle,
      weekdays:Object.fromEntries(['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map((d,k)=>[d,days.includes(k)?vehicle:'_']))})),
      {version,checkedAt:'2026-12-14T00:00:00Z',stale:false});
    if(locality)f.locality(locality);
    const result=f.judgeNewAreaPoint(input,point);
    const cells=MapPeriodUi.areaExportRows([result],'2026-12-15')[0];
    assert.equal(MapPeriodUi.areaTsv([result],'2026-12-15','decision'),cells.slice(2,6).join('\t'));
    assert.equal(cells[5],result.decision==='O'?({honam:'호남권',yeongnam:'영남권'})[result.areaCenter]||'':'');
    assert.ok(f.areaBatchCells(result,true).values.includes('<td data-area-bw>'+(cells[2]==='O'&&!cells[3]?'월~토 · 주 6회':cells[3])+'</td>'));
    return cells;
  }
  const mwf=[0,2,4],tts=[1,3,5];
  assert.equal(judge([[100,mwf,'yeongnam','401']])[5],'영남권');
  assert.equal(judge([[100,mwf,'honam','501']])[5],'호남권');
  const five=[0,1,2,3,4];
  assert.equal(judge([[120,five],[499.9,[5],'osan','128']])[3],'');
  assert.equal(judge([[120,five],[500.1,[5],'osan','128']])[3],'월~금');
  assert.equal(judge([[120,five],[200,[5],'osan','용123']])[3],'월~금');
  assert.equal(judge([[120,five],[200,[5],'honam','501']])[3],'배송요일 확인');
  assert.equal(judge([[120,[0,1,4,5]]])[3],'월화금토');
  assert.equal(judge([[120,[]]])[3],'배송요일 확인');
  const union=judge([[180,mwf],[320,tts,'osan','126'],[410,mwf,'osan','128'],[501,tts]]);
  assert.deepEqual(union.slice(2,4),['O','']);assert.equal(union[16],3);
  assert.match(union[14],/125호 월수금.*126호 화목토.*128호 월수금/);
  assert.equal(judge([[180,mwf],[320,tts,'honam']])[3],'배송요일 확인');
  assert.equal(judge([[180,mwf],[320,tts,'osan','용123']])[3],'월수금');
  assert.equal(judge([[180,[0,1,2,3,4,6],'honam']])[3],'월~금');
  assert.equal(judge([[180,mwf,'osan','125','honam']])[3],'배송요일 확인');
  assert.equal(judge([[499.99,mwf],[501,tts]])[3],'월수금');
  assert.equal(judge([[500.01,mwf]])[2],'X');
  assert.equal(judge([[501,mwf]])[2],'X');
  assert.equal(judge([[490,mwf]],{verifiedQueryBuilding:a=>a===input.address?{lat:37.199,lng:127}:null})[2],'미확인');
});

test('area history uses a single selected-code request and never mixes dispatch versions',async()=>{
  let count=0;
  const f=fixture({fetch:async(path,opts)=>{
    count++;
    assert.equal(opts.headers['X-Opsmap-Projection'],'area-days');
    assert.equal(opts.headers['X-Opsmap-Selection'],'Ag==');
    return {ok:true,json:async()=>({version:'v1',endDate:'2026-11-02',rows:[['S2',[2,3,4,{},{lastDelivery:'2026-11-01'}]]]})};
  }});
  const report={version:'v1',complete:true,endDate:'2026-11-02',latest:new Map([['S2','2026-11-02'],['S1','2026-10-01']])};
  const scope={report},signal=new AbortController().signal;
  const rows=[{nearestStoreCode:'S2',nearbyRegistered:[{customerCode:'S2'}]},{nearestStoreCode:'S2'}];
  for(let i=0;i<2;i++){
    const list=await f.areaActivity(rows,scope,signal);
    assert.match(list[0],/2\/3\/4일 · 최근 2026-11-02 · 배송기록 2026-11-01/);
    assert.equal(list[0],list[1]);
  }
  assert.equal(count,1);
  assert.equal(await f.areaActivity(rows,{report:{...report,version:'v2'}},signal),false);
  assert.equal(count,2);
});

test('dedicated Osan stops stay visible but cannot supply area or logistics evidence',()=>{
  const f=fixture({location:{origin:'https://freshon-admin-1.onrender.com'},nightDispatch:true});
  const registry=[near,{...near,customerCode:'S990002',lat:37.22}].map(row=>({...row,
    raw:{nationalRegistry:true,centerGroup:'osan'},coordinateSource:'STAGE_REGISTERED_OFFICIAL',
    coordinateStatus:'CONFIRMED',originalAddressHash:'b'.repeat(64),coordinateEvidence:'STAGE_REGISTRY_POINT',staffRegistrationOnly:true}));
  f.setup(registry,{},registry);f.generation('a'.repeat(64));f.publishNationwide(registry,'b'.repeat(64));f.ready();
  f.operating(recentOperations.readNightDispatchOperations({ok:true,version:'c'.repeat(64),
    startDate:'2026-08-05',endDate:'2026-11-02',expectedEndDate:'2026-11-02',complete:true,verifiedScopes:270,
    rows:registry.map(r=>[r.customerCode,'2026-11-02']),centers:{osan:2,yeongnam:0,honam:0}}));
  const dedicated={customerCode:near.customerCode,baseVehicle:'오산직송',baseVehicleGroup:'osan',
    baseVehicleState:'VERIFIED_MASTER',baseVehicleSource:'FIXED_DISPATCH_PRIMARY',baseVehicleVersion:'d'.repeat(64),
    weekdays:{Mon:'오산직송',Tue:'오산직송',Wed:'오산직송',Thu:'오산직송',Fri:'오산직송',Sat:'오산직송',Sun:'오산신규'}};
  const meta={version:dedicated.baseVehicleVersion,stale:false};
  f.assign([dedicated],meta);
  assert.equal(f.nightOperatingRows(registry).length,2);
  assert.equal(fixedWeekdays.dedicatedSchedule(dedicated),'월~토 오산직송 · 일 오산신규');
  const input={address:'경기도 화성시 합성로 2'};
  const result=f.judgeNewAreaPoint(input,registry[0]);
  assert.equal(result.nearestStoreCode,'S990002');
  assert.equal(result.decision,'X');
  f.startLogistics(logisticsReview);
  assert.equal(f.newAreaEvidence().locationIndex.byCode.has(near.customerCode),false);
  f.assign([{...dedicated,baseVehicle:'101',weekdays:{Mon:'101'}}],meta);
  assert.equal(f.newAreaEvidence().locationIndex.byCode.has(near.customerCode),true);
});
