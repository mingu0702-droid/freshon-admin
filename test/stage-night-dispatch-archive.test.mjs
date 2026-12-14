import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {test} from 'node:test';
import {PRIMARY_ORIGIN,PRIMARY_SERVICE,STAGE_ORIGIN,STAGE_SERVICE} from '../src/stageScope.js';
import {dispatchDayPending,collectStageNightDispatch,collectStageNightDispatchRun,collectTodayNightDispatch,createStageNightDispatchArchive,
  createNightDispatchOperatingReader,nightDispatchCenters,nightDispatchOperations} from '../src/stageNightDispatchArchive.js';
import {datesFor} from '../src/shadowCoverage/coverageFiles.js';
import {readNightDispatchOperations} from '../public/opsmap/recent-operations.mjs';
import {syncStageRecentOperations,projectRecentOperations} from '../src/stageRecentOperations.js';
import {readStageDispatchRegistryWindows} from '../src/stageDispatchRegistryWorker.js';

const date='2026-11-26',now=()=>Date.parse('2026-11-26T21:05:00Z');
const hash='a'.repeat(64),signedSha='b'.repeat(40);
const result=(centerKey,rows,dateOverride=date)=>({date:dateOverride,centerKey,
  observedAt:'2026-11-26T21:05:00.000Z',sourceSha256:hash,state:rows.length?'VERIFIED':'ZERO_VERIFIED',detail:rows.length,rows});
const row=(customerCode,vehicles)=>({customerCode,vehicles});
test('Sunday: no inferred closure, one bounded pending-only check, publish all or none',async()=>{
  const day='2026-12-13', events=[], calls={}, writes=[];
  const archive={readDay:async()=>[],saveDay:async(_,data)=>{writes.push(data);return data;}};
  const read=async(d,c)=>{
    calls[c]=(calls[c]||0)+1;
    if(c==='honam'&&calls[c]===1)return null;
    if(c==='yeongnam'&&calls[c]===1)return result(c,[row('S100',['미배정'])],d);
    return result(c,[row('S100',['303'])],d);
  };
  await collectTodayNightDispatch({date:day,archive,read,recheckMs:1,onCenter:e=>events.push(e)});
  assert.deepEqual(calls,{osan:1,yeongnam:2,honam:2});
  assert.equal(writes.length,1);
  assert.equal(events.filter(e=>e.reason==='CONFIRMED_ON_RECHECK').length,2);
  await collectTodayNightDispatch({date:day,archive,read:async()=>null,recheckMs:1});
  assert.equal(writes.length,1);
  await assert.rejects(dispatchDayPending({readDay:async()=>{throw Error('READ');}},day),/READ/);
});
test('only defer on a missing open day and complete prior 270, never substitute partial data',async()=>{
 const date='2026-12-13',now=()=>Date.parse(date+'T06:14:00+09:00');
 const scopes=d=>nightDispatchCenters.map(c=>result(c,[],d));
 const archive={readOperatingBaseline:async()=>datesFor('2026-11-25',90).flatMap(scopes),
 readDay:async d=>d===date?[]:scopes(d)};
 assert.equal(await dispatchDayPending(archive,date,now),true);
 assert.equal(await dispatchDayPending({...archive,readDay:async d=>d===date?scopes(d).slice(0,1):scopes(d)},date,now),false);
 assert.equal(await dispatchDayPending({...archive,readDay:async d=>d>='2026-12-12'?[]:scopes(d)},date,now),false);
});
const centerResult=result('osan',[row('S100',['101','102']),row('S200',['미배정'])]);

