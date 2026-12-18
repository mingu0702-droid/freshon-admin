import assert from 'node:assert/strict';
import {createHash,createHmac} from 'node:crypto';
import {EventEmitter,once} from 'node:events';
import {PassThrough,Readable} from 'node:stream';
import test from 'node:test';
import express from 'express';
import XLSX from 'xlsx';
import {FIXED_MASTER_EXCEL_SOURCE,createStageDailyFixedMasterReader,createStageFixedMasterSource,stageFixedMasterScope,stageFixedMasterStorage,syncStageFixedMaster}
  from '../src/stageFixedMasterSync.js';
import {fixedEnvelope} from '../src/fixedVehicleStore.js';
import {createStaffPasswordHash} from '../src/opsmap-abc/mapStaffAuth.js';
import {projectFixedVehicles} from '../src/fixedVehicleProjection.js';
import {createFixedVehicleCache} from '../src/opsmap-abc/fixedVehicleCache.js';
import {claimQueuedOpsmapSchedule,mountOpsmapScheduledRun,opsmapScheduleConfig,OPSMAP_SCHEDULED_ROUTE}
  from '../src/opsmapScheduledRun.js';
import {STAGE_ORIGIN,STAGE_SERVICE} from '../src/stageScope.js';
import {createStageVerificationApp} from '../src/stageVerificationEntry.js';
import {createStageFixedMasterCustomerReader,createStageFixedMasterExcelSource,projectFixedMasterExcel,readFixedMasterExcel} from '../src/stageFixedMasterExcel.js';

const sha=(text,length=64)=>createHash(length===64?'sha256':'sha1').update(text).digest('hex');
const codes=['S10001','S10002','S10003'], centers=['011','012','013'], head='fixed-master-daily-v1/head.json';
const origin='APPS_SCRIPT_TIME_TRIGGER', triggerId='2468', executor=sha('fixture-executor'), hmac='fixture-hmac'.repeat(4);
const env={RENDER_SERVICE_ID:STAGE_SERVICE,RENDER_EXTERNAL_URL:STAGE_ORIGIN,OPSMAP_STAGE_FIXED_MASTER_SYNC_APPROVED:'1',
  OPSMAP_STAGE_SYNC_SCHEDULER_APPROVED:'1',OPSMAP_STAGE_SYNC_PUBLISH_APPROVED:'1',OPSMAP_STAGE_SYNC_REMOTE_APPROVED:'1',
  OPSMAP_STAGE_SYNC_TRIGGER_ID:triggerId,OPSMAP_STAGE_SYNC_EXECUTOR_SHA256:executor,OPSMAP_STAGE_SYNC_SCHEDULER_SECRET:hmac,
  OPSMAP_STAGE_SYNC_READ_TOKEN:'fixture-reader',OPSMAP_STAGE_SYNC_WRITE_TOKEN:'fixture-writer'};
const start=Date.parse('2026-11-08T07:00:00Z'), hour=3600000;

test('targeted fixed dispatch uses the source form contract and renews an expired session once',async()=>{
  let calls=0,logins=0;
  const readCustomer=createStageFixedMasterCustomerReader({
    env:{...env,FRESHON_COOKIE:'expired-session',FRESHON_ID:'test',FRESHON_PASSWORD:'test'},
    login:async()=>{logins++;return {cookie:'renewed-session'};},
    fetchImpl:async(_url,{headers,body,redirect})=>{
      assert.equal(redirect,'manual');
      assert.match(headers['Content-Type'],/charset=UTF-8/);
      assert.match(body.get('excelFileNm'),/[0-9]{8}$/);
      assert.equal(body.get('estCd'),codes[0]);
      if(++calls===1)return new Response(null,{status:401});
      assert.equal(headers.Cookie,'renewed-session');
      if(calls===2)return Response.json({status:200,data:[]});
      return new Response(null,{status:403});
    }
  });
  assert.equal(await readCustomer(centers[0],codes[0]),null);
  await assert.rejects(readCustomer(centers[0],codes[0]),error=>
    error.code==='FIXED_MASTER_FORBIDDEN'&&error.fixedDiagnostic.status===403);
  assert.equal(logins,1);
});
function receipt(t) {
  const date=new Date(t+9*hour).toISOString().slice(0,10), issuedAt=new Date(t).toISOString(), slot=Math.floor(t/hour);
  const runId=sha(JSON.stringify([1,origin,triggerId,executor,slot]));
  return {version:1,origin,triggerId,principal:executor,date,issuedAt,slot,runId,
    signature:createHmac('sha256',hmac).update(JSON.stringify([1,origin,triggerId,executor,issuedAt,slot,date,runId])).digest('hex')};
}
const ledger={sha256:sha('ledger'),records:{[codes[0]]:[{point:{}}]}};
const active={expiresAt:Infinity,ledger,generation:sha('verified registry'),
  registry:new Map(codes.map(code=>[code,{hasPoint:true}])),counts:{registered:codes.length}};
const scope=stageFixedMasterScope(active);
const raw=(route='101')=>codes.map((code,i)=>({estCd:code,logCd:centers[i],mainCarSeqNm:i===0?route:'102',
  carSeqMonNm:'용09',carSeqTueNm:'오산신규',carSeqSatNm:'122',carSeqSunNm:'122'}));
function source(route) {
  const data=projectFixedVehicles(raw(route));
  return {data,meta:{readHttp:200,sourceRows:3,uniqueCustomers:data.length,centers:
    centers.map(center=>({center,declaredRows:1,sourceRows:1,pages:1,duplicateCustomerRows:0}))}};
}
function memory() {
  const files=new Map(), reads=new Map();
  return {files,reads,
    async read(name) {
      reads.set(name,(reads.get(name)||0)+1);
      const saved=files.get(name);
      return saved?structuredClone(saved):{value:null,sha:null};
    },
    async write(name,value,previous) {
      if ((files.get(name)?.sha||null)!==previous) throw Object.assign(Error(),{code:'FIXED_STORE_CONFLICT'});
      files.set(name,{value:structuredClone(value),sha:sha(JSON.stringify(value),40)});
    }};
}
const base=() => fixedEnvelope(source('099').data,new Date(start-hour).toISOString());
const reader=baseValue=>({load:async()=>baseValue??null});

test('fixed master rereads the head on publish conflict and preserves the prior projection',async()=>{
  const store=memory();
  let tick=start,attempts=0,sourceReads=0;
  const publish=route=>syncStageFixedMaster({store,receipt:receipt(tick),now:()=>tick,scope,
    readMaster:async()=>{sourceReads++;return source(route);},loadBaseline:reader(base()).load});
  const before=await publish('122');
  tick+=24*hour;
  const write=store.write;
  store.write=async(name,value,expected)=>{
    if(name===head&&value.attempt.state==='VERIFIED'&&++attempts===1){
      const latest=await store.read(head);
      await write(head,{...latest.value,checkpointAnnotation:true},latest.sha);
    }
    return write(name,value,expected);
  };
  const result=await publish('205');
  assert.equal(attempts,2);
  assert.equal(sourceReads,2);
  const saved=(await store.read(head)).value;
  assert.equal(saved.checkpointAnnotation,true);
  assert.equal(saved.current.version,result.version);
  assert.equal(saved.previous.version,before.version);
  assert.equal((await createStageDailyFixedMasterReader({store}).readObservation(receipt(tick).date,codes)).meta.version,result.version);
});

test('fixed projection verifies a conflicting create before publishing and never rereads the source',async()=>{
  for(const scenario of ['branch-conflict','already-created','persistent-conflict']){
    const store=memory();
    let tick=start,sourceReads=0,creates=0;
    const publish=route=>syncStageFixedMaster({store,receipt:receipt(tick),now:()=>tick,scope,
      readMaster:async()=>{sourceReads++;return source(route);},loadBaseline:reader(base()).load});
    const before=await publish('122');
    tick+=24*hour;
    const write=store.write, read=store.read;
    const commit='a'.repeat(40);
    let commitReads=0;
    store.read=async(name,options)=>{
      if(options?.ref){
        assert.equal(options.ref,commit);
        assert.match(name,/projection-[a-f0-9]{64}\.json$/);
        commitReads++;
      }
      return read(name);
    };
    store.write=async(name,value,expected,options)=>{
      if(!name.includes('/projection-')) return write(name,value,expected);
      assert.equal(options.confirmCommit,true);
      creates++;
      if(scenario==='branch-conflict'&&creates>1){
        await write(name,value,expected);
        return commit;
      }
      if(scenario==='already-created'&&creates===1) await write(name,value,expected);
      throw Object.assign(Error(),{code:'FIXED_STORE_CONFLICT'});
    };
    const observation=()=>createStageDailyFixedMasterReader({store,baseline:reader(base())}).readObservation(receipt(tick).date,codes);
    if(scenario==='persistent-conflict'){
      await assert.rejects(publish('205'),/FIXED_STORE_CONFLICT/);
      assert.equal(creates,3);
      assert.equal((await store.read(head)).value.current.version,before.version);
      assert.notEqual((await observation())?.meta.state,'SCHEDULED_OBSERVATION');
    } else {
      const result=await publish('205');
      assert.equal(creates,scenario==='branch-conflict'?2:1);
      assert.equal((await observation()).meta.version,result.version);
      assert.equal((await store.read(head)).value.previous.version,before.version);
    }
    assert.equal(sourceReads,2);
    assert.equal(commitReads,scenario==='branch-conflict'?1:0);
  }
});

