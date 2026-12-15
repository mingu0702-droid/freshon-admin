import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import * as startup from '../src/opsmapMapStartup.js';
import {primaryMapDispatch} from '../src/productionOpsmapPromotion.js';

test('primary startup needs a usable verified projection, not just an open port or session',async t=>{
  const app=express(),primary=express(),router=express.Router();
  let restored=false,scopes=270,reads=0,checks=0,allow=true;
  const version='a'.repeat(64),checkedAt='2026-01-01T00:00:00Z',customerCode='S12345';
  const snapshot={sourceGeneration:version,rows:[{customerCode}]};
  const read=startup.createMapStartupReader({
    operatingOnly:true,readSnapshot:()=>{reads++;return restored?snapshot:null;},
    readRegistry:()=>({rows:[{customerCode}],ref:{version,checkedAt,count:1},dispatchVersion:version}),
    readOperating:()=>({ok:true,complete:true,verifiedScopes:scopes,version,rows:[[customerCode]]}),
    readFixed:()=>({ok:true,transferVersion:version,meta:{basis:'FIXED_DISPATCH_PRIMARY',version,checkedAt,stale:false,total:1},
      data:[{customerCode,baseVehicleVersion:version,baseVehicleCheckedAt:checkedAt,baseVehicleSource:'FIXED_DISPATCH_PRIMARY'}]}),
    snapshotMeta:s=>({sourceGeneration:s.sourceGeneration}),projectSnapshot:s=>s.rows
  });
  startup.mountOperatingReadiness(primary,read);
  primary.use('/opsmap',router);
  primary.use((req,res,next)=>req.path.startsWith('/api/')?router(req,res,next):next());
  startup.mountMapStartup(router,{read,requireStaff:(_req,res,next)=>{checks++;return allow?next():res.sendStatus(401);}});
  app.use(primaryMapDispatch(primary));
  const server=app.listen(0,'127.0.0.1');
  t.after(()=>server.close());
  await new Promise(resolve=>server.once('listening',resolve));
  const fetchPath=path=>fetch('http://127.0.0.1:'+server.address().port+'/opsmap/'+path);
  const probe=async status=>{const r=await fetchPath('readyz');assert.equal(r.status,status);
    assert.equal(await r.text(),'');assert.match(r.headers.get('cache-control'),/no-store/);};
  const api=()=>fetchPath('api/map-phase2b/private/map-startup');
  await probe(503);await probe(503);assert.equal(reads,0);
  const early=await api();assert.equal(early.status,503);assert.equal(checks,2);
  assert.equal((await early.json()).error,'OPSMAP_STARTUP_NOT_READY');
  restored=true;scopes=269;assert.equal(await read(true),null);await probe(503);
  scopes=270;const [first,second]=await Promise.all([read(true),read(true)]);
  assert.equal(first,second);assert.equal(reads,3);await probe(204);
  allow=false;assert.equal((await api()).status,401);allow=true;
  assert.equal((await api()).status,200);
  restored=false;assert.equal((await read(true)).retained,true);await probe(204);
});
