import {createHash} from 'node:crypto';
import {createFixedVehicleReader} from './fixedVehicleProjection.js';
import {createPrivateGithubJsonStore, fixedEnvelope, fixedTupleData, validateFixedEnvelope} from './fixedVehicleStore.js';
import {createFixedVehicleFileStore} from './opsmap-abc/fixedVehicleStore.js';
import {opsmapArchiveSite,opsmapArchiveWriteApproved} from './stageScope.js';
import {FRESHON_NIGHT_DISPATCH} from './opsmapSyncPolicy.js';
import {publicationStorageIncidentDate} from './stageScheduledJobs.js';

const MIS = 'https://mis.freshon.co.kr', fixedPath = '/bo/wm/standard/fixedAlctnList';
const repo = 'mingu0702-droid/freshon-cache', branch = 'stage/opsmap-snapshots';
const prefix = 'fixed-master-daily-v1/', headFile = prefix + 'head.json';
const baselineFile = 'fixed-vehicle-projection-v1.json';
const maxSourcePageBytes = 8 * 1024 * 1024;
const objectFile = ref => prefix + 'projection-' + ref.version + '.json';
const centers = ['011', '012', '013'];
const weekdays = ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];
export const FIXED_MASTER_EXCEL_SOURCE = 'FRESHON_FIXED_DISPATCH_EXCEL';
const hash = /^[a-f0-9]{64}$/;
const maxRegisteredStores = 30_000;
const safeCode = /^(?:FIXED_(?:MASTER|STORE)_[A-Z_]{1,70})$/;
const noRetry = new Set(['FIXED_MASTER_SESSION_UNAVAILABLE','FIXED_MASTER_AUTH_REQUIRED','FIXED_MASTER_FORBIDDEN']);
const nowISO = t => new Date(t).toISOString();
const validTime = v => typeof v === 'string' && Number.isFinite(Date.parse(v)) && nowISO(Date.parse(v)) === v;
const kstDay = t => nowISO(t + 9 * 3600000).slice(0,10);
export const isFixedMasterDay = value => typeof value==='string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(value)) && nowISO(Date.parse(value)).slice(0,10)===value;
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const fail = code => Object.assign(Error(code), {code});
const failureCode = e => safeCode.test(e?.code || e?.message || '') ? e.code || e.message : 'FIXED_MASTER_DAILY_FAILED';
const validRef = ref => ref && hash.test(ref.version) && hash.test(ref.rowsHash) && hash.test(ref.ledgerSha256) &&
  validTime(ref.checkedAt) && Number.isSafeInteger(ref.count) && ref.count > 0 && ref.count <= maxRegisteredStores;
function observationFromSuccess(ref, success) {
  const evidence=success?.coverage;
  return {ref,observedAt:evidence?.sourceObservedAt,publishedAt:success?.at,runId:success?.runId,
    registryGeneration:evidence?.registryGeneration,sourceRows:evidence?.sourceRows,registryCount:evidence?.ledgerCount};
}
function validObservation(date, observation) {
  const {ref,observedAt,publishedAt,runId,registryGeneration,sourceRows,registryCount}=observation || {};
  return validRef(ref) && validTime(observedAt) && kstDay(Date.parse(observedAt))===date &&
    validTime(publishedAt) && ref.checkedAt<=observedAt && observedAt<=publishedAt &&
    hash.test(runId || '') && hash.test(registryGeneration || '') &&
    Number.isSafeInteger(sourceRows) && Number.isSafeInteger(registryCount) &&
    registryCount>=ref.count && registryCount<=maxRegisteredStores && sourceRows>=ref.count;
}
function observedDate(value) {
  return validTime(value) ? kstDay(Date.parse(value)) : null;
}
const minute = 60_000;
const customerCode = /^[A-Z]\d{1,20}$/;

export const FIXED_MASTER_DAILY_TTL = 26 * 3600000;
export const FIXED_MASTER_WORKER_LIMIT = 45 * minute;
const attemptLeaseMs = FIXED_MASTER_WORKER_LIMIT + 5 * minute;
const headWriteAttempts = 3;
const attemptExpired = (attempt, now) => attempt?.state==='RUNNING' && now-Date.parse(attempt.startedAt)>=attemptLeaseMs;
export const FIXED_MASTER_SCOPE_INPUT_LIMIT = 1024 * 1024;
export const stageFixedMasterSyncEnabled = env => Boolean(opsmapArchiveSite(env)) && env.OPSMAP_STAGE_FIXED_MASTER_SYNC_APPROVED === '1';

function validateFixedMasterScope(scope) {
  const {generation, ledgerSha256, codes} = scope || {};
  if (!hash.test(generation || '') || !hash.test(ledgerSha256 || '') || !Array.isArray(codes) ||
      !codes.length || codes.length > maxRegisteredStores || codes.some(code => typeof code !== 'string' || !customerCode.test(code)) ||
      new Set(codes).size !== codes.length) throw fail('FIXED_MASTER_DAILY_SCOPE');
  return {generation, ledgerSha256, codes};
}

