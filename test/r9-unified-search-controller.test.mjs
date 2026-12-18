import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import '../public/opsmap/phase2b-ui-helpers.js';
import '../public/opsmap/new-area-requests.js';
import '../public/opsmap/map-view-policy.js';
import '../public/opsmap/map-period-ui.js';

// Controller boundaries only. All customers/addresses are synthetic and no network runs.
const publicRoot=process.env.OPSMAP_QA_PUBLIC_ROOT || fileURLToPath(new URL('../public/opsmap/',import.meta.url));
const source=fs.readFileSync(path.join(publicRoot,'map-phase2b-runtime.js'),'utf8').replaceAll('\r\n','\n');
function declaration(name){
 const match=new RegExp('^  (?:async )?function\\*? '+name+'\\(','m').exec(source);
 assert(match,'required controller function: '+name);
 const start=match.index,lineEnd=source.indexOf('\n',start);
 if(source.slice(start,lineEnd).trim().endsWith('}'))return source.slice(start,lineEnd)+'\n';
 const end=source.indexOf('\n  }\n',lineEnd);
 assert(end>=lineEnd,'required controller function end: '+name);
 return source.slice(start,end+5)+'\n';
}
// Pick only A-owned declarations: B's interleaved temporary-pin functions remain
// interface stubs here and are exercised by the independent full-browser QA.
const controllerSource=['normalizeSearchText','normalizeSearchAddress','rankSearchRow','searchIndexCurrent','buildSearchIndex','searchIndexWork','advanceSearchIndex','getSearchIndex','prepareStageSearchIndex','currentSearchStore','currentStageSearchCustomers','rankSearchRows','rankLocalStoreNames','startupStoreRowsReady','waitForStartupStoreRows','fixedVehicleFor','normalizeApiStore','storeSearchAddresses','newAreaRegistryRows','usesRecentOperations','usesNightDispatchOperating',
 'closeUnifiedSearchResults','invalidateUnifiedSearch','clearUnifiedSearch','selectUnifiedSearchStore','applyUnifiedSearchCoordinateGuard',
 'renderResults','unifiedAddressQuery','completeAddressRegion','stageAddressHashMatches','partialSearchAddress','findColdRegistrationAddressRows','findStoredSearchRows','targetedSearchRow','afterSearchPaint','startSearchTrace','search','searchFailureMessage','executePeriodSearch','searchPeriod'].map(declaration).join('\n');
function fixture({rows=[],remote=async()=>({data:[],meta:{}}),manual,stageAddress}={}){
 const nodes=new Map(),selected=[],fallback=[],queries=[],requests=new Map();let resets=0,tempClears=0;
 const node=key=>{if(!nodes.has(key))nodes.set(key,{dataset:{},value:'',hidden:true,html:'',replaceChildren(){this.html='';this.buttons=[];},setAttribute(k,v){this[k]=v;},dispatchEvent(){},get innerHTML(){return this.html;},set innerHTML(v){this.html=v;this.buttons=[...v.matchAll(/data-result="(\d+)"/g)].map(m=>({dataset:{result:m[1]}}));}});return nodes.get(key);};
 const context={console,AbortController,Event,setTimeout,clearTimeout,Number,Map,Set,performance,requestAnimationFrame:fn=>fn(),primaryStartup:false,loadInitialNameIndex:async()=>null,
  state:{mode:'BASE_60D',selected:null,searchRequestId:0,selectedDate:'2026-11-02',centerFilter:'osan',selectedVehicles:['101','122'],currentRows:rows},
  dateReady:true,periodBasis:'vehicle',periodRows:rows,latestSnapshotRows:rows,allStores:rows,
 coordinateByCode:new Map(rows.map(row=>[row.customerCode,row])),generalRegistryRows:new Map(),storeByVehicleAndCode:new Map(),storesByCode:new Map(rows.map(row=>[row.customerCode,row])),baseVehicles:new Map(),baseVehicleStatus:'LOADING',baseVehicleMeta:null,requestControllers:requests,
  unifiedSearchController:null,unifiedSelectionActive:false,unifiedResetting:false,
  searchIndex:null,pendingSearchIndex:null,searchFlight:null,stageAddressHashIndex:null,searchInputAt:null,searchSequence:0,recentSearches:null,stageLogisticsValidation:false,snapshotMeta:null,snapshotRetryAfter:0,customerRegistry:null,temporaryPins:new Map(),newAreaRegistryMemo:null,
  stageRegistrationOnly:()=>false,stageAddressBatchEnabled:()=>!!stageAddress,NewAreaRequests:{...globalThis.NewAreaRequests,stageAddress,temporaryPoint:()=>null,message:error=>error.code},Phase2bUi:globalThis.Phase2bUi,MapPeriodUi:globalThis.MapPeriodUi,
  $:selector=>selector==='#searchState .spinner'?(context.busy?node(selector):null):node(selector),$$:selector=>selector==='[data-result]'?node('#results').buttons||[]:[],
  naturalCompare:(a,b)=>String(a||'').localeCompare(String(b||''),'ko',{numeric:true}),normalizeVehicle:v=>String(v||''),numberOrNull:v=>v===null||v===undefined||v===''?null:Number.isFinite(Number(v))?Number(v):null,
  window:{MapManualPins:{apply:row=>manual?.(row)}},
  esc:v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),
  setSearchState:(text,busy=false)=>{context.lastStatus=text;context.busy=busy;},resetMapOverview:()=>{resets++;},clearSelection:()=>{context.state.selected=null;},
  clearTemporaryPins(){tempClears++;},
  selectStore:row=>{context.state.selected=row;selected.push(row);},
  loadBaseVehicles:async()=>{},refreshSelectedDriverContact(){},
  pollGeneralSnapshot:async()=>{},
  fetchJson:async(url,options)=>{queries.push({url,options});return remote(decodeURIComponent(options.headers['x-map-customer-query']));},
  isSilentRequestError:e=>e?.silent||e?.name==='AbortError',
  searchExternalAddress:async(text,options)=>fallback.push({text,options})
 };
 vm.createContext(context);vm.runInContext(controllerSource,context);
 const searchPeriod=context.searchPeriod;
 context.searchPeriod=(query,trace=context.startSearchTrace())=>searchPeriod(query,trace);
 return {context,node,selected,fallback,queries,get resets(){return resets;},get tempClears(){return tempClears;}};
}
const store=(customerCode,customerName,address,more={})=>({customerCode,customerName,address,lat:37.5,lng:127.1,vehicle:'101',lastDeliveryDate:'2026-11-02',...more});

