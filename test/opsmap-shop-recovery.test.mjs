import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeShopName,matchShop,shopIndex,shopSearchTerms} from '../src/opsmapShopRecovery.js';
import {runCoordinateRecoveryBatch} from '../src/opsmapCoordinateRecoveryQueue.js';
import {coordinateAddressHash} from '../src/opsmap-abc/opsmapAutoCoordinates.js';
import {syncDigest} from '../src/opsmapSyncGeneration.js';
import {postalLinkIndex} from '../src/opsmapRecoverySearch.js';
import {OFFICIAL_ADDRESS_COORDINATE_API} from '../src/opsmapOfficialAddressLookup.js';

const road='경기도 오산시 경기대로 12',lot='경기도 오산시 원동 1-2',postal='18100',buildingId='1'.repeat(25);
const shop={name:'연습24 시청점',source:'LICENSE',road,lot,status:'OPEN',postal,buildingId};
const row={customerName:'(RS)_연습24 시청점(직배)(26)',basicAddress:road,postalCode:postal,customerCode:'T1',
  centerGroup:'osan',registered:true,lifecycle:'ACTIVE',lastDeliveryDate:'2026-12-17'};
const hash=coordinateAddressHash(road),v=syncDigest('test');
const link={road,lot,postal,buildingId};
test('검색용 관리 표기만 제거하고 숫자와 계약 표시가 없는 괄호를 보존한다',()=>{
  assert.equal(normalizeShopName(row.customerName,road),'연습24 시청점');
  assert.equal(normalizeShopName('N+ (매출)연습7(24)',road),'연습7(24)');
  assert.equal(normalizeShopName('연습365 오산시',road),'연습365');
  assert.equal(shopSearchTerms({name:'',basicAddress:road}).length,0);
  assert.equal(matchShop(row,[{...shop,name:'연습24',branch:'시청점'}]).status,'MATCH');
});
test('동명이점·영업 미확인·이전·폐업·우편 충돌·타 지점 거절',()=>{
  for(const [records,state] of [
    [[shop,shop],'AMBIGUOUS'],[[shop,{...shop,road:road+'3',source:'MARKET'}],'AMBIGUOUS'],
    [[{...shop,status:'CLOSED'}],'INACTIVE'],[[{...shop,status:'MOVED'}],'INACTIVE'],
    [[{...shop,source:'MARKET'}],'OPEN_UNVERIFIED'],[[{...shop,postal:'00001'}],'POSTAL_CONFLICT'],
    [[{...shop,road:'경기도 평택시 경기대로 12'}],'NO_MATCH'],[[{...shop,name:'연습24 시청2점'}],'NO_MATCH'],
    [[{...shop,source:'UNKNOWN'}],'UNAPPROVED_SOURCE']])assert.equal(matchShop(row,records).status,state);
});
test('대상 0건은 색인조차 읽지 않고 입력 좌표를 후보에 복사하지 않는다',async()=>{
  let n=0;async function* stream(){n++;yield {...shop,lat:37,lng:127};}
  await shopIndex([],stream());assert.equal(n,0);
  const lookup=await shopIndex([row],stream());assert.equal(n,1);
  assert.ok(!('lat' in lookup(row)[0]));
});
const clock=Date.parse('2026-12-17T06:00:00+09:00');
function scenario({records=[shop],stores=[row],manual=false,verified=false,provider='BUILDING_UNVERIFIED',conflict=false,stale=false,approved=true,delay=false}={}){
  const codes=stores.map(r=>r.customerCode);
  const map=fn=>Object.fromEntries(codes.map(c=>[c,fn(c)]));
  const bindings=map(()=>hash), archive={allBindings:bindings};
  const providerReviews={candidates:map(()=>({addressHash:hash,status:'FAILURE_RECORDED',attemptedAt:clock,
    checked:[{provider:'juso',status:provider},{provider:'geoapify',status:'NO_RESULT'}]}))};
  let input=stores.map(s=>({...s,...(manual&&{manualProtected:true}),...(verified&&{lat:37,lng:127})}));
  const base={schema:'opsmap-fixed-store-coordinates-v1',revision:0,records:{}};
  let state={ledger:{...base,sha256:syncDigest(base)},checkpoint:{archive,bindings,providerReviews},version:1},t=clock;
  const stats={index:0,juso:0};
  const store={read:async()=>structuredClone(state),commit:async v=>{assert.equal(v.version,state.version);state=structuredClone({...v,version:v.version+1})}};
  const run=()=>runCoordinateRecoveryBatch({store,now:()=>t,reviewBacklog:true,onPendingAddress:async()=>true,
    catalog:{canResolve:()=>false,addressLink:postalLinkIndex([link])},
    readInputs:async()=>({complete:true,registryVersion:v,dispatchVersion:v,evidenceVersion:v,stores:input,archiveCheckpoint:archive,deliveries:[]}),
    shopReview:{source:{approvedForAddressUse:true,permanentEvidenceApproved:approved,version:v,validThrough:t+20000,
      lookup:async()=>{stats.index++;if(delay)throw Error('UNAVAILABLE');return records}},
      deadline:t+10000,publishJuso:true,jusoBudgetProtected:true,reviewJuso:async()=>{
        stats.juso++;
        if(stale)state.checkpoint.registryVersion=syncDigest('changed');
        return {status:'REVIEW_ONLY',candidate:{source:'juso',sourceUrl:OFFICIAL_ADDRESS_COORDINATE_API,measurementKind:'BUILDING_ENTRANCE',
          buildingId:conflict?'2'.repeat(25):buildingId,canonicalRoad:road,canonicalLot:lot,lat:37,lng:127}};
      }}});
  return {run,stats,read:()=>state,advance:()=>{t+=86400001}};
}
test('공식 보완 증빙과 고객별 상태를 한 번에 저장하고 재기동 후 중복 호출을 방지한다',async()=>{
  const s=scenario({stores:[row,{...row,customerCode:'T2'}]});const result=await s.run();
  assert.equal(result.located,2);assert.equal(result.missing,0);assert.equal(result.unresolved,0);
  assert.equal(s.read().ledger.records.T1[0].point.addressHash,hash);
  assert.equal(s.read().checkpoint.shopReviews.T1.status,'SAVED');
  assert.equal((await s.run()).located,2);assert.deepEqual(s.stats,{index:1,juso:1});
});
test('수동·확보·주소공급자 장애를 상호 검색으로 우회하지 않는다',async()=>{
  for(const cfg of [{manual:true},{verified:true},{provider:'PROVIDER_TIMEOUT'}]){
    const s=scenario(cfg);await s.run();assert.deepEqual(s.stats,{index:0,juso:0});
  }
});
test('공식 결과 충돌·세대 교체·저장 미승인·복수 후보는 좌표 보류',async()=>{
  for(const cfg of [{conflict:true},{stale:true},{approved:false},{records:[shop,shop]}]){
    const s=scenario(cfg);await s.run();assert.equal(s.stats.index,1);
    assert.equal(s.stats.juso,cfg.records?0:1);assert.deepEqual(s.read().ledger.records,{});
  }
});
test('장애 재시도 간격과 최대 횟수를 지킨다',async()=>{
  const s=scenario({delay:true});await s.run();await s.run();assert.equal(s.stats.index,1);
  for(let i=0;i<4;i++){s.advance();await s.run();}
  assert.equal(s.stats.index,3);assert.equal(s.stats.juso,0);
});
