import { fixedDeliveryWeekdays, projectFixedWeekdayValue } from './fixed-delivery-weekdays.mjs?v=20261118-national-master';
import { addressRegionParts } from './vehicle-picker-regions.js';

const centerLabels = Object.freeze({ osan: '오산센터', yeongnam: '영남센터', honam: '호남센터' });
const centers = new Set(Object.keys(centerLabels));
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
  if(!first)return addressRegion(row.address);
  if(!verified.every(region=>region.province===first.province&&region.municipality===first.municipality))return null;
  const districts=new Set(verified.map(region=>region.district).filter(Boolean));
  return districts.size>1?null:{...first,district:[...districts][0]||''};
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
    weekdays:schedule?.days.filter(day=>day!=='일')||[],latest,canResolve:!!schedule?.days.length};
}
const regionKey = (region, district = '') => [region.province,region.municipality,district].join('/');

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
    if(!isRegistered(store)||stores.has(store.customerCode))continue;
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
  if(routes.size===0&&unknown.length&&validRoute(primary))routes.set(primary,[]);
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
      ...evidence,routeWeekdays:weekdays,distanceMeters,nearestStore,nearestStoreCode,referenceAddress:store.address,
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
  const exactStore=exactVerifiedStore(row,evidence.locationIndex,physicalAddress);
  const exactAddress=exactStore?.address||'';
  const empty={...row,logisticsSourceVersion:sourceVersion,logisticsExactRegisteredAddress:exactAddress,
    logisticsCandidates:[],logisticsNearbyRoutes:[],logisticsSharedReasons:[],logisticsSelected:'',logisticsCenter:null,
    logisticsBand:null,logisticsOutside:false,logisticsJejuExcluded:false,logisticsWeek:null,
    logisticsRouteStores:[],logisticsUnlocatedStores:[],reviewStatus:'REVIEW',reviewReason:''};
  if(isJejuDelivery(row,exactAddress))return {...empty,logisticsJejuExcluded:true,logisticsExactRegisteredAddress:'',
    reviewStatus:'UNDELIVERABLE',reviewReason:'제주도 배송불가'};
  const reasons=[];
  if(row.logisticsExactStoreConflict)reasons.push(row.logisticsExactStoreConflictReason||'일치하는 등록 매장 또는 주소 변경 내역 확인 필요');
  if(customerCodeInput(row)&&!exactStore)reasons.push('고객코드와 등록 주소 확인 필요');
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
    return {...empty,reviewReason:reasons.join(' · ')};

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
  const selected=candidates.find(route=>route.vehicle===exactAssignment?.baseVehicle)||candidates[0];
  const week=band==='WITHIN_1KM'?coveredDays(candidates):selected?.weekdays||[];
  const checkOneKm=band==='WITHIN_5KM'||band==='WITHIN_1KM'&&week.length<6;
  const nearCoverage=queryConfirmed&&checkOneKm?evidence.coverageFor?.(row,1,center):null;
  const nearbyUnlocated=nearCoverage?.nearbyUnlocated||0;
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
    logisticsUnlocatedStores:(nearCoverage||farCoverage)?.stores||[],
    logisticsNearbyRoutes:band==='WITHIN_1KM'?makeRouteCandidates(
      scheduled.filter(entry=>!entry.exact&&entry.km>1),center,false):[],
    logisticsWeek:band==='WITHIN_1KM'?summarizeWeek(week,scheduleComplete):null,
    logisticsRouteStores:selectedStores.map(({store,routes,distanceMeters,exact})=>({
      customerCode:store.customerCode,customerName:store.customerName||'',address:store.address,
      distanceMeters,center,exact:exact===true,routes:[...routes].map(([vehicle,days])=>({vehicle,days}))
    }))},selected?.key||'');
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
  const address=row.logisticsExactRegisteredAddress||(!exactCode&&(row.resolvedAddress||row.officialRoad||row.officialLot||row.address));
  const verifiedLocation=Boolean(row.logisticsExactRegisteredAddress)||
    (row.lookupStatus==='SUCCESS'&&isPoint(row)&&!row.candidates?.length&&row.lookupState!=='USER_SELECTED_LOCATION'&&
      Boolean(territoryRegion(row)));
  const review=row.reviewStatus==='REVIEW';
  const requestRate=!row.logisticsJejuExcluded&&!!row.logisticsCenter&&!row.logisticsExactStoreConflict&&
    (review?verifiedLocation:band==='WITHIN_5KM'||band==='FAR'||band==='EXCLUDED'||band==='WITHIN_1KM'&&week?.requiredTrips>0);
  const rate=requestRate&&estimator&&address?estimator(address,row.logisticsCenter,{
    ...(!exactCode&&{officialRoad:row.officialRoad,officialLot:row.officialLot})
  }):null;
  const valid=/^[a-f0-9]{64}$/.test(rate?.version||'')&&Number.isFinite(Date.parse(rate?.verifiedAt))&&
    Number.isSafeInteger(rate?.amount)&&rate.amount>0;
  const referenceAmount=valid&&review?rate.amount:null;
  const amount=noCost?0:valid&&!review?rate.amount:null;
  const weekly=noCost?0:amount!==null&&['WITHIN_1KM','WITHIN_5KM'].includes(band)&&week?.requiredTrips>0?
    amount*week.requiredTrips:null;
  // An uncovered weekday in a partial schedule is evidence for a provisional maximum, not a confirmed deficit.
  const trialTrips=review&&band==='WITHIN_1KM'&&week?.uncoveredDays?.length;
  const provisional=referenceAmount!==null&&trialTrips>0?referenceAmount*trialTrips:null;
  return {...row,charterRate:rate,logisticsEstimateAmount:amount,logisticsReferenceAmount:referenceAmount,logisticsWeeklyEstimateAmount:weekly,
    logisticsTentativeWeeklyAmount:Number.isSafeInteger(provisional)?provisional:null,
    logisticsCharterRateUnconfirmed:requestRate&&!valid};
}


if (typeof window === 'object') {
  window.MapLogisticsReview = Object.freeze({createLogisticsTerritoryIndex, logisticsOperatingCenter, logisticsUnlocatedStore, reviewLogisticsRow, selectLogisticsCandidate, applyLogisticsCharterRate});
}
