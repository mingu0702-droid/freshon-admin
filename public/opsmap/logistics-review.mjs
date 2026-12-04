import { fixedDeliveryWeekdays, projectFixedWeekdayValue } from './fixed-delivery-weekdays.mjs?v=20261118-national-master';
import { addressRegionParts } from './vehicle-picker-regions.js';

const centerLabels = Object.freeze({ osan: '오산센터', yeongnam: '영남센터', honam: '호남센터' });
const centers = new Set(Object.keys(centerLabels));
const geographicRadiiKm = [0.5, 2, 8, 32];
const maxCandidates = 8;
const dayOrder = '월화수목금토일';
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
  const code = customerCodeInput(row), store = code && index.byCode?.get(code);
  if (!isRegistered(store) || conflictingLocations(index).has(code) || row.lookupState === 'USER_SELECTED_LOCATION' ||
      row.customerCode !== code && !(row.nearestStoreCode === code && row.nearestDistanceMeters === 0) ||
      !(distanceKm(row,store) <= 0.001) || !addressRegion(store.address)) return '';
  return store.address;
}

function collectCandidates(point, evidence, distanceKm, outside, exactAddress) {
  const {locationIndex:index, assignments, source} = evidence;
  const candidates = new Map(), visited = new Set(), conflicts = conflictingLocations(index);
  const districtCenters = new Set(), provinceCenters = new Set();
  const region = addressRegion(exactAddress) || territoryRegion(point);
  const exactCode = exactAddress && customerCodeInput(point);
  const confirmedNearby = new Set(point.decision === 'O' && point.eligibilityBasis === 'NIGHT_DISPATCH_90D_500M'
    ? [point.nearestStoreCode, ...(point.nearbyRegistered || []).map(store => store.customerCode)]
    : []);
  const angle = Math.PI / 180;
  for (const radius of geographicRadiiKm) {
    const latPadding = radius / 6371 / angle + 1e-9;
    const lngPadding = Math.asin(Math.sin(radius / 6371) / Math.cos(point.lat * angle)) / angle + 1e-9;
    const bounds = {south:point.lat-latPadding,north:point.lat+latPadding,
      west:point.lng-lngPadding,east:point.lng+lngPadding};
    for (const store of index.query(bounds)) {
      const code = store?.customerCode;
      if (visited.has(code) || conflicts.has(code) || !isRegistered(store)) continue;
      const km = distanceKm(point, store);
      if (!Number.isFinite(km) || km > radius) continue;
      visited.add(code);
      addStore(store, km);
    }
    if (!outside && [...candidates.values()].filter(candidate => candidate.scopeRank >= 2 && candidate.count !== null).length >= 3) break;
  }

  // Preserve the verified nearest store as a fallback when the spatial
  // search finds no comparable territory.
  if (![...candidates.values()].some(candidate => candidate.scopeRank >= 2) &&
      !visited.has(point.nearestStoreCode) && !conflicts.has(point.nearestStoreCode)) {
    const nearest = index.byCode?.get(point.nearestStoreCode);
    if (isRegistered(nearest)) {
      const km = distanceKm(point, nearest);
      if (Number.isFinite(km)) addStore(nearest, km);
    }
  }

  function addStore(store, km) {
    const assignment = assignments?.get(store.customerCode);
    const center = assignment?.baseVehicleGroup;
    if (!centers.has(center) || assignment.baseVehicleSource !== 'FIXED_DISPATCH_PRIMARY' ||
        !['VERIFIED_MASTER','UNASSIGNED'].includes(assignment.baseVehicleState) ||
        assignment.baseVehicleVersion !== source.version || assignment.baseVehicleStale) return;
    const storeRegion = region && addressRegion(store.address);
    const sameProvince = storeRegion && storeRegion.province === region.province;
    const sameDistrict = sameProvince && storeRegion.municipality === region.municipality &&
      (!region.district || storeRegion.district === region.district);
    const sameTerritory = sameDistrict || confirmedNearby.has(store.customerCode);
    const scopeRank = store.customerCode === exactCode ? 3 : sameTerritory ? 2 : sameProvince ? 1 : 0;
    if (scopeRank) (scopeRank >= 2 ? districtCenters : provinceCenters).add(center);
    const schedule = fixedDeliveryWeekdays(assignment, {source});
    const primary = assignment.baseVehicleState === 'VERIFIED_MASTER'
      ? projectFixedWeekdayValue(assignment.baseVehicle, true)
      : '';
    const routes = new Map();
    if (/^(?:[1-9]\d{0,11}|(?:용|척)\d{1,5})$/.test(primary)) routes.set(primary, []);
    for (const day of schedule.byDay) {
      if (!day.route) continue;
      if (!routes.has(day.route)) routes.set(day.route, []);
      routes.get(day.route).push(day.label);
    }
    // A candidate carries the schedule of one corroborating store. No days
    // are transferred from another route or stitched across different stores.
    for (const [vehicle, weekdays] of routes) {
      const count = schedule.status === 'VERIFIED' ? weekdays.length || null : null;
      const reviewReasons = [
        ...(!weekdays.length ? ['해당 호차의 배송요일 확인 필요'] :
          schedule.unconfirmedDays.length ? ['일부 요일 배정 미확인'] : [])
      ];
      const key = center + ':' + vehicle;
      const candidate = { key, center, centerLabel:centerLabels[center], vehicle, weekdays, count,
        frequency:count === null ? '' : '주 ' + count + '회', cycle:count === null ? '' : cycleLabel(weekdays),
        distanceMeters:Math.round(km * 1000), nearestStore:store.customerName || '',
        nearestStoreCode:store.customerCode, lat:store.lat, lng:store.lng, reviewReasons,
        referenceAddress:store.address,
        scopeRank, km, primary:vehicle === primary };
      const old = candidates.get(key);
      if (!old || compareCandidates(candidate, old) < 0) candidates.set(key, candidate);
    }
  }

  const rank = districtCenters.size ? 2 : 1;
  const possible = districtCenters.size ? districtCenters : provinceCenters;
  const confirmedCenter = outside && possible.size === 1 ? [...possible][0] : null;
  for(const candidate of candidates.values()){
    candidate.territoryQualified = outside
      ? candidate.scopeRank >= rank && candidate.center === confirmedCenter
      : candidate.scopeRank >= 2;
  }
  const territoryReason = outside && !confirmedCenter ? (possible.size > 1 ?
    '동일 행정구역의 담당 물류센터가 여러 곳입니다' : '동일 행정구역의 담당 물류센터 확인 필요') : '';
  const ordered=[...candidates.values()].sort(compareCandidates);
  const selection=outside?[...ordered.filter(candidate=>candidate.territoryQualified).slice(0,maxCandidates),
    ...ordered.filter(candidate=>!candidate.territoryQualified).slice(0,maxCandidates)]:ordered.slice(0,maxCandidates);
  return {territoryReason,candidates:selection.map(({km,primary,scopeRank,...candidate})=>candidate)};
}