export function stageDispatchFixedMasterScope(active, dispatch) {
  if(!hash.test(active?.ledger?.sha256||'')||dispatch?.complete!==true||
      dispatch.verifiedScopes!==270||!hash.test(dispatch.version||'')||!Array.isArray(dispatch.rows))return null;
  return {...validateFixedMasterScope({generation:dispatch.version,ledgerSha256:active.ledger.sha256,
    codes:dispatch.rows.map(([code])=>code).sort()}),dispatchScoped:true};
}

export function stageFixedMasterScope(active, additionalRegistry, nationalRegistry) {
  if (active?.expiresAt !== Infinity || !(active.registry instanceof Map) ||
      active.registry.size !== active.counts?.registered) return null;
  if (nationalRegistry) {
    const {ref,rows}=nationalRegistry;
    if (!hash.test(ref?.version||'') || !Array.isArray(rows)) return null;
    const codes=new Set([...active.registry.keys(),...(additionalRegistry?.snapshot.rows||[]).map(row=>row.customerCode)]);
    for(const row of rows) {
      if (row.lifecycle==='ACTIVE') codes.add(row.customerCode);
      else if (row.lifecycle==='DELETED') codes.delete(row.customerCode);
    }
    return validateFixedMasterScope({generation:digest([active.generation,ref.version]),
      ledgerSha256:active.ledger?.sha256,codes:[...codes]});
  }
  if (additionalRegistry) {
    const {snapshot} = additionalRegistry;
    if (!snapshot?.complete || !hash.test(snapshot.version || '') || !Array.isArray(snapshot.rows) ||
        snapshot.rows.some(row => active.registry.has(row.customerCode))) return null;
    return validateFixedMasterScope({generation:digest([active.generation,snapshot.version]),
      ledgerSha256:active.ledger?.sha256,codes:[...active.registry.keys(),...snapshot.rows.filter(row=>row.lifecycle==='ACTIVE').map(row=>row.customerCode)]});
  }
  return validateFixedMasterScope({generation:active.generation, ledgerSha256:active.ledger?.sha256,
    codes:[...active.registry.keys()]});
}

export function stageFixedMasterStorage({env=process.env, fetchImpl=fetch, write=false, retryReads=false, onReadRetry}={}) {
  if (!stageFixedMasterSyncEnabled(env) || env.OPSMAP_STAGE_SYNC_REMOTE_APPROVED !== '1' ||
      write && (!opsmapArchiveWriteApproved(env) || env.OPSMAP_STAGE_SYNC_PUBLISH_APPROVED !== '1')) throw fail('FIXED_STORE_STAGE_APPROVAL');
  const token = write ? env.OPSMAP_STAGE_SYNC_WRITE_TOKEN ||
    (env.OPSMAP_STAGE_SYNC_USE_SNAPSHOT_WRITER === '1' && env.OPSMAP_SNAPSHOT_STORE_TOKEN)
    : env.OPSMAP_STAGE_SYNC_READ_TOKEN || env.OPSMAP_SNAPSHOT_STORE_TOKEN || env.OPSMAP_SHADOW_GITHUB_READ_TOKEN;
  if (!token) throw fail('FIXED_STORE_STAGE_CREDENTIALS');
  const root = 'https://api.github.com/repos/' + repo, contents = root + '/contents/opsmap-stage/';
  function scopedFetch(input, options={}) {
    const url=new URL(input), endpoint=url.origin+url.pathname, method=options.method || 'GET';
    const file=endpoint.startsWith(contents) ? endpoint.slice(contents.length) : '';
    const primary=opsmapArchiveSite(env)==='primary';
    const checkpoint=primary
      ? /^fixed-master-daily-v1\/primary-jobs(?:-wms-night)?-\d{4}-\d{2}-\d{2}\.json$/.test(file)
      : /^fixed-master-daily-v1\/(?:dispatch|jobs(?:-wms-night)?)-\d{4}-\d{2}-\d{2}\.json$/.test(file);
    const dailyFile = file===headFile || checkpoint || /^fixed-master-daily-v1\/projection-[a-f0-9]{64}\.json$/.test(file);
    const ref=url.searchParams.get('ref');
    const exactProjection=write && (file===headFile||primary&&checkpoint||/^fixed-master-daily-v1\/projection-[a-f0-9]{64}\.json$/.test(file)) &&
      /^[a-f0-9]{40}$/.test(ref||'');
    const read = method==='GET' && (write&&endpoint===root+'/git/ref/heads/'+branch&&!url.search||(dailyFile || file===baselineFile) && url.searchParams.size===1 &&
      (ref===branch || exactProjection) || !url.search && (endpoint===root ||
      endpoint.startsWith(root+'/git/blobs/') && /^[a-f0-9]{40}$/.test(endpoint.split('/').at(-1))));
    const put = method==='PUT' && write && dailyFile && !url.search && JSON.parse(options.body).branch===branch;
    if ((!read && !put) || url.username || url.password || url.hash) throw fail('FIXED_STORE_STAGE_SCOPE');
    return fetchImpl(input,{...options,redirect:'error'});
  }
  const api=createPrivateGithubJsonStore({env:{GITHUB_CACHE_REPO:repo,GITHUB_CACHE_BRANCH:branch,
    GITHUB_CACHE_DIR:'opsmap-stage',GITHUB_TOKEN:token},fetchImpl:scopedFetch,diagnoseReads:retryReads,recoverWrites:write&&opsmapArchiveSite(env)==='primary'});
  const read=retryReads ? async (name,options)=>{
    try{return await api.read(name,options);}
    catch(error){
      if(error?.code!=='FIXED_STORE_NETWORK'&&error?.fixedDiagnostic?.retryable!==true)throw error;
      onReadRetry?.({code:error.code,reason:error.fixedDiagnostic?.reason??'REQUEST_INTERRUPTED'});
      return api.read(name,options);
    }
  } : api.read;
  return {read,...(write?{write:api.write}:{}),async loadBaseline(){return (await read(baselineFile)).value;}};
}

