import {createHash} from 'node:crypto';
import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter,once} from 'node:events';
import {PassThrough} from 'node:stream';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createCoordinateRecoveryPriority} from '../src/opsmapCoordinateRecoveryPriority.js';
import {createStageCoordinateRecoveryStore} from '../src/stageCoordinateRecoveryStore.js';
import {confirmedRecoveryStops,openApprovedCoordinateCatalog,runPublishedCoordinateRecovery} from '../src/stageCoordinateRecovery.js';
import {FRESHON_JSON_WMS_SOURCE} from '../src/stageFreshonWmsDispatch.js';
import {WMS_OFFICIAL_ROUND_SOURCE} from '../src/stageWmsOfficialRound.js';
import {coordinateAddressHash} from '../src/opsmap-abc/opsmapAutoCoordinates.js';
import {officialAddressKey,OFFICIAL_BUILDING_SOURCE} from '../src/opsmapOfficialAddressLookup.js';
import {syncDigest,syncSha256} from '../src/opsmapSyncGeneration.js';
import {PRIMARY_ORIGIN,PRIMARY_SERVICE,STAGE_ORIGIN,STAGE_SERVICE} from '../src/stageScope.js';

const date='2026-12-08', at=Date.parse(date+'T06:30+09:00'), sha='a'.repeat(64);
const clear={schema:'opsmap-fixed-store-coordinates-v1',revision:0,records:{}};
const empty={...clear,sha256:syncDigest(clear)};
const preservation=JSON.stringify({schema:1,destination:PRIMARY_ORIGIN,legacyRegistryVerified:true,legacyRegistryUnconfirmed:0,
  legacyFixedUnconfirmed:0,stagePinsUnconfirmed:0,legacyRegistryChecked:1,legacyFixedChecked:1,
  ...Object.fromEntries(['operationsArchive','wmsArchive','legacySnapshotArchive','legacyAuthArchive','legacyPinsArchive','stagePinsArchive']
    .map(key=>[key,'a'.repeat(40)]))});
const env={RENDER_SERVICE_ID:STAGE_SERVICE,RENDER_EXTERNAL_URL:STAGE_ORIGIN,OPSMAP_PRIMARY_COLLECTOR_APPROVED:'1',
  OPSMAP_PRIMARY_CUTOVER_APPROVED:'1',OPSMAP_PRIMARY_ARCHIVE_READ_APPROVED:'1',OPSMAP_PRIMARY_ARCHIVE_READ_TOKEN:'fixture-read',
  OPSMAP_PRIMARY_SYNC_OWNER:'1',OPSMAP_PRIMARY_ARCHIVE_WRITE_APPROVED:'1',OPSMAP_PRIMARY_ARCHIVE_WRITE_TOKEN:'fixture-write',
  OPSMAP_PRIMARY_PRESERVATION_JSON:preservation,OPSMAP_PRIMARY_PRESERVATION_SHA256:syncSha256(preservation),
  OPSMAP_SHADOW_POSTAL_ASSET_KEY_B64:Buffer.alloc(32,1).toString('base64'),OPSMAP_PRIMARY_COORDINATE_RECOVERY_APPROVED:'1'};
const primary={...env,RENDER_SERVICE_ID:PRIMARY_SERVICE,RENDER_EXTERNAL_URL:PRIMARY_ORIGIN,OPSMAP_PRIMARY_COLLECTOR_APPROVED:'0'};
const address='경기도 오산시 경기대로 123';
const addressHash=coordinateAddressHash(address);
const stop=(customerCode,hash=addressHash)=>({customerCode,addressHash:hash,amount:100});
const data=(source,vehicles)=>({source,date,sourceComplete:true,center:'osan',observedAt:new Date(at).toISOString(),vehicles});
const vehicle=(code,details)=>({vehicle:code,details});
const body=(code,centerGroup,addressText=address)=>({customerCode:code,centerGroup,lifecycle:'ACTIVE',
  basicAddress:addressText,addressHash:coordinateAddressHash(addressText)});

