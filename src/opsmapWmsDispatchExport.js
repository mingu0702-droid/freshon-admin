import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { coordinateAddressHash } from './opsmap-abc/opsmapAutoCoordinates.js';
import {isSharedFixedCoordinate} from './opsmapSharedCoordinateRegistry.js';
import { createPrivateGithubJsonStore } from './fixedVehicleStore.js';
import { officialAddressKey, officialAddressSha256 } from './opsmapOfficialAddressLookup.js';
import { opsmapArchiveSite } from './stageScope.js';
import {decodeFreshonWmsDispatch,FRESHON_JSON_WMS_SOURCE,freshonWmsVehicle,verifiedFreshonWmsWorkbookLines} from './stageFreshonWmsDispatch.js';
import {decodeWmsOfficialRound,encodeWmsOfficialRound,WMS_OFFICIAL_ROUND_SOURCE} from './stageWmsOfficialRound.js';
import {FRESHON_JSON_WMS_FORMAT,WMS_OFFICIAL_ROUND_FORMAT,createStageWmsReleaseStore,isStageWmsDay,stageWmsArchiveKey,WMS_ARCHIVE_REPO,WMS_ARCHIVE_DIR} from './stageWmsExportIndex.js';

const source = 'WMS_CONFIRMED_DISPATCH_EXPORT';
const require = createRequire(import.meta.url);
const required = ['입고요청일','확정호차','고객','매출금액','배송건수','고객주소'];
const dayKey = /^\d{4}-\d{2}-\d{2}$/;
const codeKey = /^[A-Z]\d{1,20}$/;
const addressDigest = /^[a-f0-9]{64}$/;
export async function measureWms(timing,name,work) {
  if(!timing)return work();
  const start=performance.now();
  try{return await work();}
  finally{timing[name]=(timing[name]||0)+performance.now()-start;}
}
const maxWorkbookBytes = 4 * 1024 * 1024;
const maxArchiveBytes = Math.ceil(maxWorkbookBytes / 3) * 4 + 256;
const scopeError = code => Object.assign(Error(code),{code});
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const archiveBinding = (date, {warehouse,sha256,observedAt,format}) =>
  Buffer.from(['opsmap-stage-wms-dispatch-v1', date, warehouse, sha256, observedAt,...(format?[format]:[])].join('\n'));
const text = value => String(value ?? '').trim();
const won = value => /^-?(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(text(value)) && Number.isSafeInteger(Number(text(value).replace(/,/g,'')))
  ? Number(text(value).replace(/,/g,'')) : null;
const deliveryProvince = new Map([
  ['서울','서울시','서울특별시'],['부산','부산광역시'],['대구','대구광역시'],['인천','인천시','인천광역시'],
  ['광주','광주광역시'],['대전','대전광역시'],['울산','울산광역시'],['세종','세종특별자치시'],
  ['경기','경기도'],['강원','강원도','강원특별자치도'],['충북','충청북도'],['충남','충청남도'],
  ['전북','전라북도','전북특별자치도'],['전남','전라남도'],['경북','경상북도'],['경남','경상남도'],
  ['제주','제주도','제주특별자치도'],['전남광주통합특별시'],
].flatMap(names=>names.map(name=>[name,names[0]])));

function matchedDeliveryArea(address) {
  if (!officialAddressKey(address)) return null;
  const [provinceToken,municipality,district]=address.normalize('NFKC').trim().replace(/^\d{5}\s+/,'').split(/\s+/);
  const province=deliveryProvince.get(provinceToken);
  if (!province) return null;
  if (/^[가-힣]{1,8}시$/.test(municipality) && /^[가-힣]{1,8}구$/.test(district))
    return [province,municipality,district].join(' ');
  if (/^[가-힣]{1,8}[시군구]$/.test(municipality)) return province+' '+municipality;
  return province==='세종' ? '세종특별자치시' : null;
}

function add(a,b) {
  const result = a+b;
  if (!Number.isSafeInteger(result)) throw scopeError('WMS_EXPORT_AMOUNT_OVERFLOW');
  return result;
}

export function parseOpsmapWmsDispatchExport(bytes,{date,observedAt}={}) {
  if (!dayKey.test(date||'') || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0,10)!==date ||
      !Number.isFinite(Date.parse(observedAt)) || !bytes?.length || bytes.length>maxWorkbookBytes) throw scopeError('WMS_EXPORT_SCOPE');
  const XLSX = require('xlsx');
  const workbook = XLSX.read(bytes,{type:'buffer',sheetRows:12001,cellFormula:false,cellText:false});
  if (workbook.SheetNames.length!==1) throw scopeError('WMS_EXPORT_SHEET_COUNT');
  const rows = XLSX.utils.sheet_to_json(workbook.Sheets[workbook.SheetNames[0]],{header:1,defval:'',blankrows:false});
  const headers = rows.shift()?.map(text) ?? [];
  if (rows.length>=12000 || required.some(key=>headers.filter(value=>value===key).length!==1)) throw scopeError('WMS_EXPORT_HEADERS');
  const [day,route,customer,amount,deliveryCount,address] = required.map(key=>headers.indexOf(key));
  const name=headers.indexOf('고객명'), allocation=headers.indexOf('기준호차');
  const vehicles = new Map();
  let open = null, grand = null;
  for (const values of rows) {
    const stamp=text(values[day]), label=text(values[route]), code=text(values[customer]).toUpperCase();
    const sales=won(values[amount]), count=won(values[deliveryCount]);
    if (grand) throw scopeError('WMS_EXPORT_TRAILING_ROWS');
    if (stamp==='합계' || stamp==='' && (label==='소계' || label==='' && open?.vehicle==='미배정' && !code)) {
      if (sales===null || count===null || count<0 || code) throw scopeError('WMS_EXPORT_SUBTOTAL');
      if (stamp==='합계') {
        if (open || label || !vehicles.size) throw scopeError('WMS_EXPORT_TOTAL');
        grand={sales,count};
      } else {
        if (!open || count!==open.deliveryCount) throw scopeError('WMS_EXPORT_SUBTOTAL');
        vehicles.set(open.vehicle,{...open,amount:sales});
        open=null;
      }
      continue;
    }
    if (stamp.replace(/[.\-]/g,'')!==date.replace(/-/g,'')) throw scopeError('WMS_EXPORT_DATE_MISMATCH');
    const vehicle=label||'미배정';
    if ((label && !/^[0-9가-힣 -]{1,24}$/.test(label)) || !codeKey.test(code) || sales===null || count===null || count<1) {
      throw scopeError('WMS_EXPORT_INVALID_DETAIL');
    }
    if (!open) {
      if (vehicles.has(vehicle)) throw scopeError('WMS_EXPORT_DUPLICATE_ROUTE');
      open={vehicle,deliveryCount:0,details:new Map(),detailTotal:0};
    }
    if (vehicle!==open.vehicle) throw scopeError('WMS_EXPORT_DUPLICATE_DETAIL');
    const addressHash=coordinateAddressHash(values[address]);
    const originalName=text(values[name]);
    const customerName=originalName.length<=200&&!/[\x00-\x1f]/.test(originalName)?originalName:'';
    const originalAllocation=text(values[allocation]);
    const splitKey=/^[0-9가-힣 -]{1,24}$/.test(originalAllocation)?originalAllocation:'';
    const previous=open.details.get(code);
    if (previous) {
      if (vehicle==='미배정'||!addressHash||addressHash!==previous.addressHash||!customerName||
          customerName!==previous.customerName||!splitKey||previous.splits.has('')||previous.splits.has(splitKey)) {
        throw scopeError('WMS_EXPORT_DUPLICATE_DETAIL');
      }
      previous.splits.add(splitKey);
      previous.amount=add(previous.amount,sales);
    } else open.details.set(code,{customerCode:code,amount:sales,addressHash,customerName,splits:new Set([splitKey])});
    open.deliveryCount=add(open.deliveryCount,count);
    open.detailTotal=add(open.detailTotal,sales);
  }
  if (!grand || open || [...vehicles.values()].reduce((sum,row)=>add(sum,row.amount),0)!==grand.sales ||
      [...vehicles.values()].reduce((sum,row)=>add(sum,row.deliveryCount),0)!==grand.count) throw scopeError('WMS_EXPORT_TOTAL_MISMATCH');
  return {date,center:'osan',source,observedAt:new Date(observedAt).toISOString(),
    total:grand.sales,deliveryCount:grand.count,vehicles:[...vehicles.values()].map(row=>({
      vehicle:row.vehicle,amount:row.amount,deliveryCount:row.deliveryCount,details:[...row.details.values()].map(
        ({customerCode,amount,addressHash,customerName})=>({customerCode,amount,addressHash,...(customerName?{customerName}:{})})),
      detailTotal:row.detailTotal,difference:add(row.amount,-row.detailTotal),
    }))};
}

