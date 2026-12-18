import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createHmac} from 'node:crypto';
import {EventEmitter,once} from 'node:events';
import {PassThrough} from 'node:stream';
import {mkdtemp,readFile,rmdir,unlink,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {runInNewContext} from 'node:vm';
import {createOpsmapCollectorApp} from '../src/opsmapCollector.js';
import {OPSMAP_SCHEDULED_ROUTE,OPSMAP_WMS_NIGHT_SCHEDULED_ROUTE} from '../src/opsmapScheduledRun.js';
import {OPSMAP_WMS_HANDOFF_ROUTE} from '../src/opsmapWmsOfficialRoundHandoff.js';
import {syncDigest,syncSha256} from '../src/opsmapSyncGeneration.js';
import {createStageScheduledJobs,signStageScheduledTask,verifyStageScheduledTask} from '../src/stageScheduledJobs.js';
import {opsmapArchiveSite,opsmapArchiveWriteApproved,PRIMARY_ORIGIN,PRIMARY_SERVICE,STAGE_ORIGIN,STAGE_SERVICE} from '../src/stageScope.js';
import {privateReaderEndpoint} from '../src/opsmap-abc/privateReaderEndpoint.js';

const date='2026-12-05';
const secret='fixture-secret-never-valid-in-production';
const principal='c'.repeat(64);
const triggerId='12345678';
const maxMemory=512*1024*1024;
const memoryMiB=used=>({bytes:used*1024*1024,limit:maxMemory,measured:'synthetic'});
const morning=Date.parse(date+'T06:10:00+09:00');
const preservation=JSON.stringify({
  schema:1,destination:PRIMARY_ORIGIN,legacyRegistryVerified:true,legacyRegistryUnconfirmed:0,
  legacyFixedUnconfirmed:0,stagePinsUnconfirmed:0,legacyRegistryChecked:1,legacyFixedChecked:1,stagePinsChecked:1,
  operationsArchive:'a'.repeat(40),wmsArchive:'a'.repeat(40),legacySnapshotArchive:'a'.repeat(40),
  legacyAuthArchive:'a'.repeat(40),legacyPinsArchive:'a'.repeat(40),stagePinsArchive:'a'.repeat(40)
});
const fixtureEnv={
  RENDER_EXTERNAL_URL:STAGE_ORIGIN,RENDER_SERVICE_ID:STAGE_SERVICE,OPSMAP_PRIMARY_COLLECTOR_APPROVED:'1',
  OPSMAP_PRIMARY_CUTOVER_APPROVED:'1',OPSMAP_PRIMARY_ARCHIVE_READ_APPROVED:'1',OPSMAP_PRIMARY_ARCHIVE_READ_TOKEN:'fixture-read',
  OPSMAP_PRIMARY_ARCHIVE_WRITE_APPROVED:'1',OPSMAP_PRIMARY_ARCHIVE_WRITE_TOKEN:'fixture-write',OPSMAP_PRIMARY_SYNC_OWNER:'1',
  OPSMAP_PRIMARY_PRESERVATION_JSON:preservation,OPSMAP_PRIMARY_PRESERVATION_SHA256:syncSha256(preservation),
  OPSMAP_PRIMARY_CLOCK_SECRET:secret,OPSMAP_PRIMARY_CLOCK_EXECUTOR_SHA256:principal,OPSMAP_PRIMARY_CLOCK_TRIGGER_ID:triggerId,
  OPSMAP_STAGE_RECENT_OPERATIONS_SYNC_APPROVED:'1',OPSMAP_STAGE_RECENT_OPERATIONS_DELIVERY_APPROVED:'1',
  OPSMAP_STAGE_RECENT_OPERATIONS_ORDERS_APPROVED:'1',OPSMAP_STAGE_RECENT_OPERATIONS_AUTO_REPAIR_APPROVED:'1',
  OPSMAP_STAGE_CURRENT_POSTAL_REFRESH_APPROVED:'1',OPSMAP_STAGE_CURRENT_POSTAL_REFRESH_WRITE_APPROVED:'1',
  OPSMAP_SHADOW_POSTAL_ASSET_KEY_B64:Buffer.alloc(32,2).toString('base64'),OPSMAP_STAGE_WMS_FRESHON_VALIDATION_APPROVED:'1',
  OPSMAP_STAGE_WMS_FRESHON_JSON_PUBLISH_APPROVED:'1',OPSMAP_STAGE_WMS_NIGHT_SLOT_APPROVED:'1',
  OPSMAP_STAGE_WMS_OFFICIAL_ROUND_HANDOFF_APPROVED:'1',OPSMAP_STAGE_WMS_OFFICIAL_ROUND_PUBLISH_APPROVED:'1',
  OPSMAP_STAGE_WMS_OFFICIAL_ROUND_READ_APPROVED:'1',
  OPSMAP_STAGE_WMS_DISPATCH_EXPORT_APPROVED:'1',OPSMAP_STAGE_WMS_DISPATCH_EXPORT_PUBLISH_APPROVED:'1',
  OPSMAP_STAGE_WMS_DISPATCH_EXPORT_ARCHIVE_REF:'b'.repeat(40),
  OPSMAP_STAGE_WMS_DISPATCH_EXPORT_ARCHIVE_KEY_B64:Buffer.alloc(32,1).toString('base64')
};

function sign(at,night=false) {
  const version=2,origin=night?'APPS_SCRIPT_TIME_TRIGGER_WMS_NIGHT':'APPS_SCRIPT_TIME_TRIGGER';
  const issuedAt=new Date(at).toISOString(),slot=Math.floor(at/3600_000),audience=PRIMARY_ORIGIN;
  const runId=syncDigest([version,origin,triggerId,principal,slot,audience]);
  const signature=createHmac('sha256',secret)
    .update(JSON.stringify([version,origin,triggerId,principal,issuedAt,slot,date,runId,audience])).digest('hex');
  return {version,origin,triggerId,principal,issuedAt,slot,date,runId,audience,signature};
}

function privateStore() {
  const files=new Map();
  let serial=0;
  const store={
    async read(name){return structuredClone(files.get(name)??{value:null,sha:null});},
    async write(name,value,sha){
      if(sha!==(files.get(name)?.sha??null))throw Object.assign(Error('conflict'),{code:'FIXED_STORE_CONFLICT'});
      files.set(name,{value:structuredClone(value),sha:String(++serial)});
    }
  };
  return {store,files};
}

test('collector has a separate exact service identity and production loses publication when its owner is disabled',()=>{
  assert.equal(opsmapArchiveSite(fixtureEnv),'primary');
  assert.equal(opsmapArchiveWriteApproved(fixtureEnv),true);
  for(const invalid of [
    {RENDER_SERVICE_ID:'fixture-other-server'},
    {RENDER_EXTERNAL_URL:PRIMARY_ORIGIN},
    {OPSMAP_PRIMARY_ARCHIVE_WRITE_TOKEN:fixtureEnv.OPSMAP_PRIMARY_ARCHIVE_READ_TOKEN},
    {OPSMAP_PRIMARY_SYNC_OWNER:'0'}
  ])assert.throws(()=>createOpsmapCollectorApp({env:{...fixtureEnv,...invalid}}),/COLLECTOR_IDENTITY_REQUIRED/);
  const production={...fixtureEnv,OPSMAP_PRIMARY_COLLECTOR_APPROVED:'0',RENDER_EXTERNAL_URL:PRIMARY_ORIGIN,
    RENDER_SERVICE_ID:PRIMARY_SERVICE,OPSMAP_PRIMARY_SYNC_OWNER:'0'};
  assert.equal(opsmapArchiveSite(production),'primary');
  assert.equal(opsmapArchiveWriteApproved(production),false);
  const routing={...fixtureEnv,HUB_API_URL:'https://script.google.com/production-fixture',
    HUB_API_SECRET:'fixture-primary-hub-secret',OPSMAP_STAGE_DATED_READER_APPROVED:'1',
    OPSMAP_STAGE_DATED_READER_URL:'https://script.google.com/macros/s/fixture-DatedReader-0001/exec',
    OPSMAP_STAGE_DATED_READER_SECRET:'fixture-stage-hub-secret-longer-than-32'};
  assert.deepEqual(privateReaderEndpoint('datedAssignments',routing),privateReaderEndpoint('datedAssignments',{
    ...routing,RENDER_EXTERNAL_URL:PRIMARY_ORIGIN,RENDER_SERVICE_ID:PRIMARY_SERVICE,OPSMAP_PRIMARY_COLLECTOR_APPROVED:'0'
  }));
  assert.equal(privateReaderEndpoint('datedAssignments',{...routing,OPSMAP_PRIMARY_COLLECTOR_APPROVED:'0'}).isolated,true);
});

test('collector startup fails if an approved daily job is missing',()=>{
  const env={...fixtureEnv,OPSMAP_STAGE_RECENT_OPERATIONS_AUTO_REPAIR_APPROVED:'0'};
  assert.throws(()=>createOpsmapCollectorApp({env,readRegistry:()=>()=>assert.fail('no registry I/O'),
    fetchImpl:()=>assert.fail('no provider I/O')}),/OPSMAP_COLLECTOR_QUEUE_SCOPE/);
});

test('collector readiness requires the signed official WMS release path',()=>{
  const env={...fixtureEnv,OPSMAP_STAGE_WMS_OFFICIAL_ROUND_READ_APPROVED:'0'};
  assert.throws(()=>createOpsmapCollectorApp({env,readRegistry:()=>()=>assert.fail('no registry I/O'),
    fetchImpl:()=>assert.fail('no provider I/O')}),/OPSMAP_COLLECTOR_WMS_HANDOFF_REQUIRED/);
});

test('collector serves no staff route and preserves the full signed morning and evening queue',async t=>{
  const {store,files}=privateStore();
  let at=morning;
  const app=createOpsmapCollectorApp({env:fixtureEnv,now:()=>at,log(){},
    openJobStore:()=>store,measureMemory:async()=>memoryMiB(400),
    readRegistry:()=>()=>assert.fail('admission must not download registry'),
    fetchImpl:()=>assert.fail('fixture must not contact an external service'),
    launch:()=>assert.fail('memory guard must prevent a child while testing admission')});
  const server=app.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));});
  const base='http://127.0.0.1:'+server.address().port;
  const post=(route,body)=>fetch(base+route,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
  assert.deepEqual(await (await fetch(base+'/api/health')).json(),{ok:true,scope:'collector'});
  const times=[];
  for(let i=0;i<15;i++){
    const start=performance.now();
    await (await fetch(base+'/api/health')).json();
    times.push(performance.now()-start);
  }
  times.sort((a,b)=>a-b);
  t.diagnostic('isolated health p50 '+times[7].toFixed(2)+' ms, RSS '+
    (process.memoryUsage.rss()/1024**2).toFixed(1)+' MiB');
  for(const route of ['/opsmap/','/api/map-phase2b/private/customer-registry','/internal/stage-read-model']){
    assert.equal((await fetch(base+route)).status,404);
  }
  assert.equal((await post(OPSMAP_WMS_HANDOFF_ROUTE,{})).status,403);
  const receipt=sign(at);
  assert.equal((await post(OPSMAP_SCHEDULED_ROUTE,{...receipt,audience:STAGE_ORIGIN})).status,403);
  for(let i=0;i<2;i++){
    const response=await post(OPSMAP_SCHEDULED_ROUTE,receipt);
    assert.equal(response.status,202);
    assert.equal((await response.json()).runId,receipt.runId);
  }
  const daily=files.get('fixed-master-daily-v1/primary-jobs-'+date+'.json').value;
  assert.equal(daily.receipt.runId,receipt.runId);
  assert.deepEqual(daily.jobs.map(job=>job.kind),['recent','fixed','national','wms','postal','recent-delivery','recent-orders','recent-repair']);
  // 응답이 유실되고 시간대가 바뀌어도 기존 큐와 만료시각을 보존한다.
  at=Date.parse(date+'T07:09:00+09:00');
  const {version,origin,issuedAt,slot,runId,audience}=receipt;
  const retry={...receipt,retryAt:at,signature:createHmac('sha256',secret)
    .update('opsmap-daily-retry-v1:'+at+':')
    .update(JSON.stringify([version,origin,triggerId,principal,issuedAt,slot,date,runId,audience])).digest('hex')};
  assert.equal((await post(OPSMAP_SCHEDULED_ROUTE,receipt)).status,403);
  assert.equal((await post(OPSMAP_SCHEDULED_ROUTE,{...retry,retryAt:at-1})).status,403);
  const accepted=await post(OPSMAP_SCHEDULED_ROUTE,retry);
  assert.equal(accepted.status,202);
  assert.equal((await accepted.json()).expiresAt,daily.expiresAt);
  assert.equal(files.size,1);
  assert.equal((await post(OPSMAP_WMS_NIGHT_SCHEDULED_ROUTE,retry)).status,403);
  at=Date.parse(date+'T20:40:00+09:00');
  const evening=sign(at,true);
  const response=await post(OPSMAP_WMS_NIGHT_SCHEDULED_ROUTE,evening);
  assert.equal(response.status,202);
  assert.equal((await response.json()).runId,evening.runId);
  assert.equal(files.get('fixed-master-daily-v1/primary-jobs-wms-night-'+date+'.json').value.jobs[0].kind,'wms-night');
  assert.equal(files.size,2);
});