test('official address is tied to delivery date, center, unique customer code and signed route',()=>{
  const official=data(WMS_OFFICIAL_ROUND_SOURCE,[vehicle('1',[stop('S1',null),stop('S2'),stop('S3'),stop('S4')]),
    vehicle('2',[stop('S4'),stop('S5',null)])]);
  const freshon=data(FRESHON_JSON_WMS_SOURCE,[vehicle('1',[{...stop('S1'),amount:999},stop('S2',sha),stop('S5')])]);
  const result=confirmedRecoveryStops({official,freshon},date);
  assert.deepEqual(Object.fromEntries(result.map(row=>[row.customerCode,row.deliveryAddressHash])),
    {S1:addressHash,S2:null,S3:addressHash,S4:null,S5:null});
  assert.throws(()=>confirmedRecoveryStops({official:{...official,sourceComplete:false},freshon},date),/WMS_UNVERIFIED/);
});

test('boots all three centers once, protects imported points and manually pinned addresses, then reads increments only',async t=>{
  let snapshot={version:null,ledger:empty,checkpoint:null}, commits=0, initialReads=0, baselineReads=0, fetchedWms=0, catalogQueries=0;
  const state={read:()=>snapshot,commit({version,ledger,checkpoint}){
    assert.equal(version,snapshot.version);
    snapshot={version:String(++commits),ledger,checkpoint};
  }};
  const history={async scanCoordinateHistory(visit){
    initialReads++;
    for(const [customerCode,centerKey] of [['S1','osan'],['S2','yeongnam'],['S3','osan'],['S4','honam']]){
      visit({date:'2026-11-01',centerKey,source:'freshon_orders',rows:[{customerCode,evidence:'order_confirmed'}]});
    }
    return {version:sha};
  },async readDay(){return [];},async readCoordinateScope(){return {outcome:{state:'NO_ACCEPTED_EVIDENCE'}};}};
  const wms={async coordinateEvidenceVersion(day){
    if(day!==date)return null;
    return {version:sha,async read(){
      fetchedWms++;
      return {official:data(WMS_OFFICIAL_ROUND_SOURCE,[vehicle('1',[stop('S1'),stop('S3'),stop('S8')])])};
    }};
  }};
  let rows=[body('S1','osan'),body('S2','yeongnam'),body('S3','osan'),body('S4','honam')];
  const national={read:()=>({rows,ref:{version:syncDigest(rows)}})};
  async function readBaselinePoints(){
    baselineReads++;
    return {S1:[addressHash,false,37.1,127],S2:[addressHash,false,37.1,127],S4:[addressHash,true,37.1,127]};
  }
  const catalog={async resolveMany(addresses){
    catalogQueries+=addresses.length;
    return {resolve:query=>({lat:37.1,lng:127,addressSha256:syncSha256(officialAddressKey(query)),buildingSha256:sha,
      evidenceSource:'OFFICIAL_ADDRESS_DATA',sourceDataset:OFFICIAL_BUILDING_SOURCE,datasetDate:'2026-08-01',datasetSha256:sha,indexSha256:sha,
      measurementKind:'BUILDING_LOCATION'})};
  }};
  const run=()=>runPublishedCoordinateRecovery({state,national,history,wms,catalog,baselineVersion:sha,readBaselinePoints,
    evidenceVersion:sha,now:()=>at});
  const started=performance.now();
  const first=await run();
  assert.equal(first.result.todayRecovered,1);
  assert.equal(first.result.unresolved,1);
  assert.deepEqual(Object.keys(snapshot.ledger.records),['S3']);
  const repeat=await run();
  assert.equal(repeat.archives.history,0);
  assert.equal(repeat.archives.baseline,0);
  assert.equal(repeat.archives.operationsScope,0);
  assert.equal(repeat.result.unresolved,1);
  rows=[...rows,body('S5','honam','경기도 오산시 경기대로 127')];
  const increment=await run();
  assert.equal(increment.result.todayRecovered,2);
  assert.deepEqual(Object.keys(snapshot.ledger.records),['S3','S5']);
  assert.deepEqual([initialReads,baselineReads,fetchedWms,catalogQueries,commits],[1,1,1,2,3]);
  assert.equal(increment.providerCalls,0);
  t.diagnostic('3 isolated executions: '+(performance.now()-started).toFixed(2)+' ms, '+
    (increment.peakRss/1024**2).toFixed(2)+' MiB peak process RSS, '+increment.providerCalls+' upstream APIs');

  const scopeA='b'.repeat(64), scopeB='c'.repeat(64);
  let publishedScope=scopeA, reportScope=scopeA, operatingReads=0;
  const scopedRun=()=>runPublishedCoordinateRecovery({state,history,wms,catalog,baselineVersion:sha,readBaselinePoints,
    evidenceVersion:sha,now:()=>at,national:{read:()=>({rows,ref:{version:syncDigest(rows),dispatchVersion:publishedScope}})},
    readOperating(){operatingReads++;return {complete:true,verifiedScopes:270,endDate:date,
      version:reportScope,rows:[['S1',date],['S2',date],['S3',date],['S4',date],['S5',date]]};}});
  await scopedRun();
  assert.equal(operatingReads,1);
  const prior=snapshot;
  publishedScope=scopeB;
  await assert.rejects(scopedRun(),/COORDINATE_OPERATING_SCOPE_UNVERIFIED/);
  assert.equal(snapshot,prior);
  reportScope=scopeB;
  await scopedRun();
  assert.equal(operatingReads,3);
  assert.equal(snapshot.checkpoint.archive.operating.version,scopeB);
});

