import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareFreshonLogisticsAddress} from '../src/freshonLogisticsAddress.js';
import {createJusoCoordinateReview} from '../src/opsmapJusoCoordinateReview.js';
import {reviewCoordinateSources} from '../src/opsmapCoordinateProviderChain.js';
import {createGeoapifyCheckpointQuota,selectGeoapifyBuilding,storeCoordinateReviewDecision} from '../src/opsmapGeoapifyCoordinateReview.js';
import {coordinateAddressHash} from '../src/opsmap-abc/opsmapAutoCoordinates.js';
import {syncDigest} from '../src/opsmapSyncGeneration.js';

// 합성 입력만 사용한다. 외부 연결, 고객명·코드·주소와 실제 인증정보가 없다.
const env={OPSMAP_JUSO_ADDRESS_API_KEY:'fixture',OPSMAP_JUSO_COORDINATE_API_KEY:'fixture',
  OPSMAP_JUSO_DAILY_LIMIT:'10',OPSMAP_JUSO_FREE_QUOTA_CONFIRMED:'1',OPSMAP_JUSO_COORDINATE_CRS:'EPSG:5179',
  OPSMAP_JUSO_RECOVERY_ENABLED:'1',OPSMAP_COORDINATE_EXTERNAL_ADDRESS_TRANSFER_APPROVED:'1'};
const postal='12345',road='경기도 합성시 예시구 가상로 20-2',lot='경기도 합성시 예시구 가상동 30-5';
const row={roadAddrPart1:road,jibunAddr:lot,admCd:'1'.repeat(10),rnMgtSn:'2'.repeat(12),
  udrtYn:'0',buldMnnm:'20',buldSlno:'2',mtYn:'0',lnbrMnnm:'30',lnbrSlno:'5',
  siNm:'경기도',sggNm:'합성시 예시구',hstryYn:'0',bdMgtSn:'1'.repeat(25),zipNo:postal};
const entrance=r=>({...r,entX:'1000000',entY:'2000000'});
const elsewhere=i=>({...row,bdMgtSn:String(i+1).padStart(25,'0'),roadAddrPart1:road.replace('예시구','옆동네구')});
const first=Array.from({length:10},(_,i)=>elsewhere(i));
const next=first.map((_,i)=>elsewhere(i+10));
const reply=(rows,total=rows.length,page=1)=>Response.json({results:{common:{errorCode:'0',totalCount:String(total),
  currentPage:String(page),countPerPage:'10'},juso:rows}});
const request={address:road,postcode:postal};
async function scenario({input=request,answer,permit=()=>true,options={}}){
  const calls=[],reservations=[];
  const juso=await createJusoCoordinateReview({env,collectEvidence:true,transform:()=>[127,37],
    quota:{durable:true,reserve:(req,denied)=>{reservations.push(req);return permit(req,denied);}},
    fetchImpl:async(url,{body})=>{
      calls.push({kind:url.endsWith('addrCoordApi.do')?'coord':'address',page:Number(body.get('currentPage')),
        query:body.get('keyword'),underground:body.get('udrtYn')});
      return answer(calls.at(-1),calls.length);
    },...options});
  const result=await juso(input);
  const chain=await reviewCoordinateSources(input,[['juso',()=>result]]);
  return {result,calls,reservations,checked:chain.checked[0]};
}

test('두 페이지의 후보를 지역·건물번호·우편번호·필지로 좁혀 마지막 건물만 검증한다',async()=>{
  const run=await scenario({input:{...request,verifiedLotAddress:lot},
    answer:({page,kind})=>kind==='coord'?reply([entrance(row)]):
      page===1?reply(first,13):reply([{...row,zipNo:'77777'},{...row,jibunAddr:lot+'1'},row],13,2)});
  assert.equal(run.result.status,'REVIEW_ONLY');
  assert.deepEqual(run.calls.map(x=>x.page),[1,2,1]);
  assert.deepEqual(run.reservations.map(x=>x.credits),[2,1]);
  assert.equal(new Set(run.reservations.map(x=>x.addressHash)).size,2);
  assert.deepEqual(run.checked,{provider:'juso',status:'REVIEW_ONLY',countStage:'ADDRESS',
    totalCount:13,returnedCount:13,pages:2,underground:false,buildingId:row.bdMgtSn});
  assert.ok(!JSON.stringify(run.checked).includes(road));
});

