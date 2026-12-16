import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {createStageStoreDetails} from '../src/stageStoreDetails.js';
import {customerRegistryAddressHash} from '../src/customerRegistry.js';
import '../public/opsmap/phase2b-ui-helpers.js';

const date='2026-12-16', stamp='2026-12-15T19:34:00.000Z';
const version='a'.repeat(64), generation='b'.repeat(64);
const identity={customerCode:'S990081',date};
function registration(code=identity.customerCode){
  return {customerCode:code,customerName:'Current',basicAddress:'Street 1',
    addressHash:customerRegistryAddressHash('Street 1'),sourceUpdatedAt:stamp,lifecycle:'ACTIVE'};
}
const registered=registration();
const previous={customerCode:identity.customerCode,customerName:'Old',address:'Street 1',
  originalAddressHash:registered.addressHash,detailAddress:'Unit 1',sourceUpdatedAt:stamp};
const archive=rows=>({asOf:date,generation,snapshot:{rows,sourceGeneration:generation}});
const registry=rows=>({rows,ref:{version}});
const options={registryOnly:true,load:()=>assert.fail('No external lookup')};
test('current read stays inside the verified operating scope, dated read remains independent',async()=>{
  let active=registry([registered]);
  const read=createStageStoreDetails({currentRegistry:()=>active,publication:()=>archive([previous])});
  const current=(await read(identity,options)).value;
  assert.equal(current.customerName,'Current');
  assert.equal(current.address,'Street 1');
  assert.equal(current.detailAddress,'Unit 1');
  assert.equal(current.registryVersion,version);
  for(const rows of [[],[registered,registered],[{...registered,lifecycle:'DELETED'}],
    [registration('S990082')],[{...registered,basicAddress:'Changed'}]]){
    active=registry(rows);
    const result=await read(identity,options);
    assert.equal(result.value.sourceBasis,'ADDRESS_UNVERIFIED');
    assert.equal(result.value.address,undefined);
  }
  active=undefined;
  assert.equal((await read(identity,options)).value.sourceBasis,'ADDRESS_UNVERIFIED');
  assert.equal((await read(identity,{...options,registryOnly:false})).value.customerName,'Old');
});
test('a supplement requires the same customer, verified address and source revision',async()=>{
  for(const delta of [{address:'Street 2'},{originalAddressHash:generation},{customerCode:'S990082'},
    {addressChanged:true},{currentAddressHash:generation},{sourceUpdatedAt:undefined},
    {sourceUpdatedAt:'2026-12-01T00:00:00Z'}]){
    const read=createStageStoreDetails({currentRegistry:()=>registry([registered]),
      publication:()=>archive([{...previous,...delta}])});
    const data=(await read(identity,options)).value;
    assert.equal(data.customerName,'Current');
    assert.equal(data.address,'Street 1');
    assert.equal(data.detailAddress,null);
    assert.equal(data.detailAddressState,'UNOBSERVED');
  }
});

const script=readFileSync(new URL('../public/opsmap/map-phase2b-runtime.js',import.meta.url),'utf8');
const body=script.slice(script.indexOf('  function hasLatestStoreAddress('),script.indexOf('  function scrollSelectedInside('));
const refresh=script.slice(script.indexOf('  function refreshRegisteredSelection('),script.indexOf('  const storeDetailFlights'));
function setup(){
  const nodes={},row={...registered,address:registered.basicAddress,customerRegistryVersion:version,
    currentAddressHash:registered.addressHash,customerRegistryStatus:'ACTIVE'};
  const $=key=>nodes[key]??={dataset:{}};
  $('#detail .storeName').textContent=row.customerName;
  $('#detailBasicAddress').textContent=row.address;
  const state={mode:'BASE_60D',selected:row,detailRequestId:0};
  const context={primaryStartup:true,generalMap:true,state,row,document:{body:{dataset:{mapStaffState:'authenticated'}}},
    window:{},customerRegistry:{currentVersion:()=>version},snapshotMeta:{},storeDetailMemory:new Map(),
    storeDetailFlights:new Map(),URLSearchParams,performance,Phase2bUi:globalThis.Phase2bUi,
    stageAddressBatchEnabled:()=>true,storeDetailDate:()=>date,liveAddressLocations:null,$,
    positionDetailPopup(){},isSilentRequestError:()=>false,storesByCode:new Map()};
  runInNewContext(body+refresh,context);
  return context;
}
const valid={customerCode:identity.customerCode,customerName:'Old',address:'Street 1',detailDate:date,
  sourceBasis:'OPERATING_REGISTRY',registryVersion:version,addressHash:registered.addressHash,
  detailAddress:'Unit 1',detailAddressState:'PRESENT'};
