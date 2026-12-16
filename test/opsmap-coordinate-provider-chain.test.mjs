import assert from 'node:assert/strict';
import test from 'node:test';
import {createJusoCoordinateReview,JUSO_COORDINATE_SOURCE} from '../src/opsmapJusoCoordinateReview.js';
import {reviewCoordinateSources,recoveryCustomerFetch,recoveryCustomerFailure} from '../src/opsmapCoordinateProviderChain.js';
import {storeCoordinateReviewDecision} from '../src/opsmapGeoapifyCoordinateReview.js';
import {createFixedCoordinateResolver} from '../src/fixedStoreCoordinates.js';
import {coordinateAddressHash} from '../src/opsmap-abc/opsmapAutoCoordinates.js';
import {syncDigest} from '../src/opsmapSyncGeneration.js';

const env={OPSMAP_COORDINATE_EXTERNAL_ADDRESS_TRANSFER_APPROVED:'1',OPSMAP_JUSO_RECOVERY_ENABLED:'1',
  OPSMAP_JUSO_FREE_QUOTA_CONFIRMED:'1',OPSMAP_JUSO_COORDINATE_CRS:'EPSG:5179',OPSMAP_JUSO_DAILY_LIMIT:'100',
  OPSMAP_JUSO_ADDRESS_API_KEY:'address-fixture',OPSMAP_JUSO_COORDINATE_API_KEY:'coordinate-fixture'};
const input={address:'경기도 오산시 경기대로 1',postcode:'18101',verifiedLotAddress:'경기도 오산시 오산동 3'};
test('only bounded quota evidence and allowlisted reasons reach the checkpoint',async()=>{
  const retryNotBefore=Date.UTC(2026,11,18);
  for(const [provider,status,reason] of [
    ['juso','QUOTA_UNAVAILABLE','SAME_ADDRESS_COOLDOWN'],
    ['geoapify','QUOTA_UNAVAILABLE','INTERNAL_DAILY_LIMIT'],
    ['geoapify','REQUEST_BLOCKED','HTTP_429'],
    ['juso','QUOTA_BLOCKED','PROVIDER_BACKOFF']
  ]){
    const result=await reviewCoordinateSources(input,[[provider,()=>({status,reason,retryNotBefore,extra:true})]]);
    assert.deepEqual(result.checked,[{provider,status,reason,retryNotBefore}]);
  }
  for(const invalid of [Infinity,-1,0,1.1,'text',{},Number.MAX_SAFE_INTEGER]){
    const result=await reviewCoordinateSources(input,[['juso',()=>({status:'QUOTA_UNAVAILABLE',reason:'UNRECOGNIZED',retryNotBefore:invalid})]]);
    assert.deepEqual(result.checked,[{provider:'juso',status:'QUOTA_UNAVAILABLE'}]);
  }
  const result=await reviewCoordinateSources(input,[['delivery',()=>({status:'REQUEST_BLOCKED',reason:'HTTP_429',retryNotBefore})]]);
  assert.deepEqual(result.checked,[{provider:'delivery',status:'REQUEST_BLOCKED'}]);
});
test('customer transport distinguishes transient failures without modifying login or retrying a request',async()=>{
  for(const [outcome,status] of [
    [new Response(null,{status:503}),'SOURCE_5XX'],
    [new DOMException('','TimeoutError'),'SOURCE_TIMEOUT'],
    [Object.assign(Error(),{cause:{code:'ECONNRESET'}}),'SOURCE_NETWORK'],
    [new Response(null,{status:403}),'SOURCE_AUTH_REQUIRED'],
    [new Response(null,{status:429}),'SOURCE_RATE_LIMITED'],
    [Error('unexpected'),'SOURCE_UNAVAILABLE']
  ]){
    let calls=0;
    const fetchCustomer=recoveryCustomerFetch(async()=>{
      calls++;
      if(outcome instanceof Error)throw outcome;
      return outcome;
    });
    await assert.rejects(fetchCustomer(),error=>recoveryCustomerFailure(error)===status);
    assert.equal(calls,1);
  }
  for(const response of [new Response(null,{status:401}),new Response(null,{status:302}),
      new Response(null,{status:503,headers:{'content-type':'text/html'}}),Response.json({})]){
    assert.equal(await recoveryCustomerFetch(async()=>response)(),response);
  }
  assert.equal(recoveryCustomerFailure(Error('SOURCE_5XX')),'SOURCE_UNAVAILABLE');
  assert.equal(recoveryCustomerFailure(Object.assign(Error(),{code:'NATIONAL_REGISTRY_AUTH_REQUIRED'})),'SOURCE_AUTH_REQUIRED');
});
const exact={roadAddrPart1:input.address,jibunAddr:input.verifiedLotAddress,zipNo:'18101',admCd:'1234567890',
  rnMgtSn:'123456789012',udrtYn:'0',buldMnnm:'1',buldSlno:'0',bdMgtSn:'1234567890123456789012345'};
