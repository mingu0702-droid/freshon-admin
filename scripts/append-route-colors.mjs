// Offline audit only. node scripts/append-route-colors.mjs --snapshot - --out <new-directory>
// Pass verified {cohort, rows} via stdin. Never writes the deployed configuration.
// Only copy newly assigned keys into operatingColors after checking conflicts.csv.
import fs from 'node:fs';
import path from 'node:path';
import '../public/opsmap/phase2b-ui-helpers.js';

const arg=k=>{let n=process.argv.indexOf('--'+k);return n<0?undefined:process.argv[n+1];};
const snapshot=arg('snapshot');
if(!snapshot||!arg('out')||process.argv.includes('--initial')||process.argv.includes('--existing'))
  throw Error('Expected --snapshot <file|-> --out <new-directory>. Existing assignments are locked.');
const source=fs.readFileSync(new URL('../public/opsmap/phase2b-ui-helpers.js',import.meta.url),'utf8');
const locked=JSON.parse(source.match(/const operatingColors = Object\.freeze\((\{[^}]+\})\);/)[1]);
if(!Object.keys(locked).length || Object.values(locked).some(v=>!/^#[a-f0-9]{6}$/i.test(v)))throw Error('Invalid fixed colors');
const output=path.resolve(arg('out'));
fs.mkdirSync(output);
const {vehicleColor}=globalThis.Phase2bUi;
const write=(k,data)=>fs.writeFileSync(path.join(output,k),data,{flag:'wx'});
const records=JSON.parse(fs.readFileSync(snapshot==='-'?0:snapshot,'utf8')),cohort=new Map(records.cohort);
const route=r=>String(r.baseVehicle??'').trim(), cmp=new Intl.Collator('ko',{numeric:true}).compare;
const active=records.rows.filter(r=>cohort.has(r.customerCode)&&r.customerRegistryStatus!=='DELETED'&&!r.deliveryOnly&&
 r.baseVehicleState==='VERIFIED_MASTER'&&!r.baseVehicleStale&&r.baseVehicleSource==='FIXED_DISPATCH_PRIMARY'&&/^[a-f0-9]{64}$/.test(r.baseVehicleVersion)&&
 r.centerGroup===r.baseVehicleGroup&&['osan','honam','yeongnam'].includes(r.baseVehicleGroup)&&!/^(N\+)/i.test((r.customerName||'').normalize('NFKC').trim())&&
 /^(?:[1-9]\d*|[용척]\d+|(?:오산|영남|호남)신규)$/.test(route(r)));
const rows=active.filter(r=>Number.isFinite(r.lat)&&Number.isFinite(r.lng)&&r.lat>=33&&r.lat<=39.5&&r.lng>=124&&r.lng<=132&&
 r.coordinateStatus==='CONFIRMED'&&/^[a-f0-9]{64}$/.test(r.originalAddressHash)&&(!r.currentAddressHash||r.currentAddressHash===r.originalAddressHash)&&
 r.resolutionStatus!=='ADDRESS_CHANGED_REVIEW_REQUIRED'&&!/(_LIVE|_TEMPORARY)$/.test(r.coordinateSource||''));
if(!rows.length||new Set(active.map(r=>r.customerCode)).size!==active.length)throw Error('Missing or duplicate cohort');
const codes=[...new Set(active.map(route))].sort(cmp);
const radii=[0,50,100,200,300,500,1000,2000];
const edges=new Map(),cells=new Map(),addresses=new Map(),rad=Math.PI/180;
function link(a,b){
 if(route(a)===route(b))return;
 const dist=12742000*Math.asin(Math.hypot(Math.sin((a.lat-b.lat)*rad/2),Math.sqrt(Math.cos(a.lat*rad)*Math.cos(b.lat*rad))*Math.sin((a.lng-b.lng)*rad/2)));
 const same=a.originalAddressHash===b.originalAddressHash;
 if(dist>2000&&!same)return;
 const [l,r]=[route(a),route(b)].sort(cmp),key=l+'|'+r;
 if(!edges.has(key))edges.set(key,{l,r,min:dist,n:radii.map(()=>0),addr:0,w:0});
 const e=edges.get(key);
 e.min=Math.min(e.min,dist);
 e.addr+=Number(same);
 for(let j=0;j<radii.length;j++)if(dist<=radii[j])e.n[j]++;
 if(dist<=1000)e.w+=dist===0?200:same?120:dist<=100?25:dist<=300?10:dist<=500?5:dist<=1000?2:1;
}
for(const r of rows){
 const x=Math.floor(r.lng/.025),y=Math.floor(r.lat/.025),k=y*10000+x;
 for(let i=-1;i<=1;i++)for(let j=-1;j<=1;j++)for(const a of cells.get(k+i*10000+j)||[])link(r,a);
 if(!cells.has(k))cells.set(k,[]);cells.get(k).push(r);
 const h=r.originalAddressHash;
 if(!addresses.has(h))addresses.set(h,[]);
 for(const b of addresses.get(h))if(Math.abs(x-b.x)>1||Math.abs(y-b.y)>1)link(r,b.r);
 addresses.get(h).push({r,x,y});
}
const graph=new Map(codes.map(k=>[k,[]]));
for(const e of edges.values()){
 if(e.min>1000)continue;
 const w=1+Math.log1p(e.w)+(e.n[0]?10:e.addr?8:e.min<=100?4:e.min<=500?2:0);
 graph.get(e.l).push([e.r,w]);graph.get(e.r).push([e.l,w]);
}
// OKLab, scaled 100. Machado et al. 2009, linear-RGB severity 1 matrices.
const sim=[
 [.152286,1.052583,-.204868,.114503,.786281,.099216,-.003882,-.048116,1.051998],
 [.367322,.860646,-.227968,.280085,.672501,.047413,-.01182,.04294,.968881],
 [1.255528,-.076749,-.178779,-.078411,.930809,.147602,.004733,.691367,.3039]
];
function lab([r,g,b]){
 const l=Math.cbrt(.4122214708*r+.5363325363*g+.0514459929*b),m=Math.cbrt(.2119034982*r+.6806995451*g+.1073969566*b),s=Math.cbrt(.0883024619*r+.2817188376*g+.6299787005*b);
 return [(.2104542553*l+.793617785*m-.0040720468*s)*100,(1.9779984951*l-2.428592205*m+.4505937099*s)*100,(.0259040371*l+.7827717662*m-.808675766*s)*100];
}
const cache=new Map();
function info(hex){
 if(cache.has(hex))return cache.get(hex);
 const rgb=hex.match(/\w\w/g).map(v=>parseInt(v,16)/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);
 const contrast=1.05/(.05+.2126*rgb[0]+.7152*rgb[1]+.0722*rgb[2]);
 const labs=[lab(rgb),...sim.map(m=>lab([0,3,6].map(j=>Math.min(1,Math.max(0,rgb[0]*m[j]+rgb[1]*m[j+1]+rgb[2]*m[j+2])))))];
 const data={labs,contrast};cache.set(hex,data);return data;
}
const diff=(a,b)=>info(a).labs.map((l,i)=>Math.hypot(...l.map((v,j)=>v-info(b).labs[i][j])));
const objective=d=>.5*d[0]+.35*Math.min(...d.slice(1))+.15*Math.min(d[1],d[2]);
const penalties=new Map();
function penalty(a,b){
 if(a===b)return 500;
 const key=a+b;
 if(!penalties.has(key)){
   const d=diff(a,b),min=Math.min(...d.slice(1));
   penalties.set(key,(d[0]<8?65:0)+(min<4?28:0)+4000/(objective(d)**2)+100/(min**2+.5));
 }
 return penalties.get(key);
}
function allocate(colors){
 const result={...locked},todo=new Set(codes.filter(c=>!Object.hasOwn(locked,c)));
 const usage=new Map(colors.map(c=>[c,0]));
 for(const k of codes)if(result[k])usage.set(result[k],usage.get(result[k])+1);
 const score=(k,color)=>graph.get(k).reduce((s,[other,w])=>s+(result[other]?w*penalty(color,result[other]):0),usage.get(color)*1.25);
 const weight=k=>graph.get(k).reduce((s,[o,w])=>s+w*(result[o]?4:1),0);
 const assign=k=>{
  if(result[k])usage.set(result[k],usage.get(result[k])-1);
  let best=Infinity,pick;
  for(const color of colors){const s=score(k,color);if(s<best){best=s;pick=color}}
  result[k]=pick;usage.set(pick,usage.get(pick)+1);
 };
 while(todo.size){
  let chosen,high=-1;
  for(const k of todo){const w=weight(k);if(w>high){high=w;chosen=k}}
  assign(chosen);todo.delete(chosen);
 }
 return result;
}
const plans=[['추가',allocate([...new Set(Object.values(locked))])]];
const chosen=plans.at(-1)[1];
for(const [k,v] of Object.entries(locked))if(chosen[k]!==v)throw Error('Unexpected change to existing assignment');
write('colors.json',JSON.stringify(chosen,null,2)+'\n');
const before=Object.fromEntries(codes.map(c=>[c,locked[c]||vehicleColor(c)]));
const methods=[['기존',before],...plans];
const all=[...edges.values()].sort((a,b)=>a.min-b.min||cmp(a.l,b.l)||cmp(a.r,b.r));
const csv=rows=>'\uFEFF'+rows.map(row=>row.join(',')).join('\r\n')+'\r\n';
const fmt=x=>x.toFixed(2);
function conflict(d){return !d[0]?'동일색':d[0]<8?'일반 유사':Math.min(...d.slice(1))<4?'색각 모의 유사':''}
const header=['기준호차','상대호차','최단m','주소해시일치건',...radii.map(r=>r+'m관계수'),'기존색1','기존색2','추천색1','추천색2',...methods.flatMap(([label])=>['일반','적색','녹색','청색'].map(k=>label+'_'+k))];
const combos=all.map(e=>[e.l,e.r,fmt(e.min),e.addr,...e.n,before[e.l],before[e.r],chosen[e.l],chosen[e.r],...methods.flatMap(([,map])=>diff(map[e.l],map[e.r]).map(fmt))]);
write('color-pairs.csv',csv([header,...combos]));
write('conflicts.csv',csv([['구분','원인',...header],...all.flatMap((e,i)=>{
 const reason=conflict(diff(chosen[e.l],chosen[e.r]));
 if(e.min>1000||!reason)return [];
 return [[locked[e.l]&&locked[e.r]?'기존 고정색 간 충돌':'신규 호차 포함',reason,...combos[i]]];
})]));
const same=all.filter(e=>!e.min);
const summary=['# 전국 호차색 검토','',records.startDate+' ~ '+records.endDate+' 공식 확정배차 보관본을 오프라인으로 대조했다.',
'일반 유효 배정 '+active.length+'곳, 검증 좌표 '+rows.length+'곳, 현행 '+codes.length+'개 고유 호차. 좌표 미검증 '+(active.length-rows.length)+'곳은 호차색 등록에만 포함했다.',
'센터별 검증 좌표와 호차 수는 '+['osan','yeongnam','honam'].map((c,i)=>{
 const local=rows.filter(r=>r.baseVehicleGroup===c);
 return ['오산','영남','호남'][i]+' '+local.length+'곳 '+new Set(local.map(route)).size+'개';
}).join(', ')+'다. 동일한 호차명은 센터에 걸쳐 하나로 센다.',
'숫자 정규호차, 용·척, 오산·영남·호남신규를 포함했다. 미검증·이전 배정, N+, 직송 및 센터 불일치는 제외했다. 원천값은 바꾸지 않았다.',
'','**기존 매핑은 고정했다.** 중단된 호차도 유지해 복귀 시 동일 색상을 쓴다.',
'유효 명칭 누락 '+codes.filter(k=>!chosen[k]).length+'개, 기존 고정 '+Object.keys(locked).length+'개, 신규 배정 '+codes.filter(k=>!locked[k]).length+'개.',
'', '## 1km 이내 호차 조합 '+all.filter(e=>e.min<=1000).length+'쌍','',
'|후보|실사용 색 수|흰 글자 최소 대비|동일색|일반 유사 포함|색각 모의 유사 포함|일반 최소|색각 최소|가중 평균|',
'|---|---:|---:|---:|---:|---:|---:|---:|---:|'];
const byRadius=[['구간m','후보','호차조합','사업장관계','동일색','일반유사포함','색각유사포함']];
for(const [k,map] of methods){
 for(const [i,r] of radii.entries()){
  const subset=all.filter(e=>e.min<=r),ds=subset.map(e=>diff(map[e.l],map[e.r]));
  const metrics=[ds.filter(a=>!a[0]).length,ds.filter(a=>a[0]<8).length,ds.filter(a=>Math.min(...a.slice(1))<4).length];
  byRadius.push([r,k,subset.length,subset.reduce((a,e)=>a+e.n[i],0),...metrics]);
  if(r===1000)summary.push('|'+[k,new Set(codes.map(c=>map[c])).size,fmt(Math.min(...codes.map(c=>info(map[c]).contrast))),...metrics,
    fmt(Math.min(...ds.map(d=>d[0]))),fmt(Math.min(...ds.map(d=>Math.min(...d.slice(1))))),
    fmt(ds.reduce((s,d,i)=>s+objective(d)*subset[i].w,0)/subset.reduce((s,e)=>s+e.w,0))].join('|')+'|');
 }
}
write('radius-comparison.csv',csv(byRadius));
summary.push('','## 반경별 비교','', '|반경 m|조합|관계|일반 유사 전→후|색각 유사 전→후|','|---:|---:|---:|---:|---:|');
for(const r of radii){
 const group=byRadius.filter(a=>a[0]===r),a=group[0],b=group.at(-1);
 summary.push('|'+[r,a[2],a[3],a[5]+'→'+b[5],a[6]+'→'+b[6]].join('|')+'|');
}
summary.push('','## 기존 유사색 사례','', '|호차|최단 m|기존|추천|일반 전→후|','|---|---:|---|---|---:|');
for(const e of all.filter(e=>e.min<=1000).sort((a,b)=>diff(before[a.l],before[a.r])[0]-diff(before[b.l],before[b.r])[0]).slice(0,12)){
 const colors=m=>m[e.l]+' / '+m[e.r];
 summary.push('|'+[e.l+'·'+e.r,fmt(e.min),colors(before),colors(chosen),fmt(diff(before[e.l],before[e.r])[0])+'→'+fmt(diff(chosen[e.l],chosen[e.r])[0])].join('|')+'|');
}
summary.push('','동일 좌표의 다른 호차 '+same.length+'쌍은 '+same.map(e=>e.l+'·'+e.r).join(', ')+'. 색만으로 같은 위치의 핀이 가려지는 현상을 해결할 수 없다.',
'','## 산출 및 재사용','',
'0.025도 격자의 인접 9칸과 같은 주소 해시를 대조했다. 사업장 쌍은 한 번씩, 반경은 누적으로 센다. 경위도 직선거리 1km 이내만 배정에 사용했다. 2km는 별도 관찰값이다.',
'관계 가중치는 동일 좌표 200, 같은 검증 주소 120, 나머지 100·300·500·1000m 이내 순서로 25·10·5·2다. 최적화에서는 합계의 로그와 최단거리 가산점을 쓰고 색 재사용 집중을 완화했다. 수치표의 가중 평균은 원래 관계 가중치 기준이다.',
'OKLab 유클리드 거리 ×100. 일반 8 미만 또는 Machado 방식의 적·녹·청 결손 모의 중 최소 4 미만을 주의 대상으로 정했다. 두 항목은 중복 가능하다. 내부 비교 기준이며 실제 사용자 식별 시험을 대신하지 않는다. 흰 글자 대비는 sRGB 상대휘도 기준이다.',
'기존 매핑은 고정한다. 신규 키만 검토하고 충돌은 conflicts.csv에서 확인한다.','');
write('color-report.md',summary.join('\n'));
