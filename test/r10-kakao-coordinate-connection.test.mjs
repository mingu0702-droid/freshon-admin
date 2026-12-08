import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import express from 'express';
import {createMemoryCoordinateStore} from '../src/opsmap-abc/opsmapCoordinateIngestion.js';
import {kakaoCoordinateResult} from '../src/opsmap-abc/opsmapAutoCoordinates.js';
import {createKakaoCoordinateConnection,createKakaoGeocodeLedger,KAKAO_DIAGNOSTIC_ADDRESS,mountKakaoCoordinateConnection} from '../src/opsmap-abc/kakaoCoordinateConnection.js';
import {createProductionGeocodeBudgetGithubStore} from '../src/opsmap-abc/manualPinGithubStore.js';
// All credentials, staff sessions, sources and provider responses are synthetic.
const hash=text=>createHash('sha256').update(text).digest('hex'),stamp=Date.parse('2026-11-03T06:00:00Z');
const doc=address=>({address_name:address,x:'127.01',y:'37.51'}),body=address=>({documents:[doc(address)],meta:{is_end:true,total_count:1}});
function fixture({ledger=createKakaoGeocodeLedger(),reply,enabled='0',dailyLimit}={}){
 const env={KAKAO_REST_API_KEY:'a'.repeat(32),KAKAO_MAP_APP_ID:'1464792',OPSMAP_KAKAO_REST_KEY_SHA256:hash('a'.repeat(32)),
  OPSMAP_KAKAO_FREE_QUOTA_VERIFIED:'1',OPSMAP_KAKAO_PAID_API_DISABLED:'1',OPSMAP_KAKAO_DIAGNOSTIC_ENABLED:'1',OPSMAP_KAKAO_GEOCODING_ENABLED:enabled,...(dailyLimit===undefined?{}:{OPSMAP_KAKAO_GEOCODING_DAILY_LIMIT:dailyLimit})};
 const calls=[],store={...createMemoryCoordinateStore(ledger),durable:true};let clock=stamp;
 const service=createKakaoCoordinateConnection({env,store,now:()=>clock,fetchImpl:async(url,options)=>{calls.push({url,options});return reply?reply(url,options):{ok:true,json:async()=>body(url.searchParams.get('query'))};}});
 return {env,calls,store,service,advance:ms=>clock+=ms};
}
test('initial OFF permits only one exact allowlist diagnostic, without resetting historical250',async()=>{
 const f=fixture();assert.equal((await f.service.status()).enabled,false);
 await assert.rejects(f.service.lookup(KAKAO_DIAGNOSTIC_ADDRESS),/GEOCODING_DISABLED/);
 await assert.rejects(f.service.lookup('경기도 오산시 원동 1',{diagnostic:true}),/DIAGNOSTIC_ADDRESS_REJECTED/);
 const r=await f.service.lookup(KAKAO_DIAGNOSTIC_ADDRESS,{diagnostic:true});assert.equal(r.data.providerHttp,200);assert.equal(r.data.exact,true);assert.equal(f.calls.length,1);
 await assert.rejects(f.service.lookup(KAKAO_DIAGNOSTIC_ADDRESS,{diagnostic:true}),/DIAGNOSTIC_ALREADY_USED/);
 const saved=f.store.snapshot();assert.equal(saved.historicalConsumed,250);assert.equal(saved.used,1);assert(saved.diagnosticPassed);assert(!JSON.stringify(saved).includes('원동'));assert(!JSON.stringify(saved).includes('127.01'));
});
test('success plus explicit enable connects later live requests, retaining no API result cache',async()=>{
 const f=fixture();await f.service.lookup(KAKAO_DIAGNOSTIC_ADDRESS,{diagnostic:true});f.env.OPSMAP_KAKAO_GEOCODING_ENABLED='1';assert.equal((await f.service.status()).enabled,true);
 const r=await f.service.lookup(KAKAO_DIAGNOSTIC_ADDRESS);assert.equal(r.data.retention,'REQUEST_ONLY');assert.equal(r.data.coordinatePersistence,false);assert.equal(f.calls.length,2);
 assert.equal(f.calls[0].url.searchParams.get('analyze_type'),'exact');assert.equal(f.calls[0].options.redirect,'error');assert.equal(f.calls[0].options.method,'GET');
});
test('free app proof and matching REST key are required, without a five minute expiry',async()=>{
 const f=fixture();f.advance(86400000);assert.equal((await f.service.status()).diagnosticAvailable,true);
 for(const field of ['OPSMAP_KAKAO_FREE_QUOTA_VERIFIED','OPSMAP_KAKAO_PAID_API_DISABLED','OPSMAP_KAKAO_REST_KEY_SHA256']){const prior=f.env[field];f.env[field]='';await assert.rejects(f.service.lookup(KAKAO_DIAGNOSTIC_ADDRESS,{diagnostic:true}),/TARGET_APP_FREE_QUOTA_UNVERIFIED/);f.env[field]=prior;}
 assert.equal(f.calls.length,0);
});