test('handover and rollback reuse the same checkpoint with concurrent leases and an interrupted publication',async()=>{
  const {store,files}=privateStore(), completed=[], receipt=sign(morning);
  let at=morning, unblock;
  const running=new Promise(resolve=>{unblock=resolve;});
  const base={store,secret,now:()=>at,namespace:'primary-jobs',log(){},measure:async()=>memoryMiB(260)};
  const old=createStageScheduledJobs({...base,execute:async({kind})=>{
    completed.push(kind);
    if(kind==='national')await running;
    return {state:'PUBLISHED'};
  }});
  const replacement=createStageScheduledJobs({...base,
    readNationalCompletion:async item=>item.runId===receipt.runId?{
      state:'VERIFIED_NOOP',checkedAt:new Date(morning).toISOString(),version:'b'.repeat(64)
    }:null,
    execute:async({kind})=>{completed.push(kind);return {state:'PUBLISHED'};}
  });
  const plan=['fixed','national','postal','wms'];
  await old.accept(receipt,plan);
  await old.drain();
  const interrupted=old.drain();
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(completed,['fixed','national']);
  assert((await replacement.drain()).nextAt>at);
  at+=92_000;
  await replacement.drain();
  await replacement.drain();
  await replacement.drain();
  assert.deepEqual(await replacement.drain(),{done:true});
  unblock();
  await assert.rejects(interrupted,{code:'OPSMAP_JOBS_LEASE_LOST'});
  const rollback=createStageScheduledJobs({...base,execute:()=>assert.fail('verified source must not rerun')});
  assert.equal(await rollback.accept(receipt,plan),receipt.runId);
  assert.deepEqual(await rollback.drain(),{done:true});
  assert.deepEqual(completed,['fixed','national','postal','wms']);
  assert.deepEqual([...files.values()][0].value.jobs.map(job=>[job.kind,job.state,job.attempts]),[
    ['fixed','PUBLISHED',1],['national','VERIFIED_NOOP',1],['postal','PUBLISHED',1],['wms','PUBLISHED',1]
  ]);
});

