import test from 'node:test';import assert from 'node:assert/strict';import express from 'express';
import {createMapStaffAuth,createStaffPasswordHash,STAFF_IDLE_MS} from '../src/opsmap-abc/mapStaffAuth.js';
import {createProductionStaffSessionStore} from '../src/opsmap-abc/staffSessionStore.js';

function github(){let file=null,sha=0,failed=false;const requests=[];return {requests,fail:v=>failed=v,snapshot:()=>file,fetch:async(url,options={})=>{
 requests.push({path:new URL(url).pathname,method:options.method||'GET'});
 if(failed)return new Response('{}',{status:503});
 if(!url.includes('/contents/'))return Response.json({private:true,permissions:{push:true}});
 if(options.method==='PUT'){const b=JSON.parse(options.body);if(b.sha!==(sha?sha.toString(16).padStart(40,'0'):undefined))return Response.json({},{status:409});file=JSON.parse(Buffer.from(b.content,'base64'));sha++;return Response.json({});}
 return file?Response.json({sha:sha.toString(16).padStart(40,'0'),size:JSON.stringify(file).length,encoding:'base64',content:Buffer.from(JSON.stringify(file)).toString('base64')}):Response.json({},{status:404});
 }};}
test('durable signed sessions survive restart; logout, expiry, rotation and store failures deny access',async()=>{
 let time=Date.now();const g=github(),env={OPSMAP_PRODUCTION_SESSION_ENABLED:'1',GITHUB_CACHE_REPO:'mingu0702-droid/freshon-cache',GITHUB_TOKEN:'synthetic-only',OPSMAP_MANUAL_PIN_GITHUB_BRANCH:'production/opsmap-auth',MAP_STAFF_ID:'fixture',MAP_STAFF_PASSWORD_HASH:await createStaffPasswordHash('synthetic-password'),MAP_STAFF_SESSION_SECRET:'a'.repeat(43),MAP_STAFF_ORIGIN:'https://localhost:3000'};
 const servers=[];async function start(){const auth=createMapStaffAuth({env,now:()=>time,sessionStore:createProductionStaffSessionStore({env,fetchImpl:g.fetch,now:()=>time})}),app=express();app.use('/auth',auth.router);app.get('/private',auth.requireStaff,(_q,r)=>r.json({ok:true}));const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});servers.push(server);return 'http://127.0.0.1:'+server.address().port;}
 try{
 const a=await start();const login=async url=>{const r=await fetch(url+'/auth/login',{method:'POST',headers:{origin:env.MAP_STAFF_ORIGIN,'content-type':'application/json'},body:JSON.stringify({id:'fixture',password:'synthetic-password'})});assert.equal(r.status,200);return r.headers.get('set-cookie').split(';')[0];};
 const cookie=await login(a),headers={cookie,origin:env.MAP_STAFF_ORIGIN};
 const b=await start();assert.equal((await fetch(b+'/private',{headers})).status,200);
 assert.equal((await (await fetch(b+'/auth/session',{headers})).json()).policy.persistence,'PRIVATE_GITHUB_CAS');
 const stored=JSON.stringify(g.snapshot());assert.ok(!stored.includes(cookie.split('=')[1]));assert.ok(!stored.includes(env.MAP_STAFF_ID));assert.ok(!stored.includes(env.MAP_STAFF_PASSWORD_HASH));
 assert.equal((await fetch(b+'/auth/logout',{method:'POST',headers})).status,200);
 assert.equal((await fetch(a+'/private',{headers})).status,401);const c=await start();assert.equal((await fetch(c+'/private',{headers})).status,401);
 const cookie2=await login(c),h2={cookie:cookie2,origin:env.MAP_STAFF_ORIGIN};env.MAP_STAFF_PASSWORD_HASH=await createStaffPasswordHash('changed-synthetic-password');assert.equal((await fetch(c+'/private',{headers:h2})).status,401);
 env.MAP_STAFF_PASSWORD_HASH=await createStaffPasswordHash('synthetic-password');
 const cookie3=await login(c),h3={cookie:cookie3,origin:env.MAP_STAFF_ORIGIN};g.fail(true);assert.equal((await fetch(c+'/private',{headers:h3})).status,503);g.fail(false);
 time+=STAFF_IDLE_MS+1;assert.equal((await fetch(c+'/private',{headers:h3})).status,401);
 assert.ok(g.requests.filter(r=>r.method==='PUT').every(r=>r.path.endsWith('/opsmap-production/staff-sessions-v1.json')));
 }finally{await Promise.all(servers.map(s=>new Promise(resolve=>s.close(resolve))));}
});
test('late activity after durable logout cannot recreate a revoked session',async()=>{
 const g=github(),env={OPSMAP_PRODUCTION_SESSION_ENABLED:'1',GITHUB_CACHE_REPO:'mingu0702-droid/freshon-cache',GITHUB_TOKEN:'synthetic-only',OPSMAP_MANUAL_PIN_GITHUB_BRANCH:'production/opsmap-auth',MAP_STAFF_SESSION_SECRET:'a'.repeat(43)};
 const a=createProductionStaffSessionStore({env,fetchImpl:g.fetch}),b=createProductionStaffSessionStore({env,fetchImpl:g.fetch}),key='b'.repeat(64),fp='c'.repeat(64),s={expiresAt:Date.now()+60000,idleExpiresAt:Date.now()+30000};
 await a.set(key,s,fp);const prior=await b.get(key,fp);assert.ok(prior);await a.delete(key);assert.equal(await b.touch(key,prior,fp),false);assert.equal(await a.get(key,fp),null);
 await a.set(key,s,fp);await Promise.all([a.delete(key),a.touch(key,s,fp)]);assert.equal(await b.get(key,fp),null);
});
test('fast map reads verify the signed deadline during idle renewal and still wait for logout',async()=>{
 const g=github(),env={OPSMAP_PRODUCTION_SESSION_ENABLED:'1',GITHUB_CACHE_REPO:'mingu0702-droid/freshon-cache',GITHUB_TOKEN:'fixture',
  OPSMAP_MANUAL_PIN_GITHUB_BRANCH:'production/opsmap-auth',MAP_STAFF_SESSION_SECRET:'a'.repeat(43)};
 let hold,writing;
 const store=createProductionStaffSessionStore({env,fetchImpl:async(url,options)=>{
  if(options.method==='PUT'&&hold){const current=hold;hold=null;writing();await current;}
  return g.fetch(url,options);
 }});
 const key='b'.repeat(64),fp='c'.repeat(64),session={expiresAt:Date.now()+60_000,idleExpiresAt:Date.now()+30_000};
 await store.set(key,session,fp);
 const gate=()=>{let release;hold=new Promise(resolve=>release=resolve);const started=new Promise(resolve=>writing=resolve);return {release,started};};
 const renewal=gate(),touch=store.touch(key,{...session,idleExpiresAt:session.idleExpiresAt+10_000},fp);
 await renewal.started;
 try{assert.deepEqual(await store.get(key,fp,{parallelValidation:true}),session);}
 finally{renewal.release();}
 await touch;
 const revocation=gate(),logout=store.delete(key);
 await revocation.started;
 const get=store.get(key,fp,{parallelValidation:true});
 revocation.release();
 await logout;
 assert.equal(await get,null);
});
test('an address check starts a shared file read without waiting on the live private repository proof',async()=>{
 const g=github(),env={OPSMAP_PRODUCTION_SESSION_ENABLED:'1',GITHUB_CACHE_REPO:'mingu0702-droid/freshon-cache',GITHUB_TOKEN:'fixture',
  OPSMAP_MANUAL_PIN_GITHUB_BRANCH:'production/opsmap-auth',MAP_STAFF_SESSION_SECRET:'a'.repeat(43)};
 let hold,release;
 const requests=[];
 const store=createProductionStaffSessionStore({env,fetchImpl:async(url,options)=>{
  const contents=url.includes('/contents/');
  if(hold&&options.method!=='PUT'){
   requests.push(contents?'contents':'repository');
   if(!contents&&!await hold)return Response.json({private:false,permissions:{push:true}});
  }
  return g.fetch(url,options);
 }});
 const key='b'.repeat(64),fp='c'.repeat(64),session={expiresAt:Date.now()+60_000,idleExpiresAt:Date.now()+30_000};
 await store.set(key,session,fp);
 for(const allow of [false,true]){
  requests.length=0;
  hold=new Promise(resolve=>{release=resolve;});
  const ordinary=store.get(key,fp);
  await new Promise(resolve=>setImmediate(resolve));
  const fast=store.get(key,fp,{parallelValidation:true});
  const outcomes=Promise.allSettled([ordinary,fast]);
  try {
   await new Promise(resolve=>setImmediate(resolve));
   assert.deepEqual(requests,['repository','contents']);
  }finally{release(allow);}
  for(const state of await outcomes){
   if(allow){assert.equal(state.status,'fulfilled');assert.deepEqual(state.value,session);}
   else{assert.equal(state.status,'rejected');assert.match(state.reason.message,/STAFF_SESSION_STORE_UNAVAILABLE/);}
  }
 }
});