test('primary broad address and building searches use local candidates without calling the remote customer search',async()=>{
 const row=store('S990001','합성 배송점','서울 종로구 중앙로 10');
 const other=store('S990002','중앙빌딩 매장','서울 종로구 중앙로 100');
 const near=store('S990003','도로 지선 매장','경기 이천시 중앙로10번길 10');
 const {context,queries}=fixture({rows:[row,other,near]});
 const results=[];
 Object.assign(context,{primaryStartup:true,nationalRegistryPublished:()=>true,
   searchExternalAddress:async(text,{findLocalCandidates})=>{
    results.push({text,codes:Array.from(await findLocalCandidates(),row=>row.customerCode)});
   }});
 vm.runInContext(declaration('executePeriodSearch'),context);
 for(const query of ['중앙로 10','서울 종로구 중앙로','중앙빌딩']){
  await context.executePeriodSearch(query,context.startSearchTrace(),0,new AbortController());
 }
 assert.deepEqual(results,[
  {text:'중앙로 10',codes:['S990001']},
  {text:'서울 종로구 중앙로',codes:['S990002','S990001']},
  {text:'중앙빌딩',codes:['S990002']}
 ]);
 assert.equal(queries.length,0);
 context.periodRows=[near];context.latestSnapshotRows=[near];context.allStores=[near];
 await context.executePeriodSearch('중앙로 10',context.startSearchTrace(),0,new AbortController());
 assert.deepEqual(results.at(-1),{text:'중앙로 10',codes:[]});
});

test('a selected provider location matches both address forms in the verified registry',async()=>{
 const road='서울 종로구 합성로 31',lot='서울 종로구 합성동 78-2';
 const byRoad=store('S990001','합성 도로명',road+' (합성건물)');
 const byLot=store('S990002','합성 지번',lot+', 2층');
 const other=store('S990003','합성 인접점','서울 종로구 합성로 310');
 const {context,selected}=fixture({rows:[other]});
 const generation='a'.repeat(64),version='b'.repeat(64);
 const registry=new Map([byRoad,byLot,other].map(row=>[row.customerCode,row]));
 const temporary=[],choices=[];
 Object.assign(context,{
   snapshotMeta:{sourceGeneration:generation},stageRegistrationOnly:()=>true,nationalRegistryPublished:()=>true,
   customerRegistry:{currentVersion:()=>version,operatingOnly:()=>false,isRetired:code=>code===other.customerCode},
   generalRegistryRows:registry,newAreaFullRegistry:{version,generation,codes:new Set(registry.keys())},
   newAreaCoordinate:point=>point,showVirtual:point=>temporary.push(point),
   showAddressCandidates:(rows,choose,_results,options)=>choices.push({rows,choose,options})
 });
 vm.runInContext(['verifiedSearchRegistry','providerAddressKeys','registeredProviderStores','finishAddress',
   'kakaoAddressForms','interactiveProviderPoint'].map(declaration).join('\n'),context);
 const result=context.interactiveProviderPoint({rows:[{x:'127.1',y:'37.5',road_address:{address_name:road},
   address:{address_name:lot},address_name:road,place_name:'합성건물'}],resolution:{kind:'CHOOSE'}},false);
 assert.equal(result.candidates[0].roadAddress,road);
 assert.equal(result.candidates[0].jibunAddress,lot);
 await context.finishAddress(result.candidates[0]);
 assert.deepEqual(Array.from(choices[0].rows,row=>row.customerCode),['S990001','S990002']);
 assert.equal(choices[0].options.mapPreview,false);
 assert.equal(selected.length,0);
 await choices[0].choose(choices[0].rows[1]);
 assert.equal(selected.at(-1).customerCode,'S990002');
 assert.equal(temporary.length,0);
 const exact=context.interactiveProviderPoint({rows:[{x:'127.1',y:'37.5',road_address_name:road,address_name:lot}],
   resolution:{kind:'EXACT'}},true);
 // A refreshed registry can remove one code without changing the provider result.
 context.generalRegistryRows=new Map([[byRoad.customerCode,byRoad],[other.customerCode,other]]);
 await context.finishAddress(exact);
 assert.equal(selected.at(-1).customerCode,'S990001');
 for(const address of ['서울 종로구 합성로 310','서울 종로구 합성로 32','합성로 31']){
   await context.finishAddress({...exact,address,roadAddress:address,jibunAddress:undefined});
   assert.equal(temporary.at(-1)?.address,address);
 }
 context.newAreaFullRegistry={...context.newAreaFullRegistry,version:'c'.repeat(64)};
 await context.finishAddress(exact);
 assert.equal(temporary.length,4);
 assert.equal(selected.length,2);
});

test('map gestures coalesce idle work and keep the out-of-filter selection in the address queue',async()=>{
 const selected=store('S990100','합성 선택점','',{vehicle:'223',lat:null,lng:null}),visible=store('S990101','합성 필터점','',{vehicle:'101'});
 const events=new Map(),frames=new Map(),renders=[],queues=[],distanceLayouts=[];
 let clears=0,gestures=0;
 const mapElement={dataset:{},replaceChildren(){},addEventListener(){}};
 let frameId=0;
 const c={
  primaryStartup:false,
  dateReady:true,mapInitializing:null,mapCamera:null,mapMoving:false,mapHandlers:[],mapGestureEvents:null,mapObserver:null,markerFrame:null,addressScheduleFrame:null,resizeFrame:null,temporaryRemoveFrame:null,AbortController,
  innerWidth:390,temporaryPins:new Map(),areaViewportDots:null,
  viewportMetrics:{idles:0,renders:0,skipped:0,cancelled:0},
  state:{mode:'BASE_60D',map:null,selected,currentRows:[visible]},
  document:{hidden:false,body:{dataset:{mapStaffState:'authenticated'}},addEventListener(){}},
  window:{KakaoMapsAdapter:{ready:async()=>{}},MapViewPolicy:{createCamera:()=>({userGesture(){gestures++;},dispose(){}})},addEventListener(){},dispatchEvent(){}},
  kakao:{maps:{Map:class {},LatLng:class {},event:{addListener:(_map,name,callback)=>events.set(name,callback)}}},
  $:()=>mapElement,performance:{mark(){}},CustomEvent:class {},loadBaseMap(){},positionTemporaryDistanceLabel:()=>distanceLayouts.push(true),positionTemporaryRemoveButtons(){},clearSelection(){clears++;},
  auditMapFrames(){},prepareStageSearchIndex(){},closeQuickRoute(){},openQuickRoute(){},searchTemporaryClick:null,
  setMapMessage:message=>assert.fail(message),
  requestAnimationFrame:callback=>{frames.set(++frameId,callback);return frameId;},
  cancelAnimationFrame:id=>frames.delete(id),
  renderStops:(rows,options)=>{assert.equal(options.fromIdle,true);return renders.push(rows)>0;},scheduleVisibleAddressRows:rows=>queues.push(rows),
 };
 function flushFrames(){
  while(frames.size){
   const [id,callback]=frames.entries().next().value;
   frames.delete(id);
   callback();
  }
 }
 vm.runInNewContext(['scheduleMapAddressWork','deferMapAddressWork','scheduleTemporaryRemoveButtons','cancelViewportRender','releaseMapHandlers','initMap'].map(declaration).join('\n'),c);
 assert(await c.initMap());
 events.get('idle')();
 events.get('dragstart')();
 flushFrames();
 assert.equal(renders.length,0);
 assert.equal(queues.length,0);
 assert.equal(distanceLayouts.length,0);
 events.get('idle')();
 events.get('idle')();
 flushFrames();
 assert.equal(renders.length,1);
 assert.equal(queues.length,1);
 assert.equal(distanceLayouts.length,1);
 assert.equal(queues[0][0],selected);
 assert(queues[0].includes(visible));
 // 직원 지도에서는 선택 항목과 화면 내 매장 모두 자동 주소 조회에서 제외한다.
 c.primaryStartup=true;
 c.scheduleMapAddressWork({advance:true});
 c.deferMapAddressWork();
 flushFrames();
 assert.equal(queues.length,1);
 c.primaryStartup=false;
 events.get('idle')();
 c.dateReady=false;
 flushFrames();
 assert.equal(renders.length,1);
 c.dateReady=true;
 events.get('idle')();
 c.state.map={};
 flushFrames();
 assert.equal(renders.length,1);
 events.get('idle')();
 const oldGestures=gestures;
 events.get('dragstart')();
 events.get('zoom_start')();
 events.get('click')();
 flushFrames();
 assert.equal(renders.length,1);
 assert.equal(gestures,oldGestures);
 assert.equal(clears,0);
});