test('today requires confirmed delivery assignments from all centers before publishing and retries without duplicate writes',async()=>{
  const today='2026-12-09';
  let saved=[], writes=0, ready=false, reads=0;
  const archive={readDay:async()=>saved,saveDay:async(_date,scopes)=>{writes++;return saved=scopes;}};
  const read=async(day,center,options)=>{
    assert.equal(day,today);
    assert.equal(options,undefined);
    reads++;
    return result(center,ready||center!=='honam'?[row('S300',['301'])]:[],day);
  };
  await collectTodayNightDispatch({date:today,archive,read});
  assert.equal(writes,0);
  ready=true;
  await collectTodayNightDispatch({date:today,archive,read});
  assert.equal(writes,1);
  assert.equal(saved.length,3);
  await collectTodayNightDispatch({date:today,archive,read});
  assert.equal(writes,1);
  assert.equal(reads,6);
});

function primaryEnv(){
  const preservation=JSON.stringify({schema:1,destination:PRIMARY_ORIGIN,operationsArchive:signedSha,wmsArchive:signedSha,
    legacySnapshotArchive:signedSha,legacyAuthArchive:signedSha,legacyPinsArchive:signedSha,stagePinsArchive:signedSha,
    legacyRegistryVerified:true,legacyRegistryUnconfirmed:0,legacyFixedUnconfirmed:0,stagePinsUnconfirmed:0,
    legacyRegistryChecked:17186,legacyFixedChecked:17500});
  return {RENDER_SERVICE_ID:PRIMARY_SERVICE,RENDER_EXTERNAL_URL:PRIMARY_ORIGIN,
    OPSMAP_PRIMARY_CUTOVER_APPROVED:'1',OPSMAP_PRIMARY_ARCHIVE_READ_APPROVED:'1',OPSMAP_PRIMARY_ARCHIVE_READ_TOKEN:'read-archive',
    OPSMAP_PRIMARY_SYNC_OWNER:'1',OPSMAP_PRIMARY_ARCHIVE_WRITE_APPROVED:'1',OPSMAP_PRIMARY_ARCHIVE_WRITE_TOKEN:'write-archive',
    OPSMAP_PRIMARY_PRESERVATION_JSON:preservation,OPSMAP_PRIMARY_PRESERVATION_SHA256:createHash('sha256').update(preservation).digest('hex'),
    OPSMAP_STAGE_RECENT_OPERATIONS_SYNC_APPROVED:'1',OPSMAP_SHADOW_POSTAL_ASSET_KEY_B64:Buffer.alloc(32,1).toString('base64')};
}

