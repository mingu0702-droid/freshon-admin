import {test} from 'node:test';
import assert from 'node:assert/strict';
import {routeGrid,matchingPairs,filterPairs} from '../public/opsmap/adjacent-routes.mjs';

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

test('a route pair counts each participating customer once, not each end of every edge',async()=>{
  const rows=[a,store('B','104',25,{customerName:'우리 동네'}),store('C','104',20),store('D','104',30),
    store('E','1101',-96),store('F','115',1200)];
  const grid=await build([...rows,rows[1]]);
  const groups=grid.pairs(100);
  assert.equal(groups.length,2);
  assert.equal(grid.result(100).rows.length,5);
  const [first]=groups;
  assert.deepEqual([first.left,first.right,first.stores.size,first.count],['101','104',4,3]);
  assert.deepEqual(grid.relations(first,100).map(edge=>[edge.left.customerCode,edge.right.customerCode,Math.round(edge.meters)]),
    [['A','C',20],['A','B',25],['A','D',30]]);
  assert.deepEqual(matchingPairs(groups,'우리동네'),[first]);
  assert.deepEqual(matchingPairs(groups,'101호'),groups);
  assert.deepEqual(matchingPairs(groups,'1101호'),[groups[1]]);
  assert.deepEqual(matchingPairs(groups,'01호'),[]);
  assert.deepEqual(matchingPairs(groups,'104'),[first]);
  assert.equal(grid.pairs(100),groups);
});

test('new and Cheok are independently optional, including their orphan peers',async()=>{
  const grid=await build([a,store('B','척01',50),store('C','오산신규',800),store('D','103',810)]);
  const codes=(newOff,cheokOff)=>grid.result(100,newOff,cheokOff).rows.map(r=>r.customerCode);
  assert.deepEqual(codes(),['A','B','C','D']);
  assert.deepEqual(codes(false,true),['C','D']);
  assert.deepEqual(codes(true,false),['A','B']);
  assert.deepEqual(codes(true,true),[]);
  assert.deepEqual(grid.neighbors('A',100,false,true),[]);
  assert.deepEqual(grid.neighbors('B',100,true,false).map(x=>x.row.customerCode),['A']);
});
test('filter orientation uses cached undirected groups without mutating them',async()=>{
  const grid=await build([a,store('B','208',30),store('C','용11',60),store('D','척01',65),
    store('E','오산신규',80),store('F','용2',98),store('G','208',20)]);
  const cached=grid.pairs(100),order=cached.map(g=>[g.left,g.right]);
  const {bases,peers,items}=filterPairs(cached,{base:'208',peer:'101'});
  assert.deepEqual(bases,['101','208','용2','용11','척01','오산신규']);
  assert.deepEqual(peers,bases.filter(x=>x!=='208'));
  assert.deepEqual(items.map(g=>[g.left,g.right,g.stores.size]),[['208','101',3]]);
  assert.deepEqual(grid.relations(items[0],100).map(x=>x.left.customerCode),['G','B']);
  assert.equal(filterPairs(cached,{peer:'101'}).items.every(g=>g.right==='101'),true);
  assert.equal(filterPairs(grid.pairs(100,true,true),{base:'척01',peer:'101'}).peer,'');
  for(const sort of ['distance','stores']){
    const {items:sorted}=filterPairs(cached,{sort});
    assert(sorted.every((g,i)=>!i||(sort==='distance'?sorted[i-1].min<=g.min:sorted[i-1].stores.size>=g.stores.size)));
  }
  assert.deepEqual(cached.map(g=>[g.left,g.right]),order);
});
test('grid summary and selected edges match an independent all-pairs reference for every radius and exclusion',async()=>{
  const rows=Array.from({length:72},(_,i)=>store('C'+i,['112','105','오산신규','용10','척01','128'][i%6],
    ((i*71)%1220)-610,{lng:127+((i*29)%71)/3800}));
  const grid=await build(rows);
  const expectedCodes=edges=>new Set(edges.flat());
  const compare=new Intl.Collator('ko',{numeric:true}).compare;
  for(const exclude of [false,true])for(const cheok of [false,true])for(const radius of [100,300,500,1000]){
    const expected=new Map();
    for(const one of rows)for(const two of rows){
      if(compare(one.baseVehicle,two.baseVehicle)>=0)continue;
      if(exclude&&[one.baseVehicle,two.baseVehicle].includes('오산신규'))continue;
      if(cheok&&[one.baseVehicle,two.baseVehicle].some(v=>v.startsWith('척')))continue;
      const rad=Math.PI/180;
      const meters=12742000*Math.asin(Math.hypot(Math.sin((one.lat-two.lat)*rad/2),
        Math.sqrt(Math.cos(one.lat*rad)*Math.cos(two.lat*rad))*Math.sin((one.lng-two.lng)*rad/2)));
      if(meters>radius)continue;
      const id=one.baseVehicle+'|'+two.baseVehicle;
      if(!expected.has(id))expected.set(id,[]);
      expected.get(id).push([one.customerCode,two.customerCode]);
    }
    const pairs=grid.pairs(radius,exclude,cheok);
    assert.equal(pairs.length,expected.size);
    assert.equal(new Set(pairs.map(g=>g.left+'|'+g.right)).size,expected.size);
    assert.deepEqual(new Set(grid.result(radius,exclude,cheok).rows.map(row=>row.customerCode)),expectedCodes([...expected.values()].flat()));
    for(const [i,group] of pairs.entries()){
      const prev=pairs[i-1],edges=expected.get(group.left+'|'+group.right);
      assert.ok(!prev||prev.stores.size>group.stores.size||
        (prev.stores.size===group.stores.size&&prev.min<=group.min));
      assert.equal(group.count,edges.length);
      assert.deepEqual(new Set([...group.stores].map(row=>row.customerCode)),expectedCodes(edges));
      const details=grid.relations(group,radius);
      assert.equal(details[0].meters,group.min);
      assert.deepEqual(details.map(e=>[e.left.customerCode,e.right.customerCode]).sort(),edges.sort());
      assert.ok(details.every((e,n)=>!n||details[n-1].meters<=e.meters));
    }
  }
});