test('an exact address can reuse its active pin without another lookup',()=>{
 const point=store('','합성 주소','서울 종로구 합성로 71',{coordinateSource:'OFFICIAL_PUBLIC_BUILDING'});
 const allStores=[point],expected=new Map();
 const scope={performance,state:{virtual:point},dateReady:true,mapMoving:false,allStores,temporaryDetailPoint:point,
  Phase2bUi:globalThis.Phase2bUi,primaryStartup:false,newAreaFullRegistry:null,temporaryPins:new Map(),
  searchNeighborhood:{point,sourceRows:allStores,paintedView:'same viewport',paintedCount:2,filterKey:'ALL',cameraInteraction:0},
  periodSelectionCache:{key:'ALL'},mapCamera:{interaction:()=>0,focusState:()=>({state:'centered'})},
  NewAreaRequests:{cachedStageAddress:()=>({status:'OFFICIAL',point})},snapshotMeta:{sourceGeneration:'a'.repeat(64)},
  searchPinView:()=> 'same viewport',visibleSearchPin:()=>true,invalidateUnifiedSearch(){},cancelAddressLookup(){},closeUnifiedSearchResults(){},setSearchState(){}
 };
 const reuse=vm.runInNewContext(['unifiedAddressQuery','completeAddressRegion','normalizeSearchAddress',
  'verifiedSearchRegistry','reuseVisibleAddressSearch'].map(declaration).join('\n')+'\nreuseVisibleAddressSearch',scope);
 const trace={count:(key,value)=>expected.set(key,value),record:key=>expected.set(key,true),finish:key=>expected.set('kind',key)};
 assert.equal(reuse(point.address,trace),true);
 assert.equal(expected.get('nearbyShown'),2);
 assert.equal(expected.get('visiblePin'),true);
 scope.searchPinView=()=> 'changed viewport';
 assert.equal(reuse(point.address,trace),false);
 scope.searchPinView=()=> 'same viewport';
 scope.mapCamera.interaction=()=>1;
 assert.equal(reuse(point.address,trace),false);
 scope.mapCamera.interaction=()=>0;
 scope.NewAreaRequests.cachedStageAddress=()=>null;
 assert.equal(reuse(point.address,trace),false);
 point.coordinateSource='KAKAO_ADDRESS_TEMPORARY';
 scope.window={KAKAO_MAP_CONFIG:{allowExternalAddressLookup:true}};
 scope.performance={now:()=>500};
 assert.equal(reuse(point.address,trace),false);
 point.kakaoAddressCheck={sourceGeneration:scope.snapshotMeta.sourceGeneration,expiresAt:1000};
 assert.equal(reuse(point.address,trace),true);
 scope.temporaryDetailPoint=null;
 let reopenedWithoutMoving=false;
 scope.openTemporaryPin=(target,{keepViewport,focus})=>{reopenedWithoutMoving=target===point&&keepViewport&&!focus;};
 assert.equal(reuse(point.address,trace),true);
 assert.equal(reopenedWithoutMoving,true);
 scope.temporaryDetailPoint=point;
 scope.performance.now=()=>1000;
 assert.equal(reuse(point.address,trace),false);
 scope.performance.now=()=>500;
 scope.snapshotMeta.sourceGeneration='b'.repeat(64);
 assert.equal(reuse(point.address,trace),false);
 scope.snapshotMeta.sourceGeneration=point.kakaoAddressCheck.sourceGeneration;
 scope.searchPinView=()=> 'mobile search drawer changed the viewport';
 scope.state.map={};
 point.temporaryKey='exact-address-pin';
 scope.temporaryPins=new Map([[point.temporaryKey,{point}]]);
 let refocused=false;
 scope.openTemporaryPin=(target,options)=>{refocused=target===point&&options.focus&&options.trace===trace;};
 assert.equal(reuse(point.address,trace),true);
 assert.equal(refocused,true);
 refocused=false;
 scope.state.virtual=null;
 assert.equal(reuse(point.address,trace),true);
 assert.equal(refocused,true);
 scope.temporaryPins.clear();
 assert.equal(reuse(point.address,trace),false);
});

test('search address normalization preserves building numbers and province aliases',()=>{
 const {context:c}=fixture();
 assert.equal(c.normalizeSearchAddress('서울특별시 강남구 합성로 14 (합성동)'),c.normalizeSearchAddress('서울 강남구 합성로14'));
 assert.equal(c.normalizeSearchAddress('전북특별자치도 군산시 시험길 5-6'),c.normalizeSearchAddress('전북 군산시 시험길5-6'));
 assert.notEqual(c.normalizeSearchAddress('서울 합성로 5-6'),c.normalizeSearchAddress('서울 합성로 56'));
});
test('normal-map fallback sends the base address while preserving the typed text', async () => {
 const f=fixture({stageAddress:async()=>({status:'STORED_REGISTRY_UNAVAILABLE'})});
 const raw='부산 영도구 동삼로 56 （동삼동, 합성타워）';
 f.node('#query').value=raw;
 await f.context.searchPeriod(raw);
 assert.equal(decodeURIComponent(f.queries[0].options.headers['x-map-customer-query']),'부산 영도구 동삼로 56');
 assert.equal(f.node('#query').value,raw);
});
test('a complete road or lot address with a current protected miss skips live Customer and repeated official lookup', async () => {
 const generation='a'.repeat(64), queries=[];
 const f=fixture({stageAddress:async(query,value)=>{
   assert.equal(value,generation);
   queries.push(query);
   return {status:'ADDRESS_NOT_MATCHED'};
 }});
 f.context.snapshotMeta={sourceGeneration:generation};
 for(const raw of ['서울 중구 시험로30 (시험동, 시험빌딩) 3층','경기 김포시 시험면 시험리 12-3']){
   f.node('#query').value=raw;
   await f.context.searchPeriod(raw);
   assert.equal(f.fallback.at(-1)?.text,raw);
   assert.equal(f.fallback.at(-1)?.options.stageAddressStatus,'ADDRESS_NOT_MATCHED');
   assert.notEqual(f.fallback.at(-1)?.options.customerMatchState,'NOT_IN_MASTER');
   assert.equal(f.node('#query').value,raw);
 }
 assert.equal(queries.length,2);
 assert.equal(f.queries.length,0);
});

