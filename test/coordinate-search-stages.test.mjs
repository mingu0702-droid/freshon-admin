import test from 'node:test';
import assert from 'node:assert/strict';
import {postalLinkIndex,recoverySearchPlan,jusoComparisonKey} from '../src/opsmapRecoverySearch.js';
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
async function review(address,hit,change={},maximum=10){
 const sends=[],charges=[];
 const lookup=await createJusoCoordinateReview({env,transform:()=>[127,37],
  allowRequest:({credits},deny)=>{if(charges.length===maximum){deny('SAME_ADDRESS_COOLDOWN');return false;}charges.push(credits);return true;},
  fetchImpl:async(url,{body})=>{
    const query=body.get('keyword'); sends.push(query||'좌표');
    const rows=!query||query===hit?[{...row,...change}]:[];
    return Response.json({results:{common:{errorCode:'0',totalCount:rows.length},juso:rows}});
  }});
 const result=await lookup({address,postcode:postal,addressLink:plans(address).link});
 return {sends,charges,result};
}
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