test('daily private archive encrypts assignments, keeps previous center scopes and independently re-reads',async()=>{
  const files=new Map();
  let writes=0;
  const archive=createStageNightDispatchArchive({env:primaryEnv(),now,write:true,fetchImpl:async(input,opts)=>{
    const url=new URL(input);
    if(url.pathname==='/repos/mingu0702-droid/freshon-cache')return Response.json({private:true});
    assert.match(url.pathname,/\/recent-operations-v1\/night-dispatch-2026-11-(?:26|27)\.json$/);
    const day=url.pathname.slice(-15,-5);
    const {saved,blobSha}=files.get(day)??{};
    if(opts.method==='PUT'){
      assert.equal(opts.headers.Authorization,'Bearer write-archive');
      const put=JSON.parse(opts.body);
      assert.equal(put.branch,'stage/opsmap-snapshots');
      assert.equal(put.sha,blobSha);
      const envelope=Buffer.from(put.content,'base64').toString('utf8');
      assert.doesNotMatch(envelope,/S100|S200|osan|미배정/);
      files.set(day,{saved:JSON.parse(envelope),blobSha:createHash('sha1').update(envelope).digest('hex')});
      writes++;
      return Response.json({ok:true});
    }
    assert.equal(opts.headers.Authorization,'Bearer read-archive');
    if(!saved)return new Response(null,{status:404});
    if(opts.headers.Accept==='application/vnd.github.raw+json')return Response.json(saved);
    return Response.json({sha:blobSha,content:Buffer.from(JSON.stringify(saved)).toString('base64')});
  }});
  assert.deepEqual(await archive.readDay(date),[]);
  const first=await archive.saveDay(date,[centerResult]);
  assert.deepEqual(first[0].rows,[['S100',['101','102']],['S200',['미배정']]]);
  const combined=await archive.saveDay(date,[result('osan',[row('S600',['112'])]),result('yeongnam',[])]);
  assert.equal(writes,2);
  assert.deepEqual(combined[0].rows,first[0].rows);
  assert.equal(combined.find(scope=>scope.centerKey==='yeongnam').state,'ZERO_VERIFIED');
  assert.deepEqual(await archive.readDay(date),combined);
  assert.deepEqual(await archive.saveDay(date,[centerResult]),combined);
  assert.equal(writes,2);
  await assert.rejects(()=>archive.saveDay('2026-11-25',[centerResult]),/ARCHIVE_SCOPE/);
  const today='2026-11-27';
  assert.deepEqual(await archive.readDay(today),[]);
  await assert.rejects(()=>archive.readDay('2026-11-28'),/ARCHIVE_SCOPE/);
  await assert.rejects(()=>archive.saveDay(today,[result('osan',[row('S100',['101'])],today)]),/ARCHIVE_SCOPE/);
  const confirmed=nightDispatchCenters.map(center=>result(center,[row('S100',['101'])],today));
  assert.equal((await archive.saveDay(today,confirmed)).length,3);
  assert.equal((await archive.readDay(today)).length,3);
  const {saved}=files.get(date);
  saved.packed=saved.packed.slice(3);
  await assert.rejects(()=>archive.readDay(date),/ARCHIVE_INVALID/);
  assert.equal(createStageNightDispatchArchive({env:{...primaryEnv(),OPSMAP_PRIMARY_SYNC_OWNER:'0'},write:true,now}),null);
});

test('Sunday encrypted writer rejects arbitrary zero records and keeps corroborated scopes across restart',async()=>{
  const day='2026-12-13',prev='2026-12-12',files=new Map();
  const open=()=>createStageNightDispatchArchive({env:primaryEnv(),now:()=>Date.parse(day+'T06:15:00+09:00'),write:true,
    fetchImpl:async(input,o)=>{
      const path=new URL(input).pathname;
      if(!path.endsWith('.json'))return Response.json({private:true});
      if(o.method==='PUT'){
        const data=JSON.parse(o.body);files.set(path,data.content);return Response.json({ok:true});
      }
      if(!files.has(path))return new Response(null,{status:404});
      if(o.headers.Accept==='application/vnd.github.raw+json')return new Response(Buffer.from(files.get(path),'base64'));
      return Response.json({sha:signedSha,content:files.get(path)});
    }});
  const archive=open();
  await archive.saveDay(prev,nightDispatchCenters.map(c=>result(c,[row('S123',['101'])],prev)));
  await assert.rejects(archive.saveDay(day,nightDispatchCenters.map(c=>result(c,[],day))),/ARCHIVE_SCOPE/);
  await collectTodayNightDispatch({date:day,archive,read:async(d,c,{neighbor})=>{
    assert.equal((await neighbor()).centerKey,c);return result(c,[],d);
  }});
  assert.deepEqual((await open().readDay(day)).map(s=>s.state),Array(3).fill('ZERO_VERIFIED'));
});
test('the private retry checkpoint is conditionally written and independently validated',async()=>{
  let stored=null,sha;
  const archive=createStageNightDispatchArchive({env:primaryEnv(),now,write:true,fetchImpl:async(input,opts)=>{
    const url=new URL(input);
    if(url.pathname==='/repos/mingu0702-droid/freshon-cache')return Response.json({private:true});
    assert.match(url.pathname,/\/recent-operations-v1\/night-dispatch-checkpoint\.json$/);
    if(opts.method==='PUT'){
      assert.equal(opts.headers.Authorization,'Bearer write-archive');
      const put=JSON.parse(opts.body);
      assert.equal(put.sha,sha);
      const bytes=Buffer.from(put.content,'base64');
      stored=JSON.parse(bytes);
      sha=createHash('sha1').update(bytes).digest('hex');
      return Response.json({});
    }
    assert.equal(opts.headers.Authorization,'Bearer read-archive');
    if(!stored)return new Response(null,{status:404});
    if(opts.headers.Accept==='application/vnd.github.raw+json')return Response.json(stored);
    return Response.json({sha,content:Buffer.from(JSON.stringify(stored)).toString('base64')});
  }});
  const pending=[{date,centerKey:'yeongnam',attemptedOn:date}];
  assert.deepEqual(await archive.readCheckpoint(),{sha:null,checkpoint:null});
  await archive.saveCheckpoint(date,pending,null);
  assert.deepEqual(await archive.readCheckpoint(),{sha,checkpoint:{version:1,through:date,pending}});
  await archive.saveCheckpoint(date,[],sha);
  await assert.rejects(()=>archive.saveCheckpoint(date,[{...pending[0],date:'2026-11-25'}],sha),/CHECKPOINT_INVALID/);
  stored.through='2026-11-27';
  await assert.rejects(()=>archive.readCheckpoint(),/ARCHIVE_SCOPE/);
});

