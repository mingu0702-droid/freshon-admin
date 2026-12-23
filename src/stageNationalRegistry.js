import {buildOperatingRegistryOverlay,currentRegistryIncrementalThrough,currentRegistryPublication,currentRegistrySuccessAt,
  materializeOperatingRegistryOverlay,operatingRegistryOverlaySchema} from './operatingRegistrationOverlay.js';
import {createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {promisify} from 'node:util';
import {setTimeout as delay} from 'node:timers/promises';
import {gzip, gunzip} from 'node:zlib';
import {customerRegistryAddressHash} from './customerRegistry.js';
import {officialAddressKey} from './opsmapOfficialAddressLookup.js';
import {createPrivateGithubJsonStore} from './fixedVehicleStore.js';
import {opsmapArchiveSite,opsmapArchiveWriteApproved} from './stageScope.js';
import {FRESHON_NIGHT_DISPATCH,FRESHON_NIGHT_DISPATCH_LABEL,SYNC_CENTERS} from './opsmapSyncPolicy.js';
import {addressRegionParts} from '../public/opsmap/vehicle-picker-regions.js';
import {nationalRegistryEnvelope} from './nationalRegistryJsonStream.js';
import {isPublicationCheckpointRetry,isNationalRegistryLateSourceRetry,nationalRegistryCanRetry,isRegistryWindowIncident,windowIncidentError} from './stageScheduledJobs.js';

const repository = 'mingu0702-droid/freshon-cache';
const branch = 'stage/opsmap-snapshots';
const freshonOrigin = 'https://mis.freshon.co.kr';
const registrationPath = '/bo/sm/standard/ciList';
const centerCodes = Object.freeze({osan:'011',yeongnam:'012',honam:'013'});
const centerNames = Object.freeze({osan:'오산물류센터',yeongnam:'영남센터',honam:'호남센터'});
const directory = 'stage-national-registry-v1';
const headName = directory + '/head.json';
const dataName = version => directory + '/registry-' + version + '.json';
const binding = Buffer.from('opsmap-stage/' + directory);
const limit = 30_000;
const scanLimit = 120_000;
const maxClearBytes = 12 * 1024 * 1024;
const maxSealedBytes = 4 * 1024 * 1024;
const dayMs = 24 * 60 * 60_000;
const leaseMs = 50 * 60_000;
const sha = value => createHash('sha256').update(value).digest('hex');
const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const customerCode = value => typeof value === 'string' && /^[A-Z]\d{1,20}$/.test(value);
const time = value => typeof value === 'string' && Number.isFinite(Date.parse(value));
const kstDay = stamp => new Date(stamp+9*3600000).toISOString().slice(0,10);
const zip = promisify(gzip), unzip = promisify(gunzip);
const failure = code => Object.assign(Error(code), {code});
function registryIncomplete(center,status,page,reason,counts) {
  const code=reason==='TOTAL_CHANGED'?'NATIONAL_REGISTRY_CENTER_TOTAL_DRIFT':'NATIONAL_REGISTRY_CENTER_INCOMPLETE';
  return Object.assign(failure(code),{registryDiagnostic:{center,status,page,reason,...counts}});
}
const privateText = /[\x00-\x1f\x7f]|(?:\+?82[- ]?)?01[016789][-. ]?\d{3,4}[-. ]?\d{4}|비밀번호|비번|보안키|출입코드|공동현관|도어락|패스워드|password|passcode|bearer\s|https?:\/\//i;
const validText = (value,max) => typeof value === 'string' && value.length <= max && !privateText.test(value.normalize('NFKC'));
const stage = env => Boolean(opsmapArchiveSite(env));
export const NATIONAL_REGISTRY_WORKER_LIMIT = 45 * 60_000;
export const stageNationalRegistryEnabled = env => stage(env) && env.OPSMAP_STAGE_NATIONAL_REGISTRY_APPROVED === '1';

export function stageNationalRegistryScope(active) {
  if (active?.expiresAt!==Infinity || !(active.registry instanceof Map) ||
      active.registry.size!==active.counts?.registered) return null;
  return [...active.registry.values()].filter(row=>SYNC_CENTERS.includes(row.center))
    .map(row=>[row.code,row.center,customerRegistryAddressHash(row.address)]);
}

export async function readApprovedOsanRegistryRecoveryManifest({env=process.env,
  readManifest=()=>readFile('/etc/secrets/opsmap-osan-registry-recovery-v1.json','utf8')}={}) {
  const approved=env.OPSMAP_OSAN_REGISTRY_RECOVERY_SHA256;
  if(approved===undefined)return null;
  const denied=()=>failure('NATIONAL_REGISTRY_RECOVERY_SCOPE');
  if(!stageNationalRegistryEnabled(env)||!hash(approved))throw denied();
  let manifest;
  try{
    const raw=await readManifest();
    if(typeof raw!=='string'||Buffer.byteLength(raw)>64*1024||sha(raw)!==approved)throw denied();
    manifest=JSON.parse(raw);
  }catch{throw denied();}
  const expectedCount=manifest?.approval==='FRESHON_OSAN_RECOVERY_20261125'?374:
    manifest?.approval==='FRESHON_OSAN_CUTOVER_20261125'?398:0;
  if(manifest?.schema!==1||!expectedCount||!Array.isArray(manifest.rows)||manifest.rows.length!==expectedCount||
    manifest.rows.some(row=>!Array.isArray(row)||row.length!==2||!customerCode(row[0])||!hash(row[1]))||
    new Set(manifest.rows.map(row=>row[0])).size!==expectedCount)throw denied();
  const held=manifest.held;
  if(held!==undefined&&(!customerCode(held?.customerCode)||!hash(held.legacyVersion)||
    held.state!=='SOURCE_INACTIVE_UNCONFIRMED'||manifest.rows.some(([code])=>code===held.customerCode)))throw denied();
  return manifest;
}

export async function readApprovedOsanRegistryRecovery({env=process.env, readRegistry, readManifest}={}) {
  const manifest=await readApprovedOsanRegistryRecoveryManifest({env,readManifest});
  if(!manifest)return [];
  const denied=()=>failure('NATIONAL_REGISTRY_RECOVERY_SCOPE');
  if(typeof readRegistry!=='function')throw denied();
  const published=await readRegistry();
  if(!hash(published?.ref?.version)||!Array.isArray(published.rows))throw denied();
  const current=new Map(published.rows.map(row=>[row.customerCode,row]));
  if(manifest.rows.some(([code])=>!current.has(code)))throw denied();
  return manifest.rows.flatMap(([code,addressHash])=>{
    const row=current.get(code);
    return row.lifecycle==='ACTIVE'&&row.centerGroup==='osan'&&row.addressHash===addressHash
      ?[[code,'osan',addressHash]]:[];
  });
}

export function scopedNationalRegistryMembership(base, regional, approvedRecovery=[]) {
  if (!Array.isArray(base) || !base.length || !Array.isArray(regional) || base.length+regional.length>limit)
    throw failure('NATIONAL_REGISTRY_SCOPE_UNAVAILABLE');
  const membership=new Map();
  for (const [code,center,addressHash] of [
    ...base,...regional.map(row=>[row.customerCode,row.centerGroup,customerRegistryAddressHash(row.basicAddress)])
  ]) {
    if (!customerCode(code) || !SYNC_CENTERS.includes(center) || !hash(addressHash) || membership.has(code))
      throw failure('NATIONAL_REGISTRY_SCOPE_UNAVAILABLE');
    membership.set(code,{center,addressHash});
  }
  if(!Array.isArray(approvedRecovery))throw failure('NATIONAL_REGISTRY_RECOVERY_SCOPE');
  for(const [code,center,addressHash] of approvedRecovery){
    if(!customerCode(code)||center!=='osan'||!hash(addressHash))throw failure('NATIONAL_REGISTRY_RECOVERY_SCOPE');
    if(!membership.has(code))membership.set(code,{center,addressHash});
  }
  if(membership.size>limit||new Set([...membership.values()].map(row=>row.center)).size!==SYNC_CENTERS.length)
    throw failure('NATIONAL_REGISTRY_SCOPE_UNAVAILABLE');
  return membership;
}

function rowOf(value, withPoint=false, partial=false) {
  const {customerCode:code, customerName, basicAddress, centerGroup, lifecycle,
    sourceUpdatedAt='', verifiedLocation, postalCode} = value || {};
  if (!customerCode(code) || !SYNC_CENTERS.includes(centerGroup) || !['ACTIVE','DELETED'].includes(lifecycle) ||
      !validText(customerName,200) || !validText(basicAddress,500) ||
      lifecycle==='ACTIVE'&&!partial&&!customerName.trim() ||
      sourceUpdatedAt!=='' && !time(sourceUpdatedAt)) {
    const field=(text,max,label)=>typeof text!=='string'?label+'_TYPE':text.length>max?label+'_LENGTH':
      /[\x00-\x1f\x7f]/.test(text)?label+'_CONTROL':label+'_PROTECTED';
    const reason=!customerCode(code)?'CUSTOMER_CODE':!SYNC_CENTERS.includes(centerGroup)?'CENTER':
      !['ACTIVE','DELETED'].includes(lifecycle)?'LIFECYCLE':!validText(customerName,200)?field(customerName,200,'NAME'):
      !validText(basicAddress,500)?field(basicAddress,500,'ADDRESS'):
      lifecycle==='ACTIVE'&&!partial&&!customerName.trim()?'NAME_EMPTY':'SOURCE_TIMESTAMP';
    throw Object.assign(failure('NATIONAL_REGISTRY_ROW_INVALID'),{registryDiagnostic:{reason}});
  }
  const addressHash = customerRegistryAddressHash(basicAddress);
  if (value.addressHash!==undefined && value.addressHash!==addressHash) throw failure('NATIONAL_REGISTRY_ADDRESS_HASH');
  if (withPoint && verifiedLocation !== undefined &&
      (lifecycle!=='ACTIVE' || !verifiedLocation || verifiedLocation.addressHash!==addressHash ||
      !Number.isFinite(verifiedLocation.lat) || !Number.isFinite(verifiedLocation.lng) ||
      verifiedLocation.lat<33 || verifiedLocation.lat>39.5 || verifiedLocation.lng<124 || verifiedLocation.lng>132 ||
      !['BUILDING','PARCEL','ADDRESS'].includes(verifiedLocation.kind))) throw failure('NATIONAL_REGISTRY_POINT_INVALID');
  return {customerCode:code,customerName,basicAddress,centerGroup,lifecycle,addressHash,sourceUpdatedAt,
    ...(/^\d{5}$/.test(postalCode??'')?{postalCode}:{}),
    ...(withPoint&&verifiedLocation?{verifiedLocation:{addressHash,lat:verifiedLocation.lat,lng:verifiedLocation.lng,kind:verifiedLocation.kind}}:{})};
}

const byCustomerCode=(a,b)=>a.customerCode.localeCompare(b.customerCode,'en');
function normalizeRows(input, withPoint=false, partial=false) {
  if (!Array.isArray(input) || input.length>limit) throw failure('NATIONAL_REGISTRY_ROWS_INVALID');
  const rows = input.map(row=>rowOf(row,withPoint,partial)).sort(byCustomerCode);
  if (new Set(rows.map(row=>row.customerCode)).size!==rows.length) throw failure('NATIONAL_REGISTRY_DUPLICATE_CUSTOMER');
  return rows;
}

export async function collectStageNationalRegistry(readCenter) {
  const rows=[], counts={}, activeCustomers=new Set();
  for (const center of SYNC_CENTERS) {
    const response=await readCenter(center);
    if (response?.center!==center || response.complete!==true || !Array.isArray(response.rows) ||
        !Number.isSafeInteger(response.total) || response.total<1 || response.rows.length!==response.total ||
        response.rows.some(row=>row?.centerGroup!==center)) throw registryIncomplete(center,null,null,'CENTER_RESULT',{
      expectedTotal:response?.total,collectedRows:response?.rows?.length});
    if(response.activeCustomers!==undefined){
      if(!Array.isArray(response.activeCustomers)||response.activeCustomers.length>limit)
        throw registryIncomplete(center,null,null,'ACTIVE_SCOPE',{collectedRows:response.rows.length});
      const centerCustomers=new Set(response.activeCustomers);
      if(response.rows.some(row=>!centerCustomers.has(row.customerCode)))
        throw registryIncomplete(center,null,null,'ACTIVE_SCOPE',{
          expectedTotal:response.activeCustomers.length,collectedRows:response.rows.length});
      for(const code of response.activeCustomers){
        if(!customerCode(code)||activeCustomers.has(code))throw failure('NATIONAL_REGISTRY_DUPLICATE_CUSTOMER');
        activeCustomers.add(code);
      }
    }
    counts[center]=response.total;
    rows.push(...response.rows);
  }
  return {rows:normalizeRows(rows,false,true),counts};
}

export function verifiedNationalRegistryMembership(approved,previous,{orderCustomersByCenter,skipRefresh}={}) {
  if(!(approved instanceof Map))throw failure('NATIONAL_REGISTRY_SCOPE_UNAVAILABLE');
  const membership=new Map(approved), excludedCustomers=new Set();
  for(const row of normalizeRows(previous,true)){
    const {customerCode:code,centerGroup:center,addressHash,lifecycle}=row;
    if(lifecycle==='DELETED'){
      membership.delete(code);
      excludedCustomers.add(code);
    }else membership.set(code,{center,addressHash});
  }
  if(membership.size>limit)throw failure('NATIONAL_REGISTRY_SCOPE_UNAVAILABLE');
  return {membership,excludedCustomers,orderCustomersByCenter,skipRefresh};
}

export function createStageNationalRegistrationSource({env=process.env,fetchImpl=fetch,login,membership,allowFullScopeScan=true,scopeFirst=false,
  excludedCustomers,orderCustomersByCenter,skipRefresh,onScan}={}) {
  if (!stageNationalRegistryEnabled(env) || (env.FRESHON_BASE_URL && new URL(env.FRESHON_BASE_URL).origin!==freshonOrigin))
    throw failure('NATIONAL_REGISTRY_SOURCE_APPROVAL');
  let contract;
  try {contract=JSON.parse(env.OPSMAP_STAGE_NATIONAL_REGISTRY_CONTRACT_JSON||'null');} catch { /* Use only a verified response contract. */ }
  const field = value => typeof value==='string'&&/^[A-Za-z][A-Za-z0-9_]{0,60}$/.test(value)&&
    !['constructor','prototype','__proto__'].includes(value);
  if (!contract || !['GET','POST'].includes(contract.method) || !['FULL','PAGED'].includes(contract.mode) ||
      !(contract.rowsKey === null || field(contract.rowsKey)) || !field(contract.totalField) ||
      !['BODY','FIRST_ROW'].includes(contract.totalLocation) || !field(contract.addressField) ||
      !field(contract.centerField) || !field(contract.activeField) || contract.updatedAtField!=null&&!field(contract.updatedAtField))
    throw failure('NATIONAL_REGISTRY_SOURCE_CONTRACT');
  const verifiedChanges=excludedCustomers!==undefined;
  if(verifiedChanges&&(!(membership instanceof Map)||!(excludedCustomers instanceof Set)||
      !(orderCustomersByCenter instanceof Map)||!(skipRefresh instanceof Set)))
    throw failure('NATIONAL_REGISTRY_SCOPE_UNAVAILABLE');
  const seen=verifiedChanges?new Map():null;
  const orderEvidence=verifiedChanges?SYNC_CENTERS.map(center=>orderCustomersByCenter.get(center)):[];
  const fields=new Set(['estCd','estName',contract.centerField,contract.activeField,contract.addressField,
    ...(contract.updatedAtField?[contract.updatedAtField]:[]),...(verifiedChanges?['baecha','baechaName']:[])]);
  let cookie=String(env.FRESHON_COOKIE||''), loginAttempted=false, loginFlight;
  const budget=AbortSignal.timeout(membership?NATIONAL_REGISTRY_WORKER_LIMIT-3*60_000:10*60_000);
  async function ensureSession(force=false) {
    if(loginFlight)return loginFlight;
    if (!force && cookie) return;
    if (loginAttempted || !env.FRESHON_ID || !env.FRESHON_PASSWORD) throw failure('NATIONAL_REGISTRY_AUTH_REQUIRED');
    loginAttempted=true;
    const authenticate=login || (async()=>{
      const {config}=await import('./config.js');
      if(new URL(config.freshonBaseUrl).origin!==freshonOrigin)throw failure('NATIONAL_REGISTRY_SOURCE_SCOPE');
      return (await import('./scraper/freshonDailyRoute.js')).loginFreshonSession();
    });
    loginFlight=(async()=>{
      const result=await authenticate();
      if (!result?.cookie || result.cookie===cookie) throw failure('NATIONAL_REGISTRY_AUTH_REQUIRED');
      cookie=result.cookie;
    })().finally(()=>{loginFlight=null;});
    return loginFlight;
  }
  const readField=(value,key)=>value&&Object.hasOwn(value,key)?value[key]:undefined;
  async function readPage(center,status,page,expectedTotal,collectedRows,{code,updated=false,ordered=false,updateSize=100}={}) {
    await ensureSession();
    const pageSize=code?5:updated?updateSize:ordered?1000:contract.mode==='FULL'?100:1000;
    const sort=updated?'update_date,DESC':(ordered||membership&&!code)?'est_cd,ASC':'ASC';
    const params=new URLSearchParams({logCd:code?'':centerCodes[center],useYn:code?'':status,sort,page:String(page),
      size:String(pageSize),isPaging:code||updated||ordered||contract.mode==='PAGED'?'true':'false',isCount:'true'});
    if(code)params.set('estCd',code);
    const responseLimit=code?128*1024:updated?Math.min(32,Math.ceil(updateSize/100))*1024*1024:maxClearBytes;
    const selectedFields=code||updated||ordered?new Set([...fields,contract.updatedAtField??'updateDate','zipCode']):fields;
    const url=new URL(registrationPath,freshonOrigin);
    const headers={Cookie:cookie,Accept:'application/json, text/plain, */*','X-Requested-With':'XMLHttpRequest',
      Origin:freshonOrigin,Referer:freshonOrigin+'/bo/main'};
    if (contract.method==='GET') url.search=params;
    else headers['Content-Type']='application/x-www-form-urlencoded; charset=UTF-8';
    for (let attempt=0;attempt<3;attempt++) {
      headers.Cookie=cookie;
      const response=await fetchImpl(url,{method:contract.method,headers,redirect:'manual',
        ...(contract.method==='POST'?{body:params.toString()}:{}),signal:AbortSignal.any([budget,AbortSignal.timeout(60_000)])});
      const loginPage=response.status===401 || response.status>=300&&response.status<400 ||
        response.headers.get('content-type')?.includes('text/html');
      if (loginPage && !loginAttempted) {
        await response.body?.cancel().catch(()=>{});
        await ensureSession(true);
        continue;
      }
      if (!response.ok || loginPage) {
        await response.body?.cancel().catch(()=>{});
        if ([429,500,502,503,504].includes(response.status) && attempt<2) {
          await new Promise(resolve=>setTimeout(resolve,1000*(attempt+1)));
          continue;
        }
        throw failure(loginPage?'NATIONAL_REGISTRY_AUTH_REQUIRED':response.status===403?'NATIONAL_REGISTRY_FORBIDDEN':'NATIONAL_REGISTRY_SOURCE_HTTP');
      }
      if (!response.body || Number(response.headers.get('content-length'))>responseLimit) {
        await response.body?.cancel().catch(()=>{});
        throw failure('NATIONAL_REGISTRY_SOURCE_SIZE');
      }
      const rows=[], decoder=new TextDecoder('utf-8',{ignoreBOM:true});
      const slab=new Uint8Array(64*1024);
      let bytes=0,filled=0,firstRowTotal;
      const envelope=nationalRegistryEnvelope(contract.rowsKey,contract.totalField,(row,index)=>{
        if((code||updated||ordered||contract.mode==='PAGED')&&index>=pageSize)throw registryIncomplete(center,status,page+1,'PAGE_LIMIT',{
          expectedTotal,collectedRows,pageRows:index+1});
        if(index===0 && contract.totalLocation==='FIRST_ROW')firstRowTotal=readField(row,contract.totalField);
        const projected=Object.create(null);
        for(const key of selectedFields)if(row&&Object.hasOwn(row,key))projected[key]=row[key];
        rows.push(projected);
      });
      let bodyTotal;
      try {
        for await (const chunk of response.body) {
          bytes+=chunk.length;
          if (bytes>responseLimit) throw failure('NATIONAL_REGISTRY_SOURCE_SIZE');
          for(let offset=0;offset<chunk.length;){
            const take=Math.min(slab.length-filled,chunk.length-offset);
            slab.set(chunk.subarray(offset,offset+take),filled);
            filled+=take;offset+=take;
            if(filled===slab.length){
              envelope.write(decoder.decode(slab,{stream:true}));
              filled=0;
            }
          }
        }
        if(filled)envelope.write(decoder.decode(slab.subarray(0,filled),{stream:true}));
        envelope.write(decoder.decode());
        bodyTotal=envelope.finish();
      } catch(error) {
        if(error instanceof SyntaxError)throw failure('NATIONAL_REGISTRY_SOURCE_CONTRACT');
        throw error;
      }
      const declared=contract.totalLocation==='BODY'?bodyTotal:firstRowTotal;
      const total=typeof declared==='number'||typeof declared==='string'&&/^\d+$/.test(declared)?Number(declared):
        (code||updated)&&contract.totalLocation==='FIRST_ROW'&&!rows.length&&declared==null?0:null;
      if (!Number.isSafeInteger(total) || total<0 || total>(membership||updated||ordered?scanLimit:limit))
        throw failure('NATIONAL_REGISTRY_SOURCE_CONTRACT');
      return {rows,total,bytes};
    }
    throw failure('NATIONAL_REGISTRY_SOURCE_HTTP');
  }
  async function readCenter(center) {
    if (!Object.hasOwn(centerCodes,center)) throw failure('NATIONAL_REGISTRY_SOURCE_SCOPE');
    const sourceCenter=contract.centerField==='logCdName'?centerNames[center]:centerCodes[center];
    const rows=[];
    let total=0;
    for (const status of (membership?['Y']:['Y','N'])) {
      let expected=null, collected=0, pages=0;
      const pageHashes=new Set(), captured=membership&&!verifiedChanges?new Set():null;
      for (let page=0;page<Math.ceil((membership?scanLimit:limit)/1000);page++) {
        const response=await readPage(center,status,page,expected,collected);
        pages=page+1;
        expected??=response.total;
        const counts={expectedTotal:expected,reportedTotal:response.total,collectedRows:collected,
          pageRows:response.rows.length};
        if(response.total!==expected)throw registryIncomplete(center,status,pages,'TOTAL_CHANGED',counts);
        if(collected+response.rows.length>expected)throw registryIncomplete(center,status,pages,'COUNT_EXCEEDED',counts);
        if(!response.rows.length&&collected<expected)throw registryIncomplete(center,status,pages,'EMPTY_PAGE',counts);
        if (membership) {
          const size=Math.min(1000,expected-collected);
          const pageHash=sha(JSON.stringify(response.rows.map(row=>readField(row,'estCd'))));
          if(contract.mode==='PAGED'&&response.rows.length!==size)
            throw registryIncomplete(center,status,pages,'PAGE_SIZE',counts);
          if(pageHashes.has(pageHash))throw registryIncomplete(center,status,pages,'REPEATED_PAGE',counts);
          pageHashes.add(pageHash);
        }
        for (const row of response.rows) {
          if (String(readField(row,contract.centerField))!==sourceCenter || readField(row,contract.activeField)!==status)
            throw failure('NATIONAL_REGISTRY_SOURCE_SCOPE');
          const address=readField(row,contract.addressField);
          const code=readField(row,'estCd');
          if (membership) {
            const approved=membership.get(code);
            if(verifiedChanges){
              if(!customerCode(code))continue;
              // ciList ignores a submitted baecha filter. Check the official
              // classification returned for each active registration instead.
              const night=readField(row,'baecha')===FRESHON_NIGHT_DISPATCH&&
                readField(row,'baechaName')===FRESHON_NIGHT_DISPATCH_LABEL;
              const eligible=night&&!excludedCustomers.has(code)&&!skipRefresh.has(code)&&
                (approved||orderCustomersByCenter.get(center)?.has(code));
              const prior=seen.get(code);
              if(prior===true||(approved||eligible)&&prior!==undefined)
                throw failure('NATIONAL_REGISTRY_DUPLICATE_CUSTOMER');
              if(approved||eligible)seen.set(code,true);
              // An unapproved code can affect a later duplicate check only if
              // it can qualify via confirmed orders in one of these centers.
              else if(prior===undefined&&!excludedCustomers.has(code)&&!skipRefresh.has(code)&&
                  orderEvidence.some(customers=>customers?.has(code)))seen.set(code,false);
              if(!eligible)continue;
            }else{
              if (approved?.center!==center) continue;
              if (captured.has(code)) throw failure('NATIONAL_REGISTRY_DUPLICATE_CUSTOMER');
              captured.add(code);
              if (typeof address!=='string' || customerRegistryAddressHash(address)!==approved.addressHash) continue;
            }
          }
          if (status==='Y' && typeof address!=='string' && (!verifiedChanges||address!=null))
            throw failure('NATIONAL_REGISTRY_SOURCE_CONTRACT');
          rows.push(rowOf({customerCode:code,customerName:readField(row,'estName')??'',
            basicAddress:address??'',centerGroup:center,lifecycle:status==='Y'?'ACTIVE':'DELETED',
            sourceUpdatedAt:contract.updatedAtField?readField(row,contract.updatedAtField)??'':''},false,verifiedChanges));
        }
        collected+=response.rows.length;
        if (collected===expected) break;
        if(contract.mode==='FULL')throw registryIncomplete(center,status,pages,'FULL_SHORT',counts);
      }
      if(collected!==expected)throw registryIncomplete(center,status,pages,'SCAN_LIMIT',{
        expectedTotal:expected,collectedRows:collected});
      onScan?.({center,status,pages,expectedTotal:expected,collectedRows:collected});
      total+=collected;
    }
    return {center,rows,total:membership?rows.length:total,complete:true,
      ...(verifiedChanges?{activeCustomers:rows.map(row=>row.customerCode)}:{})};
  }

  const displayProblem=()=>Object.assign(failure('NATIONAL_REGISTRY_ROW_INVALID'),{displayReview:true});
  function displayText(value,address=false) {
    if(!scopeFirst)return value;
    if(typeof value!=='string'||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufffd]/u.test(value))
      throw displayProblem();
    // Only a clearly marked trailing note on a name can be discarded. Never
    // infer the building address by truncating text or copying a stale row.
    const label=/(?:비번|비밀번호|출입코드|공동현관|도어락|패스워드|보안키|번호키|암호|인증번호|출입번호|password|passcode|api[_ -]?key|access[_ -]?token|bearer)(?=[^가-힣A-Za-z]|$)/iu;
    const text=value.trim();
    const hit=label.exec(text);
    let display=text;
    if(hit){
      if(address||!hit.index||label.test(text.slice(hit.index+hit[0].length))||!/[\s(\[\/_-]$/u.test(text.slice(0,hit.index)))throw displayProblem();
      display=text.slice(0,hit.index).replace(/[\s(\[\/_-]+$/u,'');
      if(!/[가-힣A-Za-z]/.test(display)||/(?:출입|현관|비밀|패스|연락처|전화|잠금|카드키|문앞|\d{6,})/u.test(display))
        throw displayProblem();
    }
    if(!validText(display,address?500:200)||label.test(display.normalize('NFKC'))||
       (display&&!/[\p{L}\p{N}]/u.test(display)))throw displayProblem();
    return display;
  }
  function projected(raw,defer){
    try{return selectedRecord(raw);}
    catch(error){
      if(!defer||!error.displayReview)throw error;
      // Never checkpoint rejected text. An exact source read is mandatory.
      return {...selectedRecord(raw,true),reviewDisplay:true,
        lifecycle:readField(raw,contract.activeField)==='Y'?'ACTIVE':'DELETED'};
    }
  }
  function selectedRecord(row,scopeOnly=false) {
    const status=readField(row,contract.activeField);
    const centers=contract.centerField==='logCdName'?centerNames:centerCodes;
    const centerGroup=SYNC_CENTERS.find(center=>centers[center]===readField(row,contract.centerField));
    if(!['Y','N'].includes(status))throw failure('NATIONAL_REGISTRY_SOURCE_CONTRACT');
    const updated=readField(row,contract.updatedAtField??'updateDate')??'';
    const sourceUpdatedAt=/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(updated)
      ? updated.replace(' ','T')+'+09:00' : updated;
    if(scopeOnly){
      if(!customerCode(row.estCd))throw failure('NATIONAL_REGISTRY_ROW_INVALID');
      return {customerCode:row.estCd,centerGroup,sourceUpdatedAt};
    }
    const zip=String(row.zipCode??'').trim().replace(/(?<=^\d{3})-(?=\d{2}$)/,'');
    if(!customerCode(row.estCd)||!centerGroup||sourceUpdatedAt!==''&&!time(sourceUpdatedAt))
      throw failure('NATIONAL_REGISTRY_ROW_INVALID');
    const customerName=displayText(row.estName??''),basicAddress=displayText(readField(row,contract.addressField)??'',true);
    if(scopeFirst&&status==='Y'&&(!customerName||!basicAddress))throw displayProblem();
    return {...rowOf({customerCode:row.estCd,customerName,basicAddress,
      centerGroup,lifecycle:status==='Y'?'ACTIVE':'DELETED',sourceUpdatedAt}),postalCode:/^\d{5}$/.test(zip)?zip:null};
  }

  async function readCustomer(code) {
    if(!customerCode(code))throw failure('NATIONAL_REGISTRY_SOURCE_SCOPE');
    const {rows,total}=await readPage(null,null,0,null,0,{code});
    if(total===0&&!rows.length)return null;
    if(total!==1||rows.length!==1||rows[0].estCd!==code)throw failure('NATIONAL_REGISTRY_TARGET_NOT_EXACT');
    return selectedRecord(rows[0]);
  }

  async function readCustomerLogistics(code) {
    if(!customerCode(code))throw failure('NATIONAL_REGISTRY_SOURCE_SCOPE');
    await ensureSession();
    const request=()=>fetchImpl(new URL('/bo/sm/standard/getDetailInfoForSOSTCU001Page',freshonOrigin),{
      method:'POST',body:new URLSearchParams({reqEstCd:code}).toString(),redirect:'manual',
      headers:{Cookie:cookie,Accept:'application/json','X-Requested-With':'XMLHttpRequest',
        'Content-Type':'application/x-www-form-urlencoded; charset=UTF-8',
        Origin:freshonOrigin,Referer:freshonOrigin+'/bo/main'},
      signal:AbortSignal.any([budget,AbortSignal.timeout(15_000)])
    });
    const needsSession=response=>response.status===401||response.status>=300&&response.status<400||
      response.headers.get('content-type')?.includes('text/html');
    const initialCookie=cookie;
    let response=await request();
    if(needsSession(response)&&(cookie!==initialCookie||loginFlight||!loginAttempted)) {
      await response.body?.cancel();
      if(cookie===initialCookie)await ensureSession(true);
      response=await request();
    }
    if(!response.ok||needsSession(response)) {
      await response.body?.cancel();
      throw failure('NATIONAL_REGISTRY_SOURCE_HTTP');
    }
    const chunks=[];
    let bytes=0;
    for await(const chunk of response.body) {
      bytes+=chunk.length;
      if(bytes>128*1024)throw failure('NATIONAL_REGISTRY_SOURCE_SIZE');
      chunks.push(chunk);
    }
    const detail=JSON.parse(Buffer.concat(chunks).toString('utf8'))?.data;
    if(detail?.estCd!==code)return null;
    const centerGroup=SYNC_CENTERS.find(center=>centerCodes[center]===detail.logCd);
    if(!centerGroup||typeof detail.address!=='string')return null;
    return {customerCode:code,centerGroup,basicAddress:detail.address.trim(),postalCode:detail.zipCode,sourceUpdatedAt:offsetDateTime(detail.updateDate),
      detailAddress:typeof detail.address2==='string'?detail.address2.trim():''};
  }

  async function readScopedCustomer(code) {
    const row=await readCustomer(code);
    if(!row)return row;
    const timestampVerified=offsetTimestamp(row.sourceUpdatedAt);
    if(timestampVerified&&(row.lifecycle!=='ACTIVE'||row.postalCode))return row;
    const detail=await readCustomerLogistics(code);
    const sameUpdate=offsetTimestamp(detail?.sourceUpdatedAt)&&(timestampVerified
      ? Date.parse(detail?.sourceUpdatedAt)===Date.parse(row.sourceUpdatedAt)
      : koreanDay(detail.sourceUpdatedAt)===row.sourceUpdatedAt);
    if(!detail||!offsetTimestamp(detail.sourceUpdatedAt)||!sameUpdate||
        detail.centerGroup!==row.centerGroup||customerRegistryAddressHash(detail.basicAddress)!==row.addressHash)
      throw failure('NATIONAL_REGISTRY_INCREMENTAL_DETAIL_MISMATCH');
    const zip=String(detail.postalCode??'').replace(/^([0-9]{3})-([0-9]{2})$/,'$1$2');
    return {...row,sourceUpdatedAt:detail.sourceUpdatedAt,postalCode:/^\d{5}$/.test(zip)?zip:row.postalCode};
  }

  async function verifyOverflowScope(center,status,lowerDay,cutoff,operatingCodes,defer) {
    // Sort by the unique source key. Verify two scans before trusting offset pages
    // that could have shifted while FreshOn was updating this center.
    const scan=async retain=>{
      let total, last=null, scanned=0, pages=0, bytesRead=0;
      const hash=createHash('sha256'), changes=[];
      do {
        const response=await readPage(center,status,pages,total,scanned,{ordered:true});
        total??=response.total;
        bytesRead+=response.bytes;
        if(response.total!==total||response.rows.length!==Math.min(1000,total-scanned))
          throw failure('NATIONAL_REGISTRY_INCREMENTAL_PAGE_CHANGED');
        for(const raw of response.rows){
          const code=readField(raw,'estCd');
          const expectedCenter=contract.centerField==='logCdName'?centerNames[center]:centerCodes[center];
          if(typeof code!=='string'||!code||last!==null&&code<=last||
              readField(raw,contract.centerField)!==expectedCenter||readField(raw,contract.activeField)!==status)
            throw failure('NATIONAL_REGISTRY_INCREMENTAL_ORDER_UNVERIFIED');
          last=code;
          hash.update(JSON.stringify(raw)+'\n');
          if(!retain||!operatingCodes.has(code))continue;
          const row=selectedRecord(raw,scopeFirst);
          const calendarOnly=/^\d{4}-\d{2}-\d{2}$/.test(row.sourceUpdatedAt);
          if(!calendarOnly&&!offsetTimestamp(row.sourceUpdatedAt))
            throw failure('NATIONAL_REGISTRY_INCREMENTAL_TIMESTAMP_UNVERIFIED');
          if(calendarOnly?row.sourceUpdatedAt>=lowerDay:Date.parse(row.sourceUpdatedAt)>=cutoff)changes.push(scopeFirst?projected(raw,defer):row);
        }
        scanned+=response.rows.length;
        pages++;
      } while(scanned<total);
      return {changes,scanned,pages,bytesRead,digest:hash.digest('hex')};
    };
    const first=await scan(true), second=await scan(false);
    if(first.digest!==second.digest||first.scanned!==second.scanned)
      throw failure('NATIONAL_REGISTRY_INCREMENTAL_SOURCE_CHANGED');
    return {changes:first.changes,scanned:first.scanned+second.scanned,pages:first.pages+second.pages,bytesRead:first.bytesRead+second.bytesRead,overflow:true};
  }

  // ciList returns calendar days and can reshuffle ties between offset pages.
  // Locate the day boundary independently. Never publish unverified offset pages.
  async function readOverflowWindow(center,status,lowerDay,cutoff,operatingCodes,total,firstSize,defer) {
    let pages=0,scanned=0,bytesRead=0;
    const expectedCenter=contract.centerField==='logCdName'?centerNames[center]:centerCodes[center];
    const reject=(reason,code='NATIONAL_REGISTRY_INCREMENTAL_PAGE_CHANGED')=>
      Object.assign(failure(code),{registryDiagnostic:{center,status,reason,pages,expectedTotal:total,collectedRows:scanned}});
    async function page(index,size,count=size){
      const res=await readPage(center,status,index,total,scanned,{updated:true,updateSize:size});
      pages++; scanned+=res.rows.length; bytesRead+=res.bytes;
      if(res.total!==total)throw reject('TOTAL_CHANGED');
      if(res.rows.length!==count)throw reject('PAGE_SIZE');
      return res.rows;
    }
    function inspect(raw) {
      const value=readField(raw,contract.updatedAtField??'updateDate');
      const day=/^\d{4}-\d{2}-\d{2}$/.test(value);
      const stamp=Date.parse(day?value+'T00:00:00+09:00':offsetDateTime(value));
      if(!Number.isFinite(stamp)||readField(raw,contract.centerField)!==expectedCenter||
          readField(raw,contract.activeField)!==status||typeof raw.estCd!=='string'||!raw.estCd)
        throw reject('WINDOW_SCOPE_INVALID','NATIONAL_REGISTRY_INCREMENTAL_ORDER_UNVERIFIED');
      return {stamp,older:day?value<lowerDay:stamp<cutoff};
    }
    // Locate the first older record, even for a mass edit.
    let lo=firstSize,hi=firstSize,hasOlder=false;
    while(hi<total){
      hi=Math.min(total,hi*2);
      const [sample]=await page(hi-1,1);
      if(inspect(sample).older){hasOlder=true;break;}
      lo=hi;
    }
    while(hi-lo>1){
      const mid=Math.floor((lo+hi)/2);
      const [sample]=await page(mid-1,1);
      if(inspect(sample).older)hi=mid;
      else lo=mid;
    }
    async function verify(keep){
      // Small windows fit one streamed prefix. Large ones use bounded pages,
      // never the entire archive. Require the exact cardinality, unique IDs,
      // chronological order and the same canonical contents on both passes.
      const size=hi<=6_000?hi:1600;
      const keys=new Map(),changes=[];
      let previous=Infinity;
      for(let offset=0;offset<hi;offset+=size){
        const rows=await page(offset/size,size,Math.min(size,total-offset));
        for(let j=0;j<rows.length&&j+offset<hi;j++){
          const raw=rows[j],{stamp,older}=inspect(raw);
          if(older!==(hasOlder&&offset+j===hi-1)||stamp>previous||keys.has(raw.estCd))
            throw reject('WINDOW_BOUNDARY_CHANGED','NATIONAL_REGISTRY_INCREMENTAL_SOURCE_CHANGED');
          previous=stamp;
          if(older)continue;
          keys.set(raw.estCd,sha(JSON.stringify([stamp,raw.estName,raw[contract.addressField],raw.zipCode])));
          if(keep&&operatingCodes.has(raw.estCd))changes.push(projected(raw,defer));
        }
      }
      if(keys.size!==lo)throw reject('PAGE_SIZE');
      const digest=createHash('sha256');
      for(const code of [...keys.keys()].sort())digest.update(JSON.stringify([code,keys.get(code)]));
      return {changes,digest:digest.digest('hex')};
    }
    const first=await verify(true),second=await verify(false);
    if(first.digest!==second.digest)throw reject('WINDOW_CONTENT_CHANGED','NATIONAL_REGISTRY_INCREMENTAL_SOURCE_CHANGED');
    return {changes:first.changes,scanned,pages,bytesRead,boundaryTie:false,overflow:true};
  }

  async function readUpdatedSince(center,status,since,{maxPages=4,operatingCodes,defer=false}={}) {
    if(!Object.hasOwn(centerCodes,center)||!['Y','N'].includes(status)||!time(since)||
        !/(?:Z|[+-]\d{2}:\d{2})$/.test(since)||!Number.isSafeInteger(maxPages)||maxPages<1||maxPages>4)
      throw failure('NATIONAL_REGISTRY_SOURCE_SCOPE');
    const lowerDay=new Date(Date.parse(since)+9*3_600_000).toISOString().slice(0,10);
    const cutoff=Date.parse(since), sizes=maxPages===1?[100]:operatingCodes?[100,400,800,1600]:[100,maxPages*100];
    let scanned=0,bytesRead=0,requests=0,expected;
    try {
      for(const [request,updateSize] of sizes.entries()){
        // FreshOn sorts equal modification times without a reliable tiebreaker.
        // Expand page zero rather than stitching independently sorted offsets together.
        requests++;
        const {rows,total,bytes}=await readPage(center,status,0,null,0,{updated:true,updateSize});
        bytesRead+=bytes;
        expected??=total;
        if(rows.length!==Math.min(updateSize,total)||!allowFullScopeScan&&total!==expected)
          throw failure('NATIONAL_REGISTRY_INCREMENTAL_PAGE_CHANGED');
        const changes=[], seen=new Set();
        let previous=Infinity,passedCutoff=false,dateOnly=false;
        for(const [index,raw] of rows.entries()){
          // Keep page-wide identity, ordering and scope checks. Never project a
          // non-operating customer's display fields into an operating delta.
          // Expanded windows also contain unchanged records. Validate the full
          // ordering proof first, and only project fields of eligible changes.
          const scoped=scopeFirst&&operatingCodes instanceof Set;
          const metadataOnly=scoped&&!operatingCodes.has(raw.estCd);
          const row=selectedRecord(raw,scoped);
          const calendarOnly=/^\d{4}-\d{2}-\d{2}$/.test(row.sourceUpdatedAt);
          const timestamp=Date.parse(calendarOnly?row.sourceUpdatedAt+'T00:00:00+09:00':row.sourceUpdatedAt);
          const reason=row.centerGroup!==center?'CENTER_MISMATCH':
            readField(raw,contract.activeField)!==status?'STATUS_MISMATCH':
            !Number.isFinite(timestamp)?'INVALID_UPDATED_AT':
            timestamp>previous?'UNSORTED_UPDATED_AT':seen.has(row.customerCode)?'DUPLICATE_CUSTOMER':null;
          if(reason)throw Object.assign(failure('NATIONAL_REGISTRY_INCREMENTAL_ORDER_UNVERIFIED'),{
            registryDiagnostic:{center,status,page:1,position:index+1,reason}
          });
          seen.add(row.customerCode);
          previous=timestamp;
          if(calendarOnly?row.sourceUpdatedAt<lowerDay:timestamp<cutoff)passedCutoff=true;
          else {
            if(metadataOnly)continue;
            dateOnly||=calendarOnly;
            changes.push(scoped?projected(raw,defer):row);
          }
        }
        scanned+=rows.length;
        if(passedCutoff||rows.length===total)return {changes,scanned,bytesRead,pages:request+1,boundaryTie:false,...(dateOnly?{dateOnly:true}:{})};
      }
    } catch(error){
      if(!operatingCodes||!allowFullScopeScan||!['NATIONAL_REGISTRY_INCREMENTAL_PAGE_CHANGED','NATIONAL_REGISTRY_INCREMENTAL_ORDER_UNVERIFIED',
        'NATIONAL_REGISTRY_CENTER_INCOMPLETE','NATIONAL_REGISTRY_SOURCE_SIZE'].includes(error.code))throw error;
    }
    if(!operatingCodes||!allowFullScopeScan&&maxPages===1)throw failure('NATIONAL_REGISTRY_INCREMENTAL_WINDOW_INCOMPLETE');
    const expanded=allowFullScopeScan?await verifyOverflowScope(center,status,lowerDay,cutoff,operatingCodes,defer):
      await readOverflowWindow(center,status,lowerDay,cutoff,operatingCodes,expected,sizes.at(-1),defer);
    return {...expanded,bytesRead:expanded.bytesRead+bytesRead,scanned:expanded.scanned+scanned,pages:expanded.pages+requests};
  }

  return Object.assign(readCenter,{readCustomer,readCustomerLogistics,readScopedCustomer,readUpdatedSince,
    readIncrementalWindow:options=>stageNationalRegistrationIncrementalWindow({...options,readUpdatedSince,readCustomerLogistics})});
}

const incrementalScopes=SYNC_CENTERS.flatMap(center=>['Y','N'].map(status=>({center,status,key:center+':'+status})));
const offsetTimestamp=value=>time(value)&&/(?:Z|[+-]\d{2}:\d{2})$/.test(value);
const offsetDateTime=value=>typeof value!=='string'?'':offsetTimestamp(value)?value:
  /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(value)?value.replace(' ','T')+'+09:00':'';
const koreanDay=value=>new Date(Date.parse(value)+9*3_600_000).toISOString().slice(0,10);

async function stageNationalRegistrationIncrementalWindow({readUpdatedSince, readCustomerLogistics, lowerBound, upperBound, baseRegistryVersion,
  dispatchVersion, operatingCodes, checkpoint, saveCheckpoint}) {
  if(!offsetTimestamp(lowerBound)||!offsetTimestamp(upperBound)||Date.parse(lowerBound)>=Date.parse(upperBound)||
      !hash(baseRegistryVersion)||!hash(dispatchVersion)||!(operatingCodes instanceof Set)||operatingCodes.size>limit||
      typeof saveCheckpoint!=='function')throw failure('NATIONAL_REGISTRY_INCREMENTAL_SCOPE');
  const lower=Date.parse(lowerBound),upper=Date.parse(upperBound);
  const binding=sha(JSON.stringify([lowerBound,upperBound,baseRegistryVersion,dispatchVersion,[...operatingCodes].sort()]));
  let completed=checkpoint?.completed??{};
  if(checkpoint&&(checkpoint.binding!==binding||!completed||typeof completed!=='object'||Array.isArray(completed)||
      Object.keys(completed).some(key=>!incrementalScopes.some(scope=>scope.key===key))))
    throw failure('NATIONAL_REGISTRY_INCREMENTAL_CHECKPOINT');
  const pending=checkpoint?.pending;
  if(pending&&(!hash(pending.digest)||!Array.isArray(pending.checked)||pending.checked.length>operatingCodes.size||
      pending.key!==incrementalScopes.find(s=>!Object.hasOwn(completed,s.key))?.key))
    throw failure('NATIONAL_REGISTRY_INCREMENTAL_CHECKPOINT');
  const reviews=new Map(),accepted=new Map(),conflicts=new Set(),details=new Map();
  let detailReads=0;
  for(const {center,status,key} of incrementalScopes){
    const saved=Object.hasOwn(completed,key);
    const scope=saved?completed[key]:await readUpdatedSince(center,status,lowerBound,{operatingCodes,defer:true});
    if(scope?.boundaryTie===true)throw failure('NATIONAL_REGISTRY_INCREMENTAL_TIED_BOUNDARY');
    if(!Array.isArray(scope?.changes)||scope.changes.length>limit||
        !Number.isSafeInteger(scope.scanned)||scope.scanned<scope.changes.length||scope.scanned>2*scanLimit+3000||
        !Number.isSafeInteger(scope.pages)||scope.pages<1||scope.pages>2*Math.ceil(scanLimit/1000)+24)
      throw failure('NATIONAL_REGISTRY_INCREMENTAL_CHECKPOINT');
    // A date-only ciList item is never promoted to an exact change by inference.
    // Bind partial detail progress to the entire operating projection, not a page offset.
    if(!saved&&scope.changes.length>100&&readCustomerLogistics){
      const dated=scope.changes.filter(v=>!v.reviewDisplay&&operatingCodes.has(v.customerCode)&&
        /^\d{4}-\d{2}-\d{2}$/.test(v.sourceUpdatedAt)).sort(byCustomerCode);
      const digest=sha(JSON.stringify([binding,key,dated]));
      if(pending?.key===key&&pending.digest!==digest)
        throw failure('NATIONAL_REGISTRY_INCREMENTAL_SOURCE_CHANGED');
      const checked=pending?.key===key?[...pending.checked]:[];
      if(checked.length>dated.length)throw failure('NATIONAL_REGISTRY_INCREMENTAL_CHECKPOINT');
      for(const [i,r] of checked.entries()){
        if(r?.deferred===true&&r.customerCode===dated[i].customerCode&&offsetTimestamp(r.sourceUpdatedAt)&&
            Date.parse(r.sourceUpdatedAt)>upper){
          details.set(r.customerCode,r);
          continue;
        }
        if(!r||r.deferred||r.customerCode!==dated[i].customerCode||!offsetTimestamp(r.sourceUpdatedAt)||
            r.centerGroup!==center||customerRegistryAddressHash(r.basicAddress)!==dated[i].addressHash||
            koreanDay(r.sourceUpdatedAt)!==dated[i].sourceUpdatedAt)
          throw failure('NATIONAL_REGISTRY_INCREMENTAL_CHECKPOINT');
        details.set(r.customerCode,r);
      }
      for(let i=checked.length;i<dated.length;i+=2){
        const batch=dated.slice(i,i+2);
        if(details.size+batch.length>limit)throw failure('NATIONAL_REGISTRY_INCREMENTAL_DETAIL_LIMIT');
        const replies=await Promise.all(batch.map(v=>readCustomerLogistics(v.customerCode)));
        detailReads+=batch.length;
        for(const [j,d] of replies.entries()){
          const v=batch[j];
          if(!d||d.customerCode!==v.customerCode||!offsetTimestamp(d.sourceUpdatedAt))
            throw failure('NATIONAL_REGISTRY_INCREMENTAL_DETAIL_MISMATCH');
          if(Date.parse(d.sourceUpdatedAt)>upper){
            // Rows that moved after the fence are only for the next window.
            const deferred={customerCode:v.customerCode,sourceUpdatedAt:d.sourceUpdatedAt,deferred:true};
            checked.push(deferred);
            details.set(v.customerCode,deferred);
            continue;
          }
          if(d.centerGroup!==center||koreanDay(d.sourceUpdatedAt)!==v.sourceUpdatedAt||
              customerRegistryAddressHash(d.basicAddress)!==v.addressHash)
            throw failure('NATIONAL_REGISTRY_INCREMENTAL_DETAIL_MISMATCH');
          const item={customerCode:v.customerCode,centerGroup:center,sourceUpdatedAt:d.sourceUpdatedAt,
            basicAddress:v.basicAddress,postalCode:d.postalCode};
          details.set(v.customerCode,item);
          checked.push(item);
        }
        if(checked.length%200===0&&checked.length<dated.length){
          const next={binding,completed,pending:{key,digest,checked:[...checked]}};
          if(await saveCheckpoint(next,Object.keys(completed).length)!==true)
            throw failure('NATIONAL_REGISTRY_INCREMENTAL_CHECKPOINT_CONFLICT');
        }
      }
    }
    const changes=[];
    for(const value of scope.changes){
      if(value?.reviewDisplay===true){
        const {customerCode:code,centerGroup,lifecycle,sourceUpdatedAt}=value;
        if(!customerCode(code)||!operatingCodes.has(code)||centerGroup!==center||
          lifecycle!==(status==='Y'?'ACTIVE':'DELETED')||
          !offsetTimestamp(sourceUpdatedAt)&&!/^\d{4}-\d{2}-\d{2}$/.test(sourceUpdatedAt))
          throw failure('NATIONAL_REGISTRY_INCREMENTAL_CHECKPOINT');
        if(offsetTimestamp(sourceUpdatedAt)&&Date.parse(sourceUpdatedAt)>upper)continue;
        reviews.set(code,value);
        changes.push(value);
        continue;
      }
      const row=rowOf(value,false,true);
      if(row.centerGroup!==center||row.lifecycle!==(status==='Y'?'ACTIVE':'DELETED'))
        throw failure('NATIONAL_REGISTRY_INCREMENTAL_CHECKPOINT');
      if(!operatingCodes.has(row.customerCode))continue;
      let postalCode=value.postalCode;
      const timestampVerified=offsetTimestamp(row.sourceUpdatedAt);
      const needsPostal=!saved&&row.lifecycle==='ACTIVE'&&!/^\d{5}$/.test(postalCode??'')&&readCustomerLogistics;
      if(!timestampVerified||needsPostal){
        if(saved||!readCustomerLogistics||!timestampVerified&&!/^\d{4}-\d{2}-\d{2}$/.test(row.sourceUpdatedAt))
          throw failure('NATIONAL_REGISTRY_INCREMENTAL_TIMESTAMP_UNVERIFIED');
        if(!details.has(row.customerCode)){
          if(detailReads>=limit)throw failure('NATIONAL_REGISTRY_INCREMENTAL_DETAIL_LIMIT');
          details.set(row.customerCode,await readCustomerLogistics(row.customerCode));
          detailReads++;
        }
        const detail=details.get(row.customerCode);
        if(detail&&offsetTimestamp(detail.sourceUpdatedAt)&&Date.parse(detail.sourceUpdatedAt)>upper)continue;
        const sameUpdate=offsetTimestamp(detail?.sourceUpdatedAt)&&(timestampVerified
          ? Date.parse(detail?.sourceUpdatedAt)===Date.parse(row.sourceUpdatedAt)
          : koreanDay(detail.sourceUpdatedAt)===row.sourceUpdatedAt);
        if(!detail||!offsetTimestamp(detail.sourceUpdatedAt)||!sameUpdate||
            detail.centerGroup!==center||customerRegistryAddressHash(detail.basicAddress)!==row.addressHash)
          throw failure('NATIONAL_REGISTRY_INCREMENTAL_DETAIL_MISMATCH');
        row.sourceUpdatedAt=detail.sourceUpdatedAt;
        postalCode=String(detail.postalCode??'').replace(/^([0-9]{3})-([0-9]{2})$/,'$1$2');
        if(needsPostal&&!/^\d{5}$/.test(postalCode))
          throw failure('NATIONAL_REGISTRY_INCREMENTAL_POSTAL_UNVERIFIED');
      }
      const timestamp=Date.parse(row.sourceUpdatedAt);
      if(timestamp>upper){
        if(saved)throw failure('NATIONAL_REGISTRY_INCREMENTAL_CHECKPOINT');
        continue;
      }
      if(timestamp>=lower)changes.push({...row,postalCode:/^\d{5}$/.test(postalCode??'')?postalCode:null});
    }
    if(!saved){
      const next={...completed,[key]:{changes,scanned:scope.scanned,pages:scope.pages}};
      // Compare-and-set the completed scope only. Never resume an unstable page offset.
      if(await saveCheckpoint({binding,completed:next},Object.keys(completed).length)!==true)
        throw failure('NATIONAL_REGISTRY_INCREMENTAL_CHECKPOINT_CONFLICT');
      completed=next;
    }
    for(const row of changes){
      if(row.reviewDisplay)continue;
      const previous=accepted.get(row.customerCode);
      const difference=Date.parse(row.sourceUpdatedAt)-Date.parse(previous?.sourceUpdatedAt??0);
      if(!previous||difference>0){
        accepted.set(row.customerCode,row);
        conflicts.delete(row.customerCode);
      }else if(difference===0&&JSON.stringify(row)!==JSON.stringify(previous))conflicts.add(row.customerCode);
    }
  }
  for(const code of reviews.keys())conflicts.add(code);
  return {state:'WAITING_RECONCILIATION',upperBound,detailReads,displayReviews:[...reviews.values()],checkpoint:{binding,completed},
    candidates:[...accepted.values()].filter(row=>!conflicts.has(row.customerCode)).sort(byCustomerCode),
    conflictedCodes:[...conflicts].sort(),scanned:Object.values(completed).reduce((n,scope)=>n+scope.scanned,0)};
}

export function reconcileStageNationalRegistryWindow({previousRows, fullRows, projectedRows, window, operatingCodes}) {
  if(window?.state!=='WAITING_RECONCILIATION'||!Array.isArray(window.candidates)||
      !Array.isArray(window.conflictedCodes)||Object.keys(window.checkpoint?.completed??{}).length!==incrementalScopes.length||
      !(operatingCodes instanceof Set))throw failure('NATIONAL_REGISTRY_INCREMENTAL_SCOPE');

  const byCode=rows=>new Map(rows.map(row=>[row.customerCode,row]));
  const previous=byCode(normalizeRows(previousRows,true));
  const full=byCode(normalizeRows(fullRows,true));
  const changes=byCode(window.candidates);
  const projected=projectedRows&&byCode(normalizeRows(projectedRows,true));
  const conflicts=new Set(window.conflictedCodes);
  const fields=['customerName','addressHash','centerGroup','lifecycle'];
  const discrepancies=[];
  let compared=0;
  for(const code of operatingCodes){
    const before=previous.get(code);
    const reference=full.get(code);
    const change=changes.get(code);
    const observed=projected?projected.get(code):change??before;
    if(reference||observed)compared++;
    const differences=fields.filter(field=>observed?.[field]!==reference?.[field]);
    if(conflicts.has(code)||differences.length){
      discrepancies.push({customerCode:code,reason:conflicts.has(code)?'TIED_SOURCE_CONFLICT':
        !reference?'FULL_REFERENCE_ABSENT':!observed?'INCREMENTAL_RECORD_MISSING':'FIELD_MISMATCH',fields:differences});
    }
  }
  return {state:discrepancies.length?'MISMATCH':'MATCH_ON_COMPARABLE_FIELDS',compared,discrepancies,
    fields,unverifiedFields:['postalCode']};
}

const normalizeAddress=value=>value.normalize('NFKC').trim().replace(/\s+/g,' ');
function localityAnnotation(base,incoming) {
  const annotated=/^([^()]+) \(([가-힣]{1,22}(?:동(?:[1-9]\d?가)?|읍|면|리))\)$/.exec(incoming);
  if(!annotated||annotated[1]!==base||!addressRegionParts(base))return false;
  const lot=/(?:^| )([가-힣]+(?:동(?:[1-9]\d?가)?|읍|면|리)) (?:산 ?)?\d+(?:-\d+)?$/.exec(base);
  const road=/(?:^| )[가-힣0-9·.]+(?:대로|로|길) (?:지하 ?)?\d+(?:-\d+)?$/.test(base);
  return road||!!lot&&lot[1]===annotated[2];
}

// Missing province on an otherwise complete city parcel. Keep the validated
// address & pin only for an exact municipality, village, lot and postal match.
function equivalentParcel(old,row) {
  if(!/^\d{5}$/.test(old.postalCode??'')||old.postalCode!==row.postalCode||
      old.centerGroup!==row.centerGroup||old.lifecycle!=='ACTIVE'||row.lifecycle!=='ACTIVE')return false;
  const base=normalizeAddress(old.basicAddress), full=normalizeAddress(row.basicAddress);
  if(!/^[가-힣]+시 [가-힣]+[읍면] [가-힣]+리 [1-9]\d*(?:-[1-9]\d*)?번지$/.test(base))return false;
  return !!addressRegionParts(full)&&full.slice(full.indexOf(' ')+1)===base.slice(0,-2);
}

function sameOfficialAddress(left,right,leftKey,rightKey) {
  if(!leftKey||leftKey!==rightKey)return false;
  const first=normalizeAddress(left), second=normalizeAddress(right);
  if(localityAnnotation(first,second)||localityAnnotation(second,first))return true;
  if(first.replace(/\s/g,'')!==second.replace(/\s/g,''))return false;
  const region=addressRegionParts(first), otherRegion=addressRegionParts(second);
  return !!region&&!!otherRegion&&JSON.stringify(region)===JSON.stringify(otherRegion)&&
    JSON.stringify(first.match(/\d+(?:-\d+)?/g))===JSON.stringify(second.match(/\d+(?:-\d+)?/g));
}

function officialPointAt(reference,row) {
  const point=reference?.verifiedLocation;
  if(!point||reference.lifecycle!=='ACTIVE'||reference.centerGroup!==row.centerGroup||
      typeof reference.basicAddress!=='string'||point.addressHash!==reference.addressHash||
      customerRegistryAddressHash(reference.basicAddress)!==reference.addressHash)return null;
  if(reference.addressHash===row.addressHash)return point;
  if(!['BUILDING','ADDRESS'].includes(point.kind)||!sameOfficialAddress(reference.basicAddress,row.basicAddress,
    officialAddressKey(reference.basicAddress),officialAddressKey(row.basicAddress)))return null;
  return {...point,addressHash:row.addressHash};
}

export function mergeStageNationalRegistry(previous, incoming, official=[], review={}) {
  const current=new Map(normalizeRows(previous,true).map(row=>[row.customerCode,row]));
  const points=new Map();
  for(const row of official)if(row.verifiedLocation)points.set(row.customerCode,row);
  for (const observed of normalizeRows(incoming,false,true)) {
    const existing=current.get(observed.customerCode);
    if (existing?.sourceUpdatedAt && observed.sourceUpdatedAt &&
        Date.parse(observed.sourceUpdatedAt)<Date.parse(existing.sourceUpdatedAt)) continue;
    const reference=points.get(observed.customerCode);
    const row={...observed};
    let retainPoint=false;
    if(existing){
      if(!observed.customerName.trim())row.customerName=existing.customerName;
      if(!observed.sourceUpdatedAt)row.sourceUpdatedAt=existing.sourceUpdatedAt;
      let addressHeld=false;
      let sameObservedAddress=existing.addressHash===observed.addressHash&&!!observed.basicAddress.trim();
      if(!observed.basicAddress.trim())addressHeld=true;
      else if(existing.basicAddress&&existing.addressHash!==observed.addressHash){
        const oldKey=officialAddressKey(existing.basicAddress), nextKey=officialAddressKey(observed.basicAddress);
        if(equivalentParcel(existing,observed)||sameOfficialAddress(existing.basicAddress,observed.basicAddress,oldKey,nextKey)){
          addressHeld=true;
          sameObservedAddress=true;
        }
        else if(!(oldKey&&nextKey&&oldKey!==nextKey)&&!officialPointAt(reference,observed)){
          addressHeld=true;
          review.addressUnconfirmed=(review.addressUnconfirmed??0)+1;
        }
      }
      if(addressHeld||existing.addressHash===observed.addressHash){
        row.basicAddress=existing.basicAddress;
        row.addressHash=existing.addressHash;
        if(addressHeld&&!sameObservedAddress)delete row.postalCode;
      }
      if(row.addressHash===existing.addressHash&&!row.postalCode&&existing.postalCode)
        row.postalCode=existing.postalCode;
      const centerVerified=existing.centerGroup===row.centerGroup||
        sameObservedAddress&&review.verifiedCenterMoves?.has(row.customerCode);
      retainPoint=existing.addressHash===row.addressHash&&centerVerified;
    }
    if(row.lifecycle==='ACTIVE'){
      if(!row.customerName.trim())continue;
      const point=(retainPoint&&existing.verifiedLocation)||officialPointAt(reference,row);
      if(point)row.verifiedLocation=point;
    }
    const priorPoint=existing?.verifiedLocation, nextPoint=row.verifiedLocation;
    const samePoint=priorPoint===nextPoint||priorPoint&&nextPoint&&
      priorPoint.addressHash===nextPoint.addressHash&&priorPoint.lat===nextPoint.lat&&
      priorPoint.lng===nextPoint.lng&&priorPoint.kind===nextPoint.kind;
    if(existing&&samePoint&&['customerName','basicAddress','centerGroup','lifecycle','postalCode'].every(key=>existing[key]===row[key]))continue;
    current.set(row.customerCode,rowOf(row,true));
  }
  if(current.size>limit)throw failure('NATIONAL_REGISTRY_ROWS_INVALID');
  return [...current.values()].sort(byCustomerCode);
}

export async function planDispatchScopedNationalRegistry({dispatch,previousDispatch,previousRows,window,currentFixed,previousFixed,
  readCustomer,officialRows=[],fixedMetadataHints,targetCheckpoint,saveTargetCheckpoint,targetCheckpointInterval=1,retryUnresolved=false,verifiedTargetThrough}) {
  if(!dispatch?.complete||dispatch.verifiedScopes!==270||!hash(dispatch.version)||!Array.isArray(dispatch.rows)||
      dispatch.rows.length>limit||typeof readCustomer!=='function'||window?.state!=='WAITING_RECONCILIATION'||
      !Array.isArray(window.candidates)||!Array.isArray(window.conflictedCodes))
    throw failure('NATIONAL_REGISTRY_DISPATCH_SCOPE_UNAVAILABLE');
  const scope=new Set(dispatch.rows.map(([code])=>code));
  if(scope.size!==dispatch.rows.length||[...scope].some(code=>!customerCode(code)))
    throw failure('NATIONAL_REGISTRY_DISPATCH_SCOPE_UNAVAILABLE');
  if(!previousDispatch?.complete||previousDispatch.verifiedScopes!==270||!hash(previousDispatch.version)||
      !time(previousDispatch.endDate)||!time(dispatch.endDate)||previousDispatch.endDate>=dispatch.endDate||
      !Array.isArray(previousDispatch.rows)||previousDispatch.rows.length>limit)
    throw failure('NATIONAL_REGISTRY_PREVIOUS_DISPATCH_SCOPE_UNAVAILABLE');
  const priorScope=new Set(previousDispatch.rows.map(([code])=>code));
  if(priorScope.size!==previousDispatch.rows.length||[...priorScope].some(code=>!customerCode(code)))
    throw failure('NATIONAL_REGISTRY_PREVIOUS_DISPATCH_SCOPE_UNAVAILABLE');

  const previous=normalizeRows(previousRows,true);
  const byCode=rows=>new Map(rows.map(row=>[row.customerCode,row]));
  const existing=byCode(previous);
  const changes=byCode(window.candidates.filter(row=>scope.has(row.customerCode)));
  const lookup=new Set(window.conflictedCodes.filter(code=>scope.has(code)));
  const entrants=new Set([...scope].filter(code=>!priorScope.has(code)||!existing.has(code)));
  const upper=Date.parse(window.upperBound);
  const exactUpper=verifiedTargetThrough?Date.parse(verifiedTargetThrough):upper;
  const verifiesMetadata=(row,old,ceiling=upper)=>row&&offsetTimestamp(row.sourceUpdatedAt)&&
    Date.parse(row.sourceUpdatedAt)<=ceiling&&
    (!old?.sourceUpdatedAt||Date.parse(row.sourceUpdatedAt)>=Date.parse(old.sourceUpdatedAt))&&
    (row.lifecycle==='DELETED'||!!row.customerName?.trim()&&!!row.basicAddress?.trim()&&/^\d{5}$/.test(row.postalCode??''));
  const isFixed=row=>row?.baseVehicleSource==='FIXED_DISPATCH_PRIMARY'&&
    (row.baseVehicleState==='VERIFIED_MASTER'||row.baseVehicleEmptyVerified===true);
  const lastFixed=byCode((previousFixed?.data??[]).filter(isFixed));
  const freshFixed=byCode((currentFixed?.data??[]).filter(isFixed));
  const weekdays=['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];
  const fixedKeys=row=>weekdays.map(day=>row?.weekdays?.[day]??null);
  const fixedVehicleChanges=[],weekdayChanges=[],verifiedCenterMoves=new Set();
  for(const code of scope) {
    const old=existing.get(code), next=freshFixed.get(code), prior=lastFixed.get(code);
    const hint=fixedMetadataHints?.get(code);
    const hintChanged=old&&hint&&(hint.nameHash&&hint.nameHash!==customerRegistryAddressHash(old.customerName)||
      hint.addressHash&&hint.addressHash!==old.addressHash);
    if(entrants.has(code)){
      // Previous registry rows may have stopped receiving updates while outside the dispatch window.
      if(!verifiesMetadata(changes.get(code),old))lookup.add(code);
    }else if(old.lifecycle==='ACTIVE'&&(!old.customerName||!old.basicAddress)||
        (hintChanged||next&&old.centerGroup!==next.baseVehicleGroup)&&!changes.has(code))lookup.add(code);
    if(!next||!prior)continue;
    if(next.baseVehicle!==prior.baseVehicle||next.baseVehicleGroup!==prior.baseVehicleGroup)fixedVehicleChanges.push(code);
    if(JSON.stringify(fixedKeys(next))!==JSON.stringify(fixedKeys(prior)))weekdayChanges.push(code);
  }
  if(lookup.size>limit)throw failure('NATIONAL_REGISTRY_INCREMENTAL_DETAIL_LIMIT');
  const binding=sha(JSON.stringify([dispatch.version,previousDispatch.version,window.checkpoint?.binding,window.upperBound,[...lookup].sort()]));
  let outcomes=targetCheckpoint?.outcomes??{};
  if(targetCheckpoint&&(targetCheckpoint.binding!==binding||!outcomes||Array.isArray(outcomes)||
      typeof outcomes!=='object'||Object.keys(outcomes).some(code=>!lookup.has(code))))
    throw failure('NATIONAL_REGISTRY_INCREMENTAL_CHECKPOINT');
  const unresolved=new Map(),displayReviews=byCode(window.displayReviews??[]);
  const blocked=[];
  let targetedReads=0, savedTargets=Object.keys(outcomes).length;
  for(const code of lookup){
    const cached=outcomes[code];
    const resumed=Object.hasOwn(outcomes,code)&&(!retryUnresolved||cached?.customerCode===code&&
      offsetTimestamp(cached.sourceUpdatedAt)&&Date.parse(cached.sourceUpdatedAt)<=exactUpper&&
      (!entrants.has(code)||verifiesMetadata(cached,existing.get(code),exactUpper)));
    let row;
    try{row=resumed?outcomes[code]:await readCustomer(code);}
    catch(error){
      if(!error.displayReview)throw error;
      blocked.push(code);
      continue;
    }
    if(row&&row.customerCode!==code)throw failure('NATIONAL_REGISTRY_TARGET_NOT_EXACT');
    const review=displayReviews.get(code);
    if(review&&(!verifiesMetadata(row,existing.get(code),upper)||row.centerGroup!==review.centerGroup||
       row.lifecycle!==review.lifecycle||(offsetTimestamp(review.sourceUpdatedAt)
         ?Date.parse(review.sourceUpdatedAt)!==Date.parse(row.sourceUpdatedAt)
         :koreanDay(row.sourceUpdatedAt)!==review.sourceUpdatedAt))){
      blocked.push(code);
      continue;
    }
    if(!resumed){
      targetedReads++;
      if(saveTargetCheckpoint){
        const next={...outcomes,[code]:row?rowOf(row,false,true):null};
        outcomes=next;
        const finished=Object.keys(outcomes).length;
        if(finished===lookup.size||finished-savedTargets>=targetCheckpointInterval){
          if(await saveTargetCheckpoint({binding,outcomes},savedTargets)!==true)
            throw failure('NATIONAL_REGISTRY_INCREMENTAL_CHECKPOINT_CONFLICT');
          savedTargets=finished;
        }
      }
    }
    if(row?.customerCode===code&&offsetTimestamp(row.sourceUpdatedAt)&&Date.parse(row.sourceUpdatedAt)<=exactUpper&&
        (!entrants.has(code)||verifiesMetadata(row,existing.get(code),exactUpper)))
      changes.set(code,row);
    else unresolved.set(code,'FRESHON_CUSTOMER_UNCONFIRMED');
  }
  if(blocked.length){
    // Only the sealed progress object may identify unresolved records. Nothing
    // in this partial set may become the current operating publication.
    if(saveTargetCheckpoint&&await saveTargetCheckpoint({binding,outcomes,reviewCodes:blocked},savedTargets)!==true)
      throw failure('NATIONAL_REGISTRY_INCREMENTAL_CHECKPOINT_CONFLICT');
    throw Object.assign(failure('NATIONAL_REGISTRY_DISPLAY_REVIEW'),{registryDiagnostic:{reason:'DISPLAY_REVIEW',blocked:blocked.length}});
  }
  const accepted=[];
  for(const [code,row] of changes) {
    if(unresolved.has(code))continue;
    const old=existing.get(code);
    if(old&&old.centerGroup!==row.centerGroup){
      if(freshFixed.get(code)?.baseVehicleGroup!==row.centerGroup){
        unresolved.set(code,'FIXED_MASTER_CENTER_UNCONFIRMED');
        continue;
      }
      verifiedCenterMoves.add(code);
    }
    accepted.push(row);
  }
  const review={verifiedCenterMoves};
  const rows=mergeStageNationalRegistry(previous,accepted,officialRows,review);
  return {state:unresolved.size||review.addressUnconfirmed?'NEEDS_REVIEW':'SCOPED_COMPARISON_READY',
    rows,operatingCodes:scope,fixedVehicleChanges,weekdayChanges,targetedReads,sourceUpdates:accepted.length,
    unresolved:[...unresolved],addressUnconfirmed:review.addressUnconfirmed??0};
}

export function assertStageNationalRegistryDelta(before,after,{dispatchScopedCodes}={}) {
  const previous=new Map(before.map(row=>[row.customerCode,row]));
  const counts=Object.fromEntries(SYNC_CENTERS.map(center=>[center,{size:0,changed:0,locations:0,lost:0}]));
  for(const row of before){
    const center=counts[row.centerGroup];
    center.size++;
    if(row.verifiedLocation)center.locations++;
  }
  for(const row of after){
    const original=previous.get(row.customerCode);
    const center=counts[original?.centerGroup??row.centerGroup];
    const verifiedScopedAdmission=!original&&dispatchScopedCodes?.has(row.customerCode);
    if(!verifiedScopedAdmission&&(!original||['customerName','basicAddress','centerGroup','lifecycle'].some(key=>original[key]!==row[key])))
      center.changed++;
    if(original?.verifiedLocation&&!row.verifiedLocation)center.lost++;
    previous.delete(row.customerCode);
  }
  if(previous.size)throw failure('NATIONAL_REGISTRY_CUSTOMER_LOSS');
  for(const {size,changed,locations,lost} of Object.values(counts)){
    if(lost>=Math.max(10,Math.ceil(locations*0.005)))throw failure('NATIONAL_REGISTRY_LOCATION_LOSS');
    if(changed>=Math.max(100,Math.ceil(size*0.03)))throw failure('NATIONAL_REGISTRY_BULK_CHANGE');
  }
}

export function createStageNationalRegistryStorage({env=process.env, fetchImpl=fetch, now=Date.now, write=false}={}) {
  if (!stageNationalRegistryEnabled(env) || env.OPSMAP_STAGE_SYNC_REMOTE_APPROVED!=='1' ||
      write && (!opsmapArchiveWriteApproved(env)||env.OPSMAP_STAGE_SYNC_PUBLISH_APPROVED!=='1')) return null;
  const encoded=env.OPSMAP_SHADOW_POSTAL_ASSET_KEY_B64;
  const token=write ? env.OPSMAP_STAGE_SYNC_WRITE_TOKEN ||
    (env.OPSMAP_STAGE_SYNC_USE_SNAPSHOT_WRITER==='1'&&env.OPSMAP_SNAPSHOT_STORE_TOKEN) :
    env.OPSMAP_STAGE_SYNC_READ_TOKEN || env.OPSMAP_SNAPSHOT_STORE_TOKEN || env.OPSMAP_SHADOW_GITHUB_READ_TOKEN;
  if (!token || !/^[A-Za-z0-9+/]{43}=$/.test(encoded||'')) return null;
  const root='https://api.github.com/repos/'+repository;
  const store=createPrivateGithubJsonStore({now,recoverWrites:write&&opsmapArchiveSite(env)==='primary',
    env:{GITHUB_CACHE_REPO:repository,GITHUB_TOKEN:token,GITHUB_CACHE_BRANCH:branch,GITHUB_CACHE_DIR:'opsmap-stage'},
    fetchImpl(input,options={}) {
      const url=new URL(input), method=options.method||'GET';
      const endpoint=url.origin+url.pathname, base=root+'/contents/opsmap-stage/';
      const name=endpoint.startsWith(base)?endpoint.slice(base.length):'';
      const allowedName=name===headName || /^stage-national-registry-v1\/registry-[a-f0-9]{64}\.json$/.test(name);
      const ref=url.searchParams.get('ref');
      const exactObject=write && allowedName && /^[a-f0-9]{40}$/.test(ref||'');
      const read=method==='GET'&&(write&&endpoint===root+'/git/ref/heads/'+branch&&!url.search||allowedName&&url.searchParams.size===1&&(ref===branch||exactObject) || endpoint===root&&!url.search);
      const update=write&&method==='PUT'&&allowedName&&!url.search&&JSON.parse(options.body||'{}').branch===branch;
      if ((!read&&!update) || url.username || url.password || url.hash) throw failure('NATIONAL_REGISTRY_STORAGE_SCOPE');
      return fetchImpl(input,{...options,redirect:'error'});
    }});
  const key=Buffer.from(hkdfSync('sha256',Buffer.from(encoded,'base64'),binding,Buffer.from('asset-encryption'),32));
  return {key,readHead:()=>store.read(headName),
    readObject:(version,commit)=>store.readRaw(dataName(version),maxSealedBytes,{ref:commit}),
    ...(write?{writeHead:(next,etag)=>store.write(headName,next,etag),
      writeObject:(version,value)=>store.write(dataName(version),value,null,{confirmCommit:true})}:{})};
}

async function encode(bytes,key,version) {
  if (bytes.length>maxClearBytes) throw failure('NATIONAL_REGISTRY_STORAGE_SIZE');
  const nonce=randomBytes(12), cipher=createCipheriv('aes-256-gcm',key,nonce);
  cipher.setAAD(binding);
  const packed=Buffer.concat([nonce,cipher.update(await zip(bytes)),cipher.final(),cipher.getAuthTag()]).toString('base64');
  if (Buffer.byteLength(packed)>maxSealedBytes-1024) throw failure('NATIONAL_REGISTRY_STORAGE_SIZE');
  return {version,packed};
}

async function decodeRegistryObject(store, ref, commit) {
  const saved=await store.readObject(ref.version,commit);
  if(saved==null)throw Object.assign(failure('NATIONAL_REGISTRY_STORAGE_OBJECT'),
    {registryDiagnostic:{reason:commit?'COMMITTED_OBJECT_MISSING':'OBJECT_NOT_FOUND'}});
  if(saved.version!==ref.version)throw Object.assign(failure('NATIONAL_REGISTRY_STORAGE_OBJECT'),
    {registryDiagnostic:{reason:'OBJECT_VERSION_MISMATCH'}});
  if(typeof saved.packed!=='string'||saved.packed.length>maxSealedBytes)
    throw Object.assign(failure('NATIONAL_REGISTRY_STORAGE_OBJECT'),{registryDiagnostic:{reason:'OBJECT_FORMAT_INVALID'}});
  const packed=Buffer.from(saved.packed,'base64');
  if(packed.length<29)throw Object.assign(failure('NATIONAL_REGISTRY_STORAGE_OBJECT'),
    {registryDiagnostic:{reason:'OBJECT_FORMAT_INVALID'}});
  const decipher=createDecipheriv('aes-256-gcm',store.key,packed.subarray(0,12));
  decipher.setAAD(binding);
  decipher.setAuthTag(packed.subarray(-16));
  const bytes=await unzip(Buffer.concat([decipher.update(packed.subarray(12,-16)),decipher.final()]),{maxOutputLength:maxClearBytes});
  if (sha(bytes)!==ref.version) throw failure('NATIONAL_REGISTRY_STORAGE_INTEGRITY');
  return JSON.parse(bytes.toString('utf8'));
}

async function persistRegistryObject(store, version, bytes) {
  const encoded = await encode(bytes, store.key, version);
  let written = false;
  let commit, missing;
  for (const wait of [0, 250, 750, 1500]) {
    if (wait) await delay(wait);
    if (!written) {
      try {
        commit=await store.writeObject(version, encoded);
        written = true;
      } catch (error) {
        if (error.code !== 'FIXED_STORE_CONFLICT') throw error;
      }
    }
    try {
      await decodeRegistryObject(store, {version}, commit);
      return;
    } catch (error) {
      if (!['COMMITTED_OBJECT_MISSING','OBJECT_NOT_FOUND'].includes(error.registryDiagnostic?.reason)) throw error;
      missing = error;
    }
  }
  throw missing;
}

async function readArchivedRegistry(store,version) {
  const archive=await decodeRegistryObject(store,{version});
  return normalizeRows(archive,true);
}

async function decode(store,ref,loadArchive=version=>readArchivedRegistry(store,version)) {
  const stored=await decodeRegistryObject(store,ref);
  let rows;
  if(stored?.schema===operatingRegistryOverlaySchema) {
    if(!hash(stored.baseVersion)||stored.baseVersion===ref.version)throw failure('NATIONAL_REGISTRY_OPERATING_OVERLAY_INVALID');
    rows=normalizeRows(materializeOperatingRegistryOverlay(stored,await loadArchive(stored.baseVersion),ref),true);
  }else{
    if(ref.baseVersion)throw failure('NATIONAL_REGISTRY_OPERATING_OVERLAY_INVALID');
    rows=normalizeRows(stored,true);
  }
  if (ref.count!==undefined&&rows.length!==ref.count) throw failure('NATIONAL_REGISTRY_STORAGE_COUNT');
  return rows;
}

// The encrypted immutable object's SHA authenticates an exact previous version.
export async function readStageNationalRegistryRows(store,version) {
  if(!store||!hash(version))throw failure('NATIONAL_REGISTRY_STORAGE_OBJECT');
  return decode(store,{version});
}

async function readHead(store) {
  const {value,sha:etag}=await store.readHead();
  if (!value&&!etag) return {head:{schema:1,current:null,previous:null,attempt:null,lastSuccessAt:null,lastError:null},etag:null};
  const goodRef=ref=>hash(ref?.version)&&Number.isSafeInteger(ref.count)&&ref.count>=1&&ref.count<=limit&&time(ref.checkedAt);
  const goodOperating=ref=>goodRef(ref)&&hash(ref.dispatchVersion)&&hash(ref.baseVersion)&&ref.baseVersion===value.current?.version&&
    offsetTimestamp(ref.publishedAt)&&offsetTimestamp(ref.incrementalThrough)&&
    Date.parse(ref.incrementalThrough)<=Date.parse(ref.publishedAt);
  if (value?.schema!==1 || !/^[a-f0-9]{40}$/.test(etag||'') ||
      value.current!==null&&!goodRef(value.current) || value.previous!==null&&!goodRef(value.previous) ||
      value.operating!==undefined&&!goodOperating(value.operating) ||
      value.previousOperating!==undefined&&(!value.operating||!goodOperating(value.previousOperating)) ||
      value.lastSuccessAt!==null&&!time(value.lastSuccessAt) ||
      value.incrementalThrough!==undefined&&(!offsetTimestamp(value.incrementalThrough)||
        Date.parse(value.incrementalThrough)>Date.parse(value.lastSuccessAt)) || value.attempt!==null&&
        (!hash(value.attempt?.id) || !time(value.attempt?.at) || !['RUNNING','FAILED','VERIFIED'].includes(value.attempt?.state)||
          value.attempt.nationalRetry!==undefined&&value.attempt.nationalRetry!==true))
    throw failure('NATIONAL_REGISTRY_STORAGE_HEAD');
  return {head:value,etag};
}

// Add verified dispatch customers to the existing registration snapshot without
// changing the scheduling receipt or any row already present in that snapshot.
export async function publishVerifiedDispatchRegistryAdditions({
  store, additions, operatingCodes, expectedVersion, publish = false, allowMetadataOnly = false, now = Date.now
}) {
  if (!store?.readHead || !hash(expectedVersion) || !(operatingCodes instanceof Set) ||
      !Array.isArray(additions) || !additions.length || additions.length > 100 ||
      publish && (!store.writeObject || !store.writeHead))
    throw failure('NATIONAL_REGISTRY_TARGETED_SCOPE');

  const {head, etag} = await readHead(store);
  if (head.operating || head.current?.version !== expectedVersion || head.attempt?.state === 'RUNNING')
    throw failure('NATIONAL_REGISTRY_TARGETED_BUSY');
  const previous = await decode(store, head.current);
  const existing = new Set(previous.map(row => row.customerCode));
  const incoming = normalizeRows(additions, true);
  if (incoming.some(row => existing.has(row.customerCode) || !operatingCodes.has(row.customerCode) ||
      row.lifecycle !== 'ACTIVE' || !row.basicAddress.trim() || (!allowMetadataOnly&&!row.verifiedLocation)))
    throw failure('NATIONAL_REGISTRY_TARGETED_SCOPE');
  const rows = [...previous, ...incoming].sort(byCustomerCode);
  assertStageNationalRegistryDelta(previous, rows);

  const bytes = Buffer.from(JSON.stringify(rows));
  const current = {version:sha(bytes), count:rows.length, checkedAt:new Date(now()).toISOString()};
  if (publish) {
    await persistRegistryObject(store,current.version,bytes);
    const latest = await readHead(store);
    if (latest.etag !== etag || latest.head.attempt?.state === 'RUNNING')
      throw failure('NATIONAL_REGISTRY_TARGETED_BUSY');
    await store.writeHead({...head, current, previous:head.current}, etag);
    const confirmed = await readHead(store);
    if (confirmed.head.current?.version !== current.version ||
        confirmed.head.lastSuccessAt !== head.lastSuccessAt ||
        JSON.stringify(confirmed.head.attempt) !== JSON.stringify(head.attempt))
      throw failure('NATIONAL_REGISTRY_STORAGE_READBACK');
    await decode(store, confirmed.head.current);
  }
  return {version:current.version, previousVersion:expectedVersion, added:incoming.length, count:current.count};
}

export async function publishDispatchScopedRegistryRefresh({store,expectedVersion,expectedSuccessAt,projected,now=Date.now}) {
  if(!store?.writeHead||!hash(expectedVersion)||projected?.state!=='SCOPED_COMPARISON_READY'||
      !(projected.operatingCodes instanceof Set)||!projected.operatingCodes.size)
    throw failure('NATIONAL_REGISTRY_INCREMENTAL_UNRESOLVED');
  const {head,etag}=await readHead(store);
  if(head.operating||head.current?.version!==expectedVersion||head.lastSuccessAt!==expectedSuccessAt||
      head.attempt?.state!=='VERIFIED'||kstDay(Date.parse(expectedSuccessAt))!==kstDay(now()))
    throw failure('NATIONAL_REGISTRY_TARGETED_BUSY');
  const previous=await decode(store,head.current), rows=normalizeRows(projected.rows,true);
  assertStageNationalRegistryDelta(previous,rows,{dispatchScopedCodes:projected.operatingCodes});
  const byCode=new Map(previous.map(row=>[row.customerCode,row]));
  let admitted=0,updated=0;
  for(const row of rows){
    const old=byCode.get(row.customerCode);
    if(JSON.stringify(old)===JSON.stringify(row))continue;
    if(!projected.operatingCodes.has(row.customerCode))throw failure('NATIONAL_REGISTRY_TARGETED_SCOPE');
    if(old)updated++;
    else admitted++;
  }
  const publishedCodes=new Set(rows.map(row=>row.customerCode));
  if(previous.some(row=>!publishedCodes.has(row.customerCode))||
      [...projected.operatingCodes].some(code=>!publishedCodes.has(code)))
    throw failure('NATIONAL_REGISTRY_INCREMENTAL_UNRESOLVED');
  if(!admitted&&!updated)return {state:'VERIFIED_NOOP',version:expectedVersion,admitted,updated};
  const bytes=Buffer.from(JSON.stringify(rows));
  const current={version:sha(bytes),count:rows.length,checkedAt:new Date(now()).toISOString()};
  await persistRegistryObject(store,current.version,bytes);
  await store.writeHead({...head,current,previous:head.current},etag);
  const confirmed=(await readHead(store)).head;
  if(confirmed.current?.version!==current.version||confirmed.lastSuccessAt!==expectedSuccessAt||
      JSON.stringify(confirmed.attempt)!==JSON.stringify(head.attempt))
    throw failure('NATIONAL_REGISTRY_STORAGE_READBACK');
  return {state:'PUBLISHED',version:current.version,admitted,updated};
}

export function createStageNationalRegistryReader({store,now=Date.now,log=()=>{},preferArchive=false}={}) {
  if (!store) return null;
  let saved,pending,checkAt=0,cachedArchive;
  async function loadArchive(version) {
    if(cachedArchive?.version===version)return cachedArchive.rows;
    const rows=await readArchivedRegistry(store,version);
    cachedArchive={version,rows};
    return rows;
  }
  const reportReadFailure=error=>log({state:'READ_FAILED',error:/^(?:NATIONAL_REGISTRY|FIXED_STORE)_[A-Z_]+$/.test(error?.code||'')?
    error.code:'NATIONAL_REGISTRY_STORAGE_READ_FAILED',usingPrevious:!!saved});
  return {lastVerified:()=>saved,read() {
    if (now()<checkAt) return Promise.resolve(saved);
    pending ??= (async()=>{
      try {
        const {head}=await readHead(store);
        const ref=preferArchive?head.current:currentRegistryPublication(head);
        const lastSuccessAt=preferArchive?head.lastSuccessAt:currentRegistrySuccessAt(head);
        if (!ref) return saved;
        // The version hashes the sealed object's clear bytes. A refreshed
        // receipt for those same bytes must keep the verified row identity.
        if (saved?.ref.version===ref.version && saved.rows.length===ref.count) {
          if (saved.ref.checkedAt!==ref.checkedAt || saved.lastSuccessAt!==lastSuccessAt)
            saved={...saved,ref,lastSuccessAt};
          return saved;
        }
        try {
          saved={ref,rows:await decode(store,ref,loadArchive),lastSuccessAt};
          log({state:'VERIFIED',version:saved.ref.version,count:saved.rows.length,checkedAt:saved.ref.checkedAt});
        }
        catch(error) {
          const previous=preferArchive?head.previous:head.previousOperating??(head.operating?head.current:head.previous);
          if (!saved&&previous) saved={ref:previous,rows:await decode(store,previous,loadArchive),lastSuccessAt:null};
          reportReadFailure(error);
        }
        return saved;
      } catch(error) {reportReadFailure(error);return saved;}
      finally {checkAt=now()+60_000;}
    })().finally(()=>{pending=null;});
    return pending;
  }};
}

export async function readRegistryRecoveryBaseline(store,receipt,reason){
  const {head}=await readHead(store);
  if(head.attempt?.id!==receipt.runId||head.attempt.state!=='FAILED'||head.attempt.nationalRetry||
      head.lastError!==reason||kstDay(Date.parse(head.attempt.at))!==receipt.date||
      !head.operating||!currentRegistryPublication(head)||!currentRegistrySuccessAt(head)||
      kstDay(Date.parse(currentRegistrySuccessAt(head)))>=receipt.date)return null;
  return currentRegistryIncrementalThrough(head);
}

export async function readStageNationalRegistryCompletion(store,receipt) {
  if(!store)return null;
  const {head}=await readHead(store);
  const ref=currentRegistryPublication(head);
  const lastSuccessAt=currentRegistrySuccessAt(head);
  const at=Date.parse(lastSuccessAt);
  if(head.attempt?.id!==receipt.runId||head.attempt.state!=='VERIFIED'||!head.current||
      head.lastError!==null||!Number.isFinite(at)||at<Date.parse(head.attempt.at)||
      kstDay(at)!==receipt.date)return null;
  return {state:ref.checkedAt===lastSuccessAt?'PUBLISHED':'VERIFIED_NOOP',
    checkedAt:lastSuccessAt,version:ref.version};
}

export async function readNewConfirmedDispatchRegistrations({
  scopes, existingCodes, readCustomer, limit = 30
}) {
  const pending = new Map();
  for (const scope of scopes) {
    if (scope.state !== 'VERIFIED' || !SYNC_CENTERS.includes(scope.centerKey)) continue;
    for (const [code, vehicles] of scope.rows) {
      if (existingCodes.has(code) || !vehicles.some(vehicle=>vehicle!=='미배정')) continue;
      if (!pending.has(code)) pending.set(code, scope.centerKey);
      else if (pending.get(code) !== scope.centerKey) pending.set(code, null);
    }
  }
  const accepted = [];
  for (const [code, center] of [...pending].filter(([,center])=>center).slice(0,limit)) {
    const row = await readCustomer(code);
    if (row?.customerCode === code && row.lifecycle === 'ACTIVE' && row.centerGroup === center &&
        row.basicAddress.trim() && row.customerName.trim()) accepted.push(row);
  }
  return accepted;
}

export async function syncStageNationalRegistry({store,receipt,readCenter,readOfficial,prepareSource,confirmCenterMoves,
  prepareIncremental,operatingOverlay=false,nationalRetry=false,workerRecovery=false,includeCodes=true,release=()=>{},onPhase=()=>{},now=Date.now}) {
  if (!store?.writeHead || !hash(receipt?.runId) || receipt.date!==kstDay(now())) throw failure('NATIONAL_REGISTRY_RECEIPT');
  const {head,etag}=await readHead(store);
  const previousRef=currentRegistryPublication(head);
  const previousSuccessAt=currentRegistrySuccessAt(head);
  const useOverlay=operatingOverlay||!!head.operating;
  if(useOverlay&&!prepareIncremental)throw failure('NATIONAL_REGISTRY_OPERATING_OVERLAY_SOURCE_REQUIRED');
  if (previousSuccessAt && kstDay(Date.parse(previousSuccessAt))===receipt.date) return {state:'ALREADY_VERIFIED'};
  const sameRun=head.attempt?.id===receipt.runId&&now()-Date.parse(head.attempt.at)<dayMs;
  const resumeWindow=workerRecovery&&!nationalRetry&&sameRun&&operatingOverlay&&!!prepareIncremental&&
    isRegistryWindowIncident(receipt,now())&&head.attempt.state==='RUNNING'&&head.attempt.nationalRetry===true&&
    hash(head.attempt.progress)&&head.lastError===windowIncidentError&&!!head.operating;
  const takeover=workerRecovery&&!nationalRetry&&sameRun&&head.attempt.state==='RUNNING'&&(!head.attempt.nationalRetry||resumeWindow);
  if (!takeover&&head.attempt?.state==='RUNNING' && now()-Date.parse(head.attempt.at)<leaseMs) return {state:'BUSY'};
  if(nationalRetry&&head.lastError===windowIncidentError&&
      (!isRegistryWindowIncident(receipt,now())||!operatingOverlay||!head.operating||!prepareIncremental||
       !sameRun||head.attempt.state!=='FAILED'||head.attempt.nationalRetry||head.attempt.progress!=null))
    return {state:'ALREADY_ATTEMPTED'};
  const lateSourceRetry=sameRun&&head.attempt.nationalRetry===true&&
    isNationalRegistryLateSourceRetry(receipt.date,now(),head.lastError);
  const checkpointReplay=nationalRetry&&sameRun&&head.attempt.nationalRetry===true&&hash(head.attempt.progress)&&
    isPublicationCheckpointRetry(receipt.date,now(),head.lastError)&&head.attempt.checkpointReplay!==true;
  if(nationalRetry&&(!sameRun||head.attempt.state!=='FAILED'||head.attempt.nationalRetry&&!lateSourceRetry&&!checkpointReplay||
      !nationalRegistryCanRetry(receipt.date,head.lastError)))return {state:'ALREADY_ATTEMPTED'};
  if(sameRun&&!nationalRetry&&!takeover)return {state:'ALREADY_ATTEMPTED'};
  const attempt={id:receipt.runId,at:new Date(now()).toISOString(),state:'RUNNING',...((nationalRetry||takeover)?{nationalRetry:true}:{}),
    ...(checkpointReplay&&{checkpointReplay:true})};
  if(prepareIncremental&&sameRun&&hash(head.attempt?.progress))attempt.progress=head.attempt.progress;
  try {await store.writeHead({...head,attempt},etag);}
  catch(error) {if(error.code==='FIXED_STORE_CONFLICT') return {state:'BUSY'};throw error;}
  async function finish(next) {
    const {head:latest,etag}=await readHead(store);
    if(latest.attempt?.id!==attempt.id||latest.attempt.at!==attempt.at||latest.attempt.nationalRetry!==attempt.nationalRetry||
        latest.attempt.state!=='RUNNING')throw failure('NATIONAL_REGISTRY_SUPERSEDED');
    await store.writeHead({...latest,...next},etag);
  }
  async function prepareCommit() {
    const official=await readOfficial?.() || [];
    const archive=useOverlay&&head.current?await decode(store,head.current):null;
    const previous=head.operating?await decode(store,previousRef,async()=>archive):
      archive??(head.current?await decode(store,head.current):official);
    if(prepareIncremental){
      if(!head.current||!previousSuccessAt)throw failure('NATIONAL_REGISTRY_INCREMENTAL_BASELINE');
      const checkpoint=attempt.progress?await decodeRegistryObject(store,{version:attempt.progress}):null;
      const next=await prepareIncremental({previous,official,
        retryUnresolved:nationalRetry&&!checkpointReplay&&head.lastError==='NATIONAL_REGISTRY_INCREMENTAL_UNRESOLVED',
        reconcileScope:nationalRetry&&!checkpointReplay&&['NATIONAL_REGISTRY_DISPATCH_SCOPE_UNAVAILABLE',
          'NATIONAL_REGISTRY_INCREMENTAL_FIXED_SCOPE_MISMATCH'].includes(head.lastError),ref:previousRef,lowerBound:currentRegistryIncrementalThrough(head),checkpoint,checkpointReplay,allowFullScopeScan:!useOverlay,
        async saveCheckpoint(progress){
          const bytes=Buffer.from(JSON.stringify(progress)),version=sha(bytes);
          if(version===attempt.progress)return;
          await persistRegistryObject(store,version,bytes);
          await finish({attempt:{...attempt,progress:version}});
          attempt.progress=version;
        }});
      if(next?.state!=='SCOPED_COMPARISON_READY'){
        const reasons={address:next?.addressUnconfirmed??0,source:0,center:0};
        for(const [,why] of next?.unresolved??[]) {
          if(why==='FRESHON_CUSTOMER_UNCONFIRMED')reasons.source++;
          if(why==='FIXED_MASTER_CENTER_UNCONFIRMED')reasons.center++;
        }
        throw Object.assign(failure(reasons.center||reasons.address?'NATIONAL_REGISTRY_INCREMENTAL_REVIEW_REQUIRED':'NATIONAL_REGISTRY_INCREMENTAL_UNRESOLVED'),
          {registryDiagnostic:{reason:'REGISTRY_REVIEW',...reasons}});
      }
      const rows=normalizeRows(next.rows,true);
      assertStageNationalRegistryDelta(previous,rows,{dispatchScopedCodes:next.operatingCodes});
      const overlay=useOverlay?buildOperatingRegistryOverlay({baseVersion:head.current.version,
        dispatchVersion:next.dispatchVersion,baseRows:archive,rows,operatingCodes:next.operatingCodes}):null;
      const text=JSON.stringify(overlay??rows),version=sha(text),checkedAt=new Date(now()).toISOString();
      const unchanged=previousRef.version===version;
      const count=overlay?materializeOperatingRegistryOverlay(overlay,archive).length:rows.length;
      const current=unchanged?previousRef:{version,count,checkedAt};
      return {current,checkedAt,unchanged,
        bytes:unchanged?null:Buffer.from(text),count,counts:next.counts,incrementalThrough:next.upperBound,
        ...(overlay&&{overlay:{baseVersion:overlay.baseVersion,dispatchVersion:overlay.dispatchVersion,rows:overlay.rows.length}}),
        changes:{sourceUpdates:next.sourceUpdates,targetedReads:next.targetedReads,scanned:next.scanned,pages:next.pages},
        ...(includeCodes&&{activeCodes:rows.filter(row=>row.lifecycle==='ACTIVE').map(row=>row.customerCode),
          retiredCodes:rows.filter(row=>row.lifecycle==='DELETED').map(row=>row.customerCode)})};
    }
    const source=prepareSource?await prepareSource(previous,head.current):{readCenter};
    const observed=await collectStageNationalRegistry(source.readCenter);
    let accepted=observed.rows, withheld=new Set();
    const review={};
    const previousByCode=prepareSource?new Map(previous.map(row=>[row.customerCode,row])):null;
    const previousCenter=row=>previousByCode?.get(row.customerCode)?.centerGroup??source.membership?.get(row.customerCode)?.center;
    if(prepareSource){
      const centerMoves=accepted.filter(row=>previousCenter(row)&&previousCenter(row)!==row.centerGroup);
      // A move is published only when this run's independent fixed master also
      // confirms the target center; a retained assignment is not that evidence.
      const verifiedCenters=centerMoves.length?await confirmCenterMoves?.(centerMoves.map(row=>row.customerCode)):null;
      withheld=new Set(centerMoves.filter(row=>verifiedCenters?.get(row.customerCode)!==row.centerGroup).map(row=>row.customerCode));
      review.verifiedCenterMoves=new Set(centerMoves.map(row=>row.customerCode).filter(code=>!withheld.has(code)));
      accepted=accepted.filter(row=>!withheld.has(row.customerCode));
    }
    if (source.readDispatchAdditions) {
      const known=new Set([...previous,...observed.rows].map(row=>row.customerCode));
      accepted=[...accepted,...await source.readDispatchAdditions(known)];
    }
    const rows=mergeStageNationalRegistry(previous,accepted,official,review);
    if(head.current)assertStageNationalRegistryDelta(previous,rows);
    let changes;
    if(prepareSource){
      changes={admitted:0,addressChanged:0,centerMoved:0,centerMoveUnconfirmed:withheld.size};
      if(review.addressUnconfirmed)changes.addressUnconfirmed=review.addressUnconfirmed;
      for(const row of rows){
        if(row.lifecycle!=='ACTIVE')continue;
        const prior=previousByCode.get(row.customerCode), center=previousCenter(row);
        if(!prior&&!source.membership.has(row.customerCode))changes.admitted++;
        if(prior&&prior.addressHash!==row.addressHash)changes.addressChanged++;
        if(center&&center!==row.centerGroup)changes.centerMoved++;
      }
    }
    const text=JSON.stringify(rows), version=sha(text), checkedAt=new Date(now()).toISOString();
    const unchanged=head.current?.version===version;
    const current=unchanged?head.current:{version,count:rows.length,checkedAt};
    return {current,checkedAt,unchanged,bytes:unchanged?null:Buffer.from(text),count:rows.length,counts:observed.counts,
      ...(changes?{changes}:{}),
      ...(includeCodes&&{activeCodes:rows.filter(row=>row.lifecycle==='ACTIVE').map(row=>row.customerCode),
        retiredCodes:rows.filter(row=>row.lifecycle==='DELETED').map(row=>row.customerCode)})};
  }
  try {
    const next=await prepareCommit();
    const {current,checkedAt,unchanged}=next;
    release();
    onPhase('REGISTRY_BEFORE_COMMIT');
    if (!unchanged) {
      await persistRegistryObject(store,current.version,next.bytes);
      next.bytes=null;
      release();
    }
    const publication=next.overlay?{
      operating:{...current,baseVersion:next.overlay.baseVersion,dispatchVersion:next.overlay.dispatchVersion,
        publishedAt:checkedAt,incrementalThrough:next.incrementalThrough},
      ...(!unchanged&&head.operating&&{previousOperating:head.operating})
    }:{
      current,previous:unchanged?head.previous:head.current,
      ...(next.incrementalThrough&&{incrementalThrough:next.incrementalThrough}),lastSuccessAt:checkedAt
    };
    await finish({...publication,
      attempt:{id:attempt.id,at:attempt.at,state:'VERIFIED',...(attempt.nationalRetry&&{nationalRetry:true})},lastError:null});
    const committed=(await readHead(store)).head;
    if (currentRegistryPublication(committed)?.version!==current.version || committed.attempt?.id!==receipt.runId ||
        currentRegistrySuccessAt(committed)!==checkedAt) throw failure('NATIONAL_REGISTRY_STORAGE_READBACK');
    const {bytes:_bytes,current:_current,unchanged:_unchanged,...result}=next;
    return {...result,state:unchanged?'VERIFIED_NOOP':'PUBLISHED',version:current.version};
  } catch(error) {
    const errorCode=error?.code??error?.message;
    const lastError=/^(?:NATIONAL_REGISTRY|FIXED_STORE)_[A-Z_]+$/.test(errorCode||'')?errorCode:'NATIONAL_REGISTRY_SOURCE_FAILED';
    await finish({attempt:{...attempt,state:'FAILED'},lastError}).catch(()=>{});
    throw Object.assign(failure(lastError),{registryDiagnostic:error?.registryDiagnostic});
  }
}
