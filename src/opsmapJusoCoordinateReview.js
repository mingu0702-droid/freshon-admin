import {OFFICIAL_ADDRESS_COORDINATE_API,officialAddressKey} from './opsmapOfficialAddressLookup.js';
import {prepareRecoveryCoordinateAddress} from './coordinateLookupOutcome.js';
import {coordinateAddressHash} from './opsmap-abc/opsmapAutoCoordinates.js';
import {prepareFreshonLogisticsAddress} from './freshonLogisticsAddress.js';

const endpoint='https://business.juso.go.kr/addrlink/';
export const JUSO_COORDINATE_SOURCE=OFFICIAL_ADDRESS_COORDINATE_API;
const projection='+proj=tmerc +lat_0=38 +lon_0=127.5 +k=0.9996 +x_0=1000000 +y_0=2000000 +ellps=GRS80 +units=m +no_defs';
const checks={admCd:/^\d{10}$/,rnMgtSn:/^\d{12}$/,udrtYn:/^[01]$/,buldMnnm:/^\d{1,5}$/,buldSlno:/^\d{1,5}$/};
const attrs=Object.keys(checks);
const buildingId=/^(?!0{25})\d{25}$/;
const zip=value=>String(value??'').replace(/^(\d{3})-(\d{2})$/,'$1$2');

// Compare only explicit building labels, never a store/tenant, floor or unit.
// Neither the label nor its digest is put in a request, a checkpoint or a log.
function buildingKey(value){
  if(typeof value!=='string'||value.length>100)return null;
  const s=value.normalize('NFKC').replace(/\s+/gu,'').toUpperCase();
  return /^[가-힣A-Z0-9·.-]{2,48}(?:빌딩|타워|플라자|프라자|아파트|오피스텔|지하도상가|지하상가|상가동)$/u.test(s)
    ?coordinateAddressHash(s):null;
}
export function explicitBuildingKeys(...addresses){
  const labels=new Set();
  for(const raw of addresses){
    if(typeof raw!=='string'||raw.length>600)continue;
    for(const [,part] of raw.normalize('NFKC').matchAll(/\(([^()]{1,120})\)/gu)){
      for(const token of part.split(',')){
        const key=buildingKey(token);
        if(key)labels.add(key);
      }
    }
  }
  return [...labels].sort();
}

import {jusoComparisonKey,recoverySearchPlan,officialSearchOptions} from './opsmapRecoverySearch.js';
export {jusoComparisonKey};

const pageSize=10, maxPages=3, maxReservations=6;
function retryAt(response,now) {
  const text=response.headers?.get?.('retry-after')?.trim();
  const at=text&&/^\d+$/.test(text)?now+Number(text)*1000:Date.parse(text);
  return Number.isSafeInteger(at)&&at>now&&at<=8.64e15?at:now+24*3600000;
}

