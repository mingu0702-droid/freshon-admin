import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {createHash,createHmac} from 'node:crypto';
import {OPSMAP_SCHEDULED_ROUTE,OPSMAP_WMS_NIGHT_SCHEDULED_ROUTE,verifyOpsmapScheduleReceipt} from '../src/opsmapScheduledRun.js';
import {STAGE_ORIGIN,PRIMARY_ORIGIN} from '../src/stageScope.js';

const directory = new URL('../integrations/stage-fixed-master-clock/', import.meta.url);
const source = readFileSync(new URL('StageFixedMasterClock.js', directory), 'utf8');
const manifest = JSON.parse(readFileSync(new URL('appsscript.json', directory), 'utf8'));
const handler = 'opsmapStageFixedMasterClockTick';
const triggerId = '4034124084959907503';
const owner = 'stage-fixture@example.invalid';
const executorHash = createHash('sha256').update(owner).digest('hex');
const secret = 'stage-fixture-secret-never-used-outside-test';
const primaryKey='primary-fixture-secret-never-used-outside-test';
const tick = Date.parse('2026-11-13T15:02:00.000Z');
const url = STAGE_ORIGIN + OPSMAP_SCHEDULED_ROUTE;
const nightUrl = STAGE_ORIGIN + OPSMAP_WMS_NIGHT_SCHEDULED_ROUTE;
const profile='STAGE_HOURLY_WMS_V1';
const clockTrigger = (handlerName=handler,id=triggerId,source='CLOCK') => ({
  getHandlerFunction: () => handlerName,
  getUniqueId: () => id,
  getTriggerSource: () => source
});
const signedBytes = buffer => Array.from(buffer,byte => byte > 127 ? byte - 256 : byte);

function simulate({
  configured={enabled:true,triggerId,executorHash},key=secret,
  triggers=[clockTrigger()],event={triggerUid:triggerId},
  effectiveAccount=owner,time=tick,httpStatus=202,failFetch=false,properties=new Map(),lockAvailable=true
}={}) {
  const calls=[], logs=[];
  class ClockDate extends Date {
    constructor() { super(time); }
  }
  const context = vm.createContext({
    Date: ClockDate,
    PropertiesService: {
      getScriptProperties: () => ({
        setProperty:(name,value)=>properties.set(name,value),
        getProperty: name => (properties.get(name) ?? ({
          OPSMAP_STAGE_SYNC_DISPATCH_V1: configured && JSON.stringify(configured),
          OPSMAP_STAGE_SYNC_SCHEDULER_SECRET: key
        })[name])
      })
    },
    LockService:{getScriptLock:()=>({tryLock:()=>lockAvailable,releaseLock(){}})},
    ScriptApp: {TriggerSource:{CLOCK:'CLOCK'},getProjectTriggers:() => triggers},
    Session: {getEffectiveUser:() => ({getEmail:() => effectiveAccount})},
    Utilities: {
      DigestAlgorithm:{SHA_256:'SHA_256'}, Charset:{UTF_8:'UTF_8'},
      computeDigest: (algorithm,value) => {
        assert.equal(algorithm,'SHA_256');
        return signedBytes(createHash('sha256').update(value).digest());
      },
      computeHmacSha256Signature: (value,hmac) => signedBytes(createHmac('sha256',hmac).update(value).digest()),
      formatDate: (date,zone,pattern) => {
        assert.equal(pattern,'yyyy-MM-dd');
        return new Intl.DateTimeFormat('sv-SE',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).format(date);
      }
    },
    UrlFetchApp: {fetch: (target,options) => {
      calls.push({target,options});
      if (failFetch) throw Error(secret);
      return {getResponseCode:() => httpStatus};
    }},
    console: {log: value => logs.push(JSON.parse(value))}
  });
  vm.runInContext(source,context);
  context[handler](event);
  return {calls,logs,status:context.opsmapStageClockStatus};
}

