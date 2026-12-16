// Only the authenticated customer request can qualify for a short retry.
// Login, redirects and unclassified failures keep the normal review interval.
class CustomerFetchFailure extends Error {}
export function recoveryCustomerFetch(fetchImpl) {
  return async (url, options) => {
    let response;
    try {
      response = await fetchImpl(url, options);
    } catch (error) {
      const code = error?.cause?.code ?? error?.code;
      if (error?.name === 'TimeoutError' || ['ETIMEDOUT','UND_ERR_CONNECT_TIMEOUT','UND_ERR_HEADERS_TIMEOUT'].includes(code))
        throw new CustomerFetchFailure('SOURCE_TIMEOUT');
      if (['ECONNRESET','ECONNREFUSED','EAI_AGAIN','ENETUNREACH','UND_ERR_SOCKET'].includes(code))
        throw new CustomerFetchFailure('SOURCE_NETWORK');
      throw new CustomerFetchFailure('SOURCE_UNAVAILABLE');
    }
    // Let the existing session handler process login pages and redirects.
    if (response.headers.get('content-type')?.includes('text/html')) return response;
    if (response.status >= 500 || [403,429].includes(response.status)) {
      await response.body?.cancel();
      throw new CustomerFetchFailure(response.status === 429 ? 'SOURCE_RATE_LIMITED' :
        response.status === 403 ? 'SOURCE_AUTH_REQUIRED' : 'SOURCE_5XX');
    }
    return response;
  };
}

export function recoveryCustomerFailure(error) {
  if (error instanceof CustomerFetchFailure) return error.message;
  return error?.code === 'NATIONAL_REGISTRY_AUTH_REQUIRED' ? 'SOURCE_AUTH_REQUIRED' : 'SOURCE_UNAVAILABLE';
}

const reservationReasons = new Set(['SAME_ADDRESS_COOLDOWN','INTERNAL_DAILY_LIMIT','RESERVED_ADDRESS_LIMIT',
  'RESERVATION_CONFLICT','RESERVATION_FAILED','PROVIDER_BACKOFF','EXECUTION_BUSY','RESERVATION_INVALID']);
const blockedReasons = new Set(['HTTP_429','PROVIDER_BACKOFF']);
const countReasons = new Set(['INVALID_TOTAL','MISSING_ROWS','FIRST_PAGE_ONLY','OVER_LIMIT','ROW_COUNT_MISMATCH']);
const geoRejections = new Set(['NO_RESULT','NOT_KOREAN_BUILDING','LOW_BUILDING_CONFIDENCE',
  'POSTCODE_MISMATCH','SOURCE_UNVERIFIED','POINT_INVALID','ROAD_OR_DISTRICT_MISMATCH','MIXED_REJECTIONS']);

export async function reviewCoordinateSources(input, providers) {
  const checked=[];
  for (const [provider,lookup] of providers) {
    if (typeof lookup!=='function') {
      checked.push({provider,status:'NOT_CONFIGURED'});
      continue;
    }
    let result;
    try {
      result=await lookup(input,{checked});
    } catch {
      result={status:'PROVIDER_UNAVAILABLE'};
    }
    const status=/^[A-Z_]{2,64}$/.test(result?.status??'')?result.status:'INVALID_RESPONSE';
    const eligible=provider==='juso'||provider==='geoapify';
    const reasons=!eligible?null:status==='QUOTA_UNAVAILABLE'?reservationReasons:
      ['QUOTA_BLOCKED','REQUEST_BLOCKED'].includes(status)?blockedReasons:null;
    const buildingReason=status==='BUILDING_UNVERIFIED'&&(
      provider==='geoapify'&&geoRejections.has(result?.reason)||
      provider==='juso'&&/^[A-Z_]{2,64}$/.test(result?.reason??''));
    const reason=reasons?.has(result?.reason)||buildingReason?result.reason:null;
    const retryNotBefore=result?.retryNotBefore;
    const dated=reasons&&Number.isSafeInteger(retryNotBefore)&&retryNotBefore>0&&retryNotBefore<=8.64e15;
    const countIssue=provider==='juso'&&status==='NON_UNIQUE_RESULT'&&countReasons.has(result.countStatus)&&
      ['ADDRESS','COORDINATE'].includes(result.countStage);
    checked.push({provider,status,...(reason&&{reason}),...(dated&&{retryNotBefore}),
      ...(countIssue&&{countStage:result.countStage,countStatus:result.countStatus})});
    if (status==='REVIEW_ONLY'&&result.candidate) return {status,candidate:result.candidate,checked};
  }
  return {status:'NO_VERIFIED_CANDIDATE',checked};
}
