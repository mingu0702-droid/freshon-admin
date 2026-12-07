import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import test from 'node:test';
import {verifiedRegionDocuments,verifiedRegionQuery} from '../src/opsmap-abc/administrativePlaceSearch.js';
import {createOfficialAdminBoundaryQuery} from '../src/officialAdminBoundaryQuery.js';
import {pointInGeometry} from '../public/opsmap/admin-boundaries.mjs';

const window={};
const read=path=>readFile(new URL('../'+path,import.meta.url),'utf8');
vm.runInNewContext(await read('public/opsmap/administrative-region-search.js'),{window});
const {rows}=JSON.parse(await read('public/opsmap/assets/administrative-regions-v1.json'));
const index=window.OpsmapAdministrativeRegions.createIndex(rows);
const labels=term=>Array.from(index(term),row=>row.label);

test('qualified or unique locations have one official representative point',()=>{
  for(const [term,label] of [
    ['부산','부산광역시'],['진접','경기도 남양주시 진접읍'],['영남면','전라남도 고흥군 영남면'],
    ['울진읍','경상북도 울진군 울진읍'],['오산','경기도 오산시']
  ]){
    assert.deepEqual(labels(term),[label]);
    const [{lat,lng,bounds:[west,south,east,north]}]=index(term);
    assert.ok(west<=lng&&lng<=east&&south<=lat&&lat<=north);
  }
});

test('only ambiguous administrative terms require choices; store names and addresses stay on existing search',()=>{
  assert.deepEqual(labels('울진'),['경상북도 울진군','경상북도 울진군 울진읍']);
  assert.deepEqual(labels('고성군'),['강원특별자치도 고성군','경상남도 고성군']);
  assert.deepEqual(labels('광주'),['경기도 광주시','광주광역시']);
  for(const term of ['S271884','진접시장점','오산역','경기 오산시 성호대로 141'])assert.deepEqual(labels(term),[]);
});

test('legal names without a geometry only accept one exact Kakao REGION result',()=>{
  const name='제주특별자치도 서귀포시 영남동';
  assert.equal(verifiedRegionQuery('제주 서귀포시 영남동'),name);
  assert.equal(verifiedRegionQuery('영남'),null);
  assert.equal(verifiedRegionQuery('경기도 남양주시 진접읍'),null);
  const correct={address_type:'REGION',address_name:'제주 서귀포시 영남동',x:'126.4',y:'33.3'};
  assert.deepEqual(verifiedRegionDocuments([correct,{...correct,address_type:'REGION_ADDR'},{...correct,address_name:'제주 서귀포시 대천동'}],name),[correct]);
  assert.deepEqual(verifiedRegionDocuments([correct,{...correct,x:'126.301'}],name),[]);
});

test('optional boundaries fetch only the selected officially published township geometry',async()=>{
  const boundary=createOfficialAdminBoundaryQuery();
  for(const term of ['진접','영남면','울진읍']){
    const [{lat,lng,code}]=index(term);
    const geometry=await boundary.byCode(code);
    assert.ok(geometry&&pointInGeometry([lng,lat],geometry));
  }
  assert.equal(await boundary.byCode('no-boundary'),null);
});