test('one Stage-only CLOCK sends the receipt accepted by the existing verifier', () => {
  const {calls,logs}=simulate({effectiveAccount:'  STAGE-fixture@EXAMPLE.invalid  '});
  assert.equal(calls.length,1);
  const [{target,options}]=calls;
  assert.equal(target,url);
  assert.deepEqual(manifest.urlFetchWhitelist,[url,nightUrl,
    PRIMARY_ORIGIN+OPSMAP_SCHEDULED_ROUTE,PRIMARY_ORIGIN+OPSMAP_WMS_NIGHT_SCHEDULED_ROUTE,
    PRIMARY_ORIGIN+'/api/health',STAGE_ORIGIN+'/api/health']);
  assert.equal(options.method,'post');
  assert.equal(options.followRedirects,false);
  const receipt=JSON.parse(options.payload);
  assert.equal(receipt.date,'2026-11-14');
  const verified=verifyOpsmapScheduleReceipt(receipt,{secret,scheduleId:triggerId,executorHash,now:() => tick});
  assert.equal(verified.runId,logs[0].runId);
  assert.equal(logs[0].status,202);

  const sameSlot=JSON.parse(simulate({time:tick+60_000}).calls[0].options.payload);
  assert.equal(sameSlot.runId,receipt.runId);
  assert.notEqual(sameSlot.signature,receipt.signature);
  assert.throws(() => verifyOpsmapScheduleReceipt({...receipt,date:'2026-11-13'},{
    secret,scheduleId:triggerId,executorHash,now:() => tick
  }),/OPSMAP_SCHEDULE_RECEIPT/);
});

test('switching the existing clock profile signs one request for the primary origin',()=>{
  const now=Date.parse('2026-11-30T21:25:00.000Z');
  const properties=new Map([['OPSMAP_PRIMARY_CLOCK_SECRET',primaryKey]]);
  const {calls}=simulate({configured:{enabled:true,triggerId,executorHash,profile:'PRIMARY_HOURLY_WMS_V1'},time:now,properties});
  assert.equal(calls.length,1);
  assert.equal(calls[0].target,PRIMARY_ORIGIN+OPSMAP_SCHEDULED_ROUTE);
  const payload=JSON.parse(calls[0].options.payload);
  const config={secret:primaryKey,scheduleId:triggerId,executorHash,now:()=>now};
  assert.equal(verifyOpsmapScheduleReceipt(payload,{...config,audience:PRIMARY_ORIGIN}).audience,PRIMARY_ORIGIN);
  assert.throws(()=>verifyOpsmapScheduleReceipt(payload,config),/OPSMAP_SCHEDULE_RECEIPT/);
});

test('missing approval, manual invocation, duplicate triggers, Hub CLOCK and another executor cannot send', () => {
  const cases=[
    {configured:null},
    {configured:{enabled:false,triggerId,executorHash}},
    {event:null},
    {key:null},
    {event:{triggerUid:'999'}},
    {triggers:[clockTrigger(),clockTrigger(handler,'999')]},
    {triggers:[clockTrigger('hubProductionMapAutoTick')]},
    {triggers:[clockTrigger(handler,triggerId,'SPREADSHEETS')]},
    {effectiveAccount:'another@example.invalid'}
  ];
  for (const options of cases) assert.equal(simulate(options).calls.length,0);
});

test('a failed send is logged once without returning a key, principal or payload', () => {
  const {calls,logs}=simulate({failFetch:true});
  assert.equal(calls.length,1);
  assert.equal(logs[0].error,'OPSMAP_SCHEDULE_DISPATCH_FAILED');
  assert.ok(!JSON.stringify(logs).includes(secret));
  assert.ok(!JSON.stringify(logs).includes(executorHash));
  const rejected=simulate({httpStatus:403});
  assert.equal(rejected.calls.length,1);
  assert.equal(rejected.logs[0].status,403);
  assert.ok(!('signature' in rejected.logs[0]));
});

