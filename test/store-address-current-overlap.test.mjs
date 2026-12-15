import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import {setTimeout as pause} from 'node:timers/promises';
import {createStaffPasswordHash} from '../src/opsmap-abc/mapStaffAuth.js';
import {mountProductionMapApi} from '../src/opsmap-abc/productionMapIntegration.js';
import {createStageStoreDetails} from '../src/stageStoreDetails.js';
import {createPendingStoreReads} from '../src/opsmap-abc/currentCustomerDetailRoute.js';

test('automatic address verification and requested notes share only concurrent master reads', async t=>{
  const date='2026-01-05', customerCode='S990001', generation='a'.repeat(64);
  const snapshot={latestDate:date,sourceGeneration:generation,rows:[{customerCode,originalAddressHash:'f'.repeat(64),address:'saved'}]};
  const password='synthetic-test-password';
  const env={MAP_STAFF_ID:'fixture',MAP_STAFF_PASSWORD_HASH:await createStaffPasswordHash(password),
    MAP_STAFF_SESSION_SECRET:'s'.repeat(43),MAP_STAFF_ORIGIN:'https://localhost:3000',OPSMAP_PRIVATE_READER_ENABLED:'true'};
  const app=express();
  let calls=0;
  mountProductionMapApi(app,{authOptions:{env},previewEnabled:()=>true,requireView:(_q,_r,n)=>n(),
    readPhase2bSnapshot:async()=>snapshot,getSnapshotMemory:()=>snapshot,phase2bKstDate:()=>date,normalizeCell:String,
    normalizeDateValue:String,phase2bSnapshotMeta:()=>({}),phase2bTodayStatus:()=>assert.fail('no collection'),
    readStageStoreDetail:createStageStoreDetails({publication:()=>({snapshot,asOf:date,generation})}),
    callHub:async(action,args,options)=>{
      assert.equal(action,'customerDetail');assert.deepEqual(args,{customerCode});
      assert.equal(options.privateRead,true);assert.equal(options.useCache,false);
      calls++;
      await pause(120);
      return {ok:true,data:{customerCode,address:'live'},meta:{sourceBasis:'CURRENT_CUSTOMER_LOOKUP'}};
    }});
  const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
  t.after(()=>{server.close();server.closeAllConnections();});
  const base='http://127.0.0.1:'+server.address().port+'/api/map-phase2b/';
  const login=await fetch(base+'auth/login',{method:'POST',headers:{origin:env.MAP_STAFF_ORIGIN,'content-type':'application/json'},body:JSON.stringify({id:'fixture',password})});
  assert.equal(login.status,200);
  const cookie=login.headers.get('set-cookie').split(';')[0];
  const read=async path=>{
    const r=await fetch(base+'private/'+path,{headers:{cookie}});
    assert.equal(r.status,200);assert.match(r.headers.get('cache-control'),/no-store/);
    const {data}=await r.json();
    assert.equal(data.customerCode,customerCode);
    if(path.startsWith('customer-detail'))assert.ok(!('password' in data));
    else assert.ok(!('address' in data));
    return data.sourceBasis;
  };
  const store='customer-detail?view=store&customerCode='+customerCode+'&date='+date;
  const verify=store+'&refresh=1&verifyRegistry=1', notes='customer-current-detail?customerCode='+customerCode;
  for(const [first,second] of [[verify,notes],[notes,verify]]){
    const previous=calls;
    assert.equal(await read(store),'STAGE_VERIFIED_REGISTRY');
    assert.equal(calls,previous);
    const leader=read(first);
    await pause(30);
    const started=performance.now();
    const results=await Promise.all([leader,read(second)]);
    assert.deepEqual(results,['CURRENT_CUSTOMER_LOOKUP','CURRENT_CUSTOMER_LOOKUP']);
    t.diagnostic(JSON.stringify({first:first===notes?'notes':'address',reads:calls-previous,overlapMs:Math.round(performance.now()-started)}));
    assert.equal(calls-previous,1);
  }
  // No completed notes cache or automatic sharing for manual refresh.
  const previous=calls;
  await Promise.all([read(verify),read(notes+'&refresh=1')]);
  assert.equal(calls-previous,2);
  await read(notes);
  assert.equal(calls-previous,3);
});

