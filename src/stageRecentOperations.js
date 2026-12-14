import {withFranchiseWmsDay} from './franchiseWmsDay.js';
import {createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes} from 'node:crypto';
import {promisify} from 'node:util';
import {createGunzip, createGzip, gzip, gunzip} from 'node:zlib';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {createPrivateGithubJsonStore} from './fixedVehicleStore.js';
import {freshonWmsVehicle} from './stageFreshonWmsDispatch.js';
import {datesFor, isDay} from './shadowCoverage/coverageFiles.js';
import {opsmapArchiveSite,opsmapArchiveWriteApproved} from './stageScope.js';
import {nationalRegistryEnvelope} from './nationalRegistryJsonStream.js';

export const RECENT_OPERATIONS_ROUTE = '/api/map-phase2b/private/recent-operations';
export const RECENT_OPERATIONS_BASELINE_END = '2026-11-17';
export const recentOperationsCenters = ['osan','yeongnam','honam'];
const reportPeriods = new Set(['7','30','60','90']);
const evidenceOrder = ['order_confirmed','dispatch_confirmed','delivery_completed'];
const sourceEvidence = {
  freshon_orders:['order_confirmed'], wms_dispatch:['dispatch_confirmed'],
  delivery_admin:['delivery_completed','dispatch_confirmed']
};
const binding = Buffer.from('opsmap-stage/recent-operations-v1');
const repository = 'mingu0702-droid/freshon-cache', branch = 'stage/opsmap-snapshots';
const prefix = 'recent-operations-v1/', currentFile = prefix+'current.json';
const seedFile = prefix+'baseline.json';
const codeRevision = /^[a-f0-9]{40}$/;
const maxClearBytes = 32 * 1024 * 1024, maxPackedBytes = 4 * 1024 * 1024;
const maxRetryDates = 7;
const historicalSources = ['delivery_admin','freshon_orders'];
const historicalStates = ['VERIFIED','NO_ACCEPTED_EVIDENCE','READ_FAILED','RETRY_LATER','SCOPE_BLOCKED'];
const recoveryBudgetMs = 90_000;
const historicalReadMs = 30_000, historicalOrderReadMs = 60_000;
const maxHistoricalScopes = recoveryBudgetMs/historicalReadMs;
const maxHistoricalAttempts = 3;
const dayAfter = (date,days) => new Date(Date.parse(date)+days*86400000).toISOString().slice(0,10);
const retryable = new Set(['READ_FAILED','RETRY_LATER']);
const compress = promisify(gzip), decompress = promisify(gunzip);
const customerCode = /^[A-Z]\d{1,20}$/;
const hash = /^[a-f0-9]{64}$/;
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const stageScope = env => Boolean(opsmapArchiveSite(env));
const latestClosedDay = at => new Date(at + 9 * 3600000 - 86400000).toISOString().slice(0,10);
const dayKey = ({date,centerKey,source}) => [date,centerKey,source].join(':');
const osanWmsDay = day => day.centerKey==='osan'&&day.source==='wms_dispatch';
const rejected = () => Error('RECENT_OPERATIONS_EVIDENCE_INVALID');
const verifiedScopes = new WeakSet();

export const stageRecentOperationsSyncEnabled = env => stageScope(env) &&
  env.OPSMAP_STAGE_RECENT_OPERATIONS_SYNC_APPROVED === '1';

export function normalizeRecentOperations({startDate,endDate,days,recovery=[]} = {}) {
  if (!isDay(endDate) || endDate < RECENT_OPERATIONS_BASELINE_END ||
      startDate !== datesFor(endDate,90)[0] || !Array.isArray(days) || days.length > 810) throw rejected();
  const keys = new Set(), normalized = [];
  let rowCount = 0;
  for (const scope of days) {
    const {date,centerKey,source,coverage,rows,completeNightOrders}=scope;
    const allowedEvidence = sourceEvidence[source];
    const key = dayKey({date,centerKey,source});
    if (!isDay(date) || date < startDate || date > endDate || !recentOperationsCenters.includes(centerKey) ||
        !Object.hasOwn(sourceEvidence,source) || !['partial','complete'].includes(coverage) ||
        source === 'delivery_admin' && coverage === 'complete' || keys.has(key) ||
        completeNightOrders!==undefined && (completeNightOrders!==true || source!=='freshon_orders' || coverage!=='complete') ||
        !Array.isArray(rows) || rows.length > 30000 || (rowCount += rows.length) > 850000) throw rejected();
    keys.add(key);
    if (verifiedScopes.has(scope)) {
      normalized.push(scope);
      continue;
    }
    const codes = new Set(), normalizedRows=[];
    for (const row of rows) {
      if (typeof row?.customerCode !== 'string' || !customerCode.test(row.customerCode) ||
          !allowedEvidence.includes(row.evidence) || codes.has(row.customerCode) ||
          row.nightOrder!==undefined && (row.nightOrder!==true || source!=='freshon_orders')) throw rejected();
      codes.add(row.customerCode);
      normalizedRows.push(Object.freeze({customerCode:row.customerCode,evidence:row.evidence,
        ...(row.nightOrder?{nightOrder:true}:{})}));
    }
    const verified=Object.freeze({date,centerKey,source,coverage,...(completeNightOrders?{completeNightOrders:true}:{}),
      rows:Object.freeze(normalizedRows.sort((a,b)=>a.customerCode.localeCompare(b.customerCode)))});
    verifiedScopes.add(verified);
    normalized.push(verified);
  }
  if (!Array.isArray(recovery) || recovery.length>540) throw rejected();
  const attempts=new Set();
  const journal=recovery.map(({date,centerKey,source,attemptedOn,state,attemptCount,nextEligibleOn})=>{
    const key=dayKey({date,centerKey,source});
    if (!isDay(date)||date<startDate||!isDay(attemptedOn)||date>=attemptedOn||
        !recentOperationsCenters.includes(centerKey)||!historicalSources.includes(source)||
        !historicalStates.includes(state)||attempts.has(key)||
        attemptCount!==undefined&&(!Number.isInteger(attemptCount)||attemptCount<1||attemptCount>maxHistoricalAttempts)||
        nextEligibleOn!==undefined&&(!retryable.has(state)||!isDay(nextEligibleOn)||
          attemptCount===undefined||attemptCount===maxHistoricalAttempts||nextEligibleOn!==dayAfter(attemptedOn,attemptCount))) throw rejected();
    attempts.add(key);
    return {date,centerKey,source,attemptedOn,state,...(attemptCount!==undefined?{attemptCount}:{}),
      ...(nextEligibleOn?{nextEligibleOn}:{})};
  }).sort((a,b)=>dayKey(a).localeCompare(dayKey(b)));
  return {startDate,endDate,days:normalized.sort((a,b)=>dayKey(a).localeCompare(dayKey(b))),
    ...(journal.length?{recovery:journal}:{})};
}

export function projectRecentOperations(ledger,{days,endDate=ledger.endDate,summaryOnly=false}={}) {
  if (days!==undefined && !reportPeriods.has(String(days))) throw rejected();
  const calendar=days===undefined?null:datesFor(endDate,90).slice(-days);
  const startDate=calendar?.[0]??ledger.startDate;
  const centers = Object.fromEntries(recentOperationsCenters.map(center=>[center,{
    confirmedDays:[],observedDates:new Set(),activeCount:0,
    sourceObservedDates:Object.fromEntries(Object.keys(sourceEvidence).map(key=>[key,new Set()])),
    completeOrders:new Set(),completeDispatch:new Set(),
    ...(calendar?{evidenceByDate:new Map()}:{})
  }]));
  const active = new Map();
  for (const {date,centerKey,source,coverage,rows} of ledger.days) {
    if (date<startDate || date>endDate) continue;
    const center=centers[centerKey];
    if (calendar) {
      if (!center.evidenceByDate.has(date)) center.evidenceByDate.set(date,{});
      const kinds=new Set(rows.map(row=>row.evidence));
      center.evidenceByDate.get(date)[source]={coverage,customerCount:rows.length,
        evidence:evidenceOrder.filter(kind=>kinds.has(kind))};
    }
    center.observedDates.add(date);
    center.sourceObservedDates[source].add(date);
    if (coverage==='complete') {
      (source==='freshon_orders'?center.completeOrders:center.completeDispatch).add(date);
    }
    for (const {customerCode,evidence} of rows) {
      const key=centerKey+':'+customerCode;
      const previous=active.get(key);
      if (!previous || previous.date<date || previous.date===date &&
          evidenceOrder.indexOf(evidence)>evidenceOrder.indexOf(previous.evidence)) active.set(key,{customerCode,centerKey,date,evidence});
    }
  }
  for (const {centerKey} of active.values()) centers[centerKey].activeCount++;
  for (const [key,{completeOrders,completeDispatch,observedDates,sourceObservedDates,activeCount,evidenceByDate}] of Object.entries(centers)) {
    centers[key]={activeCount,observedDates:[...observedDates].sort(),
      confirmedDays:[...completeOrders].filter(day=>completeDispatch.has(day)).sort(),
      sourceObservedDates:Object.fromEntries(Object.entries(sourceObservedDates).map(([source,days])=>[source,[...days].sort()]))};
    if (calendar) centers[key].calendar=calendar.map(date=>({
      date,state:completeOrders.has(date)&&completeDispatch.has(date)?'COMPLETE':
        observedDates.has(date)?'PARTIAL':date>ledger.endDate?'NOT_PUBLISHED':'NOT_OBSERVED',
      sources:evidenceByDate.get(date)??{}
    }));
  }
  return {ok:true,startDate,endDate,centers,...(calendar?{days:Number(days),publishedThrough:ledger.endDate}:{}),
    ...(!summaryOnly?{rows:[...active.values()]}:{})};
}