const datedBuildingProof = Symbol('verified dated WMS building proof');

function projectedBuilding(row, entry, current, officialBuildings) {
  // The verified day owns the dispatch center. A registry administrative
  // center cannot change the day assignment, or by itself prove a point.
  if(entry&&(entry.addressChanged||entry.coordinateStatus==='CONFLICT'||
      entry.resolutionStatus==='ADDRESS_CHANGED_REVIEW_REQUIRED'||
      [entry.code,entry.customerCode].some(code=>code!=null&&code!==row.customerCode)))return null;
  if(current?.lifecycle!=='ACTIVE'||!['osan','yeongnam','honam'].includes(current.centerGroup)||current.customerCode!==row.customerCode||
      !addressDigest.test(row.addressHash||'')||current.addressHash!==coordinateAddressHash(current.basicAddress))return null;
  const exact=current.addressHash===row.addressHash;
  const buildingHash=officialAddressSha256(current.basicAddress);
  if(!exact&&(current.centerGroup!=='osan'||!buildingHash||row.freshonOfficialAddressSha256!==buildingHash))return null;
  if(entry&&entry.addressHash!==current.addressHash&&(!buildingHash||officialAddressSha256(entry.address)!==buildingHash))return null;
  const approvedSharedBuilding=isSharedFixedCoordinate(current)&&current.verifiedLocation?.kind==='BUILDING';
  const registered=(exact||approvedSharedBuilding)&&current.verifiedLocation?.addressHash===current.addressHash
    ? current.verifiedLocation : null;
  const stored=exact&&entry?.hasPoint===true&&entry.addressHash===current.addressHash&&entry.coordinateStatus!=='MISSING'&&
    (!entry.proof||entry.proof.addressHash===entry.addressHash&&entry.proof.lat===entry.lat&&entry.proof.lng===entry.lng&&
      (entry.proof.customerCode==null||entry.proof.customerCode===row.customerCode))?entry:null;
  if(registered&&stored&&(registered.lat!==stored.lat||registered.lng!==stored.lng))return null;
  const verified=registered??stored;
  const official=!verified&&buildingHash?officialBuildings?.resolve(current.basicAddress):null;
  const point=verified??(official?.addressSha256===buildingHash?official:null);
  if(!Number.isFinite(point?.lat)||point.lat<33||point.lat>39.5||
      !Number.isFinite(point.lng)||point.lng<124||point.lng>132)return null;
  return {lat:point.lat,lng:point.lng,address:current.basicAddress,
    coordinateSource:!verified||registered===verified&&approvedSharedBuilding
      ? 'OFFICIAL_ADDRESS_BUILDING' : 'VERIFIED_REGISTRY_POINT'};
}

function projectedDatedBuilding(row, entry, current, officialBuildings, isManualProtected) {
  const trusted = row[datedBuildingProof];
  if (!trusted || trusted !== row.freshonOfficialAddressSha256 || !addressDigest.test(trusted) ||
      row.customerCode==='S191541' || isManualProtected?.(row.customerCode) ||
      entry&&(entry.addressChanged || entry.coordinateStatus==='CONFLICT' ||
        entry.resolutionStatus==='ADDRESS_CHANGED_REVIEW_REQUIRED' ||
        entry.coordinateSource==='MANUAL_PIN'||entry.proof?.coordinateSource==='MANUAL_PIN'||
        [entry.code,entry.customerCode].some(code=>code!=null&&code!==row.customerCode))) return null;
  const existingBinding = (stored, point) => point && (
    (point.addressHash??stored?.addressHash)===row.addressHash||
    officialAddressSha256(stored?.basicAddress||stored?.address)===trusted);
  if ((entry?.hasPoint && existingBinding(entry,entry)) ||
      existingBinding(current,current?.verifiedLocation)) return null;
  const point = officialBuildings?.resolveSha256?.(trusted);
  if (point?.addressSha256!==trusted || !Number.isFinite(point.lat) || !Number.isFinite(point.lng) ||
      point.lat<33||point.lat>39.5||point.lng<124||point.lng>132) return null;
  return {lat:point.lat,lng:point.lng,coordinateSource:'OFFICIAL_ADDRESS_BUILDING'};
}

