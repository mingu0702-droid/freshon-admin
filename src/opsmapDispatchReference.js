import {FRESHON_JSON_WMS_SOURCE} from './stageFreshonWmsDispatch.js';
import {officialDay,officialPeriod,verifiedAmountDay} from './opsmapWmsAmountWindow.js';
import { archivedDatedDispatch } from './datedDeliveryContract.js';
import { measureWms, projectOpsmapWmsDispatch, withVerifiedWmsAddresses } from './opsmapWmsDispatchExport.js';
import { WMS_OFFICIAL_ROUND_SOURCE } from './stageWmsOfficialRound.js';
import { DISPATCH_PERIODS, dispatchPeriodDates, projectDispatchPeriodDay } from './opsmapDispatchPeriod.js';
import { assertDeliverySourceObservation } from './snapshotRefreshEvidence.js';
import { coordinateAddressHash } from './opsmap-abc/opsmapAutoCoordinates.js';
import { SYNC_DELIVERY_SOURCES } from './opsmapSyncPolicy.js';
import { mountOpsmapDispatchOverlaps } from './opsmapDispatchOverlaps.js';

const CONTRACT = 'opsmap-dispatch-reference-v1';
const CENTER = 'osan';
const unavailableRoute = () => ({state:'UNAVAILABLE', observedAt:null, rows:[], unassigned:null});
const unavailableAmounts = date => ({state:'UNAVAILABLE', date, observedAt:null, vehicles:[]});
const exportFailures = new Set([
  'WMS_EXPORT_APPROVAL_MISSING','WMS_EXPORT_MANIFEST_INVALID','WMS_EXPORT_DATE_NOT_APPROVED',
  'WMS_EXPORT_WAREHOUSE_INVALID','WMS_EXPORT_MANIFEST_ENTRY_INVALID','WMS_EXPORT_ARCHIVE_REF_INVALID',
  'WMS_EXPORT_ARCHIVE_KEY_INVALID','WMS_EXPORT_ARCHIVE_TOKEN_MISSING','WMS_EXPORT_ARCHIVE_PERMISSION',
  'WMS_EXPORT_ARCHIVE_READ','WMS_EXPORT_ARCHIVE_NOT_FOUND','WMS_EXPORT_ARCHIVE_FORMAT','WMS_EXPORT_ARCHIVE_INTEGRITY','WMS_EXPORT_RELEASE_INDEX_INVALID','WMS_EXPORT_RELEASE_INDEX_UNAVAILABLE',
  'WMS_EXPORT_SECRET_FILE_READ','WMS_EXPORT_ENCODING','WMS_EXPORT_DIGEST','WMS_EXPORT_WORKBOOK_INVALID',
]);
const safeExportFailure = code => code==='WMS_EXPORT_DATE_MISMATCH'?'DATE_MISMATCH':
  exportFailures.has(code)?code:'EXPORT_NOT_VERIFIED';

function exactDay(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10) === value;
}