function result(rows) {
  return Response.json({results:{common:{errorCode:'0',totalCount:String(rows.length)},juso:rows}});
}
test('pending ministry approval or quota keeps both services off', async()=>{
  assert.equal(await createJusoCoordinateReview({env:{...env,OPSMAP_COORDINATE_EXTERNAL_ADDRESS_TRANSFER_APPROVED:'0'},
    quota:{durable:true,reserve(){assert.fail();}}}),null);
  const lookup=await createJusoCoordinateReview({env,quota:{durable:true,reserve:()=>false},
    transform(){assert.fail();},fetchImpl(){assert.fail();}});
  assert.equal((await lookup(input)).status,'QUOTA_UNAVAILABLE');
});
test('ministry adapter verifies postcode, lot, building identity and coordinate axes', async()=>{
  const requests=[];
  const lookup=await createJusoCoordinateReview({env,
    quota:{durable:true,reserve(request){assert.equal(request.credits,2);return true;}},
    transform(x,y){assert.deepEqual([x,y],[1000000,2000000]);return [127.5,38];},
    async fetchImpl(url,options){
      assert(!url.includes('fixture'));
      requests.push([new URL(url).pathname,options.body.get('admCd')]);
      return requests.length===1?result([exact]):result([{...exact,entX:'1000000',entY:'2000000'}]);
    }});
  const point=await lookup(input);
  assert.deepEqual(requests,[['/addrlink/addrLinkApi.do',null],['/addrlink/addrCoordApi.do',exact.admCd]]);
  assert.equal(point.status,'REVIEW_ONLY');
  assert.equal(point.candidate.buildingId,exact.bdMgtSn);
  assert.equal(point.candidate.lat,38);
  assert.equal(point.candidate.lng,127.5);
});
test('conflicting lot does not send a coordinate request', async()=>{
  let calls=0;
  const lookup=await createJusoCoordinateReview({env,quota:{durable:true,reserve:()=>true},
    transform(){assert.fail();},fetchImpl(){calls++;return result([exact]);}});
  assert.deepEqual(await lookup({...input,verifiedLotAddress:'경기도 오산시 오산동 9'}),
    {status:'BUILDING_UNVERIFIED',reason:'PARCEL_MISMATCH'});
  assert.equal(calls,1);
});
test('the chain stops after a verified candidate and keeps read-only corroboration out of points',async()=>{
  const first=await reviewCoordinateSources(input,[['juso',()=>({status:'REVIEW_ONLY',candidate:{lat:38,lng:127.5}})],
    ['geoapify',()=>assert.fail('lower-priority provider called')]]);
  assert.equal(first.checked.length,1);
  const second=await reviewCoordinateSources(input,[['juso',null],['geoapify',()=>({status:'NO_RESULT'})],
    ['kakao',()=>({status:'KAKAO_REQUEST_ONLY_MATCH',candidate:{lat:38,lng:127.5}})],
    ['delivery',()=>({status:'DELIVERY_ACTIVITY_CONFIRMED_NO_COORDINATE'})]]);
  assert.equal(second.status,'NO_VERIFIED_CANDIDATE');
  assert.equal(second.checked.length,4);
  assert.equal(second.candidate,undefined);
});

