import {createHash,randomUUID} from 'node:crypto';

// Both environments use an existing private repo and independent ledgers.
// A missing ledger is never created or reset by a reservation.
const repo='mingu0702-droid/freshon-cache';
const root='https://api.github.com/repos/'+repo;
const productionBranch='production/opsmap-auth';
const stageBranch='stage/opsmap-manual-pins';
const fail=(code='ROAD_BUDGET_UNAVAILABLE')=>{throw Object.assign(Error(code),{code});};
const integer=n=>Number.isSafeInteger(n)&&n>=0;
// Official daily free ceilings, checked 2026-11-04:
// https://developers.kakaomobility.com/price/
const dailyLimits=Object.freeze({directions:10000,waypoints:5000});
const supportedApis=Object.keys(dailyLimits);
const kst=value=>new Date(value+9*3600000).toISOString().slice(0,10);
const origin71='b0a1826ade0c7a345519215960c1227896a303b956268a1ec03ebad28749caba';
const grantBlob71='c440433fa6081764b1564da9147747b411fa4804';
// KST calendar approval is scoped to a single existing production account and
// approval, independently of the obsolete one-month waypoints setting. This
// digest binds that identity, not a credential or a provider quota receipt.
const calendarGrant71='9a4dc713e1a388c7d4415dae806c4e8120effc830287daeba07345a45ee147d8';
const calendarStart71=Date.parse('2026-12-30T00:00:00+09:00');
const monthlyCeiling71=3000000;
const calendarPolicy71='KST_FREE_ONLY_V1';
// Only this immutable approval may be read through the formal Stage adapter.
export {grantBlob71 as sharedRoadGrantBlob};
// Limits are local safety ceilings. No automatic paid fallback, no assertion of provider balances.
const periodEnd71=month=>{
 const [year,m]=month.split('-').map(Number);
 return new Date(Date.UTC(year,m,1)-32400000).toISOString();
};
const calendarFingerprint71=b=>createHash('sha256').update(JSON.stringify(['PROD_MONTH_71',b.accountHash,b.approvalId,b.verifiedAt,b.calendarAuthorization])).digest('hex');
const keys71=(o,names)=>o!==null&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===names.length&&names.every(k=>Object.hasOwn(o,k));
function window71(source,period,prior){
 const counters=Object.fromEntries(supportedApis.map(k=>[k,{used:source.apis[k].used}]));
 const usedBeforeWindow=prior?{...prior.usedBeforeWindow}:Object.fromEntries(supportedApis.map(k=>[k,counters[k].used]));
 return {calendarAuthorization:structuredClone(source.calendarAuthorization),accountHash:source.accountHash,scope:source.scope,policy:source.policy,providerPaidDisabled:true,
  servicePermissionVerified:true,approvalId:source.approvalId,verifiedAt:source.verifiedAt,
  expiresAt:periodEnd71(period),limit:monthlyCeiling71,limitWindow:'KST_MONTH',used:source.used,
  lastReservation:source.lastReservation,updatedAt:source.updatedAt,approvedApis:supportedApis.slice(),apis:counters,
  monthlyApproval:{mode:calendarPolicy71,period,providerRejectsFreeOverage:true,
   externalMonthlyUsed:prior?.externalMonthlyUsed??0,usedBeforeWindow,dailyUsage:structuredClone(prior?.dailyUsage??{})}};
}
function validateCalendar71(b,time){
 const m=b.monthlyApproval,day=kst(time),period=day.slice(0,7);
 const reject=()=>fail('ROAD_BUDGET_QUOTA_UNVERIFIED');
 if(!m||m.mode!==calendarPolicy71||m.providerRejectsFreeOverage!==true||
    b.scope!=='CUMULATIVE_APPROVED_ACCOUNT'||b.policy!=='FREE_ONLY'||b.providerPaidDisabled!==true||
    b.servicePermissionVerified!==true||b.limitWindow!=='KST_MONTH'||b.limit!==monthlyCeiling71||
    !Array.isArray(b.approvedApis)||b.approvedApis.length!==2||supportedApis.some((k,i)=>b.approvedApis[i]!==k)||
    b.environment!==undefined||!keys71(b.apis,supportedApis)||!integer(b.used)||!Number.isSafeInteger(b.used+1)||
    typeof b.lastReservation!=='string'||!b.lastReservation||!Number.isFinite(Date.parse(b.updatedAt))||Date.parse(b.updatedAt)>time||
    !/^\d{4}-(?:0[1-9]|1[0-2])$/.test(m.period)||m.period<kst(calendarStart71).slice(0,7)||m.period>period||
    b.expiresAt!==periodEnd71(m.period)||!integer(m.externalMonthlyUsed)||m.externalMonthlyUsed>monthlyCeiling71||
    !keys71(m.usedBeforeWindow,supportedApis)||!m.dailyUsage||typeof m.dailyUsage!=='object'||Array.isArray(m.dailyUsage)||
    Object.keys(m.dailyUsage).length>31)reject();
 const used={...m.usedBeforeWindow};
 for(const k of supportedApis)if(!integer(used[k])||!integer(b.apis[k]?.used))reject();
 for(const [date,d] of Object.entries(m.dailyUsage)){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||date.slice(0,7)!==m.period||date>day||
     !Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date||!keys71(d,supportedApis))reject();
  for(const k of supportedApis){
   if(!integer(d[k])||d[k]>dailyLimits[k])reject();
   used[k]+=d[k];
  }
 }
 if(supportedApis.some(k=>used[k]!==b.apis[k].used)||used.directions+used.waypoints!==b.used)reject();
 const grant=b.calendarAuthorization;
 if(supportedApis.some(k=>used[k]<grant.minimum[k])||b.used-m.usedBeforeWindow.directions-m.usedBeforeWindow.waypoints+m.externalMonthlyUsed>monthlyCeiling71)reject();
 if(m.period==='2026-12'){
  if(m.externalMonthlyUsed<grant.sharedBefore||supportedApis.some(k=>m.usedBeforeWindow[k]!==grant.carried[k]))reject();
 }else if(supportedApis.some(k=>m.usedBeforeWindow[k]<grant.minimum[k]))reject();
 // A read-only inspection projects the correct window. Only the first
 // successful reservation commits the new month with its first debit.
 return window71(b,period,period===m.period?m:null);
}
function calendarStatus71(b,time){
 const day=kst(time),m=b.monthlyApproval,today=m.dailyUsage[day];
 const apiRemaining=Object.fromEntries(supportedApis.map(k=>[k,dailyLimits[k]-(today?.[k]||0)]));
 const localMonth=b.used-m.usedBeforeWindow.directions-m.usedBeforeWindow.waypoints;
 const monthCapacity=Math.max(0,monthlyCeiling71-localMonth-m.externalMonthlyUsed);
 return {durable:true,scope:b.scope,remaining:Math.min(monthCapacity,apiRemaining.directions+apiRemaining.waypoints),
  apiRemaining,freeOnly:true,approvalExpiresAt:b.expiresAt,approvalWindow:'KST_MONTH',usageDate:day,
  period:m.period,quotaSource:'PROVIDER_ENFORCED_LOCAL_CAPS',providerBalanceVerified:false};
}
export const productionRoadRouteFlag=env=>env.OPSMAP_PRODUCTION_ROAD_ROUTE_ENABLED==='1'?'1':'0';
export function createProductionRoadBudget({env=process.env,token,fetchImpl=fetch,now=Date.now}={}){
 if(env.OPSMAP_ROAD_BUDGET_STORE_ENABLED!=='1')return null;
 const key=String(env.KAKAO_MOBILITY_REST_API_KEY||env.KAKAO_REST_API_KEY||'').trim();
 const configured=env.OPSMAP_AUTH_STORE_REPO===repo&&env.OPSMAP_AUTH_STORE_BRANCH===productionBranch&&typeof token==='string'&&!!token&&!!key;
 return createPrivateRoadBudget({key,token,configured,branch:productionBranch,stage:false,fetchImpl,now,
   waypointsFreePeriod:env.OPSMAP_PRODUCTION_WAYPOINTS_FREE_PERIOD});
}

