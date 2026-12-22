import assert from 'node:assert/strict';
import {createHash,createHmac} from 'node:crypto';
import {once} from 'node:events';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {runInNewContext} from 'node:vm';
import express from 'express';
import {STAGE_ORIGIN,STAGE_SERVICE,PRIMARY_ORIGIN} from '../src/stageScope.js';
import {decodeWmsOfficialRound,encodeWmsOfficialRound} from '../src/stageWmsOfficialRound.js';
import {deriveOpsmapWmsHandoffKey,mountOpsmapWmsOfficialRoundHandoff,OPSMAP_WMS_HANDOFF_ROUTE} from '../src/opsmapWmsOfficialRoundHandoff.js';

const secret='test-clock-secret-only-example-32-plus';
const now=Date.parse('2026-11-26T12:01:00.000Z'), date='2026-11-27', observedAt=now-60_000;
const runId='00000000-0000-0000-0000-000000000001';
const env={RENDER_EXTERNAL_URL:STAGE_ORIGIN,RENDER_SERVICE_ID:STAGE_SERVICE,
  OPSMAP_STAGE_WMS_DISPATCH_EXPORT_APPROVED:'1',OPSMAP_STAGE_WMS_DISPATCH_EXPORT_ARCHIVE_REF:'a'.repeat(40),
  OPSMAP_STAGE_WMS_DISPATCH_EXPORT_PUBLISH_APPROVED:'1',OPSMAP_STAGE_WMS_DISPATCH_EXPORT_ARCHIVE_KEY_B64:Buffer.alloc(32,13).toString('base64'),
  OPSMAP_STAGE_WMS_DISPATCH_EXPORT_ARCHIVE_WRITE_TOKEN:'isolated-test-archive-write',
  OPSMAP_STAGE_WMS_OFFICIAL_ROUND_PUBLISH_APPROVED:'1',OPSMAP_STAGE_WMS_OFFICIAL_ROUND_HANDOFF_APPROVED:'1'};
const gasSource=await readFile(new URL('../integrations/wms-official-round/OfficialWmsRoundHandoff.gs',import.meta.url),'utf8');
const hexDigest=bytes=>createHash('sha256').update(bytes).digest('hex');
const fixedDate=class extends Date{static now(){return now;}};
const scope={date,warehouse:'011',observedAt:new Date(observedAt).toISOString(),roundId:runId};
const unassigned={WH_CD:'011',DLVRY_DATE:date,DISPATCH_YN:'N',DLVRY_NO:'U1',CUST_CD:'S50001',SELL_AMT:25};

function batch(assigned=2,groups=1){
  const plans=[],rows=[];
  for(let group=0;group<groups;group++){
    const DISPATCH_NO='DSP-'+String(group).padStart(18,'0'), ROUTE_NM=String(group+100), ROUTE_CD='ALIAS-'+group;
    const remainder=group<assigned%groups?1:0;
    const count=Math.floor(assigned/groups)+remainder;
    plans.push({DISPATCH_NO,ROUTE_NM,ROUTE_CD,SELL_AMT:count*1000,STOP_LOC_CNT:count,
      WH_CD:'011',DLVRY_DATE:date,superfluous:'PRIVATE PLAN FIELD'});
    for(let stop=0;stop<count;stop++){
      rows.push({WH_CD:'011',DLVRY_DATE:date,DISPATCH_NO,ROUTE_NM,ROUTE_CD_ORG:ROUTE_CD,DISPATCH_YN:'Y',
        DLVRY_NO:'DLV-'+String(rows.length+1).padStart(15,'0'),CUST_CD:'S'+String(rows.length+10000),SELL_AMT:1000,
        CUST_NM:'PRIVATE CUSTOMER NAME',PHONE:'PRIVATE PHONE',ADDR:'PRIVATE ADDRESS'});
    }
  }
  return {plans,details:[...rows,unassigned]};
}

function gas({allowed=true,audience=STAGE_ORIGIN,acknowledgement=JSON.stringify({state:'PUBLISHED',date}),nightly=false,night,dayRecheck=false}={}){
  const requests=[],messages=[];
  const props={OPSMAP_WMS_OFFICIAL_HANDOFF_V1:JSON.stringify({enabled:true,audience,nightly,dayRecheck}),
    OPSMAP_WMS_OFFICIAL_CAPABILITY_B64:deriveOpsmapWmsHandoffKey(secret,STAGE_ORIGIN).toString('base64')};
  const byteArray=buffer=>Array.from(buffer,byte=>byte>127?byte-256:byte);
  const context={
    Date:night?class extends Date{static now(){return night.now();}}:fixedDate,
    PropertiesService:{getScriptProperties:()=>({getProperty:key=>props[key]})},
    Utilities:{base64Decode:value=>byteArray(Buffer.from(value,'base64')),base64Encode:bytes=>Buffer.from(bytes).toString('base64'),
      newBlob:value=>({getBytes:()=>byteArray(Buffer.from(value,'utf8'))}),
      DigestAlgorithm:{SHA_256:'sha256'},computeDigest:(algorithm,bytes)=>byteArray(createHash(algorithm).update(Buffer.from(bytes)).digest()),
      computeHmacSha256Signature:(bytes,key)=>byteArray(createHmac('sha256',Buffer.from(key)).update(Buffer.from(bytes)).digest()),getUuid:()=>runId},
    UrlFetchApp:{fetch:(url,opts)=>{
      requests.push({url,...opts});
      return {getResponseCode:()=>200,getContentText:()=>acknowledgement};
    }},
    soOwner_:()=>{if(!allowed)throw Error('DENIED');},
    console:{log:x=>messages.push(x),warn:x=>messages.push(x)},
    ...(night?.context||{})
  };
  const api=runInNewContext(gasSource+'\n({capture:opsmapCaptureWmsOfficialRound_,queue:opsmapQueueWmsOfficialRound_,send:opsmapSendWmsOfficialRound_,night:opsmapRunNightWmsOfficialRound_})',context);
  return {api,requests,messages,context};
}