test('Stage can read the sealed archive with its existing reader and cannot publish',async()=>{
  const env={...primaryEnv(),RENDER_SERVICE_ID:STAGE_SERVICE,RENDER_EXTERNAL_URL:STAGE_ORIGIN,
    OPSMAP_SHADOW_GITHUB_READ_TOKEN:'stage-reader'};
  const fetchImpl=async(input,options)=>{
    assert.equal(options.headers.Authorization,'Bearer stage-reader');
    assert.equal(options.method??'GET','GET');
    const url=new URL(input);
    return url.pathname.endsWith('/freshon-cache') ? Response.json({private:true}) : new Response(null,{status:404});
  };
  assert.equal(createStageNightDispatchArchive({env,now,fetchImpl}),null);
  assert.equal(createStageNightDispatchArchive({env,now,fetchImpl,stageReadOnly:true,write:true}),null);
  const archive=createStageNightDispatchArchive({env,now,fetchImpl,stageReadOnly:true});
  assert.equal(archive.saveDay,undefined);
  assert.equal(archive.saveCheckpoint,undefined);
  assert.deepEqual(await archive.readDay(date),[]);
});

test('covered 90-day dates are skipped and an interrupted date only recollects missing centers',async()=>{
  const existing={...centerResult,rows:centerResult.rows.map(({customerCode,vehicles})=>[customerCode,vehicles])};
  const requested=[],historyReads=[];
  const archive={
    readDay:async day=>{historyReads.push(day);return day===date?[existing]:[];},
    saveDay:async (day,scopes)=>{assert.equal(day,date);return [existing,...scopes];}
  };
  const read=async (day,center)=>{requested.push([day,center]);return center==='honam'?null:result(center,[row('S300',['301'])]);};
  assert.deepEqual(await collectStageNightDispatch({date:'2026-11-25',archive,read}),[]);
  assert.deepEqual(historyReads,[]);
  const reports=[];
  const next=await collectStageNightDispatch({date,archive,read,onCenter:r=>reports.push(r)});
  assert.deepEqual(requested,[[date,'yeongnam'],[date,'honam']]);
  assert.deepEqual(historyReads,[date]);
  assert.deepEqual(nightDispatchOperations(next).map(scope=>scope.rows.map(r=>r.customerCode)),[['S100'],['S300']]);
  assert.deepEqual(reports.map(x=>x.state),['SOURCE_UNCONFIRMED','ALREADY_ARCHIVED','VERIFIED']);
});

