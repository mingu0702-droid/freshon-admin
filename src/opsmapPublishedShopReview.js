import {postalLinkIndex,jusoComparisonKey} from './opsmapRecoverySearch.js';
import {shopIndex,prepareShopAddress,matchShop} from './opsmapShopRecovery.js';
import {syncDigest,syncHash} from './opsmapSyncGeneration.js';
import {OFFICIAL_ADDRESS_COORDINATE_API,OFFICIAL_BUSINESS_SOURCE} from './opsmapOfficialAddressLookup.js';
import {coordinateAddressHash} from './opsmap-abc/opsmapAutoCoordinates.js';
import {hasFixedCoordinatePoint} from './fixedStoreCoordinates.js';
import {DISPLAY_REPRESENTATIVE_POLICY,validRepresentative,representativeTypes} from './opsmapCoordinateRepresentative.js';
import {approvedUndergroundNames,requiresUndergroundProof} from './opsmapUndergroundNames.js';

const isSame=(a,b)=>Boolean(jusoComparisonKey(a))&&jusoComparisonKey(a)===jusoComparisonKey(b);
export function verifiedPoint(result,link){
  const p=result?.candidate;
  return result?.status==='REVIEW_ONLY'&&p?.source==='juso'&&p.sourceUrl===OFFICIAL_ADDRESS_COORDINATE_API&&
    p.measurementKind==='BUILDING_ENTRANCE'&&p.buildingId===link.buildingId&&
    isSame(p.canonicalRoad,link.road)&&isSame(p.canonicalLot,link.lot)&&
    typeof p.lat==='number'&&typeof p.lng==='number'&&hasFixedCoordinatePoint(p);
}

// 이전 승인 묶음에서 보관한 정부 응답은 상호 검색과 분리한다. 주소 변경과 건물 충돌은 허용하지 않는다.
export function governmentProof(catalog,row,at){
  if(!catalog.government?.length||requiresUndergroundProof(row))return null;
  const input=prepareShopAddress(row.basicAddress,row.postalCode);
  if(input.postalConflict||input.requiresBuildingProof||input.queries.length!==1)return null;
  const query=input.queries[0],link=catalog.addressLink?.(query,input.postcode);
  if(!link||!postalLinkIndex([link])(query,link.postal))return null;
  const found=catalog.government.filter(p=>p.buildingId===link.buildingId);
  if(found.length!==1)return null;
  const p=found[0];
  if(p.sourceCrs!=='EPSG:5179'||p.license!=='공공데이터 제공 조건'||!Number.isSafeInteger(p.observedAt)||
    p.observedAt<=0||p.observedAt>at||!verifiedPoint({status:'REVIEW_ONLY',candidate:p},link))return null;
  const addressHash=coordinateAddressHash(row.basicAddress);
  const evidenceSha256=syncDigest([addressHash,link,p,catalog.shopVersion]);
  return {customerCode:row.customerCode,addressHash,lat:p.lat,lng:p.lng,coordinateSource:'BUILDING_VERIFIED',
    coordinateAccuracy:'BUILDING',evidenceSource:'OFFICIAL_ADDRESS_DATA',measurementKind:'BUILDING_LOCATION',
    observedAt:new Date(p.observedAt).toISOString(),verifiedAt:new Date(at).toISOString(),evidenceSha256,
    sourceDataset:OFFICIAL_ADDRESS_COORDINATE_API,sourceDatasetSha256:evidenceSha256};
}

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
  if(requiresUndergroundProof(row)){
    if(!data.underground||links.length||catalog.addressLink?.(query)||data.underground.blocked(query))return null;
    return undergroundPoint(data,row,a,at,observedAt);
  }
  if(!link||links.length>1500||!/^\d{10}[12](?!0000)\d{8}$/.test(link.pnu)||a.postcode&&a.postcode!==link.postal)return null;
  if(isSame(query,link.road)){
    const expected=new Map(links.map(l=>[l.buildingId,l.pnu]));
    if(data.rows.some(p=>expected.has(p.buildingId)&&p.pnu!==expected.get(p.buildingId)))
      return relatedRoadPoint(catalog,row,at,data,observedAt,query,links,a.postcode);
  }
  const number=link.lot.match(/(?:^|\s)(산)?\s*(\d{1,4})(?:-(\d{1,4}))?$/);
  if(!number||link.pnu.slice(10)!==(number[1]?'2':'1')+number[2].padStart(4,'0')+(number[3]??'0').padStart(4,'0'))return null;
  const sameParcel=r=>r.pnu===link.pnu&&r.postal===link.postal&&jusoComparisonKey(r.lot)===jusoComparisonKey(link.lot);
  // 지번 검색의 경우 한 필지의 서로 다른 공식 도로명도 각각 우편 원장에서 입증해야 한다.
  if(!links.every(r=>sameParcel(r)&&postalLinkIndex([r])(query,r.postal)))return null;
  const buildings=new Map();
  for(const r of links){
    const road=jusoComparisonKey(r.road);
    if(!road||buildings.has(r.buildingId)&&buildings.get(r.buildingId)!==road)return null;
    buildings.set(r.buildingId,road);
  }
  // 동일 건물번호로 다른 필지가 섞인 경우 그 행의 위치를 쓰지 않는다.
  // 동일 필지·동일 건물에서 우편번호나 도로명이 충돌하면 전체 보류한다.
  const rows=[];
  for(const r of data.rows){
    if(!buildings.has(r.buildingId))continue;
    if(r.pnu!==link.pnu){
      if(jusoComparisonKey(r.lot)===jusoComparisonKey(link.lot))return null;
      continue;
    }
    rows.push(r);
  }
  if(!rows.length||!rows.every(r=>sameParcel(r)&&buildings.get(r.buildingId)===jusoComparisonKey(r.road)&&
    typeof r.lat==='number'&&typeof r.lng==='number'&&hasFixedCoordinatePoint(r)))return null;
  const p=observedMedoid(rows)??dominantObservation(rows,buildings,query,link);
  return p?addressPoint(data,link,query,row.customerCode,coordinateAddressHash(row.basicAddress),at,observedAt,p,'PNU:'+link.pnu):null;
}