export function createStageRoadBudget({key,token,fetchImpl=fetch,now=Date.now}={}){
 if(!key||!token)return null;
 return createPrivateRoadBudget({key,token,configured:true,branch:stageBranch,stage:true,fetchImpl,now});
}

export function createStageSharedRoadTrial({key,token,grant,fetchImpl=fetch,now=Date.now}={}){
  let trial;
  try{trial=JSON.parse(grant);}catch{return null;}
  if(!key||!token||!trial||!/^[-A-Za-z0-9_]{8,100}$/.test(trial.approvalId||'')||
     !integer(trial.startUsed)||trial.startUsed>30000||!integer(trial.startsAt)||!integer(trial.expiresAt)||
     trial.expiresAt<=trial.startsAt||trial.expiresAt-trial.startsAt>2*3600000||
     !Number.isFinite(new Date(trial.expiresAt+9*3600000).getTime())||
     kst(trial.startsAt)!==kst(trial.expiresAt-1))return null;
  return createPrivateRoadBudget({key,token,configured:true,branch:productionBranch,stage:false,trial,fetchImpl,now});
}

export function createStageSharedRoadFreeOnly({key,token,grant,fetchImpl=fetch,now=Date.now}={}){
  let formal;
  try{formal=JSON.parse(grant);}catch{return null;}
  if(!key||!token||!formal||Object.keys(formal).length!==2||
      typeof formal.approvalId!=='string'||!/^[-A-Za-z0-9_]{8,100}$/.test(formal.approvalId)||
      !integer(formal.dailyLimit)||formal.dailyLimit<1||formal.dailyLimit>dailyLimits.directions)return null;
  return createPrivateRoadBudget({key,token,configured:true,branch:productionBranch,stage:false,formal,fetchImpl,now});
}