test('configuration reports only key hashes, source setting and user-console evidence',async()=>{
 const f=fixture(),value=await f.service.configuration({javascriptKey:'b'.repeat(32)});
 assert.equal(value.expectedAppId,'1464792');assert.equal(value.restKeySha256,hash('a'.repeat(32)));assert.equal(value.javascriptKeySha256,hash('b'.repeat(32)));
 assert.equal(value.evidence.addressDailyUsed,0);assert(!JSON.stringify(value).includes('a'.repeat(32)));assert(!JSON.stringify(value).includes('b'.repeat(32)));
 delete f.env.OPSMAP_KAKAO_REST_KEY_SHA256;assert((await f.service.configuration()).missingGateSettings.includes('OPSMAP_KAKAO_REST_KEY_SHA256'));
});

test('official province aliases and number spacing preserve exact building identity',()=>{
 assert(kakaoCoordinateResult(body('경기 오산시 원동 380-38'),'경기도 오산시 원동380-38'));
 assert.equal(kakaoCoordinateResult(body('경기 오산시 원동 380-380'),'경기도 오산시 원동380-38'),null);
 assert.equal(kakaoCoordinateResult(body('경기 오산시 원동 38038'),'경기도 오산시 원동380-38'),null);
});
test('missing durable ledger never falls back to a fresh allowance',async()=>{
 const f=fixture(),service=createKakaoCoordinateConnection({env:f.env,fetchImpl:async()=>{throw Error('MUST_NOT_RUN');}});
 await assert.rejects(service.lookup(KAKAO_DIAGNOSTIC_ADDRESS,{diagnostic:true}),/GEOCODE_DURABLE_LEDGER_REQUIRED/);
});
test('same-address in-flight requests share exactly one reservation and REST call',async()=>{
 let release;const gate=new Promise(r=>release=r),ledger=createKakaoGeocodeLedger();ledger.diagnosticPassed=true;
 const f=fixture({ledger,enabled:'1',reply:async url=>{await gate;return {ok:true,json:async()=>body(url.searchParams.get('query'))};}});
 const a=f.service.lookup('경기도 오산시 원동 18'),b=f.service.lookup('경기도  오산시 원동 18');await new Promise(r=>setTimeout(r,10));release();await Promise.all([a,b]);assert.equal(f.calls.length,1);assert.equal(f.store.snapshot().used,1);
});

test('the provider queue blocks its next request until a delayed reply body is validated',async()=>{
 let release,headersArrived;
 const bodyGate=new Promise(resolve=>release=resolve),headers=new Promise(resolve=>headersArrived=resolve);
 const ledger=createKakaoGeocodeLedger();ledger.diagnosticPassed=true;
 const f=fixture({ledger,enabled:'1',reply:async()=>{
  headersArrived();
  return {ok:true,status:200,json:async()=>{await bodyGate;return {documents:null};}};
 }});
 const first=assert.rejects(f.service.lookup('경기도 오산시 합성로 11',{mode:'address'}),/KAKAO_RESPONSE_INVALID/);
 await headers;
 const next=assert.rejects(f.service.lookup('경기도 오산시 합성로 12',{mode:'address'}),/GEOCODE_AUTOMATICALLY_BLOCKED/);
 try{
  await new Promise(resolve=>setTimeout(resolve,280));
  assert.equal(f.calls.length,1);
 }finally{release();}
 await Promise.all([first,next]);assert.equal(f.calls.length,1);assert.equal(f.store.snapshot().blocked,true);
});