export function mergeRecentOperations(previous, endDate, days,{preserveDispatchEvidence=false}={}) {
  if (endDate < previous.endDate) throw rejected();
  const startDate=datesFor(endDate,90)[0];
  const scoped=normalizeRecentOperations({startDate,endDate,days});
  const retained=new Map(previous.days.filter(day=>day.date>=startDate).map(day=>[dayKey(day),day]));
  for (const day of scoped.days) {
    const key=dayKey(day), existing=retained.get(key);
    const preserveNightEvidence=day.source==='freshon_orders'&&(day.completeNightOrders||existing?.completeNightOrders||
      day.rows.some(row=>row.nightOrder)||existing?.rows.some(row=>row.nightOrder));
    const preserveEvidence=preserveNightEvidence||preserveDispatchEvidence&&day.source==='wms_dispatch';
    if (!existing || day.coverage==='complete'&&!preserveEvidence) {
      retained.set(key,day);
    } else if (existing.coverage==='partial'||preserveEvidence) {
      const rows=new Map(existing.rows.map(row=>[row.customerCode,row]));
      for (const row of day.rows) {
        const earlier=rows.get(row.customerCode);
        if (evidenceOrder.indexOf(row.evidence)>evidenceOrder.indexOf(earlier?.evidence) || row.nightOrder&&!earlier?.nightOrder)
          rows.set(row.customerCode,row);
      }
      retained.set(key,{...day,coverage:existing.coverage==='complete'?'complete':day.coverage,
        ...(existing.completeNightOrders?{completeNightOrders:true}:{}),rows:[...rows.values()]});
    }
  }
  return normalizeRecentOperations({...scoped,days:[...retained.values()],
    recovery:previous.recovery?.filter(item=>item.date>=startDate)});
}

function nextHistoricalScope({base, additions, day, receiptDate, sources,journal,unreadableDates}) {
  const observed=new Set([...base.days,...additions].filter(row=>row.coverage==='complete' ||
    row.source==='freshon_orders'&&row.rows.some(item=>item.nightOrder)).map(dayKey));
  const dates=datesFor(day,90).slice(0,-1).reverse();
  const priorities=['yeongnam','honam','osan'];
  const eligible=scope=>{
    const attempt=journal.get(dayKey(scope));
    if(unreadableDates.has(scope.date)||observed.has(dayKey(scope)))return false;
    if(!attempt)return true;
    return retryable.has(attempt.state)&&(attempt.attemptCount??1)<maxHistoricalAttempts&&
      (attempt.nextEligibleOn??dayAfter(attempt.attemptedOn,1))<=receiptDate;
  };
  // A previously failed exact scope has priority over older unobserved dates.
  // Historical orders are only eligible when an earlier attempt actually failed.
  for(const date of dates) for(const centerKey of priorities) for(const source of sources) {
    const scope={date,centerKey,source};
    if(journal.has(dayKey(scope))&&eligible(scope))return scope;
  }
  sources=sources.filter(source=>source!=='freshon_orders');
  if (dates.includes('2026-11-22')) {
    for (const centerKey of priorities) for (const source of sources) {
      const scope={date:'2026-11-22',centerKey,source};
      if (eligible(scope)) return scope;
    }
  }
  for (const centerKey of priorities) for (const date of dates) for (const source of sources) {
    const scope={date,centerKey,source};
    if (eligible(scope)) return scope;
  }
  return null;
}

export function historicalRecoveryOutcome(state) {
  if (['SOURCE_EMPTY','NO_CONFIRMED_EVIDENCE'].includes(state)) return 'NO_ACCEPTED_EVIDENCE';
  if (['SOURCE_FORBIDDEN','DELIVERY_SOURCE_FORBIDDEN','DELIVERY_SOURCE_READ_ONLY','CARRIER_CENTER_UNVERIFIED',
    'DELIVERY_SOURCE_SCOPE','ROW_DATE_MISMATCH','ROW_CENTER_MISMATCH','ROW_DISPATCH_SCOPE_MISMATCH',
    'DELIVERY_SOURCE_CUSTOMER_CONFLICT'].includes(state)) return 'SCOPE_BLOCKED';
  return 'RETRY_LATER';
}

export function recentOperationsKey(encoded) {
  if (!/^[A-Za-z0-9+/]{43}=$/.test(encoded || '')) throw Error('RECENT_OPERATIONS_KEY');
  return Buffer.from(hkdfSync('sha256',Buffer.from(encoded,'base64'),binding,Buffer.from('asset-encryption'),32));
}

export async function sealRecentOperations(ledger,key) {
  const bytes=Buffer.from(JSON.stringify(normalizeRecentOperations(ledger)));
  if (bytes.length>maxClearBytes) throw rejected();
  const nonce=randomBytes(12), cipher=createCipheriv('aes-256-gcm',key,nonce);
  cipher.setAAD(binding);
  const packed=Buffer.concat([nonce,cipher.update(await compress(bytes)),cipher.final(),cipher.getAuthTag()]).toString('base64');
  if (packed.length>maxPackedBytes) throw rejected();
  return {version:sha256(bytes),packed};
}

function compressedRecentOperations(value,key) {
  if (!hash.test(value?.version || '') || typeof value.packed!=='string' ||
      value.packed.length>maxPackedBytes) throw rejected();
  const data=Buffer.from(value.packed,'base64');
  if (data.length<29) throw rejected();
  const decipher=createDecipheriv('aes-256-gcm',key,data.subarray(0,12));
  decipher.setAAD(binding);
  decipher.setAuthTag(data.subarray(-16));
  return Buffer.concat([decipher.update(data.subarray(12,-16)),decipher.final()]);
}

async function verifiedRecentOperationsBytes(value,key) {
  const bytes=await decompress(compressedRecentOperations(value,key),{maxOutputLength:maxClearBytes});
  if (sha256(bytes)!==value.version) throw rejected();
  return bytes;
}

export async function openRecentOperations(value,key) {
  return normalizeRecentOperations(JSON.parse(await verifiedRecentOperationsBytes(value,key)));
}

// Source workers need a few date/center records. Validate each scope, but keep
// the rest of the authenticated ledger as serialized scopes rather than rows.
async function readRecentOperationsChunks(value,key,consume=()=>{}) {
  const digest=createHash('sha256');
  let total=0;
  await pipeline(Readable.from([compressedRecentOperations(value,key)]),createGunzip(),async source=>{
    for await(const chunk of source){
      total+=chunk.length;
      if(total>maxClearBytes)throw rejected();
      digest.update(chunk);
      consume(chunk);
    }
  });
  if(digest.digest('hex')!==value.version)throw rejected();
}

async function compactRecentOperations(value,key,metadataOnly) {
  const metadata={}, scopes=new Map();
  let rowCount=0;
  const parse=nationalRegistryEnvelope('days',null,raw=>{
    const {startDate,endDate}=metadata;
    const [scope]=normalizeRecentOperations({startDate,endDate,days:[JSON.parse(raw)]}).days;
    const key=dayKey(scope);
    if(scopes.size>=810||scopes.has(key)||(rowCount+=scope.rows.length)>850000)throw rejected();
    scopes.set(key,{date:scope.date,source:scope.source,rows:scope.rows.length,
      ...(!metadataOnly&&{raw:JSON.stringify(scope)})});
  },{rawRows:true,acceptField(key,value){
    if(!['startDate','endDate','recovery'].includes(key)||Object.hasOwn(metadata,key))throw rejected();
    metadata[key]=value;
  }});
  const decoder=new TextDecoder('utf-8',{fatal:true});
  await readRecentOperationsChunks(value,key,chunk=>parse.write(decoder.decode(chunk,{stream:true})));
  parse.write(decoder.decode());
  parse.finish();
  return {...normalizeRecentOperations({...metadata,days:[]}),scopes};
}

function patchRecentSource(base,day,verified,outcomes) {
  const endDate=base.endDate>day||!verified.length?base.endDate:day;
  const startDate=datesFor(endDate,90)[0];
  const scopes=new Map([...base.scopes].filter(([,scope])=>scope.date>=startDate));
  const existing=verified.flatMap(scope=>{
    const saved=scopes.get(dayKey(scope));
    return saved?[JSON.parse(saved.raw)]:[];
  });
  const changed=mergeRecentOperations({startDate:base.startDate,endDate:base.endDate,days:existing},endDate,verified);
  for(const scope of changed.days)scopes.set(dayKey(scope),{
    date:scope.date,source:scope.source,rows:scope.rows.length,raw:JSON.stringify(scope)
  });
  if(scopes.size>810||[...scopes.values()].reduce((total,scope)=>total+scope.rows,0)>850000)throw rejected();
  const journal=new Map((base.recovery??[]).filter(entry=>entry.date>=startDate).map(entry=>[dayKey(entry),entry]));
  for(const outcome of outcomes){
    const key=dayKey(outcome);
    if(scopes.has(key)&&outcome.state!=='VERIFIED')journal.delete(key);
    else journal.set(key,outcome);
  }
  const metadata=normalizeRecentOperations({startDate,endDate,days:[],recovery:[...journal.values()]});
  const unchanged=base.endDate===endDate&&scopes.size===base.scopes.size&&
    [...scopes].every(([key,scope])=>scope.raw===base.scopes.get(key)?.raw)&&
    JSON.stringify(base.recovery)===JSON.stringify(metadata.recovery);
  return {ledger:{...metadata,scopes},unchanged};
}

