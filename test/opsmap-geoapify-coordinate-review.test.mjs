import test from 'node:test';
import assert from 'node:assert/strict';
import {createGeoapifyCoordinateReview} from '../src/opsmapGeoapifyCoordinateReview.js';

const config={OPSMAP_GEOAPIFY_RECOVERY_ENABLED:'1',OPSMAP_GEOAPIFY_FREE_PLAN_CONFIRMED:'1',
  OPSMAP_GEOAPIFY_API_KEY:'test-only',OPSMAP_GEOAPIFY_DAILY_LIMIT:'10'};
const input={address:'경기도 오산시 경기대로 1',postcode:'18101',newOrChanged:true};
const building={country_code:'kr',result_type:'building',housenumber:'1',postcode:'18101',
  formatted:'경기도 오산시 경기대로 1, 대한민국',lat:37.1,lon:127.1,
  rank:{match_type:'full_match'},datasource:{sourcename:'openstreetmap',
    attribution:'OpenStreetMap contributors',license:'ODbL'}};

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
  assert.deepEqual(seen,[{provider:'geoapify',day:'2026-12-09',dailyLimit:10,credits:1}]);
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