test('Stage requests stored evidence before sending only the verified miss to the common provider path',async()=>{
 const generation='a'.repeat(64),query='서울 중구 합성로 21';
 const f=fixture({stageAddress:async(_query,_generation,options)=>{
   assert.equal(options.external,undefined);
   options.onTiming({officialLookupMs:0.08,customerLookupMs:0.1});
   return {status:'ADDRESS_NOT_MATCHED',state:'SOURCE_NOT_COVERED'};
 }});
 f.context.snapshotMeta={sourceGeneration:generation};
 f.context.window.KAKAO_MAP_CONFIG={allowExternalAddressLookup:true};
 await f.context.searchPeriod(query);
 assert.equal(f.queries.length,0);
 assert.equal(f.fallback.length,1);
 assert.equal(f.fallback[0].options.stageAddressStatus,'ADDRESS_NOT_MATCHED');
});

test('the cold national registry preserves exact matches and resolves only a true miss through one protected request',async()=>{
 const generation='a'.repeat(64);
 const road='서울 종로구 합성로 14-1';
 const lot='경기도 김포시 시험면 시험리 산 5-6';
 const rows=[
   store('S995000','원문','서울특별시 종로구 합성로１４-１ (합성동)'),
   store('S995001','다른 번지','서울 종로구 합성로 14'),
   store('S995002','동일 주소','서울 종로구 합성로14-1'),
   store('S995003','이전 주소','경기 김포시 시험면 새주소로 2',{jibunAddress:lot,addressChanged:true}),
   store('S995004','지번 별칭','경기 김포시 시험면 시험로 14',{jibunAddress:lot,staffRegistrationOnly:true})
 ];
 const external={documents:[{x:'127.1',y:'37.5'}],resolution:{kind:'EXACT'}}, requests=[];
 const f=fixture({rows,stageAddress:async(query,version,options)=>{
   requests.push({query,version,external:options.external});
   return {status:'ADDRESS_NOT_MATCHED',external};
 }});
 const c=f.context;
 c.snapshotMeta={sourceGeneration:generation};
 c.customerRegistry={currentVersion:()=>generation,operatingOnly:()=>false};
 c.generalRegistryRows=new Map(rows.map(row=>[row.customerCode,row]));
 c.stageRegistrationOnly=()=>true;
 c.window.KAKAO_MAP_CONFIG={allowExternalAddressLookup:true};
 const matched=async(address)=>Array.from(await c.findStoredSearchRows(address),row=>row.customerCode);
 const cold=[[road,await matched(road)],[lot,await matched(lot)]];
 assert.deepEqual(cold.map(([,codes])=>codes),[['S995000','S995002'],['S995004']]);
 assert.equal(c.searchIndex,null);
 await c.searchPeriod(lot);
 assert.equal(f.selected.at(-1)?.customerCode,'S995004');
 const miss='서울 종로구 합성로 141';
 await c.searchPeriod(miss);
 assert.deepEqual(requests,[{query:miss,version:generation,external:undefined}]);
 assert.equal(f.fallback.at(-1)?.options.externalEvidence,external);
 assert.equal(c.searchIndex,null);
 c.getSearchIndex();
 for(const [address,codes] of cold)assert.deepEqual(await matched(address),codes);
});

test('existing local addresses cannot confuse building 14 with 140 or 14-1',()=>{
 const rows=[store('S990001','합성 다른건물','서울 종로구 합성로 140'),store('S990002','합성 다른번지','서울 종로구 합성로 14-1')],{context:c}=fixture({rows});
 assert.equal(c.rankSearchRows('서울특별시 종로구 합성로 14').length,0);
});

test('a retired customer cannot reappear from the retained address hash or the protected fallback',async()=>{
 const retired=store('S995011','합성 폐점',''), active=store('S995012','합성 활성','');
 const hash='a'.repeat(64);
 retired.originalAddressHash=hash;active.originalAddressHash=hash;
 const f=fixture({rows:[retired,active],remote:async()=>({data:[retired]})});
 f.context.customerRegistry={currentVersion:()=>'',isRetired:code=>code===retired.customerCode};
 assert.deepEqual(Array.from(f.context.stageAddressHashMatches([retired,active],hash),r=>r.customerCode),[active.customerCode]);
 assert.equal(f.context.selectUnifiedSearchStore(retired),false);
 await f.context.searchPeriod(retired.customerCode);
 assert.equal(f.selected.length,0);
});

test('local names and preserved addresses avoid the live Customer reader',async()=>{
 const row=store('S990201','합성 로컬 매장','');
 const f=fixture({rows:[row],stageAddress:async()=>({status:'STORED',customerCodes:[row.customerCode]})});
 await f.context.searchPeriod(row.customerName);
 await f.context.searchPeriod('서울 합성구 보호로 5');
 assert.deepEqual(f.selected.map(result=>result.customerCode),[row.customerCode,row.customerCode]);
 assert.equal(f.queries.length,0);
});

test('approved keyword search preserves exact customer matches and carries partial matches into the same picker',async()=>{
 const registered=store('S990080','합성역 매장','서울 합성구 역앞길 10');
 const fixtureWithPlaces=remote=>{
  const f=fixture({rows:[registered],remote});
  f.context.window.KAKAO_MAP_CONFIG={allowExternalAddressLookup:true,allowExternalPlaceLookup:true};
  return f;
 };
 const hit=fixtureWithPlaces(()=>assert.fail('exact registered searches use local records'));
 await hit.context.searchPeriod(registered.customerCode);
 await hit.context.searchPeriod(registered.customerName);
 assert.deepEqual(hit.selected.map(row=>row.customerCode),[registered.customerCode,registered.customerCode]);
 assert.equal(hit.fallback.length,0);

 const partial=fixtureWithPlaces(async()=>({data:[registered],meta:{customerMatchVerified:true}}));
 await partial.context.searchPeriod('합성역');
 assert.equal(partial.selected.length,0);
 assert.equal(partial.fallback[0].options.registeredMatches[0].customerCode,registered.customerCode);
 assert.equal(partial.fallback[0].options.customerMatchState,'UNCONFIRMED');
});

// The station suffix takes the broad-location path (4d500d8c). Exercise
// the deferred matcher, then separately check ordinary partial keywords.
test('primary station searches resolve the original query locally for complete, partial and pinned registries',async()=>{
 for(const mode of ['complete','partial','pinned','unpinned']){
  const pinned=mode==='pinned',operating=pinned||mode==='unpinned';
  const registered=store(operating?'S990086':'S990085','합성역 매장','서울 합성구 역앞길 20');
  const f=fixture({rows:[registered]});
  let fullReads=0;
  Object.assign(f.context,{primaryStartup:true,nationalRegistryPublished:()=>true,nationalRegistrySource:'VERIFIED',
   document:{body:{dataset:{mapStaffState:'authenticated'}}},initialRequestId:1,
   customerRegistry:{currentVersion:()=> 'c'.repeat(64),operatingOnly:()=>operating,merge:rows=>rows,
    summary:()=>({status:'ready',complete:mode==='complete'})},
   loadVerifiedRegisteredMap:async()=>{fullReads++;}});
  if(pinned)f.context.generalRegistryRows.set(registered.customerCode,registered);
  f.context.window.KAKAO_MAP_CONFIG={allowExternalAddressLookup:true,allowExternalPlaceLookup:true};
  await f.context.searchPeriod('합성역');
  assert.equal(f.fallback.length,1,mode);
  assert.equal(f.fallback[0].text,'합성역',mode);
  const matches=await f.fallback[0].options.findLocalCandidates();
  assert.deepEqual(Array.from(matches,row=>row.customerCode),[registered.customerCode],mode);
  assert.equal(f.selected.length,0,mode);
  assert.equal(f.queries.length,0,mode);
  assert.equal(fullReads,0,mode);
 }
});