function compareCandidates(a, b) {
  return Number(b.territoryQualified === true) - Number(a.territoryQualified === true) || b.scopeRank - a.scopeRank ||
    Number(a.count === null) - Number(b.count === null) || a.km - b.km ||
    Number(b.primary) - Number(a.primary) || a.nearestStoreCode.localeCompare(b.nearestStoreCode) ||
    a.key.localeCompare(b.key);
}

export function reviewLogisticsRow(row, evidence = {}, {
  operatingComplete = evidence.localCoverage?.dispatchComplete === true,
  sourceVersion,
  distanceKm = globalThis.Phase2bUi?.distanceKm
} = {}) {
  const shared = [];
  const queryConfirmed = row.lookupStatus === 'SUCCESS' && isPoint(row) && !row.candidates?.length;
  const excluded = row.decision === 'X' && row.evidence === '기존 지역·시설·배송동선 제외 규칙';
  const outside = queryConfirmed && excluded && row.reason === '배송동선 맞지않음';
  if (!queryConfirmed) shared.push(row.reason || '주소 위치 확인 필요');
  if (row.lookupState === 'USER_SELECTED_LOCATION') shared.push('직접 지정한 위치의 주소 확인 필요');
  if (row.facility) shared.push('특수시설의 차량 진입 확인 필요');
  if (queryConfirmed && excluded && !outside)
    shared.push('기존 배송 제외 규칙 확인' + (row.reason ? ' · ' + row.reason : ''));
  if (!operatingComplete && !outside) shared.push('최근 90일 야간 확정배차 기간 확인 필요');

  const source = evidence.source;
  const currentMaster = /^[a-f0-9]{64}$/.test(source?.version || '') && !source?.stale && !source?.lastError;
  const hasLocations = typeof evidence.locationIndex?.query === 'function' && typeof distanceKm === 'function';
  let logisticsCandidates = [], logisticsExactRegisteredAddress = '';
  if (queryConfirmed) {
    if (!currentMaster) shared.push('최신 기준호차 원장 확인 필요');
    if (!hasLocations) shared.push('인접 운영 매장 좌표 확인 필요');
    if (hasLocations && currentMaster) {
      logisticsExactRegisteredAddress = exactStoredAddress(row, evidence.locationIndex, distanceKm);
      const found = collectCandidates(row, evidence, distanceKm, outside, logisticsExactRegisteredAddress);
      logisticsCandidates = found.candidates;
      if (found.territoryReason) shared.push(found.territoryReason);
      if (!logisticsCandidates.length) shared.push(row.nearestStoreCode
        ? '인접 운영 매장의 기준호차 확인 필요' : '인접 운영 매장 좌표 확인 필요');
      else if (!outside && !logisticsCandidates.some(candidate => candidate.territoryQualified))
        shared.push('동일 시·군·구의 운영 호차 확인 필요');
    }
  }
  const preferred = logisticsCandidates.find(candidate => candidate.territoryQualified);
  return selectLogisticsCandidate({...row,logisticsCandidates,logisticsSharedReasons:shared,logisticsOutside:outside,
    logisticsExactRegisteredAddress,logisticsSourceVersion:sourceVersion}, preferred?.key || '');
}

