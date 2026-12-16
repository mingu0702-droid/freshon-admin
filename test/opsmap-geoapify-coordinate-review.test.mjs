import test from 'node:test';
import assert from 'node:assert/strict';
import {GEOAPIFY_BUILDING_EVIDENCE,createFixedCoordinateResolver} from '../src/fixedStoreCoordinates.js';
import {coordinateAddressHash} from '../src/opsmap-abc/opsmapAutoCoordinates.js';
import {syncDigest} from '../src/opsmapSyncGeneration.js';
import {createGeoapifyCoordinateReview,selectGeoapifyBuilding,createGeoapifyCheckpointQuota,storeCoordinateReviewDecision} from '../src/opsmapGeoapifyCoordinateReview.js';

const config={OPSMAP_GEOAPIFY_RECOVERY_ENABLED:'1',OPSMAP_GEOAPIFY_FREE_PLAN_CONFIRMED:'1',
  OPSMAP_GEOAPIFY_API_KEY:'test-only',OPSMAP_GEOAPIFY_DAILY_LIMIT:'10'};
const input={address:'경기도 오산시 경기대로 1',postcode:'18101',newOrChanged:true};
const building={country_code:'kr',result_type:'building',housenumber:'1',postcode:'18101',
  formatted:'경기도 오산시 경기대로 1, 대한민국',lat:37.1,lon:127.1,
  rank:{match_type:'full_match',confidence:1},datasource:{sourcename:'openstreetmap',
    attribution:'OpenStreetMap contributors',license:'ODbL'}};

test('검증 기준을 유지하면서 확인된 보완 실패 요인만 남긴다',()=>{
  for(const [patch,reason] of [
    [{result_type:'suburb'},'NOT_KOREAN_BUILDING'],
    [{rank:{...building.rank,confidence:0.949}},'LOW_BUILDING_CONFIDENCE'],
    [{postcode:'18102'},'POSTCODE_MISMATCH'],
    [{datasource:{}},'SOURCE_UNVERIFIED'],
    [{lon:0},'POINT_INVALID'],
    [{housenumber:'2'},'ROAD_OR_DISTRICT_MISMATCH']
  ]){
    const r=selectGeoapifyBuilding([{...building,...patch}],input.address,input.postcode);
    assert.deepEqual(r,{status:'BUILDING_UNVERIFIED',candidate:null,reason});
  }
  assert.equal(selectGeoapifyBuilding([],input.address,input.postcode).reason,'NO_RESULT');
  assert.equal(selectGeoapifyBuilding([{}, {...building,lon:0}],input.address,input.postcode).reason,'MIXED_REJECTIONS');
  assert.equal(selectGeoapifyBuilding([{},building],input.address,input.postcode).status,'REVIEW_ONLY');
});
test('Geoapify stays disabled unless a free plan and durable quota are configured',()=>{
  assert.equal(createGeoapifyCoordinateReview({env:config,quota:{durable:false,reserve(){}}}),null);
  assert.equal(createGeoapifyCoordinateReview({env:{...config,OPSMAP_GEOAPIFY_DAILY_LIMIT:'3001'},
    quota:{durable:true,reserve(){}}}),null);
});
test('never charges for existing, unchanged or already-located addresses', async()=>{
  const review=createGeoapifyCoordinateReview({env:config,quota:{durable:true,reserve(){assert.fail('unexpected charge');}},
    fetchImpl(){assert.fail('unexpected search');}});
  for(const i of [{...input,alreadyVerified:true},{...input,newOrChanged:false},{...input,officialPoint:{lat:37.1}}])
    assert.equal((await review(i)).status,'NOT_ELIGIBLE');
});
test('requires a budget reservation and returns an attributed review candidate', async()=>{
  const seen=[];
  const review=createGeoapifyCoordinateReview({env:config,quota:{durable:true,reserve(data){seen.push(data);return true;}},
    now:()=>Date.parse('2026-12-08T15:00:00Z'),
    fetchImpl(url){assert.equal(url.origin,'https://api.geoapify.com');assert.equal(url.searchParams.get('filter'),'countrycode:kr');
      assert.equal(url.searchParams.get('text'),input.address);return Response.json({results:[building]});}});
  const result=await review(input);
  assert.equal(seen.length,1);
  const {addressHash,...request}=seen[0];
  assert.match(addressHash,/^[a-f0-9]{64}$/);
  assert.deepEqual(request,{provider:'geoapify',day:'2026-12-09',dailyLimit:10,credits:1});
  assert.equal(result.status,'REVIEW_ONLY');
  assert.equal(result.candidate.providerAttribution,'Geoapify');
  assert.equal(result.candidate.license,'ODbL');
});
test('holds differing buildings and stops subsequent requests after 429',async()=>{
  const reserve=()=>true;
  const review=createGeoapifyCoordinateReview({env:config,quota:{durable:true,reserve},
    fetchImpl:()=>Response.json({results:[building,{...building,lat:37.2}]})});
  assert.equal((await review(input)).status,'MULTIPLE_BUILDINGS');
  let calls=0;
  const blocked=createGeoapifyCoordinateReview({env:config,quota:{durable:true,reserve},
    fetchImpl(){calls++;return new Response(null,{status:429});}});
  assert.equal((await blocked(input)).status,'REQUEST_BLOCKED');
  assert.equal((await blocked(input)).status,'REQUEST_BLOCKED');
  assert.equal(calls,1);
});