export function createOpsmapDispatchReferenceReader({getPublication, readAmounts, readPostcodes, preparePostcodes, readWmsExport, readDated,
  readRetainedDated, retainedDatedDates, readCurrentRegistry, officialBuildings, getArchivedCoordinates}) {
  const modelCache=new Map();
  // 준비 중인 작업만 공유한다. 게시 세대와 실제 주소 일치는 조회 때 다시 확인한다.
  let postalFlight;
  function startPostalPreparation(generation,timing) {
    if(postalFlight?.generation===generation)return postalFlight.task;
    const entry={generation};
    entry.task=measureWms(timing,'wmsPostalPrepare',()=>preparePostcodes(generation))
      .then(()=>true,()=>false).finally(()=>{if(postalFlight===entry)postalFlight=null;});
    postalFlight=entry;
    return entry.task;
  }
  const dayExport=(date,timing,prefetchEvidence=false,officialView=false)=>readWmsExport?.(date,timing,modelCache.get(date)?.export,prefetchEvidence,officialView);
  async function withPostcodes(rows,publication,overlap) {
    const codes=[...new Set(rows.filter(row=>row.addressMatches).map(row=>row.customerCode))];
    if(codes.length&&overlap?.postalReady&&!(await overlap.postalReady))return null;
    return codes.length&&readPostcodes
      ? await Promise.resolve().then(()=>readPostcodes(codes,publication?.postalGeneration)).catch(()=>null)
      : null;
  }

  async function projectRecords(records,publication,includeCompleted,overlap) {
    const scoped=[...records.values()];
    const postcodes=await withPostcodes(scoped,publication,overlap);
    const rows=scoped.map(({store,addressMatches,delivered,historical,deliveryAddressHash,...row})=>{
      const located=addressMatches&&store.hasPoint===true&&Number.isFinite(store.lat)&&Number.isFinite(store.lng);
      return {...row,postalCode:addressMatches?postcodes?.get(row.customerCode)??null:null,
        ...(located&&typeof store.address==='string'&&store.address.trim()?{address:store.address}:{}),
        ...(!located&&!historical&&{coordinateReason:addressMatches?'REGISTRY_COORDINATE_UNVERIFIED':!store?'REGISTRY_CUSTOMER_NOT_FOUND':'DELIVERY_ADDRESS_UNVERIFIED'}),
        lat:located?store.lat:null,lng:located?store.lng:null,coordinateVerified:Boolean(located||historical),
        ...(!located&&historical)};
    });
    return {rows,...(includeCompleted?{completedRows:rows.filter((_,index)=>scoped[index].delivered)}:{})};
  }

  async function confirmedRoute(date,publication,reader,includeCompleted,overlap) {
    const value=await reader(date);
    if (value?.date!==date||value.centerScope!==CENTER||!['LIVE_VERIFIED','STALE_VERIFIED'].includes(value.sourceReadState)||
        !Array.isArray(value.vehicles)) return null;
    assertDeliverySourceObservation(value.sourceObservation,date);
    const records=new Map();
    for (const {vehicle,stops} of value.vehicles) {
      if (vehicle==='미확인'||!vehicle) continue;
      for (const {customerCode,customerName,address,appRecorded} of stops) {
        const addressHash=coordinateAddressHash(address);
        const store=publication?.registry?.get(customerCode);
        const key=vehicle+'|'+customerCode;
        const prior=records.get(key);
        const addressMatches=Boolean(addressHash&&store?.addressHash===addressHash&&(prior?.addressMatches??true));
        records.set(key,{vehicle,customerCode,customerName:customerName||store?.name||customerCode,store,addressMatches,
          delivered:appRecorded===true||prior?.delivered===true});
      }
    }
    return {state:'VERIFIED',source:'DATED_DELIVERY_SOURCE',observedAt:value.generatedAt,unassigned:value.sourceObservation.unassignedRows,
      ...await projectRecords(records,publication,includeCompleted,overlap)};
  }

  async function archivedRoute(date,publication,includeCompleted,overlap) {
    const archive=await Promise.resolve().then(()=>publication?.readDay?.(date)).catch(()=>null);
    if (archive?.date!==date||archive.planningOnly) return unavailableRoute();
    const evidence=Array.isArray(archive.dispatch?.sources)?archivedDatedDispatch(archive,{
      center:CENTER,generation:publication.generation,sourceRunId:publication.runId,
      publishedAt:publication.publishedAt,lastSuccessAt:publication.observedAt?.(date),error:null}):null;
    const complete=evidence?.sourceComplete===true&&evidence.scopeComplete===true;
    const addresses=new Map((complete?archive.tasks:archive.visits??[]).map(([id,,,,addressHash])=>[id,addressHash]));
    const archiveSourceIds=!complete&&Array.isArray(archive.dispatch?.events)&&Array.isArray(archive.tasks)
      ? new Map(archive.tasks.map(([id],index)=>[id,archive.dispatch.events[index]?.[0]])) : null;
    const observed=complete?evidence.rows:(archive.visits??[]).flatMap(([deliveryId,customerCode,vehicle,center])=>
      center===CENTER&&(!archiveSourceIds||archiveSourceIds.get(deliveryId)===SYNC_DELIVERY_SOURCES[CENTER])
        ?[{deliveryId,customerCode,vehicle,state:'COMPLETED'}]:[]);
    if (!complete&&!observed.length) return unavailableRoute();
    const archivedCoordinates=complete?getArchivedCoordinates?.():null;
    const records=new Map();
    for (const row of observed) {
      if (row.state==='CANCELLED'||!row.vehicle||!/^[A-Z]\d{1,20}$/.test(row.customerCode)) continue;
      const key=row.vehicle+'|'+row.customerCode;
      const store=publication.registry?.get(row.customerCode);
      const knownHash=complete||archive.tasks?store?.addressHash:store?.matchHash;
      const prior=records.get(key);
      const addressHash=addresses.get(row.deliveryId);
      const addressMatches=Boolean(knownHash&&addressHash===knownHash&&(prior?.addressMatches??true));
      const deliveryAddressHash=prior&&prior.deliveryAddressHash!==addressHash?null:addressHash;
      const historical=deliveryAddressHash&&row.customerCode!=='S191541'&&!publication.protectedCoordinates?.has(row.customerCode)&&
        store?.coordinateSource!=='MANUAL_PIN'&&store?.proof?.coordinateSource!=='MANUAL_PIN'
        ? archivedCoordinates?.get(row.customerCode,deliveryAddressHash,date) : null;
      records.set(key,{vehicle:row.vehicle,customerCode:row.customerCode,customerName:store?.name??row.customerCode,store,addressMatches,
        deliveryAddressHash,historical,delivered:row.state==='COMPLETED'||prior?.delivered===true});
    }
    return {state:complete?'VERIFIED':'PARTIAL',observedAt:publication.observedAt?.(date)??null,publishedAt:publication.publishedAt??null,
      source:complete?'PUBLISHED_DELIVERY_ARCHIVE':'PUBLISHED_COMPLETED_OBSERVATIONS',unassigned:complete?evidence.source.unassigned:null,
      ...await projectRecords(records,publication,includeCompleted,overlap),
      ...(includeCompleted?{completedCoverage:complete?'VERIFIED':'PARTIAL'}:{})};
  }

  async function projectWmsDay(date,verifiedExport,publication,includeCompleted,timing,overlap) {
    let wms=verifiedExport;
    const archivedCoordinates=getArchivedCoordinates?.()??null;
    const missingVerifiedPoint=Boolean(publication?.registry&&wms.source===WMS_OFFICIAL_ROUND_SOURCE&&wms.sourceComplete===true&&
      wms.vehicles.some(({vehicle,details})=>vehicle!=='미배정'&&details.some(row=>{
        const stored=publication.registry.get(row.customerCode);
        return stored?.hasPoint!==true||stored.center!==CENTER||stored.addressHash!==row.addressHash;
      })));
    const canRecover=readCurrentRegistry&&missingVerifiedPoint;
    const supplemental=publication?.registry&&wms.source===WMS_OFFICIAL_ROUND_SOURCE&&readWmsExport.addressEvidence&&
      (missingVerifiedPoint&&(canRecover||archivedCoordinates)||
        wms.vehicles.some(({vehicle,details})=>vehicle!=='미배정'&&details.some(row=>!row.addressHash)));
    const [addressEvidence,currentRegistry]=await Promise.all([
      supplemental?measureWms(timing,'wmsAddressEvidence',()=>readWmsExport.addressEvidence(date,timing,modelCache.get(date)?.addressEvidence,verifiedExport,overlap)).catch(()=>undefined):undefined,
      canRecover?measureWms(timing,'wmsCoordinateRegistry',readCurrentRegistry).catch(()=>null):null
    ]);
    const registryVersion=currentRegistry?.ref?.version??null;
    const cacheable=!includeCompleted&&publication?.registry&&publication.generation&&(!supplemental||addressEvidence!==undefined);
    const samePublication=active=>active?.generation===publication?.generation&&active?.postalGeneration===publication?.postalGeneration&&
      active?.registry===publication?.registry&&active?.protectedCoordinates===publication?.protectedCoordinates;
    const cached=modelCache.get(date);
    if(cacheable&&samePublication(getPublication())&&cached?.export===verifiedExport&&cached.addressEvidence===addressEvidence&&
        cached.registryVersion===registryVersion&&cached.archivedCoordinates===archivedCoordinates&&cached.protectedCoordinates===publication.protectedCoordinates&&
        cached.registry===publication.registry&&cached.generation===publication.generation&&cached.postalGeneration===publication.postalGeneration) {
      const reused=await measureWms(timing,'wmsModelReuse',()=>cached.task);
      if(samePublication(getPublication()))return reused.result;
    }
    const entry={export:verifiedExport,addressEvidence,registryVersion,archivedCoordinates,registry:publication?.registry,
      protectedCoordinates:publication?.protectedCoordinates,
      generation:publication?.generation,postalGeneration:publication?.postalGeneration};
    entry.task=Promise.resolve().then(async()=>{
      if(supplemental)wms=await measureWms(timing,'wmsProject',()=>withVerifiedWmsAddresses(wms,addressEvidence));
      const codes=await measureWms(timing,'wmsProject',()=>[...new Set(wms.vehicles.flatMap(({details})=>details.filter(row=>
        row.addressHash&&publication?.registry?.get(row.customerCode)?.addressHash===row.addressHash).map(row=>row.customerCode)))]);
      const needsPostcodes=codes.length>0&&readPostcodes&&publication?.postalGeneration;
      const postcodes=needsPostcodes
        ? await measureWms(timing,'wmsPostcodes',async()=>{
            // Never retry a failed prepare in this request. Successful preparation
            // still requires the normal release and address checks at projection.
            if(overlap?.postalReady && !(await measureWms(timing,'wmsPostalWait',()=>overlap.postalReady)))return null;
            return readPostcodes(codes,publication.postalGeneration,timing);
          }).catch(()=>null)
        : null;
      let completion;
      if(includeCompleted){
        completion=await archivedRoute(date,publication,true);
        if((!completion.completedRows||completion.completedCoverage==='PARTIAL'&&!completion.completedRows.length)&&readRetainedDated) {
          completion=await confirmedRoute(date,publication,readRetainedDated,true).catch(()=>null);
        }
      }
      const matching=samePublication(getPublication());
      const projected=await measureWms(timing,'wmsProject',()=>projectOpsmapWmsDispatch(wms,matching?publication?.registry:null,
        matching?postcodes??undefined:undefined,matching?{currentRegistry,officialBuildings,archivedCoordinates,
          isManualProtected:code=>publication?.protectedCoordinates?.has(code)}:undefined));
      if(matching&&completion?.completedRows){
        projected.route.completedRows=completion.completedRows;
        projected.route.completedCoverage=completion.completedCoverage??'VERIFIED';
      }
      if(!matching)projected.route.projectionFailure='PROJECTION_PUBLICATION_CHANGED';
      else if(projected.route.rows.length&&!projected.route.rows.some(row=>row.coordinateVerified)) {
        projected.route.projectionFailure='PROJECTION_NO_VERIFIED_COORDINATES';
      }
      return {result:{contract:CONTRACT,...projected},retain:matching&&(!needsPostcodes||postcodes instanceof Map)};
    });
    if(cacheable&&samePublication(getPublication())){
      modelCache.delete(date);
      if(modelCache.size>=3)modelCache.delete(modelCache.keys().next().value);
      modelCache.set(date,entry);
      const discard=()=>{if(modelCache.get(date)===entry)modelCache.delete(date);};
      entry.task.then(({retain})=>{if(!retain)discard();},discard);
    }
    return (await entry.task).result;
  }

  async function read(date,publication=getPublication(),allowSource=false,includeCompleted=false,archiveOnly=false,timing,mapDay=false) {
    let wmsFailure = null;
    const overlap=mapDay&&publication?.registry&&readCurrentRegistry&&!modelCache.has(date)?{}:null;
    if(overlap&&preparePostcodes&&readPostcodes&&publication.postalGeneration&&publication.registry.size){
      overlap.preparePostcodes=()=>{
        overlap.postalReady??=startPostalPreparation(publication.postalGeneration,timing);
      };
      // 당일 지도에 필요한 동일 게시본의 우편번호 준비만 색인 읽기와 겹친다.
      // 게시된 오산 자료가 없는 날짜는 종전대로 공식 색인 검증 후에만 준비한다.
      if(publication.generation&&Array.isArray(publication.dispatchDates)&&publication.dispatchDates.includes(date)&&
          publication.observedAt?.(date)&&readWmsExport)overlap.preparePostcodes();
    }
    const wms = await measureWms(timing,'wmsExport',()=>dayExport(date,timing,overlap,mapDay||includeCompleted||archiveOnly)).catch(error=>{
      wmsFailure = safeExportFailure(error?.code);
      return null;
    });
    if (!wms && !wmsFailure) {
      const failure=readWmsExport?.configurationFailure?.(date);
      if (failure) wmsFailure=safeExportFailure(failure);
    }
    let projectionFailure = null;
    if (wms?.date===date && wms.center===CENTER) try {
      return await projectWmsDay(date,wms,publication,includeCompleted,timing,overlap);
    } catch {
      projectionFailure='PROJECTION_FAILED';
      // A registry/projection error can still leave verified amounts intact.
      try {
        const projected=projectOpsmapWmsDispatch(wms,null);
        return {contract:CONTRACT,...projected,route:{...projected.route,projectionFailure}};
      } catch { /* Existing verified dispatch and amount sources remain available below. */ }
    } else if (wms) wmsFailure=wms.date!==date?'DATE_MISMATCH':'WMS_EXPORT_WAREHOUSE_INVALID';
    if(archiveOnly)return {contract:CONTRACT,date,center:CENTER,
      route:{...unavailableRoute(),...(projectionFailure?{projectionFailure}:{})},
      amounts:{...unavailableAmounts(date),...(wmsFailure?{exportFailure:wmsFailure}:{})}};
    const amountsRead = Promise.resolve().then(() => readAmounts?.(date)).catch(() => null);
    let route=await measureWms(timing,'wmsDeliveryArchive',()=>archivedRoute(date,publication,includeCompleted,overlap));
    if (route.state!=='VERIFIED'&&readRetainedDated) {
      route=await measureWms(timing,'wmsRetainedDated',()=>confirmedRoute(date,publication,readRetainedDated,includeCompleted,overlap)).catch(()=>null)||route;
    }
    if (route.state!=='VERIFIED'&&allowSource&&readDated) {
      route=await measureWms(timing,'wmsLiveDated',()=>confirmedRoute(date,publication,readDated,includeCompleted)).catch(()=>null)||route;
    }
    const amounts = await amountsRead;
    return {contract:CONTRACT,date,center:CENTER,
      route:{...(publication && getPublication()?.generation !== publication.generation ? unavailableRoute() : route),
        ...(projectionFailure?{projectionFailure}:{})},
      amounts:{...(amounts?.date===date ? amounts : unavailableAmounts(date)), ...(wmsFailure?{exportFailure:wmsFailure}:{})}};
  }
  read.dayExport=dayExport;
  read.officialCalendar=()=>readWmsExport?.officialCalendar?.(true)??null;
  let requestedDate,preparing,attemptedDate;
  // 공동 게시본만 준비한다. 실제 날짜 API는 기존 인증 및 서명·버전 검증을 거친다.
  read.prepareToday=async(today,capacity,report)=>{
    const date=today();
    if(preparing||attemptedDate===date||requestedDate===date||modelCache.has(date)||
        !readWmsExport?.officialCalendar||!readWmsExport.expirePreparedIndexes)return;
    preparing=true;
    const timing={},start=performance.now();
    let state='SKIPPED',began=false;
    try{
      const publication=getPublication();
      if(!publication?.generation||!publication.registry?.size||!publication.postalGeneration||
          !await capacity()||today()!==date||requestedDate===date)return;
      attemptedDate=date;
      began=true;
      const calendar=await measureWms(timing,'wmsCalendar',()=>read.officialCalendar());
      const entry=calendar?.get(date);
      if(!entry||requestedDate===date||today()!==date||!await capacity())return;
      // archiveOnly prevents a missing export from falling through to a live or dated source.
      const day=await read(date,publication,false,false,true,timing,true);
      state=verifiedAmountDay(day,entry)&&!day.route.projectionFailure?'VERIFIED':'UNVERIFIED';
    }catch{state='UNAVAILABLE';}
    finally{
      preparing=false;
      if(began){
        readWmsExport.expirePreparedIndexes();
        report?.({state,elapsedMs:Math.round(performance.now()-start),timing});
      }
    }
  };
  read.day=(date,timing)=>{
    requestedDate=date;
    if(preparing&&attemptedDate===date)readWmsExport.expirePreparedIndexes();
    return read(date,getPublication(),false,false,false,timing,true);
  };
  read.dated=(date,timing)=>read(date,getPublication(),true,false,false,timing);
  read.archiveOnly=(date,timing)=>read(date,getPublication(),false,false,true,timing);

  const dayJobs=new Map();
  function periodDay(date,publication,release) {
    const key=[publication?.generation,date,release?.sha256,release?.observedAt].join('|');
    const cached=dayJobs.get(key);
    const archivedCoordinates=getArchivedCoordinates?.()??null;
    if (cached&&cached.archivedCoordinates===archivedCoordinates&&cached.until>Date.now()) return cached.promise;
    if (dayJobs.size>=180) dayJobs.delete(dayJobs.keys().next().value);
    const promise=read(date,publication,false,true).then(day=>({
      ...projectDispatchPeriodDay(day),amountObservedAt:verifiedAmountDay(day,release)?day.amounts.observedAt:null
    }));
    const entry={until:Date.now()+60_000,promise,archivedCoordinates};
    dayJobs.set(key,entry);
    const expire=()=>{if (dayJobs.get(key)===entry) dayJobs.delete(key);};
    promise.then(result=>{if(result.state!=='VERIFIED'&&!result.completed) expire();},expire);
    return promise;
  }
  read.period=async (end,days,asOf=end)=>{
    const calendar=await read.officialCalendar();
    const publication=getPublication();
    const dates=dispatchPeriodDates(end,days);
    const indexed=Array.isArray(publication?.dispatchDates)?new Set(publication.dispatchDates):null;
    const exports=new Set(await readWmsExport?.availableDates?.()??readWmsExport?.dates??[]);
    const retained=new Set(retainedDatedDates?.()??[]);
    const latest=await Promise.resolve().then(()=>readAmounts?.latest?.()).catch(()=>null);
    const result=dates.map(date=>({date,state:'UNAVAILABLE'}));
    const eligible=dates.map((date,index)=>({date,index})).filter(({date})=>
      exports.has(date)||retained.has(date)||latest?.date===date||Boolean(publication?.readDay&&(!indexed||indexed.has(date))));
    let position=0;
    await Promise.all(Array.from({length:Math.min(eligible.length,3)},async ()=>{
      while (position<eligible.length) {
        const {date,index}=eligible[position++];
        result[index]=await periodDay(date,publication,calendar?.get(date));
      }
    }));
    if (getPublication()?.generation!==publication?.generation) throw Error('DISPATCH_PERIOD_PUBLICATION_CHANGED');
    const period={contract:'opsmap-dispatch-period-v1',center:CENTER,end,days,start:dates[0],dates:result};
    return officialPeriod(period,calendar,await read.officialCalendar(),asOf);
  };
  return read;
}