export function selectLogisticsCandidate(row, key) {
  const selected = row.logisticsCandidates?.find(candidate => candidate.key === key);
  if (key && (!selected || row.logisticsOutside && !selected.territoryQualified)) return row;
  const reasons = [...new Set([...(row.logisticsSharedReasons || []), ...(selected?.reviewReasons || [])])];
  if (selected && !selected.territoryQualified && !row.logisticsOutside)
    reasons.push('동일 시·군·구의 운영 호차 확인 필요');
  if (!selected && !reasons.length) reasons.push('확인된 호차 없음');
  const reviewStatus = reasons.length ? 'REVIEW' : row.logisticsOutside ? 'OUTSIDE' : 'READY';
  return {...row,logisticsSelected:selected?.key || '',reviewStatus,
    reviewReason:reasons.join(' · ')};
}

export function applyLogisticsCharterRate(row, estimator, optedIn = row.logisticsEstimateNormal === true) {
  const center = row.logisticsCandidates?.find(candidate => candidate.key === row.logisticsSelected)?.center;
  const availableForReview = center === 'osan' && ['READY','OUTSIDE'].includes(row.reviewStatus);
  const exactCode=customerCodeInput(row);
  const address = exactCode ? row.logisticsExactRegisteredAddress : row.resolvedAddress || row.officialRoad || row.officialLot || row.address;
  const charterRate = availableForReview && estimator && address ? estimator(address, center, {
    ...(!exactCode&&{officialRoad:row.officialRoad,officialLot:row.officialLot})
  }) : null;
  const validSnapshot = /^[a-f0-9]{64}$/.test(charterRate?.version || '') &&
    typeof charterRate?.verifiedAt === 'string' && Number.isFinite(Date.parse(charterRate.verifiedAt));
  const amount = validSnapshot && Number.isSafeInteger(charterRate?.amount) && charterRate.amount > 0
    ? charterRate.amount : null;
  const logisticsEstimateNormal = row.reviewStatus === 'READY' && amount !== null && optedIn;
  return {...row,logisticsEstimateNormal,charterRate,logisticsCanEstimateNormal:row.reviewStatus === 'READY' && amount !== null,
    logisticsEstimateAmount:row.reviewStatus === 'OUTSIDE' || logisticsEstimateNormal ? amount : null};
}

if (typeof window === 'object') {
  window.MapLogisticsReview = Object.freeze({reviewLogisticsRow, selectLogisticsCandidate, applyLogisticsCharterRate});
}