test('primary keyword searches reuse only a complete ready national registry before requesting places',async()=>{
 const registered=store('S990085','합성역 매장','서울 합성구 역앞길 20');
 for(const complete of [true,false]){
  const f=fixture({rows:[registered],remote:async()=>({data:[],meta:{customerMatchVerified:true}})});
  Object.assign(f.context,{primaryStartup:true,nationalRegistryPublished:()=>true,
   customerRegistry:{currentVersion:()=> 'registry',operatingOnly:()=>false,merge:rows=>rows,summary:()=>({status:'ready',complete})}});
  f.context.window.KAKAO_MAP_CONFIG={allowExternalAddressLookup:true,allowExternalPlaceLookup:true};
  // A local name would bypass the keyword picker. Use a partial place
  // keyword from this same shop's address without a broad-location suffix.
  await f.context.searchPeriod('역앞');
  assert.equal(f.queries.length,complete?0:1);
  assert.equal(f.fallback[0].options.registeredMatches[0].customerCode,registered.customerCode);
 }
});

test('a first keyword search resolves unpinned matches via targeted rows without a full download',async()=>{
 const registered=store('S990086','합성역 매장','서울 합성구 역앞길 20');
 const version='c'.repeat(64);
 for(const available of [true,false]){
  // 69f2b15b replaced the single full registry read for a missing match
  // with one targeted row in the verified keyword response.
  const f=fixture({rows:available?[registered]:[],remote:async()=>({ok:true,data:{version,
   customerCodes:[registered.customerCode],rows:available?[]:[registered]}})});
  let fullReads=0,operating=true,targetedRows=0;
  const parseTargeted=f.context.targetedSearchRow;
  f.context.targetedSearchRow=row=>{targetedRows++;return parseTargeted(row);};
  Object.assign(f.context,{primaryStartup:true,nationalRegistryPublished:()=>true,nationalRegistrySource:'VERIFIED',
   document:{body:{dataset:{mapStaffState:'authenticated'}}},initialRequestId:1,
   customerRegistry:{currentVersion:()=>version,operatingOnly:()=>operating,merge:rows=>rows,summary:()=>({status:'ready',complete:!operating})},
   loadVerifiedRegisteredMap:async()=>{fullReads++;operating=false;}});
  if(available)f.context.generalRegistryRows.set(registered.customerCode,registered);
  f.context.window.KAKAO_MAP_CONFIG={allowExternalAddressLookup:true,allowExternalPlaceLookup:true};
  await f.context.searchPeriod('역앞');
  assert.equal(targetedRows,available?0:1);
  assert.equal(fullReads,0);
  assert.equal(f.queries.length,1);
  assert.equal(f.queries[0].options.headers['x-map-known-registry'],version);
  assert.equal(f.queries[0].options.headers['x-map-customer-rows'],'1');
  assert.equal(f.fallback[0].options.registeredMatches[0].customerCode,registered.customerCode);
 }
});

test('keyword lookup can use a separate approved source after a temporary Customer error but not after access, conflict or quota errors',async()=>{
 for(const status of [401,403,409,429,503]){
  const f=fixture({remote:async()=>{throw Object.assign(Error('CUSTOMER_SEARCH_UNAVAILABLE'),{status});}});
  f.context.window.KAKAO_MAP_CONFIG={allowExternalAddressLookup:true,allowExternalPlaceLookup:true};
  await f.context.searchPeriod('합성 아파트');
  assert.equal(f.fallback.length,[401,403].includes(status)?0:1);
  if(f.fallback.length){
   assert.equal(f.fallback[0].options.lookupAllowed,status===503);
   assert.equal(f.fallback[0].options.customerMatchState,'UNCONFIRMED');
  }
 }
});

test('without the national registry a cold address still overlaps protected lookup and prefers the local match',async()=>{
 const row=store('S990209','합성 등록 매장','서울 종로구 합성로 71');
 let calls=0,requestSignal;
 const f=fixture({rows:[row],stageAddress:(_query,_generation,{signal})=>{
   calls++; requestSignal=signal;
   return new Promise(resolve=>signal.addEventListener('abort',()=>resolve(null),{once:true}));
 }});
 f.context.snapshotMeta={sourceGeneration:'a'.repeat(64)};
 f.context.customerRegistry={currentVersion:()=> 'registry-v1',merge:rows=>rows,operatingOnly:()=>false};
 await f.context.searchPeriod(row.address);
 assert.equal(calls,1);
 assert.equal(requestSignal.aborted,true);
 assert.equal(f.selected[0]?.customerCode,row.customerCode);
 assert.equal(f.fallback.length,0);
 await f.context.searchPeriod(row.address);
 assert.equal(calls,1,'the loaded local index needs no protected request');
});

test('Stage prepares the address index in idle slices and discards it after the registry changes',async()=>{
 const row=store('S990251','합성 준비 매장','서울 종로구 합성로 251'), callbacks=[];
 const f=fixture({rows:[row],stageAddress:async()=>assert.fail('warm stored search must stay local')});
 const c=f.context;
 c.snapshotMeta={sourceGeneration:'a'.repeat(64)};
 c.customerRegistry={currentVersion:()=> 'registry-v1',operatingOnly:()=>false};
 c.stageRegistrationOnly=()=>true;
 c.document={hidden:false,body:{dataset:{mapStaffState:'authenticated'}}};
 c.mapMoving=true;
 c.window.requestIdleCallback=callback=>callbacks.push(callback);
 c.generalRegistryRows.set(row.customerCode,row);
 c.prepareStageSearchIndex();
 callbacks.shift()({timeRemaining:()=>20});
 assert.equal(c.searchIndex,null);
 assert.equal(callbacks.length,1);
 c.mapMoving=false;
 callbacks.shift()({timeRemaining:()=>20});
 assert.equal(c.searchIndex.records.size,1);
 await c.searchPeriod(row.address);
 assert.equal(f.selected[0]?.customerCode,row.customerCode);
 assert.equal(JSON.parse(f.node('#map').dataset.searchMetrics).localIndexReady,true);
 c.generalRegistryRows=new Map();
 assert.equal(c.searchIndexCurrent(c.searchIndex),false);
 c.prepareStageSearchIndex();
 c.snapshotMeta={sourceGeneration:'b'.repeat(64)};
 callbacks.shift()({timeRemaining:()=>20});
 assert.equal(c.pendingSearchIndex,null);
 assert.equal(c.getSearchIndex().records.size,0);
});

