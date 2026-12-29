import test from 'node:test';
import assert from 'node:assert/strict';
import {runCoordinateRecoveryBatch} from '../src/opsmapCoordinateRecoveryQueue.js';
import {createPublishedShopReview} from '../src/opsmapPublishedShopReview.js';
import {createGeoapifyCheckpointQuota,storeCoordinateReviewDecision} from '../src/opsmapGeoapifyCoordinateReview.js';
import {reviewCoordinateSources} from '../src/opsmapCoordinateProviderChain.js';
import {publicRecoverySummary} from '../src/opsmapCoordinateFollowup.js';
import {OFFICIAL_BUSINESS_SOURCE,OFFICIAL_ADDRESS_COORDINATE_API} from '../src/opsmapOfficialAddressLookup.js';
import {postalLinkIndex} from '../src/opsmapRecoverySearch.js';
import {syncDigest} from '../src/opsmapSyncGeneration.js';
import {coordinateAddressHash} from '../src/opsmap-abc/opsmapAutoCoordinates.js';

const epoch=Date.parse('2026-12-30T06:00:00+09:00'),hour=3_600_000;
const version=syncDigest('isolated');
const link={road:'경기도 오산시 경기대로 12',lot:'경기도 오산시 원동 1-2',postal:'18100',buildingId:'1'.repeat(25)};
const fixture=(n=1)=>{
  const rows=Array.from({length:n},(_,i)=>({
    customerCode:'T'+(i+1),basicAddress:link.road,customerName:'가상상호 시험점',postalCode:link.postal,
    lastDeliveryDate:'2026-12-30',centerGroup:'osan',registered:true,lifecycle:'ACTIVE'
  }));
  const bindings=()=>Object.fromEntries(rows.map(r=>[r.customerCode,coordinateAddressHash(r.basicAddress)]));
  const base={schema:'opsmap-fixed-store-coordinates-v1',revision:0,records:{}};
  let current={ledger:{...base,sha256:syncDigest(base)},version:1,checkpoint:{bindings:{},archive:{allBindings:{}}}};
  let at=epoch;
  const store={read:async()=>structuredClone(current),commit:async next=>{
    assert.equal(next.version,current.version);
    current=structuredClone({...next,version:current.version+1});
  }};
  const now=()=>at;
  const run=(overrides={})=>runCoordinateRecoveryBatch({store,now,catalog:{canResolve:()=>false},
    reviewBacklog:true,providerBatchSize:100,readInputs:async()=>({stores:rows,deliveries:[],complete:true,
      registryVersion:version,evidenceVersion:version,dispatchVersion:version,archiveCheckpoint:{allBindings:bindings()}}),
    ...overrides});
  const hold=async(target,status,props={})=>{
    const attempt={at,addressHash:target.addressHash,credits:2};
    const checked=[{provider:'juso',status,...props},{provider:'geoapify',status:'NO_RESULT'}];
    return storeCoordinateReviewDecision(store,{...target.row,addressHash:target.addressHash},{checked},
      {now,jusoAttempts:status==='QUOTA_UNAVAILABLE'?[]:[attempt],jusoAttemptsReserved:true});
  };
  const save=async target=>storeCoordinateReviewDecision(store,{...target.row,addressHash:target.addressHash,binding:target.binding},{
    checked:[{provider:'juso',status:'REVIEW_ONLY'}],candidate:{source:'juso',sourceUrl:OFFICIAL_ADDRESS_COORDINATE_API,
      buildingId:link.buildingId,canonicalRoad:target.row.basicAddress,canonicalLot:link.lot,
      lat:37,lng:127,measurementKind:'BUILDING_ENTRANCE'}},{publishJuso:true,now});
  const district=()=>{
    const batches=[];
    const catalog={canResolve:()=>false,addressLink:()=>null,shopVersion:version};
    const shopReview=createPublishedShopReview({catalog,reviewJuso:()=>assert.fail('unexpected network'),
      publishJuso:true,deadline:at+380_000});
    shopReview.prepareDistrict=async actual=>{
      batches.push(actual.length);
      Object.assign(catalog,{addressLink:postalLinkIndex([link]),acceptsDistrict:()=>true,
        shopEvidence:{date:'2026-09-30',datasetSha256:version,source:OFFICIAL_BUSINESS_SOURCE,rows:[{...link,lat:37,lng:127}]},
        shopRecords:[{...link,name:'가상상호 시험점',source:'LICENSE',status:'OPEN'}]});
      shopReview.refresh(catalog);
      return {status:'READY'};
    };
    return {catalog,shopReview,batches};
  };
  return {store,hold,save,district,rows,run,now,advance:ms=>{at+=ms;}};
};

