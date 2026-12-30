import {hasReviewRoom} from './opsmapReviewCapacity.js';
import {recordProviderRecovery,decisionHold,ministryConflict} from './opsmapCoordinateFollowup.js';
import {setTimeout as sleep} from 'node:timers/promises';
import {OFFICIAL_ADDRESS_COORDINATE_API,officialAddressKey} from './opsmapOfficialAddressLookup.js';
import {coordinateAddressHash} from './opsmap-abc/opsmapAutoCoordinates.js';
import {jusoComparisonKey,recoverySearchPlan,officialSearchOptions} from './opsmapRecoverySearch.js';
import {prepareRecoveryCoordinateAddress} from './coordinateLookupOutcome.js';
import {GEOAPIFY_BUILDING_DATASET,GEOAPIFY_BUILDING_EVIDENCE,reviseFixedCoordinateLedger} from './fixedStoreCoordinates.js';
import {syncDigest} from './opsmapSyncGeneration.js';

const sourceNames = new Set(['openstreetmap', 'openaddresses']);
const addressTypes = new Set(['ROAD', 'LOT']);
const buildingMatches = new Set(['full_match', 'match_by_building']);
const kstDay = time => new Date(time + 9 * 3_600_000).toISOString().slice(0, 10);
const normalizePostcode = value => String(value ?? '').replace(/^(\d{3})-(\d{2})$/, '$1$2');
const noPoint = status => ({status, candidate: null});

const provinceAliases = new Map(Object.entries({
  서울:'서울특별시', 경기:'경기도', 인천:'인천광역시', 부산:'부산광역시', 대구:'대구광역시',
  대전:'대전광역시', 울산:'울산광역시', 광주:'광주광역시', 세종:'세종특별자치시',
  강원:'강원특별자치도', 강원도:'강원특별자치도', 충남:'충청남도', 충북:'충청북도',
  전남:'전라남도', 전북:'전북특별자치도', 전라북도:'전북특별자치도', 경남:'경상남도', 경북:'경상북도'
}));
const tokenize = value => typeof value === 'string'
  ? value.normalize('NFKC').match(/[가-힣A-Za-z0-9·.-]+/gu) ?? [] : [];
const adminToken = part => provinceAliases.get(part) ?? part;
const roadHouse = /(?:^|\s)([가-힣0-9·.]+(?:대로|로|길))\s+((?:지하\s*)?\d+(?:-\d+)?)$/u;
const numberFirst = /^((?:지하\s*)?\d+(?:-\d+)?)\s+([가-힣0-9·.]+(?:대로|로|길))$/u;
const normalizedHouse = value => String(value).trim().replace(/^지하\s*(?=\d)/,'지하 ');

function normalizeRoadAddress(query) {
  const address = query.trim().replace(/(대로|로)\s+(\d+(?:번)?길)/gu,'$1$2');
  const found = roadHouse.exec(address);
  if (!found) return null;
  const admin = tokenize(address.slice(0,found.index)).filter(part=>/(?:도|시|군|구|읍|면)$/u.test(part) ||
    provinceAliases.has(part)).map(adminToken);
  return admin.length ? {street:found[1], house:normalizedHouse(found[2]), admin} : null;
}

