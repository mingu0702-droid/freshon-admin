import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {createJusoCoordinateReview} from '../src/opsmapJusoCoordinateReview.js';
import {createGeoapifyCoordinateReview} from '../src/opsmapGeoapifyCoordinateReview.js';
import {reviewCoordinateSources} from '../src/opsmapCoordinateProviderChain.js';
import {definitiveJusoReview} from '../src/opsmapCoordinateRecoveryQueue.js';
import {officialAddressKey} from '../src/opsmapOfficialAddressLookup.js';

// Load only the collector's two eligibility wrappers. Never execute its CLI,
// populate a real credentials object or open the live checkpoint.
const source = readFileSync(new URL('../scripts/run-stage-coordinate-recovery.mjs', import.meta.url), 'utf8');
function wrapper(start, end, context) {
  const from = source.indexOf('const ' + start + '=');
  const to = source.indexOf(end, from);
  assert.ok(from >= 0 && to > from);
  return runInNewContext(source.slice(from, to) + '\n' + start, context);
}

const address = '경기도 오산시 합성로 11';
const postcode = '18101';
const exact = {roadAddrPart1:address, jibunAddr:'경기도 오산시 합성동 3', zipNo:postcode,
  admCd:'1'.repeat(10), rnMgtSn:'2'.repeat(12), udrtYn:'0', buldMnnm:'11', buldSlno:'0', bdMgtSn:'3'.repeat(25)};
const building = {country_code:'kr',result_type:'building',housenumber:'11',postcode,
  formatted:address + ', 대한민국',lat:37.1,lon:127.1,rank:{match_type:'full_match',confidence:1},
  datasource:{sourcename:'openstreetmap',attribution:'OpenStreetMap contributors',license:'ODbL'}};
const reply = (rows,total=rows.length) => Response.json({results:{common:{errorCode:'0',totalCount:total},juso:rows}});

async function exercise({respond=()=>reply([]), jusoAllowed=true, geoAllowed=true, result=building,
  backlog=true, fullRecovery=true, input={}}={}) {
  const env = {
    OPSMAP_COORDINATE_EXTERNAL_ADDRESS_TRANSFER_APPROVED:'1', OPSMAP_JUSO_RECOVERY_ENABLED:'1',
    OPSMAP_JUSO_FREE_QUOTA_CONFIRMED:'1', OPSMAP_JUSO_DAILY_LIMIT:'10', OPSMAP_JUSO_COORDINATE_CRS:'EPSG:5179',
    OPSMAP_JUSO_ADDRESS_API_KEY:'fixture', OPSMAP_JUSO_COORDINATE_API_KEY:'fixture',
    OPSMAP_GEOAPIFY_FREE_PLAN_CONFIRMED:'1', OPSMAP_GEOAPIFY_RECOVERY_ENABLED:'1',
    OPSMAP_GEOAPIFY_API_KEY:'fixture', OPSMAP_GEOAPIFY_DAILY_LIMIT:'10',
    OPSMAP_COORDINATE_EXISTING_BACKLOG_APPROVED:backlog?'1':'0'
  };
  const calls={juso:0, geo:0, reserve:0};
  const juso=await createJusoCoordinateReview({env,quota:{durable:true,reserve:()=>jusoAllowed},
    transform:()=>[127.1,37.1],fetchImpl:async()=>respond(++calls.juso)});
  const geoapify=createGeoapifyCoordinateReview({env,
    quota:{durable:true,reserve(){ calls.reserve++;return geoAllowed; }},
    fetchImpl:async()=>{ calls.geo++;return Response.json({results:[result]}); }});
  assert.equal(typeof juso,'function');
  assert.equal(typeof geoapify,'function');
  const government=wrapper('reviewJuso','let kakao=',{juso,fullRecovery,officialAddressKey,
    attemptsByCode:new Map(),jusoResults:{},jusoReviewMemo:new Map()});
  const fallback=wrapper('reviewGeoapify','const providers=',{env,geoapify,fullRecovery,definitiveJusoReview});
  const review=await reviewCoordinateSources({address,postcode,newOrChanged:false,...input},
    [['juso',government],['geoapify',fallback]]);
  return {calls,review};
}

for (const [total,rows,countStatus] of [[11,Array(10).fill(exact),'FIRST_PAGE_ONLY'],
  [2,[exact],'ROW_COUNT_MISMATCH'],[null,[],'INVALID_TOTAL'],[11,[exact],'OVER_LIMIT'],[1,null,'MISSING_ROWS']]) {
  test('정부 검색 응답 건수 판별 · '+countStatus,async()=>{
    const {calls,review}=await exercise({respond:()=>reply(rows,total),geoAllowed:false});
    assert.equal(calls.juso,1);
    assert.deepEqual(review.checked[0],{provider:'juso',status:'NON_UNIQUE_RESULT',countStatus,countStage:'ADDRESS'});
    assert.equal(review.candidate,undefined);
  });
}