test('only the collector can write its encrypted checkpoint, readback uses CAS and primary is read-only',async()=>{
  let payload=null,sha=null,reads=0,writes=0;
  const fetchImpl=async(url,options)=>{
    const u=new URL(url);
    assert.equal(u.hostname,'api.github.com');
    if(!u.pathname.includes('/contents/'))return Response.json({private:true});
    assert.match(u.pathname,/coordinate-recovery-v1\/current\.json$/);
    if(options.method==='PUT'){
      assert.equal(options.headers.Authorization,'Bearer fixture-write');
      const data=JSON.parse(options.body);
      if((data.sha??null)!==sha)return new Response(null,{status:409});
      writes++;
      const bytes=Buffer.from(data.content,'base64');
      payload=JSON.parse(bytes.toString());
      assert.equal(JSON.stringify(payload).includes('private product'),false);
      sha=createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex');
      return Response.json({content:{sha}});
    }
    reads++;
    if(!payload)return new Response(null,{status:404});
    if(options.headers.Accept==='application/vnd.github.raw+json'){
      assert.equal(options.headers.Authorization,'Bearer fixture-read');
      return Response.json(payload);
    }
    return Response.json({sha,content:Buffer.from(JSON.stringify(payload)).toString('base64')});
  };
  const store=createStageCoordinateRecoveryStore({env,write:true,fetchImpl});
  const base=await store.read();
  assert.equal(base.ledger.sha256,empty.sha256);
  const checkpoint={note:'private product'};
  await store.commit({version:base.version,ledger:base.ledger,checkpoint});
  await assert.rejects(store.commit({version:base.version,ledger:base.ledger,checkpoint}),/FIXED_STORE_CONFLICT/);
  assert.equal(createStageCoordinateRecoveryStore({env:primary,write:true,fetchImpl}),null);
  const reader=createStageCoordinateRecoveryStore({env:primary,fetchImpl});
  assert.equal(typeof reader.commit,'undefined');
  assert.equal((await reader.read()).checkpoint.note,checkpoint.note);

  const worker=createStageCoordinateRecoveryStore({env,write:true,workerSession:true,fetchImpl});
  const first=await worker.read(), before=reads;
  await worker.commit({version:first.version,ledger:first.ledger,checkpoint:{quota:1}});
  assert.equal((await worker.read()).checkpoint.quota,1);
  assert.equal(reads,before);
  const external=await store.read();
  await store.commit({version:external.version,ledger:external.ledger,checkpoint:{quota:2}});
  const stale=await worker.read();
  await assert.rejects(worker.commit({...stale,checkpoint:{quota:3}}),/FIXED_STORE_CONFLICT/);
  assert.equal((await worker.read()).checkpoint.quota,2);
  const writesBefore=writes;
  const results=await Promise.all([0,1,2,3].map(()=>worker.mutate(state=>{
    const quota=state.checkpoint.quota+1;
    return {next:{checkpoint:{quota}},result:quota};
  })));
  assert.deepEqual(results,[3,4,5,6]);
  assert.equal(writes,writesBefore+1);
  assert.equal((await store.read()).checkpoint.quota,6);
});

