import fs from 'node:fs/promises';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import http from 'node:http';
import test from 'node:test';
import compression from 'compression';
import express from 'express';
import {mountMapStaffEntryGate} from '../src/opsmap-abc/mapStaffEntryGate.js';
import {sendStaffHistoryTransfer} from '../src/opsmap-abc/staffHistoryTransfer.js';

test('staff history revalidation is exact, compressed, and still requires a current session', async t => {
  const app=express();
  app.disable('etag');
  app.use(compression());
  const sessions=new Set(['fixture-employee-a','fixture-employee-b']);
  let credentialVersion='credential-1', ledgerVersion='history-1';
  const requireStaff=(req,res,next)=>{
    res.set('Cache-Control','private, no-store');
    const key=req.get('Cookie');
    if (!sessions.has(key)) return res.status(401).json({error:'STAFF_LOGIN_REQUIRED'});
    res.locals.staffSession={key};
    res.locals.staffCredentialVersion=credentialVersion;
    return next();
  };
  mountMapStaffEntryGate(app,requireStaff);
  const data=Array.from({length:90},(_,i)=>({
    date:new Date(Date.UTC(2026,0,i+1)).toISOString().slice(0,10),
    vehicle:String(100+i%15),
    driverName:'Fixture Driver '+i%15,
    deliveryId:createHash('sha256').update(String(i)).digest('hex').slice(0,20)
  }));
  let payload={ok:true,data,meta:{complete:true}};
  let revokeAfterRead=false;
  let reads=0;
  app.get('/api/map-phase2b/private/driver-history', (req,res)=>{
    reads++;
    if (revokeAfterRead) sessions.delete(req.get('Cookie'));
    res.locals.sendVerifiedHistory(()=>sendStaffHistoryTransfer(req,res,payload,
      [req.query.customerCode,req.query.startDate,req.query.endDate],ledgerVersion));
  });
  const server=app.listen(0,'127.0.0.1');
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  await new Promise(resolve=>server.once('listening',resolve));

  const url=(code,endDate)=>'http://127.0.0.1:'+server.address().port+'/api/map-phase2b/private/driver-history?customerCode='+code+'&startDate=2026-01-01&endDate='+endDate;
  const request=({key='fixture-employee-a',version,code='C1000',endDate='2026-03-31'}={})=>new Promise((resolve,reject)=>{
    const headers={'Accept-Encoding':'gzip',Cookie:key};
    if (version) headers['X-Opsmap-Known-History']=version;
    http.get(url(code,endDate),{headers},response=>{
      const chunks=[];
      response.on('data',chunk=>chunks.push(chunk));
      response.on('error',reject);
      response.on('end',()=>resolve({
        status:response.statusCode, headers:response.headers, body:Buffer.concat(chunks)
      }));
    }).on('error',reject);
  });

  const first=await request();
  const version=first.headers['x-opsmap-history-version'];
  assert.match(version,/^[a-f0-9]{64}$/);
  assert.equal(first.headers['content-encoding'],'gzip');
  assert.equal(first.headers['cache-control'],'private, no-store');

  const repeat=await request({version});
  assert.equal(repeat.headers['x-opsmap-history-version'],version);
  assert.equal(repeat.headers['cache-control'],'private, no-store');
  assert.deepEqual(JSON.parse(repeat.body),{ok:true,notModified:true});
  assert.equal(reads,2);
  t.diagnostic(JSON.stringify({syntheticHistoryRows:data.length,gzipFullBodyBytes:first.body.length,sameRepeatBodyBytes:repeat.body.length}));

  for (const input of [{key:'fixture-employee-b'},{code:'C1001'},{endDate:'2026-03-30'}]) {
    const unrelated=await request({...input,version});
    assert.notEqual(unrelated.headers['x-opsmap-history-version'],version);
    assert.equal(unrelated.headers['content-encoding'],'gzip');
  }
  ledgerVersion='history-2';
  const newerLedger=await request({version});
  assert.notEqual(newerLedger.headers['x-opsmap-history-version'],version);
  assert.equal(newerLedger.headers['content-encoding'],'gzip');
  credentialVersion='credential-2';
  const changedPermission=await request({version:newerLedger.headers['x-opsmap-history-version']});
  assert.notEqual(changedPermission.headers['x-opsmap-history-version'],newerLedger.headers['x-opsmap-history-version']);
  assert.equal(changedPermission.headers['content-encoding'],'gzip');
  ledgerVersion=null;
  const unversioned=await request({version});
  assert.equal(unversioned.headers['x-opsmap-history-version'],undefined);
  assert.equal(unversioned.headers['content-encoding'],'gzip');
  ledgerVersion='history-2';
  payload={...payload,meta:{complete:true,revision:'updated'}};
  const current=await request({version});
  assert.notEqual(current.headers['x-opsmap-history-version'],version);
  assert.equal(current.headers['content-encoding'],'gzip');

  payload={...payload,meta:{complete:false}};
  const partial=await request({version});
  assert.equal(partial.headers['x-opsmap-history-version'],undefined);
  assert.equal(partial.headers['content-encoding'],'gzip');

  payload={...payload,meta:{complete:true}};
  revokeAfterRead=true;
  const revoked=await request({version:current.headers['x-opsmap-history-version']});
  assert.equal(revoked.status,401);
  assert.equal(revoked.headers['x-opsmap-history-version'],undefined);
  assert.deepEqual(JSON.parse(revoked.body),{error:'STAFF_LOGIN_REQUIRED'});
  const denied=await request({version});
  assert.equal(denied.status,401);
  assert.equal(denied.headers['x-opsmap-history-version'],undefined);
});