test('a cutover race on the same queue CAS admits exactly one source execution',async()=>{
  const {store,files}=privateStore(),receipt=sign(morning);
  let calls=0;
  const options={store,secret,namespace:'primary-jobs',now:()=>morning,log(){},
    measure:async()=>memoryMiB(260),execute:async()=>{calls++;return {state:'PUBLISHED'};}};
  const primary=createStageScheduledJobs(options),collector=createStageScheduledJobs(options);
  await primary.accept(receipt,['fixed']);
  await Promise.all([primary.drain(),collector.drain()]);
  assert.equal(calls,1);
  assert.equal([...files.values()][0].value.jobs[0].attempts,1);
});

test('collector health extends only the accepted recoverable queue and stops on matching completion',async()=>{
  const source=await readFile(new URL('../integrations/stage-fixed-master-clock/OpsmapCollectorKeepalive.js',import.meta.url),'utf8');
  const requests=[], settings=new Map();
  const props={getProperty:key=>settings.get(key),setProperty:(key,value)=>settings.set(key,value),
    deleteProperty:key=>settings.delete(key)};
  const dateTime=time=>Date.parse(date+'T'+time+':00+09:00');
  let now=dateTime('06:10'), status={ok:true,scope:'collector'};
  const {tick,track}=runInNewContext(source+`
({tick:opsmapCollectorKeepalive_,track:opsmapTrackCollectorDaily_})`,{
    Date:{now:()=>now},console:{log(){}},
    UrlFetchApp:{fetch(url,options){requests.push([url,options.method]);
      return {getResponseCode:()=>200,getContentText:()=>JSON.stringify(status)};}}
  });
  tick(dateTime('21:05'),props);
  assert.equal(requests.length,0);
  settings.set('OPSMAP_PRIMARY_COLLECTOR_WAKE_V1','1');
  for(const time of ['05:44','07:20','14:00','19:44','21:40'])tick(dateTime(time),props);
  assert.equal(requests.length,0);
  for(const time of ['05:45','06:05','07:15','19:45','20:05','21:35'])tick(dateTime(time),props);
  assert.equal(requests.length,6);
  const expiresAt=dateTime('09:10');
  const ack=runId=>({getContentText:()=>JSON.stringify({state:'ACCEPTED',runId,expiresAt})});
  track(ack('other'),'known',now,props);
  tick(dateTime('07:22'),props);
  assert.equal(requests.length,6);
  track(ack('known'),'known',now,props);
  status={...status,dailyQueue:{pending:false,expiresAt:expiresAt-1}};
  tick(dateTime('07:22'),props);
  tick(dateTime('07:27'),props);
  assert.equal(requests.length,7);
  status={...status,dailyQueue:{pending:false,expiresAt}};
  tick(dateTime('07:32'),props);
  tick(dateTime('07:42'),props);
  assert.deepEqual(requests,Array.from({length:8},()=>[STAGE_ORIGIN+'/api/health','get']));
});

