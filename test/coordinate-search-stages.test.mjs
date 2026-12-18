import test from 'node:test';
import assert from 'node:assert/strict';
import {postalLinkIndex,recoverySearchPlan,jusoComparisonKey,newOfficialSearch} from '../src/opsmapRecoverySearch.js';
import {createGeoapifyCheckpointQuota} from '../src/opsmapGeoapifyCoordinateReview.js';
import {createJusoCoordinateReview} from '../src/opsmapJusoCoordinateReview.js';
import {prepareRecoveryCoordinateAddress} from '../src/coordinateLookupOutcome.js';
import {createGeoapifyCoordinateReview} from '../src/opsmapGeoapifyCoordinateReview.js';
import {coordinateAddressHash} from '../src/opsmap-abc/opsmapAutoCoordinates.js';

const postal='00001', buildingId='1'.repeat(25);
const link={road:'전남광주통합특별시 목포시 가상로 2',lot:'전남광주통합특별시 목포시 가상동 1-2',postal,buildingId};
const lot='전남 목포시 가상동 1-2',road='전남 목포시 가상로 2';
const plans=(q,links=[link],p=postal)=>recoverySearchPlan(prepareRecoveryCoordinateAddress(q),p,null,postalLinkIndex(links)(q,p));
const row={roadAddrPart1:link.road,jibunAddr:link.lot,zipNo:postal,bdMgtSn:buildingId,admCd:'1'.repeat(10),rnMgtSn:'2'.repeat(12),
  udrtYn:'0',buldMnnm:'2',buldSlno:'0',entX:'1000000',entY:'2000000'};
const env={OPSMAP_JUSO_ADDRESS_API_KEY:'fixture',OPSMAP_JUSO_COORDINATE_API_KEY:'fixture',OPSMAP_JUSO_DAILY_LIMIT:'provider',
  OPSMAP_JUSO_FREE_QUOTA_CONFIRMED:'1',OPSMAP_JUSO_COORDINATE_CRS:'EPSG:5179',OPSMAP_JUSO_RECOVERY_ENABLED:'1',
  OPSMAP_COORDINATE_EXTERNAL_ADDRESS_TRANSFER_APPROVED:'1'};
async function review(address,hit,change={},maximum=10,extra={}){
 const sends=[],charges=[];
 const lookup=await createJusoCoordinateReview({env,transform:()=>[127,37],
  allowRequest:({credits},deny)=>{if(charges.length===maximum){deny('SAME_ADDRESS_COOLDOWN');return false;}charges.push(credits);return true;},
  fetchImpl:async(url,{body})=>{
    const query=body.get('keyword'); sends.push(query||'좌표');
    const rows=!query||query===hit?[{...row,...change}]:[];
    return Response.json({results:{common:{errorCode:'0',totalCount:rows.length},juso:rows}});
  }});
 const result=await lookup({address,postcode:postal,addressLink:plans(address).link,...extra});
 return {sends,charges,result};
}
test('공식 변경 근거가 있을 때 이전에 쓰지 않은 검색어 하나만 보내고 기존 요청·추가 대체 조회를 차단한다',async()=>{
 const now=Date.parse('2026-12-16T12:00Z'),addressHash=coordinateAddressHash(lot);
 const previous={status:'FAILURE_RECORDED',attemptedAt:now-1000,addressHash,
   checked:[{provider:'juso',status:'NO_RESULT'}],jusoAttempts:[{addressHash,at:now-1000,credits:2}]};
 const input={address:lot,postcode:postal,addressLink:link,previous,now};
 const current=newOfficialSearch(input);
 assert.equal(current.stage,'CURRENT');
 assert.equal(current.value,link.lot);
 const cross=newOfficialSearch({...input,lastAttempts:{[current.hash]:now-1000}});
 assert.equal(cross.stage,'COUNTERPART');
 assert.equal(cross.value,link.road);
 const pass=await review(lot,link.road,{},10,{officialSearch:cross});
 assert.deepEqual(pass.sends,[link.road,'좌표']);
 assert.equal(pass.result.candidate.buildingId,buildingId);
 assert.deepEqual((await review(lot,lot,{},10,{officialSearch:cross})).sends,[link.road]);
 assert.deepEqual((await review(lot,lot,{},0,{officialSearch:current})).sends,[]);
 for(const extra of [{verifiedLotAddress:'전남 목포시 가상동 5'}, {postcode:'11111'},
   {addressLink:null},{addressLink:{...link,buildingId:'2'.repeat(25)}},
   {officialSearch:{...cross,hash:addressHash}}]){
   const blocked=await review(lot,lot,{},10,{officialSearch:cross,...extra});
   assert.deepEqual(blocked.sends,[]);
 }
 for(const extra of [{lastAttempts:{[current.scopeHash]:now}},{lastAttempts:{[current.hash]:now,[cross.hash]:now}},
  {previous:{...previous,jusoAttempts:[current,cross].map(q=>({addressHash:q.hash}))}},
  {previous:{...previous,retryNotBefore:now+1000}},{previous:{...previous,addressHash:'b'.repeat(64)}},
  {previous:{...previous,checked:[{provider:'juso',status:'QUOTA_BLOCKED'}]}},
  {verifiedLotAddress:'전남 목포시 가상동 5'},{addressLink:null},{addressLink:{...link,buildingId:'invalid'}}]){
   assert.equal(newOfficialSearch({...input,...extra}),null);
 }
});