async function sealCompactRecentOperations({startDate,endDate,scopes,recovery},key) {
  const digest=createHash('sha256');
  let clearBytes=0,packedBytes=0;
  function* chunks(){
    yield `{"startDate":${JSON.stringify(startDate)},"endDate":${JSON.stringify(endDate)},"days":[`;
    let first=true;
    for(const name of [...scopes.keys()].sort((a,b)=>a.localeCompare(b))){
      if(!first)yield ',';
      first=false;
      yield scopes.get(name).raw;
    }
    yield recovery?`],"recovery":${JSON.stringify(recovery)}}`:']}';
  }
  function* verifiedChunks(){
    for(const value of chunks()){
      clearBytes+=Buffer.byteLength(value);
      if(clearBytes>maxClearBytes)throw rejected();
      digest.update(value);
      yield value;
    }
  }
  const parts=[];
  await pipeline(Readable.from(verifiedChunks(),{objectMode:false,highWaterMark:16*1024}),createGzip(),async source=>{
    for await(const chunk of source){
      packedBytes+=chunk.length;
      if(packedBytes>maxPackedBytes)throw rejected();
      parts.push(chunk);
    }
  });
  const nonce=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,nonce);
  cipher.setAAD(binding);
  const packed=Buffer.concat([nonce,cipher.update(Buffer.concat(parts,packedBytes)),cipher.final(),cipher.getAuthTag()]).toString('base64');
  if(packed.length>maxPackedBytes)throw rejected();
  return {version:digest.digest('hex'),packed};
}

function sameScopes(left,right) {
  return left.length===right.length && left.every((scope,index)=>{
    const other=right[index];
    return scope===other || JSON.stringify(scope)===JSON.stringify(other);
  });
}

function sameLedger(left,right) {
  return left?.startDate===right.startDate && left.endDate===right.endDate &&
    sameScopes(left.days,right.days) && JSON.stringify(left.recovery)===JSON.stringify(right.recovery);
}

async function confirmRecentOperationsWrite(store,version,ledger) {
  if (version && store.readback) return {sha:await store.readback(version),ledger};
  const persisted=await store.read();
  if (!sameLedger(persisted?.ledger,ledger)) throw Error('RECENT_OPERATIONS_STORAGE_READBACK');
  return persisted;
}

export function createStageRecentOperationsSeed({env=process.env,fetchImpl=fetch,manifest,log=()=>{}}={}) {
  if (!stageScope(env) || !manifest) return null;
  const token=env.OPSMAP_SNAPSHOT_STORE_TOKEN || env.GITHUB_TOKEN || env.OPSMAP_SHADOW_GITHUB_READ_TOKEN;
  if (!token || !codeRevision.test(manifest.ref || '') || !hash.test(manifest.sha256 || '') ||
      !Number.isSafeInteger(manifest.bytes) || manifest.bytes<=0 || manifest.bytes>maxPackedBytes+1024) {
    log({state:'CONFIGURATION_UNAVAILABLE'});
    return null;
  }
  const root='https://api.github.com/repos/'+repository;
  const url=root+'/contents/opsmap-stage/'+seedFile+'?ref='+manifest.ref;
  let repositoryVerified=false;
  return async()=>{
    let state='REPOSITORY_UNAVAILABLE',http;
    try {
      const signal=AbortSignal.timeout(20000);
      const request=(address,accept)=>fetchImpl(address,{method:'GET',redirect:'error',signal,
        headers:{Authorization:'Bearer '+token,Accept:accept,'Accept-Encoding':'identity'}});
      if (!repositoryVerified) {
        const info=await request(root,'application/vnd.github+json');
        http=info.status;
        if (!info.ok) {await info.body?.cancel();throw rejected();}
        if ((await info.json()).private!==true) throw rejected();
        repositoryVerified=true;
      }
      state='DOWNLOAD_UNAVAILABLE';
      const response=await request(url,'application/vnd.github.raw+json');
      http=response.status;
      if (!response.ok || !response.body) {await response.body?.cancel();throw rejected();}
      state='INTEGRITY_REJECTED';
      if (Number(response.headers.get('content-length'))>manifest.bytes) {await response.body.cancel();throw rejected();}
      const chunks=[];
      let size=0;
      for await (const chunk of response.body) {
        size+=chunk.length;
        if (size>manifest.bytes) throw rejected();
        chunks.push(chunk);
      }
      const bytes=Buffer.concat(chunks);
      if (size!==manifest.bytes || sha256(bytes)!==manifest.sha256) throw rejected();
      state='EVIDENCE_REJECTED';
      const ledger=await openRecentOperations(JSON.parse(bytes),recentOperationsKey(env.OPSMAP_SHADOW_POSTAL_ASSET_KEY_B64));
      log({state:'VERIFIED',endDate:ledger.endDate});
      return ledger;
    } catch {
      log({state,http});
      throw Error('RECENT_OPERATIONS_BASELINE_UNAVAILABLE');
    }
  };
}

export function createStageRecentOperationsStore({env=process.env,fetchImpl=fetch,now=Date.now,write=false,withSha=false}={}) {
  if (!stageRecentOperationsSyncEnabled(env) || env.OPSMAP_STAGE_SYNC_REMOTE_APPROVED!=='1' ||
      write && (!opsmapArchiveWriteApproved(env)||env.OPSMAP_STAGE_SYNC_PUBLISH_APPROVED!=='1')) return null;
  const token=write ? env.OPSMAP_STAGE_SYNC_WRITE_TOKEN ||
    (env.OPSMAP_STAGE_SYNC_USE_SNAPSHOT_WRITER==='1'&&env.OPSMAP_SNAPSHOT_STORE_TOKEN) :
    env.OPSMAP_STAGE_SYNC_READ_TOKEN || env.OPSMAP_SNAPSHOT_STORE_TOKEN || env.OPSMAP_SHADOW_GITHUB_READ_TOKEN;
  if (!token) return null;
  let key;
  try {key=recentOperationsKey(env.OPSMAP_SHADOW_POSTAL_ASSET_KEY_B64);}
  catch {return null;}
  const root='https://api.github.com/repos/'+repository, contents=root+'/contents/opsmap-stage/';
  const allowRepair=env.OPSMAP_STAGE_RECENT_OPERATIONS_AUTO_REPAIR_APPROVED==='1';
  const client=createPrivateGithubJsonStore({now,
    env:{GITHUB_CACHE_REPO:repository,GITHUB_CACHE_BRANCH:branch,GITHUB_CACHE_DIR:'opsmap-stage',GITHUB_TOKEN:token},
    fetchImpl(input,options={}) {
      const url=new URL(input), address=url.origin+url.pathname, method=options.method || 'GET';
      const file=address.startsWith(contents)?address.slice(contents.length):'';
      const daily=file.startsWith(prefix+'day-') && /^day-\d{4}-\d{2}-\d{2}\.json$/.test(file.slice(prefix.length));
      const sourceScope=file.startsWith(prefix+'source-') &&
        /^source-\d{4}-\d{2}-\d{2}-(delivery_admin|freshon_orders)-(osan|yeongnam|honam)\.json$/.test(file.slice(prefix.length));
      const recoveryClaim=file.startsWith(prefix+'repair-') && /^repair-\d{4}-\d{2}-\d{2}\.json$/.test(file.slice(prefix.length));
      const blob=address.startsWith(root+'/git/blobs/') && codeRevision.test(address.slice((root+'/git/blobs/').length));
      const read=method==='GET' && ((file===currentFile || write&&(daily||sourceScope)) && url.searchParams.size===1 && url.searchParams.get('ref')===branch ||
        !url.search && (address===root || (write||withSha)&&blob));
      const update=write && method==='PUT' && (file===currentFile || daily || sourceScope || allowRepair&&recoveryClaim) && !url.search &&
        JSON.parse(options.body).branch===branch;
      if ((!read && !update) || url.username || url.password || url.hash) throw Error('RECENT_OPERATIONS_STORAGE_SCOPE');
      return fetchImpl(input,{...options,redirect:'error'});
    }});
  const scopeFile=scope=>{
    if(!isDay(scope.date)||scope.date<RECENT_OPERATIONS_BASELINE_END||
        !historicalSources.includes(scope.source)||!recentOperationsCenters.includes(scope.centerKey))throw rejected();
    return prefix+'source-'+scope.date+'-'+scope.source+'-'+scope.centerKey+'.json';
  };
  async function readScope(scope){
    const value=await client.readRaw(scopeFile(scope),128*1024);
    if(!value)return null;
    const envelope=await openRecentOperations(value,key);
    const [outcome]=envelope.recovery??[];
    const [evidence]=envelope.days;
    if(envelope.endDate!==scope.date||envelope.recovery?.length!==1||dayKey(outcome)!==dayKey(scope)||
        outcome.attemptedOn!==dayAfter(scope.date,1)||retryable.has(outcome.state)||
        envelope.days.length!==(outcome.state==='VERIFIED'?1:0)||evidence&&dayKey(evidence)!==dayKey(scope))throw rejected();
    return {outcome,evidence};
  }
  // Only the authenticated read-only projection may offer a prior ledger.
  // Bind reuse to all encrypted bytes as well as the cleartext version.
  const verifiedPacks=new WeakMap();
  return {
    async readCompact({metadataOnly=false}={}) {
      if(!write&&!withSha){
        const value=await client.readRaw(currentFile,maxPackedBytes+1024);
        return value&&{ledger:await compactRecentOperations(value,key,metadataOnly)};
      }
      const {value,sha}=await client.read(currentFile);
      return {sha,ledger:value?await compactRecentOperations(value,key,metadataOnly):null};
    },
    async read(prior) {
      if (!write && !withSha) {
        const value=await client.readRaw(currentFile,maxPackedBytes+1024);
        if(!value)return null;
        if(typeof value.packed!=='string'||!hash.test(value.version||''))throw rejected();
        const fingerprint=value.version+':'+sha256(value.packed);
        if(prior&&verifiedPacks.get(prior)===fingerprint)return {ledger:prior};
        const ledger=await openRecentOperations(value,key);
        verifiedPacks.set(ledger,fingerprint);
        return {ledger};
      }
      const {value,sha}=await client.read(currentFile);
      return {sha,ledger:value?await openRecentOperations(value,key):null};
    },
    ...(write?{
      readScope,
      async saveScope(scope,outcome,evidence){
        const value=await sealRecentOperations({startDate:datesFor(scope.date,90)[0],endDate:scope.date,
          days:evidence?[evidence]:[],recovery:[outcome]},key);
        try{await client.write(scopeFile(scope),value,null);}
        catch(problem){
          if(!['FIXED_STORE_CONFLICT','FIXED_STORE_NETWORK','FIXED_STORE_WRITE'].includes(problem.code))throw problem;
          const committed=await readScope(scope);
          if(committed)return committed;
          throw problem;
        }
        const saved=await readScope(scope);
        if(!saved||JSON.stringify(saved.outcome)!==JSON.stringify(outcome)||
            !sameScopes(saved.evidence?[saved.evidence]:[],evidence?[evidence]:[]))
          throw Error('RECENT_OPERATIONS_STORAGE_READBACK');
        return saved;
      },
      ...(allowRepair?{async claimRecovery(date,runId) {
        if (date!==new Date(now()+9*3600000).toISOString().slice(0,10)||!hash.test(runId??'')) throw rejected();
        try {await client.write(prefix+'repair-'+date+'.json',{runId},null);return true;}
        catch(error) {if(error.code==='FIXED_STORE_CONFLICT')return false;throw error;}
      }}:{}),
      async readDay(date) {
        const value=await client.readRaw(prefix+'day-'+date+'.json',maxPackedBytes+1024);
        if (!value) return null;
        const ledger=await openRecentOperations(value,key);
        const envelopeEnd=date<RECENT_OPERATIONS_BASELINE_END?RECENT_OPERATIONS_BASELINE_END:date;
        if (ledger.endDate!==envelopeEnd || ledger.days.some(day=>day.date!==date)) throw rejected();
        return ledger.days;
      },
      async writeDay(date, days) {
        if (!isDay(date) || days.some(day=>day.date!==date)) throw rejected();
        const endDate=date<RECENT_OPERATIONS_BASELINE_END?RECENT_OPERATIONS_BASELINE_END:date;
        const value=await sealRecentOperations({startDate:datesFor(endDate,90)[0],endDate,days},key);
        return client.write(prefix+'day-'+date+'.json',value,null);
      },
      async write(ledger,sha) {
        const value=await sealRecentOperations(ledger,key);
        await client.write(currentFile,value,sha);
        return value.version;
      },
      async writeCompact(ledger,sha) {
        const value=await sealCompactRecentOperations(ledger,key);
        await client.write(currentFile,value,sha);
        return value.version;
      },
      async readback(version) {
        const {value,sha}=await client.read(currentFile);
        if (!sha || value?.version!==version) throw Error('RECENT_OPERATIONS_STORAGE_READBACK');
        // The exact written plaintext is already normalized. Verify its digest and
        // authentication independently without creating a second ledger in memory.
        await readRecentOperationsChunks(value,key);
        return sha;
      }
    }:{})
  };
}