test('passive startup overlaps repository and session reads without passing a pending write',async()=>{
 const g=github(),env={OPSMAP_PRODUCTION_SESSION_ENABLED:'1',GITHUB_CACHE_REPO:'mingu0702-droid/freshon-cache',GITHUB_TOKEN:'fixture',
  OPSMAP_MANUAL_PIN_GITHUB_BRANCH:'production/opsmap-auth',MAP_STAFF_SESSION_SECRET:'a'.repeat(43)};
 const key='b'.repeat(64),fp='c'.repeat(64),entry={expiresAt:Date.now()+60_000,idleExpiresAt:Date.now()+30_000};
 let permission,write,readEvents=[];
 const store=createProductionStaffSessionStore({env,fetchImpl:async(url,options)=>{
  const contents=url.includes('/contents/');
  if(options.method==='PUT'){if(write)await write.promise;}
  else {
   readEvents.push(contents?'contents':'permission');
   if(!contents&&permission&&!await permission.promise)return Response.json({private:false,permissions:{push:true}});
  }
  return g.fetch(url,options);
 }});
 await store.set(key,entry,fp);
 readEvents=[];
 permission=Promise.withResolvers();
 const session=store.get(key,fp,{parallelContents:true});
 const denied=assert.rejects(session,/STAFF_SESSION_STORE_UNAVAILABLE/);
 try{
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(readEvents,['permission','contents']);
 }finally{permission.resolve(false);}
 await denied;
 permission=null;
 write=Promise.withResolvers();
 const revoked=store.delete(key);
 await new Promise(resolve=>setImmediate(resolve));
 const before=readEvents.length;
 const startup=store.get(key,fp,{parallelContents:true});
 try{
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(readEvents.length,before);
 }finally{write.resolve();}
 await revoked;
 assert.equal(await startup,null);
});