async function readHead(store) {
  const {value,sha}=await store.read(headFile);
  if (!value && !sha) return {head:{schema:1, current:null, previous:null, attempt:null, lastSuccess:null, lastFailure:null},sha:null};
  const a=value?.attempt,s=value?.lastSuccess,f=value?.lastFailure;
  if (!/^[a-f0-9]{40}$/.test(sha || '') || value?.schema!==1 ||
      value.current!==null&&!validRef(value.current) || value.previous!==null&&(!validRef(value.previous)||!value.current) ||
      a!==null&&(!hash.test(a?.runId || '')||!isFixedMasterDay(a.date)||![1,2].includes(a.count)||!validTime(a.startedAt)||
        !['RUNNING','VERIFIED','FAILED'].includes(a.state)) ||
      value.current!==null && (a===null || s===null) ||
      s!==null&&(!value.current||!validTime(s?.at)||!isFixedMasterDay(s.date)||s.version!==value.current.version||!hash.test(s.runId)) ||
      f!==null&&(!validTime(f?.at)||!safeCode.test(f.code)||!hash.test(f.runId))) throw fail('FIXED_STORE_DAILY_HEAD');
  if (value.observations!==undefined) {
    const expected=observationFromSuccess(value.current,s);
    const date=observedDate(expected.observedAt), indexed=value.observations?.[date];
    // A rollback writer may advance the verified head without adding an archive entry.
    if (!validObservation(date,expected) || !value.observations || typeof value.observations!=='object' ||
        Array.isArray(value.observations) || Object.entries(value.observations).some(([day, entry])=>!validObservation(day,entry)) ||
        indexed && indexed.observedAt>=expected.observedAt && JSON.stringify(indexed)!==JSON.stringify(expected)) {
      throw fail('FIXED_STORE_DAILY_HISTORY');
    }
  }
  if(value.retainedByDate!==undefined &&
      (!value.retainedByDate || typeof value.retainedByDate!=='object' || Array.isArray(value.retainedByDate) ||
        Object.entries(value.retainedByDate).some(([date,entry])=>!isFixedMasterDay(date) ||
          !hash.test(entry?.runId||'') || !Array.isArray(entry.codes) || entry.codes.length>maxRegisteredStores ||
          entry.codes.some(code=>typeof code!=='string'||!customerCode.test(code))))) throw fail('FIXED_STORE_DAILY_HISTORY');
  return {head:value,sha};
}

async function verifiedObject(store, ref, {writeConflict,commit}={}) {
  let {value,sha}=await store.read(objectFile(ref),{ref:commit});
  if(commit&&value===null&&sha===null){
    await new Promise(resolve=>setTimeout(resolve,500));
    ({value,sha}=await store.read(objectFile(ref),{ref:commit}));
  }
  if (value===null && sha===null) {
    if(writeConflict)throw writeConflict;
    throw Object.assign(fail('FIXED_STORE_DAILY_OBJECT'),{fixedDiagnostic:{reason:commit?'COMMITTED_OBJECT_MISSING':'OBJECT_NOT_FOUND'}});
  }
  const envelope=validateFixedEnvelope(value,{materialize:false}).envelope;
  if (envelope.version!==ref.version || envelope.checkedAt!==ref.checkedAt || envelope.count!==ref.count ||
      digest(envelope.rows)!==ref.rowsHash) throw fail('FIXED_STORE_DAILY_OBJECT');
  return envelope;
}