const retryRecentCommit = problem => ['FIXED_STORE_CONFLICT','FIXED_STORE_NETWORK','FIXED_STORE_READ',
  'FIXED_STORE_WRITE','RECENT_OPERATIONS_STORAGE_READBACK'].includes(problem.code||problem.message)&&
  problem.fixedDiagnostic?.retryable!==false;

async function boundedRecentCommit(commit) {
  let failure;
  for(const wait of [0,250,750]){
    if(wait)await delay(wait);
    try{return await commit();}
    catch(problem){
      if(!retryRecentCommit(problem))throw problem;
      failure=problem;
    }
  }
  throw failure;
}

// Persist each verified center before reading the next one. Retain only that
// day's observations while the source is in memory and merge the ledger once.
export async function syncStageRecentSource({store,receipt,source,readSeed,readScope:readSource,checkpointOnly=false,
  release=()=>{},onPhase=()=>{},now=Date.now}={}) {
  const at=now(),day=latestClosedDay(at),date=new Date(at+9*3600000).toISOString().slice(0,10);
  if(!store?.write||!store?.saveScope||!hash.test(receipt?.runId||'')||receipt.date!==date||
      !historicalSources.includes(source)||(!checkpointOnly&&typeof readSource!=='function')||
      checkpointOnly&&source!=='delivery_admin')throw Error('RECENT_OPERATIONS_RECEIPT');
  const compact=typeof store.readCompact==='function'&&typeof store.writeCompact==='function';
  async function observedCenters(){
    if(compact){
      const {ledger}=await store.readCompact({metadataOnly:true});
      if(ledger){
        if(day<ledger.startDate||!checkpointOnly&&ledger.endDate>day)throw Error('RECENT_OPERATIONS_BASELINE_UNAVAILABLE');
        return new Set(recentOperationsCenters.filter(centerKey=>ledger.scopes.has(dayKey({date:day,centerKey,source}))));
      }
    }
    const base=(await store.read()).ledger??await readSeed?.();
    if(!base||base.endDate>day)throw Error('RECENT_OPERATIONS_BASELINE_UNAVAILABLE');
    return new Set(base.days.filter(item=>item.date===day&&item.source===source).map(item=>item.centerKey));
  }
  const observed=await observedCenters();
  release();
  onPhase('AFTER_SCOPE_INDEX');
  const verified=[],outcomes=[],missing=[];
  for(const centerKey of recentOperationsCenters){
    const scope={date:day,centerKey,source};
    if(observed.has(centerKey)&&!checkpointOnly)continue;
    let saved=await store.readScope(scope);
    if(!saved){
      if(checkpointOnly){missing.push(centerKey);continue;}
      const {rows=[],state}=await readSource(scope);
      if(!Array.isArray(rows)||rows.length>1||rows.some(row=>dayKey(row)!==dayKey(scope)))throw rejected();
      const envelope=normalizeRecentOperations({startDate:datesFor(day,90)[0],endDate:day,days:rows});
      const [evidence]=envelope.days;
      if(evidence&&!evidence.rows.length)throw rejected();
      const assessment=evidence?'VERIFIED':historicalRecoveryOutcome(state);
      const outcome={...scope,attemptedOn:date,state:assessment,attemptCount:1,
        ...(retryable.has(assessment)?{nextEligibleOn:dayAfter(date,1)}:{})};
      saved=retryable.has(assessment)?{outcome}:await boundedRecentCommit(()=>store.saveScope(scope,outcome,evidence));
    }
    outcomes.push(saved.outcome);
    if(saved.evidence)verified.push(saved.evidence);
    release();
  }
  onPhase('AFTER_SCOPE_CHECKPOINTS');
  if(!outcomes.length&&missing.length)return {state:'FAILED',error:'RECENT_OPERATIONS_CHECKPOINT_MISSING',endDate:day};
  if(!outcomes.length)return {state:'VERIFIED_NOOP',endDate:day};
  const failed=outcomes.some(outcome=>retryable.has(outcome.state));
  const scopeSummary=checkpointOnly?outcomes.map(outcome=>({centerKey:outcome.centerKey,state:outcome.state,
    customers:verified.find(scope=>dayKey(scope)===dayKey(outcome))?.rows.length??null})):null;
  const published=await boundedRecentCommit(async()=>{
    if(compact){
      let {ledger,sha}=await store.readCompact();
      if(ledger){
        if(day<ledger.startDate||!checkpointOnly&&ledger.endDate>day)throw Error('RECENT_OPERATIONS_BASELINE_UNAVAILABLE');
        let result=patchRecentSource(ledger,day,verified,outcomes);
        ledger=null;
        if(result.unchanged)return {state:verified.length?'VERIFIED_NOOP':'SOURCE_UNAVAILABLE',endDate:day};
        onPhase('BEFORE_LEDGER_WRITE');
        const version=await store.writeCompact(result.ledger,sha);
        result=null;
        release();
        await confirmRecentOperationsWrite(store,version);
        onPhase('AFTER_LEDGER_READBACK');
        return {state:verified.length?'PUBLISHED':'RECOVERY_CHECKPOINTED',endDate:day};
      }
    }
    const current=await store.read(), base=current.ledger??await readSeed?.();
    if(!base||base.endDate>day)throw Error('RECENT_OPERATIONS_BASELINE_UNAVAILABLE');
    const endDate=verified.length?day:base.endDate;
    const next=mergeRecentOperations(base,endDate,verified);
    const journal=new Map((next.recovery??[]).map(entry=>[dayKey(entry),entry]));
    const incorporated=new Set(next.days.filter(item=>item.date===day&&item.source===source).map(dayKey));
    for(const outcome of outcomes){
      const key=dayKey(outcome);
      if(incorporated.has(key)&&outcome.state!=='VERIFIED')journal.delete(key);
      else journal.set(key,outcome);
    }
    const candidate=normalizeRecentOperations({...next,recovery:[...journal.values()]});
    if(current.ledger&&sameLedger(candidate,base))return {state:verified.length?'VERIFIED_NOOP':'SOURCE_UNAVAILABLE',endDate};
    const version=await store.write(candidate,current.sha);
    await confirmRecentOperationsWrite(store,version,candidate);
    return {state:verified.length?'PUBLISHED':'RECOVERY_CHECKPOINTED',endDate};
  });
  if(missing.length)return {...published,state:'FAILED',error:'RECENT_OPERATIONS_CHECKPOINT_MISSING'};
  if(failed)return {...published,state:'FAILED',error:'RECENT_OPERATIONS_SCOPE_RETRY'};
  return scopeSummary?{...published,scopes:scopeSummary}:published;
}

