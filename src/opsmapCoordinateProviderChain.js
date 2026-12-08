export async function reviewCoordinateSources(input, providers) {
  const checked=[];
  for (const [provider,lookup] of providers) {
    if (typeof lookup!=='function') {
      checked.push({provider,status:'NOT_CONFIGURED'});
      continue;
    }
    let result;
    try {
      result=await lookup(input);
    } catch {
      result={status:'PROVIDER_UNAVAILABLE'};
    }
    const status=/^[A-Z_]{2,64}$/.test(result?.status??'')?result.status:'INVALID_RESPONSE';
    checked.push({provider,status});
    if (status==='REVIEW_ONLY'&&result.candidate) return {status,candidate:result.candidate,checked};
  }
  return {status:'NO_VERIFIED_CANDIDATE',checked};
}