test('accepts the Korean number-first form and rejects administrative or verified-point conflicts',()=>{
  const reversed={...building,formatted:'1 경기대로, 오산시, 경기도, 18101, 대한민국'};
  assert.equal(selectGeoapifyBuilding([reversed],input.address,input.postcode).status,'REVIEW_ONLY');
  assert.equal(selectGeoapifyBuilding([{...reversed,formatted:reversed.formatted.replace('오산시','화성시')}],
    input.address,input.postcode).status,'BUILDING_UNVERIFIED');
  assert.equal(selectGeoapifyBuilding([reversed],input.address,input.postcode,{protectedPoint:{lat:37.2,lng:127.1}}).status,
    'EXISTING_POINT_CONFLICT');
});

test('durable reservations prevent repeated spend across KST midnight and retain attribution',async()=>{
  let at=Date.parse('2026-12-08T14:59:30Z');
  const addressHash='a'.repeat(64);
  let state={version:'v1',ledger:{unchanged:true},checkpoint:{bindings:{S100:addressHash}}};
  const store={async read(){return structuredClone(state);},async commit(value){
    assert.equal(value.version,state.version);
    assert.deepEqual(value.ledger,{unchanged:true});
    state={...value,version:value.version+'x'};
  }};
  const request={provider:'geoapify',day:'2026-12-08',dailyLimit:1,credits:1,addressHash};
  const quota=createGeoapifyCheckpointQuota(store,{now:()=>at});
  assert.equal(await quota.reserve(request),true);
  at+=60_000;
  assert.equal(await quota.reserve({...request,day:'2026-12-09',addressHash:'b'.repeat(64)}),false);
  assert.equal(await quota.reserve({...request,day:'2026-12-09',dailyLimit:5}),false);
  const candidate={...selectGeoapifyBuilding([building],input.address,input.postcode),checked:[{provider:'geoapify',status:'REVIEW_ONLY'}]};
  assert.equal((await storeCoordinateReviewDecision(store,{customerCode:'S100',addressHash},candidate)).status,'REVIEW_SAVED');
  assert.equal(state.checkpoint.providerReviews.candidates.S100.candidate.license,'ODbL');
  assert.equal(state.checkpoint.providerReviews.candidates.S100.candidate.providerAttribution,'Geoapify');
  assert.equal((await storeCoordinateReviewDecision(store,{customerCode:'S100',addressHash:'b'.repeat(64)},candidate)).status,
    'ADDRESS_CHANGED_BEFORE_REVIEW_SAVE');
});

test('an approved Geoapify building is stored under its own provenance and exact address',async()=>{
  const addressHash=coordinateAddressHash(input.address);
  const seed={schema:'opsmap-fixed-store-coordinates-v1',revision:0,records:{}};
  const empty={...seed,sha256:syncDigest(seed)};
  const customer={customerCode:'S100',lifecycle:'ACTIVE',addressHash,basicAddress:input.address,postcode:input.postcode};
  let state={version:'v1',ledger:empty,checkpoint:{bindings:{S100:addressHash}}};
  const store={read:async()=>structuredClone(state),commit:async next=>{
    assert.equal(next.version,state.version);
    state={...next,version:state.version+'x'};
  }};
  const licensed={...building,datasource:{...building.datasource,license:'Open Database License'}};
  const result={...selectGeoapifyBuilding([licensed],input.address,input.postcode),
    checked:[{provider:'geoapify',status:'REVIEW_ONLY'}]};
  assert.equal((await storeCoordinateReviewDecision(store,customer,result)).status,'REVIEW_SAVED');
  assert.equal((await storeCoordinateReviewDecision(store,{...customer,postcode:'18102'},result,
    {publishGeoapify:true})).status,'REVIEW_SAVED');
  assert.equal(state.ledger.revision,0);
  assert.equal((await storeCoordinateReviewDecision(store,customer,result,{publishGeoapify:true})).status,
    'AWAITING_STAFF_MAP_VERIFICATION');
  assert.equal(createFixedCoordinateResolver(state.ledger).get(customer.customerCode,addressHash).evidenceSource,
    GEOAPIFY_BUILDING_EVIDENCE);
  assert.equal((await storeCoordinateReviewDecision(store,customer,{...result,candidate:{...result.candidate,lat:37.4}},
    {publishGeoapify:true})).status,'REVIEW_SAVED');
  assert.equal(state.ledger.revision,1);
  assert.equal(createFixedCoordinateResolver(state.ledger).get(customer.customerCode,addressHash).lat,building.lat);
});

test('ministry reservation persists across a worker restart and saving its result does not charge twice',async()=>{
  const at=Date.parse('2026-12-08T13:00:00Z');
  const addressHash='a'.repeat(64);
  let state={version:'v1',ledger:{unchanged:true},checkpoint:{bindings:{S100:addressHash}}};
  const store={async read(){return structuredClone(state);},async commit(value){
    assert.equal(value.version,state.version);
    assert.deepEqual(value.ledger,{unchanged:true});
    state={...value,version:value.version+'x'};
  }};
  const request={provider:'juso',dailyLimit:Number.MAX_SAFE_INTEGER,credits:2,addressHash};
  assert.equal(await createGeoapifyCheckpointQuota(store,{now:()=>at,source:'juso'}).reserve(request),true);
  assert.equal(await createGeoapifyCheckpointQuota(store,{now:()=>at+1000,source:'juso'}).reserve(request),false);
  const observation={checked:[{provider:'juso',status:'PROVIDER_TIMEOUT'}]};
  await storeCoordinateReviewDecision(store,{customerCode:'S100',addressHash},observation,{
    now:()=>at+1000,jusoAttemptsReserved:true,jusoAttempts:[{addressHash,credits:2,at:at+100}]});
  assert.equal(state.checkpoint.juso.charges.length,2);
  assert.equal(state.checkpoint.providerReviews.candidates.S100.jusoAttempts.length,1);
});
