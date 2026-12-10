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
function fixture({ledger=createKakaoGeocodeLedger(),reply,enabled='0',dailyLimit,useProviderInteractiveQuota}={}){
 const env={KAKAO_REST_API_KEY:'a'.repeat(32),KAKAO_MAP_APP_ID:'1464792',OPSMAP_KAKAO_REST_KEY_SHA256:hash('a'.repeat(32)),
  OPSMAP_KAKAO_FREE_QUOTA_VERIFIED:'1',OPSMAP_KAKAO_PAID_API_DISABLED:'1',OPSMAP_KAKAO_DIAGNOSTIC_ENABLED:'1',OPSMAP_KAKAO_GEOCODING_ENABLED:enabled,...(dailyLimit===undefined?{}:{OPSMAP_KAKAO_GEOCODING_DAILY_LIMIT:dailyLimit})};
 const calls=[],store={...createMemoryCoordinateStore(ledger),durable:true};let clock=stamp;
 const service=createKakaoCoordinateConnection({env,store,useProviderInteractiveQuota,now:()=>clock,fetchImpl:async(url,options)=>{calls.push({url,options});return reply?reply(url,options):{ok:true,json:async()=>body(url.searchParams.get('query'))};}});
 return {env,calls,store,service,advance:ms=>clock+=ms};
}
test('interactive address accepts a short numbered address and cancels a disconnected lookup before the next one',async()=>{
 const first=new AbortController();
 let started;
 const inFlight=new Promise(resolve=>{started=resolve;});
 const f=fixture({enabled:'1',useProviderInteractiveQuota:true,reply:(url,{signal})=>{
  const query=url.searchParams.get('query');
  if(query==='중앙동 1'){
   started();
   return new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));
  }
  return Response.json(body(query));
 }});
 const old=f.service.lookup('중앙동 1',{mode:'address',signal:first.signal});
 await inFlight;
 const cancelled=assert.rejects(old,/STAGE_ADDRESS_CANCELLED/);
 const next=f.service.lookup('중앙로 10',{mode:'address'});
 first.abort();
 await cancelled;
 assert.equal((await next).data.status,'OK');
 assert.equal(f.calls.length,2);
 assert.equal(f.store.snapshot().used,0);
});

test('cancelling one subscriber leaves the same Kakao request open for another staff member',async()=>{
 const first=new AbortController();
 let ready,sendReply;
 const started=new Promise(resolve=>{ready=resolve;});
 const f=fixture({enabled:'1',useProviderInteractiveQuota:true,reply:(_url,options)=>{
  ready(options.signal);
  return new Promise(resolve=>{sendReply=()=>resolve(Response.json(body('중앙로 10')));});
 }});
 const old=f.service.lookup('중앙로 10',{mode:'address',signal:first.signal});
 const signal=await started;
 const other=f.service.lookup('중앙로 10',{mode:'address'});
 const cancelled=assert.rejects(old,/STAGE_ADDRESS_CANCELLED/);
 first.abort();
 assert.equal(signal.aborted,false);
 sendReply();
 await cancelled;
 assert.equal((await other).data.status,'OK');
 assert.equal(f.calls.length,1);
});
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

test('area address batches preserve exact results and reuse the same provider query only inside one request',async()=>{
 const miss='서울 종로구 합성로 10',exact='서울 종로구 합성로 20',other='서울 종로구 합성로 30';
 const f=fixture({enabled:'1',useProviderInteractiveQuota:true,reply:(url)=>{
  const query=url.searchParams.get('query');
  return Response.json(query===miss?{documents:[],meta:{is_end:true,total_count:0}}:body(query));
 }});
 const app=express();
 let current=true,guardChecks=0;
 const requireStaff=(q,r,next)=>{
  guardChecks++;
  if(!current||q.get('x-synthetic-staff')!=='1')return r.status(401).json({error:'STAFF'});
  r.locals.staffSession={key:'TEST'};
  return next();
 };
 const server=await new Promise(resolve=>{const listening=app.listen(0,'127.0.0.1',()=>resolve(listening));});
 const origin='http://127.0.0.1:'+server.address().port;
 mountKakaoCoordinateConnection({app,requireStaff,isSessionCurrent:(_req,key)=>current&&key==='TEST',
  service:f.service,jsonBody:express.json({limit:'4kb'}),origin,allowAreaBatch:true});
 const url=origin+'/api/map-phase2b/private/address-lookup';
 const plan={addresses:[miss,exact],place:null};
 const options={method:'POST',headers:{origin,'Content-Type':'application/json','x-synthetic-staff':'1'},
  body:JSON.stringify({areaBatch:[plan,plan,{addresses:[other],place:null}]})};
 try{
  assert.equal((await fetch(url,{...options,headers:{...options.headers,origin:'https://wrong.invalid'}})).status,403);
  assert.equal(f.calls.length,0);
  guardChecks=0;
  const response=await fetch(url,options);
  assert.equal(response.status,200);
  assert.equal(response.headers.get('cache-control'),'private, no-store');
  const payload=await response.json();
  assert.equal(guardChecks,2);
  assert.equal(payload.requests,3);
  assert.deepEqual(payload.rows.map(it=>it.data.documents[0].address_name),[exact,exact,other]);
  assert.deepEqual(f.calls.map(call=>call.url.searchParams.get('query')).sort(),[exact,miss,other].sort());
  assert.equal(payload.rows[0].data.retention,'REQUEST_ONLY');
  assert.equal(f.store.snapshot().used,0);
  await fetch(url,options);
  assert.equal(f.calls.length,6);
  current=false;
  assert.equal((await fetch(url,options)).status,401);
  assert.equal(f.calls.length,6);
 }finally{await new Promise(resolve=>server.close(resolve));}
});