// 지하 표기가 생략된 상가에 한정한다. 도로명만 같거나 건물명이 없으면 적용하지 않는다.
function undergroundPoint(data,row,input,at,observedAt){
  const raw=row.basicAddress.normalize('NFKC').trim().replace(/\s+/g,' ');
  const m=raw.match(/^(.+?(?:대로|로|길)) (\d+(?:-\d+)?)\s*\(([^,()]+),\s*([^,()]+지하도상가)\)$/u);
  if(!m||input.addressKind!=='ROAD'||!isSame(input.queries[0],m[1]+' '+m[2]))return null;
  const u=data.underground,canonical=m[1]+' 지하 '+m[2];
  const candidates=u.links.filter(r=>isSame(canonical,r.road));
  if(candidates.length!==1)return null;
  const link=candidates[0];
  if(!syncHash(u.postalHash)||!approvedUndergroundNames.has(syncDigest([u.postalHash,data.datasetSha256,link.buildingId,m[4]]))||
     !validLot(link)||!link.buildingId.startsWith(link.pnu)||link.lot.split(' ').at(-2)!==m[3]||
     (row.postalCode&&!input.postcode)||(input.postcode&&input.postcode!==link.postal)||
     !postalLinkIndex([link])(canonical,link.postal))return null;
  const pts=u.rows.filter(p=>p.buildingId===link.buildingId);
  if(!pts.length||pts.some(p=>p.pnu!==link.pnu||p.postal!==link.postal||!isSame(p.lot,link.lot)||
      !(isSame(p.road,link.road)||isSame(p.road,input.queries[0]))||!syncHash(p.observation)||
      !Number.isFinite(p.lat)||!Number.isFinite(p.lng)||!hasFixedCoordinatePoint(p)))return null;
  const p=dominantObservation(pts,new Map([[link.buildingId,jusoComparisonKey(link.road)]]),link.road,link);
  if(!p)return null;
  return addressPoint(data,{...link,postalHash:u.postalHash},link.road,row.customerCode,
    coordinateAddressHash(row.basicAddress),at,observedAt,p,'BUILDING:'+link.buildingId);
}

// 등록 도로명의 대표 위치 전용. 관련 지번은 도로명 검색과 별도의 근거로 확인한다.
function relatedRoadPoint(catalog,row,at,data,observedAt,query,links,postal){
  if(!postal||!links.length||links.length>1500||!links.every(l=>l.postal===postal&&
    isSame(query,l.road)&&postalLinkIndex([l])(query,postal)&&validLot(l)&&l.buildingId.startsWith(l.pnu)))return null;
  const buildings=new Map(links.map(l=>[l.buildingId,l]));
  if(buildings.size!==links.length)return null;
  const hits=data.rows.filter(p=>buildings.has(p.buildingId));
  if(!hits.length)return null;
  const proofs=[];
  for(const p of hits){
    const base=buildings.get(p.buildingId);
    if(!hasFixedCoordinatePoint(p)||typeof p.lat!=='number'||typeof p.lng!=='number'||
      !isSame(base.road,p.road)||p.postal!==postal||!validLot(p)||
      p.pnu.slice(0,10)!==base.pnu.slice(0,10)||!isSame(p.lot.replace(/\d+(?:-\d+)?$/,'1'),base.lot.replace(/\d+(?:-\d+)?$/,'1')))return null;
    if(p.pnu===base.pnu){if(!isSame(p.lot,base.lot))return null;continue;}
    const related=links.some(l=>l.pnu===p.pnu&&isSame(l.lot,p.lot));
    const proof=related?'POSTAL':catalog.confirmedParcelRelation?.(base,p);
    if(!related&&!['OFFICIAL_RELATED_LOT','USER_VERIFIED_LINK'].includes(proof))return null;
    proofs.push([p.buildingId,p.pnu,p.lot,proof]);
  }
  if(!proofs.length)return null;
  const point=observedMedoid(hits);
  if(!point)return null;
  const base=buildings.get(point.buildingId);
  return addressPoint(data,{...base,related:proofs},query,row.customerCode,coordinateAddressHash(row.basicAddress),
    at,observedAt,point,'BUILDING:'+point.buildingId);
}
function validLot(r){
  const n=r.lot?.match(/(?:^|\s)(산)?\s*(\d{1,4})(?:-(\d{1,4}))?$/);
  return !!n&&/^\d{10}[12](?!0000)\d{8}$/.test(r.pnu)&&
    r.pnu.slice(10)===(n[1]?'2':'1')+n[2].padStart(4,'0')+(n[3]??'0').padStart(4,'0');
}