test('experimental hourly Stage clock sends only 06 daily and 20/21 purpose-bound WMS signals',()=>{
  const configured={enabled:true,triggerId,executorHash,profile};
  const timeAt=hours=>Date.parse('2026-11-24T'+hours+'+09:00');
  for(const inactive of ['05:59:59','07:00:00','14:30:00','19:59:59','22:00:00']){
    assert.equal(simulate({configured,time:timeAt(inactive)}).calls.length,0);
  }
  for(const [at,target,purpose] of [['06:34:00',url,false],['20:33:00',nightUrl,true],['21:35:00',nightUrl,true]]){
    const time=timeAt(at);
    const {calls}=simulate({configured,time});
    assert.equal(calls.length,1);
    const [{target:actual,options}]=calls;
    assert.equal(actual,target);
    const receipt=JSON.parse(options.payload);
    const opts={secret,scheduleId:triggerId,executorHash,now:()=>time,night:purpose};
    assert.equal(verifyOpsmapScheduleReceipt(receipt,opts).runId,receipt.runId);
    assert.throws(()=>verifyOpsmapScheduleReceipt(receipt,{...opts,night:!purpose}),/OPSMAP_SCHEDULE_RECEIPT/);
  }
});

test('script lock and accepted hour/purpose marker avoid repeated signed calls',()=>{
  const configured={enabled:true,triggerId,executorHash,profile};
  const cache=new Map();
  const time=Date.parse('2026-11-24T20:20:00+09:00');
  const opts={configured,time,properties:cache};
  assert.equal(simulate({...opts,lockAvailable:false}).calls.length,0);
  const failed=simulate({...opts,httpStatus:503});
  const accepted=simulate({...opts,time:time+60_000});
  assert.equal(failed.calls.length,1);
  assert.equal(accepted.calls.length,1);
  assert.equal(failed.logs[0].runId,accepted.logs[0].runId);
  assert.equal(simulate({...opts,time:time+120_000}).calls.length,0);
  assert.equal(simulate({...opts,time:time+3600_000}).calls.length,1,'next hour can wake the same server checkpoint');
  assert.equal(simulate({...opts,time:time+3600_000+60000}).calls.length,0);
});

test('status reads a single Stage CLOCK identity without exposing executor or credentials',()=>{
  const configured={enabled:false,triggerId,executorHash,profile};
  const {status,calls}=simulate({configured});
  const data=JSON.parse(JSON.stringify(status()));
  assert.deepEqual(data,{enabled:false,profile,triggerCount:1,clockTriggerId:triggerId,
    triggerMatched:true,executorMatched:true,secretConfigured:true});
  assert.equal(calls.length,0);
  assert(!JSON.stringify(data).includes(executorHash));
  assert(!JSON.stringify(data).includes(secret));
});

