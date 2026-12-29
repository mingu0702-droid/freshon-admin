import {externalCoordinateAddress} from './opsmap-abc/opsmapAutoCoordinates.js';
import {normalizeNumberedRoad} from './opsmapOfficialAddressLookup.js';

const provinces = '서울(?:특별시|시)?|부산(?:광역시)?|대구(?:광역시)?|인천(?:광역시)?|광주(?:광역시)?|대전(?:광역시)?|울산(?:광역시)?|세종(?:특별자치시)?|경기(?:도)?|강원(?:특별자치도|도)?|충청[남북]도|충[남북]|전(?:라[남북]도|북특별자치도|[남북])|경상[남북]도|경[남북]|제주(?:특별자치도|도)?';
const postalPrefix = new RegExp('^\\(?([0-9]{3}-?[0-9]{2})\\)?\\s*(?=(?:'+provinces+')\\s)');
const building = /^([가-힣0-9·. ]+?(?:대로|로|길))\s*(지하\s*)?(\d+(?:-\d+)?)(?=$|[층호\s,(\[])(.*)$/;
const parcel = /^([가-힣0-9·. ]+?(?:동\d+가|동|리|가|읍|면))\s*(산\s*)?(\d+(?:-\d+)?)(.*)$/;

export function prepareFreshonLogisticsAddress(address, postalCode, detailAddress) {
  const clean = typeof address==='string' ? address.normalize('NFKC').trim().replace(/[ \t]+/g,' ')
    .replace(/(\d)\s*[-‐‑‒–—−]\s*(?=\d)/g,'$1-') : '';
  const withPostal = clean.replace(/^\[(\d{3}-?\d{2})\]\s*/,'($1) ');
  const prefix = withPostal.match(postalPrefix);
  const supplied = String(postalCode??'').trim().replace(/^(\d{3})-(\d{2})$/,'$1$2');
  const embedded = prefix?.[1].replace('-','');
  const postcode = /^\d{5}$/.test(supplied) ? supplied : embedded ?? null;
  const postalConflict = Boolean(embedded && postcode!==embedded);
  // 지상 건물의 지하층과 도로명에 부여된 지하 건물번호는 서로 다른 주소다.
  // 정규화한 검색 문자열만 외부 조회에 사용하고 원문과 고객 주소 해시는 보존한다.
  const text = (prefix ? withPostal.slice(prefix[0].length) : withPostal)
    .replace(/(대로|로|길)\s*지\s*하\s*(?=\d)/,'$1 지하 ')
    .replace(/(\d)(?=지하\s*\d+층)/g,'$1 ')
    .replace(/(\d)번지\s*(?:의|-)\s*(\d+)(?=$|[\s,(\[])/g,'$1-$2')
    .replace(/^(세종특별자치시|[가-힣]+(?:도|시))\s*,\s*(?=[가-힣])/,'$1 ');
  const road = normalizeNumberedRoad(text).match(building);
  const parts = road ?? text.match(parcel);
  if (!parts || /[\r\n\x00-\x08\x0b-\x1f]/.test(text)) return {addressKind:null,postcode,postalConflict,queries:[]};
  const [, street, qualifier='', number, tail] = parts;
  // 여러 명시적 번호 중 첫 번째만 고르거나 끊어진 부번을 무시하지 않는다.
  if (/^\s*[/~+&-]\s*(?:\d|$)/.test(tail)||/^\s*번지\s*(?:의|-)/.test(tail))
    return {addressKind:null,postcode,postalConflict,queries:[]};
  const base = street.trim()+' '+(qualifier ? qualifier.trim()+' ' : '');
  const addressKind = road ? 'ROAD' : 'LOT';
  // A number directly followed by a floor/unit marker is ambiguous. A public building
  // index must corroborate a unique alternative before using it as a search address.
  const marker=tail.match(/^(층|호)(?=$|[\s,(\[])/)?.[1];
  if (marker) {
    const unit=typeof detailAddress==='string' && detailAddress.normalize('NFKC').trim()
      .match(/^(?:지하\s*)?(\d{1,4})\s*(층|호)(?=$|[\s,(\[])/);
    const confirmed=unit&&unit[2]===marker&&number.endsWith(unit[1])&&number.length>unit[1].length&&
      /\d/.test(number.at(-unit[1].length-1));
    if (confirmed) {
      const query=externalCoordinateAddress(base+number.slice(0,-unit[1].length));
      return {addressKind,postcode,postalConflict,queries:query ? [query] : []};
    }
    const queries=[];
    for (const width of [1,2]) {
      if (number.length<=width || !/^\d$/.test(number.at(-width-1))) continue;
      const suffix=number.slice(-width);
      if (!/^[1-9]\d?$/.test(suffix) || tail.startsWith('층') && Number(suffix)>20) continue;
      const candidate=externalCoordinateAddress(base+number.slice(0,-width));
      if (candidate) queries.push(candidate);
    }
    return {addressKind,postcode,postalConflict,queries,requiresBuildingProof:true};
  }
  if (tail && !(addressKind==='LOT' ? /^(?:번지(?=$|[\s,(\[])|[\s,(\[])/ : /^[\s,(\[]/).test(tail))
    return {addressKind,postcode,postalConflict,queries:[]};
  const query=externalCoordinateAddress(base+number);
  return {addressKind,postcode,postalConflict,queries:query ? [query] : []};
}

export function deterministicFreshonSearchAddress(address) {
  const parsed=prepareFreshonLogisticsAddress(address);
  return !parsed.requiresBuildingProof&&!parsed.postalConflict&&parsed.queries.length===1 ? parsed.queries[0] : null;
}
