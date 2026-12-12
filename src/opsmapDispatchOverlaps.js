import {createHash} from 'node:crypto';
import {open,realpath} from 'node:fs/promises';
import path from 'node:path';
import {coordinateAddressHash} from './opsmap-abc/opsmapAutoCoordinates.js';
import {readPostalAddressEvidence} from './shadowCoverage/postalAddressEvidence.js';
import {opsmapArchiveSite} from './stageScope.js';
import {isStageWmsDay} from './stageWmsExportIndex.js';
import {fixedDeliveryWeekdays} from '../public/opsmap/fixed-delivery-weekdays.mjs';
import {isDedicatedDispatchVehicle} from '../public/opsmap/dispatch-reference-dedicated.mjs';
import {measureWms} from './opsmapWmsDispatchExport.js';

const contract='opsmap-dispatch-overlaps-v1';
const center='osan';
const hash=/^[a-f0-9]{64}$/;
const customer=/^[A-Z]\d{1,20}$/;
const route=/^(?:\d+|용\d{1,5})$/;
const maxRows=30000;
const maxLocalEvidenceBytes=2*1024*1024;
const vehicleOrder=new Intl.Collator('ko',{numeric:true});
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const validPostal=value=>typeof value==='string'&&/^\d{5}$/.test(value)&&value>='01000';
const unavailable=()=>Object.assign(Error('DISPATCH_OVERLAPS_UNAVAILABLE'),{status:503});
const changed=()=>Object.assign(Error('DISPATCH_OVERLAPS_VERSION_CHANGED'),{status:409});
const wmsSources=new Set(['WMS_CONFIRMED_DISPATCH_EXPORT','WMS_CONFIRMED_DISPATCH_FRESHON_JSON','WMS_CONFIRMED_DISPATCH_OFFICIAL_ROUND']);

const todayKorea=()=>new Date(Date.now()+9*3600_000).toISOString().slice(0,10);

export function dedicatedWmsCustomerCodes(value,date) {
  if (!isStageWmsDay(date)||value?.date!==date||value.center!==center||!wmsSources.has(value.source)||
      !Array.isArray(value.vehicles)) return [];
  const dedicated=new Set(),regular=new Set();
  for (const {vehicle,details} of value.vehicles) {
    if (vehicle==='미배정') continue;
    const codes=isDedicatedDispatchVehicle(vehicle)?dedicated:regular;
    for (const {customerCode} of details??[]) if (customer.test(customerCode||'')) codes.add(customerCode);
  }
  return [...dedicated].filter(code=>!regular.has(code));
}

function dedicatedFixedAssignment(binding,source) {
  const schedule=fixedDeliveryWeekdays(binding,{source});
  if(schedule.byDay.some(day=>day.status==='DELIVERY'&&!isDedicatedDispatchVehicle(day.route)))return false;
  return isDedicatedDispatchVehicle(binding.baseVehicle)||schedule.status==='VERIFIED';
}

function coordinate(row,stored) {
  const currentPoint=row.verifiedLocation;
  const saved=stored?.hasPoint===true&&stored.addressHash===coordinateAddressHash(row.basicAddress)?stored:null;
  const point=currentPoint?.addressHash===row.addressHash?currentPoint:saved;
  if(!Number.isFinite(point?.lat)||point.lat<33||point.lat>39.5||
      !Number.isFinite(point.lng)||point.lng<124||point.lng>132) {
    return {lat:null,lng:null,coordinateVerified:false};
  }
  return {lat:point.lat,lng:point.lng,coordinateVerified:true};
}