function makeSignedHeaders(payload,{audience=STAGE_ORIGIN,issuedAt=new Date(now).toISOString(),shipDate=date,key=deriveOpsmapWmsHandoffKey(secret,audience)}={}){
  const digest=hexDigest(payload);
  return {'Content-Type':'application/json','X-Opsmap-Wms-Date':shipDate,'X-Opsmap-Wms-Issued-At':issuedAt,
    'X-Opsmap-Wms-Body-Sha256':digest,'X-Opsmap-Wms-Signature':createHmac('sha256',key)
      .update(JSON.stringify(['opsmap-wms-owner-handoff-v1',audience,OPSMAP_WMS_HANDOFF_ROUTE,'011',shipDate,issuedAt,digest])).digest('hex')};
}

async function start(t,{settings=env,publish,fetchImpl=async()=>{throw Error("unexpected_network")},now:clockNow=now}={}){
  const app=express();
  const registered=mountOpsmapWmsOfficialRoundHandoff(app,{env:settings,clock:{secret},now:()=>clockNow,publish,fetchImpl});
  const server=app.listen(0,'127.0.0.1');
  t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();}));
  await once(server,'listening');
  const url='http://127.0.0.1:'+server.address().port+OPSMAP_WMS_HANDOFF_ROUTE;
  return {registered,post:(body,headers)=>fetch(url,{method:'POST',body,headers})};
}

test('owner GAS sends one minimized already-reconciled Osan round and Node verifies the same wire receipt',async t=>{
  const {api,requests,messages}=gas();
  const {plans,details}=batch(1937,113);
  const report={code:'011',fullyReconciled:true};
  const lease={id:runId},job={id:runId,day:date};
  api.capture(report,date,observedAt,plans,details);
  api.queue([report],job,{ok:true,published:true},lease);
  assert.equal(requests.length,0);
  api.send(lease);
  api.send(lease);
  assert.equal(requests.length,1);
  const request=requests[0];
  assert.equal(request.url,STAGE_ORIGIN+OPSMAP_WMS_HANDOFF_ROUTE);
  assert.equal(request.followRedirects,false);
  assert.ok(Buffer.byteLength(request.payload)>250_000&&Buffer.byteLength(request.payload)<512*1024);
  assert.doesNotMatch(request.payload,/PRIVATE/);
  assert.doesNotMatch(messages.join('\n'),/DLV|DSP|SELL_AMT|PRIVATE/);
  assert.equal(JSON.parse(messages[0]).state,'ACKNOWLEDGED');
  let accepted;
  const {registered,post}=await start(t,{publish:async value=>{
    assert.equal(value.reconcileExisting,true);
    const bytes=encodeWmsOfficialRound(value.round,value.date);
    accepted=decodeWmsOfficialRound(bytes,{date,observedAt:scope.observedAt}).data;
    return {state:'PUBLISHED',sha256:'b'.repeat(64)};
  }});
  assert.equal(registered,true);
  const response=await post(request.payload,{'Content-Type':request.contentType,...request.headers});
  assert.equal(response.status,200);
  assert.deepEqual(await response.json(),{state:'PUBLISHED',date});
  assert.equal(accepted.total,1937025);
  assert.equal(accepted.deliveryCount,1938);
  assert.equal(accepted.vehicles.reduce((sum,vehicle)=>sum+(vehicle.waypointCount??0),0),1937);
});

test('GAS never sends a rejected, superseded, uncommitted, non-owner or non-approved-destination result',()=>{
  const {plans,details}=batch();
  const lease={id:runId},job={id:runId,day:date};
  const {api,requests}=gas();
  const report={code:'011',fullyReconciled:true};
  api.capture(report,date,observedAt,plans,details);
  api.queue([report],job,{ok:true,published:false},lease);
  api.send(lease);
  assert.equal(requests.length,0);
  report.fullyReconciled=false;
  api.queue([report],job,{ok:true,published:true},lease);
  api.send(lease);
  assert.equal(requests.length,0);
  const proxy=gas({acknowledgement:'<!doctype html>'});
  report.fullyReconciled=true;
  proxy.api.capture(report,date,observedAt,plans,details);
  proxy.api.queue([report],job,{ok:true,published:true},lease);
  proxy.api.send(lease);
  assert.equal(JSON.parse(proxy.messages[0]).state,'NOT_ACKNOWLEDGED');
  for(const settings of [{allowed:false},{audience:'https://unapproved.test'}]){
    const other=gas(settings);
    report.fullyReconciled=true;
    other.api.capture(report,date,observedAt,plans,details);
    other.api.queue([report],job,{ok:true,published:true},lease);
    other.api.send(lease);
    assert.equal(other.requests.length,0);
  }
});

