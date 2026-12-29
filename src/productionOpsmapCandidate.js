import {mountSales53} from './sales53Boundary.mjs';
import {mountShadowCoverage} from './shadowCoverage/routes.js';
import {createProductionShadowRuntime} from './shadowCoverage/productionArchive.js';
import {mountOfficialAdminBoundaries} from './officialAdminBoundaries.js';
import {mountPrivateCustomerSearch} from './privateCustomerSearch.js';
import fsSync from 'node:fs';
import express from 'express';import path from 'node:path';import fs from 'node:fs/promises';
import {mountProductionMapApi} from './opsmap-abc/productionMapIntegration.js';
import {createProductionStaffSessionStore as createProductionSessionStore} from './opsmap-abc/staffSessionStore.js';
import {createProductionManualPinGithubStore,createProductionGeocodeBudgetGithubStore} from './opsmap-abc/manualPinGithubStore.js';
import {createKakaoCoordinateConnection} from './opsmap-abc/kakaoCoordinateConnection.js';
import {createProductionRoadBudget,productionRoadRouteFlag} from './opsmap-abc/productionRoadBudget.js';
import {createManualPinAuthorizer} from './opsmap-abc/manualPinAuthorization.js';
import {createManualMapPins} from './opsmap-abc/manualMapPins.js';
import {redactPublicData} from './publicDataSecurity.js';
import {staffStoreDetail} from './opsmap-abc/mapStaffDetail.js';
import {mountPrivateDriverContact,createDriverAssignmentReader,createDatedDriverRouteReader} from './privateDriverContact.js';
import {createStoredStaffDriverHistoryReader} from './storedStaffDriverHistory.js';
import {createObservedStoreAddressReader} from './observedStoreAddressReader.js';
import {createCustomerRegistry} from './customerRegistry.js';
import {createCustomerRegistryStorage} from './customerRegistryStorage.js';
import {mountPrivateCustomerRegistry} from './privateCustomerRegistry.js';
import {coordinateAddressHash,holdReviewedLegacyPoint,prepareApprovedCoordinateSearch} from './opsmap-abc/opsmapAutoCoordinates.js';
import {callHub as protectedHubRead} from './opsmap-abc/phase2bHubReadClient.js';
import compression from 'compression';
import {createSnapshotTransfer,sendSnapshotTransfer} from './opsmapTransferVersion.js';
export function createProductionDetailReader(existing,{env=process.env,protectedRead=protectedHubRead}={}){
 return (action,params,options)=>env.OPSMAP_PRIVATE_READER_ENABLED==='true'&&['customerDetail','staffCustomerDetail'].includes(action)?protectedRead(action,params,options):existing(action,params,options);
}
function existingJavaScriptKey(publicDir){try{const f=path.join(publicDir,'daily-routes.html');if(fsSync.statSync(f).size>1048576)return '';const keys=[...new Set([...fsSync.readFileSync(f,'utf8').matchAll(/appkey=([a-f0-9]{32})/gi)].map(m=>m[1]))];return keys.length===1?keys[0]:'';}catch{return '';}}
export function resolveProductionCredentials(env){
 // Explicit opt-in reuses only this Production process credentials; never reads Stage configuration.
 const reuse=env.OPSMAP_PRODUCTION_REUSE_EXISTING_CREDENTIALS==='1';
 return {sessionSecret:env.OPSMAP_AUTH_SESSION_SECRET||(reuse?env.MAP_STAFF_SESSION_SECRET:undefined),authToken:env.OPSMAP_AUTH_STORE_TOKEN||(reuse?env.GITHUB_TOKEN:undefined),pinToken:env.OPSMAP_PIN_STORE_TOKEN||(reuse?env.GITHUB_TOKEN:undefined)};
}
function manualPinFailure(code,status=503){
 return Object.assign(Error(code),{code,status});
}
function manualPinRegistration(scope,code){
 // The view assigns registry.dispatchVersion from the current report. The
 // publication's own dispatch binding remains on its original ref.
 const registry=scope?.registry,version=scope?.dispatchVersion;
 if(!(scope?.codes instanceof Set)||!scope.codes.has(code)||!version||
    registry?.dispatchVersion!==version||!Array.isArray(registry?.rows)||
    (registry.ref&&registry.ref.dispatchVersion!==version)||
    (scope.source&&(scope.source.ref?.dispatchVersion!==version||!registry.ref?.version)))
  throw manualPinFailure('MANUAL_PIN_REGISTRY_UNAVAILABLE');
 const matches=registry.rows.filter(row=>row.customerCode===code);
 if(matches.length!==1)throw manualPinFailure('MANUAL_PIN_CUSTOMER_ADDRESS_UNAVAILABLE');
 const row=matches[0],address=row.basicAddress;
 if(row.lifecycle!=='ACTIVE'||typeof address!=='string'||!address.trim()||
    coordinateAddressHash(address)!==row.addressHash)throw manualPinFailure('MANUAL_PIN_CUSTOMER_ADDRESS_UNAVAILABLE');
 return {row,address,version,registration:registry.ref?.version};
}
export async function readProductionManualPinCustomer(readers,code,{env=process.env,protectedRead=protectedHubRead,requireFresh=false}={}){
 // Primary map's independently verified, dispatch-bound registry is the current display source.
 // Do not require a legacy Hub Customer row for a newly active primary-map customer.
 if(typeof readers.readManualPinScope==='function'){
  const {row,address,version,registration}=manualPinRegistration(await readers.readManualPinScope(),code);
  if(requireFresh){
   // A write must still re-read the actual current Customer record. Never substitute the cached registry on failure.
   if(typeof readers.readFreshonCurrentDetail!=='function')throw manualPinFailure('MANUAL_PIN_CUSTOMER_ADDRESS_UNAVAILABLE');
   let current;
   try{current=await readers.readFreshonCurrentDetail(code,{deadline:Date.now()+15000});}
   catch{throw manualPinFailure('MANUAL_PIN_CUSTOMER_ADDRESS_UNAVAILABLE');}
   if(current?.customerCode!==code||current?.source!=='FRESHON_CUSTOMER'||
      current?.sourceBasis!=='CURRENT_CUSTOMER_LOOKUP'||
      coordinateAddressHash(current.address)!==row.addressHash)throw manualPinFailure('MANUAL_PIN_ADDRESS_CHANGED',409);
   // The dispatch population or registration can turn over during the live lookup.
   const after=manualPinRegistration(await readers.readManualPinScope(),code);
   if(after.version!==version||after.registration!==registration||after.row.addressHash!==coordinateAddressHash(address))
    throw manualPinFailure('MANUAL_PIN_REGISTRY_UNAVAILABLE');
  }
  const result=staffStoreDetail({customerCode:code,customerName:row.customerName,address},{customerCode:code,date:null});
  if(!result.address)throw manualPinFailure('MANUAL_PIN_CUSTOMER_ADDRESS_UNAVAILABLE');
  return {...result,source:requireFresh?'FRESHON_CUSTOMER_VERIFIED_AGAINST_OPERATING_REGISTRY':'OPERATING_REGISTRY'};
 }
 if(!requireFresh){
  const snapshot=await readers.readPhase2bSnapshot();
  const row=snapshot?.rows?.find(r=>r.customerCode===code);
  if(row?.address)return row;
 }
 // An older map Snapshot is not the Customer registry. Read only this selected customer.
 const read=env.OPSMAP_PRIVATE_READER_ENABLED==='true'?customerCode=>protectedRead('customerDetail',{customerCode},{useCache:false,privateRead:true,maxResponseBytes:65536,deadline:Date.now()+15000}):readers.readManualPinCustomer;
 if(!read)return null;
 const hub=await read(code);
 return staffStoreDetail(hub?.data,{customerCode:code,date:null});

}
export function mountProductionOpsmapCandidate(app,{env=process.env,publicDir,sessionStore:isolatedTestStore,sales53Handler,refreshCustomerRegistryInBackground=true,...readers}){
 const sales53=mountSales53(app,{
  handler:env.OPSMAP_PRODUCTION_CANDIDATE_ENABLED==='1'?sales53Handler:undefined,
  origin:env.RENDER_EXTERNAL_URL||env.OPSMAP_AUTH_ORIGIN
 });
 const router=express.Router(),root=path.join(publicDir,'opsmap');app.get(['/','/index.html','/daily-routes.html'],(q,r,n)=>env.OPSMAP_PRODUCTION_CANDIDATE_ENABLED==='1'?r.redirect(302,'/opsmap/'):n());app.use('/opsmap',router);
 if(env.OPSMAP_PRODUCTION_CANDIDATE_ENABLED!=='1'){router.use((_q,r)=>r.status(503).json({error:'OPSMAP_DISABLED'}));return {enabled:false};}
 const credentials=resolveProductionCredentials(env);
 let customerStorage;try{customerStorage=createCustomerRegistryStorage({env,token:credentials.authToken});}catch{/* Missing optional Customer state never prevents the verified map. */}
 const approvedRules=()=>customerStorage?.readRules().catch(()=>({}))||Promise.resolve({});
 const readApprovedCoordinateSearch=async detail=>prepareApprovedCoordinateSearch({customerCode:detail.customerCode,originalAddress:detail.address,rules:await approvedRules()});
 const customerRegistry=env.OPSMAP_PRIVATE_READER_ENABLED==='true'&&customerStorage?createCustomerRegistry({callHub:(action,params,options)=>protectedHubRead(action,params,{...options,useCache:false,privateRead:true,maxResponseBytes:524288}),readState:()=>customerStorage.readState(),writeState:value=>customerStorage.writeState(value)}):null;
 const authEnv={...env,MAP_STAFF_IDLE_HOURS:env.OPSMAP_AUTH_IDLE_HOURS||'24',MAP_STAFF_MAX_HOURS:env.OPSMAP_AUTH_MAX_HOURS||'168',KAKAO_MAP_JAVASCRIPT_KEY:env.KAKAO_MAP_JAVASCRIPT_KEY||existingJavaScriptKey(publicDir),MAP_STAFF_ID:env.OPSMAP_AUTH_ID||env.MAP_STAFF_ID,MAP_STAFF_PASSWORD_HASH:env.OPSMAP_AUTH_PASSWORD_HASH||env.MAP_STAFF_PASSWORD_HASH,MAP_STAFF_SESSION_SECRET:credentials.sessionSecret,MAP_STAFF_ORIGIN:env.OPSMAP_AUTH_ORIGIN,
  GITHUB_TOKEN:credentials.authToken,GITHUB_CACHE_REPO:env.OPSMAP_AUTH_STORE_REPO,OPSMAP_MANUAL_PIN_GITHUB_BRANCH:env.OPSMAP_AUTH_STORE_BRANCH,OPSMAP_PRODUCTION_SESSION_ENABLED:'1',OPSMAP_ROAD_ROUTE_ENABLED:productionRoadRouteFlag(env),OPSMAP_PRIVATE_DETAIL_CACHE_ENABLED:'0',OPSMAP_PREPARED_DETAILS_ENABLED:'0',MAP_HYBRID_90DAY_ENABLED:'false'};
 let store;try{if(!authEnv.MAP_STAFF_ID||!authEnv.MAP_STAFF_PASSWORD_HASH||!authEnv.MAP_STAFF_SESSION_SECRET)throw Error();store=isolatedTestStore||createProductionSessionStore({env:authEnv});if(!store)throw Error();}catch{router.use((_q,r)=>r.status(503).json({error:'OPSMAP_AUTH_CONFIGURATION_REQUIRED'}));return {enabled:false};}
 router.use('/internal',(_q,r)=>r.status(404).end());
 let pinStore;try{if(env.OPSMAP_PIN_STORE_REPO&&credentials.pinToken)pinStore=createProductionManualPinGithubStore({repo:env.OPSMAP_PIN_STORE_REPO,token:credentials.pinToken,branch:env.OPSMAP_PIN_STORE_BRANCH});}catch{/* Remain closed; an invalid store never falls back to Stage. */}
 let geocodeStore;try{if(env.OPSMAP_PIN_STORE_REPO&&credentials.pinToken)geocodeStore=createProductionGeocodeBudgetGithubStore({repo:env.OPSMAP_PIN_STORE_REPO,token:credentials.pinToken,branch:env.OPSMAP_PIN_STORE_BRANCH});}catch{/* A missing ledger never creates a fresh allowance. */}
 readers.addressLookupService=createKakaoCoordinateConnection({env,store:geocodeStore});
 const pinEnv={...authEnv,OPSMAP_MANUAL_PIN_STORE_FILE:undefined,OPSMAP_MANUAL_PIN_WRITES:env.OPSMAP_PRODUCTION_PIN_WRITES==='1'?'1':'0',OPSMAP_MANUAL_PIN_DURABLE_CONFIRMED:pinStore?'1':'0',OPSMAP_MANUAL_PIN_WRITER_ID:env.OPSMAP_PIN_WRITER_ID,OPSMAP_MANUAL_PIN_WRITE_AUTHORIZATION:env.OPSMAP_PIN_WRITE_AUTHORIZATION,OPSMAP_MANUAL_PIN_WRITE_APPROVAL_ID:env.OPSMAP_PIN_WRITE_APPROVAL_ID};
 const manual=createManualMapPins({readProjectionScope:readers.readManualPinScope,env:pinEnv,appRoot:path.resolve(publicDir,'..'),store:pinStore,backupStore:pinStore?.backupStore,authorizeWrite:createManualPinAuthorizer({env:pinEnv}),readCoordinate:code=>{const row=readers.getSnapshotMemory()?.rows?.find(r=>r.customerCode===code);return row?{latitude:row.lat,longitude:row.lng}:null;},readCustomer:code=>readProductionManualPinCustomer(readers,code,{env}),readCurrentCustomer:code=>readProductionManualPinCustomer(readers,code,{env,requireFresh:true})});
 const readStoredStaffHistory=createStoredStaffDriverHistoryReader({readSnapshot:readers.readPhase2bSnapshot,readObservedDeliveryDate:readers.phase2bTodayStatus});
 const readObservedStoreAddress=createObservedStoreAddressReader({readSnapshot:readers.readPhase2bSnapshot,readObservedDeliveryDate:readers.phase2bTodayStatus});
 const roadRouteBudget=createProductionRoadBudget({env,token:credentials.authToken});
 const shadowAppRoot=path.resolve(publicDir,'..');
 const shadow=createProductionShadowRuntime(env,{appRoot:shadowAppRoot});
 const api=mountProductionMapApi(router,{...readers,roadRouteBudget,readStoredStaffHistory,readObservedStoreAddress,readApprovedCoordinateSearch,callHub:typeof readers.callHub==='function'?createProductionDetailReader(readers.callHub,{env}):undefined,publicDir:root,previewEnabled:()=>true,requireView:(_q,_r,n)=>n(),authOptions:{env:authEnv,sessionStore:store,sales53Enabled:sales53.enabled},hybridEnabled:()=>false,getShadowCoverageState:shadow.state,getLocalDataEvidence:shadow.evidence,mountPrivateExtensions:binding=>{
  sales53.bind(binding);
  mountShadowCoverage({...binding,staffResponseGuarded:true,readDirectory:shadow.readDirectory,appRoot:shadowAppRoot,readPreservedMap:()=>{
   const saved=readers.getSnapshotMemory?.();
   return Array.isArray(saved?.rows)?{count:saved.rows.length,asOf:saved.latestDate||null}:null;
  }});
  if(customerRegistry)mountPrivateCustomerRegistry({...binding,registry:customerRegistry,secret:credentials.sessionSecret,readRules:approvedRules,refreshInBackground:refreshCustomerRegistryInBackground});
  mountOfficialAdminBoundaries({...binding,origin:authEnv.MAP_STAFF_ORIGIN});
  manual.mount(binding);
  mountPrivateDriverContact({...binding,enabled:()=>env.OPSMAP_DRIVER_CONTACT_ENABLED==='1',readDriverMaster:readers.readDriverMaster,readAssignment:createDriverAssignmentReader({readBaseVehicles:codes=>readers.sharedBaseCache?.get(codes),readStoredRoute:createDatedDriverRouteReader({today:readers.phase2bKstDate,readTodayStatus:readers.phase2bTodayStatus,readStoredRoute:readers.readStoredDriverRoute})})});
  router.get('/api/vehicle-driver-master',binding.requireStaff,async(q,r)=>{try{if(env.OPSMAP_DRIVER_CONTACT_ENABLED!=='1')return r.status(503).json({error:'DRIVER_CONTACT_DISABLED'});if(!readers.readDriverMaster)return r.status(503).json({error:'DRIVER_SOURCE_NOT_CONFIGURED'});const value=await readers.readDriverMaster(String(q.query.date||''));return binding.requireStaff(q,r,()=>r.json(redactPublicData(value)));}catch{return r.status(503).json({error:'DRIVER_SOURCE_UNAVAILABLE'});}});
  router.get('/api/map-phase2b/preview/search',binding.requireStaff,async(q,r)=>{const text=String(q.query.q||'').trim();if(!text||text.length>200)return r.status(400).json({error:'INVALID_QUERY'});try{const value=await (readers.readUnifiedSearch?readers.readUnifiedSearch(text):readers.callHub?.('unifiedSearch',{q:text,limit:20}));if(!value)return r.status(503).json({error:'SEARCH_SOURCE_NOT_CONFIGURED'});return binding.requireStaff(q,r,()=>r.json(redactPublicData(value)));}catch{return r.status(503).json({error:'SEARCH_SOURCE_UNAVAILABLE'});}});
  router.get('/api/map-phase2b/preview/today-status',binding.requireStaff,async(q,r)=>{const date=readers.normalizeDateValue(q.query.date)||readers.phase2bKstDate();try{const value=await readers.phase2bTodayStatus(date);const vehicle=String(q.query.vehicle||'').trim(),vehicles=vehicle?(value.vehicles||[]).filter(v=>String(v.vehicle)===vehicle):value.vehicles;return binding.requireStaff(q,r,()=>r.json({ok:true,data:redactPublicData({...value,vehicles}),error:null}));}catch(error){return r.status(503).json({error:'DELIVERY_STATUS_UNAVAILABLE',sourceCode:/^DELIVERY_(?:SOURCE|TASK)_[A-Z_]+$/.test(error.code||'')?error.code:'SOURCE_FAILED',sourceHttp:[400,401,403,404,429,500,502,503,504].includes(error.diagnostic?.status)?error.diagnostic.status:null,sourceObservation:error.sourceObservation?.source==='DELIVERY_ADMIN_READ'&&error.sourceObservation.requestedDate===date?error.sourceObservation:null});}});

  const staffSnapshotRows=new WeakMap(), snapshotTransfer=createSnapshotTransfer();
  const readStaffSnapshot=async()=>{
   const [snap,rules]=await Promise.all([readers.readPhase2bSnapshot(),approvedRules()]);
   if(!Array.isArray(snap?.rows))return null;
   const stamp=JSON.stringify(rules);
   let projection=staffSnapshotRows.get(snap.rows);
   if(projection?.stamp!==stamp){
    projection={stamp,rows:snap.rows.map(row=>holdReviewedLegacyPoint(row,rules))};
    staffSnapshotRows.set(snap.rows,projection);
   }
   return {...snap,rows:projection.rows};
  };
  const safeRows=rows=>(rows||[]).map(row=>{const clean=redactPublicData(row);for(const field of ['address','customerAddress','detailAddress','addressDetail'])delete clean[field];return clean;});
  router.get('/api/map-phase2b/preview/snapshot',binding.requireStaff,compression(),async(q,r)=>{
   try{
    const snap=await readStaffSnapshot();
    if(!snap)return r.status(503).json({error:'PHASE2B_SNAPSHOT_NOT_READY'});
    const meta=readers.phase2bSnapshotMeta(snap);
    const projection=snapshotTransfer(snap.rows,meta,safeRows);
    return binding.requireStaff(q,r,()=>sendSnapshotTransfer(q,r,projection,meta));
   }catch{return r.status(503).json({error:'PHASE2B_SNAPSHOT_UNAVAILABLE'});}
  });
  mountPrivateCustomerSearch({app:router,requireStaff:binding.requireStaff,readSnapshot:readStaffSnapshot,searchMaster:env.OPSMAP_PRIVATE_READER_ENABLED==='true'?(q,options)=>protectedHubRead('customerSearch',{q,limit:50},{...options,useCache:false,privateRead:true,maxResponseBytes:65536}):null});
  router.get('/api/map-phase2b/preview/route-plan',binding.requireStaff,async(q,r)=>{const date=readers.normalizeDateValue(q.query.date),vehicle=String(q.query.vehicle||'');if(!date||!vehicle||vehicle.length>40)return r.status(400).json({error:'INVALID_ROUTE'});try{const payload=await (readers.readStoredRoute?readers.readStoredRoute(date,vehicle):readers.callHub?.('routePlan',{date,vehicle}));if(!payload)return r.status(503).json({error:'ROUTE_SOURCE_NOT_CONFIGURED'});return binding.requireStaff(q,r,()=>r.json(redactPublicData(payload)));}catch{return r.status(503).json({error:'ROUTE_SOURCE_UNAVAILABLE'});}});

  router.get('/admin-features.js',binding.requireStaff,(_q,r)=>r.type('js').set('Cache-Control','private,no-store').send('window.ADMIN_FEATURES=[];window.OPSMAP_OPTIONAL_FEATURE_STATUS={state:"DISABLED",reason:"NOT_CONFIGURED"};'));
  router.get('/vehicle-data.js',binding.requireStaff,async(_q,r)=>{try{const text=await fs.readFile(path.join(publicDir,'vehicle-data.js'),'utf8'),match=text.match(/^\s*window\.[A-Z_]+\s*=\s*([\s\S]*?);?\s*$/);if(!match)throw Error();r.type('js').set('Cache-Control','private,no-store').send('window.VEHICLE_AREA_DATA='+JSON.stringify(redactPublicData(JSON.parse(match[1])))+';');}catch{r.status(503).json({error:'REFERENCE_DATA_UNAVAILABLE'});}});
 }});
 router.use('/api',(_q,r)=>r.status(404).json({error:'OPSMAP_API_NOT_AVAILABLE'}));router.get('/',(_q,r)=>r.sendFile(path.join(root,'map-phase2b-preview.html')));router.use(express.static(root));router.use((_q,r)=>r.status(404).end());return {enabled:true,status:api.status};
}
