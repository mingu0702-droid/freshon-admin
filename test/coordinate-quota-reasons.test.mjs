import test from 'node:test';
import assert from 'node:assert/strict';
import {createGeoapifyCheckpointQuota,createGeoapifyCoordinateReview,storeCoordinateReviewDecision} from '../src/opsmapGeoapifyCoordinateReview.js';
import {reviewCoordinateSources} from '../src/opsmapCoordinateProviderChain.js';
import {prepareRecoveryCoordinateAddress} from '../src/coordinateLookupOutcome.js';
const at=Date.parse('2026-12-16T10:00:00Z'), hour=3600000;
const address='경기도 오산시 합성로 11',postcode='18101';
const hash=prepareRecoveryCoordinateAddress(address).queryHash;
const env={OPSMAP_GEOAPIFY_RECOVERY_ENABLED:'1',OPSMAP_GEOAPIFY_FREE_PLAN_CONFIRMED:'1',
  OPSMAP_GEOAPIFY_DAILY_LIMIT:'1',OPSMAP_GEOAPIFY_API_KEY:'fixture'};
function memory(extra){
  let data={checkpoint:{bindings:{T1:hash},...extra},ledger:{records:{}},version:'one'};
  return {read:()=>data,commit:state=>{data=state;}};
}
for(const [reason,entry,retryAt] of [
  ['SAME_ADDRESS_COOLDOWN',{lastAttempts:{[hash]:at-hour}},at+71*hour],
  ['INTERNAL_DAILY_LIMIT',{charges:[at-hour]},at+23*hour],
  ['PROVIDER_BACKOFF',{blockedUntil:at+hour},at+hour],
  ['EXECUTION_BUSY',{execution:{id:'other',until:at+hour}}],
  ['RESERVATION_INVALID',{charges:[at+hour]}]
]){
  test('호출 전 차단 구분 '+reason,async()=>{
    const disk=memory({geoapify:{charges:[],...entry}}),before=structuredClone(disk.read());
    const quota=createGeoapifyCheckpointQuota(disk,{now:()=>at});
    let sent=0;
    const review=createGeoapifyCoordinateReview({env,quota,now:()=>at,fetchImpl(){sent++;}});
    const r=await reviewCoordinateSources({address,postcode,newOrChanged:true},[['geoapify',review]]);
    assert.equal(r.checked[0].reason,reason);
    assert.equal(r.checked[0].retryNotBefore,retryAt);
    assert.equal(sent,0);
    assert.deepEqual(disk.read(),before);
  });
}
test('지번만으로 건물 대조 불가 시 요청과 예약을 생략하고 실제 공급자 제한 응답과 구별한다',async()=>{
  let sent=0,reserved=0;
  const review=createGeoapifyCoordinateReview({env,now:()=>at,quota:{durable:true,reserve(){reserved++;return true;}},
    fetchImpl(){sent++;return new Response(null,{status:429});}});
  const input={address,postcode,newOrChanged:true};
  assert.equal((await review({...input,address:'경기도 오산시 합성동 123'})).status,'ROAD_EVIDENCE_REQUIRED');
  assert.equal((await review(input)).reason,'HTTP_429');
  assert.deepEqual([sent,reserved],[1,1]);
});
test('정부 재검토 실패 시 미게시 후보는 보존하되 원장에 승계하지 않는다',async()=>{
  const saved={addressHash:hash,candidate:{source:'openaddresses'},status:'REVIEW_SAVED',attemptedAt:at-168*hour};
  const disk=memory({providerReviews:{candidates:{T1:saved}}});
  await storeCoordinateReviewDecision(disk,{customerCode:'T1',addressHash:hash,basicAddress:address},
    {checked:[{provider:'juso',status:'NO_RESULT'}]},{now:()=>at});
  assert.equal(disk.read().checkpoint.providerReviews.candidates.T1.candidateRecheckedAt,at);
  assert.deepEqual(disk.read().checkpoint.providerReviews.candidates.T1.candidate,saved.candidate);
  assert.deepEqual(disk.read().ledger.records,{});
});
test('다시 기동한 작업은 제한이 먼저 끝나는 원천부터 재검토하며 예약을 다시 차감하지 않는다',async()=>{
  const disk=memory({});
  const checked=['juso','geoapify'].map((provider,i)=>({provider,status:'QUOTA_UNAVAILABLE',
    reason:'SAME_ADDRESS_COOLDOWN',retryNotBefore:at+(3-i)*hour}));
  await storeCoordinateReviewDecision(disk,{customerCode:'T1',addressHash:hash,basicAddress:address},
    {checked},{now:()=>at});
  const persisted=JSON.parse(JSON.stringify(disk.read().checkpoint));
  assert.equal(persisted.providerReviews.candidates.T1.retryNotBefore,at+2*hour);
  assert.equal(persisted.geoapify,undefined);
  assert.equal(persisted.juso,undefined);
});
test('공통 저장소 충돌과 실패를 구별하며 고객 정보와 예외를 내보내지 않는다',async()=>{
  for(const [code,expected] of [['FIXED_STORE_CONFLICT','RESERVATION_CONFLICT'],['OTHER','RESERVATION_FAILED']]){
    const disk=memory({});
    disk.commit=()=>{throw Object.assign(new Error('fixture'),{code});};
    const quota=createGeoapifyCheckpointQuota(disk,{now:()=>at});
    let blocked;
    assert.equal(await quota.reserve({provider:'geoapify',addressHash:hash,credits:1,dailyLimit:2},reason=>blocked=reason),false);
    assert.equal(blocked,expected);
  }
});