test('receiver is off until approved and rejects wrong audience, clock key, replay window, changes and oversize',async t=>{
  let publishCalls=0;
  const publish=async()=>{
    publishCalls++;
    return {state:'PUBLISHED'};
  };
  const disabled=await start(t,{settings:{...env,OPSMAP_STAGE_WMS_OFFICIAL_ROUND_HANDOFF_APPROVED:'0'},publish});
  assert.equal(disabled.registered,false);
  assert.equal((await disabled.post('{}',makeSignedHeaders('{}'))).status,404);
  const {post}=await start(t,{publish});
  const {plans,details}=batch();
  const pair={plan:{...scope,rows:plans},dispatch:{...scope,rows:details}};
  const payload=JSON.stringify(pair), headers=makeSignedHeaders(payload);
  const stale=makeSignedHeaders(payload,{issuedAt:new Date(now-11*60_000).toISOString()});
  const wrongAudience=makeSignedHeaders(payload,{audience:PRIMARY_ORIGIN});
  const clock=makeSignedHeaders(payload,{key:secret});
  for(const rejected of [stale,wrongAudience,clock])assert.equal((await post(payload,rejected)).status,403);
  assert.equal((await post(payload+' ',headers)).status,400);
  assert.equal((await post(payload,{...headers,'Content-Encoding':'gzip'})).status,415);
  const wrongScope=JSON.stringify({...pair,dispatch:{...pair.dispatch,warehouse:'012'}});
  assert.equal((await post(wrongScope,makeSignedHeaders(wrongScope))).status,400);
  const oversized='X'.repeat(512*1024+1);
  assert.equal((await post(oversized,makeSignedHeaders(oversized))).status,413);
  assert.equal(publishCalls,0);
});

test('signed handoff bounds concurrent publication and does not disclose writer errors',async t=>{
  let release,startInFlight;
  const gate=new Promise(resolve=>{release=resolve;});
  const began=new Promise(resolve=>{startInFlight=resolve;});
  const {post}=await start(t,{publish:async()=>{
    startInFlight();
    await gate;
    throw Object.assign(Error('PRIVATE SOURCE ROW'),{code:'WMS_EXPORT_RELEASE_STALE'});
  }});
  const {plans,details}=batch();
  const payload=JSON.stringify({plan:{...scope,rows:plans},dispatch:{...scope,rows:details}});
  const headers=makeSignedHeaders(payload);
  const pending=post(payload,headers);
  await began;
  const busy=await post(payload,headers);
  assert.equal(busy.status,429);
  release();
  const conflict=await pending;
  assert.equal(conflict.status,409);
  assert.deepEqual(await conflict.json(),{error:'WMS_HANDOFF_CONFLICT'});
});


const nightStart=Date.parse('2026-11-26T12:15:00.000Z');
const scheduledAt=Date.parse('2026-11-26T12:00:00.000Z');
const uid='1234567890';
const receipt={ok:true,source:'30-minute-clock',requestId:'R'+uid+'_'+scheduledAt,scheduledAt};
const nightStateKey='OPSMAP_WMS_OFFICIAL_NIGHT_V1';

function withNightFailure(x){
  x.state.set(nightStateKey,{schema:2,attempt:1,started:nightStart,at:nightStart,date,audience:STAGE_ORIGIN,
    state:'SOURCE_INCOMPLETE',sent:false});
  return x;
}
function nightGas({dayRecheck=false,nightly=true,owner=true,reconciled=true,failure,acknowledgement,nightTime=nightStart}={}){
  const state=new Map([
    ['TRIGGERS',{clock:uid,bootstrap:'other'}],
    ['clock-request-'+receipt.requestId,{first:false,uid,scheduledAt,day:'2026-11-26'}]
  ]);
  const {plans,details}=batch();
  const calls=[];
  const provider={
    SON_CLOCK_REQUEST_PREFIX_:'clock-request-',
    SON_METER_:null,
    sonState_:key=>state.get(key),
    sonSave_:(key,value)=>state.set(key,value),
    sonOwnerEffective_:()=>{if(!owner)throw Error('DENIED');},
    soLock_:operation=>operation(),
    sopKstDay_:time=>new Date(time.getTime()+9*60*60*1000).toISOString().slice(0,10),
    soRead_:()=>({file:'fixture'}),
    sonDriverCredential_:()=>({username:'fixture',password:'fixture'}),
    swfLiveLogin_:()=>{calls.push('login');return {};},
    swfSpec_:(_session,warehouse,day,dispatch)=>({warehouse,day,dispatch}),
    swfSend_:specs=>{
      calls.push(JSON.parse(JSON.stringify(specs)));
      if(failure)throw failure;
      return [plans,details];
    },
    soAdapterJson_:JSON.parse,
    swfRows_:(source,warehouse,day)=>{
      Object.defineProperty(source,'getContentText',{configurable:true,value:()=>JSON.stringify({DS_TOTALCOUNT:source.length,DS_OUT:source})});
      assert.equal(warehouse,'011');
      assert.equal(day,'20261127');
      return source;
    },
    swfReport_:()=>({code:'011',fullyReconciled:reconciled})
  };
  const instance=gas({dayRecheck,nightly,acknowledgement,night:{now:()=>nightTime,context:provider}});
  return {...instance,calls,state};
}

