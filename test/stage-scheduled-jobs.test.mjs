import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {PRIMARY_ORIGIN} from '../src/stageScope.js';
import test from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import {createStageScheduledJobs,signStageScheduledTask,stageSyncHeadroom,verifyStageScheduledTask,stageWmsNightDate,stageWmsNightWindow} from '../src/stageScheduledJobs.js';

const start=Date.parse('2026-11-23T21:33:00Z');
const MiB=1024*1024;
const secret='synthetic-schedule-test-secret-00000';
const receipt={date:'2026-11-24',runId:'0'.repeat(64),issuedAt:new Date(start).toISOString()};
const memory=bytes=>({bytes:bytes*MiB,limit:512*MiB,measured:'synthetic'});

function fixture(fileName='fixed-master-daily-v1/jobs-2026-11-24.json'){
  let value=null,version=0;
  const store={
    async read(file){
      assert.equal(file,fileName);
      return {value:structuredClone(value),sha:value?version:null};
    },
    async write(file,next,expected){
      assert.equal(file,fileName);
      if(expected!==(value?version:null))throw Object.assign(Error('CAS conflict'),{code:'FIXED_STORE_CONFLICT'});
      version++;
      value=structuredClone(next);
    }
  };
  return {store,inspect:()=>value,tamper:()=>{value.jobs[0].state='PUBLISHED';}};
}

test('December 12 window repair runs once on restart, only in the signed morning lease window',async()=>{
  const date='2026-12-12',issued=Date.parse(date+'T06:13:48+09:00'),error='NATIONAL_REGISTRY_INCREMENTAL_WINDOW_INCOMPLETE';
  for(const mode of ['ready','expired','not-approved','unverified-fixed','unverified-dispatch','already-published','wrong-slot','second-failure']){
    const original={date,runId:receipt.runId,version:2,origin:'APPS_SCRIPT_TIME_TRIGGER',audience:PRIMARY_ORIGIN,
      issuedAt:new Date(issued).toISOString(),slot:Math.floor(issued/3600_000)+(mode==='wrong-slot'?1:0)};
    const {store,inspect}=fixture('fixed-master-daily-v1/primary-jobs-'+date+'.json'),calls=[];
    let time=issued;
    const open=approved=>createStageScheduledJobs({store,secret,namespace:'primary-jobs',recoverInterruptedJobs:true,
      allowWindowRecovery:approved,now:()=>time,measure:async()=>memory(180),log(){},
      readNationalCompletion:async()=>approved&&mode==='already-published'?{state:'PUBLISHED',checkedAt:new Date(issued).toISOString()}:null,
      async execute({receipt:received,kind,nationalRetry}){
        assert.deepEqual(received,original);calls.push([kind,nationalRetry]);
        if(kind==='national'&&(!nationalRetry||mode==='second-failure'))return {state:'FAILED',error};
        if(kind==='fixed'&&mode==='unverified-fixed'||kind==='recent'&&mode==='unverified-dispatch')return {state:'SOURCE_UNAVAILABLE'};
        return {state:'PUBLISHED'};
      }});
    const first=open(false);
    await first.accept(original,['recent','fixed','national','postal']);
    for(let n=0;n<4;n++)await first.drain();
    assert.equal(calls.length,4);
    time+=mode==='expired'?3*3600_000:3600_000;
    const restarted=open(mode!=='not-approved');
    await restarted.drain();
    assert.deepEqual(await open(mode!=='not-approved').drain(),{done:true});
    const retry=mode==='ready'||mode==='second-failure';
    assert.deepEqual(calls.slice(4),retry?[['national',true]]:[]);
    assert.deepEqual(inspect().jobs.map(j=>j.attempts),[1,1,retry?2:1,1]);
    assert.equal(inspect().lease,null);
  }
});

test('the signed incident reopens only national once after the completed production plan',async()=>{
  const time=Date.parse('2026-12-02T21:13:00Z');
  const original={date:'2026-12-03',runId:receipt.runId,issuedAt:new Date(time).toISOString()};
  const {store,inspect}=fixture('fixed-master-daily-v1/primary-jobs-2026-12-03.json'), calls=[];
  let highMemory=false;
  const jobs=createStageScheduledJobs({store,secret,namespace:'primary-jobs',now:()=>time,
    measure:async()=>memory(highMemory?340:260),log(){},async execute({receipt,kind,nationalRetry}){
      assert.deepEqual(receipt,original);
      calls.push([kind,nationalRetry]);
      return kind==='national'&&!nationalRetry?{state:'FAILED',error:'NATIONAL_REGISTRY_CENTER_INCOMPLETE'}:{state:'VERIFIED_NOOP'};
    }});
  await jobs.accept(original,['fixed','national','wms']);
  for(let i=0;i<3;i++)await jobs.drain();
  highMemory=true;
  assert.equal((await jobs.drain()).nextAt,time+60_000);
  assert.equal(calls.length,3);
  highMemory=false;
  await jobs.drain();
  assert.deepEqual(await jobs.drain(),{done:true});
  assert.deepEqual(calls,[['fixed',false],['national',false],['wms',false],['national',true]]);
  assert.deepEqual(inspect().jobs.map(job=>job.attempts),[1,2,1]);
  const intent={receipt:original,scheduledKind:'national',nationalRetry:true};
  assert.throws(()=>verifyStageScheduledTask({...intent,taskProof:signStageScheduledTask(original,'national',secret)},secret,()=>time),/TASK_AUTH/);
  assert.deepEqual(verifyStageScheduledTask({...intent,taskProof:signStageScheduledTask(original,'national',secret,true)},secret,()=>time),original);
});

test('open dispatch pending preserves independent work and defers postal without retrying verified jobs',async()=>{
  const {store,inspect}=fixture(),calls=[];
  const error='NATIONAL_REGISTRY_DISPATCH_DAY_PENDING';
  const jobs=createStageScheduledJobs({store,secret,requireCoherentPublication:true,now:()=>start,measure:async()=>memory(200),log(){},
    async execute({kind}){
      calls.push(kind);
      return kind==='national'?{state:'SOURCE_UNAVAILABLE',error}:{state:'PUBLISHED'};
    }});
  await jobs.accept(receipt,['fixed','national','postal','wms','recent-orders','recent-delivery']);
  for(let step=0;step<8;step++)if((await jobs.drain()).done)break;
  assert.deepEqual(calls,['fixed','national','wms','recent-orders','recent-delivery']);
  const postal=inspect().jobs.find(j=>j.kind==='postal');
  assert.equal(postal.state,'SKIPPED');
  assert.equal(postal.error,error);
});
test('observed national source count drift delays its postal dependency while WMS proceeds',async()=>{
  const {store,inspect}=fixture(),calls=[];
  let time=start;
  const jobs=createStageScheduledJobs({store,secret,now:()=>time,measure:async()=>memory(260),log(){},
    async execute({kind,nationalRetry}){
      calls.push([kind,nationalRetry]);
      return kind==='national'?{state:'FAILED',error:'NATIONAL_REGISTRY_CENTER_TOTAL_DRIFT'}:{state:'PUBLISHED'};
    }});
  await jobs.accept(receipt,['national','wms','postal']);
  await jobs.drain();
  await jobs.drain();
  assert.equal((await jobs.drain()).nextAt,start+60_000);
  time+=60_000;
  await jobs.drain();
  await jobs.drain();
  assert.deepEqual(await jobs.drain(),{done:true});
  assert.deepEqual(calls,[['national',false],['wms',false],['national',true],['postal',false]]);
  assert.deepEqual(inspect().jobs.map(job=>[job.state,job.attempts]),[['FAILED',2],['PUBLISHED',1],['PUBLISHED',1]]);
});

