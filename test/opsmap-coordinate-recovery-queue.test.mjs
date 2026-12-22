import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {coordinateAddressHash} from '../src/opsmap-abc/opsmapAutoCoordinates.js';
import {atomicCoverageWrite} from '../src/shadowCoverage/fileStore.js';
import {OFFICIAL_BUSINESS_SOURCE, officialAddressKey} from '../src/opsmapOfficialAddressLookup.js';
import {syncDigest} from '../src/opsmapSyncGeneration.js';
import {planCoordinateRecovery, runCoordinateRecoveryBatch} from '../src/opsmapCoordinateRecoveryQueue.js';
import {storeCoordinateReviewDecision} from '../src/opsmapGeoapifyCoordinateReview.js';

const sha = v => syncDigest(v);
const address = n => '경기도 오산시 경기대로 ' + n;
const hex = 'a'.repeat(64);
const now = Date.parse('2026-12-08T06:00:00+09:00');
const store = (code,n,extra) => ({code, center:'osan', address:address(n), registered:true, ...extra});
const delivery = (code,n,extra) => ({customerCode:code, date:'2026-12-08', finalized:true, center:'osan',
  deliveryAddressHash:n && coordinateAddressHash(address(n)), ...extra});
const sources = (stores, deliveries = [], extra) => ({stores, deliveries, complete:true, registryVersion:hex,
  dispatchVersion:hex, evidenceVersion:hex, ...extra});
const proof = (addr,lat) => ({customerAddressHash:coordinateAddressHash(addr), evidenceSource:'OFFICIAL_ADDRESS_DATA',
  sourceDataset:OFFICIAL_BUSINESS_SOURCE, datasetDate:'2026-11-01', datasetSha256:hex, buildingSha256:sha(officialAddressKey(addr)),
  indexSha256:hex, measurementKind:'BUILDING_LOCATION', lat, lng:127});
const ledgerBase = {schema:'opsmap-fixed-store-coordinates-v1',revision:0,records:{}};
const empty = {ledger:{...ledgerBase,sha256:sha(ledgerBase)},version:0};

const hour=3_600_000;
const fresh=status=>({checked:[{provider:'freshon',status}]});
function providerFixture(reviews, options={}) {
  const stores=reviews.map((_,i)=>store('T'+(i+1),i+1));
  const bindings=Object.fromEntries(stores.map(row=>[row.code,coordinateAddressHash(row.address)]));
  const reviewByCode=Object.fromEntries(stores.map(({code},i)=>[code,{addressHash:bindings[code],
    status:'FAILURE_RECORDED',attemptedAt:now,...reviews[i]}]));
  const archive={allBindings:bindings};
  let state={...empty,checkpoint:{bindings,archive,providerReviews:{candidates:reviewByCode}}};
  const calls=[];
  const disk={read:async()=>structuredClone(state),commit:async value=>{
    assert.equal(value.version,state.version);
    state={...value,version:value.version+1};
  }};
  const run=(hours,overrides={})=>runCoordinateRecoveryBatch({store:disk,now:()=>now+hours*hour,
    readInputs:()=>sources(stores,[],{archiveCheckpoint:archive}),
    catalog:{canResolve:()=>false},reviewBacklog:true,providerConcurrency:4,providerBatchSize:50,
    onPendingAddress:async target=>{calls.push(target.code);},...options,...overrides});
  return {run,calls,disk,stores,state:()=>state};
}