test('nightly owner clock offers one same-wave Osan tomorrow pair without changing the existing MIS receipt',async t=>{
  const {api,requests,calls,state,context}=nightGas();
  const trigger={triggerUid:uid};
  const unchanged={...receipt};
  api.night(trigger,receipt,nightStart);
  api.night(trigger,receipt,nightStart);
  assert.deepEqual(receipt,unchanged);
  assert.equal(context.SON_METER_,null);
  const expected=[
    {warehouse:'011',day:'20261127',dispatch:false},
    {warehouse:'011',day:'20261127',dispatch:true}
  ];
  assert.deepEqual(calls,['login',expected,expected]);
  assert.equal(requests.length,1);
  assert.equal(state.get(nightStateKey).state,'ACKNOWLEDGED');
  assert.doesNotMatch(requests[0].payload,/PRIVATE/);
  let official;
  const {post}=await start(t,{now:nightStart,publish:async value=>{
    const bytes=encodeWmsOfficialRound(value.round,value.date);
    official=decodeWmsOfficialRound(bytes,{date,observedAt:new Date(nightStart).toISOString()}).data;
    return {state:'PUBLISHED'};
  }});
  const response=await post(requests[0].payload,{'Content-Type':requests[0].contentType,...requests[0].headers});
  assert.equal(response.status,200);
  assert.equal(official.total,2025);
  assert.equal(official.vehicles.find(row=>row.vehicle==='100').waypointCount,2);
});

test('nightly owner clock stays off outside approval, UID, matching execution receipt, time and owner',()=>{
  const variants=[
    {args:{nightly:false}},
    {args:{owner:false}},
    {triggerUid:'unapproved'},
    {receipt:{...receipt,ok:false}},
    {receipt:{...receipt,requestId:'R9_'+scheduledAt}},
    {receipt:{...receipt,source:'first-clock'}},
    {started:Date.parse('2026-11-26T12:09:00.000Z')},
    {started:Date.parse('2026-11-26T21:12:00.000Z')},
    {started:Date.parse('2026-11-26T13:10:00.000Z')},
    {args:{nightTime:nightStart+111_000},started:nightStart}
  ];
  for(const value of variants){
    const {api,requests,calls,state}=nightGas(value.args);
    api.night({triggerUid:value.triggerUid||uid},value.receipt||receipt,value.started??nightStart);
    assert.deepEqual(calls,[]);
    assert.deepEqual(requests,[]);
    assert.equal(state.has(nightStateKey),false);
  }
});

test('nightly owner clock keeps one attempt when the provider or receiver result is uncertain',()=>{
  for(const args of [{failure:Error('PRIVATE MESSAGE')},{reconciled:false},{acknowledgement:'{}'}]){
    const {api,requests,calls,state,messages}=nightGas(args);
    api.night({triggerUid:uid},receipt,nightStart);
    api.night({triggerUid:uid},receipt,nightStart);
    assert.equal(calls.length,args.acknowledgement?3:2);
    assert.equal(requests.length,args.acknowledgement?1:0);
    assert.equal(state.get(nightStateKey).state,args.acknowledgement?'NOT_ACKNOWLEDGED':args.failure?'ATTEMPTED':'SOURCE_INCOMPLETE');
    assert.doesNotMatch(messages.join('\n'),/PRIVATE/);
  }
});

test('an existing owner correction from this delivery morning posts once without another WMS fetch',async t=>{
  const morningAt=Date.parse('2026-11-26T21:12:00.000Z');
  const {api,requests}=gas({night:{now:()=>morningAt}});
  const {plans,details}=batch(3);
  const lease={id:runId},job={id:runId,day:date};
  const report={code:'011',fullyReconciled:true};
  api.capture(report,date,morningAt-1_000,plans,details);
  api.queue([report],job,{ok:true,published:true},lease);
  api.send(lease);
  api.send(lease);
  assert.equal(requests.length,1);
  let published;
  const {post}=await start(t,{now:morningAt,publish:async input=>{
    assert.equal(input.reconcileExisting,true);
    const {round,date:shipDate}=input;
    const bytes=encodeWmsOfficialRound(round,shipDate);
    published=decodeWmsOfficialRound(bytes,{date:shipDate,observedAt:round.plan.observedAt}).data;
    return {state:'PUBLISHED'};
  }});
  const [request]=requests;
  const response=await post(request.payload,{'Content-Type':request.contentType,...request.headers});
  assert.equal(response.status,200);
  assert.deepEqual(await response.json(),{state:'PUBLISHED',date});
  assert.equal(published.observedAt,new Date(morningAt-1_000).toISOString());
  assert.equal(published.total,3025);
  assert.equal(published.vehicles.find(row=>row.vehicle==='100').waypointCount,3);
});

