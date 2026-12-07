import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import test from 'node:test';
import {administrativeInstitutionQuery,matchAdministrativeAreas} from '../src/opsmap-abc/administrativePlaceSearch.js';
import {createKakaoCoordinateConnection,createKakaoGeocodeLedger} from '../src/opsmap-abc/kakaoCoordinateConnection.js';
import {createMemoryCoordinateStore} from '../src/opsmap-abc/opsmapCoordinateIngestion.js';

const lookup = {mode:'interactive-place'};
const office = (name,address,category='PO3') => ({
  place_name:name,address_name:address,category_group_code:category,x:'127.01',y:'37.51',phone:'fixture-only phone'
});

function connection(documents=[]){
  const key='a'.repeat(32);
  const env={KAKAO_REST_API_KEY:key,KAKAO_MAP_APP_ID:'1464792',
    OPSMAP_KAKAO_REST_KEY_SHA256:createHash('sha256').update(key).digest('hex'),
    OPSMAP_KAKAO_FREE_QUOTA_VERIFIED:'1',OPSMAP_KAKAO_PAID_API_DISABLED:'1',
    OPSMAP_KAKAO_KEYWORD_FREE_QUOTA_VERIFIED:'1',OPSMAP_KAKAO_GEOCODING_ENABLED:'1'};
  const ledger=createKakaoGeocodeLedger();
  ledger.diagnosticPassed=true;
  const store={...createMemoryCoordinateStore(ledger),durable:true};
  const calls=[];
  const service=createKakaoCoordinateConnection({env,store,fetchImpl:async url=>{
    calls.push(url);
    return Response.json({documents,meta:{is_end:true}});
  }});
  return {service,calls,store};
}

test('same-name city, metro, and township remain distinct when no requested alias resolves them',()=>{
  assert.deepEqual(matchAdministrativeAreas('광주').map(area=>area.label),['광주광역시','경기도 광주시']);
  assert.deepEqual(matchAdministrativeAreas('파주').map(area=>area.label),['경기도 파주시','경기도 파주시 파주읍']);
  assert.deepEqual(matchAdministrativeAreas('경기 파주시').map(area=>area.label),['경기도 파주시']);
});

test('administrative directory resolves shorthand and exact parent-qualified names',()=>{
  for(const [term,label,officeName] of [
    ['부산','부산광역시','부산광역시청'],
    ['진접','경기도 남양주시 진접읍','진접오남행정복지센터'],
    ['진접읍사무소','경기도 남양주시 진접읍','진접오남행정복지센터'],
    ['울진군','경상북도 울진군','울진군청'],
    ['울진읍','경상북도 울진군 울진읍','울진읍행정복지센터'],
    ['오산','경기도 오산시','오산시청'],
    ['강원도 고성군','강원특별자치도 고성군','강원특별자치도 고성군청']
  ]){
    const areas=matchAdministrativeAreas(term);
    assert.deepEqual(areas.map(area=>area.label),[label]);
    assert.equal(administrativeInstitutionQuery(areas[0]),officeName);
  }
  for(const ordinary of ['부산카페','부산역','오산시청', '서울 송파구 올림픽로 300','S123456'])
    assert.deepEqual(matchAdministrativeAreas(ordinary),[]);
});

test('homonyms return only administrative choices without a provider call or quota debit',async()=>{
  const f=connection();
  const response=await f.service.lookup('울진',lookup);
  assert.deepEqual(response.data.resolution,{kind:'ADMINISTRATIVE_CHOICES',areas:[
    {label:'경상북도 울진군',name:'울진군'},{label:'경상북도 울진군 울진읍',name:'울진읍'}
  ]});
  const crossCounty=await f.service.lookup('고성군',lookup);
  assert.deepEqual(crossCounty.data.resolution.areas.map(area=>area.label),['강원특별자치도 고성군','경상남도 고성군']);
  assert.deepEqual(f.calls,[]);
  assert.equal(f.store.snapshot().used,0);
});