const firstPage={countStage:'ADDRESS',countStatus:'FIRST_PAGE_ONLY',totalCount:21,returnedCount:10,pages:1};
const partial=(f,t)=>t.code==='T74'?f.hold(t,'QUOTA_UNAVAILABLE',
  {reason:'SAME_ADDRESS_COOLDOWN',retryNotBefore:f.now()+72*hour}):f.hold(t,'NON_UNIQUE_RESULT',firstPage);
for(const timedOut of [false,true]){
  test('공급자 70건과 지역 근거 4건을 중복 없이 대조'+(timedOut?' · 처리 지연 후 재기동':' · 같은 회차'),async()=>{
    const f=fixture(74);
    for(const r of f.rows.slice(0,70))r.basicAddress='경기도 오산시 가상로 '+r.customerCode.slice(1);
    const d=f.district();
    let result=await f.run({...d,onPendingAddress:async t=>{
      if(Number(t.code.slice(1))<=70)await f.save(t);else await partial(f,t);
      if(t.code==='T74'&&timedOut)f.advance(404_000);
    }});
    if(timedOut){
      assert.equal(result.recovery.primarySuccess,70);
      assert.equal(result.missing,4);
      assert.deepEqual(result.recovery.failureReasons,{FIRST_PAGE_ONLY:3,SAME_ADDRESS_COOLDOWN:1});
      assert.deepEqual(d.batches,[]);
      const cp=(await f.store.read()).checkpoint;
      assert.deepEqual([cp.metrics.located,cp.metrics.missing,cp.todayRecovered],[70,4,70]);
      assert.equal(Object.keys(cp.jobs).length,4);
      const next=f.district();
      result=await f.run({...next,onPendingAddress:()=>assert.fail('duplicate attempt')});
      assert.deepEqual(next.batches,[4]);
      assert.deepEqual([result.recovery.carried,result.recovery.retrySuccess,result.recovery.primarySuccess],[4,4,0]);
    }else{
      assert.deepEqual(d.batches,[4]);
      assert.deepEqual([result.recovery.newlyMissing,result.recovery.firstSuccess,result.recovery.primarySuccess],[74,74,70]);
    }
    assert.equal(result.recovery.localSuccess,4);
    assert.deepEqual([result.located,result.missing,result.todayRecovered],[74,0,74]);
    const state=await f.store.read();
    assert.equal(state.checkpoint.metrics.located,74);
    assert.equal(state.checkpoint.metrics.missing,0);
    assert.equal(state.ledger.records.T74[0].point.coordinateSource,'ADDRESS_REPRESENTATIVE');
    assert.equal((await f.run({...f.district(),onPendingAddress:()=>assert.fail('repeat')})).todayRecovered,74);
  });
}

test('중복 실패는 대기열에 남기되 새 증빙 없이 같은 질의를 반복하지 않는다',async()=>{
  const f=fixture();
  let calls=0;
  const run=()=>f.run({onPendingAddress:t=>{calls++;return f.hold(t,'BUILDING_UNVERIFIED',{reason:'ADDRESS_MISMATCH'});}});
  assert.equal((await run()).recovery.nextEligibleAt,epoch+72*hour);
  f.advance(71*hour);await run();assert.equal(calls,1);
  f.advance(hour);
  assert.equal((await run()).recovery.awaitingEvidence,1);
  f.advance(8*24*hour);
  assert.equal((await run()).recovery.nextEligibleAt,null);assert.equal(calls,2);
  f.rows[0].basicAddress='경기도 오산시 경기대로 14';
  const changed=await run();
  assert.equal(changed.recovery.addressChanged,1);assert.equal(calls,3);
});

