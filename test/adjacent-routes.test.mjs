import {test} from 'node:test';
import assert from 'node:assert/strict';
import {routeGrid} from '../public/opsmap/adjacent-routes.mjs';

const store=(customerCode,baseVehicle,meters=0,other={})=>({
  customerCode,baseVehicle,lat:37+meters/6371000*180/Math.PI,lng:127,
  baseVehicleGroup:'osan',centerGroup:'osan',baseVehicleState:'VERIFIED_MASTER',
  baseVehicleVersion:'a'.repeat(64),baseVehicleSource:'FIXED_DISPATCH_PRIMARY',...other
});
const build=rows=>routeGrid(rows,'osan',row=>!row.conflict);
const a=store('A','101');
for(const d of [499.9,500,500.1]){
  test('unrounded distance '+d,async()=>{
    const grid=await build([a,store('B','102',d)]);
    assert.equal(grid.result(500).rows.length,d<=500?2:0);
    assert.equal(grid.result(1000).count,2);
  });
}
test('same building, multiple neighbors, unique customer and route counts',async()=>{
  const grid=await build([a,a,store('A','102'),store('B','오산신규',250),store('C','102'),store('D','102',50)]);
  assert.equal(grid.result(500).rows.length,4);
  assert.equal(grid.result(500).count,3);
  assert.deepEqual(grid.neighbors('A',500).map(x=>x.row.customerCode),['C','D','B']);
  assert.deepEqual(grid.neighbors('C',100).map(x=>x.row.customerCode),['A']);
});
test('isolated exclusions and proof gate',async()=>{
  for(const b of [store('B','101'),store('B','오산직송'),store('B','영남신규'),store('B',''),
    ...[{centerGroup:'honam'},{baseVehicleGroup:'yeongnam'},{customerName:'Ｎ＋ 매장'},{baseVehicleStale:true},
       {baseVehicleState:'UNKNOWN'},{lat:null},{conflict:true}].map(x=>store('B','102',10,x))]){
    assert.equal((await build([a,b])).result(1000).rows.length,0);
  }
});

test('adjacent is Osan only and refuses other centers before scanning',async()=>{
  for(const center of ['yeongnam','honam']){
    await assert.rejects(routeGrid(null,center,()=>true),/ADJACENT_OSAN_ONLY/);
  }
});

test('excluding 오산신규 removes both ends of orphan edges and keeps regular neighbors',async()=>{
  const grid=await build([a,store('B','오산신규',50),store('C','102',340),store('D','103',510)]);
  assert.deepEqual(grid.result(300).rows.map(row=>row.customerCode),['A','B','C','D']);
  assert.deepEqual(grid.result(300,true).rows.map(row=>row.customerCode),['C','D']);
  assert.deepEqual(grid.neighbors('A',300,true),[]);
  assert.deepEqual(grid.neighbors('B',500,true),[]);
  assert.deepEqual(grid.neighbors('C',500,true).map(x=>x.row.customerCode),['D','A']);
  assert.equal(grid.result(500,true).count,3);
  assert.equal(grid.result(100,true).count,0);
  assert.equal(grid.result(100).count,2);
});