test('승인된 상태점검에서 미접수 일일 요청만 한 회차에서 보완한다',()=>{
 const app=source+'\n'+['PrimaryHealthClock','OpsmapCollectorKeepalive'].map(n=>readFileSync(new URL(n+'.js',directory),'utf8')).join('\n');
 for(const mode of ['ok','accepted','ack','complete','busy','invalid','user','multiple','unready','past','early','later','missing','rate','lost','absent','future','first429','denied','delay','normal','outage']){
  const now=Date.parse((mode==='past'?'2026-12-18':'2026-12-19')+'T06:'+(mode==='early'?'38':mode==='later'?'58':'48')+':55+09:00');
  const id='5885',health='opsmapPrimaryHealthClockTick',sent=[];
  const values=new Map(Object.entries({
    OPSMAP_STAGE_SYNC_DISPATCH_V1:JSON.stringify({enabled:true,profile:'PRIMARY_HOURLY_WMS_V1',triggerId,executorHash}),
    OPSMAP_PRIMARY_CLOCK_SECRET:primaryKey,OPSMAP_PRIMARY_COLLECTOR_CLOCK_V1:'1',OPSMAP_PRIMARY_COLLECTOR_WAKE_V1:'1',
    OPSMAP_PRIMARY_HEALTH_TRIGGER_ID:id
  }));
  if(!['absent','first429','denied','delay','normal','outage'].includes(mode))values.set('OPSMAP_DAILY_UNCONFIRMED_V1',String(now+(mode==='future'?50000:mode==='past'||mode==='early'||mode==='later'?86400000:-10000)));
  if(mode==='ack')values.set('OPSMAP_PRIMARY_CLOCK_ACK_DAILY',String(Math.floor(now/3600000)));
  const lock=()=>({tryLock:()=>mode!=='busy',releaseLock(){}});
  const ctx=vm.createContext({
   Date:class extends Date{constructor(){super(now);}static now(){return now;}},
   LockService:{getUserLock:lock,getScriptLock:lock},
   PropertiesService:{getScriptProperties:()=>({getProperty:k=>values.get(k),setProperty:(k,v)=>values.set(k,v),deleteProperty:k=>values.delete(k)})},
   ScriptApp:{TriggerSource:{CLOCK:'CLOCK'},getProjectTriggers:()=>[clockTrigger(health,id),...(mode==='missing'?[]:[clockTrigger()]),...(mode==='multiple'?[clockTrigger(health,id)]:[])]},
   Session:{getEffectiveUser:()=>({getEmail:()=>mode==='user'?'':owner})},
   Utilities:{DigestAlgorithm:{SHA_256:'sha256'},Charset:{UTF_8:'utf8'},formatDate:()=> '2026-12-19',sleep(){},
    computeDigest:(_,v)=>[...createHash('sha256').update(v).digest()],
    computeHmacSha256Signature:(v,k)=>[...createHmac('sha256',k).update(v).digest()]},
   UrlFetchApp:{fetch(u,o){
     if(o.method==='get')return {getResponseCode:()=>mode==='unready'?429:200,getContentText:()=>JSON.stringify({ok:true,scope:'collector',...(['accepted','complete'].includes(mode)?{dailyQueue:{pending:mode==='accepted'}}:{})})};
     sent.push({u,p:JSON.parse(o.payload)});
     if(mode==='lost'||mode==='outage'&&sent.length<3)throw Error('lost');
     if(['first429','denied','delay'].includes(mode)&&sent.length===1)return {getResponseCode:()=>mode==='denied'?403:429,getAllHeaders:()=>mode==='delay'?{'Retry-After':'1800'}:{}};
     return {getResponseCode:()=>mode==='rate'?429:202,getContentText:()=>JSON.stringify({state:'ACCEPTED',runId:sent.at(-1).p.runId,expiresAt:now+3600000})};
   }},console:{log(){}}
  });
  vm.runInContext(app,ctx);
  if(['first429','denied','delay','normal','outage'].includes(mode)){
    const initial=now-180000;
    ctx.Date=class extends Date{constructor(){super(initial);}static now(){return initial;}};
    ctx[handler]({triggerUid:triggerId});
    ctx.Date=class extends Date{constructor(ms=now){super(ms);}static now(){return now;}};
  }
  for(let i=0;i<2;i++)ctx[health]({triggerUid:mode==='invalid'?'1':id});
  assert.equal(sent.length,mode==='first429'?2:mode==='outage'?3:['ok','rate','lost','denied','normal','delay'].includes(mode)?1:0,mode);
  for(const {u,p} of sent){
    assert.equal(u,url);
    const checked=verifyOpsmapScheduleReceipt(p,{secret:primaryKey,scheduleId:triggerId,executorHash,now:()=>now,audience:PRIMARY_ORIGIN,allowDailyRetry:true});
    assert.equal(checked.runId,sent[0].p.runId);
  }
 }
});