function observationDay(value){return Math.floor((Date.parse(value)+9*3600_000)/86400_000);}

// 배정 전체가 검산된 공식 관측본만 더 늦게 관측한 일반 자료보다 우선한다.
// 원천의 별도 마감 여부나 상차 후 운행 결과를 추정하지 않는다.
export function isReconciledAssignment(data){
  if(data?.source!==WMS_OFFICIAL_ROUND_SOURCE||!data.roundId||data.sourceComplete!==true||
     !data.deliveryCount||!data.vehicles?.length)return false;
  let count=0,total=0;
  for(const group of data.vehicles){
    if(group.vehicle==='미배정'||!group.deliveryCount||!group.waypointCount||
        group.amount!==group.detailTotal||group.details.length===0)return false;
    count+=group.deliveryCount;
    total+=group.amount;
  }
  return count===data.deliveryCount&&total===data.total;
}
function overnightAddressScope(primary,evidence){
  const day=observationDay(primary.date);
  return observationDay(primary.observedAt)===day-1&&observationDay(evidence.observedAt)===day&&
    isReconciledAssignment(primary);
}

export function projectOpsmapWmsDispatch(exported, registry, postcodes=new Map(),
  {currentRegistry,officialBuildings,isManualProtected,archivedCoordinates}={}) {
  const rows = [];
  const officialRound = exported.source===WMS_OFFICIAL_ROUND_SOURCE;
  const recoveryRows=new Map();
  if(officialRound&&exported.sourceComplete===true&&registry&&addressDigest.test(currentRegistry?.ref?.version||'')&&
      Array.isArray(currentRegistry.rows)&&currentRegistry.rows.length<=30000){
    const needed=new Set(exported.vehicles.flatMap(({vehicle,details})=>vehicle==='미배정'?[]:details.filter(row=>{
      const entry=registry.get(row.customerCode);
      return entry?.hasPoint!==true||entry.center!=='osan'||entry.addressHash!==row.addressHash;
    }).map(row=>row.customerCode)));
    for(const row of currentRegistry.rows)if(needed.has(row.customerCode))
      recoveryRows.set(row.customerCode,recoveryRows.has(row.customerCode)?null:row);
  }
  const round = officialRound && typeof exported.roundId === 'string' ? {roundId:exported.roundId} : {};
  const vehicles = exported.vehicles.map(({vehicle,amount,deliveryCount,waypointCount,details,detailTotal,difference})=>{
    let unmatched=0;
    let locatedCustomerCount=0;
    const detailRows=[];
    for (const row of details) {
      const entry=registry?.get(row.customerCode);
      const known=entry&&[entry.code,entry.customerCode].every(code=>code==null||code===row.customerCode)?entry:null;
      const addressCurrent=known&&!known.addressChanged&&known.coordinateStatus!=='CONFLICT'&&
        known.resolutionStatus!=='ADDRESS_CHANGED_REVIEW_REQUIRED';
      const matched=Boolean(addressCurrent&&known.center==='osan'&&row.addressHash&&row.addressHash===known.addressHash);
      const recovered=row.registryOnly||row.multipleDestinations||vehicle==='미배정'||!recoveryRows.has(row.customerCode)||row.customerCode==='S191541'||
        isManualProtected?.(row.customerCode)?null:
        projectedBuilding(row,entry,recoveryRows.get(row.customerCode),officialBuildings);
      if (!matched&&!recovered) unmatched++;
      if (vehicle!=='미배정') {
        const proof=known?.proof;
        const pointBound=!proof||(proof.addressHash===known.addressHash&&proof.lat===known.lat&&proof.lng===known.lng&&
          (proof.customerCode==null||proof.customerCode===row.customerCode));
        const located=matched&&pointBound&&known.hasPoint===true&&known.coordinateStatus!=='MISSING'&&
          Number.isFinite(known.lat)&&Number.isFinite(known.lng)&&
          known.lat>=33&&known.lat<=39.5&&known.lng>=124&&known.lng<=132;
        const dated = !row.registryOnly&&!row.multipleDestinations&&!located&&!recovered&&officialRound&&exported.sourceComplete===true&&registry instanceof Map
          ? projectedDatedBuilding(row,entry,recoveryRows.get(row.customerCode),officialBuildings,isManualProtected) : null;
        const historical = !row.registryOnly&&!located&&!recovered&&!dated&&officialRound&&exported.sourceComplete===true&&
          registry instanceof Map&&row[datedBuildingProof]&&row.customerCode!=='S191541'&&
          !isManualProtected?.(row.customerCode)&&entry?.coordinateSource!=='MANUAL_PIN'&&
          entry?.proof?.coordinateSource!=='MANUAL_PIN'&&(!entry||known)
          ? archivedCoordinates?.get(row.customerCode,row.addressHash,exported.date) : null;
        if (located||recovered||dated||historical) locatedCustomerCount++;
        const coordinateReason=!row.addressHash?'DELIVERY_ADDRESS_UNVERIFIED':!known?'REGISTRY_CUSTOMER_NOT_FOUND':
          known.center!=='osan'?'REGISTRY_CENTER_MISMATCH':!matched?'REGISTRY_ADDRESS_MISMATCH':'REGISTRY_COORDINATE_UNVERIFIED';
        rows.push({customerCode:row.customerCode,vehicle,customerName:row.customerName||(matched?known.name:row.customerCode),
          ...(located&&typeof known.address==='string'&&known.address.trim()?{address:known.address}:{}),
          ...(!located&&!recovered&&!dated&&!historical&&{coordinateReason}),...(row.amountReview&&{amountReview:row.amountReview}),
          deliveryArea:matched||recovered?matchedDeliveryArea(recovered?.address??known.address):null,
          postalCode:matched||recovered?postcodes.get(row.customerCode)??null:null,
          lat:located?known.lat:null,lng:located?known.lng:null,coordinateVerified:Boolean(located||recovered||dated||historical),
          registryMatched:Boolean(matched||recovered),...recovered,...dated,...historical});
        detailRows.push({customerCode:row.customerCode,amount:row.amount});
      }
    }
    // Legacy exports carry delivery counts only. The paired WMS round also verifies STOP_LOC_CNT.
    return {vehicle,amount,deliveryCount:Number.isSafeInteger(deliveryCount)&&deliveryCount>=0?deliveryCount:null,
      waypointCount:officialRound&&Number.isSafeInteger(waypointCount)&&waypointCount>=0?waypointCount:null,
      uniqueCustomerCount:details.length,locatedCustomerCount,
      routeCode:null,detailState:vehicle==='미배정'?'UNAVAILABLE':'VERIFIED',
      detailTotal,difference,unmatched,detailRows};
  });
  return {date:exported.date,center:exported.center,source:exported.source,
    route:{state:'VERIFIED',observedAt:exported.observedAt,source:exported.source,...round,rows,
      // XLSX verifies the sums of the supplied file. The counted FreshOn response verifies source coverage.
      sourceComplete:(officialRound||exported.source===FRESHON_JSON_WMS_SOURCE)&&exported.sourceComplete===true,
      unassigned:exported.vehicles.find(row=>row.vehicle==='미배정')?.deliveryCount??0},
    amounts:{date:exported.date,state:'VERIFIED',observedAt:exported.observedAt,source:exported.source,...round,
      ...(Number.isSafeInteger(exported.total)&&Number.isSafeInteger(exported.deliveryCount)&&exported.deliveryCount>=0
        ?{sourceTotals:{amount:exported.total,deliveryCount:exported.deliveryCount}}:{}),vehicles}};
}