test('공인 검색어 예약은 기존 주소 보호를 그대로 두고 같은 건물의 연속 요청과 한도 초과를 막는다',async()=>{
 const now=Date.parse('2026-12-16T12:00Z'),addressHash=coordinateAddressHash(lot);
 const previous={status:'REVIEW_SAVED',candidate:{source:'openaddresses'},attemptedAt:now-1000,addressHash};
 const options={address:lot,postcode:postal,addressLink:link,previous,now};
 const current=newOfficialSearch(options);
 const cross=newOfficialSearch({...options,lastAttempts:{[current.hash]:now}});
 const prior=now-1000;
 let data={checkpoint:{juso:{lastAttempts:{[addressHash]:prior},charges:[prior]}},ledger:{},version:1};
 const disk={read:()=>data,commit:next=>{data=next;}};
 const start=()=>createGeoapifyCheckpointQuota(disk,{source:'juso',now:()=>now});
 const reserve=(q,dailyLimit=6)=>start().reserve({provider:'juso',dailyLimit,credits:2,addressHash:q.hash,queryHash:q.scopeHash});
 assert.equal(await reserve(current,2),false);
 assert.equal(await reserve(current),true);
 assert.equal(await reserve(cross),false);
 assert.equal(await reserve(current),false);
 assert.equal(data.checkpoint.juso.lastAttempts[addressHash],prior);
 assert.equal(data.checkpoint.juso.lastAttempts[current.hash],now);
 assert.equal(data.checkpoint.juso.charges.length,3);
});

test('시도 생략·공백 변경만으로는 대체 조회할 수 없으며 교차주소도 이미 요청했으면 종료한다',()=>{
 const address='경기도  오산시   가상로 2',now=Date.parse('2026-12-16T12:00Z');
 const addressLink={road:'경기도 오산시 가상로 2',lot:'경기도 오산시 가상동 1-2',postal,buildingId};
 const previous={status:'FAILURE_RECORDED',addressHash:coordinateAddressHash(address),attemptedAt:now-1,
   checked:[{provider:'juso',status:'NO_RESULT'}],jusoAttempts:[{addressHash:coordinateAddressHash(addressLink.lot)}]};
 assert.equal(newOfficialSearch({address,postcode:postal,addressLink,previous,now}),null);
});

