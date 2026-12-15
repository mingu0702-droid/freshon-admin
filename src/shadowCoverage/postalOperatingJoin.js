import {assignVerifiedPostalPoints} from './postalCurrentRegistration.js';
import {customerRegistryAddressHash} from '../customerRegistry.js';
import {hasFixedCoordinatePoint} from '../fixedStoreCoordinates.js';

const validVersion=value=>/^[a-f0-9]{64}$/.test(value??'');
const centers=new Set(['osan','yeongnam','honam']);

function currentPoint(row,prior){
  const hash=row.addressHash;
  if(!validVersion(hash)||!row.basicAddress||customerRegistryAddressHash(row.basicAddress)!==hash)return;
  // Same precedence as the staff map: retain a confirmed, address-bound snapshot
  // (including manual pins); otherwise use the shared registration projection.
  if(prior?.coordinateStatus==='CONFIRMED'&&hasFixedCoordinatePoint(prior)&&
      (prior.manualPinAddressHash||prior.originalAddressHash)===hash&&
      (!prior.currentAddressHash||prior.currentAddressHash===hash)&&
      (!prior.coordinateAddressHash||prior.coordinateAddressHash===hash)&&
      prior.resolutionStatus!=='ADDRESS_CHANGED_REVIEW_REQUIRED'&&
      !/_(LIVE|TEMPORARY)$/.test(prior.coordinateSource||''))return prior;
  const point=row.verifiedLocation;
  if(point?.addressHash===hash&&hasFixedCoordinatePoint(point))return point;
}

async function join({registry,snapshot},base,reviewed,detailTiles){
  const saved=new Map(snapshot.rows.map(row=>[row.customerCode,row]));
  const points=new Map(),assignments=new Map(),pending=new Map();
  for(const row of registry.rows){
    const {customerCode:code,centerGroup:center}=row,prior=saved.get(code);
    if(row.lifecycle!=='ACTIVE'||prior?.deliveryOnly||prior?.raw?.deliveryOnly)continue;
    const point=currentPoint(row,prior);
    if(!point)continue;
    const lat=Number(point.lat??point.latitude),lng=Number(point.lng??point.longitude);
    points.set(code,{name:row.customerName,lat,lng,center});
    // Explicit postcode review holds still prohibit assigning density to a polygon.
    if(!centers.has(center)||reviewed(code))continue;
    const old=base.points.get(code),match=base.assignments.get(code);
    if(match?.center===center&&old?.lat===lat&&old?.lng===lng)assignments.set(code,match);
    else pending.set(code,{lat,lng,center,area:null,ambiguous:false});
  }
  if(pending.size){
    const result=await assignVerifiedPostalPoints(pending,detailTiles(pending));
    for(const [code,entry] of result.assignments)assignments.set(code,entry);
  }
  return {points,assignments};
}

// One in-flight / resolved join per runtime. Never persist or mutate either input.
export function createPostalOperatingJoin(){
  let cached;
  return (scope,window,base,generation,reviewed,detailTiles)=>{
    const {registry,snapshot}=scope??{};
    if(!validVersion(registry?.ref?.version)||!validVersion(window.version)||
       registry.dispatchVersion!==window.version||!snapshot?.rows||
       (registry.ref.baseVersion&&registry.ref.baseVersion!==base.registryVersion))
      throw Error('POSTAL_CURRENT_REGISTRATION_CHANGED');
    const key=JSON.stringify([generation,base.registryVersion,window.version,registry.ref.version,
      snapshot.sha256,snapshot.sourceGeneration]);
    if(cached?.key!==key||cached.snapshot!==snapshot||cached.registry!==registry){
      const entry={key,snapshot,registry};
      entry.task=join(scope,base,reviewed,detailTiles).then(value=>({...value,key})).catch(error=>{
        if(cached===entry)cached=null;
        throw error;
      });
      cached=entry;
    }
    return cached.task;
  };
}