test('only confirmed pre-geocoder transport failures get one early slot on the next scheduled run',async()=>{
  const f=providerFixture(['SOURCE_TIMEOUT','SOURCE_NETWORK','SOURCE_5XX','SOURCE_UNAVAILABLE',
    'SOURCE_AUTH_REQUIRED','SOURCE_RATE_LIMITED','ADDRESS_UNVERIFIED'].map(fresh).concat([
    {...fresh('SOURCE_TIMEOUT'),jusoAttempts:[{at:now}]},
    {checked:[{provider:'juso',status:'PROVIDER_TIMEOUT'}]},
    {checked:[{provider:'geoapify',status:'PROVIDER_UNAVAILABLE'}]},
    {checked:[{provider:'juso',status:'BUILDING_UNVERIFIED'},{provider:'geoapify',status:'BUILDING_UNVERIFIED'}]}
  ]));
  await f.run(23);
  assert.equal(f.calls.length,0);
  await f.run(24);
  assert.deepEqual(f.calls,['T1','T2','T3']);
  for(const code of f.calls)f.state().checkpoint.providerReviews.candidates[code].attemptedAt=now+24*hour;
  await f.run(48);
  await f.run(71);
  assert.equal(f.calls.length,3);
  await f.run(72);
  assert.equal(f.calls.length,11);
  await f.run(96);
  assert.deepEqual(f.calls.slice(11,14),['T1','T2','T3']);
});

test('an expedited source read cannot bypass backlog approval, queue priority, CAS or the batch limit',async()=>{
  const f=providerFixture(Array.from({length:8},()=>fresh('SOURCE_TIMEOUT')));
  await f.run(24,{reviewBacklog:false});
  assert.equal(f.calls.length,0);
  await assert.rejects(f.run(24,{store:{...f.disk,commit:async()=>{throw Error('CONFLICT');}}}),/CONFLICT/);
  assert.equal(f.calls.length,0);
  delete f.state().checkpoint.providerReviews.candidates.T8;
  await f.run(24,{providerBatchSize:2});
  assert.deepEqual(f.calls,['T8','T1']);
  await f.run(25);
  assert.deepEqual(f.calls.slice(2),['T8','T2','T3','T4','T5','T6']);
});

test('a provider reservation holds the expanded quota resume, but never blocks a changed address',async()=>{
  const review={checked:[{provider:'juso',status:'QUOTA_UNAVAILABLE'}],retryNotBefore:now+48*hour};
  const f=providerFixture([review,review]);
  await f.run(1);
  assert.equal(f.calls.length,0);
  f.stores[1].address=address(12);
  await f.run(47);
  assert.deepEqual(f.calls,['T2']);
  f.stores[1].lifecycle='INACTIVE';
  await f.run(48);
  assert.deepEqual(f.calls,['T2','T1']);
});

test('동일 주소를 양쪽 모두 잠근 경우에만 선조회를 생략하고 첫 제한 해제 시 다시 검토한다',async()=>{
  const record={checked:['juso','geoapify'].map(provider=>({provider,status:'QUOTA_UNAVAILABLE'}))};
  const f=providerFixture([record,record]);
  const p=f.state().checkpoint;
  p.juso={lastAttempts:{...Object.fromEntries(Object.values(p.bindings).map(hash=>[hash,now]))}};
  p.geoapify={lastAttempts:{[p.bindings.T1]:now+hour}};
  await f.run(71);
  assert.deepEqual(f.calls,['T2']);
  await f.run(72);
  assert.deepEqual(f.calls,['T2','T1','T2']);
});

test('장기 보류된 미게시 자료만 승인된 빈 슬롯에서 재확인하고 보관점이나 직원 검증 대기 건은 제외한다',async()=>{
  const item={candidate:{source:'openaddresses'},status:'REVIEW_SAVED'};
  const f=providerFixture([item,{...item,status:'AWAITING_STAFF_MAP_VERIFICATION'},{...item,candidateRecheckedAt:now}]);
  const checked=[];
  await f.run(167);
  await f.run(168,{reviewBacklog:false});
  assert.deepEqual(f.calls,[]);
  await f.run(168,{onPendingAddress:async t=>{checked.push([t.code,t.candidateRecheck]);}});
  assert.deepEqual(checked,[['T1',true]]);
  assert.equal(f.state().ledger.revision,0);
});