test('the actual history panel retains one scoped result briefly and forgets it on expiry and sign-out', async () => {
  class Element extends EventTarget {
    children=[];
    dataset={};
    isConnected=true;
    classList={add(){}};
    append(...children){ this.children.push(...children); }
    replaceChildren(){ this.children=[]; }
    setAttribute(){}
    show(){ this.open=true; }
    close(){ this.open=false; }
    get contents(){ return [this.textContent,...this.children.map(x=>x.contents)].join(' '); }
  }
  const window=new EventTarget();
  const document=Object.assign(new EventTarget(),{
    body:new Element(),head:new Element(),createElement:()=>new Element()
  });
  const sessions={authenticated:true,expiresAt:Date.now()+600000,idleExpiresAt:Date.now()+600000};
  let sessionChecks=0;
  window.MapStaffEntry={session:()=>sessions,check:async()=>{sessionChecks++;return sessions;}};
  window.Phase2bUi={normalizeVehicleLabel:String};
  const sent=[];
  const timers=new Map();
  const version='a'.repeat(64);
  let outputName='Synthetic Driver';
  let responseVersion=version;
  const fetch=async (url,{headers,cache})=>{
    assert.equal(cache,'no-store');
    const known=headers['X-Opsmap-Known-History'];
    sent.push({url,known});
    const body=known===responseVersion?{ok:true,notModified:true}:{
      ok:true,meta:{complete:true,coverageComplete:true},
      data:[{driverName:outputName,vehicle:'101',deliveryDate:'2026-01-01'}]
    };
    return new Response(JSON.stringify(body),{headers:{'X-Opsmap-History-Version':responseVersion}});
  };
  vm.runInNewContext(await fs.readFile(new URL('../public/opsmap/map-staff.js',import.meta.url),'utf8'),{
    window,document,fetch,AbortController,URLSearchParams,performance,
    MutationObserver:class {observe(){}},
    setTimeout(fn,delay){const id=Symbol();timers.set(id,{fn,delay});return id;},
    clearTimeout(id){timers.delete(id);}
  });
  const host=new Element(), trigger=new Element();
  const target={kind:'history',customerCode:'C1000',rangeStart:'2026-01-01',rangeEnd:'2026-01-02'};
  const open=async (parameters=target)=>{
    await window.MapStaff.open(parameters,host,trigger);
    await new Promise(setImmediate);
    assert.equal(host.dataset.state,'ready');
  };
  const close=()=>host.children.find(x=>x.textContent==='접기').dispatchEvent(new Event('click'));
  await open();
  assert.equal(sessionChecks,0,'current map session avoids duplicate preflight before the guarded history request');
  assert.equal(sent.at(-1).known,undefined);
  close();
  await open();
  assert.equal(sent.at(-1).known,version);
  assert.match(host.contents,/Synthetic Driver/);
  close();
  for (const timer of timers.values()) if (timer.delay>59000 && timer.delay<=60000) timer.fn();
  await open();
  assert.equal(sent.at(-1).known,undefined);
  close();
  responseVersion='b'.repeat(64);
  outputName='Updated Fixture Driver';
  await open();
  assert.equal(sent.at(-1).known,version);
  assert.match(host.contents,/Updated Fixture Driver/);
  close();
  await open({...target,rangeEnd:'2026-01-03'});
  assert.equal(sent.at(-1).known,undefined);
  window.dispatchEvent(new Event('map-staff-signed-out'));
  assert.equal(host.contents.trim(),'');
  await open({...target,rangeEnd:'2026-01-03'});
  assert.equal(sent.at(-1).known,undefined);
});
