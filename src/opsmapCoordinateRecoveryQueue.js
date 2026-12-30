import {requiresUndergroundProof,protectedUndergroundPoint} from './opsmapUndergroundNames.js';
import {compactReviews,hasReviewRoom,reviewWriteBudget} from './opsmapReviewCapacity.js';
import {coordinateAddressHash} from './opsmap-abc/opsmapAutoCoordinates.js';
import {geoapifyAddressRetryMs} from './opsmapGeoapifyCoordinateReview.js';
import {prepareFreshonLogisticsAddress} from './freshonLogisticsAddress.js';
import {prepareRecoveryCoordinateAddress} from './coordinateLookupOutcome.js';
import {newOfficialSearch} from './opsmapRecoverySearch.js';
import {completeFixedCoordinatesFromCatalog} from './fixedCoordinateCompletion.js';
import {createFixedCoordinateResolver, hasFixedCoordinatePoint, isRepresentativePoint} from './fixedStoreCoordinates.js';
import {syncDigest, syncHash} from './opsmapSyncGeneration.js';
import {recoverySummary,recordProviderRecovery} from './opsmapCoordinateFollowup.js';

export const definitiveJusoReview=status=>['NO_RESULT','NON_UNIQUE_RESULT','BUILDING_UNVERIFIED','COORDINATE_IDENTITY_UNVERIFIED'].includes(status);
const maxAttempts = 3;
const retryMs = 24 * 60 * 60_000;
const transientCustomerReview = review => review?.status === 'FAILURE_RECORDED' &&
  !review.candidate && !review.jusoAttempts?.length && review.checked?.length === 1 &&
  review.checked[0]?.provider === 'freshon' &&
  ['SOURCE_TIMEOUT','SOURCE_NETWORK','SOURCE_5XX'].includes(review.checked[0].status);
const dayPattern = /^\d{4}-\d{2}-\d{2}$/;
const transientErrors = new Set(['EAGAIN', 'EBUSY', 'EIO', 'ETIMEDOUT', 'ECONNRESET']);
const addressOf = row => row?.basicAddress || row?.customerAddress || row?.address || '';
const kstDay = at => new Date(at + 9 * 60 * 60_000).toISOString().slice(0, 10);

// An old record with one interrupted review can use the same single follow-up.
// Missing evidence about the earlier attempt never grants another request.
function candidateReviewDue(previous,at) {
  if(previous.candidateRecheckedAt==null)return true;
  if(!Number.isSafeInteger(previous.candidateRecheckedAt)||previous.candidateRecheckedAt<=0||
      !Array.isArray(previous.recheck)||previous.recheck.length!==1)return false;
  const [entry]=previous.recheck;
  const customer=entry?.provider==='freshon'&&['SOURCE_TIMEOUT','SOURCE_NETWORK','SOURCE_5XX'].includes(entry.status);
  const ministry=entry?.provider==='juso'&&['QUOTA_UNAVAILABLE','QUOTA_BLOCKED','PROVIDER_TIMEOUT','PROVIDER_UNAVAILABLE'].includes(entry.status);
  if(!customer&&!ministry)return false;
  if(Number.isSafeInteger(entry.retryNotBefore)&&entry.retryNotBefore>at)return false;
  return at-previous.candidateRecheckedAt>=(customer?retryMs:geoapifyAddressRetryMs);
}

export function recoveryCustomerCode(value) {
  const code = typeof value === 'string' ? value.normalize('NFKC').trim().toUpperCase() : '';
  return /^[A-Z]\d{1,20}$/.test(code) ? code : null;
}

