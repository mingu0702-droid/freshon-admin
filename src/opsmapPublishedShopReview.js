import {postalLinkIndex,jusoComparisonKey} from './opsmapRecoverySearch.js';
import {shopIndex,prepareShopAddress,matchShop} from './opsmapShopRecovery.js';
import {syncDigest,syncHash} from './opsmapSyncGeneration.js';
import {OFFICIAL_BUSINESS_SOURCE} from './opsmapOfficialAddressLookup.js';
import {coordinateAddressHash} from './opsmap-abc/opsmapAutoCoordinates.js';
import {hasFixedCoordinatePoint} from './fixedStoreCoordinates.js';
import {DISPLAY_REPRESENTATIVE_POLICY,validRepresentative,representativeTypes} from './opsmapCoordinateRepresentative.js';

// 주소와 건물번호를 우편자료에 대조한 공공 상권자료만 사용한다. 장소 검색 좌표를 받지 않는다.
export function publishedRepresentative(data,link,query,customerCode,addressHash,at){
  if(data?.source!==OFFICIAL_BUSINESS_SOURCE||!syncHash(data.datasetSha256)||
     !Array.isArray(data.rows)||data.rows.length>(data.sharded===true?12000:1500)||!/^\d{4}-\d{2}-\d{2}$/.test(data.date))return null;
  const observedAt=data.date+'T00:00:00.000Z';
  if(!(Date.parse(observedAt)<=at)||new Date(observedAt).toISOString()!==observedAt)return null;
  if(!postalLinkIndex([link])(query,link.postal))return null;
  const rows=data.rows.filter(r=>r?.buildingId===link.buildingId);
  if(!rows.length||rows.some(r=>typeof r.lat!=='number'||typeof r.lng!=='number'||!hasFixedCoordinatePoint(r)||
      r.postal!==link.postal||jusoComparisonKey(r.road)!==jusoComparisonKey(link.road)||
      jusoComparisonKey(r.lot)!==jusoComparisonKey(link.lot)))return null;
  const p=observedMedoid(rows);
  if(!p)return null;
  return addressPoint(data,link,query,customerCode,addressHash,at,observedAt,p,'BUILDING:'+link.buildingId);
}

// 공식 우편자료의 동일 필지에 여러 건물이 있어도 등록주소와 지번이 모두 일치하는 관측점만 사용한다.
export function publishedParcel(catalog,row,at){
  const data=catalog.shopEvidence;
  if(!catalog.parcelLinks||data?.source!==OFFICIAL_BUSINESS_SOURCE||!syncHash(data.datasetSha256)||
    !Array.isArray(data.rows)||data.rows.length>12000||!/^\d{4}-\d{2}-\d{2}$/.test(data.date))return null;
  const observedAt=data.date+'T00:00:00.000Z';
  if(!(Date.parse(observedAt)<=at)||new Date(observedAt).toISOString()!==observedAt)return null;
  const a=prepareShopAddress(row.basicAddress,row.postalCode);
  if(a.postalConflict||a.requiresBuildingProof||a.queries.length!==1)return null;
  const query=a.queries[0],links=catalog.parcelLinks(query)??[],link=links[0];
  if(!link||links.length>1500||!/^\d{10}[12](?!0000)\d{8}$/.test(link.pnu)||a.postcode&&a.postcode!==link.postal)return null;
  const number=link.lot.match(/(?:^|\s)(산)?\s*(\d{1,4})(?:-(\d{1,4}))?$/);
  if(!number||link.pnu.slice(10)!==(number[1]?'2':'1')+number[2].padStart(4,'0')+(number[3]??'0').padStart(4,'0'))return null;
  const same=r=>r.pnu===link.pnu&&r.postal===link.postal&&
    jusoComparisonKey(r.road)===jusoComparisonKey(link.road)&&jusoComparisonKey(r.lot)===jusoComparisonKey(link.lot);
  if(!links.every(r=>same(r)&&postalLinkIndex([r])(query,r.postal)))return null;
  const ids=new Set(links.map(r=>r.buildingId));
  const rows=data.rows.filter(r=>r.pnu===link.pnu||ids.has(r.buildingId));
  if(!rows.length||!rows.every(r=>same(r)&&(!r.buildingId||ids.has(r.buildingId))&&
    typeof r.lat==='number'&&typeof r.lng==='number'&&hasFixedCoordinatePoint(r)))return null;
  const p=observedMedoid(rows);
  return p?addressPoint(data,link,query,row.customerCode,coordinateAddressHash(row.basicAddress),at,observedAt,p,'PNU:'+link.pnu):null;
}

