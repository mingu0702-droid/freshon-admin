import {prepareFreshonLogisticsAddress,deterministicFreshonSearchAddress} from '../src/freshonLogisticsAddress.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import os from 'node:os';
import path from 'node:path';
import {prepareRecoveryCoordinateAddress,classifyCoordinateLookup} from '../src/coordinateLookupOutcome.js';
import {coordinateAddressHash} from '../src/opsmap-abc/opsmapAutoCoordinates.js';
import {buildCoordinateLookupPlan,runCoordinateLookupPlan,sealLookupCheckpoint,validateLookupCheckpoint,createLookupCheckpointFile} from '../src/coordinateLookupResume.js';
const stamp=Date.parse('2026-11-03T00:00:00Z'),address='경기도 오산시 합성로 123';
const customer=(customerCode='T990001')=>({customerCode,customerName:'FIXTURE',address,updatedAt:stamp});
const plan=(codes=['T990001'])=>buildCoordinateLookupPlan({customers:codes.map(c=>customer(c)),customerCodes:codes,sourceVersion:'44228',observedAt:new Date(stamp).toISOString()});
const exact=q=>({ok:true,data:{documents:[{address_name:q,x:'127.1',y:'37.1'}],exact:true,providerHttp:200,retention:'REQUEST_ONLY',coordinatePersistence:false,resolution:{kind:'EXACT',candidateCount:1}}});
function fixture(){let checkpoint=null,calls=0;return {store:{read:async()=>checkpoint,write:async(v,expected)=>{assert.equal(expected,checkpoint?.sha256||null);validateLookupCheckpoint(v);checkpoint=structuredClone(v);}},service:{status:async()=>({enabled:true,dailyUsed:0,dailyLimit:100}),lookup:async q=>{calls++;return exact(q);}},checkpoint:()=>checkpoint,calls:()=>calls};}
const run=(f,extra={})=>runCoordinateLookupPlan({plan:plan(),store:f.store,service:f.service,assertCurrent:async()=>{},now:()=>stamp,...extra});
test('approved daily1000 resumes uncalled same-day deferrals without resetting usage or replaying completed receipts',async()=>{
 const f=fixture();let used=100,limit=100;f.service.status=async()=>({enabled:true,dailyUsed:used,dailyLimit:limit});
 const customers=[customer(),{...customer('T990002'),address:address+'-2'}],p=buildCoordinateLookupPlan({customers,customerCodes:customers.map(r=>r.customerCode),sourceVersion:'44228',observedAt:new Date(stamp).toISOString()});
 await run(f,{plan:p});assert.equal(f.calls(),0);limit=1000;const lookup=f.service.lookup;f.service.lookup=async q=>{used++;return lookup(q);};
 await run(f,{plan:p});assert.equal(f.calls(),2);assert.equal(used,102);assert(f.checkpoint().items.every(r=>r.state==='EXACT_REQUEST_ONLY'));
 await run(f,{plan:p});assert.equal(f.calls(),2);assert.equal(used,102);
});
test('daily1000 still stops exactly at the existing service limit',async()=>{
 const f=fixture();let used=999;f.service.status=async()=>({enabled:true,dailyUsed:used,dailyLimit:1000});const lookup=f.service.lookup;f.service.lookup=async q=>{used++;return lookup(q);};
 const customers=[customer(),{...customer('T990002'),address:address+'-2'}],p=buildCoordinateLookupPlan({customers,customerCodes:customers.map(r=>r.customerCode),sourceVersion:'44228',observedAt:new Date(stamp).toISOString()});
 await run(f,{plan:p});assert.equal(f.calls(),1);assert.equal(used,1000);assert.equal(f.checkpoint().items[1].state,'DEFERRED_DAILY_LIMIT');
});
test('road whitespace and numbered-dong lot grammar preserve source identity',()=>{
 for(const [source,kind,query]of [['경기도 합성시 합성로150','ROAD','경기도 합성시 합성로 150'],['서울 합성구 성수동1가 656-681 (성수동1가)','LOT','서울 합성구 성수동1가 656-681']]){const p=prepareRecoveryCoordinateAddress(source,'2층 비밀번호 0000');assert.equal(p.addressHash,coordinateAddressHash(source));assert.equal(p.query,query);assert.equal(p.addressKind,kind);assert(!p.query.includes('0000'));}
 assert.equal(prepareRecoveryCoordinateAddress('서울 합성구 합성로 1 (상호명 2)').query.includes('상호명'),true);
});
test('HTTP200 exact, zero, multiple, truncated and mismatch remain distinct',()=>{
 const document={address_name:address,x:'127.1',y:'37.1'};
 for(const [body,kind]of [[{documents:[],meta:{is_end:true,total_count:0}},'ZERO_RESULT'],[{documents:[document],meta:{is_end:true,total_count:1}},'EXACT'],[{documents:[document,document],meta:{is_end:true,total_count:2}},'MULTIPLE_CANDIDATES'],[{documents:[document],meta:{is_end:false}},'TRUNCATED'],[{documents:[{...document,address_name:address+' 2'}]},'ADDRESS_OR_COORDINATE_MISMATCH'],[{},'INVALID_RESPONSE']])assert.equal(classifyCoordinateLookup(body,address).resolution.kind,kind);
});
test('temporary exact point is delivered with an explicit customer code but never checkpointed',async()=>{const f=fixture(),points=[];await run(f,{onPoint:p=>points.push(p)});assert.equal(points[0].customerCode,'T990001');assert.equal(points[0].lat,37.1);assert.equal(f.checkpoint().items[0].state,'EXACT_REQUEST_ONLY');const raw=JSON.stringify(f.checkpoint());assert(!raw.includes(address));assert(!raw.includes('37.1'));assert(!raw.includes('127.1'));});
test('60 deferred customers invoke no lookup at daily100 and resume after a fresh next-day source read',async()=>{const f=fixture(),codes=Array.from({length:60},(_,i)=>'T'+(990001+i)),p=plan(codes);f.service.status=async()=>({enabled:true,dailyUsed:100,dailyLimit:100});await run(f,{plan:p});assert.equal(f.calls(),0);assert.equal(f.checkpoint().items.length,60);assert(f.checkpoint().items.every(r=>r.state==='DEFERRED_DAILY_LIMIT'));await run(f,{plan:p});assert.equal(f.calls(),0);f.service.status=async()=>({enabled:true,dailyUsed:0,dailyLimit:100});await run(f,{plan:{...p,observedAt:new Date(stamp+86400000).toISOString()},now:()=>stamp+86400000});assert.equal(f.calls(),1);assert(f.checkpoint().items.every(r=>r.state==='EXACT_REQUEST_ONLY'));});
test('server quota rejection stops additional service lookups',async()=>{const f=fixture();f.service.lookup=async()=>{throw Object.assign(Error('limit'),{code:'GEOCODE_DAILY_LIMIT',status:429});};const r=await run(f,{plan:plan(['T990001','T990002'])});assert.equal(r.lookupInvocations,1);assert(f.checkpoint().items.every(r=>r.state==='DEFERRED_DAILY_LIMIT'));const bad=fixture();bad.service.status=async()=>({enabled:true,dailyUsed:'0',dailyLimit:100});await run(bad);assert.equal(bad.calls(),0);assert.equal(bad.checkpoint().items[0].errorCode,'PROVIDER_STATUS_UNVERIFIED');});
test('late response is invalidated by fresh address/version check and cancellation',async()=>{for(const cancel of [false,true]){const f=fixture(),controller=new AbortController();let valid=true,shown=0;f.service.lookup=async q=>{valid=false;if(cancel)controller.abort();return exact(q);};await run(f,{signal:controller.signal,assertCurrent:async()=>{if(!valid)throw Object.assign(Error('changed'),{code:'ADDRESS_SUPERSEDED'});},onPoint:()=>shown++});assert.equal(shown,0);assert.equal(f.checkpoint().items[0].state,cancel?'CANCELLED':'SUPERSEDED');}});
test('crash/unknown historical receipts do not trigger an automatic repeat request',async()=>{const f=fixture(),r=plan().items[0];for(const state of ['REQUEST_STARTED','HISTORICAL_RECEIPT_UNAVAILABLE']){const receipt={customerCode:r.customerCode,addressHash:r.addressHash,queryHash:r.queryHash,state,day:'2026-11-02',httpStatus:null,providerHttp:null,candidateCount:null,errorCode:null};await f.store.write(sealLookupCheckpoint([receipt]),f.checkpoint()?.sha256||null);await run(f);assert.equal(f.calls(),0);}});
test('same query across two bound identities calls A once; completed receipts skip on restart',async()=>{const f=fixture();await run(f,{plan:plan(['T990001','T990002'])});assert.equal(f.calls(),1);await run(f,{plan:plan(['T990001','T990002'])});assert.equal(f.calls(),1);});
test('receipt files reject provider coordinates, addresses, checksum changes and competing writers',async()=>{const dir=fs.mkdtempSync(path.join(os.tmpdir(),'b-lookup-')),store=createLookupCheckpointFile({file:path.join(dir,'state.json')}),empty=sealLookupCheckpoint([]);store.write(empty,null);assert.equal(store.read().sha256,empty.sha256);assert.throws(()=>store.write(empty,'0'.repeat(64)),/CAS/);assert.throws(()=>validateLookupCheckpoint({...empty,lat:37.1}),/CHECKPOINT/);assert.throws(()=>validateLookupCheckpoint({...empty,sha256:'0'.repeat(64)}),/HASH/);assert.throws(()=>createLookupCheckpointFile({file:path.resolve('private.json')}),/OUTSIDE_APP/);});
test('quota/auth origin errors survive the callback interface without turning into zero-result',async()=>{const c=vm.createContext({setTimeout,clearTimeout});vm.runInContext(fs.readFileSync('public/opsmap/new-area-requests.js','utf8'),c);for(const status of ['GEOCODE_DAILY_LIMIT','GEOCODE_SESSION_EXPIRED','GEOCODE_ORIGIN_REJECTED','GEOCODE_AUTOMATICALLY_BLOCKED'])await assert.rejects(c.NewAreaRequests.lookup({addressSearch:(_q,cb)=>cb([],status)},address),e=>e.code===status);});
test('adapter preserves local HTTP status and server code; no provider connection is created',async()=>{const c=vm.createContext({AbortController,setTimeout,clearTimeout,fetch:async()=>({ok:false,status:429,json:async()=>({ok:false,error:'GEOCODE_DAILY_LIMIT'})})});vm.runInContext(fs.readFileSync('public/opsmap/kakao-maps-adapter.js','utf8'),c);const result=await new Promise(resolve=>c.KakaoMapsAdapter.geocoder().addressSearch(address,(rows,status,receipt)=>resolve({rows,status,receipt})));assert.equal(result.status,'GEOCODE_DAILY_LIMIT');assert.equal(result.receipt.httpStatus,429);assert.equal(result.rows.length,0);});