test('미게시 후보의 일시 장애는 고객·정부별 대기 후 한 번만 더 검토하며 재기동으로 횟수가 늘지 않는다',async()=>{
  for(const [provider,status,delay] of [
    ['freshon','SOURCE_TIMEOUT',24],['freshon','SOURCE_NETWORK',24],['freshon','SOURCE_5XX',24],
    ['juso','PROVIDER_TIMEOUT',72],['juso','PROVIDER_UNAVAILABLE',72],
    ['juso','QUOTA_UNAVAILABLE',72],['juso','QUOTA_BLOCKED',72]
  ]){
    const candidate={source:'openaddresses'};
    const f=providerFixture([{candidate,status:'REVIEW_SAVED'}]);
    const calls=[];
    for(const h of [168,168+delay-1,168+delay,336,720]){
      await f.run(h,{onPendingAddress:async target=>{
        assert.equal(target.candidateRecheck,true);
        calls.push(h);
        await storeCoordinateReviewDecision(f.disk,{customerCode:target.code,addressHash:target.addressHash},
          {checked:[{provider,status}]},{now:()=>now+h*hour});
      }});
    }
    assert.deepEqual(calls,[168,168+delay]);
    const review=f.state().checkpoint.providerReviews.candidates.T1;
    assert.deepEqual(review.candidate,candidate);
    assert.deepEqual(review.recheck.map(row=>row.status),[status,status]);
    assert.equal(f.state().ledger.revision,0);
  }
});

test('이전 보류 이력은 입증된 일시 장애만 이행하고 승인·예약·확정 결과를 보호한다',async()=>{
  const held={candidate:{source:'openaddresses'},status:'REVIEW_SAVED',attemptedAt:now-168*hour,candidateRecheckedAt:now};
  const f=providerFixture([
    {...held,recheck:[{provider:'juso',status:'QUOTA_UNAVAILABLE',retryNotBefore:now+80*hour}]},
    {...held,recheck:[{provider:'juso',status:'NO_RESULT'}]},
    {...held,recheck:[{provider:'freshon',status:'SOURCE_AUTH_REQUIRED'}]},
    {...held,recheck:[{provider:'juso',status:'BUILDING_UNVERIFIED'}]},
    {...held,recheck:[{provider:'juso',status:'PROVIDER_TIMEOUT'}],status:'AWAITING_STAFF_MAP_VERIFICATION'},
    held
  ]);
  await f.run(79);
  await f.run(80,{reviewBacklog:false});
  assert.deepEqual(f.calls,[]);
  await f.run(80);
  assert.deepEqual(f.calls,['T1']);
  assert.equal(f.state().ledger.revision,0);
});

test('등록 우편번호와 연결된 교차주소가 새로 생긴 때만 72시간·7일 안에 보완하고 이전 예약을 보존한다',async()=>{
  const prior={checked:[{provider:'juso',status:'NO_RESULT'},{provider:'geoapify',status:'BUILDING_UNVERIFIED'}]};
  const held={candidate:{source:'openaddresses'},status:'REVIEW_SAVED'};
  const f=providerFixture([prior,held,prior,prior,prior]);
  const checkpoint=f.state().checkpoint,each=checkpoint.providerReviews.candidates;
  const original={addressHash:checkpoint.bindings.T1,credits:2,at:now};
  each.T1.jusoAttempts=[original];
  checkpoint.juso={charges:[now,now],lastAttempts:{[original.addressHash]:now}};
  const postal='12345';
  f.stores.forEach((row,i)=>{row.postalCode=i===2?'88888':postal;});
  f.stores[4].manualProtected=true;
  const catalog={canResolve:()=>false,addressLink:(road,code)=>{
    const number=road.split(' ').at(-1);
    if(code!==postal||number==='4')return null;
    return {road,lot:'경기도 오산시 가상동 '+number,postal,buildingId:number.padStart(25,'1')};
  }};
  const received=[],pending=[];
  const onPendingAddress=async target=>{
    received.push([target.code,target.candidateRecheck,target.officialSearch?.stage]);
    const attempt={addressHash:target.officialSearch.hash,credits:2,at:now+hour};
    pending.push(()=>storeCoordinateReviewDecision(f.disk,{customerCode:target.code,addressHash:target.addressHash,officialRecheck:true},
      {checked:prior.checked},{jusoAttempts:[attempt],now:()=>now+hour}));
  };
  await f.run(1,{catalog,reviewBacklog:false,onPendingAddress});
  assert.deepEqual(received,[]);
  await f.run(1,{catalog,onPendingAddress,afterProviderGroup:async()=>{for(const save of pending)await save();}});
  assert.deepEqual(received,[['T1',false,'COUNTERPART'],['T2',true,'COUNTERPART']]);
  const saved=f.state().checkpoint;
  assert.deepEqual(saved.providerReviews.candidates.T1.jusoAttempts[0],original);
  assert.equal(saved.providerReviews.candidates.T1.jusoAttempts.length,2);
  assert.equal(saved.juso.lastAttempts[original.addressHash],now);
  assert.equal(saved.juso.charges.length,6);
  assert.deepEqual(saved.providerReviews.candidates.T2.candidate,held.candidate);
  assert.equal(f.state().ledger.revision,0);
  await f.run(71,{catalog});
  assert.deepEqual(f.calls,[]);
});

