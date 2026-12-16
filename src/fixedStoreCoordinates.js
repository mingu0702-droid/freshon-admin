import {createHash} from 'node:crypto';
import {coordinateAddressHash} from './opsmap-abc/opsmapAutoCoordinates.js';
import {approvedFixedAddressSource} from './opsmapOfficialAddressLookup.js';
import {validRepresentative} from './opsmapCoordinateRepresentative.js';

export const FIXED_COORDINATE_FILE = 'fixed-store-coordinates-v1.json';
const SCHEMA = 'opsmap-fixed-store-coordinates-v1';
const HASH = /^[a-f0-9]{64}$/;
const CODE = /^[A-Z]\d{1,20}$/;
export const GEOAPIFY_BUILDING_EVIDENCE = 'GEOAPIFY_OPENSTREETMAP';
export const GEOAPIFY_BUILDING_DATASET = 'https://www.geoapify.com/geocoding-api/';

const sources = new Set(['CUSTOMER_ORIGINAL','CUSTOMER_GPS_CACHE','CUSTOMER_GPS_BUILD','CUSTOMER_MAP_BUILD',
  'HUB_ORIGINAL','ARCHIVE_MAP','HISTORICAL_GPS','MANUAL_STORE','SNAPSHOT','OFFICIAL_ADDRESS_DATA','OPEN_ADDRESS_DATA','OFFICIAL_PARCEL_DATA',GEOAPIFY_BUILDING_EVIDENCE]);
const accuracy = {RAW_GPS:'UNVERIFIED', MANUAL_PIN:'MANUAL', DELIVERY_RECORDED:'UNVERIFIED',
  BUILDING_VERIFIED:'BUILDING', CORRECTED_ADDRESS_VERIFIED:'ADDRESS', ADDRESS_REPRESENTATIVE:'ADDRESS_APPROXIMATE',
  PARCEL_REPRESENTATIVE:'PARCEL', CAMPUS_REPRESENTATIVE:'CAMPUS'};
const measurement = {RAW_GPS:'DELIVERY_COMPLETION_GPS', MANUAL_PIN:'DIRECT_SITE_MEASUREMENT',
  DELIVERY_RECORDED:'DELIVERY_COMPLETION_GPS', BUILDING_VERIFIED:'BUILDING_LOCATION',
  CORRECTED_ADDRESS_VERIFIED:'CORRECTED_ADDRESS_CONFIRMED', ADDRESS_REPRESENTATIVE:'ADDRESS_LOCATION',
  PARCEL_REPRESENTATIVE:'PARCEL_LOCATION', CAMPUS_REPRESENTATIVE:'CAMPUS_LOCATION'};
const verifiedSources = {
  DELIVERY_COMPLETION_GPS:new Set(['CUSTOMER_GPS_CACHE','CUSTOMER_GPS_BUILD','HISTORICAL_GPS']),
  DIRECT_SITE_MEASUREMENT:new Set(['MANUAL_STORE']),
  BUILDING_LOCATION:new Set(['OFFICIAL_ADDRESS_DATA','MANUAL_STORE',GEOAPIFY_BUILDING_EVIDENCE]),
  CORRECTED_ADDRESS_CONFIRMED:new Set(['OFFICIAL_ADDRESS_DATA','MANUAL_STORE']),
  ADDRESS_LOCATION:new Set(['OFFICIAL_ADDRESS_DATA','OPEN_ADDRESS_DATA']),
  PARCEL_LOCATION:new Set(['OFFICIAL_PARCEL_DATA']),
  CAMPUS_LOCATION:new Set(['OPEN_ADDRESS_DATA'])
};
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const validTime = value => typeof value === 'string' && Number.isFinite(Date.parse(value));
const keys = (value, required) => value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).length === required.length && required.every(key => Object.hasOwn(value,key));

export function hasFixedCoordinatePoint(row) {
  const lat = row?.lat ?? row?.latitude, lng = row?.lng ?? row?.longitude;
  const numeric = value => typeof value === 'number' || typeof value === 'string' && !!value.trim();
  return numeric(lat) && numeric(lng) && Number(lat) >= 33 && Number(lat) <= 39.5 && Number(lng) >= 124 && Number(lng) <= 132;
}