test('queued work cannot reach the provider after a quota rejection or client cancellation',async()=>{
 let release,headersArrived;
 const response=new Promise(resolve=>release=resolve),headers=new Promise(resolve=>headersArrived=resolve);
 const ledger=createKakaoGeocodeLedger();ledger.diagnosticPassed=true;
 const f=fixture({ledger,enabled:'1',reply:async()=>{headersArrived();return response;}});
 const first=assert.rejects(f.service.lookup('경기도 오산시 합성로 11',{mode:'address'}),error=>error.providerHttp===429);
 await headers;
 let cancelled=false;
 const second=assert.rejects(f.service.lookup('경기도 오산시 합성로 12',{mode:'address',assertCurrent:()=>{
  if(cancelled)throw Object.assign(Error('STAGE_ADDRESS_CANCELLED'),{code:'STAGE_ADDRESS_CANCELLED'});
 }}),/STAGE_ADDRESS_CANCELLED/);
 await new Promise(resolve=>setImmediate(resolve));cancelled=true;
 release(new Response(null,{status:429}));
 await Promise.all([first,second]);assert.equal(f.calls.length,1);assert.equal(f.store.snapshot().blocked,true);
});
test('daily100 cap survives process replacement and counts diagnostic reservations',async()=>{
 const ledger=createKakaoGeocodeLedger();ledger.diagnosticPassed=true;ledger.days['2026-11-03']=100;ledger.used=100;
 const f=fixture({ledger,enabled:'1'});await assert.rejects(f.service.lookup('경기도 오산시 원동 18'),/GEOCODE_DAILY_LIMIT/);assert.equal(f.calls.length,0);assert.equal(f.store.snapshot().used,100);
 f.advance(86400000);await f.service.lookup('경기도 오산시 원동 18');assert.equal(f.store.snapshot().used,101);assert.equal(f.store.snapshot().historicalConsumed,250);
});

test('explicit daily1000 approval preserves consumed counters and still stops at1000',async()=>{
 const ledger=createKakaoGeocodeLedger();ledger.diagnosticPassed=true;ledger.used=100;ledger.days['2026-11-03']=100;
 const f=fixture({ledger,enabled:'1',dailyLimit:'1000'});assert.equal((await f.service.status()).dailyLimit,1000);
 await f.service.lookup('경기도 오산시 원동 18');assert.equal(f.store.snapshot().used,101);assert.equal(f.store.snapshot().days['2026-11-03'],101);assert.equal(f.store.snapshot().historicalConsumed,250);
 const full=f.store.snapshot();full.used=1000;full.days['2026-11-03']=1000;const next=fixture({ledger:full,enabled:'1',dailyLimit:'1000'});
 await assert.rejects(next.service.lookup('경기도 오산시 원동 18'),/GEOCODE_DAILY_LIMIT/);assert.equal(next.calls.length,0);assert.equal(next.store.snapshot().used,1000);
});

test('missing or invalid daily-limit settings retain the original100 ceiling',async()=>{
 for(const dailyLimit of [undefined,'0','1001','10000','invalid','3.5'])assert.equal((await fixture({dailyLimit}).service.status()).dailyLimit,100);
});
test('HTTP errors automatically close the shared circuit and are never retried',async()=>{
 const f=fixture({reply:async()=>({ok:false,status:429})});await assert.rejects(f.service.lookup(KAKAO_DIAGNOSTIC_ADDRESS,{diagnostic:true}),/KAKAO_HTTP_REJECTED/);
 await assert.rejects(f.service.lookup(KAKAO_DIAGNOSTIC_ADDRESS,{diagnostic:true}),/GEOCODE_AUTOMATICALLY_BLOCKED/);assert.equal(f.calls.length,1);assert(f.store.snapshot().blocked);assert.equal(f.store.snapshot().used,1);
});

test('transport timeout preserves only its safe stage/code and never an upstream secret message',async()=>{
 const f=fixture({reply:async()=>{throw Object.assign(Error('SYNTHETIC_PRIVATE_PROVIDER_MESSAGE'),{name:'TimeoutError',cause:{code:'UND_ERR_CONNECT_TIMEOUT'}});}});
 await assert.rejects(f.service.lookup(KAKAO_DIAGNOSTIC_ADDRESS,{diagnostic:true}),/KAKAO_TIMEOUT/);
 const failure=f.store.snapshot().lastAttempt;assert.equal(failure.stage,'PROVIDER_REQUEST');assert.equal(failure.providerHttp,null);assert.equal(failure.transportCode,'UND_ERR_CONNECT_TIMEOUT');assert(!JSON.stringify(f.store.snapshot()).includes('SYNTHETIC_PRIVATE_PROVIDER_MESSAGE'));
 assert.equal(f.store.snapshot().blocked,false);
});

