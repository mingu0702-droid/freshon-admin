import {postalLinkIndex,jusoComparisonKey} from './opsmapRecoverySearch.js';
import {coordinateAddressHash} from './opsmap-abc/opsmapAutoCoordinates.js';
import {prepareFreshonLogisticsAddress} from './freshonLogisticsAddress.js';
import {prepareRecoveryCoordinateAddress} from './coordinateLookupOutcome.js';
import {approvedOfficialAddressSource, officialAddressKey} from './opsmapOfficialAddressLookup.js';
import {DISPLAY_REPRESENTATIVE_POLICY, validRepresentative, representativeTypes} from './opsmapCoordinateRepresentative.js';
import {syncDigest, syncHash, syncSha256} from './opsmapSyncGeneration.js';

// 우편·상권 대조가 끝난 누락분을 기존 색인용으로 압축한다. 원문 주소와 고객코드는 기록하지 않는다.
export function buildAddressRepresentativeIndex(proofs,{postalSha256,sourceDataset,datasetDate,datasetSha256,links=[],shopRecords,shopEvidence}) {
  const rows=new Map();
  for(const proof of proofs) {
    const {basicAddress,postalCode,reference,scope,postal,partial,xy,points}=proof;
    const prepared=prepareFreshonLogisticsAddress(basicAddress,postalCode);
    if(prepared.postalConflict||prepared.requiresBuildingProof||prepared.queries.length!==1||
        prepared.postcode&&prepared.postcode!==postal||typeof partial!=='boolean'||
        !Array.isArray(xy)||xy.length!==2||!Array.isArray(points)||points.length>128||
        !points.some(p=>Array.isArray(p)&&p[0]===xy[0]&&p[1]===xy[1]))throw Error('ADDRESS_PROOF_BINDING');
    const {queryHash,addressKind,query}=prepareRecoveryCoordinateAddress(prepared.queries[0]);
    const bound=coordinateAddressHash(basicAddress);
    if(!bound||bound!==proof.addressHash||!officialAddressKey(query)||queryHash!==proof.queryHash||
        scope!==addressKind)throw Error('ADDRESS_PROOF_BINDING');
    const row={queryHash,datasetSha256,sourceDataset,datasetDate,scope,postal,
      boundHash:partial?bound:null,reference,lat:xy[0],lng:xy[1]};
    if(rows.has(queryHash)&&syncDigest(rows.get(queryHash))!==syncDigest(row))throw Error('ADDRESS_PROOF_DUPLICATE');
    rows.set(queryHash,row);
  }
  const sorted=[...rows.values()].sort((a,b)=>a.queryHash<b.queryHash?-1:a.queryHash>b.queryHash?1:0);
  const bytes=Buffer.from(JSON.stringify({schema:'opsmap-address-representatives-v1',postalSha256,rows:sorted,shopRecords,shopEvidence,...(links.length&&{links:links.map(({road,lot,postal,buildingId})=>({road,lot,postal,buildingId}))})}));
  const sha256=syncSha256(bytes);
  withAddressRepresentatives({},bytes,sha256);
  return {bytes,sha256};
}