test('fixed master bounds publish retries and never writes over a changed reservation',async()=>{
  for(const replaced of [false,true]){
    const store=memory();
    const publish=tick=>syncStageFixedMaster({store,receipt:receipt(tick),now:()=>tick,scope,
      readMaster:async()=>source(tick===start?'122':'205'),loadBaseline:reader(base()).load});
    const before=await publish(start);
    let attempts=0;
    const write=store.write;
    const otherRun=sha('other run');
    store.write=async(name,value,expected)=>{
      if(name===head&&value.attempt.state==='VERIFIED'){
        attempts++;
        if(replaced){
          const latest=await store.read(head);
          await write(head,{...latest.value,attempt:{...latest.value.attempt,runId:otherRun}},latest.sha);
        }
        throw Object.assign(Error('FIXED_STORE_CONFLICT'),{code:'FIXED_STORE_CONFLICT'});
      }
      return write(name,value,expected);
    };
    await assert.rejects(publish(start+24*hour),{code:replaced?'FIXED_STORE_DAILY_SUPERSEDED':'FIXED_STORE_CONFLICT'});
    const saved=(await store.read(head)).value;
    assert.equal(attempts,replaced?1:3);
    assert.equal(saved.current.version,before.version);
    assert.equal(saved.attempt.state,replaced?'RUNNING':'FAILED');
    if(replaced)assert.equal(saved.attempt.runId,otherRun);
  }
});

test('published fixed master reuses a verified object for repeated current and dated reads',async()=>{
  const store=memory(), baseline=base();
  let tick=start;
  const publish=route=>syncStageFixedMaster({store,receipt:receipt(tick),now:()=>tick,scope,
    readMaster:async()=>source(route),loadBaseline:reader(baseline).load});
  const first=await publish('122');
  const master=createStageDailyFixedMasterReader({store,baseline:reader(baseline)});
  const file=version=>'fixed-master-daily-v1/projection-'+version+'.json';
  const previousCount=store.reads.get(file(first.version))||0;
  await Promise.all([master.load(),master.readObservation(receipt(tick).date,codes)]);
  await master.readObservation(receipt(tick).date,codes);
  assert.equal(store.reads.get(file(first.version)),previousCount+1);
  tick+=24*hour;
  const next=await publish('205');
  const beforeNew=store.reads.get(file(next.version))||0;
  assert.equal((await master.readObservation(receipt(tick).date,[codes[0]])).data[0].baseVehicle,'205');
  await master.load();
  assert.equal(store.reads.get(file(next.version)),beforeNew+1);
});

test('an Excel recovery publishes workbook evidence and preserves the previous projection',async()=>{
  const store=memory(), baseline=base();
  let tick=start;
  const run=readMaster=>syncStageFixedMaster({store,receipt:receipt(tick),now:()=>tick,scope,
    readMaster,loadBaseline:reader(baseline).load});
  const previous=await run(async()=>source('122'));
  tick+=24*hour;
  const excel=()=>{
    const {data}=source('202');
    return {data,meta:{source:FIXED_MASTER_EXCEL_SOURCE,baselineVersion:previous.version,
      sourceRows:3,uniqueCustomers:3,centers:centers.map(center=>({
        center,sourceRows:1,declaredRows:1,duplicateCustomerRows:0,sha256:sha(center),
        observedAt:new Date(tick-60000).toISOString()
      }))}};
  };
  const conflict=excel();
  conflict.data[0].weekdays.Mon='';
  await assert.rejects(run(async()=>conflict),/FIXED_MASTER_DAILY_ASSIGNMENT_GAP/);
  assert.equal(store.files.get(head).value.current.version,previous.version);
  tick+=hour;
  const published=await run(async()=>excel());
  const saved=store.files.get(head).value;
  assert.equal(published.state,'PUBLISHED');
  assert.equal(saved.previous.version,previous.version);
  assert.equal(saved.lastSuccess.coverage.source,FIXED_MASTER_EXCEL_SOURCE);
  assert.equal(saved.lastSuccess.coverage.centers[0].sha256,sha('011'));
  assert.equal(saved.lastSuccess.coverage.centers[0].pages,undefined);
  assert.equal(saved.current.checkedAt,new Date(tick-60000).toISOString());
  const daily=createStageDailyFixedMasterReader({store,baseline:reader(baseline),now:()=>tick});
  assert.equal((await daily.load()).version,published.version);
  assert.equal((await run(async()=>assert.fail('same-day duplicate read'))).state,'ALREADY_VERIFIED');
});