test('R12 transient provider failure backs off without resetting usage or blocking the day',async()=>{
 const ledger=createKakaoGeocodeLedger();ledger.diagnosticPassed=true;let calls=0;
 const f=fixture({ledger,enabled:'1',dailyLimit:'1000',reply:async url=>{if(++calls===1)throw Object.assign(Error('PRIVATE'),{name:'TimeoutError'});return{ok:true,json:async()=>body(url.searchParams.get('query'))};}});
 await assert.rejects(f.service.lookup(KAKAO_DIAGNOSTIC_ADDRESS),/KAKAO_TIMEOUT/);assert.equal(f.store.snapshot().blocked,false);
 await assert.rejects(f.service.lookup(KAKAO_DIAGNOSTIC_ADDRESS),/GEOCODE_RETRY_COOLDOWN/);assert.equal(calls,1);
 f.advance(30001);await f.service.lookup(KAKAO_DIAGNOSTIC_ADDRESS);assert.equal(calls,2);assert.equal(f.store.snapshot().used,2);assert.equal((await f.service.status()).enabled,true);
});

test('a provider HTTP200 followed by ledger failure stays distinct from a provider failure',async()=>{
 const f=fixture(),original=f.store.transaction;let transactions=0;
 f.store.transaction=async work=>{transactions++;if(transactions===2)throw Error('SYNTHETIC_STORAGE_FAILURE');return original(work);};
 await assert.rejects(f.service.lookup(KAKAO_DIAGNOSTIC_ADDRESS,{diagnostic:true}),/KAKAO_LEDGER_COMPLETION_FAILED/);
 const failure=f.store.snapshot().lastAttempt;assert.equal(failure.stage,'LEDGER_COMPLETION');assert.equal(failure.providerHttp,null);assert.equal(f.calls.length,1);assert.equal(f.store.snapshot().diagnosticPassed,false);
});
test('multiple results, partial pagination and invalid Korea coordinates remain unresolved',()=>{
 for(const response of [{documents:[doc(KAKAO_DIAGNOSTIC_ADDRESS),doc(KAKAO_DIAGNOSTIC_ADDRESS)],meta:{is_end:true,total_count:2}},
  {documents:[doc(KAKAO_DIAGNOSTIC_ADDRESS)],meta:{is_end:false,total_count:1}},
  {documents:[{...doc(KAKAO_DIAGNOSTIC_ADDRESS),x:'0',y:'0'}],meta:{is_end:true,total_count:1}}])assert.equal(kakaoCoordinateResult(response,KAKAO_DIAGNOSTIC_ADDRESS),null);
});
test('only isolated hash/count ledger file is read/written; coordinates are rejected',async()=>{
 let value=createKakaoGeocodeLedger();const paths=[];
 const store=createProductionGeocodeBudgetGithubStore({repo:'mingu0702-droid/freshon-cache',token:'SYNTHETIC',branch:'production/opsmap-manual-pins',fetchImpl:async(url,o)=>{
  paths.push(url);if(url.endsWith('/freshon-cache'))return {ok:true,json:async()=>({private:true,permissions:{push:true}})};
  if(o.method==='PUT'){value=JSON.parse(Buffer.from(JSON.parse(o.body).content,'base64'));return {ok:true};}
  return {ok:true,json:async()=>({sha:'a'.repeat(40),encoding:'base64',content:Buffer.from(JSON.stringify(value)).toString('base64')})};
 }});
 await store.transaction(async(state,commit)=>{state.used++;await commit(state);});assert.equal(value.used,1);assert(paths.every(p=>!p.includes('manual-pins-v1.json')));
 await assert.rejects(store.transaction(async(state,commit)=>{state.lat=37.5;await commit(state);}),/GEOCODE_RESULT_RETENTION_FORBIDDEN/);
});
test('staff and same-origin are enforced before reservation, and expired sessions cannot call REST',async()=>{
 const f=fixture(),app=express();let current=true;
 const requireStaff=(q,r,next)=>{if(q.get('x-synthetic-staff')!=='1')return r.status(401).json({error:'STAFF'});r.locals.staffSession={key:'SYNTHETIC'};return next();};
 const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));}),origin='http://127.0.0.1:'+server.address().port;
 mountKakaoCoordinateConnection({app,requireStaff,isSessionCurrent:(_q,key)=>current&&key==='SYNTHETIC',service:f.service,jsonBody:express.json(),origin});
 const url=origin+'/api/map-phase2b/private/address-lookup-diagnostic',options={method:'POST',headers:{'content-type':'application/json','x-synthetic-staff':'1',origin},body:JSON.stringify({query:KAKAO_DIAGNOSTIC_ADDRESS})};
 try{assert.equal((await fetch(url,{...options,headers:{'content-type':'application/json',origin}})).status,401);assert.equal((await fetch(url,{...options,headers:{...options.headers,origin:'https://wrong.invalid'}})).status,403);current=false;assert.equal((await fetch(url,options)).status,401);assert.equal(f.calls.length,0);
  current=true;
  const response=await fetch(url,options);
  assert.equal(response.status,200);
  assert.match(response.headers.get('server-timing')||'',/^opsmap-kakao-provider;dur=\d+$/);
  const payload=await response.json();
  assert.equal(payload.data.retention,'REQUEST_ONLY');
  assert.equal(payload.data.coordinatePersistence,false);
  assert.equal('providerDurationMs' in payload,false);
 }
 finally{await new Promise(r=>server.close(r));}
});