test('첫 화면의 일치 주소만으로 확정하지 않고 마지막 페이지의 충돌을 남긴다',async()=>{
  const run=await scenario({answer:({page})=>page===1?reply([row,...first.slice(1)],21):
    page===2?reply(next,21,2):reply([{...row,bdMgtSn:'9'.repeat(25)}],21,3)});
  assert.equal(run.result.reason,'MULTIPLE_BUILDING_MATCHES');
  assert.equal(run.result.candidate,undefined);
  assert.equal(run.calls.length,3);
});

for(const [kind,answer] of [
  ['건수 변동',()=>reply([row],12,2)],
  ['페이지 번호 불일치',()=>reply([row],11,1)],
  ['동일 페이지 중복',()=>reply([first[0]],11,2)],
  ['일부 행 수신 누락',()=>reply([],11,2)]
]){
  test('불완전 페이지를 자동 채택하지 않는다 · '+kind,async()=>{
    const run=await scenario({answer:({page})=>page===1?reply(first,11):answer()});
    assert.equal(run.result.countStatus,'ROW_COUNT_MISMATCH');
    assert.equal(run.result.countStage,'ADDRESS');
    assert.equal(run.result.candidate,undefined);
    assert.equal(run.calls.length,2);
  });
}
test('좌표 응답의 2페이지 건물 식별자도 전수 검증한다',async()=>{
  const run=await scenario({answer:({page,kind})=>kind==='address'?reply([row]):
    page===1?reply(first.map(entrance),11):reply([entrance(row)],11,2)});
  assert.equal(run.result.status,'REVIEW_ONLY');
  assert.deepEqual(run.calls.map(x=>x.kind+':'+x.page),['address:1','coord:1','coord:2']);
  assert.deepEqual(run.reservations.map(x=>x.credits),[2,1]);
});

test('한도를 넘는 검색은 이미 검증한 해당 지번만 시도하고 원래 도로명까지 확인한다',async()=>{
  const link={road,lot,postal,buildingId:row.bdMgtSn};
  for(const opposite of [true,false]){
    const run=await scenario({input:{...request,...(opposite&&{addressLink:link})},
      answer:({query,kind})=>kind==='coord'?reply([entrance(row)]):query===road?reply(first,31):reply([row])});
    assert.deepEqual(run.calls.map(x=>x.query),opposite?[road,lot,null]:[road]);
    assert.equal(run.result.status,opposite?'REVIEW_ONLY':'NON_UNIQUE_RESULT');
    if(!opposite)assert.equal(run.checked.countStatus,'OVER_LIMIT');
  }
});

test('지하 건물번호와 지상 건물의 지하층을 구분하고 상세 주소를 분리한다',async()=>{
  const under=road.replace('로 20','로 지하 20');
  for(const [address,expected,udrtYn] of [[road+'(가상동, 예시지하상가) 지하 1층',road,'0'],
    [under.replace('로 지하 20-2','로지 하20 – 2')+' (가상동, 지하도상가) 123호',under,'1']]){
    const exact={...row,roadAddrPart1:expected,udrtYn};
    const run=await scenario({input:{...request,address},answer:({kind})=>reply([kind==='coord'?entrance(exact):exact])});
    assert.equal(run.calls[0].query,expected);
    assert.equal(run.calls[1].underground,udrtYn);
    assert.equal(run.checked.underground,udrtYn==='1');
    assert.equal(run.result.status,'REVIEW_ONLY');
  }
  assert.deepEqual(prepareFreshonLogisticsAddress(lot.replace('30-5','산30번지의 5')).queries,[lot.replace('30','산 30')]);
  assert.equal(prepareFreshonLogisticsAddress('[33333] '+road,postal).postalConflict,true);
  for(const suffix of [' / 29','-',' - 3'])assert.deepEqual(prepareFreshonLogisticsAddress(road+suffix).queries,[]);
  const wrong=await scenario({input:{...request,address:under},answer:()=>reply([row])});
  assert.equal(wrong.checked.reason,'UNDERGROUND_MISMATCH');
  assert.equal(wrong.calls.length,1);
});
test('원문 비공개 표기나 우편번호가 충돌하면 지번과 후속 페이지도 조회하지 않는다',async()=>{
  for(const address of [road+' 출입 비밀',road+' (공동현관)',road+' 연락처',road+'\n-1','[22222] '+road]){
    const denied=await scenario({input:{...request,address,verifiedLotAddress:lot}});
    assert.equal(denied.result.status,'ADDRESS_UNVERIFIED');
    assert.equal(denied.reservations.length,0);
    assert.equal(denied.calls.length,0);
  }
});
for(const [field,value,reason] of [['buldSlno','1','BUILDING_NUMBER_MISMATCH'],['udrtYn','1','UNDERGROUND_MISMATCH'],
  ['mtYn','1','PARCEL_MISMATCH'],['lnbrSlno','0','PARCEL_MISMATCH'],['sggNm','다른시 예시구','DISTRICT_MISMATCH'],
  ['jibunAddr',lot.replace('예시구','옆동네구'),'DISTRICT_MISMATCH']]){
  test('정부 원문과 구조화 필드 불일치 · '+field,async()=>{
    const run=await scenario({answer:()=>reply([{...row,[field]:value}])});
    assert.equal(run.calls.length,1);
    assert.equal(run.checked.reason,reason);
  });
}