test('아침 공식 회차는 별도 허용, 동일 시계 및 완전 대조 후 한 번만 전달',()=>{
 let started=Date.parse('2026-11-26T21:45:00Z');
 const run=x=>{
   const r={...receipt,scheduledAt:started,requestId:'R'+uid+'_'+started};
   x.state.set('clock-request-'+r.requestId,{first:false,uid,scheduledAt:started,day:date});
   x.api.night({triggerUid:uid},r,started);
 };
 const off=nightGas({nightTime:started});
 run(off);assert.equal(off.calls.length,0);
 const x=withNightFailure(nightGas({dayRecheck:true,nightTime:started}));
 run(x);run(x);
 assert.equal(x.requests.length,1);
 const pair=JSON.parse(x.requests[0].payload);
 assert.equal(pair.plan.observedAt,pair.dispatch.observedAt);
 assert.equal(pair.plan.date,date);
 assert.equal(x.calls.length,3);
 assert.equal(x.state.get(nightStateKey).state,'SOURCE_INCOMPLETE');
 const p=withNightFailure(nightGas({dayRecheck:true,nightTime:started}));
 const send=p.context.swfSend_;
 p.context.swfSend_=spec=>[[],send(spec)[1]];
 p.context.swfReport_=plans=>({code:'011',fullyReconciled:!!plans.length});
 run(p);run(p);assert.equal(p.requests.length,0);
 assert.equal(p.calls.length,2);
 p.context.swfSend_=send;
 started+=30*60000;
 p.context.Date.now=()=>started;
 run(p);run(p);
 assert.equal(p.calls.length,5);assert.equal(p.requests.length,1);
});

test('야간·오전 각자 연속 두 번 같은 회차만 전송, 불안정하면 3쌍 이후 보류',()=>{
 for(const morning of [true,false])for(const stable of [true,false]){
  const started=morning?Date.parse('2026-11-26T21:45:00Z'):nightStart;
  const x=nightGas({dayRecheck:true,nightTime:started});
  const r=morning?{...receipt,scheduledAt:started,requestId:'R'+uid+'_'+started}:receipt;
  if(morning)withNightFailure(x).state.set('clock-request-'+r.requestId,{first:false,uid,scheduledAt:started,day:date});
  const send=x.context.swfSend_;
  let wave=0;
  x.context.swfSend_=spec=>{
    const pair=structuredClone(send(spec));
    wave++;
    pair[1][0].DLVRY_NO='wave-'+(stable?Math.min(wave,2):wave);
    if(wave===3)pair[1].reverse();
    return pair;
  };
  x.api.night({triggerUid:uid},r,started);
  x.api.night({triggerUid:uid},r,started);
  assert.equal(wave,3);
  assert.equal(x.requests.length,stable?1:0);
  assert.equal(x.state.get(morning?'OPSMAP_WMS_OFFICIAL_MORNING_V1':nightStateKey).state,stable?'ACKNOWLEDGED':'SOURCE_CHANGED');
  if(stable)assert.ok(JSON.parse(x.requests[0].payload).dispatch.rows.some(row=>row.DLVRY_NO==='wave-2'));
 }
});

test('금액·배정·분할·삭제·추가·취소·배송지 변동 시 같은 총액이어도 재검사',()=>{
 for(const mutate of [
  ([p,d])=>{p[0].SELL_AMT++; d[0].SELL_AMT++;},
  ([p,d])=>{d[0].CUST_CD=d[1].CUST_CD;},
  ([p,d])=>{d[0].STOP_LOC_ID='second';},
  ([p,d])=>{d[0].SPLIT_YN='Y';},
  ([p,d])=>{d[0].CNCL_YN='Y';},
  ([p,d])=>{d[0].ADDR='changed';},
  ([p,d])=>{d.pop();},
  ([p,d])=>{d.push({...unassigned,DLVRY_NO:'EXTRA'});},
  ([p,d])=>{p[0].STOP_LOC_CNT++;},
  ([p,d])=>{d[0]={...unassigned,DLVRY_NO:d[0].DLVRY_NO};p[0].SELL_AMT=1000;p[0].STOP_LOC_CNT=1;},
  ([p,d])=>{d[2]={...d[0],DLVRY_NO:d[2].DLVRY_NO};p[0].SELL_AMT=3000;},
  ([p,d])=>{p[0].ROUTE_NM='101';d[0].ROUTE_NM=d[1].ROUTE_NM='101';}
 ]){
  const x=nightGas(),send=x.context.swfSend_;
  let calls=0;
  x.context.swfSend_=spec=>{const pair=structuredClone(send(spec));if(++calls===2)mutate(pair);return pair;};
  x.api.night({triggerUid:uid},receipt,nightStart);
  assert.equal(calls,3);
  assert.equal(x.requests.length,0);
 }
});

test('호차별 1원 차이가 전체에서 상쇄돼도 전송 전 중단',()=>{
 const x=nightGas();
 x.context.swfSend_=()=>{
   const {plans,details}=batch(2,2);
   plans[0].SELL_AMT++;
   plans[1].SELL_AMT--;
   return [plans,details];
 };
 x.api.night({triggerUid:uid},receipt,nightStart);
 assert.equal(x.requests.length,0);
 assert.ok([...x.state.values()].some(row=>row?.state==='SOURCE_INCOMPLETE'&&row.sent===false));
});