test('주소 응답 중복과 실제 출입구 복수는 구분한다',async()=>{
  const entrance={...exact,entX:'1000000',entY:'2000000'};
  const {calls,review}=await exercise({respond:n=>reply(n===1?[exact,exact]:[entrance,{...entrance,entY:'2000001'}]),geoAllowed:false});
  assert.equal(calls.juso,2);
  assert.equal(review.checked[0].status,'COORDINATE_IDENTITY_UNVERIFIED');
  assert.equal(review.candidate,undefined);
});
test('주소 후보 중 식별자 누락 행이 섞이면 다른 행을 임의로 채택하지 않는다',async()=>{
  const {calls,review}=await exercise({respond:()=>reply([exact,{...exact,bdMgtSn:''}]),geoAllowed:false});
  assert.equal(calls.juso,1);
  assert.equal(review.checked[0].reason,'BUILDING_IDENTITY_INCOMPLETE');
  assert.equal(review.candidate,undefined);
});
test('좌표 응답 건수 차이는 주소 응답과 별도로 남긴다',async()=>{
  const {review}=await exercise({respond:n=>n===1?reply([exact]):reply([],1),geoAllowed:false});
  assert.equal(review.checked[0].countStage,'COORDINATE');
  assert.equal(review.checked[0].countStatus,'ROW_COUNT_MISMATCH');
  assert.equal(review.candidate,undefined);
});
test('행정구역 명칭과 숫자 도로명 구분 기호만 다르고 건물과 우편번호가 같은 경우',async()=>{
  const input={address:'전남광주 나주시 합성3.1로 11'};
  const match={...exact,roadAddrPart1:'전남광주통합특별시 나주시 합성3·1로 11',jibunAddr:'전남광주통합특별시 나주시 합성동 3'};
  const {review,calls}=await exercise({input,respond:n=>reply([n===1?match:{...match,entX:'1000000',entY:'2000000'}])});
  assert.equal(review.candidate?.source,'juso');
  assert.equal(calls.geo,0);
  assert.notEqual(officialAddressKey(input.address),officialAddressKey(match.roadAddrPart1));
  for (const roadAddrPart1 of ['전남 나주시 합성31로 11','전남 나주시 합성3·1로 11-2','전남 순천시 합성3·1로 11']) {
    const no=await exercise({input,respond:()=>reply([{...match,roadAddrPart1}]),geoAllowed:false});
    assert.equal(no.calls.juso,1);
    assert.equal(no.review.candidate,undefined);
  }
});

for(const [status,reason,respond,allowed] of [
  ['NO_RESULT',null,()=>reply([]),true],
  ['NON_UNIQUE_RESULT',null,()=>reply([exact],2),true],
  ['BUILDING_UNVERIFIED','BUILDING_NUMBER_MISMATCH',()=>reply([{...exact,roadAddrPart1:'경기도 오산시 합성로 12'}]),true],
  ['BUILDING_UNVERIFIED','POSTCODE_MISMATCH',()=>reply([{...exact,zipNo:'18102'}]),true],
  ['BUILDING_UNVERIFIED','MULTIPLE_BUILDING_MATCHES',()=>reply([exact,{...exact,bdMgtSn:'4'.repeat(25)}]),true],
  ['PROVIDER_TIMEOUT',null,()=>{throw new DOMException('simulated','TimeoutError');},false],
  ['PROVIDER_UNAVAILABLE',null,()=>new Response(null,{status:503}),false],
  ['QUOTA_BLOCKED','HTTP_429',()=>new Response(null,{status:429}),false],
  ['QUOTA_UNAVAILABLE',null,null,false]
]) {
  for(const newOrChanged of [false,true]) {
    test('Geoapify after Juso '+(reason||status)+' for '+(newOrChanged?'new or changed':'approved backlog'),async()=>{
      const {calls,review}=await exercise({respond,jusoAllowed:!!respond,input:{newOrChanged}});
      const eligible=newOrChanged||allowed;
      assert.equal(review.checked[0].status,status);
      assert.equal(review.checked[0].reason,reason??undefined);
      assert.deepEqual(calls,{juso:status==='NO_RESULT'?2:Number(!!respond),geo:Number(eligible),reserve:Number(eligible)});
      assert.equal(review.checked[1].status,eligible?'REVIEW_ONLY':'NOT_ELIGIBLE');
      assert.equal(review.status,eligible?'REVIEW_ONLY':'NO_VERIFIED_CANDIDATE');
    });
  }
}

test('a valid ministry entrance ends the chain before a Geoapify reservation',async()=>{
  const {calls,review}=await exercise({respond:n=>reply([n===1?exact:{...exact,entX:'1000000',entY:'2000000'}])});
  assert.deepEqual(calls,{juso:2,geo:0,reserve:0});
  assert.equal(review.candidate.source,'juso');
  assert.equal(review.checked.length,1);
});

test('a definitive prior ministry check skips a repeat request and still requires both approvals',async()=>{
  for(const [backlog,fullRecovery] of [[true,true],[false,true],[true,false]]) {
    const input={priorJuso:{provider:'juso',status:'NO_RESULT'}};
    const {calls,review}=await exercise({input,backlog,fullRecovery});
    const eligible=backlog&&fullRecovery;
    assert.deepEqual(calls,{juso:0,geo:Number(eligible),reserve:Number(eligible)});
    assert.equal(review.checked[1].status,eligible?'REVIEW_ONLY':'NOT_ELIGIBLE');
  }
});

test('a refused fallback reservation cannot issue a request',async()=>{
  const {review,calls}=await exercise({geoAllowed:false});
  assert.deepEqual(calls,{juso:2,geo:0,reserve:1});
  assert.equal(review.checked[1].status,'QUOTA_UNAVAILABLE');
  assert.equal(review.status,'NO_VERIFIED_CANDIDATE');
});

test('a fallback result with conflicting evidence cannot produce a candidate',async()=>{
  for(const delta of [{postcode:'18102'},{housenumber:'12'},{formatted:'경기도 다른시 합성로 11'},{result_type:'postcode'}]){
    const {review,calls}=await exercise({result:{...building,...delta}});
    assert.deepEqual(calls,{juso:2,geo:1,reserve:1});
    assert.equal(review.checked[1].status,'BUILDING_UNVERIFIED');
    assert.equal(review.status,'NO_VERIFIED_CANDIDATE');
    assert.equal(review.candidate,undefined);
  }
});