test('an expired primary queue reconciles the verified registry and merges delivery checkpoints without source retries',async()=>{
  const {store,inspect}=fixture('fixed-master-daily-v1/primary-jobs-2026-11-24.json');
  let clock=start;
  const calls=[];
  const options={store,secret,namespace:'primary-jobs',now:()=>clock,measure:async()=>memory(268),log(){}};
  const first=createStageScheduledJobs({...options,async execute({kind}){
    if(['national','recent-delivery'].includes(kind))return {state:'FAILED',error:'OPSMAP_JOBS_MEMORY_GUARD'};
    return {state:'PUBLISHED'};
  }});
  await first.accept(receipt,['fixed','national','recent-delivery','wms']);
  for(let step=0;step<4;step++)await first.drain();
  clock+=60_000;
  await first.drain();
  clock=start+16*3600_000;
  const resumed=createStageScheduledJobs({...options,allowDeliveryCheckpointRecovery:true,
    readNationalCompletion:async value=>value.runId===receipt.runId?{
      state:'VERIFIED_NOOP',checkedAt:new Date(start+1_000).toISOString(),version:'c'.repeat(64)
    }:null,
    async execute({kind,checkpointOnly}){
      calls.push([kind,checkpointOnly]);
      return {state:'PUBLISHED'};
    }});
  await resumed.drain();
  await resumed.drain();
  assert.deepEqual(await resumed.drain(),{done:true});
  assert.deepEqual(calls,[['recent-delivery',true]]);
  assert.deepEqual(inspect().jobs.map(job=>[job.kind,job.state,job.attempts]),[
    ['fixed','PUBLISHED',1],['national','VERIFIED_NOOP',1],['recent-delivery','PUBLISHED',2],['wms','PUBLISHED',1]
  ]);
  const task={receipt,scheduledKind:'recent-delivery',checkpointOnly:true};
  assert.throws(()=>verifyStageScheduledTask({...task,taskProof:signStageScheduledTask(receipt,task.scheduledKind,secret)},
    secret,()=>clock),/TASK_AUTH/);
  assert.deepEqual(verifyStageScheduledTask({...task,taskProof:signStageScheduledTask(receipt,task.scheduledKind,secret,false,true)},
    secret,()=>clock),receipt);
});

test('incident postal rebind is signed, follows a published national retry and only runs once',async()=>{
  const time=Date.parse('2026-12-02T21:13:00Z');
  const original={date:'2026-12-03',runId:receipt.runId,issuedAt:new Date(time).toISOString()};
  const {store,inspect}=fixture('fixed-master-daily-v1/primary-jobs-2026-12-03.json'), calls=[];
  const jobs=createStageScheduledJobs({store,secret,namespace:'primary-jobs',now:()=>time,
    measure:async()=>memory(260),log(){},async execute({kind,nationalRetry,postalRebind}){
      calls.push([kind,nationalRetry,postalRebind]);
      if(kind==='national'&&!nationalRetry)return {state:'FAILED',error:'NATIONAL_REGISTRY_CENTER_INCOMPLETE'};
      return {state:nationalRetry||postalRebind?'PUBLISHED':'VERIFIED_NOOP'};
    }});
  await jobs.accept(original,['national','postal','wms']);
  for(let i=0;i<5;i++)await jobs.drain();
  assert.deepEqual(await jobs.drain(),{done:true});
  assert.deepEqual(calls,[['national',false,false],['postal',false,false],['wms',false,false],
    ['national',true,false],['postal',false,true]]);
  assert.deepEqual(inspect().jobs.map(job=>job.attempts),[2,2,1]);
  const intent={receipt:original,scheduledKind:'postal',postalRebind:true};
  assert.throws(()=>verifyStageScheduledTask({...intent,taskProof:signStageScheduledTask(original,'postal',secret)},secret,()=>time),/TASK_AUTH/);
  assert.deepEqual(verifyStageScheduledTask({...intent,taskProof:signStageScheduledTask(original,'postal',secret,true)},secret,()=>time),original);
  assert.throws(()=>verifyStageScheduledTask({...intent,receipt,taskProof:signStageScheduledTask(receipt,'postal',secret,true)},secret,()=>start),/TASK_AUTH/);
});

test('a concurrent overnight archive write does not abort the running worker or replay its reads',async()=>{
  const {store:backing}=fixture(),logs=[];
  let running=false,conflict=false,calls=0;
  const store={...backing,async write(file,value,sha){
    if(running&&value.lease&&!conflict){
      conflict=true;
      throw Object.assign(Error('simulated branch contention'),{code:'FIXED_STORE_CONFLICT'});
    }
    return backing.write(file,value,sha);
  }};
  const jobs=createStageScheduledJobs({store,secret,now:()=>start+Number(running),intervalMs:1,
    measure:async()=>memory(272),log:line=>logs.push(JSON.parse(line)),async execute({signal}){
      running=true;
      calls++;
      await delay(300,undefined,{signal});
      assert.equal(signal.aborted,false);
      return {state:'PUBLISHED'};
    }});
  await jobs.accept(receipt,['recent']);
  await jobs.drain();
  assert.equal(calls,1);
  assert.ok(logs.some(row=>row.state==='CHECKPOINT_RETRY'&&row.error==='FIXED_STORE_CONFLICT'));
  assert.ok(logs.some(row=>row.state==='PUBLISHED'));
});

test('a lost recent worker restarts once after other work, while a second OOM is terminal',async()=>{
  const {store,inspect}=fixture();
  let clock=start,release,entered;
  const started=new Promise(resolve=>{entered=resolve;});
  const options={store,secret,now:()=>clock,measure:async()=>memory(272),log(){}};
  const first=createStageScheduledJobs({...options,async execute(){
    entered();
    await new Promise(resolve=>{release=resolve;});
    return {state:'PUBLISHED'};
  }});
  await first.accept(receipt,['recent-delivery','fixed']);
  const abandoned=first.drain();
  await started;
  clock+=91_000;
  const opened=[];
  const resumed=createStageScheduledJobs({...options,async execute({kind}){
    opened.push(kind);
    return kind==='fixed'?{state:'PUBLISHED'}:{state:'FAILED',error:'OPSMAP_WORKER_CGROUP_OOM'};
  }});
  await resumed.drain();
  await resumed.drain();
  assert.deepEqual(opened,['fixed']);
  clock+=60_000;
  await resumed.drain();
  assert.deepEqual(await resumed.drain(),{done:true});
  assert.deepEqual(opened,['fixed','recent-delivery']);
  assert.deepEqual(inspect().jobs.map(({state,attempts})=>[state,attempts]),[['FAILED',2],['PUBLISHED',1]]);
  release();
  await assert.rejects(abandoned,/LEASE_LOST/);
});

test('checkpoint acceptance survives restart and resumes pending jobs without replaying a spent source budget',async()=>{
  const {store,inspect}=fixture();
  let clock=start,releaseInterrupted;
  const opened=[];
  let entered;
  const started=new Promise(resolve=>{entered=resolve;});
  const setup={store,secret,now:()=>clock,measure:async()=>memory(272),log(){}};
  const first=createStageScheduledJobs({...setup,async execute({kind}){
    opened.push(kind);
    if(kind==='fixed'){
      entered();
      await new Promise(resolve=>{releaseInterrupted=resolve;});
    }
    return {state:'PUBLISHED'};
  }});
  const duplicate=createStageScheduledJobs({...setup,execute:()=>assert.fail('unclaimed duplicate')});
  const plan=['recent','fixed','national','wms'];
  await Promise.all([first.accept(receipt,plan),duplicate.accept(receipt,plan)]);
  await duplicate.accept(receipt,['recent']);
  await first.drain();
  const abandoned=first.drain();
  await started;
  await assert.rejects(duplicate.accept({...receipt,runId:'1'.repeat(64)},['fixed']),/CONFLICT/);
  assert.equal(inspect().jobs[1].state,'RUNNING');
  assert.ok((await duplicate.drain()).nextAt>clock);
  clock+=91_000;
  const resumed=createStageScheduledJobs({...setup,async execute({kind}){
    opened.push(kind);
    return {state:'VERIFIED_NOOP'};
  }});
  await resumed.drain();
  await resumed.drain();
  await resumed.drain();
  assert.deepEqual(opened,['recent','fixed','national','wms']);
  assert.deepEqual(inspect().jobs.map(job=>job.state),['PUBLISHED','INTERRUPTED','VERIFIED_NOOP','VERIFIED_NOOP']);
  assert.deepEqual(await resumed.drain(),{done:true});
  releaseInterrupted();
  await assert.rejects(abandoned,/LEASE_LOST/);
  assert.equal(inspect().jobs[1].state,'INTERRUPTED');
});