test('HTTP200 nonexact metadata is distinct from provider zero-result in the client',async()=>{const c=vm.createContext({setTimeout,clearTimeout});vm.runInContext(fs.readFileSync('public/opsmap/new-area-requests.js','utf8'),c);for(const kind of ['MULTIPLE_CANDIDATES','TRUNCATED','ADDRESS_OR_COORDINATE_MISMATCH','INVALID_RESPONSE'])await assert.rejects(c.NewAreaRequests.lookup({addressSearch:(_q,cb)=>cb([],'ZERO_RESULT',{httpStatus:200,resolution:{kind}})},address));const rows=await c.NewAreaRequests.lookup({addressSearch:(_q,cb)=>cb([],'ZERO_RESULT',{httpStatus:200,resolution:{kind:'ZERO_RESULT'}})},address);assert.equal(rows.length,0);});

test('provider HTTP failure stays distinct from relay HTTP and zero-result',async()=>{const f=fixture();f.service.lookup=async()=>{throw Object.assign(Error('HTTP'),{code:'KAKAO_HTTP_REJECTED',status:502,providerHttp:401});};await run(f);assert.equal(f.checkpoint().items[0].httpStatus,502);assert.equal(f.checkpoint().items[0].providerHttp,401);assert.equal(f.checkpoint().items[0].state,'FAILED');const c=vm.createContext({setTimeout,clearTimeout});vm.runInContext(fs.readFileSync('public/opsmap/new-area-requests.js','utf8'),c);await assert.rejects(c.NewAreaRequests.lookup({addressSearch:(_q,cb)=>cb([],'ERROR',{httpStatus:502,providerHttp:401})},address),e=>e.httpStatus===502&&e.providerHttp===401);});