test('소유자 보고 성공만으로 누락된 증빙이나 중복 배송번호 승인 금지',()=>{
 for(const mutate of [
   ([p,d])=>{delete d[0].DLVRY_NO;},
   ([p,d])=>{delete p[0].STOP_LOC_CNT;},
   ([p,d])=>{d[0].DLVRY_NO=d[1].DLVRY_NO;},
   ([p,d])=>{p[0].SELL_AMT++;},
   ([p,d])=>{delete d[0].SELL_AMT;},
   ([p,d])=>{d[0].WH_CD='012';},
   ([p,d])=>{d[0].DLVRY_DATE='20260101';},
   ([p,d])=>{d[0].DISPATCH_NO='missing';}
 ]){
   const x=nightGas(),send=x.context.swfSend_;
   x.context.swfSend_=spec=>{const pair=send(spec);mutate(pair);return pair;};
   x.api.night({triggerUid:uid},receipt,nightStart);
   assert.equal(x.requests.length,0);
   assert.equal(x.calls.length,2);
 }
});

test('오전·야간 원천 총건수 누락, 숫자형 오염, 양쪽 불일치 차단',()=>{
 for(const count of [null,undefined,-1,1.5,'3',999]){
  for(const side of [0,1]){
   const x=nightGas();
   let index=0;
   x.context.soAdapterJson_=raw=>{const body=JSON.parse(raw);if(index++===side)body.DS_TOTALCOUNT=count;return body;};
   x.api.night({triggerUid:uid},receipt,nightStart);
   assert.equal(x.requests.length,0);
  }
 }
});
test('동일 호차 동일 고객 복수 착수는 고유 배송 ID와 서로 다른 배송시점 근거가 모두 필요',()=>{
 for(const mode of ['valid','same','missing','duplicate','amount','other','incomplete']){
  const x=nightGas(),send=x.context.swfSend_;
  x.context.swfSend_=spec=>{
    const [plans,rows]=structuredClone(send(spec));
    rows[1].CUST_CD=rows[0].CUST_CD;
    rows[0].addressHash='a'.repeat(64);
    if(mode!=='missing')rows[1].addressHash=(mode==='same'?'a':'b').repeat(64);
    if(mode==='duplicate')rows[1].DLVRY_NO=rows[0].DLVRY_NO;
    if(mode==='incomplete')plans[0].STOP_LOC_CNT=3;
    return [plans,rows];
  };
  x.context.swfReport_=()=>({code:'011',fullyReconciled:false,unmatched:1,stopMismatches:1,
    stopConflicts:mode==='other'?1:0,dispatchMismatches:0,unresolvedRows:0,duplicateRows:0,processedRows:3,
    amountMismatches:mode==='amount'?1:0,amountVerification:{difference:0},assignedRows:2,unassignedDispatchRows:1});
  x.api.night({triggerUid:uid},receipt,nightStart);
  assert.equal(x.requests.length,mode==='valid'?1:0,mode);
  if(mode==='valid'){
    const pair=JSON.parse(x.requests[0].payload);
    assert.equal(pair.dispatch.rows.length,3);
    assert.equal(new Set(pair.dispatch.rows.map(row=>row.DLVRY_NO)).size,3);
    assert.equal(pair.dispatch.rows[1].addressHash,'b'.repeat(64));
  }
 }
});

const dayStart=Date.parse('2026-11-26T21:45:00Z');
function morningWave(x,started=dayStart){
  x.context.Date.now=()=>started;
  const r={...receipt,scheduledAt:started,requestId:'R'+uid+'_'+started};
  x.state.set('clock-request-'+r.requestId,{first:false,uid,scheduledAt:started,day:date});
  x.api.night({triggerUid:uid},r,started);
}
function existingClock(x){
  const props=x.context.PropertiesService.getScriptProperties();
  x.context.PropertiesService.getScriptProperties=()=>({getProperty(key){
    const value=props.getProperty(key);
    if(key!=='OPSMAP_WMS_OFFICIAL_HANDOFF_V1')return value;
    const settings=JSON.parse(value);
    delete settings.dayRecheck;
    return JSON.stringify(settings);
  }});
  return x;
}
function waveSummary(x){
 return x.messages.map(m=>JSON.parse(m)).findLast(r=>r.component==='opsmap-wms-official-observation');
}
test('기존 승인 시계는 신규 속성 없이 오전 실행, 야간 미승인과 명시적 거부 보호',()=>{
 for(const [x,count] of [[existingClock(nightGas()),1],[existingClock(nightGas({nightly:false})),0],
  [existingClock(nightGas({owner:false})),0],[nightGas({dayRecheck:false}),0],[nightGas({dayRecheck:'true'}),0]]){
   withNightFailure(x);morningWave(x);morningWave(x);
   assert.equal(x.requests.length,count);
   if(count){
    const stat=waveSummary(x);
    assert.equal(stat.state,'ACKNOWLEDGED');
    assert.equal(stat.assignedAmount,2000);assert.equal(stat.stops,2);
    assert.equal(stat.assignedRows,2);assert.equal(stat.unassignedRows,1);
    assert.equal(stat.unassignedAmount,25);
    assert.doesNotMatch(x.messages.join(' '),/PRIVATE|DLVRY_NO|CUST_CD|Signature/);
   }
 }
});
test('세션 거부를 한 번 재인증하고 갱신 뒤 연속 두 관측만 인계',()=>{
 for(const mode of ['renew','twice','late','403','invalid']){
  const x=withNightFailure(existingClock(nightGas()));
  const rows=x.context.swfRows_;
  let calls=0;
  x.context.swfRows_=(...args)=>{
   calls++;
   if(mode==='403')throw Error('WMS_HTTP_403');
   if(mode==='invalid')throw Error('PRIVATE');
   if(mode==='twice'||calls===(mode==='late'?3:2))throw Error('WMS_AUTH_REJECTED');
   return rows(...args);
  };
  morningWave(x);morningWave(x,dayStart+30*60000);
  assert.equal(x.requests.length,mode==='renew'?1:0);
  assert.equal(x.calls.filter(c=>c==='login').length,['renew','twice'].includes(mode)?2:1);
  assert.equal(waveSummary(x).state,({renew:'ACKNOWLEDGED',twice:'SOURCE_AUTH_REJECTED',
    late:'SOURCE_AUTH_REJECTED','403':'SOURCE_FORBIDDEN',invalid:'NOT_SENT'})[mode]);
  assert.doesNotMatch(x.messages.join(' '),/PRIVATE/);
 }
});
test('오전 일시 오류만 기존 다음 시계에서 한 번 재확인, 권한 및 전송 불명 차단',()=>{
 for(const mode of ['recover','permanent','forbidden','unknown']){
  const x=withNightFailure(existingClock(nightGas()));
  const send=x.context.swfSend_;
  let seen=0;
  x.context.swfSend_=spec=>{
   seen++;
   const response=send(spec);
   response[0].getResponseCode=()=>mode==='forbidden'?403:mode==='permanent'||mode==='recover'&&seen===1?503:200;
   return response;
  };
  let attempts=0;
  if(mode==='unknown')x.context.UrlFetchApp.fetch=()=>{attempts++;throw Error('PRIVATE');};
  for(const delta of [0,1,30,60])morningWave(x,dayStart+delta*60000);
  assert.equal(x.requests.length,mode==='recover'?1:0);
  assert.equal(attempts,mode==='unknown'?1:0);
  assert.equal(seen,({recover:3,permanent:2,forbidden:1,unknown:2})[mode]);
  assert.equal(waveSummary(x).state,({recover:'ACKNOWLEDGED',permanent:'SOURCE_UNRESOLVED',
    forbidden:'SOURCE_FORBIDDEN',unknown:'RESULT_UNKNOWN'})[mode]);
  assert.doesNotMatch(x.messages.join(' '),/PRIVATE/);
 }
});