test('공인 보완은 정부 대기 중 중단하며 실행당 상한과 기존 작업 여유칸을 넘지 않는다',async()=>{
  const prior={checked:[{provider:'juso',status:'NO_RESULT'},{provider:'geoapify',status:'BUILDING_UNVERIFIED'}]};
  const catalog={canResolve:()=>false,addressLink:(road,postal)=>{
    const number=road.split(' ').at(-1);
    return {road,lot:'경기도 오산시 가상동 '+number,postal,buildingId:number.padStart(25,'1')};
  }};
  const f=providerFixture(Array(9).fill(prior));
  f.stores.forEach(row=>{row.postalCode='12345';});
  f.state().checkpoint.juso={blockedUntil:now+hour};
  await f.run(0,{catalog});
  assert.deepEqual(f.calls,[]);
  await f.run(1,{catalog,providerBatchSize:3});
  assert.equal(f.calls.length,3);
  f.calls.length=0;
  await f.run(2,{catalog});
  assert.equal(f.calls.length,5);
});

test('review-only evidence is visible as a hold, never published by age, and new official evidence can still resolve',async()=>{
  const saved={candidate:{source:'openaddresses'},checked:[{provider:'geoapify',status:'REVIEW_ONLY'}],status:'REVIEW_SAVED'};
  const f=providerFixture([saved,{...saved,status:'AWAITING_STAFF_MAP_VERIFICATION'}]);
  const before=structuredClone(f.state().checkpoint.providerReviews);
  await f.run(120);
  const held=f.state().checkpoint.jobs;
  assert.equal(held.T1.reviewHold,'MANUAL_EVIDENCE_REQUIRED');
  assert.equal(held.T2.reviewHold,'AWAITING_STAFF_MAP_VERIFICATION');
  assert.deepEqual(f.state().checkpoint.providerReviews,before);
  assert.equal(f.state().ledger.revision,0);
  assert.equal(f.calls.length,0);
  const result=await f.run(144,{catalog:{
    evidenceRevision:addr=>addr===address(1)?sha('new official proof'):null,
    canResolve:addr=>addr===address(1),resolveMany:async()=>({resolve:addr=>proof(addr,37.2)})}});
  assert.equal(result.located,1);
  assert.equal(f.state().ledger.records.T1[0].point.evidenceSource,'OFFICIAL_ADDRESS_DATA');
  assert.equal(f.state().checkpoint.jobs.T1,undefined);
  assert.equal(f.calls.length,0);
});

async function tempStore(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(),'opsmap-coord-queue-'));
  t.after(() => rm(dir,{recursive:true,force:true}));
  const file = path.join(dir,'test.private.json');
  await atomicCoverageWrite(file, JSON.stringify(empty));
  const read = async () => JSON.parse(await readFile(file,'utf8'));
  return {file, read, async commit({version, ledger, checkpoint}) {
    assert.equal((await read()).version,version);
    await atomicCoverageWrite(file,JSON.stringify({version:version+1,ledger,checkpoint}));
  }};
}

