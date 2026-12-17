import {prepareFreshonLogisticsAddress} from './freshonLogisticsAddress.js';
import {jusoComparisonKey,priorDistrict} from './opsmapRecoverySearch.js';

const clean=value=>typeof value==='string'&&value.length<=200&&!/[\x00-\x1f]|https?:|@|01[016789][- ]?\d{3,4}[- ]?\d{4}|비번|비밀번호|출입|도어락/i.test(value)?
  value.normalize('NFKC').trim().replace(/\s+/g,' '):'';
const key=s=>s.toLowerCase().replace(/[\s._,·()\-]/g,'');
const nameOf=row=>row.name??row.customerName;

function district(address){
  const [province,city,sub]=clean(address).replace(/^\(?\[?\d{3}-?\d{2}[\])]?\s*/,'').split(' ');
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
  if(!area||!/[가-힣a-z0-9]/.test(key(name)))return [];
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

export function shopSupplyKey(row){
  return key(row.road||row.lot?recordName(row):normalizeShopName(nameOf(row),row.basicAddress));
}

// 주소를 검색할 때만 정규화한다. 원장의 주소와 좌표 귀속 해시는 변경하지 않는다.
export function prepareShopAddress(value,postalCode){
  const text=clean(value)
    .replace(/^\[(\d{3}-?\d{2})\]\s*/,'($1) ')
    .replace(/^\(?(\d{3}-?\d{2})\)?\s*(?=전남광주(?:통합특별시)?\s)/,'($1) ')
    .replace(/(\d)번지\s*(?:의|-)\s*(\d+)(?=$|[ \[(,])/g,'$1-$2')
    .replace(/(\d)(?=지하\s*\d+층)/g,'$1 ')
    .replace(/(\d)\s*(?:·|ㆍ)\s*(\d+)(?=로|길)/g,'$1·$2');
  // 나열된 복수 번호나 잘린 부번을 첫 건물번호로 잘못 확정하지 않는다.
  if(/\d\s*[/~+&]\s*\d|\d\s*-\s*(?:$|[^\d\s])|\d(?:-\d+)?-\d+-\d/.test(text))
    return {addressKind:null,postcode:null,postalConflict:false,queries:[]};
  const modern=text.match(/^\((\d{3}-?\d{2})\) (전남광주(?:통합특별시)? .+)$/);
  if(!modern)return prepareFreshonLogisticsAddress(text,postalCode);
  const embedded=modern[1].replace('-','');
  const p=prepareFreshonLogisticsAddress(modern[2],postalCode||embedded);
  return {...p,postalConflict:p.postalConflict||embedded!==p.postcode};
}

const sources=new Set(['MARKET','LICENSE','PLACE','REGISTRY']);
const sameRegion=(a,b)=>a&&b&&(a.id===b.id||priorDistrict(a.id)===b.id||priorDistrict(b.id)===a.id);

function parse(item,catalog,area){
  const first=prepareShopAddress(item.road,item.postal);
  const second=prepareShopAddress(item.lot,item.postal);
  if(first.postalConflict||second.postalConflict||
     first.postcode&&second.postcode&&first.postcode!==second.postcode)
    return {status:'POSTAL_CONFLICT'};
  if(first.requiresBuildingProof||second.requiresBuildingProof)return {status:'ADDRESS_UNVERIFIED'};
  if(item.road&&!first.queries.length||item.lot&&second.addressKind!=='LOT')return {status:'ADDRESS_UNVERIFIED'};
  const query=first.queries[0]||second.queries[0];
  const region=district(query);
  if(!region)return {status:'ADDRESS_UNVERIFIED'};
  if(!sameRegion(area,region))return {status:'OTHER_REGION'};
  const postal=first.postcode||second.postcode;
  if(first.addressKind==='LOT'&&second.queries[0]&&jusoComparisonKey(query)!==jusoComparisonKey(second.queries[0]))
    return {status:'LOT_CONFLICT'};
  if(item.postal&&!/^\d{3}-?\d{2}$/.test(item.postal)||item.buildingId&&!/^(?!0{25})\d{25}$/.test(item.buildingId))
    return {status:'ADDRESS_UNVERIFIED'};
  const link=catalog?.addressLink?.(query,postal);
  if(link&&item.buildingId&&link.buildingId!==item.buildingId)return {status:'CONFLICT'};
  if(link&&postal&&link.postal!==postal)return {status:'POSTAL_CONFLICT'};
  const road=link?.road||(first.addressKind==='ROAD'?query:null);
  if(!road)return {status:'ADDRESS_UNVERIFIED'};
  const lot=second.queries[0]||link?.lot;
  if(lot&&!sameRegion(district(lot),district(road)))return {status:'LOT_CONFLICT'};
  if(lot&&link&&jusoComparisonKey(lot)!==jusoComparisonKey(link.lot)&&
    catalog.addressLink(lot,link.postal)?.buildingId!==link.buildingId)return {status:'LOT_CONFLICT'};
  return {road,lot:link?.lot||lot,changed:area.id!==region.id,moved:item.status==='MOVED',source:item.source,
    postal:postal||link?.postal,buildingId:item.buildingId||link?.buildingId};
}

export function matchShop(row,records,catalog){
  const area=district(row.basicAddress);
  const name=key(normalizeShopName(nameOf(row),row.basicAddress));
  if(!area||!/[가-힣a-z0-9]/.test(name))return {status:'NAME_UNVERIFIED'};
  if(!Array.isArray(records))return {status:'INCOMPLETE_SOURCE'};
  const found=[];
  let incomplete=0;
  for(const item of records){
    if(!item||!sources.has(item.source))return {status:'UNAPPROVED_SOURCE'};
    if(key(recordName(item))!==name)continue;
    const hit=parse(item,catalog,area);
    if(hit.status==='OTHER_REGION')continue;
    if(hit.status==='ADDRESS_UNVERIFIED'){incomplete++;continue;}
    if(hit.status)return hit;
    found.push(hit);
  }
  if(!found.length)return {status:incomplete?'ADDRESS_UNVERIFIED':'NO_MATCH'};
  const registered=prepareShopAddress(row.basicAddress,row.postalCode);
  if(registered.postalConflict)return {status:'POSTAL_CONFLICT'};
  const query=!registered.requiresBuildingProof&&registered.queries[0];
  const own=query&&catalog?.addressLink?.(query,registered.postcode);
  // 공식 주소로 유일하게 구분할 수 없는 복수 지점은 다른 사업장으로 남긴다.
  const roads=new Set(found.map(x=>jusoComparisonKey(x.road)));
  const buildings=new Map();
  for(const hit of found){
    if(!hit.buildingId)continue;
    const road=jusoComparisonKey(hit.road);
    if(buildings.has(hit.buildingId)&&buildings.get(hit.buildingId)!==road)return {status:'AMBIGUOUS'};
    buildings.set(hit.buildingId,road);
  }
  const distinct=roads.size>1&&own?found.filter(x=>jusoComparisonKey(x.road)===jusoComparisonKey(own.road)):found;
  if(!distinct.length||new Set(distinct.map(x=>jusoComparisonKey(x.road))).size!==1)return {status:'AMBIGUOUS'};
  if(distinct.length>new Set(distinct.map(x=>x.source)).size&&distinct.some(x=>!x.buildingId))
    return {status:'AMBIGUOUS'};
  const candidate={moved:distinct.some(x=>x.moved),road:distinct[0].road,
    sources:[...new Set(distinct.map(x=>x.source))].sort()};
  for(const field of ['lot','postal','buildingId']){
    const values=[...new Set(distinct.map(x=>x[field]).filter(Boolean))];
    if(values.length>1)return {status:'CONFLICT'};
    if(values.length)candidate[field]=values[0];
  }
  if(registered.postcode&&candidate.postal&&registered.postcode!==candidate.postal)
    return {status:'POSTAL_CONFLICT',candidate};
  if(own&&candidate.buildingId&&own.buildingId!==candidate.buildingId)return {status:'CONFLICT'};
  if(distinct.some(x=>x.changed)&&catalog?.addressLink&&(!own||!candidate.buildingId||candidate.buildingId!==own.buildingId))return {status:'ADDRESS_UNVERIFIED'};
  if((incomplete||name.length===1||/^\d+$/.test(name))&&
    !(query&&[candidate.road,candidate.lot].some(a=>jusoComparisonKey(a)===jusoComparisonKey(query))||
      own&&candidate.buildingId===own.buildingId))return {status:'ADDRESS_UNVERIFIED'};
  return {status:'MATCH',candidate};
}
// 승인된 지역 자료에서 이미 미확보로 분류된 상호만 남긴다. 위치 열은 받지 않는다.
export async function shopIndex(targets, records){
  const wanted=targets===null?null:new Set(targets.map(t=>key(normalizeShopName(nameOf(t),t.basicAddress))).filter(Boolean));
  const hits=new Map();
  if(!wanted||wanted.size)for await (const record of records){
    const id=key(recordName(record));
    if(!id||wanted&&!wanted.has(id))continue;
    if(!hits.has(id))hits.set(id,[]);
    const rows=hits.get(id);
    const {name,customerName,branch,road,lot,postal,buildingId,source,status}=record;
    rows.push({name:name??customerName,branch,road,lot,postal,buildingId,source,status});
  }
  return row=>hits.get(key(normalizeShopName(nameOf(row),row.basicAddress)))??[];
}