test('야간 정상 게시와 전송 결과 불명은 구분하되 다음날 추가 원천 요청과 전송 모두 0회',()=>{
 for(const mode of ['published','noop','unknown','rejected','denied']){
   const x=existingClock(nightGas({acknowledgement:mode==='noop'?JSON.stringify({state:'VERIFIED_NOOP',date}):
    mode==='rejected'?'{}':undefined}));
   if(mode==='unknown')x.context.UrlFetchApp.fetch=()=>{throw Error('PRIVATE');};
   if(mode==='denied')x.context.swfRows_=()=>{throw Error('WMS_HTTP_403');};
   x.api.night({triggerUid:uid},receipt,nightStart);
   const requests=x.requests.length,calls=x.calls.length;
   x.context.soRead_=()=>{throw Error('UNEXPECTED_FILE_READ');};
   morningWave(x);morningWave(x,dayStart+30*60000);
   assert.equal(x.calls.length,calls);assert.equal(x.requests.length,requests);
   assert.equal(waveSummary(x).period,'MORNING');
   assert.equal(waveSummary(x).state,['published','noop'].includes(mode)?'NIGHT_PUBLISHED':'NIGHT_UNKNOWN');
   assert.equal(x.state.has('OPSMAP_WMS_OFFICIAL_MORNING_V1'),false);
 }
});
test('구버전·다른 영수증·비정상 시각·전송 의심·누락은 오전 조회 금지',()=>{
 for(const override of [null,{schema:undefined},{date:'2026-11-26'},{audience:PRIMARY_ORIGIN},{started:dayStart},
  {state:'SOURCE_FORBIDDEN'},{state:'ATTEMPTED'},{state:'NOT_ACKNOWLEDGED'},{state:'ACKNOWLEDGED'},
  {sent:undefined},{sent:true},{attempt:2}]){
  const x=withNightFailure(existingClock(nightGas()));
  if(override)x.state.set(nightStateKey,{...x.state.get(nightStateKey),...override});
  else x.state.delete(nightStateKey);
  morningWave(x);assert.equal(x.calls.length,0);assert.equal(x.requests.length,0);
  assert.equal(waveSummary(x).state,'NIGHT_UNKNOWN');
 }
});
test('확인된 야간 전송 전 원천 미완성만 오전 보완하며 야간 상태를 유지한다',()=>{
 for(const mode of ['partial','count','unstable','temporary']){
  const x=existingClock(nightGas());
  const original={...x.context};
  let count=0;
  if(mode==='partial')x.context.swfReport_=()=>({code:'011',fullyReconciled:false});
  if(mode==='count')x.context.soAdapterJson_=()=>({DS_TOTALCOUNT:0,DS_OUT:[]});
  if(mode==='unstable')x.context.swfSend_=spec=>{
    const pair=structuredClone(original.swfSend_(spec));
    pair[1][0].DLVRY_NO='WAVE-'+(++count);
    return pair;
  };
  if(mode==='temporary')x.context.swfSend_=()=>{throw Error('WMS_HTTP_503');};
  x.api.night({triggerUid:uid},receipt,nightStart);
  assert.equal(x.requests.length,0);
  const prior=x.state.get(nightStateKey);
  assert.equal(prior.sent,false);
  assert.equal(prior.state,mode==='temporary'?'SOURCE_PENDING':mode==='unstable'?'SOURCE_CHANGED':'SOURCE_INCOMPLETE');
  Object.assign(x.context,original);
  morningWave(x);morningWave(x,dayStart+30*60000);
  assert.equal(x.requests.length,1);assert.equal(x.state.get(nightStateKey),prior);
  assert.equal(x.state.get('OPSMAP_WMS_OFFICIAL_MORNING_V1').state,'ACKNOWLEDGED');
 }
});


