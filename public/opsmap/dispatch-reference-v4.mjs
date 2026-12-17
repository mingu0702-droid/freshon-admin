import {money} from './dispatch-reference.mjs?v=20261208-wms-verified-building';
import {isDedicatedDispatchVehicle} from './dispatch-reference-dedicated.mjs?v=20261205-dedicated-overlaps';

const digest = /^[a-f0-9]{64}$/;
const customerCode = /^[A-Z]\d{1,20}$/;
const collator = new Intl.Collator('ko-KR', {numeric:true});
const format = new Intl.NumberFormat('ko-KR');
const clock = new Intl.DateTimeFormat('ko-KR', {timeZone:'Asia/Seoul', dateStyle:'short', timeStyle:'short'});
const escape = value => String(value ?? '').replace(/[&<>"']/g, ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[ch]);
const validCount = value => Number.isSafeInteger(value)&&value>=0;
const count = (value,suffix) => validCount(value)?format.format(value)+suffix:'미확인';
const label = vehicle => /^(?:용|척)?\d+$/.test(vehicle)?vehicle+'호':vehicle;
const vehicleKey = value => typeof value==='string' && value.trim()===value && Boolean(value) && value.length<=24 && value!=='미배정';
const normalize = value => String(value??'').normalize('NFKC').toLowerCase();
const normalizeVehicleQuery = value => normalize(value).replace(/\s+/g,'').replace(/호(?:차)?$/,'');
const overlapVehicleKey = vehicle => vehicle.replace(/^(용|척)\s+(?=\d+$)/,'$1');
export const coordinateReasons=new Map([
  ['DELIVERY_ADDRESS_UNVERIFIED','당일 배송 주소 근거 미확인'],
  ['REGISTRY_CUSTOMER_NOT_FOUND','등록 고객코드 미연결'],
  ['REGISTRY_CENTER_MISMATCH','등록 센터 불일치'],
  ['REGISTRY_ADDRESS_MISMATCH','당일 배송 주소와 등록 주소 불일치'],
  ['REGISTRY_COORDINATE_UNVERIFIED','등록 주소의 검증 좌표 없음']
]);
export const dispatchVehicleColor=vehicle=>globalThis.Phase2bUi?.vehicleColor(overlapVehicleKey(vehicle))??'#1767d4';

export function dispatchOverlapVehicles(model) {
  const routes=new Map();
  for(const route of model?.vehicles.values()??[]) {
    if(!route.wmsConfirmed||isDedicatedDispatchVehicle(route.vehicle))continue;
    const key=overlapVehicleKey(route.vehicle);
    routes.set(key,routes.has(key)?null:route);
  }
  return routes;
}

function candidateSummary(value) {
  if (!/^\d{5}$/.test(value?.postalCode??'')||typeof value.postalCode!=='string'||
      !Array.isArray(value.routes)||value.routes.length<2||value.routes.length!==value.routeCount||
      !validCount(value.storeCount)) return null;
  const seen=new Set();
  for (const route of value.routes) {
    if(!vehicleKey(route?.vehicle)||isDedicatedDispatchVehicle(route.vehicle)||seen.has(route.vehicle)||
        !validCount(route.storeCount)||!route.storeCount) return null;
    seen.add(route.vehicle);
  }
  if(value.routes.reduce((sum,route)=>sum+route.storeCount,0)!==value.storeCount) return null;
  return {postalCode:value.postalCode,routeCount:value.routeCount,storeCount:value.storeCount,routes:value.routes};
}

function validEnvelope(value) {
  return value?.contract==='opsmap-dispatch-overlaps-v1'&&value.state==='VERIFIED'&&value.center==='osan'&&
    [value.version,value.registryVersion,value.fixedVersion].every(version=>typeof version==='string'&&digest.test(version));
}

export function dispatchOverlapOverview(value,date) {
  if(!validEnvelope(value)||value.date!==date||!Array.isArray(value.candidates)||
      !Array.isArray(value.excludedCustomerCodes)||value.excludedCustomerCodes.length>30000||
      value.excludedCustomerCodes.some(code=>typeof code!=='string'||!customerCode.test(code))) {
    throw Error('DISPATCH_OVERLAPS_UNVERIFIED');
  }
  const excludedCustomers=new Set(value.excludedCustomerCodes);
  if(excludedCustomers.size!==value.excludedCustomerCodes.length)throw Error('DISPATCH_OVERLAPS_UNVERIFIED');
  const candidates=value.candidates.map(candidateSummary);
  if(candidates.some(candidate=>!candidate)||new Set(candidates.map(candidate=>candidate.postalCode)).size!==candidates.length) {
    throw Error('DISPATCH_OVERLAPS_UNVERIFIED');
  }
  candidates.sort((a,b)=>b.routeCount-a.routeCount||b.storeCount-a.storeCount||a.postalCode.localeCompare(b.postalCode));
  return {version:value.version,registryVersion:value.registryVersion,fixedVersion:value.fixedVersion,date,candidates,excludedCustomers};
}

export function dispatchOverlapDetail(value,overview,expected) {
  if(!validEnvelope(value)||['date','version','registryVersion','fixedVersion'].some(key=>value[key]!==overview[key])) {
    throw Error('DISPATCH_OVERLAPS_UNVERIFIED');
  }
  const candidate=candidateSummary(value.candidate);
  const expectedCounts=new Map(expected.routes.map(route=>[route.vehicle,route.storeCount]));
  if(!candidate||candidate.postalCode!==expected.postalCode||candidate.storeCount!==expected.storeCount||
      candidate.routeCount!==expected.routeCount||
      candidate.routes.some(route=>expectedCounts.get(route.vehicle)!==route.storeCount)||
      !Array.isArray(value.candidate.stores)||value.candidate.stores.length!==candidate.storeCount) {
    throw Error('DISPATCH_OVERLAPS_UNVERIFIED');
  }
  const seen=new Set(),counts=new Map();
  const stores=value.candidate.stores.map(row=>{
    if(typeof row?.customerCode!=='string'||!customerCode.test(row.customerCode)||seen.has(row.customerCode)||
        overview.excludedCustomers.has(row.customerCode)||!expectedCounts.has(row.vehicle)) throw Error('DISPATCH_OVERLAPS_UNVERIFIED');
    seen.add(row.customerCode);
    counts.set(row.vehicle,(counts.get(row.vehicle)||0)+1);
    const point=row.coordinateVerified===true&&Number.isFinite(row.lat)&&row.lat>=33&&row.lat<=39.5&&
      Number.isFinite(row.lng)&&row.lng>=124&&row.lng<=132?{lat:row.lat,lng:row.lng}:null;
    return {customerCode:row.customerCode,name:typeof row.customerName==='string'&&row.customerName||row.customerCode,
      vehicle:row.vehicle,point};
  });
  if(candidate.routes.some(route=>counts.get(route.vehicle)!==route.storeCount)) throw Error('DISPATCH_OVERLAPS_UNVERIFIED');
  return {...candidate,stores};
}

export function dispatchDailyRoster(model) {
  const result=[];
  for (const route of model?.vehicles.values()??[]) {
    const dispatchOnly=model.routeVerified&&!model.amountsVerified&&route.stops.length>0;
    if((!route.wmsConfirmed&&!dispatchOnly)||route.vehicle==='미배정')continue;
    const areas=new Map();
    for(const {deliveryArea} of route.stops) if(deliveryArea) areas.set(deliveryArea,(areas.get(deliveryArea)||0)+1);
    const area=[...areas].sort((a,b)=>b[1]-a[1]||collator.compare(a[0],b[0]))[0]?.[0]??null;
    result.push({...route,area,deliveryAreas:[...areas.keys()]});
  }
  return result;
}

export function mountDispatchV4({left,right,readOverlaps,selectRoute,selectCandidate,onOverlapEvidence}) {
  const roster=document.createElement('section');
  roster.className='dispatch-v4-roster';
  roster.hidden=true;
  roster.innerHTML='<div class="dispatch-v4-filters">'+
    '<label>호차 검색<input name="route" type="search" autocomplete="off" placeholder="호차 번호"></label>'+
    '<label>배송지역 검색<input name="area" type="search" autocomplete="off" placeholder="시·군·구"></label>'+
    '<details class="dispatch-v4-range-filters"><summary>착수·배송금액 범위</summary><div class="dispatch-v4-range-grid">'+
    '<label>착수 최소<input name="minWaypoints" type="number" inputmode="numeric" min="0" step="1" placeholder="최소 착수"></label>'+
    '<label>착수 최대<input name="maxWaypoints" type="number" inputmode="numeric" min="0" step="1" placeholder="최대 착수"></label>'+
    '<label>배송금액 최소<input name="minAmount" type="number" inputmode="numeric" step="1" placeholder="최소 원"></label>'+
    '<label>배송금액 최대<input name="maxAmount" type="number" inputmode="numeric" step="1" placeholder="최대 원"></label>'+
    '</div></details></div>'+
    '<p class="dispatch-v4-source" role="status"></p>'+
    '<p class="dispatch-v4-roster-count"></p>'+
    '<p class="dispatch-v4-roster-count" data-route-coverage role="status" hidden></p>'+
    '<details class="dispatch-v4-unlocated" hidden><summary></summary><ul></ul></details>'+
    '<p class="dispatch-v4-unassigned"></p>'+
    '<div class="dispatch-v4-table-head" aria-label="호차 정렬"><button type="button" data-sort="vehicle">호차</button>'+
    '<button type="button" data-sort="area" title="확인된 배송 매장에서 가장 많이 나타난 지역">주 배송지역</button>'+
    '<button type="button" data-sort="waypointCount">착수</button><button type="button" data-sort="amount">배송금액</button></div>'+
    '<div class="dispatch-v4-table" aria-label="오산 WMS 전체 확정 호차"></div>';
  left.prepend(roster);
  const panel=document.createElement('section');
  panel.className='dispatch-v4-overlaps';
  panel.hidden=true;
  panel.innerHTML='<details class="dispatch-v4-overview"><summary>오산센터 전체 배송 현황</summary><dl></dl></details>'+
    '<details class="dispatch-postal-fold"><summary>우편번호 겹침·조정 후보</summary><header class="dispatch-v4-overlap-heading">'+
    '<p class="dispatch-v4-overlap-status" role="status"></p></header>'+
    '<section class="dispatch-v4-selected-overlap" aria-label="선택 우편번호" hidden></section>'+
    '<div class="dispatch-v4-candidates" role="region" aria-label="우편번호 후보" tabindex="0"></div>'+
    '</details>';
  right.after(panel);
  const filters=roster.querySelector('.dispatch-v4-filters'), source=roster.querySelector('.dispatch-v4-source');
  const vehicleSearch=filters.querySelector('[name=route]'), areaSearch=filters.querySelector('[name=area]');
  const rangeFilters=filters.querySelector('.dispatch-v4-range-filters');
  const minWaypoints=filters.querySelector('[name=minWaypoints]'), maxWaypoints=filters.querySelector('[name=maxWaypoints]');
  const minAmount=filters.querySelector('[name=minAmount]'), maxAmount=filters.querySelector('[name=maxAmount]');
  const table=roster.querySelector('.dispatch-v4-table'), unassigned=roster.querySelector('.dispatch-v4-unassigned');
  const candidates=panel.querySelector('.dispatch-v4-candidates'), summary=panel.querySelector('.dispatch-v4-overlap-status');
  const rosterCount=roster.querySelector('.dispatch-v4-roster-count'), selectedPanel=panel.querySelector('.dispatch-v4-selected-overlap');
  const unlocated=roster.querySelector('.dispatch-v4-unlocated');
  const unlocatedLabel=unlocated.querySelector('summary'),unlocatedList=unlocated.querySelector('ul');
  const daySummary=panel.querySelector('.dispatch-v4-overview'), summaryValues=daySummary.querySelector('dl');
  let active=false, overlapDate=null, model=null, rosterRows=[], overview=null, current=null;
  let sort='vehicle',descending=false, selectedVehicle='', summaryRequest=null, detailRequest=null, overviewState='loading', overviewReadAt=0;

  const numberFilter = input => input.value==='' ? null : input.valueAsNumber;
  const inRange = (value,min,max) => min===null&&max===null ||
    Number.isSafeInteger(value)&&(min===null||value>=min)&&(max===null||value<=max);

  function renderRoster() {
    const vehicleQuery=normalizeVehicleQuery(vehicleSearch.value);
    const areaTerms=normalize(areaSearch.value).trim().split(/\s+/).filter(Boolean);
    const [waypointMin,waypointMax,amountMin,amountMax]=[minWaypoints,maxWaypoints,minAmount,maxAmount].map(numberFilter);
    const invalidRange=[minWaypoints,maxWaypoints,minAmount,maxAmount].some(input=>!input.validity.valid)||
      (waypointMin!==null&&waypointMax!==null&&waypointMin>waypointMax)||
      (amountMin!==null&&amountMax!==null&&amountMin>amountMax);
    const filtered=vehicleQuery||areaTerms.length||[waypointMin,waypointMax,amountMin,amountMax].some(value=>value!==null);
    const dispatchRoutes=dispatchOverlapVehicles(model);
    const selectedRoutes=new Set((current?.state==='stale'?[]:current?.candidate.routes||[])
      .map(route=>dispatchRoutes.get(route.vehicle)?.vehicle));
    const rows=invalidRange?[]:rosterRows.filter(row=>
      (!vehicleQuery||normalizeVehicleQuery(row.vehicle).includes(vehicleQuery))&&
      (!areaTerms.length||row.deliveryAreas.some(area=>areaTerms.every(term=>normalize(area).includes(term))))&&
      inRange(row.waypointCount,waypointMin,waypointMax)&&inRange(row.amount,amountMin,amountMax));
    rows.sort((a,b)=>{
      const x=a[sort],y=b[sort];
      if(x===null||y===null) return Number(x===null)-Number(y===null)||collator.compare(a.vehicle,b.vehicle);
      return (typeof x==='number'?x-y:collator.compare(x,y))*(descending?-1:1)||collator.compare(a.vehicle,b.vehicle);
    });
    const focus=table.contains(document.activeElement)?document.activeElement.dataset.dispatchV4Route:null;
    table.innerHTML=rows.length?rows.map(row=>'<button type="button" class="dispatch-v4-route" data-dispatch-v4-route="'+
      escape(row.vehicle)+'" aria-pressed="'+String(selectedVehicle===row.vehicle||selectedRoutes.has(row.vehicle))+'">'+
      '<strong class="dispatch-v4-vehicle" style="--dispatch-vehicle-color:'+dispatchVehicleColor(row.vehicle)+'">'+escape(label(row.vehicle))+
      '</strong><b class="dispatch-v4-amount">'+money(row.amount)+'</b><span class="dispatch-v4-area">'+
      escape(row.area??'주 배송지역 미확인')+'</span><span class="dispatch-v4-waypoints">'+
      count(row.storeCount,'곳')+' · '+(validCount(row.waypointCount)?count(row.waypointCount,'착'):'착수 미확인')+'</span></button>').join(''):
      '<p class="dispatch-empty">'+(invalidRange?'착수·배송금액의 최소값과 최대값을 확인하세요.':
        rosterRows.length?'검색 결과가 없습니다.':model?.amountsVerified?'확정 호차가 없습니다.':'WMS 호차 미확인')+'</p>';
    if(focus) [...table.querySelectorAll('button')].find(item=>item.dataset.dispatchV4Route===focus)?.focus({preventScroll:true});
    const checked=model?.amountObservedAt;
    source.textContent=model?.date?(model.date+' 배송 · WMS '+(Number.isFinite(Date.parse(checked))?clock.format(new Date(checked))+' KST':'확인 시각 미확인')):'';
    rosterCount.textContent=rosterRows.length
      ?(filtered?'검색 '+count(rows.length,'대')+' / ':'')+'확정호차 '+count(rosterRows.length,'대'):'';
    const routeCoverage=roster.querySelector('[data-route-coverage]');
    const route=model?.vehicles.get(selectedVehicle);
    const selected=route?.deliveryCoverage;
    routeCoverage.hidden=!selected;
    routeCoverage.textContent=selected?[
      '공식 착수 '+count(selected.officialWaypoints,'착'),
      (model.routeVerified?'실제 배송 매장 ':'확인된 배송 매장 ')+count(selected.distinctCustomers,'곳'),
      '좌표 확인 '+count(selected.locatedCustomers,'곳'),
      '지도 위치 '+count(selected.distinctLocations,'곳'),
      '동일 주소 매장 '+count(selected.sharedAddressCustomers,'곳'),
      '동일 위치 매장 '+count(selected.sharedLocationCustomers,'곳'),
      '좌표 미확인 '+count(selected.unlocatedCustomers,'곳')
    ].join(' · '):'';
    const missing=route?.stops.filter(stop=>!stop.point)??[];
    if(unlocated.dataset.vehicle!==selectedVehicle)unlocated.open=false;
    unlocated.dataset.vehicle=selectedVehicle;
    unlocated.hidden=!missing.length;
    unlocatedLabel.textContent=missing.length?'좌표 미확인 배송처 '+count(missing.length,'곳'):'';
    unlocatedList.innerHTML=missing.map(stop=>'<li><strong>'+escape(stop.name)+'</strong> <span>'+escape(stop.customerCode)+
      '</span>'+(stop.address?'<small>'+escape(stop.address)+'</small>':'')+
      '<small>'+escape(coordinateReasons.get(stop.coordinateReason)??'검증 좌표 없음')+'</small></li>').join('');
    const pending=model?.vehicles.get('미배정');
    unassigned.textContent=pending?'미배정 · 배송 '+count(pending.deliveryCount,'건')+' · '+money(pending.amount):
      validCount(model?.unassigned)&&model.unassigned>0?'미배정 · 배송 '+count(model.unassigned,'건'):'';
    for(const button of roster.querySelectorAll('[data-sort]')){
      const selected=button.dataset.sort===sort;
      button.setAttribute('aria-pressed',String(selected));
      button.dataset.direction=selected?(descending?'desc':'asc'):'';
    }
    daySummary.hidden=false;
    const totals=model?.sourceTotals;
    summaryValues.innerHTML=model?'<div><dt>확정호차</dt><dd>'+count(model.amountsVerified?rosterRows.length:null,'대')+
      '</dd></div><div><dt>배송건수</dt><dd>'+count(totals?.deliveryCount,'건')+
      '</dd></div><div><dt>전체 배송금액</dt><dd>'+money(totals?.amount)+'</dd></div>'+
      (!model.wmsScopeComplete?'<div><dt>회차 범위</dt><dd>전체 미확인</dd></div>':''):'';
  }

  function details(candidate) {
    const unavailable='<p class="dispatch-empty" role="status">권역 상세 미확인</p><button type="button" data-overlap-retry>후보 다시 조회</button>';
    if(current.state==='stale')return unavailable;
    const dispatchRoutes=dispatchOverlapVehicles(model);
    const locationStatus=current.state==='loading'?'<p class="dispatch-v4-detail-state" role="status">지도 표시 위치 확인 중</p>':
      current.state==='error'?unavailable:'';
    return '<ul class="dispatch-v4-overlap-routes" aria-label="관련 기준호차">'+candidate.routes.map(({vehicle,storeCount})=>{
      const route=dispatchRoutes.get(vehicle);
      const dispatch=route?(validCount(route.waypointCount)?count(route.waypointCount,'착'):'착수 미확인')+' · '+money(route.amount):
        model?.wmsScopeComplete&&!dispatchRoutes.has(vehicle)?'당일 배차 없음':'WMS 확인 필요';
      return '<li><strong class="dispatch-v4-vehicle" style="--dispatch-vehicle-color:'+dispatchVehicleColor(vehicle)+'">'+
        escape(label(vehicle))+'</strong><span>등록 '+count(storeCount,'곳')+'</span><small>'+escape(dispatch)+'</small></li>';
    }).join('')+'</ul>'+locationStatus;
  }

  function renderCandidates(focusCode) {
    summary.textContent=overviewState==='loading'?'등록 권역 조회 중':overviewState==='error'?'등록 권역 자료 미확인':
      overview?.candidates.length?count(overview.candidates.length,'건'):'확인된 우편번호 겹침이 없습니다.';
    selectedPanel.hidden=!current;
    const selection=current?.candidate;
    selectedPanel.innerHTML=selection?'<header><h3>'+escape(selection.postalCode)+'</h3>'+
      '<button type="button" data-overlap-clear>선택 해제</button></header>'+details(selection):'';
    if(overviewState==='error') {
      candidates.innerHTML='<button type="button" data-overlap-retry>후보 다시 조회</button>';
      return;
    }
    candidates.innerHTML=(overview?.candidates??[]).map(candidate=>{
      const code=candidate.postalCode, pressed=current?.candidate.postalCode===code;
      return '<div class="dispatch-v4-overlap-row"><button type="button" data-dispatch-v4-postal="'+code+'" aria-expanded="'+
        String(pressed)+'"><strong>'+code+'</strong><span>호차 '+count(candidate.routeCount,'대')+' · 등록 '+
        count(candidate.storeCount,'곳')+'</span></button></div>';
    }).join('');
    if(focusCode) candidates.querySelector('[data-dispatch-v4-postal="'+focusCode+'"]')?.focus({preventScroll:true});
  }

  function clearCandidate(notify=false) {
    const code=current?.candidate.postalCode;
    detailRequest?.abort(); detailRequest=null; current=null;
    if(!code)return;
    renderCandidates(notify?code:undefined);
    renderRoster();
    if(notify)selectCandidate(null);
  }

  async function loadOverview() {
    if(!overlapDate)return;
    summaryRequest?.abort(); overview=null; overviewState='loading'; renderCandidates();
    const controller=summaryRequest=new AbortController();
    const requestedDate=overlapDate;
    try {
      const value=await readOverlaps({date:requestedDate,signal:controller.signal});
      if(!active||controller.signal.aborted)return;
      overview=dispatchOverlapOverview(value,requestedDate); overviewState='ready';
      overviewReadAt=Date.now();
    } catch {
      if(!active||controller.signal.aborted)return;
      overviewState='error';
    } finally {
      if(summaryRequest===controller)summaryRequest=null;
    }
    renderCandidates();
    if(overview)onOverlapEvidence?.(overview.excludedCustomers);
  }

  async function chooseCandidate(code) {
    if(current?.candidate.postalCode===code) {clearCandidate(true);return;}
    const candidate=overview?.candidates.find(item=>item.postalCode===code);
    if(!candidate)return;
    detailRequest?.abort();
    selectedVehicle='';
    current={candidate,state:'loading'};
    selectCandidate(candidate);
    renderCandidates(code);renderRoster();
    const controller=detailRequest=new AbortController();
    try {
      const stable=overview;
      const value=await readOverlaps({date:stable.date,postalCode:code,version:stable.version,signal:controller.signal});
      if(!active||controller.signal.aborted||stable!==overview)return;
      const detail=dispatchOverlapDetail(value,stable,candidate);
      current={candidate,detail,state:'ready'};
      selectCandidate(detail);
    } catch(error) {
      if(!active||controller.signal.aborted)return;
      const stale=[401,403,404,409].includes(error?.status)||error?.message==='DISPATCH_OVERLAPS_UNVERIFIED';
      current={candidate,state:stale?'stale':'error'};
      if(stale){selectCandidate(null);renderRoster();}
    }
    renderCandidates(code);
  }

  filters.addEventListener('input',renderRoster);
  roster.addEventListener('click',event=>{
    const header=event.target.closest('[data-sort]');
    if(header) {
      const key=header.dataset.sort;
      descending=sort===key?!descending:key==='amount'||key==='waypointCount';
      sort=key;
      renderRoster();
    }
    const row=event.target.closest('[data-dispatch-v4-route]');
    if(!row)return;
    clearCandidate();
    selectRoute(row.dataset.dispatchV4Route);
  });
  panel.addEventListener('click',event=>{
    if(event.target.closest('[data-overlap-clear]')){clearCandidate(true);return;}
    if(event.target.closest('[data-overlap-retry]')) {
      clearCandidate(true); void loadOverview();return;
    }
    const code=event.target.closest('[data-dispatch-v4-postal]')?.dataset.dispatchV4Postal;
    if(code)void chooseCandidate(code);
  });
  return {
    open(){
      if(active)return;
      active=true;roster.hidden=panel.hidden=false;renderRoster();
    },
    close(){
      active=false;roster.hidden=panel.hidden=true;summaryRequest?.abort();summaryRequest=null;
      clearCandidate();overview=null;overlapDate=null;model=null;rosterRows=[];
      for(const input of filters.querySelectorAll('input'))input.value='';
      rangeFilters.open=false;
      selectedVehicle='';sort='vehicle';descending=false;
      daySummary.open=false;daySummary.hidden=true;summaryValues.replaceChildren();
      table.replaceChildren();candidates.replaceChildren();rosterCount.textContent=source.textContent=summary.textContent=unassigned.textContent='';
    },
    setDay(next){
      if(!next){
        clearCandidate();selectedVehicle='';
        for(const fold of panel.querySelectorAll('details'))fold.open=false;
      }
      model=next;rosterRows=dispatchDailyRoster(model);
      if(active){renderRoster();renderCandidates();}
    },
    setOverlapDate(next){
      if(next===overlapDate&&(summaryRequest||overview&&Date.now()-overviewReadAt<15_000))return;
      clearCandidate();
      summaryRequest?.abort();summaryRequest=null;
      overlapDate=next;
      if(active)void loadOverview();
    },
    excludedCustomers:()=>overview?.excludedCustomers,
    currentCandidate:()=>current?.state==='stale'?null:current?.detail??current?.candidate??null,
    clearCandidate,
    setVehicle(vehicle){selectedVehicle=vehicle;if(active)renderRoster();},
  };
}