test('regional lookup makes one PO3 call and accepts only exact offices in the selected jurisdiction',async()=>{
  const f=connection([
    office('고성군청','경남 고성군 고성읍'),
    office('고성군청','강원특별자치도 고성군 간성읍','FD6'),
    office('고성경찰서','강원특별자치도 고성군 간성읍'),
    office('고성군청','강원 고성군 간성읍'),
  ]);
  const result=await f.service.lookup('강원 고성군',lookup);
  assert.equal(f.calls.length,1);
  assert.equal(f.calls[0].searchParams.get('category_group_code'),'PO3');
  assert.equal(f.store.snapshot().used,1);
  assert.deepEqual(result.data.resolution,{kind:'ADMINISTRATIVE_OFFICE',area:'강원특별자치도 고성군'});
  assert.deepEqual(result.data.documents.map(row=>[row.place_name,row.address_name]),[['고성군청','강원 고성군 간성읍']]);
  assert.ok(result.data.documents.every(row=>!('phone' in row)));
});

test('township office aliases only match their own township and search failures remain unresolved',async()=>{
  const f=connection([office('울진읍사무소','경북 울진군 울진읍'),office('울진읍사무소','경북 울진군 죽변면')]);
  const result=await f.service.lookup('울진읍',lookup);
  assert.deepEqual(result.data.documents.map(row=>row.address_name),['경북 울진군 울진읍']);
  const jinjeop=connection([office('진접오남행정복지센터','경기 남양주시 진접읍 금강로 1509-26'),
    office('진접오남행정복지센터','경기 남양주시 오남읍 금강로 1509-26')]);
  const jinjeopResult=await jinjeop.service.lookup('진접',lookup);
  assert.equal(jinjeop.calls[0].searchParams.get('query'),'진접오남행정복지센터');
  assert.deepEqual(jinjeopResult.data.documents.map(row=>row.address_name),['경기 남양주시 진접읍 금강로 1509-26']);
  const missing=connection([office('오산세무서','경기도 오산시 세교동')]);
  const unresolved=await missing.service.lookup('오산',lookup);
  assert.equal(missing.calls.length,1);
  assert.deepEqual(unresolved.data.documents,[]);
  assert.equal(unresolved.data.resolution.kind,'ADMINISTRATIVE_UNVERIFIED');
});

test('ordinary keywords and non-interactive requests never gain a PO3 restriction',async()=>{
  const f=connection([office('부산카페','부산 중구 원도심','CE7')]);
  const result=await f.service.lookup('부산카페',lookup);
  assert.equal(result.data.resolution.kind,'KEYWORD');
  await f.service.lookup('부산',{mode:'place'});
  assert.equal(f.calls.length,2);
  assert.ok(f.calls.every(url=>!url.searchParams.has('category_group_code')));
});

test('Seogwipo Yeongnam-dong resolves to its verified jurisdiction office only',async()=>{
  const f=connection([
    {...office('대천동주민센터','제주 서귀포시 도순동'),road_address_name:'제주 서귀포시 도순로 44'},
    office('대천동주민센터','제주 서귀포시 도순로 44-1'),
    office('대천동주민센터','충남 보령시 도순로 44'),
    office('대천동주민센터','제주 서귀포시 도순로 44','CE7')
  ]);
  const options=await f.service.lookup('영남',lookup);
  assert.deepEqual(options.data.resolution.areas.map(a=>a.label),['전라남도 고흥군 영남면','제주특별자치도 서귀포시 영남동']);
  assert.equal(f.calls.length,0);
  const selection=await f.service.lookup('제주특별자치도 서귀포시 영남동',lookup);
  assert.equal(f.calls[0].searchParams.get('query'),'대천동주민센터');
  assert.equal(selection.data.resolution.kind,'ADMINISTRATIVE_OFFICE');
  assert.equal(selection.data.documents.length,1);
  assert.equal(selection.data.documents[0].road_address.address_name,'제주 서귀포시 도순로 44');
});