function verifyProjection(result, scope, baseline, observedAt, skipRefresh) {
  const {data,meta}=result || {};
  const excel=meta?.source===FIXED_MASTER_EXCEL_SOURCE;
  if (!Array.isArray(data) || !excel&&meta?.readHttp!==200 ||
      meta.centers?.length!==centers.length || !Number.isSafeInteger(meta.sourceRows) ||
      meta.centers.some((item,i)=>item.center!==centers[i] || !Number.isSafeInteger(item.declaredRows) ||
        item.declaredRows<1 || item.declaredRows!==item.sourceRows ||
        (excel ? item.duplicateCustomerRows!==0 || !hash.test(item.sha256 || '') || !validTime(item.observedAt) ||
          observedDate(item.observedAt)!==observedDate(observedAt) || item.observedAt>observedAt
          : item.pages!==Math.ceil(item.sourceRows/1000))) ||
      meta.centers.reduce((n,c)=>n+c.sourceRows,0)!==meta.sourceRows ||
      !Number.isSafeInteger(meta.uniqueCustomers) || meta.uniqueCustomers>meta.sourceRows ||
      excel && (meta.uniqueCustomers!==meta.sourceRows || new Set(meta.centers.map(c=>c.sha256)).size!==centers.length) ||
      (meta.projectedCustomers ?? meta.uniqueCustomers)!==data.length || meta.uniqueCustomers<data.length ||
      new Set(data.map(row=>row.customerCode)).size!==data.length) {
    throw fail('FIXED_MASTER_DAILY_INCOMPLETE');
  }
  if (excel && (!baseline || meta.baselineVersion!==baseline.version ||
      meta.centers.some(item=>item.observedAt<=baseline.checkedAt))) throw fail('FIXED_STORE_DAILY_SUPERSEDED');
  const rows=data.filter(row=>scope.has(row.customerCode)&&!skipRefresh.has(row.customerCode));
  const byCode=new Map(rows.map(row=>[row.customerCode,row]));
  if (rows.some(row=>row.baseVehicleState==='CONFLICT') || baseline?.rows.some(row=>{
    if (!scope.has(row[0]) || skipRefresh.has(row[0])) return false;
    if (row[3]!=='VERIFIED_MASTER') return false;
    const incoming=byCode.get(row[0]);
    if (excel) return incoming && (incoming.baseVehicleState!=='VERIFIED_MASTER' &&
      incoming.baseVehicleEmptyVerified!==true || row[4]?.some((value,i)=>value && !incoming.weekdays?.[weekdays[i]]));
    return !incoming || incoming.baseVehicleState!=='VERIFIED_MASTER'&&incoming.baseVehicleEmptyVerified!==true;
  })) throw fail('FIXED_MASTER_DAILY_ASSIGNMENT_GAP');
  const observedMatchedCount=rows.length;
  const retainedCodes=[];
  if(excel){
    if(!observedMatchedCount) throw fail('FIXED_MASTER_DAILY_ASSIGNMENT_GAP');
  }
  for(const tuple of baseline?.rows??[]){
    if(scope.has(tuple[0])&&!byCode.has(tuple[0])&&(excel||skipRefresh.has(tuple[0]))){
      rows.push(fixedTupleData(tuple));
      retainedCodes.push(tuple[0]);
    }
  }
  const coverage={ledgerCount:scope.size, matchedCount:rows.length, missingCount:scope.size-rows.length, sourceRows:meta.sourceRows,
    centers:meta.centers.map(({center,sourceRows,pages,duplicateCustomerRows,sha256,observedAt})=>({center,sourceRows,
      duplicateCustomerRows:Number.isSafeInteger(duplicateCustomerRows)?duplicateCustomerRows:null,
      ...(excel?{sha256,observedAt}:{pages})})),
    ...(excel?{source:FIXED_MASTER_EXCEL_SOURCE,baselineVersion:baseline.version,observedMatchedCount,
      retainedUnconfirmedCount:rows.length-observedMatchedCount}:{})};
  const sourceObservedAt=excel ? meta.centers.map(item=>item.observedAt).sort().at(-1) : observedAt;
  try {return {envelope:fixedEnvelope(rows,sourceObservedAt),coverage,sourceObservedAt,retainedCodes};}
  catch(error){
    const detail=error.fixedDiagnostic;
    if(detail){
      const location=result.locations?.get(rows[detail.rowIndex]?.customerCode);
      const fieldNames={customerCode:'estCd',baseVehicle:'mainCarSeqNm',baseVehicleGroup:'logCd',baseVehicleEmptyVerified:'mainCarSeqNm'};
      error.fixedDiagnostic={...detail,...location,...(location&&{
        field:fieldNames[detail.field]??(detail.field.startsWith('weekdays.')?'carSeq'+detail.field.slice(9)+'Nm':detail.field)
      })};
    }
    throw error;
  }
}

