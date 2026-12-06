import {createHash} from 'node:crypto';
import {freshonWmsVehicle as vehicle,verifiedFreshonWmsWorkbookLines as verifiedWorkbookLines,collectFreshonWmsDispatch as collect,encodeFreshonWmsDispatch} from './stageFreshonWmsDispatch.js';
import {createStageWmsDispatchExportReader,parseOpsmapWmsDispatchExport,publishStageWmsDispatchExport,
  readVerifiedEmptyWmsOfficialRound} from './opsmapWmsDispatchExport.js';
import {FRESHON_JSON_WMS_FORMAT,createStageWmsReleaseStore,isStageWmsDay,stageWmsError,stageWmsReleaseEnabled} from './stageWmsExportIndex.js';
import {isStagePilotEnvironment} from './opsmapStagePilotRole.js';

const warehouse='011', pageSize=3000, maxWorkbookBytes=4*1024*1024;
const sourceUrl='https://mis.freshon.co.kr/bo/wm/dispatch/baecha_list';
const sha=/^[a-f0-9]{64}$/;
const fail=code=>{throw stageWmsError('WMS_EXPORT_FRESHON_'+code);};
const sourceMetadata=new WeakMap();

function requestScope(date,env) {
  if(!isStageWmsDay(date)||!stageWmsReleaseEnabled(env)||env.OPSMAP_STAGE_WMS_FRESHON_VALIDATION_APPROVED!=='1')fail('SCOPE');
  return new URLSearchParams({page:'0',isPaging:'true',isCount:'true',size:String(pageSize),
    sort:'stock_date,ASC',excelFileNm:'baecha_list',logCd:warehouse,calStartDate:date,calEndDate:date,
    baecha:'2',shipGbn:'1',estCd:'',estName:'',cboStartCarSeq:'',cboStartCarSeqNm:'',
    cboEndCarSeq:'',cboEndCarSeqNm:''});
}

async function readFreshonWmsPayload({date,readJson,env,signal}) {
  const body=requestScope(date,env);
  if(typeof readJson!=='function')fail('TRANSPORT');
  return readJson(sourceUrl,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded; charset=UTF-8'},
    body:body.toString(),redirect:'error',signal});
}

export async function readStageFreshonWmsWorkbookEvidence({date,readJson,env=process.env,signal}={}) {
  const payload=await readFreshonWmsPayload({date,readJson,env,signal});
  const source=collect(payload,date);
  const evidence=Object.freeze({source:'FRESHON_BAECHA_JSON',date,warehouse,detailRows:source.lines.size,
    routes:source.routes.size,total:source.sum,deliveryCount:source.count});
  sourceMetadata.set(evidence,source);
  return evidence;
}

export function verifyStageFreshonWmsDispatchWorkbook({evidence,bytes,date,observedAt,sha256,env=process.env}={}) {
  requestScope(date,env);
  const source=sourceMetadata.get(evidence);
  if(!source||evidence.date!==date||!Buffer.isBuffer(bytes)||!bytes.length||bytes.length>maxWorkbookBytes||!sha.test(sha256||'')||
    createHash('sha256').update(bytes).digest('hex')!==sha256)fail('WORKBOOK_SCOPE');
  const workbook=parseOpsmapWmsDispatchExport(bytes,{date,observedAt});
  const lines=verifiedWorkbookLines(bytes,date);
  if(workbook.total!==source.sum||workbook.deliveryCount!==source.count||lines.size!==source.lines.size||
    workbook.vehicles.length!==source.routes.size||[...lines].some(key=>!source.lines.has(key))||
    workbook.vehicles.some(row=>{
      const actual=source.routes.get(vehicle(row.vehicle));
      return !actual||actual[0]!==row.amount||actual[1]!==row.deliveryCount;
    }))fail('WORKBOOK_MISMATCH');
  return Object.freeze({state:'VERIFIED_SOURCE_WORKBOOK',source:evidence.source,date,warehouse,sha256,
    total:source.sum,deliveryCount:source.count,detailRows:source.lines.size,routes:source.routes.size});
}