test('high cgroup memory defers the pending job before any source runs and the meter uses total headroom',async()=>{
  const {store,inspect}=fixture();
  let bytes=350,executed=0;
  const jobs=createStageScheduledJobs({store,secret,now:()=>start,measure:async()=>memory(bytes),log(){},
    async execute(){executed++;return {state:'PUBLISHED'};}});
  assert.equal(stageSyncHeadroom(memory(350)),false);
  assert.equal(stageSyncHeadroom({...memory(200),measured:'web-rss'}),false);
  assert.equal(stageSyncHeadroom(memory(450),true),true);
  assert.equal(stageSyncHeadroom(memory(470),true),false);
  await jobs.accept(receipt,['recent']);
  assert.ok((await jobs.drain()).nextAt>start);
  assert.equal(executed,0);
  assert.equal(inspect().jobs[0].state,'PENDING');
  bytes=296;
  await jobs.drain();
  assert.equal(executed,1);
  assert.equal(inspect().jobs[0].state,'PUBLISHED');
});

test('a missing CAS response and transient lease readback failure start the exact worker only once',async()=>{
  const backing=fixture();
  let failNextRead=false, lostWrite=false, calls=0;
  const store={
    async write(file,value,sha){
      await backing.store.write(file,value,sha);
      if(value.lease&&!lostWrite){
        lostWrite=true;
        failNextRead=true;
        throw Object.assign(Error(),{code:'FIXED_STORE_NETWORK'});
      }
    },
    async read(file){
      if(failNextRead){
        failNextRead=false;
        assert.equal(calls,0);
        throw Object.assign(Error(),{code:'FIXED_STORE_READ'});
      }
      return backing.store.read(file);
    }
  };
  const jobs=createStageScheduledJobs({store,secret,now:()=>start,measure:async()=>memory(272),log(){},
    async execute({receipt:received,kind}){
      assert.equal(received.runId,receipt.runId);
      assert.equal(kind,'recent');
      calls++;
      return {state:'PUBLISHED'};
    }});
  await jobs.accept(receipt,['recent']);
  await jobs.drain();
  assert.equal(backing.inspect().jobs[0].state,'PUBLISHED');
  assert.deepEqual(await jobs.drain(),{done:true});
  assert.equal(calls,1);
});

for(const lostCompletionResponse of [false,true]){
  test('a completed postal job survives a '+(lostCompletionResponse?'lost CAS response and transient':'stale')+' readback without replay',async()=>{
    const backing=fixture();
    let previousRead=null,calls=0,completionWrites=0;
    const logs=[];
    const store={
      async write(file,value,sha){
        if(value.jobs[0].state!=='PUBLISHED')return backing.store.write(file,value,sha);
        completionWrites++;
        previousRead=await backing.store.read(file);
        await backing.store.write(file,value,sha);
        if(lostCompletionResponse)throw Object.assign(Error(),{code:'FIXED_STORE_NETWORK'});
      },
      async read(file){
        if(!previousRead)return backing.store.read(file);
        const stale=previousRead;
        previousRead=null;
        if(lostCompletionResponse)throw Object.assign(Error(),{code:'FIXED_STORE_READ'});
        return stale;
      }
    };
    const setup={store,secret,now:()=>start,measure:async()=>memory(272),log:value=>logs.push(JSON.parse(value))};
    const jobs=createStageScheduledJobs({...setup,async execute(){calls++;return {state:'PUBLISHED'};}});
    await jobs.accept(receipt,['postal']);
    await jobs.drain();
    const resumed=createStageScheduledJobs({...setup,execute:()=>assert.fail('published job reexecuted')});
    assert.deepEqual(await resumed.drain(),{done:true});
    assert.equal(calls,1);
    assert.equal(completionWrites,1);
    assert.equal(backing.inspect().lease,null);
    assert.equal(backing.inspect().jobs[0].state,'PUBLISHED');
    assert.equal(logs.at(-1).state,'PUBLISHED');
  });
}

test('a valid but different signed completion does not confirm the local result',async()=>{
  const backing=fixture(),logs=[];
  const store={...backing.store,async write(file,value,sha){
    if(value.jobs[0].state==='PUBLISHED'){
      const {proof,...body}=value;
      const replacement={...body,jobs:[{...body.jobs[0],finishedAt:body.jobs[0].finishedAt+1}]};
      value={...replacement,proof:createHmac('sha256',secret).update('opsmap-stage-jobs-v1\0')
        .update(JSON.stringify(replacement)).digest('hex')};
    }
    await backing.store.write(file,value,sha);
  }};
  const jobs=createStageScheduledJobs({store,secret,now:()=>start,measure:async()=>memory(272),
    log:value=>logs.push(JSON.parse(value)),execute:async()=>({state:'PUBLISHED'})});
  await jobs.accept(receipt,['postal']);
  await assert.rejects(jobs.drain(),{code:'OPSMAP_JOBS_RESULT_READBACK'});
  assert.equal(logs.some(entry=>entry.state==='PUBLISHED'),false);
  assert.deepEqual(await jobs.drain(),{done:true});
});

test('scheduled job records combined memory at start, sampled peak and end without any extra source call',async()=>{
  const {store,inspect}=fixture();
  let releaseJob;
  const sampled=new Promise(resolve=>{releaseJob=resolve;});
  const readings=[280,410,262];
  const logs=[];
  let calls=0;
  const jobs=createStageScheduledJobs({store,secret,now:()=>start,intervalMs:1,
    async measure(){
      const value=readings.shift();
      if(value===410)releaseJob();
      return memory(value);
    },
    log(value){logs.push(JSON.parse(value));},
    async execute(){
      calls++;
      const deadline=setTimeout(()=>releaseJob(),1000);
      try {await sampled;} finally {clearTimeout(deadline);}
      return {state:'VERIFIED_NOOP'};
    }});
  await jobs.accept(receipt,['wms']);
  await jobs.drain();
  const job=inspect().jobs[0];
  assert.equal(job.state,'VERIFIED_NOOP');
  assert.equal(calls,1);
  assert.deepEqual(job.memory,{measured:'synthetic',limitBytes:512*MiB,startBytes:280*MiB,
    peakSampledBytes:410*MiB,endBytes:262*MiB,samples:3,sampleIntervalMs:2000});
  assert.deepEqual(logs.at(-1).memory,job.memory);
});

test('private checkpoint mutation and task kind or receipt tampering fail closed',async()=>{
  const {store,tamper}=fixture();
  const jobs=createStageScheduledJobs({store,secret,now:()=>start,log(){},execute:()=>assert.fail()});
  await jobs.accept(receipt,['recent']);
  tamper();
  await assert.rejects(jobs.drain(),/INTEGRITY/);
  const task={receipt,scheduledKind:'recent',taskProof:signStageScheduledTask(receipt,'recent',secret)};
  assert.deepEqual(verifyStageScheduledTask(task,secret,()=>start+60*60_000),receipt);
  assert.throws(()=>verifyStageScheduledTask({...task,scheduledKind:'fixed'},secret,()=>start),/TASK_AUTH/);
  assert.throws(()=>verifyStageScheduledTask(task,secret,()=>start+4*60*60_000),/TASK_AUTH/);
});

