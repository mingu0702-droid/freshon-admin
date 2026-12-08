import {setTimeout as sleep} from 'node:timers/promises';
import {officialAddressKey} from './opsmapOfficialAddressLookup.js';
import {prepareRecoveryCoordinateAddress} from './coordinateLookupOutcome.js';

const sourceNames = new Set(['openstreetmap', 'openaddresses']);
const addressTypes = new Set(['ROAD', 'LOT']);
const buildingMatches = new Set(['full_match', 'match_by_building']);
const kstDay = time => new Date(time + 9 * 3_600_000).toISOString().slice(0, 10);
const normalizePostcode = value => String(value ?? '').replace(/^(\d{3})-(\d{2})$/, '$1$2');
const noPoint = status => ({status, candidate: null});

function coordinateCandidates(results, query, expectedPostcode) {
  const expected = officialAddressKey(query);
  const matches = new Map();
  for (const result of results) {
    const {lat, lon, datasource, rank, housenumber} = result ?? {};
    if (result?.country_code !== 'kr' || result.result_type !== 'building' ||
        !buildingMatches.has(rank?.match_type) || !housenumber ||
        normalizePostcode(result.postcode) !== expectedPostcode ||
        !sourceNames.has(datasource?.sourcename) || !datasource.attribution || !datasource.license ||
        !Number.isFinite(lat) || !Number.isFinite(lon) || lat < 33 || lat > 39.5 || lon < 124 || lon > 132) continue;
    const address = officialAddressKey(String(result.formatted ?? '').replaceAll(',', ' '));
    if (address !== expected) continue;
    matches.set(lat + ':' + lon, {lat, lng:lon, attribution:datasource.attribution,
      license:datasource.license, source:datasource.sourcename});
  }
  if (matches.size !== 1) return noPoint(matches.size ? 'MULTIPLE_BUILDINGS' : 'BUILDING_UNVERIFIED');
  return {status:'REVIEW_ONLY', candidate:{...matches.values().next().value,
    providerAttribution:'Geoapify', providerUrl:'https://www.geoapify.com/'}};
}

// A future collector call site must supply its durable reservation before enabling this
// adapter. Review results never become a coordinate ledger record through this adapter.
export function createGeoapifyCoordinateReview({env = process.env, quota, fetchImpl = fetch, now = Date.now} = {}) {
  const key = env.OPSMAP_GEOAPIFY_API_KEY?.trim();
  const limit = Number(env.OPSMAP_GEOAPIFY_DAILY_LIMIT);
  if (env.OPSMAP_GEOAPIFY_RECOVERY_ENABLED !== '1' || env.OPSMAP_GEOAPIFY_FREE_PLAN_CONFIRMED !== '1' ||
      !key || !Number.isInteger(limit) || limit < 1 || limit > 3000 ||
      quota?.durable !== true || typeof quota.reserve !== 'function') return null;

  let queue = Promise.resolve(), lastRequest = -Infinity, blockedDay;
  return function review({address, postcode, newOrChanged, alreadyVerified, officialPoint} = {}, {signal} = {}) {
    if (newOrChanged !== true || alreadyVerified || officialPoint) return Promise.resolve(noPoint('NOT_ELIGIBLE'));
    const prepared = prepareRecoveryCoordinateAddress(address);
    const postal = normalizePostcode(postcode);
    if (!addressTypes.has(prepared.addressKind) || !officialAddressKey(prepared.query) ||
        !/^\d{5}$/.test(postal)) return Promise.resolve(noPoint('ADDRESS_UNVERIFIED'));
    const task = queue.then(async () => {
      const day = kstDay(now());
      if (signal?.aborted || blockedDay === day) return noPoint('REQUEST_BLOCKED');
      try {
        const interval = Math.max(0, 1000 - (now() - lastRequest));
        if (interval) await sleep(interval, undefined, {signal});
        if (signal?.aborted || kstDay(now()) !== day) return noPoint('REQUEST_BLOCKED');
        const reservation = await quota.reserve({provider:'geoapify', day, dailyLimit:limit, credits:1});
        if (reservation !== true) return noPoint('QUOTA_UNAVAILABLE');
        const url = new URL('https://api.geoapify.com/v1/geocode/search');
        url.search = new URLSearchParams({text:prepared.query, format:'json', lang:'ko',
          filter:'countrycode:kr', limit:'5', apiKey:key});
        lastRequest = now();
        const timeout = AbortSignal.timeout(5000);
        const response = await fetchImpl(url, {redirect:'error', signal:signal ? AbortSignal.any([signal,timeout]) : timeout});
        if ([401,403,429].includes(response.status)) blockedDay = day;
        if (!response.ok) {
          await response.body?.cancel();
          return noPoint(blockedDay === day ? 'REQUEST_BLOCKED' : 'PROVIDER_UNAVAILABLE');
        }
        const chunks = [];
        let size = 0;
        for await (const chunk of response.body ?? []) {
          size += chunk.length;
          if (size > 64 * 1024) return noPoint('INVALID_RESPONSE');
          chunks.push(chunk);
        }
        const {results} = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (!Array.isArray(results) || results.length > 5) return noPoint('INVALID_RESPONSE');
        return coordinateCandidates(results, prepared.query, postal);
      } catch {
        return noPoint('PROVIDER_UNAVAILABLE');
      }
    });
    queue = task.catch(() => {});
    return task;
  };
}
