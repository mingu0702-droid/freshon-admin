import {OFFICIAL_ADDRESS_COORDINATE_API,officialAddressKey} from './opsmapOfficialAddressLookup.js';
import {prepareRecoveryCoordinateAddress} from './coordinateLookupOutcome.js';

const endpoint='https://business.juso.go.kr/addrlink/';
export const JUSO_COORDINATE_SOURCE=OFFICIAL_ADDRESS_COORDINATE_API;
const projection='+proj=tmerc +lat_0=38 +lon_0=127.5 +k=0.9996 +x_0=1000000 +y_0=2000000 +ellps=GRS80 +units=m +no_defs';
const checks={admCd:/^\d{10}$/,rnMgtSn:/^\d{12}$/,udrtYn:/^[01]$/,buldMnnm:/^\d{1,5}$/,buldSlno:/^\d{1,5}$/};
const attrs=Object.keys(checks);
const buildingId=/^\d{25}$/;
const zip=value=>String(value??'').replace(/^(\d{3})-(\d{2})$/,'$1$2');

import {jusoComparisonKey,recoverySearchPlan,officialSearchOptions} from './opsmapRecoverySearch.js';
export {jusoComparisonKey};

async function responseRows(response) {
  if (!response.ok) {
    await response.body?.cancel();
    return {status:response.status===429?'QUOTA_BLOCKED':'PROVIDER_UNAVAILABLE',rows:[]};
  }
  const chunks=[];
  let bytes=0;
  for await (const chunk of response.body??[]) {
    bytes+=chunk.length;
    if (bytes>64*1024) return {status:'INVALID_RESPONSE',rows:[]};
    chunks.push(chunk);
  }
  let results;
  try{
    const content=new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks));
    if(content.includes('\uFFFD'))return {status:'INVALID_RESPONSE',reason:'INVALID_UTF8'};
    ({results}=JSON.parse(content));
  }catch{return {status:'INVALID_RESPONSE',reason:'INVALID_UTF8_OR_JSON'};}
  if(Array.isArray(results?.juso)&&results.juso.some(r=>[r?.roadAddrPart1,r?.jibunAddr].some(
    a=>typeof a==='string'&&/[\uFFFD?\u0000-\u001F]/u.test(a))))return {status:'INVALID_RESPONSE',reason:'ADDRESS_ENCODING'};
  if (String(results?.common?.errorCode)!=='0') return {status:'PROVIDER_REJECTED',rows:[]};
  const raw=results.common.totalCount;
  const count=typeof raw==='number'||typeof raw==='string'&&/^\d+$/.test(raw)?Number(raw):NaN;
  const rows=Array.isArray(results.juso)?results.juso:[];
  const countStatus=!Number.isSafeInteger(count)||count<0?'INVALID_TOTAL':
    !Array.isArray(results.juso)&&count>0?'MISSING_ROWS':
    count>10&&rows.length===10?'FIRST_PAGE_ONLY':count>10?'OVER_LIMIT':
    count!==rows.length?'ROW_COUNT_MISMATCH':null;
  if (countStatus) return {status:'NON_UNIQUE_RESULT',countStatus,rows:[]};
  return {status:count?'FOUND':'NO_RESULT',rows};
}

// 현재 수집 실행 동안만 사용한다. 정부 응답의 다른 필드나 좌표를 후보 근거로 복사하지 않는다.
export function createRelatedParcelEvidence(){
  const links=new Set();
  const key=(id,road,base,postal,lot)=>JSON.stringify([id,jusoComparisonKey(road),jusoComparisonKey(base),postal,jusoComparisonKey(lot)]);
  function remember(row){
    if(String(row.hstryYn)!=='0'||typeof row.relJibun!=='string'||row.relJibun.length>2048||
      typeof row.bdMgtSn!=='string'||!row.bdMgtSn.startsWith(row.admCd)||!buildingId.test(row.bdMgtSn))return;
    for(const lot of row.relJibun.split(/[,;|]/).map(s=>s.trim())){
      if(links.size>=2048||!lot||!/\s(?:산\s*)?\d{1,4}(?:-\d{1,4})?$/.test(lot))continue;
      links.add(key(row.bdMgtSn,row.roadAddrPart1,row.jibunAddr,zip(row.zipNo),lot));
    }
  }
  function confirm(base,p){
    if(base.buildingId!==p.buildingId||base.postal!==p.postal||!jusoComparisonKey(p.lot)||
       jusoComparisonKey(base.road)!==jusoComparisonKey(p.road))return;
    if(links.has(key(base.buildingId,base.road,base.lot,base.postal,p.lot)))return 'OFFICIAL_RELATED_LOT';
  }
  return {remember,confirm};
}