test('an accepted delivery checkpoint can wake during the observed late recovery without extending other runs',async()=>{
  const source=await readFile(new URL('../integrations/stage-fixed-master-clock/OpsmapCollectorKeepalive.js',import.meta.url),'utf8');
  const allowed=runInNewContext(source+'\nopsmapCollectorWakeAllowed_');
  const dateTime=(day,time)=>Date.parse(day+'T'+time+':00+09:00');
  const checks=(day,expiry,times)=>times.map(time=>allowed(dateTime(day,time),{getProperty:key=>({
    OPSMAP_PRIMARY_COLLECTOR_WAKE_V1:'1',OPSMAP_PRIMARY_COLLECTOR_DAILY_EXPIRY_V1:expiry
  })[key]}));
  const incident='2026-12-04';
  const expiry=dateTime(incident,'09:15');
  assert.deepEqual(checks(incident,expiry,['07:32','10:10','22:29','22:37','22:42','22:56']),
    [true,false,false,true,true,false]);
  assert.deepEqual(checks(incident,undefined,['22:37','22:42']),[false,false]);
  assert.deepEqual(checks('2026-12-05',expiry,['22:37','22:42']),[false,false]);
});

test('switching the clock target and rolling it back leaves the primary signature and run id unchanged',async()=>{
  const source=await readFile(new URL('../integrations/stage-fixed-master-clock/StageFixedMasterClock.js',import.meta.url),'utf8');
  const attempts=[], waits=[];
  const props=new Map([
    ['OPSMAP_STAGE_SYNC_DISPATCH_V1',JSON.stringify({enabled:true,profile:'PRIMARY_HOURLY_WMS_V1',triggerId,
      executorHash:syncSha256('fixture@example.test')})],['OPSMAP_PRIMARY_CLOCK_SECRET',secret]
  ]);
  const tick=runInNewContext(source+'\nopsmapStageFixedMasterClockTick',{
    Date:class extends Date{constructor(){super(morning);}},
    PropertiesService:{getScriptProperties:()=>({getProperty:key=>props.get(key),setProperty:(key,value)=>props.set(key,value)})},
    ScriptApp:{getProjectTriggers:()=>[{getHandlerFunction:()=>'opsmapStageFixedMasterClockTick',
      getUniqueId:()=>triggerId,getTriggerSource:()=>'CLOCK'}],TriggerSource:{CLOCK:'CLOCK'}},
    LockService:{getScriptLock:()=>({tryLock:()=>true,releaseLock(){}})},
    Session:{getEffectiveUser:()=>({getEmail:()=>'fixture@example.test'})},
    Utilities:{DigestAlgorithm:{SHA_256:'sha256'},Charset:{UTF_8:'utf8'},formatDate:()=>date,sleep:ms=>waits.push(ms),
      computeDigest:(_,value)=>[...Buffer.from(syncSha256(value),'hex')],
      computeHmacSha256Signature:(value,key)=>[...createHmac('sha256',key).update(value).digest()]},
    UrlFetchApp:{fetch(url,opt){attempts.push({url,value:JSON.parse(opt.payload)});return {getResponseCode:()=>503};}},
    console:{log(){}}
  });
  tick({triggerUid:triggerId});
  props.set('OPSMAP_PRIMARY_COLLECTOR_CLOCK_V1','1');
  tick({triggerUid:triggerId});
  props.delete('OPSMAP_PRIMARY_COLLECTOR_CLOCK_V1');
  tick({triggerUid:triggerId});
  assert.deepEqual(attempts.map(x=>x.url),[PRIMARY_ORIGIN,STAGE_ORIGIN,STAGE_ORIGIN,PRIMARY_ORIGIN].map(url=>url+OPSMAP_SCHEDULED_ROUTE));
  assert.deepEqual(waits,[65_000]);
  assert(attempts.every(attempt=>JSON.stringify(attempt.value)===JSON.stringify(attempts[0].value)));
});

