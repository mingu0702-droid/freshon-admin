import { isDedicatedRoute, fixedDeliveryWeekdays, projectFixedWeekdayValue } from './fixed-delivery-weekdays.mjs?v=20261215-dedicated';
import { addressRegionParts } from './vehicle-picker-regions.js';

const centerLabels = Object.freeze({ osan: '오산센터', yeongnam: '영남센터', honam: '호남센터' });
const centers = new Set(Object.keys(centerLabels));
export const logisticsResultHeadings = Object.freeze(['주소','물류센터','배송가능횟수','배송주기','비고','배송예정 호차','회당 용차단가','부족요일']);
const dayOrder = '월화수목금토';
const ambiguousPoints = new WeakMap();

const isPoint = row => Number.isFinite(row?.lat) && Number.isFinite(row?.lng) &&
  row.lat >= 33 && row.lat <= 39.5 && row.lng >= 124 && row.lng <= 132;
const isRegistered = store => isPoint(store) && /^[A-Z]?\d+$/.test(store.customerCode || '') &&
  !store.virtual && !store.searchTemporary && !store.deliveryOnly && !store.raw?.deliveryOnly &&
  store.customerRegistryStatus !== 'DELETED' && store.resolutionStatus !== 'ADDRESS_CHANGED_REVIEW_REQUIRED' &&
  !['CONFLICT', 'UNVERIFIED', 'MISSING'].includes(store.coordinateStatus || store.raw?.coordinateStatus) &&
  !/(?:_TEMPORARY|_LIVE)$/.test(store.coordinateSource || store.raw?.coordinateSource || '');

function conflictingLocations(index) {
  if (!ambiguousPoints.has(index)) {
    const conflicts = new Set();
    if (index.valid?.length > index.byCode?.size) {
      for (const point of index.valid) {
        const other = index.byCode.get(point.customerCode);
        if (isRegistered(point) && isRegistered(other) &&
            (point.lat !== other.lat || point.lng !== other.lng)) conflicts.add(point.customerCode);
      }
    }
    ambiguousPoints.set(index, conflicts);
  }
  return ambiguousPoints.get(index);
}

function cycleLabel(days) {
  const start = dayOrder.indexOf(days[0]);
  return days.length >= 4 && dayOrder.slice(start, start + days.length) === days.join('')
    ? days[0] + '~' + days.at(-1)
    : days.join('');
}

const customerCodeInput = row => {
  const value = String(row.originalAddress ?? row.address ?? '').normalize('NFKC').trim().toUpperCase();
  return /^[A-Z]\d{3,}$/.test(value) ? value : '';
};

function addressRegion(address) {
  const region = addressRegionParts(address);
  if(!region)return null;
  const parts=region.region.split(' '), last=parts.at(-1);
  return {province:parts[0],municipality:region.municipality,district:last!==region.municipality&&last.endsWith('구')?last:''};
}

function territoryRegion(row){
  const verified=[row.officialRoad,row.officialLot,row.resolvedAddress].map(addressRegion).filter(Boolean);
  const first=verified[0];
  if(!first)return addressRegion(row.decisionAddress||row.address);
  if(!verified.every(region=>region.province===first.province&&region.municipality===first.municipality))return null;
  const districts=new Set(verified.map(region=>region.district).filter(Boolean));
  return districts.size>1?null:{...first,district:[...districts][0]||''};
}