export async function publishStageFreshonWmsDispatchWorkbook({evidence,bytes,date,observedAt,sha256,replaceSha256,env=process.env,fetchImpl=fetch}={}) {
  const original=Buffer.isBuffer(bytes)&&bytes.length<=maxWorkbookBytes?Buffer.from(bytes):bytes;
  verifyStageFreshonWmsDispatchWorkbook({evidence,bytes:original,date,observedAt,sha256,env});
  return publishStageWmsDispatchExport({bytes:original,date,observedAt,sha256,replaceSha256,env,fetchImpl});
}

// The CLI injects the existing approved one-request login. No automatic
// credential renewal is attempted when the pinned read rejects that session.
export async function runStageFreshonWmsWorkbookOnce({
  bytes,date,observedAt,sha256,login,publish=false,replaceSha256,fetchImpl=fetch,env=process.env
}={}) {
  requestScope(date,env);
  if(replaceSha256!==undefined&&(!publish||!sha.test(replaceSha256)))fail('WORKBOOK_SCOPE');
  if(publish&&!createStageWmsReleaseStore({env,write:true}))fail('RELEASE_CONFIGURATION');
  if(!Buffer.isBuffer(bytes)||!bytes.length||bytes.length>maxWorkbookBytes||!sha.test(sha256||'')||
    createHash('sha256').update(bytes).digest('hex')!==sha256)fail('WORKBOOK_SCOPE');
  parseOpsmapWmsDispatchExport(bytes,{date,observedAt});
  const evidence=await readStageFreshonWmsWorkbookEvidence({date,env,readJson:await freshonWmsTransport({login,fetchImpl})});
  if(publish){
    return publishStageFreshonWmsDispatchWorkbook({evidence,bytes,date,observedAt,sha256,replaceSha256,env,fetchImpl});
  }
  return verifyStageFreshonWmsDispatchWorkbook({evidence,bytes,date,observedAt,sha256,env});
}

async function freshonWmsTransport({login,fetchImpl}) {
  if(typeof login!=='function')fail('TRANSPORT');
  const {cookie}=await login();
  if(typeof cookie!=='string'||!cookie||/[\r\n]/.test(cookie))fail('SESSION');
  return async (url,options)=>{
    const origin=new URL(sourceUrl).origin;
    const response=await fetchImpl(url,{...options,signal:AbortSignal.timeout(25000),
      headers:{...options.headers,Accept:'application/json',Origin:origin,
        Referer:origin+'/bo/main#/bo/wm/dispatch/LOTMTR005_list',Cookie:cookie}});
    if(response.status!==200||!response.body||
      !/^application\/(?:json|[a-z0-9.+-]+\+json)(?:\s*;|$)/i.test(response.headers.get('content-type')||'')){
      await response.body?.cancel();
      fail('RESPONSE');
    }
    const limit=8*1024*1024;
    if(Number(response.headers.get('content-length'))>limit){
      await response.body.cancel();
      fail('RESPONSE_SIZE');
    }
    const chunks=[];
    let size=0;
    const reader=response.body.getReader();
    try{
      for(;;){
        const {value,done}=await reader.read();
        if(done)break;
        size+=value.byteLength;
        if(size>limit){
          await reader.cancel();
          fail('RESPONSE_SIZE');
        }
        chunks.push(value);
      }
      try{return JSON.parse(Buffer.concat(chunks,size).toString('utf8'));}
      catch{fail('RESPONSE');}
    }finally{reader.releaseLock();}
  };
}