export async function syncStageRecentOperations({store,receipt,readSeed,readSource,readLatestDay,readLatestDispatch,
  readNightDispatch,onNightDispatch=()=>{},retryDates=[],repairDate,
  readHistoricalScope,recoverySources=[],recoveryScopeLimit=1,now=Date.now}={}) {
  const startedAt=now();
  const day=latestClosedDay(startedAt);
  const kstDate=new Date(startedAt+9*3600000).toISOString().slice(0,10);
  if (!store?.write || !hash.test(receipt?.runId || '') || receipt.date!==kstDate) throw Error('RECENT_OPERATIONS_RECEIPT');
  if (day<RECENT_OPERATIONS_BASELINE_END) throw rejected();
  let current=await store.read();
  let base=current.ledger ?? await readSeed?.();
  if (!base) throw Error('RECENT_OPERATIONS_BASELINE_UNAVAILABLE');
  if (base.endDate>day) throw rejected();
  if (!Array.isArray(retryDates) || retryDates.length>maxRetryDates ||
      retryDates.some(date=>!isDay(date) || date>day)) throw rejected();
  const windowStart=datesFor(day,90)[0];
  if (repairDate!==undefined && (!isDay(repairDate) || repairDate<windowStart || repairDate>day)) throw rejected();
  const latestUnpublished=day>base.endDate;
  const nightScopes=[];
  let nightPublished=false;
  if(readNightDispatch){
    const {scopes,saveProgress}=await readNightDispatch(day);
    if(!Array.isArray(scopes)||scopes.some(scope=>!scope||!isDay(scope.date)||scope.date<windowStart||
        scope.date>day||scope.source!=='wms_dispatch')||
        saveProgress!==undefined&&typeof saveProgress!=='function')throw rejected();
    nightScopes.push(...scopes);
    const previousPositive=new Set(base.days.filter(scope=>scope.source==='wms_dispatch'&&scope.rows.length).map(dayKey));
    // Preserve older positive evidence if it conflicts with an otherwise verified empty scope.
    const nightAdditions=nightScopes.filter(scope=>scope.rows.length||!previousPositive.has(dayKey(scope)));
    if(nightAdditions.length||saveProgress){
      const candidate=mergeRecentOperations(base,day,nightAdditions,{preserveDispatchEvidence:true});
      if(!current.ledger||!sameLedger(candidate,base)){
        let version;
        try{version=await store.write(candidate,current.sha);}
        catch(error){if(error.code==='FIXED_STORE_CONFLICT')return {state:'BUSY',endDate:base.endDate};throw error;}
        current=await confirmRecentOperationsWrite(store,version,candidate);
        base=current.ledger;
        nightPublished=true;
      }
      onNightDispatch({date:day,state:nightPublished?'PUBLISHED':'VERIFIED_NOOP',centers:nightAdditions.length,
        zeroConflicts:nightScopes.length-nightAdditions.length});
      await saveProgress?.();
    }
  }

  const historicalRecoveryEnabled=readHistoricalScope && store.claimRecovery && !repairDate && !retryDates.length &&
    Number.isInteger(recoveryScopeLimit)&&recoveryScopeLimit>=1&&recoveryScopeLimit<=maxHistoricalScopes;
  const trackOrders=historicalRecoveryEnabled&&recoverySources.includes('freshon_orders');
  const journal=new Map((base.recovery??[]).map(entry=>[dayKey(entry),entry])), latestOrderAttempts=new Map();
  const dates=new Set([day,...(repairDate?[repairDate]:[]),...retryDates.filter(date=>date>=windowStart)]);
  const days=[];
  let endDate=base.endDate;
  let retriedMissingDay=false;
  for (const date of dates) {
    const savedInput=await (readSource?.(date) ?? store.readDay(date));
    if (savedInput!=null && (!Array.isArray(savedInput) || savedInput.some(row=>row?.date!==date))) throw rejected();
    const previous=base.days.filter(item=>item.date===date);
    const completeRows=new Map(previous.filter(item=>item.coverage==='complete').map(item=>[dayKey(item),item]));
    let input=(savedInput??[]).map(item=>completeRows.get(dayKey(item))??item);
    if(date===day&&readLatestDispatch&&![...previous,...input].some(osanWmsDay)){
      const archive=await readLatestDispatch(date);
      if(archive)input.push(projectArchivedOsanDispatch(archive,date).evidence);
    }
    // A pinned WMS export can publish the date before the signed scheduled
    // collection fills its independent FreshOn and Delivery Admin scopes.
    const latestHasWms=date===day && ([...previous,...input].some(osanWmsDay)||nightScopes.some(scope=>scope.date===day));
    // Retry one explicitly selected historical gap per run. The latest day
    // takes priority, and existing sealed files and published dates are retained.
    const missingPastDay=date<day && !retriedMissingDay && savedInput==null && previous.length===0;
    if (readLatestDay && (date===day&&latestUnpublished || latestHasWms || date===repairDate || missingPastDay && repairDate===undefined)) {
      if (date<day) retriedMissingDay=true;
      const observed=[...previous,...input];
      const deliveryCenters=new Set(observed.filter(row=>row.source==='delivery_admin').map(row=>row.centerKey));
      const orderCenters=new Set(observed.filter(row=>row.source==='freshon_orders').map(row=>row.centerKey));
      if(trackOrders&&date===day)for(const attempt of journal.values()) {
        if(attempt.date===day&&attempt.source==='freshon_orders'&&attempt.attemptedOn===kstDate)orderCenters.add(attempt.centerKey);
      }
      if (deliveryCenters.size<recentOperationsCenters.length || orderCenters.size<recentOperationsCenters.length) {
        const additions=await readLatestDay(date,deliveryCenters,orderCenters,({centerKey,state})=>{
          if(!trackOrders||date!==day||!recentOperationsCenters.includes(centerKey)||orderCenters.has(centerKey)||
            ['VERIFIED','ALREADY_OBSERVED','SOURCE_EMPTY'].includes(state))return;
          const outcome=historicalRecoveryOutcome(state);
          const scope={date,centerKey,source:'freshon_orders'};
          latestOrderAttempts.set(dayKey(scope),{...scope,state:outcome,attemptedOn:kstDate,attemptCount:1,
            ...(retryable.has(outcome)?{nextEligibleOn:dayAfter(kstDate,1)}:{})});
        });
        if (!Array.isArray(additions) || additions.some(row=>!row || row.date!==date ||
          row.source==='delivery_admin'&&deliveryCenters.has(row.centerKey) ||
          row.source==='freshon_orders'&&orderCenters.has(row.centerKey) ||
          row.source!=='delivery_admin'&&row.source!=='freshon_orders')) throw rejected();
        for(const addition of additions)latestOrderAttempts.delete(dayKey(addition));
        input.push(...additions);
      }
      if (input.length && savedInput==null && (previous.length===0 || latestHasWms) && store.writeDay) {
        const envelopeEnd=date<RECENT_OPERATIONS_BASELINE_END?RECENT_OPERATIONS_BASELINE_END:date;
        const startDate=datesFor(envelopeEnd,90)[0];
        const expected=mergeRecentOperations({startDate,endDate:envelopeEnd,days:previous},envelopeEnd,input).days;
        let created=true;
        try {await store.writeDay(date,expected);}
        catch(error) {if(error.code!=='FIXED_STORE_CONFLICT')throw error;created=false;}
        const persisted=await store.readDay(date);
        if (!persisted || created && JSON.stringify(persisted)!==JSON.stringify(expected))
          throw Error('RECENT_OPERATIONS_STORAGE_READBACK');
        input=persisted;
      }
    }
    if (!Array.isArray(input) || input.some(row=>row?.date!==date)) throw rejected();
    if (!input.length) continue;
    days.push(...input);
    if (date>endDate) endDate=date;
  }
  const attempts=[];
  if (historicalRecoveryEnabled && ![...journal.values()].some(row=>row.date<day&&row.attemptedOn===kstDate)) {
    const sources=historicalSources.filter(source=>recoverySources.includes(source));
    const archives=new Map(),unreadableDates=new Set();
    let claimed=false;
    for (let slot=0;slot<recoveryScopeLimit&&now()-startedAt<recoveryBudgetMs;slot++) {
      const scope=nextHistoricalScope({base,additions:days,day,receiptDate:kstDate,sources,journal,unreadableDates});
      if(!scope)break;
      let archive;
      try {
        if(!archives.has(scope.date)) archives.set(scope.date,await (readSource?.(scope.date) ?? store.readDay(scope.date)));
        archive=archives.get(scope.date);
      }
      catch {unreadableDates.add(scope.date);continue;}
      if (archive!=null && (!Array.isArray(archive)||archive.some(row=>row?.date!==scope.date))) throw rejected();
      const saved=await store.readScope?.(scope).catch(()=>null);
      const sealed=saved?.evidence??archive?.find(row=>dayKey(row)===dayKey(scope));
      let result=[], state='NO_ACCEPTED_EVIDENCE';
      const verifiedArchive=saved?.outcome.state==='VERIFIED'||sealed?.coverage==='complete'||
        scope.source==='freshon_orders'&&sealed?.rows.some(item=>item.nightOrder);
      if (!claimed && !verifiedArchive && !saved && now()-startedAt<recoveryBudgetMs) {
        try {claimed=await store.claimRecovery(kstDate,receipt.runId);}
        catch { /* Latest evidence can still be published. */ }
      }
      const availableMs=recoveryBudgetMs-(now()-startedAt);
      const providerAdmitted=claimed&&availableMs>0;
      if (verifiedArchive) result=[sealed];
      else if(saved)state=saved.outcome.state;
      else if (providerAdmitted) {
        try {
          const limit=scope.source==='freshon_orders'?historicalOrderReadMs:historicalReadMs;
          const read=await readHistoricalScope(scope,AbortSignal.timeout(Math.min(limit,availableMs)));
          result=Array.isArray(read)?read:read?.rows;
          if (!result?.length && historicalStates.includes(read?.state)) state=read.state;
        }
        catch {state='READ_FAILED';}
      }
      else break;
      if (!Array.isArray(result) || result.length>1 || result.some(row=>!row||dayKey(row)!==dayKey(scope))) throw rejected();
      if (sealed && sealed.coverage!=='complete') {
        const startDate=datesFor(day,90)[0];
        result=mergeRecentOperations({startDate,endDate:day,days:[sealed]},day,result).days;
      }
      if (result.length) {
        days.push(...result);
        if (scope.date>endDate) endDate=scope.date;
        if (state==='NO_ACCEPTED_EVIDENCE') state='VERIFIED';
      }
      const key=dayKey(scope), previous=journal.get(key);
      const attemptCount=(previous?.attemptCount??(previous?1:0))+1;
      const attempt={...scope,attemptedOn:kstDate,state,attemptCount,
        ...(retryable.has(state)&&attemptCount<maxHistoricalAttempts?{nextEligibleOn:dayAfter(kstDate,attemptCount)}:{})};
      journal.set(key,attempt);
      attempts.push(attempt);
    }
  }
  for(const [key,attempt] of latestOrderAttempts)journal.set(key,attempt);
  const recoveryChanged=attempts.length>0||latestOrderAttempts.size>0;
  if (!days.length && !recoveryChanged) return {
    state:nightPublished?'PUBLISHED':nightScopes.length?'VERIFIED_NOOP':'SOURCE_UNAVAILABLE',endDate:base.endDate
  };
  let next=mergeRecentOperations(base,endDate,days);
  if (recoveryChanged) next=normalizeRecentOperations({...next,recovery:[...journal.values()].filter(entry=>entry.date>=next.startDate)});
  if (current.ledger && sameLedger(next,base))
    return {state:nightPublished?'PUBLISHED':'VERIFIED_NOOP',endDate:base.endDate};
  let version;
  try {version=await store.write(next,current.sha);}
  catch(error) {if(error.code==='FIXED_STORE_CONFLICT')return {state:'BUSY',endDate:base.endDate};throw error;}
  await confirmRecentOperationsWrite(store,version,next);
  const evidenceChanged=endDate!==base.endDate||!sameScopes(next.days,base.days);
  return {state:!nightPublished&&recoveryChanged&&!evidenceChanged&&current.ledger?'RECOVERY_CHECKPOINTED':'PUBLISHED',endDate,
    ...(attempts.length?{recovery:attempts.at(-1),recoveryBatch:attempts}:{}),
    ...(latestOrderAttempts.size?{orderRecoveryQueued:[...latestOrderAttempts.values()].filter(item=>retryable.has(item.state)).length}:{})};
}

