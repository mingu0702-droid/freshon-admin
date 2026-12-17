import test from 'node:test';
import assert from 'node:assert/strict';
import {compactReviews,hasReviewRoom,reviewWriteBudget} from '../src/opsmapReviewCapacity.js';
import {runCoordinateRecoveryBatch} from '../src/opsmapCoordinateRecoveryQueue.js';
import {syncDigest} from '../src/opsmapSyncGeneration.js';
import {coordinateAddressHash} from '../src/opsmap-abc/opsmapAutoCoordinates.js';

const stamp=Date.parse('2026-12-17T09:00:00Z'),v=syncDigest('version');
const base={schema:'opsmap-fixed-store-coordinates-v1',revision:0,records:{}};
const ledger={...base,sha256:syncDigest(base)};
const entries=n=>Object.fromEntries(Array.from({length:n},(_,i)=>['T'+i,{addressHash:v,status:'FAILURE_RECORDED'}]));
const row=(code,n)=>({customerCode:code,registered:true,lifecycle:'ACTIVE',lastDeliveryDate:'2026-12-17',
  basicAddress:'경기도 오산시 경기대로 '+n,customerName:'테스트'+n,centerGroup:'osan'});
async function run(n,concurrency,expanded=true,prepare=()=>{},shopReview){
  const stores=[row('Z1',1),row('Z2',2)];
  const bindings=Object.fromEntries(stores.map(r=>[r.customerCode,coordinateAddressHash(r.basicAddress)]));
  const cp={bindings,archive:{allBindings:bindings},providerReviews:{candidates:entries(n)}};
  prepare(cp,stores);
  const calls=[];
  let state={ledger,checkpoint:cp,version:1};
  const metrics=await runCoordinateRecoveryBatch({store:{read:async()=>state,commit:async next=>{state=next;}},
    readInputs:async()=>({stores,registryVersion:v,dispatchVersion:v,evidenceVersion:v,
      archiveCheckpoint:cp.archive,deliveries:[],complete:true}),
    catalog:{canResolve:()=>false},now:()=>stamp,reviewBacklog:true,providerConcurrency:concurrency,
    expandedRecovery:expanded,onPendingAddress:async target=>{calls.push(target.code);},shopReview});
  return {calls,metrics};
}

test('활성 기록 999·1000·1001건의 저장 슬롯을 공급자에 앞서 확인한다',async()=>{
  for(const n of [999,1000,1001]){
    assert.equal(hasReviewRoom(entries(n),'T12'),true);
    assert.equal(hasReviewRoom(entries(n),'NEW'),n===999);
    assert.equal(hasReviewRoom(entries(n),'NEW',1),false);
    for(const parallel of [1,2,3,4])assert.equal((await run(n,parallel)).calls.length,n===999?1:0);
  }
  assert.equal(reviewWriteBudget({ledger,checkpoint:{payload:'x'.repeat(12*1024*1024)}},5),0);
});
test('장기 누적 시 주소 일치 완료·이탈만 분리하고 활성 후보 및 원장은 유지한다',()=>{
  const data={...ledger,records:{T0:[{point:{addressHash:v}}]}};
  const before=syncDigest(data);
  let prior;
  for(let i=0;i<12;i++){
    const cp={reviewArchive:prior,archive:{operating:{version:v,rows:[['T0','2026-12-17'],['T1','2026-12-17']]}},
      jobs:{T1:{}},bindings:{T0:v,T1:v},providerReviews:{candidates:entries(1001)},shopReviews:entries(1001)};
    const next=compactReviews(cp,data,stamp+i);
    for(const active of [next.providerReviews.candidates,next.shopReviews]){
      assert.deepEqual(Object.keys(active),['T1']);
      assert.equal(hasReviewRoom(active,'NEW'),true);
    }
    prior=next.reviewArchive;
    assert.equal(prior.counts.shop_resolved,i+1);
    assert.equal(prior.counts.provider_exited,(i+1)*999);
    assert.equal(syncDigest(data),before);
  }
});
test('복구 승인 여부와 병렬 처리 수를 독립적으로 적용한다',async()=>{
  for(const expanded of [true,false])for(const n of [1,2,3,4]){
    const {calls}=await run(0,n,expanded,(cp,stores)=>{
      stores[0].historicalAddressMismatch=true;
      stores[0].currentAddressHash=cp.bindings.Z1;
      cp.providerReviews.candidates.Z2={addressHash:cp.bindings.Z2,status:'FAILURE_RECORDED',attemptedAt:stamp-1,
        checked:[{provider:'juso',status:'QUOTA_UNAVAILABLE'}]};
    });
    assert.deepEqual(calls,expanded?['Z1','Z2']:[]);
  }
});
