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
test('동명이점·우편 충돌·타 지점 거절, 영업 상태 독립',()=>{
  for(const [records,state] of [
    [[shop,shop],'MATCH'],[[shop,{...shop,road:road+'3',source:'MARKET'}],'AMBIGUOUS'],
    [[{...shop,status:'CLOSED'}],'MATCH'],[[{...shop,status:'MOVED'}],'MATCH'],
    [[{...shop,source:'MARKET'}],'MATCH'],[[{...shop,postal:'00001'}],'POSTAL_CONFLICT'],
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
function scenario({published,evidence,records=[shop],stores=[row],manual=false,verified=false,provider='BUILDING_UNVERIFIED',conflict=false,stale=false,approved=true,delay=false}={}){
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
    catalog:{shopEvidence:evidence,canResolve:()=>false,addressLink:postalLinkIndex([link])},
    readInputs:async()=>({complete:true,registryVersion:v,dispatchVersion:v,evidenceVersion:v,stores:input,archiveCheckpoint:archive,deliveries:[]}),
    shopReview:published??{source:{approvedForAddressUse:true,permanentEvidenceApproved:approved,version:v,validThrough:t+20000,
      lookup:async()=>{stats.index++;if(delay)throw Error('UNAVAILABLE');return records}},
      deadline:t+10000,publishJuso:true,jusoBudgetProtected:true,reviewJuso:async()=>{
        stats.juso++;
        if(stale)state.checkpoint.registryVersion=syncDigest('changed');
        return {status:'REVIEW_ONLY',candidate:{source:'juso',sourceUrl:OFFICIAL_ADDRESS_COORDINATE_API,measurementKind:'BUILDING_ENTRANCE',
          buildingId:conflict?'2'.repeat(25):buildingId,canonicalRoad:road,canonicalLot:lot,lat:37,lng:127}};
      }}});
  return {run,stats,store,read:()=>state,advance:()=>{t+=86400001}};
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
  for(const cfg of [{conflict:true},{stale:true},{approved:false},{records:[shop,{...shop,road:road+'2'}]}]){
    const s=scenario(cfg);await s.run();assert.equal(s.stats.index,1);
    assert.equal(s.stats.juso,cfg.records||cfg.approved===false?0:1);assert.deepEqual(s.read().ledger.records,{});
  }
});
test('장애 재시도 간격과 최대 횟수를 지킨다',async()=>{
  const s=scenario({delay:true});await s.run();await s.run();assert.equal(s.stats.index,1);
  for(let i=0;i<4;i++){s.advance();await s.run();}
  assert.equal(s.stats.index,3);assert.equal(s.stats.juso,0);
});

import {createPublishedShopReview,publishedRepresentative} from '../src/opsmapPublishedShopReview.js';
import {OFFICIAL_BUSINESS_SOURCE} from '../src/opsmapOfficialAddressLookup.js';
import {confirmAddress} from '../src/opsmapShopReviewBatch.js';
const catalog={addressLink:postalLinkIndex([link])};
test('폐업·상태 미확인·이전 표기만으로 동일 등록주소를 거절하지 않는다',async()=>{
  for(const status of ['CLOSED','MOVED','UNKNOWN',undefined]){
    const s=scenario({records:[{...shop,status,source:'MARKET'}]});
    assert.equal((await s.run()).located,1);
  }
});
test('다른 주소로 이전한 지점 및 확인된 배송 충돌은 연결하지 않는다',async()=>{
  const s=scenario({records:[{...shop,road:road+'3',status:'MOVED'}]});
  assert.equal((await s.run()).located,0);assert.equal(s.stats.juso,0);
  const match=matchShop(row,[shop]);
  assert.ok(confirmAddress(row,match,catalog,null));
  assert.ok(confirmAddress(row,match,catalog,{verified:false}));
  assert.equal(confirmAddress(row,match,catalog,{conflict:true}),null);
  assert.equal(confirmAddress({...row,basicAddress:'경기도 오산시 원동 1-5'},match,catalog,null),null);
});
test('수집기 지역 색인과 동일 건물 공공 대표좌표의 검증 경계',async()=>{
  const data={date:'2026-09-30',datasetSha256:v,source:OFFICIAL_BUSINESS_SOURCE,rows:[{...link,lat:37,lng:127}]};
  const resolve=()=>publishedRepresentative(data,link,road,'T1',hash,clock);
  assert.equal(resolve().coordinateSource,'ADDRESS_REPRESENTATIVE');
  data.rows.push({...link,lat:37.1,lng:127});
  assert.equal(resolve(),null);
  const opts=createPublishedShopReview({catalog:{...catalog,shopRecords:[shop,{...shop,road:road+'3',lot:undefined,buildingId:'2'.repeat(25)}]},
    deadline:clock+10000,reviewJuso:async()=>{},publishJuso:false});
  assert.deepEqual((await opts.source.lookup([],row)).map(r=>r.road),[road]);
  assert.equal(opts.publishJuso,false);
});

test('수집 실행부의 게시 색인은 기존 주소 기반 실패 후에만 대표좌표를 영구 저장한다',async()=>{
  let calls=0;
  const published=createPublishedShopReview({deadline:clock+60000,publishJuso:true,
    reviewJuso:async()=>{calls++;throw Error('UNEXPECTED_LOOKUP');},
    catalog:{...catalog,shopVersion:v,shopRecords:[{...shop,status:'CLOSED'}]}});
  const data={date:'2026-09-30',datasetSha256:v,source:OFFICIAL_BUSINESS_SOURCE,rows:[{...link,lat:37,lng:127}]};
  const s=scenario({published,evidence:data});
  assert.equal((await s.run()).located,1);
  assert.equal(s.read().ledger.records.T1[0].point.coordinateSource,'ADDRESS_REPRESENTATIVE');
  assert.equal((await s.run()).located,1);
  assert.equal(calls,0);
  const off=scenario({published:{...published,publishJuso:false},evidence:data});
  assert.equal((await off.run()).located,0);
  assert.deepEqual(off.read().ledger.records,{});
});

function localCase(provider='PROVIDER_TIMEOUT'){
  let requests=0;
  const evidence={date:'2026-09-30',datasetSha256:v,source:OFFICIAL_BUSINESS_SOURCE,rows:[{...link,lat:37,lng:127}]};
  const published=createPublishedShopReview({deadline:clock+60000,publishJuso:true,
    reviewJuso:async()=>{requests++;throw Error('UNEXPECTED_LOOKUP');},
    catalog:{...catalog,shopVersion:v,shopEvidence:evidence,shopRecords:[shop]}});
  return {...scenario({published,evidence,provider}),published,requests:()=>requests};
}
test('외부 이력 없음·시간초과·한도·일부 공급자 생략에도 독립된 지역 증빙만 사용한다',async()=>{
  for(const mode of ['NONE','PROVIDER_TIMEOUT','QUOTA_UNAVAILABLE','SKIP']){
    const s=localCase(mode),c=s.read().checkpoint.providerReviews.candidates;
    if(mode==='NONE')delete c.T1;
    if(mode==='SKIP')c.T1.checked.pop();
    assert.equal((await s.run()).located,1);
    assert.equal(s.requests(),0);
  }
});
test('게시와 영구 저장 각각 보류 후 승인하면 한 번만 반영한다',async()=>{
  for(const key of ['publishJuso','permanentEvidenceApproved']){
    const s=localCase(),owner=key==='publishJuso'?s.published:s.published.source;
    owner[key]=false;
    assert.equal((await s.run()).located,0);
    assert.equal(s.read().checkpoint.shopReviews.T1.status,'VERIFIED_PENDING');
    owner[key]=true;
    assert.equal((await s.run()).located,1);
    await s.run();
    assert.equal(s.read().ledger.records.T1.length,1);
    assert.equal(s.requests(),0);
  }
});
test('최종 쓰기 충돌 후 기존 자료에서 재시작해 같은 고객을 중복 게시하지 않는다',async()=>{
  const s=localCase(),commit=s.store.commit;
  s.store.commit=async state=>{if(state.ledger.records.T1)throw Error('CAS_CONFLICT');return commit(state);};
  await assert.rejects(s.run(),/CAS_CONFLICT/);
  assert.deepEqual(s.read().ledger.records,{});
  s.store.commit=commit;
  await s.run();await s.run();
  assert.equal(s.read().ledger.records.T1.length,1);
  assert.equal(s.requests(),0);
});
import {observedMedoid} from '../src/opsmapPublishedShopReview.js';
test('관측점 전체 직경과 순서 독립성을 확인하고 평균점을 만들지 않는다',()=>{
  const pts=[0,2,7].map(m=>({lat:37+m/111200,lng:127}));
  assert.equal(observedMedoid(pts).lat,pts[1].lat);
  assert.equal(observedMedoid([...pts].reverse()).lat,pts[1].lat);
  assert.equal(observedMedoid([...pts,{lat:37.00027,lng:127}]),null);
});

test('보류 중 근거자료 또는 검증 버전 변경은 재판정하고 변경 없는 경우 재시도하지 않는다',async()=>{
  const s=localCase();
  s.published.publishJuso=false;
  await s.run();
  const key=()=>s.read().checkpoint.shopReviews.T1.key;
  const k1=key();
  await s.run();assert.equal(key(),k1);
  s.published.source.version=syncDigest('next-source');
  await s.run();const k2=key();assert.notEqual(k2,k1);
  s.published.logicVersion='next-check';
  await s.run();assert.notEqual(key(),k2);
  assert.equal(s.read().ledger.revision,0);
  s.published.publishJuso=true;
  assert.equal((await s.run()).located,1);
  assert.equal(s.requests(),0);
});