test('수집기 출력은 허용한 사유의 숫자만 전달하고 원문과 비정상 값은 제외한다',async()=>{
  const events=new EventEmitter();
  const done=once(events,'report');
  createCoordinateRecoveryPriority({env,measureMemory:async()=>({bytes:150*1024**2,limit:512*1024**2,measured:'cgroup'}),
    launch(){
      const p=new EventEmitter();
      p.stdout=new PassThrough();
      queueMicrotask(()=>{
        p.stdout.write(JSON.stringify({state:'VERIFIED',providerHolds:{
          juso_SAME_ADDRESS_COOLDOWN:1,geoapify_HTTP_429:2,arbitrary:7,juso_EXECUTION_BUSY:'unsafe'}}));
        p.emit('close',0);
      });
      return p;
    },log:value=>events.emit('report',JSON.parse(value))}).request();
  assert.deepEqual((await done)[0].providerHolds,{juso_SAME_ADDRESS_COOLDOWN:1,geoapify_HTTP_429:2});
});
test('정규 작업은 그대로 두고 미확보 수와 재검증 허용 시각을 집계만 남긴다',async()=>{
  const events=new EventEmitter(),done=once(events,'report');
  const recovery={initialMissing:6,newlyMissing:5,addressChanged:1,carried:0,firstSuccess:2,retrySuccess:0,
    primarySuccess:1,auxiliarySuccess:1,localSuccess:0,finalMissing:4,awaitingEvidence:0,nextEligibleAt:at,
    failureReasons:{FIRST_PAGE_ONLY:3,SAME_ADDRESS_COOLDOWN:1,INTERNAL_CUSTOMER:1},customerName:'internal'};
  createCoordinateRecoveryPriority({env,measureMemory:async()=>({bytes:150*1024**2,limit:512*1024**2,measured:'cgroup'}),
    launch(){
      const p=new EventEmitter();p.stdout=new PassThrough();
      queueMicrotask(()=>{
        p.stdout.write(JSON.stringify({state:'PARTIAL',result:{registered:6,located:2,missing:4,recovery}}));
        p.emit('close',0);
      });return p;
    },log:value=>events.emit('report',JSON.parse(value))}).request();
  const [r]=await done;
  assert.deepEqual([r.state,r.coordinateState,r.metrics.missing],['PARTIAL','INCOMPLETE',4]);
  assert.deepEqual(r.recovery.failureReasons,{FIRST_PAGE_ONLY:3,SAME_ADDRESS_COOLDOWN:1});
  assert.equal(r.recovery.nextEligibleAt,new Date(at).toISOString());
  assert.ok(!JSON.stringify(r).includes('internal'));
});
test('coordinate worker is preempted for official work and guarded by measured cgroup headroom',async()=>{
  const make=used=>({bytes:used*1024*1024,limit:512*1024*1024,measured:'cgroup'});
  const events=new EventEmitter();
  const reports=[];
  let launches=0;
  const recovery=createCoordinateRecoveryPriority({env,measureMemory:async()=>make(150),
    launch(){
      launches++;
      const p=new EventEmitter();
      p.stdout=new PassThrough();
      p.kill=()=>{queueMicrotask(()=>p.emit('close',null));};
      queueMicrotask(()=>events.emit('launch'));
      return p;
    },
    log:value=>{reports.push(JSON.parse(value));events.emit('report');}});
  const launched=once(events,'launch');
  recovery.request();
  await launched;
  const preempted=once(events,'report');
  recovery.pause();
  await preempted;
  assert.equal(launches,1);
  assert.equal(reports[0].reason,'OFFICIAL_WORK');
  const blocked=once(events,'report');
  createCoordinateRecoveryPriority({env,measureMemory:async()=>make(350),
    launch:()=>assert.fail('insufficient cgroup headroom'),log:value=>events.emit('report',JSON.parse(value))}).request();
  assert.equal((await blocked)[0].state,'DEFERRED_MEMORY');
});