function retryHarness(start,after,scenario='normal'){
 const app=source+'\n'+['PrimaryHealthClock','OpsmapCollectorKeepalive'].map(n=>readFileSync(new URL(n+'.js',directory),'utf8')).join('\n');
 const id='5890',health='opsmapPrimaryHealthClockTick',requests=[],messages=[];
 const instant=hhmm=>Date.parse('2026-12-21T'+hhmm+':00+09:00');
 const flags=new Map(Object.entries({OPSMAP_STAGE_SYNC_DISPATCH_V1:JSON.stringify({
   enabled:true,profile:'PRIMARY_HOURLY_WMS_V1',triggerId,executorHash}),
   OPSMAP_PRIMARY_CLOCK_SECRET:primaryKey,OPSMAP_PRIMARY_COLLECTOR_CLOCK_V1:'1',
   OPSMAP_PRIMARY_COLLECTOR_WAKE_V1:'1',OPSMAP_PRIMARY_HEALTH_TRIGGER_ID:id}));
 let now=instant(start),healthCalls=0,available=true,inFlight;
 const props={getProperty:k=>flags.get(k),setProperty:(k,v)=>flags.set(k,v),deleteProperty:k=>flags.delete(k)};
 const lock=()=>({tryLock:()=>true,releaseLock(){}});
 const ctx=vm.createContext({
   Date:class extends Date{constructor(ms=now){super(ms);}static now(){return now;}},
   LockService:{getUserLock:lock,getScriptLock:lock},PropertiesService:{getScriptProperties:()=>props},
   ScriptApp:{TriggerSource:{CLOCK:'CLOCK'},getProjectTriggers:()=>[clockTrigger(health,id),clockTrigger()]},
   Session:{getEffectiveUser:()=>({getEmail:()=>owner})},
   Utilities:{DigestAlgorithm:{SHA_256:'sha256'},Charset:{UTF_8:'utf8'},formatDate:()=> '2026-12-21',sleep(){},
    computeDigest:(_,v)=>[...createHash('sha256').update(v).digest()],
    computeHmacSha256Signature:(v,k)=>[...createHmac('sha256',k).update(v).digest()]},
   UrlFetchApp:{fetch(url,o){
     if(o.method==='get'){
       healthCalls++;
       if(!available)throw Error('unreachable');
       return {getResponseCode:()=>200,getContentText:()=>JSON.stringify({ok:true,scope:'collector',dailyQueue:inFlight})};
     }
     requests.push(JSON.parse(o.payload));
     if(requests.length===1){
       if(scenario==='lost')throw Error('network');
       if(scenario==='interrupted')return {getResponseCode(){throw Error('interrupted')}};
       return {getResponseCode:()=>429,getAllHeaders:()=>({'Retry-After':after})};
     }
     return {getResponseCode:()=>scenario==='retry429'?429:202,getContentText:()=>JSON.stringify({
       state:'ACCEPTED',runId:requests.at(-1).runId,expiresAt:instant(start)+10800000})};
   }},console:{log(s){messages.push(JSON.parse(s).queue)}}
 });
 vm.runInContext(app,ctx);
 const initial=()=>ctx[handler]({triggerUid:triggerId});
 initial();
 return {requests,initial,messages,flags,instant,healthCalls:()=>healthCalls,
   tick(t,live=true,queue){now=instant(t);available=live;inFlight=queue;ctx[health]({triggerUid:id});},
   verify:(p,options={})=>verifyOpsmapScheduleReceipt(p,{secret:primaryKey,scheduleId:triggerId,executorHash,
     now:()=>now,audience:PRIMARY_ORIGIN,allowDailyRetry:true,...options})};
}

