import {postalLinkIndex,jusoComparisonKey} from './opsmapRecoverySearch.js';
import {prepareFreshonLogisticsAddress} from './freshonLogisticsAddress.js';
import {shopIndex} from './opsmapShopRecovery.js';
import {syncDigest,syncHash} from './opsmapSyncGeneration.js';
import {OFFICIAL_BUSINESS_SOURCE} from './opsmapOfficialAddressLookup.js';
import {coordinateAddressHash} from './opsmap-abc/opsmapAutoCoordinates.js';
import {hasFixedCoordinatePoint} from './fixedStoreCoordinates.js';
import {DISPLAY_REPRESENTATIVE_POLICY,validRepresentative,representativeTypes} from './opsmapCoordinateRepresentative.js';

// 주소와 건물번호를 우편자료에 대조한 공공 상권자료만 사용한다. 장소 검색 좌표를 받지 않는다.
export function publishedRepresentative(data,link,query,customerCode,addressHash,at){
  if(data?.source!==OFFICIAL_BUSINESS_SOURCE||!syncHash(data.datasetSha256)||
     !Array.isArray(data.rows)||data.rows.length>1500||!/^\d{4}-\d{2}-\d{2}$/.test(data.date))return null;
  const observedAt=data.date+'T00:00:00.000Z';
  if(!(Date.parse(observedAt)<=at)||new Date(observedAt).toISOString()!==observedAt)return null;
  if(!postalLinkIndex([link])(query,link.postal))return null;
  const rows=data.rows.filter(r=>r?.buildingId===link.buildingId);
  const p=rows[0];
  if(!p||typeof p.lat!=='number'||typeof p.lng!=='number'||!hasFixedCoordinatePoint(p)||
      rows.some(r=>r.lat!==p.lat||r.lng!==p.lng||r.postal!==link.postal||
      jusoComparisonKey(r.road)!==jusoComparisonKey(link.road)||jusoComparisonKey(r.lot)!==jusoComparisonKey(link.lot)))return null;
  const point={customerCode,addressHash,lat:p.lat,lng:p.lng,...representativeTypes.ADDRESS,
    evidenceSource:'OFFICIAL_ADDRESS_DATA',sourceDataset:data.source,sourceDatasetSha256:data.datasetSha256,
    observedAt,verifiedAt:new Date(at).toISOString(),evidenceSha256:syncDigest([data.datasetSha256,addressHash,link,p.lat,p.lng]),
    representative:{kind:'ADDRESS',identifier:'BUILDING:'+link.buildingId,normalizedAddress:query,
      normalizedAddressHash:coordinateAddressHash(query),license:'PUBLIC_DATA_UNRESTRICTED',
      sourceCrs:'EPSG:4326',policy:DISPLAY_REPRESENTATIVE_POLICY}};
  return validRepresentative(point)?point:null;
}

// 게시된 우편 색인의 도로명과 지번을 함께 사용한다. 가입·영업 상태 조회는 없다.
export function createPublishedShopReview({catalog,deadline,publishJuso,reviewJuso}){
  if(!catalog.addressLink||(!reviewJuso&&!catalog.shopEvidence))return;
  let localIndex;
  const source={
    version:syncDigest(['registered-postal-v2',catalog.shopVersion??null]),
    approvedForAddressUse:true,permanentEvidenceApproved:true,validThrough:deadline,
    async lookup(terms,row){
      const records=catalog.shopRecords??[];
      localIndex??=shopIndex(null,records);
      const hits=(await localIndex)(row);
      if(hits.length>100)return hits;
      if(hits.length){
        // 복수 상호 중 등록주소 자체로 한 곳만 특정되는 경우에 한정한다.
        const own=catalog.addressLink(row.basicAddress,row.postalCode);
        if(hits.length>1&&own){
          const direct=hits.filter(h=>jusoComparisonKey(h.road)===jusoComparisonKey(own.road));
          if(direct.length===1&&hits.every(h=>h.road&&jusoComparisonKey(h.road)))return direct;
        }
        return hits;
      }
      // 상호 색인이 비어 있어도 검증된 등록 원장과 공식 주소의 직접 대응은 유효하다.
      const input=prepareFreshonLogisticsAddress(row.basicAddress,row.postalCode);
      if(input.postalConflict||input.requiresBuildingProof||input.queries.length!==1)return [];
      const query=input.queries[0];
      const link=catalog.addressLink(query,input.postcode);
      if(!link||!postalLinkIndex([link])(query,link.postal))return [];
      return [{source:'REGISTRY',name:row.customerName,...link}];
    }
  };
  return {source,deadline,publishJuso,jusoBudgetProtected:true,reviewJuso};
}