function addressPoint(data,link,query,customerCode,addressHash,at,observedAt,p,identifier){
  const point={customerCode,addressHash,lat:p.lat,lng:p.lng,...representativeTypes.ADDRESS,
    evidenceSource:'OFFICIAL_ADDRESS_DATA',sourceDataset:data.source,sourceDatasetSha256:data.datasetSha256,
    observedAt,verifiedAt:new Date(at).toISOString(),evidenceSha256:syncDigest([data.datasetSha256,addressHash,link,p.lat,p.lng]),
    representative:{kind:'ADDRESS',identifier,normalizedAddress:query,
      normalizedAddressHash:coordinateAddressHash(query),license:'PUBLIC_DATA_UNRESTRICTED',
      sourceCrs:'EPSG:4326',policy:DISPLAY_REPRESENTATIVE_POLICY}};
  return validRepresentative(point)?point:null;
}

// 실제 관측점 가운데 다른 점까지의 거리 합이 가장 작은 점을 고른다.
// 지점 수가 지나치게 많거나 한 쌍이라도 10m를 넘으면 외부 검증으로 넘긴다.
export function observedMedoid(rows){
  const pts=[...new Map(rows.map(p=>[[p.lat,p.lng].join(','),p])).values()]
    .sort((a,b)=>a.lat-b.lat||a.lng-b.lng);
  if(!pts.length||pts.length>128)return null;
  const sums=new Float64Array(pts.length);
  for(let i=0;i<pts.length;i++)for(let j=0;j<i;j++){
    const a=pts[i],b=pts[j];
    const d=Math.hypot((a.lat-b.lat)*111195,(a.lng-b.lng)*111195*Math.cos((a.lat+b.lat)*Math.PI/360));
    if(!Number.isFinite(d)||d>10)return null;
    sums[i]+=d;sums[j]+=d;
  }
  return pts[sums.indexOf(Math.min(...sums))];
}

// 게시된 우편 색인의 도로명과 지번을 함께 사용한다. 가입·영업 상태 조회는 없다.
export function createPublishedShopReview({catalog,deadline,publishJuso,reviewJuso}){
  if(!catalog.addressLink||(!reviewJuso&&!catalog.shopEvidence&&!catalog.prepareForMissing))return;
  let localIndex;
  const source={
    version:syncDigest(['registered-postal-v2',catalog.shopVersion??null]),
    approvedForAddressUse:true,permanentEvidenceApproved:true,validThrough:deadline,
    async lookup(terms,row){
      const records=catalog.shopRecords??[];
      localIndex??=shopIndex(null,records);
      const hits=(await localIndex)(row);
      if(hits.length){
        const matched=matchShop(row,hits,catalog);
        if(matched.status==='MATCH'&&hits.length>1&&matched.candidate.buildingId){
          const subset=hits.filter(h=>matchShop(row,[h],catalog).candidate?.buildingId===matched.candidate.buildingId);
          if(subset.length)return subset;
        }
        return hits;
      }
      // 상호 색인이 비어 있어도 검증된 등록 원장과 공식 주소의 직접 대응은 유효하다.
      const input=prepareShopAddress(row.basicAddress,row.postalCode);
      if(input.postalConflict||input.requiresBuildingProof||input.queries.length!==1)return [];
      const query=input.queries[0];
      const link=catalog.addressLink(query,input.postcode);
      if(!link||!postalLinkIndex([link])(query,link.postal))return [];
      return [{source:'REGISTRY',name:row.customerName,...link}];
    }
  };
  function refresh(next){
    catalog=next;localIndex=null;
    source.version=syncDigest(['registered-postal-v3',catalog.shopVersion??null]);
    source.validThrough=Math.min(deadline,catalog.shopValidThrough??deadline);
  }
  refresh(catalog);
  function canResolveLocally(row){
    if(!catalog.shopEvidence||!row)return false;
    if(publishedParcel(catalog,row,Date.now()))return true;
    const a=prepareShopAddress(row.basicAddress,row.postalCode);
    if(a.postalConflict||a.requiresBuildingProof||a.queries.length!==1)return false;
    const link=catalog.addressLink(a.queries[0],a.postcode);
    return !!link&&!!publishedRepresentative(catalog.shopEvidence,link,a.queries[0],row.customerCode,
      coordinateAddressHash(row.basicAddress),Date.now());
  }
  return {source,deadline,publishJuso,jusoBudgetProtected:true,reviewJuso,refresh,canResolveLocally};
}
