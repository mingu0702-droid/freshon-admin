import test from 'node:test';
import assert from 'node:assert/strict';
import {matchShop,shopIndex,prepareShopAddress,shopSearchTerms,shopSupplyKey} from '../src/opsmapShopRecovery.js';
import {postalLinkIndex} from '../src/opsmapRecoverySearch.js';

const link={road:'경기도 화성시 동탄구 동탄순환대로10길 88',lot:'경기도 화성시 동탄구 연습동 12-34',buildingId:'1'.repeat(25),postal:'18400'};
const customer={customerName:'모의24 지점',basicAddress:'경기 화성시 동탄순환대로10길88'};
const shop={name:'모의24',branch:'지점',source:'MARKET',...link};
const catalog={addressLink:postalLinkIndex([link])};

test('지번만 받은 과거 자료도 유일한 공식 건물로 도로명과 우편번호를 대조한다',()=>{
  const old='경기 화성시 연습동 12-34 (연습리)';
  const result=matchShop({...customer,basicAddress:old},[{name:customer.customerName,road:old,source:'PLACE'}],catalog);
  assert.equal(result.status,'MATCH');
  assert.equal(result.candidate.road,link.road);
  assert.equal(result.candidate.postal,link.postal);
  assert.equal(result.candidate.buildingId,link.buildingId);
  assert.equal(matchShop({...customer,postalCode:'99999'},[shop],catalog).status,'POSTAL_CONFLICT');
});
test('분구는 공식 주소 색인과 결합하며 다른 신설 지역으로 직접 합치지 않는다',()=>{
  const regions=[
    ['경기 화성시','경기도 화성시 동탄구'],['인천 서구','인천광역시 서해구'],
    ['인천 중구','인천광역시 영종구'],['광주 북구','전남광주통합특별시 북구'],
    ['전남 나주시','전남광주통합특별시 나주시'],['전북 남원시','전북특별자치도 남원시'],
    ['강원 춘천시','강원특별자치도 춘천시']
  ];
  for(const [old,current] of regions){
    const canonical={...link,road:current+' 연습로 1',lot:current+' 연습동 2'};
    const item={...shop,...canonical};
    const source={addressLink:postalLinkIndex([canonical])};
    assert.equal(matchShop({...customer,basicAddress:old+' 연습로 1'},[item],source).status,'MATCH',old);
  }
  assert.equal(matchShop({...customer,basicAddress:'경기 화성시 만세구 동탄순환대로10길 88'},[shop],catalog).status,'NO_MATCH');
});
test('우편 누락은 동일 주소 단일 대응에만 허용하고 충돌은 유지한다',()=>{
  assert.equal(catalog.addressLink(customer.basicAddress).postal,link.postal);
  const index=postalLinkIndex([link,{...link,postal:'18500',buildingId:'2'.repeat(25)}]);
  assert.equal(index(customer.basicAddress),null);
  assert.equal(index(link.road,'18500').postal,'18500');
});
test('상호 중복 및 불완전 주소와 건물·지번 충돌을 구분한다',()=>{
  const blank={...shop,road:'',lot:''};
  assert.equal(matchShop(customer,[shop,shop,blank],catalog).status,'MATCH');
  assert.equal(matchShop(customer,[blank],catalog).status,'ADDRESS_UNVERIFIED');
  assert.equal(matchShop(customer,[shop,{...shop,buildingId:'3'.repeat(25)}],catalog).status,'CONFLICT');
  assert.equal(matchShop(customer,[shop,{...shop,lot:link.lot+'9'}],catalog).status,'LOT_CONFLICT');
  assert.equal(matchShop(customer,[shop,{...shop,road:link.road+'9'}]).status,'AMBIGUOUS');
});
test('100건 넘는 타 지역 동명 후보를 모두 보고 마지막 등록지역을 찾는다',async()=>{
  const elsewhere={...shop,road:'경기도 오산시 연습길 12',lot:'경기도 오산시 연습동 2'};
  const index=await shopIndex([customer],[...Array(123).fill(elsewhere),shop]);
  assert.equal(matchShop(customer,index(customer),catalog).status,'MATCH');
  assert.equal(shopSupplyKey(customer),shopSupplyKey(shop));
});
test('한 글자 및 숫자 상호는 주소가 일치하는 경우에만 허용한다',()=>{
  for(const name of ['봄','4','1024']){
    const row={...customer,customerName:name};
    const item={...shop,name,branch:''};
    assert.ok(shopSearchTerms(row).length);
    assert.equal(matchShop(row,[item],catalog).status,'MATCH');
    assert.notEqual(matchShop({...row,basicAddress:row.basicAddress+'1'},[item],catalog).status,'MATCH');
  }
});
test('숫자 도로명, 괄호·부번·산번지와 층호수 처리',()=>{
  const parse=text=>prepareShopAddress('경기도 오산시 '+text);
  assert.deepEqual(parse('연습대로10길88-9 (연습동) 지하 1층').queries,['경기도 오산시 연습대로10길 88-9']);
  assert.deepEqual(parse('연습리 산15-3 (연습)').queries,['경기도 오산시 연습리 산 15-3']);
  assert.deepEqual(parse('연습동 15번지의 3').queries,['경기도 오산시 연습동 15-3']);
  assert.equal(parse('연습로 213층').requiresBuildingProof,true);
  for(const item of ['연습로 10-','연습로 10 / 22','연습로 10-2-3'])assert.deepEqual(parse(item).queries,[]);
  assert.equal(prepareShopAddress('[18100] 경기 오산시 연습동 2').postcode,'18100');
});
