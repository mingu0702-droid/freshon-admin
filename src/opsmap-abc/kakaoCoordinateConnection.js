// One staff-only REST path; only request hashes/counts are durable, never API coordinates.
import {createHash} from 'node:crypto';
import {coordinateAddressHash,externalCoordinateAddress} from './opsmapAutoCoordinates.js';
import {classifyCoordinateLookup,prepareRecoveryCoordinateAddress} from '../coordinateLookupOutcome.js';
import {addStaffTiming} from './staffLatency.js';
import {verifiedRegionQuery,verifiedRegionDocuments} from './administrativePlaceSearch.js';
export const KAKAO_GEOCODE_EPOCH='R10_USER_CONFIRMED_20261103';
export const KAKAO_DIAGNOSTIC_ADDRESS='경기도 오산시 원동 380-38';
export const KAKAO_EXPECTED_APP_ID='1464792';
export const createKakaoGeocodeLedger=()=>({schema:1,epoch:KAKAO_GEOCODE_EPOCH,historicalConsumed:250,used:0,days:{},queries:{},diagnosticUsed:false,diagnosticPassed:false,blocked:false});
const hash=text=>createHash('sha256').update(text,'utf8').digest('hex');
const fail=(code,status=503)=>{throw Object.assign(Error(code),{code,status});};
const day=stamp=>new Date(stamp+32400000).toISOString().slice(0,10);
const addressPermitCount=3;
const addressPermitLifetimeMs=5*60_000;
const safePlaceQuery=value=>{
 const text=value.normalize('NFKC').trim().replace(/ +/g,' ');
 return text.length>=2&&text.length<=100&&/^[가-힣a-z0-9 ()·.,&'-]+$/i.test(text)&&
  /[가-힣a-z]/i.test(text)&&!/^[a-z]\d+$/i.test(text)&&
  !/비밀|비번|암호|출입|현관|도어|잠금|연락|전화|password|passcode|access\s*code|(?:01[016789])[- ]?\d{3,4}[- ]?\d{4}/i.test(text)?text:null;
};
function interactiveDocuments(body,mode){
 const label=value=>typeof value==='string'?value.trim().slice(0,200):'';
 const found=new Map();
 for(const row of body.documents){
  const x=Number(row?.x),y=Number(row?.y);
  if(x<124||x>132||y<33||y>39.5||!Number.isFinite(x)||!Number.isFinite(y))continue;
  const road=label(mode==='place'?row.road_address_name:row.road_address?.address_name);
  const lot=label(mode==='place'?row.address_name:row.address?.address_name||row.address_name);
  const place=mode==='place'?label(row.place_name):'';
  if(!(road||lot)||(mode==='place'&&!place))continue;
  const result={x:String(x),y:String(y),address_name:road||lot};
  if(road)result.road_address={address_name:road};
  if(lot)result.address={address_name:lot};
  if(place)result.place_name=place;
  found.set(JSON.stringify([road,lot,place,x,y]),result);
 }
 return [...found.values()];
}

export function createKakaoCoordinateConnection({env=process.env,store,independentAddressLookup=()=>null,stageAddressApproved=false,enableAddressPermits=false,now=Date.now,fetchImpl=globalThis.fetch}={}) {
 const externalDisabled=env.OPSMAP_STAGE_VERIFY_ONLY==='1'&&!stageAddressApproved;
 const configuredLimit=Number(env.OPSMAP_KAKAO_GEOCODING_DAILY_LIMIT||100);
 const dailyLimit=Number.isSafeInteger(configuredLimit)&&configuredLimit>=1&&configuredLimit<=1000?configuredLimit:100;
 let blocked=false,cooldownUntil=0,lastProviderAt=0,providerQueue=Promise.resolve();const pending=new Map();
 const permitsEnabled=enableAddressPermits&&store?.supportsAddressPermits===true;
 let addressPermits,permitFill,permitFillWarming,warmedDay;
 const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
 const providerRequest=work=>{const task=providerQueue.catch(()=>{}).then(async()=>{const delay=250-(Date.now()-lastProviderAt);if(delay>0)await wait(delay);lastProviderAt=Date.now();return work();});providerQueue=task;return task;};
 const proof=()=>{
  const key=String(env.KAKAO_REST_API_KEY||'').trim();
  return /^[a-f0-9]{32}$/i.test(key)&&env.OPSMAP_KAKAO_FREE_QUOTA_VERIFIED==='1'&&env.OPSMAP_KAKAO_PAID_API_DISABLED==='1'&&
   env.KAKAO_MAP_APP_ID===KAKAO_EXPECTED_APP_ID&&hash(key)===env.OPSMAP_KAKAO_REST_KEY_SHA256;
 };
 const validate=state=>{
  if(state?.schema!==1||state.epoch!==KAKAO_GEOCODE_EPOCH||state.historicalConsumed!==250||!Number.isSafeInteger(state.used)||state.used<0||
   !state.days||!state.queries||typeof state.diagnosticUsed!=='boolean'||typeof state.diagnosticPassed!=='boolean'||typeof state.blocked!=='boolean')fail('GEOCODE_LEDGER_INVALID');
  return state;
 };
 const transaction=(work,options)=>{if(!store?.durable||typeof store.transaction!=='function')fail('GEOCODE_DURABLE_LEDGER_REQUIRED');return store.transaction((state,commit,revision)=>work(validate(state),commit,revision),options);};
 const keywordProof=()=>env.OPSMAP_KAKAO_KEYWORD_FREE_QUOTA_VERIFIED==='1';
 const permitOpen=batch=>batch?.day===day(now())&&now()<batch.expiresAt;
 const availablePermits=()=>!blocked&&permitOpen(addressPermits)?addressPermits.remaining:0;
 function requireAddressApproval(){
  if(externalDisabled||env.OPSMAP_KAKAO_GEOCODING_ENABLED!=='1')fail('GEOCODING_DISABLED');
  if(!proof())fail('TARGET_APP_FREE_QUOTA_UNVERIFIED');
  if(blocked)fail('GEOCODE_AUTOMATICALLY_BLOCKED');
  if(now()<cooldownUntil)fail('GEOCODE_RETRY_COOLDOWN');
 }
 function fillAddressPermits(assertCurrent,options,warming=false,renewOnly=false){
  if(permitFill)return permitFill;
  const expired=addressPermits;
  const recoverable=expired?.revision&&expired.remaining>0&&expired.day===day(now());
  const fill=transaction(async(state,commit,revision)=>{
   requireAddressApproval();
   if(state.blocked)fail('GEOCODE_AUTOMATICALLY_BLOCKED');
   if(!state.diagnosticPassed)fail('GEOCODING_DISABLED');
   await assertCurrent();
   const stamp=now(),today=day(stamp),charged=state.days[today]??0;
   const permitDays=state.addressPermitDays??{};
   const previouslyReserved=permitDays[today]??0;
   if(!Number.isSafeInteger(charged)||charged<0||
     typeof permitDays!=='object'||Array.isArray(permitDays)||
     !Number.isSafeInteger(previouslyReserved)||previouslyReserved<0||previouslyReserved>charged)fail('GEOCODE_LEDGER_INVALID');
   // The five-minute lease may be renewed only in the same process, on the
   // same day, after a fresh read proves the exact prepaid ledger is intact.
   if(recoverable&&expired.day===today&&expired.revision===revision){
    addressPermits={...expired,expiresAt:stamp+addressPermitLifetimeMs};
    return;
   }
   if(renewOnly){addressPermits=null;return;}
   const remaining=Math.min(addressPermitCount,dailyLimit-charged);
   if(warming&&remaining<addressPermitCount)return;
   if(remaining<=0)fail('GEOCODE_DAILY_LIMIT',429);
   if(!Number.isSafeInteger(state.used+remaining))fail('GEOCODE_LEDGER_INVALID');
   // Charge the full batch with the existing durable CAS before making it available.
   // Restarted processes never restore or refund unused permits from this record.
   state.used+=remaining;
   state.days[today]=charged+remaining;
   state.addressPermitDays={...permitDays,[today]:previouslyReserved+remaining};
   const savedRevision=await commit(state);
   addressPermits={day:today,expiresAt:stamp+addressPermitLifetimeMs,remaining,revision:savedRevision};
  },{reservation:true,...options,forceFresh:Boolean(recoverable)}).finally(()=>{
   if(permitFill===fill){permitFill=null;permitFillWarming=false;}
  });
  permitFillWarming=warming;
  return permitFill=fill;
 }
 async function warmAddressPermits(assertCurrent){
  if(!permitsEnabled||availablePermits()||permitFill)return;
  await assertCurrent();
  if(availablePermits()||permitFill)return;
  requireAddressApproval();
  const today=day(now()), renewOnly=addressPermits?.day===today&&addressPermits.remaining>0;
  if(!renewOnly&&warmedDay===today)return;
  warmedDay=today;
  const started=performance.now(), timings={}, requests={GET:0,PUT:0};
  try{
   await fillAddressPermits(assertCurrent,{onTiming:(phase,ms)=>{timings[phase]=Math.round(ms*100)/100;},
    onRequest:method=>{requests[method]++;}},true,renewOnly);
  }finally{
   console.info(JSON.stringify({component:'opsmap-geocode-prewarm',renewOnly,available:availablePermits(),
    totalMs:Math.round(performance.now()-started),requests,...timings}));
  }
 }
 async function takeAddressPermit(assertCurrent,options){
  await assertCurrent();
  requireAddressApproval();
  while(!availablePermits()){
   const joinedWarm=permitFillWarming;
   try{await fillAddressPermits(assertCurrent,options);}
   catch(error){
    if(!joinedWarm||!['STAFF_LOGIN_REQUIRED','GEOCODE_SESSION_EXPIRED','STAGE_ADDRESS_CANCELLED'].includes(error.code||error.message))throw error;
   }
   await assertCurrent();
   requireAddressApproval();
   // A background warm can decline near the daily cap or lose its own session.
   if(joinedWarm&&!availablePermits())continue;
   if(!permitOpen(addressPermits))fail('GEOCODE_RETRY_COOLDOWN');
  }
  // Claim exactly once without yielding between the availability check and debit.
  addressPermits.remaining--;
  return addressPermits;
 }
 const status=async()=>{
  const independentEnabled=Boolean(independentAddressLookup());
  if(externalDisabled)return {enabled:false,independentEnabled,reason:'GEOCODING_DISABLED',retention:'REQUEST_ONLY'};
  if(!proof())return {enabled:false,independentEnabled,reason:'TARGET_APP_FREE_QUOTA_UNVERIFIED',retention:'REQUEST_ONLY'};
  try{return await transaction(async state=>{
   if(permitsEnabled&&state.blocked){blocked=true;addressPermits=null;}
   const enabled=env.OPSMAP_KAKAO_GEOCODING_ENABLED==='1'&&state.diagnosticPassed&&!state.blocked&&!blocked;
   return {enabled,independentEnabled,keywordEnabled:enabled&&keywordProof(),addressPermitsAvailable:enabled?availablePermits():0,
   diagnosticAvailable:env.OPSMAP_KAKAO_DIAGNOSTIC_ENABLED==='1'&&!state.diagnosticUsed&&!state.blocked&&!blocked,
   reason:state.blocked||blocked?'GEOCODE_AUTOMATICALLY_BLOCKED':enabled?'READY':state.diagnosticPassed?'GEOCODING_DISABLED':'DIAGNOSTIC_REQUIRED',
   dailyLimit,dailyUsed:Number(state.days[day(now())]||0),epoch:state.epoch,retention:'REQUEST_ONLY',lastAttempt:state.lastAttempt||null};},{status:true});}
  catch{return {enabled:false,independentEnabled,reason:'GEOCODE_DURABLE_LEDGER_REQUIRED',retention:'REQUEST_ONLY'};}
 };
 // An address evidence miss may prepare the private CAS read while the
 // browser is receiving the evidence. This step does not reserve a slot.
 const prepareReservation=async onRequest=>{
  if(externalDisabled||!proof()||blocked||now()<cooldownUntil||env.OPSMAP_KAKAO_GEOCODING_ENABLED!=='1'||availablePermits()||permitFill)return;
  await transaction(()=>{}, {reservation:true,onRequest});
 };
 const lookup=async(query,{diagnostic=false,mode='exact',assertCurrent=async()=>{}}={})=>{
  if(typeof query!=='string'||query.normalize('NFKC').trim().length>200||
     !['exact','address','place','interactive-place','region','official'].includes(mode)||(diagnostic&&mode!=='exact'))fail('GEOCODE_QUERY_INVALID',400);
  if(mode==='official'){
   const index=independentAddressLookup();
   if(!index)fail('OFFICIAL_ADDRESS_LOOKUP_DISABLED');
   await assertCurrent();
   const point=index.lookup(query);
   await assertCurrent();
   if(point?.kind){
    const {kind,road,lot,points}=point;
    const documents=points.map(([lat,lng],i)=>({x:String(lng),y:String(lat),address_name:road,
     ...(kind==='CHOOSE'?{place_name:'공식 위치 후보 '+(i+1)}:{})}));
    return {ok:true,data:{documents,status:documents.length?'OK':'ZERO_RESULT',resolution:{kind,road,lot},
     source:'OFFICIAL_PUBLIC_BUILDING',retention:'REQUEST_ONLY',coordinatePersistence:false}};
   }
   const documents=point?[{x:String(point.lng),y:String(point.lat)}]:[];
   return {ok:true,data:{documents,status:point?'OK':'ZERO_RESULT',
    resolution:{kind:point?'EXACT':'ZERO_RESULT'},source:'OFFICIAL_PUBLIC_BUILDING',retention:'REQUEST_ONLY',coordinatePersistence:false}};
  }
  if(externalDisabled)fail('GEOCODING_DISABLED');
  const place=mode==='place'||mode==='interactive-place';
  const region=mode==='region';
  const safe=place||region?null:externalCoordinateAddress(query.normalize('NFKC').replace(/ +/g,' ').trim().replace(/(동|읍|면|리|대로|로|길)(\d+(?:-\d+)?)$/,'$1 $2'));
  const address=region?verifiedRegionQuery(query):place?safePlaceQuery(query):safe?prepareRecoveryCoordinateAddress(safe).query:null;
  if(!address)fail('GEOCODE_QUERY_INVALID',400);
  if(!proof())fail('TARGET_APP_FREE_QUOTA_UNVERIFIED');
  if(place&&!keywordProof())fail('TARGET_APP_KEYWORD_FREE_QUOTA_UNVERIFIED');
  if(blocked)fail('GEOCODE_AUTOMATICALLY_BLOCKED');
  if(now()<cooldownUntil)fail('GEOCODE_RETRY_COOLDOWN',503);
  if(diagnostic&&address!==KAKAO_DIAGNOSTIC_ADDRESS)fail('DIAGNOSTIC_ADDRESS_REJECTED',400);
  const queryHash=coordinateAddressHash(address),key=(diagnostic?'diagnostic':mode)+':'+queryHash;
  const shared=pending.get(key);
  if(shared){await assertCurrent();const result=await shared;await assertCurrent();return {...result,githubRequests:undefined,serverTimings:undefined};}
  const task=(async()=>{
   await assertCurrent();
   const reservationStarted=performance.now();
   let reservationAuthMs=0;
   const githubRequests={reads:0,writes:0},serverTimings={};
   const budgetOptions={reservation:!diagnostic,onRequest:method=>githubRequests[method==='GET'?'reads':'writes']++,
    onTiming:(phase,ms)=>{serverTimings[phase]=ms;}};
   let permit;
   if(permitsEnabled&&!diagnostic&&(mode==='address'||place||region)){
    const ready=availablePermits()>0;
    permit=await takeAddressPermit(assertCurrent,budgetOptions);
    serverTimings.geocodePermitReady=Number(ready);
    console.info(JSON.stringify({component:'opsmap-geocode-permit',date:permit.day,mode,ready}));
   }else await transaction(async(state,commit)=>{
    if(state.blocked||blocked)fail('GEOCODE_AUTOMATICALLY_BLOCKED');
    if(diagnostic){if(env.OPSMAP_KAKAO_DIAGNOSTIC_ENABLED!=='1'||state.diagnosticUsed)fail('DIAGNOSTIC_ALREADY_USED',429);}
    else if(env.OPSMAP_KAKAO_GEOCODING_ENABLED!=='1'||!state.diagnosticPassed)fail('GEOCODING_DISABLED');
    const today=day(now()),count=Number(state.days[today]||0);
    if(!Number.isSafeInteger(count)||count<0||count>=dailyLimit)fail('GEOCODE_DAILY_LIMIT',429);
    const authStarted=performance.now();
    await assertCurrent();
    reservationAuthMs=performance.now()-authStarted;
    state.used++;state.days[today]=count+1;state.queries[today+':'+queryHash]=Number(state.queries[today+':'+queryHash]||0)+1;
    if(diagnostic)state.diagnosticUsed=true;
    await commit(state);
   },budgetOptions);
   const ledgerReservationMs=performance.now()-reservationStarted-reservationAuthMs;
   const providerQueued=performance.now();
   // Keep the queue until response validation and its block/cooldown decision complete.
   return providerRequest(async()=>{
    let stage='PROVIDER_REQUEST',providerHttp=null,providerStarted=null,providerDurationMs=null;const started=now();
    try{
     await assertCurrent();
     if(blocked)fail('GEOCODE_AUTOMATICALLY_BLOCKED');
     if(now()<cooldownUntil)fail('GEOCODE_RETRY_COOLDOWN');
     if(permit){
      requireAddressApproval();
      if(place&&!keywordProof())fail('TARGET_APP_KEYWORD_FREE_QUOTA_UNVERIFIED');
      if(!permitOpen(permit))fail('GEOCODE_RETRY_COOLDOWN');
     }
     const url=new URL(place?'https://dapi.kakao.com/v2/local/search/keyword.json':'https://dapi.kakao.com/v2/local/search/address.json');
     url.searchParams.set('query',address);
     if(!place)url.searchParams.set('analyze_type',mode==='address'?'similar':'exact');
     url.searchParams.set('size',place?'15':'30');
     providerStarted=performance.now();
     serverTimings.geocodeProviderQueue=providerStarted-providerQueued;
     const response=await fetchImpl(url,{method:'GET',headers:{Authorization:'KakaoAK '+String(env.KAKAO_REST_API_KEY).trim()},signal:AbortSignal.timeout(6000),redirect:'error',cache:'no-store'});
     const received=performance.now();
     serverTimings.geocodeProviderHeaders=received-providerStarted;
     providerHttp=response.status;stage='PROVIDER_HEADERS';
     if(!response.ok)fail('KAKAO_HTTP_REJECTED',502);
     const appHeader=['x-kakao-app-id','x-kakao-appid'].map(name=>response.headers?.get?.(name)).find(value=>value!=null);
     if(appHeader!==undefined&&appHeader!==KAKAO_EXPECTED_APP_ID)fail('KAKAO_RESPONSE_APP_MISMATCH',502);
     stage='PROVIDER_BODY';let body;
     try{body=await response.json();}catch{fail('KAKAO_JSON_INVALID',502);}
     const parsed=performance.now();
     serverTimings.geocodeProviderBody=parsed-received;
     providerDurationMs=Math.round(parsed-providerStarted);
     stage='CONTRACT';if(!Array.isArray(body?.documents)||typeof body.meta?.is_end!=='boolean')fail('KAKAO_RESPONSE_INVALID',502);
     const {point,resolution}=region?{point:null,resolution:null}:place?{point:null,resolution:{kind:body.meta.is_end?'KEYWORD':'TRUNCATED',candidateCount:body.documents.length}}:classifyCoordinateLookup(body,address);
     const eligible=region?verifiedRegionDocuments(body.documents,address):body.documents;
     const documents=mode==='exact'?(point?[{address_name:address,x:String(point.lng),y:String(point.lat)}]:[]):
      interactiveDocuments({documents:eligible},place?'place':mode);
     if(mode!=='exact'&&eligible.length&&!documents.length)fail('KAKAO_RESPONSE_INVALID',502);
     const results=region?{kind:documents.length?'ADMINISTRATIVE_REGION':'ADMINISTRATIVE_UNVERIFIED'}:resolution;
     if(diagnostic&&!point)fail('KAKAO_DIAGNOSTIC_NOT_EXACT',409);
     stage='LEDGER_COMPLETION';if(diagnostic)await transaction(async(state,commit)=>{state.diagnosticPassed=true;await commit(state);});
     stage='SESSION_RECHECK';
     await assertCurrent();
     return {ok:true,providerDurationMs,ledgerReservationMs,githubRequests,serverTimings,data:{documents,status:documents.length||region?'OK':'ZERO_RESULT',exact:!!point,
      diagnostic,providerHttp:200,responseAppId:appHeader||null,resolution:results,retention:'REQUEST_ONLY',coordinatePersistence:false}};
    }catch(error){
     if(['GEOCODE_SESSION_EXPIRED','GEOCODE_RETRY_COOLDOWN','GEOCODE_AUTOMATICALLY_BLOCKED',
       'STAGE_BATCH_GENERATION_CHANGED','STAGE_ADDRESS_CANCELLED'].includes(error?.code))throw error;
     if(providerDurationMs===null&&providerStarted!==null)providerDurationMs=Math.round(performance.now()-providerStarted);
     const transportCode=['UND_ERR_CONNECT_TIMEOUT','UND_ERR_HEADERS_TIMEOUT','UND_ERR_SOCKET','ENOTFOUND','EAI_AGAIN','ETIMEDOUT','ECONNREFUSED','ECONNRESET','CERT_HAS_EXPIRED','UNABLE_TO_VERIFY_LEAF_SIGNATURE'].includes(error?.cause?.code)?error.cause.code:null;
     const code=/^KAKAO_[A-Z_]+$/.test(error?.code||'')?error.code:stage==='LEDGER_COMPLETION'?'KAKAO_LEDGER_COMPLETION_FAILED':['TimeoutError','AbortError'].includes(error?.name)?'KAKAO_TIMEOUT':stage==='PROVIDER_REQUEST'?'KAKAO_NETWORK_FAILED':'KAKAO_LOOKUP_FAILED';
     const lastAttempt={stage,code,providerHttp:Number.isInteger(providerHttp)?providerHttp:null,transportCode,elapsedMs:Math.max(0,now()-started)};
     // Authentication/quota/unsafe contracts stop shared calls. A transport outage
     // only backs off: one network error must not disable the rest of the day.
     const transient=['KAKAO_TIMEOUT','KAKAO_NETWORK_FAILED'].includes(code)||Number.isInteger(providerHttp)&&providerHttp>=500;
     if(transient)cooldownUntil=now()+30000;else {blocked=true;addressPermits=null;}
     try{await transaction(async(state,commit)=>{if(!transient)state.blocked=true;state.lastAttempt=lastAttempt;await commit(state);});}catch{blocked=true;}
     throw Object.assign(Error(code),{code,status:502,providerHttp:lastAttempt.providerHttp,providerDurationMs});
    }
   });
  })();pending.set(key,task);try{return await task;}finally{pending.delete(key);}
 };
 const configuration=async({javascriptKey=env.KAKAO_MAP_JAVASCRIPT_KEY}={})=>{
  const key=String(env.KAKAO_REST_API_KEY||'').trim(),js=String(javascriptKey||'').trim();
  const missing=[];
  if(!/^[a-f0-9]{32}$/i.test(key))missing.push('KAKAO_REST_API_KEY');
  if(env.KAKAO_MAP_APP_ID!==KAKAO_EXPECTED_APP_ID)missing.push('KAKAO_MAP_APP_ID');
  if(!key||hash(key)!==env.OPSMAP_KAKAO_REST_KEY_SHA256)missing.push('OPSMAP_KAKAO_REST_KEY_SHA256');
  if(env.OPSMAP_KAKAO_FREE_QUOTA_VERIFIED!=='1')missing.push('OPSMAP_KAKAO_FREE_QUOTA_VERIFIED');
  if(env.OPSMAP_KAKAO_PAID_API_DISABLED!=='1')missing.push('OPSMAP_KAKAO_PAID_API_DISABLED');
  if(env.OPSMAP_KAKAO_DIAGNOSTIC_ENABLED!=='1')missing.push('OPSMAP_KAKAO_DIAGNOSTIC_ENABLED');
  return {restKeySettingName:'KAKAO_REST_API_KEY',restKeyPresent:!!key,restKeySha256:key?hash(key):null,javascriptKeySha256:js?hash(js):null,
   expectedAppId:KAKAO_EXPECTED_APP_ID,configuredAppId:env.KAKAO_MAP_APP_ID||null,sameAppVerification:'USER_CONFIRMED_CONSOLE_AND_PRODUCTION_KEY_SOURCE_HASH_PIN',
   evidence:{source:'USER_DEVELOPER_CONSOLE_20261103',appId:KAKAO_EXPECTED_APP_ID,addressDailyUsed:0,addressDailyQuota:100000,mapSdkUsed:14,mapSdkQuota:300000,paidApiEnabled:false},
   missingGateSettings:missing,...await status()};
 };
 return {status,lookup,configuration,prepareReservation,warmAddressPermits};
}
export function mountKakaoCoordinateConnection({app,requireStaff,isSessionCurrent,service,jsonBody,origin}){
 const respond=diagnostic=>async(req,res)=>{
  res.set('Cache-Control','private, no-store');
  try{
   if(!origin||req.get('origin')!==new URL(origin).origin||req.get('sec-fetch-site')&&!['same-origin','none'].includes(req.get('sec-fetch-site')))fail('GEOCODE_ORIGIN_REJECTED',403);
   const fields=Object.keys(req.body||{});
   if(!req.is('application/json')||!fields.includes('query')||fields.some(key=>key!=='query'&&(key!=='mode'||diagnostic))||
      fields.includes('mode')&&!['address','place','interactive-place','region','official'].includes(req.body.mode))fail('GEOCODE_QUERY_INVALID',400);
   const sessionKey=res.locals.staffSession?.key;
   const assertCurrent=async()=>{
    if(res.destroyed||res.writableEnded)fail('STAGE_ADDRESS_CANCELLED',499);
    if(!isSessionCurrent)return;
    const started=performance.now();
    try{if(!await isSessionCurrent(req,sessionKey))fail('GEOCODE_SESSION_EXPIRED',401);}
    finally{addStaffTiming(res,'session',performance.now()-started);}
   };
   const {providerDurationMs,ledgerReservationMs,githubRequests,serverTimings,...payload}=await service.lookup(req.body.query,{diagnostic,mode:req.body.mode,assertCurrent});
   addStaffTiming(res,'geocodeLedger',ledgerReservationMs);
   for(const [phase,ms] of Object.entries(serverTimings||{}))addStaffTiming(res,phase,ms);
   if(res.destroyed||res.writableEnded)return;
   return requireStaff(req,res,()=>{
    if(Number.isFinite(providerDurationMs))res.set('Server-Timing','opsmap-kakao-provider;dur='+providerDurationMs);
    if(githubRequests)res.set('X-Opsmap-Geocode-Github',githubRequests.reads+','+githubRequests.writes);
    return res.json(payload);
   });
  }catch(error){if(res.destroyed||res.writableEnded)return;return requireStaff(req,res,()=>{
   if(Number.isFinite(error.providerDurationMs))res.set('Server-Timing','opsmap-kakao-provider;dur='+error.providerDurationMs);
   return res.status(error.status||503).json({ok:false,error:/^[A-Z_]+$/.test(error.code||'')?error.code:'GEOCODE_FAILED',providerHttp:Number.isInteger(error.providerHttp)?error.providerHttp:null});
  });}
 };
 app.post('/api/map-phase2b/private/address-lookup',requireStaff,jsonBody,respond(false));
 app.post('/api/map-phase2b/private/address-lookup-diagnostic',requireStaff,jsonBody,respond(true));
}