test('one existing evening tick queues the next day at 21:10 and a second receipt cannot restart it',async()=>{
  const {store,inspect}=fixture('fixed-master-daily-v1/jobs-wms-night-2026-11-24.json');
  let time=Date.parse('2026-11-24T20:34:00+09:00'),calls=0;
  const first={...receipt,issuedAt:new Date(time).toISOString()};
  const at=(text)=>Date.parse('2026-11-24T'+text+'+09:00');
  const opt={night:true};
  const setup={store,secret,now:()=>time,measure:async()=>memory(272),log(){}};
  const jobs=createStageScheduledJobs({...setup,execute:()=>assert.fail('before close+10 minutes')});
  assert.equal(await jobs.accept(first,['wms-night'],opt),first.runId);
  assert.deepEqual(await jobs.drain(undefined,opt),{nextAt:at('21:10:00')});
  time=at('21:09:59');
  assert.deepEqual(await jobs.drain(undefined,opt),{nextAt:at('21:10:00')});
  assert.equal(inspect().jobs[0].state,'PENDING');
  time=at('21:10:00');
  const reopened=createStageScheduledJobs({...setup,async execute({receipt,kind}){
    assert.equal(kind,'wms-night');
    assert.equal(stageWmsNightDate(receipt,time),'2026-11-25');
    const task={receipt,scheduledKind:kind,taskProof:signStageScheduledTask(receipt,kind,secret)};
    assert.deepEqual(verifyStageScheduledTask(task,secret,()=>time),first);
    calls++;
    return {state:'VERIFIED_NOOP'};
  }});
  await reopened.drain(undefined,opt);
  time=at('21:35:00');
  const second={...first,runId:'1'.repeat(64),issuedAt:new Date(time).toISOString()};
  assert.equal(await reopened.accept(second,['wms-night'],opt),first.runId);
  assert.deepEqual(await reopened.drain(undefined,opt),{done:true});
  assert.equal(calls,1);
  assert.equal(inspect().jobs[0].state,'VERIFIED_NOOP');
});

test('lack of space can miss the night slot without a daytime catchup',async()=>{
  const {store,inspect}=fixture('fixed-master-daily-v1/jobs-wms-night-2026-11-24.json');
  let time=Date.parse('2026-11-24T21:54:00+09:00');
  const opt={night:true};
  const tick={...receipt,issuedAt:new Date(time).toISOString()};
  const jobs=createStageScheduledJobs({store,secret,now:()=>time,measure:async()=>memory(350),log(){},
    execute:()=>assert.fail('must not run')});
  await assert.rejects(()=>jobs.accept(tick,['wms-night','recent'],opt),/OPSMAP_JOBS_RECEIPT/);
  await jobs.accept(tick,['wms-night'],opt);
  assert.ok((await jobs.drain(undefined,opt)).nextAt>time);
  time=Date.parse('2026-11-24T22:00:00+09:00');
  assert.deepEqual(await jobs.drain(undefined,opt),{done:true});
  assert.equal(inspect().jobs[0].error,'WMS_NIGHT_WINDOW_MISSED');
  time=Date.parse('2026-11-25T06:13:00+09:00');
  assert.throws(()=>stageWmsNightDate(tick,time),/WMS_NIGHT_WINDOW_MISSED/);
  assert.equal(stageWmsNightWindow({...receipt,issuedAt:'2026-11-24T10:00:00+09:00'}),null);
  assert.equal(stageWmsNightWindow({...receipt,date:'2026-11-30',issuedAt:'2026-11-30T21:11:00+09:00'}).date,'2026-12-01');
});

test('collector recovers an invalid fixed export once without reopening the morning national job',async()=>{
  const {store,inspect}=fixture('fixed-master-daily-v1/primary-jobs-2026-11-24.json');
  const calls=[];
  const jobs=createStageScheduledJobs({store,secret,namespace:'primary-jobs',recoverInterruptedJobs:true,
    now:()=>start,measure:async()=>memory(260),log(){},async execute({receipt:actual,kind,workerRecovery}){
      assert.deepEqual(actual,receipt);
      calls.push([kind,workerRecovery]);
      if(kind==='fixed'&&!workerRecovery)return {state:'FAILED',error:'FIXED_MASTER_EXCEL_FIELD'};
      return {state:'PUBLISHED'};
    }});
  await jobs.accept(receipt,['fixed','national']);
  for(let i=0;i<3;i++)await jobs.drain();
  assert.deepEqual(await jobs.drain(),{done:true});
  assert.deepEqual(calls,[['fixed',false],['national',false],['fixed',true]]);
  assert.deepEqual(inspect().jobs.map(job=>job.attempts),[2,1]);
});

test('a scoped registry follow-up runs once and never substitutes the morning receipt for its outcome',async()=>{
  const date='2026-12-09';
  const time=Date.parse(date+'T06:15:00+09:00');
  const tick={...receipt,date,issuedAt:new Date(time).toISOString()};
  const {store,inspect}=fixture('fixed-master-daily-v1/primary-jobs-'+date+'.json');
  const calls=[];
  let fixedTries=0,normalCompletionReads=0;
  const jobs=createStageScheduledJobs({store,secret,namespace:'primary-jobs',recoverInterruptedJobs:true,now:()=>time,
    measure:async()=>memory(260),log(){},async readNationalCompletion(){normalCompletionReads++;return {state:'PUBLISHED'};},
    async execute({kind,nationalRetry}) {
      calls.push([kind,nationalRetry]);
      if(kind==='fixed'&&++fixedTries<=2)return {state:'FAILED',error:fixedTries===1?'FIXED_MASTER_EXCEL_FIELD':'FIXED_MASTER_EXCEL_HTTP'};
      return nationalRetry?{state:'FAILED',error:'NATIONAL_REGISTRY_INCREMENTAL_UNRESOLVED'}:{state:'PUBLISHED'};
    }});
  await jobs.accept(tick,['fixed','national']);
  for(let i=0;i<5;i++)await jobs.drain();
  assert.deepEqual(await jobs.drain(),{done:true});
  assert.deepEqual(calls,[['fixed',false],['national',false],['fixed',false],['fixed',false],['national',true]]);
  assert.equal(normalCompletionReads,0);
  assert.equal(inspect().jobs.find(j=>j.kind==='national').error,'NATIONAL_REGISTRY_INCREMENTAL_UNRESOLVED');
});
test('the expired December 10 receipt resumes only the failed registry', async()=>{
  const date='2026-12-10';
  const original={date,runId:receipt.runId,issuedAt:'2026-12-10T06:13:48+09:00'};
  const {store,inspect}=fixture('fixed-master-daily-v1/primary-jobs-2026-12-10.json');
  let clock=Date.parse('2026-12-10T21:59:00+09:00');
  const calls=[];
  const body={version:1,receipt:original,expiresAt:Date.parse('2026-12-10T09:13:48+09:00'),lease:null,
    jobs:['fixed','national','postal','wms'].map(kind=>({kind,attempts:1,retryAt:null,
      state:kind==='national'?'FAILED':'PUBLISHED',error:kind==='national'?'NATIONAL_REGISTRY_STORAGE_OBJECT':null}))};
  await store.write('fixed-master-daily-v1/primary-jobs-2026-12-10.json',
    {...body,proof:createHmac('sha256',secret).update('opsmap-stage-jobs-v1\0').update(JSON.stringify(body)).digest('hex')},null);
  const jobs=createStageScheduledJobs({store,secret,namespace:'primary-jobs',now:()=>clock,measure:async()=>memory(200),
    log(){},async execute({kind,nationalRetry,receipt}){
      calls.push([kind,nationalRetry]);
      const task={receipt,scheduledKind:kind,nationalRetry,taskProof:signStageScheduledTask(receipt,kind,secret,nationalRetry)};
      assert.deepEqual(verifyStageScheduledTask(task,secret,()=>clock),original);
      assert.throws(()=>verifyStageScheduledTask({...task,nationalRetry:false},secret,()=>clock),/TASK_AUTH/);
      return {state:'PUBLISHED'};
    }});
  assert.deepEqual(await jobs.drain(),{done:true});
  clock+=60_000;
  await jobs.drain();
  assert.deepEqual(await jobs.drain(),{done:true});
  assert.deepEqual(calls,[['national',true]]);
  assert.deepEqual(inspect().jobs.map(j=>[j.kind,j.state,j.attempts]),
    [['fixed','PUBLISHED',1],['national','PUBLISHED',2],['postal','PUBLISHED',1],['wms','PUBLISHED',1]]);
});

