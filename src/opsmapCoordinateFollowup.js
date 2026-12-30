// Worker-local accounting. Published events only contain bounded counters and enum keys.
// The customer binding, provider evidence and actual retry policy remain in the private checkpoint.
const day=86_400_000;
const holdStatuses=new Set(['QUOTA_BLOCKED','REQUEST_BLOCKED','QUOTA_UNAVAILABLE']);
const transientSource=new Set(['SOURCE_TIMEOUT','SOURCE_NETWORK','SOURCE_5XX']);
const permanentJuso=new Set(['BUILDING_UNVERIFIED','NO_RESULT','COORDINATE_IDENTITY_UNVERIFIED']);
const diagnosticKeys=new Set([
  'MANUAL_PROTECTED','HISTORICAL_BASELINE_ADDRESS_MISMATCH','REGISTRY_ADDRESS_UNVERIFIED',
  'AMBIGUOUS_CUSTOMER_CODE','ADDRESS_CHANGED','PENDING_OFFICIAL_COVERAGE','RETRY_PENDING','RETRY_EXHAUSTED',
  'WAITING_FOR_PROVIDER','AWAITING_STAFF_MAP_VERIFICATION','MANUAL_EVIDENCE_REQUIRED','ADDRESS_UNVERIFIED',
  'FIRST_PAGE_ONLY','OVER_LIMIT','ROW_COUNT_MISMATCH','INVALID_TOTAL','MISSING_ROWS','NON_UNIQUE_RESULT',
  'POSTCODE_MISMATCH','PARCEL_MISMATCH','PUBLIC_LINK_MISMATCH','DISTRICT_MISMATCH','UNDERGROUND_MISMATCH',
  'MULTIPLE_BUILDING_MATCHES','BUILDING_IDENTITY_INCOMPLETE','BUILDING_NUMBER_MISMATCH','BUILDING_NAME_MISMATCH','HISTORICAL_ADDRESS_ONLY','ADDRESS_MISMATCH',
  'SAME_ADDRESS_COOLDOWN','INTERNAL_DAILY_LIMIT','RESERVED_ADDRESS_LIMIT','RESERVATION_CONFLICT',
  'RESERVATION_FAILED','PROVIDER_BACKOFF','EXECUTION_BUSY','RESERVATION_INVALID','HTTP_429',
  'SOURCE_UNAVAILABLE','SOURCE_RATE_LIMITED','SOURCE_AUTH_REQUIRED','PROVIDER_UNAVAILABLE',
  'PROVIDER_TIMEOUT','INVALID_RESPONSE','INVALID_UTF8','INVALID_UTF8_OR_JSON','ADDRESS_ENCODING',
  'PROVIDER_REJECTED','COORDINATE_FORMAT_INVALID',
  'ROAD_EVIDENCE_REQUIRED','MULTIPLE_BUILDINGS','INDEX_UNAVAILABLE','ADDRESS_LINK_REQUIRED',
  ...holdStatuses,...transientSource,...permanentJuso,'OTHER'
]);
const stamp=t=>Number.isSafeInteger(t)&&t>0&&t<=8.64e15;
const conflictingReasons=new Set(['PARCEL_MISMATCH','POSTCODE_MISMATCH','PUBLIC_LINK_MISMATCH',
  'MULTIPLE_BUILDING_MATCHES','UNDERGROUND_MISMATCH','DISTRICT_MISMATCH','BUILDING_NUMBER_MISMATCH','BUILDING_NAME_MISMATCH']);
export const ministryConflict=entry=>entry?.provider==='juso'&&conflictingReasons.has(entry.reason);
const counts=['initialMissing','newlyMissing','addressChanged','carried','firstSuccess','retrySuccess',
  'primarySuccess','auxiliarySuccess','localSuccess','finalMissing','awaitingEvidence'];