test('06:13 429, 일시 휴면 및 복구 후 기존 상태점검으로 한 번만 전송',()=>{
 const h=retryHarness('06:13','120');
 h.initial();h.tick('06:19',false);h.tick('06:29',false);h.tick('06:39');h.tick('06:39');h.tick('06:49');
 assert.equal(h.requests.length,2);
 assert.equal(h.verify(h.requests[1]).runId,h.requests[0].runId);
 assert.throws(()=>h.verify(h.requests[0]));
});

test('06:55 거절 후 07시의 새 서명만 허용, 원래 회차·만료 유지와 중복 수신 차단',async()=>{
 const h=retryHarness('06:55','600');
 h.tick('06:59');
 assert.equal(h.requests.length,1);
 h.tick('07:09');
 const [first,next]=h.requests;
 assert.equal(h.requests.length,2);
 const verified=h.verify(next);
 assert.equal(verified.runId,first.runId);
 assert.equal(verified.issuedAt,first.issuedAt);
 assert.equal(verified.slot,first.slot);
 assert.throws(()=>h.verify({...next,retryAt:next.retryAt-1}));
 assert.throws(()=>h.verify({...next,signature:first.signature}));
 assert.throws(()=>h.verify(next,{night:true}));
 assert.throws(()=>h.verify(next,{allowDailyRetry:false}));
 const {createStageScheduledJobs}=await import('../src/stageScheduledJobs.js');
 let entry=null,writes=0;
 const store={async read(){return {value:entry,sha:null}},async write(_,next){entry=next;writes++}};
 const open=()=>createStageScheduledJobs({store,secret:primaryKey,now:()=>h.instant('07:09'),execute:async()=>{},log(){}});
 for(let i=0;i<2;i++)await open().accept(verified,['fixed'],{capAtIssue:true,includeExpiry:true});
 assert.equal(writes,1);
 assert.equal(entry.expiresAt,h.instant('06:55')+10800000);
 h.tick('07:16');
 assert.throws(()=>h.verify(next));
});

test('응답 유실과 상태 확인 장애가 겹쳐도 접수된 작업은 다시 보내지 않는다',()=>{
 const h=retryHarness('06:59','0','lost');
 h.tick('07:01',false);
 const expiry=h.instant('06:59')+10800000;
 h.tick('07:11',true,{pending:true,started:true,expiresAt:expiry});
 h.tick('07:21',true,{pending:false,started:true,expiresAt:expiry});
 assert.equal(h.requests.length,1);
 assert.ok(h.messages.includes('STARTED')&&h.messages.includes('STOPPED'));
 assert.equal(h.flags.has('OPSMAP_PRIMARY_COLLECTOR_DAILY_EXPIRY_V1'),false);
});

test('전송 뒤 실행 강제 종료 시 요청 전 보존한 시각으로 미접수 회차만 이어간다',()=>{
 const h=retryHarness('06:55','0','interrupted');
 h.tick('06:59');
 assert.equal(h.requests.length,1);
 h.tick('07:09');
 assert.equal(h.requests.length,2);
 assert.equal(h.verify(h.requests[1]).runId,h.requests[0].runId);
});

test('공급자 지정 대기시간 초과 또는 전체 장애 시 재검토 상태 보존, 무료 기동 연장 없음',()=>{
 for(const delay of ['1800','invalid','0']){
   const h=retryHarness('06:55',delay);
   h.tick('07:09',delay!=='0');
   const calls=h.healthCalls();
   h.tick('07:19');
   assert.equal(h.healthCalls(),calls);
   assert.equal(h.requests.length,1);
   assert.equal(JSON.parse(h.flags.get('OPSMAP_DAILY_UNCONFIRMED_V1')).held,true);
   if(delay==='0')assert.ok(h.messages.includes('RETRY_WINDOW_EXPIRED'));
 }
 const h=retryHarness('06:55','0','retry429');
 h.tick('07:00');h.tick('07:10');
 assert.equal(h.requests.length,2);
 assert.equal(JSON.parse(h.flags.get('OPSMAP_DAILY_UNCONFIRMED_V1')).held,true);
});