test('a confirmed ministry entrance uses the common ledger only after publishing approval',async()=>{
  const code='S100', hash=coordinateAddressHash(input.address);
  const empty={schema:'opsmap-fixed-store-coordinates-v1',revision:0,records:{}};
  let state={version:'v1',ledger:{...empty,sha256:syncDigest(empty)},checkpoint:{bindings:{[code]:hash}}};
  const store={async read(){return structuredClone(state);},async commit(value){state={...value,version:'v2'};}};
  const customer={customerCode:code,addressHash:hash,basicAddress:input.address,lifecycle:'ACTIVE'};
  const verified={status:'REVIEW_ONLY',checked:[{provider:'juso',status:'REVIEW_ONLY'}],candidate:{
    source:'juso',sourceUrl:JUSO_COORDINATE_SOURCE,measurementKind:'BUILDING_ENTRANCE',buildingId:exact.bdMgtSn,
    canonicalRoad:exact.roadAddrPart1,canonicalLot:exact.jibunAddr,lat:38,lng:127.5}};
  assert.equal((await storeCoordinateReviewDecision(store,customer,verified)).status,'REVIEW_SAVED');
  assert.equal(state.ledger.revision,0);
  assert.equal((await storeCoordinateReviewDecision(store,customer,verified,{publishJuso:true})).status,
    'AWAITING_STAFF_MAP_VERIFICATION');
  assert.equal(createFixedCoordinateResolver(state.ledger).get(code,hash).sourceDataset,JUSO_COORDINATE_SOURCE);
  assert.equal((await storeCoordinateReviewDecision(store,customer,{...verified,candidate:{...verified.candidate,lat:37.9}},
    {publishJuso:true})).status,'REVIEW_SAVED');
  assert.equal(createFixedCoordinateResolver(state.ledger).get(code,hash).lat,38);
  const moved='경기도 오산시 경기대로 11';
  const movedHash=coordinateAddressHash(moved);
  state.checkpoint.bindings[code]=movedHash;
  const current={...customer,addressHash:movedHash,basicAddress:moved};
  const movedReview={...verified,candidate:{...verified.candidate,canonicalRoad:moved,lat:37.9}};
  assert.equal((await storeCoordinateReviewDecision(store,current,movedReview,
    {publishJuso:true,rebindCurrentAddress:true})).status,'AWAITING_STAFF_MAP_VERIFICATION');
  assert.equal(createFixedCoordinateResolver(state.ledger).get(code,movedHash).lat,37.9);
  assert.equal(state.ledger.records[code][0].point.addressHash,hash);
  assert.equal(state.ledger.records[code][0].point.lat,38);
});

test('the ministry review distinguishes a wrong building number from a stale postcode',async()=>{
  for(const [row,reason] of [[{...exact,roadAddrPart1:input.address+'1'},'BUILDING_NUMBER_MISMATCH'],
    [{...exact,zipNo:'18102'},'POSTCODE_MISMATCH']]){
    const lookup=await createJusoCoordinateReview({env,quota:{durable:true,reserve:()=>true},
      transform(){assert.fail();},fetchImpl(url){assert.ok(url.endsWith('/addrLinkApi.do'));return result([row]);}});
    assert.deepEqual(await lookup(input),{status:'BUILDING_UNVERIFIED',reason});
  }
});

test('parcel fallback is charged separately and still proves the original road address',async()=>{
  const credits=[];
  const lookup=await createJusoCoordinateReview({env,quota:{durable:true,reserve({credits:n}){credits.push(n);return true;}},
    transform:()=>[127.5,38],fetchImpl(url,{body}){
      if(url.endsWith('/addrCoordApi.do'))return result([{...exact,entX:'1000000',entY:'2000000'}]);
      return result(body.get('keyword')===input.verifiedLotAddress?[exact]:[]);
    }});
  assert.equal((await lookup(input)).status,'REVIEW_ONLY');
  assert.deepEqual(credits,[2,1]);
});

test('approved provider mode can use the free API without writing a reservation',async()=>{
  const attempts=[];
  const lookup=await createJusoCoordinateReview({env:{...env,OPSMAP_JUSO_DAILY_LIMIT:'provider'},
    allowRequest:()=>true,transform:()=>[127.5,38],fetchImpl(url){
      return url.endsWith('/addrCoordApi.do')?result([{...exact,entX:'1000000',entY:'2000000'}]):result([exact]);
    }});
  assert.equal((await lookup({...input,onAttempt:hash=>attempts.push(hash)})).status,'REVIEW_ONLY');
  assert.equal(attempts.length,1);
});
