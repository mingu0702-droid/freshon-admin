import {test} from 'node:test';
import assert from 'node:assert/strict';
import {customerRegistryAddressHash} from '../src/customerRegistry.js';
import {createPostalOperatingJoin} from '../src/shadowCoverage/postalOperatingJoin.js';
import {projectConfirmedPostalDensity,dispatchDistances} from '../src/shadowCoverage/postalOperations.js';

const basicAddress='테스트로 1',addressHash=customerRegistryAddressHash(basicAddress);
const row=customerCode=>({customerCode,customerName:'store',basicAddress,addressHash,centerGroup:'osan',
  lifecycle:'ACTIVE',verifiedLocation:{addressHash,lat:37,lng:127,kind:'BUILDING'}});
const version='a'.repeat(64),window={version,endDate:'2026-12-15',batches:[
  {date:'2026-12-15',centerKey:'osan',codes:['S1','S2','S3','S4','S5']},
  {date:'2026-12-15',centerKey:'honam',codes:['S6']}]};
const tile={box:[126,36,128,38],zones:[{box:[126e6,36e6,128e6,38e6],id:12345,
  rings:[[126e6,36e6,128e6,36e6,128e6,38e6,126e6,38e6,126e6,36e6]]}]};
const base={registryVersion:version,assignments:new Map([['S1',{center:'osan',area:22222}]]),
  points:new Map([['S1',{lat:35,lng:126}]])};

test('operating point, held postal area, center mismatch, stale point and out-of-window snapshot are independent',async()=>{
  const scope={registry:{ref:{version},dispatchVersion:version,rows:[
    row('S1'),row('S2'),{...row('S3'),verifiedLocation:null},{...row('S4'),lifecycle:'DELETED'},
    {...row('S5'),verifiedLocation:null},row('S6')]},
    snapshot:{rows:['S3','S5','S9'].map(customerCode=>({customerCode,coordinateStatus:'CONFIRMED',
      originalAddressHash:customerCode==='S3'?'f'.repeat(64):addressHash,lat:37,lng:127}))}};
  const read=createPostalOperatingJoin();
  let calls=0;
  const run=()=>read(scope,window,base,version,code=>code==='S2',async function*(){calls++;yield tile;});
  const [a,b]=await Promise.all([run(),run()]);
  assert.equal(a,b);
  assert.equal(calls,1);
  assert.equal(a.assignments.get('S1').area,12345);
  assert.equal(base.assignments.get('S1').area,22222);
  assert.deepEqual([...a.points.keys()],['S1','S2','S5','S6']);
  const project=center=>projectConfirmedPostalDensity(window,a.assignments,{days:90,center,operatingPoints:a.points,areaSize:()=>1});
  const all=project('all');
  assert.deepEqual([...all.active.keys()],['S1','S5']);
  assert.equal(all.summary.operatingStores,4);
  assert.equal(all.summary.postalStores,2);
  assert.equal(project('honam').nearbyCodes.size,0);
  assert.deepEqual(dispatchDistances(all.nearbyCodes,a.points,[37,127],500,all.active),
    {nearby500:4,nearest:0,nearby:4,radius:500,unassigned500:2});
  scope.registry={...scope.registry,ref:{version:'b'.repeat(64)}};
  assert.notEqual((await run()).key,a.key);
  assert.equal(calls,2);
  scope.registry.dispatchVersion='d'.repeat(64);
  assert.throws(run,/REGISTRATION_CHANGED/);
});

test('failed geometry does not poison cache; ambiguous zones do not suppress distance',async()=>{
  const scope={registry:{ref:{version},dispatchVersion:version,rows:[row('S1')]},snapshot:{rows:[]}};
  const read=createPostalOperatingJoin();
  let first=true;
  const run=()=>read(scope,window,base,version,()=>false,async function*(){
    if(first){first=false;throw Error('tile unavailable');}
    yield tile;yield tile;
  });
  await assert.rejects(run(),/tile unavailable/);
  const result=await run();
  assert.equal(result.points.size,1);
  assert.equal(result.assignments.size,0);
});