test('December 11 storage recovery preserves the original receipt and only resumes fixed then national',async()=>{
  const date='2026-12-11';
  const time=Date.parse(date+'T10:10:00+09:00');
  const original={date,runId:receipt.runId,origin:'APPS_SCRIPT_TIME_TRIGGER',issuedAt:date+'T06:13:48+09:00'};
  const file='fixed-master-daily-v1/primary-jobs-'+date+'.json';
  const {store,inspect}=fixture(file);
  const body={version:1,receipt:original,expiresAt:Date.parse(date+'T09:13:48+09:00'),lease:null,
    jobs:['recent','fixed','national','postal','wms'].map(kind=>{
      const error={fixed:'FIXED_STORE_INVALID',national:'NATIONAL_REGISTRY_INCREMENTAL_FIXED_UNAVAILABLE'}[kind]??null;
      return {kind,state:error?'FAILED':'PUBLISHED',attempts:1,retryAt:null,error};
    })};
  const proof=createHmac('sha256',secret).update('opsmap-stage-jobs-v1\0').update(JSON.stringify(body)).digest('hex');
  await store.write(file,{...body,proof},null);
  const calls=[];
  let nationalAttempts=0;
  const open=allowPublicationRecovery=>createStageScheduledJobs({store,secret,namespace:'primary-jobs',
    allowPublicationRecovery,now:()=>time,measure:async()=>memory(200),log(){},
    async execute({kind,nationalRetry,workerRecovery,receipt}){
      const signed={receipt,scheduledKind:kind,nationalRetry,workerRecovery,
        taskProof:signStageScheduledTask(receipt,kind,secret,nationalRetry,false,workerRecovery)};
      assert.deepEqual(verifyStageScheduledTask(signed,secret,()=>time),original);
      assert.throws(()=>verifyStageScheduledTask(signed,secret,()=>Date.parse(date+'T21:00:00+09:00')),/TASK_AUTH/);
      calls.push({kind,workerRecovery,nationalRetry});
      if(kind==='national'&&++nationalAttempts===1)return {state:'FAILED',error:'NATIONAL_REGISTRY_INCREMENTAL_UNRESOLVED'};
      return {state:'PUBLISHED'};
    }});
  assert.deepEqual(await open(false).drain(),{done:true});
  await open(true).drain();
  await open(true).drain();
  await open(true).drain();
  assert.deepEqual(await open(true).drain(),{done:true});
  assert.deepEqual(calls,[{kind:'fixed',workerRecovery:true,nationalRetry:false},
    {kind:'national',workerRecovery:false,nationalRetry:true},{kind:'national',workerRecovery:false,nationalRetry:true}]);
  assert.deepEqual(inspect().jobs.map(j=>[j.kind,j.state,j.attempts]),
    [['recent','PUBLISHED',1],['fixed','PUBLISHED',2],['national','PUBLISHED',3],['postal','PUBLISHED',1],['wms','PUBLISHED',1]]);
});

test('a lost fixed worker resumes before its dependents without repeating successful jobs',async()=>{
  let clock=start;
  const {store,inspect}=fixture('fixed-master-daily-v1/primary-jobs-2026-11-24.json');
  const calls=[];
  const newManager=()=>createStageScheduledJobs({store,secret,namespace:'primary-jobs',now:()=>clock,
    measure:async()=>memory(260),log(){},recoverInterruptedJobs:true,requireCoherentPublication:true,
    async execute({kind,workerRecovery}){
      calls.push([kind,workerRecovery]);
      if(kind==='fixed'&&!workerRecovery)return {state:'FAILED',error:'OPSMAP_JOBS_WORKER_LOST'};
      return {state:'PUBLISHED'};
    }});
  const manager=newManager();
  await manager.accept(receipt,['fixed','national','wms','postal']);
  await manager.drain();
  await manager.drain();
  assert.equal((await manager.drain()).nextAt,start+60_000);
  clock+=60_000;
  const restarted=newManager();
  for(let step=0;step<3;step++)await restarted.drain();
  assert.deepEqual(await restarted.drain(),{done:true});
  assert.deepEqual(calls,[['fixed',false],['wms',false],['fixed',true],['national',false],['postal',false]]);
  assert.deepEqual(inspect().jobs.map(job=>job.attempts),[2,1,1,1]);
});

test('a terminal fixed-scope failure skips dependents and keeps unrelated work',async()=>{
  const {store,inspect}=fixture('fixed-master-daily-v1/primary-jobs-2026-11-24.json');
  const calls=[];
  const scheduler=createStageScheduledJobs({store,secret,namespace:'primary-jobs',now:()=>start,
    measure:async()=>memory(260),log(){},requireCoherentPublication:true,
    async execute({kind}){
      calls.push(kind);
      return kind==='fixed'?{state:'FAILED',error:'FIXED_STORE_INVALID'}:{state:'PUBLISHED'};
    }});
  await scheduler.accept(receipt,['fixed','national','wms','postal']);
  for(let step=0;step<4;step++)await scheduler.drain();
  assert.deepEqual(await scheduler.drain(),{done:true,publicationBlocked:true});
  assert.deepEqual(calls,['fixed','wms']);
  assert.deepEqual(inspect().jobs.map(job=>[job.state,job.error]),[
    ['FAILED','FIXED_STORE_INVALID'],['SKIPPED','NATIONAL_REGISTRY_INCREMENTAL_FIXED_UNAVAILABLE'],
    ['PUBLISHED',null],['SKIPPED','POSTAL_REGISTRY_DEPENDENCY_UNAVAILABLE']
  ]);
});
test('fixed field repair can still run before its held national and postal dependents',async()=>{
  const {store}=fixture('fixed-master-daily-v1/primary-jobs-2026-11-24.json'),calls=[];
  const scheduler=createStageScheduledJobs({store,secret,namespace:'primary-jobs',now:()=>start,
    measure:async()=>memory(260),log(){},recoverInterruptedJobs:true,requireCoherentPublication:true,
    async execute({kind,workerRecovery}){
      calls.push(kind);
      return kind==='fixed'&&!workerRecovery?
        {state:'FAILED',error:'FIXED_MASTER_EXCEL_FIELD'}:{state:'VERIFIED_NOOP'};
    }});
  await scheduler.accept(receipt,['fixed','national','wms','postal']);
  for(let step=0;step<5;step++)await scheduler.drain();
  assert.deepEqual(await scheduler.drain(),{done:true});
  assert.deepEqual(calls,['fixed','wms','fixed','national','postal']);
});
test('a competing collector cannot start held dependents or duplicate the fixed lease',async()=>{
  const {store,inspect}=fixture('fixed-master-daily-v1/primary-jobs-2026-11-24.json');
  const options={store,secret,namespace:'primary-jobs',now:()=>start,requireCoherentPublication:true,
    measure:async()=>memory(250),log(){}};
  const calls=[];
  let reportEntered, release;
  const entered=new Promise(resolve=>{reportEntered=resolve;});
  const wait=new Promise(resolve=>{release=resolve;});
  const execute=async({kind})=>{
    calls.push(kind);
    if(kind==='fixed'){reportEntered();await wait;}
    return {state:'PUBLISHED'};
  };
  const a=createStageScheduledJobs({...options,execute});
  const b=createStageScheduledJobs({...options,execute});
  await a.accept(receipt,['postal','national','fixed']);
  const fixed=a.drain();
  await entered;
  assert.ok((await b.drain()).nextAt>start);
  assert.deepEqual(calls,['fixed']);
  release();
  await fixed;
  await b.drain();
  await a.drain();
  assert.deepEqual(await b.drain(),{done:true});
  assert.deepEqual(calls,['fixed','national','postal']);
  assert.deepEqual(inspect().jobs.map(job=>job.attempts),[1,1,1]);
});

test('a delayed memory read cannot reserve an expired daily job or wake beyond the deadline',async()=>{
  const {store,inspect}=fixture('fixed-master-daily-v1/primary-jobs-2026-11-24.json');
  let clock=start, expireWhileMeasuring=false;
  const schedule=createStageScheduledJobs({store,secret,namespace:'primary-jobs',now:()=>clock,requireCoherentPublication:true,
    async measure(){if(expireWhileMeasuring)clock=inspect().expiresAt;return memory(390);},
    log(){},async execute(){assert.fail('expired receipt started a source job');}});
  await schedule.accept(receipt,['fixed','national','postal']);
  clock=inspect().expiresAt-30_000;
  assert.equal((await schedule.drain()).nextAt,inspect().expiresAt);
  expireWhileMeasuring=true;
  assert.deepEqual(await schedule.drain(),{done:true,publicationBlocked:true});
  assert.equal(inspect().lease,null);
  assert.ok(inspect().jobs.every(job=>job.attempts===undefined));
});