test('deduplicates dated deliveries, preserves shared addresses and rejects missing identity or delivery proof', () => {
  const result = planCoordinateRecovery({stores:[store('S2',12),store('S3',12),store('S5',10),store('S7',8,{lifecycle:'INACTIVE'})],
    deliveries:[delivery(' ｓ２ ',12),delivery('S2',12,{date:'2026-12-07'}),delivery('S8',1),
      delivery('S3',13),delivery('S5',null),delivery('',12),delivery('S9',12,{finalized:false})]});
  assert.equal(result.targets.get('S2').dates.length,2);
  assert.equal(result.targets.get('S2').reason,'MISSING_REGISTRY_POINT');
  assert.equal(result.targets.get('S3').deliveryReview,'REGISTRY_ADDRESS_MISMATCH');
  assert.equal(result.targets.get('S5').deliveryReview,'DELIVERY_ADDRESS_UNVERIFIED');
  assert.equal(result.targets.get('S8').reason,'REGISTRY_CUSTOMER_NOT_FOUND');
  assert.equal(result.targets.has('S7'),false);
  assert.equal(result.targets.has('S9'),false);
  assert.equal(result.unkeyed,1);
});

test('fixed ledger survives restart and rebinds an address change without modifying the old point or manual pin', async t => {
  const disk = await tempStore(t);
  let input = sources([store('S1',10),store('S2',11,{coordinateSource:'MANUAL_PIN',lat:37,lng:127})]);
  let queries = [];
  const catalog = {async resolveMany(addresses) {
    queries.push(...addresses);
    return {resolve:addr => addresses.includes(addr) ? proof(addr,addr===address(10)?37.1:37.2) : null};
  }};
  const run = () => runCoordinateRecoveryBatch({store:disk,catalog,readInputs:async()=>input,now:()=>now});
  assert.equal((await run()).todayRecovered,1);
  assert.equal((await run()).located,2);
  assert.deepEqual(queries,[address(10)]);
  input = sources([store('S1',12,{lat:37.1,lng:127}),store('S2',13,{coordinateSource:'MANUAL_PIN',lat:37,lng:127})]);
  assert.equal((await run()).todayRecovered,2);
  const {ledger} = await disk.read();
  assert.equal(ledger.records.S1[0].point.lat,37.1);
  assert.equal(ledger.records.S1[1].point.lat,37.2);
  assert.equal(ledger.records.S2,undefined);
  assert.equal((await run()).todayRecovered,2);
  assert.deepEqual(queries,[address(10),address(12)]);
});

test('holds unchanged evidence gaps, reopens on new evidence and caps transient retries', async t => {
  const disk = await tempStore(t);
  let at = now, tries=0;
  let input = sources([store('S1',10)]);
  const negativeCatalog = {async resolveMany() {tries++; return {resolve:()=>null};}};
  const failedCatalog = {async resolveMany() {tries++; throw Object.assign(Error(),{code:'ETIMEDOUT'});}};
  const run = catalog => runCoordinateRecoveryBatch({store:disk,catalog,readInputs:async()=>input,now:()=>at});
  assert.equal((await run(negativeCatalog)).reasons.PENDING_OFFICIAL_COVERAGE,1);
  await run(negativeCatalog);
  assert.equal(tries,1);
  input = {...input,evidenceVersion:'b'.repeat(64)};
  assert.equal((await run(failedCatalog)).reasons.RETRY_PENDING,1);
  await run(failedCatalog);
  assert.equal(tries,2);
  at += 86400000;
  await run(failedCatalog);
  at += 86400000;
  assert.equal((await run(failedCatalog)).reasons.RETRY_EXHAUSTED,1);
  at += 86400000;
  await run(failedCatalog);
  assert.equal(tries,4);
});