test('today’s signed run publishes the previous day before any separate delivery provider, and rolls the 90 days',async()=>{
 const old={startDate:'2026-08-28',endDate:'2026-11-25',days:[
   {date:'2026-08-28',centerKey:'osan',source:'wms_dispatch',coverage:'partial',rows:[{customerCode:'S001',evidence:'dispatch_confirmed'}]},
   {date:'2026-11-25',centerKey:'osan',source:'delivery_admin',coverage:'partial',rows:[{customerCode:'S010',evidence:'delivery_completed'}]}
 ]};
 let ledger=old,writes=0;
 const store={read:async()=>({ledger,sha:signedSha}),readDay:async()=>null,
   write:async (next,sha)=>{assert.equal(sha,signedSha);ledger=next;writes++;}};
 const ops=nightDispatchOperations([{...centerResult,rows:[['S100',['101','102']]]},result('yeongnam',[])]);
 await assert.rejects(()=>syncStageRecentOperations({store,now,receipt:{date:'2026-11-27',runId:hash},
   readNightDispatch:async day=>{assert.equal(day,date);return {scopes:ops};},
   readLatestDay:async ()=>{assert.equal(writes,1);throw Error('DELIVERY_UNAVAILABLE');}}),/DELIVERY_UNAVAILABLE/);
 assert.equal(ledger.startDate,'2026-08-29');
 assert.equal(ledger.endDate,date);
 assert.ok(ledger.days.some(d=>d.source==='delivery_admin'));
 assert.ok(ledger.days.some(d=>d.centerKey==='yeongnam'&&d.coverage==='complete'&&d.rows.length===0));
 assert.equal(projectRecentOperations(ledger,{days:90,summaryOnly:true}).centers.osan.calendar.at(-1).sources.wms_dispatch.customerCount,1);
 assert.deepEqual(await syncStageRecentOperations({store,now,receipt:{date:'2026-11-27',runId:hash},
   readNightDispatch:async()=>({scopes:ops})}),
   {state:'VERIFIED_NOOP',endDate:date});
 assert.equal(writes,1);
});

test('the next morning repairs only the missing center, including after an interruption before checkpointing',async()=>{
  for(const interrupted of [false,true]){
    const nextDate='2026-11-27';
    const dayScans=new Map(),requests=[];
    let checkpoint=null;
    const archive={
      readCheckpoint:async()=>({checkpoint,sha:checkpoint?signedSha:null}),
      saveCheckpoint:async(through,pending,sha)=>{
        assert.equal(sha,checkpoint?signedSha:null);
        checkpoint=structuredClone({through,pending});
      },
      readDay:async day=>dayScans.get(day)??[],
      saveDay:async(day,addition)=>{
        const saved=[...dayScans.get(day)??[],...addition];
        dayScans.set(day,saved);
        return saved;
      }
    };
    const read=async (day,center)=>{
      requests.push([day,center]);
      if(requests.length<=3&&center==='yeongnam')throw Error('FRESHON_NIGHT_DISPATCH_TRANSPORT');
      return result(center,[row('S300',['301'])],day);
    };
    const baseline=await collectStageNightDispatchRun({date:'2026-11-25',archive,read});
    assert.equal(baseline.scopes.length,0);
    assert.equal(requests.length,0);
    const first=await collectStageNightDispatchRun({date,archive,read});
    assert.deepEqual(first.scopes.map(scope=>scope.centerKey),['osan','honam']);
    if(!interrupted)await first.saveProgress();
    const second=await collectStageNightDispatchRun({date:nextDate,archive,read});
    assert.deepEqual(requests.slice(3),[
      [nextDate,'osan'],[nextDate,'yeongnam'],[nextDate,'honam'],[date,'yeongnam']
    ]);
    assert.ok(second.scopes.some(scope=>scope.date===date&&scope.centerKey==='yeongnam'));
    // The same receipt can resume without replaying archived centers at the source.
    await second.saveProgress();
    assert.deepEqual(checkpoint,{through:nextDate,pending:[]});
    await collectStageNightDispatchRun({date:nextDate,archive,read});
    assert.equal(requests.length,7);
  }
});