test('두 번째 페이지 예약 실패·기한 초과·통신 장애를 오인하지 않는다',async()=>{
  const denied=await scenario({permit:({credits},onDenied)=>{if(credits===2)return true;onDenied('INTERNAL_DAILY_LIMIT');return false;},
    answer:()=>reply(first,11)});
  assert.equal(denied.calls.length,1);
  assert.equal(denied.checked.reason,'INTERNAL_DAILY_LIMIT');
  assert.equal(denied.checked.returnedCount,10);
  let remaining=true;
  const timed=await scenario({options:{canContinue:()=>remaining},answer:()=>{remaining=false;return reply(first,11);}});
  assert.equal(timed.calls.length,1);assert.equal(timed.checked.status,'PROVIDER_TIMEOUT');
  const network=await scenario({answer:({page})=>page===1?reply(first,11):new Response(null,{status:503})});
  assert.equal(network.checked.status,'PROVIDER_UNAVAILABLE');
});

test('429 응답의 Retry-After 이후까지 공급자 예약 차단이 저장된다',async()=>{
  const now=Date.parse('2026-01-01T00:00:00Z');
  let state={ledger:{},checkpoint:{},version:1};
  const quota=createGeoapifyCheckpointQuota({read:()=>state,commit:next=>{state=next;}},{source:'juso',now:()=>now});
  const run=await scenario({options:{now:()=>now,quota},answer:()=>new Response(null,{status:429,headers:{'retry-after':'300'}})});
  assert.equal(run.checked.retryNotBefore,now+300000);
  assert.equal(state.checkpoint.juso.blockedUntil,now+300000);
  assert.equal(await quota.reserve({provider:'juso',credits:2,dailyLimit:10,addressHash:'a'.repeat(64)}),false);
});

test('보조 공급자의 충돌과 정부 자료에 모순되는 후보는 기존 원장을 바꾸지 않는다',async()=>{
  const sample={country_code:'kr',result_type:'building',housenumber:'20-2',postcode:postal,street:'가상로',
    formatted:road+', 대한민국',lat:37,lon:127,rank:{match_type:'full_match',confidence:1},
    datasource:{sourcename:'openstreetmap',attribution:'OpenStreetMap contributors',license:'ODbL'}};
  for(const change of [{district:'다른구'},{formatted:road.replace('20-2','20-3')},{formatted:road.replace('20-2','지하 20-2')}]){
    assert.equal(selectGeoapifyBuilding([{...sample,...change}],road,postal).candidate,null);
  }
  const candidate=selectGeoapifyBuilding([sample],road,postal).candidate;
  assert.ok(candidate);
  const customer={customerCode:'S100',addressHash:coordinateAddressHash(road),lifecycle:'ACTIVE',basicAddress:road,postcode:postal};
  const base={schema:'opsmap-fixed-store-coordinates-v1',revision:0,records:{}};
  let state={ledger:{...base,sha256:syncDigest(base)},version:1,checkpoint:{bindings:{S100:customer.addressHash}}};
  const store={read:()=>state,commit:next=>{state=next;}};
  const decision=await storeCoordinateReviewDecision(store,customer,{candidate,
    checked:[{provider:'juso',status:'BUILDING_UNVERIFIED',reason:'PARCEL_MISMATCH'},{provider:'geoapify',status:'REVIEW_ONLY'}]},
    {publishGeoapify:true});
  assert.equal(decision.status,'REVIEW_SAVED');
  assert.equal(state.ledger.revision,0);
});
