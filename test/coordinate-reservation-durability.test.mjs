import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import {mkdtempSync,readFileSync,renameSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
import test from 'node:test';
import {createGeoapifyCoordinateReview,createGeoapifyCheckpointQuota,storeCoordinateReviewDecision} from '../src/opsmapGeoapifyCoordinateReview.js';
import {createStageCoordinateRecoveryStore} from '../src/stageCoordinateRecoveryStore.js';
import {PRIMARY_ORIGIN,STAGE_ORIGIN,STAGE_SERVICE} from '../src/stageScope.js';

const at=Date.parse('2026-12-11T01:00:00+09:00');
const hash=(value,algo='sha256')=>createHash(algo).update(value).digest('hex');
const preservation=JSON.stringify({schema:1,destination:PRIMARY_ORIGIN,legacyRegistryVerified:true,legacyRegistryUnconfirmed:0,
  legacyFixedUnconfirmed:0,stagePinsUnconfirmed:0,legacyRegistryChecked:1,legacyFixedChecked:1,
  ...Object.fromEntries(['operationsArchive','wmsArchive','legacySnapshotArchive','legacyAuthArchive','legacyPinsArchive','stagePinsArchive']
    .map(key=>[key,'a'.repeat(40)]))});
const env={RENDER_SERVICE_ID:STAGE_SERVICE,RENDER_EXTERNAL_URL:STAGE_ORIGIN,OPSMAP_PRIMARY_COLLECTOR_APPROVED:'1',
  OPSMAP_PRIMARY_CUTOVER_APPROVED:'1',OPSMAP_PRIMARY_ARCHIVE_READ_APPROVED:'1',OPSMAP_PRIMARY_ARCHIVE_READ_TOKEN:'fixture-read',
  OPSMAP_PRIMARY_SYNC_OWNER:'1',OPSMAP_PRIMARY_ARCHIVE_WRITE_APPROVED:'1',OPSMAP_PRIMARY_ARCHIVE_WRITE_TOKEN:'fixture-write',
  OPSMAP_PRIMARY_PRESERVATION_JSON:preservation,OPSMAP_PRIMARY_PRESERVATION_SHA256:hash(preservation),
  OPSMAP_SHADOW_POSTAL_ASSET_KEY_B64:Buffer.alloc(32,3).toString('base64'),OPSMAP_PRIMARY_COORDINATE_RECOVERY_APPROVED:'1',
  OPSMAP_GEOAPIFY_API_KEY:'fixture-geo',OPSMAP_GEOAPIFY_RECOVERY_ENABLED:'1',OPSMAP_GEOAPIFY_FREE_PLAN_CONFIRMED:'1',
  OPSMAP_GEOAPIFY_DAILY_LIMIT:'3000'};
const addressHash=hash('same building');
const request={provider:'juso',dailyLimit:Number.MAX_SAFE_INTEGER,credits:2,addressHash};
const reviewed={checked:[{provider:'juso',status:'PROVIDER_TIMEOUT'}]};
const executionA={id:'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa',until:at+420_000};
const executionB={id:'bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb',until:at+800_000};

function mockArchive(file, latency=0){
  const stats={gets:0,puts:0,wireBytes:0,conflicts:0};
  const fetchImpl=async(input,options={})=>{
    const url=new URL(input);
    assert.equal(url.hostname,'api.github.com');
    if(url.pathname.endsWith('/freshon-cache'))return Response.json({private:true});
    if(latency)await delay(latency);
    let saved;
    try{saved=JSON.parse(readFileSync(file,'utf8'));}catch(error){if(error.code!=='ENOENT')throw error;}
    assert.match(url.pathname,/coordinate-recovery-v1\/current\.json$/);
    if(options.method==='PUT'){
      const data=JSON.parse(options.body);
      if((data.sha??null)!==(saved?.sha??null)){stats.conflicts++;return new Response(null,{status:409});}
      const bytes=Buffer.from(data.content,'base64');
      const sha=hash(Buffer.concat([Buffer.from('blob '+bytes.length+'\0'),bytes]),'sha1');
      stats.puts++;
      stats.wireBytes+=Buffer.byteLength(options.body);
      writeFileSync(file+'.stage',JSON.stringify({sha,content:data.content}));
      renameSync(file+'.stage',file);
      return Response.json({content:{sha}});
    }
    stats.gets++;
    return saved?Response.json(saved):new Response(null,{status:404});
  };
  return {stats,worker:()=>createStageCoordinateRecoveryStore({env,write:true,workerSession:true,fetchImpl})};
}
async function initialize(archive,checkpoint){
  const worker=archive.worker();
  const state=await worker.read();
  await worker.commit({...state,checkpoint});
  return worker;
}
const config=(address,number=1)=>({address:'경기도 오산시 '+address+' '+number,postcode:'18100',newOrChanged:true});
const mode=process.argv[2];

if(mode==='reserve-child'||mode==='restart-child'){
  const archive=mockArchive(process.argv[3]);
  const store=archive.worker();
  const quota=createGeoapifyCheckpointQuota(store,{source:'juso',now:()=>at});
  if(mode==='reserve-child'){
    assert.equal(await quota.reserve(request),true);
    process.send('reserved');
    await new Promise(()=>{setInterval(()=>{},60_000);});
  }else{
    assert.equal(await quota.reserve(request),false);
    const state=await store.read();
    assert.equal(state.checkpoint.juso.lastAttempts[addressHash],at);
    assert.equal(state.checkpoint.juso.charges.length,2);
    assert.deepEqual(state.checkpoint.bindings,{S1:addressHash});
    process.send('verified');
    process.disconnect();
  }
}else if(mode?.startsWith('benchmark-')){
  const latency=Number(process.argv[3]??80);
  const batchCount=13, groupSize=4;
  const dir=mkdtempSync(join(tmpdir(),'opsmap-reservation-bench-'));
  try{
    const archive=mockArchive(join(dir,'archive.json'),latency);
    const codes=Array.from({length:8042},(_,i)=>'S'+(10000+i));
    const bindings=Object.fromEntries(codes.map(code=>[code,hash(code)]));
    const worker=await initialize(archive,{bindings,archive:{allBindings:bindings},providerReviews:{candidates:{}}});
    const before={...archive.stats};
    const started=performance.now();
    const quota=createGeoapifyCheckpointQuota(worker,{source:'juso',now:()=>at});
    const reserve=mode!=='benchmark-baseline', coalesced=mode==='benchmark-coalesced';
    let previous=[];
    const persist=items=>Promise.all(items.map(code=>storeCoordinateReviewDecision(worker,
      {customerCode:code,addressHash:bindings[code]},reviewed,{jusoAttemptsReserved:reserve,now:()=>at,
        jusoAttempts:[{addressHash:bindings[code],credits:2,at}]})));
    for(let group=0;group<batchCount;group++){
      const items=codes.slice(group*groupSize,(group+1)*groupSize);
      if(reserve){
        const preceding=persist(previous);
        const permits=await Promise.all(items.map(code=>quota.reserve({...request,addressHash:bindings[code]})));
        assert.ok(permits.every(Boolean));
        await preceding;
      }
      await delay(35);
      if(coalesced)previous=items;
      else await persist(items);
    }
    await persist(previous);
    const final=await worker.read();
    assert.equal(final.checkpoint.juso.charges.length,104);
    assert.equal(Object.keys(final.checkpoint.providerReviews.candidates).length,52);
    console.log(JSON.stringify({mode,latency,ms:Math.round(performance.now()-started),peakRssMiB:+(process.resourceUsage().maxRSS/1024).toFixed(2),
      puts:archive.stats.puts-before.puts,gets:archive.stats.gets-before.gets,wireBytes:archive.stats.wireBytes-before.wireBytes}));
  }finally{rmSync(dir,{recursive:true,force:true});}
}else{
  test('an acknowledged encrypted reservation survives forced worker exit, restart and a new process',{timeout:8000},async t=>{
    const dir=mkdtempSync(join(tmpdir(),'opsmap-reservation-restart-'));
    t.after(()=>rmSync(dir,{recursive:true,force:true}));
    const file=join(dir,'archive.json');
    await initialize(mockArchive(file),{bindings:{S1:addressHash}});
    const start=action=>spawn(process.execPath,[fileURLToPath(import.meta.url),action,file],{stdio:['ignore','ignore','inherit','ipc']});
    const child=start('reserve-child');
    t.after(()=>child.kill());
    assert.equal((await once(child,'message'))[0],'reserved');
    const stopped=once(child,'exit');
    child.kill('SIGKILL');
    await stopped;
    for(let i=0;i<2;i++){
      const replacement=start('restart-child');
      const ended=once(replacement,'exit');
      assert.equal((await once(replacement,'message'))[0],'verified');
      assert.equal((await ended)[0],0);
    }
  });

  test('two Geoapify workers share daily limit, cooldown and a single provider execution lease',async t=>{
    const dir=mkdtempSync(join(tmpdir(),'opsmap-geoapify-lease-'));
    t.after(()=>rmSync(dir,{recursive:true,force:true}));
    const archive=mockArchive(join(dir,'archive.json'));
    await initialize(archive,{geoapify:{charges:Array(2999).fill(at-1000),lastAttempts:{}}});
    let now=at,calls=0;
    const make=execution=>createGeoapifyCoordinateReview({env,now:()=>now,
      quota:createGeoapifyCheckpointQuota(archive.worker(),{execution,now:()=>now}),
      fetchImpl(){calls++;return Response.json({results:[]});}});
    const a=make(executionA),b=make(executionB);
    const statuses=(await Promise.all([a(config('경기대로')),b(config('가상로'))])).map(result=>result.status).sort();
    assert.deepEqual(statuses,['BUILDING_UNVERIFIED','QUOTA_UNAVAILABLE']);
    assert.equal(calls,1);
    const state=await archive.worker().read();
    assert.equal(state.checkpoint.geoapify.charges.length,3000);
    assert.ok(state.checkpoint.geoapify.execution);
    assert.equal((await make(executionB)(config('가상로',8))).status,'QUOTA_UNAVAILABLE');
    assert.equal(calls,1);
  });

  test('Geoapify lease expiry allows a replacement but holds an already queried building',async t=>{
    const dir=mkdtempSync(join(tmpdir(),'opsmap-geoapify-handover-'));
    t.after(()=>rmSync(dir,{recursive:true,force:true}));
    const archive=mockArchive(join(dir,'archive.json'));
    await initialize(archive,{});
    let now=at;
    const a=createGeoapifyCheckpointQuota(archive.worker(),{execution:executionA,now:()=>now});
    const b=createGeoapifyCheckpointQuota(archive.worker(),{execution:executionB,now:()=>now});
    const geo={provider:'geoapify',dailyLimit:3000,credits:1,addressHash};
    assert.equal(await a.reserve(geo),true);
    assert.equal(await b.reserve({...geo,addressHash:hash('other')}),false);
    now=executionA.until;
    assert.equal(a.canStart(),false);
    assert.equal(await b.reserve(geo),false);
    assert.equal(await b.reserve({...geo,addressHash:hash('other')}),true);
  });
  test('prior group results share a durable write with the next group reservations',async t=>{
    const dir=mkdtempSync(join(tmpdir(),'opsmap-reservation-coalesced-'));
    t.after(()=>rmSync(dir,{recursive:true,force:true}));
    const archive=mockArchive(join(dir,'archive.json'));
    const worker=await initialize(archive,{bindings:{S1:addressHash}});
    const quota=createGeoapifyCheckpointQuota(worker,{source:'juso',now:()=>at});
    assert.equal(await quota.reserve(request),true);
    const before=archive.stats.puts;
    const save=storeCoordinateReviewDecision(worker,{customerCode:'S1',addressHash},reviewed,{
      now:()=>at,jusoAttemptsReserved:true,jusoAttempts:[{addressHash,credits:2,at}]});
    const allow=quota.reserve({...request,addressHash:hash('next building')});
    assert.equal(await allow,true);
    await save;
    assert.equal(archive.stats.puts,before+1);
    const fresh=await archive.worker().read();
    assert.equal(fresh.checkpoint.providerReviews.candidates.S1.status,'FAILURE_RECORDED');
    assert.equal(fresh.checkpoint.juso.lastAttempts[hash('next building')],at);
  });


  test('a provider quota response survives a replacement worker and new execution lease',async t=>{
    const dir=mkdtempSync(join(tmpdir(),'opsmap-geoapify-429-'));
    t.after(()=>rmSync(dir,{recursive:true,force:true}));
    const archive=mockArchive(join(dir,'archive.json'));
    await initialize(archive,{});
    let now=at,calls=0;
    const make=execution=>createGeoapifyCoordinateReview({env,now:()=>now,
      quota:createGeoapifyCheckpointQuota(archive.worker(),{execution,now:()=>now}),
      fetchImpl(){calls++;return new Response(null,{status:429});}});
    assert.equal((await make(executionA)(config('경기대로'))).status,'REQUEST_BLOCKED');
    now=executionA.until;
    assert.equal((await make(executionB)(config('가상로'))).status,'QUOTA_UNAVAILABLE');
    assert.equal(calls,1);
    assert.equal((await archive.worker().read()).checkpoint.geoapify.blockedUntil,Date.parse('2026-12-11T00:00:00Z'));
  });

  test('a single Geoapify worker sends at most five requests in any rolling second',async()=>{
    const sends=[];
    const app=createGeoapifyCoordinateReview({env,quota:{durable:true,async reserve(){return true;}},
      fetchImpl(){sends.push(Date.now());return Response.json({results:[]});}});
    await Promise.all(Array.from({length:6},(_,i)=>app(config('경기대로',i+1))));
    assert.equal(sends.length,6);
    assert.ok(sends[5]-sends[0]>=1000);
  });

}