test('an abruptly killed scheduler resumes from the durable queue after the next wake', {timeout:6000},async t=>{
  const folder=await mkdtemp(join(tmpdir(),'opsmap-collector-'));
  const file=join(folder,'queue.json');
  const committedFile=join(folder,'verified.json');
  const receipt=sign(morning);
  const store={
    async read(){return JSON.parse(await readFile(file,'utf8'));},
    async write(_name,value,sha){
      const old=await store.read();
      assert.equal(sha,old.sha);
      await writeFile(file,JSON.stringify({value,sha:String(Number(sha??0)+1)}));
    }
  };
  await writeFile(file,JSON.stringify({value:null,sha:null}));
  t.after(async()=>{
    await unlink(file).catch(()=>{});
    await unlink(committedFile).catch(()=>{});
    await rmdir(folder);
  });
  const options={secret,now:()=>morning,namespace:'primary-jobs',log(){},measure:async()=>memoryMiB(260)};
  const plan=['national','postal'];
  await createStageScheduledJobs({...options,store,execute:()=>assert.fail('only accepting the receipt')}).accept(receipt,plan);
  const program=`
    import {readFile,writeFile} from 'node:fs/promises';
    import {createStageScheduledJobs} from ${JSON.stringify(new URL('../src/stageScheduledJobs.js',import.meta.url).href)};
    const {file,committedFile,receipt,secret,morning}=JSON.parse(process.argv[1]);
    const store={
      async read(){return JSON.parse(await readFile(file,'utf8'));},
      async write(_name,value,sha){await writeFile(file,JSON.stringify({value,sha:String(Number(sha)+1)}));}
    };
    const jobs=createStageScheduledJobs({store,secret,namespace:'primary-jobs',now:()=>morning,log(){},
      measure:async()=>({bytes:260*1024*1024,limit:512*1024*1024,measured:'synthetic'}),
      async execute({kind}){
        if(kind!=='national')throw Error('unexpected job');
        await writeFile(committedFile,JSON.stringify({runId:receipt.runId,state:'VERIFIED_NOOP',
          checkedAt:new Date(morning).toISOString(),version:'a'.repeat(64)}));
        process.send({runId:receipt.runId,rss:process.memoryUsage.rss()});
        await new Promise(()=>setInterval(()=>{},1000));
      }});
    await jobs.drain();
  `;
  const child=spawn(process.execPath,['--input-type=module','--eval',program,JSON.stringify({
    file,committedFile,receipt,secret,morning
  })],{stdio:['ignore','ignore','inherit','ipc'],windowsHide:true});
  t.after(()=>{if(child.exitCode===null&&child.signalCode===null)child.kill();});
  const exit=once(child,'exit');
  const [started]=await Promise.race([once(child,'message'),exit.then(()=>assert.fail('exited before recording publication'))]);
  assert.equal(started.runId,receipt.runId);
  assert(started.rss>0);
  child.kill('SIGKILL');
  await exit;
  const delayed=createStageScheduledJobs({...options,store,now:()=>morning+92_000,
    readNationalCompletion:async job=>{
      const checked=JSON.parse(await readFile(committedFile,'utf8'));
      assert.equal(checked.runId,job.runId);
      return checked;
    },
    execute:async({kind})=>{assert.equal(kind,'postal');return {state:'PUBLISHED'};}
  });
  await delayed.drain();
  await delayed.drain();
  assert.deepEqual(await delayed.drain(),{done:true});
  assert.deepEqual((await store.read()).value.jobs.map(job=>[job.kind,job.state,job.attempts]),
    [['national','VERIFIED_NOOP',1],['postal','PUBLISHED',1]]);
});