// The official round owns the amount. The signed FreshOn release can supply an
// address for an unambiguous stop on the same confirmed route independently.
export function withVerifiedWmsAddresses(primary, evidence) {
  if(primary?.source!==WMS_OFFICIAL_ROUND_SOURCE||primary.sourceComplete!==true||
      evidence?.source!==FRESHON_JSON_WMS_SOURCE||evidence.sourceComplete!==true||
      primary.date!==evidence.date||!isStageWmsDay(primary.date)||primary.center!=='osan'||evidence.center!==primary.center) return primary;
  const overnight=observationDay(primary.observedAt)!==observationDay(evidence.observedAt);
  if(overnight&&!overnightAddressScope(primary,evidence))return primary;
  const officialCounts=new Map(), freshonStops=new Map(), freshonRoutes=new Set();
  for(const {details} of primary.vehicles)for(const {customerCode} of details)
    officialCounts.set(customerCode,(officialCounts.get(customerCode)||0)+1);
  for(const {vehicle,details} of evidence.vehicles){
    if(freshonRoutes.has(vehicle))return primary;
    freshonRoutes.add(vehicle);
    for(const stop of details){
      const code=stop.customerCode;
      freshonStops.set(code,freshonStops.has(code)?null:{vehicle,stop});
    }
  }
  let changed=false;
  const vehicles=primary.vehicles.map(vehicle=>{
    if(vehicle.vehicle==='미배정'||!freshonRoutes.has(vehicle.vehicle))return vehicle;
    let routeChanged=false;
    const details=vehicle.details.map(row=>{
      const match=freshonStops.get(row.customerCode);
      if(row.multipleDestinations||officialCounts.get(row.customerCode)!==1||match?.vehicle!==vehicle.vehicle||
          !addressDigest.test(match.stop.addressHash||'')||row.addressHash&&row.addressHash!==match.stop.addressHash)return row;
      const stop=match.stop;
      // 날짜 경계를 넘는 주소 근거는 유일한 동일 고객·호차·동일 금액에 한정한다.
      // 기존 검증 원장의 주소 해시가 일치할 때만 지도 점으로 연결한다.
      if(overnight){
        if(row.addressHash||row.amount!==stop.amount||row.amount==null)return row;
        routeChanged=changed=true;
        return {...row,addressHash:stop.addressHash,registryOnly:true};
      }
      const amountReview=Number.isSafeInteger(stop.amount)&&stop.amount!==row.amount
        ?{state:'SOURCE_AMOUNT_MISMATCH',officialAmount:row.amount,freshonAmount:stop.amount}:null;
      const freshonOfficialAddressSha256=addressDigest.test(stop.officialAddressSha256||'')?stop.officialAddressSha256:null;
      if(row.addressHash&&!amountReview&&!freshonOfficialAddressSha256)return row;
      routeChanged=changed=true;
      return {...row,addressHash:row.addressHash||stop.addressHash,...(amountReview&&{amountReview}),
        ...(freshonOfficialAddressSha256&&{freshonOfficialAddressSha256,[datedBuildingProof]:freshonOfficialAddressSha256})};
    });
    return routeChanged?{...vehicle,details}:vehicle;
  });
  return changed?{...primary,vehicles}:primary;
}

export function sealOpsmapWmsDispatchExport(bytes, {date,observedAt,key}) {
  const verified = parseOpsmapWmsDispatchExport(bytes,{date,observedAt});
  const manifest = {warehouse:'011',sha256:digest(bytes),observedAt:verified.observedAt};
  return {manifest,archive:sealArchive(bytes,date,manifest,key)};
}

function sealArchive(bytes,date,manifest,key) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm',key,nonce);
  cipher.setAAD(archiveBinding(date,manifest));
  const ciphertext = Buffer.concat([cipher.update(bytes),cipher.final()]);
  return {schema:1,nonce:nonce.toString('hex'),tag:cipher.getAuthTag().toString('hex'),
    ciphertext:ciphertext.toString('base64'),...(manifest.format?{observedAt:manifest.observedAt}:{})};
}

function unpackArchive(value,date,expected,key) {
  if (value===null) throw scopeError('WMS_EXPORT_ARCHIVE_NOT_FOUND');
  if (value?.schema!==1 || !/^[0-9a-f]{24}$/.test(value.nonce) || !/^[0-9a-f]{32}$/.test(value.tag) ||
      typeof value.ciphertext!=='string' || !/^[A-Za-z0-9+/]+=*$/.test(value.ciphertext)) {
    throw scopeError('WMS_EXPORT_ARCHIVE_FORMAT');
  }
  try {
    const decipher = createDecipheriv('aes-256-gcm',key,Buffer.from(value.nonce,'hex'));
    const captured=expected.format?value.observedAt:expected.observedAt;
    if(typeof captured!=='string'||!Number.isFinite(Date.parse(captured))||
      Date.parse(captured)>Date.parse(expected.observedAt))throw Error('Invalid archive time');
    decipher.setAAD(archiveBinding(date,{...expected,observedAt:captured}));
    decipher.setAuthTag(Buffer.from(value.tag,'hex'));
    const bytes = Buffer.concat([decipher.update(Buffer.from(value.ciphertext,'base64')),decipher.final()]);
    if (!bytes.length || bytes.length>maxWorkbookBytes) throw Error('Invalid workbook size');
    return bytes;
  } catch { throw scopeError('WMS_EXPORT_ARCHIVE_INTEGRITY'); }
}

