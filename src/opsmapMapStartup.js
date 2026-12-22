import {runStartupTiming,timeStartup,markStartup,startupTimingHeader} from './opsmapStartupTiming.js';
import {promisify} from 'node:util';
import {gzip,gunzip,brotliCompress,constants} from 'node:zlib';
import {transferVersion} from './opsmapTransferVersion.js';

const brotli = promisify(brotliCompress);
const zip = promisify(gzip), unzip = promisify(gunzip);
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const code = value => typeof value === 'string' && /^[A-Z]\d{1,20}$/.test(value);
const maxRows = 30_000;
const maxClearBytes = 18 * 1024 * 1024;
const source = 'STAGE_FRESHON_NATIONAL_REGISTRY';
const basis = 'FIXED_DISPATCH_PRIMARY';

function prefersBrotli(req) {
    // Chrome lists gzip first even for equal priorities. Prefer the smaller representation on a tie.
    const encodings=req.get('Accept-Encoding')||'';
    return Boolean(encodings) && (req.acceptsEncodings('br','gzip','identity')==='br' ||
      (!encodings.includes(';') && encodings.toLowerCase().split(',').some(name=>name.trim()==='br')));
}

function startupIdentity(compressed, byteLength) {
  let decoding;
  return () => decoding ??= unzip(compressed,{maxOutputLength:byteLength}).finally(()=>{decoding=null;});
}