// Callers authenticate the signed schedule or explicitly approved Stage recovery.
// The reservation and verified pointer share a CAS so a late process cannot publish over a new run.
export async function syncStageFixedMaster({store, receipt, scope: input, readMaster, loadBaseline, skipRefresh=new Set(), workerRecovery=false, now=Date.now}) {
  if (!hash.test(receipt?.runId || '') || receipt.date!==kstDay(now())) throw fail('FIXED_MASTER_DAILY_RECEIPT');
  const scope=validateFixedMasterScope(input), codes=new Set(scope.codes);
  const {head,sha}=await readHead(store);
  const old=head.attempt, sameDay=old?.date===receipt.date, runId=receipt.runId;
  const today=head.lastSuccess?.date===receipt.date ||
    validTime(head.lastSuccess?.at)&&kstDay(Date.parse(head.lastSuccess.at))===receipt.date;
  if (today) return {state:'ALREADY_VERIFIED',runId};
  // A signed collector retry reuses the receipt and the fenced head. The
  // dispatch-scoped worker can also recheck a failed Excel field once by code.
  const failedScopedRun=input.dispatchScoped===true&&old?.state==='FAILED'&&head.lastFailure?.runId===runId;
  const customerRecovery=failedScopedRun&&receipt.date==='2026-12-09'&&old.count===2&&
    old.customerRecovery!==true&&head.lastFailure.code==='FIXED_MASTER_EXCEL_HTTP';
  const fieldRecovery=failedScopedRun&&(customerRecovery||old.count===1&&head.lastFailure.code==='FIXED_MASTER_EXCEL_FIELD');
  const storageRecovery=failedScopedRun&&receipt.date===publicationStorageIncidentDate&&old.count===1&&
    head.lastFailure.code==='FIXED_STORE_INVALID';
  const storageRetries=old?.storageRetries??0;
  const delayedCreate=failedScopedRun&&Number.isInteger(storageRetries)&&storageRetries>=0&&storageRetries<6&&
    old.count===(storageRetries?2:1)&&head.lastFailure.code==='FIXED_STORE_CREATE_TRANSIENT'&&
    hash.test(head.lastFailure.pendingVersion??'')&&head.lastFailure.generation===scope.generation;
  const takeover=workerRecovery&&sameDay&&old.runId===runId&&
    (fieldRecovery||storageRecovery||delayedCreate||old.count===1&&old.state==='RUNNING');
  if (!takeover&&old?.state==='RUNNING' && !attemptExpired(old,now())) return {state:'BUSY',runId};
  if (old?.runId===runId&&!takeover || !takeover&&sameDay && (old.count>=2 || old.state==='FAILED'&&noRetry.has(head.lastFailure?.code))) {
    return {state:'RETRY_HELD',runId};
  }
  // Legacy readers allow only 1 or 2. Fence storage-only retries separately.
  const attempt={runId,date:receipt.date,count:delayedCreate?2:customerRecovery?old.count:sameDay?old.count+1:1,
    ...(delayedCreate&&{storageRetries:storageRetries+1}),
    startedAt:nowISO(now()),state:'RUNNING',...(customerRecovery&&{customerRecovery:true})};
  try {await store.write(headFile,{...head,attempt},sha);}
  catch (e) {if (e.code==='FIXED_STORE_CONFLICT') return {state:'BUSY',runId};throw e;}
  async function finish(fields) {
    for (let i=0;i<headWriteAttempts;i++) {
      const {head:latest,sha:latestSha}=await readHead(store);
      if (latest.attempt?.runId!==runId || latest.attempt.state!=='RUNNING' ||
          latest.attempt.startedAt!==attempt.startedAt ||
          JSON.stringify(latest.current)!==JSON.stringify(head.current)) throw fail('FIXED_STORE_DAILY_SUPERSEDED');
      try {
        await store.write(headFile,{...latest,...fields(latest)},latestSha);
        return;
      } catch (error) {
        if (error.code!=='FIXED_STORE_CONFLICT' || i===headWriteAttempts-1) throw error;
      }
    }
  }
  let phase='BASELINE_READ',pendingVersion;
  try {
    if(delayedCreate){
      const late=await store.read(objectFile({version:head.lastFailure.pendingVersion}));
      if(late.sha||late.value)throw fail('FIXED_STORE_LATE_OBJECT_REVIEW');
    }
    const saved=head.current ? await verifiedObject(store,head.current) : null;
    const fallback=loadBaseline ? await Promise.resolve().then(loadBaseline).catch(error=>{if(!saved)throw error;return null;}) : null;
    const approved=fallback ? validateFixedEnvelope(fallback,{materialize:false}).envelope : null;
    const baseline=approved && (!saved || approved.checkedAt>saved.checkedAt) ? approved : saved;
    let result;
    phase='SOURCE_READ';
    try {
      const refreshCodes=skipRefresh.size?new Set([...codes].filter(code=>!skipRefresh.has(code))):codes;
      result=await readMaster(refreshCodes,baseline);
    } catch (error) {
      if (error.name==='TimeoutError') throw fail('FIXED_MASTER_DAILY_TIMEOUT');
      throw error;
    }
    phase='SOURCE_PROJECTION';
    const {envelope,coverage,sourceObservedAt,retainedCodes}=verifyProjection(result,codes,baseline,nowISO(now()),skipRefresh);
    if (baseline && Date.parse(envelope.checkedAt)<=Date.parse(baseline.checkedAt)) throw fail('FIXED_STORE_DAILY_SUPERSEDED');
    const rowsHash=digest(envelope.rows);
    const unchanged=head.current?.rowsHash===rowsHash;
    const current=unchanged ? {...head.current,ledgerSha256:scope.ledgerSha256} : {version:envelope.version,
      checkedAt:envelope.checkedAt,rowsHash,ledgerSha256:scope.ledgerSha256,count:envelope.count};
    if (!unchanged) {
      const file=objectFile(current);
      let writeConflict, commit;
      for (let i=0;i<headWriteAttempts;i++) {
        phase='CANDIDATE_READ';
        const present=await store.read(file);
        if (present.value!==null || present.sha!==null) break;
        phase='CANDIDATE_WRITE';pendingVersion=current.version;
        try {
          commit=await store.write(file,envelope,null,{confirmCommit:true});
          writeConflict=undefined;
          break;
        } catch (error) {
          if (error.code!=='FIXED_STORE_CONFLICT') throw error;
          writeConflict=error;
        }
      }
      phase='CANDIDATE_READBACK';
      await verifiedObject(store,current,{writeConflict,commit});
    }
    const at=nowISO(now());
    const observedDay=observedDate(sourceObservedAt);
    // The same CAS publishes the current pointer and its dated observation.
    // An unchanged day records new evidence without copying the projection.
    const lastSuccess={runId,date:receipt.date,at,version:current.version,
      coverage:{...coverage,sourceObservedAt,registryGeneration:scope.generation}};
    phase='HEAD_PUBLISH';
    await finish(latest=>{
      const previousObservation=observationFromSuccess(latest.current,latest.lastSuccess);
      const previousDay=observedDate(previousObservation.observedAt);
      const observations={...(validObservation(previousDay,previousObservation)?{[previousDay]:previousObservation}:{}),
        ...latest.observations,[observedDay]:observationFromSuccess(current,lastSuccess)};
      const retainedByDate={...latest.retainedByDate};
      if(retainedCodes.length)retainedByDate[observedDay]={runId,codes:retainedCodes};
      else delete retainedByDate[observedDay];
      return {current,previous:unchanged?latest.previous:latest.current,attempt:{...attempt,state:'VERIFIED'},
        observations,lastSuccess,...(latest.retainedByDate || retainedCodes.length?{retainedByDate}:{})};
    });
    phase='HEAD_READBACK';
    let committed=(await readHead(store)).head;
    if(committed.attempt?.runId===runId&&committed.attempt.startedAt===attempt.startedAt&&
       committed.attempt.state==='RUNNING'){
      await new Promise(resolve=>setTimeout(resolve,500));
      committed=(await readHead(store)).head;
    }
    if (committed.observations?.[observedDay]?.runId!==runId ||
        committed.observations[observedDay].ref.version!==current.version) throw fail('FIXED_STORE_DAILY_READBACK');
    return {state:unchanged?'VERIFIED_NOOP':'PUBLISHED',runId,version:current.version,checkedAt:at,...(fieldRecovery&&{fieldRecovery:true}),...coverage};
  } catch (error) {
    const code=failureCode(error);
    await finish(()=>({attempt:{...attempt,state:'FAILED'},lastFailure:{runId,at:nowISO(now()),code,
      ...(phase==='CANDIDATE_WRITE'&&code==='FIXED_STORE_CREATE_TRANSIENT'&&{pendingVersion,generation:scope.generation})}})).catch(()=>{});
    throw Object.assign(fail(code),{fixedDiagnostic:{...error.fixedDiagnostic,phase}});
  }
}