// Optional address-only evidence is bound to the same verified roster. These
// rows contribute no new point, polygon membership, or past delivery evidence.
export function createDispatchPostalEvidenceReader({env=process.env,appRoot=process.cwd()}={}) {
  if(env.OPSMAP_DISPATCH_POSTAL_ADDRESS_EVIDENCE_APPROVED!=='1')return undefined;
  const filename=env.OPSMAP_DISPATCH_POSTAL_ADDRESS_EVIDENCE_FILE;
  const expected=env.OPSMAP_DISPATCH_POSTAL_ADDRESS_EVIDENCE_SHA256;
  const encoded=env.OPSMAP_SHADOW_POSTAL_ASSET_KEY_B64||'';
  const key=Buffer.from(encoded,'base64');
  const fileIdentity=({dev,ino,size,mtimeMs,ctimeMs})=>[dev,ino,size,mtimeMs,ctimeMs].join(':');
  let cache;
  return async registry=>{
    if(!opsmapArchiveSite(env)||!path.isAbsolute(filename||'')||!hash.test(expected||'')||
        key.length!==32||key.toString('base64')!==encoded)throw unavailable();
    const filePath=await realpath(filename);
    const publicPath=path.relative(path.resolve(appRoot,'public'),filePath);
    if(!publicPath||!publicPath.startsWith('..'+path.sep)&&!path.isAbsolute(publicPath))throw unavailable();
    const file=await open(filePath,'r');
    let value, identity;
    try {
      const stat=await file.stat();
      const {size}=stat;
      if(!stat.isFile()||size<29||size>maxLocalEvidenceBytes)throw unavailable();
      identity=fileIdentity(stat);
      if(cache?.registry===registry.ref.version&&cache.path===filePath&&cache.identity===identity)return cache.checked;
      const buffer=Buffer.alloc(size);
      let offset=0;
      while(offset<size){
        const {bytesRead}=await file.read(buffer,offset,size-offset,offset);
        if(!bytesRead)throw unavailable();
        offset+=bytesRead;
      }
      if(fileIdentity(await file.stat())!==identity)throw unavailable();
      value=JSON.parse(buffer.toString('utf8'));
    } finally {await file.close();}
    if(value?.schema!=='opsmap-local-sealed-postal-address-evidence-v1'||value.reference?.sha256!==expected||
        !hash.test(value.reference?.registry||'')||typeof value.sealed!=='string')throw unavailable();
    const bytes=Buffer.from(value.sealed,'base64');
    if(bytes.toString('base64')!==value.sealed)throw unavailable();
    const checked=readPostalAddressEvidence(bytes,{approvedReference:value.reference,registry,key,retainMatchingOsan:true});
    cache={registry:registry.ref.version,path:filePath,identity,checked};
    return checked;
  };
}

// The immutable geographic asset is sealed to the archive. National registration
// publishes an overlay on top of that archive. A postal membership is transferable
// only if the exact source premises and point evidence are unchanged.
export function createDispatchOverlapPostcodeReader({readArchive,readHead,readAsset}) {
  let cached;
  const project=async (scope,current)=>{
    const ref=current?.ref;
    if(!ref?.baseVersion)return readAsset(scope);
    if(!hash.test(ref.baseVersion)||ref.version!==scope.registry||ref.baseVersion===ref.version||
        !hash.test(ref.dispatchVersion))throw unavailable();
    const base=await readArchive();
    if(base?.ref?.version!==ref.baseVersion||!Array.isArray(base.rows)||base.rows.length!==base.ref.count)
      throw changed();
    const result=await readAsset({...scope,registry:ref.baseVersion});
    if(result?.registryVersion!==ref.baseVersion||!(result.postcodes instanceof Map))throw unavailable();
    if(cached?.rows===current.rows&&cached.base===base.rows&&cached.source===result.postcodes&&
       cached.generation===scope.generation&&cached.value.registryVersion===ref.version)return cached.value;

    const previous=new Map(base.rows.map(r=>[r.customerCode,r]));
    if(previous.size!==base.rows.length)throw unavailable();
    const postcodes=new Map();
    for(const row of current.rows) {
      if(row.centerGroup!==center||row.lifecycle!=='ACTIVE'||!row.basicAddress.trim())continue;
      const old=previous.get(row.customerCode),postal=result.postcodes.get(row.customerCode);
      if(!validPostal(postal)||old?.lifecycle!=='ACTIVE'||old.centerGroup!==center||
         !hash.test(row.addressHash)||row.addressHash!==old.addressHash)continue;
      const a=old.verifiedLocation,b=row.verifiedLocation;
      if(a||b){
        if(a?.addressHash!==old.addressHash||b?.addressHash!==row.addressHash||
           a.lat!==b.lat||a.lng!==b.lng||a.kind!==b.kind)continue;
      }
      postcodes.set(row.customerCode,postal);
    }
    const value={registryVersion:ref.version,postcodes};
    cached={rows:current.rows,base:base.rows,source:result.postcodes,generation:scope.generation,value};
    return value;
  };
  // Check both versions after ALL parallel reads, even if the cached roster
  // fell back to the base during a failed overlay restore or first cutover.
  project.verifyPublication=async({ref,rows})=>{
    const {current,operating}=await readHead();
    if(!ref.baseVersion){
      if(operating||current?.version!==ref.version||current.count!==rows.length)throw changed();
    }else if(current?.version!==ref.baseVersion||operating?.version!==ref.version||
        operating.baseVersion!==ref.baseVersion||operating.dispatchVersion!==ref.dispatchVersion||
        operating.count!==rows.length)throw changed();
  };
  return project;
}

