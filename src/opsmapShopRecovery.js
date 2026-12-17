import {prepareRecoveryCoordinateAddress} from './coordinateLookupOutcome.js';
import {prepareFreshonLogisticsAddress} from './freshonLogisticsAddress.js';
import {jusoComparisonKey} from './opsmapRecoverySearch.js';

const clean=value=>typeof value==='string'&&value.length<=200&&!/[\x00-\x1f]|https?:|@|01[016789][- ]?\d{3,4}[- ]?\d{4}|비번|비밀번호|출입|도어락/i.test(value)?
  value.normalize('NFKC').trim().replace(/\s+/g,' '):'';
const key=s=>s.toLowerCase().replace(/[\s._,·()\-]/g,'');
const nameOf=row=>row.name??row.customerName;

function district(address){
  const [province,city,sub]=clean(address).split(' ');
  if(!city)return null;
  const sejong=/^세종(?:특별자치시)?$/.test(province);
  if(!sejong&&!/[시군구]$/.test(city))return null;
  const area=sejong?[province]:[province,city];
  if(!sejong&&city.endsWith('시')&&sub?.endsWith('구'))area.push(sub);
  const label=area.join(' ');
  // 행정구역 표기만 비교한다. 분구로 관할이 달라진 경우 추정하지 않는다.
  const id=jusoComparisonKey(label+' 기준로 1');
  return id?{label,id,local:area.at(-1)}:null;
}

export function normalizeShopName(name,basicAddress){
  let s=clean(name);
  // 계약 연도는 명시적인 배송 관리 표기와 붙어 있을 때만 제거한다.
  s=s.replace(/^(?:(?:\((?:RS|매출|신규|직배|직송|주)\)|주식회사|N\+(?=[_\s(]))[\s_-]*)+/i,'')
    .replace(/(?:\((?:직배|직송|신규|매출|RS)\)[_\s-]*)+(?:\((?:20)?\d\d\))?$/i,'')
    .replace(/(?:\s+주식회사|\(주\))$/,'').replace(/^[\s_-]+|[\s_-]+$/g,'');
  const area=district(basicAddress);
  if(area&&s.endsWith(' '+area.local))s=s.slice(0,-area.local.length).trim();
  return s;
}

// 내부 색인에서만 사용한다. 정규화 전 원문과 고객 식별자를 외부로 보내지 않는다.
export function shopSearchTerms(row){
  const area=district(row.basicAddress),name=normalizeShopName(nameOf(row),row.basicAddress);
  if(!area||key(name).length<2)return [];
  const terms=[clean(nameOf(row))+' '+area.label,name+' '+area.label];
  const locality=clean(row.basicAddress).split(' ').slice(2).find(x=>/[읍면동리길로]$/.test(x));
  if(locality&&locality!==area.local)terms.push(name+' '+area.label+' '+locality);
  return [...new Set(terms)];
}

function recordName(row){
  const brand=normalizeShopName(nameOf(row),row.road);
  const branch=clean(row.branch);
  if(!brand||row.branch&&!branch)return '';
  return key(brand).endsWith(key(branch))?brand:brand+' '+branch;
}

const sources=new Set(['MARKET','LICENSE','PLACE']);
function canonical(value,kind){
  const query=prepareRecoveryCoordinateAddress(value);
  return query.addressKind===kind&&jusoComparisonKey(query.query)?query.query:null;
}

export function matchShop(row, records){
  const area=district(row.basicAddress);
  const name=key(normalizeShopName(nameOf(row),row.basicAddress));
  if(!area||name.length<2||!/[가-힣a-z]/.test(name))return {status:'NAME_UNVERIFIED'};
  if(!Array.isArray(records)||records.length>100)return {status:'INCOMPLETE_SOURCE'};
  const found=[];
  for(const item of records){
    if(!item||!sources.has(item.source))return {status:'UNAPPROVED_SOURCE'};
    if(key(recordName(item))!==name)continue;
    const road=canonical(item.road,'ROAD');
    if(!road||!district(road))return {status:'ADDRESS_UNVERIFIED'};
    if(district(road).id!==area.id)continue;
    const lot=canonical(item.lot,'LOT');
    if(item.lot&&(!lot||district(lot)?.id!==area.id))return {status:'LOT_CONFLICT'};
    if(item.postal&&!/^\d{5}$/.test(item.postal)||item.buildingId&&!/^(?!0{25})\d{25}$/.test(item.buildingId))
      return {status:'ADDRESS_UNVERIFIED'};
    found.push({road,lot,source:item.source,status:item.status,postal:item.postal,buildingId:item.buildingId});
  }
  if(!found.length)return {status:'NO_MATCH'};
  // 서로 다른 원천의 같은 주소만 병합한다. 같은 색인 안의 같은 이름 여러 행은 보류한다.
  if(new Set(found.map(x=>x.source)).size!==found.length||
      new Set(found.map(x=>jusoComparisonKey(x.road))).size!==1)return {status:'AMBIGUOUS'};
  const candidate={road:found[0].road,sources:found.map(x=>x.source).sort()};
  for(const field of ['lot','postal','buildingId']){
    const values=[...new Set(found.map(x=>x[field]).filter(Boolean))];
    if(values.length>1)return {status:'CONFLICT'};
    if(values.length)candidate[field]=values[0];
  }
  if(found.some(x=>['CLOSED','MOVED'].includes(x.status)))return {status:'INACTIVE'};
  if(!found.some(x=>x.status==='OPEN'&&x.source==='LICENSE'))return {status:'OPEN_UNVERIFIED',candidate};
  const registered=prepareFreshonLogisticsAddress(row.basicAddress,row.postalCode);
  if(registered.postalConflict||registered.postcode&&candidate.postal&&registered.postcode!==candidate.postal)
    return {status:'POSTAL_CONFLICT',candidate};
  return {status:'MATCH',candidate};
}

// 승인된 지역 자료에서 이미 미확보로 분류된 상호만 남긴다. 위치 열은 받지 않는다.
export async function shopIndex(targets, records){
  const wanted=new Set(targets.map(t=>key(normalizeShopName(nameOf(t),t.basicAddress))).filter(Boolean));
  const hits=new Map();
  if(wanted.size)for await (const record of records){
    const id=key(recordName(record));
    if(!wanted.has(id))continue;
    if(!hits.has(id))hits.set(id,[]);
    const rows=hits.get(id);
    if(rows.length<=100){
      const {name,customerName,branch,road,lot,postal,buildingId,source,status}=record;
      rows.push({name:name??customerName,branch,road,lot,postal,buildingId,source,status});
    }
  }
  return row=>hits.get(key(normalizeShopName(nameOf(row),row.basicAddress)))??[];
}