function sameReturnedAddress(result, query) {
  const expected = normalizeRoadAddress(query);
  if (!expected || typeof result.formatted !== 'string') return false;
  const first = result.formatted.split(',')[0].trim();
  const reversed = numberFirst.exec(first);
  const forward = normalizeRoadAddress(first);
  // 구조화 주소와 표시 주소가 서로 모순되면 보조 공급자만으로 확정하지 않는다.
  const ordered = roadHouse.exec(first);
  if(ordered&&(ordered[1]!==expected.street||normalizedHouse(ordered[2])!==expected.house))return false;
  if(reversed&&(reversed[2]!==expected.street||normalizedHouse(reversed[1])!==expected.house))return false;
  if(expected.house.startsWith('지하 ')&&(!ordered&&!reversed||!result.housenumber))return false;
  const street = result.street || reversed?.[2] || forward?.street;
  const house = normalizedHouse(result.housenumber || reversed?.[1] || forward?.house || '');
  const returnedAdmin = new Set([result.formatted,result.state,result.county,result.city,result.district]
    .flatMap(tokenize).map(adminToken));
  if(returnedAdmin.has('전남광주통합특별시')||returnedAdmin.has('전남광주')){
    if(expected.admin.some(part=>/^(동|서|남|북|광산)구$/.test(part)))returnedAdmin.add('광주광역시');
    if(expected.admin.some(part=>/^(?!광주광역시).+[시군]$/.test(part)))returnedAdmin.add('전라남도');
  }
  for(const token of returnedAdmin){
    if(['전남광주통합특별시','전남광주'].includes(token))continue;
    const level=token.match(/(특별자치도|특별자치시|특별시|광역시|도|시|군|구|읍|면)$/)?.[1];
    if(!level||!/^[가-힣]+$/.test(token))continue;
    const expectedHere=expected.admin.filter(name=>name.endsWith(level));
    if(expectedHere.length&&!expectedHere.includes(token))return false;
  }
  return street === expected.street && house === expected.house &&
    expected.admin.every(part => returnedAdmin.has(part));
}

export function selectGeoapifyBuilding(results, query, expectedPostcode, {protectedPoint} = {}) {
  if (!Array.isArray(results) || results.length > 64 || !/^\d{5}$/.test(expectedPostcode))
    return noPoint('INVALID_RESPONSE');
  const matches = new Map();
  const rejected = new Set();
  for (const result of results) {
    const {lat, lon, datasource, rank} = result ?? {};
    // 주소와 응답 본문을 남기지 않고 후보별로 처음 탈락한 검증 단계만 구분한다.
    if (result?.country_code !== 'kr' || result.result_type !== 'building') {
      rejected.add('NOT_KOREAN_BUILDING'); continue;
    }
    if (!buildingMatches.has(rank?.match_type) || !(rank.confidence >= 0.95) ||
        rank.confidence_building_level != null && !(rank.confidence_building_level >= 0.9)) {
      rejected.add('LOW_BUILDING_CONFIDENCE'); continue;
    }
    if (normalizePostcode(result.postcode) !== expectedPostcode) {
      rejected.add('POSTCODE_MISMATCH'); continue;
    }
    if (!sourceNames.has(datasource?.sourcename) || !datasource.attribution || !datasource.license) {
      rejected.add('SOURCE_UNVERIFIED'); continue;
    }
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < 33 || lat > 39.5 || lon < 124 || lon > 132) {
      rejected.add('POINT_INVALID'); continue;
    }
    if (!sameReturnedAddress(result, query)) {
      rejected.add('ROAD_OR_DISTRICT_MISMATCH'); continue;
    }
    matches.set(lat + ':' + lon, {lat, lng:lon, attribution:datasource.attribution,
      license:datasource.license, source:datasource.sourcename, sourceUrl:datasource.url || null});
  }
  if (!matches.size) return {...noPoint('BUILDING_UNVERIFIED'),reason:rejected.size>1?'MIXED_REJECTIONS':
    rejected.values().next().value??'NO_RESULT'};
  if (matches.size > 1) return noPoint('MULTIPLE_BUILDINGS');
  const candidate = matches.values().next().value;
  if (protectedPoint && (protectedPoint.lat !== candidate.lat || protectedPoint.lng !== candidate.lng))
    return noPoint('EXISTING_POINT_CONFLICT');
  return {status:'REVIEW_ONLY', candidate:{...candidate, providerAttribution:'Geoapify',
    providerUrl:'https://www.geoapify.com/',addressKey:officialAddressKey(query),postcode:expectedPostcode}};
}

