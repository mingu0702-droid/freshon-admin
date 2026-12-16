import test from 'node:test';
import assert from 'node:assert/strict';
import {createMapStartupReader} from '../src/opsmapMapStartup.js';
import {createOperatingRegistrationView} from '../src/opsmapOperatingRegistrationView.js';
import {createNightDispatchOperatingReader,nightDispatchCenters,nightDispatchBaselineEnd} from '../src/stageNightDispatchArchive.js';
import {datesFor} from '../src/shadowCoverage/coverageFiles.js';
import {withObservedDays} from '../src/stageRecentOperations.js';
import {createStageDatedDeliveryReader} from '../src/stageDatedDelivery.js';
import {STAGE_ORIGIN,STAGE_SERVICE} from '../src/stageScope.js';

const date='2026-12-16', checkedAt=date+'T03:00:00.000Z',now=()=>Date.parse(checkedAt);
const version='b'.repeat(64);
const stores=nightDispatchCenters.map((centerGroup,i)=>({
  customerCode:'S'+(100+i),centerGroup,customerName:'fixture '+i,lifecycle:'ACTIVE',
  addressHash:version,verifiedLocation:{lat:36+i,lng:127,addressHash:version}
}));
const fixed=stores.map(({customerCode},i)=>({customerCode,baseVehicle:String(101+i),baseVehicleVersion:version,
  baseVehicleSource:'FIXED_DISPATCH_PRIMARY',baseVehicleCheckedAt:checkedAt}));
function day(d){
  return stores.map(({centerGroup,customerCode},i)=>({date:d,centerKey:centerGroup,sourceSha256:version,
    rows:[[customerCode,[fixed[i].baseVehicle]]]}));
}
for(const failure of ['login',401,403,'timeout','offline']){
  test('verified 90-day map restores concurrently with Delivery '+failure,async()=>{
    let available=false,attempts=0;
    const dates=createStageDatedDeliveryReader({now,env:{RENDER_EXTERNAL_URL:STAGE_ORIGIN,RENDER_SERVICE_ID:STAGE_SERVICE,
      OPSMAP_STAGE_DELIVERY_DATED_ENABLED:'1',OPSMAP_STAGE_DELIVERY_DATED_REUSE_APPROVED:'1',
      OPSMAP_STAGE_DELIVERY_PHOTO_USE_EXISTING_ADMIN:'1',DELIVERY_ADMIN_ID:'fixture',DELIVERY_ADMIN_PASSWORD:'fixture'},
      fetchImpl:async url=>{
        if(url.pathname==='/api/auth/login')return failure==='login'?Response.json({ok:false}):Response.json({accessToken:'fixture'});
        attempts++;
        if(failure==='offline')throw new TypeError('offline');
        if(failure==='timeout')throw new DOMException('expired','AbortError');
        return new Response(null,{status:failure});
      }});
    const readOperating=createNightDispatchOperatingReader({now,archive:{
      readOperatingBaseline:async()=>datesFor(nightDispatchBaselineEnd,90).flatMap(day),readDay:async d=>day(d)}});
    const registry={ref:{version,count:stores.length,checkedAt},rows:stores};
    const scoped=createOperatingRegistrationView({readDispatch:readOperating,readRegistry:async()=>registry});
    const read=createMapStartupReader({operatingOnly:true,readOperating,
      readSnapshot:()=>available?{rows:stores,sourceGeneration:version}:null,
      readRegistry:async()=>(await scoped.read()).registry,
      readFixed:async()=>({ok:true,transferVersion:version,meta:{basis:'FIXED_DISPATCH_PRIMARY',
        version,checkedAt,stale:false,total:fixed.length},data:fixed}),
      snapshotMeta:s=>({sourceGeneration:s.sourceGeneration}),projectSnapshot:s=>s.rows});
    assert.equal(await read(true),null);
    assert.equal(read.operatingReady(),false);
    available=true;
    const [result]=await Promise.all([read(true),assert.rejects(dates.readContract(date,'osan',null),
      e=>e.code==='DELIVERY_SOURCE_'+({login:'READ_UNAVAILABLE',401:'AUTH_REQUIRED',403:'FORBIDDEN',timeout:'TIMEOUT',offline:'READ_UNAVAILABLE'}[failure]))]);
    assert.equal(read.operatingReady(),true);
    assert.equal(dates.readRetained(date),null);
    const {data}=JSON.parse(await result.identity());
    assert.equal(data.operating.verifiedScopes,270);
    assert.deepEqual(data.registry.rows.map(s=>s.customerCode),stores.map(s=>s.customerCode));
    assert.deepEqual(data.fixed.rows.map(s=>s.baseVehicle),fixed.map(s=>s.baseVehicle));
    const search=JSON.parse(await (await read.searchIndex()).identity());
    assert.deepEqual(search.rows.map(r=>r.slice(-2)),stores.map(s=>[s.verifiedLocation.lat,s.verifiedLocation.lng]));
    const calls=attempts;
    available=false;
    assert.equal((await read(true)).retained,true);
    assert.equal(read.operatingReady(),true);
    assert.equal(attempts,calls);
  });
}

test('missing completion observations stay unknown, and confirmed dispatch or order cannot substitute for them',()=>{
  const days=[
    {date,source:'delivery_admin',rows:[{customerCode:'S100',evidence:'dispatch_confirmed'}]},
    {date,source:'wms_dispatch',rows:[{customerCode:'S101',evidence:'dispatch_confirmed'}]},
    {date,source:'freshon_orders',rows:[{customerCode:'S102',evidence:'order_confirmed'}]},
    {date:'2026-12-15',source:'delivery_admin',rows:[{customerCode:'S103',evidence:'delivery_completed'}]}
  ];
  const stats=withObservedDays(['S100','S101','S102','S103'].map(code=>[code,[1,1,1]]),{days},date).map(([,row])=>row.at(-1));
  for(const stat of stats.slice(0,3)){
    assert.equal(Object.hasOwn(stat,'delivered90'),false);
    assert.equal(Object.hasOwn(stat,'lastDelivery'),false);
  }
  assert.equal(stats[2].orderDays90,1);
  assert.equal(stats[3].delivered90,1);
  assert.equal(stats[3].lastDelivery,'2026-12-15');
});