function createArchiveReader(env, fetchImpl) {
  const ref = env.OPSMAP_STAGE_WMS_DISPATCH_EXPORT_ARCHIVE_REF;
  const key = stageWmsArchiveKey(env);
  const token = env.OPSMAP_SHADOW_GITHUB_READ_TOKEN || env.OPSMAP_SNAPSHOT_STORE_TOKEN;
  const configuration={refValid:/^[a-f0-9]{40}$/.test(ref),keyValid:Boolean(key),
    tokenPresent:Boolean(token)};
  const configFailure=!configuration.refValid?'WMS_EXPORT_ARCHIVE_REF_INVALID':
    !configuration.keyValid?'WMS_EXPORT_ARCHIVE_KEY_INVALID':!configuration.tokenPresent?'WMS_EXPORT_ARCHIVE_TOKEN_MISSING':null;
  const store = !configFailure && createPrivateGithubJsonStore({
    env:{GITHUB_CACHE_REPO:WMS_ARCHIVE_REPO,GITHUB_CACHE_BRANCH:ref,GITHUB_CACHE_DIR:WMS_ARCHIVE_DIR,GITHUB_TOKEN:token},
    fetchImpl:(url,options)=>fetchImpl(url,{...options,method:'GET',redirect:'error'}),
  });
  const read = async (date, expected, timing) => {
    if (configFailure) throw scopeError(configFailure);
    let value;
    try { value = await measureWms(timing,'wmsArchiveDownload',()=>store.readRaw(date+'.json',maxArchiveBytes)); }
    catch (error) {
      const code = {FIXED_STORE_PERMISSION:'WMS_EXPORT_ARCHIVE_PERMISSION',
        FIXED_STORE_NOT_PRIVATE:'WMS_EXPORT_ARCHIVE_PERMISSION',FIXED_STORE_INVALID:'WMS_EXPORT_ARCHIVE_FORMAT'}[error?.code];
      throw scopeError(code || 'WMS_EXPORT_ARCHIVE_READ');
    }
    return measureWms(timing,'wmsArchiveDecode',()=>unpackArchive(value,date,expected,key));
  };
  return {read,configuration};
}

function readWmsIndex(store) {
  let pending,cached;
  const ready=()=>{
    if(cached?.until>Date.now())return Promise.resolve(cached.entries);
    pending??=store.readIndex().then(({entries})=>{
      cached={until:Date.now()+30_000,entries};
      return entries;
    }).catch(error=>{
      if(error.code==='WMS_EXPORT_RELEASE_INDEX_INVALID')throw error;
      throw scopeError('WMS_EXPORT_RELEASE_INDEX_UNAVAILABLE');
    }).finally(()=>{pending=null;});
    return pending;
  };
  return {store,ready,expire(){cached=undefined;},hasDate:date=>cached?.entries.some(entry=>entry.date===date)};
}