test('production replaces a session after one transient CAS failure and preserves other sessions',async()=>{
  const g=github(),env={OPSMAP_PRODUCTION_SESSION_ENABLED:'1',GITHUB_CACHE_REPO:'mingu0702-droid/freshon-cache',GITHUB_TOKEN:'synthetic-only',
    OPSMAP_MANUAL_PIN_GITHUB_BRANCH:'production/opsmap-auth',MAP_STAFF_SESSION_SECRET:'a'.repeat(43)};
  const concurrent=createProductionStaffSessionStore({env,fetchImpl:g.fetch});
  const old='a'.repeat(64),next='b'.repeat(64),other='c'.repeat(64),fp='d'.repeat(64);
  const session={expiresAt:Date.now()+60_000,idleExpiresAt:Date.now()+30_000};
  await concurrent.set(old,session,fp);
  let puts=0;
  const writer=createProductionStaffSessionStore({env,fetchImpl:async(url,options)=>{
    if(options.method==='PUT'&&++puts===1)await concurrent.set(other,session,fp);
    return g.fetch(url,options);
  }});
  assert.equal(await writer.replace(old,next,session,fp),true);
  assert.equal(puts,2);
  assert.equal(await writer.get(old,fp),null);
  assert.deepEqual(await writer.get(next,fp),session);
  assert.deepEqual(await writer.get(other,fp),session);
});