async function responseRows(response,page,now) {
  if (!response.ok) {
    await response.body?.cancel();
    if(response.status===429)return {status:'QUOTA_BLOCKED',reason:'HTTP_429',retryNotBefore:retryAt(response,now())};
    return {status:'PROVIDER_UNAVAILABLE',rows:[]};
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
  const {currentPage,countPerPage}=results.common;
  const observed={...(Number.isSafeInteger(count)&&count>=0&&{totalCount:count}),returnedCount:rows.length,pages:page};
  const countStatus=!Number.isSafeInteger(count)||count<0?'INVALID_TOTAL':
    !Array.isArray(results.juso)&&count>0?'MISSING_ROWS':
    (currentPage!=null&&String(currentPage)!==String(page))||
      (countPerPage!=null&&String(countPerPage)!==String(pageSize))?'ROW_COUNT_MISMATCH':
    page===1&&count>pageSize&&(count>maxPages*pageSize||rows.length!==pageSize)?'OVER_LIMIT':
    page===1&&count>pageSize&&(currentPage==null||countPerPage==null)?'FIRST_PAGE_ONLY':
    page>1&&(currentPage==null||countPerPage==null)?'ROW_COUNT_MISMATCH':
    rows.length!==Math.min(pageSize,count-(page-1)*pageSize)?'ROW_COUNT_MISMATCH':null;
  if (countStatus) return {status:'NON_UNIQUE_RESULT',countStatus,rows:[],...observed};
  if(rows.some(row=>!row||typeof row!=='object'||Array.isArray(row)))return {status:'INVALID_RESPONSE'};
  return {status:count?'FOUND':'NO_RESULT',rows,...observed};
}

// 원문 주소와 숫자 필드가 서로 다른 경우 한 쪽만 선택해 좌표를 발급하지 않는다.
function inconsistentBuilding(row) {
  const road=prepareFreshonLogisticsAddress(row.roadAddrPart1);
  const parcel=prepareFreshonLogisticsAddress(row.jibunAddr);
  const street=road.addressKind==='ROAD'&&road.queries.length===1&&road.queries[0];
  const lot=parcel.addressKind==='LOT'&&parcel.queries.length===1&&parcel.queries[0];
  if(!street||!lot||road.requiresBuildingProof||parcel.requiresBuildingProof)return 'BUILDING_IDENTITY_INCOMPLETE';
  const number=street.match(/\s+(지하 )?(\d+)(?:-(\d+))?$/);
  if(!number||!Number(number[2])||Number(number[2])!==Number(row.buldMnnm)||
    Number(number[3]||0)!==Number(row.buldSlno))return 'BUILDING_NUMBER_MISMATCH';
  if(Boolean(number[1])!==(String(row.udrtYn)==='1'))return 'UNDERGROUND_MISMATCH';
  const lotNumber=lot.match(/\s+(산 )?(\d+)(?:-(\d+))?$/);
  if(!lotNumber||!Number(lotNumber[2]))return 'PARCEL_MISMATCH';
  for(const [key,value] of [['mtYn',Number(Boolean(lotNumber[1]))],['lnbrMnnm',Number(lotNumber[2])],['lnbrSlno',Number(lotNumber[3]||0)]]){
    if(row[key]!=null&&(!/^\d+$/.test(String(row[key]))||Number(row[key])!==value))return 'PARCEL_MISMATCH';
  }
  const region=q=>{
    const tokens=q.split(' ');
    if(/^세종(?:특별자치시|시)?$/.test(tokens[0]))return '세종특별자치시';
    if(!tokens[1]||!/[시군구]$/.test(tokens[1]))return null;
    const parts=tokens.slice(0,tokens[1].endsWith('시')&&tokens[2]?.endsWith('구')?3:2);
    return jusoComparisonKey(parts.join(' ')+' 기준로 1');
  };
  const area=region(street);
  if(!area||area!==region(lot))return 'DISTRICT_MISMATCH';
  if(row.siNm&&row.sggNm&&region(row.siNm+' '+row.sggNm)!==area)return 'DISTRICT_MISMATCH';
  return null;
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

export async function createJusoCoordinateReview({env=process.env,quota,allowRequest,fetchImpl=fetch,transform,relatedParcels,
  collectEvidence=false,canContinue=()=>true,now=Date.now}={}) {
  const searchKey=env.OPSMAP_JUSO_ADDRESS_API_KEY?.trim(), coordKey=env.OPSMAP_JUSO_COORDINATE_API_KEY?.trim();
  const providerLimit=env.OPSMAP_JUSO_DAILY_LIMIT==='provider';
  const limit=providerLimit?Number.MAX_SAFE_INTEGER:Number(env.OPSMAP_JUSO_DAILY_LIMIT);
  const permit=providerLimit?allowRequest:quota?.reserve;
  if (env.OPSMAP_COORDINATE_EXTERNAL_ADDRESS_TRANSFER_APPROVED!=='1'||env.OPSMAP_JUSO_RECOVERY_ENABLED!=='1'||
      env.OPSMAP_JUSO_FREE_QUOTA_CONFIRMED!=='1'||env.OPSMAP_JUSO_COORDINATE_CRS!=='EPSG:5179'||
      !searchKey||!coordKey||!Number.isSafeInteger(limit)||limit<2||
      !providerLimit&&quota?.durable!==true||typeof permit!=='function') return null;
  const toWgs=transform??await import('proj4').then(({default:proj4})=>(x,y)=>proj4(projection,'EPSG:4326',[x,y]));
  let blockedUntil=0;
  const request=async (route,form,signal)=>{
    if(blockedUntil>now())return {status:'QUOTA_BLOCKED',reason:'PROVIDER_BACKOFF',retryNotBefore:blockedUntil};
    if(signal?.aborted||!canContinue())return {status:'PROVIDER_TIMEOUT'};
    const timeout=AbortSignal.timeout(5000);
    const response=await responseRows(await fetchImpl(endpoint+route,{method:'POST',body:new URLSearchParams({...form,resultType:'json'}),
      redirect:'error',signal:signal?AbortSignal.any([signal,timeout]):timeout}),form.currentPage,now);
    if(response.status==='QUOTA_BLOCKED'){
      blockedUntil=Math.max(blockedUntil,response.retryNotBefore);
      await quota?.blockUntil?.(blockedUntil);
    }
    return response;
  };
  return async function review({address,postcode,verifiedLotAddress,addressLink,officialSearch,signal,onAttempt,onStage,
      buildingKeys=explicitBuildingKeys(address)}) {
    if(blockedUntil>now())return {status:'QUOTA_BLOCKED',reason:'PROVIDER_BACKOFF',retryNotBefore:blockedUntil};
    // 원문 전체의 비공개 표시 검사도 유지한다. 숫자 사이 부번 구분자와 우편번호 괄호만 표준화한다.
    const original=prepareRecoveryCoordinateAddress(typeof address==='string'?address.normalize('NFKC')
      .replace(/(\d) *[-‐‑‒–—−] *(?=\d)/g,'$1-')
      .replace(/^ *\[(\d{3}-?\d{2})\] */,'($1) '):'');
    const parsed=prepareFreshonLogisticsAddress(address,postcode);
    if(!original.query||parsed.postalConflict||parsed.requiresBuildingProof||parsed.queries.length!==1)
      return {status:'ADDRESS_UNVERIFIED'};
    const prepared=prepareRecoveryCoordinateAddress(parsed.queries[0]);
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
    let evidence={};
    const finish=result=>collectEvidence?{...evidence,...result}:result;
    const observe=(result,stage)=>{
      if(result.returnedCount!=null){
        const {totalCount,returnedCount,pages}=result;
        evidence={...evidence,countStage:stage,totalCount,returnedCount,pages};
      }
    };
    const fail=(result,stage)=>finish({status:result.status,...(result.reason&&{reason:result.reason}),
      ...(result.retryNotBefore&&{retryNotBefore:result.retryNotBefore}),
      ...(result.countStatus&&{countStatus:result.countStatus,countStage:stage})});
    try{
      // Numeric trial mode reserves both calls before sending the search.
      let denial,reservations=0;
      const onDenied=(reason,retryNotBefore)=>{denial={reason,retryNotBefore};};
      const allowed=async(hash,credits,scopeHash)=>{
        if(signal?.aborted||!canContinue()||blockedUntil>now()||reservations>=maxReservations)return false;
        if(await permit({provider:'juso',dailyLimit:limit,credits,addressHash:hash,
          ...(scopeHash&&{queryHash:scopeHash})},onDenied)!==true)return false;
        reservations++;
        onAttempt?.(hash,credits);
        return true;
      };
      const rejected=()=>blockedUntil>now()?{status:'QUOTA_BLOCKED',reason:'PROVIDER_BACKOFF',retryNotBefore:blockedUntil}:
        signal?.aborted||!canContinue()?{status:'PROVIDER_TIMEOUT'}:{status:'QUOTA_UNAVAILABLE',...denial};
      // 첫 검색의 두 번째 예약은 좌표 요청용이다. 후속 페이지는 별도로 예약하며
      // 최초 검색 예약에 실패하면 페이지별 지문으로 다시 시도하지 않는다.
      const lookup=async(route,form,scope,stage)=>{
        const rows=[],seen=new Set();
        const mismatch=()=>({status:'NON_UNIQUE_RESULT',countStatus:'ROW_COUNT_MISMATCH'});
        let totalCount;
        for(let page=1;page<=maxPages;page++){
          if(page>1){
            if(reservations>=maxReservations)return {status:'NON_UNIQUE_RESULT',countStatus:'FIRST_PAGE_ONLY'};
            const pageHash=coordinateAddressHash(['juso-page',stage,scope,page,pageSize].join(':'));
            if(!await allowed(pageHash,1))return rejected();
          }
          const response=await request(route,{...form,currentPage:page,countPerPage:pageSize},signal);
          if(page===1)totalCount=response.totalCount;
          observe({...response,totalCount,returnedCount:response.returnedCount==null?undefined:rows.length+response.returnedCount},stage);
          if(response.status==='NO_RESULT'&&page>1)return mismatch();
          if(response.status!=='FOUND')return response;
          if(response.totalCount!==totalCount)return mismatch();
          if(totalCount>pageSize){
            // 페이지 순서 변경, 같은 페이지 재전송 또는 경계 중복은 누락 위험이 있다.
            const ids=response.rows.map(row=>JSON.stringify([row.bdMgtSn,...attrs.map(k=>String(row[k])),
              row.roadAddrPart1,row.jibunAddr,row.zipNo,row.hstryYn,row.entX,row.entY]));
            if(ids.some(k=>seen.has(k))||new Set(ids).size!==ids.length)return mismatch();
            for(const k of ids)seen.add(k);
          }
          rows.push(...response.rows);
          if(rows.length===totalCount)return {status:'FOUND',rows};
        }
        return {status:'NON_UNIQUE_RESULT',countStatus:'OVER_LIMIT'};
      };
      const currentRows=response=>response.rows.filter(row=>String(row.hstryYn??'0')==='0');
      const keyFor=row=>jusoComparisonKey(prepared.addressKind==='ROAD'?row.roadAddrPart1:row.jibunAddr);
      let search,wide;
      for(const {stage,value,hash,scopeHash} of selected){
        // 이미 넓은 검색의 경우 시도를 빼서 더 넓히지 않는다. 공식 반대 주소만 허용한다.
        if(wide&&stage!=='COUNTERPART')continue;
        if(!await allowed(hash,search?1:2,scopeHash))return finish(rejected());
        search=await lookup('addrLinkApi.do',{confmKey:searchKey,keyword:value,...(relatedParcels&&{addInfoYn:'Y'})},hash,'ADDRESS');
        onStage?.(stage,search.status);
        if(!wide&&!conflict&&!officialSearch&&(link||lotKey)&&['FIRST_PAGE_ONLY','OVER_LIMIT'].includes(search.countStatus)){
          wide={result:search,evidence};
          continue;
        }
        // 과거 표기만 돌아오면 증빙된 현행 주소를 확인한다. 불일치 후보를 임의 채택하지 않는다.
        if(search.status==='NO_RESULT')continue;
        if(search.status==='FOUND'&&!currentRows(search).some(row=>keyFor(row)===expected)&&
            (link||lotKey)&&stage==='ORIGINAL')continue;
        break;
      }
      if(wide&&search.status==='NO_RESULT'){search=wide.result;evidence=wide.evidence;}
      if(search.status!=='FOUND')return fail(search,'ADDRESS');
      if(conflict)return finish({status:'BUILDING_UNVERIFIED',reason:'PARCEL_MISMATCH'});
      const current=currentRows(search);
      const exactAddress=current.filter(row=>keyFor(row)===expected);
      const withoutNumber=key=>key?.replace(/\d+(?:-\d+)?$/,'');
      const sameStreet=current.some(row=>withoutNumber(keyFor(row))===withoutNumber(expected));
      const ground=key=>key?.replace(/지하(?=\d+(?:-\d+)?$)/,'');
      const groundConflict=prepared.addressKind==='ROAD'&&current.some(row=>ground(keyFor(row))===ground(expected));
      const exactPostal=exactAddress.filter(row=>zip(row.zipNo)===postal);
      const exactLot=exactPostal.filter(row=>!lotKey||jusoComparisonKey(row.jibunAddr)===lotKey);
      const identifiable=exactLot.filter(row=>officialAddressKey(row.roadAddrPart1)&&officialAddressKey(row.jibunAddr)&&
        buildingId.test(row.bdMgtSn??'')&&attrs.every(key=>checks[key].test(String(row[key]??''))));
      if (identifiable.length!==exactLot.length) return finish({status:'BUILDING_UNVERIFIED',reason:'BUILDING_IDENTITY_INCOMPLETE'});
      for(const row of identifiable){
        const reason=inconsistentBuilding(row);
        if(reason)return finish({status:'BUILDING_UNVERIFIED',reason});
      }
      if(relatedParcels&&prepared.addressKind==='ROAD'){
        for(const row of identifiable)relatedParcels.remember(row);
      }
      const matched=[...new Map(identifiable.map(row=>[
        [row.bdMgtSn,...attrs.map(key=>String(row[key])),jusoComparisonKey(row.roadAddrPart1),jusoComparisonKey(row.jibunAddr)].join('|'),row
      ])).values()];
      if (matched.length!==1) {
        const reason=!current.length?'HISTORICAL_ADDRESS_ONLY':!exactAddress.length?
          (groundConflict?'UNDERGROUND_MISMATCH':sameStreet?'BUILDING_NUMBER_MISMATCH':'ADDRESS_MISMATCH'):
          !exactPostal.length?'POSTCODE_MISMATCH':!exactLot.length?'PARCEL_MISMATCH':
          !matched.length?'BUILDING_IDENTITY_INCOMPLETE':'MULTIPLE_BUILDING_MATCHES';
        return finish({status:'BUILDING_UNVERIFIED',reason});
      }
      const [found]=matched;
      evidence={...evidence,buildingId:found.bdMgtSn,underground:String(found.udrtYn)==='1'};
      // A name cannot turn an ambiguous building into an approved point. It can
      // veto a contradictory result after address, postcode and lot verification.
      const labels=[buildingKey(found.bdNm),...explicitBuildingKeys(found.roadAddrPart2)].filter(Boolean);
      if(buildingKeys.length&&labels.length){
        evidence.buildingNameCompared=true;
        if(!buildingKeys.every(k=>labels.includes(k)))
          return finish({status:'BUILDING_UNVERIFIED',reason:'BUILDING_NAME_MISMATCH'});
      }
      if(link&&(found.bdMgtSn!==link.buildingId||jusoComparisonKey(found.roadAddrPart1)!==jusoComparisonKey(link.road)||
          jusoComparisonKey(found.jibunAddr)!==jusoComparisonKey(link.lot)))
        return finish({status:'BUILDING_UNVERIFIED',reason:'PUBLIC_LINK_MISMATCH'});
      const fields=Object.fromEntries(attrs.map(key=>[key,String(found[key])]));
      const addressEvidence=evidence;
      const coords=await lookup('addrCoordApi.do',{...fields,confmKey:coordKey},found.bdMgtSn,'COORDINATE');
      if(coords.status!=='FOUND')return fail(coords,'COORDINATE');
      const points=coords.rows.filter(row=>row.bdMgtSn===found.bdMgtSn&&attrs.every(key=>String(row[key])===fields[key]));
      if (points.length!==1) return finish({status:'COORDINATE_IDENTITY_UNVERIFIED'});
      const [{entX,entY}]=points, x=Number(entX),y=Number(entY);
      if (!entX||!entY||!Number.isFinite(x)||!Number.isFinite(y)||x<500000||x>1500000||y<1300000||y>2400000)
        return finish({status:'COORDINATE_FORMAT_INVALID'});
      const [lng,lat]=toWgs(x,y);
      if (!Number.isFinite(lat)||!Number.isFinite(lng)||lat<33||lat>39.5||lng<124||lng>132)
        return finish({status:'COORDINATE_FORMAT_INVALID'});
      evidence=addressEvidence;
      return finish({status:'REVIEW_ONLY',candidate:{lat,lng,providerAttribution:'행정안전부 주소정보',
        source:'juso',sourceUrl:JUSO_COORDINATE_SOURCE,license:'공공데이터 제공 조건',measurementKind:'BUILDING_ENTRANCE',
        buildingId:found.bdMgtSn,sourceCrs:'EPSG:5179',canonicalRoad:found.roadAddrPart1,canonicalLot:found.jibunAddr}});
    } catch (error) {
      return finish({status:error?.name==='TimeoutError'||signal?.aborted?'PROVIDER_TIMEOUT':'PROVIDER_UNAVAILABLE'});
    }
  };
}