export function createMapStartupReader({readSnapshot, readRegistry, readFixed, snapshotMeta, projectSnapshot, prepareAddresses, readOperating, operatingOnly:requireOperating=false}) {
  const full = {}, operating = {};
  let preparedAddresses, operatingInputs, indexPending, indexSaved;
  function readOperatingInputs() {
    operatingInputs ??= Promise.all([timeStartup('registry',readRegistry),timeStartup('dispatch',readOperating)]).finally(()=>{operatingInputs=null;});
    return operatingInputs;
  }
  function readSearchIndex(preferBr=false) {
    if (!readOperating) return null;
    indexPending ??= (async()=>{
      const [national,report]=await readOperatingInputs();
      if (!digest(national?.ref?.version)||!Number.isFinite(Date.parse(national.ref.checkedAt))||
          !national.rows?.length||national.rows.length!==national.ref.count||national.rows.length>maxRows||
          report?.ok!==true||report.complete!==true||report.verifiedScopes!==270||
          !digest(report.version)||!Array.isArray(report.rows)||!report.rows.length||report.rows.length>maxRows) return null;
      if(national.dispatchVersion&&national.dispatchVersion!==report.version)return null;
      const version=transferVersion([national.ref.version,national.ref.checkedAt,report.version]);
      if(indexSaved?.version===version&&indexSaved.rows.deref()===national.rows)return indexSaved;
      const allowed=new Set(report.rows.map(row=>row[0]));
      if (allowed.size!==report.rows.length||[...allowed].some(value=>!code(value)))return null;
      const rows=[];
      for(const row of national.rows){
        if(row.lifecycle!=='ACTIVE'||!allowed.has(row.customerCode)||!row.customerName)continue;
        const point=row.verifiedLocation;
        const verified=digest(row.addressHash)&&row.addressHash===point?.addressHash&&
          Number.isFinite(point.lat)&&Number.isFinite(point.lng)&&point.lat>=33&&point.lat<=39.5&&point.lng>=124&&point.lng<=132;
        rows.push([row.customerCode,row.customerName,row.basicAddress||'',row.centerGroup||'',
          ...(verified?[point.lat,point.lng]:[])]);
      }
      if(!rows.length)return null;
      const body=Buffer.from(JSON.stringify({ok:true,version,checkedAt:national.ref.checkedAt,rows}));
      if(body.length>maxClearBytes)return null;
      // The compact index must not keep the entire previous registry alive after a refresh.
      const [compressed,br]=await Promise.all([zip(body,{level:4}),
        preferBr&&body.length>=1024?brotli(body,{params:{[constants.BROTLI_PARAM_QUALITY]:4}}).catch(()=>null):null]);
      indexSaved={version,rows:new WeakRef(national.rows),compressed,
        br:br&&br.length<compressed.length?br:null,identity:startupIdentity(compressed,body.length)};
      return indexSaved;
    })().catch(()=>null).finally(()=>{indexPending=null;});
    return indexPending;
  }
  async function build(cache, operatingOnly) {
    const saved = cache.saved;
    // 기존 완성본이 있을 때만 기준호차 버전 확인을 원장 확인과 겹친다.
    const parallel=Boolean(saved&&operatingOnly);
    const readFixedVersion=()=>timeStartup('fixed',()=>readFixed(saved?.fixedTransfer));
    const [snapshot,[national,report],verifiedFixed] = await Promise.all([
      timeStartup('snapshot',readSnapshot),operatingOnly ? readOperatingInputs() : Promise.all([readRegistry(),null]),
      parallel?readFixedVersion():null
    ]);
    if (!digest(snapshot?.sourceGeneration) || !snapshot.rows?.length ||
        !digest(national?.ref?.version) || !Number.isFinite(Date.parse(national.ref.checkedAt)) ||
        !national.rows?.length || national.rows.length !== national.ref.count ||
        snapshot.rows.length > maxRows || national.rows.length > maxRows) return null;

    let operatingCodes;
    if (operatingOnly) {
      if (report?.ok !== true || report.complete !== true || report.verifiedScopes !== 270 ||
          !digest(report.version) || !Array.isArray(report.rows) ||
          !report.rows.length || report.rows.length > maxRows) return null;
      if(national.dispatchVersion&&national.dispatchVersion!==report.version)return null;
      operatingCodes = new Set(report.rows.map(row => row[0]));
      if (operatingCodes.size !== report.rows.length || [...operatingCodes].some(value => !code(value))) return null;
    }

    // A newer registry may use the same fixed object. Only materialize that
    // object's rows when building a new representation.
    const fixed = parallel ? verifiedFixed : await readFixedVersion();
    const fm = fixed?.meta;
    if (!fixed?.ok || !digest(fixed.transferVersion) || !digest(fm?.version) ||
        fm.basis !== basis || !Number.isFinite(Date.parse(fm.checkedAt)) ||
        typeof fm.stale !== 'boolean') return null;
    const registryVersion = national.ref.version;
    const checkedAt = national.ref.checkedAt;
    const mapMeta = snapshotMeta(snapshot);
    const stamp = transferVersion(operatingOnly
      ? [mapMeta, registryVersion, checkedAt, fixed.transferVersion, report.version, report.expectedEndDate, report.decisionClosedThrough || '']
      : [mapMeta, registryVersion, checkedAt, fixed.transferVersion]);
    if (fixed.notModified && saved?.snapshot === snapshot && saved.version === stamp) {
      markStartup('cacheHit',performance.now());
      return saved;
    }
    const fullFixed = fixed.notModified ? await timeStartup('fixedRows',()=>readFixed()) : fixed;
    if (!fullFixed?.ok || fullFixed.transferVersion !== fixed.transferVersion ||
        !Array.isArray(fullFixed.data) || fullFixed.data.length !== fm.total || !fm.total || fm.total > maxRows) return null;

    const joined=performance.now();
    const codes = new Set();
    const registryCodes = new Set();
    const registryRows = [];
    for (const row of national.rows) {
      if (!code(row.customerCode) || registryCodes.has(row.customerCode)) return null;
      registryCodes.add(row.customerCode);
      if (operatingCodes && !operatingCodes.has(row.customerCode)) continue;
      codes.add(row.customerCode);
      const {customerCode, customerName, basicAddress, addressHash, sourceUpdatedAt, lifecycle, centerGroup, verifiedLocation, coordinateRecoverySource} = row;
      registryRows.push({customerCode, customerName, basicAddress, addressHash, sourceUpdatedAt, lifecycle,
        centerGroup, ...(verifiedLocation ? {verifiedLocation,...(coordinateRecoverySource?{coordinateRecoverySource}:{})} : {}), nationalRegistry:true});
    }
    const sourceRows = [];
    for (const row of snapshot.rows) {
      if (!code(row.customerCode)) return null;
      if (!operatingCodes || operatingCodes.has(row.customerCode)) {
        codes.add(row.customerCode);
        sourceRows.push(row);
      }
    }
    if (operatingOnly && !registryRows.length) return null;
    if (codes.size > maxRows) return null;
    const byCode = new Map();
    for (const row of fullFixed.data) {
      const {customerCode,baseVehicle,baseVehicleGroup,baseVehicleState,baseVehicleEmptyVerified,weekdays,baseVehicleStale} = row;
      if (!code(customerCode) || byCode.has(customerCode) || row.baseVehicleVersion !== fm.version ||
          row.baseVehicleCheckedAt !== fm.checkedAt || row.baseVehicleSource !== basis) return null;
      if (codes.has(customerCode)) byCode.set(customerCode,{customerCode,baseVehicle,baseVehicleGroup,baseVehicleState,
        baseVehicleEmptyVerified,weekdays,baseVehicleStale});
    }
    // Absence in a completely verified master is a confirmed absence. It
    // does not remove a registered customer or assign a delivery vehicle.
    const fixedRows = [...codes].map(customerCode=>byCode.get(customerCode) ?? {
      customerCode,baseVehicle:'',baseVehicleGroup:'',baseVehicleState:'NOT_IN_MASTER',baseVehicleStale:fm.stale
    });
    const scope = operatingOnly ? 'OPERATING' : undefined;
    const meta = {registryVersion,checkedAt,source,fixedVersion:fm.version,...(scope ? {scope} : {})};
    markStartup('join',joined);
    const serialized=performance.now();
    const body = Buffer.from(JSON.stringify({ok:true,meta,data:{
      snapshot:{rows:projectSnapshot(operatingOnly ? {...snapshot,rows:sourceRows} : snapshot),meta:mapMeta},
      registry:{contract:'customer-registry-v1',version:registryVersion,sourceVersion:registryVersion,
        mode:'FULL',complete:true,deletionPolicy:'EXPLICIT_ONLY',afterCursor:null,nextCursor:null,total:registryRows.length,rows:registryRows,
        ...(scope ? {scope} : {})},
      fixed:{rows:fixedRows,meta:fm},
      ...(operatingOnly ? {operating:report} : {})
    }}));
    if (body.length > maxClearBytes) return null;
    markStartup('json',serialized);
    const compressed = await timeStartup('gzip',()=>zip(body,{level:4}));
    // 판본 교체 시 한 번만 압축하고, 평문은 남기지 않는다.
    const br = body.length < 1024 ? null : await timeStartup('brotli',()=>brotli(body,{
      params:{[constants.BROTLI_PARAM_QUALITY]:4,[constants.BROTLI_PARAM_LGWIN]:22}
    }).catch(()=>null));
    cache.saved = {br:br && br.length<compressed.length ? br : null,snapshot,version:stamp,fixedTransfer:fixed.transferVersion,meta,compressed,
      identity:startupIdentity(compressed,body.length)};
    if (prepareAddresses && (preparedAddresses?.snapshot !== snapshot || preparedAddresses?.rows !== national.rows)) {
      const preparation = {snapshot,rows:national.rows};
      preparedAddresses = preparation;
      setImmediate(async () => {
        try { await prepareAddresses(snapshot,national); }
        catch { if (preparedAddresses === preparation) preparedAddresses = undefined; }
      });
    }
    return cache.saved;
  }
  function readScope(cache, operatingOnly) {
    if(cache.pending)return timeStartup('sharedWait',()=>cache.pending);
    cache.pending = build(cache, operatingOnly).finally(() => {cache.pending=null;});
    return cache.pending;
  }
  async function read(operatingOnly = false) {
    if(requireOperating&&!readOperating)return null;
    if ((requireOperating||operatingOnly) && readOperating) {
      const scoped = await readScope(operating, true).catch(() => null);
      return scoped ?? (operating.saved ? {...operating.saved,retained:true} : null);
    }
    return readScope(full, false);
  }
  // Only a validated, serialized operating response can open the primary readiness gate.
  read.operatingReady=()=>Boolean(operating.saved?.compressed?.length);
  read.prepareUpdate=(registry,snapshot)=>{
    const prior=operating.saved;
    if(!prior||!registry?.ref?.version||!snapshot||operating.pending)return;
    if(prior.snapshot===snapshot&&prior.meta.registryVersion===registry.ref.version&&prior.meta.checkedAt===registry.ref.checkedAt)return;
    return read(true);
  };
  read.searchIndex=readSearchIndex;
  return read;
}