test('production checks for an already committed replacement after a lost response',async()=>{
  const g=github(),env={OPSMAP_PRODUCTION_SESSION_ENABLED:'1',GITHUB_CACHE_REPO:'mingu0702-droid/freshon-cache',GITHUB_TOKEN:'synthetic-only',
    OPSMAP_MANUAL_PIN_GITHUB_BRANCH:'production/opsmap-auth',MAP_STAFF_SESSION_SECRET:'a'.repeat(43)};
  const old='a'.repeat(64),next='b'.repeat(64),fp='d'.repeat(64);
  const session={expiresAt:Date.now()+60_000,idleExpiresAt:Date.now()+30_000};
  await createProductionStaffSessionStore({env,fetchImpl:g.fetch}).set(old,session,fp);
  let puts=0,failProof=false;
  const writer=createProductionStaffSessionStore({env,fetchImpl:async(url,options)=>{
    if(failProof&&!url.includes('/contents/')){
      failProof=false;return new Response('{}',{status:503});
    }
    const result=await g.fetch(url,options);
    if(options.method==='PUT'){puts++;return new Response('{}',{status:503});}
    return result;
  }});
  assert.equal(await writer.replace(old,next,session,fp),true);
  assert.equal(puts,1);
  assert.equal(await writer.get(old,fp),null);
  failProof=true;
  assert.deepEqual(await writer.get(next,fp),session);
});

test('address contents decode overlaps repository proof without authorizing a stale or private proof failure',async()=>{
  const g=github(),env={OPSMAP_PRODUCTION_SESSION_ENABLED:'1',GITHUB_CACHE_REPO:'mingu0702-droid/freshon-cache',GITHUB_TOKEN:'fixture',
    OPSMAP_MANUAL_PIN_GITHUB_BRANCH:'production/opsmap-auth',MAP_STAFF_SESSION_SECRET:'a'.repeat(43)};
  const writer=createProductionStaffSessionStore({env,fetchImpl:g.fetch});
  const key='b'.repeat(64),fp='c'.repeat(64),entry={expiresAt:Date.now()+60_000,idleExpiresAt:Date.now()+30_000};
  await writer.set(key,entry,fp);
  let permission,decoded;
  const reader=createProductionStaffSessionStore({env,fetchImpl:async(url,options)=>{
    if(!url.includes('/contents/')){
      if(permission&&!await permission.promise)return Response.json({private:true,permissions:{push:false}});
      return g.fetch(url,options);
    }
    const response=await g.fetch(url,options);
    return {status:response.status,ok:response.ok,async json(){
      const content=await response.json();
      decoded?.resolve();
      return content;
    }};
  }});
  for(const canRead of [true,false]){
    permission=Promise.withResolvers();
    decoded=Promise.withResolvers();
    const timings=new Map();
    let settled=false;
    const pending=reader.get(key,fp,{parallelValidation:true,onTiming:(phase,ms)=>timings.set(phase,ms)});
    const observed=pending.then(value=>({value}),error=>({error})).finally(()=>{settled=true;});
    try {
      await decoded.promise;
      assert.equal(settled,false);
    } finally {
      permission.resolve(canRead);
    }
    const result=await observed;
    if(canRead){
      assert.deepEqual(result.value,entry);
      assert.deepEqual([...timings.keys()].sort(),['sessionContentsDecode','sessionContentsHeaders',
        'sessionDurableRoundTrip','sessionIdentityWriteBarrier','sessionRepoProof']);
      assert([...timings.values()].every(value=>Number.isFinite(value)&&value>=0));
    }else{
      assert.equal(result.error.storePhase,'repository-proof');
    }
  }
  permission=null;
  await writer.delete(key);
  const reads=g.requests.length;
  assert.equal(await reader.get(key,fp,{parallelValidation:true}),null);
  assert.equal(g.requests.length-reads,2);
});