export function createStageDailyFixedMasterReader({store, baseline,now=Date.now}) {
  let cached=null, currentKey, recentProjection, pendingProjection, baselineValue, info=null;
  const refKey=ref=>JSON.stringify([ref.version,ref.checkedAt,ref.rowsHash,ref.count]);
  async function readProjection(ref) {
    const key=refKey(ref);
    if(cached&&currentKey===key)return cached;
    if(recentProjection?.key===key)return recentProjection.envelope;
    if(pendingProjection?.key===key)return pendingProjection.promise;
    const pending={key};
    pending.promise=verifiedObject(store,ref).then(envelope=>{
      if(pendingProjection===pending)recentProjection={key,envelope};
      return envelope;
    }).finally(()=>{if(pendingProjection===pending)pendingProjection=null;});
    pendingProjection=pending;
    return pending.promise;
  }
  async function loadBaseline() {
    if (baselineValue===undefined) {
      const value=await baseline.load();
      baselineValue=value ? validateFixedEnvelope(value,{materialize:false}).envelope : null;
    }
    return baselineValue;
  }
  return {
    status:()=>info,
    async readObservation(date, codes) {
      if (!isFixedMasterDay(date)) throw fail('FIXED_MASTER_DAILY_DATE');
      let observation, retained, readError;
      try {
        const {head}=await readHead(store);
        const latest=observationFromSuccess(head.current,head.lastSuccess);
        observation=validObservation(date,latest)?latest:head.observations?.[date];
        const prior=head.retainedByDate?.[date];
        if(prior && prior.runId===observation?.runId)retained=new Set(prior.codes);
      }
      catch (error) {readError=error;}
      let envelope, meta;
      if (observation) {
        envelope=await readProjection(observation.ref);
        meta={state:'SCHEDULED_OBSERVATION',observedAt:observation.observedAt,publishedAt:observation.publishedAt,
          runId:observation.runId,registryGeneration:observation.registryGeneration,sourceRows:observation.sourceRows,
          registryCount:observation.registryCount};
      } else {
        envelope=await loadBaseline();
        if (!envelope || kstDay(Date.parse(envelope.checkedAt))!==date) {
          if (readError) throw readError;
          return null;
        }
        meta={state:'PRESERVED_MANUAL_OBSERVATION',observedAt:envelope.checkedAt,publishedAt:null,
          runId:null,registryGeneration:null,sourceRows:null,registryCount:null};
      }
      const requested=new Set(codes);
      const data=envelope.rows.filter(row=>requested.has(row[0])&&!retained?.has(row[0])).map(fixedTupleData);
      return {data,meta:{...meta,date,sourceAsOf:null,basis:'FIXED_DISPATCH_PRIMARY',version:envelope.version,
        matchedCount:envelope.count,unconfirmedRequestedCount:requested.size-data.length}};
    },
    async load() {
      let head;
      try {
        ({head}=await readHead(store));
        const expired=attemptExpired(head.attempt,now());
        const state=expired?'INTERRUPTED':head.attempt?.state||'NOT_PUBLISHED';
        const lastError=expired?'FIXED_MASTER_DAILY_ATTEMPT_EXPIRED':head.attempt?.state==='FAILED'?head.lastFailure?.code||null:null;
        if (head.current) {
          const initial=await loadBaseline().catch(()=>null);
          if (initial && initial.checkedAt>(head.lastSuccess.coverage?.sourceObservedAt||head.lastSuccess.at)) {
            info={state:expired?state:'APPROVED_BASELINE',lastError,
              lastFailureAt:head.lastFailure?.at||null};
            return initial;
          }
          cached=await readProjection(head.current);
          currentKey=refKey(head.current);
          const success=head.lastSuccess;
          const prior=head.retainedByDate?.[observedDate(success.coverage?.sourceObservedAt)];
          info={state,version:cached.version,lastSuccessAt:success.at,runId:success.runId,
            retainedCustomerCodes:prior?.runId===success.runId?prior.codes:[],
            sourceObservedAt:validTime(success.coverage?.sourceObservedAt)?success.coverage.sourceObservedAt:null,
            sourceObservationDate:observedDate(success.coverage?.sourceObservedAt),
            registryGeneration:hash.test(success.coverage?.registryGeneration || '')?success.coverage.registryGeneration:null,
            sourceRows:Number.isSafeInteger(success.coverage?.sourceRows)?success.coverage.sourceRows:null,
            matchedCount:cached.count,
            lastFailureAt:head.lastFailure?.at || null,lastError};
          return cached;
        }
        info={state,lastError:lastError||head.lastFailure?.code||null,
          lastFailureAt:head.lastFailure?.at||null};
      } catch (e) {
        const retained=cached && info?.version===cached.version ? info : null;
        info={...retained,state:'READ_FAILED',lastError:failureCode(e)};
        if (cached) return cached;
        if (head?.previous) {
          cached=await readProjection(head.previous).catch(()=>null);
          if(cached)currentKey=refKey(head.previous);
          if (cached) return cached;
        }
      }
      return loadBaseline();
    }
  };
}