test('공인 도로명으로 보완하는 경우에도 Geoapify 원래 지번·변환 주소 중 하나라도 사용했으면 전송하지 않는다',async()=>{
 const now=Date.parse('2026-12-16T12:00Z'),addressHash=coordinateAddressHash(lot);
 const previous={status:'FAILURE_RECORDED',attemptedAt:now-1000,addressHash,
   checked:[{provider:'juso',status:'NO_RESULT'}]};
 const options={address:lot,postcode:postal,addressLink:link,previous,now};
 const current=newOfficialSearch(options),cross=newOfficialSearch({...options,lastAttempts:{[current.hash]:now}});
 for(const existing of [addressHash,cross.hash,null]){
   let sent=0;
   const lastAttempts=existing?{[existing]:now-1000}:{};
   let data={checkpoint:{geoapify:{lastAttempts,charges:[]}},ledger:{},version:1};
   const disk={read:()=>data,commit:next=>{data=next;}};
   const open=()=>createGeoapifyCoordinateReview({now:()=>now,
     env:{OPSMAP_GEOAPIFY_API_KEY:'synthetic',OPSMAP_GEOAPIFY_RECOVERY_ENABLED:'1',
       OPSMAP_GEOAPIFY_FREE_PLAN_CONFIRMED:'1',OPSMAP_GEOAPIFY_DAILY_LIMIT:'3'},
     quota:createGeoapifyCheckpointQuota(disk,{now:()=>now}),
     fetchImpl:async ()=>{sent++;return Response.json({results:[]});}});
   const args={...options,reviewedBacklog:true,officialSearch:cross};
   await open()({...args,verifiedLotAddress:'전남 목포시 가상동 5'});
   await open()({...args,officialSearch:current});
   assert.equal(sent,0);
   await open()(args);
   await open()(args);
   assert.equal(sent,existing?0:1);
   if(existing)assert.equal(data.checkpoint.geoapify.lastAttempts[existing],now-1000);
   else for(const hash of [addressHash,cross.hash])assert.equal(data.checkpoint.geoapify.lastAttempts[hash],now);
 }
});

test('등록 지번, 현행 지번, 공식 도로명 순서 및 좌표 1회',async()=>{
 const x=await review(lot,link.road);
 assert.deepEqual(x.sends,[lot,link.lot,link.road,'좌표']);
 assert.deepEqual(x.charges,[2,1,1]);assert.equal(x.result.candidate.buildingId,buildingId);
 const y=await review(road,road);assert.deepEqual(y.sends,[road,'좌표']);
});
test('도로명에서 공인 지번, 시도 생략 후 전체 주소와 건물 검증', async()=>{
 const x=await review(road,'목포시 가상로 2');
 assert.deepEqual(x.sends,[road,link.road,link.lot,'목포시 가상로 2','좌표']);
 for(const diff of [{zipNo:'99999'},{bdMgtSn:'9'.repeat(25)},{jibunAddr:link.lot+'2'},{roadAddrPart1:link.road+'1'}]){
  const y=await review(road,'목포시 가상로 2',diff);assert.equal(y.result.candidate,undefined);
  assert.ok(!y.sends.includes('좌표'));
 }
});
test('한도 거절 이후 검색어 변경으로 우회하지 않는다',async()=>{
 const x=await review(lot,link.road,{},1);
 assert.deepEqual(x.sends,[lot]);assert.equal(x.result.reason,'SAME_ADDRESS_COOLDOWN');
});
test('관할 분리는 단일 우편번호와 검증 건물에 한정하며 역방향 추정 금지',()=>{
 for(const [prior,now] of [['인천 서구','인천광역시 서해구'],['인천 서구','인천광역시 검단구'],
  ['인천 중구','인천광역시 영종구'],['경기 화성시','경기도 화성시 동탄구']]){
  const q=prior+' 합성로 1',p={road:now+' 합성로 1',lot:now+' 합성동 1',postal,buildingId};
  assert.equal(plans(q,[p]).queries[1].value,p.road);
  assert.equal(plans(q,[p],'11111').link,null);
  assert.equal(plans(q,[p,{...p,buildingId:'2'.repeat(25)}]).link,null);
  assert.equal(plans(q+'1',[p]).link,null);
 }
});
test('광주·전남 지역 혼합 차단과 강원·전북 현행명 및 중복 검색 방지',()=>{
 for(const [a,b] of [['강원도 원주시','강원특별자치도 원주시'],['전라북도 군산시','전북특별자치도 군산시'],
 ['광주 북구','전남광주통합특별시 북구'],['전남광주 여수시','전남광주통합특별시 여수시']]){
  const p=plans(a+' 합성로 1');assert.equal(p.queries[1].value,b+' 합성로 1');
  assert.equal(new Set(p.queries.map(x=>x.hash)).size,p.queries.length);
 }
 assert.notEqual(jusoComparisonKey('전남 북구 합성로 1'),jusoComparisonKey('광주 북구 합성로 1'));
});
test('Geoapify 지번 직접 전송 차단, 공식 대응 도로명으로 한 번만 검증',async()=>{
 const calls=[];
 const lookup=createGeoapifyCoordinateReview({env:{OPSMAP_GEOAPIFY_API_KEY:'fixture',OPSMAP_GEOAPIFY_RECOVERY_ENABLED:'1',
 OPSMAP_GEOAPIFY_FREE_PLAN_CONFIRMED:'1',OPSMAP_GEOAPIFY_DAILY_LIMIT:'10'},
 quota:{durable:true,reserve:({addressHash})=>addressHash===coordinateAddressHash(lot)},fetchImpl:async u=>{
  calls.push(u.searchParams.get('text'));return Response.json({results:[]});
 }});
 const x={address:lot,postcode:postal,reviewedBacklog:true};
 assert.equal((await lookup(x)).status,'ROAD_EVIDENCE_REQUIRED');
 await lookup({...x,addressLink:plans(lot).link});assert.deepEqual(calls,[link.road]);
});