test('the restarted collector signs only the unfinished fixed task and keeps the accepted run ID',async()=>{
  const {store,files}=privateStore();
  let at=morning;
  const receipt=sign(at), completed=[], events=[];
  const options={store,secret,namespace:'primary-jobs',recoverInterruptedJobs:true,now:()=>at,
    measure:async()=>memoryMiB(260),log:line=>events.push(JSON.parse(line))};
  const entered=Promise.withResolvers(), killed=Promise.withResolvers();
  const first=createStageScheduledJobs({...options,async execute({kind}){
    if(kind==='postal'){completed.push(kind);return {state:'VERIFIED_NOOP'};}
    entered.resolve();await killed.promise;return {state:'FAILED'};
  }});
  await first.accept(receipt,['postal','fixed','wms']);
  await first.drain();
  const abandoned=first.drain();
  await entered.promise;
  at+=92_000;
  const resumed=createStageScheduledJobs({...options,async execute({kind,receipt:current,workerRecovery}){
    assert.equal(current.runId,receipt.runId);
    if(kind==='fixed'){
      assert.equal(workerRecovery,true);
      const input={receipt:current,scheduledKind:kind,workerRecovery:true};
      assert.throws(()=>verifyStageScheduledTask({...input,taskProof:signStageScheduledTask(current,kind,secret)},secret,()=>at),/TASK_AUTH/);
      assert.deepEqual(verifyStageScheduledTask({...input,taskProof:signStageScheduledTask(current,kind,secret,false,false,true)},secret,()=>at),current);
    }else assert.equal(workerRecovery,false);
    completed.push(kind);
    return {state:'PUBLISHED'};
  }});
  await resumed.drain();
  await resumed.drain();
  at+=60_000;
  await resumed.drain();
  assert.deepEqual(await resumed.drain(),{done:true});
  killed.resolve();
  await assert.rejects(abandoned,{code:'OPSMAP_JOBS_LEASE_LOST'});
  assert.deepEqual(completed,['postal','wms','fixed']);
  assert(events.some(event=>event.job==='wms'&&event.state==='MIS_PUBLISHED'));
  assert(!events.some(event=>event.job==='wms'&&event.state==='PUBLISHED'));
  const last=files.get('fixed-master-daily-v1/primary-jobs-'+date+'.json').value;
  assert.deepEqual(last.jobs.map(job=>[job.kind,job.attempts]),[['postal',1],['fixed',2],['wms',1]]);
});

