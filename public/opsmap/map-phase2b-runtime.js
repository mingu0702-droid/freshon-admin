(function () {
  "use strict";

  const vehicleLabel = value => Phase2bUi.normalizeVehicleLabel(value);
  const $ = (selector) => document.querySelector(selector);
  const $$ = (selector) => Array.from(document.querySelectorAll(selector));
  let SOURCE = window.VEHICLE_AREA_DATA || { vehicles: [] };
  const primaryStartup = window.location?.origin==='https://freshon-admin-1.onrender.com'&&document.documentElement?.dataset?.opsmapArchive==='primary';
  const stageLogisticsValidation=window.location?.origin==='https://freshon-admin-stage-preview-template.onrender.com'&&
    document.documentElement?.dataset?.opsmapArchive==='stage-validation';
  const archiveView = primaryStartup || window.location?.origin==='https://freshon-admin-stage-preview-template.onrender.com';
  const DEFAULT_PERIOD_CENTER = archiveView?'':'osan';
  const state = { mode: "BASE_60D", connectionLines:false, rangeStart: "", rangeEnd: "", routeDate: "", selectedVehicles: [], driverKey: "", centerFilter: DEFAULT_PERIOD_CENTER, selectedDate: "", latestDate: "", map: null, overlays: [], lines: [], selected: null, virtual: null, currentRows: [], routeRows: [], newAreaResults: [], fitRequested: true, userMovedMap: false, suppressMapEventsUntil: 0, baseRequestId: 0, routeRequestId: 0, searchRequestId: 0, addressRequestId: 0, detailRequestId: 0, todayRequestId: 0 };
  let mapInitializing=null,mapObserver=null,mapHandlers=[],mapGestureEvents=null,mapCamera=null,cameraSelection=0;
  let dispatchReferenceFitsMap=false;
  const mapMarkerRows=new WeakMap();
  let activeMapPinKey='';
  const temporaryPins=new Map();
  let temporaryDetailPoint=null,searchTemporaryClick=null,temporaryRemoveFrame=null;
  let searchTemporaryRadius=null;
  let temporaryDistance=null,temporaryDistancePending=false;
  let searchSelectedOverlay=null;
    let newAreaPositionControl=null;
  let addressCandidateOverlays=[];
  let temporaryAreaPanel=null, newAreaDatedFlight=null;
  let areaViewportIndex=null;
  let clusterPanel=null,drilledBaseVehicle='';
  let routeCameraEpoch=null;
  let operationStops = [], runFilter = "ALL";
  const dailySnapshots = new Map();
  let dailyRead = null, dailyError = null, actualRouteLayer = null, dailyView = null, rosterTiming = null;
  const dailyEvidenceReads=new Map();
  const dailyRosters=new Map();
  let rosterAuthorized=true, rosterCoordinateRequest=null;
  const liveRosterCenters=document.documentElement?.dataset?.opsmapDatedCenters?.split(',');
  let archivedRosterDates={};
  const usesDeliveryRoster=()=>archiveView;
  const modeViews = { BASE_60D: { vehicles: [], scope: "all", centerFilter: DEFAULT_PERIOD_CENTER }, DATE_ROUTE: { vehicles: [], scope: "all", centerFilter: "" } };
  let periodBasis = "vehicle", periodVehicleScope = "all", periodListLimit = 0;
  let allVehiclesSelected = false;
  let generalAllStores = true;
  let generalMap = true;
  let recentOperationsState = 'loading', recentOperationsReport = null, recentOperationsReadFailed = false;
  let recentOperationsFlight = null, recentOperationsNextRead = 0, recentOperationsSelection = null;
  let recentOperationsSearchCode = '';
  const emptyFranchisePins=[];
  let franchiseLayer=null, franchiseLoading=null, franchiseView=false, franchiseRequest=0, franchisePreviousView=null;
  let selectedDriverKeys=[];
  let hybridUi;
  const hybridUiReady = (window.HybridMapUiReady || Promise.resolve(null)).then(module => {
    if(!module)return null;
    const {createHybridMapUiAdapter}=module;
    hybridUi = createHybridMapUiAdapter({onState: value => {
      if(value.external)queueMicrotask(()=>void window.MapDataSync?.onPublished?.({}).catch(()=>{}));
      if(value.state==='logged-out')purgeStaffData();
      const panel = $('#packageReadState');
      if (panel) { panel.dataset.state=value.state;panel.textContent=({error:'최신 자료를 불러오지 못해 이전 지도를 표시합니다.',unconfirmed:'이 기간의 자료를 확인할 수 없습니다.',missing:'조회할 수 있는 자료가 없습니다.', 'latest-available':'새 자료가 있습니다. 조회 기간을 다시 선택해 주세요.'})[value.state]||''; }
    }});
    return hybridUi;
  });
  function purgeStaffData(){
    leaveAdjacent(false);
    $('#query')?.dispatchEvent(new Event('opsmap-query-start'));
    closeFranchiseView({restore:false});franchiseLayer?.reset();
    showNetworkPlus=false;networkPlusPreviousView=networkPlusCache=null;
    recentOperationsState='loading';recentOperationsSearchCode='';
    recentOperationsReport=recentOperationsFlight=recentOperationsSelection=null;recentOperationsNextRead=0;recentOperationsReadFailed=false;
    newAreaLocalityLoad?.controller.abort();newAreaLocalityLoad=newAreaLocality=null;
    syncRecentOperationsUi();
    liveAddressLocations?.clear();
    if(addressScheduleFrame!==null)cancelAnimationFrame(addressScheduleFrame);
    addressScheduleFrame=null;
    cancelManualRoadRoute();manualDraft?.clear();window.dispatchEvent(new CustomEvent('map-navigation-logout'));
    ++initialRequestId;++periodRequestId;++dateRequestId;
    for(const key of ['baseRequestId','routeRequestId','searchRequestId','addressRequestId','detailRequestId','todayRequestId'])++state[key];
    clearTimeout(initialTimer);clearTimeout(periodTimer);clearTimeout(baseVehicleTimer);clearInterval(generalSnapshotPoll);generalSnapshotPoll=null;clearTimeout(customerRegistryRetry);customerRegistryRetry=null;customerRegistry?.purge();
    clearTimeout(snapshotRecoveryTimer);snapshotRecoveryTimer=null;snapshotRetryAfter=0;snapshotFlight=null;
    rosterAuthorized=false;
    dailyRead?.controller.abort();
    dailyRosters.clear(); archivedRosterDates={}; rosterCoordinateRequest=null;
    dailySnapshots.clear(); dailyEvidenceReads.clear(); dailyRead = dailyError = dailyView = null;
    hybridUi?.cancel();requestControllers.forEach(v=>v.controller.abort());requestControllers.clear();memoryResponses.clear();apiDiagnostics.clear();
    rosterTiming=null;delete $('#map').dataset.rosterTiming;
    storeDetailFlights.clear();storeDetailMemory.clear();storeDetailLatest=Promise.resolve();newAreaRegistryMemo=newAreaLocationsMemo=newAreaEvidenceMemo=null;deferredBatchMapRefresh=null;
    latestSnapshotRows=[];periodRows=[];allStores=[];generalRegistryRows.clear();operationStops=[];coordinateByCode.clear();baseVehicles.clear();baseVehicleExtraCodes.clear();baseVehicleRequest=null;periodSelectionCache=null;registrationCounts=operatingMapProjection=null;dateReady=false;datedSourceDate='';dailyMeta=null;closeClusterPanel();
    snapshotTransferVersion=null;baseVehicleTransfers.clear();
    primaryStartupVersion=null;primaryMapFlight=null;initialNameIndex=null;initialNameFlight=null;newAreaFullRegistry=null;
    storeByVehicleAndCode.clear();storesByCode.clear();resetDriverMaster();geocodeCache.clear();
    indexedRows=null;pointIndex=null;baseVehicleStatus='LOADING';baseVehicleMeta=null;snapshotMeta=null;periodMeta=null;modelStatus=null;
    customerRegistrySource='';customerRegistryCheckedAt='';customerRegistrySourceCheckedAt='';
    searchIndex=pendingSearchIndex=searchFlight=stageAddressHashIndex=newAreaDatedFlight=null;searchSequence++;delete $('#map').dataset.searchMetrics;
    SOURCE={vehicles:[]};state.currentRows=[];state.routeRows=[];state.newAreaResults=[];state.selectedVehicles=[];state.virtual=null;
    selectedDriverKeys=[];state.driverKey='';
    for(const view of Object.values(modeViews)){view.driverKeys=[];view.driverKey='';}
    clearSelection();clearMap();updateOperationMetrics(null);renderPeriodStoreList([]);resetRoadRoute();
    newAreaWorkflows.clear();clearNewAreaBatch();setNewAreaWorkflow('area');newAreaWorkflows.clear();renderManualDraft();
    for(const selector of ['#results','#runList','#addressJudgeResults','#periodDriver','#vehicleList','#navSuggestions','#operationsPanel'])$(selector)?.replaceChildren();
    vehicleRegions = null; renderVehicleQuickFilter([]);
    for(const selector of ['#routeSummary','#mobileRouteSummary','#mapStatusSub'])$(selector)?.replaceChildren();
    delete $('#map').dataset.dailyStops;delete $('#map').dataset.dailyLocated;
    $('#freshnessState').textContent='직원 로그인 필요';$('#periodStoreListCount').textContent='';
  }
  const manualDraft = window.ManualWaypoints?.createDraft();
  let modeViewInitialized = false, markerFrame = null, mapMoving = false;
  let lastMarkerViewport=null, markerLayoutVersion=0, searchNeighborhood=null;
  const viewportMetrics={idles:0,renders:0,skipped:0,cancelled:0};
  let markerSourceVersion=0;
  let markerEntries = new Map(), indexedRows = null, pointIndex = null, detailFrame = null, resizeFrame = null;
  let indexedAssignmentMode;
  const detachedMarkers=new Map();
  let periodSelectionCache = null;
  let baseVehicles = new Map(), baseVehicleRequest = null, baseVehicleTimer = null, baseVehicleTries = 0;
  let baseVehicleTransfers=new Map(),snapshotTransferVersion=null;
  let primaryStartupVersion=null,primaryMapFlight=null,initialNameIndex=null,initialNameFlight=null;
  let deferredBatchMapRefresh=null;
  let recentPeriodMode = true;
  let recentPeriodDays = 90;
  let recentPeriodNotice = '';
  let baseVehicleStatus='LOADING';
  let baseVehicleMeta=null;
  const baseVehicleExtraCodes=new Set();
  const renderMetrics = { renders: 0, created: 0, removed: 0, reused: 0, lastMs: 0 };
  let roadResult = null, roadLayer = null;
  let roadLinesVisible=true;
  let manualRoadResult=null,manualRoadLayer=null;
  const manualRoadController=window.ManualRoadRouteUi?.createController({onChange:result=>{
    manualRoadResult=result;renderManualRoadState();
    if(state.map&&!franchiseView){manualRoadLayer ||= window.RoadRouteUi.createLayer({map:state.map});if(roadLinesVisible)manualRoadLayer.render(result);else manualRoadLayer.clear();}
    window.dispatchEvent(new CustomEvent('map-manual-route',{detail:result}));
  }});
  function renderManualRoadState(){
    if(!window.ManualRoadRouteUi)return;
    const result=manualRoadResult;
    const text=window.MapDotUi.describeRoute(result);
    $('#manualStatus').textContent=text;
    const status=$('#plannerStatus');if(status){status.hidden=!result||result.state==='idle';status.textContent=text;status.dataset.state=result?.state||'idle';}
    const button=$('#planRoute');if(button)button.disabled=result?.state==='loading';
    const advanced=$('#manualValidate');if(advanced)advanced.disabled=result?.state==='loading';
    const badge=$('#waypointPlanner .sectiontitle .muted');if(badge)badge.textContent=['success','partial'].includes(result?.state)?'자동차 경로':result?.state==='loading'?'조회 중':result?.state==='error'?'조회 실패':result?.state==='empty'?'경로 없음':result?.state==='disabled'?'연결 대기':'자동차';
  }
  function cancelManualRoadRoute(){manualRoadController?.cancel();manualRoadLayer?.clear();}
  async function queryManualRoadRoute(explicitClick=false){
    if(manualRoadController?.isLoading())return;
    const draft=manualDraft.validate();
    if(!manualRoadController)throw Error('도로 경로를 조회할 수 없습니다.');
    ++state.routeRequestId;++state.todayRequestId;
    requestControllers.get('route-plan')?.controller.abort('superseded');
    requestControllers.get('operation-status')?.controller.abort('superseded');
    $('#syncOperation').disabled=false;
    resetRoadRoute();routeCameraEpoch=mapCamera?.interaction()??0;return manualRoadController.load(draft,explicitClick);
  }
  let originalRouteLegend = $('.legend')?.innerHTML || '';
  const roadController = window.RoadRouteUi?.createController({ onChange: result => {
    roadResult = result;
    syncRoadRoutePanel();
    if (state.map&&!franchiseView) {
      roadLayer ||= RoadRouteUi.createLayer({ map: state.map });
      if(roadLinesVisible)roadLayer.render(result);else roadLayer.clear();
    }
    window.dispatchEvent(new CustomEvent('map-recorded-route',{detail:result}));
  } });
  function osanRoadVehicle(vehicle = primarySelectedVehicle()) {
    return isDailyDataReady() && selectedVehicles().length === 1 && Boolean(vehicle);
  }
  function navigationDailyContext() {
    const vehicles = selectedVehicles();
    if (!isDailyDataReady() || vehicles.length !== 1 || hasDatedDriverFilter()) return null;
    const [vehicle] = vehicles;
    const dispatchGroups = new Set();
    for (const row of allStores) {
      if (normalizeVehicle(row.vehicle) !== vehicle) continue;
      const group = vehicleListGroup(row.dispatchCenterCode || row.centerCode || row.centerId || row.center || row.centerName);
      if (group !== 'unknown') dispatchGroups.add(group);
    }
    const groups = dispatchGroups.size ? dispatchGroups : new Set(
      [...baseVehicles.values(), ...latestSnapshotRows]
        .filter(row => normalizeVehicle(row.baseVehicle) === vehicle && row.baseVehicleState === 'VERIFIED_MASTER' &&
          row.baseVehicleSource === 'FIXED_DISPATCH_PRIMARY' && /^[a-f0-9]{64}$/.test(row.baseVehicleVersion || ''))
        .map(row => vehicleListGroup(row.baseVehicleGroup))
    );
    return { key: state.selectedDate + '|' + vehicle, osan: groups.size === 1 && groups.has('osan') };
  }
  function syncRoadRoutePanel() {
    const panel = $('#roadRoutePanel'); if (!panel || !window.RoadRouteUi) return;
    panel.hidden = !osanRoadVehicle();
    const legend = $('.legend');
    if (legend) legend.innerHTML = panel.hidden ? originalRouteLegend : `<div class="legendRow"><span class="pinSample" style="background:${vehicleColor(primarySelectedVehicle())}"></span> ${esc(vehicleLabel(primarySelectedVehicle()))} · 해당일 편성</div><div class="legendRow"><span class="line estimated" style="border-color:${vehicleColor(primarySelectedVehicle())}"></span> 도로경로 예상 · GPS 실주행 아님</div>`;
    panel.dataset.state = roadResult?.state || 'idle';
    $('#roadRouteStatus').textContent = RoadRouteUi.describe(roadResult);
    const metrics = RoadRouteUi.metrics(roadResult);
    $('#roadRouteDistance').textContent = metrics.distance; $('#roadRouteDuration').textContent = metrics.duration;
    $('#roadRouteCoverage').textContent = roadResult?.state === 'partial' ? '성공 구간 합계 · 미조회 구간 포함 안 됨' : '예상 도로거리 · 예상 주행시간';
  }
  function resetRoadRoute() { roadController?.cancel(); roadLayer?.clear(); }
  function loadRoadRoute(vehicle,{explicit=false}={}) {
    if(!explicit)return;
    cancelManualRoadRoute();
    if(hasDatedDriverFilter()){resetRoadRoute();return;}
    if (!osanRoadVehicle(vehicle)) { resetRoadRoute(); return; }
    routeCameraEpoch=mapCamera?.interaction()??0;
    return roadController?.load({ date: state.selectedDate, vehicle });
  }
  if (window.PerformanceObserver) {
    try { new window.PerformanceObserver(list => {
      const map = $("#map"); if (!map) return;
      const previous = JSON.parse(map.getAttribute('data-long-tasks') || '{"count":0,"totalMs":0,"maxMs":0}');
      for (const entry of list.getEntries()) { previous.count++; previous.totalMs+=Math.round(entry.duration); previous.maxMs=Math.max(previous.maxMs,Math.round(entry.duration)); }
      map.setAttribute('data-long-tasks',JSON.stringify(previous));
    }).observe({type:'longtask',buffered:false}); } catch (_) { /* Unsupported metric remains unavailable. */ }
  }
  function switchMode(next, {preservePeriod=false}={}) {
    leaveAdjacent();
    if(next==='DATE_ROUTE')closeFranchiseView();
    if(state.mode!==next)exitNetworkPlusView({restoreCamera:true});
    if(state.mode!==next){resetDriverMaster();if(state.mode==='DATE_ROUTE'){++dateRequestId;dailyRead?.controller.abort();dailyRead=null;dailyView=null;clearActualRoute();}}
    if(state.mode!==next){closeClusterPanel();window.dispatchEvent(new CustomEvent('map-navigation-context-changed',{detail:{mode:next,date:next==='DATE_ROUTE'?state.routeDate:''}}));}
    if(state.mode!==next&&next==='DATE_ROUTE'){dateReady=false;datedSourceDate='';dailyMeta=null;state.currentRows=[];state.routeRows=[];operationStops=[];}
    if(state.mode!==next){cancelManualRoadRoute();clearSelection();++state.searchRequestId;$('#query').value='';$('#addressQuery').value='';$('#results').replaceChildren();$('#addressJudgeResults').replaceChildren();clearMap();}
    if(!preservePeriod){hybridUi?.cancel();if(state.mode!==next)hybridUi?.closePeriod();}
    if (state.mode !== next) cancelNewAreaWork();
    if (state.mode !== next) {resetRoadRoute();cancelManualRoadRoute();}
    if (modeViewInitialized && state.mode !== next) {
      modeViews[state.mode] = { vehicles: selectedVehicles().slice(), scope: periodVehicleScope, centerFilter: state.centerFilter, basis:periodBasis, driverKeys:selectedDriverKeys.slice(), driverKey:state.driverKey,
        center: state.map?.getCenter(), level: state.map?.getLevel() };
    }
    if (!modeViewInitialized || state.mode !== next) {
      const view = modeViews[next]; state.mode = next;
      setSelectedVehicles(view.vehicles); state.centerFilter = next==='DATE_ROUTE'?'':view.centerFilter;
      periodBasis=next==='DATE_ROUTE'?'vehicle':view.basis||'vehicle';selectedDriverKeys=next==='DATE_ROUTE'?[]:(view.driverKeys||[]).slice();state.driverKey=next==='DATE_ROUTE'?'':view.driverKey||'';
      periodVehicleScope = view.scope;
      if (view.center && state.map) { state.map.setLevel(view.level); state.map.setCenter(view.center); state.fitRequested = false; }
      else requestMapFit();
      modeViewInitialized = true;
      refreshVehicleUi(false);
      if ($("#newAreaTools")) activateSheet(next === "BASE_60D" ? "stores" : "runs");
    }
  }
  const apiDiagnostics = new Map();
  let geocodeDiagnostic = "미조회", lastRefreshedAt = "", sheetTab = "detail";
  const panelHomes = new Map();
  let allStores = [], registrationCounts=null, operatingMapProjection=null;
  window.addEventListener('map-coordinate-updated', () => { registrationCounts = null; });
  const storeByVehicleAndCode = new Map();
  const storesByCode = new Map();
  let snapshotMeta = null;
  let snapshotReadState = 'unknown';
  const driverByVehicle = new Map();
  const requestControllers = new Map();
  let unifiedSearchController = null, unifiedSelectionActive = false, unifiedResetting = false;
  let searchIndex, pendingSearchIndex, searchFlight, stageAddressHashIndex, searchInputAt, searchSequence = 0;
  const memoryResponses = new Map();
  let latestSnapshotRows = [];
  let generalRegistryRows = new Map();
  const coordinateByCode = new Map();
  let dateRequestId = 0;
  let dateReady = false;
  let datedSourceDate = '', dailyMeta = null;
  const geocodeCache = new Map();
  let customerRegistryBusy=false,customerRegistryRetry=null,customerRegistryCheckedAt='',customerRegistrySourceCheckedAt='',customerRegistrySource='';
  const nationalRegistryPublished=()=>customerRegistrySource==='STAGE_FRESHON_NATIONAL_REGISTRY'&&Boolean(customerRegistry?.currentVersion());
  const stageRegistrationOnly=()=>nationalRegistryPublished()||customerRegistrySource==='STAGE_FRESHON_CENTER_REGISTRY'&&Boolean(customerRegistry?.currentVersion());
  const customerRegistry=window.MapCustomerRegistry?.create({
    pageSize:stageAddressBatchEnabled()?1000:500,
    authenticated:()=>document.body.dataset.mapStaffState==='authenticated',
    readPage:async({cursor,signal,limit})=>{if(signal.aborted)throw Object.assign(Error('CANCELLED'),{name:'AbortError'});const params=new URLSearchParams({limit:String(limit)});if(cursor)params.set('cursor',cursor);else if(customerRegistry.currentVersion())params.set('since',customerRegistry.currentVersion());const result=await fetchJson('/api/map-phase2b/private/customer-registry?'+params,{channel:'customer-registry-page',ttl:0,timeout:30000});if(signal.aborted)throw Object.assign(Error('CANCELLED'),{name:'AbortError'});if(Number.isFinite(Date.parse(result.meta?.checkedAt)))customerRegistrySourceCheckedAt=result.meta.checkedAt;customerRegistrySource=result.meta?.source||'';return result;}
  });
  const registrySelection=()=>({customerCode:state.selected?.customerCode||'',query:$('#query')?.value||'',center:state.centerFilter,vehicles:selectedVehicles()});
  function scheduleVisibleAddressRows(rows,{advance=false}={}){
    const candidates=rows.filter(row=>row.coordinateSearch||!(Number.isFinite(row.lat)&&Number.isFinite(row.lng)));
    if(stageAddressBatchEnabled()){
      liveAddressLocations?.schedule(candidates.filter(row=>row.customerCode===state.selected?.customerCode),{priority:true});return;
    }
    const registry=customerRegistry?.summary();
    // Wait for the already requested bulk address projection instead of racing
    // hundreds of selected-customer reads during the same initial load.
    if(registry&&!registry.complete&&['idle','loading'].includes(registry.status)){
      liveAddressLocations?.schedule(candidates.filter(row=>row.customerCode===state.selected?.customerCode),{priority:true});return;
    }
    if(!customerRegistry){liveAddressLocations?.schedule(candidates);return;}
    const selected=state.selected?.customerCode;
    const eligible=candidates.filter(row=>liveAddressLocations?.canSchedule?.(row)??true);
    const imported=customerRegistry.locationRows(eligible.filter(row=>row.customerOnly),registrySelection(),{limit:40,extend:advance&&!liveAddressLocations?.busy?.()});
    liveAddressLocations?.schedule([
      ...eligible.filter(row=>row.customerCode===selected),
      ...eligible.filter(row=>!row.customerOnly&&row.customerCode!==selected),
      ...imported.filter(row=>row.customerCode!==selected)
    ]);
  }
  async function syncCustomerRegistry(){
    if(archiveView)return;
    if(!customerRegistry||customerRegistryBusy||!generalMap||state.mode!=='BASE_60D'||document.body.dataset.mapStaffState!=='authenticated')return;
    customerRegistryBusy=true;const owner=initialRequestId,before=customerRegistry.currentVersion(),known=new Set(allStores.map(r=>r.customerCode));
    try{const options={selection:registrySelection(),maxPages:100},result=await (customerRegistry.summary().status==='logged-out'?customerRegistry.reconnect(options):customerRegistry.sync(options));if(owner!==initialRequestId||document.body.dataset.mapStaffState!=='authenticated'||state.mode!=='BASE_60D')return;
      customerRegistryCheckedAt=customerRegistrySourceCheckedAt;
      if(result.complete&&nationalRegistryPublished())window.MapDataSync?.applied?.(localDate(new Date(customerRegistryCheckedAt)));
      if(result.complete&&result.version!==before){
        replaceStoreSnapshot([],snapshotMeta);
        if(!stageRegistrationOnly())ensureDateVehicles();
        if(!refreshRegisteredSelection()&&state.selected){const next=storesByCode.get(state.selected.customerCode);if(next)state.selected={...state.selected,...next};}
        state.fitRequested=false;
        await loadBaseMap();
        if(!stageRegistrationOnly()){
          const added=allStores.filter(row=>!known.has(row.customerCode)).map(row=>row.customerCode);
          if(added.length)void loadBaseVehicles(added);
        }else if(allStores.some(row=>row.coordinateSource==='STAGE_REGISTERED_OFFICIAL')){
          const registered=allStores.filter(row=>row.staffRegistrationOnly&&row.customerRegistryStatus!=='DELETED').map(row=>row.customerCode);
          if(registered.length)afterSearchPaint(()=>{if(owner===initialRequestId&&document.body.dataset.mapStaffState==='authenticated')void loadBaseVehicles(registered);});
        }
        window.dispatchEvent(new CustomEvent('map-customer-registry-updated',{detail:{count:result.count,checkedAt:customerRegistryCheckedAt,version:result.version}}));
      }
      if(result.complete&&!performance.getEntriesByName('opsmap-customer-ready','mark').length)performance.mark('opsmap-customer-ready');
    }catch(error){if(owner===initialRequestId&&document.body.dataset.mapStaffState==='authenticated'){clearTimeout(customerRegistryRetry);customerRegistryRetry=setTimeout(()=>void syncCustomerRegistry(),15000);}}
    finally{customerRegistryBusy=false;}
  }
  let addressLocationFrame=null,addressFocusRequest=null,addressScheduleFrame=null;
  function scheduleMapAddressWork({advance=false}={}){
    if(!state.map||!dateReady||document.hidden||document.body.dataset.mapStaffState!=='authenticated')return;
    void window.KakaoMapsAdapter?.refreshAddressLookup?.();
    prepareStageSearchIndex();
    // 직원 지도 등록 사업장의 위치는 수집 서버에서 게시한 공통 좌표만 사용한다.
    if(primaryStartup)return;
    const rows=state.selected?[state.selected,...state.currentRows]:state.currentRows;
    scheduleVisibleAddressRows(rows,{advance});
  }
  function deferMapAddressWork(){
    if(addressScheduleFrame!==null)return;
    addressScheduleFrame=requestAnimationFrame(()=>{addressScheduleFrame=null;scheduleMapAddressWork();});
  }
  window.addEventListener('map-address-capability',deferMapAddressWork);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)deferMapAddressWork();});
  const liveAddressLocations=window.MapAddressLocations?.create({
    // The shared server still serializes provider calls and enforces the daily
    // ledger. Avoid an additional four-second delay for every visible store.
    spacingMs:400,
    readAddress:async(row,signal)=>{const observedDate=row.raw?.lastDeliveryDate||storesByCode.get(row.customerCode)?.lastDeliveryDate||row.lastDeliveryDate||'',date=storeDetailDate(row);const response=stageAddressBatchEnabled()?await readSelectedStoreDetail(row,date):await fetchJson(`/api/map-phase2b/private/customer-detail?view=store&customerCode=${encodeURIComponent(row.customerCode)}&date=${date}`,{channel:'auto-address-'+row.customerCode,ttl:0,timeout:30000,headers:{'x-map-address-location':'1'}});if(signal.aborted)throw Object.assign(Error('CANCELLED'),{name:'AbortError'});const source=response.data,current=source?.sourceBasis==='CURRENT_CUSTOMER_LOOKUP',dated=source?.sourceBasis==='DATED_DELIVERY_LOOKUP'&&source.currentMasterState==='NOT_FOUND'&&source.detailDate===date&&observedDate===date;if(source?.customerCode!==row.customerCode||!current&&!dated||source?.locationState!=='SOURCE_ROW')throw Error('CURRENT_ADDRESS_UNCONFIRMED');return source;},
    lookup:(address,signal)=>geocodeAddress(address,signal),
    queryFor:address=>NewAreaRequests.addressQuery(address,Phase2bUi.addressVariants),
    enabled:()=>!primaryStartup&&!document.hidden&&document.body.dataset.mapStaffState==='authenticated'&&window.KAKAO_MAP_CONFIG?.allowExternalAddressLookup===true&&window.MapManualPins?.verified?.()===true,
    onChange:()=>{if(addressLocationFrame)return;addressLocationFrame=requestAnimationFrame(()=>{
      addressLocationFrame=null;if(document.body.dataset.mapStaffState!=='authenticated')return;
      for(const row of allStores)liveAddressLocations.apply(row);
      if(state.selected){liveAddressLocations.apply(state.selected);refreshCoordinateEvidence(state.selected);if(state.selected.coordinateSource==='KAKAO_ADDRESS_LIVE'){if(/좌표 미확인|좌표 정확성 미확인|GPS 없음/.test($('#searchState')?.textContent||''))setSearchState('매장 선택');if(addressFocusRequest?.code===state.selected.customerCode){if(addressFocusRequest.interaction==null||addressFocusRequest.interaction===mapCamera?.interaction())focusMapPoint(state.selected,{zoom:true});addressFocusRequest=null;}}}
      indexedRows=null;pointIndex=null;markerSourceVersion++;state.fitRequested=false;void loadBaseMap();
      window.dispatchEvent(new Event('map-coordinate-updated'));
    });}
  });

  SOURCE.vehicles.forEach((vehicle, vehicleIndex) => {
    (vehicle.customers || []).forEach((customer) => {
      const row = normalizeStore(customer, vehicle, vehicleIndex);
      allStores.push(row);
      storeByVehicleAndCode.set(`${vehicle.vehicle}|${row.customerCode}`, row);
      if (!storesByCode.has(row.customerCode)) storesByCode.set(row.customerCode, row);
    });
  });

  function retainedPointMatches(incoming, saved) {
    const currentAddress = incoming.address || incoming.customerAddress || incoming.basicAddress || "";
    const savedAddress = saved.address || saved.customerAddress || saved.basicAddress || "";
    const currentHash = incoming.currentAddressHash || incoming.originalAddressHash || incoming.addressHash || "";
    const savedHash = saved.currentAddressHash || saved.originalAddressHash || saved.addressHash || "";
    if (currentHash && savedHash && currentHash !== savedHash) return false;
    const sameText = currentAddress && savedAddress && currentAddress.normalize('NFKC').replace(/\s+/g,' ').trim() === savedAddress.normalize('NFKC').replace(/\s+/g,' ').trim();
    if (currentAddress && savedAddress && !sameText) return false;
    const requiresProof = ['STAGE_REGISTRY_POINT','DELIVERY_COMPLETION_GPS','BUILDING_LOCATION','ADDRESS_LOCATION','PARCEL_LOCATION','CAMPUS_LOCATION'].includes(saved.coordinateEvidence);
    return !requiresProof || Boolean(sameText || currentHash && currentHash === savedHash);
  }

  function fixedVehicleFor(code, ...storedRows) {
    let evidence=MapPeriodUi.fixedVehicleEvidence(baseVehicles.get(code));
    for(const row of storedRows){
      const stored=MapPeriodUi.fixedVehicleEvidence(row);
      if(stored&&(!evidence||Date.parse(stored.baseVehicleCheckedAt)>Date.parse(evidence.baseVehicleCheckedAt)))evidence={...stored,baseVehicleStale:true};
    }
    return evidence||{baseVehicle:'',baseVehicleGroup:'',baseVehicleState:'UNKNOWN',baseVehicleSource:'',
      baseVehicleVersion:'',baseVehicleCheckedAt:'',baseVehicleStale:false,baseVehicleEmptyVerified:false,weekdays:undefined};
  }

  function replaceStoreSnapshot(rows, meta) {
    if (state.mode === 'BASE_60D') {
      const merged = new Map(latestSnapshotRows.map(row => [String(row.customerCode || row.code), { ...row, relations: [], history: [] }]));
      for (const row of rows || []) merged.set(String(row.customerCode || row.code), row);
      rows = [...merged.values()];
    }
    const previousByCode = state.mode === 'DATE_ROUTE' ? coordinateByCode : new Map([...latestSnapshotRows, ...(generalMap?generalRegistryRows.values():allStores)].map(row => [String(row.customerCode || row.code), row]));
    if(generalMap&&state.mode==='BASE_60D'&&customerRegistry){const observed=new Map(rows.map(row=>[String(row.customerCode||row.code),{...previousByCode.get(String(row.customerCode||row.code)),...row,customerOnly:false,deliveryObserved:true}]));for(const row of generalRegistryRows.values())if(row.customerOnly&&!observed.has(row.customerCode))observed.set(row.customerCode,row);rows=customerRegistry.merge([...observed.values()]);}
    const vehicleMeta = new Map(SOURCE.vehicles.map((vehicle, index) => [String(vehicle.vehicle), { vehicle, index }]));
    const next = [];
    storeByVehicleAndCode.clear();
    storesByCode.clear();
    (rows || []).forEach((item) => {
      if(state.mode==='BASE_60D'&&item.customerRegistryStatus==='DELETED')return;
      const vehicle = normalizeVehicle(state.mode==='DATE_ROUTE' ? item.confirmedVehicle || item.vehicle || '미확인' : item.vehicle || item.primaryVehicle90d || item.latestVehicle);
      const found = vehicleMeta.get(vehicle) || { vehicle: { vehicle }, index: 0 };
      const previous = item.currentMasterStatus==='UNAVAILABLE'?{}:previousByCode.get(String(item.customerCode || item.code || "")) || {};
      const sameAddress=retainedPointMatches(item,previous);
      const row = normalizeStore({ ...item, id: item.customerCode || item.code, name: item.customerName || item.name,
        address: item.address || item.customerAddress || item.latestAddress || previous.address,
        delivery_pattern: item.deliveryPattern || item.deliveryPatternText || previous.deliveryPattern,
        lat: item.lat === null ? null : item.lat ?? item.latitude ?? (sameAddress&&previous.coordinateSource!=='KAKAO_ADDRESS_LIVE'?previous.lat:null), lng: item.lng === null ? null : item.lng ?? item.longitude ?? (sameAddress&&previous.coordinateSource!=='KAKAO_ADDRESS_LIVE'?previous.lng:null) }, found.vehicle, found.index);
      if(!sameAddress&&(item.lat==null||item.lng==null))row.coordinateStatus='CONFLICT';
      row.customerName ||= previous.customerName || "";
      row.areaLabel ||= previous.areaLabel || "";
      row.region ||= previous.region || "";
      row.lastDeliveryDate = item.lastDeliveryDate || (meta?.recordKind==='PLANNED_ASSIGNMENTS'?'':item.deliveryDate) || "";
      if(state.mode==='DATE_ROUTE'&&row.dispatchCenterCode)row.vehicleGroup=vehicleListGroup(row.dispatchCenterCode);
      row.history = item.relations || item.history || [];
      if(item.residentSummary)row.residentSummary=item.residentSummary;
      if(item.periodAggregate?.verified===true)row.periodAggregate=item.periodAggregate;
      if(item.historyCoverage)row.historyCoverage=item.historyCoverage;
      if(item.currentMasterStatus)row.currentMasterStatus=item.currentMasterStatus;
      for(const key of ['customerOnly','deliveryObserved','staffRegistrationOnly','currentAddressHash','originalAddressHash','customerRegistryAddressHash','customerRegistryStatus','customerRegistryUpdatedAt','customerRegistryVersion','customerLifecycle','coordinateSearch','coordinateEvidence','coordinateRecoverySource','addressChanged','coordinateStatus','resolutionStatus','addressLocationKey'])if(item[key]!==undefined)row[key]=item[key];
      row.driverKey = item.driverKey || "";
      row.driverIdentity = item.driverIdentity || '';
      row.driverName = item.driverName || "";
      Object.assign(row,fixedVehicleFor(row.customerCode,item,previous));
      if(!archivedDatedAssignments(meta)){
        window.MapManualPins?.apply(row);
        liveAddressLocations?.apply(row);
      }
      row.deliveryCount90d = item.deliveryCount90d ?? item.deliveryCount ?? null;
      next.push(row);
      storeByVehicleAndCode.set(`${row.vehicle}|${row.customerCode}`, row);
      if (!storesByCode.has(row.customerCode)) storesByCode.set(row.customerCode, row);
    });
    allStores = next;
    if(generalMap&&state.mode==='BASE_60D')generalRegistryRows=new Map(next.map(row=>[row.customerCode,row]));
    liveAddressLocations?.onSourceSync(JSON.stringify([meta?.preservation?.version,meta?.sourceGeneration,meta?.sourceObservedAt,meta?.generatedAt,customerRegistry?.currentVersion()]),allStores);
    window.dispatchEvent(new Event('map-stores-replaced'));
    if(state.mode==='BASE_60D'){
      snapshotMeta = meta || snapshotMeta;
      if(generalMap&&latestSnapshotRows.length) {
        if(nationalRegistryPublished())window.MapDataSync?.applied?.(localDate(new Date(customerRegistryCheckedAt)));
        else window.MapDataSync?.applied?.(snapshotMeta?.latestDate||snapshotMeta?.endDate,snapshotMeta?.osanDeliveryThrough);
      }
    }
    if(temporaryDetailPoint)renderSearchTemporaryNearby(temporaryDetailPoint);
  }

  let periodRows = [], periodMeta = null, periodRequestId = 0, periodTimer = null;
  let modelStatus = null, initialRequestId = 0, initialTimer = null;
  let generalSnapshotPoll=null,generalSnapshotPolling=false;
  function syncDateHeading() {
    const period = state.mode === "BASE_60D";
    const start = $("#rangeStart").value, end = $("#rangeEnd").value;
    if ($("#dateHeading")) $("#dateHeading").textContent = period ? "조회기간" : "기준일";
    $("#latestDate").textContent = period ? (start && end ? `${start} ~ ${end}` : "데이터 확인 중") : (state.selectedDate || "데이터 확인 중");
    $("#rangeText").textContent = period && modelStatus?.periodLatest ? `기간 데이터 최신 ${modelStatus.periodLatest}` : "";
  }
  function syncModeUi() {
    document.body.classList.toggle('dailyWorkspace', state.mode === 'DATE_ROUTE');
    document.body.classList.toggle("periodMode", state.mode === "BASE_60D");
    $("#periodControls").hidden = generalMap;
    if ($("#dailyControls")) $("#dailyControls").hidden = state.mode !== "DATE_ROUTE";
    $("#modePeriod").setAttribute("aria-pressed", String(!franchiseView&&state.mode === "BASE_60D"));
    $("#modeDaily").setAttribute("aria-pressed", String(!franchiseView&&state.mode === "DATE_ROUTE"));
    const franchiseTab=$('#modeFranchise');
    if(franchiseTab){
      franchiseTab.hidden=!primaryStartup&&!stageLogisticsValidation;
      franchiseTab.setAttribute('aria-pressed',String(franchiseView));
    }
    $("#periodFilterPanel")?.toggleAttribute("hidden", state.mode !== "BASE_60D");
    $("#periodStoreListSection").hidden = false;
    document.body.classList.toggle("historicalMode", state.selectedDate !== localDate());
    syncDateHeading();
    syncRecentOperationsUi();
    if(generalMap){$('#dateHeading').textContent='일반지도';$('#latestDate').textContent='전체 저장 매장';}
  }
  function syncPeriodBasis() {
    const driver = periodBasis === "driver";
    if(state.mode==='DATE_ROUTE')syncDatedDriverOptions();
    else $("#periodDriver").disabled = !driver;
    $("#periodDriver").hidden = !driver;
    $("#legacyVehicleState").hidden = driver;
    $("#periodCenter").disabled = driver;
    $$('input[name="periodBasis"]').forEach(input => { input.checked = input.value === periodBasis; });
  }
  function hasVerifiedStageLocations() {
    return generalMap&&stageAddressBatchEnabled()&&/^[a-f0-9]{64}$/.test(snapshotMeta?.sourceGeneration||'');
  }
  function registrationCenter(row,savedCenters) {
    if(row.staffRegistrationOnly||row.raw?.nationalRegistry)return row.raw.centerGroup;
    const assigned=vehicleListGroup(row.baseVehicleGroup||row.dispatchCenterCode||row.raw?.center);
    return assigned==='unknown'&&savedCenters?vehicleListGroup(row.raw?.centerGroup):assigned;
  }
  function usesRecentOperations() {
    return stageAddressBatchEnabled() && Boolean(window.MapRecentOperations) && generalMap &&
      state.mode === 'BASE_60D' && (primaryStartup || periodBasis === 'vehicle');
  }
  function usesNightDispatchOperating() {
    return (primaryStartup||stageLogisticsValidation) && Boolean(window.MapRecentOperations?.readNightDispatchOperations);
  }
  function recentOperationsCenter(row) {
    const registered = generalRegistryRows.get(row.customerCode) || storesByCode.get(row.customerCode) || row;
    return registrationCenter(registered, true);
  }
  function recentOperationsRows(rows) {
    if(usesNightDispatchOperating())return rows;
    if (!usesRecentOperations() || recentOperationsState !== 'ready' ||
        !recentOperationsReport?.absenceEligibleCenters.size) return rows;
    if (recentOperationsSelection?.source === rows && recentOperationsSelection.report === recentOperationsReport) {
      return recentOperationsSelection.rows;
    }
    const selected = rows.filter(row => window.MapRecentOperations.recentOperationStatus(
      recentOperationsReport, recentOperationsCenter(row), row.customerCode) !== 'no-operation');
    recentOperationsSelection = { source: rows, report: recentOperationsReport, rows: selected };
    return selected;
  }
  function nightOperatingRows(rows) {
    const report=recentOperationsReport;
    if(!report)return [];
    if(recentOperationsSelection?.source===rows&&recentOperationsSelection.latest===report.latest)
      return recentOperationsSelection.rows;
    const selected=rows.filter(row=>report.latest.has(row.customerCode)&&newAreaRegistered(row));
    recentOperationsSelection={source:rows,latest:report.latest,rows:selected};
    return selected;
  }
  function currentOperationDetail(row) {
    if(usesNightDispatchOperating())return window.MapRecentOperations.nightDispatchDetail(recentOperationsReport,
      row.customerCode,recentOperationsState==='loading');
    return window.MapRecentOperations.recentDetail(recentOperationsReport,recentOperationsCenter(row),
      row.customerCode,recentOperationsState==='loading',recentOperationsState==='ready');
  }
  function recentOperationsNotice() {
    if(usesNightDispatchOperating()){
      if(!recentOperationsReport)return recentOperationsState==='loading'?'야간 확정배차 확인 중':'야간 확정배차 확인 필요';
      const {startDate,endDate}=recentOperationsReport;
      const date='배차 기준 기간 '+startDate.replaceAll('-','.')+' ~ '+endDate.replaceAll('-','.');
      if(recentOperationsReadFailed)return date+' · 배차 갱신 실패 · 마지막 정상 게시본 표시 중';
      return recentOperationsState==='stale'||recentOperationsReport.staleWindow||!recentOperationsReport.complete
        ?date+' · 최신 야간 확정배차 확인 필요':date;
    }
    if (!usesRecentOperations()) return '';
    const {state:coverage}=window.MapRecentOperations.recentCoverage(recentOperationsReport,state.centerFilter);
    return recentOperationsState==='ready'&&coverage==='complete'?'':'배송이력 확인 필요';
  }
  function syncRecentOperationsUi() {
    const controls = $('#recentOperationsControls');
    const enabled = usesRecentOperations() && document.body.dataset.mapStaffState === 'authenticated';
    const operating=usesNightDispatchOperating();
    const notice=enabled&&(!searchNeighborhood||operating)?recentOperationsNotice():'';
    window.MapDataSync?.setOperatingNotice?.(enabled&&operating?notice:null);
    if (!controls) return;
    controls.hidden = !enabled;
    if (!enabled) return;
    const status = $('#recentOperationsStatus');
    status.textContent=notice;
    status.hidden=!notice;
  }
  function refreshRecentOperationDetail() {
    if (!usesNightDispatchOperating() || !state.selected?.customerCode || state.selected.virtual) return;
    const date = $('#detailRecentOperationDate');
    if (!date) return;
    const day=recentOperationsReport?.latest.get(state.selected.customerCode);
    date.textContent=day ? day.replaceAll('-','.') : recentOperationsState==='loading'?'확인 중':'미확인';
  }
  function refreshRecentOperations() {
    if (!usesRecentOperations() || document.body.dataset.mapStaffState !== 'authenticated') return;
    if (recentOperationsFlight) return recentOperationsFlight.promise;
    if (Date.now() < recentOperationsNextRead) return;
    const flight = {};
    const previous = recentOperationsReport;
    const previousState = recentOperationsState;
    recentOperationsFlight = flight;
    if (!recentOperationsReport) recentOperationsState = 'loading';
    syncRecentOperationsUi();
    refreshRecentOperationDetail();
    const dispatchOnly=usesNightDispatchOperating();
    const url='/api/map-phase2b/private/recent-operations'+(dispatchOnly?'?operating=1':'');
    const headers=dispatchOnly&&previous?.version?{'X-Opsmap-Known-Operating':previous.version}:undefined;
    flight.promise=fetchJson(url,{channel:'recent-operations',timeout:dispatchOnly?22000:10000,headers})
      .then(value => {
        if (recentOperationsFlight !== flight) return;
        if (value?.sourceUnavailable === true) throw Error('RECENT_OPERATIONS_UNAVAILABLE');
        if(dispatchOnly&&value.notModified){
          if(value.version!==previous?.version||!OpsmapDaily.day(value.expectedEndDate)||value.expectedEndDate<previous.endDate)
            throw Error('NIGHT_DISPATCH_OPERATING_UNAVAILABLE');
          const staleWindow=value.expectedEndDate>previous.endDate;
          if(staleWindow!==previous.staleWindow||value.expectedEndDate!==previous.expectedEndDate||
              value.decisionClosedThrough!==previous.decisionClosedThrough)
            recentOperationsReport={...previous,staleWindow,expectedEndDate:value.expectedEndDate,
              decisionClosedThrough:value.decisionClosedThrough};
        }else {
          const next=dispatchOnly?window.MapRecentOperations.readNightDispatchOperations(value):
            window.MapRecentOperations.readRecentOperations(value);
          if(dispatchOnly&&previous?.complete&&(!next.complete||next.endDate<previous.endDate)){
            recentOperationsReadFailed=false;
            recentOperationsState='stale';
            recentOperationsNextRead=Date.now()+60_000;
            return;
          }
          recentOperationsReport=next;
        }
        recentOperationsReadFailed=false;recentOperationsState = 'ready';
        recentOperationsNextRead = Date.now() + (dispatchOnly?60000:300000);
      })
      .catch(error => {
        if (recentOperationsFlight !== flight) return;
        if (error?.status === 401 || error?.status === 403) recentOperationsReport = null;
        recentOperationsReadFailed=Boolean(recentOperationsReport);
        recentOperationsState = recentOperationsReport ? 'stale' : 'error';
        recentOperationsNextRead = Date.now() + Math.max(60000, error?.retryAfterMs || 0);
      })
      .finally(() => {
        if (recentOperationsFlight !== flight) return;
        recentOperationsFlight = null;
        syncRecentOperationsUi();
        refreshRecentOperationDetail();
        if(dateReady&&(recentOperationsReport!==previous||recentOperationsState!==previousState)){
          if(usesRecentOperations())void loadBaseMap();
          if(dispatchOnly){
            if(newAreaBatch&&!newAreaBusy)updateNewAreaBatchSummary();
            if(temporaryDetailPoint)renderSearchTemporaryNearby(temporaryDetailPoint);
            window.dispatchEvent(new Event('map-area-scope-changed'));
          }
        }
      });
    return flight.promise;
  }
  function hasMapCoordinates(row) {
    return Number.isFinite(row.lat) && Number.isFinite(row.lng) &&
      row.lat >= 33 && row.lat <= 39.5 && row.lng >= 124 && row.lng <= 132;
  }
  function hasVerifiedStageStorePoint(row) {
    const hash = row.manualPinAddressHash || row.originalAddressHash;
    if (!hasMapCoordinates(row) || row.coordinateStatus !== 'CONFIRMED' || !/^[a-f0-9]{64}$/.test(hash || '') ||
        (row.currentAddressHash && row.currentAddressHash !== hash) || row.resolutionStatus === 'ADDRESS_CHANGED_REVIEW_REQUIRED' ||
        /(?:_LIVE|_TEMPORARY)$/.test(row.coordinateSource || '')) return false;
    if (row.coordinateEvidence) return true;
    // The sealed baseline also contains verified points without a measurement label.
    const saved = coordinateByCode.get(row.customerCode);
    return saved?.coordinateStatus === 'CONFIRMED' && saved.originalAddressHash === hash &&
      saved.lat === row.lat && saved.lng === row.lng;
  }
  function staffRegistrationScope() {
    if(!hasVerifiedStageLocations()||!dateReady||state.mode!=='BASE_60D')return null;
    if(registrationCounts?.source!==allStores){
      const total={registered:0,coordinates:0,located:0}, centers=new Map();
      for(const row of allStores){
        if(row.customerRegistryStatus==='DELETED')continue;
        const center=registrationCenter(row,true);
        if(!centers.has(center))centers.set(center,{registered:0,coordinates:0,located:0});
        const local=centers.get(center);
        const coordinates=Number(hasMapCoordinates(row)), located=Number(hasVerifiedStageStorePoint(row));
        local.registered++;total.registered++;
        local.coordinates+=coordinates;total.coordinates+=coordinates;
        local.located+=located;total.located+=located;
      }
      registrationCounts={source:allStores,total,centers};
    }
    const center=searchNeighborhood?.center??state.centerFilter;
    const count=center?(registrationCounts.centers.get(center)||{registered:0,coordinates:0,located:0}):registrationCounts.total;
    if(usesNightDispatchOperating()){
      const locations=newAreaLocations();
      const scope=center?locations.centers[center]:locations.totals;
      const linked=recentOperationsReport?(scope?.registered??0):null;
      const official=recentOperationsReport
        ? center?linked:recentOperationsReport.latest.size
        : null;
      return {...count,registered:customerRegistry?.operatingOnly()?null:count.registered,nightDispatch:true,
        operating:official, operatingUnlinked:!center&&official!==null?Math.max(0,official-linked):null,
        operatingVerified:recentOperationsReport?(scope?.verifiedCoordinates??0):null,
        operatingRepresentatives:recentOperationsReport?(scope?.representatives??0):null,
        operatingLocated:recentOperationsReport?(scope?.verifiedCoordinates??0)+(scope?.representatives??0):null,source:'AVAILABLE'};
    }
    return {...count,source:stageRegistrationOnly()?(center==='yeongnam'||center==='honam'?'REGISTERED':center?'PUBLISHED':'AVAILABLE'):'PUBLISHED'};
  }
  function filteredPeriodStores() {
    if (!dateReady || state.mode !== "BASE_60D") return [];
    if (periodBasis === "vehicle" && periodVehicleScope === "selected" && !selectedVehicles().length) return [];
    const center=usesNightDispatchOperating()&&searchNeighborhood?searchNeighborhood.center:state.centerFilter;
    const key = [generalMap,generalAllStores,periodBasis,periodVehicleScope,selectedVehicles().join(','),selectedDriverKeys.join(','),state.driverKey,center].join('|');
    const source=primaryStartup?nightOperatingRows(allStores):allStores;
    if (periodSelectionCache?.source === source && periodSelectionCache.key === key) return periodSelectionCache.rows;
    const driverKeys=selectedDriverKeys.length?selectedDriverKeys:[state.driverKey];
    const candidates=periodBasis==='driver'&&driverKeys.length>1?[...new Map(driverKeys.flatMap(key=>MapPeriodUi.select(source,[],key,{vehicleBasis:'actual'})).map(row=>[row.customerCode,row])).values()]:MapPeriodUi.select(source, periodBasis === "vehicle" ? selectedVehicles() : [], periodBasis === "driver" ? state.driverKey : "", {vehicleBasis:periodBasis === "vehicle" ? "base" : "actual", includeUnvisited:(primaryStartup||generalAllStores) && periodBasis === 'vehicle',useResidentSummary:generalMap&&window.MAP_ROLLING_DATE_INDEX_ENABLED===true&&periodBasis==='vehicle',periodComplete:generalMap||periodMeta?.segmented!==true||periodMeta.aggregateComplete===true});
    const savedCenters = hasVerifiedStageLocations();
    const rows = candidates
      .filter(row => (!generalMap||row.customerRegistryStatus!=='DELETED')&&(!center || periodBasis === "driver" ||
        registrationCenter(row,savedCenters) === center));
    periodSelectionCache = {source,key,rows}; return rows;
  }
  let snapshotFlight, snapshotRecoveryTimer, snapshotRetryAfter=0, snapshotFailure;
  async function refreshStoreSnapshot() {
    const id=initialRequestId;
    if(snapshotFlight?.id===id)return snapshotFlight.task;
    const flight={id};
    flight.task=readStoreSnapshot(id).finally(()=>{if(snapshotFlight===flight)snapshotFlight=null;});
    snapshotFlight=flight;
    return flight.task;
  }
  async function readStoreSnapshot(id) {
    try {
      const stage = stageAddressBatchEnabled();
      const adapter=stage?null:await hybridUiReady;
      const known=snapshotReadState==='ready'&&latestSnapshotRows.length?snapshotTransferVersion:null;
      let received;
      const payload = await adapter?.readGeneral({masterOnly:true}) || await fetchJson("/api/map-phase2b/preview/snapshot", {
        channel: "map-snapshot", ttl: 0, timeout: 10000,
        headers:known?{'X-Opsmap-Known-Snapshot':known}:undefined,
        onHeaders:headers=>{received=headers.get('X-Opsmap-Transfer-Version');} });
      if(id!==initialRequestId)throw Object.assign(Error('QUERY_CANCELLED'),{name:'AbortError'});
      if(payload.notModified===true){
        if(payload.ok!==true||!known||known!==received)throw Error('SNAPSHOT_TRANSFER_VERSION');
        return;
      }
      if(payload.meta?.phase==='ERROR')throw Error('SNAPSHOT_READ_FAILED');
      snapshotFailure=null;
      if(payload.pending===true||payload.meta?.complete===false){snapshotReadState='pending';snapshotRetryAfter=2000;window.MapDataSync?.setChecking?.(true);return;}
      if (!Array.isArray(payload.data)) throw new Error("스냅샷 확인 실패");
      snapshotReadState = 'ready';
      const generation=payload.meta?.sourceGeneration;
      const version=/^[a-f0-9]{64}$/.test(received||'')?received:null;
      const sameGeneration=/^[a-f0-9]{64}$/.test(generation||'')&&generation===snapshotMeta?.sourceGeneration;
      const changed=version?version!==snapshotTransferVersion:!sameGeneration;
      if(changed||latestSnapshotRows.length!==payload.data.length){
        latestSnapshotRows=payload.data;coordinateByCode.clear();
        latestSnapshotRows.forEach(row=>coordinateByCode.set(String(row.customerCode||row.code),row));
      }
      snapshotMeta = payload.meta || {};
      snapshotTransferVersion=version;
      snapshotRetryAfter=snapshotMeta.recovery==='RESTORING'?Math.max(1000,Number(snapshotMeta.retryAfterMs)||2000):0;
      window.MapDataSync?.setChecking?.(snapshotRetryAfter>0);
      performance.mark('opsmap-snapshot-ready');
      state.latestDate = snapshotMeta.latestDate || latestDateFromRows(latestSnapshotRows);
      $("#selectedDate").max = localDate();
      // Coordinates and Snapshot freshness never select the Period or Daily date.
    } catch (error) {
      if(isSilentRequestError(error))throw error;
      snapshotReadState = error.code==='PHASE2B_SNAPSHOT_RESTORING'?'pending':'error';
      snapshotRetryAfter=snapshotReadState==='pending'?error.retryAfterMs??2000:0;
      window.MapDataSync?.setChecking?.(snapshotRetryAfter>0);
      snapshotFailure=error;
    }
  }
  function scheduleSnapshotRecovery(id,until=Date.now()+30000) {
    clearTimeout(snapshotRecoveryTimer);
    const delay=Math.max(1000,snapshotRetryAfter);
    if(id!==initialRequestId||!generalMap||!snapshotRetryAfter)return;
    if(Date.now()+delay>until){
      window.MapDataSync?.setChecking?.(false);
      $('#freshnessState').textContent=dateReady?'새 매장정보를 불러오지 못해 이전 지도를 표시합니다.':'매장정보가 늦어지고 있습니다. 잠시 후 다시 조회해 주세요.';
      return;
    }
    snapshotRecoveryTimer=setTimeout(async()=>{
      snapshotRecoveryTimer=null;
      if(id!==initialRequestId||!generalMap)return;
      await pollGeneralSnapshot({recovering:true});
      if(snapshotRetryAfter)scheduleSnapshotRecovery(id,until);
    },delay);
  }
  function waitForSearchSnapshot(signal){
    if(signal.aborted||!stageAddressBatchEnabled()||!snapshotRetryAfter)return Promise.resolve(false);
    const rows=latestSnapshotRows,generation=snapshotMeta?.sourceGeneration;
    return new Promise(resolve=>{
      const finish=changed=>{
        clearTimeout(timer);window.removeEventListener('map-stores-replaced',check);signal.removeEventListener('abort',cancel);resolve(changed);
      };
      const check=()=>{
        if(rows!==latestSnapshotRows||generation!==snapshotMeta?.sourceGeneration||!snapshotRetryAfter)finish(true);
      };
      const cancel=()=>finish(false);
      const timer=setTimeout(cancel,14000);
      window.addEventListener('map-stores-replaced',check);
      signal.addEventListener('abort',cancel,{once:true});
    });
  }
  function startupStoreRowsReady(){
    return Boolean(generalRegistryRows.size||allStores.length||latestSnapshotRows.length);
  }
  function loadInitialNameIndex(){
    if(initialNameIndex)return Promise.resolve(initialNameIndex);
    if(initialNameFlight)return initialNameFlight;
    const owner=initialRequestId;
    const work=fetchJson('/api/map-phase2b/private/store-name-index',{channel:'initial-store-name-index',timeout:15000})
      .then(reply=>{
        if(owner!==initialRequestId||startupStoreRowsReady()||document.body.dataset.mapStaffState!=='authenticated'||
            !/^[a-f0-9]{64}$/.test(reply?.version||'')||!Array.isArray(reply.rows)||reply.rows.length>30000)return null;
        initialNameIndex=reply.rows.map(([customerCode,customerName,address,centerGroup,lat,lng])=>
          ({customerCode,customerName,address,centerGroup,lat,lng,initialSearchRow:true}));
        return initialNameIndex;
      }).catch(()=>null).finally(()=>{if(initialNameFlight===work)initialNameFlight=null;});
    initialNameFlight=work;
    return work;
  }
  function waitForStartupStoreRows(signal){
    if(signal.aborted||startupStoreRowsReady())return Promise.resolve();
    return new Promise(resolve=>{
      const finish=()=>{
        clearTimeout(timer);
        window.removeEventListener('map-stores-replaced',check);
        signal.removeEventListener('abort',finish);
        resolve();
      };
      const check=()=>{if(startupStoreRowsReady())finish();};
      const timer=setTimeout(finish,22000);
      window.addEventListener('map-stores-replaced',check);
      signal.addEventListener('abort',finish,{once:true});
    });
  }
  function snapshotFailureLabel(){
    return [401,403].includes(snapshotFailure?.status)?'직원 인증 또는 조회 권한을 확인해 주세요.':
      snapshotFailure?.code==='REQUEST_TIMEOUT'?'매장 자료 응답 시간이 초과됐습니다.':'저장 매장 자료를 확인할 수 없습니다.';
  }
  function applySnapshotRange() {
    const end=snapshotMeta?.endDate||snapshotMeta?.latestDate;
    if(!recentPeriodMode||!OpsmapDaily.day(end))return;
    const start=OpsmapDaily.day(snapshotMeta?.startDate)?snapshotMeta.startDate:daysBefore(end,89);
    state.rangeStart=start;state.rangeEnd=end;
    $('#rangeStart').value=start;$('#rangeEnd').value=end;
  }
  function loadVerifiedRegisteredMap(owner, attempt=0, {full=false}={}) {
    const current=()=>owner===initialRequestId&&generalMap&&state.mode==='BASE_60D'&&
      document.body.dataset.mapStaffState==='authenticated';
    if(!current())return Promise.resolve({ok:false,skipped:true});
    if(primaryMapFlight?.owner===owner)return primaryMapFlight.promise;
    const flight={owner};
    flight.promise=(async()=>{
      const known=primaryStartupVersion;
      const dateWasReady=dateReady;
      try{
        let version, datedArchive, retained=false, failedPublication=false;
        const scopedRequest=primaryStartup;
        const reply=await fetchJson('/api/map-phase2b/private/map-startup',{
          channel:'verified-map-startup',timeout:22000,
          headers:{...(known&&{'X-Opsmap-Known-Startup':known}),...(scopedRequest&&{'X-Opsmap-Operating-Startup':'1'})},
          onHeaders:headers=>{
            version=headers.get('X-Opsmap-Startup-Version');
            datedArchive=headers.get('X-Opsmap-Dated-Archive');
            retained=headers.get('X-Opsmap-Startup-Retained')==='1';
            failedPublication=headers.get('X-Opsmap-Scheduled-Failed')==='1';
          },
          prefetch:!known&&!full?window.MapStaffEntry?.takeInitialSnapshot:undefined
        });
        if(!current())return {ok:false,skipped:true};
        if(!reply.ok||!/^[a-f0-9]{64}$/.test(version||''))throw Error('OPSMAP_STARTUP_VERSION');
        try { archivedRosterDates=JSON.parse(datedArchive||'{}')||{}; } catch { archivedRosterDates={}; }
        if(reply.notModified){
          if(!known||version!==known)throw Error('OPSMAP_STARTUP_VERSION');
          if(dateWasReady){
            window.MapDataSync?.setRefreshFailed?.(retained,failedPublication);
            return {ok:true,changed:false};
          }
        }else{
          const {snapshot,registry,fixed,operating}=reply.data||{};
          const scope=reply.meta?.scope;
          if(scope!==undefined&&(!scopedRequest||scope!=='OPERATING'))throw Error('OPSMAP_STARTUP_SCOPE');
          const report=scope==='OPERATING'?window.MapRecentOperations.readNightDispatchOperations(operating):null;
          if(!Array.isArray(snapshot?.rows)||!report&&!snapshot.rows.length||
              !/^[a-f0-9]{64}$/.test(snapshot.meta?.sourceGeneration||'')||
              !Array.isArray(registry?.rows)||registry.version!==reply.meta?.registryVersion||
              reply.meta?.source!=='STAGE_FRESHON_NATIONAL_REGISTRY'||!Number.isFinite(Date.parse(reply.meta.checkedAt))||
              !Array.isArray(fixed?.rows)||fixed.meta?.version!==reply.meta.fixedVersion||
              !MapPeriodUi.acceptsBaseVersion(baseVehicleMeta,fixed.meta))
            throw Error('OPSMAP_STARTUP_PROJECTION');
          const codes=[...new Set([...snapshot.rows,...registry.rows].map(row=>row.customerCode))];
          if(codes.length>30000||snapshot.rows.length>30000||registry.rows.length>30000||fixed.rows.length!==codes.length||
              report&&codes.some(code=>!report.latest.has(code)))
            throw Error('OPSMAP_STARTUP_SCOPE');
          const rows=fixed.rows.map(row=>({...row,baseVehicleCheckedAt:fixed.meta.checkedAt,baseVehicleVersion:fixed.meta.version,
            baseVehicleSource:fixed.meta.basis}));
          await collectBaseVehicleBatches([codes],async()=>({ok:true,data:rows,meta:fixed.meta}));
          const installed=await customerRegistry.installVerifiedComplete(registry,current,{scope});
          if(!current())return {ok:false,skipped:true};
          newAreaFullRegistry=(scope==='OPERATING'&&report?.complete||scope===undefined&&installed.complete)&&
            installed.count===registry.total&&installed.version===registry.version&&
            installed.sourceVersion===registry.sourceVersion&&registry.sourceVersion===registry.version
            ?{scope,dispatchVersion:report?.version,version:registry.version,generation:snapshot.meta.sourceGeneration,codes:new Set(registry.rows.map(row=>row.customerCode))}:null;
          if(report){
            recentOperationsReport=report;
            if(!retained)recentOperationsReadFailed=false;
            recentOperationsState='ready';
            recentOperationsNextRead=Date.now()+60000;
          }else if(primaryStartup&&!recentOperationsReport)refreshRecentOperations();
          latestSnapshotRows=snapshot.rows; snapshotMeta=snapshot.meta;
          coordinateByCode.clear();
          for(const row of snapshot.rows) coordinateByCode.set(row.customerCode,row);
          snapshotRetryAfter=0;snapshotFailure=null;snapshotReadState='ready';
          state.latestDate=snapshotMeta.latestDate||latestDateFromRows(latestSnapshotRows);
          $('#selectedDate').max=localDate();
          baseVehicles=MapPeriodUi.mergeBaseVehicles(baseVehicleMeta?.version===fixed.meta.version?baseVehicles:new Map(),rows);
          baseVehicleMeta=fixed.meta;baseVehicleStatus='READY';
          customerRegistrySource=reply.meta.source;
          customerRegistrySourceCheckedAt=customerRegistryCheckedAt=reply.meta.checkedAt;
          primaryStartupVersion=version;
          if(!known){
            const references=new Map();
            for(const row of snapshot.rows){
              const vehicle=row.baseVehicle||row.vehicle;
              if(vehicle&&!references.has(vehicle))references.set(vehicle,{vehicle,group:row.baseVehicleGroup||row.centerGroup||'',customers:[]});
            }
            SOURCE={vehicles:[...references.values()]};
            initVehicles();
          }
        }
        applySnapshotRange();periodRows=[];replaceStoreSnapshot([],snapshotMeta);ensureDateVehicles();
        const earlySelection=state.selected?.initialSearchRow?state.selected:null;
        if(state.selected){const refreshed=currentSearchStore(state.selected.customerCode);if(refreshed)state.selected={...state.selected,...refreshed};}
        const upgraded=earlySelection&&state.selected!==earlySelection?state.selected:null;
        const selectionOwner=state.searchRequestId;
        dateReady=true;initialNameIndex=null;
        setPeriodViewState(allStores.length?'ready':'empty');
        window.MapDataSync?.setChecking?.(false);
        window.MapDataSync?.setRefreshFailed?.(retained,failedPublication);
        performance.mark('opsmap-verified-startup');
        window.dispatchEvent(new Event('map-fixed-master-ready'));
        window.dispatchEvent(new CustomEvent('map-customer-registry-updated',{detail:{
          count:customerRegistry.summary().count,checkedAt:customerRegistryCheckedAt,version:customerRegistry.currentVersion()
        }}));
        await loadBaseMap();
        if(upgraded&&current()&&state.selected===upgraded&&selectionOwner===state.searchRequestId){
          delete upgraded.initialSearchRow;
          selectStore(upgraded,null,true);
        }
        return {ok:true,changed:!reply.notModified};
      }catch(error){
        if(!current()||isSilentRequestError(error))return {ok:false,skipped:true};
        if(dateWasReady&&![401,403].includes(error.status))window.MapDataSync?.setRefreshFailed?.(true);
        if(!dateWasReady){
          if(primaryStartup){
            setPeriodViewState('not-ready');
            $('#freshnessState').textContent='최신 등록정보와 기준호차를 확인하고 있습니다.';
          }else{
            const waiting=error.code==='OPSMAP_STARTUP_NOT_READY'&&attempt<2;
            setPeriodViewState(waiting?'not-ready':'error');
            renderPeriodStoreList([]);
            $('#freshnessState').textContent=$('#mapStatusSub').textContent;
          }
          if(attempt<2){
            clearTimeout(snapshotRecoveryTimer);
            const delay=Math.min(7000,Math.max(2000,error.retryAfterMs||2000));
            snapshotRecoveryTimer=setTimeout(()=>void loadVerifiedRegisteredMap(owner,attempt+1,{full}),delay);
          }else window.MapDataSync?.setChecking?.(false);
        }
        return {ok:false,changed:false};
      }
    })().finally(()=>{if(primaryMapFlight===flight)primaryMapFlight=null;});
    primaryMapFlight=flight;
    return flight.promise;
  }
  async function pollGeneralSnapshot({recovering=false}={}){
    if(archiveView)return loadVerifiedRegisteredMap(initialRequestId);
    if(generalSnapshotPolling||!generalMap||state.mode!=='BASE_60D'||!recovering&&document.hidden||document.body.dataset.mapStaffState!=='authenticated')return{ok:false,skipped:true};
    generalSnapshotPolling=true;const owner=initialRequestId,oldRows=latestSnapshotRows,oldMeta=snapshotMeta;
    const version=m=>JSON.stringify([m?.preservation?.version,m?.sourceGeneration,m?.version,m?.generatedAt,m?.rowCount]);
    try{
      await refreshStoreSnapshot();
      if(owner!==initialRequestId||!generalMap||state.mode!=='BASE_60D'||document.body.dataset.mapStaffState!=='authenticated')return{ok:false,skipped:true};
      if(snapshotReadState!=='ready')throw Error('SNAPSHOT_READ_FAILED');
      if(version(oldMeta)===version(snapshotMeta)&&oldRows.length===latestSnapshotRows.length){
        if(!recentPeriodNotice)$('#freshnessState').textContent=['LAST_VERIFIED_RETAINED','UNAVAILABLE'].includes(snapshotMeta?.recovery)
          ?'새 매장정보를 불러오지 못해 이전 지도를 표시합니다.':'';
        return{ok:true,changed:false};
      }
      const previousByCode=new Map(oldRows.map(row=>[String(row.customerCode||row.code),row]));
      const added=latestSnapshotRows.map(row=>String(row.customerCode||row.code)).filter(code=>!previousByCode.has(code));
      // An approved registry generation can move a store even when its last delivery is older.
      const verifiedRegistry=/^[a-f0-9]{64}$/.test(snapshotMeta?.sourceGeneration||'')&&snapshotMeta.registryComplete!==false;
      if(!verifiedRegistry){
        const merged=new Map(previousByCode);
        for(const row of latestSnapshotRows){
          const code=String(row.customerCode||row.code),prior=previousByCode.get(code);
          if(prior&&(prior.lastDeliveryDate||'')>(row.lastDeliveryDate||''))continue;
          merged.set(code,row);
        }
        latestSnapshotRows=[...merged.values()];
        coordinateByCode.clear();
        latestSnapshotRows.forEach(row=>coordinateByCode.set(String(row.customerCode||row.code),row));
      }
      applySnapshotRange();periodRows=[];replaceStoreSnapshot([],snapshotMeta);ensureDateVehicles();dateReady=true;
      if(stageAddressBatchEnabled())performance.mark('opsmap-stores-prepared');
      if(!refreshRegisteredSelection()&&state.selected){const next=storesByCode.get(state.selected.customerCode);if(next){state.selected={...state.selected,...next};refreshCoordinateEvidence(state.selected);void enrichStoreDetail(state.selected);}}
      if(oldRows.length)state.fitRequested=false;
      await loadBaseMap();
      void initMap().then(()=>afterSearchPaint(()=>{if(owner===initialRequestId&&generalMap&&added.length)void loadBaseVehicles(added);}));
      return{ok:true,changed:true,added:added.length,stores:allStores.length};
    }catch(error){
      if(owner!==initialRequestId||document.body.dataset.mapStaffState!=='authenticated')return{ok:false,skipped:true};
      latestSnapshotRows=oldRows;snapshotMeta=oldMeta;coordinateByCode.clear();oldRows.forEach(row=>coordinateByCode.set(String(row.customerCode||row.code),row));
      if(!snapshotRetryAfter&&!dateReady){setPeriodViewState('error');renderPeriodStoreList([]);$('#freshnessState').textContent=snapshotFailureLabel();}
      if(!snapshotRetryAfter&&dateReady)$('#freshnessState').textContent='새 매장정보를 불러오지 못해 이전 지도를 표시합니다.';
      return{ok:false,changed:false};
    }finally{generalSnapshotPolling=false;}
  }
  function startGeneralSnapshotPolling(){
    if(generalSnapshotPoll!==null)return;
    generalSnapshotPoll=setInterval(()=>{
      if(document.hidden)return;
      void pollGeneralSnapshot();void syncCustomerRegistry();
      if(generalMap&&state.mode==='BASE_60D'){
        refreshRecentOperations();
        scheduleMapAddressWork({advance:true});
        if(document.body.dataset.mapStaffState==='authenticated'&&$('#detailSection').classList.contains('open'))refreshSelectedDriverContact();
      }
    },60000);
  }
  async function initializeGeneral() {
    startGeneralSnapshotPolling();
    recentPeriodMode=true;
    recentPeriodDays=90;
    recentPeriodNotice='';delete $('#freshnessState').dataset.periodNotice;
    const id=++initialRequestId;
    ++periodRequestId;++dateRequestId;++state.routeRequestId;++state.todayRequestId;
    clearTimeout(initialTimer);clearTimeout(periodTimer);hybridUi?.closePeriod();hybridUi?.cancel();resetRoadRoute();
    cancelNewAreaWork();clearSelection();selectedDriverKeys=[];
    generalMap=true;generalAllStores=true;periodBasis='vehicle';state.driverKey='';
    switchMode('BASE_60D');refreshVehicleUi(false);syncModeUi();syncPeriodBasis();
    $('#includeUnvisitedStores').checked=true;dateReady=false;setPeriodViewState('loading');
    if(!primaryStartup||recentOperationsReport)refreshRecentOperations();
    if(archiveView){
      clearMap();
      window.MapDataSync?.setChecking?.(true);
      if(!primaryStartup)renderPeriodStoreList([]);
      return loadVerifiedRegisteredMap(id);
    }
    try {
      const adapter=stageAddressBatchEnabled()?null:await hybridUiReady,cached=await adapter?.readCachedGeneral();
      if(id!==initialRequestId||!generalMap)return;
      if(cached){if(recentPeriodMode){state.rangeStart=cached.meta.startDate;state.rangeEnd=cached.meta.endDate;$('#rangeStart').value=state.rangeStart;$('#rangeEnd').value=state.rangeEnd;}latestSnapshotRows=cached.data;snapshotMeta=cached.meta;coordinateByCode.clear();cached.data.forEach(row=>coordinateByCode.set(row.customerCode,row));periodRows=[];replaceStoreSnapshot([],snapshotMeta);ensureDateVehicles();dateReady=true;setPeriodViewState(allStores.length?'ready':'empty');await loadBaseMap();}
      await refreshStoreSnapshot();
      if(id!==initialRequestId||!generalMap)return;
      if(snapshotReadState==='error'&&cached){dateReady=true;setPeriodViewState(allStores.length?'ready':'empty');$('#freshnessState').textContent='새 매장정보를 불러오지 못해 이전 지도를 표시합니다.';return;}
      if(snapshotReadState==='pending'){
        scheduleSnapshotRecovery(id);
        if(cached){$('#freshnessState').textContent='';return;}
        setPeriodViewState('not-ready');renderPeriodStoreList([]);$('#freshnessState').textContent='매장정보를 불러오고 있습니다.';return;
      }
      if(snapshotReadState!=='ready')throw Error('SNAPSHOT_READ_FAILED');
      applySnapshotRange();
      periodRows=[];replaceStoreSnapshot([],snapshotMeta);ensureDateVehicles();dateReady=true;
      if(stageAddressBatchEnabled())performance.mark('opsmap-stores-prepared');
      const customerCodes=latestSnapshotRows.map(row=>row.customerCode);
      const masterLoading=baseVehicleStatus==='LOADING';
      const deferMaster=hasVerifiedStageLocations();
      if(masterLoading&&!deferMaster)void loadBaseVehicles(customerCodes);
      setPeriodViewState(allStores.length?'ready':'empty');await loadBaseMap();
      if(id!==initialRequestId||!generalMap)return;
      scheduleSnapshotRecovery(id);
      void initMap().then(()=>afterSearchPaint(()=>{
        if(id!==initialRequestId||!generalMap)return;
        if(!masterLoading||deferMaster)void loadBaseVehicles(customerCodes);
        void syncCustomerRegistry();
        if(recentPeriodMode&&adapter)void adapter.refreshLatest().then(value=>{
          const range=MapPeriodUi.recentRange(value);
          if(!range||id!==initialRequestId||!generalMap||!recentPeriodMode)return;
          state.rangeStart=range.start;state.rangeEnd=range.end;
          $('#rangeStart').value=range.start;$('#rangeEnd').value=range.end;
          syncDateHeading();
        }).catch(()=>{});
      }));
    }catch(error){if(id!==initialRequestId||isSilentRequestError(error))return;setPeriodViewState('error');renderPeriodStoreList([]);$('#freshnessState').textContent=snapshotFailureLabel();}
  }
  async function initializePeriod(days) {
    if(primaryStartup)return;
    recentPeriodMode = true;
    recentPeriodDays = days;
    const id = ++initialRequestId; clearTimeout(initialTimer);
    ++periodRequestId; ++dateRequestId; clearTimeout(periodTimer);
    switchMode("BASE_60D"); syncModeUi();
    if(!generalMap){dateReady=false;setPeriodViewState("loading");renderPeriodStoreList([]);}
    const showNotice=message=>{
      recentPeriodNotice=message;
      $('#freshnessState').dataset.periodNotice='true';
      $('#periodIdentity').textContent=$('#freshnessState').textContent=message;
    };
    showNotice(`최근 ${days}일 이력 확인 중 · 기존 지도 유지`);
    try {
      const adapter=await hybridUiReady;
      const response = window.MAP_ROLLING_DATE_INDEX_ENABLED===true?await adapter?.readPeriodStatus():await fetchJson("/api/map-phase2b/preview/period-status", { channel: "period-status", ttl: 0, timeout: 15000 });
      if(!response)throw Error('PERIOD_ADAPTER_UNAVAILABLE');
      if (id !== initialRequestId || state.mode !== "BASE_60D") return;
      modelStatus = response.data || response;
      if (!modelStatus.ready) {
        if (modelStatus.phase === "ERROR") throw new Error("기간 모델 확인 실패");
        if(!generalMap){setPeriodViewState("not-ready");renderPeriodStoreList([]);}
        showNotice(`최근 ${days}일 이력이 아직 준비되지 않았습니다 · 기존 지도 유지`);
        return;
      }
      const range = MapPeriodUi.recentRange(modelStatus, days);
      if (!range) throw new Error("기간 모델 날짜 확인 실패");
      if (!latestSnapshotRows.length) await refreshStoreSnapshot();
      if (id !== initialRequestId || state.mode !== "BASE_60D") return;
      await changePeriod(range.start, range.end);
    } catch (error) {
      if (id !== initialRequestId || isSilentRequestError(error)) return;
      if(!generalMap){setPeriodViewState("error");renderPeriodStoreList([]);}
      showNotice(`최근 ${days}일 이력을 확인하지 못했습니다 · 기존 지도 유지`);
    }
  }
  async function selectLatestRoute() {
    if(usesDeliveryRoster())return changeSelectedDate(maxDailyDate());
    generalMap=false;
    const kept = isDailyDataReady(); dailyError=null;
    ++initialRequestId; clearTimeout(initialTimer); clearTimeout(periodTimer); ++periodRequestId;
    switchMode("DATE_ROUTE"); syncModeUi();
    if(!kept) resetDailyView();
    dailyRead?.controller.abort(); dailyRead=null;
    const id = ++dateRequestId;
    $("#freshnessState").textContent = "운행 가능일 확인 중";
    try {
      const adapter=await hybridUiReady;
      const stored=window.MAP_ROLLING_DATE_INDEX_ENABLED===true;
      const status=stored?await adapter?.readPeriodStatus():null;
      const reviewDate=status?.reviewOnly===true&&status.availableReviewDate===window.LOCAL_REVIEW_CONFIG?.date?status.availableReviewDate:null;
      if(stored&&status?.ready!==true&&!reviewDate)throw Error('PUBLISHED_DATE_UNAVAILABLE');
      // A saved review day is usable as that day only. It is never a complete
      // published range, and must not inherit the general map's rows.
      const response = stored?{meta:{complete:true,date:reviewDate||status.completedThrough}}:await fetchJson("/api/map-phase2b/preview/assignments?date=latest", { channel: "latest-route-date", ttl: 0, timeout: 120000 });
      if (id !== dateRequestId || state.mode !== "DATE_ROUTE") return;
      const date = response.meta?.date;
      if (!usableDatedAssignments(response.meta) || !/^\d{4}-\d{2}-\d{2}$/.test(date || "")) throw new Error("운행일 확인 실패");
      await changeSelectedDate(date,null,{provided:response.data ? response : null});
    } catch (error) { if (id === dateRequestId && !isSilentRequestError(error)) {dailyError=error;renderDailyReadState();} }
  }
  async function changePeriod(start, end, retry = false, nextPage = false) {
    if(primaryStartup)return;
    const rollingEnabled=window.MAP_ROLLING_DATE_INDEX_ENABLED===true&&periodBasis!=='driver';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end) || start > end || end > localDate() || !rollingEnabled&&(Date.parse(end)-Date.parse(start))/86400000 > 89) {
      $("#freshnessState").textContent = rollingEnabled?"시작일과 종료일을 확인하세요.":"조회할 수 있는 기간은 최대 90일입니다."; return;
    }
    generalMap=false;recentPeriodNotice='';delete $('#freshnessState').dataset.periodNotice;
    ++initialRequestId; clearTimeout(initialTimer);
    ++dateRequestId; ++state.todayRequestId; ++state.routeRequestId;
    switchMode("BASE_60D", {preservePeriod:rollingEnabled&&nextPage}); state.rangeStart = start; state.rangeEnd = end;
    $("#rangeStart").value = start; $("#rangeEnd").value = end;
    syncModeUi(); clearSelection(); clearTimeout(periodTimer);
    ++state.searchRequestId; ++state.addressRequestId; $("#results").innerHTML = "";
    clearNewAreaBatch();
    operationStops = []; renderRunList(); updateOperationMetrics(null);
    const id = ++periodRequestId;
    if (!rollingEnabled && periodMeta?.complete && periodMeta.startDate === start && periodMeta.endDate === end) {
      replaceStoreSnapshot(periodRows, snapshotMeta); dateReady = true; await loadBaseMap(); return;
    }
    dateReady = false; periodListLimit = 0;
    setPeriodViewState("loading"); renderPeriodStoreList([]);
    $("#periodIdentity").textContent = "기간 이력 조회 중 · 이전 지도 유지 (선택 기간 결과 아님)";
    let retryRequested = retry;
    async function read() {
      if (id !== periodRequestId || state.mode !== "BASE_60D") return;
      try {
        const retryQuery = retryRequested ? '&retry=1' : ''; retryRequested = false;
        const adapter=rollingEnabled?await hybridUiReady:null;
        if(rollingEnabled&&!adapter)throw Error('PERIOD_ADAPTER_UNAVAILABLE');
        const payload = rollingEnabled?await adapter.readPeriodWindow(start,end,latestSnapshotRows,nextPage):await fetchJson(`/api/map-phase2b/preview/period?startDate=${start}&endDate=${end}${retryQuery}`, { channel: "period", ttl: 0, timeout: 15000 });
        if(!payload)throw Error('PERIOD_PUBLICATION_HELD');
        if (id !== periodRequestId || state.mode !== "BASE_60D") return;
        if (payload.meta?.phase === "ERROR") throw new Error("기간 원천 확인 실패");
        if (payload.meta?.complete !== true && payload.meta?.displayComplete!==true) {
          if (payload.pendingReason === "READ_MODEL_RANGE_NOT_READY") {
            setPeriodViewState("out-of-range"); renderPeriodStoreList([]);
            $("#periodIdentity").textContent = $("#freshnessState").textContent = "조회 가능한 기간 범위 밖입니다";
            return;
          }
          if(archiveView&&payload.pendingReason==='READ_MODEL_NOT_READY'){
            setPeriodViewState('not-ready');renderPeriodStoreList([]);
            recentPeriodNotice='기간 이력이 아직 준비되지 않았습니다 · 기존 지도 유지';
            $('#freshnessState').dataset.periodNotice='true';
            $('#periodIdentity').textContent=$('#freshnessState').textContent=recentPeriodNotice;
            return;
          }
          setPeriodViewState("not-ready"); renderPeriodStoreList([]);
          $("#freshnessState").textContent = "기간 데이터를 준비 중입니다";
          $("#periodIdentity").textContent = $("#freshnessState").textContent;
          periodTimer = setTimeout(read, 5000); return;
        }
        if (payload.meta.startDate !== start || payload.meta.endDate !== end || !Array.isArray(payload.data)) throw new Error("기간 계약 불일치");
        periodRows = payload.data; periodMeta = payload.meta;
        let nextButton=$('#nextPeriodPage');
        if(!nextButton){nextButton=document.createElement('button');nextButton.id='nextPeriodPage';nextButton.textContent='다음 기간 페이지';$('#applyPeriod').after(nextButton);}
        nextButton.hidden=payload.meta.more!==true;nextButton.onclick=()=>{nextButton.disabled=true;void changePeriod(start,end,false,true).finally(()=>{nextButton.disabled=false;});};
        replaceStoreSnapshot(periodRows, snapshotMeta); ensureDateVehicles(); dateReady = true;
        void loadBaseVehicles();
        const drivers = new Map();
        periodRows.forEach(row => (row.relations || row.history || []).forEach(item => { if (item.driverKey) drivers.set(item.driverKey, (item.driverName || "미등록") + (item.driverIdentity === "UNVERIFIED" ? " · 동일인 확인 필요" : "")); }));
        $("#periodDriver").replaceChildren(new Option("전체 기사", ""));
        [...drivers].sort((a,b) => a[1].localeCompare(b[1], "ko")).forEach(([key,name]) => $("#periodDriver").add(new Option(name,key)));
        const retainedDrivers=selectedDriverKeys.length?selectedDriverKeys:state.driverKey?[state.driverKey]:[];
        for(const key of retainedDrivers)if(!drivers.has(key))$('#periodDriver').add(new Option(key+' · 기간 내 기사 근거 미확인',key));
        [...$('#periodDriver').options].forEach(option=>option.selected=retainedDrivers.length?retainedDrivers.includes(option.value):option.value==='');
        await loadBaseMap();
        if(payload.meta.segmented)$('#periodIdentity').textContent=
          `${start} ~ ${end}${payload.meta.aggregateComplete?'':' · 배송이력 확인 필요'}`;
      } catch (error) {
        if (id === periodRequestId && !isSilentRequestError(error)) {
          setPeriodViewState("error");
          $("#freshnessState").textContent = "기간 조회 실패 · 신규권역 판단 보류";
          $("#periodIdentity").textContent = "이 기간의 매장 자료를 불러오지 못했습니다.";
          $("#periodIdentity").textContent += " · 이전 지도 유지";
          $("#periodStoreListCount").textContent = "미확인";
          $("#periodStoreList").innerHTML = '<p class="notice show">기간 데이터를 불러오지 못했습니다. 조회 실패를 매장 0개로 판단하지 마세요.</p>';
          const retryButton=document.createElement('button');retryButton.textContent='재시도';retryButton.onclick=()=>void changePeriod(start,end);$("#periodStoreList").append(retryButton);
        }
      }
    }
    await read();
  }

  async function collectBaseVehicleBatches(batches,fetchBatch){
    const rows=[];let identity=null,last;
    for(const batch of batches){
      const payload=await fetchBatch(batch);last=payload;
      if(!Array.isArray(payload?.data)){
        if(rows.length)throw new Error('BASE_BATCH_INCOMPLETE');
        return payload;
      }
      const meta=payload.meta||{};
      if(payload.ok!==true||!/^[a-f0-9]{64}$/.test(meta.version||'')||meta.basis!=='FIXED_DISPATCH_PRIMARY'
        ||!Number.isFinite(Date.parse(meta.checkedAt))||typeof meta.stale!=='boolean')throw new Error('BASE_BATCH_EVIDENCE');
      const current=JSON.stringify([meta.version,meta.checkedAt,meta.basis,meta.stale]);
      if(identity!==null&&identity!==current)throw new Error('BASE_VERSION_CHANGED');
      identity=current;
      const expected=new Set(batch),seen=new Set();
      for(const row of payload.data){
        if(!expected.has(row.customerCode)||seen.has(row.customerCode)||row.baseVehicleVersion!==meta.version
          ||row.baseVehicleCheckedAt!==meta.checkedAt||row.baseVehicleStale!==meta.stale&&row.baseVehicleStale!==true||row.baseVehicleSource!==meta.basis)throw new Error('BASE_BATCH_ROW_EVIDENCE');
        seen.add(row.customerCode);
      }
      if(seen.size!==expected.size)throw new Error('BASE_BATCH_INCOMPLETE');
      rows.push(...payload.data);
    }
    return {...last,data:rows};
  }

  async function loadBaseVehicles(extraCodes=[]){
    extraCodes=extraCodes.filter(code=>/^[A-Z]\d+$/.test(code));
    extraCodes.forEach(code=>{if(/^[A-Z]\d+$/.test(code))baseVehicleExtraCodes.add(code);});
    if(!baseVehicleExtraCodes.size&&!periodRows.some(r=>/^[A-Z]\d+$/.test(r.customerCode))&&!/^[A-Z]\d+$/.test(state.selected?.customerCode))return;
    if(baseVehicleRequest){await baseVehicleRequest;if(baseVehicleStatus==='READY'&&[...periodRows.map(r=>r.customerCode),...extraCodes].some(code=>/^[A-Z]\d+$/.test(code)&&!baseVehicles.has(code)))return loadBaseVehicles(extraCodes);return;}
    baseVehicleRequest=(async()=>{
      const baseStarted=performance.now();
      try{
        const customerCodes=[...new Set([...periodRows.map(r=>r.customerCode),...baseVehicleExtraCodes,state.selected?.customerCode]
          .filter(code=>/^[A-Z]\d+$/.test(code)&&!customerRegistry?.isRetired?.(code)))];
        if (!customerCodes.length) return;
        const stageReadOnly=archiveView;
        const batchSize=10000;
        const batches=[];for(let i=0;i<customerCodes.length;i+=batchSize)batches.push(customerCodes.slice(i,i+batchSize));
        // The protected endpoint accepts read-only POSTs on Stage as well.
        // One response keeps the initial catalogue on a single master version.
        const transferVersions=new Map();
        const payload=await collectBaseVehicleBatches(batches,async batch=>{
          const key=batch.join(','),headers={'Content-Type':'application/json'};
          const known=batch.every(code=>baseVehicles.has(code))?baseVehicleTransfers.get(key):null;
          if(known)headers['X-Opsmap-Known-Fixed']=known;
          const result=await fetchJson('/api/map-phase2b/preview/base-vehicles',
            {channel:'base-vehicles',ttl:0,timeout:30000,method:'POST',headers,body:JSON.stringify({customerCodes:batch})});
          if(result.notModified===true){
            if(!known||known!==result.transferVersion)throw Error('BASE_TRANSFER_VERSION');
            result.data=batch.map(code=>baseVehicles.get(code));
          }
          if(/^[a-f0-9]{64}$/.test(result.transferVersion||''))transferVersions.set(key,result.transferVersion);
          return result;
        });
        const rows=Array.isArray(payload?.data)?payload.data:[];
        const previousMeta=baseVehicleMeta;
        if(stageReadOnly&&payload?.meta?.refresh==='READ_ONLY'&&!Array.isArray(payload.data)){
          clearTimeout(baseVehicleTimer);
          baseVehicleTimer=setTimeout(()=>void loadBaseVehicles(),300000);
          baseVehicleMeta=baseVehicles.size&&previousMeta?.checkedAt
            ? {...payload.meta,checkedAt:previousMeta.checkedAt,version:previousMeta.version,stale:true}
            : payload.meta;
          baseVehicleStatus=baseVehicles.size?'READY':payload.phase==='ERROR'?'ERROR':'NOT_READY';
          if(state.mode==='BASE_60D'&&dateReady){state.fitRequested=false;await loadBaseMap();}
          return;
        }
        if(!MapPeriodUi.acceptsBaseVersion(previousMeta,payload.meta)){
          clearTimeout(baseVehicleTimer);baseVehicleTimer=setTimeout(()=>void loadBaseVehicles(),60000);return;
        }
        baseVehicleMeta=payload.meta||null;
        clearTimeout(baseVehicleTimer);
        // Last verified rows remain usable throughout a long background refresh.
        // This is status checking, not extending a blocking UI timeout.
        if(payload.meta?.refresh||payload.phase==='LOADING')baseVehicleTimer=setTimeout(()=>void loadBaseVehicles(),payload.meta?.refresh==='RUNNING'||payload.phase==='LOADING'?60000:300000);
        if(!Array.isArray(payload.data)){
          const nextStatus=baseVehicles.size?'READY':payload.phase==='ERROR'?'ERROR':'LOADING';
          if(baseVehicleStatus!==nextStatus){
            baseVehicleStatus=nextStatus;
            if(state.mode==='BASE_60D'&&dateReady){state.fitRequested=false;await loadBaseMap();}
          }
          return;
        }
        const previous=baseVehicles;
        if(baseVehicleMeta?.version&&[...baseVehicles.values()].some(r=>r.baseVehicleVersion&&r.baseVehicleVersion!==baseVehicleMeta.version))baseVehicles=new Map();
        baseVehicles=MapPeriodUi.mergeBaseVehicles(baseVehicles,rows);baseVehicleStatus='READY';
        baseVehicleTransfers=transferVersions;
        const reviewNote=document.querySelector('#reviewBanner small');
        if(reviewNote&&baseVehicleMeta?.stale===true){reviewNote.dataset.masterReference='stale';reviewNote.textContent=`10/23 저장자료 · 기준호차 ${String(baseVehicleMeta.checkedAt||'').slice(0,10)||'시점 미확인'} 이전 확인값 · 현재 기준 미확인 · 미게시`;window.dispatchEvent(new Event('resize'));}
        const changed=JSON.stringify(previousMeta)!==JSON.stringify(baseVehicleMeta)||rows.some(r=>JSON.stringify(previous.get(r.customerCode))!==JSON.stringify(r));
        if(!changed)return;
        window.dispatchEvent(new Event('map-fixed-master-ready'));
        if(state.selected)syncStoreDeliveryWeekdays(state.selected);
        const applyView=async()=>{
          if(state.mode!=='BASE_60D'||!dateReady)return;
          replaceStoreSnapshot(periodRows,snapshotMeta);ensureDateVehicles();periodSelectionCache=null;
          if(state.selected&&baseVehicles.has(state.selected.customerCode)){
            const selected=fixedVehicleFor(state.selected.customerCode,storesByCode.get(state.selected.customerCode));
            Object.assign(state.selected,selected);
            if(periodBasis==='vehicle')state.selected.vehicle=selected.baseVehicle;
            const label=$('#detailBaseVehicle');if(label)label.textContent=MapPeriodUi.baseVehicleLabel(selected);
            syncDriverMasterUi();
          }
          state.fitRequested=false;await loadBaseMap();
          if(state.selected&&periodBasis==='vehicle'&&!filteredPeriodStores().some(row=>row.customerCode===state.selected.customerCode)){
            $('#mapStatusSub').textContent+=' · 선택 고객의 기준호차/센터가 갱신되어 현재 필터에서 제외됐습니다. 선택 정보는 유지합니다.';
          }
          $('#map').setAttribute('data-base-vehicle-metrics',JSON.stringify({apiMs:apiDiagnostics.get('base-vehicles')?.ms??null,appliedMs:Math.round(performance.now()-baseStarted),rows:rows.length,stale:!!baseVehicleMeta?.stale,refresh:baseVehicleMeta?.refresh||null,lastError:/^FIXED_(?:STORE|MASTER)_[A-Z_]+$/.test(baseVehicleMeta?.lastError||'')?baseVehicleMeta.lastError:null,cacheState:/^[A-Z_]{1,40}$/.test(baseVehicleMeta?.cacheState||'')?baseVehicleMeta.cacheState:null,progress:payload.progress?{phase:/^[A-Z_]{1,40}$/.test(payload.progress.phase||'')?payload.progress.phase:null,center:['011','012','013'].includes(payload.progress.center)?payload.progress.center:null,page:Number.isSafeInteger(payload.progress.page)?payload.progress.page:null,sourceRows:Number.isSafeInteger(payload.progress.sourceRows)?payload.progress.sourceRows:null,expectedRows:Number.isSafeInteger(payload.progress.expectedRows)?payload.progress.expectedRows:null}:null}));
        };
        const dialog=stageReadOnly&&$('#mapBatchDialog');
        if(dialog?.open){
          // The batch uses the verified assignments above while the map is behind the modal.
          if(!deferredBatchMapRefresh)dialog.addEventListener('close',()=>{
            const refresh=deferredBatchMapRefresh;
            deferredBatchMapRefresh=null;
            if(document.body.dataset.mapStaffState==='authenticated')void refresh?.().catch(()=>{});
          },{once:true});
          deferredBatchMapRefresh=applyView;
        }else{
          deferredBatchMapRefresh=null;
          await applyView();
        }
      }catch(error){
        if(isSilentRequestError(error))return;
        baseVehicleStatus=baseVehicles.size?'READY':'ERROR';baseVehicleMeta={...baseVehicleMeta,stale:true,refresh:'ERROR'};
        baseVehicles=new Map([...baseVehicles].map(([code,row])=>[code,{...row,baseVehicleStale:true}]));
        if(state.selected)syncStoreDeliveryWeekdays(state.selected);
        if(state.mode==='BASE_60D'&&dateReady){
          replaceStoreSnapshot(periodRows,snapshotMeta);periodSelectionCache=null;
          if(state.selected){state.selected.baseVehicleStale=true;const label=$('#detailBaseVehicle');if(label)label.textContent=MapPeriodUi.baseVehicleLabel(state.selected);}
          state.fitRequested=false;await loadBaseMap();
        }
        clearTimeout(baseVehicleTimer);baseVehicleTimer=setTimeout(()=>void loadBaseVehicles(),300000);
      }
      finally{baseVehicleRequest=null;}
    })();return baseVehicleRequest;
  }

  const archivedDatedAssignments = meta => meta?.reviewOnly === true && meta.source === 'STAGE_VERIFIED_DELIVERY_ARCHIVE';
  const usableDatedAssignments = meta => meta?.complete === true || archivedDatedAssignments(meta);
  function maxDailyDate() {
    return archiveView ? OpsmapDaily.dispatch(Date.now()) : localDate();
  }

  function rosterCenters() {
    const centers=['osan','honam','yeongnam'];
    return centers.includes(state.centerFilter)?[state.centerFilter]:centers;
  }

  function supportsRoster(center,saved) {
    if(!liveRosterCenters||liveRosterCenters.includes(center))return true;
    if(saved?.archiveIds)return saved.archiveIds.includes(OpsmapDaily.centers[center]);
    return Array.isArray(archivedRosterDates[center])&&archivedRosterDates[center].includes(saved?.date);
  }

  function rosterScopeStatus() {
    const saved=dailyRosters.get(state.selectedDate), centers=rosterCenters();
    const loaded=centers.map(center=>saved?.scopes.get(center)).filter(Boolean);
    const failures=centers.map(center=>saved?.errors.get(center)).filter(Boolean);
    const unsupported=centers.filter(center=>!supportsRoster(center,saved)&&!saved?.scopes.has(center));
    const partial=loaded.length<centers.length;
    const selected=selectedVehicles();
    const contributing=selected.length?loaded.filter(scope=>scope.rows.some(row=>row.state!=='CANCELLED'&&selected.includes(row.vehicle))):loaded;
    const observedScopes=contributing.length?contributing:loaded;
    const retained=observedScopes.some(scope=>saved.errors.has(scope.center)||!scope.currentReadComplete);
    const loading=dailyRead?.date===state.selectedDate&&centers.some(center=>dailyRead.pending.has(center));
    const observed=observedScopes.map(scope=>scope.lastSuccessAt||scope.publishedAt).filter(Boolean).sort()[0];
    const empty=!partial&&!retained&&!loading&&periodBasis==='vehicle'&&
      (periodVehicleScope!=='selected'||selected.length>0)&&loaded.every(scope=>selected.length
        ? scope.source.unassigned===0&&!scope.rows.some(row=>row.state!=='CANCELLED'&&selected.includes(row.vehicle))
        : scope.activeCount===0);
    return {loaded,failures,partial,unsupported,retained,loading,observed,empty};
  }

  function renderRosterReadState() {
    if (!rosterAuthorized) return;
    const {loaded,failures,partial,unsupported,retained,loading,observed}=rosterScopeStatus();
    const labels={osan:'오산',yeongnam:'영남',honam:'호남'};
    const unavailable=unsupported.length?unsupported.map(center=>labels[center]).join('·')+' 실시간 연결 미검증 · 보관자료 미확인':'';
    const saved=dailyRosters.get(state.selectedDate);
    const failedCenters=rosterCenters().filter(center=>saved?.errors.has(center)&&!saved.scopes.has(center));
    const failedLabel=failedCenters.map(center=>labels[center]+' '+OpsmapDaily.errorLabel(saved.errors.get(center))).join(' · ');
    const stored=loaded.filter(scope=>!scope.currentReadComplete||saved.errors.has(scope.center));
    const storedLabel=stored.length?stored.map(scope=>labels[scope.center]).join('·')+' '+state.selectedDate+' 보관 배차 · 실시간 미확인':'';
    const message=loaded.length ? retained?'마지막 확인 배차 유지':loading?'배차 갱신 중':'배차 확인'
      : loading?'배송지 조회 중':failures.length||unavailable?'착지 수 미확인':'배송지 조회 대기';
    const status=$('#freshnessState');
    status.setAttribute('aria-live','polite');
    status.textContent=[message,storedLabel,failedLabel,unavailable,loaded.length&&partial&&(!unavailable||failures.length)?'일부 센터 미확인':'',observed&&formatTime(observed,true)].filter(Boolean).join(' · ');
    $('#syncOperation').disabled=loading;
    if (!loaded.length) $('#mapStatusSub').textContent=status.textContent;
  }

  function rosterQuery(date,center,vehicle) {
    const params=new URLSearchParams({date,center});
    if (vehicle) params.set('vehicle',vehicle);
    return '/api/map-phase2b/private/dated-delivery?'+params;
  }

  function isStaffAccessError(error) {
    return [401,403].includes(error?.status)||error?.code==='STAFF_LOGIN_REQUIRED';
  }

  function installRoster(saved, verifiedRows) {
    if (!saved.scopes.size) return;
    const scopes=[...saved.scopes.values()];
    const rows=(verifiedRows||OpsmapDaily.rosterRows(scopes)).map(row=>{
      const snapshot=coordinateByCode.get(row.customerCode), registered=generalRegistryRows.get(row.customerCode);
      let point=snapshot||registered;
      if(registered?.coordinateRecoverySource==='SHARED_FIXED_COORDINATE_LEDGER'&&
          registered.coordinateSource==='STAGE_REGISTERED_OFFICIAL'&&
          (!snapshot||!hasMapCoordinates(snapshot)&&snapshot.coordinateSource!=='MANUAL_PIN'&&
            snapshot.coordinateStatus!=='CONFLICT'&&snapshot.resolutionStatus!=='ADDRESS_CHANGED_REVIEW_REQUIRED')){
        if(!hasVerifiedStageStorePoint(registered)||row.deliveryAddressHash!==registered.originalAddressHash||
            registered.customerRegistryAddressHash!==registered.originalAddressHash) return row;
        point=registered;
      }
      if (!point||point.customerRegistryStatus==='DELETED') return row;
      const conflict=point.coordinateStatus==='CONFLICT';
      return {...row,customerName:point.customerName||point.name,address:point.address||point.customerAddress,
        lat:conflict?null:point.lat,lng:conflict?null:point.lng,coordinateStatus:point.coordinateStatus,
        coordinateSource:point.coordinateSource,coordinateAccuracy:point.coordinateAccuracy,
        coordinateEvidence:point.coordinateEvidence,originalAddressHash:point.originalAddressHash,
        currentAddressHash:point.currentAddressHash};
    });
    const generatedAt=scopes.map(scope=>scope.lastSuccessAt||scope.publishedAt).filter(Boolean).sort().at(-1);
    installDaily({data:rows,meta:{date:saved.date,roster:true,complete:true,generatedAt}});
  }

  function ensureRosterCoordinates() {
    if (coordinateByCode.size||rosterCoordinateRequest) return;
    const owner=rosterCoordinateRequest={};
    void hybridUiReady.then(adapter=>adapter?.readGeneral({masterOnly:true})).then(payload=>payload||
      fetchJson('/api/map-phase2b/preview/snapshot',{channel:'daily-coordinates',timeout:15000})).then(payload=>{
      if (owner!==rosterCoordinateRequest||!rosterAuthorized||!Array.isArray(payload.data)||payload.meta?.complete===false) return;
      for (const row of payload.data) if (row.customerCode) coordinateByCode.set(String(row.customerCode),row);
      const saved=dailyRosters.get(state.selectedDate);
      if (state.mode==='DATE_ROUTE'&&saved) installRoster(saved);
    }).catch(error=>{
      if (owner===rosterCoordinateRequest&&isStaffAccessError(error)) purgeStaffData();
    }).finally(()=>{if(owner===rosterCoordinateRequest)rosterCoordinateRequest=null;});
  }

  async function changeRosterDate(date,conditions,{refresh=false}={}) {
    if (!rosterAuthorized||!OpsmapDaily.day(date)||date>maxDailyDate()) return;
    const startedAt=performance.now();
    if (state.mode!=='DATE_ROUTE'||date!==state.selectedDate) {
      dailyRead?.controller.abort();
      dailyRead=null;
      ++initialRequestId; clearTimeout(initialTimer); clearTimeout(periodTimer); ++periodRequestId;
      hybridUi?.cancel(); resetRoadRoute(); cancelManualRoadRoute();
      generalMap=false; switchMode('DATE_ROUTE');
      state.selectedDate=state.routeDate=date;
      state.driverKey='';selectedDriverKeys=[];
      resetDailyView(); requestMapFit(); clearNewAreaBatch();
      $('#addressJudgeResults').replaceChildren(); $('#results').replaceChildren();
      window.dispatchEvent(new CustomEvent('map-navigation-context-changed',{detail:{mode:'DATE_ROUTE',date}}));
    }
    if (conditions) {
      setSelectedVehicles(conditions.vehicles);
      state.centerFilter=conditions.centerFilter;
      periodVehicleScope=conditions.scope;
      refreshVehicleUi(false);
    }
    syncModeUi(); updateDateRange(date); $('#runListTool').open=true;
    for (const selector of ['#selectedDate','#date','#mobileDate']) {
      $(selector).value=date;
      $(selector).max=maxDailyDate();
    }
    const saved=dailyRosters.get(date)||{date,scopes:new Map(),errors:new Map(),chronologies:new Map(),retryAt:new Map()};
    dailyRosters.delete(date); dailyRosters.set(date,saved);
    while (dailyRosters.size>4) dailyRosters.delete(dailyRosters.keys().next().value);
    if (!isDailyDataReady()) installRoster(saved);
    ensureRosterCoordinates();
    // A verified lack of source coverage is scoped to this date and center.
    // Staff-initiated refresh can still check whether support became available.
    const now=Date.now();
    const session=window.MapStaffEntry?.session?.();
    const staffCurrent=document.body.dataset.mapStaffState==='authenticated'&&
      (!window.MapStaffEntry||session&&Math.min(session.expiresAt,session.idleExpiresAt)>now);
    const requested=rosterCenters().filter(center=>supportsRoster(center,saved)).filter(center=>refresh||(
      !(saved.retryAt.get(center)>now)&&
      (!staffCurrent||saved.errors.has(center)||!OpsmapDaily.freshRosterScope(saved.scopes.get(center),now))));
    if (dailyRead?.date===date) {
      for (const center of requested) if (!dailyRead.visited.has(center)) dailyRead.pending.add(center);
      return dailyRead.promise;
    }
    if(!requested.length){
      if(isDailyDataReady())await loadBaseMap();
      else renderRosterReadState();
      return;
    }
    const timing=routeAuditEnabled()?{requests:[]}:null;
    rosterTiming=timing;
    delete $('#map').dataset.rosterTiming;
    const elapsed=()=>Math.round(performance.now()-startedAt);
    const publishTiming=()=>{
      if(timing&&rosterTiming===timing&&rosterAuthorized&&state.mode==='DATE_ROUTE'&&state.selectedDate===date){
        $('#map').dataset.rosterTiming=JSON.stringify(timing);
      }
    };
    const read={date,controller:new AbortController(),pending:new Set(requested),visited:new Set()};
    dailyRead=read;
    const active=()=>rosterAuthorized&&read===dailyRead&&!read.controller.signal.aborted&&state.mode==='DATE_ROUTE'&&state.selectedDate===date;
    renderRosterReadState();
    async function readCenter() {
        while (active()) {
          const center=rosterCenters().find(candidate=>read.pending.has(candidate)&&!read.visited.has(candidate));
          if (!center) return;
          read.visited.add(center);
          const span=timing?{center,startedMs:elapsed()}:null;
          if(span)timing.requests.push(span);
          try {
            const response=await fetchJson(rosterQuery(date,center),{channel:'dated-roster:'+center,signal:read.controller.signal,
              timeout:16000,allowSourceError:true,onHeaders:headers=>{
                if(span)span.headersMs=elapsed();
                const ids=headers.get('X-Opsmap-Dated-Sources');
                if(!active()||!ids||!liveRosterCenters)return;
                saved.archiveIds=ids.split(',');
                for(const key of rosterCenters()) {
                  if(!liveRosterCenters.includes(key)&&supportsRoster(key,saved)&&!read.visited.has(key)&&
                      (refresh||!saved.scopes.has(key)))read.pending.add(key);
                }
              }});
            if (!active()) return;
            if(span)span.parsedMs=elapsed();
            const scope=OpsmapDaily.verifyRoster(response,date,center);
            const prior=saved.scopes.get(center);
            const before=prior?.lastSuccessAt||prior?.publishedAt||'';
            const after=scope.lastSuccessAt||scope.publishedAt||'';
            if (prior&&(after<before||!scope.currentReadComplete&&prior.currentReadComplete&&after===before)) {
              saved.errors.set(center,Error(scope.error||'DELIVERY_SOURCE_REGRESSION'));
              continue;
            }
            const sameSource=prior&&OpsmapDaily.sameRosterScope(prior,scope);
            const changed=!sameSource||prior.sha256!==scope.sha256;
            let verifiedRows;
            if(changed){
              const updated=new Map(saved.scopes);
              updated.set(center,scope);
              verifiedRows=OpsmapDaily.rosterRows(updated.values());
              saved.scopes=updated;
            }else saved.scopes.set(center,scope);
            if(span)span.verifiedMs=elapsed();
            if(prior&&!sameSource){
              for(const key of saved.chronologies.keys())if(key.startsWith(center+'|'))saved.chronologies.delete(key);
            }
            saved.errors.delete(center);
            saved.retryAt.delete(center);
            if (changed) {
              installRoster(saved,verifiedRows);
              if(span)span.renderedMs=elapsed();
              if(timing&&timing.firstListMs===undefined&&operationStops.length){
                timing.firstListMs=elapsed();
                requestAnimationFrame(()=>requestAnimationFrame(()=>{
                  timing.firstFrameMs=elapsed();
                  publishTiming();
                }));
              }
            }
          } catch (error) {
            if (!active()) return;
            if (isStaffAccessError(error)) {purgeStaffData();return;}
            saved.errors.set(center,error);
            if(error.status===503&&error.code==='DELIVERY_SOURCE_CENTER_UNVERIFIED')saved.retryAt.set(center,Date.now()+5*60000);
            else saved.retryAt.delete(center);
            if(span)span.failedMs=elapsed();
          } finally {
            read.pending.delete(center);
            if (active()) renderRosterReadState();
          }
        }
    }
    read.promise=(async()=>{
      try {
        // Render each verified center as it arrives. Keep the same two-read
        // limit as the server and pick queued scopes from the current selection.
        await Promise.all([readCenter(),readCenter()]);
        if(active()&&!saved.scopes.size&&date<localDate()&&!isDailyDataReady()){
          const archive=await fetchJson('/api/map-phase2b/preview/assignments?date='+date,
            {channel:'dated-legacy-archive',signal:read.controller.signal,timeout:12000})
            .then(value=>archivedDatedAssignments(value?.meta)?OpsmapDaily.validate(value,date):null).catch(()=>null);
          if(active()&&archive)installDaily(archive);
        }
      } finally {
        if (active()) {
          dailyRead=null;
          if (isDailyDataReady()) void loadBaseMap();
          else renderRosterReadState();
          if(timing){timing.finishedMs=elapsed();publishTiming();}
        }
      }
    })();
    return read.promise;
  }

  function currentRosterRoute() {
    const vehicles=selectedVehicles();
    if (vehicles.length!==1) return null;
    const saved=dailyRosters.get(state.selectedDate);
    if (!saved) return null;
    const vehicle=vehicles[0];
    const centers=new Set(operationStops.filter(row=>row.vehicle===vehicle).map(row=>row.dispatchCenterCode));
    if (centers.size!==1) return null;
    const [center]=centers;
    const scope=saved.scopes.get(center);
    return scope?{saved,scope,vehicle,key:center+'|'+vehicle}:null;
  }
  function dailyArrivalContext() {
    if (!isDailyDataReady() || !dailyMeta?.roster || hasDatedDriverFilter()) return null;
    const route = currentRosterRoute();
    if (route?.scope.center !== 'osan' || !operationStops.length) return null;
    return {
      date: state.selectedDate,
      vehicle: route.vehicle,
      complete: route.scope.sourceComplete === true && route.scope.scopeComplete === true,
      count: operationStops.length,
      visits: operationStops.length > 30 ? [] : operationStops.map(row => ({
        id: runVisitId(row), name: row.customerName || row.customerCode, order: row.order,
        lat: row.coordinateStatus === 'CONFLICT' ? null : row.lat,
        lng: row.coordinateStatus === 'CONFLICT' ? null : row.lng,
      })),
    };
  }
  function routeAuditEnabled() {
    return stageAddressBatchEnabled() && new URLSearchParams(location.search).get('opsmapQa') === 'route';
  }
  function noteChronologyRead(value) {
    if (routeAuditEnabled()) $('#map')?.setAttribute('data-chronology-read',JSON.stringify(value));
  }

  function visibleActualPoints() {
    const rows=dailyView?.shown||[];
    if (!dailyMeta?.roster) return OpsmapDaily.actualPoints(rows);
    const route=currentRosterRoute();
    const evidence=route?.saved.chronologies.get(route.key);
    return evidence?OpsmapDaily.rosterPoints(rows,evidence.points):[];
  }

  function applyRosterTimes() {
    if (!dailyMeta?.roster) return;
    const route=currentRosterRoute();
    const evidence=route?.saved.chronologies.get(route.key);
    for (const row of operationStops) row.actualCompletedAt=evidence?.status.get(row.deliveryId)||null;
  }

  async function loadRosterChronology() {
    const route=currentRosterRoute();
    if (!rosterAuthorized||!route||!operationStops.some(row=>row.status==='COMPLETED')) return;
    const {saved,scope,vehicle,key}=route;
    const requestKey=JSON.stringify([scope.date,scope.center,vehicle,scope.lastSuccessAt,scope.generation,scope.source.sha256]);
    const prior=dailyEvidenceReads.get(requestKey);
    if (prior?.pending) return prior.pending;
    if (prior?.nextAttempt>Date.now()) return;
    const entry={};
    noteChronologyRead({vehicle,stage:'request'});
    entry.pending=fetchJson(rosterQuery(scope.date,scope.center,vehicle),{channel:'dated-chronology:'+scope.center+'|'+vehicle,
      timeout:20000,allowSourceError:true}).then(response=>{
      const current=currentRosterRoute();
      if (!rosterAuthorized||current?.saved!==saved||current.key!==key||!OpsmapDaily.sameRosterScope(current.scope,scope)) return;
      if (routeAuditEnabled()) {
        const verification={};
        for (const row of response.rows||[]) if (row.state==='COMPLETED') {
          const type=/^(VERIFIED_INDIVIDUAL|BULK_CONFIRMED|NO_INDIVIDUAL_RECORD|TIME_UNVERIFIED|EVENT_CONFLICT)$/.test(row.verification)
            ? row.verification : 'OTHER';
          verification[type]=(verification[type]||0)+1;
        }
        noteChronologyRead({vehicle,stage:'response',sameScope:OpsmapDaily.sameRosterScope(scope,response),state:response.state,
          active:response.activeCount,eventRead:response.eventRead,points:response.chronology?.length,verification});
      }
      const evidence=OpsmapDaily.chronology(scope,response,vehicle);
      const retained=saved.chronologies.get(key);
      if (evidence.points.size||evidence.tiedCount||!retained) saved.chronologies.set(key,evidence);
      applyRosterTimes();
      renderRunList();
      drawRoute();

    }).catch(error=>{
      if (currentRosterRoute()?.key===key) noteChronologyRead({vehicle,stage:'failure',status:error.status||null,
        code:/^[A-Z_]{3,80}$/.test(error.code||error.message||'')?error.code||error.message:null});
      if (rosterAuthorized&&isStaffAccessError(error)) purgeStaffData();
    }).finally(()=>{
      entry.pending=null;
      entry.nextAttempt=Date.now()+30000;
    });
    dailyEvidenceReads.set(requestKey,entry);
    while (dailyEvidenceReads.size>32) dailyEvidenceReads.delete(dailyEvidenceReads.keys().next().value);
    return entry.pending;
  }


  function resetDailyView() {
    delete $('#map').dataset.dailyEvidence;
    rosterTiming=null;delete $('#map').dataset.rosterTiming;
    dateReady=false; datedSourceDate=''; dailyMeta=null; dailyView=null;
    state.currentRows=[]; state.routeRows=[]; operationStops=[];
    syncPeriodBasis();
    clearSelection(); clearMap(); renderRunList(); updateOperationMetrics(null);
  }
  function renderDailyReadState() {
    if(usesDeliveryRoster()&&!dailyMeta?.reviewOnly)return renderRosterReadState();
    const ready=isDailyDataReady(), loading=dailyRead?.date===state.selectedDate;
    const observed=dailyMeta?.sourceObservedAt || dailyMeta?.generatedAt || dailyMeta?.observedAt || dailyMeta?.checkedAt;
    const freshness=$("#freshnessState");
    freshness.setAttribute('aria-live','polite');
    freshness.textContent=loading?(ready?'갱신 중 · 마지막 정상 결과 표시':'배송지 조회 중')
      :dailyError?OpsmapDaily.errorLabel(dailyError)+(ready?' · 마지막 확인 결과 표시':' · 배송지 수 미확인')
      :ready?(dailyMeta.retained||dailyMeta.previousVerifiedRetained?'마지막 확인 결과 · 최신 확인 대기':
        dailyMeta.reviewOnly?'저장 기록 · 전체 배차 미확인':state.selectedDate+(dailyMeta.centerScope==='osan'?' 오산 편성 조회 완료 · 타 센터 미조회':' 편성 조회 완료'))
        +(observed?' · '+formatTime(observed):''):'배송지 조회 대기';
    $("#syncOperation").disabled=loading;
    if(!ready) $("#mapStatusSub").textContent=freshness.textContent;
  }
  function installDaily(payload) {
    const date=payload.meta.date;
    const sameView=isDailyDataReady();
    dailyMeta=payload.meta;
    if(!sameView || dailyView?.payload!==payload) {
      const selected=state.selected;
      replaceStoreSnapshot(payload.data,payload.meta);
      if(selected?.customerCode){
        const next=OpsmapDaily.selectVisit(allStores,selected,date);
        if(next)state.selected={...selected,...next};
        else if(!selected.outsideReason)clearSelection({preserveSearch:true});
      }
      datedSourceDate=date; dateReady=true;
      dailyView={payload};
      if(hasDatedDriverFilter())syncDatedDriverOptions();
      ensureDateVehicles();
      void loadBaseMap();
    }
    dailyMeta=payload.meta;
    lastRefreshedAt=payload.meta.sourceObservedAt||payload.meta.generatedAt||payload.meta.observedAt||payload.meta.checkedAt||'';
  }
  async function changeSelectedDate(date,queryConditions=null,{provided=null,refresh=false}={}) {
    if(usesDeliveryRoster())return changeRosterDate(date,queryConditions,{refresh});
    if(!OpsmapDaily.day(date)||date>maxDailyDate())return;
    const contextChanged=state.mode!=='DATE_ROUTE'||date!==state.selectedDate;
    generalMap=false;
    if(contextChanged){
      dailyRead?.controller.abort(); dailyRead=null; hybridUi?.cancel();
      ++initialRequestId; clearTimeout(initialTimer); clearTimeout(periodTimer); ++periodRequestId;
      resetRoadRoute(); cancelManualRoadRoute();
      switchMode('DATE_ROUTE');
      state.selectedDate=date; state.routeDate=date; state.driverKey=''; selectedDriverKeys=[];
      dailyError=null; resetDailyView(); requestMapFit();
      window.dispatchEvent(new CustomEvent('map-navigation-context-changed',{detail:{mode:'DATE_ROUTE',date}}));
      clearNewAreaBatch();
      $('#addressJudgeResults').replaceChildren(); $('#results').replaceChildren();
    }
    if(queryConditions){setSelectedVehicles(queryConditions.vehicles);state.centerFilter=queryConditions.centerFilter;periodVehicleScope=queryConditions.scope;refreshVehicleUi(false);}
    if(dailyRead?.date===date){if(queryConditions)void loadBaseMap();return dailyRead.promise;}
    syncModeUi(); $('#runListTool').open=true; updateDateRange(date);
    for(const id of ['#selectedDate','#date','#mobileDate']){$(id).value=date;$(id).max=maxDailyDate();}
    $('#syncOperation').textContent=date===localDate()?'↻ 현재상태 동기화':'↻ 데이터 새로고침';
    const cached=dailySnapshots.get(date);
    if(cached){dailySnapshots.delete(date);dailySnapshots.set(date,cached);installDaily(cached);if(queryConditions)void loadBaseMap();}
    const controller=new AbortController(), token=++dateRequestId;
    const read={date,controller};
    dailyRead=read; dailyError=null; renderDailyReadState();
    const owns=()=>dateRequestId===token&&state.mode==='DATE_ROUTE'&&state.selectedDate===date&&!controller.signal.aborted;
    read.promise=(async()=>{
      try{
        const adapter=await hybridUiReady;
        if(!owns())return;
        let response=provided||await adapter?.readDate(date);
        if(!owns())return;
        if(response?.meta?.coverageComplete===true && response.meta.rowCount===undefined)
          response={...response,meta:{...response.meta,rowCount:response.data.length}};
        response ||= await fetchJson('/api/map-phase2b/preview/assignments?date='+date,{channel:'selected-date',signal:controller.signal,timeout:45000});
        if(!owns())return;
        OpsmapDaily.validate(response,date);
        if(response.meta.retained===true || response.meta.previousVerifiedRetained===true || archivedDatedAssignments(response.meta)){
          if(response.meta.failure)dailyError=Object.assign(Error(response.meta.failure.code),response.meta.failure);
          if(cached?.meta.complete===true && cached.meta.retained!==true)return;
        }
        const version=meta=>meta.sourceGeneration??meta.sourceRevision??meta.version;
        const previousVersion=version(cached?.meta||{}), nextVersion=version(response.meta);
        if(cached?.meta.source===response.meta.source && Number.isSafeInteger(previousVersion)&&Number.isSafeInteger(nextVersion)&&nextVersion<previousVersion)
          throw Error('GENERATION_CHANGED');
        if(cached && JSON.stringify(cached.data)===JSON.stringify(response.data)){
          dailyMeta=response.meta;dailyView.payload=response;
          lastRefreshedAt=response.meta.sourceObservedAt||response.meta.generatedAt||response.meta.observedAt||response.meta.checkedAt||'';
          if(cached.meta.reviewOnly!==response.meta.reviewOnly)void loadBaseMap();
          else void loadDailyCompletionEvidence();
        }else installDaily(response);
        dailySnapshots.delete(date);dailySnapshots.set(date,response);
        while(dailySnapshots.size>4)dailySnapshots.delete(dailySnapshots.keys().next().value);
      }catch(error){if(owns())dailyError=error;}
      finally{if(owns()){dailyRead=null;renderDailyReadState();renderRunList();if(isDailyDataReady()&&!operationStops.length)updateOperationMetrics(verifiedEmptyDailyScope()?{totalStops:0,completedStops:0,remainingStops:0}:null);}}
    })();
    return read.promise;
  }

  function ensureDateVehicles() {
    const known = new Set(vehicleChecks().map(input => input.value));
    const vehicles = new Set();
    const baseGroups = new Map();
    for (const row of allStores) {
      if (row.baseVehicle) vehicles.add(row.baseVehicle);
      if (row.vehicle) vehicles.add(row.vehicle);
      for (const item of row.history || []) if (item.vehicle) vehicles.add(item.vehicle);
      if (row.baseVehicleGroup && !baseGroups.has(row.baseVehicle)) baseGroups.set(row.baseVehicle, row.baseVehicleGroup);
    }
    vehicles.forEach(vehicle => {
      if (known.has(vehicle)) return;
      const label = document.createElement("label");
      label.className = "vehicleItem";
      label.dataset.group=baseGroups.get(vehicle)||'';
      label.innerHTML = `<input type="checkbox" value="${esc(vehicle)}"><span class="vehicleNo">${esc(vehicleLabel(vehicle))}</span><span class="vehicleArea"></span>`;
      label.querySelector("input").onchange = () => applyVehicleFilter(selectedVehicles());
      $("#vehicleList").append(label);
      ["#vehicle", "#mobileVehicle", "#operationVehicle", "#mobileBaseVehicle"].forEach((id) => $(id).add(new Option(`${vehicleLabel(vehicle)}`, vehicle)));
    });
    $$('.vehicleItem').forEach(label=>{const group=baseGroups.get(label.querySelector('input')?.value);if(group)label.dataset.group=group;});
    sortVehicleControls();
  }

  function normalizeStore(customer, vehicle, vehicleIndex) {
    return {
      customerCode: String(customer.id || customer.code || customer.customerCode || "").trim(),
      deliveryId: customer.deliveryId || "",
      deliveryDate: customer.deliveryDate || "",
      customerName: customer.name || customer.customerName || "",
      address: customer.address || "",
      vehicle: String(vehicle.vehicle || "").replace(/호(?:차)?$/, ""),
      vehicleGroup: vehicle.group || "",
      center: customer.center || customer.centerName || '',
      dispatchCenterCode: customer.dispatchCenterCode || customer.centerCode || '',
      areaLabel: vehicle.area_label || "",
      lat: numberOrNull(customer.lat),
      lng: numberOrNull(customer.lng),
      coordinateSource: customer.coordinateSource || '',
      coordinateAccuracy: customer.coordinateAccuracy || '',
      storeInteriorVerified: customer.storeInteriorVerified === true,
      deliveryPattern: customer.delivery_pattern || "",
      region: customer.region || "",
      addressRegion: customer.addressRegion || '',
      addressMunicipality: customer.addressMunicipality || '',
      addressAdministrativeRegion: customer.addressAdministrativeRegion || '',
      ton: customer.ton || vehicle.primary_ton || "",
      dailyAmount: customer.avg_order_amount ?? null,
      color: vehicleColor(vehicle.vehicle),
      adminCode: String(customer.admin_code || ""),
      raw: customer,
      vehicleRaw: vehicle,
      status: customer.status === "COMPLETED" || !customer.status && customer.appRecorded === true ? "COMPLETED" : customer.status === "PENDING" || !customer.status && customer.appRecorded === false ? "PENDING" : "",
      actualCompletedAt: customer.actualDeliveryEvents?.map(event=>event.at).sort()[0] || customer.actualDeliveryEvent?.at || null,
      actualDeliveryEvent: customer.actualDeliveryEvent || null, actualDeliveryEvents:customer.actualDeliveryEvents,
      order: Number(customer.order || customer.sequence || customer.stopOrder) || null
    };
  }

  function numberOrNull(value) {
    if (value == null || String(value).trim() === "") return null;
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
  }

  function vehicleColor(vehicle) {
    return Phase2bUi.vehicleColor(vehicle);
  }

  const optionalNewVehicles = new Set(['영남신규','호남신규']);
  const baseVehicleKey = value => normalizeVehicle(value).replace(/\s/g,'');
  const optionalNewVehicle = value => optionalNewVehicles.has(baseVehicleKey(value));
  function mapShowsNewVehicle(row,selected) {
    const key=baseVehicleKey(row.baseVehicle||row.vehicle);
    return !optionalNewVehicles.has(key)||selected.has(key);
  }

  function selectedVehicles() {
    const checks = vehicleChecks();
    state.selectedVehicles = checks.filter(item => item.checked).map(item => item.value);
    allVehiclesSelected = checks.every(item => item.checked || state.mode==='BASE_60D'&&optionalNewVehicle(item.value));
    return state.selectedVehicles;
  }

  function showSelectedVehicleStores() {
    return state.mode === 'BASE_60D' && periodBasis === 'vehicle' &&
      state.selectedVehicles.length > 0 && !allVehiclesSelected;
  }

  function setSelectedVehicles(values,{keepRoadRoute=false}={}) {
    if(!keepRoadRoute){drilledBaseVehicle='';resetRoadRoute();}
    const wanted = new Set((values || []).map(String));
    vehicleChecks().forEach((item) => { item.checked = wanted.has(item.value); });
  }

  function primarySelectedVehicle() {
    return normalizeVehicle($("#operationVehicle")?.value || selectedVehicles()[0] || "");
  }

  function requestMapFit() {
    if (dispatchReferenceFitsMap) return;
    mapCamera?.releaseFocus();
    state.fitRequested = true;
    state.userMovedMap = false;
  }

  function vehicleChecks() {
    return $$("#vehicleList input[type=checkbox]");
  }

  function vehicleListGroup(value) {
    return ({osan:'osan',yeongnam:'yeongnam',honam:'honam','011':'osan','012':'yeongnam','013':'honam','오산':'osan','영남':'yeongnam','호남':'honam','오산센터':'osan','영남센터':'yeongnam','호남센터':'honam'})[String(value || '').trim()] || 'unknown';
  }

  let vehicleRegions;
  function currentVehicleRegions() {
    const dated = state.mode === 'DATE_ROUTE';
    const ready = !dated || isDailyDataReady();
    if (vehicleRegions?.rows === allStores && vehicleRegions.dated === dated && vehicleRegions.ready === ready) return vehicleRegions.byVehicle;
    const picker = window.MapVehiclePickerRegions;
    const byVehicle = new Map();
    const termsByRegion = new Map();
    if (ready) for (const row of allStores) {
      if (row.customerRegistryStatus === 'DELETED') continue;
      const verified = row.baseVehicleState === 'VERIFIED_MASTER' && row.baseVehicleSource === 'FIXED_DISPATCH_PRIMARY' && /^[a-f0-9]{64}$/.test(row.baseVehicleVersion || '');
      const vehicle = dated ? row.vehicle : verified && row.baseVehicle;
      if (!vehicle) continue;
      const area = row.addressAdministrativeRegion ? null : picker?.addressRegionParts?.(row.address);
      const municipality = row.addressMunicipality || area?.municipality;
      const region = row.addressAdministrativeRegion || area?.region || municipality;
      if (!region) continue;
      if (!byVehicle.has(vehicle)) byVehicle.set(vehicle, {places: new Map(), terms: new Set()});
      const {places, terms} = byVehicle.get(vehicle);
      const label = municipality || region;
      places.set(label, (places.get(label) || 0) + 1);
      if (!termsByRegion.has(region)) termsByRegion.set(region, picker?.vehicleRegionTerms?.(region) || [region]);
      for (const term of termsByRegion.get(region)) terms.add(term);
    }
    for (const area of byVehicle.values()) {
      const ordered = [...area.places].sort(([a, countA], [b, countB]) => countB - countA || a.localeCompare(b, 'ko'));
      const shown = ordered.slice(0, 3).map(([name]) => name).join(' / ');
      area.terms = [...area.terms];
      area.summary = shown + (ordered.length > 3 ? ` 외 ${ordered.length - 3}지역` : '');
    }
    vehicleRegions = { rows: allStores, dated, ready, byVehicle };
    return byVehicle;
  }

  function filterVehicleList() {
    const query = $('#vehicleQuery').value.normalize('NFKC').trim();
    const regionQuery = window.MapVehiclePickerRegions?.vehicleRegionQuery?.(query) ?? query;
    const nationwideSearch = state.mode === 'BASE_60D' && Boolean(query);
    const centers = {osan:'오산센터',yeongnam:'영남센터',honam:'호남센터',unknown:'센터 미확인'};
    const regions = currentVehicleRegions();
    const visibleGroups = new Set();
    $$('#vehicleList .vehicleItem').forEach(item => {
      const vehicle = item.querySelector('input').value;
      const region = regions.get(vehicle);
      const area = item.querySelector('.vehicleArea');
      const label = vehicle === '오산신규' ? '' : region?.summary || '담당 지역 미확인';
      if (area.textContent !== label) area.textContent = label;
      const group = vehicleListGroup(item.dataset.group);
      const matchesCenter = nationwideSearch || !state.centerFilter || group === vehicleListGroup(state.centerFilter);
      const visible = matchesCenter && (Phase2bUi.vehicleMatches(query, vehicle) ||
        centers[group].replace(/\s/g, '').includes(regionQuery) ||
        region?.terms.some(term => term.startsWith(regionQuery)));
      item.style.display = visible ? 'flex' : 'none';
      if (visible) visibleGroups.add(item.dataset.listGroup);
    });
    $$('#vehicleList .vehicleGroupHeading').forEach(heading => {
      heading.hidden = !visibleGroups.has(heading.dataset.listGroup);
    });
    $('#selectAllVehicles').disabled = !visibleGroups.size;
  }

  function visibleVehicleItems() {
    return $$('#vehicleList .vehicleItem').filter(item => item.style.display !== 'none');
  }

  function applyVehicleFilter(vehicles) {
    if (state.mode === 'BASE_60D' && state.centerFilter && $('#vehicleQuery').value.trim()) {
      const chosen = new Set(vehicles);
      if ($$('#vehicleList .vehicleItem').some(item =>
        chosen.has(item.querySelector('input').value) && vehicleListGroup(item.dataset.group) !== state.centerFilter)) {
        state.centerFilter = '';
        periodSelectionCache = null;
        periodListLimit = 0;
      }
    }
    setSelectedVehicles(vehicles);
    periodVehicleScope = vehicles.length ? 'selected' : 'all';
    $('#vehicleSelect').classList.remove('open');
    refreshVehicleUi(true, { preserveSearch: true });
  }

  function sortVehicleControls() {
    const list = $('#vehicleList'), groups = ['osan','yeongnam','honam','unknown'];
    const names = {osan:'오산',yeongnam:'영남',honam:'호남',unknown:'미확인'};
    const items = $$('#vehicleList .vehicleItem');
    const osanNewLast = (a,b) => Number(a==='오산신규')-Number(b==='오산신규');
    const keepNewLast = state.mode==='BASE_60D';
    const groupKey = item => vehicleListGroup(item.dataset.group);
    const vehicleKey = item => item.querySelector('input').value;
    const hired = item => /^용/.test(item.querySelector('input').value.trim());
    const sortKey = item => item.querySelector('input').value.trim().replace(/^용(?:차)?[\s-]*/, '');
    items.sort((a,b) => (keepNewLast?osanNewLast(vehicleKey(a),vehicleKey(b)):0) || groups.indexOf(groupKey(a)) - groups.indexOf(groupKey(b)) ||
      Number(hired(a)) - Number(hired(b)) || naturalCompare(sortKey(a),sortKey(b)) || naturalCompare(vehicleKey(a),vehicleKey(b)));
    list.querySelectorAll('.vehicleGroupHeading').forEach(heading => heading.remove());
    let previous = '';
    for (const item of items) {
      if(keepNewLast&&vehicleKey(item)==='오산신규'){
        item.dataset.listGroup='osan-new';list.append(item);continue;
      }
      const group = groupKey(item), key = group + (hired(item) ? '-hired' : '');
      item.dataset.listGroup = key;
      if (key !== previous) {
        const heading = document.createElement('div');heading.className = 'vehicleGroupHeading';heading.dataset.listGroup = key;
        heading.textContent = names[group] + (hired(item) ? ' · 용차' : '');list.append(heading);previous = key;
      }
      list.append(item);
    }
    for (const id of ['#vehicle','#mobileVehicle','#operationVehicle','#mobileBaseVehicle']) {
      const select = $(id), value = select.value;
      [...select.options].filter(option => option.value).sort((a,b) => (id==='#mobileBaseVehicle'?osanNewLast(a.value,b.value):0)||naturalCompare(a.value,b.value)).forEach(option => select.add(option));
      select.value = value;
    }
    filterVehicleList();
  }

  function initVehicles() {
    const vehicles = SOURCE.vehicles.map((item) => String(item.vehicle)).sort(naturalCompare);
    $("#vehicleList").innerHTML = SOURCE.vehicles.slice().sort((a, b) => naturalCompare(a.vehicle, b.vehicle)).map((vehicle) => `
      <label class="vehicleItem" data-group="${esc(vehicle.group || "")}">
        <input type="checkbox" value="${esc(vehicle.vehicle)}">
        <span class="vehicleNo">${esc(vehicleLabel(vehicle.vehicle))}</span>
        <span class="vehicleArea">${esc(vehicle.area_label || vehicle.primary_area || vehicle.group || "권역")}</span>
      </label>`).join("");
    vehicleChecks().forEach((input) => { input.onchange = () => applyVehicleFilter(selectedVehicles()); });
    [$("#vehicle"), $("#mobileVehicle"), $("#operationVehicle")].forEach((select) => {
      select.innerHTML = '<option value="">전체 호차</option>' + vehicles.map((vehicle) => `<option value="${esc(vehicle)}">${esc(vehicleLabel(vehicle))}</option>`).join("");
      select.value = "";
    });
    $("#mobileBaseVehicle").innerHTML = `<option value="">전체 호차</option>${vehicles.map((vehicle) => `<option value="${esc(vehicle)}">${esc(vehicleLabel(vehicle))}</option>`).join("")}`;
    $("#operationVehicle").value = "";
    sortVehicleControls();
    refreshDriverMaster();
  }

  let driverMasterDate='',driverMasterPending=null,driverMasterRequestId=0,driverMasterState='idle',driverMasterCheckedAt=0;
  function driverReferenceDate(){return state.mode==='DATE_ROUTE'?state.selectedDate:localDate();}
  function resetDriverMaster(){
    ++driverMasterRequestId;requestControllers.get('driver-master')?.controller.abort('context-changed');
    driverMasterPending=null;driverMasterDate='';driverMasterState='idle';driverMasterCheckedAt=0;driverByVehicle.clear();selectedDriverContact?.clear();
    syncDriverMasterUi();
  }
  const selectedDriverContact=window.MapDriverContact?.create({getTarget:()=>$('#detailDriver'),onRender:()=>positionDetailPopup(),
    hasBaseAssignment:(vehicle,date)=>driverMasterDate===date&&driverMasterState==='ready'&&
      Date.now()-driverMasterCheckedAt<300000&&driverByVehicle.has(vehicle)});
  function stageDriverCenter(row, routeMode) {
    return vehicleListGroup(routeMode ? row.dispatchCenterCode : row.baseVehicleGroup);
  }
  function refreshSelectedDriverContact(){
    if(window.OPSMAP_DRIVER_CONTACT_ENABLED!==true)return;
    const row=state.selected;if(!row||!selectedDriverContact)return;
    const route=state.mode==='DATE_ROUTE',vehicle=normalizeVehicle(route?row.vehicle:row.baseVehicle),date=driverReferenceDate();
    const verifiedBase=row.baseVehicleState==='VERIFIED_MASTER'&&row.baseVehicleSource==='FIXED_DISPATCH_PRIMARY'&&/^[a-f0-9]{64}$/.test(row.baseVehicleVersion||'');
    const scopedCenter=window.OPSMAP_DRIVER_CONTACT_CENTER;
    if(scopedCenter&&stageDriverCenter(row,route)!==scopedCenter)return;
    const context=/^[A-Z]\d+$/.test(row.customerCode||'')&&vehicle&&(route||verifiedBase)?{customerCode:row.customerCode,vehicle,date,context:route?'DATE_ROUTE':'BASE'}:null;
    if(context&&route&&scopedCenter){
      if(!/^(?:osan|yeongnam|honam)$/.test(row.dispatchCenterCode||'')||!/^[a-f0-9]{64}$/.test(row.deliveryId||'')){
        void selectedDriverContact.load(null);
        return;
      }
      context.center=row.dispatchCenterCode;
      context.deliveryId=row.deliveryId;
    }
    void selectedDriverContact.load(context);
  }
  function storeDriverDetail(row){
    const routeMode=state.mode==='DATE_ROUTE',date=driverReferenceDate();
    const verifiedBase=row.baseVehicleState==='VERIFIED_MASTER'&&row.baseVehicleSource==='FIXED_DISPATCH_PRIMARY'&&/^[a-f0-9]{64}$/.test(row.baseVehicleVersion||'');
    const vehicle=normalizeVehicle(routeMode?row.vehicle:row.baseVehicle);
    const detail={label:routeMode?'확정 기사':'정규 기사',text:'담당 기사 정보 없음',title:'',source:''};
    if(!routeMode&&(!verifiedBase||!vehicle)){detail.text+=' · 기준호차 확인 필요';return detail;}
    const scopedCenter=window.OPSMAP_DRIVER_CONTACT_CENTER;
    if(scopedCenter&&stageDriverCenter(row,routeMode)!==scopedCenter)return {...detail,text:'이 센터의 기사 연락처를 조회할 수 없습니다.',source:'CENTER_UNVERIFIED'};
    // A historical delivery driver is never the current base-vehicle assignment.
    if(routeMode)return {...detail,text:String(row.driverName||'').trim()||
      (scopedCenter?'담당 기사 확인 중…':'담당 기사 정보 없음'),title:'',source:'ASSIGNMENT'};
    if(window.OPSMAP_DRIVER_CONTACT_ENABLED!==true)return {...detail,text:'기사 연락처를 조회할 수 없습니다.',source:'DISABLED'};
    const driver=driverMasterDate===date?driverByVehicle.get(vehicle):null;
    const name=String(driver?.driverName||driver?.name||'').trim();
    if(!name){
      if(driverMasterState==='loading')detail.text='담당 기사 불러오는 중…';
      else if(driverMasterState==='error'&&driverMasterDate===date)detail.text='담당 기사 조회 실패';
      else if(scopedCenter)detail.text='담당 기사 확인 중…';
      return detail;
    }
    return {...detail,text:window.MapDriverContact?.fixedDriverLabel(name)||name,title:'',source:'VEHICLE_DRIVER_MASTER'};
  }
  function syncDriverMasterUi(){
    const date=driverReferenceDate(),current=driverMasterDate===date;
    [$('#vehicle'),$('#mobileVehicle'),$('#operationVehicle')].forEach(select=>[...(select?.options||[])].forEach(option=>{
      if(!option.value)return;
      const driver=current?driverByVehicle.get(normalizeVehicle(option.value)):null;
      const name=String(driver?.driverName||driver?.name||'').trim();
      option.textContent=vehicleLabel(option.value)+(name?' · '+(window.MapDriverContact?.fixedDriverLabel(name)||name):'');
    }));
    const label=$('#detailDriverLabel'),value=$('#detailDriver');
    if(state.selected&&label&&value){const detail=storeDriverDetail(state.selected);label.textContent=detail.label;value.textContent=detail.text;value.title=detail.title;value.dataset.source=detail.source;refreshSelectedDriverContact();}
  }
  async function refreshDriverMaster() {
    if(window.OPSMAP_DRIVER_CONTACT_ENABLED!==true){driverMasterState='disabled';driverByVehicle.clear();syncDriverMasterUi();return;}
    const observedDate=driverReferenceDate(),observedMode=state.mode;
    if(!observedDate)return;
    const scopedCenter=window.OPSMAP_DRIVER_CONTACT_CENTER;
    if(scopedCenter&&(observedMode!=='BASE_60D'||state.centerFilter!==scopedCenter)){
      if(driverMasterDate||driverMasterPending)resetDriverMaster();
      return;
    }
    if(driverMasterDate===observedDate&&['ready','error'].includes(driverMasterState)&&Date.now()-driverMasterCheckedAt<300000){syncDriverMasterUi();return;}
    if(driverMasterPending?.date===observedDate&&driverMasterPending.mode===observedMode){syncDriverMasterUi();return;}
    const requestId=++driverMasterRequestId;
    driverMasterPending={id:requestId,date:observedDate,mode:observedMode};driverMasterDate='';driverMasterState='loading';driverByVehicle.clear();syncDriverMasterUi();
    try {
      const query = new URLSearchParams({date:observedDate,...(scopedCenter?{center:scopedCenter}:{})});
      const payload = await fetchJson('/api/vehicle-driver-master?'+query, { channel: "driver-master", ttl: 300000, timeout: 15000 });
      if(requestId!==driverMasterRequestId||state.mode!==observedMode||driverReferenceDate()!==observedDate||scopedCenter&&state.centerFilter!==scopedCenter)return;
      const rows = payload.vehicles || payload.results || [];
      if(!Array.isArray(rows))throw Error('DRIVER_MASTER_INVALID');
      rows.forEach(row=>{const vehicle=normalizeVehicle(row.vehicle||row.vehicleNumber);if(vehicle&&(!row.effectiveDate||row.effectiveDate<=observedDate))driverByVehicle.set(vehicle,row);});
      driverMasterDate=observedDate;driverMasterState='ready';driverMasterCheckedAt=Date.now();syncDriverMasterUi();
    } catch (_) {
      if(requestId!==driverMasterRequestId||state.mode!==observedMode||driverReferenceDate()!==observedDate)return;
      driverMasterDate=observedDate;driverMasterState='error';driverMasterCheckedAt=Date.now();driverByVehicle.clear();syncDriverMasterUi();
    } finally {if(driverMasterPending?.id===requestId)driverMasterPending=null;}
  }

  window.addEventListener('map-driver-capability',()=>{selectedDriverContact?.clear();void refreshDriverMaster();});
  document.addEventListener('visibilitychange',()=>{
    if(!document.hidden&&document.body.dataset.mapStaffState==='authenticated'&&$('#detailSection').classList.contains('open'))refreshSelectedDriverContact();
  });
  window.addEventListener('pagehide',event=>{if(!event.persisted){clearTemporaryPins();mapCamera?.dispose();}});

  function naturalCompare(a, b) {
    return String(a).localeCompare(String(b), "ko", { numeric: true });
  }

  function releaseMapHandlers() {
    closeQuickRoute();
    mapGestureEvents?.abort();mapGestureEvents=null;
    mapObserver?.disconnect();mapObserver=null;
    if(resizeFrame!==null){cancelAnimationFrame(resizeFrame);resizeFrame=null;}
    if(temporaryRemoveFrame!==null){cancelAnimationFrame(temporaryRemoveFrame);temporaryRemoveFrame=null;}
    for(const [owner,name,fn] of mapHandlers)window.kakao?.maps?.event?.removeListener?.(owner,name,fn);
    mapHandlers=[];
  }

  let frameAudit=null,frameAuditId=0;
  function auditMapFrames(map,gesture) {
    if(!stageAddressBatchEnabled()||window.location.hash!=='#opsmap-frame-audit'||frameAudit)return;
    const scope=frameAudit={id:++frameAuditId,started:performance.now(),previous:null,frames:[],focused:0,visible:0};
    const before=map.getCenter(),lat=before.getLat(),lng=before.getLng(),level=map.getLevel();
    const longFrames={count:0,maxMs:0,blockingMs:0,styleLayoutMs:0,scripts:{}};
    let observer=null;
    const recordLongFrames=entries=>{
      for(const entry of entries){
        if(entry.startTime+entry.duration<scope.started)continue;
        longFrames.count++;
        longFrames.maxMs=Math.max(longFrames.maxMs,Math.round(entry.duration));
        longFrames.blockingMs+=Math.round(entry.blockingDuration||0);
        if(entry.styleAndLayoutStart)longFrames.styleLayoutMs+=Math.round(Math.max(0,entry.startTime+entry.duration-entry.styleAndLayoutStart));
        for(const script of entry.scripts||[]){
          let url;
          try{url=new URL(script.sourceURL);}catch{ /* An unattributed script has no absolute URL. */ }
          const owner=url?.origin===location.origin
            ?(url.pathname.endsWith('/map-phase2b-runtime.js')?'mapRuntime':'stage')
            :url&&/(?:^|\.)(?:kakao\.com|kakaocdn\.net|daumcdn\.net)$/.test(url.hostname)?'kakao':'other';
          const summary=longFrames.scripts[owner]??={count:0,maxMs:0,totalMs:0,forcedStyleLayoutMs:0};
          summary.count++;
          summary.maxMs=Math.max(summary.maxMs,Math.round(script.duration));
          summary.totalMs+=Math.round(script.duration);
          summary.forcedStyleLayoutMs+=Math.round(script.forcedStyleAndLayoutDuration||0);
        }
      }
    };
    if(window.PerformanceObserver?.supportedEntryTypes?.includes('long-animation-frame')){
      observer=new PerformanceObserver(list=>recordLongFrames(list.getEntries()));
      observer.observe({type:'long-animation-frame'});
    }
    const sample=timestamp=>{
      if(state.map!==map||document.body.dataset.mapStaffState!=='authenticated'){
        observer?.disconnect();
        frameAudit=null;
        return;
      }
      if(scope.previous!==null){
        scope.frames.push(timestamp-scope.previous);
        if(document.hasFocus())scope.focused++;
        if(document.visibilityState==='visible')scope.visible++;
      }
      scope.previous=timestamp;
      if(timestamp-scope.started<2200&&scope.frames.length<240){requestAnimationFrame(sample);return;}
      if(observer){recordLongFrames(observer.takeRecords());observer.disconnect();}
      frameAudit=null;
      const after=map.getCenter(),changed=lat!==after.getLat()||lng!==after.getLng()||level!==map.getLevel();
      const intervals=scope.frames.sort((a,b)=>a-b),count=intervals.length,total=intervals.reduce((a,b)=>a+b,0);
      $('#map').dataset.frameAudit=JSON.stringify({id:scope.id,gesture,changed,frames:count,focused:scope.focused,
        visible:scope.visible,levelBefore:level,levelAfter:map.getLevel(),viewport:innerWidth,
        initialMs:Math.round(timestamp-scope.started-total),
        longAnimationFrames:observer?longFrames:null,
        fps:total>0?Number((1000*count/total).toFixed(2)):null,
        p95Ms:count?Number(intervals[Math.ceil(count*.95)-1].toFixed(2)):null,maxMs:count?Number(intervals.at(-1).toFixed(2)):null});
    };
    requestAnimationFrame(sample);
  }

  function initMap() {
    if(state.map){mapCamera?.scheduleRelayout();return Promise.resolve(state.map);}
    if(mapInitializing)return mapInitializing;
    performance.mark('opsmap-sdk-start');
    $('#map').dataset.sdkState='loading';
    mapInitializing=window.KakaoMapsAdapter.ready().then(()=>{
      $('#map').replaceChildren();state.map=new kakao.maps.Map($('#map'),{center:new kakao.maps.LatLng(36.7,127.7),level:13,tileAnimation:false});
      $('#map').dataset.sdkState='ready';
      performance.mark('opsmap-sdk-ready');
      mapCamera=window.MapViewPolicy?.createCamera({map:state.map,element:$('#map')});
      const owner=state.map;
      const userGesture=()=>{if(state.map!==owner)return;mapCamera?.userGesture();state.userMovedMap=true;state.fitRequested=false;};
      mapGestureEvents=new AbortController();
      const capture={capture:true,signal:mapGestureEvents.signal};
      $('#map').addEventListener('contextmenu',openQuickRoute,capture);
      document.addEventListener('pointerdown',e=>{
        if(quickRoutePin&&!quickRouteMenu.contains(e.target))closeQuickRoute();
      },capture);
      document.addEventListener('keydown',e=>{
        if(quickRoutePin&&e.key==='Escape'){e.preventDefault();e.stopPropagation();closeQuickRoute();}
      },capture);
      for(const type of ['resize','map-navigation-context-changed','map-navigation-logout','pagehide','blur'])
        window.addEventListener(type,closeQuickRoute,{signal:mapGestureEvents.signal});
      for(const type of ['wheel','pointerdown','touchstart'])$('#map').addEventListener(type,userGesture,{passive:true,signal:mapGestureEvents.signal});
      const layoutListener={capture:true,passive:true,signal:mapGestureEvents.signal};
      window.addEventListener('scroll',scheduleTemporaryRemoveButtons,layoutListener);
      window.visualViewport?.addEventListener('resize',scheduleTemporaryRemoveButtons,layoutListener);
      window.visualViewport?.addEventListener('scroll',scheduleTemporaryRemoveButtons,layoutListener);
      if(window.KakaoMapsAdapter?.geocoder)window.kakaoGeocoder ||= window.KakaoMapsAdapter.geocoder();
      const listen=(name,fn)=>{
        const guarded=(...args)=>{if(state.map===owner)fn(...args);};
        kakao.maps.event.addListener(owner,name,guarded);mapHandlers.push([owner,name,guarded]);
      };
      const startMotion=()=>{if(state.map===owner){mapMoving=true;cancelViewportRender();}};
      listen('dragstart',()=>{startMotion();userGesture();auditMapFrames(owner,'drag');});
      listen('zoom_start',()=>{
        startMotion();
        if(Date.now()>=state.suppressMapEventsUntil){userGesture();auditMapFrames(owner,'zoom');}
      });
      listen('center_changed',closeQuickRoute);
      listen('zoom_start',closeQuickRoute);
      listen('center_changed',scheduleTemporaryRemoveButtons);
      listen('zoom_changed',scheduleTemporaryRemoveButtons);
      listen('idle',()=>{
        if(state.map!==owner)return;
        mapMoving=false;
        viewportMetrics.idles++;
        if(!dateReady||markerFrame!==null)return;
        const mode=state.mode;
        const frame=markerFrame=requestAnimationFrame(()=>{
          if(markerFrame!==frame)return;
          markerFrame=null;
          if(mapMoving||!dateReady||state.map!==owner||state.mode!==mode||mode==='DATE_ROUTE'&&!isDailyDataReady()||
            document.body.dataset.mapStaffState!=='authenticated'&&window.MapStaffEntry)return;
          positionTemporaryRemoveButtons();
          if(renderStops(state.currentRows,{viewportOnly:true,fromIdle:true,numbered:mode==='DATE_ROUTE'})){
            viewportMetrics.renders++;
            positionTemporaryDistanceLabel();deferMapAddressWork();
          }else viewportMetrics.skipped++;
          $('#map').dataset.viewportMetrics=JSON.stringify(viewportMetrics);
        });
      });
      listen('click',event=>{
        if(searchTemporaryClick)return searchTemporaryClick(event);
        clearSelection();
      });
      if(window.ResizeObserver){mapObserver=new ResizeObserver(()=>{if(state.map!==owner)return;markerLayoutVersion++;if(resizeFrame)return;resizeFrame=requestAnimationFrame(()=>{resizeFrame=null;if(state.map!==owner)return;mapCamera?.scheduleRelayout();scheduleDetailPosition();});});for(const node of $$('#map,#leftPanel,#detailSection,#approvedSiteHeader,#mapTopReadout,#mapTopControls,#mobileWorkspace'))mapObserver.observe(node);}
      loadBaseMap();window.dispatchEvent(new CustomEvent('map-sdk-ready'));return state.map;
    }).catch(()=>{cancelViewportRender();releaseMapHandlers();mapCamera?.dispose();mapCamera=null;state.map=null;$('#map').dataset.sdkState='error';setMapMessage('카카오 지도 연결을 확인해 주세요. 매장 검색·목록은 계속 사용할 수 있습니다.');const retry=document.createElement('button');retry.id='retryMapSdk';retry.textContent='지도 다시 연결';retry.onclick=()=>{window.KakaoMapsAdapter.reset();void initMap();};$('#map').append(retry);loadBaseMap();return null;}).finally(()=>{mapInitializing=null;});
    return mapInitializing;
  }

  function setMapMessage(message) {
    $("#map").innerHTML = `<div style="display:grid;place-items:center;height:100%;color:#667085;background:#f8fafc">${esc(message)}</div>`;
  }

  function clearMap() {
    franchiseLayer?.prepare({eligible:false});
    clearTemporaryRadius();
    cancelViewportRender();lastMarkerViewport=null;
    searchNeighborhood=null;
    areaViewportIndex=null;
    delete $('#map').dataset.areaViewport;
    detachedMarkers.clear();
    clearSearchSelectedOverlay();
    closeClusterPanel(); clearActualRoute();
    [...state.overlays, ...state.lines].forEach((item) => item.setMap?.(null));
    state.overlays = [];
    state.lines = [];
    markerEntries.clear(); indexedRows = null; pointIndex = null;
  }

  function clearSelection({preserveSearch=false,fast=false}={}) {
    closeQuickRoute();
    clearAdjacentFocus();
    const hadRecentSearchPoint = usesRecentOperations() && Boolean(recentOperationsSearchCode);
    const hadSharedStorePin=state.mode==='BASE_60D'&&state.selected?.customerCode&&state.overlays.some(overlay=>{
      const row=mapMarkerRows.get(overlay.getContent?.());
      return row?.customerCode===state.selected.customerCode&&row.clusterRows?.length>1;
    });
    recentOperationsSearchCode = '';
    clearSearchSelectedOverlay();
    addressFocusRequest=null;
    if(!preserveSearch){invalidateUnifiedSearch();closeUnifiedSearchResults();cancelAddressLookup();}
    temporaryDetailPoint=null;
    ++cameraSelection;mapCamera?.releaseFocus();
    closeClusterPanel();
    const temporarySelection = Boolean(state.selected?.outsideReason);
    window.MapStaff?.clear();selectedDriverContact?.clear();
    if($("#detail").contains($("#staffAuxContent")))$("#detailSection").append($("#staffAuxContent"));
    ++state.detailRequestId;
    requestControllers.get("store-detail")?.controller.abort("superseded");
    activeMapPinKey='';state.selected=null;
    refreshMapPinSelection();
    window.dispatchEvent(new CustomEvent("map-store-selected",{detail:{customerCode:null}}));
    $$("[data-search-code]").forEach(button => { button.classList.remove("selected"); button.setAttribute("aria-pressed", "false"); });
    $$("[data-period-store]").forEach(button => { button.classList.remove("selected"); button.setAttribute("aria-pressed", "false"); });
    if(!fast)renderRunList();
    $("#detailSection").classList.remove("open");
    $("#detailSection").removeAttribute('data-temporary-inspection');
    scheduleTemporaryRemoveButtons();
    $("#detail").className = "idle";
    $("#detail").textContent = "검색하거나 핀을 선택하면 점포정보가 표시됩니다.";
    if (state.mode === "BASE_60D"&&!fast) renderPeriodStoreList();
    if (temporarySelection && state.mode === "BASE_60D") { state.fitRequested = false; renderStops(state.currentRows); }
    else if (hadRecentSearchPoint||hadSharedStorePin) { state.fitRequested = false; renderStops(state.currentRows, { viewportOnly:true }); }
  }

  function closeMapDetail(){
    if(temporaryDetailPoint===searchNeighborhood?.point)endAreaViewport();
    clearSelection();
  }

  function closeClusterPanel(){
    closeQuickRoute();
    clusterPanel?.remove();clusterPanel=null;
  }

  function showStoreChoices(rows,title,pinKey,pinOffset){
    const dated=state.mode==='DATE_ROUTE';
    const storeKey=row=>dated?runVisitId(row):String(row?.customerCode||'');
    const members=new Map(rows.filter(item=>item.customerCode&&!item.virtual&&!item.representative&&!item.nearbyVehicle)
      .map(item=>[storeKey(item),item]));
    if(!members.size)return;
    closeClusterPanel();
    const detail=$('#detail'),section=$('#detailSection');
    if(!members.has(storeKey(state.selected))||!detail.querySelector('.detailBody')){
      clearSelection({preserveSearch:true,fast:true});
      section.classList.add('open');
      section.toggleAttribute('data-temporary-inspection',Boolean(state.virtual));
      detail.className='detailCard';
      detail.innerHTML='<div class="detailHead"><button id="detailClose" class="detailClose" aria-label="닫기">×</button><div class="storeName">매장 선택</div></div><div class="detailBody"></div>';
      $('#detailClose').onclick=closeMapDetail;
    }
    const panel=document.createElement('section');
    panel.id='mapClusterPanel';panel.className='mapStoreChoices';
    const label=document.createElement('label');
    label.htmlFor='mapStoreChoice';label.textContent=title+' · '+members.size+(adjacent?'개소':'개 매장');
    const select=document.createElement('select');
    select.id='mapStoreChoice';select.add(new Option('매장 선택',''));
    for(const [key,item] of members){
      const label=[item.customerCode,item.customerName,dated&&item.order?item.order+'착':''].filter(Boolean).join(' · ');
      const option=new Option(label,key);
      option.dataset.clusterCode=item.customerCode;select.add(option);
    }
    const cameraOwner=mapCamera?.interaction();
    select.value=storeKey(state.selected);
    select.onchange=()=>{
      const item=members.get(select.value);if(!item)return;
      selectStore(item,null,false);
      activeMapPinKey=pinKey;
      clusterPanel=panel;$('#detail .detailBody').prepend(panel);
      select.focus({preventScroll:true});
      if(!adjacentCircle&&pinOffset&&cameraOwner===mapCamera?.interaction())focusMapPoint(item,{pinOffset});
    };
    panel.append(label,select);detail.querySelector('.detailBody').prepend(panel);
    activeMapPinKey=pinKey;clusterPanel=panel;
    if(innerWidth<=760)$('#mobileWorkspace')?.classList.add('collapsed');
    scheduleDetailPosition();
  }

  function moveMapForDrill(action){
    state.fitRequested=false;state.suppressMapEventsUntil=Date.now()+700;
    if(mapCamera)mapCamera.move(action);else action();
  }

  function jumpToMapRegion(row,level){
    moveMapForDrill(()=>state.map.jump(markerPosition(row),level,{animate:false}));
  }

  function drillIntoMapGroup(row,pinKey,pinOffset){
    const current=state.map.getLevel();
    if(!row.overviewRoutes&&(row.clusterKind==='location'||current<=1)){
      showStoreChoices(row.clusterRows,row.clusterKind==='location'?'같은 위치 매장':row.clusterLabel||'이 위치의 매장',pinKey,pinOffset);
      return true;
    }
    if($('#detailSection').classList.contains('open')&&!state.virtual?.searchTemporary){
      clearSelection({preserveSearch:true,fast:true});
    }
    const level=row.overviewRoutes?Math.min(9,current-2):current-2;
    jumpToMapRegion(row,Math.max(1,level));
    return false;
  }

  function focusBaseVehicle(row){
    if(adjacent){
      const members=state.currentRows.filter(item=>item.baseVehicle===row.vehicle);
      if(members.length===1)selectStore(members[0],null,true);
      else if(members.length)showStoreChoices(members,vehicleLabel(row.vehicle),markerPinKey(row));
      return;
    }
    const vehicle=row.vehicle;
    const members=row.clusterRows||state.currentRows.filter(item=>item.vehicle===vehicle&&!item.virtual&&!item.nearbyVehicle);
    if(row.nearbyVehicle||state.virtual?.searchTemporary){
      showStoreChoices(members,vehicleLabel(vehicle),markerPinKey(row));return;
    }
    const choices=vehicleChecks().filter(input=>MapViewPolicy.pinAssignment({baseVehicle:input.value}).code===vehicle)
      .map(input=>input.value);
    if(!choices.length)return;
    const locations=members.filter(item=>Number.isFinite(item.lat)&&Number.isFinite(item.lng)&&
      Math.abs(item.lat)<=90&&Math.abs(item.lng)<=180);
    if(!locations.length)return;
    if(state.selected&&MapViewPolicy.pinAssignment(state.selected).code!==vehicle){
      clearSelection({preserveSearch:true,fast:true});
    }else closeClusterPanel();
    state.fitRequested=false;drilledBaseVehicle=vehicle;
    setSelectedVehicles(choices,{keepRoadRoute:true});
    refreshVehicleUi(false);
    if(innerWidth<=760)$('#mobileWorkspace')?.classList.add('collapsed');
    void loadBaseMap();
    const map=state.map,first=locations[0];
    if(locations.every(item=>item.lat===first.lat&&item.lng===first.lng)){
      jumpToMapRegion(first,Math.min(map.getLevel(),MapViewPolicy.storeFocusLevel));
    }else{
      const bounds=new kakao.maps.LatLngBounds();
      for(const item of locations)bounds.extend(markerPosition(item));
      moveMapForDrill(()=>map.setBounds(bounds,...(mapCamera?.fitPadding()||[64,32,28,32])));
    }
  }

  function storesAtPin(row){
    // A selected/nav-protected store can sit above its same-location cluster.
    // Let that real pin expose the complete customer-code group as well.
    if(state.mode==='BASE_60D'&&row.customerCode&&Number.isFinite(row.lat)&&Math.abs(row.lat)<=90&&Number.isFinite(row.lng)&&Math.abs(row.lng)<=180){
      const members=[],codes=new Set();
      const candidates=(searchNeighborhood&&!usesNightDispatchOperating()?registeredAreaIndex():pointIndex)?.query({south:row.lat,north:row.lat,west:row.lng,east:row.lng})??state.currentRows;
      for(const item of [row,...candidates]){
        if(!item.customerCode||item.virtual||item.representative||item.nearbyVehicle||item.clusterCount||item.lat!==row.lat||item.lng!==row.lng)continue;
        const code=String(item.customerCode);if(codes.has(code))continue;codes.add(code);members.push(item);
      }
      return members;
    }
    return [row];
  }

  function selectStoreMarker(row,element,pinOffset){
    const members=storesAtPin(row);
    if(members.length>1){
      showStoreChoices(members,'같은 위치 매장',markerPinKey(row),pinOffset);return;
    }
    selectStore(row,element,false);
  }

  const markerHasStore=(row,code)=>Boolean(code&&(row.customerCode===code||row.memberCodes?.includes(code)));

  function markerPinKey(row){
    if(row.virtual)return '';
    if(row.clusterKey)return row.clusterKey;
    if(row.representative||row.nearbyVehicle)return state.mode+':vehicle:'+row.vehicle;
    if(!row.customerCode)return '';
    return state.mode==='BASE_60D'?'store:'+row.customerCode:'visit:'+runVisitId(row);
  }

  function markerShowsDetail(row){
    if(!state.selected||!row.customerCode||row.clusterCount||row.overviewRoutes||row.representative||row.nearbyVehicle||row.virtual)return false;
    return markerPinKey(row)===markerPinKey(state.selected);
  }

  function showSelectedStoreAtSharedLocation(pins){
    const selected=state.selected;
    if(!selected?.customerCode)return;
    const index=pins.findIndex(row=>row.clusterKind==='location'&&row.lat===selected.lat&&row.lng===selected.lng&&
      row.memberCodes?.includes(selected.customerCode));
    if(index<0)return;
    // Give the single visible pin the selected member's identity and route,
    // while keeping the group's store picker available at the same coordinate.
    if(adjacent?.pair&&pins[index].clusterVehicles?.length>1)return;
    const {clusterRows}=pins[index];
    const member=clusterRows.find(row=>row.customerCode===selected.customerCode);
    if(member)pins[index]={...member,clusterRows};
  }

  function markerIsSelected(row){
    if(adjacent?.focusCodes?.some(code=>markerHasStore(row,code)))return true;
    if(state.selected)return markerShowsDetail(row);
    return Boolean(activeMapPinKey&&(markerPinKey(row)===activeMapPinKey||
      row.overviewRoutes?.some(route=>markerPinKey(route)===activeMapPinKey)));
  }

  const isStoreLocationPin=row=>row&&!row.virtual&&!row.representative&&!row.nearbyVehicle&&
    (row.clusterKind==='location'||!row.clusterCount&&row.customerCode);

  function storeLocationClickTarget(event,button,row){
    if(state.mode!=='BASE_60D'||!event.detail||!isStoreLocationPin(row))return button;
    const hits=new Set([button]);
    let hasGroup=row.clusterKind==='location';
    for(const element of document.elementsFromPoint(event.clientX,event.clientY)){
      const candidate=element.closest('button.marker'),item=candidate&&mapMarkerRows.get(candidate);
      if(!isStoreLocationPin(item))continue;
      hits.add(candidate);hasGroup ||= item.clusterKind==='location';
    }
    const closeUp=state.map?.getLevel()<=storeDetailLevel();
    if(hits.size<2||!hasGroup&&!closeUp)return button;
    // The SDK's clickable wrappers extend beyond the visible pins. Give the
    // click to the nearest pin centre; exact ties retain the existing layer.
    let target=button,best=Infinity;
    for(const candidate of hits){
      const {left,top,width,height}=(candidate.querySelector('.franchisePinDot,.pin')||candidate).getBoundingClientRect();
      const distance=(event.clientX-left-width/2)**2+(event.clientY-top-height/2)**2;
      if(distance<best){target=candidate;best=distance;}
    }
    return target;
  }

  let quickRouteMenu,quickRoutePin;
  function closeQuickRoute(){
    if(!quickRoutePin)return;
    quickRoutePin=null;
    quickRouteMenu.remove();
    quickRouteMenu.replaceChildren();
    delete quickRouteMenu.dataset.code;
  }
  function openQuickRoute(event){
    let pin=event.target.closest?.('.marker.store:not(.dispatch-map-pin)');
    if(!pin||!window.MapNavigation||state.mode!=='BASE_60D'||franchiseView||dispatchReferenceFitsMap||
        document.body.classList.contains('manualPinEditing')||document.body.dataset.mapStaffState!=='authenticated'||
        event.pointerType==='touch'||!matchMedia('(any-pointer:fine)').matches)return;
    pin=storeLocationClickTarget(event,pin,mapMarkerRows.get(pin));
    const row=mapMarkerRows.get(pin);
    if(!row||row.overviewRoutes||row.representative||row.virtual||row.nearbyVehicle)return;
    const members=row.clusterRows||(!row.clusterCount&&row.customerCode?storesAtPin(row):[]);
    if(!members.length)return;
    event.preventDefault();event.stopPropagation();
    closeQuickRoute();
    if(members.length>1||row.clusterCount){
      showStoreChoices(members,row.clusterKind==='location'||!row.clusterCount?'같은 위치 매장':'묶음 매장',markerPinKey(row));
      return;
    }
    if(!window.MapNavigationLookup.located(row))return;
    if(!quickRouteMenu){
      quickRouteMenu=document.createElement('section');
      quickRouteMenu.id='quickRouteMenu';
      quickRouteMenu.setAttribute('aria-label','매장 경로 지정');
      quickRouteMenu.onclick=e=>{
        const role=e.target.closest('button')?.dataset.navPick;
        if(!role)return;
        const source=mapMarkerRows.get(quickRoutePin);
        if(quickRoutePin?.isConnected&&source?.customerCode===quickRouteMenu.dataset.code&&
          document.body.dataset.mapStaffState==='authenticated'&&!source.clusterCount&&!source.overviewRoutes)
          window.MapNavigation.choosePoint(role,source);
        closeQuickRoute();
      };
    }
    quickRoutePin=pin;
    quickRouteMenu.dataset.code=row.customerCode;
    quickRouteMenu.innerHTML='<strong>'+esc(row.customerName||row.customerCode)+'</strong>'+navigationPointActions(row);
    document.body.append(quickRouteMenu);
    const box=pin.getBoundingClientRect(),map=$('#map').getBoundingClientRect();
    const {width,height}=quickRouteMenu.getBoundingClientRect();
    const left=Math.max(map.left+5,Math.min(box.left+(box.width-width)/2,map.right-width-5));
    const above=box.top-height-6;
    const top=Math.max(map.top+5,Math.min(above<map.top+5?box.bottom+6:above,map.bottom-height-5));
    Object.assign(quickRouteMenu.style,{top:top+'px',left:left+'px'});
  }

  function bindMapMarkerSelection(button,row,kind){
    const key=markerPinKey(row);
    mapMarkerRows.set(button,row);
    if(key)button.setAttribute('aria-pressed',String(markerIsSelected(row)));
    button.onclick=event=>{
      event.stopPropagation();
      kakao.maps.event.preventMap?.();
      if(kind==='virtual'){showNearbyReference(row);return;}
      const source=mapMarkerRows.get(button)||row;
      const target=storeLocationClickTarget(event,button,source);
      const hit=mapMarkerRows.get(target)||source,hitKey=markerPinKey(hit);
      if(event.detail>1&&(hit.representative||hit.overviewRoutes||hit.clusterCount&&hit.clusterKind!=='location'))return;
      ++cameraSelection;
      const preserveCamera=!franchiseView&&state.mode==='BASE_60D'&&(state.virtual?.searchTemporary||hit.nearbyVehicle);
      if(preserveCamera)mapCamera?.releaseFocus();
      const pinOffset=preserveCamera?null:mapCamera?.capturePinOffset?.(markerPosition(hit),target.querySelector('.franchisePinDot,.pin')||target)||{x:0,y:0};
      if(markerShowsDetail(hit)){
        if(state.mode==='BASE_60D'&&hit.clusterRows?.length>1&&!clusterPanel){
          showStoreChoices(hit.clusterRows,'같은 위치 매장',hitKey,pinOffset);return;
        }
        clearSelection();
        if(pinOffset)focusMapPoint(hit,{pinOffset});
        return;
      }
      activeMapPinKey=hit.clusterCount||hit.overviewRoutes||hit.representative||hit.nearbyVehicle?hitKey:'';
      let centerPin=true;
      if(hit.overviewRoutes||hit.clusterCount)centerPin=drillIntoMapGroup(hit,hitKey,pinOffset);
      else if(hit.representative||hit.nearbyVehicle){
        if(state.mode==='BASE_60D')focusBaseVehicle(hit);
        else void selectVehicleStatus(hit,target);
        centerPin=false;
      }else if(kind==='franchise')selectStore(hit,target,false);
      else selectStoreMarker(hit,target,pinOffset);
      refreshMapPinSelection();
      if(!adjacentCircle&&centerPin&&pinOffset)focusMapPoint(hit,{pinOffset});
    };
  }

  function markerLayer(row,selected,assigned){
    if(adjacent?.focusCodes&&markerHasStore(row,adjacent.focusCodes[0]))return 45;
    if(selected||assigned||row.virtual)return selected?40:assigned?25:15;
    if(state.mode==='BASE_60D'&&row.clusterKind==='location'&&state.map.getLevel()<=storeDetailLevel())return 6;
    return row.overviewRoutes||row.representativeUsesVisibleStore?6:row.clusterCount?3:5;
  }

  function refreshMapPinSelection(){
    for(const overlay of state.overlays){
      const button=overlay.getContent?.(),row=mapMarkerRows.get(button);
      if(!row)continue;
      const selected=markerIsSelected(row),assigned=button.classList.contains('navAssigned');
      refreshMarkerSelection(overlay,{row,selected,assigned,zIndex:markerLayer(row,selected,assigned)});
    }
  }

  function selectFranchiseStoreByCode(code) {
    if(!franchiseView||!state.map||state.mode!=='BASE_60D'||!dateReady||
      !recentOperationsReport?.complete||!recentOperationsReport.latest.has(code)||!franchiseLayer?.contains?.(code))return false;
    const row=storesByCode.get(code);
    if(!row||!hasVerifiedStageStorePoint(row))return false;
    jumpToMapRegion(row,Math.min(2,state.map.getLevel()));
    selectStore(row,null,false);
    focusMapPoint(row,{pinOffset:{x:0,y:0}});
    renderStops(allStores,{viewportOnly:true});
    return true;
  }

  function clearFranchiseSelection(){
    if(franchiseView&&(state.selected||clusterPanel||activeMapPinKey))clearSelection({preserveSearch:true,fast:true});
  }

  function franchiseViewportPins(locations,project,viewport,level){
    // Count customers, not overlays. The standard map queries padded bounds,
    // so trim those here before grouping labels in screen space.
    const codes=new Set(), visible=[];
    for(const row of locations){
      const {x,y}=project(row);
      if(!(x>=0&&x<viewport.width&&y>=0&&y<viewport.height))continue;
      visible.push(row);
      for(const store of row.clusterRows||[row])codes.add(store.customerCode);
    }
    showSelectedStoreAtSharedLocation(visible);
    const width=level<=3?150:110, height=level<=3?56:40;
    const groups=[], grid=new Map();
    for(const row of visible){
      const {x,y}=project(row), col=Math.floor(x/width), line=Math.floor(y/height);
      // Never absorb a selected customer's marker into a neighbouring group.
      const selected=markerShowsDetail(row);
      let group;
      if(!selected){
        for(let dx=-1;dx<=1&&!group;dx++)for(let dy=-1;dy<=1;dy++){
          const near=grid.get((col+dx)+':'+(line+dy));
          if(near&&Math.abs(near.x-x)<width&&Math.abs(near.y-y)<height){group=near;break;}
        }
      }
      if(group){
        group.members??=[...(group.row.clusterRows||[group.row])];
        group.members.push(...(row.clusterRows||[row]));
      }else{
        group={row,x,y};groups.push(group);
        if(!selected)grid.set(col+':'+line,group);
      }
    }
    const pins=groups.map(({row,members})=>{
      if(!members)return row;
      // Use one of the verified positions as the zoom target, never a centroid.
      const memberCodes=members.map(item=>item.customerCode);
      return {lat:row.lat,lng:row.lng,clusterKind:'franchise',clusterLabel:'주변 매장',
        clusterCount:members.length,clusterRows:members,memberCodes,
        clusterKey:'near:'+row.lat+':'+row.lng,clusterMemberKey:memberCodes.join('|')};
    });
    return {pins,codes:[...codes]};
  }

  function franchisePinAppearance(row,franchise,level){
    const members=row.clusterRows||[row];
    const names=[...new Set(members.map(item=>franchise.codes.get(item.customerCode)).filter(Boolean))];
    const brand=franchise.codes.get(row.customerCode)||(names.length===1?names[0]:'');
    const colors=[...new Set((brand?[brand]:names).map(name=>franchise.colorForBrand?.(name)||'#1d568b'))].slice(0,3);
    const label=brand||members.length+'개 매장';
    const count=brand&&members.length>1?members.length:0;
    const storeName=row.customerCode&&level<=3&&row.customerName!==label?row.customerName:'';
    const title=members.length===1?[...new Set([label,row.customerName].filter(Boolean))].join(' · '):
      (row.clusterKind==='franchise'?'주변':'같은 위치')+' '+members.length+'개 매장 · '+
        members.slice(0,5).map(store=>store.customerName).join(', ')+(members.length>5?' 외 '+(members.length-5)+'곳':'');
    return {label,count,storeName,title,colors};
  }

  function franchiseMarkerElement(row,appearance) {
    const {label,count,storeName,title,colors}=appearance;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'marker franchiseStorePin';
    if(row.customerCode)button.dataset.customerCode = row.customerCode;
    button.title=title;
    button.setAttribute('aria-label',title);
    button.style.setProperty('--fa-pin',colors.length===1?colors[0]:'#364e68');
    button.classList.toggle('selected', markerIsSelected(row));
    const caption = document.createElement('span');
    caption.className = 'franchisePinLabel';
    const name=document.createElement('span');
    name.className='franchisePinBrand';
    name.textContent=label;
    caption.append(name);
    if(count){
      const quantity=document.createElement('span');
      quantity.className='franchisePinCount';quantity.textContent=String(count);
      caption.append(quantity);
    }
    if(colors.length>1){
      const swatches=document.createElement('span');
      swatches.className='franchisePinSwatches';
      swatches.setAttribute('aria-hidden','true');
      for(const color of colors){
        const swatch=document.createElement('span');
        swatch.style.backgroundColor=color;swatches.append(swatch);
      }
      caption.append(swatches);
    }
    if(storeName){
      const branch=document.createElement('span');
      branch.className='franchisePinBranch';branch.textContent=storeName;
      caption.append(branch);
    }
    const dot = document.createElement('span');
    dot.className = 'franchisePinDot';
    dot.setAttribute('aria-hidden', 'true');
    button.append(caption, dot);
    bindMapMarkerSelection(button, row, 'franchise');
    return button;
  }

  function markerElement(row, index, kind) {
    const button = document.createElement("button");
    const base = state.mode === 'BASE_60D';
    const completed = state.mode === "DATE_ROUTE" && row.status === "COMPLETED";
    const pending = state.mode === "DATE_ROUTE" && row.status && !completed;
    const compact = kind === "store" && !index;
    const assignmentMode = !base || (!searchNeighborhood && periodBasis === 'driver') ? 'DATE_ROUTE' : 'BASE_60D';
    const assignment = window.MapViewPolicy.pinAssignment(row, assignmentMode);
    const group = row.clusterCount;
    const networkPlusPin = base && showNetworkPlus && kind==='store' &&
      (isNetworkPlus(row)||Boolean(row.clusterRows?.length&&row.clusterRows.every(isNetworkPlus)));
    const loading=assignment.loading&&baseVehicleStatus==='LOADING';
    const unregisteredStore = assignmentMode === 'BASE_60D' && assignment.label === '미등록';
    const pinLabel = networkPlusPin ? 'N+' : unregisteredStore ? '매장' : loading ? '조회 중' : assignment.label;
    const assignmentTitle = networkPlusPin ? 'N+' : assignment.code ? vehicleLabel(assignment.code) :
      assignment.kind === 'unknown' ? '호차 정보 없음' : assignment.kind === 'unverified' ?
        (loading?'기준호차 조회 중':assignment.label==='미등록'?(row.baseVehicleStale?'이전 고정배차표에 없음':'고정배차표에 없음'):
          assignment.label==='충돌'?'기준호차 충돌':base?'기준호차 확인 필요':'호차 확인 필요') : '';
    button.className = `marker${completed ? " done" : pending ? " pending" : ""}${kind === "virtual" ? " virtual" : ""}${kind === "nearbyVehicle" ? " nearbyVehicle" : ""}${compact ? " storeDot" : ""}`;
    button.dataset.customerCode = row.customerCode || "";
    if(row.deliveryId)button.dataset.deliveryId=row.deliveryId;
    if(row.representative)button.dataset.representativeVehicle=assignment.code;
    button.dataset.coordinateSource=row.coordinateSource||'';
    button.dataset.vehicle = assignment.code;
    if(kind!=='virtual'){
      button.dataset.pinAssignment = networkPlusPin?'network-plus':loading?'loading':assignment.kind;
      button.dataset.pinLabel = pinLabel;
    }
    button.title = [kind === 'virtual' ? '' : assignmentTitle,row.customerName || row.address].filter(Boolean).join(' · ');
    if(row.overviewRoutes){
      button.dataset.overviewVehicleCount=String(row.overviewRoutes.length);
      button.dataset.overviewVehicles=row.overviewRoutes.map(route=>route.vehicle).join(',');
      button.dataset.pinAssignment='overview';
      button.dataset.pinLabel=String(row.overviewRoutes.length);
      button.title=row.overviewRoutes.length+'개 호차 · 이 지역 확대';
    }
    button.dataset.masterCheckedAt=row.baseVehicleCheckedAt||'';button.dataset.masterStale=String(row.baseVehicleStale===true);
    button.setAttribute("aria-label", base ? button.title : `${button.title} · ${completed ? "완료" : pending ? "미완료" : "상태 미확인"}`);
    if(markerIsSelected(row))button.classList.add('selected');
    const mixedColor = row.clusterKind === 'location' ? '#6d28d9' : window.MapViewPolicy.regionColors[row.clusterColorKey] || '#315888';
    const fixedColor=base&&!networkPlusPin&&kind!=='virtual'&&!row.overviewRoutes&&
      assignment.code&&assignment.kind!=='mixed'&&assignment.kind!=='unverified';
    if(fixedColor)button.classList.add('operating-route-pin');
    const pinColor = networkPlusPin ? '#168245' : row.overviewRoutes ? '#315888' : kind === 'virtual' ? vehicleColor(row.vehicle) :
      assignment.kind === 'mixed' ? mixedColor : assignment.kind === 'unverified' ? '#4b5563' :
      fixedColor ? Phase2bUi.operatingVehicleColor(assignment.code) : vehicleColor(assignment.code);
    button.style.setProperty('--pin-color',pinColor);
    if (kind === "store" && base) button.classList.add("store");
    if(kind !== 'virtual' && assignment.kind === 'unknown')button.classList.add('pinUnassigned');
    if (group) {
      button.classList.add("periodCluster");
      button.dataset.clusterKind=row.clusterKind||'mixed';
      const assignments=row.clusterVehicles||[];
      const summary=assignments.map(vehicleLabel).join(' · ');
      const heading = row.clusterKind === 'location' ? '같은 위치' : '';
      button.title=(networkPlusPin?[heading,'N+',group+'개 매장']:
        [heading,summary||assignmentTitle,assignments.length&&row.clusterUnassigned?'호차 정보 없음 포함':'',
          assignments.length&&row.clusterUnverified?'기준호차 확인 필요 포함':'',group+'개 매장']).filter(Boolean).join(' · ');
      button.setAttribute('aria-label',button.title+(row.clusterKind==='location'||state.map?.getLevel()<=1?' · 매장 선택':' · 이 지역 확대'));
    }
    if(kind!=='virtual'&&document.body.classList.contains('approvedShellCandidate')){
      const pin=document.createElement('div');pin.className='pin';
      pin.style.setProperty('--pin',pinColor);
      const label=document.createElement('span');
      const status = assignment.kind === 'new' || assignment.kind === 'held';
      if(networkPlusPin){
        label.textContent='N+';
      }else if(row.overviewRoutes){
        label.className='pinOverviewCount';
        label.textContent=row.overviewRoutes.length+'\n호차';
      }else if(group&&assignment.kind==='mixed'){
        const routes=row.clusterVehicles;
        label.className='pinRoutes';
        label.textContent=routes.slice(0,2).map(code=>{
          if(code==='오산신규')return '신규';
          if(code==='오산보류')return '보류';
          return code.endsWith('신규')?code.slice(0,2):code;
        }).join('\n');
        if(routes.length>2)label.dataset.more='+'+(routes.length-2);
      }else{
        if(status || assignment.kind === 'unverified')label.className='pinStatus';
        label.textContent=status ? assignment.label.slice(0,2)+'\n'+assignment.label.slice(2) : pinLabel;
      }
      pin.append(label);
      if(index&&!group)pin.title=`${assignmentTitle||'호차 정보 없음'} · 착순 ${index}`;
      button.classList.add('approvedMarker');button.append(pin);
    }else{
      const label=networkPlusPin?'N+':row.overviewRoutes?row.overviewRoutes.length+'호차':kind==='virtual'?'임시':
        !assignment.code?pinLabel:group||index||pinLabel;
      button.innerHTML=`<svg class="pinShape" viewBox="0 0 28 34" aria-hidden="true"><path d="M14 1C6.8 1 1 6.8 1 14C1 23 14 34 14 34S27 23 27 14C27 6.8 21.2 1 14 1Z"/></svg><span class="pinNumber">${esc(label)}</span><span class="markerLabel">${esc(button.title)}</span>`;
    }
    bindMapMarkerSelection(button,row,kind);
    if(window.MapNavigationEditor?.values?.().some(code=>markerHasStore(row,code)))button.classList.add('navAssigned');
    return button;
  }

  function representativeRows(rows) {
    const grouped = new Map(), unassigned = [];
    for (const row of rows) {
      const {code} = window.MapViewPolicy.pinAssignment(row);
      if (!code) { unassigned.push(row); continue; }
      if (!grouped.has(code)) grouped.set(code, []);
      grouped.get(code).push(row);
    }
    const representatives = [...grouped].map(([vehicle, stores]) => {
      const lat=stores.reduce((sum,row)=>sum+row.lat,0)/stores.length;
      const lng=stores.reduce((sum,row)=>sum+row.lng,0)/stores.length;
      // An average can fall far from every delivery location.
      const distance=row=>(row.lat-lat)**2+(row.lng-lng)**2;
      const anchor=stores.reduce((nearest,row)=>distance(row)<distance(nearest)?row:nearest);
      return {vehicle,customerName:vehicleLabel(vehicle)+' · '+stores.length+'개 매장',
        address:anchor.areaLabel||anchor.vehicleGroup||'',lat:anchor.lat,lng:anchor.lng,
        storeCount:stores.length,clusterRows:stores,clusterVehicles:[vehicle],vehicleGroup:anchor.vehicleGroup||'',representative:true};
    });
    return {representatives, unassigned};
  }

  const markerPositions=new WeakMap();
  let markerSignatures=new WeakMap();
  function markerPosition(row) {
    const previous=markerPositions.get(row);
    if(previous?.lat===row.lat&&previous?.lng===row.lng)return previous.point;
    const point=new kakao.maps.LatLng(row.lat,row.lng);
    markerPositions.set(row,{lat:row.lat,lng:row.lng,point});return point;
  }

  function nearbyVerifiedStores(point,index) {
    const latitude=0.005,longitude=latitude/Math.cos(point.lat*Math.PI/180);
    return index.query({
      south:point.lat-latitude,north:point.lat+latitude,west:point.lng-longitude,east:point.lng+longitude
    }).filter(row=>Phase2bUi.distanceKm(point,row)<=0.5);
  }

  function registeredAreaIndex(){
    const center=searchNeighborhood?.center??state.centerFilter, verified=hasVerifiedStageLocations();
    if(areaViewportIndex?.source===allStores&&areaViewportIndex.center===center&&areaViewportIndex.verified===verified)
      return areaViewportIndex.index;
    const stores=allStores.flatMap(row=>{
      if(row.customerRegistryStatus==='DELETED'||row.deliveryOnly||row.raw?.deliveryOnly||
        center&&registrationCenter(row,verified)!==center)return [];
      const point=verified?(hasVerifiedStageStorePoint(row)?row:null):newAreaCoordinate(row,{fixedOnly:true});
      return point?[point]:[];
    });
    const index=MapPeriodUi.spatialIndex(stores);
    areaViewportIndex={source:allStores,center,verified,index};
    return index;
  }

  function detailedMarkerRows(viewport,extra,assignmentMode,pinIndex=pointIndex,groupVisibleOnly=false,brandCodes) {
    const view=state.map.getBounds?.(), sw=view?.getSouthWest(),ne=view?.getNorthEast();
    if(!sw||!ne)return [];
    // Cull in map coordinates with padding for the actual marker footprint.
    const latitudePerPixel=(ne.getLat()-sw.getLat())/Math.max(1,viewport.height);
    const longitudePadding=(ne.getLng()-sw.getLng())/Math.max(1,viewport.width)*24;
    const bounds={south:sw.getLat()-latitudePerPixel*56,north:ne.getLat()+latitudePerPixel*10,
      west:sw.getLng()-longitudePadding,east:ne.getLng()+longitudePadding};
    const visible=brandCodes
      ?window.MapViewPolicy.exactLocations(pinIndex.query(bounds).filter(row=>brandCodes.has(row.customerCode)),assignmentMode)
      :groupVisibleOnly?window.MapNewAreaViewport.visibleLocations(pinIndex,bounds,assignmentMode)
      :(pinIndex.locations ||= MapPeriodUi.spatialIndex(window.MapViewPolicy.exactLocations(pinIndex.valid,assignmentMode))).query(bounds);
    const extras=new Map();
    if(extra)extras.set(extra.customerCode,extra);
    if(!extras.size)return visible;
    const byPoint=new Map(visible.map(row=>[row.lat+':'+row.lng,row]));
    for(const row of extras.values()){
      if(row.lat<bounds.south||row.lat>bounds.north||row.lng<bounds.west||row.lng>bounds.east)continue;
      const key=row.lat+':'+row.lng, before=byPoint.get(key);
      if(!before){byPoint.set(key,row);continue;}
      const members=before.clusterRows||[before];
      if(!members.some(member=>member.customerCode===row.customerCode)){
        byPoint.set(key,window.MapViewPolicy.exactLocations([...members,row],assignmentMode)[0]);
      }
    }
    return [...byPoint.values()];
  }

  function overviewVehicleStores(pinIndex) {
    const bounds=state.map.getBounds(),sw=bounds.getSouthWest(),ne=bounds.getNorthEast();
    const visible=new Map();
    for(const row of pinIndex.query({south:sw.getLat(),north:ne.getLat(),west:sw.getLng(),east:ne.getLng()})){
      if(!row.baseVehicle)continue;
      if(!visible.has(row.baseVehicle))visible.set(row.baseVehicle,[]);
      visible.get(row.baseVehicle).push(row);
    }
    return visible;
  }

  function refreshMarkerSelection(overlay,entry) {
    const button=overlay.getContent?.();
    if(!button?.classList)return;
    if(entry.row)mapMarkerRows.set(button,entry.row);
    if(entry.row&&(adjacent?.pair||button.dataset.side))styleAdjacentPin(button,entry.row);
    const selected=button.classList.contains('selected'),assigned=button.classList.contains('navAssigned');
    if(selected!==entry.selected){
      button.classList.toggle('selected',entry.selected);
      if(button.hasAttribute?.('aria-pressed'))button.setAttribute('aria-pressed',String(entry.selected));
    }
    if(assigned!==entry.assigned)button.classList.toggle('navAssigned',entry.assigned);
    if(overlay.getZIndex?.()!==entry.zIndex)overlay.setZIndex?.(entry.zIndex);
    if(entry.row?.representative||entry.row?.overviewRoutes){
      moveMapOverlayButton(button,entry.row.representativeOffset,$('#map'));
    }
  }

  function overviewPinObstacles(mapNode,pins,project) {
    const mapRect=mapNode.getBoundingClientRect();
    const bounds=pins.map(row=>{
      const {x,y}=project(row);
      return {left:x-28,top:y-56,right:x+28,bottom:y+4};
    });
    const overlays=mapNode.querySelectorAll('.marker.virtual,.navRoutePoint,.navCampMarker');
    for(const node of [...overlays,...$$('.searchTemporaryRemove:not([hidden]),#mapTopControls,#mapTopReadout>#dotDataStatus,#mapRouteTotals:not([hidden]),#mapReset:not(#mapTopControls *),#detailSection.open,#mobileWorkspace:not(.collapsed),.mobileMapControls')]){
      const rect=node.getBoundingClientRect();
      if(rect.width&&rect.height&&rect.left<mapRect.right&&rect.right>mapRect.left&&rect.top<mapRect.bottom&&rect.bottom>mapRect.top){
        bounds.push({left:rect.left-mapRect.left,top:rect.top-mapRect.top,right:rect.right-mapRect.left,bottom:rect.bottom-mapRect.top});
      }
    }
    return bounds;
  }

  function cancelViewportRender(){
    if(markerFrame===null)return;
    cancelAnimationFrame(markerFrame);markerFrame=null;viewportMetrics.cancelled++;
  }

  let basePinOverlayClass, basePinOverlaySdk;
  function createBasePinOverlay(options) {
    const sdk=kakao.maps.AbstractOverlay;
    if(!options.content.classList.contains('approvedMarker')||typeof sdk!=='function')return new kakao.maps.CustomOverlay(options);
    if(basePinOverlaySdk!==sdk){
      basePinOverlaySdk=sdk;
      basePinOverlayClass=class extends sdk {
        constructor({content,position,zIndex}){
          super();
          this.button=content;this.position=position;this.zIndex=zIndex;
          this.anchor=document.createElement('div');
          // The approved button is 44×56 CSS pixels, including its hit target.
          // Match the SDK's .5/1 anchor without measuring or transforming each wrapper.
          this.anchor.style.cssText='position:absolute;white-space:nowrap;margin:-56px 0 0 -22px;z-index:'+zIndex;
          this.anchor.append(content);
          const prevent=()=>kakao.maps.event.preventMap?.();
          for(const type of ['click','mousedown','touchstart','MSPointerDown'])this.anchor.addEventListener(type,prevent,{passive:true});
        }
        onAdd(){this.getPanels().overlayLayer.append(this.anchor);}
        draw(){
          const point=this.getProjection().pointFromCoords(this.position);
          if(point.x!==this.x){this.x=point.x;this.anchor.style.left=point.x+'px';}
          if(point.y!==this.y){this.y=point.y;this.anchor.style.top=point.y+'px';}
        }
        onRemove(){this.anchor.remove();}
        getContent(){return this.button;}
        getPosition(){return this.position;}
        getZIndex(){return this.zIndex;}
        setZIndex(value){this.zIndex=value;this.anchor.style.zIndex=String(value);}
      };
    }
    return new basePinOverlayClass(options);
  }

  let adjacent=null,adjacentCircle=null;
  function dropAdjacentCircle(){
    if(adjacent?.links){
      for(const line of adjacent.links)line.setMap(null);
      adjacent.links=null;
    }
    adjacentCircle?.setMap(null);
    adjacentCircle=null;
  }
  function resetAdjacentPair(view){
    view.backdrop?.setMap(null);
    view.backdrop=view.pair=view.pairNeighbors=null;
  }
  function setAdjacentPair(view,group,items){
    resetAdjacentPair(view);
    if(!group)return;
    view.pair=group;
    // Build this display index only on the first comparison for the ledger.
    view.contextIndex??=MapPeriodUi.spatialIndex(nightOperatingRows(view.source)
      .filter(row=>!view.exclusion(row,view.center)&&hasVerifiedStageStorePoint(row)));
    view.backdrop=view.backdropFactory(state.map);
    if(!items)return;
    // Reuse both directions of the sorted detail rows, including equal points.
    const index=view.pairNeighbors=new Map();
    function add(from,row,meters){
      if(!index.has(from.customerCode))index.set(from.customerCode,[]);
      index.get(from.customerCode).push({row,meters});
    }
    for(const {left,right,meters} of items){add(left,right,meters);add(right,left,meters);}
  }
  function styleAdjacentPin(button,row){
    const group=adjacent?.pair;
    if(!group){
      if(button.dataset.side){delete button.dataset.side;delete button.dataset.focus;delete button.dataset.reversed;}
      return;
    }
    const stores=row.clusterRows||[row];
    const left=stores.some(r=>String(r.baseVehicle).trim()===group.left);
    const right=stores.some(r=>String(r.baseVehicle).trim()===group.right);
    const side=left&&right?'both':left?'base':'peer';
    button.toggleAttribute('data-reversed',left&&right&&row.clusterVehicles?.[0]===group.right);
    const codes=adjacent.focusCodes;
    const focus=!codes?'pair':stores.some(r=>r.customerCode===codes[0])?'anchor':
      stores.some(r=>codes.includes(r.customerCode))?'neighbor':'other';
    if(button.dataset.side!==side)button.dataset.side=side;
    if(button.dataset.focus!==focus)button.dataset.focus=focus;
  }
  function clearAdjacentFocus(){
    dropAdjacentCircle();
    if(!adjacent?.focusCodes)return;
    adjacent.focusCodes=null;
    adjacent.panel?.unselect();
  }
  function drawAdjacentCircle(row){
    adjacentCircle=new kakao.maps.Circle({center:markerPosition(row),radius:adjacent.radius,
      strokeColor:'#245bdb',strokeWeight:2,strokeOpacity:.84,fillColor:'#3972f6',fillOpacity:.06});
    adjacentCircle.setMap(state.map);
  }
  function showAdjacentLinks(row,matches,preferred){
    if(adjacent.pair){
      adjacent.focusCodes=[row.customerCode,...matches.map(m=>m.row.customerCode)];
      adjacent.links=[];
      const ends=new Set();
      for(const {row:peer,meters} of matches){
        const key=peer.lat+'|'+peer.lng;
        if(!meters||ends.has(key))continue;
        ends.add(key);
        const line=new kakao.maps.Polyline({path:[markerPosition(row),markerPosition(peer)],
          strokeColor:'#173e74',strokeWeight:peer===preferred?3:2,strokeOpacity:.82,strokeStyle:'shortdash'});
        line.setMap(state.map);
        adjacent.links.push(line);
      }
      refreshMapPinSelection();
    }
    drawAdjacentCircle(row);
  }
  function adjacentDetail(row){
    dropAdjacentCircle();
    if(!adjacent?.grid)return;
    const anchor=adjacent.filter?.base||adjacent.filter?.peer;
    const matches=adjacent.pairNeighbors?.get(row.customerCode)??adjacent.grid.neighbors(row.customerCode,adjacent.radius,adjacent.excludeNew,adjacent.excludeCheok)
      .filter(item=>(!adjacent.pairCodes||adjacent.pairCodes.has(item.row.customerCode))&&
        (!anchor||row.baseVehicle===anchor||item.row.baseVehicle===anchor));
    if(!matches.length)return;
    showAdjacentLinks(row,matches);
    const section=document.createElement('section');
    section.className='adjacentList';
    const heading=document.createElement('strong');
    heading.textContent='인접 사업장 '+matches.length+'개소';
    section.append(heading);
    const list=document.createElement('div');
    list.innerHTML=matches.map(({row:item,meters},i)=>
      `<button type="button" data-peer="${i}" ${adjacent.pair?`data-side="${item.baseVehicle===adjacent.pair.left?'base':'peer'}"`:''}><b>${esc(vehicleLabel(item.baseVehicle))}</b><span>${esc(item.customerName)}</span><span>${+meters.toFixed(1)}m</span></button>`).join('');
    list.onclick=e=>{
      const target=e.target.closest('[data-peer]');
      if(target&&adjacent)selectStore(matches[Number(target.dataset.peer)].row,null,true);
    };
    section.append(list);
    $('#detail .detailHead').after(section);
  }

  function adjacentVersion(){return [newAreaSourceVersion(),newAreaFixedVersion(),recentOperationsReport?.version,baseVehicleStatus,dateReady].join('|');}
  const storeDetailLevel=()=>adjacent?Math.max(7,MapViewPolicy.storePinLevel):MapViewPolicy.storePinLevel;
  function adjacentControls(){
    const view=adjacent;
    document.body.classList.toggle('adjacent-mode',!!view);
    $('#adjacentToggle').setAttribute('aria-pressed',String(!!view));
    $('#adjacentOptions').hidden=!view;
    if(view){
      const heading=$('#adjacentCenter');
      if(!heading.querySelector('input')){
        const options=document.createElement('span');
        options.style.cssText='display:grid;gap:2px;margin-left:auto;padding:4px 9px';
        for(const [id,field,title] of [['adjacentExcludeNew','excludeNew','오산신규 제외'],['adjacentExcludeCheok','excludeCheok','척척 제외']]){
          const label=document.createElement('label'),box=document.createElement('input');
          label.style.cssText='display:flex;align-items:center;gap:4px;min-height:19px;color:#334155;font-size:12px;cursor:pointer;white-space:nowrap';
          box.id=id;box.type='checkbox';box.style.cssText='flex:none;margin:0;width:15px;height:15px;min-height:15px;accent-color:#2052cb';
          box.onchange=()=>{
            if(!adjacent)return;
            clearSelection({preserveSearch:true,fast:true});
            adjacent[field]=box.checked;
            void showAdjacent();
          };
          label.append(box,title);options.append(label);
        }
        heading.append(options);
      }
      $('#adjacentExcludeNew').checked=!!view.excludeNew;
      $('#adjacentExcludeCheok').checked=!!view.excludeCheok;
      for(const b of $$('#centers button,#adjacentOptions [data-radius]')){
        const active=b.dataset.sourceCenter===view.center||Number(b.dataset.radius)===view.radius;
        b.setAttribute('aria-pressed',String(active));b.classList.toggle('active',active);
      }
    }else window.dispatchEvent(new Event('map-network-plus-changed'));
  }
  function renderAdjacentRows(view,rows,count){
    view.rows=rows;
    $('#adjacentResult').textContent='인접 사업장 '+rows.length.toLocaleString('ko-KR')+'개소 · '+count+'개 호차';
    renderStops(rows);
    renderPeriodStoreList(rows);
  }
  function fitAdjacentRows(rows,radius=0){
    const first=rows[0];
    if(!radius&&!adjacent?.pair&&rows.every(row=>row.lat===first.lat&&row.lng===first.lng)){
      jumpToMapRegion(first,Math.min(state.map.getLevel(),MapViewPolicy.storeFocusLevel));
      return;
    }
    const bounds=new kakao.maps.LatLngBounds();
    extendStoreBounds(bounds,rows);
    if(radius){
      // Fit the full ring around the first store, even for coincident pins.
      // Conservative screen bounds only. The SDK radius and store coordinates stay exact.
      const lat=Number(first.lat),lng=Number(first.lng);
      const dy=radius/110000,dx=dy/Math.cos(lat*Math.PI/180);
      bounds.extend(new kakao.maps.LatLng(lat-dy,lng-dx));
      bounds.extend(new kakao.maps.LatLng(lat+dy,lng+dx));
    }
    const padding=mapCamera?.fitPadding()||[64,32,28,32];
    const map=$('#map').getBoundingClientRect(),card=$('#mapTopControls').getBoundingClientRect();
    if(map.width>card.width+250)padding[1]=Math.max(padding[1],Math.ceil(map.right-card.left)+36);
    else padding[0]=Math.max(padding[0],Math.min(Math.ceil(card.bottom-map.top)+48,map.height*.7));
    moveMapForDrill(()=>{
      const sdk=state.map;
      sdk.setBounds(bounds,...padding);
      // A 250 m scale bar is level 5. Keep the padded viewport center fixed
      // when zooming out, and never zoom in past a wider fit.
      if((adjacent?.pair||radius)&&sdk.getLevel()<5){
        const [top,right,bottom,left]=padding;
        const center=new kakao.maps.Point((map.width+left-right)/2,(map.height+top-bottom)/2);
        sdk.setLevel(5,{anchor:sdk.getProjection().coordsFromContainerPoint(center),animate:false});
      }
    });
  }
  function displayAdjacentScope(view,fit=false){
    resetAdjacentPair(view);
    const {base,peer}=view.filter||{};
    if(!base&&!peer){
      view.pairCodes=null;
      const result=view.grid.result(view.radius,view.excludeNew,view.excludeCheok);
      renderAdjacentRows(view,result.rows,result.count);
      return;
    }
    const rowsByCode=new Map(),routes=new Set();
    for(const group of view.grid.pairs(view.radius,view.excludeNew,view.excludeCheok)){
      if(base&&group.left!==base&&group.right!==base)continue;
      if(peer&&group.left!==peer&&group.right!==peer)continue;
      if(base&&peer)setAdjacentPair(view,group.left===base?group:{...group,left:base,right:peer});
      routes.add(group.left);routes.add(group.right);
      for(const row of group.stores)rowsByCode.set(row.customerCode,row);
    }
    const rows=[...rowsByCode.values()];
    view.pairCodes=new Set(rowsByCode.keys());
    if(fit&&rows.length)fitAdjacentRows(rows);
    renderAdjacentRows(view,rows,routes.size);
  }
  function filterAdjacentRoutes(filter){
    const view=adjacent;
    if(!view?.grid)return;
    clearSelection({preserveSearch:true,fast:true});
    if(filter.base||filter.peer){
      view.beforeFilter??={center:state.map.getCenter(),level:state.map.getLevel(),moved:state.userMovedMap,limit:periodListLimit};
      periodListLimit=100;
    }else if(view.beforeFilter){
      const prior=view.beforeFilter;
      periodListLimit=prior.limit;
      moveMapForDrill(()=>state.map.jump(prior.center,prior.level,{animate:false}));
      state.userMovedMap=prior.moved;
      view.beforeFilter=null;
    }
    view.filter=filter;
    displayAdjacentScope(view,true);
  }
  function chooseAdjacentPair(group,items){
    const view=adjacent;
    if(!view?.grid)return;
    clearSelection({preserveSearch:true,fast:true});
    if(group){
      view.beforePair={center:state.map.getCenter(),level:state.map.getLevel(),moved:state.userMovedMap,limit:periodListLimit};
      setAdjacentPair(view,group,items);
      const rows=[...group.stores];
      view.pairCodes=new Set(rows.map(row=>row.customerCode));
      periodListLimit=100;
      fitAdjacentRows(rows);
      renderAdjacentRows(view,rows,2);
      return;
    }
    const prior=view.beforePair;
    view.beforePair=view.pairCodes=null;
    if(prior){
      periodListLimit=prior.limit;
      moveMapForDrill(()=>state.map.jump(prior.center,prior.level,{animate:false}));
      state.userMovedMap=prior.moved;
    }
    displayAdjacentScope(view);
  }
  function chooseAdjacentRelation({left,right},side){
    if(!adjacent?.pairCodes?.has(left.customerCode)||!adjacent.pairCodes.has(right.customerCode))return;
    clearSelection({preserveSearch:true,fast:true});
    const [anchor,peer]=side==='right'?[right,left]:[left,right];
    const matches=adjacent.pairNeighbors.get(anchor.customerCode);
    fitAdjacentRows([anchor,peer],adjacent.radius);
    showAdjacentLinks(anchor,matches,peer);
    renderStops(adjacent.rows,{viewportOnly:true});
  }
  async function showAdjacent(fit=false){
    const view=adjacent;
    if(!view)return;
    const {center,radius}=view,version=adjacentVersion(),source=allStores;
    const output=$('#adjacentResult');
    if(view.beforePair)periodListLimit=view.beforePair.limit;
    periodListLimit=Math.min(periodListLimit,100);
    view.beforePair=view.pairCodes=null;
    resetAdjacentPair(view);
    if(view.source!==source||view.version!==version){
      view.grid=null;view.contextIndex=null;view.grids.clear();view.version=version;view.source=source;
      view.panel?.update(null);
      if(view.rows.length){view.rows=[];renderStops([]);renderPeriodStoreList([]);}
    }
    const id=++view.sequence;
    const current=()=>adjacent===view&&view.sequence===id;
    try{
      if(!recentOperationsReport?.complete||!dateReady||!state.map||baseVehicleStatus!=='READY')throw Error('SCOPE');
      if(!view.grids.has(center)){
        output.textContent='인접 사업장 확인 중';
        const [{routeGrid,filterPairs,exclusion},{mountAdjacentPanel,createAdjacentBackdrop}]=await Promise.all([
          import('./adjacent-routes.mjs?v=20261216-filters'),
          import('./adjacent-panel.mjs?v=20261216-adjvisual')
        ]);
        if(!current())return;
        const grid=await routeGrid(nightOperatingRows(source),center,hasVerifiedStageStorePoint,current);
        if(!grid||!current())return;
        if(version!==adjacentVersion()||source!==allStores)return showAdjacent(fit);
        view.grids.set(center,grid);
        view.backdropFactory=createAdjacentBackdrop;view.exclusion=exclusion;
        view.panel??=mountAdjacentPanel($('#adjacentOptions'),{
          vehicleLabel,esc,filterPairs,onFilter:filterAdjacentRoutes,
          onExpand:()=>{if(state.selected)clearSelection({preserveSearch:true,fast:true});},
          onGroup:chooseAdjacentPair,onRelation:chooseAdjacentRelation,onStore:row=>selectStore(row,null,true)
        });
      }
      view.grid=view.grids.get(center);
      view.filter=view.panel.update(view.grid,radius,view.excludeNew,view.excludeCheok);
      if(!view.filter?.base&&!view.filter?.peer)view.beforeFilter=null;
      if(fit)requestMapFit();
      displayAdjacentScope(view);
    }catch(error){
      if(!current())return;
      view.panel?.update(null);view.rows=[];view.grid=null;renderStops([]);renderPeriodStoreList([]);
      output.textContent='운영 자료 확인 필요';
    }
  }
  function leaveAdjacent(restore=true){
    if(!adjacent)return;
    const {saved}=adjacent;
    clearSelection({preserveSearch:true,fast:true});
    resetAdjacentPair(adjacent);
    adjacent.panel?.destroy();
    adjacent=null;
    for(const [node,was] of saved.locks)node.inert=was;
    showNetworkPlus=saved.plus;searchNeighborhood=saved.neighborhood;
    state.virtual=saved.virtual;periodBasis=saved.basis;periodListLimit=saved.limit;recentOperationsSearchCode=saved.code;
    adjacentControls();
    if(!restore||!state.map)return;
    moveMapForDrill(()=>state.map.jump(saved.center,saved.level,{animate:false}));
    state.userMovedMap=saved.moved;
    if(!showNetworkPlus)showTemporaryMapOverlays(state.map);
    void loadBaseMap({viewportOnly:true});
    if(saved.temporary)openTemporaryPin(saved.temporary,{keepViewport:true});
    else if(saved.selected&&!saved.selected.virtual)selectStore(saved.selected,null,false,true);
    if(roadLinesVisible&&saved.road){
      if(manualRoadResult)manualRoadLayer?.render(manualRoadResult);
      if(roadResult)roadLayer?.render(roadResult);
    }
  }
  function toggleAdjacent(){
    if(adjacent)return leaveAdjacent();
    if(!state.map||state.mode!=='BASE_60D'||franchiseView)return;
    const locks=$$('.vehiclePickerShell,#mobileBaseVehicle,#mobileCenter,#waypointPlanner,#vehicleSelect,#selectAllVehicles,#clearVehicles').map(n=>[n,n.inert]);
    const saved={center:state.map.getCenter(),level:state.map.getLevel(),moved:state.userMovedMap,
      basis:periodBasis,plus:showNetworkPlus,selected:state.selected,code:recentOperationsSearchCode,limit:periodListLimit,
      virtual:state.virtual,temporary:temporaryDetailPoint,neighborhood:searchNeighborhood,locks,road:!!(roadResult||manualRoadResult)};
    adjacent={center:'osan',radius:500,rows:[],grids:new Map(),sequence:0,saved};
    for(const [n] of locks)n.inert=true;
    periodBasis='vehicle';showNetworkPlus=false;searchNeighborhood=null;state.virtual=null;periodListLimit=0;
    showTemporaryMapOverlays(null);manualRoadLayer?.clear();roadLayer?.clear();
    clearSelection({preserveSearch:true,fast:true});
    adjacentControls();void showAdjacent(true);
  }
  function chooseAdjacent(center,radius){
    if(!adjacent)return false;
    if(center||![100,300,500,1000].includes(radius)||radius===adjacent.radius)return true;
    clearSelection({preserveSearch:true,fast:true});
    adjacent.radius=radius;
    adjacent.grid=null;adjacent.rows=[];
    adjacentControls();void showAdjacent();return true;
  }
  let showNetworkPlus = false;
  let networkPlusCache, networkPlusPreviousView;
  const isNetworkPlus = row => /^N\+/i.test(String(row?.customerName || '').normalize('NFKC').trim());

  function networkPlusRows() {
    const source = nightOperatingRows(allStores);
    if(networkPlusCache?.source !== source){
      const unique = new Map(source.filter(isNetworkPlus).map(row=>[row.customerCode,row]));
      networkPlusCache = {source, rows:[...unique.values()]};
    }
    return networkPlusCache.rows;
  }

  function showTemporaryMapOverlays(map) {
    if(temporaryDistance){
      temporaryDistance.line?.setMap(map);
      temporaryDistance.label.setMap(map);
      temporaryDistance.comparison?.setMap(map);
    }
    searchTemporaryRadius?.setMap(map);
    for(const {overlay,boundaries} of temporaryPins.values()){
      overlay.setMap(map);
      for(const boundary of boundaries||[])boundary.setMap(map);
    }
  }

  function exitNetworkPlusView({restoreCamera=false}={}) {
    if(!showNetworkPlus)return false;
    showNetworkPlus=false;
    const previous=networkPlusPreviousView;
    networkPlusPreviousView=null;
    showTemporaryMapOverlays(state.map);
    if(restoreCamera&&previous?.center&&state.map){
      moveMapForDrill(()=>state.map.jump(previous.center,previous.level,{animate:false}));
      state.userMovedMap=previous.userMovedMap;
    }
    return true;
  }

  function buildMapPinIndex(rows, assignmentMode, networkPlus=false) {
    if(networkPlus)
      return MapPeriodUi.spatialIndex(rows.filter(usesNightDispatchOperating()?hasVerifiedStageStorePoint:hasMapCoordinates));
    if (assignmentMode !== 'BASE_60D') return MapPeriodUi.spatialIndex(rows);
    if(usesNightDispatchOperating()&&usesRecentOperations())return MapPeriodUi.spatialIndex(rows.filter(hasVerifiedStageStorePoint));
    const verifiedStage = hasVerifiedStageLocations();
    const pinRows = rows.filter(row => row.baseVehicleState !== 'NOT_IN_MASTER' ||
      (verifiedStage && (!row.staffRegistrationOnly||row.coordinateSource==='STAGE_REGISTERED_OFFICIAL')&&hasVerifiedStageStorePoint(row)));
    return MapPeriodUi.spatialIndex(pinRows);
  }

  function markerViewportBounds(projection,{width,height},margin) {
    const Point=window.kakao?.maps?.Point;
    if(!Point||typeof projection?.coordsFromContainerPoint!=='function'||!width||!height)return;
    // Leave room for the SDK's integer pixel rounding, then verify pixels as usual.
    const pad=margin+2;
    const nw=projection.coordsFromContainerPoint(new Point(-pad,-pad));
    const se=projection.coordsFromContainerPoint(new Point(width+pad,height+pad));
    const bounds={south:se?.getLat(),north:nw?.getLat(),west:nw?.getLng(),east:se?.getLng()};
    if(Object.values(bounds).every(Number.isFinite)&&bounds.south<=bounds.north&&bounds.west<=bounds.east)return bounds;
  }

  function extendStoreBounds(bounds,rows) {
    if(!rows.length)return;
    let south=Infinity,north=-Infinity,west=Infinity,east=-Infinity;
    for(const {lat,lng} of rows){
      south=Math.min(south,lat);north=Math.max(north,lat);
      west=Math.min(west,lng);east=Math.max(east,lng);
    }
    // Only the two extrema change the fit. Offscreen stores need no SDK point.
    bounds.extend(new kakao.maps.LatLng(south,west));
    bounds.extend(new kakao.maps.LatLng(north,east));
  }

  function renderStops(rows, options = {}) {
    const started = performance.now();
    const base = state.mode === 'BASE_60D';
    const networkPlus = base && !franchiseView && showNetworkPlus;
    const assignmentMode = base && (franchiseView||searchNeighborhood||periodBasis !== 'driver') ? 'BASE_60D' : 'DATE_ROUTE';
    const indexMode=franchiseView?'FRANCHISE':networkPlus?'NETWORK_PLUS':assignmentMode;
    state.currentRows = rows;
    if (!state.map||options.fromIdle&&document.body.classList.contains('shadow-coverage-open')) return;
    const franchise=franchiseView?(franchiseLayer?.prepare({eligible:base,map:state.map,rows:allStores,asOf:recentOperationsReport?.endDate,version:recentOperationsReport?.version,
      latest:dateReady&&recentOperationsReport?.complete?recentOperationsReport.latest:null,
      isLocated:hasVerifiedStageStorePoint,notice:recentOperationsNotice()})??{pins:false}):null;
    const renderRows=franchise?(franchise.pins?allStores:emptyFranchisePins):rows;
    const dataChanged = indexedRows !== renderRows || indexedAssignmentMode !== indexMode;
    if (dataChanged || !pointIndex) {
      markerSourceVersion++;indexedRows=renderRows;indexedAssignmentMode=indexMode;
      const visibleRows=base?renderRows.filter(row=>isNetworkPlus(row)===networkPlus):renderRows;
      pointIndex=buildMapPinIndex(visibleRows,assignmentMode,networkPlus);markerSignatures=new WeakMap();
      detachedMarkers.clear();
    }
    if (!options.viewportOnly&&!franchise) { state.lines.forEach(line => line.setMap(null)); state.lines = []; }
    const areaIndex=base&&!franchise&&!networkPlus&&searchNeighborhood&&!usesNightDispatchOperating()?registeredAreaIndex():null;
    const activeIndex=areaIndex||pointIndex;
    const {valid,byCode}=activeIndex;
    if(areaIndex)state.fitRequested=false;
    const waitingForOperatingStores=base&&usesNightDispatchOperating()&&usesRecentOperations()&&!recentOperationsReport;
    const level=state.map.getLevel(),fit=!franchise&&state.fitRequested&&!waitingForOperatingStores;
    const mapNode=$('#map');
    const mapViewport={width:mapNode.clientWidth,height:mapNode.clientHeight};
    const viewport=fit?null:mapViewport;
    const selectedVehicleStores=!adjacent&&!networkPlus&&!areaIndex&&showSelectedVehicleStores();
    const closeUp=level<=storeDetailLevel();
    const detailedStores=selectedVehicleStores||closeUp||Boolean(adjacent?.pair);
    const neighborhood=base&&!franchise&&!networkPlus&&detailedStores&&searchNeighborhood;
    if(neighborhood&&neighborhood.index!==activeIndex){
      neighborhood.stores=nearbyVerifiedStores(neighborhood.point,activeIndex);
      neighborhood.index=activeIndex;
    }
    const vehicleOverview=base&&!networkPlus&&!selectedVehicleStores&&level>=10&&periodBasis==='vehicle'&&
      (Boolean(adjacent)||!drilledBaseVehicle||Boolean(state.virtual?.searchTemporary));
    const focusedStops=!base&&(state.selectedVehicles.length===1||periodBasis==='driver');
    const navCodes=franchise||adjacent?[]:window.MapNavigationEditor?.values?.().filter(Boolean)||[];
    const selectedCode=state.selected?.customerCode;
    const protectedCodes=[selectedCode,...navCodes];
    const awaitingMaster=base&&periodBasis==='vehicle'&&baseVehicleStatus==='LOADING';
    // A verified position can be drawn before its vehicle assignment is known.
    const hideUnverified=!networkPlus&&awaitingMaster&&!hasVerifiedStageLocations();
    const center=state.map.getCenter?.();
    const viewportKey=JSON.stringify([markerSourceVersion,markerLayoutVersion,state.mode,level,center?.getLat?.(),center?.getLng?.(),
      mapViewport.width,mapViewport.height,fit,assignmentMode,vehicleOverview,selectedVehicleStores,focusedStops,baseVehicleStatus,Boolean(options.numbered),
      selectedCode,state.selected?.lat,state.selected?.lng,state.virtual?.temporaryKey,searchNeighborhood?.point?.temporaryKey,networkPlus,
      searchNeighborhood?.center??state.centerFilter,navCodes,franchise?.pins??null]);
    if(options.fromIdle&&!fit&&lastMarkerViewport===viewportKey)return false;
    mapNode.classList.toggle('mapZoomFar',level>=9);
    const shouldShow=row=>row.virtual||row.nearbyVehicle||protectedCodes.some(code=>markerHasStore(row,code))||
      MapViewPolicy.pinAssignment(row).kind!=='unverified';
    const allowSelectedExtra = (!usesRecentOperations() || recentOperationsSearchCode === selectedCode) &&
      (!networkPlus||isNetworkPlus(state.selected));
    const selectedExtra=base&&selectedCode&&allowSelectedExtra&&!byCode.has(selectedCode)&&Number.isFinite(state.selected.lat)&&Number.isFinite(state.selected.lng)?state.selected:null;
    const projection=state.map.getProjection();
    if(adjacent?.backdrop)adjacent.backdrop.paint(adjacent,mapViewport,markerViewportBounds(projection,mapViewport,8),
      row=>projection.containerPointFromCoords(markerPosition(row)));
    const projectedPins=new Map();
    const projectPin=row=>{
      if(!projectedPins.has(row))projectedPins.set(row,projection.containerPointFromCoords(markerPosition(row)));
      return projectedPins.get(row);
    };
    const margin=base?44:80;
    const clusterOptions={mode:assignmentMode,maxMarkers:innerWidth<=760?120:180,margin,
      viewportBounds:innerWidth<=760&&!detailedStores&&(viewport||vehicleOverview)?markerViewportBounds(projection,mapViewport,margin):undefined,
      grouping:networkPlus?'locations':focusedStops?'individual':'territory',protectedCodes:navCodes,sourceVersion:markerSourceVersion,
      nearbyVehicleOnly:!base||assignmentMode==='BASE_60D'};
    let pins,readyOverview=false;
    let franchiseViewport;
    if(franchise){
      franchiseViewport=franchise.pins?franchiseViewportPins(
        detailedMarkerRows(mapViewport,null,assignmentMode,activeIndex,false,franchise.codes),projectPin,mapViewport,level
      ):{pins:[],codes:[]};
      pins=franchiseViewport.pins;
    }else if(detailedStores){
      pins=detailedMarkerRows(mapViewport,selectedExtra,assignmentMode,activeIndex,Boolean(areaIndex));
      if(base&&selectedCode)showSelectedStoreAtSharedLocation(pins);
    }else if(vehicleOverview){
      const overview=activeIndex.overview ||= representativeRows(valid);
      readyOverview=overview.representatives.length>0;
      pins=hideUnverified?[]:MapViewPolicy.stableClusters(overview.unassigned,projectPin,level,selectedCode,mapViewport,clusterOptions);
      for(const code of new Set(protectedCodes)){
        const row=byCode.get(code);if(row&&(awaitingMaster||window.MapViewPolicy.pinAssignment(row).code))pins.push(row);
      }
      let visibleStores;
      const routes=readyOverview?MapViewPolicy.visibleVehicleRepresentatives(overview.representatives,projectPin,mapViewport,{
        get:vehicle=>(visibleStores??=overviewVehicleStores(activeIndex)).get(vehicle)
      }):[];
      if(hideUnverified)pins=pins.filter(shouldShow);
      const obstacles=routes.length?overviewPinObstacles(mapNode,selectedExtra?[...pins,selectedExtra]:pins,projectPin):[];
      pins.push(...MapViewPolicy.groupOverviewVehiclePins(routes,projectPin,mapViewport,obstacles));
    }else{
      pins=window.MapViewPolicy.stableClusters(valid,projectPin,level,selectedCode,viewport,clusterOptions);
    }
    if(!franchise&&!detailedStores&&selectedExtra)pins.push(selectedExtra);
    if(!franchise&&hideUnverified&&!vehicleOverview)pins=pins.filter(shouldShow);
    const markerMode=detailedStores?'STORES':readyOverview?'VEHICLES':'GROUPS';
    const representedStores=pins.reduce((count,row)=>count+(row.overviewRoutes?.reduce((total,route)=>total+route.storeCount,0)??row.clusterRows?.length??(row.customerCode?1:0)),0);
    if(areaIndex)mapNode.dataset.areaViewport=JSON.stringify({mode:{STORES:'pins',VEHICLES:'vehicles',GROUPS:'groups'}[markerMode],
      visible:representedStores,located:valid.length,center:searchNeighborhood.center||'all'});
    else delete mapNode.dataset.areaViewport;
    const entries = pins.map(row=>{
      const selected=markerIsSelected(row);
      const assigned=navCodes.some(code=>markerHasStore(row,code));
      const masterStatus=base&&(!row.baseVehicleState||row.baseVehicleState==='UNKNOWN')&&!row.baseVehicleVersion?baseVehicleStatus:null;
      let fingerprint=base&&!masterStatus?markerSignatures.get(row):null;
      if(!fingerprint){
        fingerprint=JSON.stringify([row.lat,row.lng,row.clusterBounds,row.clusterMemberKey,row.vehicle,row.baseVehicle,row.baseVehicleState,row.baseVehicleEmptyVerified,row.customerName,row.address,row.status,row.order,row.clusterCount,row.lastDeliveryDate,row.visitCount,row.driverKey,row.clusterLabel,row.clusterColorKey,row.coordinateSource,row.baseVehicleStale,row.baseVehicleCheckedAt,Boolean(options.numbered),Boolean(row.virtual),row.representative||row.clusterCount||row.overviewRoutes?markerSourceVersion:null,Boolean(row.nearbyVehicle),assignmentMode,state.rangeStart,state.rangeEnd,
          masterStatus,networkPlus]);
        if(base&&!masterStatus)markerSignatures.set(row,fingerprint);
      }
      const key=row.representative?'vehicle:'+row.vehicle:row.clusterKey||[row.virtual?'virtual':'store',runVisitId(row),row.lat,row.lng].join('|');
      if(franchise?.pins){
        const appearance=franchisePinAppearance(row,franchise,level);
        return {row,selected,assigned,appearance,fingerprint:fingerprint+JSON.stringify(appearance),
          zIndex:markerLayer(row,selected,false),key:'franchise:'+key};
      }
      return {row,selected,assigned,fingerprint,zIndex:markerLayer(row,selected,assigned),key};
    });
    const planMs=performance.now()-started;
    const mobilePins=innerWidth<=760;
    const preserveDetached=base&&(!mobilePins||detailedStores)&&options.viewportOnly&&!dataChanged;
    const detachedLimit=mobilePins?32:180;
    let restored=0;
    const reconciled = MapPeriodUi.reconcile(markerEntries, entries, entry => {
      const {row,zIndex}=entry;
      const cached=detachedMarkers.get(entry.key);
      if(cached){
        detachedMarkers.delete(entry.key);
        if(cached.fingerprint===entry.fingerprint){
          cached.overlay.setMap(state.map);
          refreshMarkerSelection(cached.overlay,entry);
          restored++;
          return cached.overlay;
        }
      }
      const config={
        position:markerPosition(row),
        clickable: true,
        content: franchise?.pins ? franchiseMarkerElement(row,entry.appearance) :
          markerElement(row, options.numbered ? Number(row.order) || '—' : null, row.virtual ? "virtual" : row.nearbyVehicle ? "nearbyVehicle" : row.representative ? "representative" : "store"),
        xAnchor: .5,
        yAnchor: 1,
        zIndex
      };
      const overlay=base&&!row.virtual?createBasePinOverlay(config):new kakao.maps.CustomOverlay(config);
      overlay.setMap(state.map);
      if(row.representative||row.overviewRoutes)refreshMarkerSelection(overlay,entry);
      return overlay;
    }, (overlay,key,fingerprint) => {
      overlay.setMap(null);
      if(!preserveDetached)return;
      detachedMarkers.set(key,{overlay,fingerprint});
      while(detachedMarkers.size>detachedLimit)detachedMarkers.delete(detachedMarkers.keys().next().value);
    }, refreshMarkerSelection);
    const overlayMs=performance.now()-started-planMs;
    if(adjacent?.pair||mapNode.hasAttribute('data-pair-active')){
      mapNode.toggleAttribute('data-pair-active',Boolean(adjacent?.pair));
      for(const {row,key} of entries)styleAdjacentPin(reconciled.next.get(key).value.getContent(),row);
    }
    markerEntries = reconciled.next;
    state.overlays = [...markerEntries.values()].map(entry=>entry.value);
    if(franchiseViewport){
      const {codes}=franchiseViewport;
      const metrics={count:codes.length,markerCount:entries.length,level};
      mapNode.dataset.franchiseViewport=JSON.stringify(metrics);
      franchiseLayer?.setVisibleStores?.({...metrics,codes,selectedCode:selectedCode||''});
    }
    if(neighborhood?.trace&&temporaryDetailPoint===neighborhood.point&&neighborhood.cameraInteraction===mapCamera?.interaction()){
      const view=searchPinView();
      if(neighborhood.paintedView!==view)watchNearbyPinPaint(neighborhood,entries,view);
    }
    const osanCenter=fit&&!networkPlus&&!selectedVehicleStores&&window.MapNavigationLookup?.registeredCenters?.().find(row=>row.id==='osan');
    if(networkPlus&&fit&&!valid.length)state.fitRequested=false;
    if((valid.length||osanCenter)&&fit&&!state.userMovedMap){
      const bounds=new kakao.maps.LatLngBounds(),mobileRoute=innerWidth<=760&&options.numbered;
      if(osanCenter)bounds.extend(markerPosition(osanCenter));
      extendStoreBounds(bounds,valid);
      state.suppressMapEventsUntil = Date.now() + 700;
      mapCamera?.relayout();
      state.map.setBounds(bounds, mobileRoute ? 130 : 55, 40, mobileRoute ? 260 : 55, 40);
      state.fitRequested = false;
    }
    if(state.userMovedMap)state.fitRequested=false;
    renderMetrics.renders++; renderMetrics.created+=reconciled.created-restored; renderMetrics.removed+=reconciled.removed; renderMetrics.reused+=reconciled.reused+restored;
    renderMetrics.restored=(renderMetrics.restored||0)+restored;
    renderMetrics.lastMs=+(performance.now()-started).toFixed(2);
    if(markerEntries.size&&renderMetrics.firstMs===undefined){
      renderMetrics.firstMs=renderMetrics.lastMs;
      performance.mark('opsmap-first-markers');
      requestAnimationFrame(()=>{
        if(document.body.dataset.mapStaffState!=='authenticated'||!markerEntries.size)return;
        const mark=name=>Math.round(performance.getEntriesByName('opsmap-'+name).at(-1)?.startTime)||null;
        const nav=performance.getEntriesByType('navigation')[0];
        $('#map').dataset.bootMetrics=JSON.stringify({serverResponse:Math.round(nav?.responseStart)||null,
          authentication:mark('staff-verified'),uiReady:mark('staff-ready'),snapshot:mark('snapshot-ready'),snapshotRequest:apiDiagnostics.get('snapshot')?.ms??null,
          restore:apiDiagnostics.get('snapshot')?.restoreMs??null,sdkRequest:mark('sdk-request'),sdkStart:mark('sdk-start'),sdk:mark('sdk-ready'),
          storeData:mark('stores-prepared'),verifiedStartup:mark('verified-startup'),
          startupRequest:apiDiagnostics.get('map-startup')?.ms??null,
          startupServer:apiDiagnostics.get('map-startup')?.prepareMs??null,
          startupScope:customerRegistry?.operatingOnly()?'OPERATING':'FULL',masterPending:awaitingMaster,
          firstPin:Math.round(performance.now()),pinRender:renderMetrics.firstMs,
          active:markerEntries.size,sourceRows:state.currentRows.length});
      });
    }
    mapNode.setAttribute('data-render-metrics',JSON.stringify({...renderMetrics,sourceRows:rows.length,active:markerEntries.size,
      markerMode,planMs:+planMs.toFixed(2),overlayMs:+overlayMs.toFixed(2),detached:detachedMarkers.size,
      representedStores}));
    lastMarkerViewport=fit?null:viewportKey;
    return true;
  }

  function clearActualRoute() {
    $('#map')?.removeAttribute('data-actual-route-audit');
    if(!actualRouteLayer)return;
    for(const [line,onClick] of actualRouteLayer.listeners)kakao.maps.event.removeListener(line,'click',onClick);
    for(const badge of actualRouteLayer.badges)badge.onclick=null;
    actualRouteLayer.items.forEach(item=>item.setMap(null));
    actualRouteLayer.info?.close();
    actualRouteLayer=null;
  }
  function auditActualRoute(points, segments, badges) {
    // Stage QA returns counts only. No IDs, locations or timestamps leave the page.
    if (!routeAuditEnabled()) return;
    const route=currentRosterRoute(), evidence=route?.saved.chronologies.get(route.key);
    if (!evidence) return;
    const source=new Map(route.scope.rows.filter(row=>row.vehicle===route.vehicle).map(row=>[row.deliveryId,row]));
    const expected=[...evidence.points];
    const ids=new Set();
    const equal=(point,row)=>Boolean(point&&row&&Math.abs(point.getLat()-row.lat)<1e-7&&Math.abs(point.getLng()-row.lng)<1e-7);
    let verified=0, chronological=true;
    points.forEach(({row,at},i)=>{
      ids.add(row.deliveryId);
      const forward=segments[i]?.getPath?.(), backward=segments[i-1]?.getPath?.();
      if (expected[i]?.[0]===row.deliveryId && expected[i][1]===at && source.get(row.deliveryId)?.customerCode===row.customerCode &&
          (i===0 || equal(backward?.[1],row)) && (i===points.length-1 || equal(forward?.[0],row))) verified++;
      if (i&&Date.parse(points[i-1].at)>=Date.parse(at)) chronological=false;
    });
    const start=equal(badges[0]?.getPosition?.(),points[0]?.row);
    const end=equal(badges[1]?.getPosition?.(),points.at(-1)?.row);
    $('#map')?.setAttribute('data-actual-route-audit',JSON.stringify({date:route.scope.date,vehicle:route.vehicle,roster:source.size,
      expected:expected.length,drawn:points.length,verified,missing:expected.length-ids.size,duplicates:points.length-ids.size,
      segments:segments.length,ties:evidence.tiedCount,explicitBulk:evidence.explicitBulk,verifiedAt17Kst:evidence.verifiedAt17Kst,
      chronological,start,end}));
  }
  function drawRoute() {
    if(franchiseView)return;
    const vehicles=selectedVehicles();
    const points=state.map&&isDailyDataReady()&&vehicles.length===1 ? visibleActualPoints() : [];
    const key=JSON.stringify([state.selectedDate,...points.map(({row,at})=>[runVisitId(row),row.customerName,row.lat,row.lng,at])]);
    if(actualRouteLayer?.key===key)return;
    clearActualRoute();
    if(points.length<2)return;
    const path=points.map(({row})=>new kakao.maps.LatLng(row.lat,row.lng));
    const info=new kakao.maps.InfoWindow({removable:true,zIndex:20});
    const items=[],listeners=[],badges=[];
    const open=(indices,position)=>{
      info.setContent('<div style="padding:8px;font-size:12px"><b>실제 완료 시각 순 직선 동선</b>'+indices.map(index=>{
        const {row,at}=points[index];
        return '<div>'+esc(index===0?'시작':index===points.length-1?'종료':'경유')+' · '+esc(row.customerName)+' ('+esc(row.customerCode)+') · '+esc(formatTime(at,true))+'</div>';
      }).join('')+'</div>');
      info.setPosition(position);info.open(state.map);
    };
    for(let i=1;i<path.length;i++){
      const line=new kakao.maps.Polyline({map:state.map,path:[path[i-1],path[i]],strokeWeight:5,strokeColor:'#087985',strokeOpacity:.9,strokeStyle:'solid',zIndex:3});
      const onClick=event=>open([i-1,i],event?.latLng||path[i]);
      kakao.maps.event.addListener(line,'click',onClick);
      listeners.push([line,onClick]);
      items.push(line);
    }
    for(const index of [0,path.length-1]){
      const badge=document.createElement('button');
      badge.type='button';badge.textContent=index?'종료':'시작';
      badge.style.cssText='border:1px solid #fff;border-radius:5px;background:'+(index?'#9f1239':'#06626d')+';color:#fff;padding:3px 6px';
      badge.onclick=()=>open([index],path[index]);
      badges.push(badge);
      items.push(new kakao.maps.CustomOverlay({map:state.map,position:path[index],content:badge,yAnchor:1.8,zIndex:9,clickable:true}));
    }
    actualRouteLayer={key,items,info,listeners,badges};
    auditActualRoute(points,items.slice(0,-2),items.slice(-2));
  }

  function scheduleDetailPosition() {
    if (!detailFrame) detailFrame=requestAnimationFrame(()=>{detailFrame=null;positionDetailPopup();});
  }
  function positionDetailPopup() {
    // Screen-space right panel: map projection and zoom never set panel geometry.
    window.MapDotUi?.dockDetail();mapCamera?.scheduleFocus();
    positionTemporaryRemoveButtons();
    positionTemporaryDistanceLabel();
  }

  function scheduleTemporaryRemoveButtons() {
    if(innerWidth>760||!temporaryPins.size||temporaryRemoveFrame!==null)return;
    temporaryRemoveFrame=requestAnimationFrame(()=>{
      temporaryRemoveFrame=null;
      positionTemporaryRemoveButtons();
    });
  }

  function positionTemporaryRemoveButtons() {
    if(!temporaryPins.size)return;
    const mapNode=$('#map');
    if(innerWidth>760){
      for(const {content,remove} of temporaryPins.values()){
        if(remove.parentElement===content)continue;
        remove.removeAttribute('data-floating-delete');
        remove.style.removeProperty('left');
        remove.style.removeProperty('top');
        remove.hidden=false;
        content.append(remove);
      }
      return;
    }
    const map=mapNode.getBoundingClientRect();
    const {offsetLeft=0,offsetTop=0,width=innerWidth,height=innerHeight}=window.visualViewport||{};
    const bounds={left:Math.max(offsetLeft,map.left)+4,top:Math.max(offsetTop,map.top)+4,
      right:Math.min(offsetLeft+width,map.right)-4,bottom:Math.min(offsetTop+height,map.bottom)-4};
    const intersects=rect=>rect.width>0&&rect.height>0&&rect.right>bounds.left&&rect.left<bounds.right&&
      rect.bottom>bounds.top&&rect.top<bounds.bottom;
    const controls=$$('#approvedSiteHeader,#detailSection.open,#mapTopControls,#mapTopReadout,#mobileWorkspace:not(.collapsed),.mobileMapControls');
    const obstacles=controls.map(node=>node.getBoundingClientRect()).filter(intersects);
    // Keep mobile delete controls outside the SDK layer, so the drawer cannot clip them between frames.
    for(const {remove} of temporaryPins.values()){
      if(remove.parentElement===mapNode.parentElement)continue;
      remove.setAttribute('data-floating-delete','');
      mapNode.after(remove);
    }
    const buttons=[];
    for(const [id,{marker,remove,point}] of temporaryPins){
      const anchor=marker.getBoundingClientRect();
      const buttonWidth=remove.offsetWidth||36,buttonHeight=remove.offsetHeight||32;
      if(!intersects(anchor)||bounds.right-bounds.left<buttonWidth||bounds.bottom-bounds.top<buttonHeight){
        remove.hidden=true;
        continue;
      }
      obstacles.push(anchor);
      buttons.push({id,width:buttonWidth,height:buttonHeight,priority:Number(point===temporaryDetailPoint),
        left:Math.max(bounds.left,Math.min(anchor.left+(anchor.width-buttonWidth)/2,bounds.right-buttonWidth)),
        top:Math.max(bounds.top,Math.min(anchor.top-buttonHeight-1,bounds.bottom-buttonHeight))});
    }
    const offsets=new Map(MapViewPolicy.placeOverlayLabels(buttons,bounds,obstacles,{maxColumns:4,maxRows:6}).map(value=>[value.id,value]));
    for(const {id,left,top} of buttons){
      const {remove}=temporaryPins.get(id), offset=offsets.get(id);
      remove.style.left=`${left+(offset?.x??0)}px`;
      remove.style.top=`${top+(offset?.y??0)}px`;
      remove.hidden=false;
    }
  }

  function visibleSearchPin(point) {
    const marker=temporaryPins.get(point.temporaryKey)?.marker;
    if(!marker?.isConnected)return false;
    const {left,top,width,height}=(marker.querySelector('.pin')||marker).getBoundingClientRect();
    const hit=width&&height&&document.elementFromPoint(left+width/2,top+height/2);
    return Boolean(hit&&marker.contains(hit));
  }

  function searchPinView() {
    const center=state.map?.getCenter?.(), map=$('#map');
    return JSON.stringify([markerSourceVersion,map.clientWidth,map.clientHeight,state.map?.getLevel?.(),center?.getLat?.(),center?.getLng?.()]);
  }

  function watchNearbyPinPaint(neighborhood,entries,view) {
    if(neighborhood.paintPending===view)return;
    const {trace,stores,point}=neighborhood;
    const expected=new Set(stores.map(row=>row.customerCode)), shown=new Set();
    const overlays=[];
    for(const {key,row} of entries){
      const members=(row.memberCodes||[row.customerCode]).filter(code=>expected.has(code));
      if(!members.length)continue;
      members.forEach(code=>shown.add(code));
      overlays.push(markerEntries.get(key)?.value);
    }
    trace.count('nearbyExpected',expected.size);
    trace.count('nearbyShown',shown.size);
    if(shown.size!==expected.size)return;
    neighborhood.paintPending=view;
    requestAnimationFrame(()=>{
      if(searchNeighborhood!==neighborhood||neighborhood.paintPending!==view)return;
      neighborhood.paintPending=null;
      if(searchPinView()!==view||!overlays.every(overlay=>overlay?.getContent?.()?.isConnected))return;
      neighborhood.paintedView=view;
      neighborhood.paintedCount=shown.size;
      if(visibleSearchPin(point))trace.record('visiblePin');
      trace.record('nearbyPins');
    });
  }

  function reuseVisibleAddressSearch(text,trace) {
    if(!dateReady)return false;
    const active=state.virtual, neighborhood=searchNeighborhood;
    const generation=snapshotMeta?.sourceGeneration, now=performance.now();
    const verifiedKakao=point=>point?.coordinateSource==='KAKAO_ADDRESS_TEMPORARY'&&
      point.kakaoAddressCheck&&point.kakaoAddressCheck.sourceGeneration===generation&&
      now<point.kakaoAddressCheck.expiresAt&&window.KAKAO_MAP_CONFIG?.allowExternalAddressLookup===true;
    const exactKey=unifiedAddressQuery(text)&&completeAddressRegion(text)?normalizeSearchAddress(text):null;
    const matches=point=>point?.address===text||Boolean(exactKey&&verifiedKakao(point)&&providerAddressKeys(point).includes(exactKey));
    const point=matches(active)?active:[...temporaryPins.values()].find(entry=>
      matches(entry.point)&&verifiedKakao(entry.point))?.point;
    if(!point)return false;
    const exactKakao=verifiedKakao(point);
    const stillVisible=!mapMoving&&neighborhood?.point===point&&
      neighborhood.sourceRows===allStores&&neighborhood.paintedView===searchPinView()&&
      neighborhood.cameraInteraction===mapCamera?.interaction()&&
      visibleSearchPin(point);
    if(!stillVisible&&(!exactKakao||!state.map||temporaryPins.get(point.temporaryKey)?.point!==point))return false;
    if(!exactKakao){
      if(temporaryDetailPoint!==point)return false;
      const cached=NewAreaRequests.cachedStageAddress(text,generation);
      if(cached?.status!=='OFFICIAL'||cached.point?.lat!==point.lat||cached.point?.lng!==point.lng||
         cached.point?.coordinateSource!==point.coordinateSource)return false;
    }
    const scoped=primaryStartup&&customerRegistry?.operatingOnly();
    const version=scoped?customerRegistry.currentVersion():verifiedSearchRegistry()?.version;
    if((point.roadAddress||point.jibunAddress)&&((scoped&&!point.registryMatchVersion)||version!==point.registryMatchVersion)){
      const owner=invalidateUnifiedSearch();
      cancelAddressLookup();closeUnifiedSearchResults();
      void finishAddress(point,{owner,trace,customerMatchState:point.customerMatchState});
      return true;
    }
    invalidateUnifiedSearch();
    cancelAddressLookup();closeUnifiedSearchResults();
    setSearchState('임시 위치 표시 · 고객정보에 저장하지 않습니다.');
    trace.count('cacheHit',true);
    if(!stillVisible){
      trace.record('coordinates');
      trace.record('pin');
      openTemporaryPin(point,{focus:true,trace});
      return true;
    }
    for(const phase of ['coordinates','map','pin','visiblePin','nearbyPins','mapSettled'])trace.record(phase);
    if(temporaryDetailPoint!==point)openTemporaryPin(point,{keepViewport:true,trace});
    trace.count('nearbyExpected',neighborhood.paintedCount);
    trace.count('nearbyShown',neighborhood.paintedCount);
    trace.finish('temporary',point);
    return true;
  }

  function focusMapPoint(row,{zoom=false,key='',pinOffset,nearby=false,onSettled}={}) {
    if(!state.map||numberOrNull(row.lat)===null||numberOrNull(row.lng)===null)return;
    state.fitRequested=false;state.suppressMapEventsUntil=Date.now()+700;
    const level=window.MapViewPolicy.storeFocusLevel;
    if(nearby)mapCamera?.relayout();
    if(nearby?state.map.getLevel()!==level:zoom&&state.map.getLevel()>level)state.map.setLevel(level,{animate:false});
    const point=new kakao.maps.LatLng(Number(row.lat),Number(row.lng));
    if(!mapCamera?.focus(point,{key:key||row.customerCode||row.vehicle||'selection',pinOffset,onSettled,immediate:nearby})){
      if(nearby&&state.map.setCenter)state.map.setCenter(point);
      else state.map.panTo(point);
      if(onSettled)afterSearchPaint(onSettled);
    }
  }

  function coordinateEvidenceLabel(row) {
    if (numberOrNull(row.lat) === null || numberOrNull(row.lng) === null) return '';
    if (row.coordinateSource === 'MANUAL_PIN') {
      if (row.coordinateEvidence === 'CORRECTED_ADDRESS_CONFIRMED') return '보정 주소 대표 위치 · 실제 매장과 배송 접근점은 미확인';
      if (row.coordinateEvidence === 'BUILDING_LOCATION') return '건물 위치 확인 · 매장과 배송 접근점은 별도 확인';
      if (row.coordinateEvidence === 'DIRECT_SITE_MEASUREMENT') return '매장 직접 확인 위치 · 원본 주소 보존';
      return '사용자 수동 확정 위치 · 원본 주소 보존';
    }
    if (row.coordinateSource === 'STAGE_REGISTERED_OFFICIAL') {
      if (row.coordinateAccuracy==='CAMPUS') return '단지 기준 위치';
      if (row.coordinateAccuracy==='PARCEL') return '지번 기준 위치';
      return row.coordinateAccuracy==='BUILDING'?'공식 건물 위치':'공식 주소 대표 위치';
    }
    if (row.coordinateSource === 'CAMPUS_REPRESENTATIVE' && row.coordinateEvidence === 'CAMPUS_LOCATION') return '단지 기준 위치';
    if (row.coordinateSource === 'PARCEL_REPRESENTATIVE' && row.coordinateEvidence === 'PARCEL_LOCATION') return '지번 기준 위치';
    if (row.coordinateEvidence === 'DELIVERY_COMPLETION_GPS') return '배송 완료 위치 · 출입구 확인 필요';
    if (row.coordinateSource === 'BUILDING_VERIFIED' && row.coordinateEvidence === 'BUILDING_LOCATION') return '공공 데이터로 확인한 건물 위치';
    if (row.coordinateSource === 'ADDRESS_REPRESENTATIVE' && row.coordinateEvidence === 'ADDRESS_LOCATION') return '공공 데이터의 주소 대표 위치';
    if (row.coordinateSource === 'VERIFIED_STORE_POINT') return '';
    if (['KAKAO_ADDRESS_LIVE','KAKAO_BUILDING_EXACT_ADDRESS','KAKAO_VERIFIED_BUILDING','KAKAO_ADDRESS_REVALIDATION'].includes(row.coordinateSource)) return '주소 기준 위치';
    if (row.coordinateSource === 'HISTORICAL_GPS_SAME_BUILDING') return '동일 주소의 저장 위치';
    return '';
  }
  function refreshCoordinateEvidence(row) {
    const body = $('#detail .detailBody');
    if (!body) return;
    body.querySelectorAll('.coordinateEvidence,.coordinateWarning').forEach(node => node.remove());
    const unlocated = row.coordinateStatus === 'CONFLICT' || numberOrNull(row.lat) === null || numberOrNull(row.lng) === null;
    const text = unlocated ? '위치 확인 필요' : coordinateEvidenceLabel(row);
    $('#detail').querySelectorAll('[data-nav-pick]').forEach(button => button.disabled = !window.MapNavigationLookup?.located(row));
    if (!text) return;
    const node = document.createElement('div');
    node.className = unlocated ? 'coordinateWarning' : 'coordinateEvidence';
    node.textContent = text;
    const actions = body.querySelector('.staffActions');
    if (actions) body.insertBefore(node, actions); else body.append(node);
  }

  function navigationPointActions(row){
    if(!window.MapNavigation)return '';
    const disabled=window.MapNavigationLookup.located(row)?'':' disabled';
    return '<div class="navPickActions" role="group" aria-label="경로 지점 지정">'+
      [['origin','출발'],['waypoint','경유'],['destination','도착']].map(([role,label])=>'<button type="button" data-nav-pick="'+role+'"'+disabled+'>'+label+'</button>').join('')+'</div><p data-nav-feedback role="status"></p>';
  }

  function storeDeliveryWeekdays(row) {
    return window.MapFixedDeliveryWeekdays?.fixedDeliveryWeekdays(baseVehicles.get(row.customerCode)||row,{source:baseVehicleMeta});
  }

  function detailScheduleText(row,schedule) {
    return window.MapFixedDeliveryWeekdays?.dedicatedSchedule?.(baseVehicles.get(row.customerCode)||row) ||
      MapPeriodUi.formatDeliveryWeekdays(schedule?.days);
  }

  function syncStoreDeliveryWeekdays(row) {
    const label=$('#detailDeliveryDaysLabel'),value=$('#detailDeliveryDaysValue');
    if(!label||!value)return;
    const schedule=storeDeliveryWeekdays(row);
    const days=detailScheduleText(row,schedule);
    label.hidden=value.hidden=!days;
    value.textContent=days;
    value.title=schedule?.stale?'이전 확인 배차표 기준':'';
    value.dataset.weekdayState=schedule?.status||'UNKNOWN';
  }

  function selectStore(row, element, focus, skipEnrich = false, trace) {
    if(primaryStartup&&generalMap&&state.mode==='BASE_60D'&&!row.virtual&&row.customerRegistryVersion){
      // A retained search or adjacent result may predate the last registry sync.
      const latest=storesByCode.get(row.customerCode);
      if(!latest||latest.customerRegistryStatus!=='ACTIVE')return closeMapDetail();
      if(latest.customerRegistryVersion!==row.customerRegistryVersion)row=latest;
    }
    if(adjacent&&!adjacent.rows.some(item=>item.customerCode===row.customerCode))leaveAdjacent();
    if(adjacent){clearAdjacentFocus();adjacent.panel?.collapse();}
    if(!franchiseView&&!isNetworkPlus(row)&&exitNetworkPlusView())void loadBaseMap({viewportOnly:true});
    if (!unifiedSelectionActive && recentOperationsSearchCode !== row.customerCode) recentOperationsSearchCode = '';
    clearSearchSelectedOverlay();
    if(!row.virtual){if(!unifiedSelectionActive)invalidateUnifiedSearch();cancelAddressLookup();closeUnifiedSearchResults();}
    temporaryDetailPoint=null;
    const keepView=!focus&&!trace;
    if(keepView){state.fitRequested=false;mapCamera?.releaseFocus();}
    ++cameraSelection;
    activeMapPinKey='';
    closeClusterPanel();
    ++state.detailRequestId;requestControllers.get("store-detail")?.controller.abort("superseded");
    window.MapStaff?.clear();selectedDriverContact?.clear();
    const routeStop = state.mode === "DATE_ROUTE" && OpsmapDaily.selectVisit(operationStops,row,state.selectedDate);
    if (routeStop) row = { ...row, ...routeStop, ...Object.fromEntries(["accessInfo", "accessMemo", "password", "detailAddress", "specialRemark"].filter((key) => row[key]).map((key) => [key, row[key]])) };
    // Search and dated stops may be fresh copies of the stored source rows.
    // Apply the confirmed overlay again before rendering their coordinate origin.
    window.MapManualPins?.apply(row);
    applyUnifiedSearchCoordinateGuard(row);
    liveAddressLocations?.apply(row);
    const expanded = state.selected?.customerCode === row.customerCode && $(".detailMore")?.open;
    state.selected = row;window.dispatchEvent(new CustomEvent('map-store-selected',{detail:{customerCode:row.customerCode}}));
    $$("[data-search-code]").forEach(button => {
      const active = button.dataset.searchCode === row.customerCode;
      button.classList.toggle("selected", active); button.setAttribute("aria-pressed", String(active));
    });
    if (!trace&&!franchiseView) renderRunList();
    if (!franchiseView&&state.mode === "BASE_60D") {
      if (!trace) renderPeriodStoreList();
      $$("[data-period-store]").forEach(button => { const active = button.dataset.periodStore === row.customerCode; button.classList.toggle("selected", active); button.setAttribute("aria-pressed", String(active)); });
      if (element?.classList.contains("marker")) scrollSelectedInside('#periodStoreList','.periodStore.selected');
    }
    if (element?.classList.contains("marker")) scrollSelectedInside('#runList','.runStop.selected');
    const unlocated = numberOrNull(row.lat) === null || numberOrNull(row.lng) === null;
    trace?.mark('coordinates');
    if (trace && !unlocated) { focusMapPoint(row,{zoom:focus}); trace.mark('map'); }
    if (unlocated) $("#mapStatusSub").textContent = "좌표 미확인 · 지도 위치를 변경하지 않습니다.";
    addressFocusRequest=unlocated?{code:row.customerCode,interaction:mapCamera?.interaction()}:null;
    // Rebuild the selected entry in both views, even if it was inside a cluster
    // or outside the current vehicle filter. Its overlay must be above peers.
    refreshMapPinSelection();
    if(state.map&&!unlocated){
      state.fitRequested=false;
      if(trace&&state.mode==='BASE_60D'&&window.kakao?.maps?.CustomOverlay){
        const hasVisiblePin=state.overlays.some(overlay=>{
          const markerRow=mapMarkerRows.get(overlay.getContent?.());
          return markerRow&&markerShowsDetail(markerRow);
        });
        let overlay;
        if(!hasVisiblePin){
          const pin=markerElement(row,null,'store');pin.classList.add('selected');
          overlay=searchSelectedOverlay=new kakao.maps.CustomOverlay({position:new kakao.maps.LatLng(row.lat,row.lng),
            content:pin,clickable:true,xAnchor:.5,yAnchor:1,zIndex:40});
          overlay.setMap(state.map);
        }
        afterSearchPaint(()=>{
          if(state.selected!==row||overlay&&searchSelectedOverlay!==overlay)return;
          renderStops(state.currentRows,{viewportOnly:true});
          if(overlay)clearSearchSelectedOverlay();
        });
      }else renderStops(state.currentRows,{viewportOnly:true,numbered:state.mode==='DATE_ROUTE'});
    }
    if(state.map&&!unlocated)trace?.mark('pin');
    const routeMode = state.mode === "DATE_ROUTE";
    const vehicle = normalizeVehicle(row.vehicle);
    const detailDriver=storeDriverDetail(row);
    const readAddress=!skipEnrich&&row.customerCode&&!row.initialSearchRow;
    const registeredCenter=!routeMode&&(row.staffRegistrationOnly||row.raw?.nationalRegistry)&&
      ({osan:'오산센터',yeongnam:'영남센터',honam:'호남센터'})[registrationCenter(row,true)];
    const detailCenter=registeredCenter||window.MapLocationContract?.dispatchCenter(row).label||'담당 센터 미확인';
    const detailAddressRegion=row.addressRegion||window.MapLocationContract?.addressRegion(row.address)||'주소 권역 미확인';
    const schedule=storeDeliveryWeekdays(row);
    const deliveryDays=detailScheduleText(row,schedule);
    const weekdaysHidden=deliveryDays?'':' hidden';
    const orderCard = routeMode && row.order ? `<div class="stat"><strong>${esc(row.order)}</strong><span>착순</span></div>` : "";
    const statusCard = row.status ? `<div class="stat"><strong>${row.status === "COMPLETED" ? "완료" : "잔여"}</strong><span>상태</span></div>` : "";
    $("#detailSection").classList.add("open");
    $("#detailSection").toggleAttribute('data-temporary-inspection',!franchiseView&&!routeMode&&Boolean(state.virtual));
    $("#detail").className = "detailCard";
    if($("#detail").contains($("#staffAuxContent")))$("#detailSection").append($("#staffAuxContent"));
    $("#detail").innerHTML = `<div class="detailHead"><button id="detailClose" class="detailClose" aria-label="닫기">×</button><div class="code">${esc(row.customerCode || "신규 주소")}</div><div class="storeName">${esc(row.customerName || "선택 위치")}</div>
        ${navigationPointActions(row)}</div>
      <div class="detailBody">
        <dl class="dotDetailFacts"><dt>담당 센터</dt><dd>${esc(detailCenter)}</dd><dt hidden>주소 권역</dt><dd id="detailAddressRegion" hidden>${esc(detailAddressRegion)}</dd><dt>${routeMode?"확정호차":"기준호차"}</dt><dd${routeMode?'':' id="detailBaseVehicle"'}>${esc(routeMode?vehicleLabel(vehicle)||'선택일 편성 없음':MapPeriodUi.baseVehicleLabel(row))}</dd><dt id="detailDeliveryDaysLabel"${weekdaysHidden}>배송요일</dt><dd id="detailDeliveryDaysValue"${weekdaysHidden} data-weekday-state="${schedule?.status||'UNKNOWN'}" title="${schedule?.stale?'이전 확인 배차표 기준':''}">${esc(deliveryDays)}</dd><dt id="detailDriverLabel">${esc(detailDriver.label)}</dt><dd id="detailDriver" title="${esc(detailDriver.title)}" data-source="${esc(detailDriver.source)}">${esc(detailDriver.text)}</dd><dt>주소</dt><dd><span id="detailBasicAddress" data-state="loading">${esc(row.address||'주소 확인 중…')}</span> <small id="detailAddressStatus" hidden></small></dd><dt id="detailAddressLabel">상세주소</dt><dd id="detailAddressValue">${readAddress?'확인 중…':'미확인'}</dd>
        ${usesNightDispatchOperating()&&!routeMode&&!row.virtual?'<dt>최근 배송일</dt><dd id="detailRecentOperationDate"></dd>':''}</dl>
        ${!franchiseView&&!routeMode&&state.virtual?temporaryDistanceActions():''}
        <div class="staffActions"><button id="staffNotes" aria-expanded="false" aria-controls="staffAuxContent">출입·배송정보</button><button id="staffHistory" aria-expanded="false" aria-controls="staffAuxContent">배송기사이력</button></div>
        <details class="storeTools"><summary>기타 기능</summary>
          <div class="mobileActions"><button id="mobileMapView" type="button">지도 중심 이동</button><button id="mobileRouteView" type="button">해당 호차 운행동선</button></div>
        </details>
        <div id="nearWrap"></div>
      </div>`;
    $("#detailSection").scrollTop=0;
    if(franchiseView)franchiseLayer?.decorateDetail?.($('#detail'),row);
    refreshRecentOperationDetail();
    refreshCoordinateEvidence(row);
    refreshSelectedDriverContact();
    requestAnimationFrame(positionDetailPopup);
    $(".detailMore")?.addEventListener("toggle", positionDetailPopup);
    const openStaff = kind => {
      const trigger=kind==='history'?$("#staffHistory"):$("#staffNotes");
      trigger.after($("#staffAuxContent"));
      const historyEnd=routeMode&&OpsmapDaily.day(state.selectedDate)?state.selectedDate:daysBefore(localDate(),1);
      window.MapStaff?.open({kind,current:kind==='notes'&&!routeMode,customerCode:row.customerCode,
        date:routeMode?state.selectedDate:row.lastDeliveryDate||state.selectedDate,
        rangeStart:kind==='history'?daysBefore(historyEnd,routeMode?59:89):state.rangeStart,
        rangeEnd:kind==='history'?historyEnd:state.rangeEnd},$("#staffAuxContent"),trigger);
      positionDetailPopup();
    };
    $("#staffHistory")?.addEventListener("click", () => openStaff("history"));
    $("#staffNotes")?.addEventListener("click", () => openStaff("notes"));
    if (innerWidth <= 760) { showMobileMap(); $("#mobileWorkspace").classList.add("collapsed"); }
    $("#detailClose")?.addEventListener("click", closeMapDetail);
    if(adjacent)adjacentDetail(row);
    if ((routeMode || row.virtual) && numberOrNull(row.lat) !== null && numberOrNull(row.lng) !== null) renderNearest(row);
    $("#mobileMapView")?.addEventListener("click", () => {showMobileMap();if(Number.isFinite(row.lat)&&Number.isFinite(row.lng))focusMapPoint(row);});
    const routeButton=$("#mobileRouteView");
    const assigned=routeMode?vehicle:normalizeVehicle(row.baseVehicle||baseVehicles.get(row.customerCode)?.baseVehicle);
    const day=routeMode?state.selectedDate:usesNightDispatchOperating()&&recentOperationsReport?.latest.get(row.customerCode);
    routeButton.disabled=!assigned||!day||!OpsmapDaily.day(day)||day>maxDailyDate();
    if(!routeButton.disabled)routeButton.title=day+' · '+vehicleLabel(assigned);
    routeButton.onclick=()=>{
      if(adjacent)leaveAdjacent();
      showMobileMap();
      void changeSelectedDate(day,{vehicles:[assigned],centerFilter:recentOperationsCenter(row),scope:'selected'});
      if(innerWidth<=760)activateSheet("runs");
    };
    if(adjacent&&adjacentCircle&&!unlocated)fitAdjacentRows([row],adjacent.radius);
    else if(!unlocated&&!trace&&!keepView)focusMapPoint(row,{zoom:focus});
    if(!franchiseView&&!routeMode&&state.virtual&&!unlocated)measureTemporaryDistance(state.virtual,row);
    if(!franchiseView&&!routeMode&&state.virtual)bindTemporaryDistanceActions();
    trace?.mark('detail');
    if (readAddress) {
      if (trace) afterSearchPaint(()=>{if(state.selected===row)void enrichStoreDetail(row,element);});
      else enrichStoreDetail(row, element);
    }
    if(row.customerCode&&!stageAddressBatchEnabled())liveAddressLocations?.schedule([row],{priority:true});
  }

  function refreshRegisteredSelection(){
    const selected=state.selected;
    if(!primaryStartup||!generalMap||state.mode!=='BASE_60D'||!selected?.customerRegistryVersion||selected.virtual)return false;
    const next=storesByCode.get(selected.customerCode);
    if(!next||next.customerRegistryStatus!=='ACTIVE'){
      closeMapDetail();
      return true;
    }
    if(next.customerRegistryVersion===selected.customerRegistryVersion)return false;
    // Rebuild from the verified row, clearing the old supplemental and private UI.
    selectStore(next,null,false);
    return true;
  }

  const storeDetailFlights = new Map(), storeDetailMemory = new Map();
  let storeDetailLatest=Promise.resolve();
  function storeDetailDate(row){
    return state.mode==='DATE_ROUTE'?row.deliveryDate||state.selectedDate:
      row.raw?.lastDeliveryDate||storesByCode.get(row.customerCode)?.lastDeliveryDate||row.lastDeliveryDate||
      snapshotMeta?.latestDate||state.latestDate||state.selectedDate||localDate();
  }
  function hasLatestStoreAddress(payload){
    const data=payload?.data,meta=payload?.meta?.cache;
    return !!data?.address&&meta?.stale!==true&&
      (data.sourceBasis==='CURRENT_CUSTOMER_LOOKUP'&&data.locationState==='SOURCE_ROW'||
        meta?.currentness==='SOURCE_UNCHANGED'&&data.fieldState?.address==='PRESENT');
  }
  function readSelectedStoreDetail(row,date,refresh=false,registryOnly=false){
    const generation=snapshotMeta?.sourceGeneration||snapshotMeta?.version||'';
    const key=JSON.stringify([row.customerCode,date,generation,registryOnly,row.currentAddressHash||row.originalAddressHash||row.addressHash||'',
      registryOnly ? row.customerRegistryVersion : '']);
    const saved=storeDetailMemory.get(key);
    if(saved?.expires>Date.now()&&(!refresh||hasLatestStoreAddress(saved.payload)))return Promise.resolve({...saved.payload,detailMs:0});
    const pending=storeDetailFlights.get(key);
    if(pending)return pending;
    const started=performance.now();
    const params=new URLSearchParams({view:'store',customerCode:row.customerCode,date});
    if(registryOnly)params.set('registryOnly','1');
    if(refresh){params.set('refresh','1');params.set('verifyRegistry','1');}
    const request=fetchJson('/api/map-phase2b/private/customer-detail?'+params,{channel:'store-detail:'+key,timeout:17000})
      .then(payload=>{
        if(document.body.dataset.mapStaffState==='authenticated'&&storeDetailFlights.get(key)===request&&
            Phase2bUi.storeDetailMatches(payload.data,row.customerCode,date)&&
            payload.meta?.cache?.stale!==true&&(!refresh||hasLatestStoreAddress(payload))){
          if(storeDetailMemory.size>=48)storeDetailMemory.delete(storeDetailMemory.keys().next().value);
          storeDetailMemory.set(key,{payload,expires:Date.now()+60_000});
        }
        return {...payload,detailMs:Math.round(performance.now()-started)};
      }).finally(()=>{if(storeDetailFlights.get(key)===request)storeDetailFlights.delete(key);});
    storeDetailFlights.set(key,request);
    return request;
  }

  async function enrichStoreDetail(row, element) {
    const requestId = ++state.detailRequestId, detailMode=state.mode, detailVehicle=row.vehicle;
    const stage=stageAddressBatchEnabled();
    const current=()=>requestId===state.detailRequestId&&state.mode===detailMode&&state.selected?.customerCode===row.customerCode&&
      (detailMode!=='DATE_ROUTE'||state.selected?.vehicle===detailVehicle)&&document.body.dataset.mapStaffState==='authenticated';
    const status=$('#detailAddressStatus');
    const addressStatus=state=>{
      if(!status)return;
      status.hidden=true;
      if(status.dataset)status.dataset.currentness=state;
    };
    const detailDate=storeDetailDate(row);
    const registryOnly=primaryStartup&&detailMode!=='DATE_ROUTE';
    const registryVersion=row.customerRegistryVersion;
    function renderAddress(payload, checking=false){
      const exact = payload.data;
      if (!Phase2bUi.storeDetailMatches(exact,row.customerCode,detailDate)) throw Error('DETAIL_RESPONSE_CONTRACT');
      if(registryOnly){
        // The selected operating row owns the name, address and point. Only
        // supplemental text bound to this same publication may be added.
        const hash=row.customerRegistryAddressHash||row.currentAddressHash;
        const matched=exact.sourceBasis==='OPERATING_REGISTRY'&&!!registryVersion&&
          exact.registryVersion===registryVersion&&row.customerRegistryVersion===registryVersion&&
          customerRegistry?.currentVersion()===registryVersion&&!!hash&&exact.addressHash===hash&&
          (!row.currentAddressHash||hash===row.currentAddressHash)&&exact.address===row.address;
        const address=$('#detailBasicAddress'),value=$('#detailAddressValue'),facts=$('#detail .dotDetailFacts');
        if(address){
          address.textContent=row.address||'주소 미확인';
          address.dataset.state=row.address?'ready':'unknown';
        }
        const supplement=matched&&exact.detailAddressState==='PRESENT'&&String(exact.detailAddress||'').trim();
        if(value)value.textContent=supplement||'미확인';
        if(facts){
          facts.dataset.detailAddressState=supplement?'PRESENT':'UNOBSERVED';
          if(matched)facts.dataset.sourceBasis=exact.sourceBasis;
          if(Number.isFinite(payload.detailMs))facts.dataset.detailReadMs=String(payload.detailMs);
        }
        addressStatus(matched?'registry':'unverified');
        positionDetailPopup();
        return;
      }
      const preserved=exact.sourceBasis==='STAGE_VERIFIED_REGISTRY';
      if(!preserved){liveAddressLocations?.acceptAddress(row,exact);liveAddressLocations?.schedule([row],{priority:true});}
      // DOM only: never merge Customer addresses into rows, public summaries or IndexedDB.
      const title=$('#detail .storeName');if(title&&exact.customerName)title.textContent=exact.customerName;
      const facts=$('#detail .dotDetailFacts');
      const address=$('#detailBasicAddress');
      if(address){address.textContent=exact.address||'주소 미확인';address.dataset.state=exact.address?'ready':'unknown';}
      if(checking)addressStatus('checking');
      else if(stage&&exact.address&&!hasLatestStoreAddress(payload))addressStatus('unverified');
      else addressStatus(hasLatestStoreAddress(payload)?'confirmed':'unknown');
      const regionNode=$('#detailAddressRegion');if(regionNode)regionNode.textContent=exact.addressRegion||window.MapLocationContract?.addressRegion(exact.address)||'주소 권역 미확인';
      if(facts){
        const detailAddress=String(exact.detailAddress||'').trim();
        const detailAddressLabel=$('#detailAddressLabel'),detailAddressValue=$('#detailAddressValue');
        if(detailAddressLabel&&detailAddressValue){
          const unconfirmed=stage&&exact.detailAddressState==='UNOBSERVED';
          detailAddressLabel.hidden=detailAddressValue.hidden=!detailAddress&&!unconfirmed&&!checking;
          detailAddressValue.textContent=detailAddress||(checking?'확인 중…':unconfirmed?'미확인':'');
        }
        facts.dataset.deliveryPattern=exact.deliveryPattern||'';facts.dataset.detailAddressState=exact.detailAddressState||'';
        facts.dataset.sourceBasis=exact.sourceBasis||'';facts.dataset.sourceDate=exact.sourceDate||'';
        if(Number.isFinite(payload.detailMs))facts.dataset.detailReadMs=String(payload.detailMs);
      }
      positionDetailPopup();
    }
    try {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(detailDate || '') || !Number.isFinite(Date.parse(detailDate)) || new Date(detailDate).toISOString().slice(0,10)!==detailDate) throw Error('DETAIL_DATE_UNCONFIRMED');
      const payload = stage ? await readSelectedStoreDetail(row,detailDate,false,registryOnly) :
        await fetchJson(`/api/map-phase2b/private/customer-detail?view=store&customerCode=${encodeURIComponent(row.customerCode)}&date=${detailDate}`, { channel: "store-detail", ttl: 0, timeout: 60000 });
      if(!current())return;
      if(payload.data?.sourceBasis==='ADDRESS_UNVERIFIED')throw Error('DETAIL_ADDRESS_UNCONFIRMED');
      const refresh=stage&&!registryOnly&&payload.data?.sourceBasis==='STAGE_VERIFIED_REGISTRY';
      renderAddress(payload,refresh);
      if(refresh){
        // Only the still-selected store may start the next upstream lookup.
        const task=storeDetailLatest.catch(()=>{}).then(()=>current()?readSelectedStoreDetail(row,detailDate,true):null);
        storeDetailLatest=task;
        const live=await task;
        if(!current())return;
        if(!hasLatestStoreAddress(live))throw Error('DETAIL_ADDRESS_UNCONFIRMED');
        renderAddress(live);
      }
    } catch (error) {
      if (isSilentRequestError(error) || !current()) return;
      const address=$('#detailBasicAddress');
      if(address&&address.dataset.state!=='ready'&&!row.address){address.textContent='주소를 확인하지 못했습니다.';address.dataset.state='error';addressStatus('unverified');}
      else addressStatus('unverified');
      const missing=$('#detailAddressValue');
      if(missing?.textContent==='확인 중…')missing.textContent='미확인';
      positionDetailPopup();
    }
  }

  function scrollSelectedInside(containerSelector,rowSelector){
    requestAnimationFrame(()=>{const container=$(containerSelector),row=$(rowSelector);if(!container||!row)return;
      const a=container.getBoundingClientRect(),b=row.getBoundingClientRect();
      if(b.top<a.top)container.scrollTop+=b.top-a.top;else if(b.bottom>a.bottom)container.scrollTop+=b.bottom-a.bottom;
    });
  }

  async function selectVehicleStatus(row, element) {
    closeClusterPanel();
    activeMapPinKey=element?markerPinKey(row):'';
    const vehicle = normalizeVehicle(row.vehicle),focusOwner=++cameraSelection,focusInteraction=mapCamera?.interaction();
    const focusRepresentative=()=>{if(focusOwner===cameraSelection&&focusInteraction===mapCamera?.interaction()&&selectedVehicles().includes(vehicle))focusMapPoint(row,{key:'vehicle:'+vehicle});};
    if (selectedVehicles().length !== 1 || selectedVehicles()[0] !== vehicle) {
      setSelectedVehicles([vehicle]);
      if ([...$('#mobileBaseVehicle').options].some(option => option.value === vehicle)) $('#mobileBaseVehicle').value = vehicle;
      refreshVehicleUi(false); requestMapFit(); await loadBaseMap();
    }
    $('#operationVehicle').value = vehicle;
    await loadOperationStatus(vehicle, true, row);focusRepresentative();
  }



  function renderVehiclePanel(vehicle, status, row, error = "") {
    window.MapStaff?.clear();selectedDriverContact?.clear();
    if($("#detail").contains($("#staffAuxContent")))$("#detailSection").append($("#staffAuxContent"));
    const driver = {}; // Never substitute the current vehicle master for history.
    const lastTime = formatTime(status?.lastCompletedAt);
    const end = formatTime(status?.estimatedEndAt);
    const estimate = end ? `${end}${status.estimateConfidence === "낮음" ? " 전후 · 신뢰도 낮음" : " 예상"}` : "예상시간 산출 중";
    const remainingText = status?.remainingMinutes == null ? "예상시간 산출 중" : status.remainingMinutes < 60 ? `약 ${status.remainingMinutes}분` : `약 ${Math.floor(status.remainingMinutes / 60)}시간 ${status.remainingMinutes % 60}분`;
    const lastStore = status?.lastCompletedStore?.customerName || status?.lastCompletedStore?.customerCode || "";
    const nextStore = status?.nextStop?.customerName || status?.nextStop?.customerCode || "";
    $("#detailSection").classList.add("open");
    $("#detail").className = "detailCard";
    $("#detail").innerHTML = `<div class="detailHead"><button id="detailClose" class="detailClose">×</button><div class="code">${esc(vehicleLabel(vehicle))} · ${esc(status?.driverName || driver.driverName || driver.name || "기사 미확인")}</div><div class="storeName">${esc(status?.status || (error ? "조회 실패" : "데이터없음"))}</div></div><div class="detailBody">
      ${error ? `<div class="notice show">${esc(error)}</div>` : ""}
      <div class="stats"><div class="stat"><strong>${status?.totalStops ?? row.storeCount ?? "-"}</strong><span>총 착지</span></div><div class="stat"><strong>${status?.completedStops ?? "-"}</strong><span>완료</span></div><div class="stat"><strong>${status?.remainingStops ?? "-"}</strong><span>잔여</span></div></div>
      <div class="progressTrack"><span style="width:${Math.max(0, Math.min(100, status?.progressPercent || 0))}%"></span></div>
      <div class="detailLine"><b>진행률</b><span>${status ? `${status.progressPercent}%` : "-"}</span></div><div class="detailLine"><b>최근 완료</b><span>${status?.lastCompletedOrder ? `${status.lastCompletedOrder}착${lastStore ? ` · ${esc(lastStore)}` : ""} / ${lastTime || "-"}` : "-"}</span></div><div class="detailLine"><b>다음 예정</b><span>${status?.nextOrder ? `${status.nextOrder}착${nextStore ? ` · ${esc(nextStore)}` : ""}` : "-"}</span></div><div class="detailLine"><b>처리 속도</b><span>${status?.avgMinutesPerStop ? `평균 약 ${status.avgMinutesPerStop}분/착` : "산출 중"}</span></div><div class="detailLine"><b>예상 종료</b><span>${esc(estimate)}</span></div><div class="detailLine"><b>잔여 시간</b><span>${esc(remainingText)}</span></div><div class="detailLine"><b>연락처</b><span>매장 선택 → 최근 배송기사 (직원 로그인)</span></div><div class="detailLine"><b>운수사</b><span>${esc(status?.carrierName || driver.carrierName || driver.companyName || "-")}</span></div>
      <button id="vehicleTodayRoute" class="primary" style="width:100%;height:35px;margin-top:7px">실제 운행동선 보기</button></div>`;
    $("#detailClose")?.addEventListener("click", closeMapDetail);

    $("#vehicleTodayRoute")?.addEventListener("click", () => { $("#date").value = status?.date || localDate(); $("#vehicle").value = vehicle; loadRoute("pc"); });
  }

  async function renderNearest(point) {
    if (!point.virtual) return;
    const rows = Phase2bUi.nearbyVehicles(point, comparisonStores(), 30);
    $("#nearWrap").innerHTML = rows.length
      ? `<details class="detailMore"><summary>30km 주변 호차 ${rows.length}대 · 참고용</summary>${rows.map((row) => `<div class="judgeCard"><b>${esc(vehicleLabel(row.vehicle))}</b> · ${formatDistance(row.distance)}<br>최근접 배송점 ${esc(row.customerName)}</div>`).join("")}</details>`
      : `<div class="hint">30km 내 확인된 기준호차가 없습니다.</div>`;
  }

  function renderRunList() {
    const selectedVehicle = primarySelectedVehicle();
    if ($("#runListTitle")) $("#runListTitle").textContent = selectedVehicle ? `${selectedVehicle}호 운행 목록` : "운행 목록";
    if ($("#selectedVehicleBadge")) $("#selectedVehicleBadge").textContent = selectedVehicle ? `선택 호차: ${selectedVehicle}호` : "호차 선택";
    if ($("#runListTool")) $("#runListTool").hidden = state.mode!=='DATE_ROUTE';
    const archived = archivedDatedAssignments(dailyMeta);
    const list = isDailyDataReady() ? operationStops : [];
    const {shown} = window.OpsmapDaily?.projection(list,runFilter) || {shown:list};
    const archiveLabel = dailyMeta?.recordKind === 'CUSTOMER_DAILY_ROUTES' ? '저장 배차' : '보존 완료 기록';
    const route=dailyMeta?.roster&&currentRosterRoute();
    const ties=route&&route.saved.chronologies.get(route.key)?.tiedCount;
    const archiveScope=dailyMeta?.vehicles?.length ? ' · 확인 범위 '+dailyMeta.vehicles.length+'대' : '';
    $("#runListCount").textContent = archived ? `${archiveLabel} ${shown.length}곳${archiveScope}` : list.length ? `${shown.length}/${list.length}착` : verifiedEmptyDailyScope() ? '0착' : '배송지 수 미확인';
    if(ties)$("#runListCount").textContent+=" · 동일 시각 "+ties+"착 순서 미확정";
    const emptyText=list.length ? '선택한 상태의 배송지가 없습니다.' :
      dailyMeta?.roster&&!verifiedEmptyDailyScope()?'선택 범위의 착지 수를 확인하지 못했습니다.':
      !isDailyDataReady()?'날짜를 선택해 배송지를 조회해 주세요.':'선택한 조건의 배송지가 없습니다.';
    $("#runList").innerHTML = shown.length ? shown.map(row => {
      const selected = runVisitId(state.selected) === runVisitId(row);
      return `<button class="runStop${selected ? " selected" : ""}" data-run-code="${esc(row.customerCode)}" data-run-vehicle="${esc(row.vehicle)}" data-run-visit="${esc(runVisitId(row))}" aria-pressed="${selected}"><span class="runOrder">${esc(row.order || "-")}</span><span class="runInfo"><span class="runCode">${esc(row.customerCode)}</span><div class="runName">${esc(row.customerName || "점포명 미확인")}</div><span class="runMeta"><span class="statusChip ${row.status === "COMPLETED" ? "done" : ""}">${row.status === "COMPLETED" ? "완료" : row.status === "PENDING" ? "미완료" : "상태 미확인"}</span><span>${esc(formatTime(row.actualCompletedAt,true) || "-")}</span><span class="runDistance">${row.lat == null || row.lng == null ? "좌표 미확인" : ""}</span></span></span></button>`;
    }).join("") : emptyText;
    const byVisit=new Map(shown.map(row=>[runVisitId(row),row]));
    $$('[data-run-code]').forEach(button=>button.onclick=()=>{
      const row=byVisit.get(button.dataset.runVisit);
      if(row){state.fitRequested=false;selectStore(row,null,true);}
    });

    $$('[data-run-filter]').forEach((button) => { button.classList.toggle("active", button.dataset.runFilter === runFilter); button.setAttribute("aria-pressed", String(button.dataset.runFilter === runFilter)); });
    window.dispatchEvent(new Event('map-daily-arrival-updated'));
  }

  function activateSheet(tab = sheetTab) {
    sheetTab = tab;
    if($('#approvedSiteHeader'))return;
    if (tab === "detail") tab = state.mode === "BASE_60D" ? "stores" : "runs";
    sheetTab = tab;
    const panels = { filters: $("#periodFilterPanel"), stores: $("#periodStoreListSection"), runs: $("#runListPanel"), new: $("#newAreaTools"), manual: $('#manualRouteTool') };
    const mobile = innerWidth <= 760;
    const brand = $('#officialBrand');
    if (brand) (mobile ? $('#periodFilterPanel') : $('#mapHeaderBrand')||$('#leftPanel .head')).prepend(brand);
    const shortcuts = $('#approvedShortcuts');
    if (shortcuts) {
      if (mobile) $('#periodFilterPanel').append(shortcuts);
      else if($('#approvedSiteHeader'))$('#approvedSiteHeader').insertBefore(shortcuts,$('#staffLogout'));
      else $('#mapModeBar').insertBefore(shortcuts, $('#periodIdentity'));
    }
    const dates=$('#mapDateBar');
    if(dates)(mobile?$('#mobileDateHome'):$('#leftPanel .head')).append(dates);
    for (const [key, panel] of Object.entries(panels)) {
      if (!panelHomes.has(key)) { const anchor = document.createComment(`panel-${key}`); panel.parentNode.insertBefore(anchor, panel); panelHomes.set(key, anchor); }
      if (mobile && key === tab && key !== "detail") $("#mobileSheetContent").append(panel);
      else { const anchor = panelHomes.get(key); anchor.parentNode.insertBefore(panel, anchor.nextSibling); }
    }
    $$('[data-sheet-tab]').forEach((button) => { button.classList.toggle("active", button.dataset.sheetTab === tab); button.setAttribute("aria-selected", String(button.dataset.sheetTab === tab)); });
    if (mobile) $("#mobileWorkspace").classList.remove("collapsed");
  }

  async function readDiagnostics() {
    if(!window.MapStaffEntry?.session())return null;
    const [status, periodStatus] = await Promise.all([
      fetchJson("/api/map-phase2b/preview/status", { channel: "diagnostics", ttl: 15000, timeout: 10000 }).catch(() => ({})),
      fetchJson("/api/map-phase2b/preview/period-status", { channel: "period-diagnostics", ttl: 15000, timeout: 10000 }).catch(() => ({}))
    ]);
    const snap = status.snapshot || {};
    const rows = [ ["조회 범위", state.mode === "BASE_60D" ? `${state.rangeStart} ~ ${state.rangeEnd}` : state.selectedDate],
      ["선택 호차", primarySelectedVehicle() || "없음"], ["Hub 인증", status.hubAuth || "확인 중"],
      ["Snapshot 상태", snap.phase || "확인 중"], ["Snapshot 목표일", snap.targetLatest || "확인 중"],
      ["Snapshot 최신일", snap.latest || "확인 중"], ["Snapshot stale", snap.stale === true ? "true · 최신 상태 아님" : snap.stale === false ? "false · 최신 상태" : "확인 중"],
      ["Snapshot 이어받기", snap.continuation || "확인 중"],
      ["기간 모델 상태", periodStatus.ready === true || periodStatus.complete === true ? "준비 완료" : periodStatus.phase === "ERROR" ? "조회 오류" : periodStatus.phase ? "준비 중 · " + periodStatus.phase : "확인 중"],
      ["기간 모델 범위", periodStatus.startDate && periodStatus.endDate ? `${periodStatus.startDate} ~ ${periodStatus.endDate}` : "확인 중"],
      ["현재 목록", periodViewState], ["최근 운행 조회", lastRefreshedAt || "확인 중"],
      ["주소 좌표 조회", geocodeDiagnostic], ...[...apiDiagnostics].map(([key, value]) => [key, `${value.ms}ms · ${value.cache} · HTTP ${value.status}`]) ];
    return Object.fromEntries(rows);
  }

  function showNearbyReference(point) {
    closeClusterPanel();
    if(point?.searchTemporary){openTemporaryPin(point);return;}
    const retained = state.currentRows.filter((row) => !row.nearbyVehicle && !row.virtual);
    const routes = state.routeRows.slice();
    const nearby = Phase2bUi.nearbyVehicles(point, comparisonStores(), 30).map((row) => ({ ...row, nearbyVehicle: true }));
    state.fitRequested = false;
    renderStops([...retained, ...nearby, point], { virtual: true, vehicles: selectedVehicles() });
    if (routes.length) drawRoute(routes);
    selectStore(point, null, false);
    $("#nearWrap details")?.setAttribute("open", "");
  }

  function normalizeSearchText(value) { return Phase2bUi.normalizeSearchText(value); }
  function normalizeSearchAddress(value) { return Phase2bUi.normalizeSearchAddress(value); }
  function rankSearchRow(query) { return Phase2bUi.rankSearchRow(query); }

  function searchIndexCurrent(index) {
    return index?.period===periodRows&&index.snapshot===latestSnapshotRows&&
      index.registryVersion===customerRegistry?.currentVersion()&&index.generation===snapshotMeta?.sourceGeneration&&
      index.registration===(stageRegistrationOnly()?generalRegistryRows:null);
  }

  function* buildSearchIndex(identity) {
    const records=new Map(), byAddress=new Map(), normalizedAddresses=new Map();
    const addressKey=value=>{
      if(!value)return '';
      if(!normalizedAddresses.has(value))normalizedAddresses.set(value,normalizeSearchAddress(value));
      return normalizedAddresses.get(value);
    };
    const currentRows=identity.registration?.values()??newAreaRegistryRows();
    const sources=stageAddressBatchEnabled()&&snapshotMeta?.sourceGeneration?[currentRows]:[currentRows,allStores,periodRows];
    let rowsProcessed=0;
    for(const source of sources)for(const value of source){
      if(++rowsProcessed%64===0)yield;
      const code=String(value.customerCode||value.code||value.id||'').trim();
      if(!/^[A-Z]\d{3,}$/.test(code))continue;
      const addresses=storeSearchAddresses(value);
      const primaryAddress=addressKey(addresses[0]);
      let entry=records.get(code);
      if(!entry){
        const row=value.customerCode===code?value:{...value,customerCode:code};
        entry={row,code:code.toLowerCase(),name:normalizeSearchText(row.customerName).replace(/\s/g,''),primaryAddress,addresses:[]};
        records.set(code,entry);
      }else if(entry.primaryAddress&&entry.primaryAddress!==primaryAddress)continue;
      for(const address of addresses){
        const key=addressKey(address);
        if(!key||entry.addresses.includes(key))continue;
        entry.addresses.push(key);
        if(!byAddress.has(key))byAddress.set(key,new Set());
        byAddress.get(key).add(code);
      }
    }
    return {...identity,records,byAddress};
  }

  function searchIndexWork() {
    if(searchIndexCurrent(pendingSearchIndex))return pendingSearchIndex;
    const identity={period:periodRows,snapshot:latestSnapshotRows,registryVersion:customerRegistry?.currentVersion(),
      generation:snapshotMeta?.sourceGeneration,registration:stageRegistrationOnly()?generalRegistryRows:null};
    return pendingSearchIndex={...identity,iterator:buildSearchIndex(identity),scheduled:false};
  }

  function advanceSearchIndex(work,until=Infinity) {
    do{
      const next=work.iterator.next();
      if(next.done){
        searchIndex=next.value;
        pendingSearchIndex=null;
        return;
      }
    }while(performance.now()<until);
  }

  function getSearchIndex() {
    if(!searchIndexCurrent(searchIndex))advanceSearchIndex(searchIndexWork());
    return searchIndex;
  }

  function prepareStageSearchIndex() {
    if(!stageAddressBatchEnabled()||!stageRegistrationOnly()||!window.requestIdleCallback||
       document.body.dataset.mapStaffState!=='authenticated'||searchIndexCurrent(searchIndex))return;
    const work=searchIndexWork();
    if(work.scheduled)return;
    work.scheduled=true;
    const schedule=()=>window.requestIdleCallback(run,{timeout:250});
    const run=deadline=>{
      if(pendingSearchIndex!==work)return;
      if(document.body.dataset.mapStaffState!=='authenticated'||!searchIndexCurrent(work)){
        pendingSearchIndex=null;
        return;
      }
      if(document.hidden||state.mode!=='BASE_60D'){
        work.scheduled=false;
        return;
      }
      if(!mapMoving&&(deadline.didTimeout||deadline.timeRemaining()>1)){
        advanceSearchIndex(work,performance.now()+Math.min(5,Math.max(1,deadline.timeRemaining())));
      }
      if(pendingSearchIndex===work)schedule();
    };
    schedule();
  }

  function currentSearchStore(code,fallback) {
    if(state.mode==='BASE_60D'&&customerRegistry?.isRetired?.(code))return null;
    return generalRegistryRows.get(code)||(state.mode==='BASE_60D'?storesByCode.get(code):null)||fallback||coordinateByCode.get(code);
  }

  function currentStageSearchCustomers(codes){
    return codes.flatMap(code=>{
      const stored=coordinateByCode.get(code),current=currentSearchStore(code);
      const hash=stored?.originalAddressHash||stored?.addressHash;
      const currentHash=current?.currentAddressHash||current?.originalAddressHash||current?.addressHash;
      return current&&!current.addressChanged&&!current.searchAddressConflict&&(!hash||!currentHash||hash===currentHash)?[current]:[];
    });
  }

  function targetedSearchRow(row) {
    const local=currentSearchStore(row.customerCode);
    const prior=local?.currentAddressHash||local?.originalAddressHash||local?.addressHash;
    const changed=Boolean(prior&&row.addressHash&&prior!==row.addressHash);
    if(!changed&&local)return {...local,...row};
    return {...row,staffRegistrationOnly:row.nationalRegistry===true,lat:row.lat??null,lng:row.lng??null,
      ...(changed&&{searchAddressConflict:true})};
  }

  async function lookupTargetedCustomers(groups,signal,channel='unified-targeted') {
    const version=customerRegistry?.currentVersion();
    if(!version||signal?.aborted)throw Error('TARGETED_REGISTRY_UNAVAILABLE');
    const {data}=await fetchJson('/api/map-phase2b/private/customer-search/targeted',{
      method:'POST',channel,signal,timeout:12000,headers:{'Content-Type':'application/json','x-map-known-registry':version},
      body:JSON.stringify({groups})
    });
    if(data?.version!==version||customerRegistry.currentVersion()!==version||
       !Array.isArray(data.groups)||data.groups.length!==groups.length)throw Error('TARGETED_REGISTRY_UNAVAILABLE');
    return data.groups.map(group=>({complete:group.complete===true,rows:group.rows.map(targetedSearchRow)}));
  }

  function clearSearchSelectedOverlay(){
    searchSelectedOverlay?.setMap(null);searchSelectedOverlay=null;
  }

  function rankSearchRows(query) {
    const rank = rankSearchRow(query), matches=[];
    for(const entry of getSearchIndex().records.values()){
      const priority=rank(entry.row,entry);
      if(priority<99)matches.push({row:entry.row,priority});
    }
    return matches.sort((a,b)=>a.priority-b.priority||naturalCompare(a.row.customerName,b.row.customerName)).slice(0,40).map(item=>item.row);
  }

  function rankLocalStoreNames(text,{exactOnly=false,startupNames=null}={}) {
    const rank=rankSearchRow(text), matches=new Map();
    function consider(row,entry){
      const code=row.customerCode;
      if(!/^[A-Z]\d{3,}$/.test(code??'')||matches.has(code)||customerRegistry?.isRetired?.(code))return;
      const priority=rank(row,entry??{addresses:[]});
      if(priority<=(exactOnly?1:4))matches.set(code,{row,priority});
    }
    if(startupNames){
      for(const row of startupNames)consider(row);
    }else if(searchIndexCurrent(searchIndex)){
      for(const entry of searchIndex.records.values())consider(entry.row,entry);
    }else if(stageRegistrationOnly()&&generalRegistryRows.size){
      // A nonmatch in the installed registry must not fall through to the
      // previous name of the same customer while the new index is building.
      for(const row of generalRegistryRows.values())consider(row);
    }else{
      // A name search can use the rows already installed while the address
      // index is still being built in idle slices.
      for(const source of [generalRegistryRows.values(),allStores,latestSnapshotRows])
        for(const row of source)consider(row);
    }
    return [...matches.values()].sort((a,b)=>a.priority-b.priority||
      naturalCompare(a.row.customerName,b.row.customerName)).slice(0,40).map(item=>item.row);
  }

  function afterSearchPaint(work) { requestAnimationFrame(()=>setTimeout(work,0)); }

  let completedCodeQuery=null;
  function bindCodeReentry(input,box,controls,hint) {
    const toggle=controls.querySelector('#autoClearToggle'),undo=controls.querySelector('#autoClearUndo');
    const clear=$('#clearQuery');
    const key='opsmap:code-entry:v2';
    let enabled=true,deleted='',timer,notice,composing=false;
    try{
      const saved=JSON.parse(window.sessionStorage.getItem(key));
      enabled=saved?.enabled!==false;
    }catch{/* Keep this tab usable with storage disabled. */}
    function render(save=false){
      toggle.setAttribute('aria-pressed',String(enabled));
      toggle.textContent=enabled?'자동삭제 ON':'자동삭제 OFF';
      undo.disabled=!deleted||!!input.value;
      if(save)try{window.sessionStorage.setItem(key,JSON.stringify({enabled}));}catch{}
    }
    function dismiss(){
      clearTimeout(notice);
      hint.hidden=true;
      hint.textContent='';
    }
    function notify(message){
      dismiss();hint.textContent=message;hint.hidden=false;
      notice=setTimeout(dismiss,2000);
    }
    function cancel(){
      hoverAttempt++;pendingHover=null;
      if(timer===undefined)return;
      clearTimeout(timer);timer=undefined;
      box.classList.remove('autoCounting');
      dismiss();
    }
    function reset(){
      cancel();dismiss();deleted='';completedCodeQuery=null;undo.disabled=true;
    }
    function eligible(completed){
      const active=document.activeElement;
      if(active!==input&&(active?.isContentEditable||active?.closest('input,textarea,select,[role="textbox"],[role="combobox"]')))return false;
      return enabled&&!composing&&completed&&completed===completedCodeQuery&&completed.id===searchSequence&&
        input.value&&input.value===completed.value&&!searchFlight&&state.mode==='BASE_60D'&&
        !input.disabled&&!input.readOnly&&!document.hidden&&box.matches(':hover')&&input.getClientRects().length&&
        !$('#searchState .spinner')&&(active!==input||input.selectionStart===input.selectionEnd);
    }
    let hoverAttempt=0,pendingHover=null,mouseInside=false;
    function begin(){
      if(timer!==undefined||!mouseInside||!enabled||composing||document.hidden||!completedCodeQuery)return;
      if(searchFlight?.task){
        const flight=searchFlight;
        if(flight===pendingHover)return;
        pendingHover=flight;
        const attempt=++hoverAttempt;
        flight.task.then(()=>{
          if(attempt!==hoverAttempt)return;
          pendingHover=null;
          if(!searchFlight&&box.matches(':hover'))begin();
        },()=>{if(attempt===hoverAttempt)pendingHover=null;});
        return;
      }
      const completed=completedCodeQuery;
      if(!eligible(completed))return;
      dismiss();hint.textContent='0.5초 후 자동삭제';hint.hidden=false;
      box.classList.add('autoCounting');
      timer=setTimeout(()=>{
        if(!eligible(completed)){cancel();return;}
        // A visible window can be hovered while Excel owns keyboard focus.
        if(document.hasFocus()){
          input.focus({preventScroll:true});
          if(document.activeElement!==input){cancel();return;}
        }
        if(!eligible(completed)){cancel();return;}
        cancel();
        // Do not dispatch input. The normal blank-query handler removes the selected pin.
        input.value='';
        if(input.value!=='')return;
        deleted=completed.value;completedCodeQuery=null;
        clear.hidden=true;
        render();notify('자동삭제 완료 · 바로 입력하세요.');
      },500);
    }
    toggle.onclick=()=>{cancel();enabled=!enabled;render(true);};
    undo.onclick=()=>{
      if(!deleted||input.value||composing||searchFlight)return;
      cancel();completedCodeQuery=null;
      input.value=deleted;deleted='';clear.hidden=false;
      render();notify('이전 검색어가 복원되었습니다.');
    };
    // Keep mouse presence separate from the countdown. Enter can complete
    // a search while the cursor has not moved since the original input click.
    function leave(){mouseInside=false;cancel();}
    function hover(event){
      if(event.pointerType!=='mouse'||event.buttons){leave();return;}
      mouseInside=true;
      if(event.type!=='pointerup')begin();
    }
    for(const type of ['pointerenter','pointermove','pointerup'])box.addEventListener(type,hover);
    for(const type of ['pointerleave','pointercancel','pointerdown'])box.addEventListener(type,leave);
    // A foreground application change does not imply pointer exit.
    // An in-page focus transfer, hidden tab, or another editor is distinct.
    input.addEventListener('blur',event=>{if(event.relatedTarget)cancel();});
    input.addEventListener('opsmap-query-complete',begin);
    input.addEventListener('keydown',cancel);
    input.addEventListener('compositionstart',()=>{composing=true;reset();});
    input.addEventListener('compositionend',()=>{composing=false;});
    for(const type of ['beforeinput','input'])input.addEventListener(type,reset);
    input.addEventListener('opsmap-query-start',reset);
    render();
  }

  function startSearchTrace(event, text, {updateQuery=true}={}) {
    completedCodeQuery=null;
    $('#query').dispatchEvent(new Event('opsmap-query-start'));
    const id=++searchSequence, started=performance.now(), stages={input:Math.round(started-(searchInputAt??started))};
    const eventAt=event?.timeStamp;
    const fromEvent=Number.isFinite(eventAt)&&eventAt>0&&eventAt<=started;
    if(fromEvent)stages.dispatchDelay=Math.round(started-eventAt);
    const mark=phase=>{if(phase!=='coordinates'||stages[phase]===undefined)stages[phase]=Math.round(performance.now()-started);};
    let kind;
    const publish=()=>{if(kind&&id===searchSequence)$('#map').dataset.searchMetrics=JSON.stringify({id,kind,...stages});};
    return {mark,record(phase){if(stages[phase]===undefined){
      mark(phase);
      if(phase==='completeResult'&&fromEvent)stages.eventToResult=Math.round(performance.now()-eventAt);
      publish();
    }},count(name,value){stages[name]=value;publish();},finish(result,point){
      kind=result;mark('total');publish();
      if(point&&id===searchSequence){
        if(result==='store'){
          const label=point.customerName||point.customerCode;
          if(updateQuery)$('#query').value=label;
          recentSearches?.record(text,{type:'store',customerCode:point.customerCode,lat:point.lat,lng:point.lng},label);
        }
        if(result==='temporary'){
          const label=temporarySearchLabel(point);
          if(updateQuery)$('#query').value=label;
          recentSearches?.record(text,{
            type:point.administrativeArea?'region':point.searchPlace?'place':'temporary',
            lat:point.lat,lng:point.lng,address:point.address,
            placeName:point.customerName,code:point.regionCode,bounds:point.regionBounds,
            provider:point.coordinateSource==='KAKAO_ADMINISTRATIVE_REFERENCE',
            roadAddress:point.roadAddress,jibunAddress:point.jibunAddress
          },label);
        }
      }
      if(updateQuery&&id===searchSequence&&
          ((result==='store'&&point?.customerCode)||(result==='temporary'&&point?.searchTemporary)||
           (result==='matches'&&/^[A-Z]\d{3,}$/i.test(text)))){
        completedCodeQuery={id,value:$('#query').value};
      }
      const completed=completedCodeQuery;
      requestAnimationFrame(()=>{
        mark('frame');publish();
        if(completed?.id===id&&completed===completedCodeQuery)$('#query').dispatchEvent(new Event('opsmap-query-complete'));
      });
    }};
  }

  function normalizeApiStore(row) {
    const code = String(row.customerCode || row.code || row.id || "").trim();
    const vehicle = normalizeVehicle(row.vehicle || row.confirmedVehicle || row.primaryVehicle90d);
    const local = { ...coordinateByCode.get(code), ...(storeByVehicleAndCode.get(`${vehicle}|${code}`) || storesByCode.get(code) || {}) };
    const fixed=state.mode==='BASE_60D'?fixedVehicleFor(code,local,coordinateByCode.get(code)):null;
    const liveFallback=local.coordinateSource==='KAKAO_ADDRESS_LIVE'&&(numberOrNull(row.lat??row.latitude)===null||numberOrNull(row.lng??row.longitude)===null);
    return {
      ...local,
      ...row,
      customerCode: code || local.customerCode || "",
      customerName: row.customerName || row.name || local.customerName || "",
      address: row.address || row.customerAddress || local.address || "",
      detailAddress: row.detailAddress || row.addressDetail || local.detailAddress || "",
      vehicle: fixed&&periodBasis!=='driver' ? fixed.baseVehicle : vehicle || local.vehicle || "",
      ...fixed,
      lat: numberOrNull(row.lat ?? row.latitude) ?? local.lat ?? null,
      lng: numberOrNull(row.lng ?? row.longitude) ?? local.lng ?? null,
      accessInfo: row.accessInfo || local.accessInfo || "",
      password: row.password || row.doorPassword || local.password || "",
      lastDeliveryDate: row.lastDeliveryDate || row.deliveryDate || local.lastDeliveryDate || "",
      ...(liveFallback?{coordinateSource:'KAKAO_ADDRESS_LIVE',coordinateAccuracy:'BUILDING'}:{})
    };
  }

  function closeUnifiedSearchResults() {
    const results=$('#results');results.replaceChildren();results.hidden=true;
    $('#query').setAttribute('aria-expanded','false');
  }

  function invalidateUnifiedSearch() {
    ++state.searchRequestId;
    unifiedSearchController?.abort('superseded');unifiedSearchController=null;
    searchFlight=null;
    for(const [channel,pending] of requestControllers){
      if(channel.startsWith('unified-') || ['period-search','exact-code-search','hub-search'].includes(channel))pending.controller.abort('superseded');
    }
    return state.searchRequestId;
  }

  function clearUnifiedSearch() {
    if(unifiedResetting)return;
    unifiedResetting=true;
    try{
      invalidateUnifiedSearch();
      clearSelection({preserveSearch:true});
      clearTemporaryPins();closeUnifiedSearchResults();
      $('#query').value='';$('#query').dispatchEvent(new Event('input',{bubbles:true}));
      setSearchState('');
    }finally{unifiedResetting=false;}
  }

  function selectUnifiedSearchStore(value,{owner=state.searchRequestId,trace}={}) {
    if(owner!==state.searchRequestId || !/^[A-Z]\d{3,}$/.test(String(value?.customerCode||'')) ||
      customerRegistry?.isRetired?.(value.customerCode))return false;
    const row=normalizeApiStore(value);
    window.MapManualPins?.apply(row);
    if(value.addressChanged===true || value.resolutionStatus==='ADDRESS_CHANGED_REVIEW_REQUIRED' || value.coordinateStatus==='CONFLICT'){
      row.searchAddressConflict=true;
    }
    applyUnifiedSearchCoordinateGuard(row);
    if(!Number.isFinite(row.lat)||!Number.isFinite(row.lng)||row.lat<33||row.lat>39.5||row.lng<124||row.lng>132){row.lat=null;row.lng=null;}
    invalidateUnifiedSearch();closeUnifiedSearchResults();
    const selectedOwner=state.searchRequestId;
    if (usesRecentOperations()) recentOperationsSearchCode = row.customerCode;
    unifiedSelectionActive=true;
    try{selectStore(row,null,true,false,trace);}finally{unifiedSelectionActive=false;}
    if(row.initialSearchRow&&row.lat===null){
      $('#mapStatusSub').textContent='매장 상세 확인 · 지도 자료를 불러오고 있습니다.';
      setSearchState('매장 선택 · 지도 자료 준비 중');
    }else setSearchState(row.lat===null?'매장 선택 · 좌표 미확인 · 위치 확인 필요':'매장 선택');
    trace?.finish('store',row);
    if(row.staffRegistrationOnly||row.initialSearchRow)return true;
    // Fixed-dispatch lookup is optional enrichment, never a barrier to selection.
    const base=baseVehicles.get(row.customerCode);
    if(baseVehicleStatus==='READY'&&baseVehicleMeta?.version&&baseVehicleMeta.stale===false
      &&base?.baseVehicleState==='VERIFIED_MASTER'&&base.baseVehicleStale===false
      &&base.baseVehicleVersion===baseVehicleMeta.version&&base.baseVehicleCheckedAt===baseVehicleMeta.checkedAt)return true;
    afterSearchPaint(()=>{if(selectedOwner!==state.searchRequestId)return;void loadBaseVehicles([row.customerCode]).then(()=>{
      if(selectedOwner===state.searchRequestId && state.selected?.customerCode===row.customerCode)refreshSelectedDriverContact();
    });});
    return true;
  }

  function applyUnifiedSearchCoordinateGuard(row) {
    // A confirmed pin projection may have loaded before Customer changed.
    // Never let its later apply() override a verified search address conflict.
    const verifiedManual=row.coordinateSource==='MANUAL_PIN'&&row.resolutionStatus==='MANUAL_CONFIRMED'&&row.currentAddressHash&&row.manualPinAddressHash===row.currentAddressHash;
    if(!verifiedManual&&(row.searchAddressConflict===true || row.addressChanged===true)){
      row.lat=null;row.lng=null;row.coordinateStatus='CONFLICT';row.resolutionStatus='ADDRESS_CHANGED_REVIEW_REQUIRED';
    }
    return row;
  }

  function renderResults(rows,{owner=state.searchRequestId,trace,alwaysList=false}={}) {
    if(owner!==state.searchRequestId)return;
    closeUnifiedSearchResults();
    if(rows.length===1&&!alwaysList){selectUnifiedSearchStore(rows[0],{owner,trace});return;}
    if(!rows.length)return;
    const results=$('#results');results.hidden=false;$('#query').setAttribute('aria-expanded','true');
    results.innerHTML=rows.map((row,index)=>`<button type="button" class="resultItem" data-result="${index}" data-search-code="${esc(row.customerCode)}" aria-pressed="false"><div class="resultName">${esc(row.customerCode)} · ${esc(row.customerName||'-')}</div></button>`).join('');
    $$('[data-result]').forEach(button=>button.onclick=()=>{
      trace?.mark('candidateSelected');
      const row=rows[Number(button.dataset.result)];
      const registered=primaryStartup&&stageRegistrationOnly()&&(row.customerRegistryVersion||row.initialSearchRow);
      const current=registered?generalRegistryRows.get(row.customerCode):row.initialSearchRow?currentSearchStore(row.customerCode):null;
      if(registered&&!current)return closeUnifiedSearchResults();
      selectUnifiedSearchStore(current||row,{owner,trace});
    });
    trace?.finish('matches');
  }

  function unifiedAddressQuery(text) {
    return /(?:대로|로|길|동\d+가|동|리|읍|면|가|번지)\s*(?:(?:산|지하)\s*)?\d/.test(Phase2bUi.addressLookupText(text));
  }

  function stageAddressHashMatches(rows, hash) {
    if(!/^[a-f0-9]{64}$/.test(hash||''))return [];
    if(stageAddressHashIndex?.rows!==rows){
      const byHash=new Map();
      for(const row of rows){
        const key=row.originalAddressHash||row.addressHash;
        if(!/^[a-f0-9]{64}$/.test(key||''))continue;
        const matches=byHash.get(key)||[];
        matches.push(row);byHash.set(key,matches);
      }
      stageAddressHashIndex={rows,byHash};
    }
    const matches=stageAddressHashIndex.byHash.get(hash)||[];
    const current=matches.map(row=>currentSearchStore(row.customerCode,row)).filter(Boolean);
    // A newer address or a withheld point must go through the protected resolver.
    if(current.some(row=>row.addressChanged||row.searchAddressConflict||
      row.currentAddressHash&&row.currentAddressHash!==hash||
      ['CONFLICT','UNVERIFIED','MISSING'].includes(row.coordinateStatus)||
      row.resolutionStatus==='ADDRESS_CHANGED_REVIEW_REQUIRED'||
      !Number.isFinite(row.lat)||!Number.isFinite(row.lng)))return [];
    return current;
  }

  function partialSearchAddress(query) {
    if (completeAddressRegion(query)) return null;
    const parsed = Phase2bUi.parseAddress(query);
    if (!parsed.base || (parsed.prefix && !parsed.prefix.split(' ').every(part => /[시군구읍면]$/.test(part)))) return null;
    return normalizeSearchAddress(parsed.name + ' ' + parsed.number);
  }

  function findColdRegistrationAddressRows(keys, rows, partialQuery, partialKey) {
    const matches = new Map(keys.filter(Boolean).map(key => [key, []]));
    const partialMatches = new Set();
    // All digits in the final key occur in order in the NFKC source, even if
    // normalizing an address removes spaces or annotations between them.
    const digits = [...matches.keys()].map(key => key.replace(/[^0-9]/g, '').slice(-4));
    for (const row of rows.values()) {
      if (!/^[A-Z]\d{3,}$/.test(row.customerCode)) continue;
      const addresses = storeSearchAddresses(row);
      for (let index = 0; index < addresses.length; index++) {
        const address = addresses[index];
        if (!address || addresses.indexOf(address) !== index) continue;
        const source = String(address).normalize('NFKC');
        if (!digits.some(sequence => {
          let position = -1;
          for (const digit of sequence) {
            position = source.indexOf(digit, position + 1);
            if (position < 0) return false;
          }
          return true;
        })) continue;
        const key = normalizeSearchAddress(source);
        matches.get(key)?.push(row);
        if (partialKey && key.endsWith(partialKey) && Phase2bUi.addressMatches(partialQuery, source)) partialMatches.add(row);
      }
    }
    const exact = [...new Set(keys.flatMap(key => matches.get(key) || []))];
    return exact.length ? exact : [...partialMatches];
  }

  async function findStoredSearchRows(query,{signal,address=unifiedAddressQuery(query)||/^\d{19}$/.test(query)}={}) {
    if(signal?.aborted)return [];
    const code=/^[A-Z]\d{3,}$/i.test(query)?query.toUpperCase():null;
    if(code)return [currentSearchStore(code)].filter(Boolean);
    if(!address)return signal?.aborted?[]:rankSearchRows(query);
    const rows=latestSnapshotRows, registryVersion=customerRegistry?.currentVersion();
    const indexed = searchIndexCurrent(searchIndex);
    if(indexed||!stageAddressBatchEnabled()||registryVersion){
      const keys=[query,...NewAreaRequests.addressQueries(query,Phase2bUi.addressVariants)].map(normalizeSearchAddress);
      const partialKey=partialSearchAddress(query);
      let matches;
      if(!indexed&&stageAddressBatchEnabled()&&stageRegistrationOnly()&&registryVersion){
        matches=findColdRegistrationAddressRows(keys,generalRegistryRows,query,partialKey);
      }else{
        const {byAddress,records}=getSearchIndex();
        matches=[...new Set(keys.flatMap(key=>[...(byAddress.get(key)||[])]))].map(code=>records.get(code)?.row).filter(Boolean);
        if(!matches.length&&partialKey){
          for(const {row,addresses} of records.values()){
            if(addresses.some(key=>key.endsWith(partialKey))&&
              storeSearchAddresses(row).some(value=>value&&Phase2bUi.addressMatches(query,value))) matches.push(row);
          }
        }
      }
      if(matches.length)return matches;
    }
    if(window.MapCustomerRegistry?.addressHash){
      const hashes=await Promise.all([...new Set([query,...NewAreaRequests.addressQueries(query,Phase2bUi.addressVariants)])]
        .map(value=>window.MapCustomerRegistry.addressHash(value).catch(()=>null)));
      if(!signal?.aborted&&rows===latestSnapshotRows&&registryVersion===customerRegistry?.currentVersion()){
        const matches=new Map(hashes.flatMap(hash=>stageAddressHashMatches(rows,hash)).map(row=>[row.customerCode,row]));
        return [...matches.values()];
      }
    }
    return [];
  }

  function completeAddressRegion(address) {
    return /^(?:서울|부산|대구|인천|광주|대전|울산|세종|경기|강원|충북|충남|전북|전남|경북|경남|충청북|충청남|전라북|전라남|경상북|경상남|제주|전남광주통합특별시)(?:특별자치도|특별자치시|특별시|광역시|시|도)?\s/.test(address);
  }

  async function search(event) {
    leaveAdjacent();
    const text=$('#query').value.normalize('NFKC').trim();
    if(!text){clearUnifiedSearch();return;}
    if(state.mode!=='BASE_60D')return;
    const key=text.replace(/\s+/g,' ');
    if(searchFlight?.key===key)return searchFlight.task;
    const trace=startSearchTrace(event,text);
    if(temporaryPins.size&&reuseVisibleAddressSearch(text,trace))return;
    const task=searchPeriod(text,trace).finally(()=>{if(searchFlight?.task===task)searchFlight=null;});
    searchFlight={key,task};
    return task;
  }

  async function restoreRecentSearch(text, selection, label) {
    if(state.mode!=='BASE_60D')return;
    const trace=startSearchTrace(undefined,text,{updateQuery:false});
    if(!selection){
      const query=label.normalize('NFKC').trim();
      if(temporaryPins.size&&reuseVisibleAddressSearch(query,trace))return;
      return searchPeriod(query,trace);
    }
    const owner=invalidateUnifiedSearch();
    clearTemporaryPins();
    closeUnifiedSearchResults();
    clearSelection({preserveSearch:true,fast:true});
    if(!state.map)await initMap();
    if(owner!==state.searchRequestId||state.mode!=='BASE_60D')return;
    if(selection.type==='store'){
      const row=currentSearchStore(selection.customerCode);
      if(row&&selectUnifiedSearchStore(row,{owner,trace}))return;
      return searchPeriod(selection.customerCode,trace);
    }
    const region=selection.type==='region';
    return finishAddress({...selection,
      ...(region?{administrativeArea:selection.address}:{coordinateSource:'SEARCH_HISTORY_TEMPORARY',searchPlace:selection.type==='place'})
    },{owner,trace,restoreTemporary:!region});
  }

  function clearTemporaryContext() {
    temporaryAreaPanel=null;
    clearTemporaryRadius();
    clearTemporaryDistance();
    state.virtual=null;
  }

  function clearTemporaryRadius() {
    searchTemporaryRadius?.setMap(null);
    searchTemporaryRadius=null;
  }

  function endAreaViewport() {
    if(!searchNeighborhood)return;
    clearTemporaryRadius();
    searchNeighborhood=null;
    delete $('#map').dataset.areaViewport;
    $('#periodCenter').value=$('#mobileCenter').value=state.centerFilter||'all';
    syncRecentOperationsUi();
    window.dispatchEvent(new Event('map-area-scope-changed'));
    if(dateReady&&state.map&&state.mode==='BASE_60D'){
      if(usesNightDispatchOperating())void loadBaseMap({viewportOnly:true});
      else renderStops(state.currentRows,{viewportOnly:true});
    }
  }

  function clearTemporaryPins() {
    cancelAddressLookup();
    endAreaViewport();
    for(const entry of temporaryPins.values())disposeTemporaryPin(entry);
    if(temporaryDetailPoint)clearSelection({preserveSearch:true,fast:true});
    clearTemporaryContext();
  }

  function disposeTemporaryPin({point,overlay,marker,remove,boundaryRequest,boundaries}) {
    boundaryRequest?.abort();
    for(const boundary of boundaries||[])boundary.setMap(null);
    temporaryPins.delete(point.temporaryKey);
    NewAreaRequests.forgetTemporary(point.address,point);
    marker.onclick=null;
    remove.onclick=null;
    remove.remove();
    mapMarkerRows.delete(marker);
    overlay.setMap(null);
  }

  function removeTemporaryPin(point) {
    const entry=temporaryPins.get(point.temporaryKey);
    if(entry?.point!==point)return;
    disposeTemporaryPin(entry);
    if(temporaryDetailPoint===point)clearSelection({preserveSearch:true,fast:true});
    if(searchNeighborhood?.point===point)endAreaViewport();
    if(state.virtual===point){clearTemporaryContext();setSearchState('');}
  }

  function showAddressCandidates(candidates,choose,results=$('#results'),{mapPreview=true}={}) {
    results.hidden=false;
    if(results.id==='results')$('#query').setAttribute('aria-expanded','true');
    results.innerHTML=candidates.map((candidate,index)=>`<button type="button" class="resultItem" data-address-candidate="${index}"><div class="resultName">${esc(candidate.customerCode?[candidate.customerCode,candidate.customerName].filter(Boolean).join(' · '):candidate.placeName||candidate.address)}</div>${(candidate.placeName||candidate.customerCode)&&candidate.address?`<div class="resultMeta">${esc(candidate.address)}</div>`:''}</button>`).join('');
    results.querySelectorAll('[data-address-candidate]').forEach(button=>button.onclick=()=>choose(candidates[Number(button.dataset.addressCandidate)]));
    for(const overlay of addressCandidateOverlays)overlay.setMap(null);
    addressCandidateOverlays=[];
    if(!mapPreview||!state.map||!window.kakao?.maps?.CustomOverlay||!window.kakao.maps.LatLngBounds)return;
    const bounds=new kakao.maps.LatLngBounds();
    for(const [i,candidate] of candidates.entries()){
      if(!newAreaCoordinate(candidate))continue;
      const position=new kakao.maps.LatLng(candidate.lat,candidate.lng), pin=document.createElement('button');
      pin.type='button';pin.className='vehicleChip';pin.textContent=String(i+1);
      pin.setAttribute('aria-label',`지도에서 위치 후보 ${i+1} 선택`);
      pin.onclick=()=>choose(candidate);
      const overlay=new kakao.maps.CustomOverlay({position,content:pin,clickable:true,yAnchor:1,zIndex:65});
      overlay.setMap(state.map);addressCandidateOverlays.push(overlay);bounds.extend(position);
    }
    if(addressCandidateOverlays.length>1)state.map.setBounds(bounds,90,65,140,65);
  }

  function waitForSearchMapPoint(text,{owner=state.searchRequestId,reason='외부 주소검색 미승인',customerMatchState='UNCONFIRMED',trace}={}) {
    if(owner!==state.searchRequestId||state.mode!=='BASE_60D')return;
    const results=$('#results');results.hidden=false;
    const guide=document.createElement('div');guide.className='resultMeta';guide.dataset.searchAddressGuide='true';
    guide.textContent=unifiedAddressQuery(text)?NewAreaRequests.addressFailureHint(text,Phase2bUi.addressVariants):'지도에서 임시 위치를 지정할 수 있습니다.';
    results.replaceChildren(guide);
    $('#query').setAttribute('aria-expanded','true');
    if(!state.map){setSearchState('지도 연결 후 임시 위치를 지정해 주세요.');return;}
    const requestId=state.addressRequestId;
    $('#map').setAttribute('data-search-position-pending','true');
    setSearchState(reason+' · 지도에서 임시 위치를 선택하세요.');
    searchTemporaryClick=event=>{
      if(owner!==state.searchRequestId||requestId!==state.addressRequestId)return;
      const lat=numberOrNull(event?.latLng?.getLat?.()),lng=numberOrNull(event?.latLng?.getLng?.());
      if(lat===null||lng===null||lat<33||lat>39.5||lng<124||lng>132){setSearchState('대한민국 지도 안에서 위치를 선택해 주세요.');return;}
      searchTemporaryClick=null;$('#map').removeAttribute('data-search-position-pending');
      finishAddress({lat,lng,address:text,coordinateSource:'MAP_CLICK_TEMPORARY'},{owner,customerMatchState,trace});
    };
  }

  async function searchExternalAddress(text,{owner=state.searchRequestId,signal,lookupAllowed=true,lookupError,stageAddressStatus='',customerMatchState='UNCONFIRMED',trace,externalEvidence,registeredMatch,registeredMatches=[],findLocalCandidates}={}) {
    if(state.mode!=='BASE_60D'||owner!==state.searchRequestId||signal?.aborted)return;
    cancelAddressLookup();
    if (text.length<2||text.length>200||/^[A-Z]\d+$/i.test(text)) {setSearchState('주소 또는 상호를 정확히 입력하세요.');return;}
    const requestId=state.addressRequestId;
    const active=()=>owner===state.searchRequestId&&requestId===state.addressRequestId&&!signal?.aborted&&state.mode==='BASE_60D';
    const mapReady=state.map?null:initMap();
    if(!externalEvidence){
      if(!window.KAKAO_MAP_CONFIG)await mapReady;
      if(!window.KAKAO_MAP_CONFIG?.allowIndependentAddressLookup&&!window.KAKAO_MAP_CONFIG?.allowExternalAddressLookup)await window.KakaoMapsAdapter?.refreshAddressLookup?.();
    }
    if(!active())return;
    const config=window.KAKAO_MAP_CONFIG;
    const pnu=/^\d{19}$/.test(text);
    const addressQueries=!pnu&&unifiedAddressQuery(text)?NewAreaRequests.addressQueries(text,Phase2bUi.addressVariants):[];
    const partialAddress=Boolean(findLocalCandidates&&addressQueries.length);
    const place=!pnu&&!addressQueries.length;
    const officialAllowed=!stageAddressStatus&&!place&&!pnu&&!partialAddress&&config?.allowIndependentAddressLookup===true;
    const keywordAllowed=lookupAllowed&&!pnu&&config?.allowExternalAddressLookup===true&&config.allowExternalPlaceLookup===true;
    const externalAllowed=lookupAllowed&&!pnu&&config?.allowExternalAddressLookup===true&&(!place||keywordAllowed);
    const findPlaceAfterAddressMiss=keywordAllowed&&externalEvidence?.resolution?.kind==='ZERO_RESULT'&&externalEvidence.documents?.length===0;
    const unresolvedReason=stageAddressStatus==='OFFICIAL_COORDINATE_UNVERIFIED'?'공식 주소 확인 · 좌표 미확인':
      stageAddressStatus==='OFFICIAL_ADDRESS_UNAVAILABLE'?'공식 주소 조회 실패':pnu?'공식 필지 위치 미확인':'';
    const choose=candidate=>{
      if(!active())return;
      if(findLocalCandidates)trace?.mark('candidateSelected');
      closeUnifiedSearchResults();
      if(candidate.customerCode){
        const row=normalizeApiStore({...candidate,customerName:candidate.customerName||candidate.placeName||candidate.customerCode});
        if(typeof selectUnifiedSearchStore==='function')return selectUnifiedSearchStore(row,{owner,trace});
        return selectStore(row,null,true);
      }
      const matchState=candidate.coordinateSource==='KAKAO_PLACE_TEMPORARY'?'UNCONFIRMED':customerMatchState;
      return finishAddress(candidate,{owner,customerMatchState:matchState,trace,registeredMatch});
    };
    const showRegisteredMatches=()=>{
      if(!registeredMatches.length)return false;
      showAddressCandidates(registeredMatches,choose,$('#results'),{mapPreview:false});
      return true;
    };
    const localCandidates=findLocalCandidates?.().catch(()=>[]).then(rows=>{
      if(!active())return;
      registeredMatches=rows;
      if(showRegisteredMatches()){
        setSearchState('등록 매장을 선택할 수 있습니다 · 위치 후보 확인 중');
        trace?.record('firstCandidates');
        trace?.finish('matches');
      }
    });
    if(!externalEvidence&&!officialAllowed&&!externalAllowed){
      await localCandidates;
      if(mapReady)await mapReady;
      if(!active())return;
      if(showRegisteredMatches()){setSearchState('검색 결과를 선택해 주세요.');trace?.finish('matches');return;}
      const reason=unresolvedReason||(lookupError?.status===401||lookupError?.status===403?NewAreaRequests.message(lookupError):
        lookupError?'저장 주소 조회 실패':config?.addressLookupReason?NewAreaRequests.message({code:config.addressLookupReason}):place?'외부 상호 검색 미승인':'외부 주소검색 미승인');
      waitForSearchMapPoint(text,{owner,customerMatchState,reason,trace});
      trace?.finish('unresolved');
      return;
    }
    let point,error;
    if(externalEvidence)trace?.count('combinedRequest',true);
    if(externalEvidence&&!findPlaceAfterAddressMiss){
      const {documents,resolution}=externalEvidence;
      point=interactiveProviderPoint({rows:documents,resolution},true);
    }else{
      showRegisteredMatches();
      setSearchState(place||findPlaceAfterAddressMiss?'장소 위치 확인 중':'주소 확인 중',true);
      const controller=new AbortController();addressController=controller;
      const abort=()=>controller.abort();signal?.addEventListener('abort',abort,{once:true});
      if(window.KakaoMapsAdapter?.geocoder)window.kakaoGeocoder ||= window.KakaoMapsAdapter.geocoder();
      trace?.mark('externalStart');
      try {point=await lookupInteractiveLocation(text,controller.signal,{allowExternal:externalAllowed,allowOfficial:officialAllowed,
        addressQueries,addressChecked:findPlaceAfterAddressMiss,partialAddress,timeout:10000,trace});}
      catch(failure){error=failure;}
      finally{trace?.mark('externalEnd');signal?.removeEventListener('abort',abort);if(addressController===controller)addressController=null;}
    }
    await localCandidates;
    if(point&&!point.candidates&&!point.verifiedAddressOnly)trace?.mark('coordinates');
    if(mapReady)await mapReady;
    if(!active())return;
    if(error){
      if(![401,403].includes(error.status)&&showRegisteredMatches()){
        setSearchState('장소 검색을 마치지 못했습니다 · 등록 매장을 선택할 수 있습니다.');trace?.finish('matches');return;
      }
      if(registeredMatches.length)closeUnifiedSearchResults();
      if(!isSilentRequestError(error)){waitForSearchMapPoint(text,{owner,customerMatchState,reason:NewAreaRequests.message(error),trace});trace?.finish('error');}
      return;
    }
    if(!point||point.verifiedAddressOnly){
      if(showRegisteredMatches()){setSearchState('검색 결과를 선택해 주세요.');trace?.finish('matches');return;}
      waitForSearchMapPoint(point?.officialRoad||text,{owner,customerMatchState,trace,
        reason:point?.verifiedAddressOnly?'공식 주소 확인 · 좌표 미확인':unresolvedReason||(!lookupAllowed?'기존 매장 조회 미확인':config?.allowExternalAddressLookup!==true&&config?.addressLookupReason
          ?NewAreaRequests.message({code:config.addressLookupReason}):place?'일치하는 상호 없음':'현재 연결된 자료에서 주소 위치를 찾지 못했습니다.')});trace?.finish('unresolved');return;
    }
    if(point.candidates||partialAddress||findLocalCandidates&&registeredMatches.length){
      const places=point.candidates||[point];
      showAddressCandidates([...registeredMatches,...places],choose,$('#results'),{mapPreview:!findLocalCandidates});
      setSearchState(point.truncated?'표시된 후보를 선택하거나 검색어를 구체화해 주세요.':'주소·장소 후보를 선택해 주세요.');
      trace?.finish('matches');
      return;
    }
    return choose({...point,address:point.address||text});
  }

  async function searchPeriod(text,trace) {
    if(state.mode!=='BASE_60D')return;
    const owner=invalidateUnifiedSearch();
    clearTemporaryPins();closeUnifiedSearchResults();setSearchState('검색 중',true);
    const controller=unifiedSearchController=new AbortController(),signal=controller.signal;
    const ownsSearch=()=>owner===state.searchRequestId&&state.mode==='BASE_60D';
    let timer;
    try{
      await Promise.race([executePeriodSearch(text,trace,owner,controller),new Promise((_,reject)=>{
        timer=setTimeout(()=>{
          controller.abort('timeout');
          reject(Object.assign(Error('REQUEST_TIMEOUT'),{code:'REQUEST_TIMEOUT'}));
        },22000);
      })]);
    }catch(error){
      if(ownsSearch()){
        setSearchState(error?.code==='REQUEST_TIMEOUT'?'검색 연결이 지연되었습니다 · 다시 검색해 주세요.':
          [401,403,429].includes(error?.status)?NewAreaRequests.message(error):searchFailureMessage([error||{}]));
        trace?.finish('error');
      }
    }finally{
      clearTimeout(timer);
      if(ownsSearch()&&$('#searchState .spinner')){
        setSearchState('검색을 마치지 못했습니다 · 다시 검색해 주세요.');
        trace?.finish('error');
      }
    }
  }

  async function executePeriodSearch(text,trace,owner,controller) {
    const {signal}=controller;
    const code=/^[A-Z]\d{3,}$/i.test(text)?text.toUpperCase():null;
    const address=unifiedAddressQuery(text)||/^\d{19}$/.test(text);
    const active=()=>!signal.aborted&&owner===state.searchRequestId&&state.mode==='BASE_60D';
    // 일자별 운행에서 돌아오면 검색 색인은 남아도 선택용 행은 아직 운행 자료다.
    // 최초 진입의 빠른 검색은 유지하고, 복귀 중에만 기존 검증 요청을 기다린다.
    if(primaryStartup&&typeof primaryMapFlight!=='undefined'&&primaryStartupVersion&&!dateReady){
      const returning=primaryMapFlight;
      const result=returning&&await returning.promise;
      if(!active())return;
      if(!result?.ok||!dateReady||returning.owner!==initialRequestId){
        setSearchState('매장정보 확인 후 다시 검색해 주세요.');
        trace?.finish('error');
        return;
      }
    }
    const barePlace=!/\s/.test(text)&&/(?:대로|로|길|빌딩|타워|아파트|오피스텔|플라자|상가|시장|역|정류장|공원|체육관|경기장|구청|시청)$/.test(text);
    const possibleRegion=!code&&!address&&window.OpsmapAdministrativeRegions?.possible(text);
    // '동1호점', '로2점' and names ending in 리 + a number also trip
    // the loose address detector. Consult registered names before a geocoder.
    const storeNameSearch=primaryStartup&&!/^\d{19}$/.test(text)&&normalizeSearchText(text).length>=2;
    const addressName=storeNameSearch&&address?normalizeSearchText(text).replace(/\s/g,''):'';
    let overlappingNames=[];
    let regionPriority=possibleRegion&&!/\s/.test(text)&&(/(?:광역시|특별시|자치시|자치도|[동읍면군구시도리])$/.test(text)||text.length<4);
    const showLocalNames=(startupNames=null)=>{
      if(!storeNameSearch)return false;
      let rows=code
        ?[currentSearchStore(code)??startupNames?.find(row=>row.customerCode===code)].filter(row=>row&&!customerRegistry?.isRetired?.(row.customerCode))
        :rankLocalStoreNames(text,{startupNames,exactOnly:barePlace||regionPriority});
      if(addressName&&rows.length){
        // Don't take an ordinary road/lot number away from address search
        // just because its digits also occur somewhere in a store name.
        const parsed=Phase2bUi.parseAddress(text);
        const strict=parsed.base&&(!parsed.prefix||completeAddressRegion(parsed.base)||
          parsed.prefix.split(' ').every(part=>/[시군구읍면]$/.test(part)));
        rows=rows.filter(row=>{
          const name=normalizeSearchText(row.customerName).replace(/\s/g,'');
          if(name===addressName)return true;
          if(addressName.length<3||!name.includes(addressName))return false;
          if(!strict)return true;
          overlappingNames.push(row);
          return false;
        });
      }
      if(!rows.length)return false;
      trace.mark('matching');
      trace.count('localStoreNames',rows.length);
      setSearchState(rows.length===1?"검색 결과 1건 · 매장을 선택해 주세요.":rows.length+"개 매장 · 선택해 주세요.");
      renderResults(rows,{owner,trace,alwaysList:true});
      return true;
    };
    if(showLocalNames())return;
    const waitingForStartup=storeNameSearch&&!barePlace&&!startupStoreRowsReady()&&!dateReady&&
      (!address||!Phase2bUi.parseAddress(text).base);
    if(possibleRegion){
      trace.mark('regionIndexStart');
      const regions=await window.OpsmapAdministrativeRegions.match(text).catch(()=>null);
      trace.mark('regionIndexEnd');
      if(!active())return;
      if(regions?.length){
        const choose=async region=>{
          if(!active())return;
          if(regions.length>1)trace.mark('candidateSelected');
          closeUnifiedSearchResults();
          const mapReady=state.map?Promise.resolve():initMap();
          trace.mark('regionMapStart');
          let point=region;
          if(!Number.isFinite(region.lat)){
            setSearchState('행정구역 위치 확인 중',true);
            await mapReady;
            await window.KakaoMapsAdapter?.refreshAddressLookup?.();
            trace.mark('externalStart');
            try{
              const result=window.KAKAO_MAP_CONFIG?.allowExternalAddressLookup&&await NewAreaRequests.lookup(
                window.kakaoGeocoder,region.label,{signal,mode:'region',timeout:7000});
              const item=result?.resolution?.kind==='ADMINISTRATIVE_REGION'&&result.rows[0];
              if(item)point={...region,lat:Number(item.y),lng:Number(item.x),provider:true};
            }catch(error){if(!active())return;}
            trace.mark('externalEnd');
          }
          await mapReady;
          trace.mark('regionMapReady');
          if(!active())return;
          if(!Number.isFinite(point.lat)){setSearchState('이 행정구역의 대표 좌표를 확인하지 못했습니다. 도로명주소로 검색해 주세요.');trace.finish('unresolved');return;}
          return finishAddress({...point,administrativeArea:region.label,placeName:region.label,address:region.label},{owner,trace});
        };
        if(regions.length===1)return choose(regions[0]);
        showAddressCandidates(regions.map(region=>({...region,placeName:region.name,address:region.label})),choose,$('#results'),{mapPreview:false});
        setSearchState('같은 이름의 행정구역이 있습니다 · 지역을 선택해 주세요.');trace.finish('matches');return;
      }
      // 지명 우선 검색이 실제로 끝난 뒤에만 짧은 상호와 행정구역 접미어 상호를 다시 검토한다.
      if(regions?.length===0&&regionPriority&&!barePlace&&storeNameSearch){
        regionPriority=false;
        if(showLocalNames())return;
      }
    }
    const keywordCandidatesAllowed=()=>!code&&!address&&window.KAKAO_MAP_CONFIG?.allowExternalAddressLookup===true&&
      window.KAKAO_MAP_CONFIG.allowExternalPlaceLookup===true;
    const lookupText=address?(NewAreaRequests.addressQuery(text,Phase2bUi.addressVariants)||Phase2bUi.addressLookupText(text)):text;
    const stageLookup=address&&stageAddressBatchEnabled();
    const showMatches=rows=>{
      if(!rows.length)return false;
      setSearchState(rows.length===1?'검색 결과 1건':`${rows.length}개 매장 · 선택해 주세요.`);
      renderResults(rows,{owner,trace});
      return true;
    };
    const nameQuery=normalizeSearchText(text).replace(/\s/g,'');
    const normalizeName=row=>normalizeSearchText(row.customerName).replace(/\s/g,'');
    const isExactName=row=>normalizeName(row)===nameQuery;
    const broadLocation=address
      ?!/^\d{19}$/.test(text)&&!completeAddressRegion(lookupText)
      :/^(?:.*\s)?[가-힣0-9]+(?:대로|로|길)$/.test(text)||
       /(?:빌딩|타워|아파트|오피스텔|플라자|상가|시장|역|정류장|공원|체육관|경기장|구청|시청)$/.test(text);
    if(waitingForStartup&&(!broadLocation||address)){
      setSearchState('매장 목록 준비 중',true);
      trace.mark('startupStoreWaitStart');
      const full=waitForStartupStoreRows(signal);
      const early=loadInitialNameIndex();
      const names=await Promise.race([full,early]);
      if(!active())return;
      if(names?.length&&!startupStoreRowsReady()&&showLocalNames(names)){
        trace.count('initialNameIndex',true);
        return;
      }
      await full;
      trace.mark('startupStoreWaitEnd');
      if(!active())return;
      if(showLocalNames())return;
      if(!startupStoreRowsReady()){
        setSearchState('매장 목록을 아직 불러오지 못했습니다. 잠시 후 다시 검색해 주세요.');
        trace.finish('unresolved');
        return;
      }
    }
    if(primaryStartup&&!code&&broadLocation){
      return searchExternalAddress(text,{owner,signal,trace,findLocalCandidates:async()=>{
        const candidates=await findStoredSearchRows(text,{signal,address});
        if(!active())return [];
        // A numbered partial query can denote both a street and a branch.
        // Preserve actual address matches first, then distinct store matches.
        const current=new Map();
        for(const row of [...candidates,...overlappingNames]){
          if(customerRegistry?.isRetired?.(row.customerCode)||current.has(row.customerCode))continue;
          const latest=row.customerRegistryVersion?generalRegistryRows.get(row.customerCode):row;
          if(latest&&latest.customerRegistryVersion===row.customerRegistryVersion)current.set(row.customerCode,latest);
        }
        return [...current.values()].slice(0,40);
      }});
    }
    let evidenceError=null,stageAddressStatus='';
    const canPrepare=stageLookup&&window.KAKAO_MAP_CONFIG?.allowExternalAddressLookup===true&&
      completeAddressRegion(lookupText)&&lookupText.length<=200&&
      NewAreaRequests.addressQueries(text,Phase2bUi.addressVariants).length===1&&!NewAreaRequests.temporaryPoint(text);
    // The protected endpoint decides eligibility and enforces the quota.
    // A cold tab need not wait for the SDK capability request to ask it.
    const combinedExternal=stageLookup&&primaryStartup&&completeAddressRegion(lookupText)&&lookupText.length<=200&&
      NewAreaRequests.addressQueries(text,Phase2bUi.addressVariants).length===1&&!NewAreaRequests.temporaryPoint(text);
    const resolveEvidence=(generation,external)=>{
      const cached=NewAreaRequests.cachedStageAddress?.(text,generation);
      if(cached&&!(external==='resolve'&&cached.status==='ADDRESS_NOT_MATCHED')){
        trace.count('cacheHit',true);return Promise.resolve({reply:cached});
      }
      trace.mark('apiStart');
      return NewAreaRequests.stageAddress(text,generation,{signal,external,onTiming:timings=>{
        for(const [name,value] of Object.entries(timings)){
          if(Number.isFinite(value))trace.count(name==='protectedSessionMs'&&external!=='resolve'?'addressEvidenceSessionMs':name,Math.round(value*100)/100);
        }
      }})
        .then(reply=>({reply}),error=>({error}))
        .finally(()=>trace.mark('apiEnd'));
    };
    const initialGeneration=snapshotMeta?.sourceGeneration;
    const registryVersion=customerRegistry?.currentVersion();
    const coldIndex=registryVersion&&!searchIndexCurrent(searchIndex);
    // The national registry can answer an exact address before the full text
    // index is ready. Its miss can then use the single protected resolution.
    const coldRegistration=coldIndex&&stageRegistrationOnly();
    trace.count('localIndexReady',Boolean(registryVersion&&!coldIndex));
    const evidenceFlight=stageLookup&&!combinedExternal&&initialGeneration&&!snapshotRetryAfter&&coldIndex&&!coldRegistration&&completeAddressRegion(lookupText)
      ?resolveEvidence(initialGeneration,canPrepare?'prepare':undefined):null;
    let local, verifiedScopedMatches=false;
    if(keywordCandidatesAllowed()&&primaryStartup&&customerRegistry?.operatingOnly()&&nationalRegistryPublished()&&!snapshotRetryAfter){
      trace.mark('apiStart');
      try{
        const {data}=await fetchJson('/api/map-phase2b/private/customer-search',{
          channel:'unified-verified-keyword',timeout:4500,signal,headers:{
            'x-map-customer-query':encodeURIComponent(text),'x-map-search-scope':'verified-keyword',
            'x-map-known-registry':registryVersion,'x-map-customer-rows':'1'
          }
        });
        if(!active())return;
        if(data?.version===registryVersion&&data.version===customerRegistry.currentVersion()&&
            Array.isArray(data.customerCodes)){
          const rank=rankSearchRow(text);
          const targeted=Array.isArray(data.rows)?data.rows.map(targetedSearchRow):[];
          const resolved=new Map([...rankSearchRows(text),...targeted].map(row=>[row.customerCode,row]));
          local=data.customerCodes.flatMap(code=>resolved.has(code)?[resolved.get(code)]:[])
            .sort((a,b)=>rank(a)-rank(b)||naturalCompare(a.customerName,b.customerName));
          verifiedScopedMatches=local.length===data.customerCodes.length;
        }
      }catch(error){
        if(!active())return;
        if([401,403].includes(error.status)){setSearchState(NewAreaRequests.message(error));trace.finish('error');return;}
      }finally{trace.mark('apiEnd');}
    }
    if(local===undefined)local=await findStoredSearchRows(text,{signal,address});
    if(!active())return;
    trace.mark('matching');
    if(code&&!local.length&&customerRegistry?.operatingOnly()&&customerRegistry.currentVersion()){
      try {
        const [group]=await lookupTargetedCustomers([[code]],signal);
        if(!active())return;
        if(group.complete){
          if(!showMatches(group.rows.filter(row=>row.customerCode===code))){
            setSearchState('고객코드를 확인해 주세요.');
            trace.finish('unresolved');
          }
          return;
        }
      }catch(error){
        if(!active())return;
        if([401,403,429].includes(error.status)){setSearchState(NewAreaRequests.message(error));trace.finish('error');return;}
      }
    }
    if(!code&&!address&&!local.some(isExactName)&&!keywordCandidatesAllowed()){
      // The first search can arrive while the SDK's separate address approval is still loading.
      if(!state.map&&window.KAKAO_MAP_CONFIG?.addressLookupServerProxy!==true){
        try{await window.KakaoMapsAdapter?.ready?.();}catch{/* Keep existing store results if the map is unavailable. */}
      }
      await window.KakaoMapsAdapter?.refreshAddressLookup?.();
      if(!active())return;
    }
    if((!address||!customerRegistry?.operatingOnly())&&(!keywordCandidatesAllowed()||local.some(isExactName))&&showMatches(local)){
      if(evidenceFlight)controller.abort('stored-match');return;
    }
    if(verifiedScopedMatches)return searchExternalAddress(text,{owner,signal,trace,registeredMatches:local});
    if(stageAddressBatchEnabled()&&snapshotRetryAfter&&(!address||!snapshotMeta?.sourceGeneration)){
      setSearchState('저장 매장 자료 복원 중',true);
      await waitForSearchSnapshot(signal);
      if(!active())return;
      const restored=await findStoredSearchRows(text,{signal,address});
      if(!active())return;
      trace.mark('matching');
      if((!keywordCandidatesAllowed()||restored.some(isExactName))&&showMatches(restored))return;
      if(!address&&snapshotRetryAfter){setSearchState('저장 매장 자료 복원이 늦어지고 있습니다 · 잠시 후 다시 조회해 주세요.');trace.finish('unresolved');return;}
      local=restored;
    }
    if(keywordCandidatesAllowed()&&primaryStartup&&nationalRegistryPublished()){
      const registration=customerRegistry.summary();
      if(registration.status==='ready'&&registration.complete){
        return searchExternalAddress(text,{owner,signal,trace,registeredMatches:local});
      }
    }
    let generation=snapshotMeta?.sourceGeneration??null;
    if(stageLookup){
      const readyFlight=generation===initialGeneration?evidenceFlight:null;
      const external=combinedExternal&&!readyFlight?'resolve':undefined;
      let {reply,error}=await (readyFlight||resolveEvidence(generation,external));
      // Stored evidence requests cannot reserve a provider call. Refresh/retry
      // only those requests and keep external authorization failures terminal.
      if(active()&&!external&&NewAreaRequests.storedAddressConflict(error)){
        await pollGeneralSnapshot({recovering:true});
        const refreshed=snapshotMeta?.sourceGeneration??null;
        if(active()&&refreshed&&refreshed!==generation){
          generation=refreshed;
          ({reply,error}=await resolveEvidence(generation,combinedExternal?'resolve':undefined));
        }
      }else if(active()&&!external&&NewAreaRequests.storedAddressUnavailable(error)&&generation===(snapshotMeta?.sourceGeneration??null)){
        ({reply,error}=await resolveEvidence(generation));
      }
      evidenceError=error;
      if(!active())return;
      // A failed stored-only refresh must not fall through to an unversioned
      // customer search or spend an external request on stale evidence.
      if(!external&&NewAreaRequests.storedAddressConflict(error)){
        setSearchState(NewAreaRequests.message(error));trace.finish('error');return;
      }
      const evidence=(generation===null&&external==='resolve'||(snapshotMeta?.sourceGeneration??null)===generation) ? reply : null;
      const evidenceCodes=evidence?.customerCodes||[];
      const codes=evidenceCodes.filter(code=>!customerRegistry?.isRetired?.(code));
      let stored=currentStageSearchCustomers(codes);
      if(generation===null&&external==='resolve'&&evidence?.registeredMatch?.complete===true&&
          (!customerRegistry?.currentVersion()||customerRegistry.currentVersion()===evidence.registeredMatch.version)&&
          Array.isArray(evidence.registeredMatch.rows)){
        const known=new Map([...stored,...evidence.registeredMatch.rows.map(targetedSearchRow)].map(row=>[row.customerCode,row]));
        stored=codes.flatMap(code=>known.has(code)?[known.get(code)]:[]);
      }
      if(codes.length&&customerRegistry?.operatingOnly()&&stored.length!==codes.length){
        try {
          const targets=await lookupTargetedCustomers(codes.map(code=>[code]),signal);
          if(!active())return;
          const byCode=new Map([...stored,...targets.flatMap(group=>group.rows)].map(row=>[row.customerCode,row]));
          stored=codes.flatMap(code=>byCode.has(code)?[byCode.get(code)]:[]);
        } catch {
          if(!active())return;
        }
      }
      if(evidenceCodes.length&&!codes.length){setSearchState('현재 등록된 매장이 없습니다.');trace.finish('unresolved');return;}
      if(codes.length&&stored.length!==codes.length){setSearchState('매장 주소가 변경되었습니다 · 현재 주소를 확인해 주세요.');trace.finish('unresolved');return;}
      if(stored.length){trace.mark('matching');if(showMatches(stored))return;}
      if(evidence){
        const point=evidence?.point;
        if(point){
          trace.mark('coordinates');
          if(!state.map)await initMap();
          if(active())finishAddress({...point,address:text},{owner,trace});
          return;
        }
        if(evidence?.status==='OFFICIAL_ADDRESS_AMBIGUOUS'&&evidence.points?.length){
          showAddressCandidates(evidence.points.map((point,index)=>({...point,address:text,placeName:`공식 위치 후보 ${index+1}`,
            coordinateSource:'OFFICIAL_PUBLIC_BUILDING'})),point=>finishAddress(point,{owner,trace}));
          setSearchState('주소 위치 후보를 선택해 주세요.');
          trace.finish('matches');
          return;
        }
        if(generation&&['ADDRESS_NOT_MATCHED','OFFICIAL_ADDRESS_UNAVAILABLE','OFFICIAL_ADDRESS_INDEX_UNAVAILABLE','OFFICIAL_COORDINATE_UNVERIFIED'].includes(evidence.status)){
          stageAddressStatus=evidence.status;
        }
        if(evidence.external)return searchExternalAddress(text,{owner,signal,trace,stageAddressStatus,
          externalEvidence:evidence.external,registeredMatch:evidence.registeredMatch});
      }
      if([401,403,429].includes(evidenceError?.status)){
        setSearchState(NewAreaRequests.message(evidenceError));trace.finish('error');return;
      }
      if(evidenceError&&customerRegistry?.operatingOnly()&&completeAddressRegion(lookupText)){
        // A registry version change can invalidate the combined lookup while the
        // staff session and the independent exact lookup remain valid.
        try{
          const [group]=await lookupTargetedCustomers([[lookupText]],signal);
          if(!active())return;
          if(group.complete&&showMatches(group.rows))return;
        }catch(error){
          if(!active())return;
          if([401,403,429].includes(error.status)){setSearchState(NewAreaRequests.message(error));trace.finish('error');return;}
        }
        const lookupAllowed=!external||NewAreaRequests.storedAddressConflict(evidenceError);
        return searchExternalAddress(text,{owner,signal,trace,lookupAllowed,lookupError:evidenceError});
      }
    }
    const temporary=address&&NewAreaRequests.temporaryPoint(text);
    if(temporary){if(!state.map)await initMap();if(active())finishAddress({...temporary,address:text},{owner,trace});return;}
    // The protected batch already checked stored and official addresses for this generation.
    // A location from an external service is not evidence of the customer's registration status.
    if(stageAddressStatus&&lookupText.length<=200&&(completeAddressRegion(lookupText)||/^\d{19}$/.test(text))){
      return searchExternalAddress(text,{owner,signal,trace,stageAddressStatus});
    }
    let remote=[],meta=null,lookupError=null;
    trace.mark('remoteStart');
    try{
      const result=await fetchJson('/api/map-phase2b/private/customer-search',{
        channel:'unified-customer-search',ttl:0,timeout:12000,signal,headers:{'x-map-customer-query':encodeURIComponent(lookupText)}
      });
      if(!Array.isArray(result.data))throw new Error('CUSTOMER_SEARCH_CONTRACT');
      remote=result.data;meta=result.meta;
    }catch(error){if(isSilentRequestError(error)||!active())return;lookupError=error;}
    trace.mark('remoteEnd');
    if(!active())return;
    const matched=new Map();
    // The staff-only server can match a private address without returning it.
    // Do not re-filter that trusted match by the redacted public address field.
    for(const value of remote){
      if(!/^[A-Z]\d{3,}$/.test(String(value?.customerCode||''))||customerRegistry?.isRetired?.(value.customerCode))continue;
      const row=normalizeApiStore({...matched.get(value.customerCode),...value});
      matched.set(row.customerCode,row);
    }
    const rank=rankSearchRow(lookupText);
    const rows=[...matched.values()].filter(row=>!code||row.customerCode===code)
      .sort((a,b)=>rank(a)-rank(b)||naturalCompare(a.customerName,b.customerName)).slice(0,40);
    const checkPlaces=keywordCandidatesAllowed();
    if(rows.length&&(!checkPlaces||rows.some(isExactName))){
      setSearchState(rows.length===1?'검색 결과 1건':`${rows.length}개 매장 · 선택해 주세요.`);
      renderResults(rows,{owner,trace});return;
    }
    closeUnifiedSearchResults();
    if(code){setSearchState(lookupError?'고객 조회 실패 · 다시 시도해 주세요.':'고객코드를 확인해 주세요.');trace.finish(lookupError?'error':'unresolved');return;}
    if(text.length<2){setSearchState('주소 또는 상호를 정확히 입력하세요.');return;}
    // A failed Customer lookup is not proof that this is a new customer.
    if([401,403].includes(lookupError?.status)){setSearchState(NewAreaRequests.message(lookupError));trace.finish('error');return;}
    const registeredMatches=checkPlaces?(rows.length?rows:local):[];
    const temporaryCustomerFailure=[502,503,504].includes(lookupError?.status);
    await searchExternalAddress(text,{owner,signal,lookupAllowed:address||!lookupError||(checkPlaces&&temporaryCustomerFailure),trace,lookupError:evidenceError||lookupError,
      stageAddressStatus,registeredMatches,customerMatchState:meta?.customerMatchVerified===true&&!rows.length&&!registeredMatches.length?'NOT_IN_MASTER':'UNCONFIRMED'});
  }

  function verifiedSearchRegistry() {
    const proof=newAreaFullRegistry;
    return proof&&proof.scope===undefined&&nationalRegistryPublished()&&proof.version===customerRegistry.currentVersion()&&
      proof.generation===snapshotMeta?.sourceGeneration?proof:null;
  }

  function providerAddressKeys(point) {
    return [point.roadAddress,point.jibunAddress].flatMap(address=>{
      const {base}=Phase2bUi.parseAddress(address);
      return base&&completeAddressRegion(base)?[normalizeSearchAddress(base)]:[];
    });
  }

  function registeredProviderStores(keys,proof) {
    const {byAddress}=getSearchIndex();
    const codes=new Set(keys.flatMap(key=>[...(byAddress.get(key)||[])]));
    return [...codes].flatMap(code=>{
      const row=generalRegistryRows.get(code);
      return row&&proof.codes.has(code)&&!customerRegistry.isRetired(code)&&
        storeSearchAddresses(row).some(address=>address&&keys.includes(normalizeSearchAddress(address)))?[row]:[];
    });
  }

  async function finishAddress(point,{owner=state.searchRequestId,customerMatchState='UNCONFIRMED',trace,restoreTemporary=false,registeredMatch}={}) {
    const requestId=state.addressRequestId;
    const active=()=>owner===state.searchRequestId&&requestId===state.addressRequestId&&state.mode==='BASE_60D';
    if(!active())return;
    const lat=numberOrNull(point?.lat),lng=numberOrNull(point?.lng);
    if(lat===null||lng===null||lat<33||lat>39.5||lng<124||lng>132){setSearchState('위치 좌표를 확인해 주세요.');return;}
    if(point.customerCode){
      const row=normalizeApiStore(point);
      if(typeof selectUnifiedSearchStore==='function')return selectUnifiedSearchStore(row,{owner,trace});
      return selectStore(row,null,true);
    }
    if(point.administrativeArea){
      const reference={customerCode:'',customerName:point.placeName,address:point.address,lat,lng,virtual:true,
        searchTemporary:true,administrativeArea:point.administrativeArea,regionBounds:point.bounds,regionCode:point.code,
        coordinateSource:point.provider?'KAKAO_ADMINISTRATIVE_REFERENCE':'SGIS_ADMINISTRATIVE_REFERENCE',
        coordinateAccuracy:'ADMINISTRATIVE_REFERENCE'};
      trace?.mark('coordinates');
      showVirtual(reference,trace);
      setSearchState('행정구역 대표 위치 · 실제 신규 매장은 도로명주소로 조회해 주세요.');
      return;
    }
    const keys=restoreTemporary?[]:providerAddressKeys(point);
    let targeted=[];
    const currentVersion=customerRegistry?.currentVersion();
    const suppliedMatch=/^[a-f0-9]{64}$/.test(registeredMatch?.version||'')&&Array.isArray(registeredMatch?.rows)&&
      (!currentVersion||registeredMatch.version===currentVersion);
    const scoped=keys.length&&primaryStartup&&(customerRegistry?.operatingOnly()||suppliedMatch);
    const scopeVersion=currentVersion||(suppliedMatch?registeredMatch.version:null);
    let matchedVersion;
    if(scoped){
      try {
        const group=suppliedMatch
          ?{complete:registeredMatch.complete===true,rows:registeredMatch.rows.map(targetedSearchRow)}
          :(await lookupTargetedCustomers([[point.roadAddress,point.jibunAddress].filter(Boolean)],unifiedSearchController?.signal))[0];
        if(!active())return;
        if(!group.complete){setSearchState('같은 주소의 매장 후보가 많습니다 · 상세 주소를 입력해 주세요.');return;}
        targeted=group.rows;
        matchedVersion=scopeVersion;
      } catch {
        if(!active())return;
        customerMatchState='UNCONFIRMED';
      }
    }
    const proof=keys.length?verifiedSearchRegistry():null;
    const registration=generalRegistryRows;
    const matches=scoped?targeted:proof?registeredProviderStores(keys,proof):[];
    const select=row=>{
      if(!active())return;
      if(scoped?customerRegistry?.currentVersion()&&customerRegistry.currentVersion()!==scopeVersion:
          verifiedSearchRegistry()!==proof||generalRegistryRows!==registration)
        return finishAddress(point,{owner,customerMatchState,trace});
      if(temporaryPins.size)clearTemporaryPins();
      selectUnifiedSearchStore(row,{owner,trace});
    };
    if(matches.length===1)return select(matches[0]);
    if(matches.length>1){
      showAddressCandidates(matches,select,$('#results'),{mapPreview:false});
      setSearchState(`같은 주소의 등록 매장 ${matches.length}곳 · 매장을 선택해 주세요.`);
      trace?.finish('matches');
      return;
    }
    const virtual={customerCode:'',customerName:point.placeName||'임시 위치',address:point.address,
      lat,lng,virtual:true,searchTemporary:true,customerMatchState,roadAddress:point.roadAddress,
      jibunAddress:point.jibunAddress,registryMatchVersion:scoped?matchedVersion:proof?.version,
      searchPlace:!!point.placeName&&(point.searchPlace===true||point.coordinateSource==='KAKAO_PLACE_TEMPORARY'),
      coordinateSource:point.coordinateSource||'KAKAO_ADDRESS_TEMPORARY',
      ...(point.kakaoAddressCheck?{kakaoAddressCheck:point.kakaoAddressCheck}:{}),
      coordinateAccuracy:({MAP_CLICK_TEMPORARY:'USER_SELECTED',KAKAO_PLACE_TEMPORARY:'PLACE',OFFICIAL_PUBLIC_PARCEL:'PARCEL',
        OFFICIAL_PUBLIC_ADDRESS:'ADDRESS',STAGE_PRESERVED_COORDINATE:'PRESERVED'})[point.coordinateSource]||'BUILDING'};
    NewAreaRequests.rememberTemporary(point.address,virtual);
    trace?.mark('coordinates');
    showVirtual(virtual,trace);
    setSearchState('임시 위치 표시 · 고객정보에 저장하지 않습니다.');
  }

  async function geocodeAddress(address, signal, requestCache = null) {
    if(signal?.aborted)throw Object.assign(Error('조회 취소'),{name:'AbortError'});
    const stored=[...new Map([...latestSnapshotRows,...allStores].filter(r=>[r.customerCode,r.customerName,r.address].includes(address)).map(r=>[r.customerCode,r])).values()].map(newAreaCoordinate).filter(Boolean);
    if(stored.length===1)return {...stored[0],lat:stored[0].lat,lng:stored[0].lng,address:stored[0].address};
    if(stored.length>1)return {candidates:stored.map(r=>({lat:r.lat,lng:r.lng,address:r.address,customerCode:r.customerCode,customerName:r.customerName}))};
    if(window.KAKAO_MAP_CONFIG?.allowExternalAddressLookup!==true)throw Error('저장된 고객코드·점포명·주소를 선택해 주세요. 외부 주소 조회는 승인되지 않았습니다.');
    const started = performance.now();
    const attempts = [];
    const serverProxy=window.kakaoGeocoder?.serverProxy===true;
    if (!serverProxy&&geocodeCache.has(address)) return geocodeCache.get(address);
    for (const query of serverProxy?NewAreaRequests.addressQueries(address,Phase2bUi.addressVariants):Phase2bUi.addressVariants(address)) {
      const attemptStarted = performance.now();
      const key=query.normalize('NFKC').toLowerCase().replace(/\s+/g,' ').trim();
      if(serverProxy&&requestCache&&!requestCache.has(key))requestCache.set(key,NewAreaRequests.lookup(window.kakaoGeocoder, query, { signal }));
      const result = await (serverProxy&&requestCache?requestCache.get(key):NewAreaRequests.lookup(window.kakaoGeocoder, query, { signal }));
      if(signal?.aborted)throw Object.assign(Error('조회 취소'),{name:'AbortError'});
      const exact = result.filter((row) => Phase2bUi.addressMatches(query, row.road_address?.address_name || row.address_name) || Phase2bUi.addressMatches(query, row.address?.address_name || ""));
      attempts.push({ query, ms: Math.round(performance.now() - attemptStarted), candidates: result.length, exact: exact.length });
      if (exact.length > 1) {
        geocodeDiagnostic = `후보 선택 · ${Math.round(performance.now() - started)}ms`;
        return { candidates: exact.map(row=>({lat:Number(row.y),lng:Number(row.x),...kakaoAddressForms(row),
          geocodeMs:Math.round(performance.now()-started)})) };
      }
      if (exact.length !== 1) { if(serverProxy&&!result.zeroResult)break; continue; }
      const row = exact[0];
      const point = {lat:Number(row.y),lng:Number(row.x),...kakaoAddressForms(row),
        geocodeMs:Math.round(performance.now()-started),attempts,query};
      if (!Number.isFinite(point.lat) || !Number.isFinite(point.lng)||point.lat<33||point.lat>39.5||point.lng<124||point.lng>132) { if(serverProxy)break; continue; }
      if(!serverProxy){while(geocodeCache.size>=128)geocodeCache.delete(geocodeCache.keys().next().value);geocodeCache.set(address, point);}
      geocodeDiagnostic = `성공 · ${point.geocodeMs}ms · ${attempts.length}회 조회`;

      return point;
    }

    geocodeDiagnostic = `확인 필요 · ${Math.round(performance.now() - started)}ms`;
    return null;
  }

  async function lookupOfficialAddress(text, signal, queries = NewAreaRequests.addressQueries(text,Phase2bUi.addressVariants),prefetched,timeout) {
    if(window.KAKAO_MAP_CONFIG?.allowIndependentAddressLookup!==true||window.kakaoGeocoder?.serverProxy!==true)return null;
    for(const query of queries){
      let result;
      try {
        if(prefetched?.has(query)){
          const point=prefetched.get(query).official;
          if(!point)continue;
          const kind=point.kind||'EXACT', source=point.points||[[point.lat,point.lng]];
          result={resolution:{kind,road:point.road,lot:point.lot},rows:source.map(([y,x],i)=>({x,y,place_name:kind==='CHOOSE'?'공식 위치 후보 '+(i+1):undefined}))};
        }else result=await NewAreaRequests.lookup(window.kakaoGeocoder,query,{signal,mode:'official',timeout});
      }
      catch(error){ if(error.code==='OFFICIAL_ADDRESS_LOOKUP_DISABLED')return null; throw error; }
      const {kind,road,lot}=result.resolution||{};
      if(kind==='MANUAL')return {verifiedAddressOnly:true,officialRoad:road,officialLot:lot};
      const points=(result.rows||[]).map(row=>newAreaCoordinate({lat:Number(row.y),lng:Number(row.x),
        address:road||query,roadAddress:road,jibunAddress:lot,placeName:row.place_name,
        coordinateSource:'OFFICIAL_PUBLIC_BUILDING',coordinateAccuracy:'BUILDING'})).filter(Boolean);
      if(kind==='CHOOSE'&&points.length>=2)return {candidates:points,officialRoad:road,officialLot:lot};
      if(kind==='EXACT'&&points.length===1)return points[0];
    }
    return null;
  }

  function kakaoAddressForms(row) {
    const roadAddress=row.road_address?.address_name||row.road_address_name;
    const jibunAddress=row.address?.address_name||(row.address_name!==roadAddress?row.address_name:undefined);
    return {address:roadAddress||jibunAddress,roadAddress,jibunAddress};
  }

  function interactiveProviderPoint(result,address) {
    if(!Array.isArray(result?.rows))return null;
    const candidates=result.rows.map(row=>({
      lat:Number(row.y),lng:Number(row.x),...kakaoAddressForms(row),placeName:row.place_name,
      coordinateSource:address?'KAKAO_ADDRESS_TEMPORARY':'KAKAO_PLACE_TEMPORARY'
    })).filter(newAreaCoordinate);
    if(!candidates.length)return null;
    if(address&&candidates.length===1&&result.resolution?.kind==='EXACT'){
      // An exact result can be reused only by its existing temporary pin.
      return {...candidates[0],kakaoAddressCheck:{sourceGeneration:snapshotMeta?.sourceGeneration,
        expiresAt:performance.now()+120000}};
    }
    return {candidates,truncated:result.resolution?.kind==='TRUNCATED'};
  }

  async function lookupInteractiveLocation(text, signal, {allowExternal=true,allowOfficial=true,timeout,trace,addressChecked=false,partialAddress=false,
    addressQueries=unifiedAddressQuery(text)?NewAreaRequests.addressQueries(text,Phase2bUi.addressVariants):[],assertExternalCurrent}={}) {
    const geocoder=window.kakaoGeocoder;
    const address=addressQueries.length>0;
    const started=performance.now();
    let official=null,officialError;
    if(address&&allowOfficial&&!addressChecked)try{official=await lookupOfficialAddress(text,signal,addressQueries,undefined,timeout);}catch(error){
      if(signal?.aborted||[401,403,409].includes(error.status))throw error;
      officialError=error;
    }
    if(official&&!official.verifiedAddressOnly)return official;
    if(!allowExternal){if(officialError)throw officialError;return official;}
    if(!geocoder?.serverProxy)return address&&!addressChecked?geocodeAddress(text,signal):official;
    const config=window.KAKAO_MAP_CONFIG;
    if(config?.allowExternalAddressLookup!==true||!address&&config.allowExternalPlaceLookup!==true){if(officialError)throw officialError;return official;}
    const timings={};
    const timingNames={providerMs:'providerUpstreamMs',ledgerMs:'ledgerReservationMs',staffMs:'protectedSessionMs',
      clientParseMs:'clientParseMs',githubReads:'githubReads',githubWrites:'githubWrites',
      ledgerQueueMs:'ledgerQueueMs',ledgerReadMs:'ledgerReadMs',ledgerWriteMs:'ledgerWriteMs',
      providerQueueMs:'providerQueueMs',providerHeadersMs:'providerHeadersMs',providerBodyMs:'providerBodyMs',providerServerMs:'providerServerMs'};
    const onTiming=meta=>{
      for(const [key,name] of Object.entries(timingNames)){
        if(!Number.isFinite(meta[key]))continue;
        timings[name]=(timings[name]||0)+meta[key];
        trace?.count(name,Math.round(timings[name]*100)/100);
      }
    };
    async function lookup(query,mode){
      const remaining=timeout===undefined?undefined:timeout-(performance.now()-started);
      if(remaining!==undefined&&remaining<=0)return null;
      assertExternalCurrent?.();
      trace?.record('providerStart');
      return NewAreaRequests.lookup(geocoder,query,{signal,mode,timeout:remaining,onTiming})
        .finally(()=>trace?.mark('providerEnd'));
    }
    if(!addressChecked)for(const query of addressQueries){
      if(query.length<8&&!partialAddress&&config.allowExternalPlaceLookup===true)continue;
      const result=await lookup(query,'address');
      if(result?.rows?.length){
        if(!partialAddress)return interactiveProviderPoint(result,true);
        const rows=result.rows.filter(row=>{
          const {roadAddress,jibunAddress}=kakaoAddressForms(row);
          return [roadAddress,jibunAddress].some(value=>value&&Phase2bUi.addressMatches(query,value));
        });
        if(rows.length)return interactiveProviderPoint({...result,rows},true);
      }
      if(!result?.zeroResult)return official;
    }
    if(!partialAddress&&config.allowExternalPlaceLookup===true){
      const result=await lookup(addressQueries[0]||text,'place');
      if(result?.rows?.length)return interactiveProviderPoint(result,false);
    }
    return official;
  }

  function showVirtual(row, trace) {
    const lat=numberOrNull(row?.lat),lng=numberOrNull(row?.lng);
    if(!state.map||lat===null||lng===null||lat<33||lat>39.5||lng<124||lng>132){setSearchState('지도와 위치 좌표를 확인해 주세요.');return;}
    cancelAddressLookup();closeUnifiedSearchResults();
    const key=JSON.stringify([lat,lng,Phase2bUi.addressLookupText(row.address),...(row.administrativeArea?[row.administrativeArea]:[])]);
    let entry=temporaryPins.get(key);
    if(!entry){
      const point={...row,customerCode:'',lat,lng,virtual:true,searchTemporary:true,temporaryKey:key,
        customerMatchState:row.customerMatchState||'UNCONFIRMED'};
      const marker=markerElement(point,null,'virtual');
      marker.dataset.searchTemporaryPin='true';
      marker.setAttribute('aria-label',(point.administrativeArea?'행정구역 대표 위치 · ':'임시 위치 · ')+(point.address||''));
      marker.querySelector('.pinShape')?.setAttribute('preserveAspectRatio','none');
      const remove=document.createElement('button');
      remove.type='button';
      remove.className='searchTemporaryRemove';
      const glyph=document.createElement('span');
      glyph.textContent='×';
      glyph.setAttribute('aria-hidden','true');
      remove.append(glyph);
      remove.setAttribute('aria-label','지도에서 임시 핀 삭제');
      remove.onclick=event=>{
        event.stopPropagation();
        kakao.maps.event.preventMap?.();
        removeTemporaryPin(point);
      };
      const content=document.createElement('div');
      content.className='searchTemporaryMarker';
      content.append(marker,remove);
      const overlay=new kakao.maps.CustomOverlay({position:markerPosition(point),content,clickable:true,xAnchor:.5,yAnchor:1,zIndex:45});
      overlay.setMap(state.map);
      entry={point,overlay,content,marker,remove};temporaryPins.set(key,entry);
      if(point.regionCode&&kakao.maps.Polygon){
        const request=entry.boundaryRequest=new AbortController();
        fetch('/api/map-phase2b/private/administrative-region-boundary/'+point.regionCode,{credentials:'same-origin',signal:request.signal})
          .then(response=>response.ok?response.json():null).then(payload=>{
            if(temporaryPins.get(key)!==entry||!payload?.geometry)return;
            const {type,coordinates}=payload.geometry;
            const polygons=type==='Polygon'?[coordinates]:type==='MultiPolygon'?coordinates:[];
            entry.boundaries=polygons.map(rings=>new kakao.maps.Polygon({
              path:rings.map(ring=>ring.map(([lng,lat])=>new kakao.maps.LatLng(lat,lng))),
              strokeWeight:3,strokeColor:'#2563eb',strokeOpacity:.95,fillOpacity:0
            }));
            for(const boundary of entry.boundaries)boundary.setMap(showNetworkPlus?null:state.map);
          }).catch(()=>{});
      }
    }else{
      if(entry.point.coordinateSource==='KAKAO_ADDRESS_TEMPORARY'&&row.kakaoAddressCheck)entry.point.kakaoAddressCheck=row.kakaoAddressCheck;
      entry.point.registryMatchVersion=row.registryMatchVersion;
      if(entry.point.batchComparisonCode!==row.batchComparisonCode){
        clearTemporaryDistance();temporaryDistancePending=true;
        entry.point.batchComparisonCode=row.batchComparisonCode;
      }
    }
    trace?.mark('pin');
    openTemporaryPin(entry.point,{focus:true,trace});
  }

  function inspectNavigationPoint(row) {
    cancelAddressLookup();closeUnifiedSearchResults();
    openTemporaryPin({...row,searchTemporary:true},{focus:true});
  }

  function temporarySearchLabel(row) {
    return (row.searchPlace?row.customerName:row.administrativeArea)||row.address||row.customerName;
  }

  function openTemporaryPin(row,{focus=false,keepViewport=false,trace}={}) {
    if(exitNetworkPlusView())void loadBaseMap({viewportOnly:true});
    clearSelection({preserveSearch:true,fast:!!trace});
    if(state.virtual!==row){
      clearTemporaryContext();state.virtual=row;
      temporaryDistancePending=true;
    }
    temporaryDetailPoint=row;
    const locationBasis=row.administrativeArea?'행정구역 대표 위치 · '+(row.customerName||row.administrativeArea):row.userSelectedLocation||row.coordinateSource==='MAP_CLICK_TEMPORARY'?'직접 지정 · 위치 검토 필요':({OFFICIAL_PUBLIC_BUILDING:'공식 자료 건물 위치',OFFICIAL_PUBLIC_ADDRESS:'공식 주소 대표점',
      OFFICIAL_PUBLIC_PARCEL:'공식 필지 대표점',STAGE_PRESERVED_COORDINATE:'저장 좌표'})[row.coordinateSource];
    $('#detailSection').classList.add('open');$('#detail').className='detailCard';
    $('#detailSection').setAttribute('data-temporary-inspection','');
    const canRemove=temporaryPins.get(row.temporaryKey)?.point===row;
    $('#detail').innerHTML=window.MapNewAreaDetailPanel.shell({address:temporarySearchLabel(row),locationBasis,canRemove,
      allowBatch:state.mode==='BASE_60D'&&!row.administrativeArea,navigationMarkup:navigationPointActions(row),distanceMarkup:temporaryDistanceActions()});
    $('#detailClose').onclick=closeMapDetail;
    if(canRemove)$('#removeTemporaryPin').onclick=()=>removeTemporaryPin(row);
    bindTemporaryDistanceActions();
    const addToBatch=$('#searchPointToBatch');
    if(addToBatch)addToBatch.onclick=()=>{
      setNewAreaWorkflow('area');
      const input=$('#newAreaBatchInput');
      const cell=value=>'"'+String(value||'').replace(/"/g,'""')+'"';
      const existing=parseNewArea('#newAreaBatchInput');
      if(!existing.some(item=>item.address===row.address)){
        input.value+=(input.value&&!input.value.endsWith('\n')?'\n':'')+cell(row.address)+'\t'+cell(row.customerName);
        input.dispatchEvent(new Event('input',{bubbles:true}));
      }
      newAreaSelectedPoints.set(row.address,{address:row.address,lat:row.lat,lng:row.lng,
        coordinateSource:row.coordinateSource,sourceVersion:newAreaSourceVersion()});
      const open=$('#sourceBatch');
      if(open)open.click();else {const tool=$('#newAreaBatchTool');tool.hidden=false;tool.open=true;}
    };
    requestAnimationFrame(positionDetailPopup);
    const activeArea=state.mode==='BASE_60D'&&canRemove;
    const previous=searchNeighborhood?.point===row&&!focus?searchNeighborhood:null;
    const neighborhood=activeArea&&(previous||{point:row,center:searchNeighborhood?.center??state.centerFilter,
      sourceRows:allStores,cameraInteraction:mapCamera?.interaction(),trace});
    if(neighborhood){
      searchNeighborhood=neighborhood;
      if(!searchTemporaryRadius&&kakao.maps.Circle){
        searchTemporaryRadius=new kakao.maps.Circle({center:markerPosition(row),radius:500,strokeWeight:1,
          strokeColor:'#64748b',strokeOpacity:.55,strokeStyle:'shortdash',fillColor:'#64748b',fillOpacity:.05});
        searchTemporaryRadius.setMap(state.map);
      }
      syncRecentOperationsUi();
    }
    if(!keepViewport&&innerWidth<=760)showMobileMap();
    if(!keepViewport)trace?.mark('map');
    if(focus&&row.regionBounds?.length===4){
      const [west,south,east,north]=row.regionBounds;
      const bounds=new kakao.maps.LatLngBounds();
      bounds.extend(new kakao.maps.LatLng(south,west));bounds.extend(new kakao.maps.LatLng(north,east));
      moveMapForDrill(()=>state.map.setBounds(bounds,...(mapCamera?.fitPadding()||[64,32,28,32])));
    }else if(focus)focusMapPoint(row,{zoom:true,key:'search-temporary',nearby:activeArea,onSettled:neighborhood?()=>{
      if(searchNeighborhood!==neighborhood)return;
      scheduleTemporaryRemoveButtons();
      trace?.record('mapSettled');
      const refreshed=neighborhood.paintedView===searchPinView();
      if(!refreshed){
        neighborhood.paintedView=null;
        if(dateReady&&state.mode==='BASE_60D')renderStops(state.currentRows,{viewportOnly:true,fromIdle:true});
      }
    }:undefined});
    positionTemporaryRemoveButtons();
    if(neighborhood&&dateReady){
      if(usesNightDispatchOperating())void loadBaseMap({viewportOnly:true});
      else renderStops(state.currentRows,{viewportOnly:true,fromIdle:true});
      if(trace)requestAnimationFrame(()=>{
        if(searchNeighborhood===neighborhood&&visibleSearchPin(row))trace.record('visiblePin');
      });
    }
    trace?.mark('detail');
    if(!keepViewport)trace?.finish('temporary',row);
    if(trace)renderSearchTemporaryNearby(row,trace);
    else afterSearchPaint(()=>{
      if(state.virtual===row)renderSearchTemporaryNearby(row);
    });
    if(!newAreaLocality)void prepareNewAreaLocality()?.then(ready=>{
      if(ready&&state.virtual===row)renderSearchTemporaryNearby(row);
    });
  }

  function temporaryDistanceActions() {
    return '<div class="temporaryPinActions"><span data-temp-distance-result role="status"></span><button type="button" class="tiny" data-temp-distance-clear>직선거리 지우기</button></div>';
  }

  function bindTemporaryDistanceActions() {
    const result=$('#detail [data-temp-distance-result]'),clear=$('#detail [data-temp-distance-clear]');
    if(!result||!clear)return;
    result.textContent=temporaryDistance?.text||'';
    result.hidden=clear.hidden=!temporaryDistance;
    clear.disabled=!temporaryDistance;clear.onclick=clearTemporaryDistance;
  }

  function clearTemporaryDistance() {
    temporaryDistancePending=false;
    temporaryDistance?.line?.setMap(null);
    temporaryDistance?.label.setMap(null);
    temporaryDistance?.comparison?.setMap(null);
    temporaryDistance=null;bindTemporaryDistanceActions();
  }

  function positionTemporaryDistanceLabel() {
    if(!temporaryDistance||!state.map)return;
    const projection=state.map.getProjection();
    const [start,end]=temporaryDistance.path.map(point=>projection.containerPointFromCoords(point));
    const position=window.MapViewPolicy.visibleLineLabelPoint($('#map'),start,end);
    temporaryDistance.badge.hidden=!position;
    if(position)temporaryDistance.label.setPosition?.(projection.coordsFromContainerPoint(new kakao.maps.Point(position.x,position.y)));
  }

  function measureTemporaryDistance(point,store,showComparison=false) {
    if(franchiseView||!state.map||point!==state.virtual||!store?.customerCode||store.virtual)return;
    const km=Phase2bUi.distanceKm(point,store);
    if(!Number.isFinite(km))return;
    clearTemporaryDistance();
    const text=`${store.customerName||store.customerCode} · 직선 ${MapPeriodUi.areaDistance(km)}`;
    const path=[markerPosition(point),markerPosition(store)];
    const line=km>0?new kakao.maps.Polyline({path,strokeWeight:3,strokeColor:'#6d28d9',strokeOpacity:.9,strokeStyle:'shortdash',zIndex:12}):null;
    const badge=document.createElement('span');badge.className='temporaryDistanceLabel';badge.dataset.tempDistanceLabel='true';
    badge.textContent='직선 '+MapPeriodUi.areaDistance(km);
    const position=new kakao.maps.LatLng((point.lat+store.lat)/2,(point.lng+store.lng)/2);
    const label=new kakao.maps.CustomOverlay({position,content:badge,xAnchor:.5,yAnchor:.5,zIndex:15});
    line?.setMap(state.map);label.setMap(state.map);
    let comparison;
    if(showComparison){
      const name=document.createElement('span');name.className='temporaryDistanceLabel';
      name.textContent=store.customerName||store.customerCode;
      comparison=new kakao.maps.CustomOverlay({position:path[1],content:name,xAnchor:.5,yAnchor:1,zIndex:45});
      comparison.setMap(state.map);
    }
    temporaryDistance={line,label,badge,path,text,comparison};bindTemporaryDistanceActions();positionTemporaryDistanceLabel();
  }

  function renderSearchTemporaryNearby(point,trace) {
    if(!point?.searchTemporary||point!==state.virtual||temporaryDetailPoint!==point)return;
    const panel=$('#nearWrap');
    if(!panel)return;
    trace?.record('nearbyStart');
    const locations=usesNightDispatchOperating()?newAreaLocations():null;
    const index=locations?.locationIndex??(stageRegistrationOnly()?newAreaLocations().locationIndex:registeredAreaIndex());
    if(temporaryAreaPanel?.point!==point||temporaryAreaPanel.index!==index||temporaryAreaPanel.master!==baseVehicleMeta){
      const ranked=window.MapNewAreaDetailPanel.rankNearby(point,index.valid,Phase2bUi.distanceKm,
        null,locations?index:null,locations?storeDeliveryWeekdays:null);
      const {nearest}=ranked;
      if(nearest) {
        const schedule=storeDeliveryWeekdays(index.byCode.get(nearest.customerCode));
        nearest.weekdays=MapPeriodUi.formatDeliveryWeekdays(schedule?.days);
      }
      temporaryAreaPanel={point,index,master:baseVehicleMeta,...ranked};
    }
    const {nearest,stores,storeCount,readPage}=temporaryAreaPanel;
    if(temporaryDistancePending){
      const comparison=index.byCode.get(point.batchComparisonCode);
      if(comparison){
        measureTemporaryDistance(point,comparison,true);
        if(Phase2bUi.distanceKm(point,comparison)>0.5){
          const bounds=new kakao.maps.LatLngBounds();
          for(const row of [point,comparison])bounds.extend(markerPosition(row));
          moveMapForDrill(()=>state.map.setBounds(bounds,...(mapCamera?.fitPadding()||[64,32,28,32])));
        }
      }else if(nearest)measureTemporaryDistance(point,index.byCode.get(nearest.customerCode));
    }
    const expanded=panel.querySelector('[data-nearby-stores]')?.open;
    panel.innerHTML=!nearest&&locations&&!locations.locationCoverageComplete
      ?'<p class="areaPanelHint">최근 90일 확정배차 매장 위치 확인 필요</p>'
      :window.MapNewAreaDetailPanel.nearby({nearest,stores,storeCount,expanded,operating:!!locations});
    window.MapNewAreaDetailPanel.bindMore(panel,stores,{storeCount,readPage});
    trace?.record('nearbyEnd');
    if(trace&&nearest)requestAnimationFrame(()=>{
      if(temporaryDetailPoint===point&&visibleSearchPin(point))trace.record('completeResult');
    });
    panel.onclick=event=>{
      const code=event.target.closest('[data-area-nearby-code]')?.dataset.areaNearbyCode;
      const store=index.byCode.get(code);
      if(!store||point!==state.virtual)return;
      measureTemporaryDistance(point,store);
      selectStore({...store},null,true);
    };
  }

  function moveMapOverlayButton(content,offset,map) {
    const translate=offset&&(offset.x||offset.y)?`${offset.x}px ${offset.y}px`:'';
    if(content.style.translate!==translate)content.style.translate=translate;
    const parent=content.parentElement;
    if(parent&&parent!==map&&parent.style.pointerEvents!=='none')parent.style.pointerEvents='none';
  }

  window.addEventListener('map-navigation-logout',clearTemporaryPins);

  function renderVehicleQuickFilter(selected) {
    const quick = $('#vehicleQuickFilter');
    if (!quick) return;
    const all=allVehiclesSelected || (state.centerFilter && !$('#vehicleQuery').value.trim() &&
      visibleVehicleItems().every(item=>{
        const input=item.querySelector('input');
        return input.checked || state.mode==='BASE_60D'&&optionalNewVehicle(input.value);
      }));
    quick.hidden=!selected.length||Boolean(all);
    const chips=$('#vehicleQuickChips'),key=quick.hidden?'':JSON.stringify(selected);
    if(chips.dataset.selected===key)return;
    chips.dataset.selected=key;
    chips.replaceChildren();
    if(quick.hidden)return;
    const paint=expanded=>{
      chips.innerHTML = (expanded?selected:selected.slice(0,2)).map(vehicle => `<button type="button" class="vehicleChip" data-remove-vehicle="${esc(vehicle)}" aria-label="${esc(vehicleLabel(vehicle))} 선택 해제">${esc(vehicleLabel(vehicle))} ×</button>`).join('');
      chips.querySelectorAll('button').forEach(chip => {
        chip.onclick = () => applyVehicleFilter(selectedVehicles().filter(vehicle => vehicle !== chip.dataset.removeVehicle));
      });
      if(selected.length>2){
        const more=document.createElement('button');
        more.type='button';more.textContent=expanded?'접기':'외 '+(selected.length-2)+'개';
        more.setAttribute('aria-expanded',String(expanded));more.onclick=()=>paint(!expanded);
        chips.append(more);
      }
    };
    paint(false);
  }

  function refreshVehicleUi(run, { preserveSearch = false } = {}) {
    $("#periodCenter").value = $("#mobileCenter").value = (searchNeighborhood?.center??state.centerFilter) || "all";
    filterVehicleList();
    if (run) {closeClusterPanel();resetRoadRoute();}
    syncRoadRoutePanel();
    const selected = selectedVehicles();
    const mobileFilter=$('#mobileBaseVehicle');
    let multiple=mobileFilter.querySelector('option[value="multiple"]');
    if(selected.length>1){
      if(!multiple){multiple=new Option('', 'multiple');multiple.disabled=true;mobileFilter.add(multiple,mobileFilter.querySelector('option[value="오산신규"]'));}
      multiple.textContent=`${selected.length}개 호차 선택`;
    }
    mobileFilter.value=selected.length>1?'multiple':selected[0]||'';
    if (run) {
      ++state.todayRequestId; ++state.routeRequestId;
      requestControllers.get("operation-status")?.controller.abort("superseded");
      if (!preserveSearch) clearSelection();
      else if (state.selected && dateReady) {
        const visible = state.mode === 'BASE_60D' ? filteredPeriodStores() : filteredDateStores(allStores);
        if (!visible.some(row => row.customerCode === state.selected.customerCode)) clearSelection({preserveSearch: true});
      }
      if(state.mode!=="DATE_ROUTE")updateOperationMetrics(null);
    }
    if (state.mode === "BASE_60D" && selected.length) periodVehicleScope = "selected";
    $("#selectedVehicleCount").textContent = selected.length ? `${selected.length}대` : "선택 없음";
    $("#vehicleModeLabel").textContent = selected.length === 1 ? "해당 호차 집중모드" : selected.length > 1 ? "선택 호차 권역 비교" : "기준일 전체 권역";
    $("#mapStatusTitle").textContent = selected.length === 1 ? `${vehicleLabel(selected[0])} ${state.selectedDate} 권역` : selected.length > 1 ? `${selected.length}대 호차 권역 비교` : "기준일 전체 권역";
    $("#vehicleChips").className = selected.length ? "" : "vehiclePlaceholder";
    $("#vehicleChips").textContent = selected.length ? `${selected.length}개 호차 선택` : "전체 호차";
    renderVehicleQuickFilter(selected);
    $("#operationVehicle").value = selected.length === 1 ? selected[0] : "";
    if (run) {
      if(usesDeliveryRoster()&&state.mode==='DATE_ROUTE'&&state.selectedDate) {
        const saved=dailyRosters.get(state.selectedDate);
        if(rosterCenters().some(center=>supportsRoster(center,saved)&&!saved?.scopes.has(center)&&!saved?.errors.has(center)))void changeRosterDate(state.selectedDate);
        else renderRosterReadState();
      }
      if (!preserveSearch || (selected.length && (!state.userMovedMap || showSelectedVehicleStores()) && !state.selected && !state.virtual)) requestMapFit();
      else state.fitRequested = false;
      void loadBaseMap();
    }
  }

  function hasDatedDriverFilter(){return state.mode==='DATE_ROUTE'&&periodBasis==='driver';}
  function currentDatedDrivers(){return isDailyDataReady()?OpsmapDaily.datedDriverOptions(allStores,state.selectedDate,state.centerFilter):[];}
  function syncDatedDriverOptions(){
    const select=$('#periodDriver');
    const drivers=hasDatedDriverFilter()?currentDatedDrivers():[];
    const keys=new Set(drivers.map(driver=>driver.key));
    selectedDriverKeys=selectedDriverKeys.filter(key=>keys.has(key));
    state.driverKey=selectedDriverKeys[0]||'';
    if(!drivers.length){
      const message=isDailyDataReady()?'선택일 기사정보 미확인':'선택일 배차 확인 필요';
      select.replaceChildren(new Option(message,''));
      select.disabled=true;
      return;
    }
    select.replaceChildren(...drivers.map(({key,name})=>new Option(name,key,false,selectedDriverKeys.includes(key))));
    select.disabled=false;
  }
  function queryFilterIdentity(){return JSON.stringify([periodBasis,selectedDriverKeys.slice().sort(),state.driverKey,selectedVehicles().slice().sort(),periodVehicleScope,state.centerFilter,state.searchRequestId]);}
  function matchesDatedDriver(row) {
    if(!hasDatedDriverFilter())return true;
    if(!selectedDriverKeys.length)return false;
    const driver=OpsmapDaily.datedDriver(row,state.selectedDate,state.centerFilter);
    return driver!==null&&selectedDriverKeys.includes(driver.key);
  }
  function verifiedEmptyDailyScope(){
    if(dailyMeta?.roster)return rosterScopeStatus().empty;
    if(!isDailyDataReady()||dailyMeta?.complete!==true||dailyMeta.retained||dailyMeta.unassignedRows>0
      ||dailyError||periodBasis==='driver'||periodVehicleScope==='selected'&&!selectedVehicles().length)return false;
    const centers=dailyMeta.centerScope;
    if(!Array.isArray(centers))return dailyMeta.coverageComplete!==false;
    if(state.centerFilter)return centers.includes(state.centerFilter);
    const requested=selectedVehicles();
    const groupByVehicle=new Map(SOURCE.vehicles.map(row=>[normalizeVehicle(row.vehicle),vehicleListGroup(row.group)]));
    return requested.length?requested.every(v=>centers.includes(groupByVehicle.get(v))):['osan','yeongnam','honam'].every(center=>centers.includes(center));
  }
  function isDailyDataReady(){return dateReady&&state.mode==='DATE_ROUTE'&&datedSourceDate===state.selectedDate&&Boolean(datedSourceDate);}
  function filteredDateStores(rows) {
    if(!isDailyDataReady())return [];
    const selected=selectedVehicles();
    if(periodBasis==='vehicle'&&periodVehicleScope==='selected'&&!selected.length)return [];
    return rows.filter(row=>(periodBasis==='driver'||!selected.length||selected.includes(row.vehicle))&&(periodBasis==='driver'||!state.centerFilter||row.vehicleGroup===state.centerFilter)&&matchesDatedDriver(row));
  }
  async function loadBaseMap({viewportOnly=false}={}) {
    if(adjacent){
      if(adjacent.source!==allStores||adjacent.version!==adjacentVersion()){
        clearSelection({preserveSearch:true,fast:true});return showAdjacent();
      }
      renderStops(adjacent.rows,{viewportOnly});return;
    }
    if(franchiseView&&state.mode==='BASE_60D'){
      renderStops(allStores,{viewportOnly:true});
      return;
    }
    if (!dateReady || state.mode==='DATE_ROUTE'&&!isDailyDataReady()) return;
    const selected = selectedVehicles();
    const daily=state.mode==='DATE_ROUTE', networkPlus=!daily&&showNetworkPlus;
    if(daily) filterVehicleList();
    else if(!networkPlus)void refreshDriverMaster();
    let stores;
    if(daily){
      const key=queryFilterIdentity();
      if(dailyView?.scopeKey!==key){
        dailyView.scopeKey=key;
        const scoped=filteredDateStores(allStores);
        dailyView.scoped=dailyMeta?.roster ? scoped : dedupeRouteStops(scoped);
        dailyView.filter=null;
      }
      operationStops=dailyView.scoped;
      applyRosterTimes();
      const projection=OpsmapDaily.projection(operationStops,runFilter);
      if(dailyView.filter!==runFilter){dailyView.filter=runFilter;dailyView.shown=projection.shown;}
      stores=dailyView.shown;
      state.routeRows=stores.filter(row=>Number.isFinite(row.lat)&&Number.isFinite(row.lng));
      renderRunList();
      const known=operationStops.length>0||verifiedEmptyDailyScope();
      updateOperationMetrics({totalStops:known?operationStops.length:null,completedStops:known&&!projection.unknown?projection.completed:null,remainingStops:known&&!projection.unknown?projection.pending:null});
      $('#map').dataset.dailyStops=String(stores.length);
      $('#map').dataset.dailyLocated=String(state.routeRows.length);
    }else if(networkPlus){
      stores=networkPlusRows();
    }else {
      const enabled=new Set(selected.map(baseVehicleKey));
      const candidates=recentOperationsRows(filteredPeriodStores());
      const nearby=usesNightDispatchOperating()&&searchNeighborhood&&periodVehicleScope==='all'
        ?nearbyVerifiedStores(searchNeighborhood.point,newAreaLocations().locationIndex):[];
      const matchingNew=new Set(nearby.filter(row=>optionalNewVehicle(row.baseVehicle||row.vehicle)).map(row=>row.customerCode));
      const center = searchNeighborhood?.center ?? state.centerFilter;
      const projectionKey=[...enabled].join(',')+'|'+[...matchingNew].sort().join(',')+'|'+center;
      if(usesNightDispatchOperating()&&operatingMapProjection?.source===candidates&&operatingMapProjection.key===projectionKey)
        stores=operatingMapProjection.rows;
      else {
        stores=candidates.filter(row=>!isNetworkPlus(row)&&(mapShowsNewVehicle(row,enabled)||matchingNew.has(row.customerCode)))
          .map(row=>({...row,color:vehicleColor(row.vehicle)}));
        if(usesNightDispatchOperating())operatingMapProjection={source:candidates,key:projectionKey,rows:stores};
      }
    }
    const networkControl = $('#networkPlusToggle');
    networkControl.hidden = daily;
    const franchiseTab=$('#modeFranchise');
    if(franchiseTab)franchiseTab.hidden=!usesNightDispatchOperating();
    networkControl.disabled = !recentOperationsReport;
    const plusRows=!daily&&recentOperationsReport?networkPlusRows():null;
    networkControl.textContent = plusRows ? 'N+ (' + plusRows.length + ')' : 'N+';
    networkControl.setAttribute('aria-pressed', String(networkPlus));
    window.dispatchEvent(new Event('map-network-plus-changed'));
    stores.forEach(row=>{if(!daily||!archivedDatedAssignments(dailyMeta)){window.MapManualPins?.apply(row);liveAddressLocations?.apply(row);}});
    renderStops(stores,{numbered:daily,vehicles:selected,viewportOnly});
    if(plusRows){
      const located=(networkPlus&&state.map?pointIndex?.valid.length:
        plusRows.filter(usesNightDispatchOperating()?hasVerifiedStageStorePoint:hasMapCoordinates).length)??0;
      networkControl.dataset.located=String(located);
      networkControl.title='N+ '+plusRows.length+'곳 · 위치 확인 '+located+'곳';
    }else {
      delete networkControl.dataset.located;
      networkControl.removeAttribute('title');
    }
    if(daily){drawRoute();void loadDailyCompletionEvidence();}
    deferMapAddressWork();

    const period = state.mode === "BASE_60D";
    const partialPeriodEmpty=period&&!stores.length&&periodMeta?.segmented===true&&periodMeta.aggregateComplete!==true;
    if (period) {
      setPeriodViewState(generalAllStores && snapshotReadState === 'error' ? 'error' : stores.length ? "ready" : "empty");
      const subject = networkPlus?'N+':periodBasis === "driver" ? ($("#periodDriver").selectedOptions[0]?.textContent || "전체 기사") : periodVehicleScope === "all" ? "전체 호차" : selected.length === 1 ? vehicleLabel(selected[0]) : selected.length ? selected.length + "개 호차" : "호차 선택 없음";
      const range = !OpsmapDaily.day(state.rangeEnd)||!OpsmapDaily.day(state.rangeStart)?'조회 기간 미확인':
        state.rangeStart === daysBefore(state.rangeEnd, 89) ? "최근 90일" : state.rangeStart.slice(5) + " ~ " + state.rangeEnd.slice(5);
      $("#periodIdentity").textContent = `${subject} · ${generalAllStores && periodBasis === 'vehicle' ? '저장된 전체 매장' : range} · ${stores.length}개 매장`;
      if (generalAllStores && snapshotReadState === 'error') $('#periodIdentity').textContent = '매장정보를 불러오지 못했습니다.';
      if(recentPeriodNotice)$('#periodIdentity').textContent=recentPeriodNotice;
      if(usesNightDispatchOperating()&&snapshotReadState!=='error'){
        $('#periodIdentity').textContent=!recentOperationsReport?recentOperationsNotice():
          '최근 90일 확정배차 · '+subject+' · 표시 '+stores.length.toLocaleString('ko-KR')+'곳 · 위치 확인 '+
          stores.filter(hasVerifiedStageStorePoint).length.toLocaleString('ko-KR')+'곳';
      }else if(usesRecentOperations() && snapshotReadState!=='error'){
        $('#periodIdentity').textContent=stores.length
          ? (subject + ' · 표시 ' + stores.length.toLocaleString('ko-KR') + '곳 · 위치 확인 ' +
            stores.filter(hasMapCoordinates).length.toLocaleString('ko-KR') + '곳')
          : recentOperationsNotice();
      }
      if(partialPeriodEmpty)$('#periodIdentity').textContent='배송이력 확인 필요';
    }
    $("#mapStatusTitle").textContent = period ? "매장·권역 지도" : "일자별 운행";
    $("#mapStatusSub").textContent = period ? (partialPeriodEmpty?'배송이력 확인 필요':
      `${stores.length}개 매장 · ${periodBasis === 'driver' ? '선택 기사 배송지' : (baseVehicleMeta?.stale?'이전 기준호차':'기준호차')}`)
      : dailyMeta?.roster&&!operationStops.length&&!verifiedEmptyDailyScope()?`${state.selectedDate} · 선택 범위 착지 수 미확인`:
        `${state.selectedDate} · ${stores.length}개 매장 · 해당일 편성`;
    if(period) $("#freshnessState").textContent=recentPeriodNotice||(['LAST_VERIFIED_RETAINED','UNAVAILABLE'].includes(snapshotMeta?.recovery)
      ?'새 매장정보를 불러오지 못해 이전 지도를 표시합니다.':'');
    else renderDailyReadState();
    const fixedStatus=period&&periodBasis==='vehicle'&&baseVehicleStatus!=='READY'
      ?baseVehicleStatus==='ERROR'?'기준호차 조회 실패':baseVehicleStatus==='NOT_READY'?'기준호차 자료 미확인':'기준호차 조회 중':'';
    if(fixedStatus)$('#mapStatusSub').textContent=fixedStatus;
    const fixedNotice=$('#fixedMasterNotice');
    if(fixedNotice&&fixedNotice.textContent!==fixedStatus)fixedNotice.textContent=fixedStatus;
    syncDateHeading();
    syncRecentOperationsUi();
    refreshRecentOperationDetail();
    $("#vehicleModeLabel").textContent = period ? "기간별 매장" : "날짜별 편성";
    if (selected.length === 1) $("#operationVehicle").value = selected[0];
    renderPeriodStoreList(stores);
  }


  function previewBounds() {
    let south = 33, west = 124, north = 39, east = 132;
    if (state.map) {
      const bounds = state.map.getBounds();
      const sw = bounds.getSouthWest();
      const ne = bounds.getNorthEast();
      south = sw.getLat(); west = sw.getLng(); north = ne.getLat(); east = ne.getLng();
    }
    const clamp = (min, max, limit, absoluteMin, absoluteMax) => {
      const span = Math.min(Math.max(0, max - min), limit, absoluteMax - absoluteMin);
      const center = (min + max) / 2;
      const low = Math.max(absoluteMin, Math.min(center - span / 2, absoluteMax - span));
      return [low, low + span];
    };
    const lat = clamp(south, north, 4.99, 33, 39);
    const lng = clamp(west, east, 4.99, 124, 132);
    return { south: String(lat[0]), west: String(lng[0]), north: String(lat[1]), east: String(lng[1]) };
  }

  function inferLatestDate() {
    return state.latestDate;
  }

  function latestDateFromRows(rows) {
    return rows.map((row) => String(row.lastDeliveryDate || row.deliveryDate || "").slice(0, 10))
      .filter((value) => /^\d{4}-\d{2}-\d{2}$/.test(value)).sort().pop() || "";
  }

  function updateDateRange(latest) {
    syncDateHeading();
    $("#date").max = maxDailyDate();
    $("#mobileDate").max = maxDailyDate();
  }

  async function loadRoute(source) {
    if(!isDailyDataReady())return;
    const date=state.selectedDate, vehicle=$(source==='mobile'?'#mobileVehicle':'#vehicle').value;
    if(vehicle&&!hasDatedDriverFilter())applyVehicleFilter([vehicle]);
    else await loadBaseMap();
    await loadDailyCompletionEvidence();
    if(state.mode!=='DATE_ROUTE'||state.selectedDate!==date||vehicle&&primarySelectedVehicle()!==vehicle)return;
    const points=visibleActualPoints();
    setRouteLoading(source,points.length>=2?'실제 완료 시각 순 직선 동선 · '+points.length+'곳':'개별 완료 시각과 위치가 확인된 지점이 2개 미만입니다.');
    if(source==='mobile')showMobileMap();
  }

  function resolveRouteStop(stop, vehicle) {
    const code = String(stop.customerCode || stop.code || "").trim();
    const local = storeByVehicleAndCode.get(`${normalizeVehicle(vehicle)}|${code}`) || storesByCode.get(code) || {};
    const useStoredPoint = retainedPointMatches(stop,local);
    return { ...local, ...stop, customerCode: code, customerName: stop.customerName || stop.name || local.customerName || "", address: stop.address || local.address || "", lat: numberOrNull(stop.lat) ?? (useStoredPoint ? local.lat ?? null : null), lng: numberOrNull(stop.lng) ?? (useStoredPoint ? local.lng ?? null : null), order: Number(stop.order || stop.sequence || stop.stopOrder || stop.savedOrder) || null, vehicle: normalizeVehicle(vehicle) };
  }

  function normalizeRouteStop(stop, vehicle) {
    const row = resolveRouteStop(stop, vehicle);
    const status = String(stop.status || "").trim().toUpperCase();
    const completed = status === "COMPLETED" || status === "DELIVERED" || stop.completed === true;
    return { ...row, status: completed ? "COMPLETED" : ['PENDING','INCOMPLETE'].includes(status)||stop.completed===false ? "PENDING" : "", actualCompletedAt: completed ? (stop.actualCompletedAt || stop.completedAt || null) : null, isEstimated: stop.isEstimated===true };
  }

  function runVisitId(row){return row?.deliveryId || datedVisitKey(row?.vehicle,row?.customerCode);}

  function datedVisitKey(vehicle, code) {
    return normalizeVehicle(vehicle) + "|" + String(code || "");
  }

  function dedupeRouteStops(rows) {
    const unique = new Map();
    rows.forEach((row, index) => {
      const key = row.customerCode ? `C:${datedVisitKey(row.vehicle,row.customerCode)}` : Number.isFinite(row.lat) && Number.isFinite(row.lng) ? `P:${row.lat.toFixed(6)},${row.lng.toFixed(6)}` : `R:${index}`;
      const old = unique.get(key);
      if (!old || (old.status !== "COMPLETED" && row.status === "COMPLETED")) unique.set(key, row);
    });
    return [...unique.values()].sort((a, b) => (Number(a.order) || 999999) - (Number(b.order) || 999999));
  }

  function renderRouteSummary(payload, source) {
    const connectionLabel = '방문 목록을 길찾기에 적용한 뒤 출발지·경유지·목적지를 확인해 주세요.';
    const html = `<div class="routeMode"><span class="routeDot"></span>${esc(state.selectedDate)} 운행 상세</div><div class="routeSummary"><div class="routeMetric"><strong>${payload.totalStops || 0}</strong><small>총 착지</small></div><div class="routeMetric"><strong>${payload.completedStops || 0}</strong><small>완료</small></div><div class="routeMetric"><strong>${payload.remainingStops || 0}</strong><small>잔여</small></div></div><div class="resultMeta">${connectionLabel}</div><details><summary>착순·완료시각 ${payload.stops?.length || 0}건</summary>${(payload.stops || []).map((stop) => `<div class="judgeCard">${esc(stop.order || stop.sequence || "-")}착 · ${esc(stop.customerName || stop.name || stop.customerCode)}<br>${stop.status === "COMPLETED" || stop.appRecorded ? `완료 ${esc(formatTime(stop.actualCompletedAt || stop.deliveryCompletedAt || stop.completedAt) || "시각 미기록")}` : "미완료"}</div>`).join("")}</details>`;
    (source === "mobile" ? $("#mobileRouteSummary") : $("#routeSummary")).innerHTML = html;
  }

  function setRouteLoading(source, message) {
    if (source === "mobile") {
      if (message) $("#mobileRouteSummary").textContent = message;
      return;
    }
    $("#loadingNotice").textContent = message;
    $("#loadingNotice").classList.toggle("show", Boolean(message));
  }

  function endRoute() {
    changePeriod(state.rangeStart, state.rangeEnd);
  }

  function resetMapOverview() {
    exitNetworkPlusView();
    endAreaViewport();
    cancelManualRoadRoute();
    setSelectedVehicles([]);
    periodVehicleScope = 'all'; periodSelectionCache = null; periodListLimit = 0;
    state.centerFilter = ''; state.driverKey = ''; selectedDriverKeys = [];
    $('#periodCenter').value = 'all';
    [...$('#periodDriver').options].forEach(option => { option.selected = option.value === ''; });
    $('#vehicleQuery').value = ''; filterVehicleList();
    $$('[data-source-center]').forEach(button => button.classList.remove('active'));
    $("#mobileBaseVehicle").value = "";
    $("#mobileCenter").value = "all";
    state.routeRows = [];
    document.body.classList.remove("routeSheetOpen");
    clearSelection();
    if(usesDeliveryRoster()&&state.mode==='DATE_ROUTE')refreshVehicleUi(true);
    else {refreshVehicleUi(false);requestMapFit();void loadBaseMap();}
  }

  function selectCenter(group) {
    const leavingNetworkPlus=exitNetworkPlusView();
    const center=group==='all'?'':group;
    if(searchNeighborhood){
      if(center===searchNeighborhood.center){
        if(leavingNetworkPlus)void loadBaseMap();
        return;
      }
      searchNeighborhood.center=center;
      $('#periodCenter').value=$('#mobileCenter').value=group;
      clearTemporaryDistance();
      openTemporaryPin(searchNeighborhood.point,{keepViewport:true});
      window.dispatchEvent(new Event('map-area-scope-changed'));
      return;
    }
    ++state.searchRequestId; ++state.addressRequestId; ++state.detailRequestId;
    $('#results').replaceChildren();$('#addressJudgeResults').replaceChildren();
    setSelectedVehicles([]);state.driverKey='';if(state.mode==='DATE_ROUTE')selectedDriverKeys=[];
    $('#periodDriver').value='';periodVehicleScope='all';periodListLimit=0;periodSelectionCache=null;
    clearSelection();
    state.centerFilter = center;
    if(hasDatedDriverFilter())syncDatedDriverOptions();
    $('#periodCenter').value=group;$('#mobileCenter').value=group;
    filterVehicleList();
    $("#mobileBaseVehicle").value = "";
    refreshVehicleUi(true);
  }

  function comparisonStores() {
    const {locationRows,dispatchFor}=newAreaEvidence();
    return locationRows.map(row=>({...row,vehicle:dispatchFor(row.customerCode)?.baseVehicle||''}));
  }

  function facilityReview(text) { return /(백화점|대형마트|쇼핑몰|복합몰|아울렛|몰\b|지하\s*(주차장|하역장|하역)|차량\s*(높이|진입)|탑차)/i.test(String(text || "")); }

  function apartmentUnitReason(text) {
    const value = String(text || "").replace(/\s+/g, " ").trim();
    if (!value) return "";
    const commercial = /(상가|상가동|근린생활|근생|몰|타워|빌딩|프라자|센터|법조|테크노|지식산업|백화점|시장|마트|아울렛|스퀘어|플라자|지하)/i;
    const apartment = /(아파트|APT|맨션|주공|e편한세상|이편한세상|자이|래미안|힐스테이트|푸르지오|더샵|롯데캐슬|아이파크|우미린|두산위브|반도유보라|센트럴파크|오피스텔)/i;
    const explicitDongHo = /(^|[^\dA-Za-z가-힣])(?:[A-Za-z]|\d{1,4})\s*동\s*\d{1,4}\s*호(?=$|[^\d가-힣])/;
    const attachedDongHo = /(^|[^\dA-Za-z가-힣])(?:[A-Za-z]|\d{1,4})\s*동\s*\d{2,4}(?=$|[^\d가-힣])/;
    const hyphenDongHo = /(^|[^\d])\d{1,4}\s*[-\/]\s*\d{2,4}(?=$|[^\d가-힣])/;
    if (apartment.test(value) && (explicitDongHo.test(value) || attachedDongHo.test(value) ||
        hyphenDongHo.test(Phase2bUi.withoutHyphenatedAddressNumbers(value)))) return "아파트";
    if (commercial.test(value)) return "";
    return (explicitDongHo.test(value) || attachedDongHo.test(value)) ? "아파트" : "";
  }

  function legacyException(text) {
    const value = String(text || "");
    if (MapPeriodUi.regionForAddress(value)==='제주도') return "제주도";
    if (apartmentUnitReason(value)) return "아파트";
    if (/동선외|배송동선\s*맞지/.test(value)) return "배송동선 맞지않음";
    return "";
  }

  function parseNewArea(inputId) {
    return parseAreaBatchText($(inputId).value);
  }

  function parseAreaBatchText(value) {
    return NewAreaRequests.parseAreaInput(value,text=>MapPeriodUi.parseAreaInput(text,{addressOnly:newAreaWorkflow==='logistics'}));
  }

  function validNewAreaInput(value) {
    const text = String(value || "").trim();
    if (/^[SB]\d{3,}$/i.test(text)) return true;
    if (text.length < 5) return false;
    return /(서울|부산|대구|인천|광주|대전|울산|세종|경기|강원|충청|충북|충남|전라|전북|전남|경상|경북|경남|제주|(?:로|길|동|읍|면)\s*\d|\d{1,4}[-번길로동읍면가])/i.test(text);
  }

  function administrativeReference(point) {
    return Boolean(point?.administrativeArea ||
      (point?.coordinateAccuracy||point?.raw?.coordinateAccuracy)==='ADMINISTRATIVE_REFERENCE' ||
      /^(?:SGIS|KAKAO)_ADMINISTRATIVE_REFERENCE$/.test(point?.coordinateSource||point?.raw?.coordinateSource||''));
  }

  function displayOnlyRepresentative(row) {
    return row?.coordinateSource==='STAGE_REGISTERED_OFFICIAL' &&
      (row.coordinateAccuracy==='ADDRESS_APPROXIMATE'||row.coordinateAccuracy==='CAMPUS');
  }

  function newAreaCoordinate(row, {fixedOnly=false}={}) {
    if (!row||administrativeReference(row)) return null;
    const point = {...row};
    if (/^[A-Z]\d+$/.test(point.customerCode||'')) window.MapManualPins?.apply(point);
    applyUnifiedSearchCoordinateGuard(point);
    if (fixedOnly) {
      const source=point.coordinateSource||point.raw?.coordinateSource||'';
      if (point.virtual||point.searchTemporary||/(?:_TEMPORARY|_LIVE)$/.test(source)) return null;
    } else liveAddressLocations?.apply(point);
    const status = point.coordinateStatus || point.raw?.coordinateStatus;
    const lat = numberOrNull(point.lat), lng = numberOrNull(point.lng);
    if (['CONFLICT','UNVERIFIED','MISSING'].includes(status) || point.resolutionStatus === 'ADDRESS_CHANGED_REVIEW_REQUIRED' || lat === null || lng === null || lat < 33 || lat > 39.5 || lng < 124 || lng > 132) return null;
    point.lat=lat;point.lng=lng;
    return point;
  }

  function storedAreaMatches(address, batch) {
    const keys=value=>[...new Set([value,...NewAreaRequests.addressQueries(value,Phase2bUi.addressVariants)].map(normalizeSearchAddress).filter(Boolean))];
    if(!batch.storedAddresses){
      batch.storedAddresses=new Map();
      const stores=newAreaStoredCustomers(batch);
      for(const [code,store] of stores){
        if(!code)continue;
        const addresses=storeSearchAddresses(store);
        for(const key of new Set(addresses.filter(Boolean).flatMap(keys))){
          if(!batch.storedAddresses.has(key))batch.storedAddresses.set(key,new Map());
          batch.storedAddresses.get(key).set(code,store);
        }
      }
    }
    const matched=new Map();
    for(const key of keys(address))for(const [code,store] of batch.storedAddresses.get(key)||[])matched.set(code,store);
    return [...matched.values()];
  }

  function storeSearchAddresses(store) {
    const primary=store.address||store.customerAddress||store.basicAddress||store.latestAddress;
    if(store.addressChanged===true||store.resolutionStatus==='ADDRESS_CHANGED_REVIEW_REQUIRED')return [primary];
    return [primary,store.customerAddress,store.roadAddress||store.raw?.roadAddress,
      store.roadNameAddress||store.raw?.roadNameAddress,store.jibunAddress||store.raw?.jibunAddress];
  }

  function newAreaStoredCustomers(batch) {
    return batch.registered ||= new Map(newAreaRegistryRows().filter(newAreaRegistered)
      .map(row=>[row.customerCode||row.code,row]));
  }

  async function newAreaCustomerMatch(query, signal, batch) {
    if(signal?.aborted)throw signal.reason;
    if (!(window.kakaoGeocoder?.serverProxy||window.KAKAO_MAP_CONFIG?.addressLookupServerProxy) || !query) return null;
    const key=query.normalize('NFKC').toLowerCase().replace(/\s+/g,' ').trim();
    const local=batch.prefetched?.get(query)?.customer;
    if (!local&&!batch.customers.has(key)) batch.customers.set(key,fetchJson('/api/map-phase2b/private/customer-search',{
      channel:'new-area-customer-search:'+batch.requestId+':'+batch.customers.size,
      ttl:0,timeout:12000,signal:batch.signal||signal,headers:{'x-map-customer-query':encodeURIComponent(query),'x-map-search-scope':'new-area'}
    }).then(result=>{
      if (!Array.isArray(result.data)) throw Object.assign(Error('CUSTOMER_SEARCH_CONTRACT'),{code:'CUSTOMER_SEARCH_CONTRACT'});
      return result;
    }));
    const result=local||await batch.customers.get(key);
    if(signal?.aborted)throw Object.assign(Error('조회 취소'),{name:'AbortError'});
    const rows=result.data.filter(store=>/^[A-Z]\d{3,}$/.test(store.customerCode||'') && (store.matchedBy==='ADDRESS'||store.matchedBy==='CODE'));
    if(result.meta?.truncated || rows.length>1)return {candidates:rows};
    if(!rows.length)return null;
    return {...newAreaStoredCustomers(batch).get(rows[0].customerCode),...rows[0]};
  }

  async function judgeNewAreaRow(row, signal, batch = {customers:new Map(),queries:new Map(),blocked:null}) {
    if (row.inputAmbiguous) return {...row,decision:'검토',reason:'입력 열 확인 필요',evidence:'주소/고객명 열 또는 따옴표를 확인해 주세요.',nearby:[]};
    if (/^[A-Z]\d{3,}$/i.test(row.address.trim())) {
      const code=row.address.trim().toUpperCase();
      const store=newAreaStoredCustomers(batch).get(code)||await newAreaCustomerMatch(code,signal,batch);
      if (!store||store.candidates) return {...row,decision:'검토',reason:'고객코드 확인 필요',evidence:'기존 고객 조회에서 코드 미확인 · 코드 문자열 지오코딩 안 함',nearby:[]};
      row={...row,customerCode:code,address:store.address||row.address,customer:row.customer||store.customerName,addressRegion:store.addressRegion,actualDispatchCenter:window.MapLocationContract?.dispatchCenter(store)};
      const saved = newAreaCoordinate(store);
      if (saved) return judgeNewAreaPoint(row,saved,batch);
      if (store.coordinateStatus === 'CONFLICT' || store.raw?.coordinateStatus === 'CONFLICT') return {...row,decision:'검토',reason:'주소·좌표 재확인 필요',evidence:'기존 좌표 직접 수정에서 위치를 확인해 주세요.',nearby:[]};
      return {...row,decision:'검토',reason:'고객 주소·좌표 미확인',lookupStatus:'DEFERRED',nearby:[]};
    }
    const stored = storedAreaMatches(row.address,batch);
    if(stored.length){
      const name=normalizeSearchText(row.customer);
      const named=name?stored.filter(store=>normalizeSearchText(store.customerName)===name):[];
      const matched=named.length===1?named:stored;
      const located=matched.map(newAreaCoordinate).filter(Boolean);
      if(located.length===matched.length)return judgeNewAreaPoint(row,NewAreaRequests.singleStoredLocation(located),batch);
      return {...judgeNewAreaPoint({...row,...(matched.length===1?{customerCode:matched[0].customerCode}:{})},null),
        reason:'기존 고객 좌표 확인 필요',evidence:'저장 고객 주소 일치 · 검증 좌표 확인 필요'};
    }
    const selectedPoint=batch.selectedPoints?.get(row.address);
    if(selectedPoint)return judgeNewAreaPoint(row,selectedPoint,batch);
    if (!validNewAreaInput(row.address)) return judgeNewAreaPoint(row,null);
    const manual = (manualDraft?.stops() || []).filter(stop => stop.label === row.address).map(newAreaCoordinate).filter(Boolean);
    if (manual.length) return judgeNewAreaPoint(row,manual.length === 1 ? {...manual[0],coordinateSource:'MANUAL_WAYPOINT'} : {candidates:manual},batch);
    const queries=NewAreaRequests.addressQueries(row.address,Phase2bUi.addressVariants);
    if (!queries.length) return {...judgeNewAreaPoint(row,null),evidence:'검색용 기본주소 확인 필요 · 원문 보존'};
    let matched=null, customerError=null;
    try {
      for(const query of queries){matched=await newAreaCustomerMatch(query,signal,batch);if(matched)break;}
    } catch(error) {
      if(signal?.aborted||isSilentRequestError(error))throw error;
      customerError=error;
    }
    if(matched?.candidates)return judgeNewAreaPoint(row,matched);
    if(matched){
      const saved=newAreaCoordinate(matched);
      if(saved)return judgeNewAreaPoint({...row,customerCode:matched.customerCode},saved,batch);
      return {...judgeNewAreaPoint({...row,customerCode:matched.customerCode},null),reason:'기존 고객 좌표 확인 필요',evidence:'인증된 고객 주소 매칭 · 저장·수동 좌표 확인 필요 · 외부 좌표로 대체하지 않음'};
    }
    const official=await lookupOfficialAddress(row.address,signal,queries,batch.prefetched);
    if(official&&!official.verifiedAddressOnly)return judgeNewAreaPoint(row,official,batch);
    if(customerError)throw customerError;
    const blocked=batch.blocked||window.kakaoGeocoder?.blockedReason;
    if(blocked)throw Object.assign(Error(blocked),{code:blocked==='GEOCODE_DAILY_LIMIT'?blocked:'GEOCODE_AUTOMATICALLY_BLOCKED'});
    if (window.KAKAO_MAP_CONFIG?.allowExternalAddressLookup !== true) return {...judgeNewAreaPoint(row,official),evidence:official?.verifiedAddressOnly
      ?'공식 주소 일치 · 좌표 확인 후 직접 입력':NewAreaRequests.message({code:window.KAKAO_MAP_CONFIG?.addressLookupReason||'GEOCODING_DISABLED'})+' · 좌표 확인 후 직접 입력'};
    // Request-scoped reuse only. Neither the input nor response coordinates are persisted.
    const lookup = (batch.externalTail || Promise.resolve()).then(async () => {
      if (signal?.aborted) throw signal.reason;
      const hold = batch.blocked || window.kakaoGeocoder?.blockedReason;
      if (hold) throw Object.assign(Error(hold), {code:hold==='GEOCODE_DAILY_LIMIT'?hold:'GEOCODE_AUTOMATICALLY_BLOCKED'});
      try { return await geocodeAddress(row.address, signal, batch.queries); }
      catch (error) {
        if (NewAreaRequests.stopsExternal(error)) batch.blocked=error.code;
        throw error;
      }
    });
    batch.externalTail = lookup.catch(()=>{});
    return judgeNewAreaPoint(row, await lookup, batch);
  }

  function stageAddressBatchEnabled(){return archiveView;}

  function bindNewAreaDatedDispatch(parent,row) {
    const details=parent.querySelector?.('.areaDatedDispatch');
    if(!details)return;
    const render=async()=>{
      if(!details.open)return;
      const date=$('#newAreaApplyDate').value,generation=snapshotMeta?.sourceGeneration;
      const body=details.lastElementChild;
      body.textContent=!date?'적용일을 선택해 주세요.':!generation?'현재 지도 기준의 적용일 배차 미확인':date+' 확정 배차·배송완료 기록 조회 중';
      if(!date||!generation)return;
      const key=generation+'|'+date;
      if(newAreaDatedFlight?.key!==key){
        const flight={key};
        const params=new URLSearchParams({view:'day',date,generation});
        flight.task=fetchJson('/api/map-phase2b/private/stage-nearby-evidence?'+params,
          {channel:'area-dated-dispatch',timeout:12000}).catch(()=>{
            if(newAreaDatedFlight===flight)newAreaDatedFlight=null;
            return null;
          });
        newAreaDatedFlight=flight;
      }
      const evidence=await newAreaDatedFlight.task;
      if(!details.isConnected||!details.open||$('#newAreaApplyDate').value!==date||snapshotMeta?.sourceGeneration!==generation)return;
      const matches=evidence?.contract==='opsmap-nearby-dispatch-day-v1'&&evidence.date===date&&evidence.generation===generation&&Array.isArray(evidence.rows)
        ?evidence.rows.filter(item=>item.customerCode===row.nearestStoreCode):[];
      body.textContent=matches.length?date+' · '+matches.map(item=>MapPeriodUi.areaVehicleLabel(item)+
        ' · '+(item.completed?'배송완료 확인':'배송완료 미확인')).join(' / '):date+' · 이 매장의 확정 배차와 배송완료 미확인';
    };
    details.ontoggle=render;
    if(details.open)void render();
  }
  async function stageBatchAddressEvidence(rows,signal,requestId,timing){
    const generation=snapshotMeta?.sourceGeneration??null;
    const {inputs,indexes}=NewAreaRequests.batchAddressQueries(rows,Phase2bUi.addressVariants);
    const cache=NewAreaRequests.stageStoredAddressCache(generation,newAreaSourceVersion());
    const resolved=inputs.map(queries=>cache?.get(queries));
    const missing=inputs.flatMap((_,index)=>resolved[index]?[]:[index]);
    const storedHits=inputs.length-missing.length;
    if(timing)timing.storedHits=storedHits;
    for(let offset=0;offset<missing.length;offset+=120){
      const positions=missing.slice(offset,offset+120);
      const chunk=positions.map(index=>inputs[index]);
      if(timing)timing.requests++;
      const requestEvidence=()=>fetchJson('/api/map-phase2b/private/stage-address-evidence',{
        channel:'stage-address-batch:'+requestId,method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({generation,rows:chunk}),timeout:12000,signal,
        onHeaders:timing&&((headers)=>{
          const fields=/\b(session|total|opsmap-address-(?:read|index|match|recheck));dur=(\d+(?:\.\d+)?)/g;
          for(const [,name,value] of (headers.get('Server-Timing')||'').matchAll(fields)){
            timing.server[name]=(timing.server[name]||0)+Number(value);
          }
        })
      }).catch(error=>({error:error.code||error.message,status:error.status}));
      let result=await requestEvidence();
      if(!signal.aborted&&NewAreaRequests.storedAddressUnavailable(result)&&
         (snapshotMeta?.sourceGeneration??null)===generation){
        if(timing)timing.requests++;
        result=await requestEvidence();
      }
      if(signal.aborted)break;
      const error=result.error||((snapshotMeta?.sourceGeneration??null)!==generation?'STAGE_BATCH_GENERATION_CHANGED':
        result.generation!==generation||result.data?.length!==chunk.length?'STAGE_BATCH_UNAVAILABLE':null);
      if(error&&([401,403,409].includes(result.status)||error==='STAGE_BATCH_GENERATION_CHANGED')){
        cache?.clear();
        return indexes.map(index=>index<0?{status:'INVALID_ADDRESS'}:{error,httpStatus:result.status});
      }
      for(const [i,index] of positions.entries()){
        resolved[index]=error?{error,httpStatus:result.status}:result.data[i];
        if(!error)cache?.set(inputs[index],resolved[index]);
      }
    }
    if(storedHits&&!cache.isCurrent())resolved.fill({error:'STAFF_LOGIN_REQUIRED',httpStatus:401});
    return indexes.map(index=>index<0?{status:'INVALID_ADDRESS'}:resolved[index]);
  }
  async function stageSingleAreaEvidence(row,signal,requestId){
    const query=row.address.trim();
    const code=/^[A-Z]\d{3,}$/i.test(query);
    const address=unifiedAddressQuery(query)||/^\d{19}$/.test(query);
    const local=await findStoredSearchRows(query,{signal,address});
    if(signal.aborted)return null;
    if(local.length){
      const name=normalizeSearchText(row.customer);
      const named=name?local.filter(store=>normalizeSearchText(store.customerName)===name):[];
      const matches=named.length===1?named:local;
      const points=matches.map(store=>newAreaCoordinate(store,{fixedOnly:true})).filter(Boolean);
      if(points.length!==matches.length)return {status:'STORED_COORDINATE_UNVERIFIED'};
      const saved=NewAreaRequests.singleStoredLocation(points);
      return saved.candidates?{status:'OFFICIAL_ADDRESS_AMBIGUOUS',points:saved.candidates}:{status:'STORED',point:saved};
    }
    if(!address){
      if(code)return (await stageBatchAddressEvidence([row],signal,requestId))[0];
      return {status:'ADDRESS_NOT_MATCHED',state:'SOURCE_NOT_COVERED'};
    }
    try{
      const queries=NewAreaRequests.addressQueries(query,Phase2bUi.addressVariants);
      if(primaryStartup&&completeAddressRegion(query)&&queries.length===1&&
          window.KAKAO_MAP_CONFIG?.allowExternalAddressLookup===true&&!NewAreaRequests.temporaryPoint(query)){
        const generation=snapshotMeta?.sourceGeneration??null;
        const combined=await NewAreaRequests.stageAddress(query,generation,{signal,external:'resolve'});
        if(combined?.customerCodes?.length&&currentStageSearchCustomers(combined.customerCodes).length!==combined.customerCodes.length)
          return {status:'STORED_COORDINATE_UNVERIFIED'};
        if(combined?.state==='EXTERNAL_VERIFIED'||combined?.external){
          const {documents,resolution}=combined.external??{};
          const point=interactiveProviderPoint({rows:documents,resolution},true);
          if(point?.candidates)return {status:'OFFICIAL_ADDRESS_AMBIGUOUS',points:point.candidates};
          if(point)return {status:'OFFICIAL',state:'EXTERNAL_VERIFIED',point};
          // The protected request already consulted the provider for this input.
          return {...combined,status:combined.status==='ADDRESS_NOT_MATCHED'?'EXTERNAL_ADDRESS_REVIEW':combined.status};
        }
        if(combined&&combined.state!=='LOOKUP_BLOCKED')return combined;
        if(combined?.state==='LOOKUP_BLOCKED')return {...combined,status:'EXTERNAL_ADDRESS_REVIEW'};
      }
      const saved=(await stageBatchAddressEvidence([row],signal,requestId))[0];
      if(!saved&&!signal.aborted)return {status:'INVALID_ADDRESS'};
      if(saved?.customerCodes?.length&&currentStageSearchCustomers(saved.customerCodes).length!==saved.customerCodes.length){
        return {status:'STORED_COORDINATE_UNVERIFIED'};
      }
      if(signal.aborted)return saved;
      if(saved?.status!=='ADDRESS_NOT_MATCHED'||!unifiedAddressQuery(query))return saved;
      const temporary=NewAreaRequests.temporaryPoint(query);
      if(temporary)return {status:'OFFICIAL',point:temporary};
      return saved;
    }catch(error){return {error:error.code||error.message,httpStatus:error.status};}
  }
  function preferVerifiedDecisionBuilding(row,evidence,logistics) {
    const official=logistics&&evidence?.status==='OFFICIAL'&&evidence.point?.coordinateSource==='OFFICIAL_PUBLIC_BUILDING';
    const eligible=NewAreaRequests.canSupplementDecisionAddress(evidence)||evidence?.status==='ADDRESS_AMBIGUOUS'||
      logistics&&['OFFICIAL_ADDRESS_AMBIGUOUS','ADDRESS_NOT_MATCHED'].includes(evidence?.status);
    if(!newAreaLocality||row.inputAmbiguous||evidence?.error||!(eligible||official))return evidence;
    const queries=[...new Set([row.address,evidence?.officialRoad,evidence?.officialLot]
      .filter(Boolean).flatMap(text=>NewAreaRequests.decisionAddressQueries(text,Phase2bUi.addressVariants)))];
    const points=new Map();
    for(const query of queries){
      const point=newAreaLocality.verifiedQueryBuilding(query);
      if(point)points.set(point.lat+','+point.lng,point);
    }
    const outsideLocalIndex=evidence?.status==='ADDRESS_NOT_MATCHED'&&evidence.state==='SOURCE_NOT_COVERED';
    if(!points.size&&logistics&&(outsideLocalIndex||['ADDRESS_AMBIGUOUS','OFFICIAL_ADDRESS_AMBIGUOUS'].includes(evidence?.status))){
      const options=queries.map(query=>newAreaLocality.verifiedQueryBuildingOptions(query)).filter(Boolean);
      if(options.length&&options.every(option=>JSON.stringify(option)===JSON.stringify(options[0]))){
        const building=options[0];
        return {...evidence,...(outsideLocalIndex&&{status:'OFFICIAL_ADDRESS_AMBIGUOUS',state:'CANDIDATE_REVIEW',
          points:building.points.map(point=>({...point,address:building.road}))}),logisticsBuildingOptions:building};
      }
    }
    if(points.size!==1)return evidence;
    const point=points.values().next().value;
    if(official&&(!point.officialLot||point.lat!==evidence.point.lat||point.lng!==evidence.point.lng))return evidence;
    return {...evidence,status:'OFFICIAL',state:'OFFICIAL_VERIFIED',point};
  }

  function logisticsRegistrationChunks(items,queriesFor) {
    const chunks=[], encoder=new TextEncoder();
    // The protected endpoint accepts up to 100 groups and a 128 KiB JSON body.
    let entries=[], bytes=encoder.encode('{"groups":[]}').length;
    for(const item of items){
      const queries=queriesFor(item);
      const needed=encoder.encode(JSON.stringify(queries)).length+1;
      if(entries.length===100||entries.length&&bytes+needed>120*1024){
        chunks.push(entries);
        entries=[];
        bytes=encoder.encode('{"groups":[]}').length;
      }
      entries.push({item,queries});
      bytes+=needed;
    }
    if(entries.length)chunks.push(entries);
    return chunks;
  }

  function areaProviderInput(row,evidence) {
    const address=NewAreaRequests.decisionAddressInput(row.address);
    const queries=[...new Set([address,evidence?.officialRoad,evidence?.officialLot]
      .filter(Boolean).flatMap(text=>NewAreaRequests.decisionAddressQueries(text,Phase2bUi.addressVariants)))].slice(0,4);
    const keyword=row.inputKind==='UNPARSED'&&address.length>=2&&address.length<=200&&/[가-힣a-z]/i.test(address);
    const missing=NewAreaRequests.canSupplementDecisionAddress(evidence);
    if(!(missing||keyword&&evidence?.status==='INVALID_ADDRESS')||(!queries.length&&!keyword)||
        queries.some(query=>query.length>200))return null;
    return {address,queries:queries.length?queries:[address]};
  }

  function areaProviderPlan({address,queries}) {
    const usePlace=window.KAKAO_MAP_CONFIG?.allowExternalPlaceLookup===true;
    const aliases=unifiedAddressQuery(address)?queries:[];
    return {addresses:aliases.filter(query=>query.length>=8||!usePlace),
      place:usePlace?(aliases[0]||address):null};
  }

  function areaAddressChunks(plans) {
    const batches=[];
    let chunk=[];
    for(const plan of plans){
      if(chunk.length===12||new TextEncoder().encode(JSON.stringify({areaBatch:[...chunk,plan]})).length>3800){
        batches.push(chunk);
        chunk=[];
      }
      chunk.push(plan);
    }
    if(chunk.length)batches.push(chunk);
    return batches;
  }

  function areaAddressTransport(signal,requestId,record,enabled=()=>true) {
    let sequence=0, stopped=null;
    return async function read(plans,deliver) {
      for(const chunk of areaAddressChunks(plans)){
        if(signal.aborted||!enabled())stopped??={error:'STAGE_ADDRESS_CANCELLED'};
        if(stopped){
          for(const plan of chunk)deliver(plan,stopped);
          continue;
        }
        const start=performance.now();
        let result;
        try{
          result=await fetchJson('/api/map-phase2b/private/address-lookup',{
            channel:'new-area-provider:'+requestId+':'+sequence++,method:'POST',signal,timeout:25000,
            headers:{'Content-Type':'application/json'},body:JSON.stringify({areaBatch:chunk})
          });
          if(result?.ok!==true||!Array.isArray(result.rows)||result.rows.length!==chunk.length)
            throw Object.assign(Error('GEOCODER_FAILED'),{code:'GEOCODER_FAILED'});
        }catch(error){
          stopped={error:error.code||'GEOCODER_FAILED',status:error.status,providerHttp:error.providerHttp};
        }
        record(performance.now()-start,result?.requests??0);
        chunk.forEach((plan,index)=>deliver(plan,stopped??result.rows[index]));
        if(!stopped)stopped=result.rows.find(row=>row?.error&&(
          [401,403,429].includes(row.status)||[401,403,429].includes(row.providerHttp)||
          NewAreaRequests.stopsExternal({code:row.error})||row.error==='GEOCODE_RETRY_COOLDOWN'))??null;
      }
    };
  }

  function areaProviderResult(result) {
    if(!result)return null;
    if(result.error)throw Object.assign(Error(result.error),{code:result.error,status:result.status,providerHttp:result.providerHttp});
    if(result.data?.status==='ZERO_RESULT'){
      const failures={MULTIPLE_CANDIDATES:'GEOCODER_MULTIPLE_CANDIDATES',TRUNCATED:'GEOCODER_RESULT_TRUNCATED',
        ADDRESS_OR_COORDINATE_MISMATCH:'GEOCODER_ADDRESS_MISMATCH',INVALID_RESPONSE:'GEOCODER_INVALID_RESPONSE'};
      const code=failures[result.data.resolution?.kind];
      if(code)throw Object.assign(Error(code),{code,status:200});
      return null;
    }
    return interactiveProviderPoint({rows:result.data?.documents,resolution:result.data?.resolution},result.mode==='address');
  }

  function preloadAreaAddresses(inputs,signal,requestId,record) {
    const plans=new Map();
    const key=input=>JSON.stringify(areaProviderPlan(input));
    for(const input of inputs){
      const plan=areaProviderPlan(input);
      if(plan.addresses.length||plan.place)plans.set(key(input),plan);
    }
    const replies=new Map();
    const read=areaAddressTransport(signal,requestId,record);
    const completion=read(plans.values(),(plan,result)=>replies.set(JSON.stringify(plan),result));
    return async(address,queries)=>{
      await completion;
      if(signal.aborted)throw signal.reason;
      return areaProviderResult(replies.get(key({address,queries})));
    };
  }

  function preloadLogisticsAddresses(inputs,signal,requestId,record,enabled) {
    const key=input=>JSON.stringify(areaProviderPlan(input));
    const pending=new Map(), replies=new Map();
    const read=areaAddressTransport(signal,requestId,record,enabled);
    for(const input of inputs){
      const plan=areaProviderPlan(input), id=key(input);
      if(pending.has(id))continue;
      let resolve;
      const promise=new Promise(done=>{resolve=done;});
      const remaining=plan.addresses.map(address=>({addresses:[address],place:null}));
      if(plan.place)remaining.push({addresses:[],place:plan.place});
      pending.set(id,{remaining,promise,resolve});
    }
    // Each fallback wave advances only after a proven empty address reply.
    // Responses, including empty ones, are shared only inside this batch.
    const lookupKey=plan=>(plan.place?'place:':'address:')+
      (plan.place||plan.addresses[0]).normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
    void (async()=>{
      let waiting=[...pending.values()];
      while(waiting.length){
        const groups=new Map(), next=[];
        for(const job of waiting){
          const plan=job.remaining.shift();
          if(!plan){job.resolve(null);continue;}
          const id=lookupKey(plan);
          if(!groups.has(id))groups.set(id,{plan,jobs:[]});
          groups.get(id).jobs.push(job);
        }
        function distribute(plan,result){
          const id=lookupKey(plan);
          replies.set(id,result);
          for(const job of groups.get(id).jobs){
            // Address-only plans return null for a conclusive zero result.
            if(!result&&job.remaining.length)next.push(job);
            else job.resolve(result);
          }
        }
        const queries=[];
        for(const [id,{plan}] of groups){
          if(replies.has(id))distribute(plan,replies.get(id));
          else queries.push(plan);
        }
        await read(queries,distribute);
        waiting=next;
      }
    })().catch(()=>{
      for(const job of pending.values())job.resolve({error:'GEOCODER_FAILED'});
    });
    return async(address,queries)=>{
      const result=await pending.get(key({address,queries}))?.promise;
      if(signal.aborted)throw signal.reason;
      return areaProviderResult(result);
    };
  }

  async function judgeStoredBatchAreaRow(row,evidence,batch){
    const input=batch.lookupAddress&&areaProviderInput(row,evidence);
    if(!input)return judgeStageAreaRow(row,evidence,batch);
    try {
      const point=await batch.lookupAddress(input.address,input.queries);
      if(point?.candidates)return judgeStageAreaRow(row,{status:'OFFICIAL_ADDRESS_AMBIGUOUS',points:point.candidates},batch);
      if(point)return judgeStageAreaRow(row,{status:'OFFICIAL',state:'EXTERNAL_VERIFIED',point},batch);
      return judgeStageAreaRow(row,evidence,batch);
    } catch(error) {
      if(batch.signal.aborted)throw error;
      return judgeStageAreaRow(row,{error:error?.code||'GEOCODER_FAILED',httpStatus:error?.status,
        providerHttp:error?.providerHttp},batch);
    }
  }

  function judgeStageAreaRow(row,evidence,batch){
    const status=evidence?.status;
    if(evidence?.point&&['STORED','OFFICIAL'].includes(status)){
      const resolved=judgeNewAreaPoint(row,evidence.point,batch);
      return {...resolved,lookupState:resolved.lookupStatus==='SUCCESS'?(evidence.state??resolved.lookupState):'CANDIDATE_REVIEW'};
    }
    const error=evidence?.error;
    const http=evidence?.httpStatus;
    const messages={STAGE_BATCH_GENERATION_EXPIRED:'지도 자료를 다시 불러온 뒤 조회해 주세요.',STAGE_BATCH_GENERATION_CHANGED:'지도 자료가 바뀌었습니다. 새로고침 후 다시 조회해 주세요.',
      CUSTOMER_CODE_NOT_FOUND:'저장 자료에서 고객코드 미확인',STORED_COORDINATE_UNVERIFIED:'저장 고객 확인 · 좌표 검증 필요',
      ADDRESS_NOT_MATCHED:'현재 연결된 자료에서 주소 위치를 찾지 못했습니다.',ADDRESS_AMBIGUOUS:'주소에 연결된 저장 위치가 여러 곳입니다',
      INVALID_ADDRESS:'주소 입력 확인 필요',OFFICIAL_COORDINATE_UNVERIFIED:'공식 주소 확인 · 좌표 검증 필요',
      OFFICIAL_ADDRESS_INDEX_UNAVAILABLE:'공식 주소 자료를 사용할 수 없습니다',OFFICIAL_ADDRESS_UNAVAILABLE:'공식 주소 조회 실패',
      STORED_REGISTRY_UNAVAILABLE:'저장 매장 자료 복원 중 · 다시 조회해 주세요',EXTERNAL_ADDRESS_REVIEW:'외부 주소 위치 확인 필요',
      REQUEST_TIMEOUT:'저장 주소 조회 시간 초과',STAGE_BATCH_UNAVAILABLE:'저장 주소 자료 조회 실패'};
    const candidates=['ADDRESS_AMBIGUOUS','OFFICIAL_ADDRESS_AMBIGUOUS'].includes(status)?evidence.points?.map(point=>({
      ...point,coordinateSource:point.coordinateSource||(status==='ADDRESS_AMBIGUOUS'?'STAGE_PRESERVED_COORDINATE':'OFFICIAL_PUBLIC_BUILDING')
    })):null;
    const providerUnavailable=NewAreaRequests.addressProviderUnavailable({code:error});
    const blocked=evidence?.state==='LOOKUP_BLOCKED'||[401,403,429].includes(http)||[401,403,429].includes(evidence?.providerHttp)||
      !providerUnavailable&&NewAreaRequests.stopsExternal({code:error});
    const failed=!blocked&&(evidence?.state==='LOOKUP_FAILED'||!!error||
      ['OFFICIAL_ADDRESS_INDEX_UNAVAILABLE','OFFICIAL_ADDRESS_UNAVAILABLE','STORED_REGISTRY_UNAVAILABLE'].includes(status)||!status);
    const reason=http===401?'직원 로그인 필요':http===403?'주소 조회 권한 없음':
      blocked?NewAreaRequests.message({code:error||evidence?.externalBlockedReason||'GEOCODING_DISABLED'}):
      messages[error||status]||(candidates?'주소 위치 후보 확인 필요':NewAreaRequests.message({code:error||status}));
    const pending=judgeNewAreaPoint(row,candidates?{candidates}:null);
    const hint=['INVALID_ADDRESS','ADDRESS_NOT_MATCHED'].includes(status)?' · '+NewAreaRequests.addressFailureHint(row.address,Phase2bUi.addressVariants):'';
    const restriction=evidence?.externalBlockedReason?' · '+NewAreaRequests.message({code:evidence.externalBlockedReason}):'';
    return {...pending,reason:pending.decision==='X'?pending.reason:reason,evidence:(pending.decision==='X'?pending.evidence+' · ':'')+(http?`${reason} · HTTP ${http}`:reason)+hint+restriction,
      lookupStatus:failed?'FAILED':blocked?'LIMIT':'DEFERRED',
      lookupState:failed?'LOOKUP_FAILED':blocked?'LOOKUP_BLOCKED':evidence?.state||
        (candidates||['STORED_COORDINATE_UNVERIFIED','OFFICIAL_COORDINATE_UNVERIFIED','INVALID_ADDRESS'].includes(status)?'CANDIDATE_REVIEW':'SOURCE_NOT_COVERED'),
      lookupError:failed,lookupHttpStatus:http,officialRoad:evidence?.officialRoad,officialLot:evidence?.officialLot,
      ...(evidence?.logisticsBuildingOptions&&{logisticsBuildingOptions:evidence.logisticsBuildingOptions})};
  }
  let newAreaRegistryMemo=null,newAreaLocationsMemo=null,newAreaEvidenceMemo=null,newAreaFullRegistry=null,areaCoordinateRevision=0;
  let newAreaLocality=null,newAreaLocalityLoad=null;
  function prepareNewAreaLocality(){
    if(!usesNightDispatchOperating()||!stageRegistrationOnly())return null;
    if(newAreaLocality)return Promise.resolve(newAreaLocality);
    if(newAreaLocalityLoad)return newAreaLocalityLoad.task;
    const controller=new AbortController(), flight={controller};
    newAreaLocalityLoad=flight;
    flight.task=(async()=>{
        const url=new URL('assets/new-area-localities-v1.json.gz?v=20261212-area-five-verified',location.href);
      const response=await fetch(url,{credentials:'same-origin',signal:AbortSignal.any([controller.signal,AbortSignal.timeout(15000)])});
      if(!response.ok||!response.body)return null;
      const body=response.body.pipeThrough(new DecompressionStream('gzip'));
      const result=MapPeriodUi.prepareAreaLocalityEvidence(await new Response(body).json());
      if(!result||newAreaLocalityLoad!==flight||controller.signal.aborted)return null;
      newAreaLocality=result;newAreaLocationsMemo=newAreaEvidenceMemo=null;
      return result;
    })().catch(()=>null).finally(()=>{if(newAreaLocalityLoad===flight)newAreaLocalityLoad=null;});
    return flight.task;
  }
  function newAreaRegistered(row) {
    return row.customerRegistryStatus!=='DELETED'&&!row.deliveryOnly&&!row.raw?.deliveryOnly;
  }

  function logisticsExactMatch(row,resolved,targeted) {
    if(!recentOperationsReport?.latest||row.inputAmbiguous||resolved?.lookupState==='USER_SELECTED_LOCATION')return null;
    const query=row.address.trim();
    const code=/^[A-Z]\d{3,}$/i.test(query)?query.toUpperCase():null;
    const input=Phase2bUi.parseAddress(query);
    if(!code&&!input.base)return null;
    if(targeted&&!targeted.complete)return {conflict:true,reason:'동일 주소의 등록 매장 후보를 모두 확인하지 못했습니다.'};
    const keys=[query,resolved?.resolvedAddress,resolved?.officialRoad,resolved?.officialLot]
      .filter(address=>address&&Phase2bUi.parseAddress(address).base)
      .map(normalizeSearchAddress);
    const index=code||targeted?null:getSearchIndex();
    const candidates=targeted?.rows??(code?[code]:[...new Set(keys.flatMap(key=>[...(index.byAddress.get(key)||[])]))]);
    let store=null,registeredMatches=0,addressConflict=false;
    for(const entry of candidates){
      const candidate=typeof entry==='string'?entry:entry.customerCode;
      const current=typeof entry==='string'?currentSearchStore(candidate,index?.records.get(candidate)?.row):entry;
      if(!current||!newAreaRegistered(current)||customerRegistry?.isRetired?.(candidate))continue;
      const aliases=storeSearchAddresses(current);
      if(!aliases[0]||!code&&!aliases.some(address=>address&&keys.includes(normalizeSearchAddress(address))))continue;
      const detail=Phase2bUi.parseAddress(aliases[0]).details||current.detailAddress||current.raw?.detailAddress;
      if(!code&&input.details&&normalizeSearchText(input.details)!==normalizeSearchText(detail))continue;
      if(current.addressChanged||current.searchAddressConflict||current.resolutionStatus==='ADDRESS_CHANGED_REVIEW_REQUIRED'){
        addressConflict=true;
        continue;
      }
      registeredMatches++;
      if(!recentOperationsReport.latest.has(candidate))continue;
      store={row:current,customerCode:candidate,customerName:current.customerName,address:aliases[0],
        center:registrationCenter(current,stageRegistrationOnly())};
    }
    if(registeredMatches>1)return {conflict:true,reason:'동일 주소의 등록 매장 '+registeredMatches+'곳 확인 필요'};
    if(addressConflict)return {conflict:true,reason:'등록 매장의 주소 변경 또는 주소 불일치 확인 필요'};
    return store;
  }

  function newAreaRegistryRows() {
    const version=customerRegistry?.currentVersion();
    if(!version)return latestSnapshotRows;
    if(usesNightDispatchOperating()&&stageRegistrationOnly()&&state.mode==='BASE_60D')return allStores;
    // Reuse the unfiltered map registration projection, including verified
    // current coordinates and its address-change safeguards.
    const current=stageRegistrationOnly(),source=current?generalRegistryRows:latestSnapshotRows;
    if(newAreaRegistryMemo?.version!==version||newAreaRegistryMemo.source!==source){
      newAreaRegistryMemo={version,source,rows:current?[...source.values()]:customerRegistry.merge(source)};
    }
    return newAreaRegistryMemo.rows;
  }

  function prepareNewAreaDispatch(exactCodes=[]) {
    const authenticated=document.body.dataset.mapStaffState==='authenticated';
    const missingExact=exactCodes.filter(code=>!baseVehicles.has(code));
    if(baseVehicleRequest)return authenticated&&missingExact.length?loadBaseVehicles(missingExact):baseVehicleRequest;
    if(!authenticated)return null;
    const codes=(usesNightDispatchOperating()?newAreaLocations().locationRows:newAreaRegistryRows()).map(row=>row.customerCode||row.code)
      .filter(code=>/^[A-Z]\d+$/.test(code)&&!baseVehicles.has(code)&&!baseVehicleExtraCodes.has(code));
    const missing=missingExact.length?[...new Set([...codes,...missingExact])]:codes;
    return missing.length?loadBaseVehicles(missing):null;
  }

  window.addEventListener('map-coordinate-updated',()=>{
    newAreaLocationsMemo=newAreaEvidenceMemo=areaViewportIndex=null;
    areaCoordinateRevision++;
    if(searchNeighborhood&&state.map&&dateReady){
      if(usesNightDispatchOperating())void loadBaseMap({viewportOnly:true});
      else renderStops(state.currentRows,{viewportOnly:true});
      if(temporaryDetailPoint)renderSearchTemporaryNearby(temporaryDetailPoint);
    }
  });
  function decisionWindowReady(){
    return recentOperationsState==='ready'&&window.MapRecentOperations.decisionWindowReady(recentOperationsReport);
  }
  function newAreaLocations() {
    const registry=newAreaRegistryRows();
    const version=newAreaSourceVersion(),generation=snapshotMeta?.sourceGeneration;
    // The full projection confirms membership for the same registry version.
    // Refresh the next comparison index without cancelling an active batch.
    const registryProof=newAreaFullRegistry;
    if((generation||usesNightDispatchOperating())&&newAreaLocationsMemo?.version===version&&
        newAreaLocationsMemo.registry===registry&&newAreaLocationsMemo.registryProof===registryProof)return newAreaLocationsMemo.locations;
    const current=stageRegistrationOnly(),operating=usesNightDispatchOperating();
    const registeredRows=operating?nightOperatingRows(registry):registry.filter(newAreaRegistered);
    const locationRows=[],missingEnvelopes=new Map(),unlocatedStores=new Map();
    let unlocatedRegion=0,unlinkedCustomers=0;
    const centers=Object.create(null),totals={registered:0,verifiedCoordinates:0,representatives:0,compared:0};
    for(const store of registeredRows){
      const code=store.customerCode||store.code;
      if(!code)continue;
      const center=registrationCenter(store,current)||'unknown';
      const counts=centers[center]||={registered:0,verifiedCoordinates:0,representatives:0,compared:0};
      counts.registered++;
      totals.registered++;
      const registered=store.customerCode===code&&store.customerName
        ?store:{...store,customerCode:code,customerName:store.customerName||store.name||''};
      const representative=displayOnlyRepresentative(registered);
      if(representative&&current&&hasVerifiedStageStorePoint(registered)){
        counts.representatives++;
        totals.representatives++;
      }
      const mapPoint=representative?null:current?(hasVerifiedStageStorePoint(registered)?registered:null):
        newAreaCoordinate(registered,{fixedOnly:true});
      // Lazily loaded building evidence is for comparison, not a published map pin.
      const point=mapPoint||(operating&&current?newAreaLocality?.verifiedBuilding(registered):null);
      if(!point){
        const box=operating&&current&&(newAreaLocality?newAreaLocality.forStore(registered):MapPeriodUi.areaMissingLocationEnvelope(registered.address));
        if(box)missingEnvelopes.set(box,(missingEnvelopes.get(box)||0)+1);
        else unlocatedRegion++;
        if(operating&&current)unlocatedStores.set(code,{registered,box});
        continue;
      }
      if(mapPoint){
        counts.verifiedCoordinates++;
        totals.verifiedCoordinates++;
      }
      counts.compared++;
      totals.compared++;
      locationRows.push(point);
    }
    const locationIndex=MapPeriodUi.spatialIndex(locationRows);
    const dispatchCoverageComplete=!operating||decisionWindowReady();
    if(operating&&recentOperationsReport&&recentOperationsReport.latest.size!==registeredRows.length){
      const registeredCodes=new Set(registeredRows.map(row=>row.customerCode||row.code));
      // Only an installed full national projection establishes absence from the
      // registered-store universe. Keep these codes in the dispatch report.
      const confirmedRegistry=nationalRegistryPublished()&&newAreaFullRegistry?.generation===generation&&
        newAreaFullRegistry?.version===customerRegistry.currentVersion()&&
        (newAreaFullRegistry.scope!=='OPERATING'||newAreaFullRegistry.dispatchVersion===recentOperationsReport.version)
        ?newAreaFullRegistry.codes:null;
      for(const code of recentOperationsReport.latest.keys()){
        if(!registeredCodes.has(code)&&!customerRegistry?.isRetired(code)&&(!confirmedRegistry||confirmedRegistry.has(code)))unlinkedCustomers++;
      }
    }
    const sourceComplete=Boolean(generation&&(!archiveView||nationalRegistryPublished())&&dispatchCoverageComplete&&
      locationIndex.byCode.size===locationRows.length);
    const locationCoverageComplete=Boolean(sourceComplete&&!unlocatedRegion&&!unlinkedCustomers&&
      (operating||locationRows.length)&&locationIndex.byCode.size===registeredRows.length);
    const locations={locationRows:locationIndex.valid,locationIndex,locationCoverageComplete,centers,totals,
      ...(operating&&current&&{localCoverage:{dispatchComplete:sourceComplete,missingEnvelopes,unlocatedRegion,unlinkedCustomers},unlocatedStores})};
    if(generation||operating)newAreaLocationsMemo={version,registry,registryProof,locations};
    return locations;
  }

  function newAreaEvidence() {
    const generation=snapshotMeta?.sourceGeneration;
    const source=baseVehicleMeta, memo=newAreaEvidenceMemo;
    let locations=newAreaLocations();
    // The area workflow alone excludes stopped and expired stores from the comparison index.
    if(usesNightDispatchOperating()&&recentOperationsReport){
      const area=newAreaWorkflow==='area';
      const report=recentOperationsReport;
      const end=Date.parse(report.expectedEndDate||report.endDate);
      const active=row=>{
        // Dedicated deliveries remain searchable, but cannot establish network coverage.
        const fixed=baseVehicles.get(row.customerCode);
        if(window.MapFixedDeliveryWeekdays.isDedicatedRoute(fixed?.baseVehicle||row.baseVehicle))return false;
        if(!area)return true;
        const date=Date.parse(report.latest.get(row.customerCode));
        return date<=end&&date>end-90*86400000&&
          !['DELETED','INACTIVE','CLOSED'].includes(row.customerRegistryStatus)&&
          row.geocodeStatus!=='INACTIVE'&&row.lifecycle!=='INACTIVE'&&row.raw?.lifecycle!=='INACTIVE'&&
          !/\[(?:폐점|중단)\]|^\s*\((?:폐점|중단)\)/.test(row.customerName||'');
      };
      if(locations.areaScope?.report!==report||locations.areaScope.area!==area||
         locations.areaScope.master!==baseVehicles){
        const rows=locations.locationRows.filter(active);
        const missing=new Map(),unlocatedStores=new Map();
        let unlocatedRegion=0;
        for(const [code,{registered,box}] of locations.unlocatedStores||[]){
          if(!active(registered))continue;
          const bound=area?newAreaLocality?.verifiedStoreBuildingBounds?.(registered)||box:box;
          if(bound)missing.set(bound,(missing.get(bound)||0)+1);else unlocatedRegion++;
          unlocatedStores.set(code,{registered,box:bound});
        }
        locations.areaScope={report,area,master:baseVehicles,centers:locations.centers,locationRows:rows,locationIndex:rows.length===locations.locationRows.length
          ?locations.locationIndex:MapPeriodUi.spatialIndex(rows),unlocatedStores,
          localCoverage:locations.localCoverage&&{...locations.localCoverage,missingEnvelopes:missing,unlocatedRegion},
          locationCoverageComplete:locations.locationCoverageComplete};
      }
      locations=locations.areaScope;
    }
    if(generation&&memo?.locations===locations&&memo.source===source&&memo.assignments===baseVehicles)return memo.evidence;
    const dispatchByCode=new Map();
    const lookup=baseVehicles;
    const dispatchFor=code=>{
      if(dispatchByCode.has(code))return dispatchByCode.get(code);
      const assignment=lookup.get(code);
      if(assignment?.baseVehicleSource!=='FIXED_DISPATCH_PRIMARY'||!['VERIFIED_MASTER','UNASSIGNED'].includes(assignment.baseVehicleState))
        return null;
      const byVehicle=new Map();
      const primary=normalizeVehicle(assignment.baseVehicle);
      if(/^(?:(?:용|척)?\d+)$/.test(primary))byVehicle.set(primary,0);
      const schedule=window.MapFixedDeliveryWeekdays?.fixedDeliveryWeekdays(assignment,{source});
      schedule?.byDay.forEach(({route,key},index)=>{
        if(route&&(key!=='Sun'||!locations.report))byVehicle.set(route,(byVehicle.get(route)||0)|(1<<(key==='Sun'?0:index+1)));
      });
      const assignments=[];
      for(const [vehicle,mask] of byVehicle){
        assignments.push({vehicle,weekdays:Phase2bUi.observedWeekdays(mask)});
      }
      const result={assignments,baseVehicle:primary,state:assignment.baseVehicleState};
      dispatchByCode.set(code,result);
      return result;
    };
    const evidence={...locations,assignments:lookup,source,dispatchFor,
      dispatchCheckedAt:source?.checkedAt||'',dispatchStale:source?.stale!==false||!!source?.lastError,dispatchFacts:new Map()};
    if(generation)newAreaEvidenceMemo={locations,source,assignments:baseVehicles,evidence};
    return evidence;
  }

  function newAreaDispatchFacts(point,nearestCode,evidence) {
    const {dispatchFor,dispatchCheckedAt,dispatchStale,locationIndex,assignments,source,locationCoverageComplete,dispatchFacts}=evidence;
    const key=point.lat+'|'+point.lng+'|'+(nearestCode||'');
    const saved=dispatchFacts.get(key);
    if(saved)return saved;
    const assigned=dispatchFor(nearestCode);
    const localComplete=evidence.localCoverage?MapPeriodUi.areaLocationCoverage(point,evidence.localCoverage).complete:locationCoverageComplete;
    const nearby=window.MapFixedDeliveryWeekdays?.nearbyFixedDeliveryWeekdays(point,locationIndex,assignments,{source,locationCoverageComplete:localComplete});
    const latitudePadding=0.5/109;
    const longitudePadding=latitudePadding/Math.cos((Math.abs(point.lat)+latitudePadding)*Math.PI/180);
    const bounds={south:point.lat-latitudePadding,north:point.lat+latitudePadding,
      west:point.lng-longitudePadding,east:point.lng+longitudePadding};
    const nearbyRegistered=locationIndex.query(bounds).flatMap(row=>{
      const distance=distanceKm(point,row);
      return distance<=0.5?[{customerCode:row.customerCode,customerName:row.customerName,
        baseVehicle:dispatchFor(row.customerCode)?.baseVehicle,distance}]:[];
    }).sort((a,b)=>a.distance-b.distance||a.customerCode.localeCompare(b.customerCode));
    const facts={nearestDispatch:assigned?.assignments||[],nearestBaseVehicle:assigned?.baseVehicle||'',
      nearestDispatchLabel:assigned?.state==='UNASSIGNED'?'미배정':'미확인',
      storeCounts:locationIndex.valid.length?{0.5:nearbyRegistered.length}:null,
      nearbyRegistered:locationIndex.valid.length?nearbyRegistered:null,dispatchCheckedAt,dispatchStale,
      fixedNearbyWeekdays:nearby?.days||[],fixedNearbyWeekdayState:nearby?.status||'UNKNOWN',
      fixedNearbyWeekdaysStale:nearby?.stale===true};
    if(evidence.report){
      // The same fixed master used by logistics, but only the 500 m index and Mon–Sat.
      const centers=new Map(),notes=[];
      for(const item of nearbyRegistered){
        const code=item.customerCode, store=locationIndex.byCode.get(code);
        const assignment=assignments.get(code);
        const center=assignment?.baseVehicleGroup;
        const registered=store.raw?.centerGroup||store.centerGroup;
        const label=({osan:'오산',yeongnam:'영남',honam:'호남'})[center];
        const prefix=code+' '+(item.distance*1000).toFixed(1)+'m'+(store.comparisonSource?' (이번 조회 주소 일치)':'');
        if(!label||registered&&registered!==center||dispatchStale||assignment?.baseVehicleStale||
           assignment?.baseVehicleState!=='VERIFIED_MASTER'||!evidence.report.latest.has(code)){
          notes.push(prefix+' '+(registered&&registered!==center?'센터 불일치':'현행 기준호차 확인 필요'));
          continue;
        }
        const routes=new Map();
        for(const day of nearby?.byDay||[]){
          if(day.key==='Sun')continue;
          const route=day.stores.find(s=>s.customerCode===code&&s.center===center)?.route;
          if(!/^[1-9]\d*$/.test(route||''))continue;
          if(!centers.has(center))centers.set(center,new Set());
          centers.get(center).add(day.label);
          routes.set(route,(routes.get(route)||'')+day.label);
        }
        const summary=[...routes].map(([route,days])=>route+'호 '+days).join(', ');
        notes.push(prefix+' '+label+' '+(summary||'정규 배송요일 확인 필요'));
      }
      const scope=centers.size===1?[...centers.keys()][0]:null;
      facts.fixedNearbyWeekdays=[...'월화수목금토'].filter(d=>centers.get(scope)?.has(d));
      facts.areaCenter=scope;
      facts.fixedNearbyWeekdayState=scope?nearby.status:'UNKNOWN';
      facts.weekdayEvidence=notes.length?[(centers.size>1?'복수 센터 · 합산 보류':'센터 내 월~토 합집합'),...notes].join(' · '):'';
    }
    if(dispatchFacts.size>=128)dispatchFacts.delete(dispatchFacts.keys().next().value);
    dispatchFacts.set(key,facts);
    return facts;
  }

  // Re-evaluate plausible official address pairs only near the cut-off.
  // Neither display rounding nor the audit band changes the 500 m radius.
  function areaBoundaryCheck(input,point,nearest,index){
    if(!nearest||nearest.distance<0.45||nearest.distance>0.55)return null;
    const store=index.byCode.get(nearest.customerCode);
    const alternatives=(row,addresses)=>{
      const points=new Map([[row.lat+','+row.lng,row]]);
      for(const address of new Set(addresses.filter(Boolean))){
        const exact=newAreaLocality?.verifiedQueryBuilding?.(address);
        const options=newAreaLocality?.verifiedQueryBuildingOptions?.(address);
        for(const p of [exact,...(options?.points||[])])if(p)points.set(p.lat+','+p.lng,p);
      }
      return [...points.values()];
    };
    const queries=alternatives(point,[input.address,point.address,point.roadAddress,point.jibunAddress,point.officialRoad,point.officialLot]);
    const stores=alternatives(store,[store.address,store.officialRoad,store.officialLot]);
    const postal=store.postalEvidence?.addressHash===store.currentAddressHash?store.postalEvidence?.postalCode:null;
    const zip=MapPeriodUi.areaPostcode;
    const mismatch=postal&&store.postalCode&&(zip(postal)||postal)!==(zip(store.postalCode)||store.postalCode);
    const verdict=nearest.distance<=0.5;
    let conflict=Boolean(mismatch);
    for(const q of queries){
      const others=Phase2bUi.indexedNearbyStores(q,index,1)?.some(s=>s.customerCode!==nearest.customerCode&&distanceKm(q,s)<=0.5);
      for(const s of stores)if((!!others||distanceKm(q,s)<=0.5)!==verdict)conflict=true;
    }
    return {conflict,note:'경계 대조 '+(nearest.distance*1000).toFixed(2)+'m · '+
      (queries.length>1||stores.length>1?'공식 건물 위치 대조':'입력 위치와 현행 매장 좌표')+
      (mismatch?' · 우편번호 불일치':conflict?' · 위치별 판정 상이':'')};
  }

  async function areaActivity(rows,evidence,signal){
    const report=evidence.report;
    if(!report?.complete||!report.version||!report.latest.size||!signal)return;
    const codes=row=>[...new Set([row?.nearestStoreCode,...(row?.nearbyRegistered||[]).map(s=>s.customerCode)].filter(Boolean))];
    const saved=evidence.activity??=new Map();
    const requested=new Set(rows.flatMap(codes).filter(code=>!saved.has(code)&&report.latest.has(code)));
    if(requested.size){
      const sorted=evidence.sortedCodes??=[...report.latest.keys()].sort();
      const bits=new Uint8Array(Math.ceil(sorted.length/8));
      sorted.forEach((code,i)=>{if(requested.has(code))bits[i>>3]|=1<<(i%8);});
      try{
        const response=await fetch('/api/map-phase2b/private/recent-operations?operating=dispatch-days',{
          credentials:'same-origin',cache:'no-store',signal:AbortSignal.any([signal,AbortSignal.timeout(30000)]),
          headers:{'X-Opsmap-Known-Operating':report.version,'X-Opsmap-Selection':btoa(String.fromCharCode(...bits)),
            'X-Opsmap-Projection':'area-days'}});
        if(response.status===409)throw Error('AREA_VERSION_CHANGED');
        if(response.ok){
          const data=await response.json();
          if(data.version!==report.version||data.endDate!==report.endDate)throw Error('AREA_VERSION_CHANGED');
          const records=new Map(data.rows);
          if(records.size===requested.size&&data.rows.length===records.size&&[...requested].every(code=>records.has(code))){
            for(const [code,[d30,d60,d90,,history]] of records){
              if(![d30,d60,d90].every(Number.isSafeInteger)||d30<0||d30>d60||d60>d90||d90<1||d90>90)continue;
              const latest=report.latest.get(code),age=(Date.parse(report.endDate)-Date.parse(latest))/86400000;
              if((age<30)!==(d30>0)||(age<60)!==(d60>0))continue;
              saved.set(code,'확정배차 30/60/90일 '+[d30,d60,d90].join('/')+'일 · 최근 '+latest+
                (history?.lastDelivery?' · 배송기록 '+history.lastDelivery:' · 배송이력 미확인'));
            }
          }
        }
      }catch(error){
        if(signal.aborted)return;
        if(error.message==='AREA_VERSION_CHANGED')return false;
      }
    }
    return rows.map(row=>codes(row).map(code=>code+' '+(saved.get(code)||'최근 확정배차 '+(report.latest.get(code)||'미확인')+' · 기간별 이력 미확인')).join('\n'));
  }

  function judgeNewAreaPoint(row, point, batch, verifiedLocations) {
    if(displayOnlyRepresentative(point)) point=null;
    if(administrativeReference(row)||administrativeReference(point)){
      return {...row,lat:null,lng:null,decision:'검토',lookupStatus:'DEFERRED',
        lookupState:'SOURCE_NOT_COVERED',reason:'행정구역 대표 위치 · 실제 주소 확인 필요'};
    }
    const checked=newAreaCoordinate(point);
    const logistics=newAreaWorkflow==='logistics';
    const decisionAddress=logistics?NewAreaRequests.decisionAddressInput(point?.address||row.address):undefined;
    const text=row.address+' '+(row.customer||'');
    const jeju=[row.address,checked?.address,point?.officialRoad,point?.officialLot].some(MapPeriodUi.isJejuDeliveryAddress);
    const exception=jeju?'제주도':legacyException(text)||(checked?.address?legacyException(checked.address+' '+(row.customer||'')):'');
    const base={...row,...point,...checked,address:row.address,customer:row.customer,originalAddress:row.originalAddress,originalCustomer:row.originalCustomer,
      resolvedAddress:point?.address&&(decisionAddress||point.address),decisionAddress,lookupStatus:checked?'SUCCESS':'DEFERRED',
      lookupState:checked?areaLocationState(checked):point?.candidates?'CANDIDATE_REVIEW':'SOURCE_NOT_COVERED',
      addressRegion:row.addressRegion||point?.addressRegion||window.MapLocationContract?.addressRegion(row.address)||'주소 권역 미확인',
      actualDispatchCenter:row.actualDispatchCenter||point?.actualDispatchCenter||{state:'UNCONFIRMED',label:'담당 센터 미확인'},rangeStart:state.rangeStart,rangeEnd:state.rangeEnd,
      decision:'검토',nearestDistance:null,facility:facilityReview(text)||facilityReview(checked?.address)};
    if(logistics&&(jeju||!checked||point.candidates))return {...base,logisticsOperationalExclusion:exception,
      reason:point?.candidates?'주소 복수 후보':'주소 확인 필요'};
    if(!checked||point.candidates)return {...base,...(exception?{decision:'X',reason:exception,evidence:'기존 배송 제외 규칙 · 위치 미확인'}:
      {reason:point?.candidates?'주소 복수 후보':'주소 확인 필요',evidence:point?.candidates?'주소 후보를 먼저 확정해 주세요.':'검증된 주소 위치 미확인'})};
    const evidence=verifiedLocations?.evidence??(batch?(batch.evidence ||= newAreaEvidence()):newAreaEvidence());
    const operating=usesNightDispatchOperating();
    const local=operating?Phase2bUi.indexedNearbyStores(checked,evidence.locationIndex,1):null;
    const nearest=Phase2bUi.nearestRegisteredStore(checked,local??evidence.locationRows);
    const nearestDistanceMeters=nearest?Math.round(nearest.distance*1000):null;
    const nearestFacts={nearestStore:nearest?.customerName||'',nearestStoreCode:nearest?.customerCode||'',
      nearestDistance:nearest?.distance??null,nearestDistanceMeters};
    if(logistics)return {...base,...nearestFacts,logisticsOperationalExclusion:exception};
    const facts={...base,...nearestFacts,...newAreaDispatchFacts(checked,nearest?.customerCode,evidence)};
    if(exception)return {...facts,decision:'X',reason:exception,evidence:'기존 지역·시설·배송동선 제외 규칙'};
    if(facts.lookupState==='USER_SELECTED_LOCATION')return {...facts,reason:'임시 위치 선택 · 배송판정 검토',evidence:'직접 선택한 위치의 실제 주소를 확인해 주세요.'};
    const boundary=operating&&areaBoundaryCheck(row,checked,nearest,evidence.locationIndex);
    if(boundary){
      facts.boundaryEvidence=boundary.note;
      if(boundary.conflict)return {...facts,decision:'검토',reason:'경계 좌표 확인',evidence:boundary.note};
    }
    const basis=operating?'최근 90일 야간 확정배차 매장':'고정 등록 매장';
    const coverage=evidence.localCoverage&&MapPeriodUi.areaLocationCoverage(checked,verifiedLocations
      ?{...evidence.localCoverage,missingStores:verifiedLocations.bounded,recovered:verifiedLocations.codes}
      :evidence.localCoverage);
    if(nearest?.distance<=0.5)return {...facts,decision:'O',reason:'',eligibilityBasis:operating?'NIGHT_DISPATCH_90D_500M':'FIXED_REGISTRY_500M',
      ...(coverage?.nearbyUnlocated&&facts.fixedNearbyWeekdays.length<6&&{locationReviewGaps:coverage}),
      evidence:'최근접 '+basis+'까지 직선 '+nearestDistanceMeters+'m(500m 이내) · 실제 수락·배송일'+(base.facility?'·차량 진입':'')+' 별도 확인'};
    if(!(coverage?.complete??evidence.locationCoverageComplete)){
      const gaps=[
        coverage&&!coverage.dispatchComplete?'90일 확정배차 자료 미확인':'',
        coverage?.nearbyUnlocated?`500m 안에 있을 수 있는 운영 매장 좌표 미확인 ${coverage.nearbyUnlocated}곳`:'',
        coverage?.unlocatedRegion?`주소 권역 미확인 운영 매장 ${coverage.unlocatedRegion}곳`:'',
        coverage?.unlinkedCustomers?`등록 주소 미연결 배차 고객 ${coverage.unlinkedCustomers}곳`:''
      ].filter(Boolean).join(' · ')||(operating?'야간 확정배차 또는 매장 좌표 확인 필요':'등록 매장 좌표 확인 필요');
      return {...facts,...(coverage&&{locationReviewGaps:coverage}),reason:operating?(nearest?'500m 초과':'비교 가능한 매장 좌표 없음')+' · '+gaps:gaps,
        evidence:(nearest?`좌표 확인 매장 중 최근접 직선 ${nearestDistanceMeters}m(500m 밖)`:'검증된 비교 대상 좌표를 찾지 못했습니다.')+' · '+gaps};
    }
    return {...facts,decision:'X',reason:'배송동선 맞지않음',...(operating&&{eligibilityBasis:'NIGHT_DISPATCH_90D_500M_OUTSIDE'}),
      evidence:nearest?'최근접 '+basis+'까지 반올림 전 직선거리 500m 초과':'500m 이내 '+basis+' 없음'};
  }

  async function confirmNewAreaStoreLocations(indexes, judged, batch, signal, requestId, current) {
    const evidence=batch.evidence, coverage=evidence?.localCoverage;
    if(!coverage||!evidence.unlocatedStores?.size)return;
    const reviewIndexes=indexes.filter(index=>judged[index]?.lookupStatus==='SUCCESS'&&
      ['검토','O'].includes(judged[index].decision)&&judged[index].locationReviewGaps?.nearbyUnlocated);
    if(!reviewIndexes.length)return;
    const bounded=new Map();
    for(const {registered,box} of evidence.unlocatedStores.values()){
      if(!box)continue;
      if(!bounded.has(box))bounded.set(box,[]);
      bounded.get(box).push({customerCode:registered.customerCode,address:registered.address,canResolve:true});
    }
    const candidates=new Map();
    const reviews=new Map();
    for(const index of reviewIndexes){
      const {stores}=MapPeriodUi.areaLocationCoverage(judged[index],{...coverage,missingStores:bounded});
      reviews.set(index,stores);
      for(const store of stores)candidates.set(store.customerCode,store);
    }
    if(!candidates.size)return;
    const {checked,verifiedLocations}=await confirmDecisionStoreLocations(candidates,evidence,signal,requestId,current,batch)??{};
    if(!current()||!checked)return;
    const vetted=verifiedLocations&&{...verifiedLocations,bounded,evidence:{...evidence,locationIndex:verifiedLocations.index,
      locationRows:verifiedLocations.index.valid,dispatchFacts:new Map()}};
    const updated=new Map();
    for(const [index,stores] of reviews){
      if(vetted&&stores.some(store=>vetted.codes.has(store.customerCode))){
        const {locationReviewGaps,...row}=judged[index];
        updated.set(index,{...judgeNewAreaPoint(row,row,batch,vetted),
          resolvedAddress:row.resolvedAddress,lookupState:row.lookupState});
      }
      const result=updated.get(index)||judged[index];
      const notes=stores.filter(s=>!vetted?.codes.has(s.customerCode))
        .map(s=>s.customerCode+' '+(checked.get(s.customerCode)||'보완 조회 미완료'));
      if(result.decision==='검토'&&notes.length)updated.set(index,{...result,
        reason:result.reason+' · '+notes.join(' · ')});
    }
    return updated;
  }

  function areaLocationState({coordinateSource:source,userSelectedLocation}){
    if(userSelectedLocation)return 'USER_SELECTED_LOCATION';
    if(source?.startsWith('OFFICIAL_PUBLIC_'))return 'OFFICIAL_VERIFIED';
    if(source==='KAKAO_ADDRESS_TEMPORARY')return 'EXTERNAL_VERIFIED';
    if(source==='MAP_CLICK_TEMPORARY'||source==='MANUAL_WAYPOINT')return 'USER_SELECTED_LOCATION';
    return 'STORED_VERIFIED';
  }

  const areaLocationLabels=Object.freeze({
    STORED_VERIFIED:'저장 위치 확인',OFFICIAL_VERIFIED:'공식 위치 확인',EXTERNAL_VERIFIED:'외부 주소 위치 확인',
    USER_SELECTED_LOCATION:'사용자가 지정한 임시 위치',CANDIDATE_REVIEW:'주소 후보·좌표 검토 필요',
    SOURCE_NOT_COVERED:'현재 자료 범위 밖',LOOKUP_BLOCKED:'조회 권한·한도 확인 필요',LOOKUP_FAILED:'주소 조회 실패',
  });

  let newAreaRequestId = 0;
  let newAreaBusy = false, batchController = null, addressController = null;
  let newAreaBatch = null;
  let newAreaWorkflow = 'area', newAreaFilter = 'all', logisticsEngine;
  let newAreaSelectedPoints = new Map();
  const newAreaWorkflows = new Map();
  const areaBatchHeadings={
    area:['순번','주소','배송판정','최근접 운영 매장','기준호차','직선거리','배송 가능 요일 / 사유','판정 사유'],
    logistics:['주소','물류센터','배송예정','배송가능횟수','배송주기','비고']
  };
  const logisticsCandidate=row=>row?.logisticsCandidates?.find(candidate=>candidate.key===row.logisticsSelected);
  function batchSearchedAddress(row) {
    const resolved=row.resolvedAddress||row.officialRoad||row.officialLot;
    if(resolved)return resolved;
    return row.lookupStatus==='SUCCESS'&&row.lookupState!=='USER_SELECTED_LOCATION'&&
      unifiedAddressQuery(row.address)?row.address:'';
  }
  function distinctBatchAddress(input,searched){
    const key=value=>String(value||'').normalize('NFKC').replace(/\s+/g,' ').trim().toLowerCase();
    return searched&&key(searched)!==key(input)?searched:'';
  }
  const newAreaFixedVersion=()=>JSON.stringify([baseVehicleMeta?.version,baseVehicleMeta?.checkedAt,
    baseVehicleMeta?.sourceObservationDate,baseVehicleMeta?.sourceObservedAt,baseVehicleMeta?.stale,baseVehicleMeta?.lastError]);
  const newAreaBatchStale=()=>Boolean(newAreaBatch&&
    (state.mode!=='BASE_60D'||newAreaBatch.input!==$('#newAreaBatchInput').value||
      newAreaBatch.sourceVersion!==newAreaSourceVersion()||newAreaBatch.periodKey!==state.rangeStart+'|'+state.rangeEnd||
      (newAreaBatch.fixedVersion!==undefined&&newAreaBatch.fixedVersion!==newAreaFixedVersion())));
  const canExportNewArea=()=>!newAreaBusy&&!newAreaBatchStale()&&state.newAreaResults.length>0&&
    (!newAreaBatch||newAreaBatch.rows.every((_row,index)=>Boolean(newAreaBatch.judged[index])));
  function reviewLogisticsResult(row,evidence,verifiedLocations){
    const operating=usesNightDispatchOperating();
    if(operating&&(evidence.logisticsRegistry!==generalRegistryRows||evidence.logisticsOperating!==recentOperationsReport)){
      evidence.logisticsRegistry=generalRegistryRows;
      evidence.logisticsOperating=recentOperationsReport;
      // A verified prior center remains evidence even when a later window is incomplete.
      const verified=recentOperationsReport?.complete===true;
      evidence.territoryCenterFor=logisticsEngine.createLogisticsTerritoryIndex(
        generalRegistryRows.values(),row=>verified&&recentOperationsReport.latest.has(row.customerCode)
          ?logisticsEngine.logisticsOperatingCenter(row,evidence.assignments.get(row.customerCode),evidence.source):null);
      const bounded=new Map(),unbounded=[];
      for(const {registered,box:addressBox} of evidence.unlocatedStores?.values()||[]){
        const code=registered.customerCode;
        const store=logisticsEngine.logisticsUnlocatedStore(registered,evidence.assignments.get(code),evidence.source,
          recentOperationsReport?.latest.get(code));
        if(!store)continue;
        const box=newAreaLocality?.verifiedStoreBuildingBounds(registered)||addressBox;
        if(box){
          if(!bounded.has(box))bounded.set(box,[]);
          bounded.get(box).push(store);
        }else unbounded.push({...store,canResolve:false});
      }
      evidence.logisticsCoverage={bounded,unbounded};
    }
    const coverage=evidence.logisticsCoverage;
    const logisticsEvidence=operating?{...evidence,comparisonPoints:verifiedLocations?.codes,locationIndex:verifiedLocations?.index||evidence.locationIndex,
      coverageFor:(point,radius,center)=>{
        if(!evidence.localCoverage||!coverage)return null;
        const unbounded=coverage.unbounded.filter(store=>(!center||!store.center||store.center===center)&&
          !verifiedLocations?.codes.has(store.customerCode));
        const match=MapPeriodUi.areaLocationCoverage(point,{
          ...evidence.localCoverage,center,missingStores:coverage.bounded,missingEnvelopes:coverage.bounded,
          recovered:verifiedLocations?.codes,unlocatedRegion:unbounded.length
        },radius);
        return radius===5?{...match,stores:[...match.stores,...unbounded]}:match;
      }}:{};
    return logisticsEngine.reviewLogisticsRow({...row,logisticsFixedReference:newAreaBatch?.decisionBasis?.fixedReference},logisticsEvidence,{
      operatingComplete:operating&&decisionWindowReady(),
      sourceVersion:JSON.stringify([newAreaBatch?.sourceVersion,newAreaBatch?.fixedVersion])
    });
  }

  async function confirmDecisionStoreLocations(candidates,evidence,signal,requestId,current,batch){
    const checked=new Map();
    // Official evidence first. Only approved, current addresses may enter the request-only fallback.
    const requested=[...candidates.values()].filter(({customerCode,address,canResolve})=>{
      const row=evidence.unlocatedStores?.get(customerCode)?.registered;
      const note=row?.addressChanged||row?.resolutionStatus==='ADDRESS_CHANGED_REVIEW_REQUIRED'?'주소 변경 근거 확인 필요':
        row?.coordinateStatus!=='MISSING'||row.customerRegistryStatus!=='ACTIVE'||
        !/^[a-f0-9]{64}$/.test(row.currentAddressHash||'')||row.currentAddressHash!==row.customerRegistryAddressHash?'현행 등록 주소·좌표 근거 확인 필요':
        !NewAreaRequests.decisionAddressQueries(address,Phase2bUi.addressVariants).length?'등록 주소 형식 확인 필요':
        !canResolve?'등록 지역 범위 또는 배송요일 근거 확인 필요':'';
      if(note)checked.set(customerCode,note);
      return !note;
    }).slice(0,24);
    const now=Date.now(),cache=evidence.decisionLocationRechecks??=new Map();
    const missing=requested.filter(({customerCode})=>(cache.get(customerCode)?.until||0)<=now);
    const results=missing.length?await stageBatchAddressEvidence(missing,signal,requestId):[];
    if(!current())return;
    const usable=new Map();
    for(const {customerCode} of requested){
      const saved=cache.get(customerCode);
      if(saved?.until>now)usable.set(customerCode,saved);
    }
    missing.forEach(({customerCode},index)=>{
      const {status,point,error}=results[index]||{};
      const verified=status==='OFFICIAL'&&hasMapCoordinates(point||{})&&
        ['OFFICIAL_PUBLIC_BUILDING','OFFICIAL_PUBLIC_PARCEL'].includes(point.coordinateSource);
      const note=verified?'공식 건물·지번 좌표 재확인':({
        ADDRESS_AMBIGUOUS:'동일 주소의 위치 후보가 여러 곳',
        OFFICIAL_ADDRESS_AMBIGUOUS:'공식 주소의 위치 후보가 여러 곳',
        ADDRESS_NOT_MATCHED:'공식 자료에 일치 주소 없음',
        INVALID_ADDRESS:'등록 주소 형식 확인 필요',
        OFFICIAL_ADDRESS_REVIEW_REQUIRED:'공식 주소 후보 검토 필요',
        OFFICIAL_COORDINATE_UNVERIFIED:'공식 주소의 검증된 좌표 없음',
        STORED_COORDINATE_UNVERIFIED:'등록 주소에 연결된 확인 좌표 없음',
        STORED:'기존 좌표와 현행 등록 주소의 재연결 근거 미확인',
        OFFICIAL:'건물·지번 단위 검증 좌표 없음'
      })[status];
      const entry={eligible:NewAreaRequests.canSupplementDecisionAddress(results[index]),note:note||'공식 주소 조회 결과 미확인',...(verified&&{point}),until:now+300_000};
      usable.set(customerCode,entry);
      if(!error&&note){
        if(cache.size>=128)cache.delete(cache.keys().next().value);
        cache.set(customerCode,entry);
      }
    });
    // Never put provider coordinates into the official cache, the ledger or map pins.
    const enabled=()=>batch?.queriedAddresses&&current()&&!batch.blocked&&!window.kakaoGeocoder?.blockedReason&&window.KAKAO_MAP_CONFIG?.allowExternalBatchAddressLookup===true&&
      window.KAKAO_MAP_CONFIG?.supportsAreaAddressBatch===true&&window.KAKAO_MAP_CONFIG?.allowExternalAddressLookup===true&&
      window.kakaoGeocoder?.serverProxy===true;
    if(enabled()){
      const groups=new Map();
      for(const {customerCode,address} of requested){
        const entry=usable.get(customerCode);
        const query=Phase2bUi.addressLookupText(address,{exact:true});
        if(!entry?.eligible||entry.point||!query||query.length>200||!unifiedAddressQuery(query))continue;
        const key=normalizeSearchAddress(query);
        if(!key||batch.queriedAddresses.has(key))continue;
        if(!groups.has(key))groups.set(key,{plan:{addresses:[query],place:null},codes:[]});
        groups.get(key).codes.push(customerCode);
      }
      const read=areaAddressTransport(signal,requestId+'-nearby',batch.recordProvider,enabled);
      await read([...groups.values()].map(g=>g.plan),(plan,result)=>{
        const key=normalizeSearchAddress(plan.addresses[0]);
        if(!current()||result?.mode!=='address'||result.data?.exact!==true||
          result.data.resolution?.kind!=='EXACT'||result.data.documents?.length!==1)return;
        const point=areaProviderResult(result);
        if(!point||point.candidates||![point.roadAddress,point.jibunAddress].some(a=>a&&normalizeSearchAddress(a)===key))return;
        for(const code of groups.get(key).codes)usable.set(code,{
          note:'카카오 단일 주소 일치 · 이번 판정에만 사용',point:{lat:point.lat,lng:point.lng,coordinateSource:point.coordinateSource}
        });
      });
      if(!current())return;
    }
    const located=new Map();
    for(const [code,{note,point}] of usable){
      checked.set(code,note);
      if(point)located.set(code,{...evidence.unlocatedStores.get(code).registered,...point});
    }
    // These copies are confined to this comparison. Keep the original source on the evidence.
    const points=evidence.report?[...located.values()].map(row=>({...row,coordinateStatus:'CONFIRMED',
      comparisonSource:row.coordinateSource,coordinateSource:'AREA_VERIFIED_COMPARISON'})):[...located.values()];
    const verifiedLocations=located.size?{codes:located,index:MapPeriodUi.spatialIndex([...evidence.locationRows,...points])}:null;
    return {checked,located,verifiedLocations};
  }

  async function confirmLogisticsStoreLocations(judged,evidence,signal,requestId,current,batch){
    const candidates=new Map();
    for(const row of judged)for(const store of row?.logisticsUnlocatedStores||[]){
      candidates.set(store.customerCode,store);
    }
    const result=await confirmDecisionStoreLocations(candidates,evidence,signal,requestId,current,batch);
    if(!result?.checked.size)return;
    const {checked,located,verifiedLocations}=result;
    judged.forEach((row,index)=>{
      if(!row)return;
      const pending=row.logisticsUnlocatedStores||[];
      if(!pending.some(store=>checked.has(store.customerCode)))return;
      const updated=pending.some(store=>located.has(store.customerCode))?reviewLogisticsResult(row,evidence,verifiedLocations):row;
      judged[index]={...updated,
        logisticsUnlocatedStores:(updated.logisticsUnlocatedStores||[]).map(store=>({...store,recheck:checked.get(store.customerCode)})),
        logisticsRecoveredStores:pending.filter(store=>located.has(store.customerCode))
          .map(store=>({...store,recheck:checked.get(store.customerCode)}))};
    });
  }

  function logisticsWeekdayEvidence(candidate) {
    if(!candidate?.weekdayRoutes)return '';
    const assignments=candidate.weekdayRoutes.map(({day,vehicle})=>day+' '+vehicle+'호').join(', ');
    const saturday=candidate.saturdayStatus==='NO_DELIVERY'?'토요일 미배정':
      candidate.saturdayStatus==='UNKNOWN'?'토요일 미확인':'';
    const routeWeekdays=candidate.routeWeekdays?.join(' ');
    return [candidate.storeWeekdays?.length&&'근거 매장 확인 요일 '+candidate.storeWeekdays.join(' '),
      routeWeekdays&&candidate.vehicle+'호 담당 '+routeWeekdays,
      assignments&&'요일별 배정 '+assignments,saturday].filter(Boolean).join(' · ');
  }
  async function loadLogisticsCharterEstimator(signal){
    if(!archiveView)return null;
    try{
      const [{createCharterRateEstimator},rates]=await Promise.all([
        import('./opsmap-charter-rates.mjs?v=20261211-charter-evidence'),
        fetchJson('/opsmap/api/charter-rates',{signal,channel:'logistics-charter-rates',timeout:5000,allowSourceError:true})
      ]);
      return createCharterRateEstimator(rates);
    }catch{return null;}
  }
  function resultFilter(row){
    return newAreaWorkflow==='logistics'?(row.reviewStatus==='READY'?'O':
      row.reviewStatus==='OUTSIDE'||row.reviewStatus==='UNDELIVERABLE'?'X':'review'):
      ['O','X'].includes(row.decision)?row.decision:'review';
  }
  function updateNewAreaBatchSummary(inputCount){
    const stale=newAreaBatchStale();
    const rows=stale?[]:newAreaBatch?.judged||[];
    const total=inputCount??newAreaBatch?.rows.length??0;
    const counts={all:total,O:0,X:0,review:0};
    let completed=0, undeliverable=false;
    for(const row of rows)if(row){
      counts[resultFilter(row)]++;completed++;
      undeliverable ||= row.reviewStatus==='UNDELIVERABLE';
    }
    $('#newAreaInputCount').textContent=total+'건';
    const progress=$('#newAreaBatchProgress');
    progress.max=Math.max(1,total);progress.value=completed;
    $('#newAreaRecheck').hidden=!stale;
    const decisionBasis=$('#logisticsDecisionBasis');
    if(decisionBasis){
      const source=completed&&!newAreaBusy&&!stale?newAreaBatch?.decisionBasis?.label:'';
      decisionBasis.textContent=source||'';
      decisionBasis.hidden=!source;
    }
    const labels=newAreaWorkflow==='logistics'?{all:'전체',O:'호차·요일 확인',X:undeliverable?'별도 용차·배송불가':'별도 용차 검토',review:'검토 필요'}:
      {all:'전체',O:'배송 가능',X:'배송 불가',review:'검토 필요'};
    for(const control of $$('[data-area-filter]')){
      const filter=control.dataset.areaFilter;
      control.hidden=newAreaWorkflow==='logistics'&&filter==='X'&&!counts.X&&newAreaFilter!=='X';
      control.textContent=labels[filter]+' '+counts[filter];
      control.setAttribute('aria-pressed',String(filter===newAreaFilter));
    }
    if(stale&&!newAreaBusy){
      for(const id of ['#retryNewAreaBatch','#exportNewAreaCsv','#exportNewAreaExcel','#copyAreaDecision','#copyAreaMatching',
        '#copyLogisticsResults'])$(id).disabled=true;
    }
  }
  window.addEventListener('map-area-batch-open',()=>{if(newAreaBatch&&!newAreaBusy)updateNewAreaBatchSummary();});
  function setNewAreaFilter(filter){
    newAreaFilter=filter;
    for(const entry of $('#newAreaBatchResults').children){
      const row=newAreaBatch?.judged[Number(entry.dataset.areaIndex??entry.dataset.judged)];
      entry.hidden=Boolean(row&&filter!=='all'&&resultFilter(row)!==filter);
    }
    updateNewAreaBatchSummary(newAreaBatch?undefined:parseNewArea('#newAreaBatchInput').length);
  }
  function setNewAreaWorkflow(workflow){
    if(newAreaWorkflow===workflow){updateNewAreaBatchSummary(newAreaBatch?undefined:parseNewArea('#newAreaBatchInput').length);return;}
    cancelNewAreaWork();++newAreaRequestId;cancelAddressLookup();
    const input=$('#newAreaBatchInput'),date=$('#newAreaApplyDate'),status=$('#newAreaBatchStatus'),list=$('#newAreaBatchResults');
    newAreaWorkflows.set(newAreaWorkflow,{input:input.value,date:date.value,status:status.textContent,
      batch:newAreaBatch,filter:newAreaFilter,selectedPoints:newAreaSelectedPoints});
    newAreaWorkflow=workflow;
    const saved=newAreaWorkflows.get(workflow), logistics=workflow==='logistics';
    newAreaBatch=saved?.batch??null;newAreaFilter=saved?.filter??'all';newAreaSelectedPoints=saved?.selectedPoints??new Map();
    input.value=saved?.input??'';date.value=saved?.date??'';status.textContent=saved?.status??'입력 0 · 처리 0';
    input.placeholder=logistics?'주소를 한 줄에 하나씩 붙여넣으세요.':'주소(X열)\t상세주소/고객정보(Y열)';
    for(const [id,selected] of [['#newAreaWorkflowTab',!logistics],['#logisticsWorkflowTab',logistics]]){
      const tab=$(id);tab.setAttribute('aria-selected',String(selected));tab.tabIndex=selected?0:-1;
    }
    const workspace=$('#areaBatchWorkspace');
    workspace.setAttribute('aria-labelledby',logistics?'logisticsWorkflowTab':'newAreaWorkflowTab');
    if(workspace.dataset)workspace.dataset.workflow=workflow;
    for(const selector of ['#newAreaApplyDateField','#exportNewAreaCsv','#copyAreaDecision','#copyAreaMatching'])$(selector).hidden=logistics;
    $('#copyLogisticsResults').hidden=!logistics;
    $('#newAreaBatchHead').innerHTML='<tr>'+areaBatchHeadings[workflow].map(name=>'<th scope="col">'+name+'</th>').join('')+'</tr>';
    list.removeAttribute('data-batch-timing');list.removeAttribute('data-batch-paint');
    renderNewAreaBatchRows();
    setNewAreaBusy(false);publishNewAreaResults();setNewAreaFilter(newAreaFilter);
  }
  function cancelAddressLookup() {
    ++state.addressRequestId;
    if (addressController) setSearchState('주소 조회 취소');
    addressController?.abort(); addressController = null;
    searchTemporaryClick=null;
    newAreaPositionControl?.remove();newAreaPositionControl=null;
    for(const overlay of addressCandidateOverlays)overlay.setMap(null);
    addressCandidateOverlays=[];
    $('#map').removeAttribute('data-search-position-pending');
    $('#addressJudgeResults').textContent = '';
    $('#searchNotice').classList.remove('show');
  }
  let batchClock, batchStarted;
  function paintBatchClock(){
    const progress=$('#newAreaBatchProgress'),count=$('#newAreaProgressCount');
    if(!count||!progress)return;
    const seconds=Math.floor((performance.now()-batchStarted)/1000);
    count.textContent=progress.value+' / '+progress.max+'건 · '+Math.floor(progress.value*100/progress.max)+
      '% · '+Math.floor(seconds/60)+'분 '+seconds%60+'초';
  }
  function setNewAreaBusy(value) {
    clearInterval(batchClock);
    if(value){batchStarted=performance.now();batchClock=setInterval(paintBatchClock,1000);}
    newAreaBusy = value;
    $('#judgeNewAreaBatch').disabled = value;
    $('#cancelNewAreaBatch').disabled = !value;
    const retry=$('#retryNewAreaBatch');
    if(retry)retry.disabled=value||newAreaBatchStale()||!newAreaBatch?.rows.some((row,index)=>retryableAreaRow(row,newAreaBatch.judged[index]));
    $('#newAreaBatchResults').setAttribute('aria-busy', String(value));
    const loading=$('#newAreaLoading');
    if(loading)loading.hidden=!value;
    const results=$('#newAreaResultRegion');
    if(results&&value)results.hidden=true;
  }
  function showNewAreaBatchProgress(done,total,stage) {
    const progress=$('#newAreaBatchProgress');
    progress.max=Math.max(1,total);progress.value=done;
    const count=$('#newAreaProgressCount'), caption=$('#newAreaProgressStage');
    if(count)paintBatchClock();
    if(caption)caption.textContent=stage;
  }
  function retryableAreaRow(row,result) {
    return !row.inputAmbiguous&&(!result?.lookupStatus||['FAILED','DEFERRED','LIMIT'].includes(result.lookupStatus)||
      newAreaWorkflow==='logistics'&&result.reviewStatus==='REVIEW'&&!logisticsCandidate(result)?.count);
  }
  function newAreaBatchProgressText(total, completed, failed, located) {
    return '입력 '+total+' · 처리 '+completed+' · 남은 '+(total-completed)+
      (located===undefined?'':' · 위치 확인 '+located)+' · 조회 실패 '+failed;
  }
  function failedAreaResult(row) {
    return row?.lookupStatus==='FAILED'||row?.lookupState==='LOOKUP_FAILED';
  }
  function stopAreaActivity(){
    newAreaBatch?.activityController?.abort();
    for(const row of newAreaBatch?.judged||[])if(row?.activityEvidence===activityPending)row.activityEvidence='기간별 이력 미확인';
  }
  const activityPending='기간별 배차·배송이력 확인 중';
  function supplementAreaActivity(owner,evidence,requestId){
    if(!evidence.report?.complete||!evidence.report?.version)return;
    const rows=owner.judged.filter(row=>row?.nearestStoreCode&&(!row.activityEvidence||row.activityEvidence==='기간별 이력 미확인'));
    if(!rows.length)return;
    const controller=owner.activityController=new AbortController();
    for(const row of rows)row.activityEvidence=activityPending;
    // Supplementary observations never establish current weekdays or change eligibility.
    void areaActivity(rows,evidence,controller.signal).catch(()=>null).then(activity=>{
      if(controller.signal.aborted||owner!==newAreaBatch||requestId!==newAreaRequestId||newAreaWorkflow!=='area')return;
      owner.activityController=null;
      if(activity===false||newAreaBatchStale()||(owner.staffScope&&!owner.staffScope.isCurrent())){
        owner.sourceVersion=null;
        $('#newAreaBatchResults').replaceChildren();
        publishNewAreaResults();
        $('#newAreaBatchStatus').textContent='조회 조건이 바뀌었습니다. 다시 판단해 주세요.';
        return;
      }
      rows.forEach((row,i)=>{row.activityEvidence=activity?.[i]||'기간별 이력 미확인';});
      for(const entry of $('#newAreaBatchResults').querySelectorAll?.('[data-area-index]')||[]){
        const target=entry.querySelector('[data-area-activity]');
        if(target)target.textContent=owner.judged[Number(entry.dataset.areaIndex)]?.activityEvidence||'';
      }
    });
  }
  function cancelNewAreaWork() {
    stopAreaActivity();
    if(!newAreaBusy)return;
    batchController?.abort();
    batchController=null;
    if(newAreaBatch)newAreaBatch.interrupted=true;
    setNewAreaBusy(false);
    if(newAreaBatchStale())$('#newAreaBatchResults').replaceChildren();
    else renderNewAreaBatchRows();
    publishNewAreaResults();
    const results=state.newAreaResults;
    const total=newAreaBatch?.rows.length??0;
    $('#newAreaBatchStatus').textContent='조회 취소 · '+newAreaBatchProgressText(total,results.length,results.filter(failedAreaResult).length);
  }
  function clearNewAreaBatch(clearInput = true) {
    stopAreaActivity();
    ++newAreaRequestId;
    batchController?.abort(); batchController = null;
    newAreaBatch = null;
    newAreaFilter = 'all';
    if(clearInput)newAreaSelectedPoints.clear();
    setNewAreaBusy(false);
    cancelAddressLookup();
    state.newAreaResults = [];
    if (clearInput) $("#newAreaBatchInput").value = "";
    $("#newAreaBatchResults").innerHTML = "";
    $("#newAreaBatchResults").removeAttribute('data-batch-paint');
    $("#newAreaBatchStatus").textContent = "입력 0 · 처리 0";
    publishNewAreaResults();
    updateNewAreaBatchSummary(clearInput?0:parseNewArea('#newAreaBatchInput').length);
  }

  async function judgeBatchRow(row, signal, batch) {
    const timeout = new AbortController();
    const limit = setTimeout(() => timeout.abort(Object.assign(Error('NEW_AREA_ROW_TIMEOUT'), {code:'NEW_AREA_ROW_TIMEOUT'})), 15000);
    const rowSignal = AbortSignal.any([signal, timeout.signal]);
    let stop;
    try {
      const cancelled = new Promise((_resolve,reject) => {
        stop = () => reject(rowSignal.reason);
        if (rowSignal.aborted) stop();
        else rowSignal.addEventListener('abort', stop, {once:true});
      });
      return await Promise.race([cancelled, judgeNewAreaRow(row, rowSignal, batch)]);
    } finally {
      clearTimeout(limit);
      rowSignal.removeEventListener('abort', stop);
    }
  }

  function nearbyRegisteredMarkup(row) {
    if(!Array.isArray(row.nearbyRegistered))return '';
    return `<details class="areaNearbyRegistered"><summary>500m 내 좌표 확인 매장 ${row.nearbyRegistered.length}곳</summary><div></div></details>`;
  }

  function bindNearbyRegistered(parent,row) {
    const details=parent.querySelector?.('.areaNearbyRegistered');
    if(!details)return;
    details.ontoggle=()=>{
      details.lastElementChild.innerHTML=details.open?`<ul class="areaRouteList">${row.nearbyRegistered.map(store=>
        `<li>${esc(store.customerName||'매장명 미확인')} · ${esc(store.customerCode)} · ${MapPeriodUi.areaDistance(store.distance)}</li>`).join('')}</ul>`:'';
    };
  }

  function newAreaSourceVersion() {
    return JSON.stringify([snapshotMeta?.sourceGeneration,snapshotMeta?.preservation?.version,snapshotMeta?.version,
      snapshotMeta?.generatedAt,customerRegistrySource,customerRegistry?.currentVersion()||'',areaCoordinateRevision,
        ...(usesNightDispatchOperating()?[recentOperationsReport?.version,recentOperationsReport?.startDate,
          recentOperationsReport?.endDate,recentOperationsReport?.expectedEndDate,recentOperationsReport?.decisionClosedThrough,recentOperationsReport?.staleWindow,recentOperationsState]:[])]);
  }

  function reviewNewAreaPosition(row,index,dialog) {
    const batch=newAreaBatch;
    cancelAddressLookup();
    dialog.close();
    const requestId=state.addressRequestId;
    const control=newAreaPositionControl=document.createElement('div');
    control.className='newAreaPositionControl';
    control.innerHTML='<div role="status"></div><div class="newAreaPositionChoices" hidden></div><button type="button">취소하고 목록으로</button>';
    $('#map').after(control);
    const status=control.firstElementChild, cancel=control.lastElementChild;
    const finish=()=>{
      cancelAddressLookup();
      if(newAreaBatch===batch&&state.mode==='BASE_60D'&&!dialog.open)$('#sourceBatch').click();
    };
    cancel.onclick=finish;
    control.onkeydown=event=>{if(event.key==='Escape'){event.preventDefault();finish();}};
    const choose=point=>{
      if(newAreaBatch!==batch||state.mode!=='BASE_60D'||state.addressRequestId!==requestId)return;
      if(newAreaBatchStale()){
        $('#newAreaBatchStatus').textContent='지도 자료가 갱신됐습니다. 다시 판단해 주세요.';
        finish();return;
      }
      const selected=newAreaCoordinate(point);
      if(!selected)return;
      const {lat,lng,address,coordinateSource,customerCode}=selected;
      const location={lat,lng,address:address||row.address,coordinateSource,customerCode,userSelectedLocation:true,
        officialRoad:row.officialRoad,officialLot:row.officialLot};
      const judged=judgeNewAreaPoint(batch.rows[index],location,batch);
      const resolved=newAreaWorkflow==='logistics'?
        logisticsEngine.applyLogisticsCharterRate(reviewLogisticsResult(judged,batch.evidence),batch.charterEstimator):judged;
      batch.manualPoints.set(index,location);
      batch.judged[index]=resolved;
      appendBatchResult($('#newAreaBatchResults'),resolved,index);publishNewAreaResults();setNewAreaBusy(false);
      const located=batch.judged.filter(item=>item&&Number.isFinite(item.lat)&&Number.isFinite(item.lng)).length;
      $('#newAreaBatchStatus').textContent=`${index+1}번 행 위치 선택 · 입력 ${batch.rows.length} · 지도 위치 표시 ${located}`;
      finish();
    };
    const candidates=(row.candidates||[]).filter(newAreaCoordinate);
    if(candidates.length){
      status.textContent=`${index+1}번 행의 위치 후보를 선택하세요.`;
      showAddressCandidates(candidates,choose,control.querySelector('.newAreaPositionChoices'));
    }else{
      status.textContent=`${index+1}번 행의 위치를 지도에서 선택하세요. 좌표는 저장되지 않습니다.`;
      $('#map').setAttribute('data-search-position-pending','true');
      searchTemporaryClick=event=>{
        const point=newAreaCoordinate({lat:event?.latLng?.getLat?.(),lng:event?.latLng?.getLng?.()});
        if(point)choose({...point,address:row.officialRoad||row.address,coordinateSource:'MAP_CLICK_TEMPORARY'});
      };
    }
    if(innerWidth<=760)showMobileMap();
    cancel.focus();
  }

  function areaBatchCells(row,located) {
    const approval=MapPeriodUi.areaExportRows([row],'')[0];
    const daysLabel=MapPeriodUi.areaFixedWeekdayLabel(row);
    const fullWeek=row.decision==='O'&&approval[2]==='O'&&approval[3]==='';
    const fixedDays=`<div data-area-fixed-weekdays data-state="${esc(row.fixedNearbyWeekdayState||'UNKNOWN')}">500m 내 종합 배송요일 ${esc(daysLabel)}</div>`;
    const label=row.decision==='O'?'배송 가능 (O)':row.decision==='X'?'배송 불가 (X)':'검토 필요';
    const kind=row.decision==='O'?'ok':row.decision==='X'?'no':'review';
    const vehicle=row.nearestBaseVehicle?vehicleLabel(row.nearestBaseVehicle):row.nearestDispatchLabel||'미확인';
    const weekdays=(row.nearestDispatch||[]).map(item=>vehicleLabel(item.vehicle)+' '+MapPeriodUi.areaDispatchDays(item)).join(' ')||'미확인';
    const distance=Number.isFinite(row.nearestDistanceMeters)?row.nearestDistanceMeters.toLocaleString('ko-KR')+'m':'—';
    return {
      values:`<td><span class="judgeBadge ${kind}">${label}</span></td><td data-area-nearest>${areaBatchStoreName(row.nearestStore,located&&row.nearestStoreCode)}</td>
        <td data-area-nearest-vehicles>${esc(vehicle)}</td><td>${distance}</td><td data-area-bw>${esc(fullWeek?'월~토 · 주 6회':approval[3])}</td>`,
      notes:`${row.decision==='O'?fixedDays:''}<div>${esc(row.reason||row.evidence||'—')}</div>
        <details><summary>조회 근거</summary>
          <div>담당 권역 ${esc(MapPeriodUi.approvalRegion(row))}</div>
          <div>최근접 호차 배송요일 <span data-area-nearest-weekdays>${esc(weekdays)}</span></div>
          ${row.decision==='O'?'':fixedDays}
          <div data-area-dispatch-reference>${esc(MapPeriodUi.areaDispatchReference(row))}</div>
          ${[row.weekdayEvidence,row.boundaryEvidence].filter(Boolean).map(text=>'<div>'+esc(text)+'</div>').join('')}
          <div data-area-activity style="white-space:pre-line">${esc(row.activityEvidence||'')}</div>
          ${row.reason&&row.evidence&&row.evidence!==row.reason?`<div>${esc(row.evidence)}</div>`:''}</details>
        ${located?nearbyRegisteredMarkup(row):''}
        ${located&&stageAddressBatchEnabled()&&row.nearestStoreCode?
          '<details class="areaDatedDispatch"><summary>적용일 실제 배차·배송완료</summary><div></div></details>':''}`
    };
  }

  function areaBatchStoreName(name,canLocate){
    return name&&canLocate?`<button type="button" data-area-store aria-label="${esc(name)} 지도에서 보기">${esc(name)}</button>`:esc(name||'—');
  }

  function logisticsBatchCells(row,located) {
    const selected=row.logisticsJejuExcluded?null:logisticsCandidate(row);
    const [, ...cells]=logisticsEngine.logisticsResultCells(row);
    const candidates=row.logisticsJejuExcluded?[]:row.logisticsCandidates||[];
    const showChoices=row.logisticsBand!=='WITHIN_1KM'&&(candidates.length>1||row.logisticsOutside&&candidates.length>0);
    const selection=showChoices?`<label>인접 호차 <select data-logistics-candidate aria-label="배송예정 근거 호차">
      ${!selected?'<option value="" selected disabled>담당 센터 확인 필요</option>':''}
      ${candidates.map(candidate=>{
        const reference=row.logisticsOutside&&!candidate.territoryQualified;
        return `<option value="${esc(candidate.key)}"${candidate===selected?' selected':''}${reference?' disabled':''}>
          ${esc(vehicleLabel(candidate.vehicle))} · ${esc(candidate.centerLabel)}${reference?' · 참고':candidate===selected?' · 선택':''}</option>`;
      }).join('')}</select></label>`:'';
    const meters=row.logisticsJejuExcluded?null:selected?.distanceMeters??row.nearestDistanceMeters;
    const store=row.logisticsJejuExcluded?'':selected?.nearestStore||row.nearestStore;
    const review=row.reviewReason||row.charterRate?.reason;
    const freshness=row.logisticsJejuExcluded?'':logisticsCharterFreshness(row.charterRate);
    const weekdayEvidence=logisticsWeekdayEvidence(selected);
    const assessment=logisticsAssessmentLines(row);
    const combined=row.logisticsBand==='WITHIN_1KM'?candidates.map(route=>
      vehicleLabel(route.vehicle)+' '+(route.weekdays?.join('·')||'요일 확인 필요')).join(' / '):'';
    const stores=row.logisticsJejuExcluded?[]:(row.logisticsRouteStores||[]).map(corroboratingLogisticsStore);
    const positionChecks=logisticsCoordinateEvidence(row);
    const nearby=(row.logisticsNearbyRoutes||[]).map(route=>[
      vehicleLabel(route.vehicle),route.weekdays?.join('·')||'요일 미확인',route.distanceMeters+'m'
    ].join(' · '));
    return {
      values:cells.map(cell=>`<td>${esc(cell)}</td>`).join(''),
      detail:`${review?`<div>${esc(review)}</div>`:''}
        ${located?`<div>조회 좌표 ${row.lat.toFixed(6)}, ${row.lng.toFixed(6)}</div>`:''}
        ${store?`<div>${selected?.exactAddressMatch?'동일 주소 운영 매장':'최근접 운영 매장'} ${areaBatchStoreName(store,located&&(selected?.nearestStoreCode||row.nearestStoreCode))}</div>`:''}
        ${Number.isFinite(meters)?`<div>직선거리 ${meters.toLocaleString('ko-KR')}m</div>`:''}
        ${combined?`<div>${esc(combined)}</div>`:''}
        ${assessment.map(line=>`<div>${esc(line)}</div>`).join('')}
        ${nearby.length?`<details><summary>1~5km 인근호차 ${nearby.length}개</summary>${nearby.map(line=>`<div>${esc(line)}</div>`).join('')}</details>`:''}
        ${stores.length?`<details><summary>근거 운영 매장 ${stores.length}곳</summary>${stores.map(line=>`<div>${esc(line)}</div>`).join('')}</details>`:''}
        ${positionChecks.length?`<details><summary>운영 매장 좌표 검증 ${positionChecks.length}곳</summary>${positionChecks.map(line=>`<div>${esc(line)}</div>`).join('')}</details>`:''}
        ${weekdayEvidence?`<div>${esc(weekdayEvidence)}</div>`:''}
        ${freshness?`<div class="areaInquiryHint">${esc(freshness)}</div>`:''}${selection}`
    };
  }

  function appendBatchResult(list, row, index, appendInOrder = false) {
    const template = document.createElement('template');
    const pointLabel={OFFICIAL_PUBLIC_PARCEL:'공식 필지 대표점',OFFICIAL_PUBLIC_ADDRESS:'공식 주소 대표점',
      OFFICIAL_PUBLIC_BUILDING:'공식 자료 건물 위치',MAP_CLICK_TEMPORARY:'지도에서 직접 선택한 임시 위치'}[row.coordinateSource];
    const located=row.lookupStatus==='SUCCESS'&&Number.isFinite(row.lat)&&Number.isFinite(row.lng);
    const locationLabel=row.userSelectedLocation||row.lookupState==='USER_SELECTED_LOCATION'
      ?areaLocationLabels.USER_SELECTED_LOCATION:pointLabel||areaLocationLabels[row.lookupState];
    const canLookUp=stageAddressBatchEnabled()&&row.lookupState==='SOURCE_NOT_COVERED'&&unifiedAddressQuery(row.address)&&
      completeAddressRegion(NewAreaRequests.addressQuery(row.address))&&NewAreaRequests.addressQueries(row.address).length===1&&
      window.KAKAO_MAP_CONFIG?.allowExternalAddressLookup===true;
    const logistics=newAreaWorkflow==='logistics',fields=logistics?logisticsBatchCells(row,located):areaBatchCells(row,located);
    const inputAddress=logistics?logisticsEngine.logisticsResultCells(row)[0]:row.originalAddress??row.address;
    const searched=batchSearchedAddress(row);
    const distinctSearch=distinctBatchAddress(inputAddress,searched);
    const addressEvidence=`${distinctSearch?`<details class="areaAddressDetails"><summary>검색 주소</summary><div>${esc(searched)}</div></details>`:''}
        ${locationLabel?`<div class="areaInquiryHint" data-area-location-label>${esc(locationLabel)}</div>`:''}`;
    const rowActions=`${canLookUp?'<button type="button" class="tiny" data-area-provider>외부 주소 1건 확인</button>':''}
      <details class="areaRowEdit"><summary>이 행 수정</summary><form>
        <label>주소 <input name="address" required value="${esc(row.address)}"></label>
        ${logistics?'':`<label>고객정보 <input name="customer" value="${esc(row.customer||'')}"></label>`}
        <button type="submit" class="tiny">이 행 재조회</button>
      </form></details>`;
    const rowCells=logistics?
      `<td><details class="areaLogisticsDetails"><summary>${esc(inputAddress)}</summary>
        ${addressEvidence}${fields.detail}
        <button type="button" class="judgeCard batchResult" data-judged="${index}">${located?'지도 보기':'위치 확인'}</button>
        ${rowActions}</details></td>${fields.values}`:
      `<td><button type="button" class="judgeCard batchResult" data-judged="${index}" aria-label="${index+1}번 ${located?'지도 보기':'위치 확인'}">${index+1}</button></td>
      <td>${esc(inputAddress)}${row.customer?`<div class="areaInquiryHint">${esc(row.customer)}</div>`:''}${addressEvidence}</td>
      ${fields.values}<td>${fields.notes}${rowActions}</td>`;
    template.innerHTML = `<tr class="areaBatchEntry" data-area-index="${index}" data-location-state="${esc(row.lookupState||'')}">${rowCells}</tr>`;
    const entry = template.content.firstElementChild;
    const button = entry.querySelector?.('[data-judged]') || entry;
    const mapStore=entry.querySelector?.('[data-area-store]');
    if(mapStore)mapStore.onclick=()=>button.click();
    bindNewAreaDatedDispatch(entry,row);
    bindNearbyRegistered(entry,row);
    const edit=entry.querySelector?.('.areaRowEdit form');
    const owner=newAreaBatch;
    if(edit)edit.onsubmit=event=>{
      event.preventDefault();
      if(owner!==newAreaBatch||newAreaBusy)return;
      reviseNewAreaRow(index,edit,owner);
    };
    const provider=entry.querySelector?.('[data-area-provider]');
    if(provider)provider.onclick=()=>{
      if(owner===newAreaBatch)void runNewArea('#newAreaBatchInput','#newAreaBatchStatus','#newAreaBatchResults',true,index,true);
    };
    const override=entry.querySelector?.('[data-logistics-candidate]');
    if(override)override.onchange=()=>{
      const changed=logisticsEngine.selectLogisticsCandidate(row,override.value);
      updateLogisticsRow(changed,'[data-logistics-candidate]');
    };
    function updateLogisticsRow(changed,selector){
      if(newAreaBusy||owner!==newAreaBatch||newAreaBatchStale())return;
      const priced=logisticsEngine.applyLogisticsCharterRate(changed,owner.charterEstimator);
      owner.judged[index]=priced;
      const liveList=$('#newAreaBatchResults');
      appendBatchResult(liveList,priced,index);publishNewAreaResults();
      const control=liveList.querySelector?.(`[data-area-index="${index}"] ${selector}`);
      const details=control?.closest?.('details');
      if(details)details.open=true;
      control?.focus();
    }
    entry.hidden=newAreaFilter!=='all'&&resultFilter(row)!==newAreaFilter;
    if(appendInOrder)list.insertBefore(entry,null);
    else {
      const existing=[...list.children].find(item=>Number(item.dataset.areaIndex??item.dataset.judged)===index);
      existing?.remove();
      const next = [...list.children].find(item=>Number(item.dataset.areaIndex??item.dataset.judged)>index);
      list.insertBefore(entry,next||null);
    }
    button.onclick = () => {
      if(newAreaBusy||owner!==newAreaBatch||newAreaBatchStale())return;
      if (!located) {
        const dialog = $('#mapBatchDialog'), manual = $('#manualRouteTool');
        if (row.inputAmbiguous || (!row.customerCode && /^[A-Z]\d{3,}$/i.test(row.address))) return;
        if (row.customerCode && window.MapManualPins?.open) { dialog?.close(); void window.MapManualPins.open(row.customerCode); return; }
        if (!row.customerCode && dialog?.open && newAreaBatch && !newAreaBusy && state.map) {
          reviewNewAreaPosition(row,index,dialog);
          return;
        }
        manual.open = true; manual.hidden = false; manual.inert = false; manual.dataset.modeHidden = 'false';
        $('#manualLabel').value = row.address;
        $('#manualLat').value = ''; $('#manualLng').value = '';
        if (dialog?.open) dialog.append(manual);
        else activateSheet('manual');
        $('#manualStatus').textContent = '이 주소의 확인된 위도·경도를 입력하고 좌표 지점 추가 후 신규권역 일괄 판단을 다시 실행해 주세요.';
        $('#manualLat').focus();
        return;
      }
      $('#mapBatchDialog')?.close();
      showVirtual({...row,address:row.resolvedAddress||row.address,customerName:row.customer||'조회 주소',
        customerMatchState:row.customerCode?'REGISTERED':'UNCONFIRMED',
        batchComparisonCode:logisticsCandidate(row)?.nearestStoreCode||row.nearestStoreCode});
    };
  }

  function renderNewAreaBatchRows() {
    const list=$('#newAreaBatchResults'),fragment=document.createDocumentFragment?.();
    if(!fragment)list.replaceChildren();
    newAreaBatch?.judged.forEach((row,index)=>{if(row)appendBatchResult(fragment||list,row,index,true);});
    if(fragment)list.replaceChildren(fragment);
  }

  function reviseNewAreaRow(index,form,batch) {
    const input=$('#newAreaBatchInput'),status=$('#newAreaBatchStatus');
    if(batch.input!==input.value||batch.sourceVersion!==newAreaSourceVersion())return;
    const addressOnly=newAreaWorkflow==='logistics';
    const edited=window.MapNewAreaRowEdit?.replace(input.value,index,batch.rows[index]?.originalInput,
      {address:form.elements.address.value,...(!addressOnly&&{customer:form.elements.customer.value})},{addressOnly});
    const row=edited&&parseAreaBatchText(edited.originalInput)[0];
    if(!row||row.inputAmbiguous){status.textContent=addressOnly?'이 행의 주소를 확인해 주세요.':'이 행의 주소·고객정보를 확인해 주세요.';return;}
    input.value=edited.input;
    batch.input=input.value;
    batch.rows[index]=row;
    batch.manualPoints.delete(index);
    batch.judged[index]=undefined;
    batch.logisticsDrafts?.delete(index);
    batch.logisticsCoverageReady?.delete(index);
    void runNewArea('#newAreaBatchInput','#newAreaBatchStatus','#newAreaBatchResults',true,index);
  }

  function publishNewAreaResults() {
    state.newAreaResults = newAreaBusy||newAreaBatchStale()?[]:newAreaBatch?.judged.filter(Boolean)||[];
    const region=$('#newAreaResultRegion');
    if(region)region.hidden=!state.newAreaResults.length&&(!newAreaBatchStale()||!$('#newAreaBatchResults').children.length);
    const empty=!canExportNewArea();
    for(const id of ['#exportNewAreaCsv','#exportNewAreaExcel','#copyAreaDecision','#copyAreaMatching','#copyLogisticsResults']) {
      const control=$(id);
      if(control)control.disabled=empty;
    }
    updateNewAreaBatchSummary(newAreaBatch?undefined:parseNewArea('#newAreaBatchInput').length);
  }

  function newAreaExportRows() {
    return newAreaBatch?newAreaBatch.rows.map((row,index)=>newAreaBatch.judged[index]||{
      ...row,decision:'검토',reason:'미처리 · 조회 필요',reviewReason:'미처리 · 조회 필요'
    }):state.newAreaResults;
  }

  async function runNewArea(inputId, statusId, resultId, retry = false, onlyIndex = null, allowProvider = false, refreshed = false) {
    if (newAreaBusy) return;
    const status = $(statusId), list = $(resultId);
    const started=performance.now();
    let addressMs=0,prepareMs=0,decisionMs=0,logisticsMs=0,externalAddressMs=0,externalAddressRequests=0,externalProviderRequests=0,renderMs=0,setupMs=0;
    const stage=stageAddressBatchEnabled(),workflow=newAreaWorkflow,logistics=workflow==='logistics';
    const addressTiming={requests:0,storedHits:0,server:{}};
    if (state.mode !== 'BASE_60D') { status.textContent = '매장·권역 지도에서 조회해 주세요.'; return; }
    let periodKey = state.rangeStart + '|' + state.rangeEnd;
    const input = $(inputId).value;
    const sourceVersion = newAreaSourceVersion();
    const sameBatch = newAreaBatch?.input===input && !newAreaBatchStale() &&
      (!newAreaBatch.staffScope||newAreaBatch.staffScope.isCurrent());
    if(retry && !sameBatch){
      status.textContent='조회 조건이 바뀌었습니다. 다시 판단해 주세요.';return;
    }
    if(!sameBatch||!retry&&!newAreaBatch.interrupted){
      const manualPoints=sameBatch?newAreaBatch.manualPoints:new Map();
      clearNewAreaBatch(false);
      const rows = parseNewArea(inputId);
      if(!rows.length){status.textContent='주소를 입력해주세요.';return;}
      newAreaBatch={input,periodKey,sourceVersion,rows,manualPoints,judged:new Array(rows.length),
        logisticsDrafts:new Map(),logisticsCoverageReady:new Set(),
        staffScope:stage?NewAreaRequests.stageStoredAddressCache(snapshotMeta?.sourceGeneration,sourceVersion):null};
    }
    const owner=newAreaBatch,{rows,judged,manualPoints,logisticsDrafts,logisticsCoverageReady}=owner;
    const indexes=rows.map((_row,index)=>index).filter(index=>(onlyIndex===null||onlyIndex===index)&&
      (!judged[index]||retry&&retryableAreaRow(rows[index],judged[index])));
    if(!indexes.length)return;
    const lookupIndexes=logistics?indexes.filter(index=>!logisticsDrafts.has(index)):indexes;
    stopAreaActivity();
    const requestId = ++newAreaRequestId;
    const controller = batchController = new AbortController();
    const {signal} = controller;
    const ownsInput=()=>requestId===newAreaRequestId&&!signal.aborted&&state.mode==='BASE_60D'&&newAreaWorkflow===workflow&&$(inputId).value===input;
    const inputIsCurrent = () => ownsInput()&&periodKey===state.rangeStart+'|'+state.rangeEnd;
    const current = () => inputIsCurrent() && !newAreaBatchStale();
    const selectedPoints=new Map();
    for(const [address,point] of newAreaSelectedPoints){
      if(point.sourceVersion===owner.sourceVersion)selectedPoints.set(address,point);
    }
    if(onlyIndex!==null)selectedPoints.delete(rows[onlyIndex].address);
    const batch = {requestId,signal,customers:new Map(),queries:new Map(),blocked:null,selectedPoints};
    batch.queriedAddresses=new Set();
    batch.recordProvider=(elapsed,calls)=>{
      externalAddressMs+=elapsed;
      externalAddressRequests++;
      externalProviderRequests+=calls;
    };
    const exactMatches=new Map(),targetedLogistics=new Map();
    let dispatchPending, charterPending, loadError;
    let restart=false;
    const retainedPoints=new Map();
    for(const index of indexes){
      const row=rows[index];
      const point=manualPoints.get(index)||batch.selectedPoints.get(row.address);
      if(point)retainedPoints.set(index,point);
    }
    const pendingArea=new Set();
    let rateReady=false, estimator;
    let next = 0, completed = 0, progressStage='조회 자료 준비 중', lastProgressPaint=-Infinity, progressTimer;
    list.replaceChildren();
    setNewAreaBusy(true);
    publishNewAreaResults();
    const counts={done:0,located:0,manual:0,candidate:0,outside:0,failed:0,blocked:0,assigned:0,judged:0,inside:0};
    function countResult(row, change) {
      if(!row)return;
      counts.done+=change;
      if(row.lookupStatus==='SUCCESS'||newAreaCoordinate(row)){
        if(row.lookupState==='USER_SELECTED_LOCATION')counts.manual+=change;
        else counts.located+=change;
        if(row.nearestBaseVehicle||row.nearestDispatch?.length)counts.assigned+=change;
        if(row.decision==='O'||row.decision==='X')counts.judged+=change;
      }
      else if(failedAreaResult(row))counts.failed+=change;
      else if(row.lookupStatus==='LIMIT'||row.lookupState==='LOOKUP_BLOCKED')counts.blocked+=change;
      else if(row.inputAmbiguous||row.lookupState==='CANDIDATE_REVIEW')counts.candidate+=change;
      else counts.outside+=change;
      if(row.decision==='O')counts.inside+=change;
    }
    function finalize(index,row){
      countResult(judged[index],-1);
      judged[index]=row;
      countResult(row,1);
    }
    judged.forEach(row=>countResult(row,1));
    function showProgress(force=true) {
      const now=performance.now();
      if(!force&&now-lastProgressPaint<150){
        progressTimer??=setTimeout(()=>{
          progressTimer=undefined;
          if(current()&&batchController===controller)showProgress();
        },150-(now-lastProgressPaint));
        return;
      }
      clearTimeout(progressTimer);
      progressTimer=undefined;
      lastProgressPaint=now;
      const summary=newAreaBatchProgressText(rows.length,counts.done-pendingArea.size,counts.failed,counts.located);
      if(newAreaBusy){
        status.textContent=progressStage+' · '+summary;
        const processed=completed&&completed<lookupIndexes.length?' · 주소 처리 '+completed+'/'+lookupIndexes.length:'';
        showNewAreaBatchProgress(counts.done-pendingArea.size,rows.length,progressStage+processed+(counts.failed?' · 실패 '+counts.failed:''));
        return;
      }
      if(counts.done===rows.length)showNewAreaBatchProgress(counts.done,rows.length,progressStage);
      status.textContent=(counts.done===rows.length?'조회 완료 100%':'조회 미완료')+' · '+Math.floor((now-started)/1000)+'초 · '+`입력 ${rows.length} · 처리 ${counts.done} · 위치 확인 ${counts.located}`+
        (logistics?'':` · 직접 지정 ${counts.manual} · 후보·입력 검토 ${counts.candidate} · 자료 범위 밖 ${counts.outside} · 권한·한도 ${counts.blocked}`)+
        ` · 조회 실패 ${counts.failed} · 남은 ${rows.length-counts.done}`+
        (logistics?'':` · 권역 판단 가능 ${counts.judged}`);
      updateNewAreaBatchSummary();
    }
    async function worker() {
      while (current() && next<lookupIndexes.length) {
        const index=lookupIndexes[next++], row=rows[index];
        const exact=exactMatches.get(index);
        const decisionStarted=performance.now();
        let result;
        try {
          if(!row.inputAmbiguous&&MapPeriodUi.isJejuDeliveryAddress(row.address))result=judgeNewAreaPoint(row,null,batch);
          else if(exact?.customerCode) {
            const saved=newAreaCoordinate(exact.row,{fixedOnly:true});
            result=judgeNewAreaPoint(row,saved,batch);
            if(!saved)result={...result,resolvedAddress:exact.address,lookupState:'CANDIDATE_REVIEW',reason:'기존 운영 매장 위치 확인 필요'};
          }
          else if(retainedPoints.has(index)) result=judgeNewAreaPoint(row,retainedPoints.get(index),batch);
          else if(logistics&&!row.address&&!row.inputAmbiguous) result={...row,blankInput:true};
          else if(row.inputAmbiguous) result=await judgeNewAreaRow(row,signal,batch);
          else if(batch.stageRows) result=await judgeStoredBatchAreaRow(row,batch.stageRows.get(index),batch);
          else result=await judgeBatchRow(row,signal,batch);
        }
        catch (error) {
          if (!current()) return;
          if (NewAreaRequests.stopsExternal(error) || window.kakaoGeocoder?.blockedReason) batch.blocked=error.code || 'GEOCODE_AUTOMATICALLY_BLOCKED';
          const lookupStatus=NewAreaRequests.outcome(error);
          const reason=lookupStatus==='LIMIT'?'일일 주소 조회 한도 대기':lookupStatus==='DEFERRED'?NewAreaRequests.message(error):'조회 실패 · 검토필요';
          const unresolved=judgeNewAreaPoint(row,null);
          result={...unresolved,reason:unresolved.decision==='X'?unresolved.reason:reason,
            evidence:[unresolved.decision==='X'?unresolved.evidence:'',NewAreaRequests.message(error),'원문 보존'].filter(Boolean).join(' · '),
            lookupStatus,lookupState:lookupStatus==='FAILED'?'LOOKUP_FAILED':lookupStatus==='LIMIT'?'LOOKUP_BLOCKED':'SOURCE_NOT_COVERED',
            lookupError:lookupStatus==='FAILED'};
        }
        decisionMs+=performance.now()-decisionStarted;
        if (!current()) return;
        if(logistics){
          const started=performance.now();
          const match=exact||logisticsExactMatch(row,result,targetedLogistics.get(index));
          if(match?.conflict)result={...result,logisticsExactStoreConflict:true,logisticsExactStoreConflictReason:match.reason};
          else if(match)result={...result,logisticsExactStore:{
            customerCode:match.customerCode,customerName:match.customerName,address:match.address,center:match.center
          }};
          result=logisticsEngine.reviewLogisticsBuildingOptions(result,result.logisticsBuildingOptions,
            candidate=>reviewLogisticsResult(candidate,batch.evidence));
          logisticsMs+=performance.now()-started;
        }
        if(logistics&&rateReady&&!result.logisticsUnlocatedStores?.length){
          finalize(index,logisticsEngine.applyLogisticsCharterRate(result,estimator));
        }else if(logistics){
          logisticsDrafts.set(index,result);
          logisticsCoverageReady.delete(index);
        }else{
          countResult(judged[index],-1);
          judged[index]=result;
          if(stage&&result.locationReviewGaps?.nearbyUnlocated)pendingArea.add(index);
          countResult(result,1);
        }
        completed++;
        showProgress(false);
        if(completed%16===0)await new Promise(resolve=>setTimeout(resolve,0));
      }
    }
    try {
      showProgress();
      if(logistics&&!logisticsEngine){
        try{logisticsEngine=window.MapLogisticsReview||await import('./logistics-review.mjs?v=20261215-dedicated');}
        catch{
          loadError='순증물류비 검토를 불러오지 못했습니다. 다시 조회해 주세요.';
          return;
        }
        if(!current())return;
      }
      if(logistics&&usesNightDispatchOperating()&&!recentOperationsReport){
        progressStage='등록 주소와 최근 배차 확인 중';showProgress();
        if(!recentOperationsReport)await refreshRecentOperations();
        if(!ownsInput())return;
        if(!retry&&owner.fixedVersion===undefined){
          periodKey=owner.periodKey=state.rangeStart+'|'+state.rangeEnd;
          owner.sourceVersion=newAreaSourceVersion();
        }
        if(!current()){
          restart=!retry&&!refreshed&&inputIsCurrent();
          return;
        }
        if(!recentOperationsReport){
          loadError='최근 배차 자료를 불러오지 못했습니다. 다시 조회해 주세요.';
          return;
        }
      }
      if(logistics&&usesNightDispatchOperating()){
        const pending=lookupIndexes.filter(index=>!retainedPoints.has(index)&&rows[index].address&&!rows[index].inputAmbiguous&&
          !MapPeriodUi.isJejuDeliveryAddress(rows[index].address));
        if(customerRegistry?.operatingOnly?.()&&pending.length){
          progressStage='등록 주소 확인 중';showProgress();
          try {
            const chunks=logisticsRegistrationChunks(pending,index=>[...new Set([rows[index].address,
              ...NewAreaRequests.addressQueries(rows[index].address,Phase2bUi.addressVariants)])].slice(0,6));
            for(const chunk of chunks){
              const matches=await lookupTargetedCustomers(chunk.map(({queries})=>queries),signal,'logistics-targeted-'+requestId);
              if(!current())return;
              chunk.forEach(({item:index},i)=>targetedLogistics.set(index,matches[i]));
            }
          } catch(error) {
            if(error?.status===409&&archiveView&&!retry&&!refreshed&&current()&&!counts.done){
              const previous=customerRegistry.currentVersion();
              progressStage='등록 원장 버전 재확인 중';showProgress();
              const synced=await pollGeneralSnapshot().catch(()=>null);
              if(synced?.ok&&customerRegistry.currentVersion()!==previous&&inputIsCurrent()&&!current()){
                restart=true;return;
              }
            }
            if(current())loadError='등록 주소 조회에 실패했습니다. 다시 조회해 주세요.';
            return;
          }
        }
        for(const index of pending){
          const match=logisticsExactMatch(rows[index],null,targetedLogistics.get(index));
          if(match)exactMatches.set(index,match);
        }
      }
      const exactCodes=[...exactMatches.values()].flatMap(match=>match.customerCode?[match.customerCode]:[]);
      if(logistics)charterPending=loadLogisticsCharterEstimator(signal).then(value=>{
        if(current()){
          rateReady=true;
          owner.charterEstimator=estimator=value;
        }
        return value;
      });
      if (stage) {
        progressStage='저장 주소 확인 중';showProgress();
        const requested=lookupIndexes.filter(index=>!retainedPoints.has(index)&&!exactMatches.get(index)?.customerCode&&(!logistics||rows[index].address)&&!rows[index].inputAmbiguous&&
          !MapPeriodUi.isJejuDeliveryAddress(rows[index].address));
        const addressStarted=performance.now();
        setupMs=addressStarted-started;
        const useSingle=requested.length===1&&(rows.length===1||allowProvider);
        const evidence=useSingle
          ?stageSingleAreaEvidence(rows[requested[0]],signal,requestId).then(result=>[result])
          :requested.length?stageBatchAddressEvidence(requested.map(index=>rows[index]),signal,requestId,addressTiming):Promise.resolve([]);
        const prepareStarted=performance.now();
        // Prepare the fixed registry while the one protected address request is in flight.
        if(requested.length>1&&snapshotMeta?.sourceGeneration)newAreaLocations();
        prepareMs=performance.now()-prepareStarted;
        const [results]=await Promise.all([evidence,prepareNewAreaLocality()]);
        addressMs=Math.round(performance.now()-addressStarted);
        const conflict=results.some(result=>NewAreaRequests.storedAddressConflict(result));
        if(!retry&&!refreshed&&inputIsCurrent()&&(conflict||!current())){
          // No external request has started. Only restart after a verified
          // source change and only once for the same user's input.
          if(conflict&&current())await pollGeneralSnapshot({recovering:true});
          if(inputIsCurrent()&&!current()){restart=true;return;}
        }
        if(!current())return;
        for(const [index,rowIndex] of requested.entries())results[index]=preferVerifiedDecisionBuilding(rows[rowIndex],results[index],logistics);
        if(logistics&&customerRegistry?.operatingOnly?.()){
          const aliases=requested.flatMap((index,i)=>{
            const result=results[i];
            const group=[...new Set([result?.officialRoad,result?.officialLot,result?.resolvedAddress]
              .filter(value=>value&&normalizeSearchAddress(value)!==normalizeSearchAddress(rows[index].address)))];
            return group.length?[[index,group,result]]:[];
          });
          try{
            for(const chunk of logisticsRegistrationChunks(aliases,([,group])=>group)){
              const matches=await lookupTargetedCustomers(chunk.map(({queries})=>queries),signal,'logistics-targeted-'+requestId);
              if(!current())return;
              chunk.forEach(({item:[index,,result]},i)=>{
                const previous=targetedLogistics.get(index), next=matches[i];
                const verified=new Map([...(previous?.rows??[]),...next.rows].map(row=>[row.customerCode,row]));
                const merged={complete:next.complete&&previous?.complete!==false,rows:[...verified.values()]};
                targetedLogistics.set(index,merged);
                const match=logisticsExactMatch(rows[index],result,merged);
                if(match)exactMatches.set(index,match);
              });
            }
          } catch {
            if(current())loadError='공식 주소의 등록 매장 확인에 실패했습니다. 다시 조회해 주세요.';
            return;
          }
        }
        dispatchPending=prepareNewAreaDispatch([...new Set([...exactCodes,...[...exactMatches.values()]
          .flatMap(match=>match.customerCode?[match.customerCode]:[])])]);
        batch.stageRows=new Map(requested.map((index,i)=>[index,results[i]]));
        if(results.some((result,index)=>NewAreaRequests.canSupplementDecisionAddress(result)||
            result?.status==='INVALID_ADDRESS'&&rows[requested[index]].inputKind==='UNPARSED')){
          await window.KakaoMapsAdapter?.refreshAddressLookup?.();
          const singleAddress=requested.length===1&&(retry||allowProvider||rows.length===1);
          const enabled=()=>current()&&(window.KAKAO_MAP_CONFIG?.allowExternalBatchAddressLookup===true||singleAddress)&&
            window.KAKAO_MAP_CONFIG?.allowExternalAddressLookup===true&&window.kakaoGeocoder?.serverProxy===true;
          if(enabled()&&requested.length>1&&window.KAKAO_MAP_CONFIG?.supportsAreaAddressBatch===true){
            const inputs=results.flatMap((result,i)=>{
              const index=requested[i];
              if(logistics&&exactMatches.get(index)?.customerCode)return [];
              const input=areaProviderInput(rows[index],result);
              return input?[input]:[];
            });
            const record=batch.recordProvider;
            for(const input of inputs)for(const q of input.queries)batch.queriedAddresses.add(normalizeSearchAddress(q));
            batch.lookupAddress=logistics?preloadLogisticsAddresses(inputs,signal,requestId,record,enabled):
              preloadAreaAddresses(inputs,signal,requestId,record);
          }else if(current()&&enabled())batch.lookupAddress=NewAreaRequests.createBatchAddressLookup({signal,enabled,
            serial:window.KAKAO_MAP_CONFIG?.supportsPipelinedAddressLookup!==true,
            lookup:async(address,rowSignal,queries,assertExternalCurrent)=>{
              const start=performance.now();
              externalAddressRequests++;
              try{return await lookupInteractiveLocation(address,rowSignal,{
                allowOfficial:false,timeout:20_000,addressQueries:unifiedAddressQuery(address)?queries:[],assertExternalCurrent
              });}
              finally{externalAddressMs+=performance.now()-start;}
            }});
        }
      } else dispatchPending=prepareNewAreaDispatch(exactCodes);
      if(dispatchPending){
        progressStage='기준호차·배송요일 확인 중';showProgress();
        await dispatchPending;
      }
      if (!current()) return;
      owner.fixedVersion=newAreaFixedVersion();
      owner.decisionBasis=MapPeriodUi.logisticsDecisionBasis(usesNightDispatchOperating()?recentOperationsReport:null,baseVehicleMeta);
      if(usesNightDispatchOperating()&&recentOperationsReport?.staleWindow&&decisionWindowReady()){
        owner.decisionBasis.label=owner.decisionBasis.label.replace('최신 확정배차 확인 필요',
          recentOperationsReport.expectedEndDate+' 일요일 휴무 · 직전 검증본 기준');
      }
      batch.evidence=newAreaEvidence();
      progressStage=batch.lookupAddress?'외부 주소 확인 및 판정 중':'판정 중';showProgress();
      await Promise.all(Array.from({length:Math.min(3,lookupIndexes.length)},worker));
      if(!logistics&&stage&&current()){
        progressStage='500m 이내 운영 매장 위치 대조 중';showProgress();
        const updates=await confirmNewAreaStoreLocations(indexes,judged,batch,signal,requestId,current);
        if(!current())return;
        for(const [index,row] of updates||[])finalize(index,row);
        supplementAreaActivity(owner,batch.evidence,requestId);
        pendingArea.clear();
      }
      if(logistics&&current()){
        if(stage){
          progressStage='운영 매장 좌표 확인 중';showProgress();
          const pendingCoverage=indexes.filter(index=>logisticsDrafts.has(index)&&!logisticsCoverageReady.has(index));
          const drafts=pendingCoverage.map(index=>logisticsDrafts.get(index));
          await confirmLogisticsStoreLocations(drafts,batch.evidence,signal,requestId,current,batch);
          if(!current())return;
          pendingCoverage.forEach((index,offset)=>{
            logisticsDrafts.set(index,drafts[offset]);
            logisticsCoverageReady.add(index);
          });
        }
        progressStage='용차비 단가 확인 중';showProgress();
        estimator=await charterPending;
        if(!current())return;
        owner.charterEstimator=estimator;
        for(const index of indexes){
          if(!logisticsDrafts.has(index))continue;
          const result=logisticsEngine.applyLogisticsCharterRate(logisticsDrafts.get(index),estimator);
          countResult(judged[index],-1);
          judged[index]=result;
          countResult(result,1);
          logisticsDrafts.delete(index);
          logisticsCoverageReady.delete(index);
        }
      }
    } finally {
      clearTimeout(progressTimer);
      if (batchController===controller && requestId===newAreaRequestId) {
        const valid = current();
        controller.abort(); batchController=null; setNewAreaBusy(false);
        if(valid){
          owner.interrupted=Boolean(loadError);
          const renderStarted=performance.now();
          renderNewAreaBatchRows();publishNewAreaResults();showProgress();
          if(loadError)status.textContent=loadError;
          renderMs+=performance.now()-renderStarted;
          if(stage){
            list.setAttribute('data-batch-timing',JSON.stringify({rows:rows.length,completed:counts.done,located:counts.located,addressMs,
              candidate:counts.candidate,outside:counts.outside,blocked:counts.blocked,failed:counts.failed,assigned:counts.assigned,
              setupMs:Math.round(setupMs),prepareMs:Math.round(prepareMs),decisionMs:Math.round(decisionMs),renderMs:Math.round(renderMs),
              logisticsMs:Math.round(logisticsMs),externalAddressMs:Math.round(externalAddressMs),externalAddressRequests,externalProviderRequests,
              ...(batch.evidence&&{registryCenters:batch.evidence.centers}),
              ...(rows.length>1&&{addressRequests:addressTiming.requests,storedAddressHits:addressTiming.storedHits,server:addressTiming.server}),
              totalMs:Math.round(performance.now()-started)}));
            if(!document.hidden&&typeof requestAnimationFrame==='function')requestAnimationFrame(()=>requestAnimationFrame(()=>{
              if(requestId===newAreaRequestId)list.setAttribute('data-batch-paint',JSON.stringify({paintMs:Math.round(performance.now()-started)}));
            }));
          }
        } else if(restart){
          await runNewArea(inputId,statusId,resultId,false,null,false,true);
        } else {
          list.replaceChildren();
          publishNewAreaResults();
          status.textContent='조회 조건이 바뀌었습니다. 다시 판단해 주세요.';
        }
      }
    }
  }

  function distanceKm(a, b) {
    if ([a.lat, a.lng, b.lat, b.lng].some((value) => value == null || value === "")) return Infinity;
    const lat1 = Number(a.lat), lng1 = Number(a.lng), lat2 = Number(b.lat), lng2 = Number(b.lng);
    if (![lat1, lng1, lat2, lng2].every(Number.isFinite)) return NaN;
    const rad = Math.PI / 180;
    const dLat = (lat2 - lat1) * rad;
    const dLng = (lng2 - lng1) * rad;
    const value = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLng / 2) ** 2;
    return 6371 * 2 * Math.atan2(Math.sqrt(value), Math.sqrt(1 - value));
  }

  function formatDistance(value) { return Number.isFinite(Number(value)) ? `${Number(value).toFixed(Number(value) < 1 ? 2 : 1)}km` : "-"; }
  function normalizeVehicle(value) { return String(value || "").trim().replace(/호(?:차)?$/, ""); }
  function localDate(value=new Date()) { return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }).format(value); }
  const kstTimeOptions={timeZone:'Asia/Seoul',hour:'2-digit',minute:'2-digit',hour12:false};
  const kstMinuteFormat=new Intl.DateTimeFormat('ko-KR',kstTimeOptions);
  const kstSecondFormat=new Intl.DateTimeFormat('ko-KR',{...kstTimeOptions,second:'2-digit'});
  function formatTime(value,seconds=false) { if (!value) return ""; const date = new Date(value); return Number.isNaN(date.getTime()) ? "" : (seconds?kstSecondFormat:kstMinuteFormat).format(date); }
  function formatShort(value) { const date = new Date(`${value}T00:00:00`); return `${String(date.getMonth() + 1).padStart(2, "0")}월 ${String(date.getDate()).padStart(2, "0")}일`; }
  function daysBefore(value, count) { const date = new Date(`${value}T00:00:00`); date.setDate(date.getDate() - count); return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`; }
  function esc(value) { return String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char])); }
  function setSearchState(text, spin) { $("#searchState").innerHTML = spin ? `<span class="loading"><span class="spinner"></span>${esc(text)}</span>` : esc(text); }
  function searchFailureMessage(errors) {
    return errors.some(error => Number(error.status) >= 500)
      ? "검색 서버 오류 · 잠시 후 다시 시도해주세요. 현재 지도 유지"
      : "검색 요청 실패 · 연결 상태를 확인하고 다시 시도해주세요. 현재 지도 유지";
  }
  function isSilentRequestError(error) { return Boolean(error?.silent || error?.name === "AbortError"); }
  async function fetchJson(url, options = {}) {
    const { channel = new URL(url, location.href).pathname, timeout = 30000, ttl = 0 } = options;
    const previous = requestControllers.get(channel);
    if (previous) previous.controller.abort("superseded");
    const cached = memoryResponses.get(url);
    if (ttl && cached?.expiresAt > Date.now()) { requestControllers.delete(channel); return cached.value; }
    const controller = new AbortController();
    const token = Symbol(channel);
    requestControllers.set(channel, { controller, token });
    const requestSignal = options.signal;
    const abort = () => controller.abort("cancelled");
    requestSignal?.addEventListener("abort", abort, { once: true });
    if (requestSignal?.aborted) abort();
    const timer = setTimeout(() => controller.abort("timeout"), timeout);
    const started = performance.now();
    try {
      const prefetched = options.prefetch ? await options.prefetch(controller.signal) : null;
      const response = prefetched?.response || await fetch(url, { cache: "no-store", signal: controller.signal, headers: options.headers, method:options.method,body:options.body });
      options.onHeaders?.(response.headers);
      const apiName=new URL(url,location.href).pathname.split('/').pop();
      const timings=apiName==='map-startup'?response.headers.get('Server-Timing')?.match(/opsmap-startup-prepare;dur=(\d+(?:\.\d+)?)/):null;
      apiDiagnostics.set(apiName, {ms:prefetched?.ms??Math.round(performance.now()-started),status:response.status,
        cache:response.headers.get('X-Phase2B-Cache')||'미제공',restoreMs:Number(response.headers.get('X-Opsmap-Restore-Ms'))||null,
        ...(timings?{prepareMs:Number(timings[1])}:{})});
      const json = prefetched ? prefetched.json : await response.json().catch(error=>{if(response.ok)throw error;return {};});
      if (requestControllers.get(channel)?.token !== token) { const stale = new Error("STALE_RESPONSE"); stale.silent = true; throw stale; }
      if (!response.ok || json.error && !options.allowSourceError) {
        const retry=response.headers.get('Retry-After');
        const retryAfterMs=retry?Math.max(0,/^\d+$/.test(retry)?Number(retry)*1000:Date.parse(retry)-Date.now()):undefined;
        throw Object.assign(new Error(json.error || `HTTP_${response.status}`), {status:response.status,sourceHttp:json.sourceHttp,
          code:json.sourceCode || json.error || `HTTP_${response.status}`,retryAfterMs:Number.isFinite(retryAfterMs)?retryAfterMs:undefined});
      }
      if (ttl) {
        for(const [key,value] of memoryResponses)if(value.expiresAt<=Date.now())memoryResponses.delete(key);
        memoryResponses.delete(url);while(memoryResponses.size>=32)memoryResponses.delete(memoryResponses.keys().next().value);
        memoryResponses.set(url, { value: json, expiresAt: Date.now() + ttl });
      }
      return json;
    } catch (error) {
      throw Phase2bUi.requestError(error, { stale: requestControllers.get(channel)?.token !== token,
        aborted: controller.signal.aborted, reason: controller.signal.reason });
    } finally {
      clearTimeout(timer);
      requestSignal?.removeEventListener("abort", abort);
      if (requestControllers.get(channel)?.token === token) requestControllers.delete(channel);
    }
  }
  function showMobileMap() {
    if (innerWidth > 760) return;
    const wasOpen = document.body.classList.contains("mobileMap");
    document.body.classList.add("mobileMap");
    if (wasOpen) return;
    setTimeout(() => {
      mapCamera?.scheduleRelayout();
      positionDetailPopup();
    }, 60);
  }
  function hideMobileMap() { document.body.classList.remove("mobileMap", "routeSheetOpen"); }

  async function loadTodayStatus() {
    return loadOperationStatus(primarySelectedVehicle());
  }

  function updateOperationMetrics(row) {
    $("#opTotal").textContent = row?.totalStops ?? "-";
    $("#opCompleted").textContent = row?.completedStops ?? "-";
    $("#opRemaining").textContent = row?.remainingStops ?? "-";
    $("#opEta").textContent = state.selectedDate === localDate() ? formatTime(row?.estimatedEndAt) || "산출 대기" : "과거 —";
  }

  async function loadDailyCompletionEvidence(){
    if(dailyMeta?.roster)return loadRosterChronology();
    const vehicles=selectedVehicles(),vehicle=vehicles[0],meta=dailyMeta,date=state.selectedDate;
    if(stageAddressBatchEnabled())return;
    if(vehicles.length!==1||meta?.completionEvidence!=='DELIVERY_STATUS_RECORD_V1'||meta.retained||
      !meta.generatedAt||!operationStops.some(row=>row.status==='COMPLETED'))return;
    const key=[date,vehicle,meta.generatedAt].join('|'),view=dailyView;
    const entry=dailyEvidenceReads.get(key);
    if(entry?.applied===view||entry?.retryAt>Date.now())return;
    const query=new URLSearchParams({date,vehicle,observedAt:meta.generatedAt});
    const read=entry||{};
    if(!read.promise){
      read.promise=fetchJson('/api/map-phase2b/preview/daily-completions?'+query,{channel:'daily-completions:'+key,timeout:15000})
        .then(response=>{
          const result=response.data;
          if(response.ok!==true||result?.date!==date||result.vehicle!==vehicle||result.observedAt!==meta.generatedAt||
            result.complete!==true||!Array.isArray(result.events)||result.events.length>80)throw Error('DATED_ASSIGNMENTS_INCOMPLETE');
          return result.events;
        }).catch(()=>{read.promise=null;read.retryAt=Date.now()+30000;return null;});
      dailyEvidenceReads.set(key,read);
      while(dailyEvidenceReads.size>16)dailyEvidenceReads.delete(dailyEvidenceReads.keys().next().value);
    }
    const events=await read.promise;
    if(!events||view!==dailyView||!isDailyDataReady()||state.selectedDate!==date||dailyMeta?.generatedAt!==meta.generatedAt||
      selectedVehicles().join()!==vehicle||read.applied===view)return;
    const grouped=new Map();
    for(const item of events){
      const row=storeByVehicleAndCode.get(datedVisitKey(vehicle,item?.customerCode));
      if(row?.status!=='COMPLETED'||item?.event?.individual!==true)continue;
      const group=grouped.get(row)||[];group.push(item.event);grouped.set(row,group);
    }
    for(const [row,events] of grouped){
      row.actualDeliveryEvents=[...events,...(row.actualDeliveryEvents||[])];
      row.actualCompletedAt=row.actualDeliveryEvents.map(event=>event.at).sort()[0]||null;
    }
    read.applied=view;renderRunList();drawRoute();
  }

  async function loadOperationStatus() {
    if(isDailyDataReady())await loadBaseMap();
  }

  async function refreshSelectedDate({refresh=false}={}) {
    if(state.mode==='BASE_60D'){periodMeta=null;return changePeriod(state.rangeStart,state.rangeEnd);}
    if(state.selectedDate)return changeSelectedDate(state.selectedDate,null,{refresh});
    return selectLatestRoute();
  }

  function logisticsCharterFreshness(rate){
    const checked=new Date(rate?.verifiedAt||'');
    if(!Number.isFinite(checked.valueOf()))return '';
    return (rate.stale?'이전 검증 단가':'검증 단가')+' · '+localDate(checked)+' '+formatTime(checked)+' KST 기준';
  }

  function corroboratingLogisticsStore(store) {
    const schedules=store.routes.map(({vehicle,days})=>vehicleLabel(vehicle)+' '+(days.join('·')||'요일 미확인'));
    const weeks=new Set(store.routes.flatMap(route=>route.days));
    return [store.customerName,store.customerCode,store.address,
      Number.isFinite(store.distanceMeters)?store.distanceMeters.toLocaleString('ko-KR')+'m':'',
      ...schedules,weeks.size?'확인된 배송요일 주 '+weeks.size+'일':''].filter(Boolean).join(' · ');
  }

  function logisticsCoordinateEvidence(row){
    return [...(row.logisticsUnlocatedStores||[]),...(row.logisticsRecoveredStores||[])].map(store=>[
      store.customerName,store.customerCode,store.address,store.vehicle?vehicleLabel(store.vehicle):'기준호차 미확인',
      store.weekdays.length?store.weekdays.join('·'):'요일 미확인',
      '최근 90일 야간 확정배차 '+store.latest,store.recheck||'좌표 미확인'
    ].filter(Boolean).join(' · '));
  }

  function logisticsAssessmentLines(row) {
    if(row.logisticsJejuExcluded||row.blankInput)return [];
    const week=row.logisticsWeek,rate=row.charterRate;
    const representative=logisticsCandidate(row);
    const supplements=logisticsEngine?.logisticsSupplementDays(row)??[];
    const band=({WITHIN_1KM:'1km 이내 기준호차 합산',WITHIN_5KM:'인근호차 활용 검토',
      FAR:'5km 이내 기준호차 없음 · 별도 용차 검토',EXCLUDED:'배송외권역'})[row.logisticsBand];
    return [
      band&&(row.logisticsBand!=='FAR'||row.reviewStatus==='OUTSIDE')?band:'',
      week?.weekdays?.length?'확인된 배송요일 '+week.weekdays.join('·'):'',
      representative&&'대표 '+vehicleLabel(representative.vehicle)+' 배송요일 '+(representative.weekdays?.join('·')||'미확인'),
      supplements.length?'주변 호차 보완요일 '+supplements.join('·'):'',
      week?.missingDays?.length?'부족요일 '+week.missingDays.join('·')+
        (row.logisticsOutside?'':' · 주 '+week.requiredTrips+'회 용차 검토'):'',
      !week?.complete&&week?.uncoveredDays?.length?'미확인·부족 후보 요일 '+week.uncoveredDays.join('·'):'',
      Number.isSafeInteger(row.logisticsCharterUnitRate)&&row.reviewStatus==='REVIEW'?'검증된 회당 단가 · 실제 운행비는 검토 필요':'',
      row.logisticsAdditionalCharterCost===0?'추가 용차비 0원':'추가 용차비는 운행 횟수 확정 후 산정',
      rate?.basis||rate?.reason||(row.logisticsCharterRateUnconfirmed?'단가 확인 필요':'')
    ].filter(Boolean);
  }

  function logisticsExport(rows) {
    const detailHeadings=['순번','입력 주소','검색 주소','담당 물류센터','배송예정 호차','배송가능횟수','배송주기',
      '근거 운영 매장','직선거리','비고 및 검토 사유','고객정보','근거 매장 고객코드','배차표 기준일·확인 상태',
      '호차 후보','용차비 산정 근거','조회 위도','조회 경도','좌표 확인 상태','검토 상태'];
    const detailRows=rows.map((row,index)=>{
      if(row.blankInput)return Array(detailHeadings.length).fill('');
      const [inputAddress,center,vehicle,frequency,cycle,notes]=logisticsEngine.logisticsResultCells(row);
      const rate=row.charterRate;
      const distinctSearch=distinctBatchAddress(inputAddress,batchSearchedAddress(row));
      if(row.logisticsJejuExcluded)return [index+1,inputAddress,distinctSearch,center,vehicle,frequency,cycle,'','',notes,
        row.originalCustomer??row.customer??'','','','','제주도 배송 제외','','','',row.reviewStatus];
      const route=logisticsCandidate(row);
      const close=(row.logisticsCandidates||[]).map(item=>[row.logisticsBand==='WITHIN_1KM'?'1km 이내':row.logisticsBand==='WITHIN_5KM'?'1~5km':'',item]);
      const nearby=(row.logisticsNearbyRoutes||[]).map(item=>['1~5km',item]);
      const candidateDetails=[...close,...nearby].map(([band,item])=>
        [band,item.centerLabel,item.vehicle,item.frequency||'횟수 미확인',item.cycle||item.weekdays?.join(' '),item.nearestStore,
          item.referenceAddress,logisticsWeekdayEvidence(item),row.logisticsOutside&&(item.territoryQualified?'동일 행정구역 근거':'참고'),
          Number.isFinite(item.distanceMeters)?item.distanceMeters+'m':'',...(item.reviewReasons||[])].filter(Boolean).join(' · '));
      const costEvidence=[...logisticsAssessmentLines(row),logisticsCharterFreshness(rate),rate?.version,
        row.reviewReason].filter(Boolean).join(' · ');
      const corroboration=(row.logisticsRouteStores||[]).map(corroboratingLogisticsStore);
      return [index+1,inputAddress,distinctSearch,center,vehicle,frequency,cycle,
        route?.nearestStore||row.nearestStore||'',route?.distanceMeters??row.nearestDistanceMeters??'',
        notes,row.originalCustomer??row.customer??'',route?.nearestStoreCode||row.nearestStoreCode||'',
        row.logisticsFixedReference||MapPeriodUi.areaDispatchReference(row),
        [...candidateDetails,...corroboration,...logisticsCoordinateEvidence(row)].join('\n'),costEvidence,
        Number.isFinite(row.lat)?row.lat:'',Number.isFinite(row.lng)?row.lng:'',
        row.lookupState||row.lookupStatus||'',row.reviewStatus||''];
    });
    return {detailHeadings,detailRows};
  }

  function newAreaOutputSelection() {
    if(!canExportNewArea())return null;
    const owner=newAreaBatch,results=state.newAreaResults,workflow=newAreaWorkflow,date=$('#newAreaApplyDate').value;
    return {owner,workflow,date,rows:newAreaExportRows(),
      current:()=>owner===newAreaBatch&&results===state.newAreaResults&&workflow===newAreaWorkflow&&
        date===$('#newAreaApplyDate').value&&canExportNewArea()};
  }

  async function exportNewArea(format) {
    const selection=newAreaOutputSelection();
    if(!selection)return;
    const {owner,workflow,date,rows:results,current}=selection;
    if(workflow==='area'&&!$('#newAreaApplyDate').value){$('#newAreaBatchStatus').textContent='적용일을 선택해 주세요.';return;}
    if(workflow==='logistics'&&format!=='xlsx')return;
    const records=workflow==='logistics'?logisticsExport(results):{
      detailHeadings:MapPeriodUi.areaExportHeadings, detailRows:MapPeriodUi.areaExportRows(results,date)
    };
    let file;
    if(format==='xlsx'){
      try{
        const {buildOpsmapResultsXlsx}=await import('./opsmap-results-xlsx.mjs?v=20261222-area-days');
        if(!current())return;
        if(workflow==='area'){
          const {verifiedPostcodes}=await import('./area-postcodes.mjs?v=20261215-w');
          records.areaResults=results;
          records.postcodes=await verifiedPostcodes(results,newAreaLocality||await prepareNewAreaLocality());
          if(!current())return;
        }
        file=await buildOpsmapResultsXlsx({workflow,applyDate:date,
          decisionBasisLabel:owner?.decisionBasis?.label,...records});
      }catch{
        if(current())$('#newAreaBatchStatus').textContent='Excel 파일을 만들지 못했습니다. 다시 시도해 주세요.';
        return;
      }
    }else{
      const csv=[records.detailHeadings,...records.detailRows]
        .map(line=>line.map(value=>`"${String(value??'').replace(/"/g,'""')}"`).join(',')).join('\r\n');
      file={blob:new Blob(['\ufeff',csv],{type:'text/csv;charset=utf-8'}),filename:'신규권역판정.csv'};
    }
    if(!current())return;
    const link=document.createElement('a');
    link.href=URL.createObjectURL(file.blob);
    link.download=file.filename;
    link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),0);
  }

  let periodViewState = "loading";
  function setPeriodViewState(value) {
    periodViewState = value;
    $("#periodStoreList").setAttribute("data-state", value);
    $("#periodStoreList").setAttribute("aria-busy", String(value === "loading"));
    $("#periodIdentity").setAttribute("role", "status");
    if (["loading", "not-ready", "error"].includes(value)) $("#mapStatusSub").textContent =
      archiveView&&!primaryStartup&&generalMap&&!dateReady ? value==='error'?'최신 매장정보를 불러오지 못했습니다. 매장·권역 지도를 눌러 다시 시도해 주세요.':'최신 매장정보와 기준호차를 불러오고 있습니다.' :
        "조회 완료 전 · 이전 지도 유지 (선택 기간 결과 아님)";
  }
  function renderPeriodStoreList(rows = state.currentRows) {
    const panel = $("#periodStoreList"); if (!panel) return;
    if (state.mode === "BASE_60D" && !dateReady) {
      if (periodViewState === "out-of-range") {
        $("#periodStoreListCount").textContent = "범위 밖";
        panel.innerHTML = '<p class="notice show">조회 가능한 기간 범위 밖입니다. 조회 기간을 변경해 주세요.</p>';
        $("#periodListMore").hidden = true; return;
      }
      $("#periodStoreListCount").textContent = periodViewState === "loading" ? "조회 중" : periodViewState === "error" ? "미확인" : "준비 중";
      if(archiveView&&!primaryStartup&&generalMap){
        panel.textContent=$("#mapStatusSub").textContent;
        $("#periodListMore").hidden=true;
        return;
      }
      panel.innerHTML = `<p class="hint" role="status">${periodViewState === "loading" ? "기간 이력 조회 중입니다." : periodViewState === "error" ? "기간 조회 실패 · 매장 수 미확인" : "기간 이력이 아직 준비되지 않았습니다. 빈 결과가 아닙니다."} 이전 지도는 유지되며 선택 기간의 결과가 아닙니다.</p>`;
      $("#periodListMore").hidden = true; return;
    }
    const stores = rows.filter(row => !row.virtual);
    if (generalAllStores && snapshotReadState === 'error') {
      $('#periodStoreListCount').textContent = '전체 수 미확인';
      panel.textContent = '매장정보를 불러오지 못했습니다. 매장·권역 지도를 눌러 다시 조회해 주세요.';
      $('#periodListMore').hidden = true; return;
    }
    if (!stores.length && usesRecentOperations() && (usesNightDispatchOperating()? !recentOperationsReport:
        recentOperationsState === 'loading' || window.MapRecentOperations.recentCoverage(recentOperationsReport, state.centerFilter).state !== 'complete')) {
      $('#periodStoreListCount').textContent = recentOperationsState === 'loading' ? '확인 중' : '이력 미확인';
      panel.textContent = recentOperationsNotice();
      $('#periodListMore').hidden = true;
      return;
    }
    if(!stores.length&&periodMeta?.segmented===true&&periodMeta.aggregateComplete!==true){
      $('#periodStoreListCount').textContent='이력 미확인';
      panel.textContent='배송이력 확인 필요';
      $('#periodListMore').hidden=true;
      return;
    }
    if(!stores.length&&state.centerFilter&&baseVehicleStatus!=='READY'){
      $('#periodStoreListCount').textContent='미확인';panel.textContent=baseVehicleStatus==='ERROR'?'기준호차 조회 실패 · 센터 매장 수 확인 필요':'기준호차 확인 중 · 센터 매장 수 미확인';$('#periodListMore').hidden=true;return;
    }
    const visibleStores = periodListLimit ? stores.slice(0,periodListLimit) : [];
    $("#periodStoreListCount").textContent = stores.length + (adjacent?"개소":"개 매장");
    const operationList=usesRecentOperations();
    panel.innerHTML = visibleStores.map(row => {
      const activity=operationList ? currentOperationDetail(row).evidence :
        row.visitCount===null?'방문횟수 미확인':(row.visitCount??row.history?.length??0)+'회';
      return `<button class="resultItem periodStore${state.selected?.customerCode === row.customerCode ? " selected" : ""}" aria-pressed="${state.selected?.customerCode === row.customerCode}" ${adjacent?.pair?`data-side="${row.baseVehicle===adjacent.pair.left?'base':'peer'}"`:''} data-period-store="${esc(row.customerCode)}"><span class="periodCode">${esc(row.customerCode)}</span><b>${esc(row.customerName || row.customerCode)}</b><span>${esc(row.lastDeliveryDate || "")} · ${esc(vehicleLabel(row.vehicle))}</span><span>${esc(row.driverName || "기사 미등록")} · ${esc(activity)}</span></button>`;
    }).join("") || `<p class="hint">${stores.length ? '검색하거나 지도 핀을 선택하세요. 전체 목록은 요청할 때만 표시합니다.' : '조회 조건에 맞는 매장이 없습니다.'}</p>`;
    $("#periodListMore").hidden = !periodListLimit || stores.length <= periodListLimit;
    const toggle=$('#togglePeriodList');if(toggle){toggle.textContent=periodListLimit?'접기':'펼치기';toggle.setAttribute('aria-expanded',String(!!periodListLimit));}
    $("#periodListMore").textContent = periodListLimit ? '매장 100개 더 보기' : '목록 보기 (100개씩)';
    $$("[data-period-store]").forEach(button => button.onclick = () => { const row = stores.find(item => item.customerCode === button.dataset.periodStore); if (row) selectStore(row, null, true); });
  }

  function bindEvents() {
    $("#modePeriod").onclick = () => {
      if(closeFranchiseView()&&state.mode==='BASE_60D'&&dateReady){void loadBaseMap({viewportOnly:true});return;}
      if(state.mode==='BASE_60D'&&generalMap&&dateReady){
        if(recentPeriodNotice){recentPeriodNotice='';delete $('#freshnessState').dataset.periodNotice;void loadBaseMap();}
        return;
      }
      void initializeGeneral();
    };
    $("#modeDaily").onclick = () => {
      closeFranchiseView();
      return state.routeDate ? changeSelectedDate(state.routeDate) : selectLatestRoute();
    };
    if($('#modeFranchise'))$('#modeFranchise').onclick=openFranchiseView;
    $("#applyPeriod").onclick = () => { if(state.mode!=="BASE_60D")return;recentPeriodMode=false; return changePeriod($("#rangeStart").value, $("#rangeEnd").value); };
    for(const days of [60,90]){
      const preset=$('#recent'+days);
      if(preset)preset.onclick=()=>{if(state.mode==='BASE_60D')return initializePeriod(days);};
    }
    ["#rangeStart", "#rangeEnd"].forEach(id => { $(id).oninput = syncDateHeading; });
    $("#periodDriver").onchange = event => {selectedDriverKeys=[...event.target.selectedOptions].map(option=>option.value).filter(Boolean);state.driverKey=selectedDriverKeys[0]||'';clearSelection();periodListLimit=0;requestMapFit();loadBaseMap();};
    $$('input[name="periodBasis"]').forEach(input => input.onchange = () => {
      if(!input.checked)return;
      periodBasis=input.value;syncPeriodBasis();clearSelection();periodListLimit=0;requestMapFit();
      if(state.mode==='DATE_ROUTE'){resetRoadRoute();cancelManualRoadRoute();window.dispatchEvent(new Event('map-daily-query-basis-changed'));}
      loadBaseMap();
    });
    $("#periodListMore").onclick = () => { periodListLimit += 100; renderPeriodStoreList(); };
    $('#togglePeriodList').onclick=()=>{periodListLimit=periodListLimit?0:100;renderPeriodStoreList();};
    $("#staffLogout").onclick = () => window.MapStaffEntry?.logout();
    $("#toggleRunList").onclick = () => { $("#runListTool").open = !$("#runListTool").open; if (innerWidth <= 760) activateSheet("runs"); };
    $("#vehicleTrigger").onclick = () => $("#vehicleSelect").classList.toggle("open");
    document.addEventListener("click", (event) => { if (!$("#vehicleSelect").contains(event.target)) $("#vehicleSelect").classList.remove("open"); });
    $("#vehicleQuery").oninput = filterVehicleList;
    $("#vehicleQuery").onkeydown = (event) => {
      if (event.key !== "Enter") return;
      const first = visibleVehicleItems()[0];
      if (!first) return;
      event.preventDefault();
      const input = first.querySelector('input');
      input.checked = !input.checked;
      applyVehicleFilter(selectedVehicles());
    };
    $("#selectAllVehicles").onclick = () => applyVehicleFilter(visibleVehicleItems()
      .map(item=>item.querySelector('input'))
      .filter(input=>state.mode!=='BASE_60D'||input.checked||!optionalNewVehicle(input.value))
      .map(input=>input.value));
    $("#clearVehicles").onclick = () => applyVehicleFilter([]);
    $$("[data-center]").forEach((button) => { button.onclick = () => { selectCenter(button.dataset.center); $("#vehicleSelect").classList.remove("open"); }; });
    let composing = false;
    $("#query").oncompositionstart = () => { composing = true; };
    $("#query").oncompositionend = () => { composing = false; };
    $("#query").oninput = () => {
      if(unifiedResetting)return;
      searchInputAt=performance.now();
      invalidateUnifiedSearch();
      cancelAddressLookup();closeUnifiedSearchResults();setSearchState('');
      if(!$('#query').value.trim())clearUnifiedSearch();
    };
    $("#query").onkeydown = (event) => {
      if(event.key==='Escape'){invalidateUnifiedSearch();cancelAddressLookup();closeUnifiedSearchResults();return;}
      if(event.key==='Enter'&&!composing&&!event.isComposing){event.preventDefault();void search(event);}
    };
    $("#searchBtn").onclick = search;
    window.addEventListener('map-unified-search-clear',clearUnifiedSearch);
    window.addEventListener('opsmap-search-clear',clearUnifiedSearch);
    document.addEventListener('pointerdown',event=>{if(!$('#results').contains(event.target)&&event.target!==$('#query'))closeUnifiedSearchResults();});
    let addressComposing = false;
    $("#addressQuery").oncompositionstart = () => { addressComposing = true; };
    $("#addressQuery").oncompositionend = () => { addressComposing = false; };
    const runAddress = () => { const text = $("#addressQuery").value.trim();if(text){$('#query').value=text;$('#query').dispatchEvent(new Event('input',{bubbles:true}));void search();} };
    $("#addressBtn").onclick = runAddress;
    $("#addressQuery").onkeydown = (event) => { if (event.key === "Enter" && !addressComposing && !event.isComposing) runAddress(); };
    $("#todayBtn").onclick = selectLatestRoute;
    ["#date", "#mobileDate", "#selectedDate"].forEach((id) => { $(id).onchange = (event) => { changeSelectedDate(event.target.value); }; });
    $("#operationVehicle").onchange = (event) => { const vehicle = event.target.value; setSelectedVehicles([vehicle]); $("#vehicle").value = vehicle; $("#mobileVehicle").value = vehicle; refreshVehicleUi(true); };
    $("#syncOperation").onclick = () => {if(state.mode==="DATE_ROUTE")return refreshSelectedDate({refresh:true});};
    $("#routePlan").onclick = () => loadRoute("pc");
    $("#endRoute").onclick = endRoute;
    $("#mapReset").onclick = resetMapOverview;
    $("#mobileMapReset").onclick = resetMapOverview;
    $("#mobileCenter").onchange = (event) => selectCenter(event.target.value);
    $("#mobileBaseVehicle").onchange = (event) => { state.centerFilter = ""; applyVehicleFilter(event.target.value ? [event.target.value] : []); };
    $("#judgeNewAreaBatch").onclick = () => runNewArea("#newAreaBatchInput", "#newAreaBatchStatus", "#newAreaBatchResults");
    $("#clearNewAreaBatch").onclick = () => clearNewAreaBatch();
    $('#cancelNewAreaBatch').onclick = cancelNewAreaWork;
    $('#retryNewAreaBatch').onclick = () => runNewArea('#newAreaBatchInput','#newAreaBatchStatus','#newAreaBatchResults',true);
    for(const [id,mode] of [['#newAreaWorkflowTab','area'],['#logisticsWorkflowTab','logistics']]){
      const tab=$(id);
      tab.onclick=()=>setNewAreaWorkflow(mode);
      tab.onkeydown=event=>{
        if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
        event.preventDefault();
        const next=event.key==='Home'?'area':event.key==='End'?'logistics':mode==='area'?'logistics':'area';
        setNewAreaWorkflow(next);
        $(next==='area'?'#newAreaWorkflowTab':'#logisticsWorkflowTab').focus();
      };
    }
    for(const control of $$('[data-area-filter]'))control.onclick=()=>setNewAreaFilter(control.dataset.areaFilter);
    $('#restoreAreaInputOrder')?.addEventListener('click',()=>{
      setNewAreaFilter('all');
      const scroller=$('.areaBatchTableScroll');
      scroller.scrollTop=0;scroller.scrollLeft=0;
    });
    for(const event of ['map-fixed-master-ready','map-customer-registry-updated','map-coordinate-updated']){
      window.addEventListener(event,()=>{
        if(!newAreaBatch||!newAreaBatchStale())return;
        if(newAreaBusy){
          // Initial source preparation may legitimately install the first evidence.
          if(newAreaBatch.fixedVersion===undefined)return;
          cancelNewAreaWork();
          $('#newAreaBatchStatus').textContent='조회 조건이 바뀌었습니다. 다시 판단해 주세요.';
        }else publishNewAreaResults();
      });
    }
    $('#newAreaApplyDate').onchange=()=>{
      for(const entry of $('#newAreaBatchResults').children){
        const row=newAreaBatch?.judged[Number(entry.dataset.areaIndex)];
        if(row)bindNewAreaDatedDispatch(entry,row);
      }
    };
    $('#newAreaBatchInput').oninput = () => {
      if(newAreaBatch)clearNewAreaBatch(false);
      else updateNewAreaBatchSummary(parseNewArea('#newAreaBatchInput').length);
      if(newAreaSelectedPoints.size){
        const addresses=new Set(parseNewArea('#newAreaBatchInput').map(row=>row.address));
        for(const address of newAreaSelectedPoints.keys())if(!addresses.has(address))newAreaSelectedPoints.delete(address);
      }
    };
    $("#exportNewAreaCsv").onclick = () => exportNewArea("csv");
    $("#exportNewAreaExcel").onclick = () => exportNewArea("xlsx");
    for(const [id,kind] of [['#copyAreaDecision','decision'],['#copyAreaMatching','matching']])$(id).onclick=async()=>{
      const selection=newAreaOutputSelection();
      if(!selection)return;
      const {date,rows,current}=selection;
      if(!date){$('#newAreaBatchStatus').textContent='적용일을 선택해 주세요.';return;}
      try{
        await navigator.clipboard.writeText(MapPeriodUi.areaTsv(rows,date,kind));
        if(current())$('#newAreaBatchStatus').textContent=`${rows.length}행 · ${kind==='decision'?'BV:BY 4열':'BJ:BK 2열'} 복사 완료`;
      }catch{
        if(current())$('#newAreaBatchStatus').textContent='클립보드 권한을 확인해 주세요. 결과 Excel 내보내기도 사용할 수 있습니다.';
      }
    };
    $('#copyLogisticsResults').onclick=async()=>{
      const selection=newAreaOutputSelection();
      if(selection?.workflow!=='logistics')return;
      const {rows,current}=selection;
      try{
        await navigator.clipboard.writeText(logisticsEngine.logisticsClipboardText(rows));
        if(current())$('#newAreaBatchStatus').textContent=`${rows.length}행 · 6열 복사 완료`;
      }catch{
        if(current())$('#newAreaBatchStatus').textContent='클립보드 권한을 확인하거나 Excel 다운로드를 사용해 주세요.';
      }
    };
    $("#todayStatusTool")?.addEventListener("toggle", (event) => { if (event.target.open) loadTodayStatus(); });
    $("#mobileBack").onclick = hideMobileMap;
    $("#closeMobileRoute").onclick = () => document.body.classList.remove("routeSheetOpen");
    $("#mobileToday").onclick = selectLatestRoute;
    $("#mobileRoutePlan").onclick = () => loadRoute("mobile");
    $$('[data-run-filter]').forEach((button) => button.onclick = () => { runFilter = button.dataset.runFilter; void loadBaseMap(); });
    $$('[data-sheet-tab]').forEach((button) => button.onclick = () => activateSheet(button.dataset.sheetTab));
    $("#sheetExpand").onclick = () => { if ($("#mobileWorkspace").classList.contains("collapsed")) $("#mobileWorkspace").classList.remove("collapsed"); else $("#mobileWorkspace").classList.toggle("expanded"); };
    window.addEventListener("resize", () => { if (innerWidth <= 760) showMobileMap(); else hideMobileMap(); activateSheet(); requestAnimationFrame(positionDetailPopup); });
    for(const event of ['resize','scroll'])window.visualViewport?.addEventListener(event,()=>{mapCamera?.scheduleRelayout();scheduleDetailPosition();});
    document.addEventListener("keydown", (event) => { if (event.key === "Escape") {cancelManualRoadRoute(); clearSelection(); } });
  }

  function renderManualDraft(message = '도로 경로를 조회하면 거리와 예상 시간이 표시됩니다.') {
    const stops = manualDraft.stops();
    $('#manualStops').innerHTML = stops.map((stop, i) => `<li><b>${i === 0 ? '출발' : i === stops.length - 1 ? '도착' : '경유 ' + i}</b> · ${esc(stop.label)}<div class="manualStopControls"><button data-manual-up="${stop.id}" ${i === 0 ? 'disabled' : ''} aria-label="${esc(stop.label)} 위로">↑</button><button data-manual-down="${stop.id}" ${i === stops.length - 1 ? 'disabled' : ''} aria-label="${esc(stop.label)} 아래로">↓</button><button data-manual-remove="${stop.id}">삭제</button></div></li>`).join('');
    $('#manualStatus').textContent = message;
    $$('[data-manual-up]').forEach(button => button.onclick = () => {cancelManualRoadRoute(); manualDraft.move(button.dataset.manualUp, -1); renderManualDraft(); });
    $$('[data-manual-down]').forEach(button => button.onclick = () => {cancelManualRoadRoute(); manualDraft.move(button.dataset.manualDown, 1); renderManualDraft(); });
    $$('[data-manual-remove]').forEach(button => button.onclick = () => {cancelManualRoadRoute(); manualDraft.remove(button.dataset.manualRemove); renderManualDraft(); });
  }
  function addManualPoint(point) {
    try {cancelManualRoadRoute(); manualDraft.add(point || {}); renderManualDraft(); }
    catch (error) { $('#manualStatus').textContent = error.message; }
  }
  initVehicles();
  const networkPlusToggle = document.createElement('button');
  networkPlusToggle.id = 'networkPlusToggle';
  networkPlusToggle.type = 'button';
  networkPlusToggle.className = 'mapControl';
  networkPlusToggle.textContent = 'N+';
  networkPlusToggle.disabled = true;
  networkPlusToggle.setAttribute('aria-pressed','false');
  networkPlusToggle.onclick = () => {
    if(!dateReady||state.mode!=='BASE_60D')return;
    if(showNetworkPlus){
      if(isNetworkPlus(state.selected)&&state.selected.customerCode!==recentOperationsSearchCode)
        clearSelection({preserveSearch:true});
      exitNetworkPlusView({restoreCamera:true});
    }else{
      networkPlusPreviousView={center:state.map?.getCenter(),level:state.map?.getLevel(),userMovedMap:state.userMovedMap};
      if(!isNetworkPlus(state.selected))clearSelection({preserveSearch:true});
      showNetworkPlus=true;
      showTemporaryMapOverlays(null);
      mapCamera?.releaseFocus();
      state.fitRequested=true;state.userMovedMap=false;
    }
    void loadBaseMap({viewportOnly:true});
  };
  $('#mapReset').before(networkPlusToggle);
  function setFranchiseView(active){
    franchiseView=active;
    document.body.classList.toggle('franchise-mode',active);
    syncModeUi();
    window.dispatchEvent(new CustomEvent('map-franchise-view-changed',{detail:{active}}));
  }
  function closeFranchiseView({restore=true}={}){
    if(!franchiseView)return false;
    franchiseRequest++;
    franchiseLayer?.close();
    clearSelection({preserveSearch:true,fast:true});
    setFranchiseView(false);
    delete $('#map').dataset.franchiseViewport;
    $('#modeFranchise')?.removeAttribute('aria-busy');
    $('#franchiseLoadStatus').hidden=true;
    const saved=franchisePreviousView;
    franchisePreviousView=null;
    if(restore&&state.map&&state.mode==='BASE_60D'){
      if(saved?.map===state.map){
        state.userMovedMap=saved.userMovedMap;
        state.fitRequested=saved.fitRequested;
        searchNeighborhood=saved.searchNeighborhood;
        mapCamera?.relayout();
        state.map.jump(saved.center,saved.level,{animate:false});
      }
      if(!showNetworkPlus)showTemporaryMapOverlays(state.map);
      state.lines.forEach(line=>line.setMap(state.map));
      if(roadLinesVisible){manualRoadLayer?.render(manualRoadResult);roadLayer?.render(roadResult);}
    }
    return true;
  }
  const franchiseStyles=new Map();
  function loadFranchiseStyle(name){
    if(!franchiseStyles.has(name))franchiseStyles.set(name,new Promise((resolve,reject)=>{
      const link=document.createElement('link');
      link.rel='stylesheet';link.href=name+'?v=20261213-evidence2';
      link.onload=()=>resolve();
      link.onerror=()=>{link.remove();franchiseStyles.delete(name);reject(Error('FRANCHISE_STYLE'));};
      document.head.append(link);
    }));
    return franchiseStyles.get(name);
  }
  async function openFranchiseView(){
    leaveAdjacent();
    const tab=$('#modeFranchise'),status=$('#franchiseLoadStatus');
    if(!usesNightDispatchOperating()||document.body.dataset.mapStaffState!=='authenticated')return;
    if(tab.getAttribute('aria-busy')==='true'||franchiseView&&status.hidden)return;
    const owner=++franchiseRequest;
    if(!franchiseView){
      if(state.mode==='BASE_60D'&&state.map)franchisePreviousView={
        map:state.map,center:state.map.getCenter(),level:state.map.getLevel(),
        userMovedMap:state.userMovedMap,fitRequested:state.fitRequested,searchNeighborhood};
      setFranchiseView(true);
      cancelNewAreaWork();clearSelection({fast:true});
      searchNeighborhood=null;
      showTemporaryMapOverlays(null);
      clearActualRoute();manualRoadLayer?.clear();roadLayer?.clear();
      state.lines.forEach(line=>line.setMap(null));
      renderStops(allStores,{viewportOnly:true});
    }
    status.hidden=false;
    status.textContent='프랜차이즈 현황을 불러오는 중입니다.';
    tab.setAttribute('aria-busy','true');
    try{
      const dataReady=state.mode==='BASE_60D'&&generalMap&&dateReady?null:initializeGeneral();
      // The same module and region catalogue are also shared among overlapping clicks.
      franchiseLoading??=Promise.all([import('./franchise-layer.mjs?v=20261213-perf3'),
        fetch('assets/franchise-boundaries-v1/regions.json',{cache:'force-cache'}).then(response=>{
          if(!response.ok)throw new Error('FRANCHISE_REGION_INDEX');
          return response.json();
        }),loadFranchiseStyle('franchise-analysis.css'),loadFranchiseStyle('franchise-pins.css')]).catch(error=>{franchiseLoading=null;throw error;});
      const [map,[module,index]]=await Promise.all([initMap(),franchiseLoading,dataReady]);
      if(owner!==franchiseRequest||!franchiseView)return;
      if(!map)throw new Error('FRANCHISE_MAP_UNAVAILABLE');
      if(!franchiseLayer)franchiseLayer=module.mountFranchiseLayer({host:$('#map'),
        regions:module.createFranchiseRegions(index),maps:kakao.maps,
        move:moveMapForDrill,selectStoreByCode:selectFranchiseStoreByCode,clearSelection:clearFranchiseSelection,
        redraw:()=>renderStops(allStores,{viewportOnly:true})});
      // goTo relayouts once after the analysis panel has its final dimensions.
      franchiseLayer.open(map);
      status.hidden=true;
      tab.setAttribute('aria-controls','franchisePanel');
    }catch{
      if(owner===franchiseRequest&&franchiseView)status.textContent='프랜차이즈 현황을 불러오지 못했습니다. 탭을 눌러 다시 시도해 주세요.';
    }finally{
      if(owner===franchiseRequest)tab.removeAttribute('aria-busy');
    }
  }
  const freshnessFields=document.createElement('div');
  freshnessFields.innerHTML='<div id="packageReadState" role="status"></div>';
  $('#leftPanel .fresh').append(freshnessFields);
  $('#newAreaApplyDate').value=localDate();
  $('#leftPanel .head').append($('#mapDateBar'));
  for(const card of [$('#detailSection'),$('#staffAuxContent')])for(const type of ['click','dblclick','pointerdown','wheel','touchstart'])card.addEventListener(type,event=>event.stopPropagation(),{passive:true});
  if(window.MapDataSync)window.MapDataSync.onPublished=async status=>{
    if(window.MAP_ROLLING_DATE_INDEX_ENABLED===true&&!generalMap){
      const latest=await hybridUi?.refreshLatest();
      // Keep a manually chosen historical range pinned. Only the default recent
      // view follows a newly verified rolling publication, including corrections.
      if(state.mode==='BASE_60D'&&recentPeriodMode){const range=MapPeriodUi.recentRange(latest,recentPeriodDays);if(range)await changePeriod(range.start,range.end);}
      return;
    }
    modelStatus=status;periodMeta=null;baseVehicleTries=0;
    if(generalMap){await pollGeneralSnapshot();return;}
    if(state.mode!=='BASE_60D')return;
    if(recentPeriodMode){const range=MapPeriodUi.recentRange(status,recentPeriodDays);if(range)await changePeriod(range.start,range.end);}
    else await changePeriod(state.rangeStart,state.rangeEnd);
  };
  clearNewAreaBatch();
  syncModeUi();
  $("#runListTool").open = false;
  ["Total", "Completed", "Remaining", "Eta"].forEach((name) => { $("#op" + name).parentNode.id = name.toLowerCase() + "Metric"; });
  $("#newAreaBatchTool > summary").textContent = "④ 주소 일괄조회";
  $('[data-sheet-tab="new"]').textContent = "신규권역";
  $(".addressBlock .label").hidden = true;
  $("#addressBtn").textContent = "위치 찾기";
  $(".addressBlock .hint").textContent = "임시핀 · 30km 주변 호차 확인 (공간거리)";
  $("#selectAllVehicles").textContent = "전체선택"; $("#clearVehicles").textContent = "전체해제";
  $("#legacyVehicleState").hidden = false; $("#legacyVehicleState").removeAttribute("aria-hidden");
  $("#vehicleTrigger").setAttribute("aria-label", "호차 선택");
  const sidebar = $("#leftPanel"), addressPanel = $(".addressBlock");
  const filters = document.createElement("section"); filters.id = "periodFilterPanel"; filters.className = "block";
  filters.innerHTML = '<div class="label">② 조회 기준</div><div class="periodBasis" role="group" aria-label="조회 기준"><label><input type="radio" name="periodBasis" value="vehicle" checked>호차 기준</label><label><input type="radio" name="periodBasis" value="driver">기사 기준</label></div>';
  filters.insertAdjacentHTML('beforeend', '<div id="recentOperationsControls" hidden><p id="recentOperationsStatus" role="status">최근 운영 이력 확인 중</p></div>');
  filters.insertAdjacentHTML('beforeend', '<label id="allStoresControl"><input id="includeUnvisitedStores" type="checkbox" checked>기간 이력 없는 저장 매장도 표시</label>');
  $(".customerBlock").after(filters);
  filters.append($("#legacyVehicleState"), $("#periodDriver"));
  $('#periodDriver').multiple=true;
  filters.after($("#periodStoreListSection"));
  $("#periodStoreListSection").after($("#runListTool"));
  const periodCenter = $("#mobileCenter").cloneNode(true); periodCenter.id = "periodCenter";
  periodCenter.setAttribute("aria-label", "기간별 센터"); periodCenter.onchange = event => {if(state.mode==="BASE_60D")selectCenter(event.target.value);};
  filters.append(periodCenter);
  const newAreaTools = document.createElement("div"); newAreaTools.id = "newAreaTools";
  $("#results").before(addressPanel); newAreaTools.append($("#newAreaBatchTool"));
  $("#runListTool").after(newAreaTools);
  filters.after($('#manualRouteTool'));
  $('#manualRouteTool').after($('#periodStoreListSection'));
  $('#includeUnvisitedStores').onchange = event => { if(primaryStartup)return; generalAllStores = event.target.checked; clearSelection(); loadBaseMap(); };
  $('#manualAddSelected').onclick = () => addManualPoint(state.selected || state.virtual);
  $('#manualAdd').onclick = () => {
    const lat = $('#manualLat').value.trim(), lng = $('#manualLng').value.trim();
    addManualPoint({ label: $('#manualLabel').value, lat: lat ? Number(lat) : null, lng: lng ? Number(lng) : null });
  };
  $('#manualClear').onclick = () => {cancelManualRoadRoute(); manualDraft.clear(); for (const id of ['manualLabel','manualLat','manualLng']) $('#' + id).value = ''; renderManualDraft('경유 입력을 초기화했습니다.'); };
  for(const id of ['manualLabel','manualLat','manualLng'])$('#'+id).addEventListener('input',cancelManualRoadRoute);
  $('#manualValidate').onclick = async () => {
    try {await queryManualRoadRoute();}
    catch (error) { $('#manualStatus').textContent = error.message; }
  };
  renderManualDraft();
  $("#vehicleSelect").after($("#selectAllVehicles"), $("#clearVehicles"));
  syncPeriodBasis();
  // Keep one set of panels: reparent for mobile instead of duplicating controls.
  activateSheet("stores");
  if (innerWidth <= 760) showMobileMap();
  bindEvents();
  const recentSearches=window.OpsmapRecentSearches?.mount($('#recentSearchSection'),(text,selection,label)=>{
    const task=restoreRecentSearch(text,selection,label);
    const owner=state.searchRequestId;
    void task.catch(error=>{
      if(!isSilentRequestError(error)&&owner===state.searchRequestId)setSearchState('검색 위치를 복원하지 못했습니다 · 다시 검색해 주세요.');
    });
  });
  // Local design shell uses the same controllers; it cannot authorize API calls.
  window.MapUiLocalBridge={
    toggleAdjacent,chooseAdjacent,leaveAdjacent,
    bindCodeReentry,
    state,
    suspendForPostal(){
      leaveAdjacent();
      if(!franchiseView||state.mode!=='BASE_60D'||!dateReady)return null;
      const session=Boolean(window.MapStaffEntry?.session());
      const map=state.map;
      closeFranchiseView();
      return ()=>{
        if(map===state.map&&state.mode==='BASE_60D'&&!franchiseView&&dateReady&&session&&window.MapStaffEntry?.session())
          void loadBaseMap({viewportOnly:true});
      };
    },
    dailyArrivalContext,
    readDiagnostics,
    searchSnapshotGeneration:()=>snapshotMeta?.sourceGeneration??null,
    findStoredSearchRows,
    storedSearchCustomers:currentStageSearchCustomers,
    storedSearchPoint:row=>newAreaCoordinate(row,{fixedOnly:true}),
    refreshGeneralSnapshot:pollGeneralSnapshot,
    refreshCustomerRegistry:syncCustomerRegistry,
    customerRegistryStatus:()=>customerRegistry?.summary(),
    isDataReady:()=>state.mode==='DATE_ROUTE'?isDailyDataReady():dateReady,
    isVerifiedDailyEmpty:verifiedEmptyDailyScope,
    isStagePreview:stageAddressBatchEnabled,
    fixedNightDispatchScope:primaryStartup,
    staffRegistrationScope,
    initMap,
    stores:()=>allStores.slice(),
    refreshManualCoordinates(){indexedRows=null;pointIndex=null;for(const row of allStores){window.MapManualPins?.apply(row);liveAddressLocations?.apply(row);}if(state.selected){window.MapManualPins?.apply(state.selected);applyUnifiedSearchCoordinateGuard(state.selected);liveAddressLocations?.apply(state.selected);refreshCoordinateEvidence(state.selected);}cancelManualRoadRoute();state.fitRequested=false;void loadBaseMap();window.dispatchEvent(new Event('map-coordinate-updated'));},
    addressLocationStatus:code=>code?liveAddressLocations?.status(storesByCode.get(String(code))):liveAddressLocations?.summary()||{located:0,review:0,retention:'PAGE_MEMORY_ONLY'},
    refreshFixedTerritoryMaster:()=>loadBaseVehicles(),
    fixedTerritoryMasterState:()=>baseVehicleMeta?{version:baseVehicleMeta.version,checkedAt:baseVehicleMeta.checkedAt,stale:baseVehicleMeta.stale}:null,
    printCoordinateStores:()=>latestSnapshotRows.slice(),
    nearbyOperating73(lat,lng,meters) {
      if(document.body.dataset.mapStaffState!=='authenticated'||!document.getElementById('assistant73')||
         !usesNightDispatchOperating()||!decisionWindowReady()||!baseVehicleMeta?.version||baseVehicleMeta.stale!==false||
         !Number.isInteger(meters)||meters<1||meters>10000||!Number.isFinite(lat)||!Number.isFinite(lng)||
         lat<33||lat>39.5||lng<124||lng>132)return null;
      const {locationIndex,locationCoverageComplete}=newAreaLocations();
      if(!locationIndex?.valid?.length)return null;
      const anchor={lat,lng},rows=[];
      for(const row of locationIndex.valid){
        const code=row.customerCode;
        if(!code||!recentOperationsReport.latest.has(code)||row.searchTemporary||row.virtual||
           row.addressChanged||row.searchAddressConflict||row.coordinateStatus==='CONFLICT'||
           row.resolutionStatus==='ADDRESS_CHANGED_REVIEW_REQUIRED'||row.lifecycle==='INACTIVE'||
           ['DELETED','INACTIVE','CLOSED'].includes(row.customerRegistryStatus))continue;
        if(Math.abs(row.lat-lat)>meters/108000||Math.abs(row.lng-lng)>meters/82000)continue;
        const d=Phase2bUi.distanceKm(anchor,row)*1000;
        if(!Number.isFinite(d)||d<0||d>meters)continue;
        const fixed=baseVehicles.get(code)||row,s=storeDeliveryWeekdays(row);
        const schedule=fixed.baseVehicleSource==='FIXED_DISPATCH_PRIMARY'&&fixed.baseVehicleState==='VERIFIED_MASTER'&&
          !fixed.baseVehicleStale&&s&&!s.stale?{vehicle:fixed.baseVehicle,days:s.days,status:s.status}:null;
        rows.push({code,label:row.customerName,d,schedule});
      }
      return {rows,complete:locationCoverageComplete,version:baseVehicleMeta.version};
    },
    fixedTerritoryStores:()=>window.MapUiLocalBridge.navigationStores('BASE_60D').map(row=>({...row,...fixedVehicleFor(row.customerCode,row)})),
    dispatchReferencePin(row,{color,label,title,pick}) {
      const button=markerElement(row,null,'store');
      button.classList.remove('operating-route-pin');
      button.classList.add('dispatch-map-pin');
      button.style.setProperty('--pin-color',color);
      const pin=button.querySelector('.pin');
      pin?.style.setProperty('--pin',color);
      const text=pin?.querySelector('span') || button.querySelector('.pinNumber');
      if(text){text.textContent=label;text.classList.add('dispatch-pin-number');}
      button.dataset.pinLabel=label;
      button.classList.remove('pinUnassigned');
      button.title=title;
      button.setAttribute('aria-label',title);
      button.onclick=event=>{event.stopPropagation();kakao.maps.event.preventMap?.();pick();};
      return button;
    },
    dispatchReferenceFixedVehicle(code) {
      const known=storesByCode.get(code);
      return fixedVehicleFor(code,known).baseVehicle||null;
    },
    dispatchReferenceSchedule(code) {
      const fixed=fixedVehicleFor(code,generalRegistryRows.get(code),storesByCode.get(code));
      const schedule=window.MapFixedDeliveryWeekdays?.fixedDeliveryWeekdays(fixed,{source:baseVehicleMeta});
      return fixed.baseVehicleSource==='FIXED_DISPATCH_PRIMARY'&&fixed.baseVehicleState==='VERIFIED_MASTER'
        ?{vehicle:fixed.baseVehicle,days:schedule?.days||[],unknown:schedule?.unconfirmedDays||[],
          status:schedule?.status||'UNKNOWN',stale:schedule?.stale===true||fixed.baseVehicleStale===true}:null;
    },
    dispatchReferenceRegisteredAddress(code,point) {
      const row=storesByCode.get(code);
      return row&&point&&Number.isFinite(row.lat)&&Number.isFinite(row.lng)&&
        Math.abs(row.lat-point.lat)<=0.000001&&Math.abs(row.lng-point.lng)<=0.000001?row.address||null:null;
    },
    moveDispatchReferenceMap(action) {
      if(mapCamera)mapCamera.move(action);else action();
    },
    setDispatchReferenceMapFit(value) {
      dispatchReferenceFitsMap=Boolean(value);
      if (dispatchReferenceFitsMap) {
        state.fitRequested=false;
        mapCamera?.releaseFocus();
      }
    },
    selectDispatchReferenceStore(code,point) {
      const row=storesByCode.get(code)||latestSnapshotRows.find(item=>item.customerCode===code);
      if (!row||!point||!Number.isFinite(row.lat)||!Number.isFinite(row.lng)||
          Math.abs(row.lat-point.lat)>0.000001||Math.abs(row.lng-point.lng)>0.000001) return false;
      selectStore({...row});
      if (!baseVehicles.has(code)) void loadBaseVehicles([code]);
      return true;
    },
    clearDispatchReferenceSelection(code) {
      if (state.selected?.customerCode===code) clearSelection();
    },
    navigationStores:(mode=state.mode)=>{if(mode==='DATE_ROUTE')return isDailyDataReady()?allStores.map(row=>liveAddressLocations?.apply({...row})||{...row}):[];const list=new Map(latestSnapshotRows.map(r=>[r.customerCode,r]));for(const row of allStores){const prior=list.get(row.customerCode);const conflict=prior&&row.address&&prior.address&&row.address.replace(/\s/g,'')!==prior.address.replace(/\s/g,'');list.set(row.customerCode,{...row,...(conflict?{coordinateStatus:'CONFLICT'}:{})});}return [...list.values()].map(row=>liveAddressLocations?.apply({...row})||row);},
    selectNavigationStore:code=>{const row=(state.mode==='DATE_ROUTE'&&!isDailyDataReady()?[]:allStores).find(r=>r.customerCode===code)||(state.mode==='BASE_60D'?latestSnapshotRows.find(r=>r.customerCode===code):null);if(row)selectStore(row,null,true);},
    queryRecordedRoute:()=>{cancelManualRoadRoute();const v=primarySelectedVehicle();if(!v||!operationStops.length||!dailyMeta?.roster&&operationStops.some(s=>!Number.isSafeInteger(s.order)||s.order<1)){roadResult={state:'error',error:'RECORDED_ORDER_REQUIRED'};window.dispatchEvent(new CustomEvent('map-recorded-route',{detail:roadResult}));syncRoadRoutePanel();return;}loadRoadRoute(v,{explicit:true});},
    toggleConnections:()=>{state.connectionLines=false;state.lines.forEach(line=>line.setMap(null));state.lines=[];return {shown:false};},
    toggleRoadLines:value=>{roadLinesVisible=Boolean(value);if(!roadLinesVisible||franchiseView){manualRoadLayer?.clear();roadLayer?.clear();}else{if(state.map){manualRoadLayer ||= window.RoadRouteUi.createLayer({map:state.map});manualRoadLayer.render(manualRoadResult);roadLayer ||= window.RoadRouteUi.createLayer({map:state.map});roadLayer.render(roadResult);}}},
    highlightManualLeg:index=>{if(!franchiseView&&roadLinesVisible&&state.map&&manualRoadResult){manualRoadLayer ||= window.RoadRouteUi.createLayer({map:state.map});manualRoadLayer.render({...manualRoadResult,selectedLeg:Number.isInteger(index)?index:undefined});}},
    highlightRecordedLeg:index=>{if(roadLinesVisible&&state.map&&roadResult){roadLayer ||= window.RoadRouteUi.createLayer({map:state.map});roadLayer.render({...roadResult,selectedLeg:Number.isInteger(index)?index:undefined});}},
    async submitDailyQuery(start,end){
      const valid=value=>/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;
      if(state.mode!=='DATE_ROUTE'||!valid(start)||start!==end||end>maxDailyDate())return {ok:false,message:'일자별 운행은 선택한 배송일 한 날짜만 조회합니다.'};
      if(hasDatedDriverFilter()){
        if(start!==state.selectedDate||!currentDatedDrivers().length)return {ok:false,message:'선택일과 센터의 기사정보를 확인하지 못했습니다.'};
        if(!selectedDriverKeys.length)return {ok:false,message:'조회할 기사를 선택해 주세요.'};
        return {ok:true,message:''};
      }
      const queryConditions={vehicles:selectedVehicles().slice(),centerFilter:state.centerFilter,scope:periodVehicleScope};
      await changeSelectedDate(end,queryConditions);
      return {ok:dateReady,message:dateReady?'':$('#freshnessState').textContent};
    },
    isDailyDriverQuery:hasDatedDriverFilter,
    dailyDriverNames:()=>hasDatedDriverFilter()?[...$('#periodDriver').selectedOptions].filter(option=>selectedDriverKeys.includes(option.value)).map(option=>option.textContent):[],
    selectDailyCenter:group=>{if(state.mode==='DATE_ROUTE'&&['all','osan','yeongnam','honam'].includes(group))selectCenter(group);},
    setGeneralLegend(html){originalRouteLegend=html;syncRoadRoutePanel();},
    lookupStore(value){const key=String(value||'').trim();return allStores.filter(row=>[row.customerCode,row.customerName,row.address].includes(key));},
    navigationVisitRows:()=>isDailyDataReady()?operationStops.map(row=>({...row})):[],
    navigationDailyContext,
    selectNavigationPoint:inspectNavigationPoint,
    canLookupNavigationAddress:()=>window.KAKAO_MAP_CONFIG?.allowExternalAddressLookup===true||window.KAKAO_MAP_CONFIG?.allowIndependentAddressLookup===true,
    lookupNavigationAddress:(text,signal)=>lookupInteractiveLocation(String(text||'').trim(),signal),
    relayoutPreservingView(){mapCamera?.scheduleRelayout();},
    fitNavigationBounds(bounds){
      const allowed=routeCameraEpoch!==null&&routeCameraEpoch===(mapCamera?.interaction()??0);routeCameraEpoch=null;
      if(allowed&&state.map){state.fitRequested=false;state.suppressMapEventsUntil=Date.now()+700;state.map.setBounds(bounds,70,60,120,60);}
    },
    navigationChanged(){cancelManualRoadRoute();resetRoadRoute();if(state.map)renderStops(state.currentRows,{viewportOnly:true,numbered:state.mode==='DATE_ROUTE'});},
    manualStops:()=>manualDraft.stops(),
    replaceManualStops(points){cancelManualRoadRoute();const before=manualDraft.stops();try{manualDraft.clear();points.forEach(point=>manualDraft.add(point));renderManualDraft();return manualDraft.validate();}catch(error){manualDraft.clear();before.forEach(point=>manualDraft.add(point));renderManualDraft();throw error;}},
    queryManualRoute:queryManualRoadRoute,
    cancelManualRoute:cancelManualRoadRoute,
    manualRouteState:()=>manualRoadResult,
    clearManual(){cancelManualRoadRoute();manualDraft.clear();renderManualDraft();}
  };
  $("#currentTime").textContent = formatTime(new Date());
  let observedDispatchDate;
  setInterval(() => {
    if(state.mode!=='DATE_ROUTE'||document.hidden)return;
    const limit=maxDailyDate();
    if(limit!==observedDispatchDate){
      observedDispatchDate=limit;
      for(const id of ['#date','#mobileDate','#selectedDate'])$(id).max=limit;
    }
    if(state.selectedDate)void refreshSelectedDate();
  }, 60000);
  setInterval(() => { $("#currentTime").textContent = formatTime(new Date()); }, 10000);
  refreshVehicleUi(false);
  window.MapStaffEntry?.registerPurge(()=>hybridUi?.logout());
  window.addEventListener('map-staff-signed-out',purgeStaffData);
  window.addEventListener('map-staff-ready',()=>{
    rosterAuthorized=true;
    SOURCE=window.VEHICLE_AREA_DATA||{vehicles:[]};
    initVehicles();void initializeGeneral();void initMap();
  });
  window.addEventListener('map-staff-reference-ready',()=>{
    const selected=selectedVehicles();
    SOURCE=window.VEHICLE_AREA_DATA;
    initVehicles();
    ensureDateVehicles();
    setSelectedVehicles(selected);
    refreshVehicleUi(false);
  });
  window.addEventListener('pagehide',event=>{
    cancelViewportRender();cancelManualRoadRoute();resetRoadRoute();
    if(event.persisted)hybridUi?.cancel();else{hybridUi?.dispose();releaseMapHandlers();}
  });
  window.addEventListener('pageshow',event=>{if(event.persisted)mapCamera?.scheduleRelayout();});
  if(document.body.dataset.mapStaffState==='authenticated'||!window.MapStaffEntry){
    initMap();
    initializeGeneral();
  }
})();