export function createStageWmsDispatchExportReader({env=process.env,readSecret=readFile,fetchImpl=fetch,includeOfficial=true}={}) {
  const serviceVerified=Boolean(opsmapArchiveSite(env));
  const approved=env.OPSMAP_STAGE_WMS_DISPATCH_EXPORT_APPROVED==='1';
  let manifest;
  if (serviceVerified && approved) {
    try {
      const parsed=JSON.parse(env.OPSMAP_STAGE_WMS_DISPATCH_EXPORTS_JSON);
      if (parsed && typeof parsed==='object' && !Array.isArray(parsed)) manifest=parsed;
    } catch { /* An unrecognized manifest has no approved files. */ }
  }
  const archive = manifest && env.OPSMAP_STAGE_WMS_DISPATCH_EXPORT_ARCHIVE_REF!==undefined
    ? createArchiveReader(env,fetchImpl) : null;
  const configurationFailure=date=>{
    if (!serviceVerified || !approved) return 'WMS_EXPORT_APPROVAL_MISSING';
    if (!manifest) return 'WMS_EXPORT_MANIFEST_INVALID';
    if (!dayKey.test(date||'') || !Object.hasOwn(manifest,date)) return 'WMS_EXPORT_DATE_NOT_APPROVED';
    const expected=manifest[date];
    if (expected?.warehouse!=='011') return 'WMS_EXPORT_WAREHOUSE_INVALID';
    if (!/^[a-f0-9]{64}$/.test(expected.sha256||'') || !Number.isFinite(Date.parse(expected.observedAt))) {
      return 'WMS_EXPORT_MANIFEST_ENTRY_INVALID';
    }
    return null;
  };
  const indexConfigured=archive?.configuration.refValid&&archive.configuration.keyValid&&archive.configuration.tokenPresent;
  // 두 색인은 이 읽기 인스턴스의 동일 저장소와 권한을 쓴다. 진행 중인 비공개 여부
  // 확인만 합치고 각 색인의 서명, 본문과 시간 제한은 별도로 검증한다.
  let verifyingRepo;
  const indexFetch=async(input,options)=>{
    if(String(input)!=='https://api.github.com/repos/'+WMS_ARCHIVE_REPO||(options.method??'GET')!=='GET')
      return fetchImpl(input,options);
    verifyingRepo??=Promise.resolve().then(async()=>{
      const response=await fetchImpl(input,options);
      if(!response.ok){await response.body?.cancel().catch(()=>{});return false;}
      return (await response.json()).private===true;
    }).finally(()=>{verifyingRepo=null;});
    const verified=await verifyingRepo;
    options.signal?.throwIfAborted();
    return Response.json({private:verified});
  };
  const indexes=indexConfigured
    ? [false,...(includeOfficial?[true]:[])].map(official=>createStageWmsReleaseStore({env,fetchImpl:indexFetch,official})).filter(Boolean).map(readWmsIndex)
    : [];
  const releaseKey=indexes.length?stageWmsArchiveKey(env):null;
  const releases=onReady=>Promise.allSettled(indexes.map(async index=>{
    const entries=await index.ready();
    onReady?.(entries);
    return {index,entries};
  }));
  async function seek(date,onReady){
    const results=await releases(onReady);
    const candidates=results.flatMap(result=>{
      if(result.status!=='fulfilled')return [];
      const {index,entries}=result.value;
      const entry=entries.find(value=>value.date===date);
      return entry?[{store:index.store,entry}]:[];
    });
    // Never join an official count to a different signed revision. A newer
    // verified legacy amount wins over a stale official round for this day.
    candidates.sort((a,b)=>Date.parse(b.entry.observedAt)-Date.parse(a.entry.observedAt)||
      Number(b.entry.format===WMS_OFFICIAL_ROUND_FORMAT)-Number(a.entry.format===WMS_OFFICIAL_ROUND_FORMAT));
    if(!candidates.length){
      const failure=results.find(result=>result.status==='rejected');
      if(failure)throw failure.reason;
    }
    return candidates;
  }
  function verifyWorkbook(date,bytes) {
    const failure=configurationFailure(date);
    if (failure) throw scopeError(failure);
    return verifyManifestWorkbook(date,bytes,manifest[date]);
  }
  const jobs = new Map();
  // A three-day projection may still hold a verified pair after the four-file
  // queue evicts it. Accept only objects verified by this reader for this exact release.
  const verifiedKeys=new WeakMap();
  const releaseKeyFor=(date,entry)=>entry?[date,entry.sha256,entry.observedAt,entry.format].join('|'):date;
  function readEntry(date,entry,store,timing,prior){
    const expected=entry||manifest[date];
    const cacheKey=releaseKeyFor(date,entry);
    const cached=jobs.get(cacheKey);
    if (cached) return measureWms(timing,'wmsArchiveReuse',()=>cached);
    if (entry&&prior&&verifiedKeys.get(prior)===cacheKey)
      return measureWms(timing,'wmsArchiveReuse',()=>prior);
    if (jobs.size>=4) jobs.delete(jobs.keys().next().value);
    const task=Promise.resolve().then(async()=>{
      let bytes;
      if(entry){
        let value;
        try {value=await measureWms(timing,'wmsArchiveDownload',()=>store.readArchive(entry,maxArchiveBytes));}
        catch {throw scopeError('WMS_EXPORT_ARCHIVE_READ');}
        bytes=await measureWms(timing,'wmsArchiveDecode',()=>unpackArchive(value,date,entry,releaseKey));
      }else if (archive) bytes=await archive.read(date,expected,timing);
      else {
        let encoded;
        try { encoded=(await measureWms(timing,'wmsArchiveDownload',()=>readSecret('/etc/secrets/opsmap-wms-dispatch-'+date+'.xlsx.b64','utf8'))).trim(); }
        catch { throw scopeError('WMS_EXPORT_SECRET_FILE_READ'); }
        if (encoded.length>5_600_000 || !/^[A-Za-z0-9+/]+=*$/.test(encoded)) throw scopeError('WMS_EXPORT_ENCODING');
        bytes=Buffer.from(encoded,'base64');
      }
      const verified=await measureWms(timing,'wmsArchiveVerify',()=>verifyManifestRelease(date,bytes,expected));
      const data=verified.roundId ? {...verified.data,roundId:verified.roundId} : verified.data;
      if(entry)verifiedKeys.set(data,cacheKey);
      return data;
    }).catch(error=>{
      if(jobs.get(cacheKey)===task)jobs.delete(cacheKey);
      throw error;
    });
    jobs.set(cacheKey,task);
    return task;
  }
  // Hold only the same map request's signed supplement until projection, even
  // on rejection or four-entry cache eviction. Never reuse across revisions.
  const overlaps=new WeakMap();
  let evidencePending=false;
  const read=async (date,timing,prior,prefetchEvidence=false,officialView=false)=>{
    const failure=configurationFailure(date);
    if(!failure)return readEntry(date,undefined,undefined,timing);
    if(failure!=='WMS_EXPORT_DATE_NOT_APPROVED'||!indexes.length||!isStageWmsDay(date))return null;
    // 선택한 날짜가 서명된 색인 중 하나에 확인되는 즉시 우편 준비만 시작한다.
    // 배차와 금액은 양쪽 판본 대조를 마친 뒤에만 선택한다.
    let preparing=false;
    const onReady=!prior&&prefetchEvidence?.preparePostcodes?entries=>{
      if(preparing||!entries.some(entry=>entry.date===date))return;
      preparing=true;
      prefetchEvidence.preparePostcodes();
    }:undefined;
    const [preferred,alternate]=await measureWms(timing,'wmsReleaseIndex',()=>seek(date,onReady));
    if(!preferred)return null;
    if(officialView&&preferred.entry.format===FRESHON_JSON_WMS_FORMAT&&alternate?.entry.format===WMS_OFFICIAL_ROUND_FORMAT){
      const official=await readEntry(date,alternate.entry,alternate.store,timing,prior).catch(()=>null);
      if(isReconciledAssignment(official))return official;
    }
    const cold=prefetchEvidence&&typeof prefetchEvidence==='object'&&!prior&&!jobs.has(releaseKeyFor(date,preferred.entry));
    const primary=readEntry(date,preferred.entry,preferred.store,timing,prior);
    // Only a signed official map day may overlap the existing assignment read.
    if(cold&&!preparing&&preferred.entry.format===WMS_OFFICIAL_ROUND_FORMAT)prefetchEvidence.preparePostcodes?.();
    // Only overlap a cold map day with its signed address supplement. The
    // projection still checks need and reselects the current signed revision.
    if(cold&&!evidencePending&&preferred.entry.format===WMS_OFFICIAL_ROUND_FORMAT&&
        alternate?.entry.format===FRESHON_JSON_WMS_FORMAT&&
        observationDay(preferred.entry.observedAt)===observationDay(alternate.entry.observedAt)){
      evidencePending=true;
      const done=()=>{evidencePending=false;};
      const task=readEntry(date,alternate.entry,alternate.store,timing);
      overlaps.set(prefetchEvidence,{key:releaseKeyFor(date,alternate.entry),task});
      task.then(done,done);
    }
    try{return await primary;}
    catch(error){
      // A verified official supplement can fall back to MIS. A known newer
      // MIS correction must never fall back to the previous official stops.
      if(preferred.entry.format!==WMS_OFFICIAL_ROUND_FORMAT||!alternate)throw error;
      try{return await (overlaps.get(prefetchEvidence)?.task??readEntry(date,alternate.entry,alternate.store,timing,prior));}
      catch{throw error;}
    }
  };
  read.dates=Object.keys(manifest??{}).filter(date=>dayKey.test(date));
  read.verifyWorkbook=verifyWorkbook;
  read.addressEvidence=async (date,timing,prior,primary,overlap)=>{
    const candidate=(await measureWms(timing,'wmsReleaseIndex',()=>seek(date))).find(({entry})=>entry.format===FRESHON_JSON_WMS_FORMAT);
    if(!candidate||primary&&observationDay(primary.observedAt)!==observationDay(candidate.entry.observedAt)&&!overnightAddressScope(primary,candidate.entry))return null;
    const pending=overlaps.get(overlap);
    if(pending?.key===releaseKeyFor(date,candidate.entry))return pending.task;
    return readEntry(date,candidate.entry,candidate.store,timing,prior);
  };
  // The signed publication indexes are already cached and coalesced by readWmsIndex.
  // Never infer an official round from a legacy workbook or an MIS supplement.
  read.officialCalendar=async(officialView=false)=>{
    if(indexes.length!==2)return null;
    const list=await releases();
    if(list.some(result=>result.status!=='fulfilled'))return null;
    const other=new Map(list[0].value.entries.map(entry=>[entry.date,Date.parse(entry.observedAt)]));
    const calendar=new Map(),superseded=new Set();
    for(const entry of list[1].value.entries){
      if(entry.format!==WMS_OFFICIAL_ROUND_FORMAT||Object.hasOwn(manifest,entry.date))continue;
      if(!officialView&&other.get(entry.date)>Date.parse(entry.observedAt))superseded.add(entry.date);
      else calendar.set(entry.date,entry);
    }
    // Keep superseded evidence out of every official total and calendar iterator.
    Object.defineProperty(calendar,'hasNewerDispatch',{value:date=>superseded.has(date)});
    return calendar;
  };
  // 준비 시점의 색인으로 직원의 첫 조회를 확정하지 않는다.
  read.expirePreparedIndexes=()=>{for(const index of indexes)index.expire();};
  read.availableDates=async()=>{
    const list=await releases();
    const dates=list.flatMap(result=>result.status==='fulfilled'?result.value.entries.map(entry=>entry.date):[]);
    return [...new Set([...read.dates,...dates])];
  };
  read.hasVerifiedSource=date=>read.dates.includes(date)||indexes.some(index=>index.hasDate(date));
  read.configurationFailure=configurationFailure;
  read.recoveryConfigurationFailure=(date,{workbook=false}={})=>{
    const failure=configurationFailure(date);
    return !workbook&&failure==='WMS_EXPORT_DATE_NOT_APPROVED'&&indexes.length&&isStageWmsDay(date)?null:failure;
  };
  read.configuration={serviceVerified,approved,manifestValid:Boolean(manifest),archive:archive?.configuration??null,
    dates:Object.fromEntries(read.dates.map(date=>[date,configurationFailure(date)??'VERIFIED']))};
  return read;
}