test('지속된 429 해제시각을 반영하고 다른 제공자의 허용량과 구분한다',async()=>{
  const f=fixture(),until=f.now()+96*hour;
  await createGeoapifyCheckpointQuota(f.store,{now:f.now,source:'juso'}).blockUntil(until);
  const q=createGeoapifyCheckpointQuota(f.store,{now:f.now,source:'juso'});
  const request={provider:'juso',addressHash:version,credits:2,dailyLimit:4};
  let hold;
  assert.equal(await q.reserve(request,(reason,t)=>{hold=[reason,t];}),false);
  assert.deepEqual(hold,['PROVIDER_BACKOFF',until]);
  assert.equal((await f.store.read()).checkpoint.geoapify,undefined);
  f.advance(96*hour);
  assert.equal(await q.reserve(request),true);
});

test('실제 미확보 수와 배송일 증빙 대기 수를 분리하고 원문은 공개 요약에서 제외한다',async()=>{
  const f=fixture(2);
  f.rows[0].manualProtected=true;
  const result=await f.run({readInputs:()=>({stores:f.rows,deliveries:[{date:'2026-12-30',finalized:true,
    customerCode:'T2',center:'osan'}],complete:true,registryVersion:version,evidenceVersion:version,dispatchVersion:version,
    archiveCheckpoint:{allBindings:{}}}),onPendingAddress:f.save});
  assert.deepEqual([result.missing,result.unresolved,result.recovery.firstSuccess],[1,1,1]);
  assert.equal((await f.store.read()).checkpoint.jobs.T2.status,'DELIVERY_ADDRESS_UNVERIFIED');
  result.recovery.failureReasons.SECRET=42;
  const publicView=publicRecoverySummary({...result.recovery,raw:f.rows});
  assert.deepEqual(publicView.failureReasons,{MANUAL_PROTECTED:1});
  assert.ok(!JSON.stringify(publicView).includes('가상상호'));
});

test('비공개 판독 이력에 정부 판독 수량과 유효한 증거 필드만 보존한다',async()=>{
  const checked=await reviewCoordinateSources({},[['juso',()=>({status:'NON_UNIQUE_RESULT',...firstPage,
    underground:true,buildingId:link.buildingId,customerCode:'T999',raw:'private',url:'private'})]]);
  assert.deepEqual(checked.checked,[{provider:'juso',status:'NON_UNIQUE_RESULT',...firstPage,underground:true,buildingId:link.buildingId}]);
});

test('중간에 운영 범위 또는 근거가 변경되면 기존 주소가 같아도 이전 응답을 저장하지 않는다',async()=>{
  const f=fixture();
  let decision;
  const result=await f.run({onPendingAddress:async t=>{
    const current=await f.store.read();
    current.checkpoint.dispatchVersion=syncDigest('new-dispatch');
    await f.store.commit(current);
    decision=await f.save(t);
  }});
  assert.equal(decision.status,'SCOPE_CHANGED_BEFORE_REVIEW_SAVE');
  assert.equal(result.shopReview.stale,true);
  const state=await f.store.read();
  assert.equal(state.ledger.revision,0);
  assert.equal(state.checkpoint.metrics.missing,1);
});

test('정부 우편번호 모순은 지역 보조 대표점으로 우회하지 않는다',async()=>{
  const f=fixture();
  const d=f.district();
  const result=await f.run({...d,onPendingAddress:t=>f.hold(t,'BUILDING_UNVERIFIED',{reason:'POSTCODE_MISMATCH'})});
  assert.equal(result.missing,1);
  assert.deepEqual(d.batches,[]);
  assert.deepEqual(result.recovery.failureReasons,{POSTCODE_MISMATCH:1});
});

test('반복된 통신 오류와 잘린 결과가 주소 불일치 보류로 바뀌지 않는다',async()=>{
  for(const [status,details] of [['PROVIDER_TIMEOUT',{}],['NON_UNIQUE_RESULT',firstPage],
      ['NON_UNIQUE_RESULT',{countStage:'ADDRESS',countStatus:'ROW_COUNT_MISMATCH'}]]){
    const f=fixture();
    const reject=()=>f.run({onPendingAddress:t=>f.hold(t,status,details)});
    await reject();f.advance(72*hour);
    const second=await reject();
    assert.equal(second.recovery.awaitingEvidence,0);
    assert.equal(second.recovery.nextEligibleAt,f.now()+72*hour);
    f.advance(72*hour);
    assert.equal((await f.run({onPendingAddress:f.save})).recovery.retrySuccess,1);
  }
});
