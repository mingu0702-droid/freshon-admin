import {createOperationalPhotoTaskReader} from './opsmapOperationalPhotoTaskReader.js';
import {createHmac,randomUUID} from 'node:crypto';
import {assertDeliverySourceObservation, sourceTaskDate} from './snapshotRefreshEvidence.js';
import {opsmapArchiveSite} from './stageScope.js';
import {SYNC_DELIVERY_SOURCES} from './opsmapSyncPolicy.js';
import {coordinateAddressHash} from './opsmap-abc/opsmapAutoCoordinates.js';
import {archiveAddressHash} from './stageArchivedDelivery.js';
import {validateOpsmapSyncDay} from './opsmapSyncGeneration.js';
import {createStageDeliveryAdminPhotoSession} from './opsmapStageDeliveryAdminSession.js';
import {createDeliveryAdminPhotoTransport, readBoundedPhotoLoginJson, waitForPhotoSignal} from './opsmapDeliveryAdminTransport.js';
import {driverPhone, driverVehicle, isReplacementDriver} from './privateDriverContact.js';
import {setTimeout as delay} from 'node:timers/promises';
import {validDeliveryPoint} from './opsmapDailyServer.js';
import {confirmedTaskVehicle, DATED_DELIVERY_CONTRACT, datedDispatchSource, datedDispatchView, deliveryCompletion,
  deliveryDigest, deliveryTaskId, deliveryTaskState, packDatedEvent} from './datedDeliveryContract.js';

const deliveryOrigin = 'https://delivery-bali.chabyulhwa.com';
const error = (code, status) => Object.assign(Error(code), {code, diagnostic:{status}});
const validDate = date => typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) &&
  Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date;
const field = (...values) => values.find(value => typeof value === 'string' && value.length<=512 && value.trim())?.trim() || '';
const cacheTtl = 60_000;
const staleLimit = 24 * 60 * 60_000;
// One budget for the entire staff roster read, including any retry. Leave time
// for the HTTP handler to use the retained response before the 16 s client limit.
const staffRosterBudgetMs = 14_000;
const focusedVehicles=new Set(['101','105','122','202']);
const vehicleEventLimit=32;
const recentReadFailures=new Set([
  'DELIVERY_SOURCE_READ_ONLY','DELIVERY_SOURCE_SESSION_REQUIRED','DELIVERY_SOURCE_AUTH_REQUIRED',
  'DELIVERY_SOURCE_FORBIDDEN','DELIVERY_SOURCE_TIMEOUT','DELIVERY_SOURCE_RATE_LIMITED','DELIVERY_SOURCE_IDENTITY_UNVERIFIED',
  'DELIVERY_SOURCE_INCOMPLETE','DELIVERY_SOURCE_PAGE_DUPLICATE','DELIVERY_SOURCE_SCOPE','DELIVERY_SOURCE_CUSTOMER_CONFLICT'
]);

const cancelledRoster = () => error('DELIVERY_REQUEST_CANCELLED',499);
function rosterAbort(signal) {
  if(signal.reason?.code==='DELIVERY_REQUEST_CANCELLED')return signal.reason;
  const failure=error('DELIVERY_SOURCE_TIMEOUT',504);
  failure.diagnostic.stage='staff-roster-deadline';
  return failure;
}

async function waitForRoster(flight,signal) {
  if(signal?.aborted)throw cancelledRoster();
  flight.waiters++;
  let onAbort;
  try {
    if(!signal)return await flight.pending;
    const disconnected = new Promise((_,reject)=>{
      onAbort=()=>reject(cancelledRoster());
      signal.addEventListener('abort',onAbort,{once:true});
    });
    return await Promise.race([flight.pending,disconnected]);
  } finally {
    if(onAbort)signal.removeEventListener('abort',onAbort);
    flight.waiters--;
    if(!flight.settled&&!flight.waiters)flight.controller.abort(cancelledRoster());
  }
}

function taskEvent(task,date,customerCode,vehicle) {
  return deliveryCompletion(vehicle?task:{status:task.status,taskStatus:task.taskStatus,statusText:task.statusText},
    {date,customerCode,vehicle:vehicle||null});
}

function eventCandidate(task, state, event, customerCode, vehicle) {
  if (!vehicle || state!=='COMPLETED' || ['VERIFIED_INDIVIDUAL','BULK_CONFIRMED','EVENT_CONFLICT'].includes(event.verification) ||
      !/^[A-Z_]{1,32}$/.test(task.completeType||'') || !Number.isFinite(Date.parse(task.completeDatedAt))) return null;
  const {id,status,completeType,completeDatedAt}=task;
  return {task:{id,status,completeType,completeDatedAt},customerCode,vehicle};
}

function taskCenterIds(task) {
  return [task.logisticsCenter?.id,task.logisticsCenterId,task.carrier?.logisticsCenterId,
    task.logisticsCenterInfo?.id,task.carrierInfo?.logisticsCenterId].filter(value=>value!=null);
}

function taskDriverIdentity(task) {
  const cleanName = value => typeof value === 'string' && value.length <= 100 &&
    !/[\x00-\x1f\x7f]/.test(value) ? value.normalize('NFKC').trim() : '';
  const carriers = [task.carrier,task.carrierInfo].filter(Boolean);
  const assigned = [task.driver,...carriers.map(carrier=>carrier.driver)].filter(Boolean);
  const contacts = [
    [[task.driverName],[task.driverPhone,task.driverTel]],
    [[task.carrierName],[task.carrierPhone]],
    ...[...assigned,...carriers].map(person=>[[person.driverName,person.name],
      [person.driverPhone,person.driverPhoneNumber,person.phone,person.phoneNumber,person.tel]])
  ].map(([names,phones])=>({
    names:names.map(cleanName).filter(name=>name && !driverVehicle(name) && !/^(?:미확인|미등록|unknown|null|undefined)$/i.test(name)),
    phones:phones.map(driverPhone).filter(Boolean)
  }));
  const names = new Set(contacts.flatMap(contact=>contact.names));
  const phones = contacts.flatMap(contact=>contact.phones);
  return {names,phones,paired:contacts.some(contact=>contact.names.length&&contact.phones.length)};
}