// Coordinate lookups require a durable reservation. Publishing is gated separately.
export function createGeoapifyCoordinateReview({env = process.env, quota, fetchImpl = fetch, now = Date.now} = {}) {
  const key = env.OPSMAP_GEOAPIFY_API_KEY?.trim();
  const limit = Number(env.OPSMAP_GEOAPIFY_DAILY_LIMIT);
  if (env.OPSMAP_GEOAPIFY_RECOVERY_ENABLED !== '1' || env.OPSMAP_GEOAPIFY_FREE_PLAN_CONFIRMED !== '1' ||
      !key || !Number.isInteger(limit) || limit < 1 || limit > 3000 ||
      quota?.durable !== true || typeof quota.reserve !== 'function') return null;

  const shared=new Map();
  let queue = Promise.resolve(), lastRequest = -Infinity, blockedDay;
  return function review({address, postcode, addressLink, verifiedLotAddress, officialSearch, newOrChanged, reviewedBacklog, alreadyVerified, officialPoint} = {}, {signal} = {}) {
    if (newOrChanged !== true && reviewedBacklog!==true || alreadyVerified || officialPoint) return Promise.resolve(noPoint('NOT_ELIGIBLE'));
    const prepared = prepareRecoveryCoordinateAddress(address);
    const postal = normalizePostcode(postcode);
    if (!addressTypes.has(prepared.addressKind) || !officialAddressKey(prepared.query) ||
        !/^\d{5}$/.test(postal)) return Promise.resolve(noPoint('ADDRESS_UNVERIFIED'));
    // 지번만으로는 sameReturnedAddress의 도로명·건물번호 대조가 불가능하다.
    const {geoRoad,conflict,link}=recoverySearchPlan(prepared,postal,verifiedLotAddress,addressLink);
    if(conflict)return Promise.resolve({...noPoint('BUILDING_UNVERIFIED'),reason:'ROAD_OR_DISTRICT_MISMATCH'});
    if(!geoRoad||!normalizeRoadAddress(geoRoad))
      return Promise.resolve(noPoint('ROAD_EVIDENCE_REQUIRED'));
    const text=link?geoRoad:prepared.query;
    const queryHash=coordinateAddressHash(text);
    if(officialSearch&&(!link||queryHash!==officialSearch.hash||!officialSearchOptions(prepared,postal,link,verifiedLotAddress)
      .some(q=>q.hash===queryHash&&q.stage===officialSearch.stage&&q.buildingId===officialSearch.buildingId)))
      return Promise.resolve(noPoint('NOT_ELIGIBLE'));
    // 한 작업 안의 같은 도로명·우편번호·공인 건물만 공유한다. 취소 신호는 공유하지 않는다.
    const binding=signal?null:[queryHash,postal,link?.buildingId||'',kstDay(now())].join('|');
    if(binding&&shared.has(binding))return shared.get(binding);
    const task = queue.then(async () => {
      const day = kstDay(now());
      if (signal?.aborted || blockedDay === day) return noPoint('REQUEST_BLOCKED');
      try {
        const interval = Math.max(0, 210 - (now() - lastRequest));
        if (interval) await sleep(interval, undefined, {signal});
        if (signal?.aborted || kstDay(now()) !== day) return noPoint('REQUEST_BLOCKED');
        let denial;
        const reservation = await quota.reserve({provider:'geoapify', day, dailyLimit:limit, credits:1, addressHash:prepared.queryHash,
          ...(queryHash!==prepared.queryHash&&{queryHash})},
          (reason,retryNotBefore)=>{denial={reason,retryNotBefore};});
        if (reservation !== true) return {...noPoint('QUOTA_UNAVAILABLE'),...denial};
        if (signal?.aborted || quota.canStart?.() === false) return noPoint('REQUEST_BLOCKED');
        const url = new URL('https://api.geoapify.com/v1/geocode/search');
        url.search = new URLSearchParams({text, format:'json', lang:'ko',
          filter:'countrycode:kr', limit:'5', apiKey:key});
        lastRequest = now();
        const timeout = AbortSignal.timeout(5000);
        const response = await fetchImpl(url, {redirect:'error', signal:signal ? AbortSignal.any([signal,timeout]) : timeout});
        if ([401,403,429].includes(response.status)) blockedDay = day;
        if(response.status===429){
          const utcDay=new Date(now()).toISOString().slice(0,10);
          await quota.blockUntil?.(Date.parse(utcDay+'T00:00:00Z')+24*3_600_000);
        }
        if (!response.ok) {
          await response.body?.cancel();
          return {...noPoint(blockedDay === day ? 'REQUEST_BLOCKED' : 'PROVIDER_UNAVAILABLE'),
            ...(response.status===429&&{reason:'HTTP_429'})};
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
        return selectGeoapifyBuilding(results, text, postal);
      } catch {
        return noPoint('PROVIDER_UNAVAILABLE');
      }
    });
    if(binding){
      if(shared.size>=250)shared.delete(shared.keys().next().value);
      shared.set(binding,task);
      const discard=()=>{if(shared.get(binding)===task)shared.delete(binding);};
      task.then(r=>{if(r.candidate?.source!=='openstreetmap')discard();},discard);
    }
    queue = task.catch(() => {});
    return task;
  };
}

// The collector's existing coordinate checkpoint owns the account reservation.
// Persist the charge and address hash before sending any provider request.
export const geoapifyAddressRetryMs = 72 * 3_600_000;

async function coordinateMutation(store,compute){
  if(store.mutate)return store.mutate(compute);
  const state=await store.read();
  const {next,result}=compute(state);
  if(next)await store.commit({version:state.version,...next});
  return result;
}
export function createGeoapifyCheckpointQuota(store, {now = Date.now, source = 'geoapify', execution} = {}) {
  if (!store?.read || !store?.commit || !['juso','geoapify'].includes(source)) return null;
  if(execution&&(source!=='geoapify'||!/^[-a-f0-9]{36}$/.test(execution.id)||!Number.isSafeInteger(execution.until)))return null;
  const canStart=()=>!execution||now()+5000<execution.until;
  return {durable:true,canStart,async blockUntil(until){
    if(!Number.isSafeInteger(until)||until<=now())return;
    try{
      await coordinateMutation(store,state=>{
        if(!state?.checkpoint||!state.version)return {};
        const old=state.checkpoint[source]??{charges:[],lastAttempts:{}};
        if(old.blockedUntil>=until)return {};
        return {next:{ledger:state.ledger,checkpoint:{...state.checkpoint,[source]:{...old,blockedUntil:until}}}};
      });
    }catch{
      // This worker remains blocked even if the shared stop could not be saved.
    }
  },async reserve({provider, day = kstDay(now()), dailyLimit, credits, addressHash,queryHash=addressHash},onDenied) {
    const at = now();
    const reject=(reason,retryNotBefore)=>{
      onDenied?.(reason,retryNotBefore);
      return false;
    };
    if (!canStart() || provider !== source || day !== kstDay(at) || !(source==='juso'?[1,2].includes(credits):credits===1) ||
        !Number.isInteger(dailyLimit) || dailyLimit < 1 || source==='geoapify'&&dailyLimit>3000 ||
        ![addressHash,queryHash].every(hash=>/^[a-f0-9]{64}$/.test(hash??''))) return reject('RESERVATION_INVALID');
    try{return await coordinateMutation(store,state=>{
      const denied=(reason,until)=>({result:reject(reason,until)});
      if (!state?.checkpoint || !state.version || !state.ledger) return denied('RESERVATION_INVALID');
      const old = state.checkpoint[source];
      if(old?.blockedUntil>at)return denied('PROVIDER_BACKOFF',old.blockedUntil);
      const lease = old?.execution;
      if(lease&&(!lease.id||!Number.isSafeInteger(lease.until)||lease.until>at&&lease.id!==execution?.id))
        return denied('EXECUTION_BUSY');
      if(execution&&!canStart())return denied('EXECUTION_BUSY');
      if (old && (!Array.isArray(old.charges) || !Object.values(old.lastAttempts ?? {}).every(Number.isFinite) ||
          !old.charges.every(Number.isFinite))) return denied('RESERVATION_INVALID');
      const lastAttempts = Object.fromEntries(Object.entries(old?.lastAttempts ?? {}).filter(([,stamp])=>at-stamp < geoapifyAddressRetryMs));
      if(Object.values(lastAttempts).some(stamp=>stamp > at))return denied('RESERVATION_INVALID');
      const held=Math.max(lastAttempts[addressHash]??-Infinity,lastAttempts[queryHash]??-Infinity);
      if(Number.isFinite(held))return denied('SAME_ADDRESS_COOLDOWN',held+geoapifyAddressRetryMs);
      if(Object.keys(lastAttempts).length+(queryHash===addressHash?1:2)>9000)return denied('RESERVED_ADDRESS_LIMIT');
      const charges = (old?.charges ?? []).filter(stamp=>at-stamp < 24 * 3_600_000);
      if(charges.some(stamp=>stamp>at))return denied('RESERVATION_INVALID');
      if(charges.length+credits>dailyLimit){
        const released=charges.sort((a,b)=>a-b)[charges.length+credits-dailyLimit-1];
        return denied('INTERNAL_DAILY_LIMIT',released===undefined?undefined:released+24*3_600_000);
      }
      lastAttempts[addressHash] = lastAttempts[queryHash] = at;
      return {result:true,next:{ledger:state.ledger,
        checkpoint:{...state.checkpoint,[source]:{...old,charges:[...charges,...Array(credits).fill(at)],lastAttempts,...(execution&&{execution})}}}};
    });} catch(error) {
      // The request is skipped if a concurrent job won the checkpoint or
      // the write outcome cannot be confirmed.
      return reject(error?.code==='FIXED_STORE_CONFLICT'?'RESERVATION_CONFLICT':'RESERVATION_FAILED');
    }
  }};
}
export async function storeCoordinateReviewDecision(store, customer, result, {publishJuso = false, publishGeoapify = false, rebindCurrentAddress = false, jusoAttempts, jusoAttemptsReserved = false, now = Date.now} = {}) {
  if (!result || !Array.isArray(result.checked)) return result;
  return coordinateMutation(store,state=>{
    if (state?.checkpoint?.bindings?.[customer.customerCode] !== customer.addressHash)
      return {result:noPoint('ADDRESS_CHANGED_BEFORE_REVIEW_SAVE')};
    const boundJob=customer.binding,cp=state.checkpoint;
    if(boundJob&&(cp.jobs?.[customer.customerCode]?.key!==boundJob.key||
       cp.jobs?.[customer.customerCode]?.status!=='PENDING_OFFICIAL_COVERAGE'||
       cp.registryVersion!==boundJob.registryVersion||cp.dispatchVersion!==boundJob.dispatchVersion||
       cp.evidenceVersion!==boundJob.evidenceVersion||(cp.archive?.operating?.version??null)!==boundJob.operatingVersion))
      return {result:noPoint('SCOPE_CHANGED_BEFORE_REVIEW_SAVE')};
    const review = state.checkpoint.providerReviews ?? {};
    const candidates = {...review.candidates};
    if (!hasReviewRoom(candidates,customer.customerCode))
      return {result:noPoint('REVIEW_LIMIT')};
    const candidate=result.candidate;
    let ledger=state.ledger;
    let status=candidate?'REVIEW_SAVED':'FAILURE_RECORDED';
    const addressKey=officialAddressKey(customer.basicAddress);
    const {link}=customer.addressLink&&addressKey?recoverySearchPlan(prepareRecoveryCoordinateAddress(customer.basicAddress),
      normalizePostcode(customer.postcode),null,customer.addressLink):{};
    const verifiedJuso=publishJuso && candidate?.source==='juso' && candidate.sourceUrl===OFFICIAL_ADDRESS_COORDINATE_API &&
      candidate.measurementKind==='BUILDING_ENTRANCE' && /^\d{25}$/.test(candidate.buildingId||'') &&
      (link?candidate.buildingId===link.buildingId&&jusoComparisonKey(candidate.canonicalRoad)===jusoComparisonKey(link.road)&&
        jusoComparisonKey(candidate.canonicalLot)===jusoComparisonKey(link.lot):
        [candidate.canonicalRoad,candidate.canonicalLot].some(address=>jusoComparisonKey(address)===jusoComparisonKey(customer.basicAddress)));
    const verifiedGeoapify=publishGeoapify && !result.checked.some(ministryConflict) && candidate?.source==='openstreetmap' &&
      candidate.providerUrl==='https://www.geoapify.com/' && candidate.providerAttribution==='Geoapify' &&
      /^(?:ODbL|Open Database License)$/i.test(candidate.license??'') && /OpenStreetMap/i.test(candidate.attribution??'') &&
      candidate.addressKey===(link?officialAddressKey(link.road):addressKey) && /^\d{5}$/.test(normalizePostcode(customer.postcode)) &&
      candidate.postcode===normalizePostcode(customer.postcode) &&
      result.checked.some(entry=>entry.provider==='geoapify'&&entry.status==='REVIEW_ONLY');
    const history=ledger.records?.[customer.customerCode];
    const previous=history?.at(-1)?.point;
    const canRebind=rebindCurrentAddress&&previous&&previous.coordinateSource!=='MANUAL_PIN'&&previous.addressHash!==customer.addressHash;
    if (addressKey && customer.lifecycle==='ACTIVE' && (!history || canRebind) &&
        (verifiedJuso || verifiedGeoapify)) {
      const observedAt=new Date(now()).toISOString();
      const proof=syncDigest({addressHash:customer.addressHash,candidate});
      const point={
        customerCode:customer.customerCode,addressHash:customer.addressHash,lat:candidate.lat,lng:candidate.lng,
        coordinateSource:'BUILDING_VERIFIED',coordinateAccuracy:'BUILDING',
        evidenceSource:verifiedGeoapify?GEOAPIFY_BUILDING_EVIDENCE:'OFFICIAL_ADDRESS_DATA',
        evidenceSha256:proof,observedAt,verifiedAt:observedAt,measurementKind:'BUILDING_LOCATION',
        sourceDataset:verifiedGeoapify?GEOAPIFY_BUILDING_DATASET:OFFICIAL_ADDRESS_COORDINATE_API,sourceDatasetSha256:proof
      };
      ledger=reviseFixedCoordinateLedger(ledger,{expectedRevision:ledger.revision,updatedAt:observedAt,
        ...(canRebind?{replacements:[{point,expectedAddressHash:previous.addressHash,currentAddressHash:customer.addressHash}]}:{rows:[point]})});
      status='AWAITING_STAFF_MAP_VERIFICATION';
    }
    const at=now();
    const hold=result.checked.find(x=>x.provider==='juso'&&x.status==='QUOTA_UNAVAILABLE');
    // A blocked search must not schedule a fresh customer read on every worker wakeup.
    // Keep this separate from real provider attempts and never extend a known address hold.
    let retryNotBefore;
    if(hold&&!candidate&&!jusoAttempts?.length&&!result.checked.some(x=>x.provider==='geoapify'&&
        !['QUOTA_UNAVAILABLE','NOT_CONFIGURED','NOT_ELIGIBLE','REQUEST_BLOCKED'].includes(x.status))){
      const limits=result.checked.filter(x=>['juso','geoapify'].includes(x.provider)&&x.status==='QUOTA_UNAVAILABLE')
        .map(x=>x.retryNotBefore).filter(t=>Number.isSafeInteger(t)&&t>at&&t<=at+geoapifyAddressRetryMs);
      retryNotBefore=limits.length?Math.min(...limits):at+24*3_600_000;
    }
    const prior=candidates[customer.customerCode];
    const bound=prior?.addressHash===customer.addressHash;
    const official=customer.officialRecheck===true&&bound;
    // Preserve active page reservations even if the next review fails in the customer reader.
    // The shared quota ledger, not this bounded diagnostic list, authorizes actual requests.
    const savedAttempts=[...(bound?prior.jusoAttempts??[]:[]),...(jusoAttempts??[])]
      .filter(a=>Number.isSafeInteger(a.at)&&at-a.at<geoapifyAddressRetryMs).slice(-12);
    const blocked=result.checked.find(x=>x.provider==='juso'&&x.status==='QUOTA_BLOCKED');
    if(blocked&&Number.isSafeInteger(blocked.retryNotBefore)&&blocked.retryNotBefore>at)
      retryNotBefore=Math.max(blocked.retryNotBefore,jusoAttempts?.length?at+geoapifyAddressRetryMs:at);
    const jobKey=state.checkpoint.jobs?.[customer.customerCode]?.reviewKey;
    const observed=!candidate&&jobKey&&jusoAttempts?.length&&decisionHold(result.checked);
    const failureHash=observed&&syncDigest([jobKey,customer.postcode,observed,jusoAttempts.map(a=>a.addressHash)]);
    const repeated=failureHash&&bound&&failureHash===prior.failureHash;
    if(official)retryNotBefore=Math.max(prior.retryNotBefore||0,retryNotBefore||0,at+geoapifyAddressRetryMs);
    const retain=prior?.addressHash===customer.addressHash&&prior.status==='REVIEW_SAVED'&&
      prior.candidate?.source==='openaddresses'&&status!=='AWAITING_STAFF_MAP_VERIFICATION';
    // A held candidate is checked against the ministry alone. Keep both attempt
    // outcomes so restarting the worker cannot grant a third attempt.
    const recheck=retain&&Array.isArray(prior.recheck)?[...prior.recheck,...result.checked].slice(-2):result.checked;
    candidates[customer.customerCode]=retain?{...prior,candidateRecheckedAt:at,recheck,
      ...(official&&{retryNotBefore}),...(savedAttempts?.length&&{jusoAttempts:savedAttempts})}:{addressHash:customer.addressHash,checked:result.checked,
      ...(retryNotBefore&&{retryNotBefore}),
      ...(failureHash&&{failureHash}),...(repeated&&{awaitingEvidence:jobKey}),
      ...(candidate&&{candidate}),...(savedAttempts?.length&&{jusoAttempts:savedAttempts}),status,attemptedAt:at,lastDeliveryDate:customer.lastDeliveryDate??null};
    // Count committed review rounds separately from provider charges or pages.
    // For a legacy entry the retained round is only a known minimum, never
    // claim its pruned history was reconstructed. Rebinding starts a new series.
    const current=candidates[customer.customerCode];
    const previousCount=bound&&Number.isSafeInteger(prior.reviewCount)&&prior.reviewCount>0?prior.reviewCount:0;
    const legacy=bound&&!previousCount&&Number.isSafeInteger(prior.attemptedAt);
    current.reviewCount=Math.min(Number.MAX_SAFE_INTEGER,1+previousCount+(legacy?1:0));
    if(legacy||bound&&prior.reviewCountIsMinimum===true)current.reviewCountIsMinimum=true;
    current.lastCheckedAt=at;
    const checkpoint={...state.checkpoint,providerReviews:{...review,candidates}};
    if(status==='AWAITING_STAFF_MAP_VERIFICATION')recordProviderRecovery(checkpoint,customer.customerCode,at);
    if(jusoAttempts?.length&&!jusoAttemptsReserved){
      const previous=checkpoint.juso;
      const limitAt=now();
      const lastAttempts=Object.fromEntries(Object.entries(previous?.lastAttempts??{}).filter(([,stamp])=>limitAt-stamp<geoapifyAddressRetryMs));
      const charges=(previous?.charges??[]).filter(stamp=>limitAt-stamp<24*3_600_000);
      for(const {addressHash,credits,at} of jusoAttempts){
        if(lastAttempts[addressHash]===at)continue;
        lastAttempts[addressHash]=at;
        charges.push(...Array(credits).fill(at));
      }
      checkpoint.juso={...previous,lastAttempts,charges};
    }
    return {result:{status},next:{ledger,checkpoint}};
  });
}