test('정부 주소 응답의 손상된 한글은 좌표 단계로 보내지 않는다',async()=>{
 for(const change of [{roadAddrPart1:link.road+'\uFFFD'},{jibunAddr:link.lot+'?'}]){
   const {sends,result}=await review(lot,lot,change);
   assert.equal(result.status,'INVALID_RESPONSE');
   assert.equal(sends.length,1);
 }
});

test('정부 HTTP 원문 UTF-8 손상은 JSON 파싱 및 건물 판정 전에 거절한다',async()=>{
  let calls=0;
  const lookup=await createJusoCoordinateReview({env,transform:()=>[127,37],allowRequest:()=>true,
    fetchImpl:async()=>{calls++;return new Response(Uint8Array.from([123,34,255,34,58,48,125]));}});
  assert.equal((await lookup({address:lot,postcode:postal})).status,'INVALID_RESPONSE');
  assert.equal(calls,1);
});

test('기존 정부 검색 하나로 복수 건물 관련 지번만 증빙하며 좌표 조회를 늘리지 않는다',async()=>{
 const {createRelatedParcelEvidence}=await import('../src/opsmapJusoCoordinateReview.js');
 const relatedParcels=createRelatedParcelEvidence();
 const related='전남 목포시 가상동 2-8';
 let calls=0;
 const lookup=await createJusoCoordinateReview({env,relatedParcels,transform:()=>[127,37],allowRequest:()=>true,
   fetchImpl:async(url,{body})=>{
     calls++;assert.equal(body.get('addInfoYn'),'Y');
     const one={...row,hstryYn:'0',relJibun:related};
     return Response.json({results:{common:{errorCode:'0',totalCount:2},juso:[one,{...one,bdMgtSn:'1'.repeat(24)+'2'}]}});
   }});
 const result=await lookup({address:road,postcode:postal});
 assert.notEqual(result.status,'REVIEW_ONLY');
 assert.equal(calls,1);
 const other={...link,lot:related};
 assert.equal(relatedParcels.confirm(link,other),'OFFICIAL_RELATED_LOT');
 for(const bad of [{lot:related+'1'},{postal:'54321'},{buildingId:'1'.repeat(24)+'9'},{road:road+'-2'}])
   assert.equal(relatedParcels.confirm(link,{...other,...bad}),undefined);
 assert.equal(createRelatedParcelEvidence().confirm(link,other),undefined);
});