test('signed morning receipt preempts coordinate background without changing the official queue', {timeout:5000},async t=>{
  const {store,files}=privateStore(),seen=new EventEmitter(),children=[];
  let memory=150;
  const app=createOpsmapCollectorApp({env:{...fixtureEnv,OPSMAP_PRIMARY_COORDINATE_RECOVERY_APPROVED:'1'},
    now:()=>morning,openJobStore:()=>store,measureMemory:async()=>memoryMiB(memory),
    readRegistry:()=>()=>assert.fail('blocked official worker must not load the register'),
    fetchImpl:()=>assert.fail('test must not contact a provider'),
    log(line){
      const value=JSON.parse(line);
      if(value.component==='opsmap-coordinate-recovery')seen.emit('result',value);
    },
    launch(_executable,args){
      assert.match(args.at(-1),/run-stage-coordinate-recovery\.mjs$/);
      const child=new EventEmitter();
      child.stdout=new PassThrough();
      child.kill=()=>queueMicrotask(()=>child.emit('close',null));
      children.push(child);
      queueMicrotask(()=>seen.emit('launched'));
      return child;
    }});
  const server=app.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));});
  const launched=once(seen,'launched');
  app.emit('opsmap-stage-listening');
  await launched;
  memory=350;
  const finished=once(seen,'result');
  const response=await fetch('http://127.0.0.1:'+server.address().port+OPSMAP_SCHEDULED_ROUTE,{
    method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(sign(morning))});
  assert.equal(response.status,202);
  assert.equal((await finished)[0].reason,'OFFICIAL_WORK');
  const queued=files.get('fixed-master-daily-v1/primary-jobs-'+date+'.json').value;
  assert.deepEqual(queued.jobs.map(job=>job.kind),['recent','fixed','national','wms','postal','recent-delivery','recent-orders','recent-repair']);
  assert.equal(children.length,1);
});

