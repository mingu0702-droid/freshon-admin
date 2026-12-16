import { staffStoreDetail } from './opsmap-abc/mapStaffDetail.js';
import { customerRegistryAddressHash } from './customerRegistry.js';

const rateError = retryAfter => Object.assign(Error('DETAIL_SOURCE_RATE_LIMITED'), {status:429,retryAfter});

// A calendar day alone cannot distinguish two unit changes on that day. Require
// a time zone, and compare all fractional digits: Date.parse truncates after ms.
function validDay(day) {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const time = Date.parse(day+'T00:00:00Z');
  return Number.isFinite(time) && new Date(time).toISOString().slice(0,10) === day;
}

function revision(value) {
  if (typeof value !== 'string' || value.length > 100) return null;
  const match = /^(\d{4}-\d{2}-\d{2})T((?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d)(?:\.(\d+))?(Z|[+-](?:(?:0\d|1[0-3]):[0-5]\d|14:00))$/.exec(value);
  if (!match || !validDay(match[1]) || match[4] === '-00:00') return null;
  const time = Date.parse(match[1]+'T'+match[2]+match[4]);
  return Number.isFinite(time) ? {time,fraction:(match[3] || '').replace(/0+$/,'')} : null;
}

function sameRevision(current, saved, asOf) {
  const a=revision(current), b=revision(saved);
  return a && b && a.time===b.time && a.fraction===b.fraction && validDay(asOf) &&
    a.time < Date.parse(asOf+'T00:00:00+09:00')+86400000;
}

export function createStageStoreDetails({publication, currentRegistry, now = Date.now}) {
  const pending = new Map();
  let pausedUntil = 0;

  function preserved({customerCode,date},current) {
    const {snapshot,asOf,generation} = publication() || {};
    if (!/^[a-f0-9]{64}$/.test(generation || '') || snapshot?.sourceGeneration !== generation || !Array.isArray(snapshot.rows) ||
        !/^\d{4}-\d{2}-\d{2}$/.test(asOf || '')) return null;
    const matches = snapshot.rows.filter(row=>row.customerCode === customerCode);
    if (matches.length !== 1) return null;
    const [row] = matches;
    if (row.addressChanged || row.resolutionStatus === 'ADDRESS_CHANGED_REVIEW_REQUIRED' ||
        !/^[a-f0-9]{64}$/.test(row.originalAddressHash || row.addressHash || '')) return null;
    if (current && (row.originalAddressHash !== current.addressHash ||
        customerRegistryAddressHash(row.address) !== current.addressHash ||
        (row.currentAddressHash && row.currentAddressHash !== current.addressHash) ||
        !sameRevision(current.sourceUpdatedAt,row.sourceUpdatedAt,asOf))) return null;
    const detail = staffStoreDetail({customerCode,customerName:row.customerName,address:row.address,
      ...(row.detailAddress != null ? {detailAddress:row.detailAddress} : {})},{customerCode,date});
    if (!detail.address) return null;
    return {value:{...detail,sourceBasis:'STAGE_VERIFIED_REGISTRY',source:'검증된 매장 자료',sourceDate:asOf},
      meta:{cache:'PRESERVED'}};
  }

  return async function read(identity,{refresh,automatic,registryOnly,load}) {
    // The primary map has already read this verified, dispatch-scoped view.
    // A missing current row is never permission to fall back to a historical one.
    if (registryOnly) {
      const unavailable = {value:{customerCode:identity.customerCode,detailDate:identity.date,
        sourceBasis:'ADDRESS_UNVERIFIED'},meta:{cache:'NONE'}};
      const registry = currentRegistry?.();
      const version = registry?.ref?.version;
      if (!/^[a-f0-9]{64}$/.test(version || '') || !Array.isArray(registry.rows)) return unavailable;
      const matches = registry.rows.filter(row=>row.customerCode===identity.customerCode);
      const [row] = matches;
      if (matches.length!==1 || row.lifecycle!=='ACTIVE' || !row.basicAddress ||
          customerRegistryAddressHash(row.basicAddress)!==row.addressHash) return unavailable;
      const saved = preserved(identity,row);
      const value = staffStoreDetail({customerCode:row.customerCode,customerName:row.customerName,
        address:row.basicAddress,...(saved?.value.detailAddress ? {detailAddress:saved.value.detailAddress} : {})},identity);
      if (!value.address) return unavailable;
      return {value:{...value,sourceBasis:'OPERATING_REGISTRY',source:'검증된 운영 등록자료',
        registryVersion:version,addressHash:row.addressHash},meta:{cache:'REGISTRY'}};
    }
    const saved = preserved(identity);
    if (saved && (!refresh || automatic)) return saved;
    const key = identity.customerCode + ':' + identity.date;
    const existing = pending.get(key);
    if (existing) {
      const result = await existing;
      return {...result,meta:{...result.meta,cache:'COALESCED'}};
    }
    if (automatic) throw Object.assign(Error('DETAIL_SELECTION_REQUIRED'),{status:503});
    if (pausedUntil > now()) throw rateError(Math.ceil((pausedUntil-now())/1000));
    if (pending.size) throw Object.assign(Error('DETAIL_SOURCE_BUSY'),{status:503,retryAfter:1});
    const source = Promise.resolve().then(load).catch(error=>{
      if (error?.upstreamStatus === 429 || error?.message === 'HUB_RATE_LIMITED') {
        const seconds = Math.max(60, Number(error.retryAfter) || 0);
        pausedUntil = now() + seconds * 1000;
        throw rateError(seconds);
      }
      throw error;
    }).finally(()=>pending.delete(key));
    pending.set(key,source);
    return source;
  };
}