test('recovery defers when the shared request budget is spent and corroboration never touches the sealed baseline',async()=>{
  const recorded=[],attempted=[];
  const nextDate='2026-11-27';
  const checkpoint={through:date,pending:[{date,centerKey:'osan',attemptedOn:date}]};
  let saved;
  const archived={date:nextDate,centerKey:'honam',state:'VERIFIED',observedAt:'2026-11-27T21:05:00.000Z',
    sourceSha256:hash,detail:1,rows:[['S300',['310']]]};
  const archive={readCheckpoint:async()=>({checkpoint,sha:signedSha}),
    readDay:async day=>{recorded.push(day);return day===nextDate?[archived]:[];},
    saveDay:async()=>{throw Error('Unexpected save');},
    saveCheckpoint:async(_through,pending)=>{saved=pending;}};
  const read=async(day,center,{neighbor})=>{
    attempted.push([day,center]);
    assert.equal(await neighbor(),null);
    return null;
  };
  read.hasCapacity=()=>attempted.length<2;
  const run=await collectStageNightDispatchRun({date:nextDate,archive,read});
  await run.saveProgress();
  assert.deepEqual(attempted,[[nextDate,'osan'],[nextDate,'yeongnam']]);
  assert.ok(recorded.every(day=>day>'2026-11-25'));
  assert.ok(saved.some(scope=>scope.date===date&&scope.centerKey==='osan'));
});

test('an older scope merges with previously confirmed evidence before acknowledging progress',async()=>{
  const nextDate='2026-11-27',calls=[];
  let ledger={startDate:'2026-08-29',endDate:date,days:[{
    date,centerKey:'yeongnam',source:'wms_dispatch',coverage:'complete',
    rows:[{customerCode:'S010',evidence:'dispatch_confirmed'}]
  }]};
  const store={read:async()=>{calls.push('read');return {ledger,sha:signedSha};},readDay:async()=>null,
    write:async next=>{calls.push('write');ledger=next;}};
  const options={now:()=>now()+86_400_000,receipt:{date:'2026-11-28',runId:hash},
    readNightDispatch:async()=>({scopes:nightDispatchOperations([result('yeongnam',[['S300',['312']]])]),
      saveProgress:async()=>calls.push('ack')})};
  assert.deepEqual(await syncStageRecentOperations({...options,store:{...store,
    write:async()=>{throw Object.assign(Error(),{code:'FIXED_STORE_CONFLICT'});}}}),{state:'BUSY',endDate:date});
  assert.deepEqual(calls.splice(0),['read']);
  const run=await syncStageRecentOperations({...options,store});
  assert.deepEqual(calls,['read','write','read','ack']);
  assert.equal(ledger.endDate,nextDate);
  assert.deepEqual(ledger.days[0].rows.map(row=>row.customerCode),['S010','S300']);
  assert.equal(run.state,'PUBLISHED');
});