test('Excel source clears a proven empty assignment, moves centers and retains a missing customer',async()=>{
  const store=memory(), baseline=base();
  const tick=start, stamp=new Date(tick-60000).toISOString();
  const fieldNames=['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map(day=>'carSeq'+day+'Nm');
  const weekdays=Object.fromEntries(fieldNames.map(field=>[field,'']));
  const data=projectFixedMasterExcel([
    {estCd:codes[0],logCd:'013',mainCarSeqNm:'203',...weekdays},
    {estCd:codes[1],logCd:'012',mainCarSeqNm:'',...weekdays}
  ]);
  const result=await syncStageFixedMaster({store,receipt:receipt(tick),now:()=>tick,scope,
    loadBaseline:reader(baseline).load,readMaster:async(_codes,approved)=>{
      assert.equal(approved.version,baseline.version);
      return {data,meta:{source:FIXED_MASTER_EXCEL_SOURCE,baselineVersion:approved.version,sourceRows:3,
        uniqueCustomers:3,projectedCustomers:2,centers:centers.map(center=>({
          center,sourceRows:1,declaredRows:1,duplicateCustomerRows:0,sha256:sha(center),observedAt:stamp
        }))}};
    }});
  assert.equal(result.observedMatchedCount,2);
  assert.equal(result.retainedUnconfirmedCount,1);
  const release=createStageDailyFixedMasterReader({store,baseline:reader(baseline),now:()=>tick});
  const daily=await release.load();
  assert.deepEqual(daily.rows[0].slice(1,4),['203','honam','VERIFIED_MASTER']);
  assert.deepEqual(daily.rows[1],['S10002','','yeongnam','UNASSIGNED',Array(7).fill('_'),true]);
  assert.deepEqual(daily.rows[2],baseline.rows[2]);
  const dated=await release.readObservation(receipt(tick).date,codes);
  assert.deepEqual(dated.data.map(row=>row.customerCode),codes.slice(0,2));
  const cache=createFixedVehicleCache({readOnly:true,now:()=>tick,store:release});
  assert.deepEqual((await cache.get(codes)).data.map(row=>row.baseVehicleStale),[false,false,true]);
});

test('a confirmed inactive refresh exclusion retains the fixed master and omits a new observation',async()=>{
  const store=memory(), baseline=base(), tick=start;
  const held=codes[0], skipped=new Set([held]);
  const result=await syncStageFixedMaster({store,receipt:receipt(tick),now:()=>tick,scope,skipRefresh:skipped,
    loadBaseline:reader(baseline).load,readMaster:async(refresh,approved)=>{
      assert.deepEqual([...refresh],codes.slice(1));
      return {data:source('122').data.slice(1),meta:{source:FIXED_MASTER_EXCEL_SOURCE,baselineVersion:approved.version,
        sourceRows:3,uniqueCustomers:3,projectedCustomers:2,centers:centers.map(center=>({
          center,sourceRows:1,declaredRows:1,duplicateCustomerRows:0,sha256:sha(center),
          observedAt:new Date(tick-60000).toISOString()
        }))}};
    }});
  assert.equal(result.observedMatchedCount,2);
  assert.equal(result.retainedUnconfirmedCount,1);
  const daily=createStageDailyFixedMasterReader({store,baseline:reader(baseline),now:()=>tick});
  assert.deepEqual((await daily.load()).rows,baseline.rows);
  assert.deepEqual((await daily.readObservation(receipt(tick).date,codes)).data.map(row=>row.customerCode),codes.slice(1));
});

test('Excel retries a drifting center once and never re-reads the already verified centers',async()=>{
  async function collect(mode){
    const requests=[], retries=[], selected=new Set(codes);
    let loginCount=0;
    const fieldNames=['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map(day=>'carSeq'+day+'Nm');
    const source=createStageFixedMasterExcelSource({env:{...env,FRESHON_ID:'fixture',FRESHON_PASSWORD:'fixture'},
      login:async()=>{loginCount++;return {cookie:'fixture-session'};},now:()=>start,onRetry:detail=>retries.push(detail),
      fetchImpl:async(url,request)=>{
        const center=request.body.get('logCd'),excel=request.body.get('excelExcute')==='true';
        const index=centers.indexOf(center);
        requests.push([center,excel]);
        assert.equal(url,'https://mis.freshon.co.kr/bo/wm/standard/fixedAlctnList');
        assert.equal(request.method,'POST');
        assert.equal(request.headers.Cookie,'fixture-session');
        assert.equal(request.body.get('isPaging'),excel?'false':'true');
        assert.equal(request.body.get('shipGbn'),'1');
        assert.equal(request.body.get('baecha'),'2');
        if(excel)return new Response(String(index));
        return Response.json({status:200,data:[{estCd:codes[index],logCd:center,mainCarSeqNm:'101',
          totalCnt:center==='012'&&((mode!=='normal'&&requests.length===6)||(mode==='always'&&requests.length===9))?2:1,...Object.fromEntries(fieldNames.map(field=>[field,'101']))}]});
      },parseExcel:async(stream,{declaredRows,codes:requested})=>{
        assert.equal(requested,selected);
        assert.equal(declaredRows,1);
        let raw='';
        for await(const chunk of stream)raw+=chunk;
        const code=codes[Number(raw)],row=[code,...Array(8).fill('101')];
        return {sha256:sha(code),codes:[code],selected:[row],first:row};
      }});
    const triplet=center=>[[center,false],[center,true],[center,false]];
    if(mode==='always'){
      await assert.rejects(()=>source(selected,base()),error=>error.code==='FIXED_MASTER_EXCEL_CENTER_DRIFT'&&
        error.fixedDiagnostic.center==='012'&&error.fixedDiagnostic.field==='totalCnt');
      assert.deepEqual(requests,[...triplet('011'),...triplet('012'),...triplet('012')]);
    }else{
      const value=await source(selected,base());
      assert.equal(value.meta.sourceRows,3);
      assert.equal(value.data.length,3);
      assert.equal(value.locations.get(codes[1]).row,2);
      assert.deepEqual(requests,(mode==='normal'?centers:['011','012','012','013']).flatMap(triplet));
    }
    assert.equal(retries.length,mode==='normal'?0:1);
    if(retries.length)assert.equal(retries[0].center,'012');
    assert.equal(loginCount,1);
  }
  await collect('normal');
  await collect('once');
  await collect('always');
});

test('Excel helper exposes the exact worksheet field and row without raw values',async()=>{
  const values=[['고객','', '주 호차정보',...'월화수목금토일'],
    ['S10002','',...Array(8).fill('101')],['S10001','',...Array(8).fill('102')]];
  const bytes=missing=>{
    const sheet=XLSX.utils.aoa_to_sheet(values);
    if(missing)delete sheet.D3;
    const book=XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book,sheet,'Sheet0');
    return XLSX.write(book,{type:'buffer',bookType:'xlsx',bookSST:true});
  };
  const opts={declaredRows:2,codes:new Set(['S10001','S10002'])};
  const parsed=await readFixedMasterExcel(Readable.from([bytes(false)]),opts);
  assert.deepEqual(parsed.codes,['S10002','S10001']);
  await assert.rejects(()=>readFixedMasterExcel(Readable.from([bytes(true)]),opts),error=>{
    assert.equal(error.code,'FIXED_MASTER_EXCEL_FIELD');
    assert.deepEqual(error.fixedDiagnostic,{row:3,field:'carSeqMonNm',reason:'MISSING_CELL'});
    return true;
  });
  const retained=await readFixedMasterExcel(Readable.from([bytes(true)]),{...opts,retainUnconfirmed:true});
  assert.deepEqual(retained.codes,['S10002','S10001']);
  assert.deepEqual(retained.selected.map(tuple=>tuple[0]),['S10002']);
  assert.equal(retained.unconfirmed,1);
});

test('a store validation error identifies the offending workbook row and preserves all prior tuples',async()=>{
  const store=memory(), baseline=base();
  let tick=start;
  const publish=readMaster=>syncStageFixedMaster({store,receipt:receipt(tick),now:()=>tick,scope,loadBaseline:reader(baseline).load,readMaster});
  const previous=await publish(async()=>source('120'));
  tick+=24*hour;
  const priorObject=structuredClone(store.files.get('fixed-master-daily-v1/projection-'+previous.version+'.json').value);
  let reads=0;
  await assert.rejects(()=>publish(async()=>{
    reads++;
    const result=source('120');
    result.data[0].baseVehicle='1e+21';
    return {...result,locations:new Map([[codes[0],{center:'011',row:9999}]])};
  }),error=>{
    assert.equal(error.code,'FIXED_STORE_INVALID');
    assert.equal(error.fixedDiagnostic.phase,'SOURCE_PROJECTION');
    assert.equal(error.fixedDiagnostic.center,'011');
    assert.equal(error.fixedDiagnostic.row,9999);
    assert.equal(error.fixedDiagnostic.field,'mainCarSeqNm');
    assert.equal(error.fixedDiagnostic.reason,'INVALID_FORMAT');
    return true;
  });
  assert.equal(reads,1);
  assert.equal(store.files.get(head).value.current.version,previous.version);
  assert.deepEqual(store.files.get('fixed-master-daily-v1/projection-'+previous.version+'.json').value,priorObject);
});

test('fixed storage retries only transient reads once and distinguishes corrupt stored content',async()=>{
  let reads=0, mode='metadata';
  const retries=[];
  const writer=stageFixedMasterStorage({env,write:true,retryReads:true,onReadRetry:detail=>retries.push(detail),
    async fetchImpl(url,options){
      assert.equal(options.method??'GET','GET');
      if(!url.includes('/contents/'))return Response.json({private:true});
      reads++;
      if(mode==='metadata'&&reads===1)return new Response('invalid first metadata');
      const content=mode==='bad-data'?'invalid stored content':JSON.stringify({schema:1});
      return Response.json({sha:sha('fixture',40),content:Buffer.from(content).toString('base64')});
    }});
  assert.deepEqual((await writer.read(head)).value,{schema:1});
  assert.deepEqual(retries,[{code:'FIXED_STORE_INVALID',reason:'CONTENTS_METADATA_JSON'}]);
  assert.equal(reads,2);
  mode='bad-data';
  await assert.rejects(()=>writer.read(head),error=>error.code==='FIXED_STORE_INVALID'&&
    error.fixedDiagnostic.reason==='STORED_JSON_INVALID'&&!error.fixedDiagnostic.retryable);
  assert.equal(reads,3);
});

test('independent collection can restart an 82-page center once after late count drift',async()=>{
  let firstPages=0,calls=0;
  const scans=[];
  const read=createStageFixedMasterSource({env:{...env,FRESHON_COOKIE:'fixture'},allowFullRescan:true,
    onScan:item=>scans.push(item),
    async fetchImpl(_url,{body}) {
      calls++;
      const params=new URLSearchParams(body),logCd=params.get('logCd'),page=Number(params.get('page'));
      if (logCd==='011'&&page===0) firstPages++;
      const rejected=logCd==='011'&&firstPages===1;
      const totalCnt=logCd==='011'?(rejected&&page<71?81709:81710):1;
      const offset=page*1000+(logCd==='012'?100000:logCd==='013'?200000:0);
      const data=Array.from({length:Math.min(1000,totalCnt-page*1000)},(_,i)=>({
        estCd:'S'+String(offset+i+1).padStart(6,'0'),logCd,totalCnt,mainCarSeqNm:rejected?'101':'122'
      }));
      return Response.json({data});
    }});
  const result=await read(new Set(['S000001','S100001','S200001']));
  assert.deepEqual(result.meta.centers.map(({center,declaredRows,pages})=>[center,declaredRows,pages]),
    [['011',81710,82],['012',1,1],['013',1,1]]);
  assert(result.data.every(row=>row.baseVehicle==='122'));
  assert.equal(result.data.length,3);
  assert(calls>120 && calls<=204);
  assert.deepEqual(scans.map(({center,scan,state})=>[center,scan,state]),
    [['011',1,'REJECTED'],['011',2,'VERIFIED'],['012',1,'VERIFIED'],['013',1,'VERIFIED']]);
});

test('the independent recipient publishes three verified centers after the dispatch web server stops',async()=>{
  const store=memory(),baseline=base(),app=express();
  let tick=start;
  const now=()=>tick;
  mountOpsmapScheduledRun(app,{env:{...env,OPSMAP_STAGE_SYNC_EXECUTION_OWNER:'independent'},now,
    openDispatchStore:()=>store,log:()=>{},launch:()=>assert.fail('web process must not start a worker')});
  const server=app.listen(0,'127.0.0.1');
  await once(server,'listening');
  try {
    const response=await fetch('http://127.0.0.1:'+server.address().port+OPSMAP_SCHEDULED_ROUTE,{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(receipt(tick))});
    assert.equal((await response.json()).state,'QUEUED');
  } finally {
    await new Promise(resolve=>{server.closeAllConnections();server.close(resolve);});
  }
  const {receipt:queued,input}=await claimQueuedOpsmapSchedule({store,config:opsmapScheduleConfig(env),now,
    prepare:()=>scope});
  const result=await syncStageFixedMaster({store,receipt:queued,now,scope:input,loadBaseline:reader(baseline).load,
    readMaster:async()=>{
      tick+=18*60_000;
      return source('122');
    }});
  assert.equal(result.state,'PUBLISHED');
  assert.deepEqual(result.centers.map(center=>center.center),centers);
  const current=await createStageDailyFixedMasterReader({store,baseline:reader(baseline),now}).load();
  assert.equal(current.version,result.version);
  assert.equal(current.rows.length,3);
  assert.equal(store.files.get(head).value.lastSuccess.runId,queued.runId);
});

test('an expired reservation reports interruption while the verified projection remains readable',async()=>{
  const store=memory(), baseline=base();
  let tick=start;
  const now=()=>tick;
  const run=readMaster=>syncStageFixedMaster({store,receipt:receipt(tick),now,scope,
    readMaster,loadBaseline:reader(baseline).load});
  const published=await run(async()=>source('122'));
  tick+=24*hour;
  let begin, end;
  const started=new Promise(resolve=>{begin=resolve;});
  const wait=new Promise(resolve=>{end=resolve;});
  const pending=run(async()=>{begin();await wait;throw Error('FIXED_MASTER_DAILY_TIMEOUT');});
  const settled=assert.rejects(pending,/FIXED_MASTER_DAILY_TIMEOUT/);
  try {
    await started;
    const daily=createStageDailyFixedMasterReader({store,baseline:reader(baseline),now});
    assert.equal((await daily.load()).version,published.version);
    assert.equal(daily.status().state,'RUNNING');
    tick+=50*60_000;
    const persistedBefore=store.files.get(head).sha;
    assert.equal((await daily.load()).version,published.version);
    assert.equal(daily.status().state,'INTERRUPTED');
    assert.equal(daily.status().lastError,'FIXED_MASTER_DAILY_ATTEMPT_EXPIRED');
    assert.equal(store.files.get(head).sha,persistedBefore);
  } finally {
    end();
    await settled;
  }
});

test('complete daily projection is scoped, single-flight, and a no-change day verifies without a new object',async ()=>{
  let tick=start, calls=0;
  const store=memory(), baseline=base(), now=()=>tick;
  const doRun=(readMaster)=>syncStageFixedMaster({store,receipt:receipt(tick),now,scope,
    readMaster,loadBaseline:reader(baseline).load});
  let begin, finish;
  const entered=new Promise(r=>{begin=r;}), gate=new Promise(r=>{finish=r;});
  const flight=doRun(async()=>{calls++;begin();await gate;return source('122');});
  await entered;
  assert.equal((await doRun(async()=>assert.fail('duplicate called source'))).state,'BUSY');
  finish();
  const first=await flight;
  assert.equal(stageFixedMasterScope({...active,expiresAt:start}),null);
  assert.equal(first.state,'PUBLISHED');
  assert.equal(first.matchedCount,3);
  assert.equal(first.missingCount,0);
  assert.equal((await doRun(async()=>assert.fail('same day called source'))).state,'ALREADY_VERIFIED');
  assert.equal(calls,1);
  const latest=createStageDailyFixedMasterReader({store,baseline:reader(baseline)});
  const cache=createFixedVehicleCache({readOnly:true,reloadReadOnlyAfterMs:300_000,ttl:26*hour,now,store:latest});
  const initial=await cache.get([codes[0]]);
  assert.equal(initial.data[0].baseVehicle,'122');
  assert.equal(initial.data[0].weekdays.Mon,'용09');
  assert.equal(initial.meta.stale,false);
  const object=[...store.files.keys()].find(name=>name.includes('projection'));
  const reads=store.reads.get(object);
  tick+=6*60_000;
  await cache.get([codes[0]]);
  assert.equal(store.reads.get(object),reads,'routine polling never fetches the projection again');
  tick=start+24*hour;
  const same=await doRun(async()=>source('122'));
  assert.equal(same.state,'VERIFIED_NOOP');
  assert.equal(same.version,first.version);
  assert.equal(store.files.size,2);
  const after=await cache.get([codes[0]]);
  assert.equal(after.meta.checkedAt,new Date(tick).toISOString());
  assert.equal(after.meta.sourceObservedAt,new Date(tick).toISOString());
  assert.equal(after.meta.scheduledRunId,receipt(tick).runId);
  assert.equal(after.meta.registryGeneration,scope.generation);
  assert.equal(after.meta.sourceAsOf,null);
  assert.equal(after.meta.sourceObservationDate,receipt(tick).date);
  assert.equal(after.meta.sourceRows,3);
  assert.equal(after.meta.matchedCount,3);
  const previousDay=await latest.readObservation(receipt(start).date,[codes[0]]);
  const unchangedDay=await latest.readObservation(receipt(tick).date,[codes[0]]);
  assert.equal(previousDay.meta.version,unchangedDay.meta.version);
  assert.notEqual(previousDay.meta.observedAt,unchangedDay.meta.observedAt);
  assert.equal(unchangedDay.meta.sourceAsOf,null);
  const lastVerifiedAt=after.meta.scheduledLastSuccessAt;
  const read=store.read;
  store.read=async name=>{
    if (name===head) throw Error('FIXED_STORE_READ');
    return read(name);
  };
  tick+=6*60_000;
  const retained=await cache.get([codes[0]]);
  assert.equal(retained.meta.checkedAt,lastVerifiedAt);
  assert.equal(retained.meta.scheduledLastSuccessAt,lastVerifiedAt);
  assert.equal(retained.meta.lastError,'FIXED_STORE_READ');
  assert.equal(retained.meta.stale,true);
});

test('partial pages, authorization errors and restart preserve the last published generation',async ()=>{
  const store=memory();
  let tick=start;
  const now=()=>tick, baseline=base();
  const doRun=readMaster=>syncStageFixedMaster({store,receipt:receipt(tick),now,scope,readMaster,
    loadBaseline:reader(baseline).load});
  await doRun(async()=>source('122'));
  tick+=24*hour;
  const incomplete=source('202');
  incomplete.meta.centers[1].declaredRows=2;
  await assert.rejects(doRun(async()=>incomplete),/FIXED_MASTER_DAILY_INCOMPLETE/);
  assert.equal((await doRun(async()=>assert.fail('same receipt retried'))).state,'RETRY_HELD');
  tick+=hour;
  await assert.rejects(doRun(async()=>{throw Error('FIXED_MASTER_FORBIDDEN');}),/FIXED_MASTER_FORBIDDEN/);
  tick+=hour;
  assert.equal((await doRun(async()=>assert.fail('auth denied twice'))).state,'RETRY_HELD');
  const restored=createStageDailyFixedMasterReader({store,baseline:reader(baseline)});
  const view=createFixedVehicleCache({readOnly:true,now,store:restored});
  const data=await view.get([codes[0]]);
  assert.equal(data.data[0].baseVehicle,'122');
  assert.equal(data.meta.stale,true);
  assert.equal(data.meta.scheduledLastSuccessAt,new Date(start).toISOString());
  assert.equal(data.meta.sourceObservedAt,new Date(start).toISOString());
  assert.equal(data.meta.lastError,'FIXED_MASTER_FORBIDDEN');
  assert.equal(data.meta.scheduledLastFailureAt,new Date(tick-hour).toISOString());
  assert.equal(await restored.readObservation(receipt(tick).date,[codes[0]]),null);
  assert.equal((await restored.readObservation(receipt(start).date,[codes[0]])).data[0].baseVehicle,'122');
});

test('dated reads preserve manual and changed assignments and never substitute today for an unobserved day',async ()=>{
  const store=memory();
  const baselineAt='2026-11-07T21:08:08.403Z';
  const baseline=reader(fixedEnvelope(source('99').data,baselineAt));
  let tick=start+24*hour;
  const run=async route=>syncStageFixedMaster({store,receipt:receipt(tick),now:()=>tick,scope,
    readMaster:async()=>source(route),loadBaseline:baseline.load});
  await run('122');
  const firstDate=receipt(tick).date;
  const previousHead=store.files.get(head);
  delete previousHead.value.observations;
  const legacy=createStageDailyFixedMasterReader({store,baseline});
  assert.equal((await legacy.readObservation(firstDate,[codes[0]])).data[0].baseVehicle,'122');
  tick+=24*hour;
  await run('오산신규');
  const pendingDate=receipt(tick).date;
  tick+=24*hour;
  await run('오산보류');
  const currentDate=receipt(tick).date;
  const restarted=createStageDailyFixedMasterReader({store,baseline});
  const manual=await restarted.readObservation('2026-11-08',[codes[0]]);
  assert.equal(manual.meta.state,'PRESERVED_MANUAL_OBSERVATION');
  assert.equal(manual.data[0].baseVehicle,'99');
  assert.equal(await restarted.readObservation('2026-11-07',[codes[0]]),null);
  assert.equal((await restarted.readObservation(firstDate,[codes[0]])).data[0].baseVehicle,'122');
  assert.equal((await restarted.readObservation(pendingDate,[codes[0]])).data[0].baseVehicle,'오산신규');
  const current=await restarted.readObservation(currentDate,[codes[0],'S10004']);
  assert.equal(current.data[0].baseVehicle,'오산보류');
  assert.equal(current.data[0].vehicle,undefined);
  assert.equal(current.meta.unconfirmedRequestedCount,1);
  assert.equal(current.meta.sourceAsOf,null);
  await assert.rejects(restarted.readObservation('2026-02-30',[codes[0]]),/FIXED_MASTER_DAILY_DATE/);
  // The old writer updates the serving fields and preserves archive metadata it does not understand.
  const previousObservations=store.files.get(head).value.observations;
  tick+=24*hour;
  await run('205');
  const rollbackDay=receipt(tick).date;
  store.files.get(head).value.observations=previousObservations;
  assert.equal((await restarted.readObservation(rollbackDay,[codes[0]])).data[0].baseVehicle,'205');
  tick+=24*hour;
  await run('206');
  assert.equal((await restarted.readObservation(rollbackDay,[codes[0]])).data[0].baseVehicle,'205');
  assert.equal((await restarted.readObservation(firstDate,[codes[0]])).data[0].baseVehicle,'122');
  const read=store.read;
  store.read=async name=>{if(name===head)throw Error('FIXED_STORE_READ');return read(name);};
  assert.equal((await restarted.readObservation('2026-11-08',[codes[0]])).meta.observedAt,baselineAt);
  await assert.rejects(restarted.readObservation(firstDate,[codes[0]]),/FIXED_STORE_READ/);
});

test('dated master is staff-only and separate from the latest master after restart',async t=>{
  const store=memory(), baseline=base();
  let tick=start;
  const run=route=>syncStageFixedMaster({store,receipt:receipt(tick),scope,now:()=>tick,
    readMaster:async()=>source(route),loadBaseline:reader(baseline).load});
  await run('122');
  const firstDate=receipt(tick).date;
  tick+=24*hour;
  await run('202');
  const password='local-dated-master-fixture', config={...env,GITHUB_TOKEN:'fixture',
    GITHUB_CACHE_REPO:'mingu0702-droid/freshon-cache',OPSMAP_MANUAL_PIN_GITHUB_BRANCH:'stage/opsmap-manual-pins',
    MAP_STAFF_ID:'fixture',MAP_STAFF_PASSWORD_HASH:await createStaffPasswordHash(password),
    MAP_STAFF_SESSION_SECRET:'local-stage-fixture-secret-not-a-production-secret'};
  const file=(value,sha1=sha(JSON.stringify(value),40))=>{
    const bytes=Buffer.from(JSON.stringify(value));
    return Response.json({sha:sha1,encoding:'base64',size:bytes.length,content:bytes.toString('base64')});
  };
  let sessions;
  const app=createStageVerificationApp({env:config,now:()=>tick,async fetchImpl(input, options){
    const url=new URL(input), name=url.pathname.split('/contents/opsmap-stage/').at(-1);
    if(url.pathname==='/repos/mingu0702-droid/freshon-cache')return Response.json({private:true,permissions:{push:true}});
    if(name==='staff-sessions-v1.json') {
      if (options.method==='PUT') {
        sessions=JSON.parse(Buffer.from(JSON.parse(options.body).content,'base64'));
        return Response.json({});
      }
      return sessions?file(sessions):new Response(null,{status:404});
    }
    if (name==='fixed-vehicle-projection-v1.json') return file(baseline);
    const saved=store.files.get(name);
    return saved?file(saved.value,saved.sha):new Response(null,{status:404});
  }});
  const server=app.listen(0,'127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve));
  t.after(()=>new Promise(resolve=>{server.closeAllConnections();server.close(resolve);}));
  const root='http://127.0.0.1:'+server.address().port+'/opsmap/api/map-phase2b';
  const dated='/private/fixed-master-observation?customerCodes='+codes[0]+'&date=';
  assert.equal((await fetch(root+dated+firstDate)).status,401);
  const login=await fetch(root+'/auth/login',{method:'POST',headers:{Origin:STAGE_ORIGIN,'Content-Type':'application/json'},
    body:JSON.stringify({id:'fixture',password})});
  assert.equal(login.status,200);
  const headers={cookie:login.headers.get('set-cookie').split(';')[0],'sec-fetch-site':'same-origin'};
  const old=await fetch(root+dated+firstDate,{headers});
  assert.equal(old.status,200);
  assert.match(old.headers.get('cache-control'),/\bno-store\b/);
  assert.equal((await old.json()).data[0].baseVehicle,'122');
  const missing=await fetch(root+dated+'2026-11-07',{headers});
  assert.equal(missing.status,404);
  assert.equal((await missing.json()).data,null);
  assert.equal((await fetch(root+dated+'2026-11-31',{headers})).status,400);
  const latest=await fetch(root+'/preview/base-vehicles?customerCode='+codes[0],{headers});
  assert.equal(latest.status,200);
  assert.equal((await latest.json()).data[0].baseVehicle,'202');
});

test('a corrupt active object cannot hide a recoverable previous generation after restart',async ()=>{
  const store=memory();
  let tick=start;
  const doRun=route=>syncStageFixedMaster({store,receipt:receipt(tick),now:()=>tick,scope,
    readMaster:async()=>source(route),loadBaseline:reader(base()).load});
  const first=await doRun('122');
  tick+=24*hour;
  const second=await doRun('202');
  const name='fixed-master-daily-v1/projection-'+second.version+'.json';
  store.files.get(name).value.rows[0][1]='999';
  const reopened=createStageDailyFixedMasterReader({store,baseline:reader(null)});
  const cache=createFixedVehicleCache({store:reopened,now:()=>tick,readOnly:true});
  const restored=await cache.get([codes[0]]);
  assert.equal(restored.meta.version,first.version);
  assert.equal(restored.meta.scheduledRunId,null);
  assert.equal(restored.meta.sourceObservedAt,null);
  assert.equal(reopened.status().state,'READ_FAILED');
  assert.equal(store.files.get(head).value.current.version,second.version);
});

test('an unresolved known assignment never overwrites the approved baseline',async ()=>{
  const store=memory(), baseline=base(), result=source();
  result.data[0].baseVehicle='';
  result.data[0].baseVehicleState='UNASSIGNED';
  await assert.rejects(syncStageFixedMaster({store,receipt:receipt(start),now:()=>start,scope,
    readMaster:async()=>result,loadBaseline:reader(baseline).load}),/FIXED_MASTER_DAILY_ASSIGNMENT_GAP/);
  const reopened=createStageDailyFixedMasterReader({store,baseline:reader(baseline)});
  assert.equal((await reopened.load()).version,baseline.version);
  assert.equal(store.files.size,1);
  assert.equal(reopened.status().state,'FAILED');
});

test('the verified registry includes stores without ledger overrides and records actual source absence',async ()=>{
  const store=memory();
  const absentCode='S10004';
  const activeRegistry=new Map([...active.registry,[absentCode,{hasPoint:true}]]);
  const all=stageFixedMasterScope({...active,registry:activeRegistry,counts:{registered:activeRegistry.size}});
  const result=await syncStageFixedMaster({store,receipt:receipt(start),now:()=>start,scope:all,
    async readMaster(requested){
      assert.deepEqual([...requested],[...codes,absentCode]);
      return source();
    },loadBaseline:reader(base()).load});
  assert.equal(result.ledgerCount,4);
  assert.equal(result.matchedCount,3);
  assert.equal(result.missingCount,1);
  const master=createStageDailyFixedMasterReader({store,baseline:reader(null)});
  const cache=createFixedVehicleCache({store:master,now:()=>start,readOnly:true});
  const values=await cache.get([codes[2],absentCode]);
  assert.equal(values.data[0].baseVehicle,'102');
  assert.equal(values.data[1].baseVehicleState,'NOT_IN_MASTER');
  assert.equal(values.data[1].baseVehicle,'');
});

test('a new registry code never inherits a retired code’s assignment',async ()=>{
  const replacement='S10004', store=memory(), baseline=base();
  const registry=new Map([[codes[1],{hasPoint:true}],[codes[2],{hasPoint:true}],[replacement,{hasPoint:true}]]);
  const next=stageFixedMasterScope({...active,registry,generation:sha('verified registry with an explicit retirement')});
  let tick=start;
  const run=readMaster=>syncStageFixedMaster({store,receipt:receipt(tick),now:()=>tick,scope:next,readMaster,
    loadBaseline:reader(baseline).load});
  await run(async()=>source('122'));
  const master=createStageDailyFixedMasterReader({store,baseline:reader(baseline)});
  const cache=createFixedVehicleCache({store:master,now:()=>tick,readOnly:true,reloadReadOnlyAfterMs:300_000});
  const initial=await cache.get([replacement,codes[0]]);
  assert.deepEqual(initial.data.map(row=>[row.baseVehicleState,row.baseVehicle]),[['NOT_IN_MASTER',''],['NOT_IN_MASTER','']]);
  tick+=24*hour;
  await run(async()=>({...source(),data:projectFixedVehicles(raw('202').map(row=>row.estCd===codes[0]?{...row,estCd:replacement}:row))}));
  const refreshed=await cache.get([replacement,codes[0]]);
  assert.deepEqual(refreshed.data.map(row=>[row.baseVehicleState,row.baseVehicle]),[['VERIFIED_MASTER','202'],['NOT_IN_MASTER','']]);
  assert.equal((await master.readObservation(receipt(start).date,[replacement])).meta.unconfirmedRequestedCount,1);
});

test('a delayed scan has a bounded lease and completion across midnight still counts once that day',async ()=>{
  const store=memory();
  let tick=Date.parse('2026-11-12T14:50:00Z');
  const now=()=>tick;
  const doRun=readMaster=>syncStageFixedMaster({store,receipt:receipt(tick),now,scope,readMaster,loadBaseline:reader(null).load});
  let entered, complete;
  const ready=new Promise(resolve=>{entered=resolve;});
  const hold=new Promise(resolve=>{complete=resolve;});
  const first=doRun(async()=>{entered();await hold;return source();});
  await ready;
  tick+=35*60_000;
  assert.equal((await doRun(()=>assert.fail('the first run still owns the lease'))).state,'BUSY');
  complete();
  assert.equal((await first).state,'PUBLISHED');
  tick+=hour;
  assert.equal((await doRun(()=>assert.fail('a success already completed today'))).state,'ALREADY_VERIFIED');
});

test('the source reads only the scoped FreshOn form with at most one authorized login recovery',async ()=>{
  let calls=0, logins=0;
  const read=createStageFixedMasterSource({env:{...env,FRESHON_COOKIE:'initial',FRESHON_ID:'fixture',
    FRESHON_PASSWORD:'fixture'},login:async()=>{logins++;return {cookie:'renewed'};},
    async fetchImpl(url,options) {
      assert.equal(url,'https://mis.freshon.co.kr/bo/wm/standard/fixedAlctnList');
      assert.equal(options.method,'POST');
      assert.equal(options.redirect,'manual');
      const params=new URLSearchParams(options.body);
      assert.equal(params.get('baecha'),'2');
      if (++calls===1) {
        assert.equal(options.headers.Cookie,'initial');
        return new Response(null,{status:302,headers:{Location:'/login'}});
      }
      assert.equal(options.headers.Cookie,'renewed');
      const index=centers.indexOf(params.get('logCd'));
      return Response.json({data:[{...raw()[index],totalCnt:1}]});
    }});
  const result=await read(new Set([codes[1]]));
  assert.equal(calls,7);
  assert.equal(logins,1);
  assert.equal(result.meta.uniqueCustomers,3);
  assert.deepEqual(result.data.map(row=>row.customerCode),[codes[1]]);
  assert.throws(()=>createStageFixedMasterSource({env:{...env,FRESHON_BASE_URL:'https://example.invalid'}}),/SOURCE_SCOPE/);
});

test('an unstable final page and an oversized source reply cannot certify a new master',async ()=>{
  let tailReads=0;
  const rows=Array.from({length:1000},(_,i)=>({estCd:'S'+(10001+i),logCd:'011',totalCnt:1001,mainCarSeqNm:'122'}));
  const read=createStageFixedMasterSource({env:{...env,FRESHON_COOKIE:'fixture'},async fetchImpl(_url,options){
    const query=new URLSearchParams(options.body);
    const center=query.get('logCd');
    if(center!=='011') {
      assert.equal(query.get('page'),'0');
      return Response.json({data:[{...raw()[centers.indexOf(center)],totalCnt:1}]});
    }
    if (query.get('page')==='0') return Response.json({data:rows});
    return Response.json({data:[{estCd:'S11001',logCd:'011',totalCnt:1001,mainCarSeqNm:++tailReads%2?'122':'202'}]});
  }});
  await assert.rejects(read(new Set(codes)),/FIXED_MASTER_SOURCE_CHANGED/);
  assert.equal(tailReads,4);
  let calls=0;
  const oversized=createStageFixedMasterSource({env:{...env,FRESHON_COOKIE:'fixture'},async fetchImpl(){
    calls++;
    return new Response('never consumed',{headers:{'content-length':'9000000'}});
  }});
  await assert.rejects(oversized(new Set(codes)),/FIXED_MASTER_DAILY_PAGE_LIMIT/);
  assert.equal(calls,1);
});

test('the Stage fixed master rejects rows returned for a different center',async ()=>{
  const read=createStageFixedMasterSource({env:{...env,FRESHON_COOKIE:'fixture'},
    fetchImpl:async()=>Response.json({data:[{...raw()[1],totalCnt:1}]})});
  await assert.rejects(read(new Set(codes)),{code:'FIXED_MASTER_STAGE_SOURCE_SCOPE'});
});

test('the projection writer verifies returned bytes and reads back at the acknowledged commit',async()=>{
  const commit='f'.repeat(40), projection=fixedEnvelope(source().data,new Date(start).toISOString());
  const name='fixed-master-daily-v1/projection-'+projection.version+'.json';
  let reads=0;
  const store=stageFixedMasterStorage({env,write:true,async fetchImpl(input,options){
    const url=new URL(input);
    if(!url.pathname.includes('/contents/'))return Response.json({private:true});
    assert.ok(url.pathname.endsWith('/'+name));
    const bytes=Buffer.from(JSON.stringify(projection));
    const blob=createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex');
    if(options.method==='PUT'){
      assert.deepEqual(Buffer.from(JSON.parse(options.body).content,'base64'),bytes);
      return Response.json({content:{sha:blob},commit:{sha:commit}},{status:201});
    }
    assert.equal(url.searchParams.get('ref'),commit);
    reads++;
    return Response.json({sha:blob,content:bytes.toString('base64')});
  }});
  const ref=await store.write(name,projection,null,{confirmCommit:true});
  assert.equal(ref,commit);
  assert.deepEqual((await store.read(name,{ref})).value,projection);
  assert.equal(reads,1);
  await assert.rejects(store.read(head,{ref}),{code:'FIXED_STORE_NETWORK'});
});

test('private GitHub guard exposes no Production or legacy-file writes',async ()=>{
  const calls=[];
  const readOnly=stageFixedMasterStorage({env,async fetchImpl(url,options){
    calls.push([url,options.method||'GET',options.redirect]);
    if (calls.length===1) return Response.json({private:true});
    return new Response(null,{status:404});
  }});
  assert.equal(typeof readOnly.write,'undefined');
  assert.equal((await readOnly.read(head)).value,null);
  assert.ok(calls[1][0].endsWith('/fixed-master-daily-v1/head.json?ref=stage%2Fopsmap-snapshots'));
  assert.ok(calls.every(x=>x[2]==='error'));
  const writer=stageFixedMasterStorage({env,write:true,async fetchImpl(url,options){
    assert.equal(options.method,undefined);
    assert.ok(!url.includes('/contents/'));
    return Response.json({private:true});
  }});
  await assert.rejects(writer.write('fixed-vehicle-projection-v1.json',{},null),/FIXED_STORE_NETWORK/);
  assert.throws(()=>stageFixedMasterStorage({env:{...env,RENDER_SERVICE_ID:'different'},write:true}),/APPROVAL/);
});

test('the existing Stage receipt route passes only the verified registry scope to a fixed-only child',async t=>{
  const app=express(), logs=[];
  let child, input='', approvedScope=null;
  mountOpsmapScheduledRun(app,{env:{...env,OPSMAP_STAGE_SYNC_DURABLE_DISABLED:'1'},now:()=>start,readFixedScope:()=>approvedScope,
    log:value=>logs.push(JSON.parse(value)),launch(exec,args,options) {
      assert.equal(exec,process.execPath);
      assert.deepEqual(args.slice(1),['fixed-scheduled']);
      assert.equal(options.stdio[1],'pipe');
      child=new EventEmitter();
      child.stdin=new PassThrough();child.stdout=new PassThrough();child.stderr=new PassThrough();
      child.stdin.on('data',bytes=>{input+=bytes;});
      return child;
    }});
  const server=app.listen(0,'127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const post=value=>fetch('http://127.0.0.1:'+server.address().port+OPSMAP_SCHEDULED_ROUTE,{method:'POST',
    headers:{'content-type':'application/json'},body:JSON.stringify(value)});
  const signed=receipt(start);
  assert.equal((await post({...signed,signature:sha('bad')})).status,403);
  assert.equal((await post(signed)).status,503);
  assert.equal(child,undefined);
  approvedScope=scope;
  assert.equal((await post(signed)).status,202);
  assert.deepEqual(JSON.parse(input),{receipt:signed,fixedScope:scope});
  const boundary={page:7,rows:699,declaredRows:7699,state:'COUNT_CHANGED'};
  const drift={phase:'VERIFY',page:7,expectedRows:7693,declaredRows:7699};
  const scan={component:'opsmap-fixed-master-pages',runId:signed.runId,center:'012',scan:1,state:'REJECTED',
    error:'FIXED_MASTER_COUNT_CHANGED',firstDeclaredRows:7693,followupDeclaredRows:7693,acceptedPages:8,acceptedRows:7693,
    failedPage:7,sourceHttp:200,countChange:drift,verification:[boundary]};
  child.stdout.write(JSON.stringify({...scan,runId:sha('unrelated')})+'\n');
  const page={component:'opsmap-fixed-master-page-progress',runId:signed.runId,center:'012',
    scan:1,page:7,rows:693,declaredRows:7693,acceptedRows:7693};
  child.stdout.write(JSON.stringify({...page,page:120})+'\n');
  child.stdout.write(JSON.stringify({...page,customerCode:'S123456'})+'\n');
  child.stdout.write(JSON.stringify({...scan,private:'ignored',verification:[{...boundary,customerCode:'S123456'}]})+'\n');
  child.stdout.write('secret fixture ignored\n'+JSON.stringify({component:'opsmap-fixed-master-sync',state:'PUBLISHED',
    runId:signed.runId,version:sha('version'),matchedCount:16100,private:'ignored'})+'\n');
  child.emit('close',0);
  assert.deepEqual(logs[0],page);
  assert.deepEqual(logs[1],scan);
  assert.deepEqual(logs[2],{component:'opsmap-fixed-master-sync',runId:signed.runId,state:'PUBLISHED',version:sha('version'),
    checkedAt:null,matchedCount:16100,error:null});
  assert.equal(logs.length,4);
});

test('a signed collector recovery fences the abandoned fixed attempt before publishing',async()=>{
  const store=memory();
  let tick=start;
  const run=receipt(start+24*hour);
  const publish=(value,readMaster,workerRecovery=false)=>syncStageFixedMaster({store,receipt:value,now:()=>tick,scope,
    readMaster,workerRecovery,loadBaseline:reader(base()).load});
  const baseline=await publish(receipt(tick),async()=>source('122'));
  tick+=24*hour;
  const entered=Promise.withResolvers(), resume=Promise.withResolvers();
  const abandoned=publish(run,async()=>{entered.resolve();await resume.promise;return source('206');});
  await entered.promise;
  assert.equal((await store.read(head)).value.current.version,baseline.version);
  assert.equal((await publish(run,()=>assert.fail('an unsigned recovery started a source'))).state,'BUSY');
  tick+=92_000;
  const recovered=await publish(run,async()=>source('205'),true);
  assert.equal(recovered.state,'PUBLISHED');
  resume.resolve();
  await assert.rejects(abandoned,{code:'FIXED_STORE_DAILY_SUPERSEDED'});
  const report=await createStageDailyFixedMasterReader({store}).readObservation(run.date,codes);
  assert.equal(report.meta.runId,run.runId);
  assert.equal(report.data[0].baseVehicle,'205');
  assert.equal((await publish(run,()=>assert.fail('completed source ran twice'),true)).state,'ALREADY_VERIFIED');
});

test('fixed delta preserves existing snapshot and only queries entrants after scope repair',async()=>{
  const {reconcileDispatchFixedScope}=await import('../src/stageFixedMasterSync.js');
  const store=memory(),r=receipt(start);
  await syncStageFixedMaster({store,receipt:r,scope,readMaster:async()=>source(),now:()=>start});
  const old=store.files.get(head).value.current;
  const previousDispatch={complete:true,verifiedScopes:270,endDate:'2026-11-07',version:scope.generation,rows:codes.map(code=>[code])};
  const dispatch={...previousDispatch,endDate:r.date,version:sha('corrected'),rows:[[codes[0]],[codes[1]],['S12345']]};
  const calls=[];
  const input={store,receipt:r,dispatch,previousDispatch,now:()=>start+10000};
  await assert.rejects(reconcileDispatchFixedScope({...input,readCustomer:async()=>null}));
  assert.deepEqual(store.files.get(head).value.current,old);
  await reconcileDispatchFixedScope({...input,readCustomer:async(c,code)=>{
    calls.push(code);return c==='011'?{...source().data[0],customerCode:code}:null;
  }});
  assert.deepEqual(calls,Array(3).fill('S12345'));
  assert.deepEqual(store.files.get(head).value.previous,old);
  assert.equal(store.files.get(head).value.lastSuccess.coverage.registryGeneration,dispatch.version);
});

test('dedicated Osan rows survive the daily projection without retention or individual reads',async()=>{
  const tick=start, baseline=base(), store=memory();
  const stamp=new Date(tick-60000).toISOString();
  const rawRows=codes.map(estCd=>({estCd,logCd:'011',mainCarSeqNm:'오산직송',
    carSeqMonNm:'오산직송',carSeqTueNm:'오산직송',carSeqWedNm:'오산직송',carSeqThuNm:'오산직송',
    carSeqFriNm:'오산직송',carSeqSatNm:'오산직송',carSeqSunNm:'오산신규'}));
  const data=projectFixedMasterExcel(rawRows,null,true);
  assert.deepEqual(data.map(row=>row.customerCode),codes);
  assert.equal(projectFixedMasterExcel([{...rawRows[0],mainCarSeqNm:'미승인직송'}],null,true).length,0);
  assert.equal(projectFixedMasterExcel([{...rawRows[0],logCd:'013'}],null,true).length,0);
  assert.equal(projectFixedMasterExcel([{...rawRows[0],logCd:'012',mainCarSeqNm:'303'}],null,true).length,0);
  assert.throws(()=>fixedEnvelope([{...data[0],baseVehicleGroup:'honam'}],stamp));
  await syncStageFixedMaster({store,receipt:receipt(tick),now:()=>tick,scope,
    loadBaseline:reader(baseline).load,readMaster:async()=>({data,meta:{
      source:FIXED_MASTER_EXCEL_SOURCE,baselineVersion:baseline.version,sourceRows:5,
      uniqueCustomers:5,projectedCustomers:3,centers:centers.map((center,i)=>({
        center,sourceRows:i?1:3,declaredRows:i?1:3,duplicateCustomerRows:0,sha256:sha(center),observedAt:stamp
      }))}})});
  const {coverage}=store.files.get(head).value.lastSuccess;
  assert.equal(coverage.observedMatchedCount,3);
  assert.equal(coverage.retainedUnconfirmedCount,0);
  assert.equal(coverage.missingCount,0);
  for(const row of fixedEnvelope(data,stamp).rows){
    assert.deepEqual(row.slice(1),['오산직송','osan','VERIFIED_MASTER',[...Array(6).fill('오산직송'),'오산신규']]);
  }
});

test('only a confirmed absent transient candidate can take over the same dispatch scope once',async()=>{
 for(const late of [false,true]){
 const store=memory(),write=store.write;
 let tick=start,missing,calls=0;
 const publish=(value,workerRecovery=false)=>syncStageFixedMaster({store,receipt:value,now:()=>tick,scope:{...scope,dispatchScoped:true},
    readMaster:async()=>{calls++;return source(workerRecovery?'205':tick===start?'122':'206')},workerRecovery,loadBaseline:reader(base()).load});
 const prior=await publish(receipt(tick));
 tick+=24*hour;
 const run=receipt(tick);
 store.write=async(f,...args)=>{if(f.includes('/projection-')){missing=[f,...args];throw Object.assign(Error(),{code:'FIXED_STORE_CREATE_TRANSIENT'})}return write(f,...args)};
 await assert.rejects(publish(run),{code:'FIXED_STORE_CREATE_TRANSIENT'});
 assert.equal((await store.read(head)).value.current.version,prior.version);
 store.write=write;
 tick+=60000;
 if(late){
   await write(...missing);
   await assert.rejects(publish(run,true),{code:'FIXED_STORE_LATE_OBJECT_REVIEW'});
   assert.equal(calls,2);
   assert.equal((await store.read(head)).value.current.version,prior.version);
 }else{
   assert.equal((await publish(run,true)).state,'PUBLISHED');
   assert.equal((await publish(run,true)).state,'ALREADY_VERIFIED');
 }
 }
});

test('stale RUNNING readback reconciles once without replaying a successful source',async()=>{
 const store=memory(),read=store.read,write=store.write;
 let delayed,armed=false,reads=0,calls=0;
 store.write=async(name,value,...rest)=>{
   if(name===head&&value.attempt?.state==='VERIFIED'){delayed=await read(name);armed=true}
   return write(name,value,...rest);
 };
 store.read=async name=>{
   if(name===head&&armed){armed=false;reads++;return delayed}
   return read(name);
 };
 const result=await syncStageFixedMaster({store,receipt:receipt(start),now:()=>start,scope,
   readMaster:async()=>{calls++;return source('122')},loadBaseline:reader(base()).load});
 assert.equal(result.state,'PUBLISHED');assert.equal(reads,1);assert.equal(calls,1);
});

import {createStageScheduledJobs} from '../src/stageScheduledJobs.js';
import {createPrivateGithubJsonStore} from '../src/fixedVehicleStore.js';
for(const [date,minutes] of [['2026-12-18',0],['2026-12-19',1],['2026-12-19',5],['2027-01-04',10],['2027-01-04',30],['2026-12-19',60],['2026-12-19',Infinity]]){
 test('signed queue, fixed projection CREATE 500 and dependencies '+date+' '+minutes,async t=>{
  let tick=Date.parse(date+'T06:16:20+09:00'),puts=0;
  t.mock.method(Date,'now',()=>tick);
  const begin=tick,run=receipt(tick),store=memory(),write=store.write,calls=[];
  const prior=await syncStageFixedMaster({store,receipt:receipt(tick-24*hour),now:()=>tick-24*hour,scope,
   readMaster:async()=>source('112'),loadBaseline:reader(base()).load});
  const branch='stage/opsmap-snapshots',commit='a'.repeat(40);
  const api=createPrivateGithubJsonStore({recoverWrites:true,now:()=>tick,pause:async ms=>{tick+=ms},
   env:{GITHUB_CACHE_BRANCH:branch,GITHUB_CACHE_DIR:'opsmap-stage',GITHUB_TOKEN:'fixture',GITHUB_CACHE_REPO:'fixture/archive'},
   fetchImpl:async(url,opt)=>{
    if(opt.method==='PUT'){
     if(++puts===1||tick-begin<minutes*60000)return Response.json({}, {status:500});
     const bytes=Buffer.from(JSON.parse(opt.body).content,'base64');
     return Response.json({content:{sha:createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex')},commit:{sha:commit}});
    }
    if(url.includes('/git/ref/'))return Response.json({ref:'refs/heads/'+branch,object:{type:'commit',sha:commit}});
    if(!url.includes('/contents/'))return Response.json({private:true});
    const path=new URL(url).pathname.split('/contents/')[1];
    return path.endsWith('/head.json')?Response.json({type:'file',path,sha:(await store.read(head)).sha}):Response.json({},{status:404});
   }});
  store.write=async(name,...args)=>{
   if(!name.includes('/projection-'))return write(name,...args);
   const result=await api.write(name,...args);await write(name,...args);return result;
  };
  const open=()=>createStageScheduledJobs({store,secret:hmac,now:()=>tick,log(){},recoverInterruptedJobs:true,
   requireCoherentPublication:true,measure:async()=>({bytes:180*1048576,limit:512*1048576,measured:'fixture'}),
   async execute({kind,workerRecovery}){
    calls.push(kind);
    if(kind==='fixed')return syncStageFixedMaster({store,receipt:run,workerRecovery,scope:{...scope,dispatchScoped:true},
     readMaster:async()=>source('205'),now:()=>tick,loadBaseline:reader(base()).load});
    return {state:'PUBLISHED'};
   }});
  const plan=['recent','fixed','national','postal','wms','recent-orders','recent-delivery'];
  await open().accept(run,plan);
  let done=false;
  for(let i=0;i<35;i++){
   const step=await open().drain();
   if(step.done){done=true;break}
   if(step.nextAt>tick){await open().accept(run,plan);tick=step.nextAt}
  }
  assert.ok(done);
  for(const k of ['recent','wms','recent-orders','recent-delivery'])assert.equal(calls.filter(v=>v===k).length,1);
  assert.deepEqual(calls.filter(v=>['national','postal'].includes(v)),minutes===Infinity?[]:['national','postal']);
  const current=(await store.read(head)).value;
  assert.equal(current.current.version===prior.version,minutes===Infinity);
  if(minutes===Infinity)assert.equal(puts,28);
  else assert.equal(current.lastSuccess.runId,run.runId);
  if(!minutes)assert.equal(puts,2);
 });
}

test('expired Dec18 unclassified failure cannot reclaim a projection',async()=>{
 const store=memory(),write=store.write;
 let tick=Date.parse('2026-12-17T06:13:00+09:00');
 const publish=(value,workerRecovery=false)=>syncStageFixedMaster({store,receipt:value,now:()=>tick,scope:{...scope,dispatchScoped:true},
    readMaster:async()=>source(workerRecovery?'205':value.date==='2026-12-18'?'206':'122'),workerRecovery,loadBaseline:reader(base()).load});
 const prior=await publish(receipt(tick));
 tick+=24*hour;
 const run={...receipt(tick),version:2,origin:'APPS_SCRIPT_TIME_TRIGGER',audience:(await import('../src/stageScope.js')).PRIMARY_ORIGIN};
 store.write=async(f,...args)=>{if(f.includes('/projection-'))throw Object.assign(Error(),{code:'FIXED_STORE_WRITE'});return write(f,...args)};
 await assert.rejects(publish(run),{code:'FIXED_STORE_WRITE'});
 assert.equal((await store.read(head)).value.current.version,prior.version);
 store.write=write;
 tick+=16*hour;
 assert.equal((await publish(run,true)).state,'RETRY_HELD');
 assert.equal((await store.read(head)).value.current.version,prior.version);
});
