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
  // The three minima describe the other end of each edge. Checkbox
  // changes need no new distance scan, even for stores losing their only peer.
  const eligible=(item,radius,newOff,cheokOff)=>!(newOff&&item.kind===1||cheokOff&&item.kind===2)&&
    (item.nearest[0]<=radius||!newOff&&item.nearest[1]<=radius||!cheokOff&&item.nearest[2]<=radius);
  let start=performance.now();
  for(const row of source){
    if(performance.now()-start>8){
      await new Promise(resolve=>setTimeout(resolve,0));
      if(!current())return null;
      start=performance.now();
    }
    if(!row.customerCode||byCode.has(row.customerCode)||exclusion(row,center)||!verified(row))continue;
    const route=String(row.baseVehicle).trim();
    const item={row,route,x:unit(row.lng),y:unit(row.lat),nearest:[Infinity,Infinity,Infinity],
      kind:route==='오산신규'?1:route.startsWith('척')?2:0};
    scan(item,(other,m)=>{
      item.nearest[other.kind]=Math.min(item.nearest[other.kind],m);
      other.nearest[item.kind]=Math.min(other.nearest[item.kind],m);
    });
    const id=key(item.x,item.y);
    if(!cells.has(id))cells.set(id,[]);
    cells.get(id).push(item);
    byCode.set(row.customerCode,item);
  }
  // Calculated only on demand. Keep at most two summary sets per ledger,
  // never all store-to-store edges for all routes and conditions.
  const summaries=new Map();
  function pairs(radius,excludeNew=false,excludeCheok=false){
    const all=allPairs(radius);
    if(!excludeNew&&!excludeCheok)return all;
    const allowed=route=>!(excludeNew&&route==='오산신규'||excludeCheok&&route.startsWith('척'));
    return all.filter(g=>allowed(g.left)&&allowed(g.right));
  }
  function allPairs(radius){
    if(summaries.has(radius))return summaries.get(radius);
    const groups=new Map();
    const compare=new Intl.Collator('ko',{numeric:true}).compare;
    for(const item of byCode.values()){
      if(!eligible(item,radius,false,false))continue;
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
      },other=>item.route<other.route);
    }
    const list=[...groups.values()].sort((a,b)=>b.stores.size-a.stores.size||a.min-b.min||
      compare(a.left,b.left)||compare(a.right,b.right));
    if(summaries.size>=2)summaries.delete(summaries.keys().next().value);
    summaries.set(radius,list);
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
    result(radius,excludeNew=false,excludeCheok=false){
      const rows=[],vehicles=new Set();
      for(const item of byCode.values())if(eligible(item,radius,excludeNew,excludeCheok)){
        rows.push(item.row);vehicles.add(item.route);
      }
      return {rows,count:vehicles.size};
    },
    neighbors(code,radius,excludeNew=false,excludeCheok=false){
      const item=byCode.get(code),list=[];
      if(item&&eligible(item,radius,excludeNew,excludeCheok))scan(item,({row,kind},meters)=>{
        if(meters<=radius&&!(excludeNew&&kind===1||excludeCheok&&kind===2))list.push({row,meters});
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

// Orient a view of the cached undirected groups. Never rewrite the shared group
// or its customer set when the right-hand route becomes the selected base.
const natural=new Intl.Collator('ko',{numeric:true}).compare;
const category=route=>route==='오산신규'?3:route.startsWith('척')?2:route.startsWith('용')?1:0;
const byVehicle=(a,b)=>category(a)-category(b)||natural(a,b)||a.localeCompare(b);
export function filterPairs(groups,{base='',peer='',sort='number',query=''}={}){
  const routes=new Set();
  for(const g of groups){routes.add(g.left);routes.add(g.right);}
  const bases=[...routes].sort(byVehicle);
  if(base&&!routes.has(base)){base='';peer='';}
  const candidates=base?groups.filter(g=>g.left===base||g.right===base):groups;
  const peers=base?candidates.map(g=>g.left===base?g.right:g.left).sort(byVehicle):bases;
  if(!peers.includes(peer))peer='';
  const items=[];
  for(const g of matchingPairs(candidates,query)){
    if(peer&&g.left!==peer&&g.right!==peer)continue;
    const flip=base?g.right===base:peer?g.left===peer:byVehicle(g.left,g.right)>0;
    items.push(flip?{...g,left:g.right,right:g.left}:g);
  }
  items.sort((a,b)=>(sort==='stores'?b.stores.size-a.stores.size||a.min-b.min:
    sort==='distance'?a.min-b.min:0)||byVehicle(a.left,b.left)||byVehicle(a.right,b.right));
  return {bases,peers,base,peer,items};
}