// Sources are already verified by the scheduled registry and dispatch readers.
// Missing/day-mismatched delivery proof never falls back to the current address.
export function planCoordinateRecovery({stores, deliveries, priorBindings = {}, allowCurrentAddressRecovery = false}) {
  if (!Array.isArray(stores) || stores.length > 30_000 ||
      !Array.isArray(deliveries) || deliveries.length > 30_000) throw Error('COORDINATE_QUEUE_SCOPE');
  const byCode = new Map(), bindings = {}, targets = new Map(), counts = {}, locationGaps = new Map();
  let unkeyed = 0;
  const add = (code, reason, dates = [], row = null, addressHash = null) => {
    targets.set(code, {code, reason, dates, row, addressHash});
  };
  let eligibleStores = 0, locatedStores = 0;
  for (const row of stores) {
    const code = recoveryCustomerCode(row.customerCode || row.code);
    if (!code || row.registered === false || row.lifecycle && row.lifecycle !== 'ACTIVE') continue;
    if (byCode.has(code)) {
      byCode.set(code, null);
      continue;
    }
    byCode.set(code, row);
  }
  for (const [code, row] of byCode) {
    eligibleStores++;
    if (!row) {
      add(code, 'AMBIGUOUS_CUSTOMER_CODE');
      continue;
    }
    const hash = coordinateAddressHash(addressOf(row));
    if (hash) bindings[code] = hash;
    if (row.historicalAddressMismatch === true && (!allowCurrentAddressRecovery||row.manualProtected||row.currentAddressHash!==hash)) {
      add(code, 'HISTORICAL_BASELINE_ADDRESS_MISMATCH', [], null, hash || null);
      continue;
    }
    if (row.coordinateSource === 'MANUAL_PIN' || row.manualProtected === true || code === 'S191541') {
      if (hasFixedCoordinatePoint(row) && !row.addressChanged && !row.reviewAddressChanged) locatedStores++;
      else locationGaps.set(code,'MANUAL_PROTECTED');
      continue;
    }
    const changed = row.historicalAddressMismatch === true || row.addressChanged === true || row.reviewAddressChanged === true ||
      row.coordinateStatus === 'CONFLICT' || row.resolutionStatus === 'ADDRESS_CHANGED_REVIEW_REQUIRED' ||
      priorBindings[code] && priorBindings[code] !== hash;
    if (hasFixedCoordinatePoint(row) && (!changed || row.recoveryBound === true)) {
      locatedStores++;
      continue;
    }
    if (!hash || row.currentAddressHash && row.currentAddressHash !== hash) {
      add(code, 'REGISTRY_ADDRESS_UNVERIFIED');
      continue;
    }
    // Drop stale coordinates from the candidate only; retained ledger history is untouched.
    const candidate = {...row, customerCode:code, ...(changed && {
      addressChanged:true, lat:null, lng:null, latitude:null, longitude:null
    })};
    if (changed) {
      delete candidate.originalAddressHash;
      delete candidate.coordinateAddressHash;
      delete candidate.addressHash;
    }
    add(code, changed ? 'ADDRESS_CHANGED' : 'MISSING_REGISTRY_POINT', [], candidate, hash);
  }
  // WMS proof gaps need their own review, even for stores already located on the registry map.
  for(const [code,target] of targets)locationGaps.set(code,target.reason);
  const unlocated = new Map();
  for (const stop of deliveries) {
    if (!dayPattern.test(stop.date || '') || stop.finalized !== true || stop.coordinateVerified === true) continue;
    const code = recoveryCustomerCode(stop.customerCode);
    if (!code) {
      unkeyed++;
      continue;
    }
    if (!unlocated.has(code)) unlocated.set(code, []);
    unlocated.get(code).push(stop);
  }
  for (const [code, stops] of unlocated) {
    const dates = [...new Set(stops.map(s => s.date))].sort();
    const current = targets.get(code), row = byCode.get(code);
    const verifiedHashes = new Set(stops.map(s => s.deliveryAddressHash).filter(syncHash));
    let reason;
    if (!byCode.has(code)) reason = 'REGISTRY_CUSTOMER_NOT_FOUND';
    else if (!row) reason = 'AMBIGUOUS_CUSTOMER_CODE';
    else if (stops.some(s => s.center && s.center !== (row.centerGroup || row.center))) reason = 'REGISTRY_CENTER_MISMATCH';
    else if (verifiedHashes.size > 1 || [...verifiedHashes].some(hash => hash !== bindings[code])) reason = 'REGISTRY_ADDRESS_MISMATCH';
    else if (stops.some(s => !syncHash(s.deliveryAddressHash))) reason = 'DELIVERY_ADDRESS_UNVERIFIED';
    if (current?.reason==='HISTORICAL_BASELINE_ADDRESS_MISMATCH') {
      targets.set(code,{...current,dates,...(reason&&{deliveryReview:reason})});
      continue;
    }
    if (reason) {
      // The registry job and the dated WMS case can have different eligibility.
      if (current?.row) targets.set(code, {...current, dates, deliveryReview:reason});
      else add(code, reason, dates, null, bindings[code] || null);
      continue;
    }
    if (current?.row) targets.set(code, {...current, dates});
    else add(code, 'REVIEW_EXISTING_BINDING', dates, null, bindings[code] || null);
  }
  for (const target of targets.values()) counts[target.reason] = (counts[target.reason] ?? 0) + 1;
  return {bindings, targets, counts, eligibleStores, locatedStores, unkeyed,locationGaps};
}