test('actual A connector exposes redacted resolution and provider HTTP without storing results',async()=>{
 const {createKakaoCoordinateConnection,createKakaoGeocodeLedger}=await import('../src/opsmap-abc/kakaoCoordinateConnection.js'),{createHash}=await import('node:crypto');
 const key='a'.repeat(32),env={KAKAO_REST_API_KEY:key,KAKAO_MAP_APP_ID:'1464792',OPSMAP_KAKAO_REST_KEY_SHA256:createHash('sha256').update(key).digest('hex'),OPSMAP_KAKAO_FREE_QUOTA_VERIFIED:'1',OPSMAP_KAKAO_PAID_API_DISABLED:'1',OPSMAP_KAKAO_GEOCODING_ENABLED:'1'};
 for(const kind of ['EXACT','ZERO_RESULT','MULTIPLE_CANDIDATES','ADDRESS_OR_COORDINATE_MISMATCH','HTTP_401','ADMIN_PAREN']){let ledger={...createKakaoGeocodeLedger(),diagnosticPassed:true};const doc={address_name:kind==='ADDRESS_OR_COORDINATE_MISMATCH'?address+' 2':address,x:'127.1',y:'37.1'},docs=kind==='ZERO_RESULT'?[]:kind==='MULTIPLE_CANDIDATES'?[doc,doc]:[doc],service=createKakaoCoordinateConnection({env,store:{durable:true,transaction:work=>work(ledger,async value=>{ledger=value;})},fetchImpl:async()=>({ok:kind!=='HTTP_401',status:kind==='HTTP_401'?401:200,headers:{get:()=>null},json:async()=>({documents:docs,meta:{is_end:true,total_count:docs.length}})})});if(kind==='HTTP_401')await assert.rejects(service.lookup(address),e=>e.status===502&&e.providerHttp===401);else{const r=await service.lookup(kind==='ADMIN_PAREN'?address+' (합성동)':address);assert.equal(r.data.providerHttp,200);assert.equal(r.data.resolution.kind,kind==='ADMIN_PAREN'?'EXACT':kind);assert.equal(r.data.coordinatePersistence,false);}assert.equal(ledger.used,1);assert(!JSON.stringify(ledger).includes('127.1'));assert(!JSON.stringify(ledger).includes(address));}
});

