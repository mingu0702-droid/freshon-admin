import {hasFixedCoordinatePoint} from './fixedStoreCoordinates.js';

const officialKinds = new Map([
  ['BUILDING_VERIFIED','BUILDING_LOCATION'],
  ['CORRECTED_ADDRESS_VERIFIED','CORRECTED_ADDRESS_CONFIRMED'],
  ['ADDRESS_REPRESENTATIVE','ADDRESS_LOCATION'],
  ['PARCEL_REPRESENTATIVE','PARCEL_LOCATION']
]);
const codePattern=/^[A-Z]\d{1,20}$/;
const hashPattern=/^[a-f0-9]{64}$/;

export function indexArchivedCoordinates({registry,index}={}) {
  const asOf=index?.asOf;
  if (!(registry instanceof Map) || !/^\d{4}-\d{2}-\d{2}$/.test(asOf??'')) return null;
  const proofs=new Map();
  for (const [code,row] of registry) {
    const proof=row?.proof;
    if (!row?.hasPoint || !codePattern.test(code) || proof?.customerCode!==code ||
        !hashPattern.test(row.addressHash??'') || proof.addressHash!==row.addressHash ||
        proof.lat!==row.lat || proof.lng!==row.lng || !hasFixedCoordinatePoint(row) ||
        !hashPattern.test(proof.evidenceSha256??'') ||
        !officialKinds.has(proof.coordinateSource) ||
        officialKinds.get(proof.coordinateSource)!==proof.measurementKind ||
        proof.evidenceSource!==(proof.coordinateSource==='PARCEL_REPRESENTATIVE'?'OFFICIAL_PARCEL_DATA':'OFFICIAL_ADDRESS_DATA') ||
        !Number.isFinite(Date.parse(proof.observedAt)) || Date.parse(proof.verifiedAt)<Date.parse(proof.observedAt) ||
        !Number.isFinite(Date.parse(proof.verifiedAt))) continue;
    proofs.set(code,proof);
  }
  return {
    get(code,addressHash,date) {
      const proof=proofs.get(code);
      const cutoff=Date.parse(date+'T23:59:59.999+09:00');
      if (!proof || proof.addressHash!==addressHash || !Number.isFinite(cutoff) ||
          date<asOf || Date.parse(proof.observedAt)>cutoff) return null;
      return {lat:proof.lat,lng:proof.lng,coordinateSource:'VERIFIED_HISTORICAL_ADDRESS'};
    }
  };
}
