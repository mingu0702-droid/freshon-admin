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
const cancelled=()=>Object.assign(Error('STAGE_ADDRESS_CANCELLED'),{code:'STAGE_ADDRESS_CANCELLED',status:499});
export async function lookupKakaoForResponse(service,query,options,res){
 const controller=new AbortController();
 const onClose=()=>controller.abort(cancelled());
 res.once('close',onClose);
 if(res.destroyed||res.writableEnded)onClose();
 try{return await service.lookup(query,{...options,signal:controller.signal});}
 finally{res.off('close',onClose);}
}
function subscribeToLookup(flight,assertCurrent,signal){
 if(signal?.aborted)throw cancelled();
 const leave=()=>{
  signal?.removeEventListener('abort',leave);
  if(flight.callers.delete(assertCurrent)&&!flight.callers.size)flight.controller?.abort(cancelled());
 };
 flight.callers.add(assertCurrent);
 signal?.addEventListener('abort',leave,{once:true});
 return leave;
}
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

export function createKakaoCoordinateConnection({env=process.env,store,independentAddressLookup=()=>null,stageAddressApproved=false,useProviderInteractiveQuota=false,now=Date.now,fetchImpl=globalThis.fetch}={}) {
 const externalDisabled=env.OPSMAP_STAGE_VERIFY_ONLY==='1'&&!stageAddressApproved;
 const configuredLimit=Number(env.OPSMAP_KAKAO_GEOCODING_DAILY_LIMIT||100);
 const dailyLimit=Number.isSafeInteger(configuredLimit)&&configuredLimit>=1&&configuredLimit<=1000?configuredLimit:100;
 let blocked=false,cooldownUntil=0,lastProviderAt=0,providerQueue=Promise.resolve(),providerQuotaDay=null;const pending=new Map();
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
 const status=async()=>{
  const independentEnabled=Boolean(independentAddressLookup());
  if(externalDisabled)return {enabled:false,independentEnabled,reason:'GEOCODING_DISABLED',retention:'REQUEST_ONLY'};
  if(!proof())return {enabled:false,independentEnabled,reason:'TARGET_APP_FREE_QUOTA_UNVERIFIED',retention:'REQUEST_ONLY'};
  if(useProviderInteractiveQuota){
   const enabled=env.OPSMAP_KAKAO_GEOCODING_ENABLED==='1'&&!blocked;
   return {enabled,independentEnabled,keywordEnabled:enabled&&keywordProof(),providerQuota:true,
    reason:blocked?'GEOCODE_AUTOMATICALLY_BLOCKED':!enabled?'GEOCODING_DISABLED':
     providerQuotaDay===day(now())?'GEOCODE_DAILY_LIMIT':'READY',retention:'REQUEST_ONLY'};
  }
  try{return await transaction(async state=>{
   const enabled=env.OPSMAP_KAKAO_GEOCODING_ENABLED==='1'&&state.diagnosticPassed&&!state.blocked&&!blocked;
   return {enabled,independentEnabled,keywordEnabled:enabled&&keywordProof(),
   diagnosticAvailable:env.OPSMAP_KAKAO_DIAGNOSTIC_ENABLED==='1'&&!state.diagnosticUsed&&!state.blocked&&!blocked,
   reason:state.blocked||blocked?'GEOCODE_AUTOMATICALLY_BLOCKED':enabled?'READY':state.diagnosticPassed?'GEOCODING_DISABLED':'DIAGNOSTIC_REQUIRED',
   dailyLimit,dailyUsed:Number(state.days[day(now())]||0),epoch:state.epoch,retention:'REQUEST_ONLY',lastAttempt:state.lastAttempt||null};},{status:true});}
  catch{return {enabled:false,independentEnabled,reason:'GEOCODE_DURABLE_LEDGER_REQUIRED',retention:'REQUEST_ONLY'};}
 };
 // An address evidence miss may prepare the private CAS read while the
 // browser is receiving the evidence. This step does not reserve a slot.
 const prepareReservation=async onRequest=>{
  if(useProviderInteractiveQuota||externalDisabled||!proof()||blocked||now()<cooldownUntil||env.OPSMAP_KAKAO_GEOCODING_ENABLED!=='1')return;
  await transaction(()=>{}, {reservation:true,onRequest});
 };
 const lookup=async(query,{diagnostic=false,mode='exact',assertCurrent=async()=>{},signal}={})=>{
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
  const providerQuota=useProviderInteractiveQuota&&!diagnostic;
  const addressInput=query.normalize('NFKC').replace(/ +/g,' ').trim().replace(/(동|읍|면|리|대로|로|길)(\d+(?:-\d+)?)$/,'$1 $2');
  const shortAddress=providerQuota&&mode==='address'&&addressInput.length<8&&
   /^[가-힣]+(?:동|읍|면|리|가|대로|로|길) \d+(?:-\d+)?$/.test(addressInput);
  const safe=place||region?null:externalCoordinateAddress(addressInput)||(shortAddress?addressInput:null);
  const address=region?verifiedRegionQuery(query):place?safePlaceQuery(query):
   shortAddress?addressInput:safe?prepareRecoveryCoordinateAddress(safe).query:null;
  if(!address)fail('GEOCODE_QUERY_INVALID',400);
  if(!proof())fail('TARGET_APP_FREE_QUOTA_UNVERIFIED');
  if(place&&!keywordProof())fail('TARGET_APP_KEYWORD_FREE_QUOTA_UNVERIFIED');
  if(blocked)fail('GEOCODE_AUTOMATICALLY_BLOCKED');
  if(now()<cooldownUntil)fail('GEOCODE_RETRY_COOLDOWN',503);
  if(providerQuota){
   if(env.OPSMAP_KAKAO_GEOCODING_ENABLED!=='1')fail('GEOCODING_DISABLED');
   if(providerQuotaDay===day(now()))fail('GEOCODE_DAILY_LIMIT',429);
  }
  if(diagnostic&&address!==KAKAO_DIAGNOSTIC_ADDRESS)fail('DIAGNOSTIC_ADDRESS_REJECTED',400);
  const queryHash=coordinateAddressHash(address),key=(diagnostic?'diagnostic':mode)+':'+queryHash;
  const assertCaller=()=>{
   if(signal?.aborted)throw cancelled();
   return assertCurrent();
  };
  const shared=pending.get(key);
  if(shared&&!shared.controller?.signal.aborted){
   const leave=subscribeToLookup(shared,assertCaller,signal);
   try{
    await assertCaller();
    const result=await shared.task;
    await assertCaller();
    return {...result,githubRequests:undefined,serverTimings:undefined};
   }finally{leave();}
  }
  const flight={controller:providerQuota?new AbortController():null,callers:new Set()};
  const leave=subscribeToLookup(flight,assertCaller,signal);
  const assertFlight=async()=>{
   if(!providerQuota)return assertCaller();
   let rejection;
   for(const caller of flight.callers){
    try{await caller();if(flight.callers.has(caller))return;}
    catch(error){rejection=error;}
   }
   throw rejection||cancelled();
  };
  const task=(async()=>{
   await assertFlight();
   const reservationStarted=performance.now();
   let reservationAuthMs=0;
   const githubRequests={reads:0,writes:0},serverTimings={};
   const budgetOptions={reservation:!diagnostic,onRequest:method=>githubRequests[method==='GET'?'reads':'writes']++,
    onTiming:(phase,ms)=>{serverTimings[phase]=ms;}};
   if(!providerQuota)await transaction(async(state,commit)=>{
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
   const ledgerReservationMs=providerQuota?0:performance.now()-reservationStarted-reservationAuthMs;
   const providerQueued=performance.now();
   // Keep the queue until response validation and its block/cooldown decision complete.
   return providerRequest(async()=>{
    let stage='PROVIDER_REQUEST',providerHttp=null,providerStarted=null,providerDurationMs=null;const started=now();
    try{
     await assertFlight();
     if(blocked)fail('GEOCODE_AUTOMATICALLY_BLOCKED');
     if(now()<cooldownUntil)fail('GEOCODE_RETRY_COOLDOWN');
     if(providerQuota&&providerQuotaDay===day(now()))fail('GEOCODE_DAILY_LIMIT',429);
     const url=new URL(place?'https://dapi.kakao.com/v2/local/search/keyword.json':'https://dapi.kakao.com/v2/local/search/address.json');
     url.searchParams.set('query',address);
     if(!place)url.searchParams.set('analyze_type',mode==='address'?'similar':'exact');
     url.searchParams.set('size',place?'15':'30');
     providerStarted=performance.now();
     serverTimings.geocodeProviderQueue=providerStarted-providerQueued;
     const timeout=AbortSignal.timeout(6000);
     const providerSignal=flight.controller?AbortSignal.any([timeout,flight.controller.signal]):timeout;
     const response=await fetchImpl(url,{method:'GET',headers:{Authorization:'KakaoAK '+String(env.KAKAO_REST_API_KEY).trim()},signal:providerSignal,redirect:'error',cache:'no-store'});
     const received=performance.now();
     serverTimings.geocodeProviderHeaders=received-providerStarted;
     providerHttp=response.status;stage='PROVIDER_HEADERS';
     if(providerQuota&&!response.ok&&(providerHttp===429||providerHttp===400&&
        (await response.json().catch(()=>null))?.code===-10)){
      providerQuotaDay=day(now());
      throw Object.assign(Error('GEOCODE_DAILY_LIMIT'),{code:'GEOCODE_DAILY_LIMIT',status:429,
       providerHttp,providerDurationMs:Math.round(received-providerStarted)});
     }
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
     await assertFlight();
     return {ok:true,providerDurationMs,ledgerReservationMs,githubRequests,serverTimings,data:{documents,status:documents.length||region?'OK':'ZERO_RESULT',exact:!!point,
      diagnostic,providerHttp:200,responseAppId:appHeader||null,resolution:results,retention:'REQUEST_ONLY',coordinatePersistence:false}};
    }catch(error){
     if(flight.controller?.signal.aborted)throw cancelled();
     if(['GEOCODE_SESSION_EXPIRED','GEOCODE_RETRY_COOLDOWN','GEOCODE_AUTOMATICALLY_BLOCKED','GEOCODE_DAILY_LIMIT',
       'STAGE_BATCH_GENERATION_CHANGED','STAGE_ADDRESS_CANCELLED'].includes(error?.code))throw error;
     if(providerDurationMs===null&&providerStarted!==null)providerDurationMs=Math.round(performance.now()-providerStarted);
     const transportCode=['UND_ERR_CONNECT_TIMEOUT','UND_ERR_HEADERS_TIMEOUT','UND_ERR_SOCKET','ENOTFOUND','EAI_AGAIN','ETIMEDOUT','ECONNREFUSED','ECONNRESET','CERT_HAS_EXPIRED','UNABLE_TO_VERIFY_LEAF_SIGNATURE'].includes(error?.cause?.code)?error.cause.code:null;
     const code=/^KAKAO_[A-Z_]+$/.test(error?.code||'')?error.code:stage==='LEDGER_COMPLETION'?'KAKAO_LEDGER_COMPLETION_FAILED':['TimeoutError','AbortError'].includes(error?.name)?'KAKAO_TIMEOUT':stage==='PROVIDER_REQUEST'?'KAKAO_NETWORK_FAILED':'KAKAO_LOOKUP_FAILED';
     const lastAttempt={stage,code,providerHttp:Number.isInteger(providerHttp)?providerHttp:null,transportCode,elapsedMs:Math.max(0,now()-started)};
     // Authentication/quota/unsafe contracts stop shared calls. A transport outage
     // only backs off: one network error must not disable the rest of the day.
     const transient=['KAKAO_TIMEOUT','KAKAO_NETWORK_FAILED'].includes(code)||Number.isInteger(providerHttp)&&providerHttp>=500;
     if(transient)cooldownUntil=now()+30000;else blocked=true;
     if(!providerQuota)try{await transaction(async(state,commit)=>{if(!transient)state.blocked=true;state.lastAttempt=lastAttempt;await commit(state);});}catch{blocked=true;}
     throw Object.assign(Error(code),{code,status:502,providerHttp:lastAttempt.providerHttp,providerDurationMs});
    }
   });
  })();
  flight.task=task;
  pending.set(key,flight);
  try{const result=await task;await assertCaller();return result;}
  finally{leave();if(pending.get(key)===flight)pending.delete(key);}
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
 return {status,lookup,configuration,prepareReservation};
}
async function resolveAreaAddressPlans(plans, lookup) {
 const requests=new Map();
 let cursor=0, stopped;
 const rows=new Array(plans.length);
 function read(query,mode) {
  if(stopped)throw stopped;
  const key=mode+':'+query.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
  if(!requests.has(key))requests.set(key,lookup(query,mode));
  return requests.get(key);
 }
 async function worker() {
  while(cursor<plans.length){
   const index=cursor++, {addresses,place}=plans[index];
   try{
    let match=null;
    for(const query of addresses){
     const data=await read(query,'address');
     if(data.status!=='ZERO_RESULT'||['MULTIPLE_CANDIDATES','TRUNCATED','ADDRESS_OR_COORDINATE_MISMATCH','INVALID_RESPONSE'].includes(data.resolution?.kind)){
      match={mode:'address',data};
      break;
     }
    }
    if(!match&&place)match={mode:'place',data:await read(place,'place')};
    rows[index]=match;
   }catch(error){
    const code=/^[A-Z_]+$/.test(error.code||'')?error.code:'GEOCODE_FAILED';
    if(/^(?:KAKAO_|GEOCODE_(?:DAILY_LIMIT|AUTOMATICALLY_BLOCKED|LEDGER_|DURABLE_|SESSION_|ORIGIN_|RETRY_COOLDOWN)|GEOCODING_DISABLED|TARGET_APP_|STAGE_ADDRESS_CANCELLED)/.test(code)||
       [401,403,429].includes(error.status)||[401,403,429].includes(error.providerHttp))stopped??=error;
    rows[index]={error:code,status:error.status||503,providerHttp:error.providerHttp??null};
   }
  }
 }
 await Promise.all([worker(),worker()]);
 return {rows,requests:requests.size};
}

const areaQuery=value=>typeof value==='string'&&value.trim().length>=2&&value.length<=200&&!/[\x00-\x1F]/.test(value);
const validAreaPlans=plans=>Array.isArray(plans)&&plans.length>=1&&plans.length<=12&&plans.every(row=>
 row&&Object.keys(row).every(key=>key==='addresses'||key==='place')&&
 Array.isArray(row.addresses)&&row.addresses.length<=2&&row.addresses.every(areaQuery)&&
 (row.place===null||areaQuery(row.place))&&(row.addresses.length>0||row.place));

export function mountKakaoCoordinateConnection({app,requireStaff,isSessionCurrent,service,jsonBody,origin,allowAreaBatch=false}){
 const respond=diagnostic=>async(req,res)=>{
  res.set('Cache-Control','private, no-store');
  try{
   if(!origin||req.get('origin')!==new URL(origin).origin||req.get('sec-fetch-site')&&!['same-origin','none'].includes(req.get('sec-fetch-site')))fail('GEOCODE_ORIGIN_REJECTED',403);
   const fields=Object.keys(req.body||{});
   const plans=!diagnostic&&allowAreaBatch&&fields.length===1&&validAreaPlans(req.body?.areaBatch)?req.body.areaBatch:null;
   if(!plans&&(!req.is('application/json')||!fields.includes('query')||fields.some(key=>key!=='query'&&(key!=='mode'||diagnostic))||
      fields.includes('mode')&&!['address','place','interactive-place','region','official'].includes(req.body.mode)))fail('GEOCODE_QUERY_INVALID',400);
   if(plans&&!req.is('application/json'))fail('GEOCODE_QUERY_INVALID',400);
   const sessionKey=res.locals.staffSession?.key;
   const assertCurrent=async()=>{
    if(res.destroyed||res.writableEnded)fail('STAGE_ADDRESS_CANCELLED',499);
    if(!isSessionCurrent)return;
    const started=performance.now();
    try{if(!await isSessionCurrent(req,sessionKey))fail('GEOCODE_SESSION_EXPIRED',401);}
    finally{addStaffTiming(res,'session',performance.now()-started);}
   };
   if(plans){
    await assertCurrent();
    const result=await resolveAreaAddressPlans(plans,async(query,mode)=>{
     const lookup=await lookupKakaoForResponse(service,query,{mode,assertCurrent},res);
     addStaffTiming(res,'areaProvider',lookup.providerDurationMs);
     for(const [phase,ms] of Object.entries(lookup.serverTimings||{}))addStaffTiming(res,phase,ms);
     return lookup.data;
    });
    await assertCurrent();
    return requireStaff(req,res,()=>res.json({ok:true,...result}));
   }
   const {providerDurationMs,ledgerReservationMs,githubRequests,serverTimings,...payload}=await lookupKakaoForResponse(service,req.body.query,{diagnostic,mode:req.body.mode,assertCurrent},res);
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