export function mountOpsmapDispatchReference(app,{requireStaff, read, readOverlaps, today, onDay}) {
  if(readOverlaps)mountOpsmapDispatchOverlaps(app,{requireStaff,read:readOverlaps,today});
  // The staff entry gate already requires an active session at entry and wraps
  // every response in a fresh check. An independent mount still needs both.
  const withDayStaff=(req,res,next)=>res.locals.staffReadResponseGuard===true?next():requireStaff(req,res,next);
  app.get('/api/map-phase2b/private/dispatch-reference-day',withDayStaff,async (req,res) => {
    res.set('Cache-Control','private, no-store').vary('Cookie');
    const {date,source} = req.query;
    const current=today();
    const tomorrow=new Date(Date.parse(current)+86400_000).toISOString().slice(0,10);
    if (!exactDay(date)||date>tomorrow||date===tomorrow&&typeof read.archiveOnly!=='function'||
        source!==undefined&&(source!=='dated'||date>=current)||
        Object.keys(req.query).some(key=>key!=='date'&&key!=='source')) {
      return res.status(400).json({error:'DISPATCH_REFERENCE_DATE_INVALID'});
    }
    try {
      const timing=res.locals.staffTiming;
      const day = await (date===tomorrow?read.archiveOnly(date,timing):source==='dated'&&read.dated?read.dated(date,timing):
        read.day?read.day(date,timing):read(date));
      const calendar=await read.officialCalendar?.();
      let result=officialDay(day,calendar,current);
      // 요청 도중 서명된 공식 회차가 도착했을 때만 한 차례 보관본 전체를 다시 검증한다.
      // 이전 배차에 금액을 붙이지 않고 새 회차의 배차와 금액을 함께 교체한다.
      const entry=calendar?.get(date);
      if(!source&&day?.date===date&&day.center===CENTER&&day.route?.state==='VERIFIED'&&
          day.route.source===FRESHON_JSON_WMS_SOURCE&&day.amounts?.state==='VERIFIED'&&
          Date.parse(entry?.observedAt)>=Date.parse(day.route.observedAt)&&
          !res.destroyed&&!res.writableEnded&&typeof read.archiveOnly==='function'){
        try{
          const next=await read.archiveOnly(date,timing);
          const after=(await read.officialCalendar())?.get(date);
          if(next?.date===date&&after?.sha256&&after.sha256===entry.sha256&&
              after.observedAt===entry.observedAt&&verifiedAmountDay(next,after))
            result=officialDay(next,calendar,current);
        }catch{/* 배차는 유지하고 검증되지 않은 금액은 계속 보류한다. */}
      }
      if (res.destroyed || res.writableEnded) return;
      return withDayStaff(req,res,()=>{
        onDay?.(result);
        return res.json(result);
      });
    } catch {
      if (res.destroyed || res.writableEnded) return;
      return withDayStaff(req,res,()=>res.status(503).json({error:'DISPATCH_REFERENCE_UNAVAILABLE'}));
    }
  });
  app.get('/api/map-phase2b/private/dispatch-reference-period',requireStaff,async (req,res)=>{
    res.set('Cache-Control','private, no-store').vary('Cookie');
    const {end,days}=req.query;
    if (!exactDay(end)||end>today()||typeof days!=='string'||!DISPATCH_PERIODS.some(period=>String(period)===days)||
        Object.keys(req.query).length!==2) return res.status(400).json({error:'DISPATCH_REFERENCE_PERIOD_INVALID'});
    try {
      const result=await read.period(end,Number(days),today());
      if (res.destroyed||res.writableEnded) return;
      return requireStaff(req,res,()=>res.json(result));
    } catch {
      if (res.destroyed||res.writableEnded) return;
      return requireStaff(req,res,()=>res.status(503).json({error:'DISPATCH_REFERENCE_PERIOD_UNAVAILABLE'}));
    }
  });
}