function projectArchivedOsanDispatch(archive,date){
  if (archive?.date!==date || archive.center!=='osan' || !['WMS_CONFIRMED_DISPATCH_EXPORT','WMS_CONFIRMED_DISPATCH_FRESHON_JSON'].includes(archive.source) ||
      !Array.isArray(archive.vehicles)) throw rejected();
  const customers=new Set();
  let assignmentCount=0;
  for (const {vehicle,details} of archive.vehicles) {
    if (vehicle==='미배정') continue;
    if (typeof vehicle!=='string' || !/^[0-9가-힣 -]{1,24}$/.test(vehicle) || !Array.isArray(details)) throw rejected();
    for (const {customerCode:code} of details) {
      if (!customerCode.test(code)) throw rejected();
      assignmentCount++;
      customers.add(code);
    }
  }
  if (!customers.size) throw rejected();
  return {assignmentCount,customerCount:customers.size,evidence:{date,centerKey:'osan',source:'wms_dispatch',coverage:'partial',
    rows:[...customers].map(customerCode=>({customerCode,evidence:'dispatch_confirmed'}))}};
}

export async function recoverSealedRecentOrders({
  store,readArchive,date,approvedDate,approvedCenter,approvedSha256,key,publish=false,now=Date.now
}={}) {
  const closedDay=latestClosedDay(now());
  if (!isDay(date)||date!==approvedDate||date>closedDay||date<datesFor(closedDay,90)[0]||
      approvedCenter!==undefined&&!recentOperationsCenters.includes(approvedCenter)||
      !hash.test(approvedSha256??'')||!store?.read||!readArchive||publish&&!store.write) {
    throw Error('RECENT_OPERATIONS_RECOVERY_SCOPE');
  }
  const bytes=await readArchive();
  if (!Buffer.isBuffer(bytes)||bytes.length>maxPackedBytes+1024||sha256(bytes)!==approvedSha256) throw rejected();
  const archive=await openRecentOperations(JSON.parse(bytes),key);
  if (archive.endDate!==date||archive.days.length!==(approvedCenter===undefined?recentOperationsCenters.length:1)||
      archive.days.some(day=>day.date!==date||day.source!=='freshon_orders'||day.coverage!=='partial'||!day.rows.length||
        approvedCenter!==undefined&&(day.centerKey!==approvedCenter||day.rows.some(row=>!row.nightOrder)))||
      archive.recovery) throw rejected();
  const {ledger:base,sha}=await store.read()??{};
  if (!base||base.endDate<date||base.endDate>closedDay||date<base.startDate||!codeRevision.test(sha??'')) {
    throw Error('RECENT_OPERATIONS_BASELINE_UNAVAILABLE');
  }
  const next=mergeRecentOperations(base,base.endDate,archive.days);
  const groups=ledger=>Object.fromEntries(recentOperationsCenters.map(centerKey=>[centerKey,Object.fromEntries(
    ledger.days.filter(day=>day.date===date&&day.centerKey===centerKey).map(day=>[day.source,day.rows.length]))]));
  const report={date,archiveSha256:approvedSha256,endDate:next.endDate,before:groups(base),after:groups(next)};
  if (JSON.stringify(next)===JSON.stringify(base)) return {state:'VERIFIED_NOOP',...report};
  if (!publish) return {state:'VERIFIED_PREVIEW',...report};
  try {await store.write(next,sha);}
  catch(error) {if(error.code==='FIXED_STORE_CONFLICT')return {state:'BUSY',...report};throw error;}
  const saved=await store.read();
  if (JSON.stringify(saved?.ledger)!==JSON.stringify(next)) throw Error('RECENT_OPERATIONS_STORAGE_READBACK');
  return {state:'PUBLISHED',...report};
}

export async function recoverArchivedOsanDispatch({
  store,readArchive,date,approvedDate,publish=false,now=Date.now
}={}) {
  const closedDay=latestClosedDay(now());
  if (!isDay(date) || date!==approvedDate || date>closedDay ||
      date<datesFor(closedDay,90)[0] || !store?.read || !readArchive || publish&&!store.write) {
    throw Error('RECENT_OPERATIONS_RECOVERY_SCOPE');
  }
  const {ledger:base,sha}=await store.read()??{};
  if (!base || base.endDate>closedDay || date<base.startDate || !codeRevision.test(sha??'')) {
    throw Error('RECENT_OPERATIONS_BASELINE_UNAVAILABLE');
  }
  const archive=await readArchive(date);
  const {evidence,assignmentCount,customerCount}=projectArchivedOsanDispatch(archive,date);
  const endDate=date>base.endDate?date:base.endDate;
  const next=mergeRecentOperations(base,endDate,[evidence]);
  const report={date,centerKey:'osan',source:'wms_dispatch',assignmentCount,customerCount,endDate};
  if (JSON.stringify(next)===JSON.stringify(base)) return {state:'VERIFIED_NOOP',...report};
  if (!publish) return {state:'VERIFIED_PREVIEW',...report};
  try {await store.write(next,sha);}
  catch (error) {if(error.code==='FIXED_STORE_CONFLICT')return {state:'BUSY',...report,endDate:base.endDate};throw error;}
  const saved=await store.read();
  if (JSON.stringify(saved?.ledger)!==JSON.stringify(next)) throw Error('RECENT_OPERATIONS_STORAGE_READBACK');
  return {state:'PUBLISHED',...report};
}