test('the 90-day map uses the archived official scopes and retains the full window until all centers arrive',async()=>{
  let clock=Date.parse('2026-11-25T20:59:00Z'), ready=false, baselineReads=0;
  const prior='2026-11-25',next='2026-11-26';
  const theDays=datesFor(prior,90);
  const scope=(date,centerKey,rows=[])=>({...result(centerKey,rows,date),rows});
  const baseline=theDays.flatMap(date=>nightDispatchCenters.map(center=>{
    if(date===theDays[0]&&center==='osan')return scope(date,center,[['S1',['101']]]);
    if(date===prior&&center==='osan')return scope(date,center,[['S2',['102']],['S4',['미배정']]]);
    if(date===prior&&center==='honam')return scope(date,center,[['S2',['103']]]);
    return scope(date,center);
  }));
  const readCalls=[];
  const archive={
    readOperatingBaseline:async()=>{baselineReads++;return baseline;},
    readDay:async date=>{
      readCalls.push(date);
      if(date!==next)throw Error('unexpected date');
      return [scope(next,'osan',[['S3',['101']]]),scope(next,'honam'),...(ready?[scope(next,'yeongnam')]:[])];
    }
  };
  const read=createNightDispatchOperatingReader({archive,now:()=>clock});
  const [first,parallel]=await Promise.all([read(),read()]);
  assert.equal(first.version,parallel.version);
  assert.deepEqual([first.startDate,first.endDate,first.expectedEndDate,first.verifiedScopes],['2026-08-28',prior,prior,270]);
  assert.deepEqual(first.rows,[['S1',theDays[0]],['S2',prior]]);
  assert.deepEqual(await read.latestCustomerScope({customerCode:'S1',startDate:theDays[0],endDate:prior}),
    {date:theDays[0],center:'osan'});
  assert.equal(await read.latestCustomerScope({customerCode:'S2',startDate:theDays[0],endDate:prior}),null);
  assert.deepEqual(first.centers,{osan:2,yeongnam:0,honam:1});
  assert.equal(readNightDispatchOperations(first).staleWindow,false);
  assert.equal(baselineReads,1);
  assert.deepEqual(readCalls,[]);
  const sealed=await read.confirmedWindow();
  assert.equal(sealed.endDate,prior);
  assert.equal(sealed.batches.length,270);
  assert.deepEqual(sealed.batches.find(row=>row.date===prior&&row.centerKey==='osan').codes,['S2']);
  assert.deepEqual(sealed.batches.find(row=>row.date===prior&&row.centerKey==='yeongnam').codes,[]);
  assert.deepEqual(readCalls,[]);
  clock=Date.parse('2026-11-25T22:01:00Z');
  assert.deepEqual(await read(first.version),{ok:true,notModified:true,version:first.version,expectedEndDate:next});
  assert.equal((await read()).endDate,prior);
  ready=true;
  clock+=61_000;
  const updated=await read(first.version);
  assert.equal(updated.endDate,next);
  assert.equal(updated.startDate,'2026-08-29');
  assert.deepEqual(updated.rows,[['S2',prior],['S3',next]]);
  assert.equal(updated.complete,true);
  assert.equal(readNightDispatchOperations(updated).latest.get('S3'),next);
  assert.deepEqual(readCalls,[next,next]);
  clock+=61_000;
  assert.equal((await read(updated.version)).notModified,true);
  assert.deepEqual(readCalls,[next,next]);
});

test('registry windows share archive reads and require the exact proven prior day',async()=>{
  const today='2026-12-09', previous='2026-11-28';
  const currentStart=datesFor(today,90)[0];
  const previousStart=datesFor(previous,90)[0];
  const reads=[];
  let includeOlderScope=true;
  const scopes=day=>nightDispatchCenters.map(center=>result(center,
    center==='osan'&&day===today?[['S50601',['126']]]:
      center==='osan'&&day===previousStart?[['S50603',['118']]]:[],day));
  const archive={
    readOperatingBaseline:async()=>datesFor('2026-11-25',90).filter(day=>includeOlderScope||day!==previousStart).flatMap(scopes),
    async readDay(day){reads.push(day);return scopes(day);}
  };
  const args={archive,date:today,lowerBound:'2026-11-27T23:30:00Z',now:()=>Date.parse(today+'T07:15:00+09:00')};
  const {dispatch,previousDispatch}=await readStageDispatchRegistryWindows(args);
  assert.equal(dispatch.startDate,currentStart);
  assert.equal(previousDispatch.startDate,previousStart);
  assert.equal(previousDispatch.endDate,previous);
  assert.deepEqual(dispatch.rows,[['S50601',today]]);
  assert.deepEqual(previousDispatch.rows,[['S50603',previousStart]]);
  assert.equal(reads.length,new Set(reads).size);
  includeOlderScope=false;
  await assert.rejects(readStageDispatchRegistryWindows(args),/NATIONAL_REGISTRY_PREVIOUS_DISPATCH_SCOPE_UNAVAILABLE/);
  const sameDay=await readStageDispatchRegistryWindows({...args,lowerBound:today+'T06:15:00+09:00'});
  assert.equal(sameDay.previousDispatch.endDate,'2026-12-08');
});