test('activity and detail checks keep the full write barrier and require fresh proof before and after private reads',async t=>{
  const g=github(),env={OPSMAP_PRODUCTION_SESSION_ENABLED:'1',GITHUB_CACHE_REPO:'mingu0702-droid/freshon-cache',GITHUB_TOKEN:'fixture',
    OPSMAP_MANUAL_PIN_GITHUB_BRANCH:'production/opsmap-auth',MAP_STAFF_SESSION_SECRET:'a'.repeat(43),MAP_STAFF_ID:'fixture',
    MAP_STAFF_PASSWORD_HASH:await createStaffPasswordHash('fixture-password'),MAP_STAFF_ORIGIN:'https://localhost:3000'};
  let time=Date.now(),proofs=0,denied=0,wait=false,fault=0,attempts=0;
  const store=createProductionStaffSessionStore({env,now:()=>time,fetchImpl:async(url,options)=>{
    if(!url.includes('/contents/')&&++proofs===denied)return Response.json({private:false,permissions:{push:true}});
    if(wait)await new Promise(r=>setTimeout(r,40));
    if(options.method==='PUT'){attempts++;if(fault===409){fault=0;return new Response(null,{status:409});}}
    if(fault===503&&url.includes('/contents/')){fault=0;return new Response(null,{status:503});}
    return g.fetch(url,options);
  }});
  const checks=[],auth=createMapStaffAuth({env,now:()=>time,sessionStore:{...store,get(key,revision,options){
    checks.push([options.parallelContents,options.parallelValidation]);
    return store.get(key,revision,options);
  }}});
  const app=express(),paths=['customer-detail','customer-current-detail','driver-history'];
  app.use('/auth',auth.router);
  const {mountCharterRates}=await import('../src/opsmapCharterRates.js');
  const router=express.Router();
  let ratesReads=0;
  mountCharterRates(router,{requireStaff:auth.requireStaff,read:async()=>{ratesReads++;return {snapshot:{version:'fixture'}};}});
  app.use('/opsmap',router);
  for(const path of paths)app.get('/api/map-phase2b/private/'+path,auth.requireStaff,auth.requireStaff,(_q,res)=>res.json({ok:true}));
  const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const base='http://127.0.0.1:'+server.address().port,origin=env.MAP_STAFF_ORIGIN;
  const login=await fetch(base+'/auth/login',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({id:'fixture',password:'fixture-password'})});
  assert.equal(login.status,200);
  const headers={origin,cookie:login.headers.get('set-cookie').split(';')[0]};
  const activity=()=>fetch(base+'/auth/session',{headers:{...headers,'x-map-staff-activity':'1'}});
  const privateRead=path=>fetch(base+'/api/map-phase2b/private/'+path,{headers});
  const putCount=()=>g.requests.filter(r=>r.method==='PUT').length;
  time+=60000;
  denied=proofs+1;
  assert.equal((await activity()).status,503);
  assert.equal(putCount(),1);
  const renewed=await activity();
  assert.equal(renewed.status,200);
  assert.equal((await renewed.json()).idleExpiresAt,time+STAFF_IDLE_MS);
  assert.equal(putCount(),2);
  for(const path of paths){
    const before=proofs;
    assert.equal((await privateRead(path)).status,200);
    assert.equal(proofs-before,2);
    denied=proofs+2;
    assert.equal((await privateRead(path)).status,503);
  }
  const rates=()=>fetch(base+'/opsmap/api/charter-rates',{headers});
  const readsBefore=g.requests.length;
  assert.equal((await rates()).status,200);
  assert.equal(g.requests.length-readsBefore,4,'two independent proof + signed contents checks');
  denied=proofs+2;
  const response=await rates();
  assert.equal(response.status,503);
  assert.equal((await response.json()).snapshot,undefined);
  assert.equal(ratesReads,2);
  assert.equal(checks.length,2+4*(paths.length+1));
  for(const options of checks)assert.deepEqual(options,[true,false]);
  assert.equal(putCount(),2);
  await t.test('동시 탭, 일시 오류와 장시간 갱신에도 검증 유지',async()=>{
    time+=60000;wait=true;
    const multi=await Promise.all([activity(),activity(),activity()]);
    assert.ok(multi.every(r=>r.status===200));
    assert.equal(putCount(),3);
    wait=false;fault=503;time+=60000;
    assert.equal((await activity()).status,200);
    assert.equal(fault,0);
    fault=409;time+=60000;
    const before=attempts;
    assert.equal((await activity()).status,200);
    assert.equal(attempts-before,2);
    for(let i=0;i<11;i++){
      time+=3600000;
      assert.equal((await (await activity()).json()).authenticated,true);
    }
    const writes=putCount();
    time+=60000;
    assert.equal((await (await activity()).json()).authenticated,true);
    assert.equal(putCount(),writes);
    time+=3600000;
    assert.equal((await (await activity()).json()).authenticated,false);
  });
});
test('production private mount keeps every detail check fresh even with a stripped Express path',async t=>{
  const {mountProductionMapApi}=await import('../src/opsmap-abc/productionMapIntegration.js');
  const app=express(),router=express.Router(),origin='https://localhost:3000',password='fixture-password';
  const env={MAP_STAFF_ID:'fixture',MAP_STAFF_PASSWORD_HASH:await createStaffPasswordHash(password),
    MAP_STAFF_SESSION_SECRET:'q'.repeat(43),MAP_STAFF_ORIGIN:origin,OPSMAP_STAGE_VERIFY_ONLY:'1',OPSMAP_PRIVATE_READER_ENABLED:'true'};
  const checks=[],sessions=new Map();
  let revoke=false;
  app.use('/opsmap',router);
  app.use((req,res,next)=>req.path.startsWith('/api/')?router(req,res,next):next());
  mountProductionMapApi(router,{authOptions:{env,sessionStore:{
    async get(key,revision,options){checks.push([options.parallelContents,options.parallelValidation]);return sessions.get(key);},
    async set(key,entry){sessions.set(key,entry);}
  }},previewEnabled:()=>true,requireView:(_q,_r,next)=>next(),phase2bKstDate:()=>'2026-12-15',
    callHub:async(_name,{customerCode})=>{
      if(revoke)sessions.clear();
      return {ok:true,data:{customerCode},meta:{sourceBasis:'CURRENT_CUSTOMER_LOOKUP'}};
    }});
  const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const base='http://127.0.0.1:'+server.address().port+'/api/map-phase2b';
  const login=await fetch(base+'/auth/login',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({id:'fixture',password})});
  assert.equal(login.status,200);
  const headers={origin,cookie:login.headers.get('set-cookie').split(';')[0]};
  const read=()=>fetch(base+'/private/customer-current-detail?customerCode=S970001',{headers});
  assert.equal((await read()).status,200);
  assert.equal(checks.length,2,'one durable read before loading and one before delivery');
  for(const check of checks)assert.deepEqual(check,[true,false]);
  revoke=true;
  const denied=await read();
  assert.equal(denied.status,401);
  assert.equal((await denied.json()).error,'STAFF_LOGIN_REQUIRED');
});