function verifyManifestWorkbook(date,bytes,manifest) {
  if (!bytes?.length || bytes.length>maxWorkbookBytes || digest(bytes)!==manifest.sha256) {
    throw scopeError('WMS_EXPORT_DIGEST');
  }
  try {return parseOpsmapWmsDispatchExport(bytes,{date,observedAt:manifest.observedAt});}
  catch (error) {
    throw scopeError(error?.code==='WMS_EXPORT_DATE_MISMATCH'?error.code:'WMS_EXPORT_WORKBOOK_INVALID');
  }
}

function verifyManifestRelease(date,bytes,manifest) {
  if(!manifest.format)return {data:verifyManifestWorkbook(date,bytes,manifest)};
  if(!bytes?.length||bytes.length>maxWorkbookBytes||digest(bytes)!==manifest.sha256)throw scopeError('WMS_EXPORT_DIGEST');
  const scope={date,observedAt:manifest.observedAt};
  if(manifest.format===WMS_OFFICIAL_ROUND_FORMAT)return decodeWmsOfficialRound(bytes,scope);
  if(manifest.format===FRESHON_JSON_WMS_FORMAT)return decodeFreshonWmsDispatch(bytes,scope);
  throw scopeError('WMS_EXPORT_SCOPE');
}

export async function readVerifiedEmptyWmsOfficialRound({date,observedAt,previousObservedAt,env,fetchImpl}) {
  const store=createStageWmsReleaseStore({env,fetchImpl,official:true});
  if(!store)return null;
  const {entries}=await store.readIndex();
  const entry=entries.find(item=>item.date===date);
  if(!entry||Date.parse(entry.observedAt)>Date.parse(observedAt)||
    previousObservedAt&&Date.parse(entry.observedAt)<Date.parse(previousObservedAt))return null;
  const value=await store.readArchive(entry,maxArchiveBytes);
  const bytes=unpackArchive(value,date,entry,stageWmsArchiveKey(env));
  const {data}=verifyManifestRelease(date,bytes,entry);
  return data.sourceComplete===true&&data.total===0&&data.deliveryCount===0&&data.vehicles.length===0
    ? entry : null;
}

function matchesExistingWorkbook(date,previous,proof) {
  let lines;
  try{lines=verifiedFreshonWmsWorkbookLines(previous.bytes,date);}catch{return false;}
  const workbook=previous.data;
  return workbook.total===proof.sum&&workbook.deliveryCount===proof.count&&
    lines.size===proof.lines.size&&[...lines].every(line=>proof.lines.has(line))&&
    workbook.vehicles.length===proof.routes.size&&workbook.vehicles.every(({vehicle,amount,deliveryCount})=>{
      const row=proof.routes.get(freshonWmsVehicle(vehicle));
      return row?.[0]===amount&&row[1]===deliveryCount;
    });
}

