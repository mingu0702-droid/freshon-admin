import assert from 'node:assert/strict';
import test from 'node:test';
import {classifyFranchise,createFranchiseRegions,franchiseBusinesses,summarizeFranchises} from '../public/opsmap/franchise-layer.mjs';
import {loadCoarseMapBoundaries} from '../public/opsmap/map-boundary-assets.mjs';

const regions=createFranchiseRegions([
 ['경기도',37.4,127.2],['경기도 광주시',37.4,127.3],['경기도 수원시',37.28,127.00],
 ['경기도 수원시 영통구',37.26,127.05],['광주광역시',35.15,126.85],['광주광역시 북구',35.2,126.89],
 ['부산광역시',35.17,129.05],['부산광역시 북구',35.23,129.01]
]);
const row=(customerCode,customerName,address,located=true)=>({customerCode,customerName,address,located});

test('franchise classification protects the exclusion priority and ambiguous brand names',()=>{
  assert.equal(classifyFranchise(' S- 001. 할 맥 오산점 '),'역전할머니맥주');
  assert.equal(classifyFranchise('(직영) 후참잘 오산 물류거점'),'후라이드참잘하는집');
  assert.equal(classifyFranchise('(RS) 할맥 오산점'),null);
  assert.equal(classifyFranchise(' Ｎ＋_더맨타코 지점'),null);
  assert.equal(classifyFranchise('네이버 플러스 더맨타코 지점'),null);
  assert.equal(classifyFranchise('할맥 / 치킨플러스 공동 운영'),null);
  assert.equal(classifyFranchise('선명상회 할맥 식자재 취급점'),null);
});

test('only current official-dispatch codes are counted once and missing coordinates retain their district',()=>{
  const rows=[
    row('S1','할맥 광주시점','경기 광주시 별길 1',false),
    row('S1','할맥 광주시점','경기 광주시 별길 1',false),
    row('S2','치킨플러스 수원점','경기도 수원시 영통구 별길 2'),
    row('S3','(RS) 할맥 광주시점','경기 광주시 별길 3'),
    row('S4','후참잘 광주점','광주광역시 북구 별길 4'),
    row('S5','준코 북구점','북구 별길 5')
  ];
  const cohort=new Map(['S1','S2','S3','S5'].map(code=>[code,'2026-12-10']));
  const entries=franchiseBusinesses(rows,cohort,regions,row=>row.located);
  const result=summarizeFranchises(entries,null,'district');
  assert.equal(result.total,3);
  assert.equal(result.missing,1);
  assert.equal(result.areas.get('경기도 광주시').missing,1);
  assert.equal(result.areas.get('경기도 수원시 영통구').total,1);
  assert.equal(result.areas.get('권역 미확인').total,1);
  const subset=summarizeFranchises(entries,new Set(['치킨플러스','준코']),'province');
  assert.equal(subset.total,2);
  assert.equal(subset.areas.get('경기도').total,1);
  assert.equal(summarizeFranchises(entries,new Set(),'province').total,0);
  const after=franchiseBusinesses([...rows.slice(1),row('S4','더맨타코 광주점','광주 북구 별길 4')].reverse(),
    new Map([['S4','2026-12-11']]),regions,row=>row.located);
  assert.equal(after.length,1);
  assert.equal(after[0].brand,'더맨타코');
});

test('a parent city with no matching district remains in the province and a dual prefix resolves an explicit city',()=>{
  const map=createFranchiseRegions([
    ['경기도',37.4,127.2],['경기도 수원시',37.28,127.00],['경기도 수원시 영통구',37.26,127.05],
    ['광주광역시',35.15,126.85],['광주광역시 북구',35.2,126.89]
  ]);
  assert.equal(map.identify('경기도 수원시 합성로 7').province.label,'경기도');
  assert.equal(map.identify('경기도 수원시 합성로 7').district,null);
  assert.equal(map.identify('전남광주통합특별시 광주광역시 북구 합성로 5').district.label,'광주광역시 북구');
});

test('coarse layer reads one verified province, shares its in-flight read and retries only failures',async t=>{
  const requests=[];
  let fail=true;
  t.mock.method(globalThis,'fetch',async url=>{
    const name=url.pathname.split('/').at(-1);
    requests.push(name);
    if(name==='national.json')return {ok:true,json:async()=>[['서울특별시'],['경기도']]};
    assert.equal(name,'province-2.json');
    if(fail){fail=false;return {ok:false};}
    return {ok:true,json:async()=>[['경기도 광주시']]};
  });
  const first=loadCoarseMapBoundaries('경기도');
  assert.equal(loadCoarseMapBoundaries('경기도'),first);
  await assert.rejects(first,/MAP_BOUNDARY_UNAVAILABLE/);
  const cached=loadCoarseMapBoundaries('경기도');
  assert.deepEqual(await cached,[['경기도 광주시']]);
  assert.equal(loadCoarseMapBoundaries('경기도'),cached);
  assert.deepEqual(requests,['national.json','province-2.json','province-2.json']);
});

test('Sejong addresses without a district resolve to the actual SGIS child key',()=>{
  const p='세종특별자치시', d=p+' 세종시';
  const region=createFranchiseRegions([[p],[d]]);
  for(const address of [p+' 도움로 1',d+' 도움로 1']){
    const found=region.identify(address);
    assert.equal(found.province?.label,p);
    assert.equal(found.district?.label,d);
  }
  assert.equal(createFranchiseRegions([[p]]).identify(p+' 도움로 1').district,null);
});