test('an unresponsive memory sample does not hold the queue or prevent a completed job from releasing its lease', {timeout:2000}, async()=>{
  const {store,inspect}=fixture('fixed-master-daily-v1/primary-jobs-2026-11-24.json');
  let clock=start, stalled=true;
  const calls=[], aborted=[], logs=[];
  const schedule=createStageScheduledJobs({store,secret,namespace:'primary-jobs',now:()=>clock,
    requireCoherentPublication:true,memoryTimeoutMs:20,log:line=>logs.push(JSON.parse(line)),
    async measure(_pid,{signal}){
      if(!stalled)return memory(250);
      signal.addEventListener('abort',()=>aborted.push(signal.reason.code),{once:true});
      return new Promise(()=>{});
    },
    async execute({kind}){
      calls.push(kind);
      if(kind==='fixed')stalled=true;
      return {state:'PUBLISHED'};
    }});
  await schedule.accept(receipt,['postal','national','fixed']);
  const waiting=await schedule.drain();
  assert.equal(waiting.nextAt,start+60_000);
  assert.equal(logs.at(-1).state,'WAITING_MEMORY_SAMPLE');
  assert.equal(inspect().lease,null);
  assert.deepEqual(calls,[]);
  clock=waiting.nextAt;
  stalled=false;
  await schedule.drain();
  assert.equal(inspect().jobs.find(job=>job.kind==='fixed').state,'PUBLISHED');
  assert.equal(inspect().lease,null);
  assert.deepEqual(aborted,Array(2).fill('OPSMAP_JOBS_MEMORY_SAMPLE_TIMEOUT'));
  stalled=false;
  await schedule.drain();
  await schedule.drain();
  assert.deepEqual(await schedule.drain(),{done:true});
  assert.deepEqual(calls,['fixed','national','postal']);
  assert.deepEqual(inspect().jobs.map(job=>job.attempts),[1,1,1]);
});

test('signed gap receipt repairs recent then national then skipped postal once',async()=>{
  for(const date of ['2026-12-15','2026-12-20','2026-12-21']){
  const issued=Date.parse(date+'T06:13:57+09:00');
  const original={date,runId:'d'.repeat(64),version:2,
    origin:'APPS_SCRIPT_TIME_TRIGGER',audience:PRIMARY_ORIGIN,issuedAt:new Date(issued).toISOString(),slot:Math.floor(issued/3600000)};
  for(const stop of ['none','recent','national','incomplete','invalid']){
    const {store}=fixture('fixed-master-daily-v1/primary-jobs-'+date+'.json'),calls=[];
    let restart=false;
    const open=()=>createStageScheduledJobs({store,secret,namespace:'primary-jobs',recoverInterruptedJobs:true,
      requireCoherentPublication:true,now:()=>issued+1000,measure:async()=>memory(180),log(){},readNationalCompletion:async()=>null,
      async verifyRecoveryScope(){return {endDate:date,complete:true,version:'b'.repeat(64),
        verifiedScopes:stop==='incomplete'?269:270,recentRevalidated:stop!=='invalid'};},
      async execute({kind,nationalRetry}){
        if(restart)calls.push([kind,nationalRetry]);
        if(!restart||stop===kind){
          if(kind==='recent')return {state:'FAILED',error:'RECENT_OPERATIONS_EVIDENCE_INVALID'};
          if(kind==='national')return {state:'FAILED',error:'NATIONAL_REGISTRY_DISPATCH_SCOPE_UNAVAILABLE'};
        }
        return {state:'PUBLISHED'};
      }});
    const first=open();await first.accept(original,['recent','fixed','national','postal']);
    for(let i=0;i<4;i++)await first.drain();
    restart=true;
    for(let i=0;i<5;i++)await open().drain();
    assert.deepEqual(calls,[['recent',false],['national',true],['postal',false]].slice(0,stop==='recent'?1:stop==='national'?2:stop==='none'?3:0));
  }
  }
});

test('display recovery runs once on active future morning queues, never for historical incident codes',async()=>{
 for(const date of ['2026-12-19','2026-12-20','2026-12-21','2028-01-12'])
 for(const variant of ['ok','expired','still invalid','core failure']){
  const start=Date.parse(date+'T06:49:01+09:00');
  const {store}=fixture('fixed-master-daily-v1/primary-jobs-'+date+'.json');
  let clock=start;
  const calls=[];
  const open=()=>createStageScheduledJobs({store,secret,namespace:'primary-jobs',recoverInterruptedJobs:true,
    requireCoherentPublication:true,now:()=>clock,measure:async()=>memory(180),log(){},
    async verifyRecoveryScope(){throw Error('must not reopen a historical emergency path');},
    async execute({kind,nationalRetry}){
      calls.push(kind);
      if(kind==='national'&&(!nationalRetry||variant==='still invalid'))
        return {state:'FAILED',error:variant==='core failure'?'NATIONAL_REGISTRY_ROW_INVALID':'NATIONAL_REGISTRY_DISPLAY_REVIEW'};
      return {state:'PUBLISHED'};
    }});
  const kinds=['recent','fixed','national','wms','postal','recent-delivery','recent-orders','recent-repair'];
  await open().accept({date,issuedAt:new Date(start).toISOString(),version:2,slot:Math.floor(start/3600000),
    audience:PRIMARY_ORIGIN,runId:'a'.repeat(64),origin:'APPS_SCRIPT_TIME_TRIGGER'},kinds);
  for(let i=0;i<8;i++)await open().drain();
  clock+=variant==='expired'?4*3600000:20*60000;
  for(let i=0;i<5;i++)await open().drain();
  assert.deepEqual(calls,[...kinds.filter(k=>k!=='postal'),...(variant==='ok'?['national','postal']:variant==='still invalid'?['national']:[])]);
 }
});

test('fixed scope mismatch resumes national then postal only for a valid morning receipt',async()=>{
  const date='2026-12-21',start=Date.parse(date+'T06:10:00+09:00');
  for(const variant of ['ok','expired','wrong audience','stale','wrong origin']){
    const {store}=fixture('fixed-master-daily-v1/primary-jobs-'+date+'.json');
    const calls=[];
    let clock=start;
    const input={date,issuedAt:new Date(start).toISOString(),version:2,slot:Math.floor(start/3600000),
      audience:variant==='wrong audience'?'other':PRIMARY_ORIGIN,runId:'a'.repeat(64),
      origin:variant==='wrong origin'?'other':'APPS_SCRIPT_TIME_TRIGGER'};
    const open=()=>createStageScheduledJobs({store,secret,namespace:'primary-jobs',recoverInterruptedJobs:true,
      requireCoherentPublication:true,now:()=>clock,measure:async()=>memory(180),log(){},
      async verifyRecoveryScope(){return {complete:true,verifiedScopes:270,version:'e'.repeat(64),
        endDate:variant==='stale'?'2026-12-20':date};},
      async execute({kind,nationalRetry}){
        calls.push(kind);
        if(kind==='national'&&!nationalRetry)return {state:'FAILED',error:'NATIONAL_REGISTRY_INCREMENTAL_FIXED_SCOPE_MISMATCH'};
        return {state:'PUBLISHED'};
      }});
    await open().accept(input,['recent','fixed','national','postal']);
    for(let i=0;i<4;i++)await open().drain();
    if(variant==='expired')clock+=4*3600000;
    for(let i=0;i<5;i++)await open().drain();
    assert.deepEqual(calls,['recent','fixed','national',...(variant==='ok'?['national','postal']:[])]);
  }
});
test('registry recovery rejects a different owner, error, day or previously consumed retry',async()=>{
  const {readRegistryRecoveryBaseline}=await import('../src/stageNationalRegistry.js');
  const reason='NATIONAL_REGISTRY_DISPATCH_SCOPE_UNAVAILABLE',id='a'.repeat(64);
  const ref={version:'b'.repeat(64),count:1,checkedAt:'2026-12-12T00:05:00.000Z'};
  const head={schema:1,current:ref,previous:null,lastSuccessAt:ref.checkedAt,lastError:reason,
    operating:{...ref,baseVersion:ref.version,dispatchVersion:'c'.repeat(64),
      publishedAt:'2026-12-13T00:10:00.000Z',incrementalThrough:'2026-12-13T00:04:00.000Z'},
    attempt:{id,state:'FAILED',at:'2026-12-13T21:10:00.000Z'}};
  const store={readHead:async()=>({value:head,sha:'f'.repeat(40)})};
  const check=(runId=id,date='2026-12-14',error=reason)=>readRegistryRecoveryBaseline(store,{runId,date},error);
  assert.equal(await check(),head.operating.incrementalThrough);
  assert.equal(await check('d'.repeat(64)),null);
  assert.equal(await check(id,'2026-12-15'),null);
  assert.equal(await check(id,undefined,'FIXED_STORE_INVALID'),null);
  head.attempt.nationalRetry=true;
  assert.equal(await check(),null);
});