test('a sealed Stage address uses the generation-bound index without rebuilding the name index',async()=>{
 const row=store('S990202','합성 보존 매장',''),generation='a'.repeat(64);
 const f=fixture({rows:[row],stageAddress:async(_query,value)=>{
   assert.equal(value,generation);
   return {status:'STORED',customerCodes:[row.customerCode]};
 }});
 f.context.snapshotMeta={sourceGeneration:generation};
 await f.context.searchPeriod('서울 합성구 보호로 6');
 assert.equal(f.selected[0]?.customerCode,row.customerCode);
 assert.equal(f.context.searchIndex,null);
 assert.equal(f.queries.length,0);
});

test('expired Stage evidence is surfaced instead of falling through to live or external search',async()=>{
 const f=fixture({stageAddress:async()=>{throw Object.assign(Error('STAGE_BATCH_GENERATION_CHANGED'),{status:409,code:'STAGE_BATCH_GENERATION_CHANGED'});}});
 await f.context.searchPeriod('서울 합성구 보호로 6');
 assert.equal(f.context.lastStatus,'STAGE_BATCH_GENERATION_CHANGED');
 assert.equal(f.queries.length,0);assert.equal(f.fallback.length,0);
});

test('a stored generation conflict resolves once on the newer generation before any external address request',async()=>{
 const first='a'.repeat(64),next='b'.repeat(64),reads=[];
 const f=fixture({stageAddress:async(_query,generation)=>{
   reads.push(generation);
   if(generation===first)throw Object.assign(Error('STAGE_BATCH_GENERATION_CHANGED'),{status:409,code:'STAGE_BATCH_GENERATION_CHANGED'});
   return {status:'ADDRESS_NOT_MATCHED',state:'SOURCE_NOT_COVERED'};
 }});
 f.context.snapshotMeta={sourceGeneration:first};
 f.context.pollGeneralSnapshot=async()=>{f.context.snapshotMeta={sourceGeneration:next};};
 await f.context.searchPeriod('서울 종로구 합성로 14');
 assert.deepEqual(reads,[first,next]);
 assert.equal(f.fallback.length,1);
 assert.equal(f.fallback[0].options.stageAddressStatus,'ADDRESS_NOT_MATCHED');
});

test('a code missing from the restoring Stage snapshot waits for the verified registry',async()=>{
 const row=store('S990204','합성 복원 매장','');
 const f=fixture({stageAddress:async()=>{throw Error('unexpected address lookup');}});
 f.context.snapshotRetryAfter=2000;
 f.context.waitForSearchSnapshot=async()=>{
   f.context.coordinateByCode.set(row.customerCode,row);
   f.context.snapshotRetryAfter=0;
 };
 await f.context.searchPeriod(row.customerCode);
 assert.equal(f.selected[0]?.customerCode,row.customerCode);
 assert.equal(f.queries.length,0);
});

test('an exact sealed address hash uses authorized in-memory rows while changes fall back to the server',async()=>{
 const hash='b'.repeat(64),row=store('S990203','합성 해시 매장','',{originalAddressHash:hash});
 let requests=0;
 const f=fixture({rows:[row],stageAddress:async()=>{requests++;return {status:'STORED',customerCodes:[row.customerCode]};}});
 f.context.snapshotMeta={sourceGeneration:'a'.repeat(64)};
 f.context.window.MapCustomerRegistry={addressHash:async()=>hash};
 await f.context.searchPeriod('서울 합성구 보호로 7');
 assert.equal(f.selected[0]?.customerCode,row.customerCode);
 assert.equal(requests,0);
 f.context.storesByCode.set(row.customerCode,{...row,currentAddressHash:'c'.repeat(64)});
 await f.context.searchPeriod('서울 합성구 보호로 7');
 assert.equal(requests,1);
 assert.equal(f.selected.length,1,'the prior address response cannot select the changed customer');
 assert.match(f.context.lastStatus,/주소가 변경/);
});

test('exact customer selects existing manual overlay without a remote lookup or source mutation',async()=>{
 const row=store('S990001','합성 수동점','서울 합성구 시험로 1'),before=JSON.stringify(row);
 const f=fixture({rows:[row],manual:r=>{if(r.customerCode==='S990001'){r.lat=37.6;r.lng=127.2;r.coordinateSource='MANUAL_PIN';}}});
 await f.context.searchPeriod('s990001');
 assert.equal(f.queries.length,0);assert.equal(f.selected.length,1);assert.equal(f.selected[0].lat,37.6);assert.equal(f.selected[0].coordinateSource,'MANUAL_PIN');assert.equal(JSON.stringify(row),before);assert.equal(f.context.state.currentRows.length,1);assert.equal(f.node('#results').hidden,true);
});

test('unlocated existing customer opens existing detail with no invented location',async()=>{
 const f=fixture({rows:[store('B990002','합성 미확인점','서울 시험구 미확인로 2',{lat:null,lng:null})]});
 await f.context.searchPeriod('B990002');assert.equal(f.selected[0].lat,null);assert.equal(f.selected[0].lng,null);assert.match(f.context.lastStatus,/좌표 미확인/);assert.equal(f.fallback.length,0);
});

test('duplicate names expose one candidate per customer and close after choosing',async()=>{
 const rows=[store('S990003','합성 같은점','서울 합성구 시험로 3'),store('S990004','합성 같은점','서울 합성구 시험로 4')];
 const f=fixture({rows,remote:async()=>({data:[rows[0],rows[0],rows[1]]})});await f.context.searchPeriod('합성 같은점');
 assert.equal(f.selected.length,0);assert.equal(f.node('#results').buttons.length,2);f.node('#results').buttons[1].onclick();assert.equal(f.selected[0].customerCode,'S990004');assert.equal(f.node('#results').hidden,true);assert.equal(f.node('#results').html,'');
});

test('same-building customers retain separate codes and detail addresses',async()=>{
 const rows=[store('S990005','합성 입점A','서울특별시 합성구 테스트로 5',{detailAddress:'1층'}),store('S990006','합성 입점B','서울특별시 합성구 테스트로 5',{detailAddress:'2층'})];
 const f=fixture({rows});await f.context.searchPeriod('서울 합성구 테스트로5');assert.equal(f.node('#results').buttons.length,2);f.node('#results').buttons[0].onclick();assert.equal(f.selected[0].customerCode,'S990005');assert.equal(f.selected[0].detailAddress,'1층');assert.equal(f.context.state.currentRows.length,2);
});

test('private address match is accepted when the public result omits its address',async()=>{
 const row=store('S990007','합성 비공개주소점','');
 const f=fixture({rows:[row],remote:async()=>({data:[{customerCode:row.customerCode,customerName:row.customerName}],meta:{matchedBy:'ADDRESS'}})});
 await f.context.searchPeriod('서울 합성구 비공개로 7');assert.equal(f.selected[0].customerCode,row.customerCode);assert.equal(f.selected[0].lat,row.lat);assert.equal(f.fallback.length,0);assert.equal(f.queries[0].options.ttl,0);
});

