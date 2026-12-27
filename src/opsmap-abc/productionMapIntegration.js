// Production integration of the verified Stage lookup/auth routes only.
// Existing collector, Snapshot worker, ETA, route planner and data sources stay in server.js.
import express from 'express';
import compression from 'compression';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createMapStaffAuth} from './mapStaffAuth.js';
import {mountMapStaffEntryGate} from './mapStaffEntryGate.js';
import {staffLatency,addStaffTiming,addHubReadTiming} from './staffLatency.js';
import {staffCustomerDetail,staffStoreDetail} from './mapStaffDetail.js';
import {mountCurrentCustomerDetailRoute,createPendingStoreReads} from './currentCustomerDetailRoute.js';
import {validatePeriod,selectPeriodStores,compactPeriodStores,readStaffDriverHistory} from './mapPeriod.js';
import {mapReadFailure} from './mapReadFailure.js';
import {historyDeadline} from './readDeadline.js';
import {sendStaffHistoryTransfer} from './staffHistoryTransfer.js';
import {createStageReadModel,stageReadModelPending} from './stageReadModel.js';
import {publicResponse,publicCustomerDetail,publicMapValue,securityAudit} from './phase2bSecurity.js';
import {callHub as verifiedHubRead,hubRequestProfile} from './phase2bHubReadClient.js';
import {createPhase2bReadCache} from './phase2bReadCache.js';
import {readPaginatedDatedAssignments} from './phase2bAssignments.js';
import {dailyAssignmentContract,datedSourceFailure} from '../opsmapDailyServer.js';
import {createDailyRetainedStore} from '../opsmapDailyRetained.js';
import {mountMapDataFreshness} from './mapDataFreshness.js';
import {createCoordinateSupplement} from './mapCoordinateSupplement.js';
import {mountHybridMapReadApi} from './hybridMapRouter.js';
import {createPublishedDayPageReader} from './hybridDayIndex.js';
import {createRollingHubIo} from './rollingHubIo.js';
import {createPrivateDetailCache,loadEncryptedPrivateSnapshot} from './privateDetailCache.js';
import {createRoadRouteService,mountRoadRouteRoutes} from './roadRouteService.js';
import {createPreparedCustomerDetailReader} from './preparedCustomerDetails.js';
import {createHubRoadBudget} from './hubRoadBudget.js';
import {createKakaoCoordinateConnection,mountKakaoCoordinateConnection} from './kakaoCoordinateConnection.js';
import {REGISTERED_OSAN_CENTER,REGIONAL_CAMPS} from './centerSettings.js';
import {assertDeliverySourceObservation} from '../snapshotRefreshEvidence.js';
import {officialAddressKey} from '../opsmapOfficialAddressLookup.js';
import {coordinateAddressHash} from './opsmapAutoCoordinates.js';

function datedStopCoordinates(stop, point) {
  const saved = point.coordinateSource === 'ADDRESS_REPRESENTATIVE' || point.coordinateSource === 'BUILDING_VERIFIED';
  if (Number.isFinite(stop.lat) && Number.isFinite(stop.lng)) return {lat:stop.lat,lng:stop.lng};
  const address = stop.address || stop.customerAddress || stop.basicAddress;
  const hash = coordinateAddressHash(address);
  const key = officialAddressKey(address);
  const matches = hash && hash === (point.originalAddressHash || point.addressHash) ||
    key && key === officialAddressKey(point.address);
  if (!matches || point.lat == null || point.lng == null) return {lat:null,lng:null};
  return {lat:point.lat,lng:point.lng,coordinateStatus:saved?'CONFIRMED':point.coordinateStatus,coordinateSource:point.coordinateSource,
    coordinateAccuracy:point.coordinateAccuracy,coordinateEvidence:point.coordinateEvidence,
    originalAddressHash:point.originalAddressHash};
}

function registeredOsanCenter(setting){
  if(typeof setting!=='string'||setting.length>2048)return null;
  let row;
  try{row=JSON.parse(setting);}catch{return null;}
  if(row?.verified!==true||(row.id!==undefined&&row.id!=='osan')||!Number.isFinite(row.lat)||row.lat<33||row.lat>39.5||
    !Number.isFinite(row.lng)||row.lng<124||row.lng>132||
    typeof row.sourceVersion!=='string'||!/^[A-Za-z0-9._:-]{1,128}$/.test(row.sourceVersion))return null;
  const address=typeof row.address==='string'?row.address.trim():'';
  return {id:'osan',verified:true,sourceVersion:row.sourceVersion,lat:row.lat,lng:row.lng,address:address.slice(0,200)};
}

