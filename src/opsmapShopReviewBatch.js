import {coordinateAddressHash} from './opsmap-abc/opsmapAutoCoordinates.js';
import {hasFixedCoordinatePoint,reviseFixedCoordinateLedger} from './fixedStoreCoordinates.js';
import {syncDigest,syncHash} from './opsmapSyncGeneration.js';
import {requiresUndergroundProof} from './opsmapUndergroundNames.js';
import {ministryConflict,recordProviderRecovery} from './opsmapCoordinateFollowup.js';
import {publishedRepresentative,publishedParcel,verifiedPoint,governmentProof} from './opsmapPublishedShopReview.js';
import {OFFICIAL_ADDRESS_COORDINATE_API} from './opsmapOfficialAddressLookup.js';
import {hasReviewRoom,reviewWriteBudget} from './opsmapReviewCapacity.js';
import {jusoComparisonKey,postalLinkIndex} from './opsmapRecoverySearch.js';
import {matchShop,shopSearchTerms,prepareShopAddress} from './opsmapShopRecovery.js';
import {explicitBuildingKeys} from './opsmapJusoCoordinateReview.js';

const day=86400000;
const isSame=(a,b)=>Boolean(jusoComparisonKey(a))&&jusoComparisonKey(a)===jusoComparisonKey(b);
const transient=new Set(['INDEX_UNAVAILABLE','PROVIDER_UNAVAILABLE','PROVIDER_TIMEOUT','QUOTA_UNAVAILABLE','QUOTA_BLOCKED']);
const eligibleReviews=new Set(['BUILDING_UNVERIFIED','NO_RESULT','NON_UNIQUE_RESULT','COORDINATE_IDENTITY_UNVERIFIED']);
const governmentStatus=new Set([...eligibleReviews,...transient,'INVALID_RESPONSE','ADDRESS_UNVERIFIED','PROVIDER_REJECTED']);
const pointAt=(ledger,code)=>ledger.records[code]?.at(-1)?.point;

export function unresolvedShop(target,state,manualCodes){
  const {row,addressHash,code}=target;
  if(!row||!['MISSING_REGISTRY_POINT','ADDRESS_CHANGED'].includes(target.reason)||row.lifecycle!=='ACTIVE'||
    row.customerCode!==code||coordinateAddressHash(row.basicAddress)!==addressHash||
    !row.lastDeliveryDate||row.manualProtected||manualCodes.has(code)||hasFixedCoordinatePoint(row)||
    row.coordinateSource==='MANUAL_PIN'||row.verifiedLocation?.addressHash===addressHash||
    row.coordinateStatus==='CONFLICT'||row.resolutionStatus==='ADDRESS_CHANGED_REVIEW_REQUIRED')return false;
  const {ledger,checkpoint:cp}=state;
  const point=pointAt(ledger,code);
  const job=cp?.jobs?.[code],review=cp?.providerReviews?.candidates?.[code];
  // 이 보완은 동일 주소의 미확보 건만 채운다. 기존 이력의 교체·승격은 금지한다.
  if(requiresUndergroundProof(row)&&(target.undergroundEligible!==true||target.reason!=='MISSING_REGISTRY_POINT'||row.addressChanged||
    row.reviewAddressChanged||row.historicalAddressMismatch||ledger.records[code]||review?.candidate||
    review?.addressHash&&review.addressHash!==addressHash||
    cp?.shopReviews?.[code]?.addressHash&&cp.shopReviews[code].addressHash!==addressHash))return false;
  if(cp?.bindings?.[code]!==addressHash||cp.archive?.allBindings?.[code]!==addressHash||
    job?.status!=='PENDING_OFFICIAL_COVERAGE'||!job.geoapifyPending||
    (review?.addressHash===addressHash&&(review.candidate||review.checked?.some(entry=>ministryConflict(entry)||
      entry.provider==='freshon'&&entry.status==='POSTCODE_MISMATCH')))||point?.addressHash===addressHash||
    point?.coordinateSource==='MANUAL_PIN'||ledger.records[code]&&!point)return false;
  return true;
}

function externalEligible(review,hash){
  if(review?.addressHash!==hash||review.status!=='FAILURE_RECORDED'||review.candidate)return false;
  const checked=review.checked??[];
  // 일시 장애·한도 보류·조회 생략을 주소 검색 실패로 바꾸지 않는다.
  return checked.some(x=>x.provider==='juso'&&eligibleReviews.has(x.status))&&
    checked.some(x=>x.provider==='geoapify'&&['ROAD_EVIDENCE_REQUIRED','NO_RESULT','BUILDING_UNVERIFIED',
      'MULTIPLE_BUILDINGS'].includes(x.status));
}