test('Customer failure cannot declare a new customer and does not disable an independently approved address lookup',async()=>{
 const f=fixture({remote:async()=>{throw Object.assign(Error('SOURCE_UNAVAILABLE'),{status:503});}});
 await f.context.searchPeriod('서울 합성구 미등록로 8');assert.equal(f.selected.length,0);assert.equal(f.fallback.length,1);assert.equal(f.fallback[0].options.lookupAllowed,true);assert.equal(f.fallback[0].options.customerMatchState,'UNCONFIRMED');
});

test('verified empty lookup and unverified empty lookup preserve distinct customer states',async()=>{
 for(const verified of [false,true]){const f=fixture({remote:async()=>({data:[],meta:{customerMatchVerified:verified}})});await f.context.searchPeriod('서울 합성구 새주소로 9');assert.equal(f.fallback[0].options.lookupAllowed,true);assert.equal(f.fallback[0].options.customerMatchState,verified?'NOT_IN_MASTER':'UNCONFIRMED');}
});

test('unknown exact customer code cannot become an address pin or a prefix-code match',async()=>{
 const f=fixture({remote:async()=>({data:[store('S9900100','합성 다른코드','서울 시험로 10')]})});await f.context.searchPeriod('S990010');assert.equal(f.selected.length,0);assert.equal(f.fallback.length,0);assert.match(f.context.lastStatus,/고객코드/);
});

test('a late prior search cannot overwrite the newer selection',async()=>{
 let release;const f=fixture({remote:async q=>q==='옛검색'?new Promise(r=>release=r):({data:[store('S990012','합성 최신검색','서울 시험로 12')]})});
 const old=f.context.searchPeriod('옛검색');const oldSignal=f.context.unifiedSearchController.signal;await new Promise(setImmediate);assert.equal(typeof release,'function');await f.context.searchPeriod('최신검색');assert.equal(oldSignal.aborted,true);release({data:[store('S990011','합성 옛검색','서울 시험로 11')]});await old;assert.deepEqual(f.selected.map(r=>r.customerCode),['S990012']);
});

test('address-change conflict never reuses the previous customer location',async()=>{
 const local=store('S990013','합성 주소변경점','');
 const f=fixture({rows:[local],remote:async()=>({data:[{customerCode:local.customerCode,customerName:local.customerName,addressChanged:true,coordinateStatus:'CONFLICT',lat:null,lng:null}]})});
 await f.context.searchPeriod('서울 합성구 변경주소로 13');assert.equal(f.selected[0].lat,null);assert.equal(f.selected[0].lng,null);assert.equal(local.lat,37.5);
});

test('a previously loaded manual projection cannot reapply after a verified address conflict',async()=>{
 const f=fixture({remote:async()=>({data:[store('S990016','합성 수동주소변경점','',{coordinateStatus:'CONFLICT'})]}),manual:r=>{r.lat=37.6;r.lng=127.2;r.coordinateSource='MANUAL_PIN';r.coordinateStatus='CONFIRMED';delete r.resolutionStatus;}});
 await f.context.searchPeriod('S990016');const row=f.selected[0];assert.equal(row.lat,null);
 f.context.window.MapManualPins.apply(row);assert.equal(row.lat,37.6);
 f.context.applyUnifiedSearchCoordinateGuard(row);assert.equal(row.lat,null);assert.equal(row.lng,null);assert.equal(row.resolutionStatus,'ADDRESS_CHANGED_REVIEW_REQUIRED');
});

test('zero and swapped coordinates are never selected as valid points',async()=>{
 for(const [lat,lng] of [[0,0],[127,37.5]]){const f=fixture({remote:async()=>({data:[store('S990014','합성 잘못된점','',{lat,lng})]})});await f.context.searchPeriod('S990014');assert.equal(f.selected[0].lat,null);assert.equal(f.selected[0].lng,null);}
});

test('optional master enrichment does not delay existing customer selection',async()=>{
 const f=fixture({rows:[store('S990015','합성 즉시선택','서울 시험로 15')]});f.context.loadBaseVehicles=()=>new Promise(()=>{});await f.context.searchPeriod('S990015');assert.equal(f.selected.length,1);
});

test('clear search closes the detail and clears temporary pins while preserving center and vehicles',()=>{
 const f=fixture();f.node('#query').value='기존 입력';f.node('#results').innerHTML='<button data-result="0">기존후보</button>';f.context.clearUnifiedSearch();assert.equal(f.node('#query').value,'');assert.equal(f.node('#results').hidden,true);assert.equal(f.node('#results').html,'');assert.equal(f.resets,0);assert.equal(f.tempClears,1);assert.equal(f.context.state.centerFilter,'osan');assert.deepEqual(f.context.state.selectedVehicles,['101','122']);
});


test('manual projection refresh preserves an already verified search address conflict',()=>{
 const f=fixture({manual:r=>{r.lat=37.6;r.lng=127.2;r.coordinateStatus='CONFIRMED';delete r.resolutionStatus;}});
 Object.assign(f.context,{indexedRows:null,pointIndex:null,liveAddressLocations:null,refreshCoordinateEvidence(){},cancelManualRoadRoute(){},loadBaseMap:async()=>{}});
 f.context.window.dispatchEvent=()=>{};
 f.context.state.selected={customerCode:'S990017',searchAddressConflict:true,lat:null,lng:null};
 const start=source.indexOf('refreshManualCoordinates(){'),end=source.indexOf('},',start)+1;
 vm.runInContext('({'+source.slice(start,end)+'}).refreshManualCoordinates()',f.context);
 assert.equal(f.context.state.selected.lat,null);assert.equal(f.context.state.selected.lng,null);assert.equal(f.context.state.selected.resolutionStatus,'ADDRESS_CHANGED_REVIEW_REQUIRED');
});
test('partial registered addresses match the full building number and district without a remote search', async()=>{
 const rows=[
   store('S995111','충주 매장','충청북도 충주시 남산로 73 (용산동)'),
   store('S995112','다른 건물','충북 충주시 남산로 73-1'),
   store('S995113','다른 도로','충북 충주시 새남산로 73'),
   store('S995114','다른 지역','충북 영동군 남산로 73'),
 ];
 const f=fixture({rows,stageAddress:async()=>assert.fail('registered address should stay local')});
 f.context.snapshotMeta={sourceGeneration:'a'.repeat(64)};
 f.context.customerRegistry={currentVersion:()=> 'test-registry',operatingOnly:()=>false};
 f.context.stageRegistrationOnly=()=>true;
 f.context.generalRegistryRows=new Map(rows.map(row=>[row.customerCode,row]));
 await f.context.searchPeriod('충주시 남산로 73');
 assert.equal(f.selected.at(-1)?.customerCode,'S995111');
 f.context.getSearchIndex();
 await f.context.searchPeriod('충주시 남산로 73-1');
 assert.equal(f.selected.at(-1)?.customerCode,'S995112');
 await f.context.searchPeriod('남산로 73');
 assert.deepEqual(f.node('#results').buttons.map(button=>button.dataset.result),['0','1']);
 assert.equal(f.queries.length,0);
});