export function createOpsmapDispatchOverlapsReader({getPublication,postalGenerationFor=publication=>publication?.postalGeneration,readRegistry,readFixed,readPostcodes,
  readPostalEvidence,readDedicatedCodes}) {
  let saved,lastFixed;
  const pending=new Map();

  async function build(date,timing) {
    const publication=getPublication?.();
    const postalGeneration=postalGenerationFor(publication);
    if(!hash.test(postalGeneration||''))throw unavailable();
    const daily=date&&readDedicatedCodes?measureWms(timing,'overlapDedicated',()=>readDedicatedCodes(date)).catch(()=>null):null;
    const registry=await measureWms(timing,'overlapRegistry',()=>readRegistry?.());
    const registryVersion=registry?.ref?.version;
    if(!hash.test(registryVersion||'')||!Array.isArray(registry.rows)||registry.rows.length>maxRows)throw unavailable();
    const rows=registry.rows.filter(row=>row.lifecycle==='ACTIVE'&&row.centerGroup===center);
    const registryCodes=new Set(rows.map(row=>row.customerCode));
    if(!rows.length||registryCodes.size!==rows.length||[...registryCodes].some(code=>!customer.test(code)))throw unavailable();
    const previousFixed=lastFixed;
    const [fixed,postal,evidence,dayDedicatedCodes]=await Promise.all([
      measureWms(timing,'overlapFixed',()=>readFixed?.([...registryCodes],previousFixed?.transferVersion)),
      measureWms(timing,'overlapPostcodes',()=>readPostcodes?.({registry:registryVersion,generation:postalGeneration},registry)),
      measureWms(timing,'overlapPostalEvidence',()=>readPostalEvidence?.(registry)),
      daily
    ]);
    if(readPostcodes?.verifyPublication)
      await measureWms(timing,'overlapHead',()=>readPostcodes.verifyPublication(registry));
    if(getPublication()!==publication)throw changed();
    if(postal?.registryVersion!==registryVersion||!(postal?.postcodes instanceof Map)||
        evidence&&evidence.registry!==registryVersion)throw unavailable();
    if(fixed?.ok!==true||fixed.meta?.basis!=='FIXED_DISPATCH_PRIMARY'||fixed.meta.stale!==false||
        !hash.test(fixed.meta.version||''))throw unavailable();
    if(!fixed.notModified) {
      if(!Array.isArray(fixed.data)||fixed.data.length!==rows.length)throw unavailable();
      lastFixed=fixed;
    }
    const fixedData=fixed.notModified?previousFixed:fixed;
    if(!fixedData||fixedData.meta.version!==fixed.meta.version||fixedData.transferVersion!==fixed.transferVersion)throw unavailable();
    const dayCodes=dayDedicatedCodes??[];
    if (!(Array.isArray(dayCodes)||dayCodes instanceof Set)||
        (dayCodes.length??dayCodes.size)>maxRows||[...dayCodes].some(code=>!customer.test(code))) throw unavailable();
    const dayCodesVersion=digest([...new Set(dayCodes)].sort());
    if(saved?.registry===registry&&saved.publication===publication&&saved.fixed===fixedData&&
        saved.postcodes===postal.postcodes&&saved.evidence===evidence&&saved.date===date&&
        saved.dayCodesVersion===dayCodesVersion){
      if(timing)timing.overlapModelReuse=0;
      return saved.value;
    }

    const joinStarted=performance.now();
    const fixedRows=new Map(fixedData.data.map(row=>[row.customerCode,row]));
    if(fixedRows.size!==registryCodes.size||[...registryCodes].some(code=>!fixedRows.has(code)))throw unavailable();
    const counts={registeredStores:rows.length,verifiedFixedStores:0,verifiedPostalStores:0,eligibleStores:0};
    const groups=new Map();
    const excluded=new Set(dayCodes);
    for(const row of rows){
      const {customerCode,customerName}=row;
      const binding=fixedRows.get(customerCode);
      const vehicle=binding.baseVehicle;
      const fixedVerified=binding.baseVehicleSource==='FIXED_DISPATCH_PRIMARY'&&
        binding.baseVehicleVersion===fixed.meta.version&&binding.baseVehicleStale!==true&&
        binding.baseVehicleGroup===center&&binding.baseVehicleState==='VERIFIED_MASTER'&&
        (route.test(vehicle||'')||isDedicatedDispatchVehicle(vehicle));
      if(fixedVerified){
        counts.verifiedFixedStores++;
        if(dedicatedFixedAssignment(binding,fixed.meta))excluded.add(customerCode);
      }
      const currentPostal=postal.postcodes.get(customerCode);
      const independentPostal=evidence?.lookup(customerCode)?.postalCode;
      const postalCode=validPostal(currentPostal)?currentPostal:independentPostal;
      if(!validPostal(postalCode))continue;
      counts.verifiedPostalStores++;
      if(!fixedVerified||!route.test(vehicle||'')||excluded.has(customerCode))continue;
      counts.eligibleStores++;
      if(!groups.has(postalCode))groups.set(postalCode,{routes:new Map(),stores:[]});
      const group=groups.get(postalCode);
      group.routes.set(vehicle,(group.routes.get(vehicle)||0)+1);
      group.stores.push({customerCode,customerName,vehicle,
        ...coordinate(row,publication.registry?.get(customerCode))});
    }
    if(!counts.verifiedFixedStores||!counts.verifiedPostalStores)throw unavailable();
    const details=[...groups].filter(([,group])=>group.routes.size>1).map(([postalCode,group])=>({
      postalCode,routeCount:group.routes.size,storeCount:group.stores.length,
      routes:[...group.routes].sort(([a],[b])=>vehicleOrder.compare(a,b)||a.localeCompare(b)).map(([vehicle,storeCount])=>({vehicle,storeCount})),
      stores:group.stores.sort((a,b)=>vehicleOrder.compare(a.vehicle,b.vehicle)||a.customerCode.localeCompare(b.customerCode))
    })).sort((a,b)=>b.routeCount-a.routeCount||b.storeCount-a.storeCount||a.postalCode.localeCompare(b.postalCode));
    const fixedVersion=fixed.meta.version;
    const excludedCustomerCodes=[...excluded].sort();
    const version=digest([date??null,registryVersion,fixedVersion,postalGeneration,counts,details,excludedCustomerCodes]);
    const meta={contract,state:'VERIFIED',center,...(date&&{date}),version,registryVersion,fixedVersion,
      fixedObservedAt:fixed.meta.sourceObservedAt??fixed.meta.checkedAt??null,counts};
    const value={...meta,excludedCustomerCodes,candidates:details.map(({stores,...summary})=>summary),
      details:new Map(details.map(item=>[item.postalCode,item]))};
    saved={registry,publication,fixed:fixedData,postcodes:postal.postcodes,evidence,date,dayCodesVersion,value};
    if(timing)timing.overlapProject=performance.now()-joinStarted;
    return value;
  }

  return async ({postalCode,version,date}={},timing)=>{
    if(date!==undefined&&!isStageWmsDay(date))throw unavailable();
    const existing=pending.get(date);
    let job;
    if(existing)job=measureWms(timing,'overlapInFlight',()=>existing);
    else {
      job=build(date,timing).finally(()=>{pending.delete(date);});
      pending.set(date,job);
    }
    const {details,candidates,excludedCustomerCodes,...meta}=await job;
    if(postalCode===undefined)return {...meta,candidates,excludedCustomerCodes};
    if(version!==meta.version)throw changed();
    const candidate=details.get(postalCode);
    if(!candidate)throw Object.assign(Error('DISPATCH_OVERLAPS_NOT_FOUND'),{status:404});
    return {...meta,candidate};
  };
}