import {sealStageWmsExportIndex} from '../src/stageWmsExportIndex.js';
function armedClock(){
  const x=existingClock(nightGas());
  const started=nightStart-25*60000;
  const r={...receipt,scheduledAt:started,requestId:'R'+uid+'_'+started};
  x.context.Date.now=()=>started;
  x.state.set('clock-request-'+r.requestId,{first:false,uid,scheduledAt:started,day:'2026-11-26'});
  x.api.night({triggerUid:uid},r,started);
  assert.equal(x.state.get(nightStateKey).state,'ARMED');
  assert.equal(x.calls.length+x.requests.length,0);
  return x;
}
test('사전 표식 이후 실제 야간 실행은 한 번만 게시하고 오전 요청도 생략',()=>{
  const x=armedClock();
  x.context.Date.now=()=>nightStart;
  x.api.night({triggerUid:uid},receipt,nightStart);
  x.api.night({triggerUid:uid},receipt,nightStart);
  morningWave(x);
  assert.equal(x.requests.length,1);
  assert.equal(waveSummary(x).state,'NIGHT_PUBLISHED');
});
test('시계 공백 시 동일 대상 서명 색인 부재에만 두 번 대조 후 교체 금지 게시',async t=>{
  for(const mode of ['present','absent','broken','missing']){
    const x=armedClock(), requests=[];
    x.context.UrlFetchApp.fetch=(_,r)=>{
      requests.push(r);
      const probe=JSON.parse(r.payload).probe;
      const state=!probe?'PUBLISHED':mode==='present'?'INDEX_PRESENT':'INDEX_ABSENT';
      return {getResponseCode:()=>probe&&['broken','missing'].includes(mode)?503:200,getContentText:()=>JSON.stringify({state,date})};
    };
    morningWave(x);morningWave(x,dayStart+60000);
    assert.equal(x.calls.length,mode==='absent'?3:0);
    assert.equal(requests.length,mode==='absent'?2:1);
    const index=sealStageWmsExportIndex([{date:mode==='present'?date:'2026-11-26',warehouse:'011',
      observedAt:scope.observedAt,sha256:'a'.repeat(64),format:'WMS_GAS_PAIRED_V1'}],Buffer.alloc(32,13),{official:true});
    if(mode==='broken')index.tag='0'.repeat(64);
    let writes=0,save;
    const {post}=await start(t,{now:dayStart,fetchImpl:async(url,opts)=>{
      if(opts.method==='PUT')writes++;
      if(!String(url).includes('/contents/'))return Response.json({private:true});
      if(mode==='missing')return new Response(null,{status:404});
      return Response.json({sha:'a'.repeat(40),encoding:'base64',content:Buffer.from(JSON.stringify(index)).toString('base64')});
    },publish:async v=>{save=v;return {state:'PUBLISHED'};}});
    const send=r=>post(r.payload,{'Content-Type':r.contentType,...r.headers});
    const response=await send(requests[0]);
    assert.equal(save,undefined);
    assert.equal(writes,0);
    if(mode==='missing'||mode==='broken'){assert.equal(response.status,503);continue;}
    assert.deepEqual(await response.json(),{date,state:mode==='present'?'INDEX_PRESENT':'INDEX_ABSENT'});
    if(mode==='absent'){
      assert.equal((await send(requests[1])).status,200);
      assert.equal(save.reconcileExisting,false);
      assert.equal(save.round.dispatch.rows.length,3);
    }
  }
});

test('사전 증빙 훼손·대상 변경·시도 이후 불명 상태에서는 색인·WMS 추가 호출 차단',()=>{
  for(const bad of [{attempt:1},{sent:true},{started:nightStart},{state:'ATTEMPTED'},{audience:PRIMARY_ORIGIN}]){
    const x=armedClock();
    x.state.set(nightStateKey,{...x.state.get(nightStateKey),...bad});
    morningWave(x);
    assert.equal(x.requests.length+x.calls.length,0);
    assert.equal(waveSummary(x).state,'NIGHT_UNKNOWN');
  }
});
test('색인 응답 유실은 다음 시계 한 번만 재검증하고 자료 조회 금지',()=>{
  const x=armedClock();
  let reads=0;
  x.context.UrlFetchApp.fetch=()=>{reads++;throw Error('PRIVATE');};
  for(const delta of [0,1,30,60])morningWave(x,dayStart+delta*60000);
  assert.equal(reads,2);
  assert.equal(x.calls.length,0);
  assert.equal(waveSummary(x).state,'SOURCE_UNRESOLVED');
  assert.doesNotMatch(x.messages.join(' '),/PRIVATE/);
});