export async function createJusoCoordinateReview({env=process.env,quota,allowRequest,fetchImpl=fetch,transform,relatedParcels}={}) {
  const searchKey=env.OPSMAP_JUSO_ADDRESS_API_KEY?.trim(), coordKey=env.OPSMAP_JUSO_COORDINATE_API_KEY?.trim();
  const providerLimit=env.OPSMAP_JUSO_DAILY_LIMIT==='provider';
  const limit=providerLimit?Number.MAX_SAFE_INTEGER:Number(env.OPSMAP_JUSO_DAILY_LIMIT);
  const permit=providerLimit?allowRequest:quota?.reserve;
  if (env.OPSMAP_COORDINATE_EXTERNAL_ADDRESS_TRANSFER_APPROVED!=='1'||env.OPSMAP_JUSO_RECOVERY_ENABLED!=='1'||
      env.OPSMAP_JUSO_FREE_QUOTA_CONFIRMED!=='1'||env.OPSMAP_JUSO_COORDINATE_CRS!=='EPSG:5179'||
      !searchKey||!coordKey||!Number.isSafeInteger(limit)||limit<2||
      !providerLimit&&quota?.durable!==true||typeof permit!=='function') return null;
  const toWgs=transform??await import('proj4').then(({default:proj4})=>(x,y)=>proj4(projection,'EPSG:4326',[x,y]));
  const request=async (route,form,signal)=>{
    const timeout=AbortSignal.timeout(5000);
    return responseRows(await fetchImpl(endpoint+route,{method:'POST',body:new URLSearchParams({...form,resultType:'json'}),
      redirect:'error',signal:signal?AbortSignal.any([signal,timeout]):timeout}));
  };
  let blocked=false;
  return async function review({address,postcode,verifiedLotAddress,addressLink,officialSearch,signal,onAttempt,onStage}) {
    if(blocked)return {status:'QUOTA_BLOCKED',reason:'PROVIDER_BACKOFF'};
    const prepared=prepareRecoveryCoordinateAddress(address);
    const postal=zip(postcode);
    if(!prepared.query)return {status:'ADDRESS_UNVERIFIED'};
    const {expected,queries,link,conflict,lotKey}=recoverySearchPlan(prepared,postal,verifiedLotAddress,addressLink);
    if (!expected||!['ROAD','LOT'].includes(prepared.addressKind)||!/^\d{5}$/.test(postal))
      return {status:'ADDRESS_UNVERIFIED'};
    let selected=queries;
    if(officialSearch){
      selected=officialSearchOptions(prepared,postal,addressLink,verifiedLotAddress).filter(q=>
        q.hash===officialSearch.hash&&q.stage===officialSearch.stage&&q.buildingId===officialSearch.buildingId);
      if(selected.length!==1)return {status:'BUILDING_UNVERIFIED',reason:'PUBLIC_LINK_MISMATCH'};
    }
    try{
      // Numeric trial mode reserves both calls before sending the search.
      let denial;
      const onDenied=(reason,retryNotBefore)=>{denial={reason,retryNotBefore};};
      const allowed=async(hash,credits,scopeHash)=>{
        if(signal?.aborted||blocked||await permit({provider:'juso',dailyLimit:limit,credits,addressHash:hash,
          ...(scopeHash&&{queryHash:scopeHash})},onDenied)!==true)return false;
        onAttempt?.(hash,credits);
        return true;
      };
      const lookupAddress=async query=>{
        const response=await request('addrLinkApi.do',{confmKey:searchKey,keyword:query,...(relatedParcels&&{addInfoYn:'Y'}),currentPage:1,countPerPage:10},signal);
        if(response.status==='QUOTA_BLOCKED')blocked=true;
        return response;
      };
      const currentRows=response=>response.rows.filter(row=>String(row.hstryYn??'0')==='0');
      const keyFor=row=>jusoComparisonKey(prepared.addressKind==='ROAD'?row.roadAddrPart1:row.jibunAddr);
      let search;
      for(const {stage,value,hash,scopeHash} of selected){
        if(!await allowed(hash,search?1:2,scopeHash))return {status:'QUOTA_UNAVAILABLE',...denial};
        search=await lookupAddress(value);
        onStage?.(stage,search.status);
        // 과거 표기만 돌아오면 증빙된 현행 주소를 확인한다. 불일치 후보를 임의 채택하지 않는다.
        if(search.status==='NO_RESULT')continue;
        if(search.status==='FOUND'&&!currentRows(search).some(row=>keyFor(row)===expected)&&
            (link||lotKey)&&stage==='ORIGINAL')continue;
        break;
      }
      if (search.status!=='FOUND') return {status:search.status,...(search.status==='QUOTA_BLOCKED'&&{reason:'HTTP_429'}),
        ...(search.countStatus&&{countStatus:search.countStatus,countStage:'ADDRESS'})};
      if(conflict)return {status:'BUILDING_UNVERIFIED',reason:'PARCEL_MISMATCH'};
      const current=currentRows(search);
      const exactAddress=current.filter(row=>keyFor(row)===expected);
      const withoutNumber=key=>key?.replace(/\d+(?:-\d+)?$/,'');
      const sameStreet=current.some(row=>withoutNumber(keyFor(row))===withoutNumber(expected));
      const exactPostal=exactAddress.filter(row=>zip(row.zipNo)===postal);
      const exactLot=exactPostal.filter(row=>!lotKey||jusoComparisonKey(row.jibunAddr)===lotKey);
      const identifiable=exactLot.filter(row=>officialAddressKey(row.roadAddrPart1)&&officialAddressKey(row.jibunAddr)&&
        buildingId.test(row.bdMgtSn??'')&&attrs.every(key=>checks[key].test(String(row[key]??''))));
      if (identifiable.length!==exactLot.length) return {status:'BUILDING_UNVERIFIED',reason:'BUILDING_IDENTITY_INCOMPLETE'};
      if(relatedParcels&&prepared.addressKind==='ROAD'){
        for(const row of identifiable)relatedParcels.remember(row);
      }
      const matched=[...new Map(identifiable.map(row=>[
        [row.bdMgtSn,...attrs.map(key=>String(row[key])),jusoComparisonKey(row.roadAddrPart1),jusoComparisonKey(row.jibunAddr)].join('|'),row
      ])).values()];
      if (matched.length!==1) {
        const reason=!current.length?'HISTORICAL_ADDRESS_ONLY':!exactAddress.length?(sameStreet?'BUILDING_NUMBER_MISMATCH':'ADDRESS_MISMATCH'):
          !exactPostal.length?'POSTCODE_MISMATCH':!exactLot.length?'PARCEL_MISMATCH':
          !matched.length?'BUILDING_IDENTITY_INCOMPLETE':'MULTIPLE_BUILDING_MATCHES';
        return {status:'BUILDING_UNVERIFIED',reason};
      }
      const [found]=matched;
      if(link&&(found.bdMgtSn!==link.buildingId||jusoComparisonKey(found.roadAddrPart1)!==jusoComparisonKey(link.road)||
          jusoComparisonKey(found.jibunAddr)!==jusoComparisonKey(link.lot)))
        return {status:'BUILDING_UNVERIFIED',reason:'PUBLIC_LINK_MISMATCH'};
      const fields=Object.fromEntries(attrs.map(key=>[key,String(found[key])]));
      const lookup=await request('addrCoordApi.do',{...fields,confmKey:coordKey,currentPage:1,countPerPage:10},signal);
      if(lookup.status==='QUOTA_BLOCKED'){blocked=true;return {status:lookup.status,reason:'HTTP_429'};}
      if (lookup.status!=='FOUND') return {status:lookup.status,
        ...(lookup.countStatus&&{countStatus:lookup.countStatus,countStage:'COORDINATE'})};
      const points=lookup.rows.filter(row=>row.bdMgtSn===found.bdMgtSn&&attrs.every(key=>String(row[key])===fields[key]));
      if (points.length!==1) return {status:'COORDINATE_IDENTITY_UNVERIFIED'};
      const [{entX,entY}]=points, x=Number(entX),y=Number(entY);
      if (!entX||!entY||x<500000||x>1500000||y<1300000||y>2400000)
        return {status:'COORDINATE_FORMAT_INVALID'};
      const [lng,lat]=toWgs(x,y);
      if (!Number.isFinite(lat)||!Number.isFinite(lng)||lat<33||lat>39.5||lng<124||lng>132)
        return {status:'COORDINATE_FORMAT_INVALID'};
      return {status:'REVIEW_ONLY',candidate:{lat,lng,providerAttribution:'행정안전부 주소정보',
        source:'juso',sourceUrl:JUSO_COORDINATE_SOURCE,license:'공공데이터 제공 조건',measurementKind:'BUILDING_ENTRANCE',
        buildingId:found.bdMgtSn,sourceCrs:'EPSG:5179',canonicalRoad:found.roadAddrPart1,canonicalLot:found.jibunAddr}};
    } catch (error) {
      return {status:error?.name==='TimeoutError'?'PROVIDER_TIMEOUT':'PROVIDER_UNAVAILABLE'};
    }
  };
}
