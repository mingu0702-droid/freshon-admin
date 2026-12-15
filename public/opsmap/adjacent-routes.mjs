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
  function scan(item,visit,accept){
    const {x,y,row}=item;
    for(let j=y-1;j<=y+1;j++)for(let i=x-1;i<=x+1;i++){
      const bucket=cells.get(key(i,j));
      if(!bucket)continue;
      for(const other of bucket){
        if(other.route===item.route||other.row.customerCode===row.customerCode||accept&&!accept(other))continue;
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
    const route=String(row.baseVehicle).trim();
    const item={row,route,x:unit(row.lng),y:unit(row.lat),min:Infinity,regularMin:Infinity,isNew:route==='오산신규'};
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
  // Calculated only on demand. Keep at most two summary sets per ledger,
  // never all store-to-store edges for all routes and conditions.
  const summaries=new Map();
  function pairs(radius,excludeNew=false){
    const cacheKey=radius+':'+Number(excludeNew);
    if(summaries.has(cacheKey))return summaries.get(cacheKey);
    const groups=new Map();
    const compare=new Intl.Collator('ko',{numeric:true}).compare;
    for(const item of byCode.values()){
      if((excludeNew?item.regularMin:item.min)>radius)continue;
      scan(item,(other,meters)=>{
        if(meters>radius)return;
        const key=item.route+'|'+other.route;
        let group=groups.get(key);
        if(!group){
          const swap=compare(item.route,other.route)>0;
          group={left:swap?other.route:item.route,right:swap?item.route:other.route,
            stores:new Set(),min:meters,count:0};
          groups.set(key,group);
        }
        group.count++;
        group.stores.add(item.row);group.stores.add(other.row);
        group.min=Math.min(group.min,meters);
      },other=>item.route<other.route&&!(excludeNew&&other.isNew));
    }
    const list=[...groups.values()].sort((a,b)=>b.stores.size-a.stores.size||a.min-b.min||
      compare(a.left,b.left)||compare(a.right,b.right));
    if(summaries.size>=2)summaries.delete(summaries.keys().next().value);
    summaries.set(cacheKey,list);
    return list;
  }
  function relations(group,radius){
    const rows=[];
    for(const row of group.stores){
      const item=byCode.get(row.customerCode);
      if(item.route!==group.left)continue;
      scan(item,(other,meters)=>{
        if(meters<=radius)rows.push({left:row,right:other.row,meters});
      },other=>other.route===group.right);
    }
    return rows.sort((a,b)=>a.meters-b.meters||
      a.left.customerCode.localeCompare(b.left.customerCode)||a.right.customerCode.localeCompare(b.right.customerCode));
  }
  return {
    size:byCode.size,pairs,relations,
    result(radius,excludeNew=false){
      const rows=[],vehicles=new Set();
      for(const {row,route,min,regularMin} of byCode.values())if((excludeNew?regularMin:min)<=radius){rows.push(row);vehicles.add(route);}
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

export function matchingPairs(groups,query){
  const normalize=value=>String(value||'').normalize('NFKC').replace(/\s/g,'').toLowerCase();
  const term=normalize(query).replace(/^(\d+|[용척]\d+)호(?:차)?$/,'$1');
  if(!term)return groups;
  if(/^(?:[용척]?\d+|오산신규)$/.test(term))return groups.filter(g=>g.left===term||g.right===term);
  return groups.filter(g=>{
    if(g.left.includes(term)||g.right.includes(term))return true;
    for(const row of g.stores)if(normalize(row.customerName).includes(term))return true;
    return false;
  });
}