function checkPoint(row, code) {
  const fields = ['customerCode','addressHash','lat','lng','coordinateSource','coordinateAccuracy','evidenceSource','evidenceSha256','observedAt'];
  const verified = [...fields,'verifiedAt','measurementKind'];
  const legacy = keys(row,fields);
  const withDataset = [...verified,'sourceDataset','sourceDatasetSha256'];
  const hasRepresentative = keys(row,[...withDataset,'representative']);
  const hasDataset = hasRepresentative || keys(row,withDataset);
  if (!(legacy || keys(row,verified) || hasDataset) ||
      row.customerCode !== code || !CODE.test(code) || !HASH.test(row.addressHash) || !HASH.test(row.evidenceSha256) ||
      typeof row.lat !== 'number' || typeof row.lng !== 'number' || !hasFixedCoordinatePoint(row) ||
      !Object.hasOwn(accuracy,row.coordinateSource) || accuracy[row.coordinateSource] !== row.coordinateAccuracy ||
      !sources.has(row.evidenceSource) || !validTime(row.observedAt) ||
      legacy && ['BUILDING_VERIFIED','CORRECTED_ADDRESS_VERIFIED'].includes(row.coordinateSource) ||
      row.coordinateSource === 'ADDRESS_REPRESENTATIVE' && !hasDataset ||
      row.evidenceSource === 'OPEN_ADDRESS_DATA' && !['ADDRESS_REPRESENTATIVE','CAMPUS_REPRESENTATIVE'].includes(row.coordinateSource) ||
      (row.coordinateSource === 'PARCEL_REPRESENTATIVE' || row.coordinateSource === 'CAMPUS_REPRESENTATIVE') && !hasRepresentative ||
      hasRepresentative && !validRepresentative(row) ||
      row.evidenceSource === GEOAPIFY_BUILDING_EVIDENCE &&
        (!hasDataset || row.coordinateSource !== 'BUILDING_VERIFIED' || row.sourceDataset !== GEOAPIFY_BUILDING_DATASET) ||
      hasDataset && (row.evidenceSource !== GEOAPIFY_BUILDING_EVIDENCE && !approvedFixedAddressSource(row.evidenceSource,row.sourceDataset) ||
        !HASH.test(row.sourceDatasetSha256)) ||
      !legacy && (!validTime(row.verifiedAt) || Date.parse(row.verifiedAt) < Date.parse(row.observedAt) ||
        row.measurementKind !== measurement[row.coordinateSource] ||
        !verifiedSources[row.measurementKind].has(row.evidenceSource))) throw Error('FIXED_COORDINATE_EVIDENCE');
  return row;
}

export function validateFixedCoordinateLedger(value) {
  if (!keys(value,['schema','revision','records','sha256']) || value.schema !== SCHEMA || !Number.isSafeInteger(value.revision) ||
      value.revision < 0 || !value.records || typeof value.records !== 'object' || Array.isArray(value.records)) throw Error('FIXED_COORDINATE_SCHEMA');
  const {sha256,...body} = value;
  if (digest(body) !== sha256 || Object.keys(value.records).length > 10_000) throw Error('FIXED_COORDINATE_HASH');
  let events = 0;
  for (const [code, history] of Object.entries(value.records)) {
    if (!CODE.test(code) || !Array.isArray(history) || !history.length || (events += history.length) > 30_000) throw Error('FIXED_COORDINATE_HISTORY');
    const prior = new Map();
    let previous;
    for (const event of history) {
      if (!keys(event,['revision','updatedAt','rollbackOf','point']) || !Number.isSafeInteger(event.revision) ||
          event.revision <= (previous?.revision || 0) || event.revision > value.revision || !validTime(event.updatedAt) ||
          previous && Date.parse(event.updatedAt) < Date.parse(previous.updatedAt)) throw Error('FIXED_COORDINATE_REVISION');
      if (event.point !== null) checkPoint(event.point,code);
      if (event.rollbackOf === null ? event.point === null :
          !Number.isSafeInteger(event.rollbackOf) || event.rollbackOf < 0 ||
          event.rollbackOf !== 0 && !prior.has(event.rollbackOf) ||
          digest(event.point) !== digest(event.rollbackOf === 0 ? null : prior.get(event.rollbackOf).point)) throw Error('FIXED_COORDINATE_ROLLBACK');
      prior.set(event.revision,event);
      previous = event;
    }
  }
  return value;
}

export function readFixedCoordinateLedger(bytes, expectedSha256) {
  if (!Buffer.isBuffer(bytes) || bytes.length > 8 * 1024 * 1024 || !HASH.test(expectedSha256 || '')) throw Error('FIXED_COORDINATE_INPUT');
  const ledger = validateFixedCoordinateLedger(JSON.parse(bytes.toString('utf8')));
  if (ledger.sha256 !== expectedSha256) throw Error('FIXED_COORDINATE_EXPECTED_HASH');
  return ledger;
}