export function confirmAddress(row,match,catalog,delivery){
  const c=match.candidate;
  const postal=row.postalCode||c.postal||catalog.addressLink?.(c.road)?.postal;
  const current=prepareShopAddress(row.basicAddress,postal);
  if(current.postalConflict||current.queries.length!==1||current.requiresBuildingProof||!current.postcode)return null;
  const query=current.queries[0];
  const link=catalog.addressLink?.(c.road,current.postcode);
  if(!link||c.postal&&c.postal!==link.postal||!isSame(c.road,link.road)||c.lot&&!isSame(c.lot,link.lot)||
    c.buildingId&&c.buildingId!==link.buildingId)return null;
  let valid;
  try{valid=postalLinkIndex([link]);}catch{return null;}
  if(!valid(c.road,current.postcode))return null;
  // 잘못된 지번의 부번만으로 탈락시키지 않는다. 기존 주소나 같은 고객의 검증 배송지와 연결한다.
  const original=valid(query,current.postcode);
  const corroborated=delivery?.customerCode===row.customerCode&&delivery?.addressHash===coordinateAddressHash(row.basicAddress)&&
    delivery?.date===row.lastDeliveryDate&&delivery?.verified===true&&delivery.buildingId===link.buildingId;
  if(delivery?.conflict||delivery?.verified===true&&delivery.buildingId&&delivery.buildingId!==link.buildingId)return null;
  if(!original&&!corroborated)return null;
  const registeredLink=catalog.addressLink?.(query,current.postcode);
  if(registeredLink&&registeredLink.buildingId!==link.buildingId)return null;
  return {query,link,basis:original?'REGISTERED_ADDRESS':'DELIVERY_BUILDING'};
}