test('interactive address mode projects road and lot candidates while strict recovery remains exact',async()=>{
 const ledger=createKakaoGeocodeLedger();ledger.diagnosticPassed=true;
 const response={documents:[
  {...doc('서울 종로구 합성로 14'),address:{address_name:'서울 종로구 합성동 10'},road_address:{address_name:'서울 종로구 합성로 14'}},
  {...doc('서울 중구 합성로 14'),address:{address_name:'서울 중구 합성동 20'},road_address:{address_name:'서울 중구 합성로 14'},y:'37.52'}
 ],meta:{is_end:false,total_count:50}};
 const f=fixture({ledger,enabled:'1',reply:async()=>({ok:true,status:200,json:async()=>response})});
 const q='서울 합성로 14';
 const interactive=await f.service.lookup(q,{mode:'address'});
 assert.equal(interactive.data.status,'OK');
 assert.equal(interactive.data.resolution.kind,'TRUNCATED');
 assert.equal(interactive.data.documents.length,2);
 assert.equal(interactive.data.documents[0].address.address_name,response.documents[0].address.address_name);
 const strict=await f.service.lookup(q);
 assert.equal(strict.data.status,'ZERO_RESULT');assert.deepEqual(strict.data.documents,[]);
 assert.deepEqual(f.calls.map(x=>x.url.searchParams.get('analyze_type')),['similar','exact']);
 assert.equal(f.store.snapshot().used,2);
 assert(!JSON.stringify(f.store.snapshot()).includes('합성'));
});

test('keyword lookup requires separate proof, rejects sensitive queries, and projects only labels and points',async()=>{
 const ledger=createKakaoGeocodeLedger();ledger.diagnosticPassed=true;
 const place={x:'127.01',y:'37.51',place_name:'합성 카페',address_name:'서울 종로구 합성동 14',road_address_name:'서울 종로구 합성로 23',phone:'PRIVATE_PHONE',place_url:'PRIVATE_URL'};
 const f=fixture({ledger,enabled:'1',reply:async()=>({ok:true,status:200,json:async()=>({documents:[place],meta:{is_end:true}})})});
 assert.equal((await f.service.status()).keywordEnabled,false);
 await assert.rejects(f.service.lookup('합성 카페',{mode:'place'}),/TARGET_APP_KEYWORD_FREE_QUOTA_UNVERIFIED/);
 f.env.OPSMAP_KAKAO_KEYWORD_FREE_QUOTA_VERIFIED='1';
 for(const invalid of ['S990123','카페 전화 010-1234-5678','카페 암호','카페\n메모']){
  await assert.rejects(f.service.lookup(invalid,{mode:'place'}),/GEOCODE_QUERY_INVALID/);
 }
 assert.equal(f.calls.length,0);
 assert.equal((await f.service.status()).keywordEnabled,true);
 const value=await f.service.lookup('합성 카페',{mode:'place'});
 assert.equal(f.calls[0].url.pathname,'/v2/local/search/keyword.json');
 assert.equal(f.calls[0].url.searchParams.has('analyze_type'),false);
 assert.deepEqual(value.data.documents,[{x:'127.01',y:'37.51',address_name:place.road_address_name,
  road_address:{address_name:place.road_address_name},address:{address_name:place.address_name},place_name:place.place_name}]);
 assert.equal(value.data.coordinatePersistence,false);
 assert.equal(f.store.snapshot().used,1);
 assert(!JSON.stringify(f.store.snapshot()).includes('합성'));
});
function permitFixture({limit=6,reply}={}){
 let ledger={...createKakaoGeocodeLedger(),diagnosticPassed:true},version=0,clock=stamp,writes=0;
 const calls=[],reads=[],env={...fixture({enabled:'1',dailyLimit:String(limit)}).env};
 const instance=()=>createKakaoCoordinateConnection({
  env,now:()=>clock,enableAddressPermits:true,
  store:{durable:true,supportsAddressPermits:true,async transaction(work,options){
   reads.push(Boolean(options?.forceFresh));
   const revision=version;
   return work(structuredClone(ledger),async next=>{
    if(revision!==version)throw Error('MANUAL_PIN_GITHUB_CONFLICT');
    ledger=structuredClone(next);version++;writes++;
    return String(version);
   },String(revision));
  }},
  fetchImpl:async url=>{
   const query=url.searchParams.get('query');
   calls.push(query);
   return reply?reply():Response.json(body(query));
  },
 });
 return {instance,calls,reads,usage:()=>({ledger,writes}),env,advance:ms=>clock+=ms,
  update:fn=>{fn(ledger);version++;}};
}
const addressFor=index=>'경기도 오산시 원동 '+(100+index);
const interactive=(service,index,auth={})=>service.lookup(addressFor(index),{mode:'address',...auth});