const representatives = new Set(['ADDRESS_REPRESENTATIVE','PARCEL_REPRESENTATIVE','CAMPUS_REPRESENTATIVE']);
export const isRepresentativePoint = point => representatives.has(point?.coordinateSource);

export function reviseFixedCoordinateLedger(ledger, {expectedRevision, rows = [], replacements = [], promotions = [], rollbacks = [], updatedAt} = {}) {
  const current = validateFixedCoordinateLedger(ledger);
  if (current.revision !== expectedRevision) throw Error('FIXED_COORDINATE_CAS');
  if (!validTime(updatedAt) || !Array.isArray(rows) || !Array.isArray(replacements) || !Array.isArray(rollbacks) ||
      !Array.isArray(promotions) || rows.length + replacements.length + promotions.length + rollbacks.length > 10_000) throw Error('FIXED_COORDINATE_INPUT');
  const revision = current.revision + 1;
  const records = {...current.records};
  const seen = new Set();
  let changed = false;
  const register = code => {
    if (code === 'S191541') throw Error('FIXED_COORDINATE_MANUAL_PROTECTED');
    if (!CODE.test(code || '') || seen.has(code)) throw Error('FIXED_COORDINATE_DUPLICATE');
    seen.add(code);
  };
  const append = (code,point,rollbackOf) => {
    records[code] = [...(records[code] || []),{revision,updatedAt,rollbackOf,point}];
    changed = true;
  };
  for (const point of rows) {
    const code = point?.customerCode;
    register(code);
    checkPoint(point,code);
    if (!point.verifiedAt || Date.parse(point.verifiedAt) > Date.parse(updatedAt)) throw Error('FIXED_COORDINATE_VERIFICATION_REQUIRED');
    const previous = records[code]?.at(-1)?.point;
    if (previous) {
      if (previous.addressHash === point.addressHash && previous.lat === point.lat && previous.lng === point.lng) continue;
      throw Error('FIXED_COORDINATE_LOCKED');
    }
    append(code,point,null);
  }
  for (const {point,expectedAddressHash,currentAddressHash} of replacements) {
    const code=point?.customerCode;register(code);checkPoint(point,code);
    const previous=records[code]?.at(-1)?.point;
    if (!previous || previous.coordinateSource==='MANUAL_PIN' || !HASH.test(expectedAddressHash||'') ||
        previous.addressHash!==expectedAddressHash || !HASH.test(currentAddressHash||'') ||
        point.addressHash!==currentAddressHash || currentAddressHash===expectedAddressHash ||
        !point.verifiedAt || Date.parse(point.verifiedAt)>Date.parse(updatedAt)) throw Error('FIXED_COORDINATE_REBIND_CONFLICT');
    append(code,point,null);
  }
  // 등록주소를 바꾸는 교체와 같은 주소의 정밀도 승급을 분리한다.
  for (const {point,currentAddressHash,expectedEvidenceSha256} of promotions) {
    const code=point?.customerCode;
    register(code);
    checkPoint(point,code);
    const latest=records[code]?.at(-1), previous=latest?.point;
    if (!isRepresentativePoint(previous) || latest.rollbackOf!==null || previous.addressHash!==currentAddressHash ||
        point.addressHash!==currentAddressHash || previous.evidenceSha256!==expectedEvidenceSha256 ||
        point.coordinateSource!=='BUILDING_VERIFIED' || point.evidenceSource!=='OFFICIAL_ADDRESS_DATA' ||
        !point.sourceDatasetSha256 || Date.parse(point.observedAt)<Date.parse(previous.observedAt) ||
        Date.parse(point.verifiedAt)>Date.parse(updatedAt)) throw Error('FIXED_COORDINATE_PROMOTION_CONFLICT');
    append(code,point,null);
  }
  for (const {customerCode:code, toRevision, currentAddressHash} of rollbacks) {
    register(code);
    const history = records[code];
    const target = toRevision === 0 ? null : history?.find(event => event.revision === toRevision);
    if (!history || toRevision !== 0 && !target) throw Error('FIXED_COORDINATE_ROLLBACK');
    const point = target?.point ?? null;
    const previous = history.at(-1).point;
    if (!HASH.test(currentAddressHash || '') || (point || previous)?.addressHash !== currentAddressHash) {
      throw Error('FIXED_COORDINATE_ADDRESS_CHANGED');
    }
    if (digest(point) !== digest(previous)) append(code,point,toRevision);
  }
  if (!changed) return current;
  const body = {schema:SCHEMA,revision,records};
  return validateFixedCoordinateLedger({...body,sha256:digest(body)});
}

