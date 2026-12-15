import { createPostalGeometryReader, createPostalMap } from './postal-coverage-map.mjs?v=20261214-clusters3';
import { createPostalAreaDetails } from './postal-area-details.mjs?v=20261126-reentry';
import { postalTilesLevel, unpackPostalBootstrap } from './postal-geometry.mjs?v=20261204-viewport';
import { createCurrentRegistrationPanel } from './postal-current-registration-panel.mjs?v=20261124-current-registration';
import { coverageCenterBounds } from './coverage-center-viewport.mjs';

const API = '/api/map-phase2b/private/shadow-coverage/postal';
const noPostalItems = [];
const recentOperationsApi = '/api/map-phase2b/private/recent-operations';
const labels = {
  HIGH: '배송 밀도 높음', LOW: '배송 밀도 낮음',
  CANDIDATE: '기간 내 미배송 확인', UNKNOWN: '자료 미확인',
};
const operationLabels = { COMPLETED:'배송완료 근거', DISPATCH:'배차확정 근거', ORDER:'주문확정 근거', UNKNOWN:'운영이력 확인 필요' };
const dispatchLabels = {
  DENSITY_HIGH:'배송 밀도 높음 · 상위 약 30%',
  DENSITY_MEDIUM:'배송 밀도 보통 · 중간 약 40%',
  DENSITY_LOW:'배송 밀도 낮음 · 하위 약 30%',
  CANDIDATE:'기간 내 미배송 확인', UNKNOWN:'자료 미확인',
};
const densityNames={HIGH:'높음',MEDIUM:'보통',LOW:'낮음'};
const centerNames = { all: '전체', osan: '오산', honam: '호남', yeongnam: '영남' };
const osanLocalBounds = [126.67, 36.96, 127.29, 37.40];
const fmt = new Intl.NumberFormat('ko-KR');
const node = (name, text) => Object.assign(document.createElement(name), { textContent: text });
const distanceText=value=>!Number.isFinite(value)?'미확인':value<1000?value+'m':(value/1000).toFixed(2)+'km';
const statsText = period => period?.days + '일 · ' + period?.start + ' ~ ' + period?.end;
const evidenceDate = value => /^\d{4}-\d{2}-\d{2}$/.test(value ?? '') ? value.slice(5).replace('-', '/') : null;
const pointLocation = item => Number.isFinite(item?.lat) && Number.isFinite(item?.lng) ? [item.lat, item.lng] : null;
const hasDeliveryEvidence = ({completeness,summary}) => completeness.observed > 0 || summary.recorded > 0;

function request(endpoint, params, signal, headers) {
  const url = API + '/' + endpoint + '?' + new URLSearchParams(params);
  return fetch(url,{ credentials:'same-origin', cache:'no-store', signal, headers,
    ...(endpoint==='bootstrap' ? {priority:'high'} : {}) });
}

async function reply(response) {
  const payload = await response.json();
  if (!response.ok || !payload.ok) {
    const message = payload?.error || 'POSTAL_DATA_UNAVAILABLE';
    throw Object.assign(Error(message), { status: response.status, code: message });
  }
  return payload.data;
}

async function read(endpoint, params, signal, headers) {
  return reply(await request(endpoint,params,signal,headers));
}

async function viewportFrame(params, signal, known) {
  const started = performance.now();
  // Keep the header deadline. A verified response that has started gets a
  // separate, bounded transfer window. Camera changes abort both immediately.
  const controller=new AbortController();
  const combined=AbortSignal.any([signal,controller.signal]);
  let timer=setTimeout(()=>controller.abort(),16000);
  try{
  const response = await request('bootstrap',params,combined,known ? {'X-Map-Postal-Known':known} : undefined);
  clearTimeout(timer);
  timer=setTimeout(()=>controller.abort(),6000);
  const headersMs = performance.now() - started;
  if (response.status === 404) return null;
  if (!response.ok) return reply(response);
  if (response.headers.get('Content-Type')?.includes('application/json'))
    return {view:await reply(response),headersMs};
  const raw = await response.arrayBuffer();
  const bodyMs=performance.now()-started-headersMs;
  signal.throwIfAborted();
  const tileRead = /(?:^|,\s*)postal_tile_read;dur=(\d+(?:\.\d+)?)/.exec(response.headers.get('Server-Timing') || '');
  const decodeStart=performance.now(),frame=await unpackPostalBootstrap(raw);
  signal.throwIfAborted();
  return { ...frame, duration:headersMs+bodyMs, headersMs, bodyMs, frameDecodeMs:performance.now()-decodeStart,
    serverTileReadMs:tileRead ? Number(tileRead[1]) : undefined };
  } finally {clearTimeout(timer);}
}