test('approved building supplement reopens only its checked addresses and preserves existing locations',async t=>{
  const folder=await mkdtemp(join(tmpdir(),'opsmap-official-supplement-'));
  t.after(()=>rm(folder,{recursive:true,force:true}));
  const file=join(folder,'opsmap-coordinate-recovery-official-index.json');
  const asset=JSON.stringify({schema:'opsmap-official-address-index-v1',source:OFFICIAL_BUILDING_SOURCE,
    date:'2026-09-01',datasetSha256:sha,rows:[{addressSha256:syncSha256(officialAddressKey(address)),
      buildingSha256:sha,lat:37.1,lng:127}]});
  await writeFile(file,asset,{mode:0o400});
  const catalog=await openApprovedCoordinateCatalog({officialCoordinateIndex:{file,sha256:syncSha256(asset)}});
  const busan='부산 진구 당감서로 56', gwangju='전남광주 광산구 소촌로152번길 5';
  const rows=[
    {...body('S80001','yeongnam',busan),postalCode:'47145'},
    {...body('S80002','honam',gwangju),postalCode:'62383'},
    {...body('S80003','yeongnam',busan),postalCode:'47146'},
    body('S80004','osan','경기도 오산시 경기대로 999'),
    body('S80005','yeongnam',busan),
    body('S80006','yeongnam',busan)
  ];
  const scoped=rows.slice(0,5);
  const input={ref:{version:syncDigest(rows),dispatchVersion:sha},rows};
  let snapshot={version:null,ledger:empty,checkpoint:null},reviews=0,commits=0;
  const state={read:()=>snapshot,commit({version,ledger,checkpoint}){
    assert.equal(version,snapshot.version);
    snapshot={version:String(++commits),ledger,checkpoint};
  }};
  const run=currentCatalog=>runPublishedCoordinateRecovery({state,national:{read:()=>input},
    history:{scanCoordinateHistory:async()=>({version:sha}),readDay:async()=>[],readCoordinateScope:async()=>null},
    wms:{coordinateEvidenceVersion:async()=>null},baselineVersion:sha,
    readBaselinePoints:()=>({S80005:[coordinateAddressHash(busan),true,35.18,129.04]}),
    catalog:currentCatalog,evidenceVersion:sha,now:()=>at,
    reviewMissingAddress:()=>{reviews++;assert.fail('existing failure must not trigger a provider retry');},
    readOperating:async()=>({complete:true,verifiedScopes:270,endDate:date,version:sha,
      rows:scoped.map(({customerCode})=>[customerCode,date])})});
  await run({canResolve:()=>false,resolveMany:()=>assert.fail('no catalog hit')});
  const {jobs}=snapshot.checkpoint;
  assert.equal(jobs.S80001.status,'PENDING_OFFICIAL_COVERAGE');
  assert.equal(jobs.S80002.status,'PENDING_OFFICIAL_COVERAGE');
  assert.equal(jobs.S80003.status,'PENDING_OFFICIAL_COVERAGE');
  const after=await run(catalog);
  assert.equal(after.result.todayRecovered,2);
  assert.deepEqual(Object.keys(snapshot.ledger.records).sort(),['S80001','S80002']);
  assert.deepEqual(['S80003','S80004'].map(code=>snapshot.checkpoint.jobs[code]),
    ['S80003','S80004'].map(code=>jobs[code]));
  const results=['S80001','S80002'].map(code=>snapshot.ledger.records[code].at(-1).point);
  assert.deepEqual(results.map(point=>[point.lat,point.lng,point.coordinateSource]),
    [[35.165506,129.03701,'BUILDING_VERIFIED'],[35.159339,126.792319,'BUILDING_VERIFIED']]);
  assert.deepEqual(results.map(point=>point.addressHash),[coordinateAddressHash(busan),coordinateAddressHash(gwangju)]);
  const saved=snapshot.ledger.sha256;
  assert.equal((await run(catalog)).result.todayRecovered,2);
  assert.equal(snapshot.ledger.sha256,saved);
  assert.equal(reviews,0);
});

