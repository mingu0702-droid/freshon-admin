import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {randomUUID} from 'node:crypto';
import {createManualMapPins} from '../src/opsmap-abc/manualMapPins.js';
import {coordinateAddressHash} from '../src/opsmap-abc/opsmapAutoCoordinates.js';
import {isDedicatedRoute} from '../public/opsmap/fixed-delivery-weekdays.mjs';

test('manual projection uses one validated staff scope, no per-pin upstream or stale pin fallback',async()=>{
  let reads=0, hub=0, scope, state={};
  const address='테스트로 12', hash=coordinateAddressHash(address);
  const pins=createManualMapPins({
    env:{OPSMAP_MANUAL_PIN_WRITES:'1',OPSMAP_MANUAL_PIN_DURABLE_CONFIRMED:'1',MAP_STAFF_ID:'fixture',OPSMAP_MANUAL_PIN_WRITER_ID:'fixture'},
    authorizeWrite:()=>true,
    store:{kind:'github-production-cas-v1',transaction:fn=>fn(state, next=>{state=next;})},
    backupStore:{transaction:fn=>fn({},()=>{})},
    readCustomer:async()=>{hub++;throw Error('unexpected customer lookup')},
    readCurrentCustomer:async customerCode=>({customerCode,address}),
    readProjectionScope:async()=>{reads++;return scope;}
  });
  assert.deepEqual(await pins.projection(),[]);assert.equal(reads,0);
  for(const code of ['T11','T22','T33','T44']){
    await pins.mutate(code,'save',{expectedRevision:0,requestId:randomUUID(),latitude:37,longitude:127,originalAddressHash:hash},{assertSession:async()=>{}});
  }
  const row=(customerCode,basicAddress)=>({customerCode,basicAddress,lifecycle:'ACTIVE',addressHash:coordinateAddressHash(basicAddress)});
  scope={codes:new Set(['T11','T22','T33']),dispatchVersion:'v1',registry:{dispatchVersion:'v1',rows:[
    row('T11',address),row('T22','새주소'),row('T55',address)]}};
  const result=await pins.projection();
  assert.equal(reads,1);assert.equal(hub,0);
  assert.deepEqual(result.map(x=>[x.customerCode,x.latitude]),[['T11',37],['T22',null],['T33',null]]);
  assert.equal(JSON.stringify(result).includes(address),false);
  scope.registry.rows[0].addressHash='0'.repeat(64);
  assert.equal((await pins.projection())[0].longitude,null);
  scope.dispatchVersion='v2';
  await assert.rejects(pins.projection(),/REGISTRY_UNAVAILABLE/);
  state.manualPins.customers.T11.current.latitude=35;
  await assert.rejects(pins.projection(),/AUDIT_INVALID/);
  assert.equal(hub,0);
});

test('dedicated BASE contact never requests regular driver, actual dispatch still resolves',async()=>{
  const host={dataset:{},replaceChildren(){this.textContent=''},removeAttribute(){}};
  const window={addEventListener(){},MapFixedDeliveryWeekdays:{isDedicatedRoute}};
  runInNewContext(readFileSync(new URL('../public/opsmap/map-driver-contact.js',import.meta.url),'utf8'),{window,document:{body:{dataset:{mapStaffState:'authenticated'}}},AbortController,URLSearchParams,Date});
  let calls=0;
  const api=window.MapDriverContact.create({getTarget:()=>host,fetcher:async()=>{calls++;return {ok:true,json:async()=>({ok:false})}}});
  for(const customerCode of ['T11','T22','T33'])await api.load({customerCode,context:'BASE',vehicle:'오산직송'});
  assert.equal(calls,0);assert.equal(host.dataset.state,'DEDICATED');
  await api.load({customerCode:'T11',context:'DATE_ROUTE',vehicle:'101'});
  await api.load({customerCode:'T11',context:'BASE',vehicle:'101'});
  assert.equal(calls,2);
});
