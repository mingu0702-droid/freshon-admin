import assert from 'node:assert/strict';
import test from 'node:test';
import '../public/opsmap/phase2b-ui-helpers.js';
import '../public/opsmap/map-period-ui.js';
import '../public/opsmap/new-area-detail-panel.js';

const {distanceKm,indexedNearbyStores,nearestRegisteredStore}=globalThis.Phase2bUi;
const {spatialIndex}=globalThis.MapPeriodUi;
const {rankNearby}=globalThis.MapNewAreaDetailPanel;
const origin={lat:37.5,lng:127};
const north=(customerCode, meters)=>({customerCode,customerName:customerCode,
  lat:origin.lat+meters/6371000*180/Math.PI,lng:origin.lng});

test('indexed address lookups preserve exact nearest distances and paginated order',()=>{
  const rows=[
    north('S2',499),north('S1',499),north('S3',501),north('S4',1250),north('S5',1950),
    north('S6',1999),north('S7',3000),north('S8',7000),
    {...origin,customerCode:'S9',customerName:'S9',lat:origin.lat+0.004,lng:origin.lng+0.004},
  ];
  const index=spatialIndex(rows);
  assert.deepEqual(indexedNearbyStores(origin,index,1).map(row=>row.customerCode).sort(),['S1','S2']);
  assert.equal(nearestRegisteredStore(origin,indexedNearbyStores(origin,index,1)).customerCode,'S1');
  assert.ok(distanceKm(origin,rows[2])>0.5);

  for(const point of [origin,{lat:36,lng:126},{lat:33.1,lng:124.1}]){
    const local=indexedNearbyStores(point,index,1);
    assert.deepEqual(nearestRegisteredStore(point,local??index.valid),nearestRegisteredStore(point,index.valid));
    const whole=rankNearby(point,index.valid,distanceKm);
    const bounded=rankNearby(point,index.valid,distanceKm,null,index);
    assert.deepEqual(bounded.nearest,whole.nearest);
    assert.deepEqual(bounded.stores,whole.stores);
    assert.equal(bounded.storeCount,whole.storeCount);
    assert.deepEqual(bounded.readPage(5,200),whole.readPage(5,200));
  }
  assert.equal(indexedNearbyStores({lat:36,lng:126},index,6),null);
});