test('detail gate brackets every source read with signed, fresh proofs and denies changes before delivery',async t=>{
  const {mountProductionMapApi}=await import('../src/opsmap-abc/productionMapIntegration.js');
  const g=github(),app=express(),router=express.Router(),origin='https://localhost:3000',password='fixture-password';
  const env={OPSMAP_PRODUCTION_SESSION_ENABLED:'1',GITHUB_CACHE_REPO:'mingu0702-droid/freshon-cache',GITHUB_TOKEN:'fixture',
    OPSMAP_MANUAL_PIN_GITHUB_BRANCH:'production/opsmap-auth',MAP_STAFF_SESSION_SECRET:'a'.repeat(43),MAP_STAFF_ID:'fixture',
    MAP_STAFF_PASSWORD_HASH:await createStaffPasswordHash(password),MAP_STAFF_ORIGIN:origin,OPSMAP_STAGE_VERIFY_ONLY:'1',
    OPSMAP_PRIVATE_READER_ENABLED:'true',OPSMAP_PRIVATE_DETAIL_CACHE_ENABLED:'0',OPSMAP_PREPARED_DETAILS_ENABLED:'0'};
  const steps=[];
  let time=Date.now(),denyProof=false,onRead;
  const now=()=>time;
  const store=createProductionStaffSessionStore({env,now,fetchImpl:async(url,options)=>{
    if(!url.includes('/contents/')){
      steps.push('proof');
      if(denyProof)return Response.json({private:true,permissions:{push:false}});
    }else steps.push(options.method||'GET');
    return g.fetch(url,options);
  }});
  app.use('/opsmap',router);
  app.use((req,res,next)=>req.path.startsWith('/api/')?router(req,res,next):next());
  mountProductionMapApi(router,{authOptions:{env,sessionStore:store,now},normalizeCell:String,normalizeDateValue:String,
    previewEnabled:()=>true,requireView:(_q,_r,next)=>next(),phase2bKstDate:()=>'2026-12-15',
    callHub:async(_name,{customerCode},options)=>{
      steps.push('source');
      assert.equal(options.useCache,false);
      assert.equal(options.privateRead,true);
      await onRead?.();
      return {ok:true,data:{customerCode},meta:{sourceBasis:'CURRENT_CUSTOMER_LOOKUP'}};
    }});
  const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});
  t.after(()=>{server.close();server.closeAllConnections();});
  const base='http://127.0.0.1:'+server.address().port+'/api/map-phase2b';
  async function login(){
    const r=await fetch(base+'/auth/login',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({id:'fixture',password})});
    assert.equal(r.status,200);
    return {origin,cookie:r.headers.get('set-cookie').split(';')[0]};
  }
  const paths=['customer-current-detail?','customer-detail?date=2026-12-15&view=store&','customer-detail?date=2026-12-15&'];
  for(const path of paths){
    const headers=await login();
    const read=async(status,auth=headers)=>{
      steps.length=0;
      const r=await fetch(base+'/private/'+path+'customerCode=S970001',{headers:auth});
      assert.equal(r.status,status);
      assert.match(r.headers.get('cache-control'),/no-store/);
      const body=await r.json();
      if(status===200)assert.equal(body.data.customerCode,'S970001');
      else assert.deepEqual(Object.keys(body),['error']);
    };
    await read(401,{origin});
    assert.deepEqual(steps,[]);
    for(let n=0;n<2;n++){
      await read(200);
      assert.deepEqual(steps,['proof','GET','source','proof','GET']);
    }
    onRead=()=>{denyProof=true;};
    await read(503);
    assert.deepEqual(steps,['proof','GET','source','proof','GET']);
    denyProof=false;
    onRead=()=>g.fail(true);
    await read(503);
    await read(503);
    assert.ok(!steps.includes('source'));
    g.fail(false);
    onRead=()=>{time+=STAFF_IDLE_MS+1;};
    await read(401);
    const second=await login();
    onRead=async()=>{const r=await fetch(base+'/auth/logout',{method:'POST',headers:second});assert.equal(r.status,200);};
    await read(401,second);
    assert.ok(steps.includes('source'));
    onRead=undefined;
  }
});