test('an old server response, another publication or address cannot replace card fields',async()=>{
  for(const change of [{sourceBasis:'STAGE_VERIFIED_REGISTRY'},{address:'Street 2'},
    {addressHash:generation},{registryVersion:generation},{customerCode:'S990082'},{}]){
    const ctx=setup();
    ctx.$('#detailAddressValue').textContent='확인 중…';
    ctx.fetchJson=async path=>{
      assert.match(path,/registryOnly=1/);
      return {data:{...valid,...change}};
    };
    await ctx.enrichStoreDetail(ctx.row);
    assert.equal(ctx.$('#detail .storeName').textContent,'Current');
    assert.equal(ctx.$('#detailBasicAddress').textContent,'Street 1');
    assert.equal(ctx.$('#detailAddressValue').textContent,Object.keys(change).length?'미확인':'Unit 1');
  }
});
test('delayed response cannot fill a different card, and same address with new version misses cache',async()=>{
  const ctx=setup();
  let resolve,calls=0;
  ctx.fetchJson=()=>{calls++;return new Promise(r=>{resolve=r;});};
  const pending=ctx.enrichStoreDetail(ctx.row);
  ctx.state.selected=registration('S990082');
  ctx.$('#detailBasicAddress').textContent='Other';
  resolve({data:valid});
  await pending;
  assert.equal(ctx.$('#detailBasicAddress').textContent,'Other');
  ctx.state.selected=ctx.row;
  await ctx.enrichStoreDetail(ctx.row);
  assert.equal(calls,1);
  ctx.customerRegistry.currentVersion=()=>generation;
  ctx.row.customerRegistryVersion=generation;
  const later=ctx.enrichStoreDetail(ctx.row);
  assert.equal(calls,2);
  resolve({data:valid});
  await later;
  assert.equal(ctx.$('#detailAddressValue').textContent,'미확인');
});
test('registry refresh rebinds the open card to the new row without inheriting fields',()=>{
  const ctx=setup(), next={...ctx.row,customerRegistryVersion:generation,customerName:'Next'};
  ctx.storesByCode.set(ctx.row.customerCode,next);
  ctx.selectStore=(item,_,focus)=>{assert.equal(item,next);assert.equal(focus,false);ctx.state.selected=item;};
  assert.equal(ctx.refreshRegisteredSelection(),true);
  assert.equal(ctx.state.selected.customerName,'Next');
  ctx.storesByCode.clear();
  ctx.closeMapDetail=()=>{ctx.state.selected=null;};
  assert.equal(ctx.refreshRegisteredSelection(),true);
  ctx.state.mode='DATE_ROUTE';
  assert.equal(ctx.refreshRegisteredSelection(),false);
});

test('a retained selection resolves to the active registry row before the detail card opens',()=>{
  const ctx=setup(), next={...ctx.row,customerRegistryVersion:generation,customerName:'Next'};
  const start=script.indexOf('  function selectStore(');
  const selection=script.slice(start,script.indexOf('    if(adjacent',start))+'return row;}';
  ctx.storesByCode.set(ctx.row.customerCode,next);
  ctx.closeMapDetail=()=>null;
  runInNewContext(selection,ctx);
  assert.equal(ctx.selectStore(ctx.row),next);
  ctx.storesByCode.clear();
  assert.equal(ctx.selectStore(ctx.row),null);
  ctx.state.mode='DATE_ROUTE';
  assert.equal(ctx.selectStore(ctx.row),ctx.row);
});

test('registry-only requests with no current reader never use a preserved customer',async()=>{
  const read=createStageStoreDetails({publication:()=>archive([previous])});
  const result=await read(identity,options);
  assert.equal(result.value.sourceBasis,'ADDRESS_UNVERIFIED');
  assert.equal(result.value.customerName,undefined);
  assert.equal(result.value.detailAddress,undefined);
});