export function createStageFixedMasterSource({env=process.env, fetchImpl=fetch, login, onScan, onPage, onPreflight,
  preflightOnly=false, allowFullRescan=false}={}) {
  if (!stageFixedMasterSyncEnabled(env) || env.FRESHON_BASE_URL && new URL(env.FRESHON_BASE_URL).origin!==MIS) {
    throw fail('FIXED_MASTER_STAGE_SOURCE_SCOPE');
  }
  // Keep the existing count and boundary rechecks while shortening the time between pages.
  const limit=AbortSignal.timeout(preflightOnly?3*minute:FIXED_MASTER_WORKER_LIMIT-5*minute);
  const firstPassBudget=120;
  let pageRequestLimit=firstPassBudget,rescanReserved=false;
  let cookie=env.FRESHON_COOKIE || '', attemptedLogin=false, calls=0;
  const reader=createFixedVehicleReader({
    pageConcurrency:2,
    verifyLastPage:true,
    strictPageCounts:true,
    preflightFirstPages:true,
    onScan,
    onPage,
    onPreflight,
    remainingPageRequests:()=>pageRequestLimit-calls,
    ...(allowFullRescan&&!preflightOnly?{reserveRescanRequests(required){
      // Fund at most one fresh center scan while keeping the ordinary 3-center
      // allowance intact. The unchanged overall deadline also covers the retry.
      if (rescanReserved || required>firstPassBudget) return false;
      rescanReserved=true;
      pageRequestLimit+=required;
      return true;
    }}:{}),
    async ensureSession(force) {
      limit.throwIfAborted();
      if (!force && cookie) return;
      if (attemptedLogin || !env.FRESHON_ID || !env.FRESHON_PASSWORD) throw fail('FIXED_MASTER_AUTH_REQUIRED');
      attemptedLogin=true;
      const approvedLogin=login || (async ()=>{
        const {config}=await import('./config.js');
        if (new URL(config.freshonBaseUrl).origin!==MIS) throw fail('FIXED_MASTER_STAGE_SOURCE_SCOPE');
        return (await import('./scraper/freshonDailyRoute.js')).loginFreshonSession();
      });
      const result=await approvedLogin();
      if (!result.cookie || result.cookie===cookie) throw fail('FIXED_MASTER_AUTH_REQUIRED');
      cookie=result.cookie;
    },
    async readJson(pathname,options) {
      if (pathname!==fixedPath || options.method!=='POST' || ++calls>pageRequestLimit) throw fail('FIXED_MASTER_STAGE_SOURCE_SCOPE');
      const pageDeadline=AbortSignal.timeout(options.timeoutMs);
      const body=new URLSearchParams(options.body);
      body.set('baecha',FRESHON_NIGHT_DISPATCH);
      let response;
      try {
        response=await fetchImpl(MIS+fixedPath,{method:'POST',redirect:'manual',body:body.toString(),
          signal:AbortSignal.any([limit,pageDeadline]),
          headers:{...options.headers,Accept:'application/json, text/plain, */*','X-Requested-With':'XMLHttpRequest',
            Origin:MIS,Referer:MIS+'/bo/main',Cookie:cookie}});
      } catch(error) {
        if(pageDeadline.aborted && !limit.aborted) throw Object.assign(Error('Freshon request timed out after 60s (fixed master)'),{status:504});
        throw error;
      }
      const reject=status=>{throw Object.assign(fail('FIXED_MASTER_READ_FAILED'),{status,diagnostic:{type:'http-error',status}});};
      if (response.status!==200 || response.headers.get('content-type')?.includes('text/html')) {
        await response.body?.cancel().catch(()=>{});
        reject(response.status>=300 && response.status<400 || response.status===200 ? 401 : response.status);
      }
      if (Number(response.headers.get('content-length'))>maxSourcePageBytes || !response.body) {
        await response.body?.cancel().catch(()=>{});
        throw fail('FIXED_MASTER_DAILY_PAGE_LIMIT');
      }
      const chunks=[];
      let bytes=0;
      for await (const chunk of response.body) {
        bytes+=chunk.length;
        if(bytes>maxSourcePageBytes) throw fail('FIXED_MASTER_DAILY_PAGE_LIMIT');
        chunks.push(chunk);
      }
      let json;
      try {json=JSON.parse(Buffer.concat(chunks,bytes).toString('utf8'));}
      catch {throw fail('FIXED_MASTER_DAILY_RESPONSE_INVALID');}
      if (!Array.isArray(json?.data)) reject(502);
      const center=new URLSearchParams(options.body).get('logCd');
      if (json.data.some(row=>row?.logCd!==center)) throw fail('FIXED_MASTER_STAGE_SOURCE_SCOPE');
      return json;
    },
    extractRows:value=>value?.data
  });
  return codes => reader({signal:limit,customerCodes:codes,preflightOnly});
}