// Regional reference rates do not establish a pin, delivery route or delivery schedule.
function regionalRateScope(row,evidence,operatingComplete) {
  if(!operatingComplete||row.inputAmbiguous||row.logisticsExactStoreConflict||
      !['CANDIDATE_REVIEW','SOURCE_NOT_COVERED'].includes(row.lookupState))return null;
  const parseAddress=globalThis.Phase2bUi?.parseAddress;
  if(!parseAddress)return null;
  // Trailing shop/unit numbers can be recognized as another lot by the full
  // address parser. The street and building in the first segment suffice for a regional rate.
  const text=String(row.address||'').trim().replace(/^([가-힣]+)틀별자치([도시])(?=\s)/,'$1특별자치$2');
  const complete=parseAddress(text);
  const input=complete.base?complete:parseAddress(text.split(/[,(]/,1)[0]);
  if(!input.base)return null;
  const parsed=addressRegionParts(input.base,{inferProvince:true});
  if(!parsed)return null;
  const address=addressRegionParts(input.base)?text:parsed.region.split(' ')[0]+' '+text;
  const region=addressRegion(address);
  if(!region)return null;
  const aliases=[region];
  if(region.province==='전남광주통합특별시')aliases.push({...region,province:region.municipality.endsWith('구')?'광주광역시':'전라남도'});
  if(['광주광역시','전라남도'].includes(region.province))aliases.push({...region,province:'전남광주통합특별시'});
  const territory=evidence.territoryCenterFor;
  const matches=new Set(aliases.flatMap(alias=>Array.from(territory?.matchingCenters?.(alias)||
    [territory?.(alias)].filter(Boolean))));
  if(matches.size!==1)return null;
  const candidates=[row.officialRoad,row.officialLot,row.resolvedAddress,
    ...(row.candidates||[]).flatMap(candidate=>[candidate.address,candidate.officialRoad,candidate.officialLot])].filter(Boolean);
  const canonical=region=>region.province!=='전남광주통합특별시'?region.province:region.municipality.endsWith('구')?'광주광역시':'전라남도';
  const alternatives=candidates.filter(candidate=>addressRegion(candidate));
  if(alternatives.some(candidate=>{
    const other=addressRegion(candidate);
    return canonical(other)!==canonical(region)||other.municipality!==region.municipality||
      Boolean(region.district&&other.district&&region.district!==other.district);
  }))return null;
  return {address,center:[...matches][0],alternatives:[...new Set(alternatives)]};
}

function exactStoredAddress(row, index, distanceKm) {
  const code = customerCodeInput(row) || row.customerCode, store = code && index.byCode?.get(code);
  if (!isRegistered(store) || conflictingLocations(index).has(code) || row.lookupState === 'USER_SELECTED_LOCATION' ||
      row.customerCode !== code && !(row.nearestStoreCode === code && row.nearestDistanceMeters === 0) ||
      !(distanceKm(row,store) <= 0.001) || !addressRegion(store.address)) return '';
  return store.address;
}

function exactVerifiedStore(row,index,physicalAddress) {
  if (row.logisticsExactStoreConflict||row.lookupState==='USER_SELECTED_LOCATION'||row.candidates?.length) return null;
  const requestedCode=customerCodeInput(row);
  const match=row.logisticsExactStore;
  if (match && /^[A-Z]\d{1,20}$/.test(match.customerCode||'') && addressRegion(match.address) &&
      (!requestedCode||requestedCode===match.customerCode) && (!row.customerCode||row.customerCode===match.customerCode)) {
    return match;
  }
  return physicalAddress&&requestedCode ? index.byCode.get(requestedCode) : null;
}

function storeWeekdayEvidence(schedule) {
  const saturday=schedule.byDay.find(day=>day.key==='Sat');
  return {storeWeekdays:schedule.days,weekdayRoutes:schedule.byDay.filter(day=>day.route)
    .map(day=>({day:day.label,vehicle:day.route})),saturdayStatus:saturday?.status??'UNKNOWN'};
}

function confirmedAssignment(row, source) {
  return row && centers.has(row.baseVehicleGroup) && row.baseVehicleSource === 'FIXED_DISPATCH_PRIMARY' &&
    ['VERIFIED_MASTER','UNASSIGNED'].includes(row.baseVehicleState) && row.baseVehicleVersion === source?.version && !row.baseVehicleStale;
}

const validRoute = value => /^(?:[1-9]\d{0,11}|(?:용|척)\d{1,5})$/.test(value || '');
const explicitlyStopped = row => /\[(?:폐점|중단)\]|^\s*\((?:폐점|중단)\)/.test(row?.customerName||'');
export function logisticsOperatingCenter(row, assignment, source) {
  if(explicitlyStopped(row) ||
     source?.stale||source?.lastError||!confirmedAssignment(assignment,source))return null;
  const schedule=fixedDeliveryWeekdays(assignment,{source});
  return schedule.byDay.some(day=>day.key!=='Sun'&&validRoute(day.route))?assignment.baseVehicleGroup:null;
}

export function logisticsUnlocatedStore(row, assignment, source, latest) {
  if(!latest||explicitlyStopped(row)||row.customerRegistryStatus==='DELETED'||row.geocodeStatus==='INACTIVE'||
     row.deliveryOnly||row.raw?.deliveryOnly)return null;
  const trusted=!source?.stale&&!source?.lastError&&confirmedAssignment(assignment,source);
  const schedule=trusted?fixedDeliveryWeekdays(assignment,{source}):null;
  if(schedule?.status==='NO_DELIVERY')return null;
  return {customerCode:row.customerCode,customerName:row.customerName,address:row.address,
    center:trusted?assignment.baseVehicleGroup:null,vehicle:trusted?assignment.baseVehicle:'',
    weekdays:schedule?.days.filter(day=>day!=='일')||[],latest,canResolve:!!schedule?.days.length,
    ...(schedule?.status==='VERIFIED'&&{confirmedRoutes:schedule.byDay.filter(day=>day.key!=='Sun'&&day.route)
      .map(day=>({day:day.label,vehicle:day.route}))})};
}
const regionKey = (region, district = '') => {
  const province=region.province==='전남광주통합특별시'
    ?(region.municipality.endsWith('구')?'광주광역시':'전라남도'):region.province;
  return [province,region.municipality,district].join('/');
};

export function createLogisticsTerritoryIndex(rows, registeredCenter) {
  const areas = new Map();
  for (const row of rows) {
    const region = addressRegion(row.address), center = registeredCenter(row);
    if (!region || !centers.has(center)) continue;
    for (const key of new Set([regionKey(region),regionKey(region,region.district)])) {
      if (!areas.has(key)) areas.set(key,new Set());
      areas.get(key).add(center);
    }
  }
  const matchingCenters=region=>areas.get(regionKey(region,region.district))||areas.get(regionKey(region));
  const centerFor=region=>{
    const matched=matchingCenters(region);
    return matched?.size === 1 ? [...matched][0] : null;
  };
  centerFor.matchingCenters=matchingCenters;
  return centerFor;
}

function isJejuDelivery(row, exactAddress = row.logisticsExactRegisteredAddress) {
  return row.logisticsOperationalExclusion === '제주도' ||
    [exactAddress,row.officialRoad,row.officialLot,row.resolvedAddress,row.address,row.originalAddress]
      .some(value => /^(?:제주특별자치도|제주도|제주|제주시|서귀포시)(?:\s|$)/.test(String(value || '').normalize('NFKC').trim()));
}

function collectOperatingStores(point, evidence, distanceKm) {
  const {locationIndex:index}=evidence;
  const radius=5, rad=Math.PI/180, angle=radius/6371;
  const lat=angle/rad+1e-9, lng=Math.asin(Math.sin(angle)/Math.cos(point.lat*rad))/rad+1e-9;
  const bounds={south:point.lat-lat,north:point.lat+lat,west:point.lng-lng,east:point.lng+lng};
  const stores=new Map(), conflicts=conflictingLocations(index);
  for(const store of index.query(bounds)){
    if(isDedicatedRoute(evidence.assignments?.get(store.customerCode)?.baseVehicle))continue;
    // Current-address exact matches live only for this comparison. They cannot
    // become registered pins or exact-store identities.
    const scoped=evidence.comparisonPoints?.get(store.customerCode)===store&&
      store.customerRegistryStatus==='ACTIVE'&&store.coordinateStatus==='MISSING'&&
      !store.addressChanged&&store.resolutionStatus!=='ADDRESS_CHANGED_REVIEW_REQUIRED'&&
      !store.virtual&&!store.searchTemporary&&!store.deliveryOnly&&!store.raw?.deliveryOnly&&
      store.currentAddressHash&&store.currentAddressHash===store.customerRegistryAddressHash&&isPoint(store);
    if((!isRegistered(store)&&!scoped)||stores.has(store.customerCode))continue;
    const km=distanceKm(point,store);
    if(!Number.isFinite(km)||km>radius)continue;
    stores.set(store.customerCode,{store,km,conflict:conflicts.has(store.customerCode)});
  }
  return [...stores.values()].sort((a,b)=>a.km-b.km||a.store.customerCode.localeCompare(b.store.customerCode));
}

function buildStoreSchedule(entry, assignment, source) {
  const schedule=fixedDeliveryWeekdays(assignment,{source});
  const weekdays=schedule.byDay.filter(day=>day.key!=='Sun');
  const evidence=storeWeekdayEvidence({...schedule,days:schedule.days.filter(day=>day!=='일'),byDay:weekdays});
  const routes=new Map();
  for(const day of weekdays){
    if(!day.route)continue;
    if(!routes.has(day.route))routes.set(day.route,[]);
    routes.get(day.route).push(day.label);
  }
  const primary=projectFixedWeekdayValue(assignment.baseVehicle,true);
  const unknown=weekdays.filter(day=>day.status==='UNKNOWN').map(day=>day.label);
  if(validRoute(primary)&&!routes.has(primary)&&(entry.exact&&routes.size>0||routes.size===0&&unknown.length))routes.set(primary,[]);
  const {store,km}=entry;
  return {...entry,routes,unknown,evidence,nearestStore:store.customerName||'',
    nearestStoreCode:store.customerCode,distanceMeters:Number.isFinite(km)?Math.round(km*1000):null};
}

function makeRouteCandidates(entries, center, joinSameRoutes) {
  const routes=new Map();
  for(const entry of entries)for(const [vehicle,days] of entry.routes){
    const old=routes.get(vehicle);
    if(old){
      if(joinSameRoutes)for(const day of days)old.days.add(day);
      continue;
    }
    routes.set(vehicle,{entry,days:new Set(days)});
  }
  return [...routes].map(([vehicle,{entry,days}])=>{
    const {store,exact,unknown,distanceMeters,nearestStore,nearestStoreCode,evidence}=entry;
    const weekdays=[...dayOrder].filter(day=>days.has(day));
    const complete=joinSameRoutes||unknown.length===0;
    const count=complete&&weekdays.length?weekdays.length:null;
    return {key:center+':'+vehicle,center,centerLabel:centerLabels[center],vehicle,weekdays,count,
      frequency:count===null?'':'주 '+count+'회',cycle:count===null?'':cycleLabel(weekdays),
      ...evidence,routeWeekdays:weekdays,distanceMeters,distanceKm:entry.km,nearestStore,nearestStoreCode,referenceAddress:store.address,
      lat:Number.isFinite(entry.km)?store.lat:null,lng:Number.isFinite(entry.km)?store.lng:null,
      exactAddressMatch:exact===true,territoryQualified:true,unknownDays:unknown};
  });
}

function coveredDays(routes) {
  const present=new Set(routes.flatMap(route=>route.weekdays));
  return [...dayOrder].filter(day=>present.has(day));
}

function summarizeWeek(weekdays, complete) {
  const uncoveredDays=[...dayOrder].filter(day=>!weekdays.includes(day));
  const missingDays=complete?uncoveredDays:[];
  return {weekdays,complete,missingDays,requiredTrips:complete?missingDays.length:null,
    frequency:complete?'주 '+weekdays.length+'회':'',cycle:complete?cycleLabel(weekdays):'',
    observedCycle:weekdays.length?cycleLabel(weekdays):'',uncoveredDays:weekdays.length?uncoveredDays:[]};
}

export function reviewLogisticsRow(row,evidence={},{
  operatingComplete=evidence.localCoverage?.dispatchComplete===true,
  sourceVersion,
  distanceKm=globalThis.Phase2bUi?.distanceKm
}={}){
  const queryConfirmed=row.lookupStatus==='SUCCESS'&&isPoint(row)&&!row.candidates?.length;
  const hasLocations=typeof evidence.locationIndex?.query==='function'&&typeof distanceKm==='function';
  const physicalAddress=queryConfirmed&&hasLocations?exactStoredAddress(row,evidence.locationIndex,distanceKm):'';
  // An exact customer lookup may supply an address without supplying a delivery route.
  const identity=exactVerifiedStore(row,evidence.locationIndex,physicalAddress);
  const exactStore=identity&&isDedicatedRoute(evidence.assignments?.get(identity.customerCode)?.baseVehicle)?null:identity;
  const exactAddress=identity?.address||'';
  const empty={...row,logisticsSourceVersion:sourceVersion,logisticsExactRegisteredAddress:exactAddress,
    logisticsCandidates:[],logisticsNearbyRoutes:[],logisticsSharedReasons:[],logisticsSelected:'',logisticsCenter:null,
    logisticsBand:null,logisticsOutside:false,logisticsJejuExcluded:false,logisticsWeek:null,
    logisticsRouteStores:[],logisticsUnlocatedStores:[],reviewStatus:'REVIEW',reviewReason:''};
  if(isJejuDelivery(row,exactAddress))return {...empty,logisticsJejuExcluded:true,logisticsExactRegisteredAddress:'',
    reviewStatus:'UNDELIVERABLE',reviewReason:'제주도 배송불가'};
  const reasons=[];
  if(row.logisticsExactStoreConflict)reasons.push(row.logisticsExactStoreConflictReason||'일치하는 등록 매장 또는 주소 변경 내역 확인 필요');
  if(customerCodeInput(row)&&!identity)reasons.push('고객코드와 등록 주소 확인 필요');
  if(!queryConfirmed&&!exactStore)reasons.push(row.reason||'주소 위치 확인 필요');
  if(row.lookupState==='USER_SELECTED_LOCATION')reasons.push('직접 지정한 위치의 주소 확인 필요');
  if(row.facility)reasons.push('특수시설의 차량 진입 확인 필요');
  const excluded=row.logisticsOperationalExclusion;
  const outside=excluded==='배송동선 맞지않음';
  if(excluded&&!outside)reasons.push('기존 배송 제외 규칙 확인 · '+excluded);
  const source=evidence.source;
  if(!/^[a-f0-9]{64}$/.test(source?.version||'')||source.stale||source.lastError)
    reasons.push('최신 기준호차 원장 확인 필요');
  if(reasons.length&&(!queryConfirmed&&!exactStore||row.logisticsExactStoreConflict))
    return {...empty,logisticsRegionalRateScope:regionalRateScope(row,evidence,operatingComplete),reviewReason:reasons.join(' · ')};

  const nearby=queryConfirmed&&hasLocations?collectOperatingStores(row,evidence,distanceKm):[];
  const region=addressRegion(exactAddress)||territoryRegion(row);
  const exactAssignment=exactStore&&evidence.assignments?.get(exactStore.customerCode);
  const exactRegistryCenter=centers.has(exactStore?.center)?exactStore.center:null;
  const exactCenter=confirmedAssignment(exactAssignment,source)&&
    (!exactRegistryCenter||exactRegistryCenter===exactAssignment.baseVehicleGroup)?exactAssignment.baseVehicleGroup:null;
  const explicitCenter=({'011':'osan','012':'yeongnam','013':'honam'})[row.actualDispatchCenter?.code];
  const territoryCenter=region&&evidence.territoryCenterFor?.(region);
  const nearbyCenters=new Map();
  if(region&&!explicitCenter&&!exactCenter&&!territoryCenter&&operatingComplete)for(const entry of nearby){
    if(entry.km>1||entry.conflict)continue;
    const place=addressRegion(entry.store.address);
    if(!place||regionKey(place,place.district)!==regionKey(region,region.district))continue;
    const group=logisticsOperatingCenter(entry.store,evidence.assignments?.get(entry.store.customerCode),source);
    if(group){
      if(!nearbyCenters.has(group))nearbyCenters.set(group,new Set());
      nearbyCenters.get(group).add(entry.store.customerCode);
    }
  }
  const [nearbyGroup,nearbyCodes]=nearbyCenters.entries().next().value||[];
  const center=exactCenter||explicitCenter||territoryCenter||
    (nearbyCenters.size===1&&nearbyCodes.size>=2?nearbyGroup:null)||exactRegistryCenter||null;
  if(!center){
    const matches=region&&evidence.territoryCenterFor?.matchingCenters?.(region);
    reasons.push(matches?.size>1?'담당 물류센터 확인 필요 · 권역 운영 센터 복수 ('+
      [...matches].map(value=>centerLabels[value]).sort().join('·')+')':'담당 물류센터 확인 필요');
  }
  if(!source)return {...empty,logisticsCenter:center,reviewReason:reasons.join(' · ')};
  if(!operatingComplete&&!exactStore)reasons.push('최근 90일 야간 확정배차 기간 확인 필요');
  if(exactStore&&!exactCenter)reasons.push('등록 매장의 기준호차 확인 필요');
  const inputs=nearby.filter(entry=>entry.store.customerCode!==exactStore?.customerCode);
  if(exactStore&&exactCenter&&exactCenter===center){
    const point=nearby.find(entry=>entry.store.customerCode===exactStore.customerCode);
    inputs.unshift({store:point?{...point.store,...exactStore}:exactStore,km:point?.km??null,exact:true,conflict:point?.conflict});
  }
  const scheduled=[];
  let unknownNearby=false, unknownWithinOne=false;
  const markUnknown=entry=>{
    unknownNearby=true;
    unknownWithinOne ||= entry.exact||entry.km<=1;
  };
  if(center&&source&&!source.stale&&!source.lastError)for(const entry of inputs){
    if(explicitlyStopped(entry.store))continue;
    const assignment=evidence.assignments?.get(entry.store.customerCode);
    if(entry.conflict||!confirmedAssignment(assignment,source)){
      if(!entry.store.center||entry.store.center===center)markUnknown(entry);
      continue;
    }
    if(assignment.baseVehicleGroup!==center)continue;
    const projected=buildStoreSchedule(entry,assignment,source);
    if(projected.routes.size)scheduled.push(projected);
    else if(projected.unknown.length)markUnknown(entry);
  }
  const close=scheduled.filter(entry=>entry.exact||entry.km<=1);
  const band=outside?'EXCLUDED':close.length?'WITHIN_1KM':scheduled.length?'WITHIN_5KM':'FAR';
  const selectedStores=band==='WITHIN_1KM'?close:scheduled;
  const candidates=makeRouteCandidates(selectedStores,center,band==='WITHIN_1KM');
  const exactVehicle=exactAssignment&&projectFixedWeekdayValue(exactAssignment.baseVehicle,true);
  const selected=candidates.find(route=>route.exactAddressMatch&&route.vehicle===exactVehicle)||
    [...candidates].filter(route=>route.weekdays.length).sort((a,b)=>
      b.weekdays.length-a.weekdays.length||(a.distanceKm??Infinity)-(b.distanceKm??Infinity)||
      a.vehicle.localeCompare(b.vehicle,'ko',{numeric:true}))[0];
  const week=band==='WITHIN_1KM'?coveredDays(candidates):selected?.weekdays||[];
  const checkOneKm=band==='WITHIN_5KM'||band==='WITHIN_1KM'&&week.length<6;
  const nearCoverage=queryConfirmed&&checkOneKm?evidence.coverageFor?.(row,1,center):null;
  // Fully verified schedules already covered by the representative route cannot
  // add a missing day or replace that route, regardless of their position.
  const coverageStores=nearCoverage?.stores||[];
  const unresolvedStores=coverageStores.filter(store=>band!=='WITHIN_1KM'||!selected||
    store.center!==center||!store.confirmedRoutes?.length||
    !store.confirmedRoutes.every(({day,vehicle})=>vehicle===selected.vehicle&&selected.weekdays.includes(day)));
  const nearbyUnlocated=Math.max(0,(nearCoverage?.nearbyUnlocated||0)-coverageStores.length)+unresolvedStores.length;
  const farCoverage=band==='FAR'&&queryConfirmed&&hasLocations?evidence.coverageFor?.(row,5,center):null;
  const locality=band==='FAR'&&queryConfirmed&&hasLocations&&
    (farCoverage?.complete??evidence.locationCoverageComplete===true);
  if(!candidates.length&&band==='FAR'&&(!locality||unknownNearby))reasons.push('5km 이내 운영 매장 또는 기준호차 자료 확인 필요');
  if(band==='WITHIN_5KM'&&(unknownWithinOne||nearbyUnlocated))
    reasons.push('1km 이내 운영 매장 위치 또는 기준호차 자료 확인 필요');
  if(!candidates.length&&band==='EXCLUDED')reasons.push('담당 권역의 배송주기 확인 필요');
  const scheduleComplete=week.length===6||
    queryConfirmed&&!unknownWithinOne&&!nearbyUnlocated&&close.length>0&&close.every(entry=>entry.unknown.length===0);
  if(band==='WITHIN_1KM'&&!scheduleComplete)reasons.push(nearbyUnlocated||!queryConfirmed?
    '1km 이내 운영 매장 위치 확인 필요':'일부 요일 배정 미확인');
  const coverageNotes=[
    nearbyUnlocated?'1km와 겹치는 좌표 미확인 매장 주소 범위 '+nearbyUnlocated+'곳':null,
    unknownWithinOne&&checkOneKm?'1km 이내 좌표 또는 기준호차 충돌·미확인 근거 있음':null,
    farCoverage?.nearbyUnlocated?'5km와 겹치는 좌표 미확인 매장 주소 범위 '+farCoverage.nearbyUnlocated+'곳':null,
    farCoverage?.unlocatedRegion?'주소 범위를 특정하지 못한 운영 매장 '+farCoverage.unlocatedRegion+'곳':null,
    farCoverage?.unlinkedCustomers?'등록 원장 미연결 운영 고객 '+farCoverage.unlinkedCustomers+'곳':null
  ].filter(Boolean);
  reasons.push(...coverageNotes);
  return selectLogisticsCandidate({...empty,logisticsCenter:center,logisticsBand:band,
    logisticsOutside:outside,logisticsCandidates:candidates,logisticsSharedReasons:[...new Set(reasons)],
    logisticsUnlocatedStores:nearCoverage?unresolvedStores:farCoverage?.stores||[],
    logisticsNearbyRoutes:band==='WITHIN_1KM'?makeRouteCandidates(
      scheduled.filter(entry=>!entry.exact&&entry.km>1),center,false):[],
    logisticsWeek:band==='WITHIN_1KM'?summarizeWeek(week,scheduleComplete):null,
    logisticsRouteStores:selectedStores.map(({store,routes,distanceMeters,exact})=>({
      customerCode:store.customerCode,customerName:store.customerName||'',address:store.address,
      distanceMeters,center,exact:exact===true,routes:[...routes].map(([vehicle,days])=>({vehicle,days}))
    }))},selected?.key||'');
}

/** Evaluate every verified location for one address. Keep the original
 * unresolved result if any position changes the delivery decision. */
export function reviewLogisticsBuildingOptions(row, options, review) {
  if(!options||row.inputAmbiguous||row.logisticsExactStoreConflict||
      row.lookupState!=='CANDIDATE_REVIEW'||!options.points.every(isPoint))return review(row);
  const locations=options.points.map(point=>review({...row,...point,
    resolvedAddress:options.road,officialRoad:options.road,officialLot:options.lot,
    lookupStatus:'SUCCESS',lookupState:'OFFICIAL_VERIFIED',candidates:[]}));
  const candidate=result=>result.logisticsCandidates?.find(route=>route.key===result.logisticsSelected);
  const signature=result=>JSON.stringify([result.logisticsCenter,result.logisticsSelected,result.logisticsWeek,
    candidate(result)?.weekdays]);
  const first=locations[0];
  if(!first||locations.some(result=>result.reviewStatus!=='READY'||result.logisticsBand!=='WITHIN_1KM'||
      !result.logisticsWeek?.complete||signature(result)!==signature(first)))return review(row);
  // Use the least favorable distance as supporting evidence. The application
  // address still has no single verified position.
  const conservative=locations.reduce((a,b)=>candidate(b).distanceMeters>candidate(a).distanceMeters?b:a);
  return {...conservative,lat:null,lng:null,lookupStatus:row.lookupStatus,lookupState:row.lookupState,
    logisticsBuildingConsensus:true};
}

export function selectLogisticsCandidate(row,key){
  if(row.logisticsJejuExcluded)return row;
  if(row.logisticsExactStoreConflict)key='';
  const selected=row.logisticsCandidates?.find(candidate=>candidate.key===key);
  if(key&&!selected)return row;
  const band=row.logisticsBand,reasons=[...row.logisticsSharedReasons];
  const week=band==='WITHIN_1KM'?row.logisticsWeek:selected?
    summarizeWeek(selected.weekdays,selected.unknownDays.length===0):null;
  if(selected?.unknownDays.length&&band!=='WITHIN_1KM')reasons.push('일부 요일 배정 미확인');
  return {...row,logisticsSelected:selected?.key||'',logisticsWeek:week,
    reviewStatus:reasons.length?'REVIEW':band==='FAR'||row.logisticsOutside?'OUTSIDE':'READY',
    reviewReason:[...new Set(reasons)].join(' · ')};
}

export function applyLogisticsCharterRate(row, estimator) {
  const band=row.logisticsBand, week=row.logisticsWeek;
  const noCost=band==='WITHIN_1KM'&&row.reviewStatus==='READY'&&week?.requiredTrips===0;
  const exactCode=customerCodeInput(row);
  const address=row.logisticsExactRegisteredAddress||(!exactCode&&(row.resolvedAddress||row.officialRoad||row.officialLot||row.decisionAddress||row.address));
  const knownPoint=row.lookupStatus==='SUCCESS'&&isPoint(row)&&!row.candidates?.length&&row.lookupState!=='USER_SELECTED_LOCATION';
  const verifiedLocation=Boolean(row.logisticsExactRegisteredAddress)||
    ((knownPoint||row.logisticsBuildingConsensus===true)&&Boolean(territoryRegion(row)));
  const regional=!verifiedLocation&&row.logisticsRegionalRateScope;
  const center=regional?.center||row.logisticsCenter;
  const requestRate=!row.logisticsJejuExcluded&&!!center&&!row.logisticsExactStoreConflict&&
    (verifiedLocation||Boolean(regional));
  let rate=requestRate&&estimator&&(regional?.address||address)?
    estimator(regional?.address||address,center,{
      ...(!exactCode&&{officialRoad:row.officialRoad,officialLot:row.officialLot})
    }):null;
  if(regional&&rate?.amount>0&&regional.alternatives.some(candidate=>{
    const alternative=estimator(candidate,center,{officialRoad:row.officialRoad,officialLot:row.officialLot});
    return alternative?.amount!==rate.amount||alternative.rateRegion!==rate.rateRegion;
  }))rate={...rate,amount:null,basis:'주소 후보마다 용차단가 적용 권역 또는 금액이 다름'};
  // A tariff is only a reference when there is no assigned operating center.
  // Do not let a rate establish a center, change the decision or authorize a route.
  let regionalReference=null;
  if(!center&&verifiedLocation&&address&&band==='FAR'&&row.nearestDistance>5&&estimator&&!row.logisticsJejuExcluded&&
     !row.logisticsExactStoreConflict&&!row.inputAmbiguous&&row.reviewStatus==='REVIEW'){
    const options=[...centers].map(key=>estimator(address,key,{officialRoad:row.officialRoad,officialLot:row.officialLot}))
      .filter(value=>Number.isSafeInteger(value?.amount)&&value.amount>0&&value.rateRegion&&centers.has(value.center)&&
        !value.stale&&/^[a-f0-9]{64}$/.test(value.version||'')&&Number.isFinite(Date.parse(value.verifiedAt)));
    if(options.length===1)regionalReference=options[0];
  }
  const valid=/^[a-f0-9]{64}$/.test(rate?.version||'')&&Number.isFinite(Date.parse(rate?.verifiedAt))&&
    Number.isSafeInteger(rate?.amount)&&rate.amount>0;
  return {...row,charterRate:rate,logisticsRegionalReference:regionalReference,logisticsCharterUnitRate:valid?rate.amount:null,
    logisticsRateReference:Boolean(regional)&&valid,logisticsAdditionalCharterCost:noCost?0:null,
    logisticsCharterRateUnconfirmed:requestRate&&!valid};
}

export function logisticsResultCells(row) {
  if(row.blankInput)return Array(8).fill('');
  const address=String(row.originalAddress??row.address??'').replace(/[\t\r\n]+/g,' ');
  if(row.logisticsJejuExcluded)return [address,'','','','배송불가','',null,''];
  const route=row.logisticsCandidates?.find(c=>c.key===row.logisticsSelected);
  const week=row.logisticsWeek;
  const center=row.logisticsCenter||(row.logisticsRateReference&&row.logisticsRegionalRateScope?.center);
  const rate=row.logisticsCharterUnitRate??row.logisticsRegionalReference?.amount;
  const unit=Number.isSafeInteger(rate)&&rate>0?rate:null;
  const far=row.logisticsBand==='FAR'&&row.reviewStatus==='OUTSIDE';
  const missing=!row.logisticsBuildingConsensus&&['SOURCE_NOT_COVERED','CANDIDATE_REVIEW'].includes(row.lookupState)&&!week;
  const frequency=week?.frequency||(week?.weekdays?.length?'주 '+week.weekdays.length+'회 확인':'미확인');
  const reasons=[];
  if(missing)reasons.push('주소 미확인');
  else if(row.logisticsOperationalExclusion==='아파트')reasons.push('아파트');
  else if(row.logisticsOutside)reasons.push('배송동선 외');
  else if(far)reasons.push('별도 용차');
  else if(row.logisticsBand==='WITHIN_5KM')reasons.push('인근호차');
  if(row.reviewStatus==='REVIEW'&&!missing){
    const cause=row.reviewReason||'';
    if(/운영 매장 위치|좌표 미확인|주소 범위/.test(cause))reasons.push('주변 매장 위치 미확인');
    else if(/주소|위치|고객코드/.test(cause))reasons.push('주소 미확인');
    if(/시설/.test(cause))reasons.push('차량 진입 미확인');
    if(!row.logisticsCenter||/센터|담당권역/.test(cause))reasons.push('센터 미확인');
    if(week&&week.complete===false)reasons.push('일부 요일 미확인');
    if(!reasons.length||/기준호차|배차표|확정배차/.test(cause))reasons.push('배차 미확인');
  }
  if(row.logisticsCharterRateUnconfirmed||(!unit&&(far||week?.missingDays?.length||row.logisticsBand==='WITHIN_5KM')))reasons.push('단가 미확인');
  if(unit&&(row.logisticsRateReference||row.logisticsRegionalReference))reasons.push('단가 참고');
  if(row.charterRate?.stale)reasons.push('이전 단가');
  return [address,centerLabels[center]||'미확인',row.logisticsOutside||far?'':frequency,
    week?.cycle||week?.observedCycle||'미확인',reasons.join(' · '),validRoute(route?.vehicle)?route.vehicle:'',
    unit,week?.complete?week.missingDays?.join('·')||'':''];
}

export function logisticsClipboardText(rows) {
  return rows.map(row=>logisticsResultCells(row).slice(1,5).join('\t')).join('\r\n');
}

export function logisticsSupplementDays(row) {
  if(row.logisticsBand!=='WITHIN_1KM')return [];
  const selected=(row.logisticsCandidates||[]).find(candidate=>candidate.key===row.logisticsSelected);
  return selected?(row.logisticsWeek?.weekdays||[]).filter(day=>!selected.weekdays?.includes(day)):[];
}


if (typeof window === 'object') {
  window.MapLogisticsReview = Object.freeze({createLogisticsTerritoryIndex, logisticsOperatingCenter, logisticsUnlocatedStore, reviewLogisticsRow, reviewLogisticsBuildingOptions, selectLogisticsCandidate, applyLogisticsCharterRate,logisticsResultHeadings, logisticsResultCells, logisticsClipboardText, logisticsSupplementDays});
}