test('an exact private catalog filters misses before the 750-entry seed and later keeps 50-item batches',async t=>{
  const secretDir=await mkdtemp(join(tmpdir(),'opsmap-private-catalog-'));
  t.after(()=>rm(secretDir,{recursive:true,force:true}));
  const file=join(secretDir,'opsmap-coordinate-recovery-official-index.json');
  const positions=Array.from({length:801},(_,i)=>({
    addressSha256:syncSha256(officialAddressKey('경기도 오산시 경기대로 '+(1000+i))),
    buildingSha256:syncSha256('government-building-'+i),lat:37.1,lng:127
  }));
  const asset=JSON.stringify({schema:'opsmap-official-address-index-v1',source:OFFICIAL_BUILDING_SOURCE,
    date:'2026-09-01',datasetSha256:sha,rows:positions});
  await writeFile(file,asset,{mode:0o400});
  const descriptor={officialCoordinateIndex:{file,sha256:syncSha256(asset)}};
  const catalog=await openApprovedCoordinateCatalog(descriptor);
  assert.equal(catalog.canResolve('경기도 오산시 경기대로 1000'),true);
  assert.equal(catalog.canResolve('경기도 오산시 경기대로 500'),false);
  await assert.rejects(openApprovedCoordinateCatalog({officialCoordinateIndex:{file,sha256:sha}}),/OFFICIAL_ADDRESS_INDEX_DIGEST/);

  const misses=Array.from({length:100},(_,i)=>body('S'+(100+i),'osan','경기도 오산시 경기대로 '+(200+i)));
  const historic=body('S200','osan','경기도 오산시 경기대로 1000');
  const rows=[...misses,historic,...Array.from({length:800},(_,i)=>body('S'+(1000+i),'osan','경기도 오산시 경기대로 '+(1001+i)))];
  let snapshot={version:null,ledger:empty,checkpoint:null};
  const history={async scanCoordinateHistory(visit){
    visit({date:'2026-11-01',centerKey:'osan',source:'freshon_orders',
      rows:rows.map(({customerCode})=>({customerCode,evidence:'order_confirmed'}))});
    return {version:sha};
  },async readDay(){return [];},async readCoordinateScope(){return {outcome:{state:'NO_ACCEPTED_EVIDENCE'}};}};
  const run=()=>runPublishedCoordinateRecovery({history,catalog,baselineVersion:sha,
    readBaselinePoints:()=>({S200:[sha,false,37.1,127]}),national:{read:()=>({ref:{version:sha},rows})},
    wms:{coordinateEvidenceVersion:()=>null},state:{read:()=>snapshot,commit({ledger,checkpoint}){
      snapshot={version:'saved',ledger,checkpoint};
    }},
    evidenceVersion:sha,now:()=>at});
  const started=performance.now();
  const seed=await run();
  assert.equal(seed.result.todayRecovered,750);
  assert.equal(seed.result.reasons.HISTORICAL_BASELINE_ADDRESS_MISMATCH,1);
  assert.equal(seed.result.reasons.PENDING_OFFICIAL_COVERAGE,100);
  assert.equal(Object.keys(snapshot.ledger.records).length,750);
  const next=await run();
  assert.equal(next.result.todayRecovered,800);
  assert.equal(snapshot.ledger.records.S200,undefined);
  assert.equal(Object.keys(snapshot.ledger.records).length,800);
  assert.equal(next.providerCalls,0);
  t.diagnostic('750-entry bootstrap + 50-entry follow-up '+(performance.now()-started).toFixed(2)+' ms, '+
    (next.peakRss/1024**2).toFixed(2)+' MiB process RSS');
});

test('139 covered addresses do not enter the coordinate lookup queue on rerun',async()=>{
  const known=Array.from({length:139},(_,index)=>body('S'+(index+1),'osan',address+' '+(index+1)));
  const missing=body('S140','osan',address+' 140');
  const rows=[...known,missing];
  const baseline=Object.fromEntries(known.map(row=>[row.customerCode,[row.addressHash,false,37.1,127]]));
  const allowed=new Set([missing.basicAddress]);
  const catalog={async resolveMany(addresses){
    for(const value of addresses) assert.ok(allowed.has(value));
    return {resolve:()=>null};
  }};
  let snapshot={version:null,ledger:empty,checkpoint:null};
  const parameters={catalog,baselineVersion:sha,readBaselinePoints:()=>baseline,
    national:{read:()=>({ref:{version:sha},rows})},wms:{coordinateEvidenceVersion:()=>null},
    state:{read:()=>snapshot,commit({ledger,checkpoint}){snapshot={version:'saved',ledger,checkpoint};}},
    history:{async scanCoordinateHistory(visit){
      visit({date:'2026-11-01',centerKey:'osan',source:'freshon_orders',
        rows:rows.map(({customerCode})=>({customerCode,evidence:'order_confirmed'}))});
      return {version:sha};
    },async readDay(){return [];},async readCoordinateScope(){return {outcome:{state:'NO_ACCEPTED_EVIDENCE'}};}},
    evidenceVersion:sha,now:()=>at};
  const first=await runPublishedCoordinateRecovery(parameters);
  allowed.clear();
  const replay=await runPublishedCoordinateRecovery(parameters);
  assert.equal(first.result.unresolved,1);
  assert.equal(replay.result.unresolved,1);
  assert.equal(first.providerCalls+replay.providerCalls,0);
});

