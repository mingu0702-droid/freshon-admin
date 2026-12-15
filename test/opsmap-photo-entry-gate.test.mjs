import assert from 'node:assert/strict';
import test from 'node:test';
import express from 'express';
import {createStaffPasswordHash,STAFF_IDLE_MS} from '../src/opsmap-abc/mapStaffAuth.js';
import {mountProductionMapApi} from '../src/opsmap-abc/productionMapIntegration.js';
import {mountOpsmapDeliveryPhotoRoutes} from '../src/opsmapDeliveryPhotoRouter.js';

// Use the actual nested API router, not a directly mounted photo handler.
async function setup(t) {
  const app=express(),router=express.Router(),origin='https://localhost:3000',password='fixture-password';
  const env={MAP_STAFF_ORIGIN:origin,MAP_STAFF_ID:'fixture',MAP_STAFF_PASSWORD_HASH:await createStaffPasswordHash(password),
    MAP_STAFF_SESSION_SECRET:'s'.repeat(43),OPSMAP_STAGE_VERIFY_ONLY:'1'};
  let time=Date.now();
  const sessions=new Map(),steps=[];
  const state={steps,sessions,expire(){time+=STAFF_IDLE_MS+1;}};
  const sessionStore={
    async get(key){
      steps.push('session');
      if(state.failure)throw Error('SYNTHETIC_STORE_FAILURE');
      return sessions.get(key);
    },
    async set(key,entry){sessions.set(key,entry);},
    async delete(key){sessions.delete(key);}
  };
  const source={
    async list({customerCode,date,deliveryId}){
      steps.push('source');
      await state.onSource?.();
      return [{customerCode,date,deliveryId:deliveryId||'1111',status:'READY',photos:[{kind:'ENTRANCE_LOCK',ref:{}}]}];
    },
    async listHistory(){
      steps.push('history');
      await state.onSource?.();
      return {coverage:'INCOMPLETE',deliveries:[]};
    },
    async openMedia(){
      steps.push('media');
      await state.onSource?.();
      return new Response('fixture',{headers:{'content-type':'image/png'}});
    }
  };
  app.use('/opsmap',router);
  app.use((req,res,next)=>req.path.startsWith('/api/')?router(req,res,next):next());
  mountProductionMapApi(router,{authOptions:{env,sessionStore,now:()=>time},previewEnabled:()=>true,requireView:(_q,_r,next)=>next(),
    mountPrivateExtensions:binding=>mountOpsmapDeliveryPhotoRoutes({...binding,enabled:true,source,now:()=>time})});
  const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});
  t.after(()=>{server.close();server.closeAllConnections();});
  const url='http://127.0.0.1:'+server.address().port;
  const base='/api/map-phase2b/',prefix=base+'private/delivery-photos';
  state.paths=[prefix+'?customerCode=S970001&date=2026-12-15',prefix+'?customerCode=S970001&date=2026-12-15&deliveryId=1111',
    prefix+'/history?customerCode=S970001'];
  state.login=async()=>{
    const r=await fetch(url+base+'auth/login',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({id:'fixture',password})});
    assert.equal(r.status,200);
    return {origin,cookie:r.headers.get('set-cookie').split(';')[0]};
  };
  state.logout=async headers=>{const r=await fetch(url+base+'auth/logout',{method:'POST',headers});assert.equal(r.status,200);};
  state.read=async(path,headers,status=200)=>{
    steps.length=0;
    const r=await fetch(url+path,{headers});
    assert.equal(r.status,status);
    assert.match(r.headers.get('cache-control'),/no-store/);
    if(status===200 && state.paths.includes(path)){
      const timing=r.headers.get('server-timing');
      assert.match(timing,/session;dur=/);
      assert.match(timing,path.includes('/history?')?/photo_history;dur=/:/photo_list;dur=/);
      assert.ok(!timing.includes('S970001'));
    }
    if(r.headers.get('content-type')?.startsWith('image/'))return r.text();
    const body=await r.json();
    if(status!==200)assert.ok(!body.data);
    return body.data;
  };
  return state;
}

test('photo lists use fresh entry and final staff checks; private media still uses the full stream guards',async t=>{
  const s=await setup(t),headers=await s.login(),second=await s.login();
  let media;
  for(const path of s.paths){
    await s.read(path,{},401);
    assert.deepEqual(s.steps,[]);
    const data=await s.read(path,headers);
    const source=path.includes('/history?')?'history':'source';
    assert.deepEqual(s.steps,['session',source,'session']);
    if(source==='source')media=data.deliveries[0].photos[0].url;
  }
  await s.read(media,second,404);
  assert.ok(!s.steps.includes('media'));
  assert.equal(await s.read(media,headers),'fixture');
  assert.deepEqual(s.steps,['session','session','session','media','session']);
  s.onSource=()=>s.sessions.clear();
  await s.read(media,headers,401);
});

test('list metadata is withheld on expiry, logout, revocation and unavailable staff storage',async t=>{
  const s=await setup(t);
  for(const path of s.paths){
    const headers=await s.login();
    s.onSource=()=>{s.failure=true;};
    await s.read(path,headers,503);
    assert.equal(s.steps.at(-1),'session');
    await s.read(path,headers,503);
    assert.deepEqual(s.steps,['session']);
    s.failure=false;
    s.onSource=()=>s.sessions.clear();
    await s.read(path,headers,401);
    const second=await s.login();
    s.onSource=()=>s.logout(second);
    await s.read(path,second,401);
    const third=await s.login();
    s.onSource=s.expire;
    await s.read(path,third,401);
  }
});