export function stageFixedMasterBaseline({env,store}) {
  return env.OPSMAP_STAGE_FIXED_MASTER_FILE ?
    createFixedVehicleFileStore({env:{...env,OPSMAP_STAGE_VERIFY_ONLY:'1'}}) :
    {load:()=>store.loadBaseline()};
}

// Re-project the verified same-run snapshot only when the prior cohort can be reproduced.
// Never repeat the three center workbooks. The old immutable object remains recoverable.
export async function reconcileDispatchFixedScope({store,receipt,dispatch,previousDispatch,readCustomer,now=Date.now}){
  const {head,sha}=await readHead(store);
  const {runId,date}=receipt,success=head.lastSuccess,prior=success?.coverage;
  const group=window=>new Set(window.rows.map(([code])=>code));
  if(date!==kstDay(now())||head.attempt?.state!=='VERIFIED'||head.attempt.runId!==runId||
    success?.runId!==runId||success.date!==date||prior?.registryGeneration!==previousDispatch.version||
    dispatch.endDate!==date||previousDispatch.endDate>=date||
    [dispatch,previousDispatch].some(w=>!w.complete||w.verifiedScopes!==270||!hash.test(w.version)||
      !w.rows.length||w.rows.length>maxRegisteredStores||w.rows.length!==group(w).size||w.rows.some(([c])=>!customerCode.test(c)))||
    prior.ledgerCount!==previousDispatch.rows.length)throw fail('FIXED_STORE_SCOPE_MISMATCH');
  const before=group(previousDispatch),after=group(dispatch);
  const saved=await verifiedObject(store,head.current);
  if(saved.rows.some(([code])=>!before.has(code)))throw fail('FIXED_STORE_SCOPE_MISMATCH');
  const rows=saved.rows.filter(([code])=>after.has(code)).map(fixedTupleData);
  const entrants=[...after].filter(code=>!before.has(code));
  if(entrants.length>120)throw fail('FIXED_STORE_SCOPE_LIMIT');
  for(const code of entrants){
    const matches=[];
    for(const center of centers){
      const row=await readCustomer(center,code);
      if(row)matches.push(row);
    }
    if(matches.length!==1||matches[0].customerCode!==code||matches[0].baseVehicleState==='CONFLICT')
      throw fail('FIXED_STORE_SCOPE_TARGET');
    rows.push(matches[0]);
  }
  const at=nowISO(now());
  const envelope=fixedEnvelope(rows,at);
  const current={version:envelope.version,checkedAt:at,rowsHash:digest(envelope.rows),
    ledgerSha256:head.current.ledgerSha256,count:envelope.count};
  const retained=head.retainedByDate?.[date]?.codes?.filter(code=>after.has(code))??[];
  const lastSuccess={...success,at,version:current.version,coverage:{...prior,ledgerCount:after.size,
    registryGeneration:dispatch.version,matchedCount:rows.length,missingCount:after.size-rows.length,
    retainedUnconfirmedCount:retained.length,observedMatchedCount:rows.length-retained.length,
    originalObservedAt:prior.sourceObservedAt,sourceObservedAt:at,priorGeneration:previousDispatch.version,targetedCustomers:entrants.length,targetedAt:at}};
  const observation=observationFromSuccess(current,lastSuccess);
  if(!validObservation(date,observation)||kstDay(now())!==date)throw fail('FIXED_STORE_SCOPE_MISMATCH');
  const commit=await store.write(objectFile(current),envelope,null,{confirmCommit:true});
  await verifiedObject(store,current,{commit});
  await store.write(headFile,{...head,previous:head.current,current,lastSuccess,
    observations:{...head.observations,[date]:observation},
    retainedByDate:{...head.retainedByDate,[date]:{runId,codes:retained}}},sha);
  const committed=(await readHead(store)).head;
  if(committed.current?.version!==current.version||committed.lastSuccess?.runId!==runId)
    throw fail('FIXED_STORE_SCOPE_READBACK');
}