export function mountOperatingReadiness(app,read) {
  // Never start a read from the public probe. The previous verified projection
  // remains serviceable if a later refresh fails.
  app.get('/opsmap/readyz',(_req,res)=>res.set('Cache-Control','no-store')
    .status(read.operatingReady()?204:503).end());
}

export function scheduledPublicationFailed(successAt,failureAt) {
  const failure=Date.parse(failureAt);
  const success=Date.parse(successAt);
  return Number.isFinite(failure)&&(!Number.isFinite(success)||failure>success);
}

export function mountMapStartup(app,{requireStaff,read,recovery,restoreMs,searchIndex=false,scheduledFailed,datedArchive,afterOperatingStart}) {
  if(searchIndex)app.get('/api/map-phase2b/private/store-name-index',requireStaff,async(req,res)=>{
    res.set('Cache-Control','private, no-store').vary('Cookie').vary('Accept-Encoding');
    if(Object.keys(req.query).length)return res.status(400).end();
    const started=performance.now();
    const preferBr=prefersBrotli(req);
    const result=await read.searchIndex(preferBr);
    const gzipAccepted=req.acceptsEncodings('gzip','identity')==='gzip';
    const payload=result&&(preferBr&&result.br?result.br:gzipAccepted?result.compressed:await result.identity().catch(()=>null));
    const ms=(performance.now()-started).toFixed(2);
    return requireStaff(req,res,()=>{
      res.set('Server-Timing','opsmap-name-index;dur='+ms);
      if(!payload)return res.status(503).json({error:'OPSMAP_STORE_INDEX_NOT_READY'});
      res.type('application/json');
      if(preferBr&&result.br)res.set('Content-Encoding','br');
      else if(gzipAccepted)res.set('Content-Encoding','gzip');
      return res.send(payload);
    });
  });
  app.get('/api/map-phase2b/private/map-startup',(req,res,next)=>{
    const start=performance.now();
    return requireStaff(req,res,()=>{res.locals.mapAuthMs=performance.now()-start;return next();});
  },async(req,res)=>{
    res.set('Cache-Control','private, no-store').vary('Cookie').vary('Accept-Encoding').vary('X-Opsmap-Operating-Startup');
    const started=performance.now();
    const acceptsGzip=req.acceptsEncodings('gzip','identity')==='gzip';
    const acceptsBr=prefersBrotli(req);
    const known=req.get('X-Opsmap-Known-Startup');
    let result, identity;
    const phases={auth:res.locals.mapAuthMs};
    try {
      if (!Object.keys(req.query).length) {
        const operating=req.get('X-Opsmap-Operating-Startup')==='1';
        result=await runStartupTiming(phases,()=>read(operating));
      }
      if (result && !(acceptsBr && result.br) && !acceptsGzip && known!==result.version) identity=await result.identity();
    } catch { result=null; }
    const prepareMs=performance.now()-started;
    const recheck=performance.now();
    return requireStaff(req,res,()=>{
      phases.recheck=performance.now()-recheck;
      res.set('Server-Timing',`opsmap-startup-prepare;dur=${prepareMs.toFixed(2)}`);
      res.set('X-Opsmap-Startup-Phases',startupTimingHeader(phases));
      const restored=restoreMs?.();
      if (Number.isFinite(restored)) res.set('X-Opsmap-Restore-Ms',String(restored));
      if (!result) {
        const restoring = !recovery || recovery()==='RESTORING';
        if (restoring) res.set('Retry-After','2');
        return res.status(503).json({error:restoring?'OPSMAP_STARTUP_NOT_READY':'OPSMAP_STARTUP_UNAVAILABLE'});
      }
      res.set('X-Opsmap-Startup-Version',result.version);
      const stored=datedArchive?.();
      if(stored&&Object.keys(stored).length)res.set('X-Opsmap-Dated-Archive',JSON.stringify(stored));
      if(result.retained)res.set('X-Opsmap-Startup-Retained','1');
      if(scheduledFailed?.())res.set('X-Opsmap-Scheduled-Failed','1');
      if(afterOperatingStart&&req.method==='GET'&&req.get('X-Opsmap-Operating-Startup')==='1'&&
          !result.retained&&!res.hasHeader('X-Opsmap-Scheduled-Failed')){
        res.once('finish',()=>{if(res.statusCode===200)afterOperatingStart();});
      }
      if (known===result.version)
        return res.json({ok:true,notModified:true,meta:result.meta});
      res.type('application/json');
      if (acceptsBr && result.br) return res.set('Content-Encoding','br').send(result.br);
      if (acceptsGzip)
        return res.set('Content-Encoding','gzip').send(result.compressed);
      return res.send(identity);
    });
  });
}
