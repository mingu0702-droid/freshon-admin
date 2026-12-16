// Synthetic identifiers, addresses and revision stamps only. Never read a real employee session.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {createStageStoreDetails} from '../src/stageStoreDetails.js';
import {customerRegistryAddressHash as hash} from '../src/customerRegistry.js';
import '../public/opsmap/phase2b-ui-helpers.js';

const stamp='2026-12-15T19:34:00.000Z', later='2026-12-16T02:00:00Z';
const date='2026-12-16', code='S990081', second='S990082';
const version='a'.repeat(64), generation='b'.repeat(64);
const current={customerCode:code,basicAddress:'Test Street',customerName:'Store A',centerGroup:'osan',
  addressHash:hash('Test Street'),sourceUpdatedAt:stamp,lifecycle:'ACTIVE'};
const archived={customerCode:code,address:'Test Street',customerName:'Store A',detailAddress:'Unit A',
  originalAddressHash:current.addressHash,sourceUpdatedAt:stamp};
const options={registryOnly:true,load:()=>assert.fail('No lookup allowed')};

async function read({now={},old={},asOf=date,other=false}={}){
  const fetch=createStageStoreDetails({
    currentRegistry:()=>({ref:{version},rows:[{...current,...now}]}),
    publication:()=>({generation,asOf,snapshot:{sourceGeneration:generation,
      rows:[{...archived,...old},...(other?[{...archived,customerCode:second,detailAddress:'Unit B'}]:[])]}})
  });
  return (await fetch({customerCode:now.customerCode??code,date},options)).value;
}

// An independent fixture states the current truth. The reader only sees the registry and
// the saved projection. An unavailable truth must not be counted as a proven omission.
const cases=[
 ['unchanged base and detail',{},'present'],
 ['name changes without a revision change',{now:{customerName:'Store B'}},'present'],
 ['center changes without a revision change',{now:{centerGroup:'honam'}},'present'],
 ['name only, source revision advances',{now:{customerName:'Store B',sourceUpdatedAt:later}},'omitted'],
 ['center only, source revision advances',{now:{centerGroup:'honam',sourceUpdatedAt:later}},'omitted'],
 ['non-address field outside the projection changes, source revision advances',{now:{sourceUpdatedAt:later}},'omitted'],
 ['timestamp alone advances',{now:{sourceUpdatedAt:later}},'omitted'],
 ['identical instant in Korea and UTC',{now:{sourceUpdatedAt:'2026-12-16T04:34:00+09:00'}},'present'],
 ['identical instant with fractional padding',{now:{sourceUpdatedAt:'2026-12-15T19:34:00.000000Z'}},'present'],
 ['basic address changed',{now:{basicAddress:'Test Road',addressHash:hash('Test Road')}},'stale'],
 ['unit changed at same base, saved revision older',{now:{sourceUpdatedAt:later}},'stale'],
 ['saved text conflicts with current address',{old:{address:'Other Street'}},'stale'],
 ['unit changed within one millisecond',{now:{sourceUpdatedAt:'2026-12-15T19:34:00.000001Z'}},'stale'],
 ['same base, different customer',{other:true,now:{customerCode:second}},'present'],
 ['missing latest revision',{now:{sourceUpdatedAt:''}},'unknown'],
 ['missing saved revision',{old:{sourceUpdatedAt:undefined}},'unknown'],
 ['after the end of the Korean day, before UTC midnight',{asOf:'2026-12-15'},'unknown'],
 ['invalid preservation calendar date',{asOf:'2026-13-01'},'unknown'],
 ...['2026-02-30T10:00:00Z','2026-12-15','2026-12-15T19:34:00'].map(sourceUpdatedAt=>
  ['insufficient revision '+sourceUpdatedAt,{old:{sourceUpdatedAt},now:{sourceUpdatedAt}},'unknown'])
];
for(const [name,scenario,truth] of cases)test(name,async()=>{
  const row=await read(scenario), expected=truth==='present';
  assert.equal(row.customerName,scenario.now?.customerName??current.customerName);
  assert.equal(row.address,scenario.now?.basicAddress??current.basicAddress);
  assert.equal(row.detailAddressState,expected?'PRESENT':'UNOBSERVED');
  assert.equal(row.detailAddress,expected?(scenario.other?'Unit B':'Unit A'):null);
});

const script=readFileSync(new URL('../public/opsmap/map-phase2b-runtime.js',import.meta.url),'utf8');
const source=script.slice(script.indexOf('  function hasLatestStoreAddress('),script.indexOf('  function scrollSelectedInside('));
function card(){
 const nodes={},requests=[];
 const row={...current,address:current.basicAddress,customerRegistryVersion:version,currentAddressHash:current.addressHash};
 const $=k=>nodes[k]??={dataset:{}};
 const ctx={primaryStartup:true,state:{mode:'BASE_60D',selected:row,detailRequestId:0},
  document:{body:{dataset:{mapStaffState:'authenticated'}}},window:{},
  customerRegistry:{currentVersion:()=>ctx.state.selected.customerRegistryVersion},snapshotMeta:{},
  storeDetailMemory:new Map(),storeDetailFlights:new Map(),URLSearchParams,performance,Phase2bUi:globalThis.Phase2bUi,
  stageAddressBatchEnabled:()=>true,storeDetailDate:()=>date,liveAddressLocations:null,$,
  positionDetailPopup(){},isSilentRequestError:()=>false,
  fetchJson:()=>new Promise(resolve=>requests.push(resolve))};
 runInNewContext(source,ctx);
 return {ctx,row,requests,label:$('#detailAddressValue')};
}
test('refresh while waiting and re-entry with the same code cannot reuse a previous version',async()=>{
 const {ctx,row,requests,label}=card();
 const first=ctx.enrichStoreDetail(row);
 const newer={...row,customerRegistryVersion:generation};
 ctx.state.selected=newer;
 const last=ctx.enrichStoreDetail(newer);
 const response=await read({old:{detailAddress:'Unit C'}});
 requests[1]({data:{...response,registryVersion:generation}});
 await last;
 requests[0]({data:await read()});
 await first;
 assert.equal(label.textContent,'Unit C');
 await ctx.enrichStoreDetail(newer);
 assert.equal(requests.length,2);
 assert.equal(label.textContent,'Unit C');
});
test('late response cannot overwrite a different customer at the same address',async()=>{
 const {ctx,row,requests,label}=card();
 const first=ctx.enrichStoreDetail(row);
 ctx.state.selected={...row,customerCode:second};
 const last=ctx.enrichStoreDetail(ctx.state.selected);
 requests[1]({data:await read({other:true,now:{customerCode:second}})});
 await last;
 requests[0]({data:await read()});
 await first;
 assert.equal(label.textContent,'Unit B');
});
