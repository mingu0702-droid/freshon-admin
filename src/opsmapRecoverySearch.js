import {officialAddressKey} from './opsmapOfficialAddressLookup.js';
import {ministryConflict} from './opsmapCoordinateFollowup.js';
import {prepareRecoveryCoordinateAddress} from './coordinateLookupOutcome.js';
import {coordinateAddressHash} from './opsmap-abc/opsmapAutoCoordinates.js';

export function jusoComparisonKey(address) {
  const key=officialAddressKey(address);
  if (!key) return null;
  return key.replace(/^전남광주(?:통합특별시)?(?=(?:동|서|남|북|광산)구)/,'광주광역시')
    .replace(/^전남광주(?:통합특별시)?(?=(?:목포|여수|순천|나주|광양)시|(?:담양|곡성|구례|고흥|보성|화순|장흥|강진|해남|영암|무안|함평|영광|장성|완도|진도|신안)군)/,'전라남도')
    .replace(/(\d)[.ㆍ](?=\d)/g,'$1·');
}

const provinces=new Map(Object.entries({
  서울:'서울특별시',서울시:'서울특별시',인천:'인천광역시',부산:'부산광역시',대전:'대전광역시',
  대구:'대구광역시',울산:'울산광역시',세종:'세종특별자치시',강원:'강원특별자치도',강원도:'강원특별자치도',
  경기:'경기도',충북:'충청북도',충남:'충청남도',전북:'전북특별자치도',전라북도:'전북특별자치도',
  경북:'경상북도',경남:'경상남도',제주:'제주특별자치도',제주도:'제주특별자치도'
}));
function modern(query) {
  const [first,...rest]=query.split(' ');
  const updated=['전남','전라남도','광주','광주광역시','전남광주'].includes(first)?
    '전남광주통합특별시':provinces.get(first);
  const value=updated&&[updated,...rest].join(' ');
  return value&&jusoComparisonKey(value)===jusoComparisonKey(query)?value:query;
}

// 관할 분리는 우편번호와 건물 식별자가 검증된 공공 색인에서만 허용한다.
export function priorDistrict(key) {
  return key?.replace(/^인천광역시(?:검단구|서해구)/,'인천광역시서구')
    .replace(/^인천광역시영종구/,'인천광역시중구')
    .replace(/^경기도화성시(?:만세구|효행구|병점구|동탄구)/,'경기도화성시');
}
export function postalLinkIndex(rows=[]) {
  if(!Array.isArray(rows)||rows.length>1500)throw Error('SEARCH_LINK_SCHEMA');
  const byQuery=new Map(),unique=new Map();
  for(const entry of rows){
    const {road,lot,postal,buildingId}=entry??{};
    if(!/^\d{5}$/.test(postal)||!/^(?!0{25})\d{25}$/.test(buildingId)||
        ![road,lot].every((q,i)=>typeof q==='string'&&q.length<=150&&/^[가-힣0-9·. -]+\d$/.test(q)&&
          prepareRecoveryCoordinateAddress(q).addressKind===(i?'LOT':'ROAD')&&officialAddressKey(q))||
        road.split(' ').slice(0,2).join(' ')!==lot.split(' ').slice(0,2).join(' '))throw Error('SEARCH_LINK_ROW');
    const link=Object.freeze({road,lot,postal,buildingId});
    for(const address of [road,lot]){
      const key=jusoComparisonKey(address);
      for(const alias of new Set([key,priorDistrict(key)])){
        unique.set(alias,!unique.has(alias)||unique.get(alias)===postal?postal:null);
        const id=alias+'|'+postal,old=byQuery.get(id);
        // 한 주소에 두 건물 또는 다른 지번이 있으면 전환 근거로 쓸 수 없다.
        byQuery.set(id,!byQuery.has(id)||old&&old.buildingId===buildingId&&old.road===road&&old.lot===lot?link:null);
      }
    }
  }
  return (address,postal)=>{
    const key=jusoComparisonKey(address);
    const zip=postal==null||postal===''?unique.get(key):postal;
    return zip?byQuery.get(key+'|'+zip)??null:null;
  };
}