test('the cold archive reads recent days while the sealed baseline is pending within the read budget',async()=>{
  const baseline=datesFor('2026-11-25',90).flatMap(date=>nightDispatchCenters.map(center=>result(center,[],date)));
  const now=()=>Date.parse('2026-12-02T00:00:00Z');
  let finishBaseline,finishDays,active=0,peak=0;
  const readyBaseline=new Promise(resolve=>{finishBaseline=resolve;});
  const readyDays=new Promise(resolve=>{finishDays=resolve;});
  const protectedRead=async fn=>{
    peak=Math.max(peak,++active);
    try{return await fn();}finally{active--;}
  };
  const readDates=[];
  const archive={
    readOperatingBaseline:()=>protectedRead(async()=>{await readyBaseline;return baseline;}),
    readDay:date=>protectedRead(async()=>{
      readDates.push(date);
      await readyDays;
      return nightDispatchCenters.map(center=>result(center,[],date));
    })
  };
  const read=createNightDispatchOperatingReader({archive,now});
  const report=read();
  assert.deepEqual(readDates,['2026-11-26','2026-11-27']);
  assert.equal(active,3);
  finishDays();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(active,1);
  assert.equal(readDates.length,7);
  finishBaseline();
  const ready=await report;
  assert.equal(ready.complete,true);
  assert.equal(ready.verifiedScopes,270);
  assert.equal(ready.endDate,'2026-12-02');
  assert.equal(peak,3);
});

test('cold fallback retains a verified 90-day window and missing archive is never treated as no dispatch',async()=>{
  const now=()=>Date.parse('2026-11-25T22:01:00Z');
  const baseline=datesFor('2026-11-25',90).flatMap(date=>nightDispatchCenters.map(center=>result(center,[],date)));
  const read=createNightDispatchOperatingReader({archive:{readOperatingBaseline:async()=>baseline,
    readDay:async()=>{throw Error('TEMPORARILY_UNAVAILABLE');}},now});
  const last=await read();
  assert.equal(last.endDate,'2026-11-25');
  assert.equal(last.complete,true);
  assert.equal(readNightDispatchOperations(last).staleWindow,true);
  const missing=createNightDispatchOperatingReader({archive:{readOperatingBaseline:async()=>{throw Error('MISSING');},
    readDay:async()=>[]},now});
  await assert.rejects(missing,/NIGHT_DISPATCH_OPERATING_UNAVAILABLE/);
});

test('rollover keeps the last window until a changed prior day has all peers',async()=>{
  let clock=Date.parse('2026-12-20T06:05:00+09:00'),phase=0;
  const calls=[];
  const all=day=>nightDispatchCenters.map(center=>result(center,[],day));
  const archive={readOperatingBaseline:async()=>datesFor('2026-11-25',90).flatMap(all),
    async readDay(day){
      calls.push(day);
      const rows=all(day);
      if(day==='2026-12-20'&&phase){
        rows[0]={...result('osan',[['S123',['101']]],day),sourceSha256:'b'.repeat(64)};
        if(phase===1)rows.pop();
      }
      return rows;
    }};
  const read=createNightDispatchOperatingReader({archive,now:()=>clock});
  const prior=await read();
  calls.length=0;
  clock+=86400000;phase=1;
  assert.equal((await read()).version,prior.version);
  phase=2;clock+=61000;
  const next=await read();
  assert.equal(next.endDate,'2026-12-21');
  assert.equal(next.verifiedScopes,270);
  assert.deepEqual(next.rows,[['S123','2026-12-20']]);
  assert.deepEqual([...new Set(calls)].sort(),['2026-12-20','2026-12-21']);
});
