// Shared, read-only rules for the FreshOn fixed dispatch master.
export const DELIVERY_WEEKDAYS = Object.freeze(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']);
// Reserved in the weekday tuple only. A one-byte marker keeps legacy
// compressed snapshots small. The old numeric projection never emitted it.
export const NO_FIXED_ASSIGNMENT = '_';

const labels = Object.freeze(['월', '화', '수', '목', '금', '토']);
// Named, confirmed services that do not supply regular area coverage.
const dedicatedRoutes = new Map([['오산직송', 'osan']]);
export function isDedicatedRoute(value, center) {
  return dedicatedRoutes.has(value) && (center === undefined || dedicatedRoutes.get(value) === center);
}

const inactiveRoutes = new Set(['오산신규', '오산보류', '이천신규', '영남신규', '호남신규', '보류']);
const namedRoute = /^(?:용|척)\d{1,5}$/;
const verifiedStates = new Set(['VERIFIED_MASTER', 'UNASSIGNED']);
const centerCodes = new Set(['osan', 'yeongnam', 'honam']);
const radiusKm = .5;
const earthKm = 6371;
const rad = Math.PI / 180;

const compact = value => typeof value === 'string' || Number.isSafeInteger(value)
  ? String(value).normalize('NFKC').replace(/\s+/g, '') : '';

function fixedRoute(value) {
  const label = compact(value).replace(/호(?:차)?$/, '');
  if (namedRoute.test(label)) return label;
  const route = label.replace(/^0+/, '');
  return /^[1-9]\d{0,11}$/.test(route) ? route : null;
}

export function projectFixedWeekdayValue(value, observed) {
  if (!observed) return '';
  // An explicit blank in an observed source field differs from a missing field
  // or a blank in an older projection that had already flattened both cases.
  if (value === null || typeof value === 'string' && !value.trim()) return NO_FIXED_ASSIGNMENT;
  const key = compact(value);
  if (isDedicatedRoute(key)) return key;
  if (inactiveRoutes.has(key)) return key === '보류' ? '오산보류' : key;
  return fixedRoute(value) ?? '';
}

export function isStoredFixedWeekdayValue(value) {
  return typeof value === 'string' && (/^\d*$/.test(value) ||
    namedRoute.test(value) || isDedicatedRoute(value) || value === NO_FIXED_ASSIGNMENT || inactiveRoutes.has(value));
}

function freshness(row, source) {
  return {
    version: source?.version ?? row?.baseVehicleVersion ?? null,
    checkedAt: source?.checkedAt ?? row?.baseVehicleCheckedAt ?? null,
    stale: Boolean(source?.stale || source?.lastError || row?.baseVehicleStale)
  };
}

export function fixedDeliveryWeekdays(row, { source } = {}) {
  const meta = freshness(row, source);
  const trusted = row?.baseVehicleSource === 'FIXED_DISPATCH_PRIMARY' &&
    verifiedStates.has(row.baseVehicleState) && (!source?.version || source.version === row.baseVehicleVersion);
  const dedicated = trusted && isDedicatedRoute(row.baseVehicle);
  const inactive = dedicated || (trusted && inactiveRoutes.has(compact(row.baseVehicle)));
  const verifiedSunday = trusted && !inactive && ['yeongnam','honam'].includes(row.baseVehicleGroup) && fixedRoute(row.weekdays?.Sun);
  const daysToRead = verifiedSunday ? [...DELIVERY_WEEKDAYS,'Sun'] : DELIVERY_WEEKDAYS;
  const byDay = daysToRead.map((key, i) => {
    const value = trusted && Object.hasOwn(row.weekdays ?? {}, key) ? row.weekdays[key] : '';
    const keyValue = compact(value);
    const route = inactive ? null : fixedRoute(value);
    const noDelivery = inactive || isDedicatedRoute(keyValue) || keyValue === NO_FIXED_ASSIGNMENT || inactiveRoutes.has(keyValue);
    const status = route ? 'DELIVERY' : !meta.stale && noDelivery ? 'NO_DELIVERY' : 'UNKNOWN';
    return { key, label: labels[i] || '일', status, route };
  });
  const days = byDay.filter(day => day.status === 'DELIVERY').map(day => day.label);
  const unconfirmedDays = byDay.filter(day => day.status === 'UNKNOWN').map(day => day.label);
  const status = days.length ? (unconfirmedDays.length || meta.stale ? 'PARTIAL' : 'VERIFIED') :
    unconfirmedDays.length ? 'UNKNOWN' : 'NO_DELIVERY';
  return { status: dedicated ? 'DEDICATED' : status, days, unconfirmedDays, byDay, ...meta };
}

const validPoint = row => row && Number.isFinite(row.lat) && Number.isFinite(row.lng) &&
  row.lat >= 33 && row.lat <= 39.5 && row.lng >= 124 && row.lng <= 132;
const codeOf = row => typeof row?.customerCode === 'string' && /^(?:[A-Z]\d+|\d+)$/.test(row.customerCode) ? row.customerCode : '';
const registeredPoint = row => validPoint(row) && !row.virtual && !row.searchTemporary && !row.deliveryOnly &&
  row.customerRegistryStatus !== 'DELETED' && !['CONFLICT', 'UNVERIFIED', 'MISSING'].includes(row.coordinateStatus) &&
  row.resolutionStatus !== 'ADDRESS_CHANGED_REVIEW_REQUIRED' && !/(?:_TEMPORARY|_LIVE)$/.test(row.coordinateSource ?? '');

function distance(a, b) {
  const x = Math.sin((b.lat - a.lat) * rad / 2);
  const y = Math.sin((b.lng - a.lng) * rad / 2);
  const h = x * x + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * y * y;
  return earthKm * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

export function dedicatedSchedule(row) {
  if (!isDedicatedRoute(row?.baseVehicle)) return '';
  const groups = new Map();
  [...DELIVERY_WEEKDAYS, 'Sun'].forEach((day, i) => {
    const route = row.weekdays?.[day];
    if (!route || route === NO_FIXED_ASSIGNMENT) return;
    groups.set(route, (groups.get(route) || '') + (labels[i] || '일'));
  });
  return [...groups].map(([route, days]) =>
    (days === '월화수목금토' ? '월~토' : days) + ' ' + route).join(' · ');
}

// Reuse the spatial index and fixed assignments without a full-map scan.
export function nearbyFixedDeliveryWeekdays(point, index, assignments, {
  source, locationCoverageComplete = false, excludeCustomerCode
} = {}) {
  const byDay = DELIVERY_WEEKDAYS.map((key, i) => ({
    key, label: labels[i], storeCount: 0, unconfirmedStoreCount: 0, noDeliveryStoreCount: 0, routes: [], stores: []
  }));
  const base = {
    radiusMeters: 500, days: [], byDay, nearbyRegisteredStoreCount: null,
    nearbyDeliveryStoreCount: null, unconfirmedStoreCount: null, locationCoverageComplete: false,
    ...freshness(null, source)
  };
  if (!validPoint(point) || typeof index?.query !== 'function') return { ...base, status: 'UNKNOWN' };

  const angle = radiusKm / earthKm;
  const latitude = angle / rad;
  const longitude = Math.asin(Math.sin(angle) / Math.cos(point.lat * rad)) / rad;
  const candidates = new Map();
  for (const row of index.query({ south: point.lat - latitude, north: point.lat + latitude,
    west: point.lng - longitude, east: point.lng + longitude })) {
    const code = codeOf(row);
    if (isDedicatedRoute(assignments?.get?.(code)?.baseVehicle)) continue;
    if (!code || code === excludeCustomerCode || !registeredPoint(row)) continue;
    const km = distance(point, row);
    const previous = candidates.get(code);
    if (!previous) candidates.set(code, { row, km, conflict: false });
    else {
      previous.conflict ||= row.lat !== previous.row.lat || row.lng !== previous.row.lng;
      if (km < previous.km) Object.assign(previous, { row, km });
    }
  }
  const stores = [...candidates.values()].filter(entry => entry.km <= radiusKm)
    .sort((a, b) => a.km - b.km || a.row.customerCode.localeCompare(b.row.customerCode));
  let deliveryCount = 0, unconfirmedCount = 0;
  for (const { row, km, conflict } of stores) {
    const assignment = !conflict && typeof assignments?.get === 'function' ? assignments.get(row.customerCode) : null;
    const schedule = fixedDeliveryWeekdays(assignment, { source });
    if (schedule.status === 'PARTIAL' || schedule.status === 'UNKNOWN') unconfirmedCount++;
    base.stale ||= schedule.stale;
    if (schedule.days.length) deliveryCount++;
    for (const [i, day] of schedule.byDay.entries()) {
      if (!byDay[i]) byDay[i] = {key:day.key,label:day.label,storeCount:0,
        unconfirmedStoreCount:0,noDeliveryStoreCount:0,routes:[],stores:[]};
      if (day.status === 'UNKNOWN') {
        byDay[i].unconfirmedStoreCount++;
        continue;
      }
      if (day.status === 'NO_DELIVERY') {
        byDay[i].noDeliveryStoreCount++;
        continue;
      }
      const center = centerCodes.has(assignment.baseVehicleGroup) ? assignment.baseVehicleGroup : null;
      byDay[i].stores.push({ customerCode: row.customerCode, customerName: row.customerName ?? '',
        route: day.route, center, distanceMeters: Math.round(km * 1000) });
    }
  }
  for (const day of byDay) {
    day.storeCount = day.stores.length;
    const counts = new Map();
    for (const { route, center } of day.stores) {
      const key = (center ?? '') + ':' + route;
      const summary = counts.get(key) ?? { route, center, storeCount: 0 };
      summary.storeCount++;
      counts.set(key, summary);
    }
    day.routes = [...counts.values()];
  }
  const days = byDay.filter(day => day.storeCount).map(day => day.label);
  const partial = !locationCoverageComplete || unconfirmedCount > 0 || base.stale;
  const status = days.length ? (partial ? 'PARTIAL' : 'VERIFIED') :
    !stores.length && locationCoverageComplete ? 'NO_NEARBY_STORES' :
      partial ? 'UNKNOWN' : 'NO_DELIVERY';
  return { ...base, status, days, locationCoverageComplete, nearbyRegisteredStoreCount: stores.length,
    nearbyDeliveryStoreCount: deliveryCount, unconfirmedStoreCount: unconfirmedCount };
}

if (typeof window === 'object') {
  window.MapFixedDeliveryWeekdays = Object.freeze({isDedicatedRoute, dedicatedSchedule, fixedDeliveryWeekdays, nearbyFixedDeliveryWeekdays});
}