export function recoverySearchPlan(prepared,postal,verifiedLotAddress,addressLink){
  const {query,addressKind}=prepared,road=addressKind==='ROAD';
  const key=jusoComparisonKey(query);
  const alternate=prepareRecoveryCoordinateAddress(verifiedLotAddress||'');
  const supplied=alternate.addressKind==='LOT'?alternate.query:null;
  const canonical=road?addressLink?.road:addressLink?.lot;
  const linkedKey=jusoComparisonKey(canonical);
  const link=addressLink?.postal===postal&&linkedKey&&(linkedKey===key||priorDistrict(linkedKey)===key)?addressLink:null;
  const conflict=Boolean(link&&supplied&&jusoComparisonKey(supplied)!==jusoComparisonKey(link.lot));
  const current=link&&!conflict?canonical:modern(query);
  const normalized=current.replace(/(\d)[.ㆍ](?=\d)/g,'$1·');
  const opposite=road?supplied||link?.lot:link?.road;
  const queries=new Map();
  function add(stage,value){
    if(!value||!officialAddressKey(value))return;
    const hash=coordinateAddressHash(value);
    if(hash&&!queries.has(hash))queries.set(hash,{stage,value,hash});
  }
  add('ORIGINAL',query);
  add('CURRENT',current);
  add('NORMALIZED',normalized);
  if(opposite)add('COUNTERPART',modern(opposite));
  // 상위 행정구역 생략은 관할이 남는 주소에만 사용한다. 결과는 전체 주소로 판정한다.
  if(/^(?:\S+도|전남광주통합특별시|\S+광역시|서울특별시) \S+[시군구] .+/.test(normalized))
    add('DISTRICT',normalized.slice(normalized.indexOf(' ')+1));
  return {queries:[...queries.values()],link,conflict,expected:link?linkedKey:key,lotKey:jusoComparisonKey(supplied),
    geoRoad:conflict?null:link?.road||(road?normalized:null)};
}

// 공공 색인에서 유일하게 연결된 현행 주소 또는 반대 주소 유형만 허용한다.
// 시도 생략, 띄어쓰기, 숫자 도로명 구두점 차이는 새 증빙이 아니다.
export function officialSearchOptions(prepared,postal,addressLink,verifiedLotAddress){
  if(!addressLink||!prepared?.query||!/^\d{5}$/.test(postal))return [];
  let verified;
  try{verified=postalLinkIndex([addressLink])(prepared.query,postal);}catch{return [];}
  if(!verified)return [];
  const {queries,link,conflict}=recoverySearchPlan(prepared,postal,verifiedLotAddress,verified);
  if(conflict||!link)return [];
  const original=officialAddressKey(prepared.query).replace(/[.ㆍ]/g,'·');
  const scopeHash=coordinateAddressHash('juso-official:'+postal+':'+link.buildingId);
  const other=prepared.addressKind==='ROAD'?link.lot:link.road;
  return queries.filter(q=>q.stage==='CURRENT'?
    officialAddressKey(q.value).replace(/[.ㆍ]/g,'·')!==original:
    q.stage==='COUNTERPART'&&jusoComparisonKey(q.value)===jusoComparisonKey(other))
    .map(q=>({...q,buildingId:link.buildingId,scopeHash}));
}

export function newOfficialSearch({address,postcode,addressLink,previous,lastAttempts={},now,
  registeredHash=coordinateAddressHash(address),verifiedLotAddress}){
  if(!previous||!registeredHash||previous.addressHash!==registeredHash||!lastAttempts||
      !Number.isSafeInteger(now)||!Number.isSafeInteger(previous.attemptedAt)||previous.attemptedAt>now)return null;
  const held=previous.status==='REVIEW_SAVED'&&previous.candidate?.source==='openaddresses'&&
    previous.candidateRecheckedAt==null;
  if(!held&&(previous.candidate||previous.status!=='FAILURE_RECORDED'))return null;
  if(previous.checked&&!Array.isArray(previous.checked))return null;
  const prior=previous.checked?.find(x=>x?.provider==='juso');
  const cooldown=prior?.status==='QUOTA_UNAVAILABLE'&&prior.reason==='SAME_ADDRESS_COOLDOWN';
  if(previous.retryNotBefore>now&&!cooldown)return null;
  if(prior?.status==='QUOTA_BLOCKED'||prior?.status==='QUOTA_UNAVAILABLE'&&!cooldown)return null;
  if(!held&&!cooldown&&!['NO_RESULT','BUILDING_UNVERIFIED','NON_UNIQUE_RESULT','COORDINATE_IDENTITY_UNVERIFIED']
    .includes(prior?.status))return null;
  if(ministryConflict(prior))return null;
  const attempts=previous.jusoAttempts??[];
  if(!Array.isArray(attempts)||attempts.some(a=>!/^[a-f0-9]{64}$/.test(a?.addressHash)))return null;
  const options=officialSearchOptions(prepareRecoveryCoordinateAddress(address),postcode,addressLink,verifiedLotAddress);
  return options.find(q=>!Object.hasOwn(lastAttempts,q.scopeHash)&&!Object.hasOwn(lastAttempts,q.hash)&&
    !attempts.some(a=>a.addressHash===q.hash))??null;
}