export async function syncStageFreshonWmsDispatch({
  date,observedAt,login,replaceSha256,reconcileExisting=false,env=process.env,fetchImpl=fetch,archiveFetchImpl=fetch,onPilotObservation
}={}) {
  requestScope(date,env);
  if(onPilotObservation&&!isStagePilotEnvironment(env))fail('SCOPE');
  if(env.OPSMAP_STAGE_WMS_FRESHON_JSON_PUBLISH_APPROVED!=='1'||
    !createStageWmsReleaseStore({env,fetchImpl:archiveFetchImpl,write:true}))fail('SCOPE');
  if(typeof observedAt!=='string'||!Number.isFinite(Date.parse(observedAt))||
    replaceSha256!==undefined&&!sha.test(replaceSha256)||
    reconcileExisting&&(replaceSha256!==undefined||env.OPSMAP_STAGE_WMS_NIGHT_SLOT_APPROVED!=='1'))fail('SCOPE');
  let manifest;
  try{manifest=JSON.parse(env.OPSMAP_STAGE_WMS_DISPATCH_EXPORTS_JSON);}catch{fail('SCOPE');}
  if(!manifest||typeof manifest!=='object'||Array.isArray(manifest))fail('SCOPE');
  const releases=createStageWmsReleaseStore({env,fetchImpl:archiveFetchImpl});
  if(!releases)fail('SCOPE');
  const reader=createStageWmsDispatchExportReader({env,fetchImpl:archiveFetchImpl,includeOfficial:false});
  const legacy=Object.hasOwn(manifest,date)?manifest[date]:null;
  const entry=legacy|| (await releases.readIndex()).entries.find(item=>item.date===date);
  // Nightly reconciliation may advance a signed release, including a manual
  // XLSX release, via the same compare-and-swap used by manual corrections.
  const replacement=reconcileExisting&&!legacy&&entry&&Date.parse(observedAt)>Date.parse(entry.observedAt)
    ? entry.sha256 : replaceSha256;
  let readback;
  if(entry){
    if(replacement!==undefined&&(legacy||replacement!==entry.sha256||
      Date.parse(observedAt)<=Date.parse(entry.observedAt)))fail('REPLACEMENT');
    readback=await reader(date);
    if(!readback)fail('ARCHIVE_READBACK');
    if(replacement===undefined&&!onPilotObservation)return {state:'VERIFIED_NOOP',date,sha256:entry.sha256};
  }else if(replacement!==undefined)fail('REPLACEMENT');
  const pinnedDate=Object.keys(manifest).filter(isStageWmsDay).sort().at(-1);
  if(!pinnedDate||!await reader(pinnedDate))fail('ARCHIVE_READBACK');
  const payload=await readFreshonWmsPayload({date,env,readJson:await freshonWmsTransport({login,fetchImpl})});
  if(onPilotObservation){
    if(Array.isArray(payload?.data)&&payload.data.length===0){
      onPilotObservation({date,state:'ZERO_UNCONFIRMED'});
      return {state:'SOURCE_UNAVAILABLE',date};
    }
    const source=collect(payload,date);
    const before=new Map((readback?.vehicles??[]).map(row=>[vehicle(row.vehicle),[row.amount,row.deliveryCount]]));
    const changedRoutes=new Set([...before.keys(),...source.routes.keys()]);
    for(const [route,[amount,count]] of source.routes){
      const previous=before.get(route);
      if(previous?.[0]===amount&&previous[1]===count)changedRoutes.delete(route);
    }
    onPilotObservation({date,state:'LIVE_MIS_VERIFIED',beforeKnown:!!readback,observed:source.routes.size,
      priorRoutes:before.size,changedRoutes:changedRoutes.size,detailRows:source.lines.size,
      deliveryCount:source.count,priorDeliveryCount:readback?.deliveryCount});
    return {state:readback?'VERIFIED_NOOP':'SOURCE_UNAVAILABLE',date};
  }
  if((payload?.status===200||payload?.status==='200')&&Array.isArray(payload.data)&&payload.data.length===0){
    const official=await readVerifiedEmptyWmsOfficialRound({date,observedAt,previousObservedAt:entry?.observedAt,
      env,fetchImpl:archiveFetchImpl});
    if(official)return {state:'VERIFIED_NOOP',date,sha256:official.sha256};
  }
  const bytes=encodeFreshonWmsDispatch(date,collect(payload,date));
  const sha256=createHash('sha256').update(bytes).digest('hex');
  return publishStageWmsDispatchExport({bytes,date,observedAt,sha256,replaceSha256:replacement,env,
    format:FRESHON_JSON_WMS_FORMAT,fetchImpl:archiveFetchImpl});
}