test('pending reads never cross employee, credential revision or customer, and never serve a completed read',async()=>{
  const pending=createPendingStoreReads();
  const employee=(key,version='v1')=>({locals:{sensitiveAuthenticated:true,staffSession:{key},staffCredentialVersion:version}});
  const load=async()=>++count;
  let count=0;
  const read=(res,code='S990001')=>pending.track(res,code,load,new AbortController().signal);
  const results=await Promise.all([read(employee('a')),read(employee('a')),read(employee('b')),
    read(employee('a','v2')),read(employee('a'),'S990002')]);
  assert.deepEqual(results,[1,1,2,3,4]);
  assert.equal(await read(employee('a')),5);
});

test('client cancellation releases an abandoned read but keeps the other authorized subscriber alive', async()=>{
  const p=createPendingStoreReads(),res={locals:{sensitiveAuthenticated:true,staffSession:{key:'one'},staffCredentialVersion:'v1'}};
  const a=new AbortController(),b=new AbortController();
  let active;
  const load=async signal=>{active=signal;await pause(1);};
  const first=p.track(res,'S990001',load,a.signal),second=p.track(res,'S990001',load,b.signal);
  await Promise.resolve();
  a.abort();
  assert.equal(active.aborted,false);
  b.abort();
  assert.equal(active.aborted,true);
  assert.equal(p.lookup(res,'S990001'),undefined);
  await Promise.all([first,second]);
  const notes=new AbortController();
  const live=p.track(res,'S990001',load,notes.signal);
  const address=p.track(res,'S990001',load);
  await Promise.resolve();
  notes.abort();
  assert.equal(active.aborted,false);
  await Promise.all([live,address]);
});

test('pending address retains the verified location until a checked current result arrives',async()=>{
  const {readFileSync}=await import('node:fs');
  const {runInNewContext}=await import('node:vm');
  await import('../public/opsmap/phase2b-ui-helpers.js');
  const source=readFileSync(new URL('../public/opsmap/map-phase2b-runtime.js',import.meta.url),'utf8');
  const body=source.slice(source.indexOf('  function hasLatestStoreAddress('),source.indexOf('  function scrollSelectedInside('));
  for(const [primaryStartup,stale] of [[false,false],[false,true],[true,false]]){
    const date='2026-01-05',row={customerCode:'S990001',address:'saved'},mocks={};
    const status=()=>mocks['#detailAddressStatus'].dataset.currentness;
    let calls=0,publish;
    const refresh=new Promise(resolve=>{publish=resolve;});
    const context={primaryStartup,row,state:{mode:'BASE_60D',selected:row,detailRequestId:0},window:{},document:{body:{dataset:{mapStaffState:'authenticated'}}},
      snapshotMeta:{},storeDetailMemory:new Map(),storeDetailFlights:new Map(),storeDetailLatest:Promise.resolve(),
      URLSearchParams,performance,Phase2bUi:globalThis.Phase2bUi,stageAddressBatchEnabled:()=>true,storeDetailDate:()=>date,
      liveAddressLocations:null,positionDetailPopup(){},isSilentRequestError:()=>false,$:id=>mocks[id]??={dataset:{}},
      fetchJson:async path=>{
        calls++;
        if(primaryStartup)assert.match(path,/registryOnly=1/);
        if(path.includes('refresh=1')&&path.includes('verifyRegistry=1'))return refresh;
        return {data:{...row,sourceBasis:'STAGE_VERIFIED_REGISTRY',detailDate:date,detailAddressState:'UNOBSERVED'}};
      }};
    const work=runInNewContext(body+'\nenrichStoreDetail(row)',context);
    await pause(0);
    if(primaryStartup){
      await work;
      assert.equal(calls,1);
      assert.equal(mocks['#detailBasicAddress'].textContent,'saved');
      assert.equal(mocks['#detailAddressValue'].textContent,'미확인');
      continue;
    }
    assert.equal(calls,2);
    assert.equal(status(),'checking');
    assert.equal(mocks['#detailAddressValue'].textContent,'확인 중…');
    publish({data:{...row,address:'fresh',sourceBasis:'CURRENT_CUSTOMER_LOOKUP',locationState:'SOURCE_ROW',detailDate:null,detailAddress:'detail'},meta:{cache:{stale}}});
    await work;
    assert.equal(status(),stale?'unverified':'confirmed');
    const last=[...context.storeDetailMemory.values()][0].payload;
    assert.equal(last.data.address,stale?'saved':'fresh');
    assert.equal(mocks['#detailBasicAddress'].textContent,stale?'saved':'fresh');
    assert.equal(mocks['#detailAddressValue'].textContent,stale?'미확인':'detail');
  }
});
