import {test} from 'node:test';
import assert from 'node:assert/strict';
import {auditOperating,createIndexHarness,probeLocal} from './audit/ops17-search-snapshot.mjs';

const code='S990001';
const row=(v='a',name='가상상품 (테스트점)')=>({customerCode:code,customerName:name,address:'합성로 10',
  customerRegistryVersion:v,customerRegistryStatus:'ACTIVE'});
const stale={...row('old','사라진상호'),address:'과거로 10'};
const fixture=()=>{
  const current=row();
  const c=createIndexHarness([current],{currentVersion:()=>current.customerRegistryVersion,isRetired:()=>false});
  const results={};
  let buttons=[];
  Object.defineProperty(results,'innerHTML',{set:html=>{
    buttons=[...html.matchAll(/data-result="(\d+)"/g)].map(m=>({dataset:{result:m[1]}}));
  }});
  const query={setAttribute(){},value:current.customerName};
  Object.assign(c,{primaryStartup:true,window:{},latestSnapshotRows:[stale],storesByCode:c.generalRegistryRows,
    coordinateByCode:new Map([[code,stale]]),dateReady:true,esc:String,
    closeUnifiedSearchResults(){buttons=[]},$:x=>x==='#results'?results:query,$$:()=>buttons,
    selectUnifiedSearchStore(r){c.state.selected=r},setSearchState(s){c.message=s}});
  const run=async text=>c.executePeriodSearch(text,{mark(){},count(){},finish(){}},1,new AbortController());
  return {c,current,run,buttons:()=>buttons,query};
};
test('previous snapshot cannot bring back the former name before the operating search index is ready',()=>{
  const {c,current}=fixture();
  for(const warm of [false,true]){
    if(warm)c.getSearchIndex();
    assert.equal(c.rankLocalStoreNames(stale.customerName).length,0);
    for(const text of [current.customerName,'가상 상품','(테스트점)','가상-상품[테스트점]','테스트']){
      const r=c.rankLocalStoreNames(text);
      assert.equal(r.length,1);
      assert.equal(r[0],current);
    }
  }
});
test('a single staff search match is a selectable result until clicked, even after input is cleared',async()=>{
  for(const text of [code,row().customerName]){
    const {c,current,run,buttons,query}=fixture();
    await run(text);
    assert.equal(buttons().length,1);
    assert.equal(c.state.selected,undefined);
    query.value='';
    buttons()[0].onclick();
    assert.equal(c.state.selected,current);
  }
});
test('retained list button resolves current registration after a same-code name change',async()=>{
  const {c,current,run,buttons}=fixture();
  c.getSearchIndex();
  await run(current.customerName);
  const next=row('b','다시 변경된 매장');
  c.generalRegistryRows=new Map([[code,next]]);
  buttons()[0].onclick();
  assert.equal(c.state.selected,next);
  assert.equal(c.getSearchIndex().records.get(code).row,next);
});
test('an exited registration cannot fall back to the historical coordinate record on list click',async()=>{
  const {c,current,run,buttons}=fixture();
  await run(current.customerName);
  c.generalRegistryRows.clear();
  buttons()[0].onclick();
  assert.equal(buttons().length,0);
  assert.equal(c.state.selected,undefined);
});
test('only current addresses and names are indexed when the registration supersedes an old delivery',async()=>{
  const now=row();
  const {count}=await auditOperating({operating:[{...now,basicAddress:now.address,centerGroup:'osan',lifecycle:'ACTIVE'}],baseline:[stale]});
  assert.equal(count.flagged,1);
  assert.equal(count.flaggedMismatch,0);
  assert.equal(count.indexed,1);
  assert.equal(count.missingAddressLookup,0);
});
test('full and partial names with number suffixes are selectable without attempting a geocoder',async()=>{
  for(const name of ['상호 가상동1호점','상호 테스트로2점','상호 훈련리 123','상호 가상동3가 22','합성리45 브랜드','상호 [기본가2점]']){
    const item=row('a',name);
    const c=createIndexHarness([item],{currentVersion:()=>'a'});
    assert.equal(c.unifiedAddressQuery(name),true);
    for(const warm of [false,true]){
      if(warm)c.getSearchIndex();
      for(const q of [name,name.replaceAll(' ',''),'('+name+')']){
        assert.deepEqual(await probeLocal(c,q,code),{found:true,opened:false,addressBranch:false});
      }
      if(name.endsWith('호점'))assert.equal((await probeLocal(c,'가상동1호점',code)).found,true);
    }
  }
});
test('registered name fragments do not hijack exact road, lot or parcel searches',async()=>{
  const item=row('a','합성로10점 합성동18점 1234567890123456789');
  const c=createIndexHarness([item],{currentVersion:()=>'a'});
  for(const query of ['합성로 10','합성동 18','1234567890123456789']){
    assert.equal((await probeLocal(c,query,code)).addressBranch,true);
  }
});
test('staff can locate a registered branch by its original spelling or truncated input',async()=>{
  const name='(가상)상호이름 가상동1호점';
  const c=createIndexHarness([row('a',name)],{currentVersion:()=>'a'});
  for(const q of [name,name.slice(0,-1),name.slice(0,-2),name.replaceAll(' ','').slice(0,-2)]){
    assert.equal((await probeLocal(c,q,code)).found,true);
  }
});
test('numbered query keeps genuine addresses first and also offers ambiguous branch names once',async()=>{
  const {c,current,run}=fixture();
  current.customerName='합성로10점';
  const road={customerCode:'S990002',address:'합성로 10',customerName:'가상 매장'};
  let candidates;
  Object.assign(c,{startupStoreRowsReady:()=>true,NewAreaRequests:{addressQuery:x=>x},findStoredSearchRows:async()=>[road,road],
    searchExternalAddress:async(t,{findLocalCandidates})=>{candidates=await findLocalCandidates()}});
  await run('합성로 10');
  assert.deepEqual(Array.from(candidates,row=>row.customerCode),[road.customerCode,code]);
});
test('address-looking branch names entered during startup use the protected name index first',async()=>{
  const {c,run,buttons}=fixture();
  const initial=row('first','합성 상호 지점동1호점');
  Object.assign(c,{dateReady:false,generalRegistryRows:new Map(),allStores:[],latestSnapshotRows:[],
    startupStoreRowsReady:()=>false,waitForStartupStoreRows:()=>new Promise(()=>{}),
    loadInitialNameIndex:async()=>[initial],completeAddressRegion:()=>false,
    NewAreaRequests:{addressQuery:x=>x},searchExternalAddress:()=>assert.fail('unexpected provider call')});
  await run(initial.customerName);
  assert.equal(buttons().length,1);
});