// Synthetic clock, signed local CAS store and sealed-archive interface only.
async function recoveryFixture({after=0,partial=false,healthy=false,recent=false}={}){
  const {probeRecoveryDays,nightDispatchCenters,nightDispatchBaselineEnd}=await import('../src/stageNightDispatchArchive.js');
  const {readStageDispatchRegistryWindows}=await import('../src/stageDispatchRegistryWorker.js');
  const date='2026-12-21',yesterday='2026-12-20',issued=Date.parse(date+'T06:13:57+09:00');
  const input={date,issuedAt:new Date(issued).toISOString(),version:2,slot:Math.floor(issued/3600000),
    audience:PRIMARY_ORIGIN,runId:'a'.repeat(64),origin:'APPS_SCRIPT_TIME_TRIGGER'};
  const {store,inspect,tamper}=fixture('fixed-master-daily-v1/primary-jobs-'+date+'.json');
  let at=issued,conflict=false,invalid=false;
  const counts={probes:0,days:0,baseline:0,reads:0,writes:0,bytes:0};
  const calls=[],published=[],probeDays=[];
  const storage={
    async read(...args){counts.reads++;return store.read(...args);},
    async write(file,next,sha){
      if(conflict){conflict=false;throw Object.assign(Error(),{code:'FIXED_STORE_CONFLICT'});}
      counts.writes++;counts.bytes+=Buffer.byteLength(JSON.stringify(next));
      return store.write(file,next,sha);
    }
  };
  const scopes=day=>nightDispatchCenters.map(centerKey=>({date:day,centerKey,sourceSha256:'f'.repeat(64),
    state:day===yesterday?'ZERO_VERIFIED':'VERIFIED',rows:day===yesterday?[]:[['S1',['101']]]}));
  const source={
    async readOperatingBaseline(){
      counts.baseline++;
      return Array.from({length:90},(_,n)=>scopes(new Date(Date.parse(nightDispatchBaselineEnd)-n*86400000).toISOString().slice(0,10))).flat();
    },
    async readDay(day){
      counts.days++;
      if(invalid)throw Error('INVALID_ARCHIVE');
      if(at-issued<after*60000&&day===(partial?yesterday:date))return partial?scopes(day).slice(0,2):[];
      return scopes(day);
    }
  };
  const now=()=>at;
  const open=()=>createStageScheduledJobs({store:storage,secret,namespace:'primary-jobs',recoverInterruptedJobs:true,
    requireCoherentPublication:true,now,measure:async()=>memory(180),log(){},
    async verifyRecoveryScope(receipt,{pendingDay}){
      counts.probes++;probeDays.push(pendingDay);
      const result=await probeRecoveryDays(source,receipt.date,pendingDay);
      if(result.pendingDay)return result;
      const {dispatch}=await readStageDispatchRegistryWindows({archive:result.archive,date,lowerBound:yesterday,now});
      return {...dispatch,recentRevalidated:true};
    },
    async execute({kind,nationalRetry}){
      calls.push(kind);
      if(!healthy&&kind==='national'&&!nationalRetry)return {state:'FAILED',error:'NATIONAL_REGISTRY_DISPATCH_SCOPE_UNAVAILABLE'};
      if(recent&&kind==='recent'&&calls.length===1)return {state:'FAILED',error:'RECENT_OPERATIONS_EVIDENCE_INVALID'};
      published.push(kind);
      return {state:'PUBLISHED'};
    }});
  const plan=['recent','fixed','national','postal','wms'];
  const accept=()=>open().accept(input,plan);
  await accept();
  const step=()=>open().drain(date);
  for(let i=0;i<plan.length;i++)await step();
  return {counts,calls,published,probeDays,inspect,tamper,accept,step,conflict:()=>{conflict=true;},
    invalid:()=>{invalid=true;},minute:n=>{at=issued+n*60000;},elapsed:result=>(result.nextAt-issued)/60000,
    async finish(){for(let i=0;i<6;i++){const result=await step();if(result.done)return result;}assert.fail();}};
}

for(const after of [10,30,60,90]){
  test('late evidence recovers once after '+after+' minutes across restarts',async()=>{
    const r=await recoveryFixture({after});
    for(const minute of [10,30,60,90]){
      assert.equal(r.elapsed(await r.step()),minute);
      const probes=r.counts.probes;
      assert.equal(r.counts.baseline,0);
      assert.equal(r.counts.days,probes);
      assert.deepEqual(r.published,['recent','fixed','wms']);
      r.minute(minute-1);
      await r.accept();
      assert.equal(r.elapsed(await r.step()),minute);
      assert.equal(r.counts.probes,probes);
      r.minute(minute);
      if(minute===after)break;
    }
    assert.deepEqual(await r.finish(),{done:true});
    assert.deepEqual(await r.step(),{done:true});
    assert.equal(r.counts.baseline,1);
    assert.deepEqual(r.published,['recent','fixed','wms','national','postal']);
  });
}

test('late Sunday third center still requires recent operations proof before dependent publications',async()=>{
  const r=await recoveryFixture({after:30,partial:true,recent:true});
  assert.equal(r.elapsed(await r.step()),10);
  r.minute(10);
  assert.equal(r.elapsed(await r.step()),30);
  assert.equal(r.probeDays[1],'2026-12-20');
  assert.equal(r.counts.days,3);
  assert.equal(r.counts.baseline,0);
  r.minute(30);
  assert.deepEqual(await r.finish(),{done:true});
  assert.deepEqual(r.published,['fixed','wms','recent','national','postal']);
});

test('missing evidence exhausts durable budget without a publication or zero',async()=>{
  const r=await recoveryFixture({after:Infinity});
  for(const n of [10,30,60,90]){assert.equal(r.elapsed(await r.step()),n);r.minute(n);}
  for(const n of [90,91,100,300,1440]){
    r.minute(n);
    const result=await r.step();
    assert.equal(result.done,true);
    if(n<1440)assert.equal(result.publicationBlocked,true);
  }
  assert.equal(r.counts.probes,5);
  assert.equal(r.counts.baseline,0);
  assert.deepEqual(r.published,['recent','fixed','wms']);
});

test('probe skips missed slots and respects original morning expiry',async()=>{
  const r=await recoveryFixture({after:179});
  r.minute(130);
  assert.equal(r.elapsed(await r.step()),140);
  r.minute(155);
  assert.equal(r.elapsed(await r.step()),160);
  r.minute(160);
  assert.deepEqual(await r.step(),{done:true,publicationBlocked:true});
  r.minute(179);
  assert.equal((await r.step()).done,true);
  assert.equal(r.counts.probes,3);
});

test('lock conflict propagates to scheduler and concurrent duplicate cannot publish twice',async()=>{
  const r=await recoveryFixture({after:10});
  r.conflict();
  await assert.rejects(r.step(),{code:'FIXED_STORE_CONFLICT'});
  assert.equal(r.elapsed(await r.step()),10);
  r.minute(10);
  const result=await Promise.allSettled([r.step(),r.step()]);
  assert.equal(result.filter(x=>x.status==='rejected'&&x.reason.code==='FIXED_STORE_CONFLICT').length,1);
  assert.deepEqual(await r.finish(),{done:true});
  assert.equal(r.counts.baseline,1);
  assert.deepEqual(r.published,['recent','fixed','wms','national','postal']);
});