test('collector cancels a stalled memory read and automatically resumes the same pending receipt', {timeout:2500},async t=>{
  const {store,files}=privateStore(), seen=new EventEmitter();
  let at=morning, launched=0, stalled=true;
  const receipt=sign(at), name='fixed-master-daily-v1/primary-jobs-'+date+'.json';
  const seed=createStageScheduledJobs({store,secret,namespace:'primary-jobs',now:()=>at,execute:()=>assert.fail('seed must not launch')});
  await seed.accept(receipt,['wms']);
  const before=await store.read(name);
  t.mock.timers.enable({apis:['setTimeout']});
  const app=createOpsmapCollectorApp({env:fixtureEnv,now:()=>at,openJobStore:()=>store,
    readRegistry:()=>()=>assert.fail('test must not read the registry'),
    fetchImpl:()=>assert.fail('test must not contact a provider'),
    measureMemory(_pid,{signal}={}){
      if(!stalled)return memoryMiB(260);
      seen.emit('reading',signal);
      return new Promise(()=>{});
    },
    log(line){const event=JSON.parse(line);if(event.component==='opsmap-stage-jobs')seen.emit(event.state,event);},
    launch(){
      launched++;
      const child=new EventEmitter();
      child.stdin=new PassThrough();
      child.stdout=new PassThrough();
      child.stderr=new PassThrough();
      queueMicrotask(()=>{
        child.stdout.write(JSON.stringify({component:'opsmap-stage-job-result',runId:receipt.runId,job:'wms',state:'PUBLISHED'})+'\n');
        child.emit('close',0);
      });
      return child;
    }});
  const reading=once(seen,'reading');
  app.emit('opsmap-stage-listening');
  t.mock.timers.tick(0);
  const [signal]=await reading;
  assert.ok(signal instanceof AbortSignal);
  const waiting=once(seen,'WAITING_MEMORY_SAMPLE');
  at+=5000;
  t.mock.timers.tick(5000);
  assert.equal((await waiting)[0].job,'wms');
  await new Promise(setImmediate);
  assert.equal(signal.reason.code,'OPSMAP_JOBS_MEMORY_SAMPLE_TIMEOUT');
  assert.deepEqual(await store.read(name),before);
  assert.equal(launched,0);
  stalled=false;
  const finished=once(seen,'MIS_PUBLISHED');
  at+=59_999;
  t.mock.timers.tick(59_999);
  assert.equal(launched,0);
  at++;
  t.mock.timers.tick(1);
  await finished;
  await new Promise(setImmediate);
  assert.equal(launched,1);
  const {value}=await store.read(name);
  assert.equal(value.receipt.runId,receipt.runId);
  assert.equal(value.lease,null);
  assert.deepEqual(value.jobs.map(job=>[job.kind,job.state,job.attempts]),[['wms','PUBLISHED',1]]);
  assert.equal(files.size,1);
});

test('closed-day recovery validates a new complete merge in memory and rejects corrupt daily rows',async()=>{
  const {revalidateRecentDispatch}=await import('../src/opsmapCollector.js');
  const day='2026-12-20',receipt={date:'2026-12-21',runId:'a'.repeat(64)};
  const evidence=['osan','yeongnam','honam'].map(centerKey=>({date:day,centerKey,source:'wms_dispatch',coverage:'complete',rows:[]}));
  const base={endDate:'2026-12-19',startDate:'2026-09-21',days:[]};
  const args={day,receipt,evidence,base,now:()=>Date.parse('2026-12-21T06:15:00+09:00')};
  assert.equal(await revalidateRecentDispatch(args),true);
  assert.equal(await revalidateRecentDispatch({...args,evidence:evidence.slice(1)}),false);
  assert.equal(await revalidateRecentDispatch({...args,stored:[{...evidence[0],date:receipt.date}]}),false);
  assert.equal(await revalidateRecentDispatch({...args,base:{...base,endDate:day,days:evidence}}),false);
  assert.deepEqual(base.days,[]);
});