export function mountOpsmapDispatchOverlaps(app,{requireStaff,read,today=todayKorea}) {
  // The mounted map gate still checks the durable session before the read and
  // just before sending the response. An independent mount needs both checks.
  const withOverlapStaff=(req,res,next)=>res.locals.staffReadResponseGuard===true?next():requireStaff(req,res,next);
  app.get('/api/map-phase2b/private/dispatch-reference-overlaps',withOverlapStaff,async(req,res)=>{
    res.set('Cache-Control','private, no-store').vary('Cookie');
    const query=new URLSearchParams(req.originalUrl.split('?').slice(1).join('?'));
    const postalCode=query.get('postalCode')??undefined, version=query.get('version')??undefined, date=query.get('date')??undefined;
    const detail=postalCode!==undefined||version!==undefined;
    const tomorrow=new Date(Date.parse(today())+86400_000).toISOString().slice(0,10);
    if(query.size!==Number(date!==undefined)+(detail?2:0)||
        detail&&(!validPostal(postalCode)||!hash.test(version||''))||
        date!==undefined&&(!isStageWmsDay(date)||date>tomorrow)) {
      return res.status(400).json({error:'DISPATCH_OVERLAPS_QUERY_INVALID'});
    }
    try {
      const result=await read({postalCode,version,date},res.locals.staffTiming);
      if(res.destroyed||res.writableEnded)return;
      return withOverlapStaff(req,res,()=>res.json(result));
    } catch(error) {
      if(res.destroyed||res.writableEnded)return;
      const known=error?.message==='DISPATCH_OVERLAPS_VERSION_CHANGED'||
        error?.message==='DISPATCH_OVERLAPS_NOT_FOUND';
      return withOverlapStaff(req,res,()=>res.status(known?error.status:503)
        .json({state:'UNAVAILABLE',error:known?error.message:'DISPATCH_OVERLAPS_UNAVAILABLE'}));
    }
  });
}