test('warm reserves three atomically and many staff lookups cannot reuse a permit',async()=>{
 const f=permitFixture({limit:3}),service=f.instance(),authorized=()=>{};
 await Promise.all(Array.from({length:5},()=>service.warmAddressPermits(authorized)));
 assert.equal(f.usage().writes,1);
 assert.equal(f.calls.length,0);
 const results=await Promise.allSettled(Array.from({length:8},(_,index)=>interactive(service,index)));
 assert.equal(results.filter(result=>result.status==='fulfilled').length,3);
 assert(results.filter(result=>result.status==='fulfilled').every(({value})=>
  value.githubRequests.writes===0&&value.serverTimings.geocodePermitReady===1));
 assert.equal(f.calls.length,3);
 assert.equal(f.usage().writes,1);
 assert.equal(f.usage().ledger.days['2026-11-03'],3);
 assert.equal(f.usage().ledger.addressPermitDays['2026-11-03'],3);
 assert(!JSON.stringify(f.usage().ledger).includes('원동'));
});

test('approved place and address calls spend the same prepaid cap without extra reservations',async()=>{
 const f=permitFixture({limit:3,reply:()=>Response.json({documents:[],meta:{is_end:true}})});
 const service=f.instance();
 await service.warmAddressPermits(()=>{});
 await assert.rejects(service.lookup('합성역',{mode:'place'}),/TARGET_APP_KEYWORD_FREE_QUOTA_UNVERIFIED/);
 f.env.OPSMAP_KAKAO_KEYWORD_FREE_QUOTA_VERIFIED='1';
 const results=await Promise.all([
  service.lookup('합성역',{mode:'place'}),interactive(service,1),service.lookup('합성시장',{mode:'place'})
 ]);
 assert(results.every(value=>value.githubRequests.writes===0&&value.serverTimings.geocodePermitReady===1));
 await assert.rejects(service.lookup('합성빌딩',{mode:'place'}),/GEOCODE_DAILY_LIMIT/);
 assert.equal(f.calls.length,3);
 assert.equal(f.usage().ledger.used,3);
 assert.equal(f.usage().writes,1);
});

test('separate instances, restart, and KST rollover honor the same charged budget',async()=>{
 const f=permitFixture({limit:4}),first=f.instance(),second=f.instance();
 const settled=await Promise.allSettled([first.warmAddressPermits(()=>{}),second.warmAddressPermits(()=>{})]);
 assert.equal(settled.filter(result=>result.status==='rejected').length,1);
 assert.equal(f.usage().ledger.used,3);
 const owner=settled[0].status==='fulfilled'?first:second;
 await interactive(owner,1);
 const restarted=f.instance();
 await interactive(restarted,2);
 await assert.rejects(interactive(restarted,3),/GEOCODE_DAILY_LIMIT/);
 assert.equal(f.calls.length,2);
 assert.equal(f.usage().ledger.used,4);
 f.advance(86400_000);
 await interactive(owner,4);
 assert.equal(f.usage().ledger.days['2026-11-04'],3);
});