function rowAddressHash(row) {
  const claims = [coordinateAddressHash(row.customerAddress || row.basicAddress || row.address),
    row.currentAddressHash, row.originalAddressHash, row.coordinateAddressHash, row.addressHash].filter(Boolean);
  const hash = claims[0];
  return HASH.test(hash || '') && claims.every(value => value === hash) ? hash : null;
}

export function createFixedCoordinateResolver(ledger, {manualRows = []} = {}) {
  const fixed = new Map(), manual = new Map();
  if (ledger) for (const [code, history] of Object.entries(validateFixedCoordinateLedger(ledger).records)) {
    const point = history.at(-1).point;
    if (point?.verifiedAt) fixed.set(code, Object.freeze({...point}));
  }
  if (!Array.isArray(manualRows) || manualRows.length > 10_000) throw Error('FIXED_COORDINATE_MANUAL');
  for (const row of manualRows) {
    if (!CODE.test(row?.customerCode || '') || manual.has(row.customerCode) ||
        !HASH.test(row.originalAddressHash || '') || !['MANUAL_CONFIRMED','ADDRESS_CHANGED_REVIEW_REQUIRED'].includes(row.resolutionStatus)) {
      throw Error('FIXED_COORDINATE_MANUAL');
    }
    const confirmed = row.resolutionStatus === 'MANUAL_CONFIRMED';
    if (confirmed && (!Number.isFinite(row.latitude) || !Number.isFinite(row.longitude) ||
        !hasFixedCoordinatePoint({lat:row.latitude, lng:row.longitude}) ||
        row.currentAddressHash && row.currentAddressHash !== row.originalAddressHash)) {
      throw Error('FIXED_COORDINATE_MANUAL');
    }
    const kind = ['DIRECT_SITE_MEASUREMENT','BUILDING_LOCATION','CORRECTED_ADDRESS_CONFIRMED'].includes(row.coordinateEvidence)
      ? row.coordinateEvidence : 'MANUAL_CONFIRMATION';
    const precision = {DIRECT_SITE_MEASUREMENT:'MANUAL', BUILDING_LOCATION:'BUILDING', CORRECTED_ADDRESS_CONFIRMED:'ADDRESS'};
    manual.set(row.customerCode, confirmed ? Object.freeze({customerCode:row.customerCode, addressHash:row.originalAddressHash,
      lat:row.latitude, lng:row.longitude, coordinateSource:'MANUAL_PIN',
      coordinateAccuracy:precision[kind] || 'MANUAL', measurementKind:kind}) : null);
  }

  function get(code, currentAddressHash) {
    if (code === 'S191541' || !HASH.test(currentAddressHash || '')) return null;
    const override = manual.get(code);
    if (override?.addressHash === currentAddressHash) return override;
    const point = fixed.get(code);
    return point?.addressHash === currentAddressHash ? point : null;
  }

  function join(rows) {
    return rows.map(row => {
      const hash = rowAddressHash(row);
      const point = get(row.customerCode || row.code, hash);
      if (!point || row.addressChanged === true || row.coordinateStatus === 'CONFLICT' ||
          row.resolutionStatus === 'ADDRESS_CHANGED_REVIEW_REQUIRED') return row;
      if(point.coordinateSource!=='MANUAL_PIN'){
        if(row.coordinateSource==='MANUAL_PIN'||row.manualProtected)return row;
        if(hasFixedCoordinatePoint(row)){
          // 직전 원장의 대표좌표를 그린 행만 새 검증 건물 위치로 갱신한다.
          if(!isRepresentativePoint(row)||point.coordinateSource!=='BUILDING_VERIFIED'||row.reviewAddressChanged)return row;
          const history=ledger.records[point.customerCode], prior=history.at(-2)?.point;
          if(history.at(-1).rollbackOf!==null||prior?.addressHash!==hash||prior.coordinateSource!==row.coordinateSource||
             prior.lat!==Number(row.lat??row.latitude)||prior.lng!==Number(row.lng??row.longitude))return row;
        }
      }
      const {lat, lng, coordinateSource, coordinateAccuracy, measurementKind} = point;
      return {...row, lat, lng, coordinateSource, coordinateAccuracy, coordinateStatus:'CONFIRMED',
        coordinateEvidence:measurementKind, originalAddressHash:hash,
        ...('latitude' in row ? {latitude:lat} : {}), ...('longitude' in row ? {longitude:lng} : {}),
        ...('hasCoordinate' in row ? {hasCoordinate:true} : {})};
    });
  }

  return {get, join};
}