// Isolated runner. The store must compare-and-swap the ledger and checkpoint
// together. The production adapter must use the collector's guarded queue and
// authenticated private generation publisher before enabling this runner.
export async function runCoordinateRecoveryBatch({store, readInputs, catalog, now = Date.now, batchSize = 50,
  bootstrapBatchSize = batchSize, onPendingAddress, reviewBacklog = false, providerBatchSize = 5, providerConcurrency = 1, expandedRecovery = reviewBacklog, afterProviderGroup, shopReview}) {
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 100 ||
      !Number.isInteger(bootstrapBatchSize) || bootstrapBatchSize < batchSize || bootstrapBatchSize > 750 ||
      bootstrapBatchSize > batchSize && typeof catalog?.canResolve!=='function' ||
      !Number.isInteger(providerBatchSize)||providerBatchSize<1||providerBatchSize>250||
      !Number.isInteger(providerConcurrency)||providerConcurrency<1||providerConcurrency>4||
      !store?.read || !store?.commit || typeof readInputs !== 'function') throw Error('COORDINATE_QUEUE_CONFIG');
  const snapshot = await store.read();
  const input = await readInputs(snapshot.checkpoint,snapshot.ledger);
  if (!Array.isArray(input?.stores) || input.stores.length > 30_000 ||
      !syncHash(input.registryVersion) || !syncHash(input.dispatchVersion) ||
      !syncHash(input.evidenceVersion) || input.complete !== true) throw Error('COORDINATE_QUEUE_INCOMPLETE');
  const at = now(), date = kstDay(at), old = snapshot.checkpoint ?? {};
  const limit = snapshot.checkpoint ? batchSize : bootstrapBatchSize;
  const resolver = createFixedCoordinateResolver(snapshot.ledger, {manualRows:input.manualRows});
  const stores = input.stores.map(row => {
    const code = recoveryCustomerCode(row.customerCode || row.code);
    const hash = coordinateAddressHash(addressOf(row));
    const point = resolver.get(code, hash);
    if (!point || row.currentAddressHash && row.currentAddressHash !== hash ||
        point.coordinateSource!=='MANUAL_PIN'&&(row.manualProtected||row.coordinateSource==='MANUAL_PIN'))return row;
    const changed = row.addressChanged || row.reviewAddressChanged || row.coordinateStatus === 'CONFLICT' ||
      row.resolutionStatus === 'ADDRESS_CHANGED_REVIEW_REQUIRED' || old.bindings?.[code] && old.bindings[code] !== hash;
    if (!changed && hasFixedCoordinatePoint(row)) return row;
    if (changed && point.coordinateSource === 'MANUAL_PIN') return row;
    const retired = {...row, customerCode:code, lat:null, lng:null, latitude:null, longitude:null,
      addressChanged:false, reviewAddressChanged:false, coordinateStatus:'MISSING', resolutionStatus:'COORDINATE_CONFIRMED',
      originalAddressHash:hash, coordinateAddressHash:hash, addressHash:hash};
    return {...resolver.join([retired])[0], recoveryBound:true};
  });
  const plan = planCoordinateRecovery({...input, stores, priorBindings:old.bindings,allowCurrentAddressRecovery:expandedRecovery===true});
  const manualCodes = new Set((input.manualRows ?? []).map(row => row.customerCode));
  const jobs = {}, ready = [];
  const uniqueFacility=stores.filter(requiresUndergroundProof).length===1;
  let newlyMissing = 0;
  const lastRecoveryAt = old.lastRecoveryAt ?? null;
  for (const [code, target] of plan.targets) {
    const last=snapshot.ledger.records[code]?.at(-1)?.point;
    if(target.row&&last?.representative?.kind==='ADDRESS'&&last.addressHash!==target.addressHash&&
       syncDigest([last.sourceDatasetSha256,last.representative.identifier])===protectedUndergroundPoint){
      // 주소가 바뀌면서 상가명이 사라진 경우도 새 좌표를 자동 대입하지 않는다.
      target.row=null;
      target.reason='ADDRESS_CHANGED';
    }
    const address=target.row&&addressOf(target.row);
    const catalogRevision=address&&catalog.evidenceRevision?.(address,target.row);
    // Make exhausted jobs eligible only when new official evidence matches this address.
    const evidence=[target.row?'RESOLVE_POINT':target.reason,target.addressHash,input.evidenceVersion];
    if(catalogRevision)evidence.push(catalogRevision);
    const key=syncDigest(evidence);
    const prior = old.jobs?.[code];
    const job = prior?.key === key ? {...prior} : {key, firstSeen:date, attempts:0, nextAt:0, status:target.reason};
    if (!prior) newlyMissing++;
    // 지상용 색인·외부 재조회로 대체하지 않는다. 주소 변경은 다음 주기에도 기존 키에서 보류한다.
    if(requiresUndergroundProof(target.row)){
      const changed=target.reason!=='MISSING_REGISTRY_POINT'||job.status==='ADDRESS_CHANGED'||
        old.archive?.allBindings?.[code]&&old.archive.allBindings[code]!==target.addressHash;
      target.undergroundEligible=!changed&&uniqueFacility&&input.operatingScopeVerified===true&&reviewBacklog===true&&
        old.archive?.allBindings?.[code]===target.addressHash&&old.bindings?.[code]===target.addressHash;
      job.status=changed?'ADDRESS_CHANGED':'PENDING_OFFICIAL_COVERAGE';
      job.nextAt=Number.MAX_SAFE_INTEGER;
    }else if (target.row && !manualCodes.has(code) && job.attempts < maxAttempts && job.nextAt <= at) {
      if (catalog.canResolve && !catalog.canResolve(address,target.row)) {
        job.status = 'PENDING_OFFICIAL_COVERAGE';
        job.nextAt = Number.MAX_SAFE_INTEGER;
      } else ready.push({code, target, job});
    }
    jobs[code] = {...job, deliveryReview:target.deliveryReview ?? null};
    if(target.row)jobs[code].reviewKey=syncDigest([key,target.row.postalCode??null,target.row.sourceUpdatedAt??null]);
  }
  const picked = ready.sort((a, b) => a.job.firstSeen.localeCompare(b.job.firstSeen) ||
    b.job.attempts - a.job.attempts || a.code.localeCompare(b.code)).slice(0, limit);
  // 일반 누락 복구 후 빈 슬롯에서만 기존 로컬 색인을 확인한다.
  // 미확보 목록이나 외부 요청 대기열에는 대표좌표를 추가하지 않는다.
  const promotionChecks={}, promotions=new Map();
  for(const row of stores){
    if(!isRepresentativePoint(row)||requiresUndergroundProof(row)||row.manualProtected||row.registered===false||
        row.lifecycle&&row.lifecycle!=='ACTIVE')continue;
    const code=recoveryCustomerCode(row.customerCode||row.code);
    const hash=plan.bindings[code];
    if(!hash||plan.targets.has(code)||manualCodes.has(code)||code==='S191541')continue;
    const last=snapshot.ledger.records[code]?.at(-1);
    if(!isRepresentativePoint(last?.point)||last.rollbackOf!==null||last.point.addressHash!==hash)continue;
    const address=addressOf(row);
    const revision=catalog.evidenceRevision?.(address,row);
    if(!revision&&!catalog.canResolve)continue;
    const key=syncDigest([hash,last.point.evidenceSha256,input.evidenceVersion,revision||null,row.postalCode||null]);
    if(old.promotionChecks?.[code]===key){
      promotionChecks[code]=key;
    }else if(!revision&&!catalog.canResolve(address,row)){
      promotionChecks[code]=key;
    }else if(picked.length<limit){
      promotions.set(code,key);
      picked.push({code,target:{row}});
    }
  }
  let ledger = snapshot.ledger, recovered = 0, promoted = 0;
  if (picked.length) {
    try {
      const result = await completeFixedCoordinatesFromCatalog({
        stores:picked.map(item => item.target.row), ledger, manualRows:input.manualRows, now
      }, catalog);
      ledger = result.ledger;
      for (const decision of result.decisions) {
        if(promotions.has(decision.customerCode)){
          if(decision.status==='PROMOTED_BUILDING')promoted++;
          else promotionChecks[decision.customerCode]=promotions.get(decision.customerCode);
          continue;
        }
        const job = jobs[decision.customerCode];
        job.status = decision.status;
        if (decision.status.startsWith('RESOLVED_') || decision.status === 'ADDRESS_CHANGED_REBOUND') {
          recovered++;
          if (job.deliveryReview) job.status = job.deliveryReview;
          else delete jobs[decision.customerCode];
        } else {
          job.nextAt = Number.MAX_SAFE_INTEGER;
        }
      }
    } catch (error) {
      if (!transientErrors.has(error?.code)) throw error;
      for (const {code} of picked) {
        if(promotions.has(code))continue;
        const job = jobs[code];
        job.attempts++;
        job.status = job.attempts === maxAttempts ? 'RETRY_EXHAUSTED' : 'RETRY_PENDING';
        job.nextAt = at + retryMs;
      }
    }
  }
  // 최초 체크포인트에도 승인된 로컬 필지 증빙은 검토한다. 외부 호출 조건은 아래에서 별도로 유지한다.
  if((onPendingAddress&&old.archive?.allBindings)||(shopReview&&catalog.parcelLinks&&(old.archive?.allBindings||reviewBacklog))){
    for(const [code,target] of plan.targets){
      const job=jobs[code];
      const previousJob=old.jobs?.[code];
      if(!job)continue;
      const prior=old.providerReviews?.candidates?.[code];
      const review=prior?.addressHash===target.addressHash ? prior : null;
      // A saved candidate is not a verified point. New catalog evidence
      // can still resolve it above without a provider request or promotion.
      if(review?.candidate && job.status==='PENDING_OFFICIAL_COVERAGE'){
        job.reviewHold=review.status==='AWAITING_STAFF_MAP_VERIFICATION' ?
          'AWAITING_STAFF_MAP_VERIFICATION':'MANUAL_EVIDENCE_REQUIRED';
      }else delete job.reviewHold;
      if(!transientCustomerReview(review))delete job.sourceRetryUsed;
      const newOrChanged=Boolean(old.archive?.allBindings&&old.archive.allBindings[code]!==target.addressHash) ||
        previousJob?.key===job?.key&&previousJob?.providerNewOrChanged===true;
      if(target.row&&job?.status==='PENDING_OFFICIAL_COVERAGE'&&!manualCodes.has(code)&&
         ['MISSING_REGISTRY_POINT','ADDRESS_CHANGED'].includes(target.reason)&&
         (reviewBacklog||newOrChanged||previousJob?.key===job.key&&previousJob.geoapifyPending===true)){
        job.geoapifyPending=true;
        job.providerNewOrChanged=newOrChanged;
      }
    }
  }
  const todayRecovered = (old.date === date ? old.todayRecovered ?? 0 : 0) + recovered;
  const reasons = {};
  for (const job of Object.values(jobs)) reasons[job.status] = (reasons[job.status] ?? 0) + 1;
  let metrics = {registered:plan.eligibleStores, located:plan.locatedStores + recovered,
    missing:plan.eligibleStores - plan.locatedStores - recovered, unresolved:Object.keys(jobs).length + plan.unkeyed,
    todayNew:(old.date === date ? old.metrics?.todayNew ?? 0 : 0) + newlyMissing,
    todayRecovered, ...(promoted&&{promoted}), lastRecoveryAt:recovered ? new Date(at).toISOString() : lastRecoveryAt, reasons};
  const checkpoint = compactReviews({date, todayRecovered, lastRecoveryAt:metrics.lastRecoveryAt, bindings:plan.bindings, jobs, metrics,
    registryVersion:input.registryVersion, dispatchVersion:input.dispatchVersion, evidenceVersion:input.evidenceVersion,
    ...(Object.keys(promotionChecks).length&&{promotionChecks}),
    ...(input.archiveCheckpoint&&{archive:input.archiveCheckpoint}),...(old.geoapify&&{geoapify:old.geoapify}),...(old.juso&&{juso:old.juso}),
    ...(old.shopReviews&&{shopReviews:old.shopReviews}),
    ...(old.providerReviews&&{providerReviews:old.providerReviews}),...(old.reviewArchive&&{reviewArchive:old.reviewArchive})},ledger,at);
  async function commitCheckpoint(){
    if(ledger.sha256!==snapshot.ledger.sha256||syncDigest(checkpoint)!==syncDigest(old))
      await store.commit({version:snapshot.version, ledger, checkpoint});
  }
  let retryFromDistrict,prepared,shopSummary;
  // A later worker can win the shared CAS during an external request. An unchanged
  // customer/code alone is insufficient when dispatch, catalog or register changed.
  const binding=code=>({key:jobs[code].key,registryVersion:input.registryVersion,
    dispatchVersion:input.dispatchVersion,evidenceVersion:input.evidenceVersion,
    operatingVersion:input.archiveCheckpoint?.operating?.version??null});
  const shopArgs={manualCodes,store,catalog,now,reviewBacklog,shopReview,
    registryVersion:input.registryVersion,dispatchVersion:input.dispatchVersion,evidenceVersion:input.evidenceVersion};
  // Load the verified district bundle once for a small outstanding set. Avoid downloading
  // many district pairs before a large initial batch; reserve tail time for those misses.
  const local=new Map();
  if(shopReview?.prepareDistrict&&shopReview.canResolveLocally&&shopReview.publishJuso===true&&
     shopReview.source?.permanentEvidenceApproved===true&&metrics.missing>0&&metrics.missing<=5&&now()<shopReview.deadline){
    const {unresolvedShop}=await import('./opsmapShopReviewBatch.js');
    const gaps=[...plan.targets].filter(([code,t])=>unresolvedShop(t,{ledger,checkpoint},manualCodes)&&
      (reviewBacklog||jobs[code].providerNewOrChanged));
    if(gaps.length&&gaps.every(([code,t])=>{
      const prior=old.providerReviews?.candidates?.[code];
      return prior?.addressHash===t.addressHash&&prior.status==='FAILURE_RECORDED';
    })){
      prepared=await shopReview.prepareDistrict(gaps.map(([,t])=>t.row));
      if(prepared?.status==='READY')for(const [code,t] of gaps){
        if(catalog.acceptsDistrict&&!catalog.acceptsDistrict(t.row))continue;
        try{if(shopReview.canResolveLocally(t.row)===true)local.set(code,t);}catch{/* Provider fallback is independent. */}
      }
    }
  }
  if (onPendingAddress && old.archive?.allBindings) {
    const priorGeoFollowup=([code,target])=>{
      const review=old.providerReviews?.candidates?.[code];
      if(expandedRecovery!==true||review?.addressHash!==target.addressHash||review.candidate)return null;
      const rows=review.checked??[];
      if(rows.some(entry=>entry.provider==='geoapify'))return null;
      return rows.find(entry=>entry.provider==='juso'&&definitiveJusoReview(entry.status))??null;
    };
    const expedited=[],held=[],official=new Map();
    const open=[...plan.targets].filter(([code,target])=>{
      const job=jobs[code];
      if(!target.row||requiresUndergroundProof(target.row)||manualCodes.has(code)||job?.geoapifyPending!==true||
          job.status!=='PENDING_OFFICIAL_COVERAGE')return false;
      const previous=old.providerReviews?.candidates?.[code];
      const priorShop=checkpoint.shopReviews?.[code];
      if(shopReview?.publishJuso===true&&shopReview.source?.permanentEvidenceApproved===true&&
          shopReview.source.approvedForAddressUse===true&&now()<shopReview.deadline&&
          shopReview.source.validThrough>=now()&&priorShop?.addressHash!==target.addressHash&&
          (!target.deliveryReview||target.deliveryReview==='DELIVERY_ADDRESS_UNVERIFIED')&&
          hasReviewRoom(checkpoint.shopReviews,code)&&shopReview.canResolveLocally){
        // 색인 장애는 기존 공급자 경로를 막지 않는다.
        try{if(shopReview.canResolveLocally(target.row)===true)return false;}catch{}
      }
      if(previous?.addressHash!==target.addressHash)return true;
      const age=at-previous.attemptedAt;
      if(expandedRecovery===true&&reviewBacklog&&catalog.addressLink&&age>=0&&
          age<(previous.candidate?7*retryMs:geoapifyAddressRetryMs)&&!(old.juso?.blockedUntil>at)){
        const parsed=prepareFreshonLogisticsAddress(addressOf(target.row),target.row.postalCode);
        if(!parsed.requiresBuildingProof&&!parsed.postalConflict&&parsed.postcode&&parsed.queries.length===1){
          const address=parsed.queries[0],postcode=parsed.postcode;
          const search=newOfficialSearch({address,postcode,registeredHash:target.addressHash,
            addressLink:catalog.addressLink(address,postcode),previous,lastAttempts:old.juso?.lastAttempts,now:at});
          if(search){
            if(!official.has(search.scopeHash))official.set(search.scopeHash,[code,{...target,officialSearch:search,
              candidateRecheck:Boolean(previous.candidate)}]);
            return false;
          }
        }
      }
      if(previous.candidate){
        // 게시할 수 없는 후보는 보존한다. 장기 보류가 된 경우에만 정부 근거를 한 번 더 확인한다.
        if(expandedRecovery===true&&reviewBacklog&&previous.status==='REVIEW_SAVED'&&
           previous.candidate.source==='openaddresses'&&candidateReviewDue(previous,at)&&
           Number.isSafeInteger(previous.attemptedAt)&&at-previous.attemptedAt>=7*retryMs&&
           !(previous.retryNotBefore>at))held.push([code,{...target,candidateRecheck:true}]);
        return false;
      }
      // A durable reservation hold also applies to expanded-mode followups.
      if(Number.isSafeInteger(previous.retryNotBefore)&&previous.retryNotBefore>at)return false;
      if(previous.awaitingEvidence&&previous.awaitingEvidence===job.reviewKey)return false;
      if(priorGeoFollowup([code,target]))return true;
      // A durable backoff can expire before the ordinary three-day recheck.
      // Only a refusal before dispatch is eligible for that shorter interval.
      // Real calls stay bound by the per-address reservation in both stores.
      const ministry=previous.checked?.find(entry=>entry.provider==='juso');
      const blocked=old.juso?.blockedUntil>at;
      if(blocked&&['QUOTA_UNAVAILABLE','QUOTA_BLOCKED'].includes(ministry?.status))return false;
      if(ministry?.status==='QUOTA_BLOCKED'&&ministry.reason==='PROVIDER_BACKOFF'&&
         Number.isSafeInteger(previous.retryNotBefore)&&previous.retryNotBefore>0&&
         !previous.jusoAttempts?.length&&previous.checked.every(entry=>entry.provider!=='geoapify'||
           ['NOT_CONFIGURED','NOT_ELIGIBLE','REQUEST_BLOCKED','QUOTA_UNAVAILABLE'].includes(entry.status)))return true;
      // A rejected reservation did not send a ministry request. Recheck the
      // next quota window; the durable address cooldown still guards real calls.
      const quotaBlocked=previous.checked?.some(entry=>entry.provider==='juso'&&entry.status==='QUOTA_UNAVAILABLE');
      // A quota rejection did not return address evidence. Expanded mode may
      // resume it; recorded lookups still respect the same-address interval.
      if(quotaBlocked&&expandedRecovery===true&&!previous.jusoAttempts?.length){
        // 예전 체크포인트도 두 공급자 모두 동일 검색어로 잠긴 경우에만 선조회를 생략한다.
        if(previous.checked.some(x=>x.provider==='geoapify'&&x.status==='QUOTA_UNAVAILABLE')){
          const address=prepareFreshonLogisticsAddress(addressOf(target.row));
          if(!address.requiresBuildingProof&&address.queries.length===1){
            const {queryHash}=prepareRecoveryCoordinateAddress(address.queries[0]);
            if(queryHash&&[old.juso,old.geoapify].every(source=>{
              const stamp=source?.lastAttempts?.[queryHash];
              return Number.isSafeInteger(stamp)&&stamp<=at&&at-stamp<geoapifyAddressRetryMs;
            }))return false;
          }
        }
        return true;
      }
      const elapsed=at-previous.attemptedAt;
      if(elapsed>=(quotaBlocked?retryMs:geoapifyAddressRetryMs))return true;
      // FreshOn failed before any geocoder was called. Allow one early
      // attempt per failure streak, only in spare slots after all due work.
      if(elapsed>=retryMs&&Number.isSafeInteger(previous.attemptedAt)&&
         (reviewBacklog||job.providerNewOrChanged===true)&&!job.sourceRetryUsed&&
         transientCustomerReview(previous)) expedited.push([code,target]);
      return false;
    });
    const previousReview=([code,target])=>old.providerReviews?.candidates?.[code]?.addressHash===target.addressHash;
    // First serve carried, eligible cases. Reservations, manual evidence holds,
    // source-only early retries and batch limits still apply independently.
    open.sort((a,b)=>Number(previousReview(b))-Number(previousReview(a))||
      (jobs[a[0]].firstSeen||'').localeCompare(jobs[b[0]].firstSeen||'')||
      Number(jobs[b[0]].providerNewOrChanged===true)-Number(jobs[a[0]].providerNewOrChanged===true)||
      (open.length>providerBatchSize?(old.providerReviews?.candidates?.[a[0]]?.attemptedAt??0)-(old.providerReviews?.candidates?.[b[0]]?.attemptedAt??0):0));
    const records=checkpoint.providerReviews?.candidates;
    let reserved=0;
    const candidates=open.concat(expedited.slice(0,5),held.slice(0,1),[...official.values()].slice(0,5));
    const budget=reviewWriteBudget({ledger,checkpoint},Math.min(providerBatchSize,candidates.length));
    const batch=[];
    for(const item of candidates){
      if(batch.length>=budget)break;
      if(!hasReviewRoom(records,item[0],reserved))continue;
      if(!Object.hasOwn(records??{},item[0]))reserved++;
      batch.push(item);
    }
    for(const item of expedited)if(batch.includes(item))jobs[item[0]].sourceRetryUsed=true;
    // 보완 우편 자료로만 새 공식 질의를 만들 수 있는 과거 보류건은
    // 같은 실행에서 사용하지 않은 기존 예산 안에서만 처리한다.
    if(shopReview?.prepareDistrict&&expandedRecovery&&reviewBacklog&&batch.length<providerBatchSize&&official.size<5){
      retryFromDistrict=async(targets,state)=>{
        const previousJobs=new Set(batch.map(([code])=>code));
        const free=Math.min(5-official.size,providerBatchSize-batch.length);
        if(free<=0||state.checkpoint.juso?.blockedUntil>now())return;
        let remaining=reviewWriteBudget(state,free);
        const seen=new Set(official.keys());
        for(const [code,target] of targets){
          if(remaining<=0||now()>=shopReview.deadline)break;
          if(requiresUndergroundProof(target.row))continue;
          const previous=state.checkpoint.providerReviews?.candidates?.[code];
          if(!previous||previousJobs.has(code)||previous.attemptedAt>at||
             at-previous.attemptedAt>=(previous.candidate?7*retryMs:geoapifyAddressRetryMs))continue;
          if(shopReview.canResolveLocally?.(target.row))continue;
          const parsed=prepareFreshonLogisticsAddress(addressOf(target.row),target.row.postalCode);
          if(parsed.requiresBuildingProof||parsed.postalConflict||!parsed.postcode||parsed.queries.length!==1)continue;
          const address=parsed.queries[0],postcode=parsed.postcode;
          const search=newOfficialSearch({address,postcode,registeredHash:target.addressHash,previous,
            addressLink:catalog.addressLink(address,postcode),lastAttempts:state.checkpoint.juso?.lastAttempts,now:at});
          if(!search||seen.has(search.scopeHash))continue;
          seen.add(search.scopeHash);
          remaining--;
          const result=await onPendingAddress({...target,binding:binding(code),officialSearch:search,candidateRecheck:Boolean(previous.candidate),
            newOrChanged:jobs[code].providerNewOrChanged===true,previousReview:true,priorJuso:null});
          await afterProviderGroup?.({hasNext:false});
          if(result===false)break;
        }
      };
    }
    // Consume the one-shot allowance before I/O, using the existing CAS.
    await commitCheckpoint();
    if(local.size){
      const {recoverUnlocatedShops}=await import('./opsmapShopReviewBatch.js');
      // Only authenticated local evidence. Do not charge an external provider on this path.
      const {metrics:updated,...summary}=await recoverUnlocatedShops({...shopArgs,targets:local,
        shopReview:{...shopReview,reviewJuso:null,jusoBudgetProtected:false}});
      if(updated)metrics=updated;
      shopSummary=summary;
      if(summary.stale)return {...metrics,shopReview:summary};
      if(summary.saved){
        const current=await store.read();
        for(let i=batch.length-1;i>=0;i--){
          const [code,t]=batch[i];
          if(local.has(code)&&current.ledger.records[code]?.at(-1)?.point?.addressHash===t.addressHash)batch.splice(i,1);
        }
      }
    }
    for(let start=0; start<batch.length; start+=providerConcurrency){
      const results=await Promise.all(batch.slice(start,start+providerConcurrency).map(item=>{
        const [code,target]=item;
        return onPendingAddress({...target,binding:binding(code),newOrChanged:jobs[code].providerNewOrChanged===true,
          previousReview:previousReview(item),priorJuso:target.officialSearch?null:priorGeoFollowup(item)});
      }));
      const stopped=results.includes(false);
      await afterProviderGroup?.({hasNext:!stopped&&start+providerConcurrency<batch.length});
      if(stopped)break;
    }
  } else await commitCheckpoint();
  if(shopReview&&metrics.missing>0&&plan.targets.size&&now()<shopReview.deadline){
    const {recoverUnlocatedShops,unresolvedShop}=await import('./opsmapShopReviewBatch.js');
    let targets=plan.targets;
    if(shopReview.prepareDistrict){
      const current=await store.read(),cp=current.checkpoint;
      if(cp?.registryVersion!==input.registryVersion||cp.dispatchVersion!==input.dispatchVersion||
         cp.evidenceVersion!==input.evidenceVersion)return {...metrics,shopReview:{stale:true}};
      targets=new Map([...targets].filter(([code,target])=>unresolvedShop(target,current,manualCodes)&&
        (reviewBacklog||cp.jobs[code].providerNewOrChanged)));
      if(targets.size)prepared??=await shopReview.prepareDistrict([...targets.values()].map(t=>t.row));
      if(prepared?.status==='STALE')return {...metrics,shopReview:{stale:true}};
      if(targets.size&&catalog.acceptsDistrict){
        for(const [code,t] of targets)if(!catalog.acceptsDistrict(t.row))targets.delete(code);
        await retryFromDistrict?.(targets,current);
      }
    }
    if(targets.size){
      const {metrics:updated,...summary}=await recoverUnlocatedShops({...shopArgs,targets});
      if(updated)metrics=updated;
      if(shopSummary){
        for(const k of ['reviewed','saved','indexSearches','governmentChecks'])summary[k]+=shopSummary[k];
        for(const [k,n] of Object.entries(shopSummary.reasons))summary.reasons[k]=(summary.reasons[k]??0)+n;
      }
      shopSummary=summary;
    }
  }
  // Include deferred saves even after a provider deadline. Verify current scope, address and
  // revision; a queued review or a successful request by itself never increments located.
  const current=await store.read(),cp=current.checkpoint;
  if(!cp||cp.registryVersion!==input.registryVersion||cp.dispatchVersion!==input.dispatchVersion||
     cp.evidenceVersion!==input.evidenceVersion||cp.archive?.operating?.version!==input.archiveCheckpoint?.operating?.version||
     shopSummary?.stale)return {...metrics,shopReview:{...shopSummary,stale:true}};
  const reconciled={...cp};
  for(const [code] of plan.locationGaps){
    if(cp.jobs[code]?.status!=='PENDING_OFFICIAL_COVERAGE'||manualCodes.has(code))continue;
    const last=current.ledger.records[code]?.at(-1);
    if(last?.revision>ledger.revision&&last.rollbackOf===null&&last.point?.coordinateSource==='BUILDING_VERIFIED'&&
       last.point.addressHash===plan.bindings[code]&&last.point.addressHash===cp.bindings[code])
      recordProviderRecovery(reconciled,code,now());
  }
  if(reconciled.metrics!==cp.metrics)await store.commit({version:current.version,ledger:current.ledger,checkpoint:reconciled});
  const latest=reconciled.metrics===cp.metrics?current:await store.read();
  const recovery=recoverySummary({plan,initial:snapshot,latest,at:now()});
  return {...latest.checkpoint.metrics,...(shopSummary&&{shopReview:shopSummary}),recovery};
}