const dispatchArchiveName = /^(\d{4}-\d{2}-\d{2})-(011|012|013)\.dpapi$/;
const dispatchArchiveCenters = {'011':'osan','012':'yeongnam','013':'honam'};
const maxDispatchArchiveFiles = 90 * recentOperationsCenters.length;
const maxDispatchArchiveBytes = 2 * 1024 * 1024;

function verifyFreshonDispatchArchive(bytes,date,center,at) {
  const {day,center:sourceCenter,filter,tcFilter,checkedAt,digest,state,detail,physical,customers,confirmed,
    vehicles,unallocated,records,zeroProof} = JSON.parse(bytes);
  const checked = Date.parse(checkedAt);
  if (day!==date || sourceCenter!==center || filter!=='2' || tcFilter!=='1' ||
      !Number.isFinite(checked) || new Date(checked).toISOString()!==checkedAt || checked>at || !hash.test(digest??''))
    throw rejected();
  if (state==='ZERO_VERIFIED') {
    const {begin,end,referenceDay,referenceDetail}=zeroProof??{};
    if (![begin,end,referenceDay].every(isDay) || date<begin || date>end || referenceDay<begin || referenceDay>end ||
        referenceDay===date || ![begin,end].includes(referenceDay) || (Date.parse(end)-Date.parse(begin))/86400000>10 ||
        !Number.isSafeInteger(referenceDetail) || referenceDetail<1 || referenceDetail>=3000) throw rejected();
    return {digest,codes:[],unallocated:0,verifiedZero:true};
  }
  if (state!=='VERIFIED' || ![detail,physical,customers,confirmed,vehicles,unallocated].every(Number.isInteger) ||
      detail<1 || physical>=3000 || customers<1 || customers>detail || confirmed<0 || confirmed>customers ||
      vehicles<0 || unallocated<0 || unallocated>detail ||
      physical!==detail+vehicles+(unallocated>0?1:0) ||
      !Array.isArray(records) || records.length!==customers) throw rejected();

  const codes=[], seenVehicles=new Set();
  let lastCode='', assignedPairs=0, unallocatedCustomers=0;
  for (const record of records) {
    if (!Array.isArray(record) || record.length!==2) throw rejected();
    const [code, routes]=record;
    if (typeof code!=='string'||!customerCode.test(code)||code<=lastCode||!Array.isArray(routes)||!routes.length)
      throw rejected();
    lastCode=code;
    let lastVehicle='', assigned=false;
    for (const vehicle of routes) {
      if (typeof vehicle!=='string'||vehicle<=lastVehicle||freshonWmsVehicle(vehicle)!==vehicle) throw rejected();
      lastVehicle=vehicle;
      if (vehicle==='미배정') unallocatedCustomers++;
      else {
        assigned=true;
        assignedPairs++;
        seenVehicles.add(vehicle);
      }
    }
    if (assigned) codes.push(code);
  }
  if (codes.length!==confirmed || seenVehicles.size!==vehicles || unallocatedCustomers>unallocated ||
      Boolean(unallocated)!==Boolean(unallocatedCustomers) || assignedPairs+unallocated>detail) throw rejected();
  return {digest,codes,unallocated};
}

// The producer verifies the source envelope. Bind the operator's approval to the
// exact decrypted bytes of every scope, then store only verified positive codes.
export async function recoverVerifiedFreshonDispatch({
  store,archives,approvedSha256,publish=false,now=Date.now
}={}) {
  if (!store?.read || publish&&(!store.write||!hash.test(approvedSha256??'')) || !archives)
    throw Error('RECENT_OPERATIONS_RECOVERY_SCOPE');
  const at=now(), closed=latestClosedDay(at);
  const files=new Map(), candidates=[], quarantined=new Map(), byDigest=new Map();
  for await (const {name,bytes} of archives) {
    const match=typeof name==='string'&&dispatchArchiveName.exec(name);
    if (!match||!isDay(match[1])||files.has(name)||files.size>=maxDispatchArchiveFiles||
        !Buffer.isBuffer(bytes)||!bytes.length||bytes.length>maxDispatchArchiveBytes)
      throw Error('RECENT_OPERATIONS_RECOVERY_SCOPE');
    const [,date,center]=match;
    files.set(name,sha256(bytes));
    let proof;
    try {proof=verifyFreshonDispatchArchive(bytes,date,center,at);}
    catch {quarantined.set(date,'RECENT_OPERATIONS_DISPATCH_EVIDENCE_INVALID');continue;}
    if (!proof.verifiedZero) {
      const prior=byDigest.get(proof.digest);
      if (prior) {
        quarantined.set(prior,'RECENT_OPERATIONS_DISPATCH_DUPLICATE_SOURCE');
        quarantined.set(date,'RECENT_OPERATIONS_DISPATCH_DUPLICATE_SOURCE');
      } else byDigest.set(proof.digest,date);
    }
    if (date>closed) quarantined.set(date,'RECENT_OPERATIONS_DISPATCH_DATE_OUTSIDE_LEDGER');
    candidates.push({date,centerKey:dispatchArchiveCenters[center],codes:proof.codes,unallocated:proof.unallocated,
      verifiedZero:proof.verifiedZero===true});
  }
  if (!files.size) throw Error('RECENT_OPERATIONS_RECOVERY_SCOPE');
  const archiveSha256=sha256(JSON.stringify(['OPS_MAP_FRESHON_DISPATCH_BATCH_V1',[...files].sort()]));
  if (approvedSha256!==undefined&&archiveSha256!==approvedSha256) throw Error('RECENT_OPERATIONS_DISPATCH_APPROVAL_MISMATCH');

  const {ledger:base,sha}=await store.read()??{};
  if (!base || base.endDate>closed || !codeRevision.test(sha??'')) throw Error('RECENT_OPERATIONS_BASELINE_UNAVAILABLE');
  const existing=new Map(base.days.filter(day=>day.source==='wms_dispatch').map(day=>[day.date+':'+day.centerKey,day]));
  const additions=[];
  const scopes=candidates.map(({date,centerKey,codes,unallocated,verifiedZero})=>{
    if (date<base.startDate||date>base.endDate) quarantined.set(date,'RECENT_OPERATIONS_DISPATCH_DATE_OUTSIDE_LEDGER');
    const saved=existing.get(date+':'+centerKey);
    const before=new Set(saved?.rows.map(row=>row.customerCode));
    const added=codes.filter(code=>!before.has(code));
    if (!verifiedZero&&saved?.coverage==='complete'&&(added.length||before.size!==codes.length))
      quarantined.set(date,'RECENT_OPERATIONS_DISPATCH_COMPLETE_CONFLICT');
    return {date,centerKey,before:before.size,confirmed:codes.length,unallocated,
      retainedOutsideInput:before.size-codes.length+added.length,added,
      ...(verifiedZero?{verifiedZero:true,zeroConflict:before.size>0,writeZero:!before.size&&saved?.coverage!=='complete'}:{})};
  }).flatMap(({added,writeZero,...scope})=>{
    const {date,centerKey}=scope;
    if (quarantined.has(date)) return [];
    if (writeZero) additions.push({date,centerKey,source:'wms_dispatch',coverage:'complete',rows:[]});
    if (added.length) additions.push({date,centerKey,source:'wms_dispatch',coverage:'partial',
      rows:added.map(customerCode=>({customerCode,evidence:'dispatch_confirmed'}))});
    return [{...scope,added:added.length}];
  }).sort((a,b)=>(a.date+':'+a.centerKey).localeCompare(b.date+':'+b.centerKey));
  const report={archiveSha256,endDate:base.endDate,inputScopes:files.size,scopes,
    quarantinedDates:[...quarantined].sort().map(([date,code])=>({date,code}))};
  if (!additions.length) return {state:!scopes.length?'NO_ACCEPTED_EVIDENCE':'VERIFIED_NOOP',...report};
  const next=mergeRecentOperations(base,base.endDate,additions);
  if (!publish) return {state:'VERIFIED_PREVIEW',...report};
  try {await store.write(next,sha);}
  catch(error) {if(error.code==='FIXED_STORE_CONFLICT')return {state:'BUSY',...report};throw error;}
  const saved=await store.read();
  if (JSON.stringify(saved?.ledger)!==JSON.stringify(next)) throw Error('RECENT_OPERATIONS_STORAGE_READBACK');
  return {state:'PUBLISHED',...report,ledgerBlobSha:saved.sha};
}

export function createRecentOperationsReader({readSeed,store,now=Date.now}={}) {
  let checked=0, reading, saved, seed;
  const projections=new Map();
  const emptyLedger={startDate:datesFor(RECENT_OPERATIONS_BASELINE_END,90)[0],endDate:RECENT_OPERATIONS_BASELINE_END,days:[]};
  async function loadLedger() {
    if (now()>=checked) {
      reading ??= (async()=>{
        const current=await store?.read(saved).catch(()=>null);
        if (current?.ledger && current.ledger.endDate<=latestClosedDay(now()) &&
            (!saved || current.ledger.endDate>=saved.endDate) && current.ledger!==saved) {
          saved=current.ledger;
          seed=null;
          projections.clear();
        }
        if (!saved) {
          seed ??= Promise.resolve().then(()=>readSeed?.()).catch(()=>null);
          const ledger=await seed;
          if (ledger) {
            saved=ledger;
            projections.clear();
          } else seed=null;
        }
        checked=now()+60000;
      })().finally(()=>{reading=null;});
      await reading;
    }
    return saved;
  }
  const read=async ({days,summaryOnly=false}={})=>{
    await loadLedger();
    const ledger=saved??emptyLedger;
    const endDate=days===undefined?ledger.endDate:latestClosedDay(now());
    const key=[days,summaryOnly].join(':');
    const cached=projections.get(key);
    if (cached?.endDate===endDate) return cached;
    const report=projectRecentOperations(ledger,{days,endDate,summaryOnly});
    const result=saved?report:{...report,sourceUnavailable:true};
    projections.set(key,result);
    return result;
  };
  read.ledger=loadLedger;
  loadLedger.observed=(codes,endDate)=>observedByCode(codes,saved,endDate);
  return read;
}