function createPrivateRoadBudget({key,token,configured,branch,stage,trial,formal,fetchImpl,now,waypointsFreePeriod}){
 const accountHash=createHash('sha256').update(key).digest('hex');
 const file=root+'/contents/'+(stage?'opsmap-stage':'opsmap-production')+'/road-budget-v1.json';
 const headers={Authorization:'Bearer '+token,Accept:'application/vnd.github+json','Content-Type':'application/json','User-Agent':stage?'opsmap-stage-road-budget':'opsmap-production-road-budget'};
 let tail=Promise.resolve();
 async function request(url,options={}){
  try{return await fetchImpl(url,{...options,headers,redirect:'error',signal:AbortSignal.timeout(10000)});}
  catch{fail(options.method==='PUT'?'ROAD_BUDGET_WRITE_OUTCOME_UNKNOWN':'ROAD_BUDGET_NETWORK');}
 }
 // The December ledger is also used by a separate read-only-to-policy
 // service. Resolve a pinned private approval without editing that ledger.
 let grant71;
 async function resolveGrant71(state){
  const b=state?.roadBudget;
  if(stage||trial||grant71||branch!==productionBranch||state?.schema!==1||
     (formal&&(formal.approvalId!==b?.approvalId||b?.environment!==undefined))||
     b?.accountHash!==accountHash||b.calendarAuthorization!==undefined||
     b.monthlyApproval?.period!=='2026-12'||now()<calendarStart71||
     createHash('sha256').update(JSON.stringify(['PROD_MONTH_71',b.accountHash,b.approvalId,b.verifiedAt])).digest('hex')!==origin71)return;
  try{
   const response=await request(root+'/git/blobs/'+grantBlob71);
   if(!response.ok)return;
   const data=await response.json();
   if(data.sha!==grantBlob71||data.encoding!=='base64'||typeof data.content!=='string'||data.content.length>4096)return;
   const bytes=Buffer.from(data.content,'base64');
   if(createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex')!==grantBlob71)return;
   const proof=JSON.parse(bytes.toString('utf8'));
   if(proof?.mode===calendarPolicy71&&calendarFingerprint71({...b,calendarAuthorization:proof})===calendarGrant71)grant71=proof;
  }catch{
   // Never grant additional rights on error. Original scoped approval
   // remains usable only within its original expiration and limits.
  }
 }
 async function read(){
  if(!configured)fail('ROAD_BUDGET_STORE_CONFIG');
  const info=await request(root);if(!info.ok)fail('ROAD_BUDGET_STORE_PERMISSION');
  const permission=await info.json();if(permission.private!==true||permission.permissions?.push!==true)fail('ROAD_BUDGET_PRIVATE_WRITE_REQUIRED');
  const response=await request(file+'?ref='+encodeURIComponent(branch));
  if(response.status===404)fail('ROAD_BUDGET_LEDGER_MISSING');if(!response.ok)fail('ROAD_BUDGET_READ');
  const data=await response.json();
  if(data.encoding!=='base64'||!/^[a-f0-9]{40}$/.test(data.sha||'')||typeof data.content!=='string'||data.content.length>45000)fail('ROAD_BUDGET_FORMAT');
  let state;try{const bytes=Buffer.from(data.content,'base64');if(bytes.length>32768)fail();state=JSON.parse(bytes.toString('utf8'));}catch{fail('ROAD_BUDGET_FORMAT');}
  await resolveGrant71(state);
  return {state,sha:data.sha};
 }
 function validate(state,time){
  const b=state?.roadBudget;
  if(state?.schema!==1||!b||b.limitWindow!==undefined||b.monthlyApproval?.mode!==undefined||b.accountHash!==accountHash||b.scope!=='CUMULATIVE_APPROVED_ACCOUNT')fail('ROAD_BUDGET_ACCOUNT_MISMATCH');
  if(b.policy!=='FREE_ONLY'||b.providerPaidDisabled!==true||b.servicePermissionVerified!==true||!/^[-A-Za-z0-9_]{8,100}$/.test(b.approvalId||''))fail('ROAD_BUDGET_APPROVAL_REQUIRED');
  if(b.approvedApis!==undefined&&(!Array.isArray(b.approvedApis)||!b.approvedApis.length||new Set(b.approvedApis).size!==b.approvedApis.length||b.approvedApis.some(api=>!supportedApis.includes(api))))fail('ROAD_BUDGET_APPROVAL_REQUIRED');
  const observed=b.providerDailyUsedAtApproval;
  if(stage&&(b.environment!=='STAGE'||!b.approvedApis||observed===undefined))fail('ROAD_BUDGET_APPROVAL_REQUIRED');
  if(observed!==undefined&&(!b.approvedApis||!observed||typeof observed!=='object'||Array.isArray(observed)||
   Object.keys(observed).length!==b.approvedApis.length||b.approvedApis.some(api=>!integer(observed[api])||
    observed[api]+b.apis?.[api]?.freeRemainingAtApproval>dailyLimits[api])))fail('ROAD_BUDGET_QUOTA_UNVERIFIED');
  const verified=Date.parse(b.verifiedAt),expires=Date.parse(b.expiresAt);
  if(!Number.isFinite(verified)||!Number.isFinite(expires)||verified>time||expires<=time||expires<=verified)fail('ROAD_BUDGET_APPROVAL_EXPIRED');
  if(b.monthlyApproval){
   const m=b.monthlyApproval,period=kst(verified).slice(0,7);
   // Basic Directions refuses overage under a verified free-only approval.
   // The ledger reserves local calls; the provider still enforces shared use.
   const hardFreeLimit=m.providerRejectsFreeOverage===true&&b.approvedApis?.length===1&&b.approvedApis[0]==='directions'&&integer(observed?.directions);
   if(m.period!==period||kst(time).slice(0,7)!==period||kst(expires-1).slice(0,7)!==period||
      (m.exclusiveDirectionsUsage!==true&&!hardFreeLimit))fail('ROAD_BUDGET_MONTHLY_APPROVAL_REQUIRED');
   if(!m.dailyUsage||typeof m.dailyUsage!=='object'||Array.isArray(m.dailyUsage)||Object.keys(m.dailyUsage).length>31)fail('ROAD_BUDGET_QUOTA_UNVERIFIED');
   for(const [day,counts]of Object.entries(m.dailyUsage)){
    if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||!Number.isFinite(Date.parse(day))||new Date(day).toISOString().slice(0,10)!==day||day.slice(0,7)!==period||day>kst(time))fail('ROAD_BUDGET_QUOTA_UNVERIFIED');
    for(const [api,max]of Object.entries(dailyLimits))if(!integer(counts?.[api])||counts[api]>max)fail('ROAD_BUDGET_QUOTA_UNVERIFIED');
   }
  }else if(expires-verified>86400000||kst(verified)!==kst(time)||kst(verified)!==kst(expires-1))fail('ROAD_BUDGET_APPROVAL_EXPIRED');
  if(!integer(b.limit)||b.limit<1||b.limit>30000||!integer(b.used)||b.used>b.limit||!integer(b.monthlyFreeRemainingAtApproval)||b.monthlyFreeRemainingAtApproval>3000000||b.limit>b.monthlyFreeRemainingAtApproval)fail('ROAD_BUDGET_QUOTA_UNVERIFIED');
  let total=0;
  for(const [api,max]of Object.entries(dailyLimits)){
   const entry=b.apis?.[api];
   if(!entry||!integer(entry.freeRemainingAtApproval)||entry.freeRemainingAtApproval>max||!integer(entry.used)||!b.monthlyApproval&&entry.used>entry.freeRemainingAtApproval)fail('ROAD_BUDGET_QUOTA_UNVERIFIED');
   if(b.monthlyApproval){
    const m=b.monthlyApproval,prior=m.usedBeforeWindow?.[api];
    if(!integer(prior)||prior+Object.values(m.dailyUsage).reduce((sum,counts)=>sum+counts[api],0)!==entry.used||(m.dailyUsage[kst(verified)]?.[api]||0)>entry.freeRemainingAtApproval)fail('ROAD_BUDGET_QUOTA_UNVERIFIED');
   }
   total+=entry.used;
  }
  if(total!==b.used)fail('ROAD_BUDGET_QUOTA_UNVERIFIED');
  return b;
 }
 function approvedState71(state,time){
  if(state?.schema===1&&grant71&&state.roadBudget?.calendarAuthorization===undefined){
   state={...state,roadBudget:{...state.roadBudget,calendarAuthorization:grant71}};
  }
  const b=state?.roadBudget;
  if(formal&&(b?.approvalId!==formal.approvalId||b.environment!==undefined))fail('ROAD_BUDGET_SHARED_FREE_APPROVAL_REQUIRED');
  const active=!stage&&!trial&&branch===productionBranch&&time>=calendarStart71&&
    b?.accountHash===accountHash&&b.calendarAuthorization?.mode===calendarPolicy71&&calendarFingerprint71(b)===calendarGrant71;
  if(!active){
   if(b?.calendarAuthorization!==undefined)fail('ROAD_BUDGET_APPROVAL_REQUIRED');
   return validate(state,time);
  }
  if(state.schema===2)return validateCalendar71(b,time);
  // Validate the archived December closing totals at their own ledger
  // cutoff. Only the separate recurring approval authorizes a new month.
  if(state.schema!==1||b.monthlyApproval?.period!=='2026-12'||b.environment!==undefined||
   b.approvedApis?.length!==1||b.approvedApis[0]!=='directions'||b.limit!==30000||
   b.monthlyApproval.providerRejectsFreeOverage!==true||b.expiresAt!==periodEnd71('2026-12')||
   b.monthlyApproval.exclusiveDirectionsUsage===true||b.limitWindow!==undefined||
   !Number.isFinite(Date.parse(b.updatedAt))||Date.parse(b.updatedAt)>=Date.parse(b.expiresAt)||
   supportedApis.some(k=>!integer(b.apis?.[k]?.used)||b.apis[k].used<b.calendarAuthorization.minimum[k]||b.monthlyApproval.usedBeforeWindow?.[k]!==b.calendarAuthorization.carried[k]))fail('ROAD_BUDGET_APPROVAL_REQUIRED');
  validate(state,Math.min(time,Date.parse(b.expiresAt)-1));
  const period=kst(time).slice(0,7),carry=b.monthlyApproval;
  if(period===carry.period){
   // Keep the verified shared-use baseline separate from existing in-window debits.
   const m={...carry,externalMonthlyUsed:Math.max(b.calendarAuthorization.sharedBefore,monthlyCeiling71-b.monthlyFreeRemainingAtApproval)};
   return validateCalendar71(window71(b,period,m),time);
  }
  return validateCalendar71(window71(b,period,null),time);
 }
 function apiApproved(b,api) {
  if(formal&&api!=='directions')return false;
  if(!b.approvedApis||b.approvedApis.includes(api))return true;
  // This operator attestation is scoped to the already verified production
  // monthly approval. The provider still rejects any shared free overage.
  return api==='waypoints'&&typeof waypointsFreePeriod==='string'&&
    b.monthlyApproval?.period===waypointsFreePeriod&&b.monthlyApproval.providerRejectsFreeOverage===true;
 }
 function stateStatus(b,time){
  if(b.limitWindow==='KST_MONTH'&&b.monthlyApproval?.mode===calendarPolicy71){
   const status=calendarStatus71(b,time);
   if(!formal)return status;
   // The signed-off shared account supports both APIs, but the Stage grant
   // is a sub-limit on ALL of today's Directions debits, including Production.
   // Never narrow the serialized ledger to this caller's own permissions.
   const counted=b.monthlyApproval.dailyUsage[status.usageDate]?.directions??0;
   const directions=Math.min(status.apiRemaining.directions,Math.max(0,formal.dailyLimit-counted));
   return {...status,remaining:Math.min(status.remaining,directions),apiRemaining:{directions,waypoints:0}};
  }
  const day=kst(time),approvalDay=kst(Date.parse(b.verifiedAt));
  // Earlier verified ledgers covered both endpoints. A scoped approval stays
  // scoped across daily rollover and still accounts for prior calls to either.
  const apis=Object.fromEntries(supportedApis.map(api=>{
   if(!apiApproved(b,api))return [api,0];
   const value=b.apis[api];
   const remaining=b.monthlyApproval?(day===approvalDay?value.freeRemainingAtApproval:dailyLimits[api])-(b.monthlyApproval.dailyUsage[day]?.[api]||0):value.freeRemainingAtApproval-value.used;
   return [api,Math.max(0,remaining)];
  }));
  if(trial){
   if(time<trial.startsAt||time>=trial.expiresAt)fail('ROAD_BUDGET_TRIAL_WINDOW');
   if(b.approvalId!==trial.approvalId||b.used<trial.startUsed||!b.approvedApis?.includes('directions'))fail('ROAD_BUDGET_TRIAL_APPROVAL_CHANGED');
   // Production and Stage advance the same monotonic counter under CAS.
   // A concurrent Production reservation can only shrink this trial's two-call window.
   apis.directions=Math.min(apis.directions,Math.max(0,trial.startUsed+2-b.used));
   apis.waypoints=0;
  }
  if(formal){
   if(b.approvalId!==formal.approvalId||b.approvedApis?.length!==1||b.approvedApis[0]!=='directions'||
       b.monthlyApproval?.providerRejectsFreeOverage!==true||!integer(b.providerDailyUsedAtApproval?.directions)){
    fail('ROAD_BUDGET_SHARED_FREE_APPROVAL_REQUIRED');
   }
   const counted=(day===approvalDay?b.providerDailyUsedAtApproval.directions:0)+
     (b.monthlyApproval.dailyUsage[day]?.directions||0);
   apis.directions=Math.min(apis.directions,Math.max(0,formal.dailyLimit-counted));
   apis.waypoints=0;
  }
  return {durable:true,scope:b.scope,remaining:Math.max(0,Math.min(b.limit-b.used,b.monthlyFreeRemainingAtApproval-b.used,apis.directions+apis.waypoints)),apiRemaining:apis,freeOnly:true,approvalExpiresAt:b.expiresAt,approvalWindow:b.monthlyApproval?'KST_MONTH':'KST_DAY',usageDate:day};
 }
 function transaction(work){const task=tail.catch(()=>{}).then(async()=>work(await read()));tail=task;return task;}
 return {kind:formal?'STAGE_SHARED_DIRECTIONS_FREE_ONLY':trial?'STAGE_SHARED_DIRECTIONS_TRIAL':stage?'STAGE_PRIVATE_GITHUB_CAS':'PRODUCTION_PRIVATE_GITHUB_CAS',
  ...(formal?{dailyLimit:formal.dailyLimit}:{}),durable:configured,inspectWhenDisabled:true,
  status:()=>transaction(async({state})=>{
   const time=now();return stateStatus(approvedState71(state,time),time);
  }),
  reserve:({cost,provider,api})=>transaction(async({state,sha})=>{
   if(cost!==1||provider!=='kakao-directions'||!supportedApis.includes(api))fail('ROAD_BUDGET_INVALID_RESERVATION');
   const time=now();let b=approvedState71(state,time);const status=stateStatus(b,time);
   if(!apiApproved(b,api))fail('ROAD_BUDGET_API_UNVERIFIED');
   if(!status.remaining||!status.apiRemaining[api])fail('QUOTA_EXCEEDED');
   // Retain the legacy wire format while both services share December.
   // Crossing the old cumulative threshold or the month boundary commits
   // the new window and the first debit atomically with the same CAS.
   if(state.schema===1&&b.limitWindow==='KST_MONTH'&&b.monthlyApproval.period==='2026-12'&&b.used<state.roadBudget.limit)b=state.roadBudget;
   b.used++;b.apis[api].used++;b.lastReservation=randomUUID();b.updatedAt=new Date(time).toISOString();
   if(b.monthlyApproval){const day=status.usageDate;b.monthlyApproval.dailyUsage[day]||={directions:0,waypoints:0};b.monthlyApproval.dailyUsage[day][api]++;}
   // Write only the quota ledger; never serialize unrelated/session/customer fields.
   let clean;
   if(b.limitWindow==='KST_MONTH'&&b.monthlyApproval?.mode===calendarPolicy71){
    clean={schema:2,roadBudget:validateCalendar71(b,time)};
   }else{
   clean={schema:1,roadBudget:Object.fromEntries(['accountHash','scope','policy','providerPaidDisabled','servicePermissionVerified','approvalId','verifiedAt','expiresAt','limit','used','monthlyFreeRemainingAtApproval','lastReservation','updatedAt'].map(k=>[k,b[k]]))};
   if(stage)clean.roadBudget.environment='STAGE';
   if(b.approvedApis)clean.roadBudget.approvedApis=b.approvedApis.slice();
   if(b.providerDailyUsedAtApproval)clean.roadBudget.providerDailyUsedAtApproval={...b.providerDailyUsedAtApproval};
   clean.roadBudget.apis=Object.fromEntries(supportedApis.map(api=>[api,{freeRemainingAtApproval:b.apis[api].freeRemainingAtApproval,used:b.apis[api].used}]));
   if(b.monthlyApproval)clean.roadBudget.monthlyApproval={
    period:b.monthlyApproval.period,
    ...(b.monthlyApproval.exclusiveDirectionsUsage===true?{exclusiveDirectionsUsage:true}:{}),
    ...(b.monthlyApproval.providerRejectsFreeOverage===true?{providerRejectsFreeOverage:true}:{}),
    usedBeforeWindow:{directions:b.monthlyApproval.usedBeforeWindow.directions,waypoints:b.monthlyApproval.usedBeforeWindow.waypoints},
    dailyUsage:structuredClone(b.monthlyApproval.dailyUsage)
   };
   }
   const bytes=Buffer.from(JSON.stringify(clean));if(bytes.length>32768)fail('ROAD_BUDGET_FORMAT');
   const message=formal?'Reserve approved Stage shared free Directions call':trial?'Reserve approved Stage Directions test call':
     stage?'Reserve approved Stage free Directions call':api==='waypoints'?
       'Reserve approved Production free Waypoints call':'Reserve approved Production free Directions call';
   const response=await request(file,{method:'PUT',body:JSON.stringify({message,branch,sha,content:bytes.toString('base64')})});
   if([409,422].includes(response.status))fail('ROAD_BUDGET_CONFLICT');if(!response.ok)fail('ROAD_BUDGET_WRITE');
   const saved=await read();if(JSON.stringify(saved.state)!==JSON.stringify(clean))fail('ROAD_BUDGET_READBACK_UNKNOWN');
   // A verified reservation is usable only on the KST day it was charged.
   // Keep an already committed reservation if readback crosses midnight.
   const confirmedAt=now(),confirmedStatus=stateStatus(approvedState71(saved.state,confirmedAt),confirmedAt);
   if(confirmedStatus.usageDate!==status.usageDate)fail('ROAD_BUDGET_RESERVATION_DAY_CHANGED');
   return {reserved:true,...confirmedStatus};
  })};
}
