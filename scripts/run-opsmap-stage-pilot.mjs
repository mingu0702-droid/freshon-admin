import {spawn} from 'node:child_process';
import {createHash,randomBytes} from 'node:crypto';
import {open, readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {STAGE_ORIGIN, STAGE_SERVICE} from '../src/stageScope.js';
import {isStagePilotEnvironment} from '../src/opsmapStagePilotRole.js';
import {signStageScheduledTask, stageSyncHeadroom} from '../src/stageScheduledJobs.js';

const limit = 512 * 1024 ** 2;
const target = 400 * 1024 ** 2;
const jobs = ['fixed'];
const outsidePilotScope = ['recent-repair','wms-night'];
const centers = ['osan','yeongnam','honam'];
const allowed = new Set(['PUBLISHED','VERIFIED_NOOP','ALREADY_VERIFIED','SOURCE_UNAVAILABLE',
  'RECOVERY_CHECKPOINTED','ALREADY_ATTEMPTED','RETRY_HELD','BUSY','FAILED','INTERRUPTED','SKIPPED']);
const memoryFields = ['max','oom','oom_kill'];
const cpuFields = ['usage_usec','user_usec','system_usec','nr_throttled','throttled_usec'];
const metric = name => readFile('/sys/fs/cgroup/' + name, 'utf8');
const parse = data => Object.fromEntries(data.trim().split('\n').map(line => {
  const [key,value] = line.trim().split(/\s+/);
  return [key,Number(value)];
}));

function transmitBytes(data) {
  let total=0, interfaces=0;
  for (const line of data.split('\n').slice(2)) {
    const position=line.indexOf(':');
    if (position < 0 || line.slice(0,position).trim()==='lo') continue;
    const bytes=Number(line.slice(position+1).trim().split(/\s+/)[8]);
    if (!Number.isSafeInteger(bytes) || bytes < 0) throw Error('OPSMAP_STAGE_PILOT_NETWORK_COUNTER');
    total+=bytes; interfaces++;
  }
  return interfaces && Number.isSafeInteger(total) ? total : null;
}

async function snapshot() {
  const bytes = Number(await metric('memory.current'));
  const [peak, max, swap, events, cpu, network] = await Promise.all([
    metric('memory.peak'),metric('memory.max'),metric('memory.swap.current'),metric('memory.events'),
    metric('cpu.stat'),readFile('/proc/net/dev','utf8')
  ]);
  const state={bytes, limit:Number(max), peak:Number(peak), swap:Number(swap), events:parse(events), cpu:parse(cpu),
    network:{tx:transmitBytes(network)}, parentRss:process.memoryUsage.rss(), measured:'cgroup'};
  if (state.limit !== limit || !Number.isSafeInteger(bytes) || bytes < 1 ||
      !Number.isSafeInteger(state.peak) || state.peak < bytes ||
      !memoryFields.every(key => Number.isSafeInteger(state.events[key])) ||
      !Number.isSafeInteger(state.cpu.usage_usec) || !Number.isSafeInteger(state.swap) || state.swap < 0)
    throw Error('OPSMAP_STAGE_PILOT_CGROUP');
  return state;
}

function delta(start, end, keys) {
  return Object.fromEntries(keys.map(key => [key,
    Number.isSafeInteger(start[key]) && end[key] >= start[key] ? end[key]-start[key] : null]));
}

async function phasePeak() {
  let handle;
  try {
    handle=await open('/sys/fs/cgroup/memory.peak', 'r+');
    await handle.write('0',0,'utf8');
    return handle;
  } catch {
    await handle?.close();
    return null;
  }
}

async function endPhasePeak(handle) {
  if (!handle) return null;
  try {
    const buffer=Buffer.alloc(40);
    const {bytesRead}=await handle.read(buffer,0,buffer.length,0);
    const bytes=Number(buffer.toString('utf8',0,bytesRead));
    return Number.isSafeInteger(bytes) && bytes > 0 ? bytes : null;
  } finally {await handle.close();}
}

async function registryScope(kind, env, fetchImpl) {
  if (kind !== 'fixed' && kind !== 'national') return {};
  const [{checkStageVerifiedBaseline,createOpsmapDurableGeneration,stageOpsmapDurableStorage,stageVerifiedBaselineConfig},
    {createStageNationalRegistryReader,createStageNationalRegistryStorage,stageNationalRegistryScope},
    {stageFixedMasterScope},{createStageStaffRegistryAsset}] = await Promise.all([
    import('../src/opsmapDurableGeneration.js'),import('../src/stageNationalRegistry.js'),
    import('../src/stageFixedMasterSync.js'),import('../src/stageStaffRegistryAsset.js')
  ]);
  const baseline=stageVerifiedBaselineConfig(env);
  if (!baseline) throw Error('OPSMAP_STAGE_PILOT_BASELINE');
  const options={readOnlyView:true,retainCoverageFiles:false};
  const seed=createOpsmapDurableGeneration({
    ...stageOpsmapDurableStorage({env,fetchImpl,baselineKey:baseline.baselineKey}),...options
  });
  try {
    const generation=checkStageVerifiedBaseline(await seed.readBaseline(baseline.ref));
    const national=createStageNationalRegistryStorage({env,fetchImpl});
    const published=national&&await createStageNationalRegistryReader({store:national}).read();
    const checkedAt=published?.lastSuccessAt??published?.ref?.checkedAt;
    const updated=Date.parse(checkedAt);
    if(!published?.ref?.version||!Array.isArray(published.rows)||published.rows.length!==published.ref.count||
        !Number.isFinite(updated)||updated>Date.now()||Date.now()-updated>2*86_400_000)
      throw Error('OPSMAP_STAGE_PILOT_REGISTRY_FRESHNESS');
    const sourceMatch=published.rows.filter(row=>generation.registry.get(row.customerCode)?.center===row.centerGroup).length;
    if(!sourceMatch)throw Error('OPSMAP_STAGE_PILOT_REGISTRY_SCOPE');
    const baselineEvidence={asOf:generation.index.asOf,registered:generation.registry.size,
      currentRegistryCheckedAt:checkedAt,currentRegistryCount:published.rows.length,sameCenter:sourceMatch};
    const active={registry:generation.registry,ledger:generation.ledger,generation:generation.index.sha256,
      expiresAt:Infinity,counts:{registered:generation.registry.size}};
    if (kind === 'national') return {registryScope:stageNationalRegistryScope(active),baselineEvidence};
    const staff=createStageStaffRegistryAsset({env,fetchImpl,coordinateManifest:null});
    if (!staff) throw Error('OPSMAP_STAGE_PILOT_FIXED_SCOPE');
    const additional=await staff.read();
    const fixedScope=stageFixedMasterScope(active,additional,published);
    if (!fixedScope) throw Error('OPSMAP_STAGE_PILOT_FIXED_SCOPE');
    return {fixedScope,baselineEvidence};
  } finally {
    await seed.dispose();
  }
}

function worker(pilot, kind, receipt, scopes, signal, observe, onPid) {
  const fixed=kind === 'fixed';
  const path=fileURLToPath(new URL(fixed ? './run-stage-fixed-master.mjs' : './run-opsmap-data-sync.mjs',import.meta.url));
  const flags=['--max-old-space-size=144','--max-semi-space-size=8'];
  if (['national','recent-delivery','recent-orders'].includes(kind)) flags.push('--expose-gc');
  signal.throwIfAborted();
  const child=spawn(process.execPath,[...flags,path,fixed ? 'scheduled-task' : 'fixed-scheduled'],{
    env:pilot.env, detached:true, stdio:['pipe','pipe','pipe']
  });
  onPid(child.pid);
  const stop=()=> {
    if (child.pid) {
      try {process.kill(-child.pid,'SIGKILL');} catch (error) {if (error.code !== 'ESRCH') child.kill('SIGKILL');}
    }
  };
  signal.addEventListener('abort', stop, {once:true});
  if (signal.aborted) stop();
  child.stderr.setEncoding('utf8');
  let tail='';
  child.stderr.on('data',chunk=>{tail=(tail+chunk).slice(-300);});
  child.stdin.on('error',()=>{});
  child.stdin.end(JSON.stringify({receipt,scheduledKind:kind,taskProof:signStageScheduledTask(receipt,kind,pilot.secret),...scopes}));
  child.stdout.setEncoding('utf8');
  let text='',overflow=false;
  child.stdout.on('data',chunk=>{
    for (const character of chunk) {
      if (character !== '\n') {
        if (!overflow) text+=character;
        overflow ||= text.length > 4096;
        continue;
      }
      if (!overflow && text.startsWith('{')) {
        try {
          const row=JSON.parse(text);
          if (row.runId === receipt.runId) observe(row);
        } catch {}
      }
      text='';overflow=false;
    }
  });
  return new Promise(resolve=>{
    child.once('error',()=>resolve({exitCode:null}));
    child.once('close',exitCode=>{
      const code=tail.trim().split('\n').at(-1);
      resolve({exitCode,...(exitCode && /^[A-Z][A-Z0-9_]{1,95}$/.test(code) ? {error:code} : {})});
    });
  }).finally(()=>{signal.removeEventListener('abort',stop);stop();});
}

export function verifyStagePilotRegistryScans(observations) {
  // The scoped registry collector checks active (Y) records across all
  // three centers. It preserves the unrelated rows in the existing ledger.
  return observations.length===centers.length && centers.every(center=>observations.some(row=>
    row.center===center&&row.registrationState==='Y'&&row.state==='VERIFIED'&&
    Number.isSafeInteger(row.pages)&&row.pages>0&&Number.isSafeInteger(row.expectedTotal)&&
    row.expectedTotal>=0&&row.collectedRows===row.expectedTotal));
}

function observeWork(kind) {
  const scopes=new Set();
  const phases=new Map();
  const observations=new Map();
  let result, comparison;
  const counts=(row,keys)=>Object.fromEntries(keys.flatMap(key=>
    Number.isSafeInteger(row[key])?[ [key,row[key]] ]:[]));
  return {
    observe(row) {
      if(row.component==='opsmap-stage-pilot-source'&&row.kind===kind){
        const key=row.center??kind;
        observations.set(key,{date:row.date,state:row.state,center:row.center,
          ...counts(row,['before','observed','added','removed','changed','detailRows','priorRoutes','changedRoutes',
            'deliveryCount','priorDeliveryCount','linked','priorLinked','candidates'])});
        if(row.beforeKnown===true&&Number.isSafeInteger(row.observed))scopes.add(key);
      }
      if(row.component==='opsmap-national-registry-sync'&&['PUBLISHED','VERIFIED_NOOP'].includes(row.state))
        comparison={count:row.count,changes:row.changes};
      if(row.component==='opsmap-fixed-master-sync'&&['PUBLISHED','VERIFIED_NOOP'].includes(row.state))
        comparison=counts(row,['count','matched','changed','unchanged','added','removed','sourceRows']);
      if (row.component === 'opsmap-stage-job-result' && row.job === kind && allowed.has(row.state))
        result={state:row.state,error:/^[A-Z][A-Z0-9_]{1,95}$/.test(row.error || '') ? row.error : null};
      if (row.component === 'opsmap-stage-job-memory' && /^[A-Z0-9_]{1,45}$/.test(row.phase))
        phases.set(row.phase,Object.fromEntries(['rss','heapUsed','external','arrayBuffers','peakRss']
          .filter(key=>Number.isSafeInteger(row[key]) && row[key]>=0 && row[key]<=1024**3)
          .map(key=>[key,row[key]])));
      if (kind === 'fixed' && row.component === 'opsmap-fixed-master-excel-center' && ['011','012','013'].includes(row.center)) {
        observations.set(row.center,{center:row.center,state:row.state,...counts(row,['sourceRows','acceptedRows','changedRows'])});
        if(Number.isSafeInteger(row.sourceRows)&&row.sourceRows>0)scopes.add(row.center);
      }
      if (kind === 'national' && row.component === 'opsmap-national-registry-source' &&
          centers.includes(row.center) && ['Y','N'].includes(row.status)) {
        const key=row.center+':'+row.status;
        observations.set(key,{center:row.center,registrationState:row.status,state:row.state,reason:row.reason,
          ...counts(row,['collectedRows','reportedTotal','expectedTotal','pages','page'])});
        if(row.state==='VERIFIED'&&Number.isSafeInteger(row.collectedRows))scopes.add(key);
      }
      if (kind === 'recent' && row.component === 'opsmap-freshon-night-dispatch' &&
          ['VERIFIED','ZERO_VERIFIED'].includes(row.state) && centers.includes(row.centerKey))
        scopes.add(row.centerKey);
      if (kind === 'recent-orders' && row.component === 'opsmap-recent-orders-source' &&
          row.state === 'VERIFIED' && centers.includes(row.centerKey))
        scopes.add(row.centerKey);
      if (kind === 'recent-delivery' && row.component === 'opsmap-recent-delivery-source' &&
          row.state === 'VERIFIED_PARTIAL' && centers.includes(row.centerKey))
        scopes.add(row.centerKey);
    },
    summary() {
      return {result,scopes:[...scopes],phases:Object.fromEntries(phases),observations:[...observations.values()],comparison};
    }
  };
}

async function readFixedAuditHead(env,fetchImpl) {
  const [{stageFixedMasterStorage},{validateFixedEnvelope}]=await Promise.all([
    import('../src/stageFixedMasterSync.js'),import('../src/fixedVehicleStore.js')]);
  const store=stageFixedMasterStorage({env,fetchImpl});
  const {value:head}=await store.read('fixed-master-daily-v1/head.json');
  const ref=head?.current;
  if(!/^[a-f0-9]{64}$/.test(ref?.version??''))throw Error('OPSMAP_PILOT_FIXED_AUDIT_HEAD');
  const {value}=await store.read('fixed-master-daily-v1/projection-'+ref.version+'.json');
  const {envelope}=validateFixedEnvelope(value,{materialize:false});
  if(envelope.version!==ref.version||envelope.checkedAt!==ref.checkedAt||envelope.count!==ref.count||
      createHash('sha256').update(JSON.stringify(envelope.rows)).digest('hex')!==ref.rowsHash)
    throw Error('OPSMAP_PILOT_FIXED_AUDIT_INTEGRITY');
  return {head,envelope};
}

function compareFixedAudit(before,{head,envelope},receipt) {
  if(head.lastSuccess?.runId!==receipt.runId||head.attempt?.state!=='VERIFIED')
    throw Error('OPSMAP_PILOT_FIXED_AUDIT_RUN');
  const fields=['baseVehicle','baseVehicleGroup','baseVehicleState','baseVehicleEmptyVerified',
    'Mon','Tue','Wed','Thu','Fri','Sat','Sun'];
  const byField=Object.fromEntries(fields.map(field=>[field,0]));
  const byCenter={};
  const prior=new Map(before.envelope.rows.map(row=>[row[0],row]));
  let added=0,changed=0;
  const values=tuple=>[tuple[1],tuple[2],tuple[3],tuple[5]===true,
    ...Array.from({length:7},(_,index)=>tuple[4]?.[index]??null)];
  for(const row of envelope.rows){
    const old=prior.get(row[0]);
    if(!old){added++;continue;}
    prior.delete(row[0]);
    const left=values(old),right=values(row);
    const diff=fields.filter((_,index)=>left[index]!==right[index]);
    if(diff.length){
      changed++;
      byCenter[row[2]]=(byCenter[row[2]]??0)+1;
      for(const field of diff)byField[field]++;
    }
  }
  const coverage=head.lastSuccess.coverage;
  return {beforeVersion:before.envelope.version,afterVersion:envelope.version,
    beforeCount:before.envelope.count,afterCount:envelope.count,added,removed:prior.size,changed,byField,byCenter,
    retainedUnconfirmed:coverage.retainedUnconfirmedCount,sourceRows:coverage.sourceRows,
    workbookHashes:coverage.centers.map(({center,sha256})=>({center,sha256}))};
}

async function runJob({env,fetchImpl,pilot,kind,receipt,signal}) {
  const start=await snapshot();
  const peakFd=await phasePeak();
  const at=performance.now();
  const controller=new AbortController();
  const active=AbortSignal.any([signal,controller.signal]);
  let sampled=start.bytes, swap=start.swap, count=1, sampling, exitCode=null, failure=null;
  let childPid,baselineEvidence,fixedAudit, parentRss=start.parentRss, workerRss=null;
  const sample=()=> {
    if (sampling) return;
    const status=childPid ? readFile('/proc/'+childPid+'/status','utf8').catch(()=>null) : null;
    sampling=Promise.all([snapshot(),status]).then(([usage,processStatus])=>{
      sampled=Math.max(sampled,usage.bytes); swap=Math.max(swap,usage.swap); count++;
      parentRss=Math.max(parentRss,usage.parentRss);
      const rss=Number(/^VmRSS:\s+(\d+) kB$/m.exec(processStatus || '')?.[1]);
      if (Number.isSafeInteger(rss)) workerRss=Math.max(workerRss ?? 0,rss*1024);
      if (!stageSyncHeadroom(usage,true)) controller.abort(Error('OPSMAP_JOBS_MEMORY_GUARD'));
    }).catch(()=>controller.abort(Error('OPSMAP_STAGE_PILOT_CGROUP'))).finally(()=>{sampling=null;});
  };
  const timer=setInterval(sample,500);
  timer.unref();
  const evidence=observeWork(kind);
  try {
    active.throwIfAborted();
    if (!stageSyncHeadroom(start)) throw Error('OPSMAP_JOBS_MEMORY_GUARD');
    const {baselineEvidence:baseline,...prepared}=await registryScope(kind,env,(input,options={})=>fetchImpl(input,{...options,
      signal:options.signal ? AbortSignal.any([active,options.signal]) : active}));
    baselineEvidence=baseline;
    active.throwIfAborted();
    if (!stageSyncHeadroom(await snapshot())) throw Error('OPSMAP_JOBS_MEMORY_GUARD');
    const before=await readFixedAuditHead(env,fetchImpl);
    const result=await worker(pilot,kind,receipt,prepared,active,evidence.observe,pid=>{childPid=pid;});
    if(result.exitCode===0&&!result.error)fixedAudit=compareFixedAudit(before,await readFixedAuditHead(env,fetchImpl),receipt);
    exitCode=result.exitCode;
    failure=result.error ?? null;
  } catch (error) {
    failure=/^[A-Z][A-Z0-9_]{1,95}$/.test(error?.message || '') ? error.message : 'OPSMAP_STAGE_PILOT_TASK';
  } finally {
    clearInterval(timer);
    await sampling;
  }
  const peak=await endPhasePeak(peakFd).catch(()=>null);
  const end=await snapshot();
  const memoryEvents=delta(start.events,end.events,memoryFields);
  const {result,scopes,phases,observations,comparison}=evidence.summary();
  const error=signal.aborted ? 'OPSMAP_STAGE_PILOT_DEADLINE' :
    controller.signal.reason?.message ?? failure ?? result?.error ?? null;
  const state=error || exitCode !== 0 || !result ? error?.endsWith('DEADLINE') ? 'INTERRUPTED' : 'FAILED' : result.state;
  const required={fixed:3,recent:3,'recent-orders':3,'recent-delivery':1,wms:1,postal:1}[kind];
  const sourceObserved=kind==='national'?verifyStagePilotRegistryScans(observations):scopes.length===required;
  return {kind,state,error,exitCode,durationMs:Math.round(performance.now()-at),startBytes:start.bytes,endBytes:end.bytes,
    peakSampledBytes:Math.max(sampled,end.bytes),sampleCount:count+1,phaseKernelPeakBytes:peak,aggregateKernelPeakBytes:end.peak,
    memoryEvents,swapPeakSampledBytes:Math.max(swap,end.swap),cpu:delta(start.cpu,end.cpu,cpuFields),
    txBytes:delta(start.network,end.network,['tx']).tx,parentPeakSampledRss:Math.max(parentRss,end.parentRss),
    workerPeakSampledRss:workerRss,
    ...(kind==='wms' ? {wmsEvidence:sourceObserved ? 'MIS_PROJECTION_ONLY' : 'SOURCE_NOT_REOBSERVED'} : {}),
    scopes,phases,sourceObserved,observations,comparison,baselineEvidence,fixedAudit,
    verified:!error && exitCode===0 && ['PUBLISHED','VERIFIED_NOOP'].includes(state) && sourceObserved &&
      Object.values(memoryEvents).every(value=>value===0)};
}

export async function runOpsmapStagePilot({env,runId,deadlineAt,signal,log=console.log,fetchImpl,childEnv}) {
  if (!/^[a-f0-9]{64}$/.test(runId || '') || typeof fetchImpl !== 'function' || !childEnv || !signal ||
      env?.RENDER_SERVICE_ID !== STAGE_SERVICE || env.RENDER_EXTERNAL_URL !== STAGE_ORIGIN ||
      !isStagePilotEnvironment(env) || !env.OPSMAP_STAGE_PILOT_SCRATCH ||
      childEnv.OPSMAP_STAGE_PILOT_SCRATCH !== env.OPSMAP_STAGE_PILOT_SCRATCH ||
      childEnv.OPSMAP_STAGE_PILOT_DEADLINE !== String(deadlineAt) ||
      childEnv.OPSMAP_STAGE_SYNC_WRITE_TOKEN !== env.OPSMAP_STAGE_SYNC_WRITE_TOKEN ||
      !childEnv.NODE_OPTIONS?.endsWith('/opsmapStagePilotTransport.js') ||
      !Number.isSafeInteger(deadlineAt) || Date.now() >= deadlineAt || process.platform !== 'linux')
    throw Error('OPSMAP_STAGE_PILOT_CONFIG');
  const date=new Date(Date.now()+9*3600_000).toISOString().slice(0,10);
  if (deadlineAt > Date.parse(date+'T05:50:00+09:00')) throw Error('OPSMAP_STAGE_PILOT_DEADLINE');
  const active=AbortSignal.any([signal,AbortSignal.timeout(deadlineAt-Date.now())]);
  const secret=randomBytes(32).toString('hex');
  const pilot={secret,env:{...childEnv,OPSMAP_STAGE_SYNC_SCHEDULER_APPROVED:'1',
    OPSMAP_PRIMARY_CLOCK_SECRET:secret,OPSMAP_STAGE_SYNC_SCHEDULER_SECRET:secret}};
  const begin=await snapshot();
  const runs=[];
  for (const kind of outsidePilotScope) log(JSON.stringify({
    component:'opsmap-stage-pilot-job',runId,kind,state:'OUTSIDE_PILOT_SCOPE'
  }));
  for (const kind of jobs) {
    if (active.aborted) break;
    const receipt={date,issuedAt:new Date().toISOString(),runId};
    const evidence=await runJob({env,fetchImpl,pilot,kind,receipt,signal:active});
    runs.push(evidence);
    log(JSON.stringify({component:'opsmap-stage-pilot-job',runId,...evidence}));
    if (evidence.error==='OPSMAP_JOBS_MEMORY_GUARD' || evidence.error==='OPSMAP_STAGE_PILOT_CGROUP' ||
        Object.values(evidence.memoryEvents).some(value=>value!==0)) break;
  }
  const final=await snapshot();
  const verified=runs.length===jobs.length && runs.every(item=>item.verified);
  const within400MiB=final.peak<=target && runs.every(job=>job.swapPeakSampledBytes===0);
  log(JSON.stringify({component:'opsmap-stage-pilot-totals',runId,verified,plannedJobs:jobs.length,ranJobs:runs.length,
    aggregateKernelPeakBytes:final.peak,limitBytes:final.limit,startBytes:begin.bytes,endBytes:final.bytes,
    memoryEvents:delta(begin.events,final.events,memoryFields),cpu:delta(begin.cpu,final.cpu,cpuFields),
    txBytes:delta(begin.network,final.network,['tx']).tx,
    measuredWithin400MiB:within400MiB,coveredWithin400MiB:verified && within400MiB,officialWmsPairVerified:false}));
  return {verified};
}