// Count a customer once per official day, including customers transferred across centers.
export function dispatchDayCounts(window) {
  const {version,endDate,batches}=window;
  const days=new Map(), totals=new Map();
  for(const {date,centerKey,codes} of batches){
    const age=(Date.parse(endDate)-Date.parse(date))/86400000;
    if(!Number.isInteger(age)||age<0||age>=90)throw Error('INVALID_DAY');
    if(!days.has(date))days.set(date,{centers:new Set(),codes:new Set()});
    const day=days.get(date);
    if(day.centers.has(centerKey)||!['osan','yeongnam','honam'].includes(centerKey))throw Error('INVALID_CENTER');
    day.centers.add(centerKey);
    for(const code of codes)day.codes.add(code);
  }
  if(days.size!==90||batches.length!==270)throw Error('INCOMPLETE');
  for(const [date,day] of days){
    const age=(Date.parse(endDate)-Date.parse(date))/86400000;
    for(const code of day.codes){
      const counts=totals.get(code)??[0,0,0,{}];
      const month=date.slice(0,7);
      counts[3][month]=(counts[3][month]||0)+1;
      if(age<30)counts[0]++;
      if(age<60)counts[1]++;
      counts[2]++;
      totals.set(code,counts);
    }
  }
  return {version,endDate,rows:[...totals]};
}

// Partial evidence only. One observation per code/day/kind, regardless of center.
export function withObservedDays(rows,ledger,endDate){
  if(!rows.length||!ledger?.days?.length)return rows;
  const selected=observedByCode(rows.map(([code])=>code),ledger,endDate);
  return rows.map(([code,counts])=>[code,[...counts,selected.get(code)]]);
}
function observedByCode(codes,ledger,endDate){
  if(!codes.length||!ledger?.days?.length)return new Map();
  const first=datesFor(endDate,90)[0], selected=new Map(codes.map(code=>[code,{}]));
  for(const {date,source,rows:items} of [...ledger.days].sort((a,b)=>a.date.localeCompare(b.date))){
    if(date<first||date>endDate||!['freshon_orders','delivery_admin'].includes(source))continue;
    const delivery=source==='delivery_admin',last=delivery?'lastDelivery':'lastOrder';
    const key=delivery?'delivered90':'orderDays90',months=delivery?'deliveryMonths':'orderMonths';
    const age=(Date.parse(endDate)-Date.parse(date))/86400000;
    for(const {customerCode,evidence} of items){
      if(evidence!==(delivery?'delivery_completed':'order_confirmed'))continue;
      const stat=selected.get(customerCode);
      if(!stat||stat[last]===date)continue;
      stat[last]=date;
      stat[key]=(stat[key]||0)+1;
      const bucket=stat[months]??={},month=date.slice(0,7);
      bucket[month]=(bucket[month]||0)+1;
      if(delivery&&age<60)stat.delivered60=(stat.delivered60||0)+1;
      if(delivery&&age<30)stat.delivered30=(stat.delivered30||0)+1;
    }
  }
  return selected;
}

export function mountRecentOperations(app,{requireStaff,read,readOperating,readWmsExport,now=Date.now}) {
  let dispatchCache,latestCodes,osanCodes;
  // Only reuse observations from the identical immutable ledger and dispatch projection.
  const observations=new WeakMap();
  const wmsFlights=new Map();
  function readDay(date){
    if(!wmsFlights.has(date)){
      const job=Promise.resolve().then(()=>readWmsExport(date)).catch(()=>null)
        .finally(()=>wmsFlights.delete(date));
      wmsFlights.set(date,job);
    }
    return wmsFlights.get(date);
  }
  app.get(RECENT_OPERATIONS_ROUTE,requireStaff,async(req,res)=>{
    res.set('Cache-Control','private, no-store').vary('Cookie');
    if(req.query.operating==='dispatch-days'&&Object.keys(req.query).length===1){
      try{
        const started=performance.now(),times=[];
        function mark(label,since){times.push(label+';dur='+(performance.now()-since).toFixed(1));}
        const version=req.get('X-Opsmap-Known-Operating');
        if(!version||!(await readOperating(version)).notModified)
          return res.status(409).json({error:'DISPATCH_VERSION_CHANGED'});
        if(dispatchCache?.version!==version){
          const window=await readOperating.confirmedWindow();
          if(window.version!==version)return res.status(409).json({error:'DISPATCH_VERSION_CHANGED'});
          const data=dispatchDayCounts(window);
          data.rows.sort(([a],[b])=>a<b?-1:a>b?1:0);
          const newest=window.batches.filter(b=>b.date===window.endDate);
          latestCodes=new Set(newest.flatMap(b=>b.codes));
          osanCodes=new Set(newest.find(b=>b.centerKey==='osan')?.codes);
          dispatchCache=data;
        }
        mark('scope',started);
        const bits=Buffer.from(req.get('X-Opsmap-Selection')||'','base64');
        if(bits.length!==Math.ceil(dispatchCache.rows.length/8))return res.status(400).json({error:'DISPATCH_SELECTION'});
        const result={...dispatchCache,rows:dispatchCache.rows.filter((_,i)=>bits[i>>3]&(1<<(i%8)))};
        if(req.get('X-Opsmap-Projection')==='days-only'){
          result.rows=result.rows.map(([code,v])=>[code,[null,null,v[2]]]);
        }else if(result.rows.length){
          const outgoing=readOperating.outgoingDayCodes?.(version),today=latestCodes,osan=osanCodes;
          const projection=dispatchCache;
          const wantWms=req.get('X-Opsmap-Projection')!=='area-days'&&readWmsExport&&result.rows.some(([code])=>osan.has(code));
          const loadStart=performance.now();
          const [ledger,day]=await Promise.all([
            read?.ledger?read.ledger().catch(()=>null).finally(()=>mark('observations',loadStart)):null,
            wantWms?readDay(result.endDate).finally(()=>mark('wms',loadStart)):null
          ]);
          if(req.aborted||res.destroyed)return;
          const joinStart=performance.now();
          if(ledger?.days?.length){
            let cache=observations.get(ledger);
            if(cache?.projection!==projection){
              cache={projection,byCode:new Map()};
              observations.set(ledger,cache);
            }
            const missing=result.rows.map(([code])=>code).filter(code=>!cache.byCode.has(code));
            if(missing.length){
              for(const [code,value] of observedByCode(missing,ledger,result.endDate))cache.byCode.set(code,value);
            }
            result.rows=result.rows.map(([code,v])=>[code,[...v,cache.byCode.get(code)]]);
          }
          if(outgoing)result.rows=result.rows.map(([code,v])=>{
            const joined=v[2]===1&&today.has(code)&&!outgoing.has(code);
            const info={...v[4],newCount:Number(joined)};
            if(joined)Object.assign(info,{entryType:'운영 범위 편입',entryDate:result.endDate});
            return [code,[...v.slice(0,4),info]];
          });
          if(day){
            const matched=await withFranchiseWmsDay(result.rows.filter(([code])=>osan.has(code)),result.endDate,async()=>day);
            const byCode=new Map(matched);
            result.rows=result.rows.map(row=>byCode.has(row[0])?[row[0],byCode.get(row[0])]:row);
          }
          mark('join',joinStart);
          if(!(await readOperating(version)).notModified)return res.status(409).json({error:'DISPATCH_VERSION_CHANGED'});
        }
        return requireStaff(req,res,()=>{
          mark('report',started);
          res.append?.('Server-Timing',times.join(', '));
          return res.json(result);
        });
      }catch{return res.status(503).json({error:'DISPATCH_DAYS_UNAVAILABLE'});}
    }
    if(req.query.operating==='1'&&Object.keys(req.query).length===1){
      if(!readOperating)return res.status(503).json({error:'NIGHT_DISPATCH_OPERATING_UNAVAILABLE'});
      try {
        const result=await readOperating(req.get('X-Opsmap-Known-Operating'));
        return requireStaff(req,res,()=>res.json(result));
      } catch {
        return res.status(503).json({error:'NIGHT_DISPATCH_OPERATING_UNAVAILABLE'});
      }
    }
    const {days,summary}=req.query;
    if (Object.keys(req.query).some(key=>key!=='days'&&key!=='summary') ||
        days!==undefined&&!reportPeriods.has(days) || summary!==undefined&&(days===undefined||summary!=='1')) {
      return res.status(400).json({error:'RECENT_OPERATIONS_QUERY'});
    }
    try {
      const result=days===undefined?await read():await read({days:Number(days),summaryOnly:summary==='1'});
      return requireStaff(req,res,()=>res.json({...result,expectedEndDate:latestClosedDay(now())}));
    } catch {
      return res.status(503).json({error:'RECENT_OPERATIONS_UNAVAILABLE'});
    }
  });
}