// 기존 작업자 잠금과 공급자 예약을 공유한다. 별도 예약·인증·시작 경로는 만들지 않는다.
// source.lookup은 승인된 지역 색인 전체 일치 결과만 반환한다. 원격 장소 호출은 연결하지 않는다.
export async function recoverUnlocatedShops({targets,manualCodes,store,catalog,registryVersion,dispatchVersion,
  evidenceVersion,reviewBacklog,now,shopReview:options}){
  const {source,reviewJuso,deadline,readDeliveryEvidence}=options;
  const version=source?.version;
  const summary={reviewed:0,indexSearches:0,governmentChecks:0,saved:0,reasons:{}};
  const count=status=>{summary.reasons[status]=(summary.reasons[status]??0)+1;};
  if(source?.approvedForAddressUse!==true||!syncHash(source.version)||typeof source.lookup!=='function'||
    !Number.isSafeInteger(deadline)||!Number.isSafeInteger(source.validThrough)||
    deadline<=now()||source.validThrough<now())return summary;
  const current=cp=>cp?.registryVersion===registryVersion&&cp.dispatchVersion===dispatchVersion&&cp.evidenceVersion===evidenceVersion;
  const start=await store.read();
  if(!current(start.checkpoint))return { ...summary, stale:true };
  // 외부 조회와 상호 대조는 기존 5건 유지. 직접 대응되는 로컬 필지는 한 번의 저장으로 병합한다.
  const writeBudget=reviewWriteBudget(start,catalog.parcelLinks?50:5);
  let general=0;
  let reserved=0;
  const memo=new Map(),proofs=new Map(),decisions=[];
  const ordered=[...targets.values()].sort((a,b)=>
    (start.checkpoint.shopReviews?.[a.code]?.at??0)-(start.checkpoint.shopReviews?.[b.code]?.at??0));
  for(const target of ordered){
    if(decisions.length>=writeBudget||now()>=deadline)break;
    if(general>=5&&(!catalog.parcelLinks||readDeliveryEvidence))break;
    const {row,addressHash,code}=target;
    if(!unresolvedShop(target,start,manualCodes)||!reviewBacklog&&!start.checkpoint.jobs[code].providerNewOrChanged)continue;
    if(!hasReviewRoom(start.checkpoint.shopReviews,code,reserved)){count('LIMIT');continue;}
    const ext=externalEligible(start.checkpoint.providerReviews?.candidates?.[code],addressHash);
    if(!ext&&!catalog.shopEvidence&&!catalog.government?.length)continue;
    const terms=shopSearchTerms(row);
    if(!terms.length&&!catalog.parcelLinks)continue;
    const queryKey=syncDigest([terms,addressHash,row.postalCode,source.version]);
    let delivery;
    try{delivery=await readDeliveryEvidence?.(code);}catch{delivery=null;}
    const key=syncDigest(['address-v3',catalog.parcelLinks?'parcel-v3':null,options.logicVersion??null,ext,options.publishJuso===true,source.permanentEvidenceApproved===true,queryKey,addressHash,delivery?.buildingId,delivery?.date,delivery?.verified,delivery?.conflict,
      catalog.evidenceRevision?.(row.basicAddress,row),target.deliveryReview]);
    const old=start.checkpoint.shopReviews?.[code];
    // 저장 이력보다 현재 원장의 실제 좌표를 우선한다.
    const previous=old?.status!=='SAVED'&&old?.key===key?old:null;
    const waiting=previous&&(!previous.nextAt||previous.nextAt>now()||previous.attempts>=3);
    // 기존 보류를 해제할 근거는 이번 회차의 독립 증빙과 검증된 대표점뿐이다. 추가 외부 호출은 하지 않는다.
    let proven;
    try{proven=waiting&&catalog.confirmedParcelRelation&&!delivery?.conflict&&!delivery?.buildingId&&
      (!target.deliveryReview||target.deliveryReview==='DELIVERY_ADDRESS_UNVERIFIED')&&
      options.publishJuso===true&&source.permanentEvidenceApproved===true&&publishedParcel(catalog,row,now());}catch{count('PARCEL_REVIEW_INVALID');continue;}
    if(waiting&&!proven)continue;
    const record={key,addressHash,at:now(),attempts:(previous?.attempts??0)+1,sourceVersion:source.version};
    const decision={target,record,old};
    if(!old)reserved++;
    decisions.push(decision);
    summary.reviewed++;
    try{
      const parcel=proven||!delivery?.conflict&&!delivery?.buildingId&&
        (!target.deliveryReview||target.deliveryReview==='DELIVERY_ADDRESS_UNVERIFIED')&&(governmentProof(catalog,row,now())||publishedParcel(catalog,row,now()));
      if(parcel){
        record.status='VERIFIED_PENDING';
        if(options.publishJuso===true&&source.permanentEvidenceApproved===true){
          decision.point=parcel;
          record.proof={basis:'REGISTERED_ADDRESS',sources:parcel.coordinateSource==='BUILDING_VERIFIED'?['JUSO']:['MARKET'],manual:false};
        }
        continue;
      }
      if(requiresUndergroundProof(row)){record.status='ADDRESS_LINK_REQUIRED';continue;}
      if(general>=5){
        decisions.pop();summary.reviewed--;if(!old)reserved--;continue;
      }
      general++;
      if(!terms.length){record.status='NAME_UNVERIFIED';continue;}
      if(!memo.has(queryKey)){
        summary.indexSearches++;
        memo.set(queryKey,Promise.resolve().then(()=>source.lookup(terms,{customerName:row.customerName??row.name,basicAddress:row.basicAddress,postalCode:row.postalCode})));
      }
      const records=await memo.get(queryKey);
      const match=matchShop(row,records,catalog);
      record.status=match.status;
      if(match.status!=='MATCH')continue;
      if(target.deliveryReview&&target.deliveryReview!=='DELIVERY_ADDRESS_UNVERIFIED'){record.status='DELIVERY_CONFLICT';continue;}
      const verified=confirmAddress(row,match,catalog,delivery);
      if(!verified){record.status='ADDRESS_LINK_REQUIRED';continue;}
      if(match.candidate.moved&&verified.basis!=='REGISTERED_ADDRESS'){record.status='MOVE_CONFLICT';continue;}
      const {link,basis,query}=verified;
      if(source.validThrough<now()||source.version!==version||now()>=deadline){
        record.status='QUOTA_UNAVAILABLE';continue;
      }
      const local=verified.basis==='REGISTERED_ADDRESS'&&catalog.shopEvidence?
        publishedRepresentative(catalog.shopEvidence,link,query,code,addressHash,now()):null;
      if(local){
        record.status='VERIFIED_PENDING';
        if(options.publishJuso===true&&source.permanentEvidenceApproved===true){
          decision.point=local;
          record.proof={basis,buildingId:link.buildingId,sources:match.candidate.sources,manual:false};
        }
        continue;
      }
      if(!ext){record.status='LOCAL_EVIDENCE_MISSING';continue;}
      if(options.publishJuso!==true||source.permanentEvidenceApproved!==true){record.status='PUBLISH_DISABLED';continue;}
      if(options.jusoBudgetProtected!==true||typeof reviewJuso!=='function'){record.status='QUOTA_UNAVAILABLE';continue;}
      const buildingKeys=explicitBuildingKeys(row.basicAddress);
      const binding=syncDigest([link,buildingKeys]);
      if(!proofs.has(binding)){
        summary.governmentChecks++;
        proofs.set(binding,Promise.resolve().then(()=>reviewJuso({customerCode:code,address:link.road,postcode:link.postal,buildingKeys,
          verifiedLotAddress:link.lot,addressLink:link,signal:AbortSignal.timeout(Math.min(15000,Math.max(1,deadline-now())))})));
      }
      const result=await proofs.get(binding);
      if(!verifiedPoint(result,link)){
        record.status=result?.reason==='BUILDING_NAME_MISMATCH'?'BUILDING_NAME_MISMATCH':
          governmentStatus.has(result?.status)?result.status:'OFFICIAL_MISMATCH';
        if(Number.isSafeInteger(result?.retryNotBefore))record.nextAt=result.retryNotBefore;
        continue;
      }
      record.status='VERIFIED_PENDING';
      if(options.publishJuso!==true||source.permanentEvidenceApproved!==true)continue;
      const observedAt=new Date(now()).toISOString();
      record.proof={query,road:link.road,lot:link.lot,postal:link.postal,buildingId:link.buildingId,
        basis,sources:match.candidate.sources,manual:false,verifiedAt:observedAt};
      const {lat,lng}=result.candidate;
      const evidenceSha256=syncDigest({addressHash,sourceVersion:source.version,proof:record.proof,lat,lng});
      decision.point={customerCode:code,addressHash,lat,lng,coordinateSource:'BUILDING_VERIFIED',coordinateAccuracy:'BUILDING',
        evidenceSource:'OFFICIAL_ADDRESS_DATA',evidenceSha256,observedAt,verifiedAt:observedAt,measurementKind:'BUILDING_LOCATION',
        sourceDataset:OFFICIAL_ADDRESS_COORDINATE_API,sourceDatasetSha256:evidenceSha256};
    }catch{record.status=matchFailure(record.status);}
    finally{
      if(transient.has(record.status)&&record.attempts<3)record.nextAt=Math.max(record.nextAt??0,now()+day);
      else delete record.nextAt;
    }
  }
  if(!decisions.length)return summary;
  // 공급자 예약으로 버전이 달라질 수 있어 최신 상태에만 병합한다. 커밋은 1회 CAS로 한정한다.
  const state=await store.read(),cp=state.checkpoint;
  if(!current(cp)||now()>=deadline||source.validThrough<now()||source.version!==version||source.approvedForAddressUse!==true)return {...summary,stale:true};
  const reviews={...cp.shopReviews};
  const rows=[],replacements=[];
  for(const {old,target,record,point} of decisions){
    const {code}=target;
    if(!unresolvedShop(target,state,manualCodes)||JSON.stringify(reviews[code])!==JSON.stringify(old)||
      JSON.stringify(cp.providerReviews?.candidates?.[code])!==JSON.stringify(start.checkpoint.providerReviews?.candidates?.[code])){
      count('STALE');continue;
    }
    if(!hasReviewRoom(reviews,code)){count('LIMIT');continue;}
    if(point){
      if(source.permanentEvidenceApproved!==true||options.publishJuso!==true||
        JSON.stringify(pointAt(start.ledger,code))!==JSON.stringify(pointAt(state.ledger,code))){count('STALE');continue;}
      const prior=pointAt(state.ledger,code);
      if(prior)replacements.push({point,currentAddressHash:point.addressHash,expectedAddressHash:prior.addressHash});
      else rows.push(point);
      record.status='SAVED';
    }
    count(record.status);
    reviews[code]=record;
  }
  const saved=rows.length+replacements.length;
  const ledger=saved?reviseFixedCoordinateLedger(state.ledger,{rows,replacements,expectedRevision:state.ledger.revision,
    updatedAt:new Date(now()).toISOString()}):state.ledger;
  const checkpoint={...cp,shopReviews:reviews};
  if(saved){
    const m=cp.metrics;
    if(!m||m.missing<saved||m.reasons?.PENDING_OFFICIAL_COVERAGE<saved||
      ![m.registered,m.located,m.missing,m.unresolved,m.reasons?.PENDING_OFFICIAL_COVERAGE,cp.todayRecovered].every(Number.isSafeInteger)||
      m.located+m.missing!==m.registered||m.unresolved<saved) return {...summary,stale:true};
    const at=now();
    for(const {customerCode} of rows)recordProviderRecovery(checkpoint,customerCode,at);
    for(const {point} of replacements)recordProviderRecovery(checkpoint,point.customerCode,at);
  }
  if(decisions.some(({target,record})=>reviews[target.code]===record))
    await store.commit({version:state.version,ledger,checkpoint});
  return {...summary,saved,...(saved&&{metrics:checkpoint.metrics})};
}

function matchFailure(status){
  return status==='MATCH'?'PROVIDER_UNAVAILABLE':'INDEX_UNAVAILABLE';
}