test('갱신 저장 후 검증은 서명과 절대 기한을 유지하고 한 번만 다시 읽는다',async t=>{
 for(const scenario of ['normal','old','stale','read503','repeat503','conflict','later','other','order','unsigned','logout','revision','expired','absolute']){
   const g=github(),env={OPSMAP_PRODUCTION_SESSION_ENABLED:'1',GITHUB_CACHE_REPO:'mingu0702-droid/freshon-cache',GITHUB_TOKEN:'fixture',
  OPSMAP_MANUAL_PIN_GITHUB_BRANCH:'production/opsmap-auth',MAP_STAFF_SESSION_SECRET:'a'.repeat(43)};
  const key='4'.repeat(64),fp='5'.repeat(64),other='6'.repeat(64);
  let now=Date.now(),writes=0,reads=0,started=false;
  const entry={expiresAt:now+600000,idleExpiresAt:now+60000},next={...entry,idleExpiresAt:now+120000};
  const b=createProductionStaffSessionStore({env,now:()=>now,fetchImpl:g.fetch});
  await b.set(key,entry,fp);
  const old=await g.fetch('https://fixture/contents/');
  const a=createProductionStaffSessionStore({env,now:()=>now,fetchImpl:async(u,o)=>{
   if(o.method==='PUT'){
    writes++;
    if(scenario==='conflict'&&writes===1)return Response.json({},{status:409});
    const response=await g.fetch(u,o); started=true;
    if(scenario==='other')await b.set(other,next,fp);
    if(scenario==='later')await b.touch(key,{...next,idleExpiresAt:now+130000},fp);
    if(scenario==='order')await b.set(key,{idleExpiresAt:next.idleExpiresAt,expiresAt:entry.expiresAt},fp);
    if(scenario==='absolute')await b.set(key,{...next,expiresAt:entry.expiresAt+1},fp);
    if(scenario==='unsigned')g.snapshot().sessions[key].idleExpiresAt++;
    if(scenario==='logout')await b.delete(key);
    if(scenario==='revision')g.snapshot().credentialFingerprint='0'.repeat(64);
    if(scenario==='expired')now=next.idleExpiresAt;
    return response;
   }
   if(started&&u.includes('/contents/')){
    reads++;
    if(scenario==='stale'||scenario==='old'&&reads===1)return old.clone();
    if(scenario==='repeat503'||scenario==='read503'&&reads===1)return Response.json({},{status:503});
   }
   return g.fetch(u,o);
  }});
  const begin=performance.now(),touch=a.touch(key,next,fp);
  const errors={stale:'readback-stale',repeat503:'readback-fetch',unsigned:'readback-signature',revision:'readback-revision',expired:'readback-expired',absolute:'session-readback'};
  if(errors[scenario])await assert.rejects(touch,e=>e.storePhase===errors[scenario]);
  else assert.equal(await touch,scenario!=='logout',scenario);
  assert.equal(reads,['old','stale','read503','repeat503'].includes(scenario)?2:1);
  assert.equal(writes,scenario==='conflict'?2:1);
  t.diagnostic('비교 '+scenario+' '+writes+' '+reads+' '+Math.round(performance.now()-begin));
  if(scenario==='later'){
    assert.ok(await a.touch(key,next,fp));
    assert.equal(writes,1);
    assert.equal((await b.get(key,fp)).idleExpiresAt,now+130000);
  }
 }
});