test('prepaid permits still require current staff, key proof and the provider circuit',async()=>{
 const f=permitFixture({limit:3,reply:()=>new Response('{}',{status:429})}),service=f.instance();
 const expired=()=>{throw Object.assign(Error('GEOCODE_SESSION_EXPIRED'),{code:'GEOCODE_SESSION_EXPIRED'});};
 await assert.rejects(service.warmAddressPermits(expired),/GEOCODE_SESSION_EXPIRED/);
 assert.equal(f.usage().writes,0);
 await service.warmAddressPermits(()=>{});
 await assert.rejects(interactive(service,1,{assertCurrent:expired}),/GEOCODE_SESSION_EXPIRED/);
 f.env.OPSMAP_KAKAO_PAID_API_DISABLED='0';
 await assert.rejects(interactive(service,2),/TARGET_APP_FREE_QUOTA_UNVERIFIED/);
 assert.equal(f.calls.length,0);
 f.env.OPSMAP_KAKAO_PAID_API_DISABLED='1';
 await assert.rejects(interactive(service,3),/KAKAO_HTTP_REJECTED/);
 await assert.rejects(interactive(service,4),/GEOCODE_AUTOMATICALLY_BLOCKED/);
 assert.equal(f.calls.length,1);
 assert.equal(f.usage().ledger.used,3);
});

test('expired unused permits can be reused only after proving the same ledger; concurrent calls spend each once',async()=>{
 const f=permitFixture({limit:3}),service=f.instance();
 await service.warmAddressPermits(()=>{});
 await interactive(service,10);
 await service.prepareReservation(()=>assert.fail('unused live permits need no precheck'));
 assert.deepEqual(f.reads,[false]);
 f.advance(5*60_000+1);
 const results=await Promise.allSettled([11,12,13].map(index=>interactive(service,index)));
 assert.equal(results.filter(result=>result.status==='fulfilled').length,2);
 assert.equal(results.find(result=>result.status==='rejected').reason.code,'GEOCODE_DAILY_LIMIT');
 assert.deepEqual(f.reads,[false,true,false]);
 assert.equal(f.usage().writes,1);
 assert.equal(f.calls.length,3);
 assert.equal(f.usage().ledger.used,3);
});

test('map startup renews unspent permits without charging another batch',async()=>{
 const f=permitFixture({limit:3}),service=f.instance();
 await service.warmAddressPermits(()=>{});
 await interactive(service,20);
 f.advance(5*60_000+1);
 await Promise.all([service.warmAddressPermits(()=>{}),service.warmAddressPermits(()=>{})]);
 assert.deepEqual(f.reads,[false,true]);
 assert.equal(f.usage().writes,1);
 const next=await interactive(service,21);
 assert.equal(next.serverTimings.geocodePermitReady,1);
 assert.equal(next.githubRequests.writes,0);
});

test('a lookup waiting on a background warm can still reserve the last allowed credit',async()=>{
 const f=permitFixture({limit:1}),service=f.instance();
 let unblock,ready,authChecks=0;
 const pending=new Promise(resolve=>{unblock=resolve;}),started=new Promise(resolve=>{ready=resolve;});
 const warm=service.warmAddressPermits(()=>{
  if(++authChecks!==2)return;
  ready();
  return pending;
 });
 await started;
 const lookup=interactive(service,22);
 unblock();
 await warm;
 await lookup;
 assert.equal(f.usage().ledger.used,1);
 assert.equal(f.usage().writes,1);
 assert.equal(f.calls.length,1);
 await assert.rejects(interactive(service,23),/GEOCODE_DAILY_LIMIT/);
});

test('changed or blocked ledgers cannot renew expired permits',async()=>{
 const f=permitFixture({limit:3}),service=f.instance();
 await service.warmAddressPermits(()=>{});
 f.advance(5*60_000+1);
 f.update(ledger=>{ledger.lastAttempt={code:'KAKAO_NETWORK_FAILED'};});
 await assert.rejects(interactive(service,14),/GEOCODE_DAILY_LIMIT/);
 f.update(ledger=>{ledger.blocked=true;});
 await assert.rejects(interactive(service,15),/GEOCODE_AUTOMATICALLY_BLOCKED/);
 assert.deepEqual(f.reads,[false,true,true]);
 assert.equal(f.calls.length,0);
 assert.equal(f.usage().writes,1);
});