test('coordinate preflight timeout defers, yields to official work, and resumes on the next request',async t=>{
  t.mock.timers.enable({apis:['Date','setTimeout','setInterval']});
  const reports=[], samples=[];
  let launches=0, aborted=0;
  const settle=async()=>{for(let i=0;i<15;i++)await Promise.resolve();};
  const tick=async ms=>{t.mock.timers.tick(ms);await settle();};
  const priority=createCoordinateRecoveryPriority({env,
    measureMemory:async(pid,{signal}={})=>{
      samples.push(pid);
      if(samples.length<3)return new Promise(()=>signal?.addEventListener('abort',()=>aborted++));
      return {measured:'cgroup',bytes:160*1024**2,limit:512*1024**2};
    },
    launch(){
      launches++;
      const child=new EventEmitter();
      child.stdout=new PassThrough();
      child.kill=()=>queueMicrotask(()=>child.emit('close',null,'SIGKILL'));
      return child;
    },
    log:entry=>reports.push(JSON.parse(entry))
  });
  priority.request();await settle();
  await tick(4999);
  assert.deepEqual([launches,reports.length,aborted],[0,0,0]);
  await tick(1);
  assert.deepEqual([launches,reports[0]?.reason,aborted],[0,'MEMORY_SAMPLE_TIMEOUT',1]);
  await tick(60_000);
  assert.deepEqual([launches,samples.length],[0,1]);
  priority.request();await settle();
  priority.pause();await tick(5000);
  assert.deepEqual([launches,reports.length,aborted],[0,1,2]);
  priority.request();await settle();
  assert.deepEqual([launches,samples.length],[1,3]);
  priority.pause();await settle();
  assert.equal(reports.at(-1).reason,'OFFICIAL_WORK');
});

test('coordinate worker stops if its in-flight memory check stalls, with no autonomous retries',async t=>{
  t.mock.timers.enable({apis:['Date','setTimeout','setInterval']});
  const reports=[];
  let launches=0, stops=0, samples=0, aborted=0;
  const settle=async()=>{for(let i=0;i<15;i++)await Promise.resolve();};
  const tick=async ms=>{t.mock.timers.tick(ms);await settle();};
  const priority=createCoordinateRecoveryPriority({env,deadlineMs:420_000,
    measureMemory:async(pid,{signal}={})=>{
      samples++;
      if(pid)return new Promise(()=>signal?.addEventListener('abort',()=>aborted++));
      return {measured:'cgroup',bytes:160*1024**2,limit:512*1024**2};
    },
    launch(){
      launches++;
      const child=new EventEmitter();
      child.pid=123;
      child.stdout=new PassThrough();
      child.kill=()=>{stops++;queueMicrotask(()=>child.emit('close',null,'SIGKILL'));};
      return child;
    },
    log:entry=>reports.push(JSON.parse(entry))
  });
  priority.request();await settle();
  await tick(2000);
  await tick(4999);
  assert.deepEqual([launches,stops,samples],[1,0,2]);
  await tick(1);
  assert.deepEqual([stops,aborted,reports[0]?.reason],[1,1,'MEMORY_SAMPLE_TIMEOUT']);
  await tick(60_000);
  assert.deepEqual([launches,stops,samples],[1,1,2]);
  priority.request();await settle();
  assert.equal(launches,2);
  priority.pause();await settle();
  assert.equal(reports.at(-1).reason,'OFFICIAL_WORK');
});