export function mountProductionMapApi(app,{
  previewEnabled,requireView,readPhase2bSnapshot,getSnapshotMemory,phase2bKstDate,phase2bDispatchDate,
  normalizeCell,normalizeDateValue,phase2bSnapshotMeta,phase2bTodayStatus,
  callHub=verifiedHubRead,authOptions={},secret=process.env.HUB_API_SECRET,
  publicDir,getSnapshotWorkerState=()=>({}),readBaseVehicleMaster,sharedReadModel,sharedCoordinateSupplement,sharedBaseCache,
  hybridEnabled=()=>process.env.MAP_HYBRID_90DAY_ENABLED==='true',hybridReadIndexedDay,hybridUiReadiness,hybridReadDateCatalog,hybridReadDatePage,hybridReadVerifiedDayText,hybridStoredIoEnabled=false,hubPublicationCutover=null,
  mountPrivateExtensions,getShadowCoverageState,shadowCoverageFormat,getLocalDataEvidence,readRecordedRoadRoute,roadRouteService,roadRouteBudget,readStoredStaffHistory,isStaffHistoryCenterUnsupported,addressLookupService,externalBatchAddressApproved=false,readObservedStoreAddress,readApprovedCoordinateSearch,readArchivedAssignments,readStageStoreDetail,readFreshonCurrentDetail
}){
  const mapStaff=createMapStaffAuth(authOptions);
  const env=authOptions.env||process.env;
  const osanCenter=env.OPSMAP_VERIFIED_OSAN_CENTER_JSON===undefined
    ? REGISTERED_OSAN_CENTER
    : registeredOsanCenter(env.OPSMAP_VERIFIED_OSAN_CENTER_JSON);
  addressLookupService??=createKakaoCoordinateConnection({env});
  const preparedCustomerDetails=createPreparedCustomerDetailReader({callHub});
  if(roadRouteBudget===undefined)roadRouteBudget=createHubRoadBudget({callHub}); // Explicit null requires a separately configured backend.
  const privateCacheEnabled=env.OPSMAP_PRIVATE_DETAIL_CACHE_ENABLED==='1';
  const privateDetails=privateCacheEnabled
    ? createPrivateDetailCache({freshMs:60000,maxStaleMs:Math.min(86400000,Math.max(60000,Number(env.OPSMAP_PRIVATE_DETAIL_MAX_AGE_MS)||3600000)),maxEntries:512})
    : {get:async(_identity,{loader})=>{const loaded=await loader();return {value:loaded.value,meta:{cache:'DISABLED'}};}};
  const privateSnapshotReady=privateCacheEnabled
    ? loadEncryptedPrivateSnapshot({env,appRoot:publicDir?path.resolve(publicDir,'..'):process.cwd(),cache:privateDetails,normalize:staffCustomerDetail})
      .catch(error=>({loaded:false,reason:/^PRIVATE_CACHE_[A-Z_]+$/.test(error.code||'')?error.code:'PRIVATE_CACHE_UNAVAILABLE'}))
    : Promise.resolve({loaded:false,reason:'PRIVATE_CACHE_DISABLED'});
  const stageReadModelEnabled=true;
  const stageReadModel=sharedReadModel||createStageReadModel({secret,publicPeriodCacheEntries:1});
  const phase2bAssignmentCache=createPhase2bReadCache({name:'assignments',ttlMs:60000,staleMs:0,maxEntries:8,maxBytes:12*1024*1024});
  const datedRetained=createDailyRetainedStore({directory:env.OPSMAP_DAILY_RETAINED_DIR,secret:env.MAP_STAFF_SESSION_SECRET});
  const verifiedDaily=new Map(), restoreReads=new Map(), coordinateIndexes=new WeakMap();
  function keepVerifiedDaily(value){const date=value.meta.date;verifiedDaily.delete(date);verifiedDaily.set(date,value);while(verifiedDaily.size>4)verifiedDaily.delete(verifiedDaily.keys().next().value);}
  const datedPoints=snapshot=>{
    const rows=snapshot?.rows;
    if(!Array.isArray(rows))return new Map();
    if(!coordinateIndexes.has(rows))coordinateIndexes.set(rows,new Map(rows.map(row=>[String(row.customerCode||row.code),row])));
    return coordinateIndexes.get(rows);
  };
  const phase2bDatedAssignmentCache=createPhase2bReadCache({name:'datedAssignments',ttlMs:600000,staleMs:0,maxEntries:16,maxBytes:24*1024*1024});
  const stageOnly=env.OPSMAP_STAGE_VERIFY_ONLY==='1';
  const requireStageRead=(req,res,next)=>stageOnly && mapStaff.isSessionCurrent(req,res.locals.staffSession?.key)
    ? next() : mapStaff.requireStaff(req,res,next);
  app.use((req,res,next)=>staffLatency(req,res,next,{stageSearch:stageOnly}));
  app.use('/api/map-phase2b/auth',securityAudit,mapStaff.router);
  mountMapStaffEntryGate(app,mapStaff.requireStaff,{isInlineSessionCurrent:stageOnly ? mapStaff.isSessionCurrent : undefined});
  app.use('/api/map-phase2b/private/driver-history',(req,res,next)=>historyDeadline(req,res,next,{milliseconds:readStoredStaffHistory?20000:5000}));
  // The entry gate authenticates these reads on ingress and again on response.
  app.use('/api/map-phase2b/private',(req,res,next)=>{
    // Same-request check only. The entry gate owns both durable reads.
    if(req.method==='GET'&&['/customer-detail','/customer-current-detail'].includes(req.path)&&
        res.locals.staffReadResponseGuard===true&&res.locals.sensitiveAuthenticated===true&&
        mapStaff.isSessionCurrent(req,res.locals.staffSession?.key))return next();
    if(req.method==='POST'&&req.path==='/customer-search/targeted'&&res.locals.staffReadResponseGuard===true)return next();
    if(req.method==='GET'&&['/driver-history','/dispatch-reference-day','/dispatch-reference-overlaps'].includes(req.path)&&
        res.locals.staffReadResponseGuard===true)return next();
    return stageOnly&&
    (req.path==='/stage-address-evidence'||req.path==='/shadow-coverage/point'||req.path==='/map-sdk-config'&&req.query.sdkOnly==='1'||
      (req.method==='GET'&&/^\/shadow-coverage\/postal\/(?:view|geometry|bootstrap|point|search|dispatch-density)$/.test(req.path))||
      (req.method==='GET'&&['/dated-delivery','/manual-pins/projection'].includes(req.path))||(req.method==='POST'&&req.path==='/address-lookup'))
    ? requireStageRead(req,res,next) : mapStaff.requireStaff(req,res,next);
  });
  const pendingStoreReads=createPendingStoreReads();
  mountCurrentCustomerDetailRoute(app,{requireStaff:mapStaff.requireStaff,previewEnabled,callHub,env,pendingStoreReads,readFreshonCurrentDetail});
  app.get('/api/map-phase2b/private/map-sdk-config',async(req,res)=>{
    const javascriptKey=String(env.KAKAO_MAP_JAVASCRIPT_KEY||'').trim();
    const coverageState=getShadowCoverageState?.();
    const coverage=coverageState?{shadowCoverageEnabled:coverageState==='ready',shadowCoverageRestoring:coverageState==='restoring',
      ...(shadowCoverageFormat==='postal'?{shadowCoverageFormat}:{})}:{};
    if(!/^[a-f0-9]{32}$/i.test(javascriptKey))return res.status(503).set('Cache-Control','private, no-store').json({error:'MAP_JAVASCRIPT_KEY_UNCONFIGURED',...coverage});
    const sdkOnly = req.query.sdkOnly === '1';
    const lookup = sdkOnly ? null : await addressLookupService.status();
    const allowExternalBatchAddressLookup = externalBatchAddressApproved===true && lookup?.enabled===true &&
      (lookup.providerQuota===true || Number.isSafeInteger(lookup.dailyUsed) && lookup.dailyUsed>=0 &&
       lookup.dailyUsed<lookup.dailyLimit);
    const driverContactEnabled = env.OPSMAP_DRIVER_CONTACT_ENABLED==='1';
    const driverContactCenter = driverContactEnabled && stageOnly ? env.OPSMAP_STAGE_DRIVER_SHEET_CENTER : null;
    const respond=()=>res.set('Cache-Control','private, no-store').json({javascriptKey,...coverage,centers:osanCenter?[osanCenter,...REGIONAL_CAMPS]:REGIONAL_CAMPS,driverContactEnabled,
      ...(driverContactCenter?{driverContactCenter}:{}),allowIndependentAddressLookup:lookup?.independentEnabled===true,
      allowExternalAddressLookup:lookup?.enabled===true,allowExternalBatchAddressLookup,
      supportsPipelinedAddressLookup:allowExternalBatchAddressLookup,
      supportsAreaAddressBatch:stageOnly&&allowExternalBatchAddressLookup,
      allowExternalPlaceLookup:lookup?.keywordEnabled===true,addressLookupReason:lookup?.reason||null,addressLookupPending:sdkOnly,addressLookupRetention:'REQUEST_ONLY',addressLookupServerProxy:true});
    if(sdkOnly&&stageOnly){
      if(!mapStaff.isSessionCurrent(req,res.locals.staffSession?.key))return res.status(401).json({error:'STAFF_LOGIN_REQUIRED'});
      res.locals.stageInlineStaffResponse=true;
      return respond();
    }
    return mapStaff.requireStaff(req,res,respond);
  });
  // The entry gate checks the durable session before and after the address lookup.
  // Its inner route can reuse the same request's session and still check revocation.
  mountKakaoCoordinateConnection({app,requireStaff:requireStageRead,isSessionCurrent:mapStaff.isSessionCurrent,service:addressLookupService,jsonBody:express.json({limit:'4kb'}),allowAreaBatch:stageOnly&&externalBatchAddressApproved===true,origin:env.MAP_STAFF_ORIGIN||env.RENDER_EXTERNAL_URL});
  app.get('/api/map-phase2b/private/address-lookup/config',async(req,res)=>{
    const value=await addressLookupService.configuration({javascriptKey:env.KAKAO_MAP_JAVASCRIPT_KEY});
    return mapStaff.requireStaff(req,res,()=>res.set('Cache-Control','private, no-store').json({ok:true,data:value}));
  });
  mountRoadRouteRoutes({app,requireStaff:mapStaff.requireStaff,jsonBody:express.json({limit:'16kb'}),service:roadRouteService||createRoadRouteService({env,budget:roadRouteBudget,requireDurableBudget:true}),env,readRecordedRoute:readRecordedRoadRoute});
  mountPrivateExtensions?.({app,requireStaff:mapStaff.requireStaff,requireStageRead,isSessionCurrent:mapStaff.isSessionCurrent,
    verifySales53Session:mapStaff.verifySales53Session,previewEnabled});
  app.use(publicResponse);
  if(hybridStoredIoEnabled){const stored=createRollingHubIo({callHub});hybridReadDateCatalog??=stored.readDateCatalog;hybridReadDatePage??=stored.readDatePage;}
  const hybrid=mountHybridMapReadApi(app,{enabled:hybridEnabled,requireStaff:mapStaff.requireStaff,previewEnabled,callHub,today:phase2bKstDate,readIndexedDay:hybridReadIndexedDay,readDateCatalog:hybridReadDateCatalog,readDatePage:hybridReadDatePage||(hybridReadVerifiedDayText?createPublishedDayPageReader({readVerifiedText:hybridReadVerifiedDayText}):undefined),uiReadiness:hybridUiReadiness,publicationCutover:hubPublicationCutover,legacyBusy:()=>!!getSnapshotWorkerState().running});
  const publishedReads=hybrid.publicationReadGate;
  const pagedRequired=res=>res.status(409).json({ok:false,data:null,error:'HUB_PAGED_READ_REQUIRED',source:'HUB_PUBLISHED',catalog:'/api/map-phase2b/hybrid/catalog',range:'/api/map-phase2b/hybrid/range',manifest:'/api/map-phase2b/hybrid/manifest'});
  // Existing paged B client must be verified before the explicit cutover pin is set.
  // Never emulate the old whole-snapshot response by concatenating all Hub chunks.
  app.get('/api/map-phase2b/preview/snapshot',requireView,(_req,res,next)=>publishedReads.isActive()?pagedRequired(res):next());
  const mapFreshness=mountMapDataFreshness(app,{callHub,requireView,requireBaseVehicleView:mapStaff.requireStaff,previewEnabled,modelStatus:stageReadModel.status,readBaseVehicleMaster,baseCache:sharedBaseCache,baseStore:null,getLocalDataEvidence,env});
  const coordinateSupplement=sharedCoordinateSupplement||createCoordinateSupplement({callHub});
  if(!sharedCoordinateSupplement&&env.RENDER_EXTERNAL_URL==='https://freshon-admin-1.onrender.com'&&env.OPSMAP_STAGE_VERIFY_ONLY!=='1')
    void coordinateSupplement.refresh();
  if(publicDir)app.get(['/map-phase2b-snapshot.json','/customer-master-20260604.json','/vehicle-data.js','/new-area-data.js'],async(req,res)=>{
    try{
      const raw=await fs.readFile(path.join(publicDir,path.basename(req.path)),'utf8');
      const assignment=raw.match(/^\s*(window\.[A-Z_]+)\s*=\s*([\s\S]*?);?\s*$/);
      const clean=publicMapValue(JSON.parse(assignment?assignment[2]:raw));
      res.set('Cache-Control','no-store');
      return assignment?res.type('application/javascript').send(assignment[1]+' = '+JSON.stringify(clean)+';'):res.json(clean);
    }catch{return res.status(503).json({error:'PUBLIC_DATA_UNAVAILABLE'});}
  });
  // Read-only UI projection; does not change or schedule the existing Snapshot worker.
  app.get('/api/map-phase2b/preview/status',requireView,async(_req,res)=>{
    if(!previewEnabled())return res.status(404).json({error:'PREVIEW_DISABLED'});
    if(publishedReads.isActive())return res.set('Cache-Control','private, no-store').json({enabled:true,readOnly:true,source:'HUB_PUBLISHED',publication:publishedReads.status(),snapshot:null});
    const metadataOnly=_req.query?.metadataOnly==='1';
    // Reuse the existing authenticated handler and memory supplier. This mode
    // NEVER starts a file/body load, Hub request, collection, restore or write.
    const payload=metadataOnly?getSnapshotMemory():await readPhase2bSnapshot(),meta=phase2bSnapshotMeta(payload);
    if(metadataOnly){
      const day=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v?v:null;
      return res.set('Cache-Control','private, no-store').json({enabled:true,readOnly:true,source:'EXISTING_RENDER_SNAPSHOT_MEMORY',
        loaded:payload!=null,version:typeof meta.version==='string'&&/^[A-Za-z0-9_.-]{1,128}$/.test(meta.version)?meta.version:null,
        latestDate:day(meta.latestDate),startDate:day(meta.startDate),refreshedThrough:day(meta.refreshedThrough),
        generatedAt:typeof meta.generatedAt==='string'&&meta.generatedAt.length<=40&&Number.isFinite(Date.parse(meta.generatedAt))?new Date(meta.generatedAt).toISOString():null,
        rowCount:payload!=null&&Number.isSafeInteger(meta.rowCount)&&meta.rowCount>=0?meta.rowCount:null,stale:meta.stale!==false,
        preservation:meta.preservation||null,selectedDateCheckpoint:meta.selectedDateCheckpoint||null,
        publicPointerVerified:false,sourceCompletenessVerified:false,privateSealedVerified:false});
    }
    const worker=getSnapshotWorkerState();
    const phase=worker.running?'RUNNING':!meta.stale?'DONE':'WAITING';
    return res.json({enabled:true,hubAuth:null,snapshot:{phase,latest:meta.latestDate,targetLatest:phase2bKstDate(),stale:meta.stale,
      progress:phase==='DONE'?100:null,continuation:worker.continuation?'ACTIVE':'NONE',updatedAt:meta.generatedAt}});
  });
  app.post('/internal/stage-read-model',express.json({limit:'10mb'}),(req,res)=>{
    res.set('Cache-Control','private, no-store');
    if(!previewEnabled())return res.status(404).end();
    try{stageReadModel.ingest(req.body,req.get('x-stage-model-signature'));return res.json({ok:true});}
    catch(error){return res.status(['MODEL_AUTH','MODEL_REPLAY'].includes(error.message)?401:409).json({ok:false,error:'MODEL_REJECTED'});}
  });
app.get("/api/map-phase2b/preview/detail", requireView, async (req, res) => {
  if (!previewEnabled()) return res.status(404).json({ error: "PREVIEW_DISABLED" });
  const customerCode = normalizeCell(req.query.customerCode).toUpperCase();
  if (!/^[A-Z]\d{3,}$/.test(customerCode)) return res.status(400).json({ error: "INVALID_CUSTOMER_CODE" });
  try {
    const publicStarted = performance.now();
    const snapshot = await readPhase2bSnapshot();
    const row = snapshot?.rows?.find(item => String(item.customerCode || item.code) === customerCode);
    if (!row) return res.status(404).json({ ok: false, error: "CUSTOMER_NOT_FOUND" });
    const data = publicCustomerDetail({ ...row, customerCode });
    addStaffTiming(res, 'parseNormalize', performance.now() - publicStarted);
    return res.json({ ok: true, data, error: null });
  } catch { return res.status(503).json({ ok: false, error: "PUBLIC_DETAIL_UNAVAILABLE" }); }
});

let automaticAddressQueue=Promise.resolve(),automaticAddressStarted=0;
const queueAutomaticAddressRead=work=>{const task=automaticAddressQueue.catch(()=>{}).then(async()=>{const delay=6000-(Date.now()-automaticAddressStarted);if(delay>0)await new Promise(r=>setTimeout(r,delay));automaticAddressStarted=Date.now();return work();});automaticAddressQueue=task;return task;};
app.get("/api/map-phase2b/private/customer-detail", async (req, res) => {
  if (!previewEnabled()) return res.status(404).json({ error: "PREVIEW_DISABLED" });
  const customerCode = normalizeCell(req.query.customerCode).toUpperCase();
  if (!/^[A-Z]\d{3,}$/.test(customerCode)) return res.status(400).json({ error: "INVALID_CUSTOMER_CODE" });
  const storeView = req.query.view === 'store';
  const addressLocationRead=storeView&&req.get('x-map-address-location')==='1';
  if (req.query.view && !storeView) return res.status(400).json({error:'INVALID_DETAIL_VIEW'});
  const detailDate = req.query.date ? normalizeDateValue(req.query.date) : getSnapshotMemory()?.latestDate || phase2bKstDate();
  if (!detailDate || detailDate > phase2bKstDate()) return res.status(400).json({ error: "INVALID_DATE" });
  const stageStore = storeView && readStageStoreDetail;
  const started = performance.now();
  let readState = 'UNAVAILABLE';
  if (stageStore) {
    res.set('Cache-Control','private, no-store').vary('Cookie');
    res.once('finish',()=>console.info(JSON.stringify({component:'stage-customer-detail',status:res.statusCode,
      state:readState,durationMs:Math.round(performance.now()-started)})));
  }
  try {
    await privateSnapshotReady;
    const detailIdentity={customerCode,date:detailDate,view:storeView?'store':'notes'};
    const legacyLoader=()=>privateDetails.get(detailIdentity,{preferFresh:req.query.refresh==='1'||env.OPSMAP_PRIVATE_READER_ENABLED==='true',loader:async()=>{
      const upstreamStarted=performance.now();
      let hub,observed=null,joined=false;
      try{
        const load=()=>callHub(storeView?'customerDetail':'staffCustomerDetail',storeView?{customerCode}:{customerCode,date:detailDate},{useCache:false,privateRead:true,addressLocationRead,...(storeView?{maxResponseBytes:65536,deadline:Date.now()+15000}:{})});
        // Registry verification still bypasses the saved projection. It may
        // reuse a live source read, never a completed or dated customer memo.
        const verifying=stageStore&&req.query.verifyRegistry==='1';
        const share=storeView&&!addressLocationRead&&(req.query.refresh!=='1'||verifying)&&env.OPSMAP_PRIVATE_READER_ENABLED==='true';
        joined=Boolean(share&&pendingStoreReads.lookup(res,customerCode));
        hub=await (share?pendingStoreReads.track(res,customerCode,load):load());
        if(joined&&(hub?.ok!==true||hub.meta?.sourceBasis!=='CURRENT_CUSTOMER_LOOKUP'))
          throw Object.assign(Error('HUB_INVALID_DETAIL_CONTRACT'),{failureType:'contract'});
      }
      catch(error){if(!storeView||error.sourceNotFound!==true||!readObservedStoreAddress)throw error;observed=await readObservedStoreAddress({customerCode,date:detailDate});if(!observed)throw error;hub={data:observed,meta:{sourceVersion:null}};}
      finally{if(!res.headersSent)addStaffTiming(res,joined?'sharedWait':'upstream',performance.now()-upstreamStarted);}
      if(String(hub.data?.customerCode||'').toUpperCase()!==customerCode)throw new Error('HUB_INVALID_DETAIL_CONTRACT');
      const detail=(storeView?staffStoreDetail:staffCustomerDetail)(hub.data,{customerCode,date:storeView&&!observed?null:detailDate});
      if(observed)Object.assign(detail,{sourceBasis:'DATED_DELIVERY_LOOKUP',source:'Delivery Admin verified date',currentMasterState:'NOT_FOUND',sourceObservedAt:observed.sourceObservedAt});
      return {value:detail,sourceVersion:hub.meta?.version||hub.meta?.sourceVersion||null};
    }});
    const loadDetail=async()=>env.OPSMAP_PREPARED_DETAILS_ENABLED==='1'
      ?await preparedCustomerDetails.read(detailIdentity,{legacyLoader,refresh:req.query.refresh==='1'})
      :await legacyLoader();
    const result=stageStore ? await readStageStoreDetail(detailIdentity,{refresh:req.query.refresh==='1',
      automatic:addressLocationRead,registryOnly:!!readFreshonCurrentDetail&&req.query.registryOnly==='1',load:loadDetail}) : addressLocationRead ? await queueAutomaticAddressRead(loadDetail) : await loadDetail();
    readState=result.meta?.cache || 'SOURCE';
    if(storeView&&readApprovedCoordinateSearch){const coordinateSearch=await readApprovedCoordinateSearch(result.value);if(coordinateSearch)result.value={...result.value,coordinateSearch};}
    // Even a cache HIT must recheck the employee session. Plaintext is never
    // sent to public snapshots, browser persistent storage, or response caches.
    const respond=()=>res.set('Cache-Control','private, no-store').json({ok:true,data:result.value,meta:{cache:result.meta},error:null});
    return res.locals.sendVerifiedDetail ? res.locals.sendVerifiedDetail(respond) : mapStaff.requireStaff(req,res,respond);
  } catch (error) {
    const profile = hubRequestProfile(error);
    res.set('X-Detail-Upstream-Status', String(Number(profile.upstreamStatus) || 0));
    res.set('X-Detail-Response-Kind', ['json','health-json','html','invalid-json','none'].includes(profile.responseKind) ? profile.responseKind : 'unknown');
    res.set('X-Detail-Failure-Phase', ['HEADERS','BODY','PARSE','CONTRACT'].includes(profile.phase) ? profile.phase : 'unknown');
    res.set('X-Detail-Failure-Target', ['EXEC','OUTPUT'].includes(profile.requestStage)?profile.requestStage:'unknown');
    for (const key of ['responseHeadersMs','bodyReadMs','parseMs']) addStaffTiming(res, 'hub' + key.replace(/Ms$/, ''), Number(profile[key] || 0));
    const timeout = error?.name === 'AbortError';
    const stageCode = stageStore && ['DETAIL_SOURCE_RATE_LIMITED','DETAIL_SOURCE_BUSY','DETAIL_SELECTION_REQUIRED'].includes(error?.message) ? error.message : null;
    if (stageCode && Number.isSafeInteger(error.retryAfter)) res.set('Retry-After',String(error.retryAfter));
    const status = stageCode ? error.status : timeout ? 504 : Number(error?.upstreamStatus) === 404 && error?.failureType === "upstream" ? 404 : 502;
    return res.status(status).json({ ok: false, data: null, error: stageCode || (timeout ? 'DETAIL_UPSTREAM_TIMEOUT' : 'PRIVATE_DETAIL_UNAVAILABLE') });
  }
});

app.get("/api/map-phase2b/private/driver-history", async (req, res) => {
  res.set('Cache-Control','private, no-store');
  const sendHistory = (payload,sourceVersion) => {
    const respond=()=>sendStaffHistoryTransfer(req,res,payload,[customerCode,startDate,endDate],sourceVersion);
    return res.locals.sendVerifiedHistory ? res.locals.sendVerifiedHistory(respond) : mapStaff.requireStaff(req,res,respond);
  };
  if (!previewEnabled()) return res.status(404).json({ error: "PREVIEW_DISABLED" });
  const customerCode = normalizeCell(req.query.customerCode).toUpperCase();
  if (!/^[A-Z]\d{3,}$/.test(customerCode)) return res.status(400).json({ error: "INVALID_CUSTOMER_CODE" });
  const endDate = String(req.query.endDate || req.query.date || phase2bKstDate());
  if (!/^\d{4}-\d{2}-\d{2}$/.test(endDate) || !Number.isFinite(Date.parse(endDate))) return res.status(400).json({ error: "INVALID_PERIOD" });
  const startDate = String(req.query.startDate || new Date(Date.parse(endDate) - 59 * 86400000).toISOString().slice(0, 10));
  try { validatePeriod(startDate, endDate); if (endDate > phase2bKstDate()) throw new Error(); }
  catch { return res.status(400).json({ error: "INVALID_PERIOD" }); }
  try {
    const readAt = performance.now(); let upstreamMs = 0;
    req.historyBudget.check();
    let storedMeta=null, sourceVersion=null;
    let data;
    const timing=(name,ms)=>addStaffTiming(res,name,ms);
    const unsupported=await isStaffHistoryCenterUnsupported?.(customerCode);
    timing('historyCenter',performance.now()-readAt);
    if(unsupported){
      req.historyBudget.check();
      return sendHistory({ok:true,data:[],meta:{
        complete:false,coverageComplete:false,recordState:'DELIVERY_CENTER_UNSUPPORTED',startDate,endDate
      }});
    }
    if(stageReadModelEnabled){
      try{
        data=stageReadModel.history({customerCode,startDate,endDate});
        const generation=stageReadModel.historyGeneration?.();
        if(generation)sourceVersion='read-model:'+generation;
      }
      catch(error){
        if(!readStoredStaffHistory||!['READ_MODEL_NOT_READY','READ_MODEL_RANGE_NOT_READY'].includes(error.message))throw error;
        const at=performance.now();
        const stored=await readStoredStaffHistory({customerCode,startDate,endDate},{budget:req.historyBudget,timing});
        upstreamMs+=performance.now()-at;addStaffTiming(res,'upstream',performance.now()-at);
        data=stored.data;storedMeta=stored.meta;
        if (stored.version) sourceVersion='dated-roster:'+stored.version;
      }
    }else data = await readStaffDriverHistory({ customerCode, startDate, endDate }, async (params, options) => {
      const at = performance.now();
      try {
        const payload = await callHub("staffDriverHistory", params, { useCache: false, privateRead: true, ...options });
        addHubReadTiming(res, hubRequestProfile(payload));
        return payload;
      } finally { const elapsed = performance.now() - at; upstreamMs += elapsed; addStaffTiming(res, 'upstream', elapsed); }
    }, { budget: req.historyBudget, requireDelivery: true });
    addStaffTiming(res, 'parseNormalize', Math.max(0, performance.now() - readAt - upstreamMs));
    req.historyBudget.check();
    const dates = [...new Set(data.map(row => row.deliveryDate))].sort();
    const unconfirmedDates = [];
    for (let at = Date.parse(startDate); at <= Date.parse(endDate); at += 86400000) unconfirmedDates.push(new Date(at).toISOString().slice(0,10));
    // A stored task proves that task, not completeness of a whole business date.
    return sendHistory({ ok: true, data, meta: { complete: true, ...mapFreshness.coverage(startDate,endDate,'history'),
      coverage: stageReadModelEnabled ? 'AUDITED_STORED_TASKS_DATE_COMPLETENESS_UNCONFIRMED' : 'PARTIAL_UNAUDITED', availableRecordDates: dates,...(storedMeta?{unconfirmedDates}:{}), startDate, endDate, source: 'Delivery.delivery_admin_raw', readModel:stageReadModelEnabled?'Hub.StageReadModel':null,...storedMeta } },sourceVersion);
  } catch(error) {
    if(/^HISTORY_[A-Z_]+$/.test(error.code||'')&&[400,409,503].includes(error.status))return res.status(error.status).json({error:error.code,retryable:error.status!==400});
    if(stageReadModelEnabled && /^READ_MODEL_/.test(error.message))return res.status(503).json({error:error.message,retryable:true});
    const failure = mapReadFailure(error, 'HISTORY');
    if (res.destroyed) return;
    addHubReadTiming(res, hubRequestProfile(error));
    res.set('X-History-Failure', failure.code);
    return res.status(failure.status).json({ error: failure.code, retryable: failure.retryable });
  }
});

app.get('/api/map-phase2b/preview/period-status', requireView, (req, res) => {
  if (!previewEnabled()) return res.status(404).json({error:'PREVIEW_DISABLED'});
  if(publishedReads.isActive())return res.json({source:'HUB_PUBLISHED',publication:publishedReads.status(),range:'/api/map-phase2b/hybrid/range'});
  try { return res.json(stageReadModelEnabled ? stageReadModel.status() : periodJobs.peek(String(req.query.startDate || ''), String(req.query.endDate || ''))); }
  catch { return res.status(400).json({error:'INVALID_PERIOD'}); }
});

app.get("/api/map-phase2b/preview/period", requireView, compression({ threshold: 1024 }), async (req, res) => {
  if(publishedReads.isActive())return pagedRequired(res);
  if (!previewEnabled()) return res.status(404).json({ error: "PREVIEW_DISABLED" });
  const startDate = String(req.query.startDate || ""), endDate = String(req.query.endDate || "");
  const vehicle=String(req.query.vehicle||''),driverKey=String(req.query.driverKey||'');
  if((vehicle&&driverKey)||(vehicle&&!/^\d{1,3}$/.test(vehicle))||(driverKey&&!/^[A-Za-z0-9_-]{1,128}$/.test(driverKey)))return res.status(400).json({error:'INVALID_PERIOD_FILTER'});
  try { validatePeriod(startDate, endDate); if (endDate > phase2bKstDate()) throw new Error(); }
  catch { return res.status(400).json({ error: "INVALID_PERIOD" }); }
  let result;
  try { result = stageReadModelEnabled ? stageReadModel.period(startDate,endDate) : periodJobs.read(startDate, endDate,{retry:req.query.retry==='1'}); }
  catch(error){if(/^READ_MODEL_/.test(error.message)){const pending=stageReadModelPending(stageReadModel,error);return res.status(pending.status).json(pending.body);}throw error;}
  if (result.meta.complete) {
    Object.assign(result.meta,mapFreshness.coverage(startDate,endDate,'period'));
    result.data=selectPeriodStores(result.data,{vehicle,driverKey});
    result.meta.storeCount=result.data.length;result.meta.filterMode=driverKey?'driver':vehicle?'vehicle':'all';
    const snapshot = await readPhase2bSnapshot();
    const coords = new Map((snapshot?.rows || []).map(row => [row.customerCode, row]));
    result.data = result.data.map(row => ({ ...row, customerName: row.customerName || coords.get(row.customerCode)?.customerName || '', address: row.address || coords.get(row.customerCode)?.address || '', lat: coords.get(row.customerCode)?.lat ?? null, lng: coords.get(row.customerCode)?.lng ?? null }));
    // Separate evidence is preloaded; no full source read blocks a Period query.
    if(process.env.RENDER_EXTERNAL_URL==='https://freshon-admin-1.onrender.com')void coordinateSupplement.refresh();
    result.data=coordinateSupplement.join(result.data);
    result.meta.coordinateSupplement=coordinateSupplement.status();
    result.meta.missingCoordinate = result.data.filter(row => row.lat == null || row.lng == null).length;
    result.data = compactPeriodStores(result.data); result.meta.summaryContract = 'period-store-relations-v1';
  }
  return res.status(result.meta.phase === "ERROR" ? mapReadFailure(new Error(result.error),'PERIOD').status : result.meta.complete ? 200 : 202).json(result);
});


app.get("/api/map-phase2b/preview/assignments", requireView, async (req, res) => {
  if(publishedReads.isActive())return pagedRequired(res);
  if (!previewEnabled()) return res.status(404).json({ error: "PREVIEW_DISABLED" });
  res.set('Cache-Control','private, no-store');
  const date = String(req.query.date || "");
  const calendarDate=phase2bKstDate(), dispatchDate=phase2bDispatchDate?.() || calendarDate;
  if (date !== "latest" && (!/^\d{4}-\d{2}-\d{2}$/.test(date) || normalizeDateValue(date) !== date || date > dispatchDate)) return res.status(400).json({ error: "INVALID_DATE" });
  try {
    const restored=date!=='latest'&&!verifiedDaily.has(date)?await datedRetained?.read(date):null;
    if(restored){
      keepVerifiedDaily(restored);
      if(!restoreReads.has(date)){
        const pending=readDatedHttp(req,null,date,calendarDate,dispatchDate,true).catch(()=>{}).finally(()=>restoreReads.delete(date));
        restoreReads.set(date,pending);
      }
      return requireView(req,res,()=>res.json({...restored,meta:{...restored.meta,retained:true}}));
    }
    return await readDatedHttp(req,res,date,calendarDate,dispatchDate);
  }catch(error){
    return respondDatedFailure(req,res,date,error);
  }
});

async function readDatedHttp(req,res,date,calendarDate,dispatchDate,background=false){
    const snapshot = await readPhase2bSnapshot();
    const readDate = (candidate) => (candidate >= calendarDate ? phase2bAssignmentCache : phase2bDatedAssignmentCache)
        .load(`datedAssignments:${candidate}:${snapshot?.sourceGeneration || ''}`, async () => {
      let deliveryFailure;
      const finish=async value=>{
        const result=dailyAssignmentContract(value,{sourceGeneration:snapshot?.sourceGeneration});
        if(!value.meta.previousVerifiedRetained){
          keepVerifiedDaily(result);
          await datedRetained?.write(result).catch(()=>{});
        }
        return result;
      };
      if (candidate >= calendarDate || date !== 'latest') {
        // An explicitly selected business date remains readable after midnight.
        // Reuse the bounded, date-verified Delivery reader; never scan a period.
        try {
          const live = await phase2bTodayStatus(candidate);
          if(live?.date!==candidate)throw new Error('DELIVERY_SOURCE_DATE_MISMATCH');
          assertDeliverySourceObservation(live.sourceObservation,candidate);
          const retained=live.sourceReadState==='STALE_VERIFIED'?{sourceReadState:'STALE_VERIFIED',sourceError:live.sourceError,
            previousVerifiedRetained:true,currentReadComplete:false}:{};
          if(phase2bDispatchDate && live.sourceObservation.responseRows===0) {
            return finish({ok:true,data:[],meta:{date:candidate,source:"Delivery Admin date-verified dispatch",complete:true,
              rowCount:0,generatedAt:live.generatedAt,sourceReadState:'NO_DISPATCH_OBSERVED',centerScope:live.centerScope,...retained},error:null});
          }
          if(live.sourceObservation.dateVerified!==true)throw new Error('DELIVERY_SOURCE_DATE_UNVERIFIED');
          if(candidate>calendarDate && live.vehicles.some(vehicle=>vehicle.stops.some(stop=>stop.appRecorded))) {
            throw new Error('DELIVERY_SOURCE_PLAN_CONFLICT');
          }
          const coordinates=datedPoints(snapshot);
          const actual = live.vehicles.flatMap((vehicle) => vehicle.stops.map((stop) => {
            const code = String(stop.customerCode || stop.code || "");
            const point = coordinates.get(code) || {};
            return { ...stop, customerCode: code, vehicle: vehicle.vehicle, confirmedVehicle:vehicle.vehicle, deliveryDate: candidate,
                ...datedStopCoordinates(stop, point) };
          }));
          const visits=new Map();
          for(const row of actual){
            if(!row.customerCode||!row.vehicle)throw Error('DATED_ASSIGNMENTS_ROW_INVALID');
            const key=row.vehicle+'|'+row.customerCode, prior=visits.get(key);
            const events=[...(prior?.actualDeliveryEvents||[]),...(row.actualDeliveryEvent?[row.actualDeliveryEvent]:[])];
            if(prior&&prior.address&&row.address&&(officialAddressKey(prior.address)||prior.address)!==(officialAddressKey(row.address)||row.address))
              throw Error('DATED_ASSIGNMENTS_ROW_INVALID');
            const preferred=prior?.status==='COMPLETED'&&row.status!=='COMPLETED'?prior:row;
            visits.set(key,{...preferred,lastDeliveryDate:candidate,actualDeliveryEvents:events});
          }
          const data=[...visits.values()];
          if (data.length && candidate>calendarDate) {
            return finish({ok:true,data:data.map(({lastDeliveryDate,...row})=>row),meta:{date:candidate,source:"Delivery Admin date-verified dispatch",
              recordKind:'PLANNED_ASSIGNMENTS',complete:true,rowCount:data.length,generatedAt:live.generatedAt,centerScope:live.centerScope,...retained},error:null});
          }
          if (data.length) return finish({ok:true,data,meta:{date:candidate,source:candidate===calendarDate?"Delivery Admin current dispatch":"Delivery Admin date-verified dispatch",complete:true,generatedAt:live.generatedAt,centerScope:live.centerScope,unassignedRows:live.sourceObservation.unassignedRows,completionEvidence:typeof phase2bTodayStatus.readCompletionEvidence==="function"?"DELIVERY_STATUS_RECORD_V1":undefined,...retained},error:null});
          if (phase2bDispatchDate && !actual.length) {
            return finish({ok:true,data:[],meta:{date:candidate,source:"Delivery Admin date-verified dispatch",complete:true,
              rowCount:0,generatedAt:live.generatedAt,sourceReadState:'NO_ACTIVE_DISPATCH_OBSERVED',centerScope:live.centerScope,...retained},error:null});
          }
        } catch (error) {
          deliveryFailure=datedSourceFailure(error);
          if(candidate>calendarDate)throw error;
          const saved=await Promise.resolve().then(()=>readArchivedAssignments?.(candidate)).catch(()=>null);
          if(saved?.meta?.date===candidate) return saved;
          if (phase2bDispatchDate && candidate===calendarDate) throw error;
          console.warn(JSON.stringify({ component: "phase2b-assignments", source: "Delivery", error: /^DELIVERY_[A-Z_]+$/.test(error.code || error.message || '') ? error.code || error.message : 'DELIVERY_READ_UNAVAILABLE' }));
        }
      }
      // Only a verified final page resolves this loader and enters the cache.
      try{
        const result=await readPaginatedDatedAssignments(candidate,params=>callHub("datedAssignments",params,{useCache:false}));
        // A second source can only prove an empty date within its own coverage.
        if(deliveryFailure&&(!result.data.length||verifiedDaily.get(candidate)?.meta.source.startsWith("Delivery Admin")||
          (await datedRetained?.read(candidate))?.meta.source.startsWith("Delivery Admin")))throw Object.assign(Error(deliveryFailure.code),deliveryFailure);
        return finish(result);
      }catch(error){
        if(deliveryFailure)error.deliveryFailure=deliveryFailure;
        throw error;
      }
    });
    const verifiedSnapshotDate = snapshot && !phase2bSnapshotMeta(snapshot).stale && snapshot.refreshedThrough >= calendarDate ? snapshot.latestDate : "";
    let candidate = date === "latest" ? dispatchDate : date;
    let loaded;
    if(date==='latest' && candidate>calendarDate) {
      try {
        const next=await readDate(candidate);
        if(next.value.data.length) {
          res.setHeader("X-Phase2B-Cache", next.cache);
          return res.json(next.value);
        }
      } catch {
        const saved=await Promise.resolve().then(()=>readArchivedAssignments?.(candidate)).catch(()=>null);
        if(saved?.meta?.date===candidate && saved.meta.recordKind==='PLANNED_ASSIGNMENTS') {
          return requireView(req,res,()=>res.set('Cache-Control','private, no-store').json(saved));
        }
      }
      candidate=calendarDate;
    }
    for (let offset = 0; offset < (date === "latest" ? 8 : 1); offset++) {
      loaded = await readDate(candidate);
      if (loaded.value.data.length || date !== "latest") break;
      candidate = verifiedSnapshotDate && offset === 0 && verifiedSnapshotDate < candidate ? verifiedSnapshotDate : new Date(Date.parse(`${candidate}T12:00:00Z`) - 86400000).toISOString().slice(0, 10);
    }
    if (date === "latest" && !loaded.value.data.length) return res.status(503).json({ ok: false, error: "LATEST_BUSINESS_DATE_UNAVAILABLE" });
    if(background)return;
    res.setHeader("X-Phase2B-Cache", loaded.cache);
    return res.json(loaded.value);
}
async function respondDatedFailure(req,res,date,error) {
    const fallback=datedSourceFailure(error);
    const failure=[401,403,429,504].includes(fallback.status)||fallback.code==='DATED_ASSIGNMENTS_INCOMPLETE'
      ? fallback : error.deliveryFailure && (fallback.code==='DELIVERY_SOURCE_UNAVAILABLE'||error.deliveryFailure.code==='DATED_ASSIGNMENTS_INCOMPLETE') ? error.deliveryFailure : fallback;
    const retained=verifiedDaily.get(date) || await datedRetained?.read(date);
    if(retained)return requireView(req,res,()=>res.json({...retained,meta:{...retained.meta,retained:true,failure}}));
    const archive=await Promise.resolve().then(()=>readArchivedAssignments?.(date)).catch(()=>null);
    if(archive)return requireView(req,res,()=>res.json({...archive,meta:{...archive.meta,failure}}));
    return res.status(failure.status).json({ok:false,data:null,error:failure.code,sourceHttp:failure.status,
      sourceAttempts:{delivery:error.deliveryFailure||null,hub:fallback}});
}


  app.get('/api/map-phase2b/preview/daily-completions',requireView,async(req,res)=>{
    res.set('Cache-Control','private, no-store');
    const {date,vehicle,observedAt}=req.query;
    const reader=phase2bTodayStatus?.readCompletionEvidence;
    if(!previewEnabled()||typeof reader!=='function')return res.status(404).json({error:'DAILY_COMPLETIONS_DISABLED'});
    if(typeof date!=='string'||normalizeDateValue(date)!==date||date>(phase2bDispatchDate?.()||phase2bKstDate())||
      typeof vehicle!=='string'||typeof observedAt!=='string'||!/^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(observedAt)||
      Object.keys(req.query).length!==3)return res.status(400).json({error:'DAILY_COMPLETIONS_QUERY_INVALID'});
    try{
      const data=await reader(date,vehicle,observedAt);
      const last=verifiedDaily.get(date);
      if(last?.meta.generatedAt===observedAt&&data.events.length){
        const events=new Map();
        for(const {customerCode,event} of data.events){
          const list=events.get(customerCode)||[];
          list.push(event);events.set(customerCode,list);
        }
        const rows=last.data.map(row=>row.vehicle===vehicle&&events.has(row.customerCode)
          ? {...row,actualDeliveryEvents:events.get(row.customerCode)} : row);
        const updated=dailyAssignmentContract({...last,data:rows});
        keepVerifiedDaily(updated);
        await datedRetained?.write(updated).catch(()=>{});
      }
      return requireView(req,res,()=>res.json({ok:true,data}));
    }catch(error){
      const failure=datedSourceFailure(error);
      return res.status(failure.status).json({ok:false,error:failure.code,sourceHttp:failure.status});
    }
  });

  // This request restores only an existing published generation to production.
  // Missing published state must fail closed in Hub; never fall back to BUILD.
  async function requestPublishedModel(attempt=1){
    if(publishedReads.isActive())return; // A feature flag alone is not a verified replacement.
    if(!previewEnabled()||stageReadModel.status().ready)return;
    try{
      const response=await callHub('stageReadModelRequest',{target:'production'},{useCache:false});
      if(response.data?.phase==='BUSY'&&attempt<3)setTimeout(()=>requestPublishedModel(attempt+1),120000).unref();
    }catch(error){
      if(attempt<3&&(error.name==='AbortError'||error.message==='HUB_TIMEOUT'))setTimeout(()=>requestPublishedModel(attempt+1),120000).unref();
      console.warn('Production published lookup restore request not acknowledged.');
    }
  }
  return {requestPublishedModel,status:stageReadModel.status,initializePublishedReads:publishedReads.initialize,usePublishedHubReads:publishedReads.isActive,publishedReadStatus:publishedReads.status};
}