export function publicRecoverySummary(summary){
  if(!summary||!counts.every(key=>Number.isSafeInteger(summary[key])&&summary[key]>=0&&summary[key]<=30_000))return;
  const fields=Object.fromEntries(counts.map(key=>[key,summary[key]]));
  fields.failureReasons=Object.fromEntries(Object.entries(summary.failureReasons??{})
    .filter(([k,n])=>diagnosticKeys.has(k)&&Number.isSafeInteger(n)&&n>0&&n<=30_000));
  fields.nextEligibleAt=stamp(summary.nextEligibleAt)?new Date(summary.nextEligibleAt).toISOString():null;
  return fields;
}

// Update jobs and metrics in the very same CAS as the new point. Never resolve a dated
// delivery discrepancy just because the current registry now has a verified building.
export function recordProviderRecovery(cp,code,at){
  const job=cp.jobs?.[code],m=cp.metrics;
  if(!m||job?.status!=='PENDING_OFFICIAL_COVERAGE')return;
  const reasons={...m.reasons},pending=reasons[job.status];
  if(![m.registered,m.located,m.missing,m.unresolved,pending,cp.todayRecovered].every(Number.isSafeInteger)||
    m.missing<1||m.unresolved<1||pending<1||m.located+m.missing!==m.registered)
    throw Error('COORDINATE_RECOVERY_INCONSISTENT');
  if(pending===1)delete reasons[job.status];else reasons[job.status]--;
  const jobs={...cp.jobs};
  if(job.deliveryReview){
    jobs[code]={...job,status:job.deliveryReview,geoapifyPending:false};
    reasons[job.deliveryReview]=(reasons[job.deliveryReview]??0)+1;
  }else delete jobs[code];
  const todayRecovered=cp.todayRecovered+1,lastRecoveryAt=new Date(at).toISOString();
  Object.assign(cp,{jobs,todayRecovered,lastRecoveryAt,metrics:{...m,reasons,todayRecovered,lastRecoveryAt,
    located:m.located+1,missing:m.missing-1,unresolved:m.unresolved-(job.deliveryReview?0:1)}});
}

// Only identical, completed address judgements count. An interrupted call, truncated
// response, denied reservation or transport error is never a negative address judgement.
export function decisionHold(checked){
  const juso=checked.find(x=>x.provider==='juso');
  if(!juso||!permanentJuso.has(juso.status)&&!(juso.status==='NON_UNIQUE_RESULT'&&juso.countStatus==='OVER_LIMIT'))return;
  if(checked.some(x=>x.provider==='geoapify'&&(holdStatuses.has(x.status)||
    ['PROVIDER_UNAVAILABLE','PROVIDER_TIMEOUT','INVALID_RESPONSE'].includes(x.status))))return;
  return [juso.status,juso.reason,juso.countStage,juso.countStatus,juso.totalCount,juso.returnedCount,
    juso.buildingId,checked.find(x=>x.provider==='geoapify')?.status];
}

function waiting(review,job,cp,now){
  if(!review)return null;
  const checked=review.recheck??review.checked??[],first=checked[0];
  if(review.candidate){
    if(review.status!=='REVIEW_SAVED'||review.candidate.source!=='openaddresses')return null;
    let due=review.attemptedAt+7*day;
    if(review.candidateRecheckedAt!=null){
      if(checked.length!==1||!(first.provider==='freshon'&&transientSource.has(first.status)||
        first.provider==='juso'&&['PROVIDER_UNAVAILABLE','PROVIDER_TIMEOUT','QUOTA_BLOCKED','QUOTA_UNAVAILABLE'].includes(first.status)))return null;
      due=Math.max(due,review.candidateRecheckedAt+(first.provider==='freshon'?1:3)*day,first.retryNotBefore||0);
    }
    return Math.max(due,review.retryNotBefore||0,cp.juso?.blockedUntil||0);
  }
  if(review.awaitingEvidence&&review.awaitingEvidence===job?.reviewKey)return null;
  if(stamp(review.retryNotBefore)){
    const quota=checked.some(x=>x.provider==='juso'&&['QUOTA_BLOCKED','QUOTA_UNAVAILABLE'].includes(x.status));
    return Math.max(review.retryNotBefore,quota?cp.juso?.blockedUntil||0:0);
  }
  if(!stamp(review.attemptedAt))return null;
  if(first?.provider==='freshon'&&transientSource.has(first.status)&&!job?.sourceRetryUsed&&!review.jusoAttempts?.length)
    return review.attemptedAt+day;
  const juso=checked.find(x=>x.provider==='juso');
  if(juso?.status==='QUOTA_UNAVAILABLE'&&!review.jusoAttempts?.length)
    return stamp(juso.retryNotBefore)?juso.retryNotBefore:now;
  return Math.max(review.attemptedAt+3*day,cp.juso?.blockedUntil||0);
}