function rosterDriver(task, date, center, id, secret) {
  if (typeof secret !== 'string' || secret.length < 32 ||
    !taskCenterIds(task).some(value => String(value) === id)) return null;
  const {names,phones,paired}=taskDriverIdentity(task);
  const [driverName]=names;
  const identities=new Set(phones.map(phone=>phone.replace(/\D/g,'').replace(/^82/,'0')));
  if (!paired || names.size!==1 || identities.size!==1 || isReplacementDriver(driverName) || /\d|^(?:미정|미배정|없음)$/u.test(driverName)) return null;
  const driverKey=createHmac('sha256',secret).update(JSON.stringify(['opsmap-dated-driver-v1',date,center,driverName,[...identities][0]])).digest('hex');
  return {driverKey,driverName,driverIdentity:'VERIFIED'};
}

export function createStageDatedDeliveryReader({env = process.env, fetchImpl = fetch, syncCenters = {osan:'1'},recordSource,now=Date.now} = {}) {
  const enabled = Boolean(opsmapArchiveSite(env)) &&
    env.OPSMAP_STAGE_DELIVERY_DATED_ENABLED === '1';
  const cookie = String(env.OPSMAP_STAGE_DELIVERY_DATED_COOKIE || '').trim();
  const dedicated = env.OPSMAP_STAGE_DELIVERY_PHOTO_AUTH_ENABLED === '1';
  const reuse = enabled && env.OPSMAP_STAGE_DELIVERY_DATED_REUSE_APPROVED === '1' &&
    (dedicated || env.OPSMAP_STAGE_DELIVERY_PHOTO_USE_EXISTING_ADMIN === '1');
  const id = dedicated ? env.OPSMAP_STAGE_DELIVERY_PHOTO_ID : env.DELIVERY_ADMIN_ID;
  const password = dedicated ? env.OPSMAP_STAGE_DELIVERY_PHOTO_PASSWORD : env.DELIVERY_ADMIN_PASSWORD;
  const valid = (value,max)=>typeof value==='string'&&value.length<=max&&value.trim()&&!/[\x00-\x1f\x7f]/.test(value);
  const account = reuse && valid(id,256) && valid(password,1024) ? createStageDeliveryAdminPhotoSession({id,password,fetchImpl}) : null;
  const hasSource = enabled && (!!account || /^[\x20-\x7e]{1,8192}$/.test(cookie));
  const request = (url,signal,timing) => account ? account.read(url,{signal,timing}) : fetchImpl(url,{method:'GET',signal,redirect:'error',
    cache:'no-store',headers:{Accept:'application/json',Cookie:cookie}});
  const eventTransport=hasSource&&env.OPSMAP_STAGE_DELIVERY_EVENT_READ_APPROVED==='1' ? createDeliveryAdminPhotoTransport({
    hasApprovedSession:()=>hasSource,timeoutMs:2500,approvedRequest:(path,{signal})=>{
      if(!/^\/api\/bali\/task\/\d{1,20}\/status-record$/.test(path)) throw error('DELIVERY_SOURCE_REQUEST_REJECTED',403);
      return request(new URL(path,deliveryOrigin),signal);
    }}) : null;
  let eventGroups=0;
  async function readEvents(candidates,date,limit,{retryTransient=false}={}) {
    const result={events:new Map(),requested:candidates.length,attempted:0,failed:0,truncated:false};
    if (!eventTransport || !candidates.length) return result;
    if (eventGroups>=2) return {...result,truncated:true};
    eventGroups++;
    try {
      const budget=AbortSignal.timeout(8_000);
      const bounded=candidates.slice(0,limit);
      const retry=[];
      const readOne=async({task,customerCode,vehicle},signal)=>{
        const response=await eventTransport.requestJson(`/api/bali/task/${task.id}/status-record`,{signal});
        const records=response?.data??response;
        if (response?.ok===false || !Array.isArray(records) || records.length>32 || records.some(record=>
          !record || String(record.taskId)!==String(task.id))) throw Error('DELIVERY_EVENT_BINDING');
        return [deliveryTaskId(task.id),deliveryCompletion({...task,taskStatusRecords:records},{date,customerCode,vehicle})];
      };
      for (let offset=0; offset<bounded.length && !budget.aborted; offset+=3) {
        const batch=bounded.slice(offset,offset+3);
        const values=await Promise.all(batch.map(async candidate=>{
          result.attempted++;
          try { return await readOne(candidate,budget); }
          catch (error) {
            if (retryTransient && ['PHOTO_TIMEOUT','PHOTO_UPSTREAM_UNAVAILABLE','PHOTO_LOOKUP_FAILED'].includes(error.code)) retry.push(candidate);
            result.failed++;
            return null;
          }
        }));
        for(const item of values)if(item)result.events.set(...item);
        if(values.every(item=>!item))break;
      }
      result.truncated=result.attempted<candidates.length;
      if (!result.truncated && retry.length) {
        const retryBudget=AbortSignal.timeout(3_000);
        const values=await Promise.allSettled(retry.slice(0,3).map(candidate=>readOne(candidate,retryBudget)));
        for(const item of values) if(item.status==='fulfilled') {
          result.events.set(...item.value);
          result.failed--;
        }
      }
      return result;
    } finally {eventGroups--;}
  }
  const scope = Object.entries(syncCenters || {});
  if (!scope.length || scope.some(([center,id]) => !Object.hasOwn(SYNC_DELIVERY_SOURCES,center) ||
      id!==SYNC_DELIVERY_SOURCES[center])) throw error('DELIVERY_SOURCE_CENTER_CONFIG', 503);
  const readerFor = (id, customerScoped=false) => createOperationalPhotoTaskReader({strictDated:true,customerScoped,async rawRequest(path, {method, signal, timing}) {
    const url = new URL(path, deliveryOrigin);
    if (method !== 'GET' || url.origin !== deliveryOrigin || url.pathname !== '/api/bali/task' || url.hash || url.username || url.password) {
      throw error('DELIVERY_SOURCE_REQUEST_REJECTED', 403);
    }
    url.searchParams.set('logisticsCenterId',id);
    return request(url,signal,timing);
  }});
  const read = readerFor('1'), customerReader=readerFor('1',true);
  const readers = new Map(scope.map(([center,id]) => [center,{center,id,reader:id==='1'?read:readerFor(id)}]));
  if (!readers.has('osan')) readers.set('osan',{center:'osan',id:'1',reader:read});

  const inflight = new Map(), cached = new Map(), lastReads=new Map();
  const historyRetryAfter=new Map();
  // 두 날짜를 동시에 읽을 때는 추가 페이지가 동시에 시작되지 않게 한다.
  let extraPage;
  const historyPages=timing=>({
    timing,
    canOverlap:()=>inflight.size===1&&!targetFlights.size&&!extraPage,
    trackExtra:read=>extraPage=read.finally(()=>{extraPage=null;})
  });
  // Share only pending exact-task reads; never attach contacts to a cached roster.
  let privateDriverReadCount = 0;
  const privateDriverReads = new Map();
  function authorize(date) {
    if (!enabled) throw error('DELIVERY_SOURCE_READ_ONLY', 503);
    if (!hasSource) throw error('DELIVERY_SOURCE_SESSION_REQUIRED', 401);
    if (!validDate(date)) throw error('DELIVERY_SOURCE_DATE_INVALID', 400);
  }
  async function readTasks(date, reader = read, expectedCenter = '1',signal,staffRoster=false,history) {
    authorize(date);
    let tasks;
    try { tasks = await reader(date,{signal,history}); }
    catch (failure) {
      if(staffRoster&&signal?.aborted)throw rosterAbort(signal);
      let code = ({UPSTREAM_AUTH_REQUIRED:'DELIVERY_SOURCE_AUTH_REQUIRED', PHOTO_FORBIDDEN:'DELIVERY_SOURCE_FORBIDDEN',
        PHOTO_TIMEOUT:'DELIVERY_SOURCE_TIMEOUT', PHOTO_RATE_LIMITED:'DELIVERY_SOURCE_RATE_LIMITED',
        PHOTO_IDENTITY_UNVERIFIED:'DELIVERY_SOURCE_IDENTITY_UNVERIFIED', PHOTO_PAGE_INCOMPLETE:'DELIVERY_SOURCE_INCOMPLETE',
        PHOTO_PAGE_DUPLICATE:'DELIVERY_SOURCE_PAGE_DUPLICATE'})[failure?.code] || 'DELIVERY_SOURCE_READ_UNAVAILABLE';
      if(staffRoster&&code==='DELIVERY_SOURCE_TIMEOUT'){
        if(failure.sourceHttpStatus===504)code='DELIVERY_SOURCE_PROVIDER_TIMEOUT';
        else if(failure.stage==='source-login')code='DELIVERY_SOURCE_LOGIN_TIMEOUT';
      }
      const sourceFailure=error(code,failure?.sourceHttpStatus ?? failure?.status ?? 502);
      if(staffRoster&&Number.isInteger(failure?.sourceHttpStatus))sourceFailure.diagnostic.sourceHttp=failure.sourceHttpStatus;
      if(staffRoster&&/^source-[a-z-]{1,28}$/.test(failure?.stage||''))sourceFailure.diagnostic.stage=failure.stage;
      throw sourceFailure;
    }
    const vehicles = new Map();
    let unassignedRows=0;
    for (const task of tasks) {
      if (taskCenterIds(task).some(center=>String(center)!==expectedCenter)) throw error('DELIVERY_SOURCE_SCOPE',503);
      const code = task.customer?.erpCode ?? task.customerErpCode;
      if (task.customer?.erpCode!=null && task.customerErpCode!=null && task.customer.erpCode!==task.customerErpCode ||
          !/^[A-Z]\d{1,20}$/.test(code)) throw error('DELIVERY_SOURCE_CUSTOMER_CONFLICT',503);
      const vehicle=confirmedTaskVehicle(task);
      if (!vehicle) unassignedRows++;
      vehicles.set(task,vehicle);
    }
    const observation = {...tasks.sourceObservation,unassignedRows};
    assertDeliverySourceObservation(observation,date);
    return {tasks,vehicles,observation};
  }

  async function readSyncTasks(date,reader,center,sourceId,signal,staffRoster=false,history) {
    let attempts=1;
    try {
      let result;
      try {result=await readTasks(date,reader,sourceId,signal,staffRoster,history);}
      catch(error) {
        const retryable=(!staffRoster&&error.code==='DELIVERY_SOURCE_TIMEOUT') || error.code==='DELIVERY_SOURCE_PROVIDER_TIMEOUT' ||
          error.code==='DELIVERY_SOURCE_READ_UNAVAILABLE' && [500,502,503,504].includes(error.diagnostic?.status);
        if(!retryable||signal?.aborted)throw error;
        await delay(250,undefined,{signal});
        attempts++;
        result=await readTasks(date,reader,sourceId,signal,staffRoster,history);
      }
      if(staffRoster&&signal?.aborted)throw rosterAbort(signal);
      recordSource?.('delivery:'+sourceId,date,null,result.observation);
      const {pages,rawRows,duplicateRows,responseRows}=result.observation;
      const at=new Date(now()).toISOString();
      lastReads.set(center,{checkedDate:date,checkedAt:at,lastSuccessAt:at,lastSuccessDate:date,complete:true,
        pages,rawRows,duplicateRows,uniqueDeliveries:responseRows,error:null});
      return result;
    } catch(error) {
      if(staffRoster&&signal?.aborted)error=rosterAbort(signal);
      if(error.code==='DELIVERY_REQUEST_CANCELLED')throw error;
      if(staffRoster&&error.diagnostic)error.diagnostic.attempts=attempts;
      recordSource?.('delivery:'+sourceId,date,error);
      lastReads.set(center,{...lastReads.get(center),checkedDate:date,checkedAt:new Date(now()).toISOString(),complete:false,
        error:/^DELIVERY_SOURCE_[A-Z_]+$/.test(error.code||'')?error.code:'DELIVERY_SOURCE_READ_UNAVAILABLE'});
      throw Object.assign(error,{date,center,sourceId});
    }
  }

  async function loadDate(date,{center,id,reader},signal,history) {
    if(extraPage){
      try{await waitForPhotoSignal(extraPage,signal);}
      catch{throw rosterAbort(signal);}
    }
    if(signal.aborted)throw rosterAbort(signal);
    const started=performance.now();
    const {tasks,vehicles,observation} = await readSyncTasks(date,reader,center,id,signal,true,history);
    const readAt=performance.now();
    history?.timing?.('historyPages',readAt-started);
    const groups = new Map();
    const rows = [], candidates=new Map();
    for (const task of tasks) {
      const customerCode=task.customer?.erpCode ?? task.customerErpCode;
      const confirmedVehicle=vehicles.get(task);
      const state=deliveryTaskState(task);
      const event=taskEvent(task,date,customerCode,confirmedVehicle);
      const candidate=eventTransport&&eventCandidate(task,state,event,customerCode,confirmedVehicle);
      if (candidate) {
        const list=candidates.get(confirmedVehicle)||[];
        list.push(candidate);
        candidates.set(confirmedVehicle,list);
      }
      const driver=confirmedVehicle && state!=='CANCELLED' ? rosterDriver(task,date,center,id,env.MAP_STAFF_SESSION_SECRET) : null;
      const deliveryAddressHash=coordinateAddressHash(field(task.location?.address,task.customerAddress,task.address,task.customer?.address));
      rows.push({taskId:String(task.id),customerCode,vehicle:confirmedVehicle,state,event,driver,deliveryAddressHash});
      if(state==='CANCELLED')continue;
      const vehicle = confirmedVehicle || '미확인';
      const customer = task.customer || {}, location = task.location || {};
      const point=validDeliveryPoint(location.gps)?{lat:Number(location.gps.latitude),lng:Number(location.gps.longitude)}:{};
      const stops = groups.get(vehicle) || [];
      stops.push({customerCode,
        customerName:field(task.customerName, customer.name),
        address:field(task.customerAddress, task.address, customer.address, location.address),
        deliveryStatus:event.sourceStatus, deliveryCompletedAt:event.individualCompletedAt,
        appRecorded:state==='COMPLETED',dispatchCenterCode:({osan:'011',osanColdStorage:'011',yeongnam:'012',honam:'013'})[center],...point});
      groups.set(vehicle, stops);
    }
    for(const list of candidates.values())list.sort((a,b)=>String(a.task.id).localeCompare(String(b.task.id)));
    history?.timing?.('historyNormalize',performance.now()-readAt);
    return {rows,candidates,revision:randomUUID(),eventReads:new Map(),views:new Map(),legacy:{date,generatedAt:new Date(now()).toISOString(),
      sourceReadState:'LIVE_VERIFIED',sourceError:null,sourceObservation:observation,centerScope:center,
      vehicles:[...groups].map(([vehicle,stops])=>{
        const completedStops=stops.filter(stop=>stop.appRecorded).length;
        return {vehicle,stops,totalStops:stops.length,completedStops,remainingStops:stops.length-completedStops,
          status:completedStops===stops.length?'완료':completedStops?'배송중':'출차전'};
      })}};
  }

  function prepareContract(value) {
    const {date,sourceObservation:{pages,rawRows,duplicateRows}}=value.legacy;
    const rows=value.rows.map(({taskId,customerCode,vehicle,state,event,driver,deliveryAddressHash})=>
      ({deliveryId:deliveryTaskId(taskId),deliveryDate:date,customerCode,vehicle,state,...event,...driver,
        ...(deliveryAddressHash?{deliveryAddressHash}:{})}));
    rows.sort((a,b)=>a.deliveryId.localeCompare(b.deliveryId));
    const byVehicle=new Map();
    for(const row of rows)if(row.vehicle) {
      const list=byVehicle.get(row.vehicle)||[];
      list.push(row);
      byVehicle.set(row.vehicle,list);
    }
    return {rows,byVehicle,source:datedDispatchSource(rows,{pages,rawRows,duplicateRows})};
  }

  async function loadCenter(date,center,signal,history) {
    if(signal?.aborted)throw cancelledRoster();
    authorize(date);
    const config=readers.get(center);
    if (!config) throw error('DELIVERY_SOURCE_CENTER_UNVERIFIED',503);
    const key=JSON.stringify([date,center]);
    const saved=cached.get(key);
    const previousRead=lastReads.get(center);
    if (saved && saved.freshUntil > now()) return saved;
    const existing=inflight.get(key);
    if(existing&&!existing.controller.signal.aborted)return waitForRoster(existing,signal);
    if(existing){
      await existing.pending.catch(()=>{});
      return loadCenter(date,center,signal,history);
    }
    const stale=code=>({value:saved.value,freshUntil:Math.min(now()+15_000,saved.retainUntil),retainUntil:saved.retainUntil,error:code});
    const fallback=failure=>{
      if(failure.code==='DELIVERY_REQUEST_CANCELLED')throw failure;
      if(!saved || saved.retainUntil<=now())throw failure;
      const retained=stale(failure.code || 'DELIVERY_SOURCE_READ_UNAVAILABLE');
      if (failure.code==='DELIVERY_SOURCE_REGRESSION') lastReads.set(center,{...previousRead,checkedDate:date,
        checkedAt:new Date(now()).toISOString(),complete:false,error:failure.code});
      cached.set(key,retained);
      return retained;
    };
    if (inflight.size+targetFlights.size >= 2) return fallback(error('DELIVERY_SOURCE_BUSY',429));
    const flight={controller:new AbortController(),waiters:0,settled:false};
    const budget=AbortSignal.timeout(staffRosterBudgetMs);
    const combined=AbortSignal.any([flight.controller.signal,budget]);
    flight.pending = loadDate(date,config,combined,history).then(value => {
      if(combined.aborted)throw rosterAbort(combined);
      if (saved) {
        const rows=new Map(value.rows.map(row=>[row.taskId,row]));
        if (saved.value.rows.some(prior=>{
          const next=rows.get(prior.taskId);
          return !next || prior.customerCode!==next.customerCode ||
            prior.vehicle===next.vehicle && next.state==='COMPLETED' && prior.event.individualCompletedAt && !next.event.individualCompletedAt;
        })) throw error('DELIVERY_SOURCE_REGRESSION',503);
        for (const [vehicle,entry] of saved.value.eventReads) {
          const previous=saved.value.candidates.get(vehicle)||[];
          if (entry.reusable && deliveryDigest(previous)===deliveryDigest(value.candidates.get(vehicle)||[])) value.eventReads.set(vehicle,entry);
        }
      }
      if(center==='osan')for(const target of targeted.keys())if(JSON.parse(target)[0]===date)targeted.delete(target);
      cached.delete(key);
      while(cached.size>=6) cached.delete(cached.keys().next().value);
      const active={value,freshUntil:now()+cacheTtl,retainUntil:now()+staleLimit,error:null};
      cached.set(key,active);
      return active;
    }).catch(fallback).finally(()=>{
      flight.settled=true;
      inflight.delete(key);
    });
    inflight.set(key,flight);
    return waitForRoster(flight,signal);
  }
  async function readDate(date) {
    const {value,error}=await loadCenter(date,'osan');
    return error?{...value.legacy,sourceReadState:'STALE_VERIFIED',sourceError:error}:value.legacy;
  }
  readDate.readRetained=date=>{
    const slot=cached.get(JSON.stringify([date,'osan']));
    if (!slot||slot.retainUntil<=now()) return null;
    return {...slot.value.legacy,sourceReadState:'STALE_VERIFIED',sourceError:slot.error};
  };
  readDate.retainedDates=()=>[...cached.keys()].map(key=>JSON.parse(key)).filter(
    ([date,center])=>center==='osan'&&readDate.readRetained(date)).map(([date])=>date);
  const targeted=new Map(),targetFlights=new Map();
  // 고객별 작업은 센터 원장, 게시 증빙, 배차·연락처 캐시로 승격하지 않는다.
  async function readCustomerRoster(date,customerCode,signal,timing){
    const key=JSON.stringify([date,customerCode]);
    const previous=targeted.get(key);
    if(previous?.freshUntil>now())return true;
    const joining=targetFlights.get(key);
    if(joining)return waitForRoster(joining,signal);
    if(targetFlights.size+inflight.size>=2||extraPage)throw error('DELIVERY_SOURCE_BUSY',429);
    const flight={controller:new AbortController(),waiters:0,settled:false};
    const combined=AbortSignal.any([flight.controller.signal,AbortSignal.timeout(staffRosterBudgetMs)]);
    const started=performance.now();
    flight.pending=(async()=>{
      const lookup=(day,options)=>customerReader(day,{...options,customerCode});
      let result;
      try{result=await readTasks(date,lookup,'1',combined,true,{timing});}
      catch(failure){
        // 검색어 길이·페이지 범위 때문에 단건 계약으로 완전성을 확인하지 못하는 경우만 센터 조회로 복귀한다.
        if(failure.code==='DELIVERY_SOURCE_INCOMPLETE'||failure.diagnostic?.status===400)return false;
        throw failure;
      }
      if(combined.aborted)throw rosterAbort(combined);
      const {tasks,vehicles}=result;
      const exact=tasks.filter(task=>(task.customer?.erpCode??task.customerErpCode)===customerCode);
      if(!exact.length||exact.some(task=>!taskCenterIds(task).length))return false;
      const rows=exact.map(task=>{
        const vehicle=vehicles.get(task),state=deliveryTaskState(task);
        const driver=vehicle&&state!=='CANCELLED'?rosterDriver(task,date,'osan','1',env.MAP_STAFF_SESSION_SECRET):null;
        return {taskId:String(task.id),customerCode,state,vehicle,
          driver:driver?{driverName:driver.driverName,driverIdentity:driver.driverIdentity}:null};
      });
      if(previous?.retainUntil>now()&&previous.value.rows.some(old=>!rows.some(row=>row.taskId===old.taskId)))return false;
      if(cached.has(JSON.stringify([date,'osan'])))return false;
      targeted.delete(key);
      while(targeted.size>=64)targeted.delete(targeted.keys().next().value);
      targeted.set(key,{value:{rows,revision:randomUUID()},freshUntil:now()+cacheTtl,retainUntil:now()+staleLimit});
      return true;
    })().finally(()=>{flight.settled=true;targetFlights.delete(key);timing?.('historyCustomerRoster',performance.now()-started);});
    targetFlights.set(key,flight);
    return waitForRoster(flight,signal);
  }
  readDate.readStaffHistory=async({customerCode,startDate,endDate,scope},{signal,timing,customerFirst=false}={})=>{
    const checked=new Set(), rows=new Map(), rosters=[];
    let versionsVerified=Boolean(scope?.version);
    let sourceReadState='NOT_REQUESTED';
    const key=scope?.center==='osan'&&JSON.stringify([scope.date,scope.center]);
    const saved=key&&cached.get(key);
    const today=new Date(now()+9*3600000).toISOString().slice(0,10);
    // 같은 날짜의 서로 다른 고객이 연이어 조회되면 원래의 센터 자료를 한 번 준비한다.
    const customerKey=JSON.stringify([scope?.date,customerCode]);
    const frequent=key&&!targeted.has(customerKey)&&
      [...targeted.keys()].filter(k=>JSON.parse(k)[0]===scope.date).length>=3;
    const targetedRead=!frequent&&customerFirst&&key&&!saved&&!inflight.has(key)&&scope.version&&
      /^[A-Z]\d{3,20}$/.test(customerCode)&&scope.date>=startDate&&scope.date<=endDate;
    const retryKey=targetedRead?customerKey:key;
    if(key&&(!saved||saved.retainUntil<=now()||scope.date===today&&saved.freshUntil<=now())&&!(historyRetryAfter.get(key)>now())&&!(historyRetryAfter.get(retryKey)>now())){
      try {
        const joined=inflight.has(key), at=performance.now();
        const scoped=targetedRead&&await readCustomerRoster(scope.date,customerCode,signal,timing);
        if(!scoped){
          const rosterAt=performance.now();
          await loadCenter(scope.date,scope.center,signal,historyPages(timing));
          if(targetedRead)timing?.('historyCenterFallback',performance.now()-rosterAt);
        }
        timing?.(joined?'historySharedWait':'historyRoster',performance.now()-at);
        historyRetryAfter.delete(retryKey);
      } catch (failure) {
        if(signal?.aborted)throw signal.reason;
        while(historyRetryAfter.size>=16)historyRetryAfter.delete(historyRetryAfter.keys().next().value);
        if(failure.code!=='DELIVERY_SOURCE_BUSY'){
          const shared=['DELIVERY_SOURCE_RATE_LIMITED','DELIVERY_SOURCE_AUTH_REQUIRED','DELIVERY_SOURCE_FORBIDDEN'].includes(failure.code);
          historyRetryAfter.set(shared?key:retryKey,now()+30_000);
        }
        sourceReadState=failure.code||'DELIVERY_SOURCE_READ_UNAVAILABLE';
      }
    }
    if(signal?.aborted)throw signal.reason;
    const filterAt=performance.now();
    const sources=new Map(cached);
    if(customerFirst)for(const [target,slot] of targeted){
      if(slot.retainUntil<=now()){targeted.delete(target);continue;}
      const [day,code]=JSON.parse(target);
      const targetKey=JSON.stringify([day,'osan']);
      if(code!==customerCode||sources.has(targetKey))continue;
      if(day===today&&slot.freshUntil<=now())continue;
      sources.set(targetKey,slot);
    }
    for(const [scopeKey,slot] of sources){
      const [date,center]=JSON.parse(scopeKey);
      if(center!=='osan'||date<startDate||date>endDate||slot.retainUntil<=now())continue;
      checked.add(date);
      if(slot.error||!slot.value.revision)versionsVerified=false;
      rosters.push([date,slot.value.revision]);
      if(scopeKey===key)sourceReadState=slot.error?'LAST_VERIFIED_RETAINED':'VERIFIED_ROSTER';
      for(const entry of slot.value.rows){
        if(entry.customerCode!==customerCode||!entry.vehicle||entry.state==='CANCELLED')continue;
        const deliveryId=deliveryTaskId(entry.taskId);
        const driverName=entry.driver?.driverIdentity==='VERIFIED'?entry.driver.driverName:null;
        rows.set(deliveryId,{deliveryId,deliveryDate:date,vehicle:entry.vehicle,driverName,
          driverPhone:null,kind:entry.state==='COMPLETED'?'COMPLETED':'ASSIGNED'});
      }
    }
    const data=[...rows.values()].sort((a,b)=>b.deliveryDate.localeCompare(a.deliveryDate));
    const version=versionsVerified&&checked.has(scope.date)?deliveryDigest([scope.version,rosters.sort()]):null;
    timing?.('historyFilter',performance.now()-filterAt);
    return {data,version,meta:{source:'DELIVERY_ADMIN_DATED_ROSTER',readModel:null,coverage:'VERIFIED_DATED_ROSTERS_RANGE_UNCONFIRMED',
      coverageComplete:false,checkedRecordDates:[...checked].sort(),recordState:data.length?'DATED_RECORDS_OBSERVED':sourceReadState,
      projectionLimited:true}};
  };
  readDate.readContract=async(date,center,vehicle,{signal}={})=>{
    const {value,error}=await loadCenter(date,center,signal);
    if(signal?.aborted)throw cancelledRoster();
    const prepared=value.prepared??=prepareContract(value);
    const candidates=center==='osan'&&focusedVehicles.has(vehicle)?value.candidates.get(vehicle):null;
    if (!error && candidates?.length && !value.eventReads.has(vehicle)) {
      const entry={reusable:false};
      entry.pending=readEvents(candidates,date,vehicleEventLimit,{retryTransient:true}).then(result=>{
        entry.reusable=!result.failed&&!result.truncated;
        return result;
      });
      value.eventReads.set(vehicle,entry);
    }
    const result=await value.eventReads.get(vehicle)?.pending;
    const rows=vehicle?prepared.byVehicle.get(vehicle)||[]:prepared.rows;
    let view=value.views.get(vehicle);
    if (view?.result!==result || !view) {
      const data=datedDispatchView({date,center,sourceId:readers.get(center).id,vehicle,
      rows:result?.events.size?rows.map(row=>({...row,...result.events.get(row.deliveryId)})):rows,
        source:prepared.source,at:value.legacy.generatedAt,state:'LIVE_VERIFIED',
        eventRead:result?{requested:result.requested,attempted:result.attempted,failed:result.failed,truncated:result.truncated}:null});
      view={result,data};
      if(value.views.size>=64) value.views.delete(value.views.keys().next().value);
      value.views.set(vehicle,view);
    }
    return error?{...view.data,state:'STALE_VERIFIED',error,currentReadComplete:false,confirmedEmpty:false,previousVerifiedRetained:true}:view.data;
  };
  readDate.readDriverAssignment = async ({date,center,vehicle,customerCode,deliveryId}) => {
    const fail = (code,status=503) => Object.assign(Error(code),{code,status});
    const slot = cached.get(JSON.stringify([date,center]));
    if (!slot || !readers.has(center) || slot.retainUntil <= now()) throw fail('DRIVER_ASSIGNMENT_SOURCE_UNAVAILABLE');
    const index = slot.value.prepared ??= prepareContract(slot.value);
    const observed = index.rows.find(item => item.deliveryId === deliveryId);
    const row = observed && slot.value.rows.find(item => item.customerCode === customerCode &&
      deliveryTaskId(item.taskId) === observed.deliveryId);
    if (!row || row.customerCode !== customerCode || driverVehicle(row.vehicle) !== vehicle || row.state === 'CANCELLED') {
      throw fail('DRIVER_ASSIGNMENT_UNCONFIRMED',409);
    }
    const lookup = JSON.stringify([date,center,deliveryId]);
    if (privateDriverReads.has(lookup)) return privateDriverReads.get(lookup);
    if (privateDriverReadCount >= 2) throw fail('DRIVER_ASSIGNMENT_SOURCE_BUSY');
    privateDriverReadCount++;
    const signal = AbortSignal.timeout(4500);
    const pending = (async () => {
      const url = new URL('/api/bali/task/'+row.taskId,deliveryOrigin);
      const response = await request(url,signal);
      if (response.status !== 200 || response.redirected) {
        void response.body?.cancel().catch(() => {});
        throw fail('DRIVER_ASSIGNMENT_SOURCE_HTTP_'+response.status);
      }
      const payload = await readBoundedPhotoLoginJson(response,65536,signal);
      if (payload?.ok === false || payload?.success === false || payload?.error) throw fail('DRIVER_ASSIGNMENT_SOURCE_UNAVAILABLE');
      const task = payload?.data ?? payload;
      const ids = task ? taskCenterIds(task) : [];
      const codes = [task?.customer?.erpCode,task?.customerErpCode].filter(value => value != null);
      const dates = [task?.enteringDatedAt,task?.deliveryDate,task?.carrier?.enteringDatedAt].filter(value => value != null);
      if (String(task?.id) !== row.taskId || !codes.length || codes.some(code => code !== customerCode) ||
          !dates.length || dates.some(value => sourceTaskDate(value) !== date) ||
          ids.some(id => String(id) !== readers.get(center).id) ||
          driverVehicle(confirmedTaskVehicle(task)) !== vehicle || deliveryTaskState(task) === 'CANCELLED') {
        throw fail('DRIVER_ASSIGNMENT_UNCONFIRMED',409);
      }
      const {names,phones,paired}=taskDriverIdentity(task);
      if (names.size > 1 || new Set(phones.map(phone => phone.replace(/\D/g,''))).size > 1) {
        throw fail('DRIVER_ASSIGNMENT_CONFLICT',409);
      }
      const driverName = [...names][0] || '';
      return {vehicle,date,center,basis:'DATED_ASSIGNMENT',driverName,driverPhone:driverName&&paired ? phones[0] || null : null,
        checkedAt:new Date(now()).toISOString(),currentDeliveryVerified:!slot.error && slot.freshUntil>now(),stale:false};
    })().catch(error => {
      if (/^DRIVER_[A-Z_0-9]+$/.test(error.code || '')) throw error;
      if (error.code === 'DELIVERY_SOURCE_VEHICLE_CONFLICT') throw fail('DRIVER_ASSIGNMENT_CONFLICT',409);
      throw fail(signal.aborted ? 'DRIVER_ASSIGNMENT_SOURCE_TIMEOUT' : 'DRIVER_ASSIGNMENT_SOURCE_UNAVAILABLE');
    }).finally(() => { privateDriverReadCount--; privateDriverReads.delete(lookup); });
    privateDriverReads.set(lookup,pending);
    return pending;
  };
  readDate.readObservation = async date => {
    const projected = [], visits = [], sources = [];
    const seen = new Set();
    for (const [key,expected] of scope) {
      const {center,reader}=readers.get(key);
      const {tasks,vehicles,observation} = await readSyncTasks(date,reader,center,expected);
      sources.push([expected,observation.pages,observation.rawRows,observation.duplicateRows]);
      const pending=[];
      for (const task of tasks) {
        const code = task.customer?.erpCode ?? task.customerErpCode;
        const vehicle = vehicles.get(task) || '';
        const address = field(task.location?.address, task.customerAddress, task.address, task.customer?.address);
        const id = deliveryTaskId(task.id);
        if (seen.has(id)) throw Object.assign(error('DELIVERY_SOURCE_ID_SCOPE_CONFLICT',503),{date,center,sourceId:expected});
        seen.add(id);
        const status=deliveryTaskState(task), group=center==='osanColdStorage'?'osan':center;
        const event=taskEvent(task,date,code,vehicle);
        const target={task:[id,code,vehicle,group,coordinateAddressHash(address) || null,status],event:packDatedEvent(expected,event)};
        const candidate=eventTransport&&center==='osan'&&focusedVehicles.has(vehicle)&&eventCandidate(task,status,event,code,vehicle);
        if(candidate)pending.push(candidate);
        projected.push(target);
        if (status === 'COMPLETED' && event.bulkProcessed!==true) visits.push([id,code,vehicle,group,archiveAddressHash(address)]);
      }
      if(pending.length) {
        const {events}=await readEvents(pending,date,64);
        for (const row of projected) {
          const event=events.get(row.task[0]);
          if(event)row.event=packDatedEvent(expected,event);
        }
      }
    }
    const completeCenters = [...new Set(scope.map(([center])=>center==='osanColdStorage'?'osan':center))];
    const completeSources = sources.map(([id])=>id);
    projected.sort((a,b) => a.task[0].localeCompare(b.task[0]));
    visits.sort((a,b) => a[0].localeCompare(b[0]));
    const tasks=projected.map(row=>row.task);
    const dispatch={contract:DATED_DELIVERY_CONTRACT,sources,events:projected.map(row=>row.event)};
    const batchIds=new Set(projected.filter(row=>row.event[4]===true).map(row=>row.task[0]));
    const observedVisits=visits.filter(row=>!batchIds.has(row[0]));
    return validateOpsmapSyncDay({date,sourceRows:tasks.length,unidentified:0,proof:'VERIFIED_COMPLETE_DAY',
      proofHash:deliveryDigest([date,tasks,observedVisits,dispatch]),completeCenters,completeSources,visits:observedVisits,tasks,dispatch},date);
  };
  readDate.readRecentOperations = async (date, existingCenters=new Set(), onDiagnostic, signal) => {
    const input=[];
    if (!validDate(date)) return input;
    const report=(centerKey,state)=>{
      try {onDiagnostic?.({date,centerKey,state});}
      catch { /* Diagnostics cannot change accepted evidence. */ }
    };
    const recordedAt=value=>typeof value==='string' && /^\d{4}-\d{2}-\d{2}T.+(?:Z|[+-]\d{2}:\d{2})$/.test(value) &&
      Number.isFinite(Date.parse(value));
    for (const [centerKey,id] of scope) {
      if (centerKey==='osanColdStorage') continue;
      if (existingCenters.has(centerKey)) {report(centerKey,'ALREADY_OBSERVED');continue;}
      let tasks;
      try {({tasks}=await readSyncTasks(date,readers.get(centerKey).reader,centerKey,id,signal));}
      catch (failure) {
        report(centerKey,recentReadFailures.has(failure?.code)?failure.code:'DELIVERY_SOURCE_READ_UNAVAILABLE');
        continue;
      }
      if (tasks.some(task=>String(task.carrier?.logisticsCenterId)!==id)) {report(centerKey,'CARRIER_CENTER_UNVERIFIED');continue;}
      const positives=new Map();
      for (const task of tasks) {
        const status=String(task.status||'').toUpperCase();
        if (/CANCEL|RETURN|취소|반품/.test(status)) continue;
        const customerCode=task.customer?.erpCode ?? task.customerErpCode;
        if (status==='COMPLETED' && recordedAt(task.completeDatedAt)) {
          positives.set(customerCode,'delivery_completed');
        } else if (task.carrier.status==='CONFIRMED' && recordedAt(task.carrier.confirmDatedAt) &&
            !positives.has(customerCode)) {
          positives.set(customerCode,'dispatch_confirmed');
        }
      }
      // An empty Delivery Admin page cannot prove a center had no operations.
      if (positives.size) input.push({date,centerKey,source:'delivery_admin',coverage:'partial',
        rows:[...positives].map(([customerCode,evidence])=>({customerCode,evidence}))});
      report(centerKey,positives.size?'VERIFIED_PARTIAL':tasks.length?'NO_CONFIRMED_EVIDENCE':'SOURCE_EMPTY');
    }
    return input;
  };
  readDate.configured = hasSource;
  // Live dispatch coverage is independent of driver-history and photo permissions.
  readDate.liveCenters=Object.freeze(hasSource?[...readers.keys()]:[]);
  readDate.sourceStatus=()=>Object.fromEntries(Object.keys(SYNC_DELIVERY_SOURCES).map(center=>[center,lastReads.get(center)||{
    checkedDate:null,lastSuccessAt:null,complete:false,error:!hasSource?'DELIVERY_SOURCE_NOT_CONFIGURED':
      readers.has(center)?'DELIVERY_SOURCE_NOT_READ':'DELIVERY_SOURCE_CENTER_UNVERIFIED'
  }]));
  return readDate;
}