test('archive and queue integrity failures never authorize repair',async()=>{
  const r=await recoveryFixture({after:10,recent:true});
  await r.step();
  r.minute(10);r.invalid();
  await assert.rejects(r.step(),/INVALID_ARCHIVE/);
  r.tamper();
  await assert.rejects(r.step(),{code:'OPSMAP_JOBS_INTEGRITY'});
  assert.deepEqual(r.published,['fixed','wms']);
});

test('healthy signed morning does not acquire probes or write wait state',async()=>{
  const r=await recoveryFixture({healthy:true});
  const writes=r.counts.writes;
  assert.deepEqual(await r.step(),{done:true});
  assert.equal(r.counts.probes,0);
  assert.equal(r.counts.writes,writes);
  assert.deepEqual(r.published,['recent','fixed','national','postal','wms']);
});

test('transient absent object resumes after restart and unblocks national then postal',async()=>{
 const {store}=fixture(),calls=[];
 let clock=start;
 const open=()=>createStageScheduledJobs({store,secret,now:()=>clock,recoverInterruptedJobs:true,requireCoherentPublication:true,
 measure:async()=>memory(180),log(){},async execute({kind,workerRecovery}){
 calls.push(kind);
 if(kind==='fixed'&&!workerRecovery)return {state:'FAILED',error:'FIXED_STORE_CREATE_TRANSIENT'};
 return {state:'PUBLISHED'};
 }});
 await open().accept(receipt,['recent','fixed','national','postal','wms']);
 for(let i=0;i<4;i++)await open().drain();
 assert.deepEqual(calls,['recent','fixed','wms']);
 clock+=60001;
 for(let i=0;i<5;i++)await open().drain();
 assert.deepEqual(calls,['recent','fixed','wms','fixed','national','postal']);
});

test('retired Dec18 emergency receipt cannot restart a closed morning queue',async()=>{
 const date='2026-12-18',t=h=>Date.parse(date+'T'+h+':00+09:00');
 for(const mode of ['ok','expired','nightPending','otherFailure','wrongSlot','filteredRetry','failedAgain']){
 const now=()=>t(mode==='expired'?'23:35':'22:15'),files=new Map(),calls=[];
 for(const night of [false,true]){
 const issued=t(night?'21:10':'06:13');
 const data={version:1,receipt:{date,version:2,origin:'APPS_SCRIPT_TIME_TRIGGER',audience:PRIMARY_ORIGIN,
 issuedAt:new Date(issued).toISOString(),runId:receipt.runId,slot:Math.floor(issued/3600000)+(mode==='wrongSlot'?1:0)},
 expiresAt:night?t('22:00'):issued+10800000,lease:null,jobs:night?[{kind:'wms-night',state:mode==='nightPending'?'PENDING':'PUBLISHED'}]:[
 ...['recent','recent-delivery','recent-orders','wms'].map(kind=>({kind,state:'PUBLISHED',attempts:1})),
 {kind:'recent-repair',state:'RECOVERY_CHECKPOINTED',attempts:1},
 {kind:'fixed',state:'FAILED',attempts:1,error:mode==='otherFailure'?'FIXED_STORE_READ':'FIXED_STORE_WRITE'},
 {kind:'national',state:'SKIPPED',error:'NATIONAL_REGISTRY_INCREMENTAL_FIXED_UNAVAILABLE'},
 {kind:'postal',state:'SKIPPED',error:'POSTAL_REGISTRY_DEPENDENCY_UNAVAILABLE'}]};
 files.set('fixed-master-daily-v1/primary-jobs-'+(night?'wms-night-':'')+date+'.json',{sha:1,value:{...data,
 proof:createHmac('sha256',secret).update('opsmap-stage-jobs-v1\0').update(JSON.stringify(data)).digest('hex')}});
 }
 const store={async read(f){return structuredClone(files.get(f))},async write(f,v,s){assert.equal(s,files.get(f).sha);files.set(f,{value:structuredClone(v),sha:s+1})}};
 for(let i=0;i<5;i++)await createStageScheduledJobs({store,secret,namespace:'primary-jobs',recoverInterruptedJobs:true,
 requireCoherentPublication:true,now,measure:async()=>memory(200),log(){},
 async execute({kind}){calls.push(kind);throw Error('unexpected replay')}
 }).drain();
 assert.deepEqual(calls,[],mode);
 }
});

test('morning WMS retries an unstable snapshot once, never an unverified scope',async()=>{
  for(const mode of ['recovered','unstable','invalid','temporary']){
    const {store,inspect}=fixture();
    let time=start,calls=0;
    const jobs=createStageScheduledJobs({store,secret,now:()=>time,measure:async()=>memory(180),log(){},
      async execute(){
        calls++;
        if(calls===2&&mode==='recovered')return {state:'PUBLISHED'};
        return {state:'FAILED',error:mode==='temporary'?'WMS_EXPORT_FRESHON_TEMPORARY':mode==='invalid'?'WMS_EXPORT_FRESHON_SCOPE':'WMS_EXPORT_FRESHON_SNAPSHOT_CHANGED'};
      }});
    await jobs.accept(receipt,['wms']);
    await jobs.drain();
    const first=inspect().jobs[0];
    if(mode!=='invalid'){
      assert.equal(first.state,'PENDING');
      assert.ok(first.retryAt>time);
      await jobs.drain();
      assert.equal(calls,1);
      time=first.retryAt;
      await jobs.drain();
    }
    assert.equal(calls,mode==='invalid'?1:2);
    assert.equal(inspect().jobs[0].state,mode==='recovered'?'PUBLISHED':'FAILED');
    assert.equal(inspect().jobs[0].retryAt,null);
  }
});

test('응답 유실 뒤 같은 일일 요청은 원래 작업만 실행하고 재기동 후에도 시작 근거를 남긴다',async()=>{
 const {store}=fixture(),events=[];
 let count=0;
 const create=()=>createStageScheduledJobs({store,secret,now:()=>start,measure:async()=>memory(200),log(){},
  async execute(){count++;return {state:'PUBLISHED'};}});
 const jobs=create(),observeQueue=x=>events.push(x);
 await jobs.accept(receipt,['fixed']);
 await jobs.accept({...receipt,issuedAt:new Date(start+600000).toISOString()},['fixed']);
 await jobs.drain(undefined,{observeQueue});
 await create().drain(undefined,{observeQueue});
 assert.equal(count,1);
 assert.deepEqual(events.map(x=>[x.pending,x.started]),[[true,true],[false,true]]);
});
test('signed morning source delay resumes national once, then skipped postal, after restart',async()=>{
  for(const date of ['2026-12-24','2026-12-25']){
    const issuedAt=date+'T06:10:00+09:00',t=Date.parse(issuedAt);
    const file='fixed-master-daily-v1/primary-jobs-'+date+'.json';
    const {store,inspect}=fixture(file),calls=[];
    const body={version:1,receipt:{date,issuedAt,version:2,origin:'APPS_SCRIPT_TIME_TRIGGER',audience:PRIMARY_ORIGIN,slot:Math.floor(t/3600000),runId:receipt.runId},
      expiresAt:t+10800000,lease:null,jobs:[{kind:'recent',state:'PUBLISHED',attempts:1},{kind:'fixed',state:'PUBLISHED',attempts:1},
      {kind:'national',state:'FAILED',attempts:1,error:'NATIONAL_REGISTRY_INCREMENTAL_UNRESOLVED',finishedAt:t+60000},
      {kind:'postal',state:'SKIPPED',error:'POSTAL_REGISTRY_DEPENDENCY_UNAVAILABLE'}]};
    const proof=createHmac('sha256',secret).update('opsmap-stage-jobs-v1\0').update(JSON.stringify(body)).digest('hex');
    await store.write(file,{...body,proof},null);
    const open=()=>createStageScheduledJobs({store,secret,namespace:'primary-jobs',now:()=>t+600000,log(){},
      measure:async()=>memory(250),recoverInterruptedJobs:true,requireCoherentPublication:true,
      async execute({kind,nationalRetry}){calls.push([kind,nationalRetry]);return {state:'PUBLISHED'};}});
    for(let i=0;i<4;i++)await open().drain();
    assert.deepEqual(calls,[['national',true],['postal',false]]);
    assert.equal(inspect().jobs[2].attempts,2);
  }
});
