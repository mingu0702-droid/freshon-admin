import {distance} from './dispatch-reference.mjs';
import {isDedicatedRoute} from './fixed-delivery-weekdays.mjs';

// These cells exceed 1 km along both axes throughout the validated Korean extent.
const cell=.012;
const unit=p=>Math.floor(p/cell);
const key=(x,y)=>y*20000+x;
export function exclusion(row,center){
  if(center!=='osan'||row.baseVehicleGroup!==center||row.centerGroup&&row.centerGroup!==center)return 'center';
  if(/^N\+/i.test(String(row.customerName||'').normalize('NFKC').trim()))return 'plus';
  const route=String(row.baseVehicle||'').trim();
  if(isDedicatedRoute(route))return 'dedicated';
  if(row.baseVehicleStale)return 'retained';
  if(row.baseVehicleState!=='VERIFIED_MASTER'||row.baseVehicleSource!=='FIXED_DISPATCH_PRIMARY'||
     !/^[a-f0-9]{64}$/.test(row.baseVehicleVersion||'')||
     !(/^(?:[1-9]\d*|[용척]\d+)$/.test(route)||route==='오산신규'))return 'route';
  if(!Number.isFinite(row.lat)||!Number.isFinite(row.lng)||row.lat<33||row.lat>39.5||row.lng<124||row.lng>132)return 'location';
}

export async function routeGrid(source,center,verified,current=()=>true){
  if(center!=='osan')throw new RangeError('ADJACENT_OSAN_ONLY');
  const cells=new Map(),byCode=new Map();
  function scan(item,visit){
    const {x,y,row}=item;
    for(let j=y-1;j<=y+1;j++)for(let i=x-1;i<=x+1;i++){
      const bucket=cells.get(key(i,j));
      if(!bucket)continue;
      for(const other of bucket){
        if(other.row.baseVehicle===row.baseVehicle||other.row.customerCode===row.customerCode)continue;
        const meters=distance(row,other.row)*1000;
        if(meters<=1000)visit(other,meters);
      }
    }
  }
  let start=performance.now();
  for(const row of source){
    if(performance.now()-start>8){
      await new Promise(resolve=>setTimeout(resolve,0));
      if(!current())return null;
      start=performance.now();
    }
    if(!row.customerCode||byCode.has(row.customerCode)||exclusion(row,center)||!verified(row))continue;
    const item={row,x:unit(row.lng),y:unit(row.lat),min:Infinity,regularMin:Infinity,
      isNew:String(row.baseVehicle).trim()==='오산신규'};
    scan(item,(other,m)=>{
      item.min=Math.min(item.min,m);other.min=Math.min(other.min,m);
      if(!item.isNew&&!other.isNew){
        item.regularMin=Math.min(item.regularMin,m);
        other.regularMin=Math.min(other.regularMin,m);
      }
    });
    const id=key(item.x,item.y);
    if(!cells.has(id))cells.set(id,[]);
    cells.get(id).push(item);
    byCode.set(row.customerCode,item);
  }
  return {
    size:byCode.size,
    result(radius,excludeNew=false){
      const rows=[],vehicles=new Set();
      for(const {row,min,regularMin} of byCode.values())if((excludeNew?regularMin:min)<=radius){rows.push(row);vehicles.add(row.baseVehicle);}
      return {rows,count:vehicles.size};
    },
    neighbors(code,radius,excludeNew=false){
      const item=byCode.get(code),list=[];
      if(item&&!(excludeNew&&item.isNew))scan(item,({row,isNew},meters)=>{
        if(meters<=radius&&!(excludeNew&&isNew))list.push({row,meters});
      });
      return list.sort((a,b)=>a.meters-b.meters||a.row.customerCode.localeCompare(b.row.customerCode));
    }
  };
}
