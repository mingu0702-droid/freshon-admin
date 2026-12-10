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
    const reason=provider==='juso'&&status==='BUILDING_UNVERIFIED'&&
      /^[A-Z_]{2,64}$/.test(result?.reason??'')?result.reason:null;
    checked.push({provider,status,...(reason&&{reason})});
    if (status==='REVIEW_ONLY'&&result.candidate) return {status,candidate:result.candidate,checked};
  }
  return {status:'NO_VERIFIED_CANDIDATE',checked};
}