export function createCoveragePanel({ workspace, header, openStore }) {
  const root = document.createElement('main');
  root.id = 'shadowCoverage';
  root.className = 'shadow-coverage postal-coverage';
  root.hidden = true;
  root.setAttribute('aria-labelledby', 'coverageTitle');
  root.innerHTML = '<aside id="coverageSidebar" class="coverage-sidebar" aria-label="음영권역 분석">' +
    '<div class="coverage-heading"><h1 id="coverageTitle">우편번호별 음영권역</h1>' +
    '<button type="button" id="coveragePanelToggle" aria-controls="coverageAnalysis" aria-expanded="true">분석 접기</button></div>' +
    '<form class="coverage-search" id="coverageSearch"><label for="coverageQuery" class="postal-search-label">주소·장소 검색</label>' +
    '<div class="coverage-search-row"><input id="coverageQuery" type="search" placeholder="주소, 상호·아파트명, 고객코드, 우편번호" ' +
    'maxlength="200" required autocomplete="off"><button type="submit" class="coverage-primary">검색</button></div></form>' +
    '<div class="postal-scope"><label id="postalLayerControl" hidden>지도 표시 기준 <select id="postalLayer" class="field">' +
    '<option value="archive">배송 밀도 게시본</option><option value="operations">최신 운영 근거</option>' +
    '<option value="dispatch-density" disabled hidden>배송 밀도 · 확정배차 기준</option></select></label>' +
    '<div class="coverage-filters"><label>지도 집계 기간 <select id="coverageDays">' +
    '<option value="7" disabled hidden>7일</option><option value="30">30일</option><option value="60">60일</option><option value="90" selected>90일</option></select></label>' +
    '<label>담당 센터 <select id="coverageCenter"><option value="all">전체</option><option value="osan">오산</option>' +
    '<option value="yeongnam">영남</option><option value="honam">호남</option></select></label>' +
    '<label>검색 반경 <select id="coverageRadius"><option value="0">구역만</option><option value="500">500m</option>' +
    '<option value="1000">1km</option></select></label></div></div>' +
    '<div id="coverageSearchResults" class="coverage-results" aria-live="polite"></div>' +
    '<div id="coverageAnalysis">' +
    '<section class="coverage-detail" id="postalOperationsDetail" aria-label="우편번호 운영 근거 상세" hidden></section>' +
    '<section class="coverage-detail" id="coverageDetail" aria-label="우편번호 구역 상세" hidden></section>' +
    '<details id="postalArchive" class="coverage-list coverage-evidence postal-candidates"><summary>미배송 확인 구역</summary><div id="postalCandidates"></div></details>' +
    '<details class="coverage-evidence" id="postalCurrentRegistration" hidden><summary>현재 등록 매장</summary>' +
    '<p data-current-postal-summary aria-live="polite"></p><div data-current-postal-roster aria-live="polite"></div></details>' +
    '<details class="coverage-evidence postal-data-status" id="postalDataStatus"><summary>자료 현황</summary>' +
    '<div id="postalOperations" hidden aria-live="polite"><div class="coverage-overview" id="postalOperationsSummary"></div></div>' +
    '<div id="postalArchiveStatus"><div id="postalOverview"><div class="coverage-overview"><h2 id="postalOverviewTitle">전국 집계</h2><p id="postalPeriod"></p><p id="postalObserved"></p>' +
    '<p class="coverage-note" id="postalRegistryScope">매장 수는 게시 자료 기준입니다. 최신 전체 등록 현황은 확인이 필요합니다.</p>' +
    '<dl class="coverage-kpis"><div><dt>게시본 등록 매장</dt><dd data-postal-kpi="registered" aria-describedby="postalRegistryScope">—</dd></div>' +
    '<div><dt>좌표 연결 배송</dt><dd data-postal-kpi="visits">—</dd></div>' +
    '<div><dt>표시 대상 구역</dt><dd data-postal-kpi="scopedAreas">—</dd></div>' +
    '<div><dt>배송 있는 구역</dt><dd data-postal-kpi="delivered">—</dd></div>' +
    '<div><dt>미배송 확인 구역</dt><dd data-postal-kpi="candidate">—</dd></div>' +
    '<div><dt>활성 오산신규</dt><dd data-postal-kpi="newActive">—</dd></div>' +
    '<div><dt>오산보류 이력</dt><dd data-postal-kpi="held">—</dd></div></dl></div>' +
    '<p class="coverage-note" id="postalFormula"></p><p class="coverage-note" id="postalNewEvidence"></p>' +
    '<div class="coverage-legend postal-badges" aria-label="오산 매장 상태">' +
    '<span data-postal-badge="active">오산신규 배송 확인</span><span data-postal-badge="unverified">오산신규 배송 미확인</span>' +
    '<span data-postal-badge="held">오산보류 이력</span></div>' +
    '<button type="button" id="postalUnmatched">미매칭 업장</button>' +
    '<details class="coverage-evidence"><summary>경계 출처와 원천 날짜</summary><div id="postalEvidence"></div></details></div>' +
    '<details class="coverage-evidence" id="recentOperationWindow"><summary>기간별 운영 근거</summary>' +
    '<label>운영이력 기간 <select id="recentOperationDays"><option value="7">7일</option><option value="30">30일</option>' +
    '<option value="60">60일</option><option value="90" selected>90일</option></select></label>' +
    '<div id="recentOperationSummary" aria-live="polite"></div></details></details></div></aside>' +
    '<section class="coverage-map-area" aria-label="국가기초구역 배송분포 지도"><div id="coverageMap"></div>' +
    '<details id="postalOperatingRoster" class="postal-operating-roster" hidden>' +
    '<summary aria-label="운영 매장 목록 펼치기"></summary>' +
    '<div class="postal-roster-body"><div class="postal-roster-toolbar"><div><p id="postalRosterCounts"></p><h2 id="postalRosterTitle"></h2></div>' +
    '<button type="button" id="postalRosterCollapse" aria-label="매장 목록 접기" title="접기">›</button>' +
    '<button type="button" id="postalRosterClose" aria-label="매장 목록 닫기" title="닫기">×</button></div>' +
    '<div class="postal-roster-actions"><button type="button" id="postalFitStores">전체 호차핀 보기</button>' +
    '<span id="postalRosterOrigin"></span></div>' +
    '<div class="postal-roster-filters"><select id="postalRosterRoute" aria-label="지도와 목록에 표시할 기준호차"></select>' +
    '<input id="postalRosterFilter" type="search" placeholder="매장명, 고객코드, 호차" aria-label="목록 내 매장 검색" autocomplete="off"></div>' +
    '<button type="button" id="postalRosterGroup" hidden></button><ul></ul></div></details>' +
    '<div id="postalMapLegend" class="postal-map-legend">' +
    '<div id="postalLegendArchive" class="coverage-legend postal-legend" aria-label="배송 밀도 범례">' +
    Object.entries(labels).map(([key,label])=>'<span data-postal-tone="'+key+'">'+label+'</span>').join('')+'</div>' +
    '<div id="postalLegendOperations" class="coverage-legend postal-legend" aria-label="최신 운영 근거 범례" hidden>' +
    Object.entries(operationLabels).map(([key,label])=>'<span data-postal-tone="'+key+'">'+label+'</span>').join('')+'</div>' +
    '<div id="postalLegendDispatch" class="coverage-legend postal-legend" aria-label="배차 기준 밀도 범례" hidden>' +
    '<strong id="postalDispatchLegendTitle">배송 밀도</strong>' +
    Object.entries(dispatchLabels).map(([key,label])=>'<span data-postal-tone="'+key+'">'+label+'</span>').join('')+
    '<span class="postal-legend-search">검색 위치</span></div></div>' +
    '<div class="postal-map-controls" role="group" aria-label="지도 보기"><button type="button" data-preset="nation">전국</button>' +
    '<button type="button" data-preset="region">오산·화성</button><button type="button" id="postalZoomIn" aria-label="지도 확대">+</button>' +
    '<button type="button" id="postalZoomOut" aria-label="지도 축소">−</button></div>' +
    '<p id="postalMapSource" class="postal-map-source"></p>' +
    '<div id="coverageMapState" class="coverage-map-state" hidden><p id="coverageMapMessage" role="status"></p>' +
    '<button type="button" id="coverageRetry" hidden>다시 시도</button></div></section>';
  workspace.after(root);

  const find = id => root.querySelector('#' + id);
  const host = find('coverageMap'), mapState = find('coverageMapState'), mapText = find('coverageMapMessage');
  const detail = find('coverageDetail'), status = find('coverageRetry');
  const searchResults = find('coverageSearchResults'), geometry = createPostalGeometryReader(API);
  const regionButton = root.querySelector('[data-preset="region"]');
  let map, active = false, owner = 0, viewportRead, detailRead, searchRead, view, viewKey, loadingKey;
  let lastRejectedDensity, paintedView, timer, refresh, selectedArea, selectedPoint, selectedLabel, bootstrapScope, recentOperationRead, preferredLayer=false;
  let operationsPending, operationsDetailRead, operationsDisplayed, selectedOperatingCode;
  const operationsCache=new Map();
  const viewCache = new Map();
  // No persistence. A location is part of the result: even two points inside
  // one postcode can have different nearest stores and 500 m counts.
  const pointCache=new Map(), rosterCache=new Map();
  function selectionScope(){
    if(!dispatchDensity()||!view?.generation||!operationsDisplayed?.version)return null;
    const report=operationsCache.get(operationsKey(view.generation));
    if(report?.data!==operationsDisplayed||report.revalidate||report.until<=Date.now())return null;
    return JSON.stringify([scopeIdentity(),view.generation,view.boundary,view.assignmentReview,
      operationsDisplayed.registry,operationsDisplayed.version]);
  }
  function remember(cache,key,data,limit){
    cache.delete(key);
    cache.set(key,{data,until:Date.now()+30000});
    if(cache.size>limit)cache.delete(cache.keys().next().value);
  }
  function recall(cache,key){
    const entry=key&&cache.get(key);
    return entry?.until>Date.now()?entry.data:null;
  }
  let submittedSearch = '', searchNeedsRefresh = false;
  const resize = new ResizeObserver(entries => {
    if (!active) return;
    if (entries.some(entry => entry.target === header)) windowHeight();
    if (entries.some(entry => entry.target === host) && map) { map.relayout(); scheduleView(); }
  });
  const range = () => find('coverageDays').value;
  const layer = () => find('postalLayer').value;
  const latest = () => layer() !== 'archive';
  const dispatchDensity = () => layer() === 'dispatch-density';
  const baseScope = () => ({ days: range()==='7'?'90':range(), center: find('coverageCenter').value });
  const scope = () => view ? { days: view.period.days, center: view.center, generation: view.generation } : baseScope();
  const timeout = signal => AbortSignal.any([signal, AbortSignal.timeout(16000)]);
  const areaDetails = createPostalAreaDetails(detail, { read, dismiss:() => { detailRead?.abort(); areaCard(null); }, openStore });
  const currentRegistration=createCurrentRegistrationPanel(find('postalCurrentRegistration'),{read,openStore});
  function updateCurrentRegistration(refresh=false) {
    currentRegistration.update({available:!dispatchDensity()&&view?.currentRegistrationAvailable,generation:view?.generation,
      center:baseScope().center,area:selectedArea?.id,refresh});
  }
  const operationsParameters = generation => ({days:range(),center:baseScope().center,generation});
  const operationsKey=(generation,endpoint=layer())=>JSON.stringify([endpoint,operationsParameters(generation)]);
  const operationFigures = ({registered,observed,orders,dispatch,completed}) =>
    ['권역 게시본 등록 '+fmt.format(registered)+'곳','운영 근거 확인 '+fmt.format(observed)+'곳',
      '주문확정 '+fmt.format(orders)+'곳 · 배차확정 '+fmt.format(dispatch)+'곳 · 배송완료 '+fmt.format(completed)+'곳'];

  function cancelOperations() {
    operationsPending?.controller.abort();
    operationsPending = null;
  }

  async function readOperations(generation, signal, endpoint=layer()) {
    const params=operationsParameters(generation),key=operationsKey(generation,endpoint);
    signal.throwIfAborted();
    const cached=operationsCache.get(key);
    if(cached?.until>Date.now())return cached.data;
    if (operationsPending?.key !== key) {
      cancelOperations();
      const controller = new AbortController(), pending = { key,controller };
      const known=endpoint==='dispatch-density'&&cached?.data?.version;
      pending.work = read(endpoint,params,timeout(controller.signal),known?{'X-Map-Postal-Density-Version':known}:undefined).then(reply => {
        controller.signal.throwIfAborted();
        if(reply.notModified&&(!known||known!==reply.version))throw Error('POSTAL_DENSITY_VERSION');
        const data=reply.notModified?cached.data:reply;
        if(data!==cached?.data&&endpoint==='dispatch-density'&&data.version)
          data.paintTones=data.tones.map(([id,tone])=>[id,densityNames[tone]?'DENSITY_'+tone:tone]);
        operationsCache.delete(key);
        operationsCache.set(key,{data,until:Date.now()+60000});
        if(operationsCache.size>4)operationsCache.delete(operationsCache.keys().next().value);
        return data;
      }).finally(() => {
        if (operationsPending === pending) operationsPending = null;
      });
      operationsPending = pending;
    }
    const data = await operationsPending.work;
    signal.throwIfAborted();
    return data;
  }

  // Dispatch density depends on the publication, period and center, not the
  // viewport. The bridge only supplies a hint. The protected view must agree
  // before the result can paint, and stale requests never own the next frame.
  function startDensity(generation, signal) {
    const endpoint='dispatch-density';
    const key=operationsKey(generation,endpoint);
    const work=readOperations(generation,signal,endpoint).then(data=>({data}),error=>{
      if(active&&!signal.aborted&&(error.status===401||error.status===403)){
        reset();
        message('직원 인증을 다시 확인해 주세요.');
      }
      return {error};
    });
    return {key,work};
  }

  function showOperations(data) {
    const target=find('postalOperationsSummary');
    if(dispatchDensity()) {
      if(!data||!data.observedDays) {
        target.replaceChildren(node('p','확정배차 자료 미확인'));
        find('postalCandidates').replaceChildren(node('p','미배송 확인 자료가 없습니다.'));
        return;
      }
      const {period,summary}=data;
      find('postalDispatchLegendTitle').textContent='배송 밀도 (최근 '+period.days+'일 기준)';
      target.replaceChildren(node('h2','확정배차 집계'),node('p',statsText(period)),
        ...(Number.isInteger(summary.operatingStores)?[node('p','위치 확인 운영 매장 '+fmt.format(summary.operatingStores)+'곳')]:[]),
        node('p','좌표 연결 '+fmt.format(summary.located)+'건 · 위치·권역 미확인 '+fmt.format(summary.unlocated)+'건'),
        node('p','자료가 확인된 날짜·센터 '+fmt.format(summary.observedScopeDays)+'건 · 미확인 '+fmt.format(summary.missingScopeDays)+'건'),
        node('p','같은 배송일에는 매장 한 곳을 한 건으로 계산합니다. 현재 위치로 확인된 배차 건수를 권역 면적(㎢)으로 나눕니다.'));
      if(data.verifiedNoDelivery) {
        const buttons=data.verifiedNoDelivery.map(area=>{
          const button=node('button',area.id);button.type='button';button.className='coverage-search-result';
          button.onclick=()=>pickArea(area);
          return button;
        });
        find('postalCandidates').replaceChildren(...(buttons.length?buttons:
          [node('p','선택 기간에 미배송을 확인할 수 있는 자료가 없습니다.')]));
      }
      return;
    }
    if (!data) { target.replaceChildren(node('p','운영이력 확인 필요')); return; }
    const {period,publishedThrough,summary}=data;
    target.replaceChildren(node('h2','최신 운영 근거'),node('p',statsText(period)),
      node('p','운영이력 원장 기준 '+publishedThrough),...operationFigures(summary).map(text=>node('p',text)),
      node('p','근거 확인 권역 '+fmt.format(summary.observedAreas)+'곳 · 운영이력 미확인 권역 '+fmt.format(summary.missingAreas)+'곳'),
      node('p','한 매장에 여러 근거가 있을 수 있습니다. 권역 연결이 확인된 매장만 색상에 반영합니다.'));
  }

  function showMapEvidence() {
    const target=find('postalMapSource');
    const data=latest()?operationsDisplayed:view;
    if(dispatchDensity()&&data?.period){
      target.textContent='배차 기준 '+data.period.start.replaceAll('-','.')+' ~ '+data.period.end.replaceAll('-','.');
      return;
    }
    const date=evidenceDate(latest()?data?.publishedThrough:data?.period?.end);
    const days=data?.period?.days;
    const observed=latest()?data?.observedDays:data?.completeness?.observed;
    if(!date||!Number.isInteger(days)||!Number.isInteger(observed)||observed<0||observed>days){target.textContent='';return;}
    const basis=dispatchDensity()?'배차집계 ':latest()?'운영이력 ':'배송집계 ';
    target.textContent=basis+date+' 기준 · '+days+'일 중 '+observed+'일 '+(dispatchDensity()?'배차 근거 확인':'자료 확인');
  }

  const roster=find('postalOperatingRoster'), list=roster.querySelector('ul');
  const filter=find('postalRosterFilter'), smallScreen=()=>window.matchMedia('(max-width: 980px)').matches;
  let centerPending;
  let rosterMode, lastAreaRead, rosterClean;
  function setRoster(mode){
    if(mode!=='open'&&roster.open)window.dispatchEvent(new Event('postal-dismiss-store'));
    rosterMode=mode;
    roster.hidden=mode==='closed';
    roster.open=mode==='open';
    root.classList.toggle('postal-roster-open',roster.open);
    root.classList.toggle('postal-roster-folded',mode==='folded');
  }
  function occupiedSpace(){
    if(!roster.open)return {};
    return smallScreen()?{bottom:roster.offsetHeight+12}:{right:roster.offsetWidth+20};
  }
  function resetRoster(){
    rosterClean?.();
    rosterClean=null;
    setRoster('closed');
    list.replaceChildren();
    filter.value='';
    find('postalRosterGroup').hidden=true;
    map?.operatingStores([]);
    map?.callout();
  }

  function fillDispatchCard(data,panel) {
    const {counts,nearby,period,members}=data;
    const label=data.noDeliveryVerified?'미배송 확인':densityNames[counts?.tone]||'자료 미확인';
    const quantity=value=>value==null?'미확인':fmt.format(value)+'곳';
    const rows=[
      ['최근 '+period.days+'일 배송 밀도',label],
      ['권역 내 운영 매장',quantity(members.length)],
      ['500m 내 운영 매장',quantity(nearby?.nearby500)],
      ...(nearby?.radius===1000?[['1km 내 운영 매장',quantity(nearby.nearby)]]:[]),
      ['최근접 운영 매장',distanceText(nearby?.nearest)],
      ['최근 배차일',counts?.lastDispatchDay||'미확인'],
    ];
    const origin=selectedPoint?(selectedLabel?'검색 위치':'선택 지점'):'구역 대표점';
    const inside=members.every(row=>typeof row.within500==='boolean')?members.filter(row=>row.within500).length:null;
    const card=node('div','');card.className='postal-dispatch-card';
    const heading=node('div','');heading.className='postal-dispatch-head';
    const close=node('button','×');
    close.type='button';close.setAttribute('aria-label','권역 선택 해제');close.onclick=()=>areaCard(null);
    heading.append(node('h2','우편번호 '+data.area),close);
    if(selectedLabel)heading.append(node('p',selectedLabel));
    const metrics=node('dl','');metrics.className='postal-dispatch-metrics';
    for(const [key,value] of rows)metrics.append(node('dt',key),node('dd',value));
    const split=inside!=null&&nearby?.nearby500>=inside
      ?'이 우편번호 '+quantity(inside)+(nearby.unassigned500
        ?' · 다른 우편번호 '+quantity(nearby.nearby500-inside-nearby.unassigned500)+' · 권역 대조 보류 '+quantity(nearby.unassigned500)
        :' · 다른 우편번호 '+quantity(nearby.nearby500-inside)):'다른 우편번호 포함';
    card.append(heading,metrics,node('p',origin+' 기준 500m 이내 · '+split));
    if(data.summary.missingScopeDays)card.append(node('p','일부 날짜의 배차 자료를 확인하지 못했습니다.'));
    panel.replaceChildren(card);

    const groupButton=find('postalRosterGroup'),fit=find('postalFitStores'),items=new Map();
    const title='운영 매장 '+quantity(members.length);
    const vehicles=new Set(members.map(r=>r.baseVehicle).filter(Boolean));
    find('postalRosterTitle').textContent=title;
    find('postalRosterCounts').textContent='우편번호 '+data.area+' · 기준호차 '+vehicles.size+'개';
    find('postalRosterOrigin').textContent=origin+' 기준 직선거리';
    roster.querySelector('summary').textContent=title+' ‹';
    list.setAttribute('aria-label',data.area+' 운영 매장 목록');
    const routeFilter=find('postalRosterRoute'),folded=new Set();
    const routeName=row=>/^\d+$/.test(row.baseVehicle||'')?row.baseVehicle+'호':row.baseVehicle||(row.fixedState==='UNASSIGNED'?'미배정':'미확인');
    const routes=new Map();
    for(const row of members){
      const key=routeName(row);
      if(!routes.has(key))routes.set(key,[]);
      routes.get(key).push(row);
    }
    const option=(label,value)=>Object.assign(node('option',label),{value});
    routeFilter.replaceChildren(option('전체 호차',''));
    for(const [key,rows] of routes)routeFilter.append(option(key+' · '+quantity(rows.length),key));
    routeFilter.disabled=routes.size<=1;
    let group,shown=[],cursor=0;
    const routeRows=()=>routes.get(routeFilter.value)||members;
    function highlight(row,{focus=false,scroll=false}={}){
      window.dispatchEvent(new Event('postal-dismiss-store'));
      const old=items.get(selectedOperatingCode);
      old?.button.setAttribute('aria-pressed','false');
      selectedOperatingCode=row?.code??null;
      if(row){
        appendThrough(shown.findIndex(m=>m.code===row.code)+1);
        const entry=items.get(row.code);
        entry?.button.setAttribute('aria-pressed','true');
        if(scroll&&entry){
          const bounds=list.getBoundingClientRect(),rect=entry.item.getBoundingClientRect();
          if(rect.top<bounds.top)list.scrollTop+=rect.top-bounds.top;
          else if(rect.bottom>bounds.bottom)list.scrollTop+=rect.bottom-bounds.bottom;
        }
      }
      map?.selectOperatingStore(selectedOperatingCode,{focus,...occupiedSpace()});
    }
    function makeRow(row){
      const item=node('li',''),button=node('button','');
      button.type='button';button.className='postal-roster-store';
      button.setAttribute('aria-pressed',String(row.code===selectedOperatingCode));
      button.setAttribute('aria-label',row.name||row.code);
      button.onclick=()=>highlight(row,{focus:true});
      const identity=node('span','');identity.className='postal-roster-identity';
      identity.append(node('strong',row.name||'매장명 미확인'),node('small',row.code+' · '+(centerNames[row.center]||'센터 미확인')));
      const vehicle=node('b',routeName(row));
      vehicle.className='postal-roster-route';
      const days=row.fixedWeekdays?.length?row.fixedWeekdays.join(' ')+(row.fixedWeekdayState==='PARTIAL'?' (일부)':'')
        :row.fixedWeekdayState==='NO_DELIVERY'?'고정 배송 없음':'미확인';
      const count=row.dispatchCount90??(period.days===90?row.dispatchCount:null);
      const line=(label,value)=>{
        const cell=node('span',label);cell.className='postal-roster-stat';
        cell.append(node('b',value));return cell;
      };
      button.append(identity,vehicle,line('배송요일',days),
        line('직선거리',row.distanceMeters===500&&row.within500===false?'500m 초과':distanceText(row.distanceMeters)),
        line('최근 확정배차',row.lastDispatchDay||'미확인'),
        line('90일 배차',Number.isInteger(count)?fmt.format(count)+'회':'미확인'));
      const footer=node('div','');footer.className='postal-roster-foot';
      const detail=node('button','매장 상세정보 ›');detail.type='button';detail.className='postal-store-more';
      detail.onclick=()=>{
        highlight(row);
        if(!openStore?.(row,{postalRoster:true}))message('이 매장의 상세 위치를 열 수 없습니다.');
      };
      const extra=[];
      if(period.days!==90&&Number.isInteger(row.dispatchCount))extra.push(period.days+'일 배차 '+fmt.format(row.dispatchCount)+'회');
      if(row.lastConfirmedDelivery)extra.push('배송완료 '+row.lastConfirmedDelivery);
      footer.append(node('small',extra.join(' · ')),detail);
      item.append(button,footer);items.set(row.code,{item,button});
      return item;
    }
    function makeHeader({route,count}){
      const item=node('li',''),button=node('button',route+' · '+quantity(count));
      item.className='postal-route-heading';
      button.type='button';
      button.setAttribute('aria-expanded',String(!folded.has(route)));
      button.onclick=()=>{
        const top=item.getBoundingClientRect().top;
        if(!folded.delete(route))folded.add(route);
        renderRows();
        const index=shown.findIndex(entry=>entry.route===route);
        appendThrough(Math.min(shown.length,index+25));
        const current=list.children[index];
        if(current){
          list.scrollTop+=current.getBoundingClientRect().top-top;
          current.firstElementChild.focus({preventScroll:true});
        }
      };
      item.append(button);
      return item;
    }
    function appendThrough(end){
      if(cursor>=end)return;
      const batch=document.createDocumentFragment();
      while(cursor<end){
        const entry=shown[cursor++];
        batch.append(entry.route&&entry.code==null?makeHeader(entry):makeRow(entry));
      }
      list.append(batch);
    }
    function more(){
      if(list.scrollTop+list.clientHeight>=list.scrollHeight-180)appendThrough(Math.min(shown.length,cursor+24));
    }
    const normalize=value=>value.normalize('NFKC').toLowerCase().replace(/\s/g,'');
    function renderRows(){
      const query=normalize(filter.value);
      const codes=group&&new Set(group.map(r=>r.code));
      shown=[];
      for(const [route,rows] of routes){
        if(routeFilter.value&&routeFilter.value!==route)continue;
        const matching=rows.filter(row=>(!codes||codes.has(row.code))&&
          (!query||normalize([row.name,row.code,route].join(' ')).includes(query)));
        if(!matching.length)continue;
        shown.push({route,count:matching.length});
        if(!folded.has(route))shown.push(...matching);
      }
      groupButton.hidden=!group;
      if(group){
        const same=group.every(row=>row.lat===group[0].lat&&row.lng===group[0].lng);
        groupButton.textContent=(same?'같은 위치 ':'인접 위치 ')+quantity(group.length)+' · '+(routeFilter.value||'전체')+' 목록 보기';
      }
      items.clear();cursor=0;list.replaceChildren();list.scrollTop=0;
      appendThrough(Math.min(shown.length,24));
      if(!shown.length)list.append(node('li',members.length?'검색 결과가 없습니다.':
        data.noDeliveryVerified?'기간 내 미배송이 확인된 권역입니다.':'확인된 운영 매장이 없습니다.'));
    }
    function openAll(){
      setRoster('open');
      if(routeFilter.value){routeFilter.value='';map?.operatingStores(members,onPin);}
      filter.value='';group=null;folded.clear();renderRows();
      highlight(null);
      map?.fitOperatingStores(occupiedSpace());
    }
    const popup=node('div','');popup.className='postal-roster-callout';
    const launch=node('button',title+' 보기 ›');
    launch.type='button';launch.className='postal-dispatch-caption';launch.setAttribute('aria-controls',roster.id);
    launch.onclick=openAll;
    popup.append(node('strong',data.area),launch);
    map?.callout(data.location,popup,{inset:true});
    fit.disabled=!members.length;
    fit.onclick=openAll;
    find('postalRosterCollapse').onclick=()=>setRoster('folded');
    find('postalRosterClose').onclick=()=>setRoster('closed');
    roster.querySelector('summary').onclick=e=>{e.preventDefault();setRoster('open');map?.fitOperatingStores(occupiedSpace());};
    routeFilter.onchange=()=>{
      filter.value='';group=null;folded.clear();
      highlight(null);
      map?.operatingStores(routeRows(),onPin);
      renderRows();
      map?.fitOperatingStores({...occupiedSpace(),onlyIfClipped:true});
    };
    filter.oninput=()=>{group=null;folded.clear();renderRows();};
    groupButton.onclick=()=>{group=null;renderRows();};
    list.onscroll=more;
    rosterClean=()=>{
      routeFilter.onchange=list.onscroll=filter.oninput=fit.onclick=groupButton.onclick=roster.querySelector('summary').onclick=null;
      routeFilter.replaceChildren();
    };
    renderRows();
    setRoster(rosterMode||(!smallScreen()&&members.length?'open':'closed'));
    function onPin(row,peers){
      setRoster('open');
      const expand=row&&folded.delete(routeName(row));
      if(group||peers?.length>1||filter.value||expand){
        group=peers?.length>1?peers:null;
        if(group)folded.clear();
        filter.value='';renderRows();
      }
      highlight(row,{scroll:true,focus:!!row});
    }
    map?.operatingStores(members,onPin);
    highlight(members.find(row=>row.code===selectedOperatingCode));
    if(selectedPoint&&centerPending===selectedPoint){map?.centerSearch(selectedPoint,roster.open&&!smallScreen()?{right:roster.offsetWidth+10}:occupiedSpace());centerPending=null;}
    else if(!selectedPoint&&members.length)map?.fitOperatingStores({...occupiedSpace(),onlyIfClipped:true});
  }

  async function showOperationsArea(area, offset=0) {
    const panel=find('postalOperationsDetail');
    const endpoint=layer(),isDispatch=endpoint==='dispatch-density';
    const identity=area&&isDispatch&&operationsDisplayed?.registry&&operationsDisplayed?.version
      ?JSON.stringify([scopeIdentity(),view?.generation,operationsDisplayed.version,operationsDisplayed.registry,
        area.id,selectedPoint,selectedLabel,find('coverageRadius').value]):null;
    if(identity&&identity===lastAreaRead&&operationsDetailRead&&!operationsDetailRead.signal.aborted)return;
    const mode=area&&roster.dataset.area===area.id?rosterMode:undefined;
    operationsDetailRead?.abort();
    lastAreaRead=null;
    resetRoster();
    roster.dataset.area=area?.id||'';
    rosterMode=mode;
    panel.replaceChildren();
    panel.hidden=!area;
    if (!area) return;
    const action=(label,run)=>Object.assign(node('button',label),{type:'button',onclick:run});
    const title=node('h2',area.id==='unmatched'?'권역 연결 미확인':'우편번호 '+area.id);
    const line=node('p',isDispatch?'확정배차 확인 중':'운영 근거 확인 중');
    panel.append(title,action('닫기',()=>areaCard(null)),line);
    if (!view?.generation || area.id==='unmatched') {
      line.textContent=isDispatch?'이 권역의 확정배차 자료 미확인':'운영이력 확인 필요';
      return;
    }
    if(isDispatch&&!operationsDisplayed?.registry)return;
    lastAreaRead=identity;
    const controller=operationsDetailRead=new AbortController();
    try {
      const params={...operationsParameters(view.generation),area:area.id,
        ...(isDispatch?{registry:operationsDisplayed.registry,radius:find('coverageRadius').value}:{offset})};
      const headers=isDispatch&&selectedPoint?{'X-Map-Coverage-Point':selectedPoint.map(value=>Number(value.toFixed(9))).join(',')}:undefined;
      const version=selectionScope(), key=version&&JSON.stringify([version,params,headers]);
      const cached=recall(rosterCache,key);
      const data=cached||await read(endpoint,params,timeout(controller.signal),headers);
      if(controller.signal.aborted || layer()!==endpoint || selectedArea?.id !== area.id) return;
      if(isDispatch&&operationsDisplayed?.version&&
          (data.version!==operationsDisplayed.version||data.registry!==params.registry)){
        // Do not combine an earlier density with the next publication's list.
        invalidateDensity();
        return;
      }
      if(isDispatch)lastRejectedDensity=null;
      if(!cached&&key&&version===selectionScope()&&data.area===area.id&&data.registry===params.registry&&
          Array.isArray(data.members)&&data.members.length<=200)remember(rosterCache,key,data,8);
      line.textContent=statsText(data.period)+' · 원장 기준 '+data.publishedThrough;
      if(isDispatch) {
        if(Array.isArray(data.members)){fillDispatchCard(data,panel);return;}
        const counts=data.counts;
        panel.append(node('p',counts
          ? '좌표 연결 배차 '+fmt.format(counts.dispatchCount)+'건 · '+fmt.format(Math.round(counts.density*10)/10)+'건/km²'
          : '이 권역의 확정배차 자료 미확인'));
        return;
      }
      if (!data.counts) { panel.append(node('p','운영이력 확인 필요')); return; }
      panel.append(...operationFigures(data.counts).map(text=>node('p',text)));
      if (!data.counts.observed) panel.append(node('p','이 권역의 운영이력 확인이 필요합니다.'));
      const list=node('ul','');
      for(const member of data.members){
        const {code,name,flags}=member;
        const labels=[operationLabels.ORDER,operationLabels.DISPATCH,operationLabels.COMPLETED].filter((_,i)=>flags&(1<<i));
        const row=node('li','');
        row.append(action((name||code)+' · '+code,()=>openStore?.(member)),node('p',labels.join(' · ')||operationLabels.UNKNOWN));
        list.append(row);
      }
      panel.append(list);
      if(offset)panel.append(action('이전',()=>void showOperationsArea(area,Math.max(0,offset-12))));
      if(data.next!==null)panel.append(action('다음',()=>void showOperationsArea(area,data.next)));
    } catch(error) {
      if(controller.signal.aborted)return;
      if(isDispatch&&error.status===409){invalidateDensity();return;}
      line.textContent=isDispatch?'확정배차를 확인하지 못했습니다.':'운영이력을 확인하지 못했습니다.';
      lastAreaRead=null;
    }
  }

  function invalidateDensity(){
    const key=operationsKey(view?.generation);
    const rejected=JSON.stringify([key,selectedArea?.id,operationsDisplayed?.version]);
    const repeated=lastRejectedDensity===rejected;
    lastRejectedDensity=rejected;
    operationsCache.delete(key);
    cancelOperations();
    cancelViewport();
    operationsDisplayed=null;
    paintedView=viewKey=null;
    map?.clear(true);
    void showOperationsArea(null);
    if(repeated){
      message('배차 자료가 변경되었습니다.',()=>void readView(true));
      return;
    }
    message('최신 배차 자료를 확인 중입니다.');
    if(active)void readView(true);
  }

  async function readOperationWindow() {
    const section=find('recentOperationWindow'), target=find('recentOperationSummary');
    recentOperationRead?.abort();
    if (!active || !section.open || !find('postalDataStatus').open) return;
    const request = recentOperationRead = new AbortController();
    const days=find('recentOperationDays').value;
    const center=find('coverageCenter').value;
    target.textContent='기간별 운영 근거 확인 중';
    try {
      const response=await fetch(recentOperationsApi+'?'+new URLSearchParams({days,summary:'1'}),{
        credentials:'same-origin',cache:'no-store',signal:timeout(request.signal)
      });
      if (!response.ok) throw Error('RECENT_OPERATION_WINDOW_UNAVAILABLE');
      const report=await response.json();
      if (!report.ok || !report.centers || report.days!==Number(days)) throw Error('RECENT_OPERATION_WINDOW_UNAVAILABLE');
      if (request.signal.aborted || recentOperationRead!==request || !active) return;
      const selected=center==='all'?['osan','yeongnam','honam']:[center];
      const dates=[node('p','조회 기간 '+report.startDate+' ~ '+report.endDate)];
      if (!report.sourceUnavailable && report.publishedThrough) {
        dates.push(node('p','운영이력 원장 기준 '+report.publishedThrough+'. 지도 색상과 구역 집계는 별도 게시본 기준입니다.'));
      }
      target.replaceChildren(...dates,...selected.map(key=>{
        const {confirmedDays,calendar=[]}=report.centers[key];
        if (report.sourceUnavailable) return node('p',centerNames[key]+' · 배송이력 확인 필요');
        const observed=new Set(calendar.flatMap(day=>Object.values(day.sources).flatMap(source=>source.evidence??[])));
        const labels=[['order_confirmed','주문확정'],['dispatch_confirmed','배차확정'],['delivery_completed','배송완료']]
          .filter(([kind])=>observed.has(kind)).map(([,label])=>label);
        const partial=labels.length?'일부 '+labels.join('·')+' 근거 확인 · ':'';
        return node('p',centerNames[key]+' · '+(confirmedDays.length===report.days?'배송이력 확인':partial+'배송이력 확인 필요'));
      }));
    } catch {
      if (!request.signal.aborted && recentOperationRead===request && active) target.textContent='기간별 운영 근거 미확인';
    }
  }
  function windowHeight() {
    root.style.setProperty('--coverage-header-height', header.getBoundingClientRect().height + 'px');
  }
  function message(text = '', retry = null) {
    mapState.hidden = !text;
    mapText.textContent = text;
    status.hidden = !retry;
    status.onclick = retry;
  }
  function collapse(hidden) {
    root.classList.toggle('coverage-panel-collapsed', hidden);
    find('coveragePanelToggle').textContent = hidden ? '분석 펼치기' : '분석 접기';
    find('coveragePanelToggle').setAttribute('aria-expanded', String(!hidden));
  }

  function areaCard(area) {
    if(area?.id!==selectedArea?.id)selectedOperatingCode=null;
    selectedArea = area;
    if(!area){detailRead?.abort();selectedPoint=null;selectedLabel=null;map?.point(null);}
    const geographic = area && area.id !== 'unmatched' ? area : null;

    map?.select(geographic);
    root.classList.toggle('postal-area-active',!!area);
    areaDetails.open(latest()?null:area,scope());
    void showOperationsArea(latest()?area:null);
    updateCurrentRegistration();
    if (area) collapse(false);
  }

  function pickArea(area, location, label, {mapClick=false,keepCamera=false}={}) {
    const point = location || area?.location;
    selectedOperatingCode=null;
    selectedPoint=location||null;
    centerPending=!mapClick&&!keepCamera?selectedPoint:null;
    selectedLabel=label||null;
    const radius = Number(find('coverageRadius').value);
    if (point && map && !keepCamera) {
      if(dispatchDensity()&&(mapClick||!location))map.focusArea(area,{mapClick});
      else map.focus(point,null,location?radius:0);
      const {box}=map.viewport(),[lat,lng]=point;
      // When Kakao has already set the detailed camera, request its
      // boundaries before the independent area-detail requests.
      if(postalTilesLevel(box)==='detail'&&lng>=box[0]&&lat>=box[1]&&lng<=box[2]&&lat<=box[3])void readView();
    }
    if (location) map?.point(location, radius);
    areaCard(area);
  }
  async function choosePoint(location, {fromSearch=false,signal,label,keepCamera=false,hint}={}) {
    if (!active || !map) return;
    detailRead?.abort();
    const request = detailRead = new AbortController();
    // Only a provisional outline from the detailed tile. The protected point
    // response owns the selected postcode, roster and any camera adjustment.
    if(dispatchDensity()){
      if(hint&&hint.id!==selectedArea?.id)void showOperationsArea(null);
      map.select(hint||selectedArea);
    }
    try {
      if(fromSearch&&dispatchDensity()){
        const radius=Number(find('coverageRadius').value);
        map.focus(location,null,radius);
        map.point(location,radius);
      }
      const params={...scope(),radius:fromSearch?find('coverageRadius').value:0};
      const point=location.map(value=>Number(value.toFixed(9))).join(',');
      const version=selectionScope(), key=version&&JSON.stringify([version,params,point]);
      const cached=recall(pointCache,key);
      const data=cached||await read('point',params,
        timeout(signal ? AbortSignal.any([signal, request.signal]) : request.signal),{'X-Map-Coverage-Point':point});
      if (!active || detailRead !== request || request.signal.aborted || signal?.aborted) return;
      if(!cached&&key&&version===selectionScope()&&data.area)remember(pointCache,key,data,24);
      if (!data.area) {
        areaCard(null);
        searchResults.replaceChildren(node('p', data.state === 'AMBIGUOUS' ? '경계에 여러 우편번호가 닿아 있습니다.' : '공식 경계에서 우편번호를 찾지 못했습니다.'));
      } else if (fromSearch&&dispatchDensity()) {
        selectedOperatingCode=null;selectedPoint=location;centerPending=location;selectedLabel=label||null;areaCard(data.area);
      } else if (fromSearch) pickArea(data.area,location,label);
      else if(dispatchDensity())pickArea(data.area,location,label,{mapClick:!keepCamera,keepCamera});
      else areaCard(data.area);
    } catch (error) {
      if (active && detailRead === request && !signal?.aborted && !request.signal.aborted) {
        if(hint)map.select(selectedArea);
        if (error.status === 409) void readView(true);
        message('우편번호 구역을 확인하지 못했습니다.', () => void choosePoint(location,{fromSearch,label,keepCamera}));
      }
    }
  }

  function applyView(data, sameScope) {
    find('postalLayerControl').hidden=!data.operationsAvailable;
    const dispatchOption=find('postalLayer').querySelector('[value="dispatch-density"]');
    dispatchOption.disabled=dispatchOption.hidden=!data.dispatchDensityAvailable;
    const { completeness, summary, source } = data;
    const observed = hasDeliveryEvidence(data);
    root.dataset.postalView = JSON.stringify({ days: data.period.days, center: data.center, tier: data.tier,
      observed: completeness.observed, missing: completeness.missing.length, registered: summary.registered, visits: summary.visits,
      assignmentHeldStores:summary.assignmentHeldStores, assignmentHeldVisits:summary.assignmentHeldVisits,
      areas: summary.areas, active: summary.newActive, unknown: summary.newUnknown, held: summary.held,
      high: summary.high, low: summary.low, candidate: summary.candidate, unknownAreas: summary.unknown,
      recorded: summary.recorded, hasDeliveryEvidence: observed, scopedAreas: summary.scopedAreas,
      unverifiedScopedAreas: summary.unverifiedScopedAreas });
    if (sameScope) return;
    find('postalOverviewTitle').textContent = data.center === 'all' ? '전국 집계' : centerNames[data.center] + '센터 집계';
    find('postalPeriod').textContent = '지도 색상·구역 집계 기준 ' + statsText(data.period) + ' · ' + centerNames[data.center];
    find('postalObserved').textContent = (observed ? '배송 ' + completeness.observed + '/' + data.period.days + '일 관측'
      : '배송 자료 미확인') + ' · 미확인 ' + completeness.missing.length + '일';
    const kpis = { ...summary, delivered: summary.high + summary.low };
    if (!observed) kpis.visits = kpis.delivered = kpis.candidate = null;
    root.querySelectorAll('[data-postal-kpi]').forEach(entry => {
      const value = kpis[entry.dataset.postalKpi];
      entry.textContent = value == null ? '미확인' : fmt.format(value);
    });
    find('postalFormula').textContent = '밀도 = 좌표 연결 배송 ÷ 구역 면적. ' + data.densityHighAt + '건/km²부터 높음.';
    find('postalNewEvidence').textContent = '오산신규 배송 미확인 ' + fmt.format(summary.newUnknown) + '곳 · 등록 매장 구역 중 자료 미확인 ' +
      fmt.format(summary.unverifiedScopedAreas) + '곳';
    find('postalUnmatched').textContent = '우편번호 미매칭 ' + fmt.format(summary.unmatchedStores) + '곳 보기';
    const credit = node('a', source.label);
    credit.href = source.url; credit.target = '_blank'; credit.rel = 'noopener';
    const dates = node('p', '배송 원천 미확인 ' + (completeness.sourceMissing.join(' · ') || '0일'));
    find('postalEvidence').replaceChildren(credit,
      node('p', source.version + ' · 경계 배포 기준일 ' + (source.asOf || '미공개') +
        (source.sourceChangeAsOf ? ' · 제공 속성 최신 변경일 ' + source.sourceChangeAsOf : '')),
      node('p', '관측 일수 ' + ['osan','yeongnam','honam'].map(key => centerNames[key] + ' ' +
        (completeness.centerObserved[key] ? completeness.centerObserved[key] + '일' : '미확인')).join(' · ')),
      node('p', '주소·좌표 미연결 배송 ' + fmt.format(summary.unplaced) + '건 · 경계 미연결 배송 ' +
        fmt.format(summary.boundaryUnplaced) + '건 · 경계 미연결 등록 매장 ' + fmt.format(summary.unmatchedStores) + '곳'),
      node('p', '경계 배정 보류 매장 ' + fmt.format(summary.assignmentHeldStores ?? 0) + '곳 · 배송 ' +
        fmt.format(summary.assignmentHeldVisits ?? 0) + '건은 구역별 집계에서 보류'),
      node('p', '원천 전체 수집 완전성 미확인 ' + completeness.unverified.length + '일'),
      dates);
    const list = data.candidates.slice(0, 12).map(area => {
      const button = node('button', area.id + ' · 등록 ' + fmt.format(area.registered) + '곳');
      button.type = 'button'; button.className = 'coverage-search-result'; button.onclick = () => pickArea(area);
      return button;
    });
    find('postalCandidates').replaceChildren(...(list.length ? list : [node('p', observed
      ? '현재 범위에서 미배송이 확인된 구역이 없습니다.' : '배송 자료 미확인')]));
  }

  const scopeIdentity=()=>[range(),layer(),baseScope().center].join(':');
  const viewportIdentity=({box,level,world},scopeKey)=>
    [scopeKey,level,Boolean(world),...box.map(value=>value.toFixed(5))].join(':');
  const contains=(outer,inner)=>inner[0]>=outer[0]&&inner[1]>=outer[1]&&inner[2]<=outer[2]&&inner[3]<=outer[3];
  async function readView(force = false) {
    if (!active || !map) return;
    const camera=map.viewport(), {box,level,world}=camera, params=baseScope();
    let scopeKey=scopeIdentity(), key=viewportIdentity(camera,scopeKey);
    const first = !view && Boolean(world);
    const firstScope = first ? [params.days,params.center].join(':') : null;
    if (loadingKey === key || (first && firstScope === bootstrapScope)) return;
    if (!force && key === viewKey && paintedView && (!dispatchDensity()||selectionScope())) {
      if (loadingKey) cancelViewport();
      return;
    }
    viewportRead?.abort();
    const controller = viewportRead = new AbortController();
    loadingKey = key;
    bootstrapScope = firstScope;
    if (!view) message('우편번호 경계를 불러오는 중입니다.');
    try {
      const tier=postalTilesLevel(box), detailed=tier==='detail';
      const requested = { ...params, level, ...(world ? { indexed:'1' } : {}),
        ...(detailed?{buffered:'1'}:{}),
        box:box.map(value => value.toFixed(5)).join(',') };
      // The in-memory cache lasts only between the protected view refreshes.
      const at=Date.now();
      const exact=viewCache.get(key);
      const saved = force ? null : exact?.until>at ? exact : [...viewCache.values()].find(entry=>
        entry.scopeKey===scopeKey&&entry.until>at&&entry.data.tier===tier&&entry.indexed===Boolean(world)&&contains(entry.bounds,box));
      const cached = saved?.data;
      // The map redraws its own scene on idle. While the protected, buffered
      // view still covers this camera, do not rebind tiles or mutate the panel.
      if(cached&&cached===paintedView&&dispatchDensity()&&selectionScope()){
        viewKey=key;
        return;
      }
      const hint=cached?.generation||view?.generation||window.MapUiLocalBridge?.searchSnapshotGeneration?.();
      const preload=dispatchDensity()||(!preferredLayer&&window.KAKAO_MAP_CONFIG?.shadowCoverageFormat==='postal');
      let density=preload&&/^[a-f0-9]{64}$/.test(hint||'')?startDensity(hint,controller.signal):null;
      const regional=tier==='regional';
      const frame = !cached && (first && !geometry.hasOverview() || detailed || regional)
        ? await viewportFrame({...requested,...(tier!=='national'?{viewport:'1',descriptor:'1'}:{}),
          ...(typeof DecompressionStream==='function'?{packed:'1'}:{})},controller.signal,
          geometry.knownTiles(tier==='national'?view?.overview:view?.boundary))
        : null;
      const signal=timeout(controller.signal);
      const data = cached || frame?.view || await read('view',requested,signal);
      if (!active || viewportRead !== controller) return;
      if(!preferredLayer){
        preferredLayer=true;
        if(data.dispatchDensityDefault){
          find('postalLayer').value='dispatch-density';
          syncLayerPresentation();
          scopeKey=scopeIdentity();key=viewportIdentity(camera,scopeKey);
        }
      }
      if(dispatchDensity()&&!data.dispatchDensityAvailable) {
        find('postalLayer').value='archive';
        find('postalLayer').onchange();
        return;
      }
      const sameRelease = view?.generation === data.generation && view?.boundary === data.boundary &&
        view?.assignmentReview === data.assignmentReview;
      if (view && !sameRelease) {clearPublishedView();density=null;}
      const densityKey=operationsKey(data.generation);
      if(density&&density.key!==densityKey){
        if(operationsPending?.key===density.key)cancelOperations();
        density=null;
      }
      if(dispatchDensity()&&!density&&(!view||sameRelease))density=startDensity(data.generation,controller.signal);
      const slices=await ((frame?.bytes&&geometry.acceptBootstrap(data,frame.bytes,frame.duration))||geometry.read(data,signal));
      if (!active || viewportRead !== controller) return;
      if(key!==viewportIdentity(map.viewport(),scopeIdentity())){scheduleView();return;}
      const entry=latest()?operationsCache.get(densityKey):null;
      let operations=entry&&!entry.revalidate&&entry.until>Date.now()?entry.data:null;
      // On expiry wait for the conditional check before repainting with a
      // report. A pending check must not flash a colourless replacement.
      if(!operations&&entry&&density&&sameRelease&&operationsDisplayed){
        const result=await density.work;
        if(!active||viewportRead!==controller||scopeIdentity()!==scopeKey)return;
        if(result.error)throw result.error;
        if(key!==viewportIdentity(map.viewport(),scopeKey)){scheduleView();return;}
        operations=result.data;
      }
      const operationsChanged=operationsDisplayed!==operations;
      operationsDisplayed=operations;
      const same = Boolean(paintedView) && sameRelease && view?.period.days === data.period.days && view.center === params.center && view.layer===layer();
      view = { ...data, coveredBox:data.coveredBox||saved?.bounds||box, center:params.center, layer:layer() };
      viewKey = key;
      if(!cached){
        viewCache.delete(key);
        viewCache.set(key,{data,scopeKey,indexed:Boolean(world),bounds:data.coveredBox||box,until:Date.now()+60000});
        if(viewCache.size>6)viewCache.delete(viewCache.keys().next().value);
      }
      host.dataset.postalGeometry = JSON.stringify({ indexed:Boolean(data.overview), combined:Boolean(frame?.bytes),viewportCache:Boolean(cached),
        headersMs:frame?.headersMs, bodyMs:frame?.bodyMs, frameDecodeMs:frame?.frameDecodeMs,
        serverTileReadMs:frame?.serverTileReadMs, ...geometry.metrics() });
      applyView(view,same);
      updateCurrentRegistration(force);
      if (latest() && (operationsChanged || !same)) showOperations(operations);
      showMapEvidence();
      const paint=report=>map.show(latest()?{...view,tones:report?.paintTones??report?.tones??noPostalItems,badges:noPostalItems,
        paintVersion:report?.version,awaitingDensity:!report}:view,slices);
      paint(operations);
      paintedView=data;
      if (!same && selectedArea) {
        if(selectedPoint)map.point(selectedPoint,Number(find('coverageRadius').value));
        areaCard({ id:selectedArea.id });
      }
      else if (latest() && selectedArea && (operationsChanged || !find('postalOperationsDetail').firstChild)) void showOperationsArea(selectedArea);
      if (searchNeedsRefresh) {
        searchNeedsRefresh = false;
        void runSearch(submittedSearch, { refresh:true });
      }
      if(!latest()){
        message(hasDeliveryEvidence(data)?'':'선택 범위의 배송 자료 미확인');
        return;
      }
      message(operations?'':dispatchDensity()?'확정배차 밀도를 불러오는 중입니다.':'운영 근거를 불러오는 중입니다.');
      // Boundary paint and map interactions do not wait for the protected density
      // read. A newly selected viewport still owns the final thematic layer.
      const {data:loaded,error}=await (density?.work||readOperations(data.generation,controller.signal)
        .then(data=>({data}),error=>({error})));
      if(error&&(error.status===401||error.status===403||error.code==='POSTAL_GENERATION_MISMATCH'))throw error;
      if(!active||viewportRead!==controller||viewKey!==key||scopeIdentity()!==scopeKey)return;
      if(loaded&&loaded!==operationsDisplayed){
        operationsDisplayed=loaded;
        showOperations(loaded);
        showMapEvidence();
        paint(loaded);
        if(selectedArea)void showOperationsArea(selectedArea);
      }
      message(dispatchDensity()?operationsDisplayed?.observedDays?'':'선택 범위의 확정배차 자료 미확인':
        operationsDisplayed?'':'선택 범위의 배송 자료 미확인');
    } catch (error) {
      if (!active || viewportRead !== controller || controller.signal.aborted) return;
      if (error.status === 401 || error.status === 403) {
        reset();
        message('직원 인증을 다시 확인해 주세요.');
        return;
      }
      if (error.code === 'POSTAL_GENERATION_MISMATCH') clearPublishedView();
      const reason = error.code === 'POSTAL_GENERATION_MISMATCH' ? '최신 원장과 우편번호 자료의 세대가 다릅니다.'
        : error.code === 'POSTAL_DATA_UNCONFIGURED' ? '국가기초구역 자료 연결을 확인해 주세요.'
        : error.code?.startsWith('POSTAL_ASSIGNMENT_REVIEW_') ? '경계 배정 확인 자료를 연결해 주세요.' : '우편번호 자료를 읽지 못했습니다.';
      message(reason + (view ? ' 이전 화면을 유지합니다.' : ''), () => void readView(true));
    } finally {
      if (viewportRead === controller) {
        loadingKey = bootstrapScope = null;
        if (first && viewKey === key) scheduleView();
      }
    }
  }

  function scheduleView() {
    if (!active) return;
    clearTimeout(timer);
    // Kakao idle already coalesces motion. Do not add a second 60 ms pause.
    timer = setTimeout(() => void readView(), 0);
  }
  async function start(retryFailed = false) {
    const attempt = ++owner;
    try {
      if (!map) {
        message('지도를 불러오는 중입니다.');
        const { maps } = await window.KakaoMapsAdapter.ready({ retryFailed });
        if (!active || attempt !== owner) return;
        map = createPostalMap(host, maps, { idle: scheduleView, select: (location,hint) => void choosePoint(location,{hint}) });
        map.focus(null, coverageCenterBounds(baseScope().center));
      }
      map.relayout();
      void readView(true);
    } catch {
      if (active && attempt === owner) message('지도를 불러오지 못했습니다.', () => void start(true));
    }
  }

  function searchItems(rows, signal, query, autoPick) {
    const buttons = rows.map(row => {
      const button = node('button', (row.name || query) + (row.assignmentPending ? ' · 우편번호 미확인' : ''));
      button.type = 'button'; button.className = 'coverage-search-result';
      if(row.address&&row.name!==row.address)button.append(node('small',row.address));
      button.onclick = () => {
        if (!active || signal.aborted) return;
        detailRead?.abort();
        if (row.kind === 'store' && !row.area && !row.location) {
          if (!openStore?.(row)) areaCard({ id:'unmatched' });
          return;
        }
        if (!row.location) { searchResults.replaceChildren(node('p', '등록 매장의 위치와 우편번호 연결을 확인해 주세요.')); return; }
        if (row.kind === 'store' && Number(find('coverageRadius').value)) void choosePoint(row.location,{fromSearch:true,signal,label:row.address||row.name});
        else if (row.area || row.kind === 'area') pickArea(row.area || row, row.kind === 'store' ? row.location : null,row.address||null);
        else if (row.kind === 'region') { map.focus(row.location,row.bounds);void choosePoint(row.location,{signal,keepCamera:true}); }
        else void choosePoint(row.location,{fromSearch:true,signal,label:row.address||row.name});
      };
      return button;
    });
    searchResults.replaceChildren(...buttons);
    if (autoPick && rows.length === 1 && rows[0].exact !== false && !rows[0].assignmentPending) buttons[0].click();
  }

  async function existingAddress(query, signal, allowGeocoder) {
    const requests = window.NewAreaRequests, bridge = window.MapUiLocalBridge, config = () => window.KAKAO_MAP_CONFIG;
    if (!requests) return [];
    const address = requests.addressQuery(query, window.Phase2bUi?.addressVariants);
    const officialInput = address || /^\d{19}$/.test(query);
    if (!officialInput) return [];
    const locally = await bridge?.findStoredSearchRows?.(query, { signal, address: true }) || [];
    const localPoints = locally.map(row => bridge?.storedSearchPoint?.(row)).filter(Boolean);
    if (localPoints.length) return localPoints.map(point => ({ name: point.customerName || query, location: pointLocation(point) }));
    const generation = bridge?.searchSnapshotGeneration?.() ?? null;
    const preserved = await requests.stageAddress(query, generation, { signal }).catch(error => {
      if ([401, 403, 409].includes(error.status)) throw error;
      return null;
    });
    if ((bridge?.searchSnapshotGeneration?.() ?? null) !== generation) throw Object.assign(Error('Coverage snapshot changed'), { status:409 });
    if (preserved?.point) return [{ name: query, location: pointLocation(preserved.point) }];
    if (preserved?.points?.length) return preserved.points.map((point, i) => ({ name: '공식 위치 ' + (i + 1), location: pointLocation(point) }));
    if (preserved?.status === 'ADDRESS_AMBIGUOUS') {
      const matches = bridge?.storedSearchCustomers?.(preserved.customerCodes || []) || [];
      return matches.map(row => bridge?.storedSearchPoint?.(row)).filter(Boolean)
        .map(point => ({ name: point.customerName || query, location: pointLocation(point) }));
    }
    if (preserved?.status === 'STORED_COORDINATE_UNVERIFIED') {
      throw Object.assign(Error('등록 매장 좌표 미확인'), { code: 'POSTAL_ADDRESS_UNVERIFIED' });
    }
    if (!address || !allowGeocoder || !active) return [];
    const adapter = window.KakaoMapsAdapter;
    if (!config()?.allowIndependentAddressLookup) await adapter?.refreshAddressLookup?.();
    const geocoder = adapter?.geocoder?.();
    if (!config()?.allowIndependentAddressLookup || !geocoder?.serverProxy || signal.aborted) return [];
    const approved = await requests.lookup(geocoder, address, { mode: 'official', signal });
    return (approved?.rows || []).map((row, i) => ({
      name: approved.rows.length === 1 ? approved.resolution?.road || query : '공식 위치 ' + (i + 1),
      location: pointLocation({ lat: Number(row.y), lng: Number(row.x) }),
    }));
  }

  async function runSearch(query, { refresh = false } = {}) {
    if (!active || !map || query.length < 2) return;
    submittedSearch = query;
    searchRead?.abort();
    const request = searchRead = new AbortController();
    const signal = timeout(request.signal);
    searchResults.replaceChildren(node('p', '주소와 매장을 찾고 있습니다.'));
    try {
      let rows = await read('search', scope(), signal, { 'X-Map-Customer-Query': encodeURIComponent(query) });
      const bridge=window.MapUiLocalBridge;
      if(dispatchDensity()&&bridge?.storedSearchCustomers){
        const saved=new Map(bridge.storedSearchCustomers(rows.filter(row=>row.kind==='store').map(row=>row.code))
          .map(row=>[row.customerCode,row]));
        rows=rows.map(row=>{
          if(row.kind!=='store')return row;
          const current=saved.get(row.code), point=current&&bridge.storedSearchPoint?.(current);
          // The historical postal catalog can identify a name, but a moved
          // store is selected only from the current verified coordinates.
          return {...row,area:null,location:pointLocation(point),assignmentPending:!point,
            address:point?.address||null,name:current?.customerName||row.name};
        });
      }
      if (!rows.length) rows = await existingAddress(query, signal, !refresh&&!dispatchDensity());
      if(!rows.length&&!refresh&&dispatchDensity()&&!/^(?:[A-Z]\d{1,20}|\d{5}|\d{19})$/i.test(query)) {
        const point=await window.MapUiLocalBridge?.lookupNavigationAddress?.(query,signal);
        rows=(point?.candidates||(point?[point]:[])).filter(pointLocation).map(item=>({
          name:item.placeName||item.address||query,address:item.address,location:pointLocation(item),
          exact:!point?.candidates
        }));
      }
      if (searchRead !== request || request.signal.aborted) return;
      if (rows.length) searchItems(rows, request.signal, query, !refresh);
      else searchResults.replaceChildren(node('p', '승인된 주소 자료와 매장 목록에서 검색 결과가 없습니다.'));
    } catch (error) {
      if (searchRead !== request || request.signal.aborted) return;
      if (error.status === 409) void readView(true);
      searchResults.replaceChildren(node('p', error.code === 'POSTAL_ADDRESS_UNVERIFIED' ?
        '등록 주소의 좌표 검증이 필요합니다.' : '검색을 완료하지 못했습니다. 다시 시도해 주세요.'));
    }
  }

  function cancelViewport() {
    clearTimeout(timer);
    viewportRead?.abort();
    viewportRead = loadingKey = bootstrapScope = null;
  }

  function clearPublishedView({ retainSelection = true } = {}) {
    const area = retainSelection ? selectedArea?.id : null;
    const point=selectedPoint,label=selectedLabel;
    [detailRead, searchRead, recentOperationRead, operationsDetailRead].forEach(request => request?.abort());
    detailRead = searchRead = recentOperationRead = operationsDetailRead = null;
    paintedView = view = viewKey = null;
    cancelOperations();
    if (!retainSelection) operationsCache.clear();
    else {
      // A registry notification invalidates the visible report. Retain only a
      // versioned report for conditional verification, never for stale paint.
      for(const [key,entry] of operationsCache) {
        if(entry.data?.version){entry.until=0;entry.revalidate=true;}
        else operationsCache.delete(key);
      }
    }
    operationsDisplayed = null;
    viewCache.clear();
    rosterCache.clear();
    pointCache.clear();
    searchNeedsRefresh = retainSelection && Boolean(submittedSearch);
    delete host.dataset.postalGeometry;
    map?.clear();
    areaCard(null);
    if (area) {selectedArea={id:area};selectedPoint=point;selectedLabel=label;}
    searchResults.replaceChildren();
    find('postalCandidates').replaceChildren();
    find('postalEvidence').replaceChildren();
    find('postalOperationsSummary').replaceChildren();
    find('recentOperationSummary').replaceChildren();
    for (const id of ['postalPeriod','postalObserved','postalFormula','postalNewEvidence','postalMapSource']) find(id).textContent = '';
    root.querySelectorAll('[data-postal-kpi]').forEach(entry => { entry.textContent = '—'; });
    delete root.dataset.postalView;
    message();
  }

  function reset() {
    cancelViewport();
    clearPublishedView({ retainSelection:false });
    geometry.clear();
    submittedSearch = '';
    searchNeedsRefresh = false;
    find('coverageQuery').value = '';
  }

  find('coveragePanelToggle').onclick = () => collapse(!root.classList.contains('coverage-panel-collapsed'));
  find('postalDataStatus').ontoggle = readOperationWindow;
  find('recentOperationWindow').ontoggle = readOperationWindow;
  find('recentOperationDays').onchange = readOperationWindow;
  find('postalUnmatched').onclick = () => { if (view) areaCard({ id:'unmatched' }); };
  find('coverageSearch').onsubmit = event => {
    event.preventDefault();
    void runSearch(find('coverageQuery').value.normalize('NFKC').trim());
  };
  function clearSearch() {
    searchRead?.abort();
    submittedSearch = '';
    searchNeedsRefresh = false;
    searchResults.replaceChildren();
  }
  find('coverageQuery').oninput = clearSearch;
  find('coverageRadius').onchange = () => {
    if(dispatchDensity()&&selectedArea)pickArea(selectedArea,selectedPoint,selectedLabel);
    else {clearSearch();map?.point(null);}
  };
  function changeScope(centerChanged) {
    viewportRead?.abort();
    cancelOperations();
    loadingKey=bootstrapScope=null;
    clearSearch();
    detailRead?.abort();
    paintedView=viewKey=null;
    map?.clear(true);
    operationsDisplayed=null;
    void showOperationsArea(null);
    if(latest())showOperations(null);
    find('postalMapSource').textContent='';
    if (centerChanged) {
      const {center} = baseScope();
      viewportRead?.abort();
      areaCard(null);
      map?.point(null);
      map?.focus(null, coverageCenterBounds(center));
      regionButton.textContent = center === 'all' || center === 'osan' ? '오산·화성' : centerNames[center];
      if (view?.center !== center) message(centerNames[center] + ' 센터 자료를 불러오는 중입니다.');
      void readOperationWindow();
    }
    scheduleView();
  }
  find('coverageDays').onchange = () => changeScope(false);
  function syncLayerPresentation() {
    const showLatest=latest(),week=find('coverageDays').querySelector('[value="7"]');
    week.disabled=week.hidden=layer()!=='operations';
    if(week.disabled&&range()==='7')find('coverageDays').value='90';
    find('postalArchive').hidden=layer()==='operations';
    find('postalArchiveStatus').hidden=showLatest;
    find('postalOperations').hidden=!showLatest;
    find('postalLegendArchive').hidden=showLatest;
    find('postalLegendOperations').hidden=layer()!=='operations';
    find('postalLegendDispatch').hidden=!dispatchDensity();
    root.classList.toggle('postal-dispatch-mode',dispatchDensity());
  }
  find('postalLayer').onchange = () => {
    centerPending=null;
    syncLayerPresentation();
    find('postalMapSource').textContent='';
    viewportRead?.abort();
    cancelOperations();
    loadingKey=bootstrapScope=null;
    operationsDetailRead?.abort();
    operationsDisplayed=null;
    paintedView=viewKey=null;
    detailRead?.abort();
    map?.clear(true);
    areaCard(selectedArea);
    scheduleView();
  };
  find('coverageCenter').onchange = () => changeScope(true);
  root.querySelector('[data-preset="nation"]').onclick = () => map?.focus(null, coverageCenterBounds('all'));
  regionButton.onclick = () => {
    const {center} = baseScope();
    map?.focus(null, center === 'all' || center === 'osan' ? osanLocalBounds : coverageCenterBounds(center));
  };
  find('postalZoomIn').onclick = () => map?.zoom(-1);
  find('postalZoomOut').onclick = () => map?.zoom(1);

  return {
    open() {
      active = true;
      root.hidden = false;
      windowHeight();
      resize.observe(header);
      resize.observe(host);
      void start();
      void readOperationWindow();
      refresh = setInterval(() => { if (active && !document.hidden) void readView(true); }, 60000);
    },
    close() {
      active = false;
      owner++;
      root.hidden = true;
      clearInterval(refresh);
      resize.disconnect();
      cancelViewport();
      cancelOperations();
    },
    invalidate() {
      cancelViewport();
      clearPublishedView();
      if (active) {
        void readView(true);
        void readOperationWindow();
      }
    },
    disposeMap() {
      active = false;
      reset();
      map?.destroy();
      map = null;
      preferredLayer=false;
      find('coverageDays').value = '90';
      find('postalLayer').value='archive';
      find('postalLayer').onchange();
      find('postalLayerControl').hidden=true;
      find('coverageCenter').value = 'all';
      regionButton.textContent = '오산·화성';
      find('coverageRadius').value = '0';
      collapse(false);
      host.replaceChildren();
    },
  };
}