// Always derive this from the persisted ledger, not callback counts (a successful
// provider response may still fail the write, be duplicated or await review).
export function recoverySummary({plan,initial,latest,at}){
  const old=initial.checkpoint??{},cp=latest.checkpoint;
  const result=Object.fromEntries(counts.map(k=>[k,0]));
  result.initialMissing=plan.locationGaps.size;
  result.failureReasons={};
  result.nextEligibleAt=null;
  for(const [code,reason] of plan.locationGaps){
    const hash=plan.bindings[code],job=cp.jobs?.[code];
    const previous=old.providerReviews?.candidates?.[code];
    const prior=previous&&previous.addressHash===hash;
    const sameShop=old.shopReviews?.[code]?.addressHash===hash&&!!hash;
    if(reason==='ADDRESS_CHANGED'&&old.bindings?.[code]!==hash)result.addressChanged++;
    else if(prior||sameShop||old.jobs?.[code]&&old.bindings?.[code]===hash)result.carried++;
    else result.newlyMissing++;
    const saved=latest.ledger.records[code]?.at(-1);
    if(hash&&saved?.revision>initial.ledger.revision&&saved.rollbackOf===null&&saved.point?.addressHash===hash){
      result[prior||sameShop?'retrySuccess':'firstSuccess']++;
      const provider=cp.providerReviews?.candidates?.[code];
      const via=provider?.addressHash===hash&&provider.status==='AWAITING_STAFF_MAP_VERIFICATION'&&
        provider.attemptedAt!==previous?.attemptedAt?provider.candidate?.source:null;
      result[via==='juso'?'primarySuccess':via==='openstreetmap'?'auxiliarySuccess':'localSuccess']++;
      continue;
    }
    result.finalMissing++;
    const item=cp.providerReviews?.candidates?.[code],review=item?.addressHash===hash?item:null;
    const shop=cp.shopReviews?.[code];
    const activeShop=shop?.addressHash===hash?shop:null;
    const checked=review?.recheck??review?.checked??[];
    const cause=checked.find(x=>!['NOT_CONFIGURED','NOT_ELIGIBLE'].includes(x.status));
    const status=review?.candidate?(review.status==='AWAITING_STAFF_MAP_VERIFICATION'?review.status:'MANUAL_EVIDENCE_REQUIRED'):
      cause?.countStatus||cause?.reason||cause?.status||activeShop?.status||job?.status||reason;
    const key=diagnosticKeys.has(status)?status:'OTHER';
    result.failureReasons[key]=(result.failureReasons[key]??0)+1;
    if(review?.awaitingEvidence&&review.awaitingEvidence===job?.reviewKey)result.awaitingEvidence++;
    for(const t of [waiting(review,job,cp,at),activeShop?.nextAt,job?.status==='RETRY_PENDING'?job.nextAt:null]){
      if(stamp(t))result.nextEligibleAt=Math.min(result.nextEligibleAt??Infinity,Math.max(at,t));
    }
  }
  if(result.finalMissing!==cp.metrics.missing||result.initialMissing+plan.locatedStores!==cp.metrics.registered||
    cp.metrics.located+result.finalMissing!==cp.metrics.registered)throw Error('COORDINATE_RECOVERY_INCONSISTENT');
  return result;
}