// 공식 주소 대조를 마친 행만 사용한다. 한 상권 식별자가 여러 행에 있어도 한 표다.
function dominantObservation(rows,buildings,query,link){
  const seen=new Map(),sites=new Map();
  for(const r of rows){
    if(!syncHash(r.observation))return null;
    const id=JSON.stringify([r.buildingId,r.lat,r.lng]);
    if(seen.has(r.observation)&&seen.get(r.observation)!==id)return null;
    seen.set(r.observation,id);
    if(!sites.has(id))sites.set(id,{row:r,votes:new Set()});
    sites.get(id).votes.add(r.observation);
    if(sites.size>128)return null;
  }
  // 도로명 혼재 시 지번 자체가 등록주소이고 모든 건물이 관측된 경우에만 필지 표시점을 검토한다.
  if(new Set(buildings.values()).size>1&&(!isSame(query,link.lot)||
      new Set(rows.map(r=>r.buildingId)).size!==buildings.size))return null;
  const candidates=new Map();
  for(const {row:a} of sites.values()){
    const cluster=[...sites.values()].filter(({row:b})=>a.buildingId===b.buildingId&&distance(a,b)<=10);
    const votes=cluster.reduce((n,p)=>n+p.votes.size,0);
    if(votes<3||votes*3<=seen.size*2)continue;
    // 다른 공식 건물에도 서로 다른 관측 위치가 밀집해 있으면 한쪽을 대표로 단정하지 않는다.
    const rivals=[...sites.values()].filter(({row:b})=>b.buildingId!==a.buildingId);
    if(rivals.some(({row:b},i)=>rivals.slice(i+1).some(({row:c})=>
      b.buildingId===c.buildingId&&distance(b,c)<=10)))return null;
    const p=observedMedoid(cluster.map(x=>x.row),cluster.map(x=>x.votes.size));
    if(p)candidates.set(JSON.stringify([p.buildingId,p.lat,p.lng]),p);
  }
  if(candidates.size===1)return candidates.values().next().value;
  return null;
}
function distance(a,b){
  return Math.hypot((a.lat-b.lat)*111195,(a.lng-b.lng)*111195*Math.cos((a.lat+b.lat)*Math.PI/360));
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
export function observedMedoid(rows,weights=null){
  const weight=weights?new Map(rows.map((p,i)=>[p,weights[i]])):null;
  const pts=[...new Map(rows.map(p=>[[p.lat,p.lng].join(','),p])).values()]
    .sort((a,b)=>a.lat-b.lat||a.lng-b.lng);
  if(!pts.length||pts.length>128)return null;
  const sums=new Float64Array(pts.length);
  for(let i=0;i<pts.length;i++)for(let j=0;j<i;j++){
    const a=pts[i],b=pts[j];
    const d=Math.hypot((a.lat-b.lat)*111195,(a.lng-b.lng)*111195*Math.cos((a.lat+b.lat)*Math.PI/360));
    if(!Number.isFinite(d)||d>10)return null;
    sums[i]+=d*(weight?.get(b)??1);sums[j]+=d*(weight?.get(a)??1);
  }
  return pts[sums.indexOf(Math.min(...sums))];
}

// 게시된 우편 색인의 도로명과 지번을 함께 사용한다. 가입·영업 상태 조회는 없다.
export function createPublishedShopReview({catalog,deadline,publishJuso,reviewJuso,relatedParcels}){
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
    if(relatedParcels&&catalog.parcelLinks)catalog.confirmedParcelRelation=relatedParcels.confirm;
    source.version=syncDigest(['registered-postal-v5',catalog.shopVersion??null]);
    source.validThrough=Math.min(deadline,catalog.shopValidThrough??deadline);
  }
  refresh(catalog);
  function canResolveLocally(row){
    if(!row)return false;
    if(governmentProof(catalog,row,Date.now()))return true;
    if(!catalog.shopEvidence)return false;
    if(publishedParcel(catalog,row,Date.now()))return true;
    if(requiresUndergroundProof(row))return false;
    const a=prepareShopAddress(row.basicAddress,row.postalCode);
    if(a.postalConflict||a.requiresBuildingProof||a.queries.length!==1)return false;
    const link=catalog.addressLink(a.queries[0],a.postcode);
    return !!link&&!!publishedRepresentative(catalog.shopEvidence,link,a.queries[0],row.customerCode,
      coordinateAddressHash(row.basicAddress),Date.now());
  }
  return {source,deadline,publishJuso,jusoBudgetProtected:true,reviewJuso,refresh,canResolveLocally};
}