// 기존 공식 색인의 보완 자료다. 직원 검색 응답이나 외부 검색 결과를 저장하지 않는다.
export function withAddressRepresentatives(base, bytes, expected) {
  if (!Buffer.isBuffer(bytes) || !syncHash(expected) || bytes.length > 512*1024 || syncSha256(bytes)!==expected)
    throw Error('ADDRESS_PROOF_DIGEST');
  let file;
  try {file=JSON.parse(bytes.toString('utf8'));} catch {throw Error('ADDRESS_PROOF_FORMAT');}
  if(file?.schema!=='opsmap-address-representatives-v1'||!syncHash(file.postalSha256)||
      !Array.isArray(file.rows)||file.rows.length>1500)throw Error('ADDRESS_PROOF_SCHEMA');
  const index=new Map();
  for(const r of file.rows){
    if(!r || !syncHash(r.queryHash)||!syncHash(r.datasetSha256)||!approvedOfficialAddressSource(r.sourceDataset)||
        !/^\d{4}-\d\d-\d\d$/.test(r.datasetDate)||!Number.isFinite(Date.parse(r.datasetDate))||
        new Date(r.datasetDate).toISOString().slice(0,10)!==r.datasetDate||Date.parse(r.datasetDate)>Date.now()||
        !['ROAD','LOT'].includes(r.scope)||!/^([0-9]{5})$/.test(r.postal)||
        !(r.boundHash===null||syncHash(r.boundHash))||
        !/^(?:PNU:\d{10}[12](?!0000)\d{8}|BUILDING:(?!0{25}$)\d{25})$/.test(r.reference)||
        !Number.isFinite(r.lat)||r.lat<33||r.lat>39.5||!Number.isFinite(r.lng)||r.lng<124||r.lng>132)
      throw Error('ADDRESS_PROOF_ROW');
    const key=r.queryHash;
    if(index.has(key))throw Error('ADDRESS_PROOF_DUPLICATE');
    index.set(key,{...r,revision:syncDigest([file.postalSha256,r])});
  }
  function resolve(address,postcode){
    const raw=prepareFreshonLogisticsAddress(address,postcode);
    if(raw.postalConflict||raw.requiresBuildingProof||raw.queries.length!==1||
       postcode&&!/^\d{3}-?\d{2}$/.test(String(postcode)))return null;
    const {query,queryHash,addressKind}=prepareRecoveryCoordinateAddress(raw.queries[0]);
    const r=index.get(queryHash);
    if(!r||r.scope!==addressKind||!officialAddressKey(query)||raw.postcode&&raw.postcode!==r.postal)return null;
    const customerAddressHash=coordinateAddressHash(address);
    if(!customerAddressHash||r.boundHash&&r.boundHash!==customerAddressHash)return null;
    const representative={kind:'ADDRESS',normalizedAddress:query,normalizedAddressHash:queryHash,
      identifier:r.reference,license:'PUBLIC_DATA_UNRESTRICTED',sourceCrs:'EPSG:4326',policy:DISPLAY_REPRESENTATIVE_POLICY};
    const evidence={customerAddressHash,lat:r.lat,lng:r.lng,sourceDataset:r.sourceDataset,datasetDate:r.datasetDate,
      datasetSha256:r.datasetSha256,buildingSha256:syncDigest(r.reference),indexSha256:r.revision,
      evidenceSource:'OFFICIAL_ADDRESS_DATA',measurementKind:'ADDRESS_LOCATION',representative};
    if(!validRepresentative({...evidence,...representativeTypes.ADDRESS}))throw Error('ADDRESS_PROOF_INVALID');
    return evidence;
  }
  const links=file.links??[];
  if(file.shopEvidence&&(!Array.isArray(file.shopEvidence.rows)||file.shopEvidence.rows.length>1500))
    throw Error('SHOP_EVIDENCE_INVALID');
  const byPostal=postalLinkIndex(links);
  const unique=new Map();
  for(const link of links)for(const address of [link.road,link.lot]){
    const id=jusoComparisonKey(address);
    unique.set(id,unique.has(id)&&unique.get(id)!==link.postal?null:link.postal);
  }
  if(file.shopRecords&&(!Array.isArray(file.shopRecords)||file.shopRecords.length>1500||
      file.shopRecords.some(item=>!['MARKET','LICENSE','PLACE'].includes(item?.source))))throw Error('SHOP_INDEX_INVALID');
  return {
    shopEvidence:file.shopEvidence,shopVersion:expected,shopRecords:file.shopRecords??[],
    addressLink(address,postal){
      if(postal)return byPostal(address,postal);
      const known=unique.get(jusoComparisonKey(address));
      return known?byPostal(address,known):null;
    },
    ...(base.canResolve&&{canResolve:(addr,row)=>base.canResolve(addr,row)||Boolean(resolve(addr,row?.postalCode))}),
    evidenceRevision(address,row){
      const known=base.evidenceRevision?.(address,row);
      const additional=resolve(address,row?.postalCode)?.indexSha256;
      return additional?syncDigest([known||null,additional]):known;
    },
    async resolveMany(addresses, customers=[]){
      const found=await base.resolveMany(addresses,customers);
      const allowed=new Set(addresses);
      const byCode=new Map(customers.map(c=>[c.customerCode,c]));
      return {status:found.status,resolve(address,code){
        const row=byCode.get(code);
        if(!allowed.has(address)||!row||row.address!==address)return null;
        const prior=found.resolve(address,code);
        if(prior?.measurementKind==='BUILDING_LOCATION')return prior;
        const extra=resolve(address,row.postalCode);
        if(!extra||prior?.measurementKind==='ADDRESS_LOCATION')return prior||extra;
        return extra;
      }};
    }
  };
}