function releaseFormatApproved(format,env) {
  if(format===undefined)return true;
  if(format===WMS_OFFICIAL_ROUND_FORMAT)return env.OPSMAP_STAGE_WMS_OFFICIAL_ROUND_PUBLISH_APPROVED==='1';
  return format===FRESHON_JSON_WMS_FORMAT&&env.OPSMAP_STAGE_WMS_FRESHON_JSON_PUBLISH_APPROVED==='1';
}

// An approved adapter hands over one already-read GAS wave. The publisher
// never queries MIS or requests either WMS response again.
export async function publishStageWmsOfficialRound({round,date,replaceSha256,reconcileExisting=false,env=process.env,fetchImpl=fetch}={}) {
  if(!releaseFormatApproved(WMS_OFFICIAL_ROUND_FORMAT,env)||reconcileExisting&&replaceSha256!==undefined)
    throw scopeError('WMS_EXPORT_SCOPE');
  const bytes=encodeWmsOfficialRound(round,date);
  const observedAt=new Date(round.plan.observedAt).toISOString();
  if(reconcileExisting){
    const read=createStageWmsReleaseStore({env,fetchImpl,official:true,write:true});
    if(!read)throw scopeError('WMS_EXPORT_RELEASE_CONFIGURATION');
    replaceSha256=(await read.readIndex()).entries.find(entry=>entry.date===date)?.sha256;
  }
  return publishStageWmsDispatchExport({bytes,date,observedAt,sha256:digest(bytes),replaceSha256,
    format:WMS_OFFICIAL_ROUND_FORMAT,env,fetchImpl});
}

export async function publishStageWmsDispatchExport({bytes,date,observedAt,sha256,replaceSha256,format,env=process.env,fetchImpl=fetch}={}){
  if(!isStageWmsDay(date)||!releaseFormatApproved(format,env))throw scopeError('WMS_EXPORT_SCOPE');
  if(replaceSha256!==undefined&&!/^[a-f0-9]{64}$/.test(replaceSha256))throw scopeError('WMS_EXPORT_RELEASE_BASE_INVALID');
  const key=stageWmsArchiveKey(env);
  const archive=createStageWmsReleaseStore({env,fetchImpl,write:true,official:format===WMS_OFFICIAL_ROUND_FORMAT});
  if(!archive||!key)throw scopeError('WMS_EXPORT_RELEASE_CONFIGURATION');
  let legacy;
  try {legacy=JSON.parse(env.OPSMAP_STAGE_WMS_DISPATCH_EXPORTS_JSON);}
  catch {throw scopeError('WMS_EXPORT_MANIFEST_INVALID');}
  if(!legacy||Array.isArray(legacy)||typeof legacy!=='object')throw scopeError('WMS_EXPORT_MANIFEST_INVALID');
  if(Object.hasOwn(legacy,date))throw scopeError('WMS_EXPORT_RELEASE_LEGACY_DATE');
  const verified=verifyManifestRelease(date,bytes,{sha256,observedAt,format});
  // Prove the operator's key opens an already approved pinned export before the
  // first release write. A newly generated or mistyped key cannot fork the archive.
  const probe=Object.keys(legacy).filter(isStageWmsDay).sort().at(-1);
  const pinned=legacy[probe];
  if(pinned?.warehouse!=='011'||!/^[a-f0-9]{64}$/.test(pinned.sha256||'')||
      !Number.isFinite(Date.parse(pinned.observedAt)))throw scopeError('WMS_EXPORT_MANIFEST_ENTRY_INVALID');
  const writer=env.OPSMAP_STAGE_WMS_DISPATCH_EXPORT_ARCHIVE_WRITE_TOKEN||env.OPSMAP_STAGE_SYNC_WRITE_TOKEN;
  const checkedArchive=createArchiveReader({...env,OPSMAP_SHADOW_GITHUB_READ_TOKEN:writer},fetchImpl);
  verifyManifestWorkbook(probe,await checkedArchive.read(probe,pinned),pinned);
  const dateEntry={date,warehouse:'011',sha256,observedAt:verified.data.observedAt,...(format?{format}:{})};
  const verifyStored=async entry=>{
    const value=await archive.readArchive(entry,maxArchiveBytes);
    const bytes=unpackArchive(value,date,entry,key);
    return {...verifyManifestRelease(date,bytes,entry),bytes};
  };
  for(let attempt=0;attempt<3;attempt++){
    const {sha,entries}=await archive.readIndex();
    const existing=entries.find(entry=>entry.date===date);
    if(existing?.sha256===sha256){
      await verifyStored(existing);
      return {state:'VERIFIED_NOOP',date,sha256};
    }
    if(existing&&!existing.format&&verified.proof&&matchesExistingWorkbook(date,await verifyStored(existing),verified.proof)){
      return {state:'VERIFIED_NOOP',date,sha256:existing.sha256};
    }
    if(replaceSha256===undefined){
      if(existing)throw scopeError('WMS_EXPORT_RELEASE_DATE_CONFLICT');
    }else{
      if(existing?.sha256!==replaceSha256)throw scopeError('WMS_EXPORT_RELEASE_BASE_CHANGED');
      if(Date.parse(existing.observedAt)>=Date.parse(dateEntry.observedAt))throw scopeError('WMS_EXPORT_RELEASE_STALE');
      const preceding=await verifyStored(existing);
      if(verified.roundId&&preceding.roundId===verified.roundId)throw scopeError('WMS_EXPORT_OFFICIAL_ROUND_CONFLICT');
    }
    if(attempt===0){
      const sealed=sealArchive(bytes,date,dateEntry,key);
      try {await archive.createArchive(dateEntry,sealed);}
      catch(error){if(error.code!=='FIXED_STORE_CONFLICT')throw error;}
      await verifyStored(dateEntry);
    }
    try {await archive.writeIndex([...entries.filter(entry=>entry.date!==date),dateEntry],sha);}
    catch(error){
      if(error.code==='FIXED_STORE_CONFLICT')continue;
      throw error;
    }
    const saved=(await archive.readIndex()).entries.find(entry=>entry.date===date);
    if(saved?.sha256!==sha256||saved.observedAt!==dateEntry.observedAt||saved.format!==format)throw scopeError('WMS_EXPORT_RELEASE_READBACK');
    await verifyStored(saved);
    return {state:'PUBLISHED',date,sha256,...(existing?{supersedes:existing.sha256}:{})};
  }
  throw scopeError('WMS_EXPORT_RELEASE_INDEX_BUSY');
}
