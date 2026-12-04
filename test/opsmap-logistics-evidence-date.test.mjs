import assert from 'node:assert/strict';
import test from 'node:test';
import '../public/opsmap/map-period-ui.js';

const {logisticsDecisionBasis,isJejuDeliveryAddress}=globalThis.MapPeriodUi;

test('logistics shows the source observation day and the 90-day dispatch window independently',()=>{
  const actual={startDate:'2026-09-05',endDate:'2026-12-03',complete:true};
  const master={sourceObservationDate:'2026-12-04',checkedAt:'2026-12-05T01:00:00Z',stale:false};
  const {fixedReference,label}=logisticsDecisionBasis(actual,master);
  assert.match(fixedReference,/2026\.12\.04$/);
  assert.match(label,/2026\.09\.05 ~ 2026\.12\.03$/);
  assert.doesNotMatch(label,/2026\.12\.05/);
});

test('logistics never replaces unknown dates with the refresh day or an unverified lookup range',()=>{
  const gap={startDate:'2026-09-05',endDate:'2026-12-05',complete:false};
  const missing=logisticsDecisionBasis(gap,{checkedAt:'2026-12-05T01:00:00Z'});
  assert.match(missing.label,/기준일 미확인 \| 배차 조회기간 미확인$/);
  const stale=logisticsDecisionBasis({startDate:'2026-09-05',endDate:'2026-12-03',complete:true,staleWindow:true},
    {sourceObservedAt:'2026-12-03T21:35:00Z',stale:true});
  assert.match(stale.label,/2026\.12\.04 · 최신 배정 미확인 \| 배차 조회기간 2026\.09\.05 ~ 2026\.12\.03 · 최신 확정배차 확인 필요/);
});

test('explicit Jeju addresses are recognized without treating business names as a region',()=>{
  for(const address of ['제주특별자치도 제주시 중앙로 1','제주시 중앙로 1','서귀포시 중앙로 1'])
    assert.equal(isJejuDeliveryAddress(address),true);
  for(const address of ['서울 강남구 제주식당','제주돼지 서울역점','제주지점 서울'])
    assert.equal(isJejuDeliveryAddress(address),false);
});