test('FreshOn recovery keeps the building search separate from postal and detail formatting',()=>{
  const {addressKind,postcode,queries}=prepareFreshonLogisticsAddress('(081-25)서울 합성구 합성대로 6바길 11 – 16, 101호 (합성동)','08125');
  assert.equal(addressKind,'ROAD');
  assert.equal(postcode,'08125');
  assert.deepEqual(queries,['서울 합성구 합성대로6바길 11-16']);
  assert.deepEqual(prepareFreshonLogisticsAddress('울산 합성구 합성동 1633번지',null).queries,['울산 합성구 합성동 1633']);
  assert.deepEqual(prepareFreshonLogisticsAddress('세종특별자치시, 합성북1로 22, 111, 112호 (합성동)',null).queries,
    ['세종특별자치시 합성북1로 22']);
  assert.deepEqual(prepareFreshonLogisticsAddress('충북 합성시 합성로 1861층','08125','1층').queries,['충북 합성시 합성로 186']);
  assert.equal(deterministicFreshonSearchAddress('충북 합성시 합성로 1861층'),null);
  assert.deepEqual(prepareFreshonLogisticsAddress('충북 합성시 합성로 1861층').queries,['충북 합성시 합성로 186']);
  assert.equal(prepareFreshonLogisticsAddress('08125서울 합성구 합성로 22','08126').postalConflict,true);
});

test('numbered branches of roads ending in 길 keep their building number',()=>{
  const a=prepareFreshonLogisticsAddress('경기도 합성시 합성구 가상길123번길 81 (합성동)','18100','3층');
  assert.deepEqual(a.queries,['경기도 합성시 합성구 가상길123번길 81']);
  assert.equal(a.addressKind,'ROAD');
  assert.deepEqual(
    prepareFreshonLogisticsAddress('경기도 합성시 합성구 가상길24번길 31-3 (합성동)','18100').queries,
    ['경기도 합성시 합성구 가상길24번길 31-3']);
});

test('road-name branches keep base, branch, basement and building suffix across all lookup paths',async()=>{
  const {officialAddressKey}=await import('../src/opsmapOfficialAddressLookup.js');
  const spaced='(181-00)경기도 합성시 가상길 123 번길 4 가길 지하 81 – 4 (합성동)';
  const canonical='경기도 합성시 가상길123번길4가길 지하 81-4';
  const result=prepareFreshonLogisticsAddress(spaced,'18100','301호');
  assert.deepEqual(result.queries,[canonical]);
  const raw='경기도 합성시 가상길 123 번길 4 가길 지하 81-4 (합성동)';
  assert.equal(officialAddressKey(raw),officialAddressKey(canonical));
  assert.equal(prepareRecoveryCoordinateAddress(raw).query,canonical);
  assert.equal(prepareRecoveryCoordinateAddress(raw).addressHash,coordinateAddressHash(raw));
  assert.equal(prepareFreshonLogisticsAddress('경기도 합성시 가상길123번길', '18100').queries.length,0);
  assert.deepEqual(prepareFreshonLogisticsAddress('경기도 합성시 가상동 704-3번지','18100').queries,['경기도 합성시 가상동 704-3']);
});