test('primary combines the approved external lookup and protected evidence only after a local miss', async()=>{
 const generation='a'.repeat(64), query='충북 충주시 외부로 80';
 const evidence={documents:[{x:'127.1',y:'37.5'}],resolution:{kind:'EXACT'}};
 const requests=[];
 const f=fixture({stageAddress:async(_query,version,options)=>{
   requests.push([version,options.external]);
   return {status:'ADDRESS_NOT_MATCHED',external:evidence};
 }});
 f.context.primaryStartup=true;
 f.context.snapshotMeta={sourceGeneration:generation};
 f.context.window.KAKAO_MAP_CONFIG={allowExternalAddressLookup:true,allowExternalBatchAddressLookup:true};
 await f.context.searchPeriod(query);
 assert.deepEqual(requests,[[generation,'resolve']]);
 assert.equal(f.fallback.at(-1)?.options.externalEvidence,evidence);
 assert.equal(f.queries.length,0);
});
test('local multiword and collapsed store names show selectable rows before protected or external lookup',async()=>{
 const rows=[store('S991101','할맥 서울건대역점','서울 광진구 합성로 10'),
   store('S991102','할맥 서울건대점','서울 광진구 합성로 20'),
   store('S991103','와플샵 검암점','인천 서구 합성로 10')];
 const f=fixture({rows,remote:async()=>assert.fail('already installed store names must not use a remote lookup')});
 Object.assign(f.context,{primaryStartup:true,nationalRegistryPublished:()=>true});
 f.context.window.OpsmapAdministrativeRegions={possible:()=>true,match:async()=>assert.fail('known store names come before region lookup')};
 vm.runInContext(declaration('executePeriodSearch'),f.context);
 for(const [query,expected] of [['할맥 건대',2],['할맥 건대역점',1],['할맥 서울건대',2],
   ['와플샵검암점',1],['와플샵검암',1],['와플샵 검암',1]]){
  await f.context.executePeriodSearch(query,f.context.startSearchTrace(),0,new AbortController());
  assert.equal(f.node('#results').buttons.length,expected,query);
 }
 assert.equal(f.selected.length,0);
 assert.equal(f.queries.length,0);
 assert.equal(f.fallback.length,0);
});

test('first search reuses the installed startup rows instead of calling customer search',async()=>{
 const f=fixture({remote:async()=>assert.fail('startup lookup must not use customer search')});
 const c=f.context;
 const row=store('S991103','Waffle Geomam','Incheon');
 const events=new EventTarget();
 Object.assign(c,{primaryStartup:true,dateReady:false,clearTimeout,setTimeout});
 c.window.addEventListener=events.addEventListener.bind(events);
 c.window.removeEventListener=events.removeEventListener.bind(events);
 c.window.OpsmapAdministrativeRegions={possible:()=>false};
 vm.runInContext(declaration('executePeriodSearch'),c);
 const pending=c.executePeriodSearch('Waffle Geomam',c.startSearchTrace(),0,new AbortController());
 assert.equal(f.node('#results').buttons?.length??0,0);
 c.generalRegistryRows.set(row.customerCode,row);
 events.dispatchEvent(new Event('map-stores-replaced'));
 await pending;
 assert.equal(f.node('#results').buttons.length,1);
 assert.equal(f.queries.length,0);
});

test('a compact authenticated result can be selected before the full snapshot arrives',async()=>{
 const f=fixture({remote:async()=>assert.fail('compact results must not use a second lookup')});
 const c=f.context;
 const row=store('S991104','Waffle Geomam','Incheon',{initialSearchRow:true,lat:null,lng:null});
 const events=new EventTarget();
 Object.assign(c,{primaryStartup:true,dateReady:false,loadInitialNameIndex:async()=>[row],applyUnifiedSearchCoordinateGuard:()=>{}});
 c.window.addEventListener=events.addEventListener.bind(events);
 c.window.removeEventListener=events.removeEventListener.bind(events);
 c.window.OpsmapAdministrativeRegions={possible:()=>false};
 vm.runInContext(declaration('executePeriodSearch'),c);
 const controller=new AbortController();
 await c.executePeriodSearch('Waffle Geomam',c.startSearchTrace(),0,controller);
 assert.equal(f.node('#results').buttons.length,1);
 f.node('#results').buttons[0].onclick();
 assert.equal(f.selected[0].customerCode,row.customerCode);
 assert.equal(f.selected[0].lat,null);
 assert.match(f.lastStatus??c.lastStatus,/\S/);
 controller.abort();
 assert.equal(f.queries.length,0);
});

test('행정구역에 없는 짧은 상호와 리로 끝나는 등록 상호는 외부 조회 없이 후보를 표시한다',async()=>{
 const rows=[store('S991104','N+_가상빵집베이커리_12345_직배','서울 중구 예시로 15'),
   store('S991105','N+_가상점_12345_직배','서울 중구 예시로 17')];
 const f=fixture({rows,remote:async()=>assert.fail('unexpected upstream lookup')});
 Object.assign(f.context,{primaryStartup:true,nationalRegistryPublished:()=>true});
 let regions=0;
 f.context.window.OpsmapAdministrativeRegions={possible:()=>true,match:async()=>{regions++;return []}};
 vm.runInContext(declaration('executePeriodSearch'),f.context);
 for(const q of ['가상빵집베이커리','가상점']){
  await f.context.executePeriodSearch(q,f.context.startSearchTrace(),0,new AbortController());
  assert.equal(f.node('#results').buttons.length,1,q);
 }
 assert.equal(regions,2);
 assert.equal(f.queries.length,0);
 assert.equal(f.fallback.length,0);
});

test('일자별 운행 복귀 시 검증 전 선택 방지 및 취소·실패·세대 변경 차단',async()=>{
 for(const scenario of ['ready','failed','superseded','changed','aborted']){
  const f=fixture({remote:async()=>assert.fail('원격 재조회 금지')});
  const c=f.context,ctrl=new AbortController();
  let done;
  Object.assign(c,{primaryStartup:true,dateReady:false,primaryStartupVersion:'old',initialRequestId:5,
   primaryMapFlight:{owner:5,promise:new Promise(resolve=>{done=resolve;})}});
  c.window.OpsmapAdministrativeRegions={possible:()=>false};
  const row=store('S990958','복귀시험상점','서울');
  c.generalRegistryRows.set(row.customerCode,row);
  vm.runInContext(declaration('executePeriodSearch'),c);
  const pending=c.executePeriodSearch('복귀시험상점',c.startSearchTrace(),0,ctrl);
  assert.equal(f.node('#results').buttons?.length??0,0);
  if(scenario==='superseded')c.state.searchRequestId++;
  if(scenario==='changed')c.initialRequestId++;
  if(scenario==='aborted')ctrl.abort();
  c.dateReady=scenario!=='failed';
  done({ok:c.dateReady});
  await pending;
  assert.equal(f.node('#results').buttons?.length??0,scenario==='ready'?1:0,scenario);
  assert.equal(f.queries.length,0);
 }
});