test('registry recovery never reassigns a dated WMS proof and incomplete inputs do not commit', async t => {
  const disk = await tempStore(t);
  const input = sources([store('S1',10)],[delivery('S1',20)]);
  const catalog = {async resolveMany() {return {resolve:addr=>proof(addr,37.1)};}};
  const run = complete => runCoordinateRecoveryBatch({store:disk,catalog,readInputs:async()=>({...input,complete}),now:()=>now});
  await assert.rejects(run(false),/COORDINATE_QUEUE_INCOMPLETE/);
  assert.equal((await disk.read()).version,0);
  const result=await run(true);
  assert.equal(result.todayRecovered,1);
  assert.equal(result.reasons.REGISTRY_ADDRESS_MISMATCH,1);
  assert.equal(result.unresolved,1);
  const saved = await disk.read();
  assert(!JSON.stringify(saved.checkpoint).includes(address(10)));
});


test('a failed atomic commit leaves the old ledger and a restarted run applies the batch once', async t => {
  const disk = await tempStore(t);
  const input = sources([store('S1',10),store('S2',11)]);
  const catalog = {async resolveMany() {return {resolve:addr=>proof(addr,37.1)};}};
  const run = store => runCoordinateRecoveryBatch({store,catalog,readInputs:async()=>input,now:()=>now,batchSize:1});
  await assert.rejects(run({...disk,commit:async()=>{throw Error('CONFLICT');}}),/CONFLICT/);
  assert.equal((await disk.read()).ledger.revision,0);
  assert.equal((await run(disk)).todayRecovered,1);
  assert.equal((await run(disk)).todayRecovered,2);
  assert.equal((await run(disk)).todayRecovered,2);
  assert.equal((await disk.read()).ledger.revision,2);
});

import {reviseFixedCoordinateLedger} from '../src/fixedStoreCoordinates.js';
test('final ledger coverage is verified after the public deadline without public lookups or extra commits',async()=>{
  const f=providerFixture([{...fresh('SOURCE_TIMEOUT')}]);
  let clock=now+25*hour,calls=0,publicCalls=0;
  const result=await f.run(25,{now:()=>clock, shopReview:{deadline:clock+1,prepareDistrict:async()=>{publicCalls++;throw Error('unexpected');}},
    onPendingAddress:async target=>{
      calls++;
      const state=await f.disk.read(),stamp=new Date(clock).toISOString();
      const point={customerCode:target.code,addressHash:target.addressHash,lat:37.2,lng:127,
       coordinateSource:'BUILDING_VERIFIED',coordinateAccuracy:'BUILDING',evidenceSource:'OFFICIAL_ADDRESS_DATA',
       evidenceSha256:hex,observedAt:stamp,verifiedAt:stamp,measurementKind:'BUILDING_LOCATION'};
      await f.disk.commit({...state,ledger:reviseFixedCoordinateLedger(state.ledger,{rows:[point],expectedRevision:0,updatedAt:stamp})});
      clock+=2;
    }});
  assert.equal(calls,1); assert.equal(publicCalls,0);
  assert.equal(result.missing,1);
  assert.deepEqual(result.verification,{initialRegistered:1,initialLocated:0,entered:0,changed:0,finalVerified:1,finalRepresentative:0,initialMissing:1,publicSaved:0,sourceDeadlineReached:true,finalLedgerConnected:1,finalMissing:0,finalCheckFailed:false});
  assert.equal(f.state().version,2);
});
test('final readback failure never reports zero residual',async()=>{
 const f=providerFixture([{...fresh('SOURCE_TIMEOUT')}]);let fail=false;
 const result=await f.run(25,{shopReview:{deadline:now},store:{...f.disk,read:async()=>{if(fail)throw Error('readback');return f.disk.read();}},
 onPendingAddress:async()=>{fail=true;}});
 assert.equal(result.verification.finalMissing,null);
 assert.equal(result.verification.finalCheckFailed,true);
});
