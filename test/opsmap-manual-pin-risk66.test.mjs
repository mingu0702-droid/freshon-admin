// 격리 검증 전용. 실제 저장소·직원 세션·프레시온·지도 요청을 사용하지 않는다.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {runInNewContext} from 'node:vm';
import {createOperatingRegistrationView} from '../src/opsmapOperatingRegistrationView.js';
import {coordinateAddressHash as hash} from '../src/opsmap-abc/opsmapAutoCoordinates.js';
import {createFreshonCurrentDetail} from '../src/opsmap-abc/freshonCurrentDetail.js';
import {readProductionManualPinCustomer as read} from '../src/productionOpsmapCandidate.js';
import {createManualMapPins} from '../src/opsmap-abc/manualMapPins.js';
const readSource=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const one='X990001',two='X990002';
const raw='테스트시 가상로 911(테스트지하상가)', under='테스트시 가상로 지하 911', above='테스트시 가상로 911';
const point={latitude:37.56,longitude:126.98};
const mkRow=(customerCode=one,basicAddress=raw)=>({customerCode,basicAddress,addressHash:hash(basicAddress),customerName:customerCode+' 시험점',lifecycle:'ACTIVE'});
const v1='a'.repeat(64),v2='b'.repeat(64);
const array=items=>items.map(x=>[x,'2026-12-15']);
function memoryStore(){
 let state={},count=0;
 return {kind:'in-memory',get value(){return structuredClone(state);},get saved(){return count;},
   async transaction(fn){return fn(structuredClone(state),async next=>{state=structuredClone(next);count++;});}};
}
function fixture(){
 const f={store:memoryStore(),backup:memoryStore(),hub:0,snapshot:0,current:0,session:0,
   history:[],reply:()=>200,liveAddress:()=>raw,after:()=>{}};
 f.move=({rows=[mkRow()],codes=[one],version=v1,original=version,n=270}={})=>{
   f.registry={ref:{version:hash(JSON.stringify([rows,original])),dispatchVersion:original},rows};
   f.report={complete:n===270,verifiedScopes:n,version,rows:array(codes)};
 };
 f.move();
 f.mount=()=>{
   const view=createOperatingRegistrationView({readRegistry:async()=>f.registry,readDispatch:async()=>f.report});
   const readers={
     readManualPinScope:view.read,
     readPhase2bSnapshot:async()=>{f.snapshot++;return {rows:f.history};},
     readManualPinCustomer:async()=>{f.hub++;throw Error('old Hub offline');},
     readFreshonCurrentDetail:createFreshonCurrentDetail({baseUrl:'https://mis.freshon.co.kr',
       getSession:async()=>'synthetic-only',fetchImpl:async(_url,options)=>{
         const code=new URLSearchParams(options.body).get('reqEstCd');
         const n=++f.current, status=f.reply(n),address=f.liveAddress(code,n);
         f.after(n);
         if(status===0)throw new DOMException('deadline','TimeoutError');
         if(status===-1)return new Response('invalid json',{status:200});
         return Response.json({data:{estCd:code,address,address2:'',specialRemark:null}},{status});
       }})
   };
   f.api=createManualMapPins({env:{OPSMAP_MANUAL_PIN_WRITES:'1',OPSMAP_MANUAL_PIN_DURABLE_CONFIRMED:'1',
      OPSMAP_MANUAL_PIN_WRITER_ID:'fixture',MAP_STAFF_ID:'fixture'},store:f.store,backupStore:f.backup,
      readProjectionScope:readers.readManualPinScope,authorizeWrite:async()=>true,
      readCustomer:code=>read(readers,code,{env:{}}),
      readCurrentCustomer:code=>read(readers,code,{env:{},requireFresh:true})});
 };
 f.mount();
 f.selected=(code=one)=>f.api.selected(code);
 f.body=(more={})=>({originalAddressHash:hash(raw),expectedRevision:0,requestId:randomUUID(),
   ...point,verificationKind:'CORRECTED_ADDRESS_CONFIRMED',correctedSearchAddress:under,...more});
 f.save=(code=one,body=f.body())=>f.api.mutate(code,'save',body,{assertSession:async()=>{f.session++;}});
 f.project=()=>f.api.projection();
 return f;
}
async function staffView(changes){
 const elem=()=>({append(){},after(){},before(){},prepend(){},setAttribute(){},replaceChildren(){},querySelector(){return elem();}});
 const window={MapUiLocalBridge:{isStagePreview:()=>true,stores:()=>[],refreshManualCoordinates(){}},addEventListener(){},dispatchEvent(){}};
 runInNewContext(readSource('public/opsmap/manual-map-pins.mjs').replace(/^import[^\n]+\n/,''),{
   window,document:{createElement:elem,querySelector:elem,body:elem()},addressRegion(){},dispatchCenter(){},
   manualPinTargetCodes:()=>[],AbortController,AbortSignal,Event,setTimeout:fn=>queueMicrotask(fn),
   fetch:async()=>({ok:true,status:200,json:async()=>({ok:true,data:changes})})});
 await window.MapManualPins.refresh();
 return window.MapManualPins;
}
function label(row){
 const runtime=readSource('public/opsmap/map-phase2b-runtime.js');
 const block=runtime.slice(runtime.indexOf('function coordinateEvidenceLabel('),runtime.indexOf('function refreshCoordinateEvidence('));
 return runInNewContext(block+'; coordinateEvidenceLabel(row);',{row,numberOrNull:x=>x??null});
}
function check(group,risk,fn){
 return test('핀 A-'+group+' '+risk,async()=>fn(fixture()));
}
await check(1,'Hub 미등재 신규 고객의 선택과 저장, 두 차례 현재 정보 재검증',async f=>{
 const r=await f.selected();assert.equal(r.originalAddressHash,hash(raw));assert.equal(r.canWrite,true);
 const saved=await f.save();assert.equal(saved.revision,1);assert.equal(f.current,2);assert.equal(f.store.saved,1);
 assert.equal(f.backup.saved,1);assert.equal(f.hub+f.snapshot,0);assert.ok(f.session>=3);
});
await check(2,'과거 고객정보에 타 고객만 있고 운영 등록판에 신규 고객이 있음',async f=>{
 f.history=[{customerCode:two,address:raw}];
 const r=await f.selected();assert.equal(r.customerName,mkRow().customerName);
 await f.save();assert.equal((await f.project())[0].customerCode,one);assert.equal(f.hub+f.snapshot,0);
});
await check(3,'현재 조회 실패 401·503·시간초과·계약 오류와 재검증 실패 차단',async()=>{
 for(const status of [401,503,0,-1])for(const failAt of [1,2]){
   const f=fixture();f.reply=n=>n>=failAt?status:200;await assert.rejects(f.save());
   assert.ok(f.current>=failAt);assert.equal(f.store.saved,0);assert.equal(f.hub+f.snapshot,0);
 }
});
await check(4,'지상·지하 불일치와 보정 주소에 의한 등록주소 덮어쓰기 차단',async f=>{
 assert.notEqual(hash(under),hash(above));f.move({rows:[mkRow(one,above)]});f.liveAddress=()=>under;
 await assert.rejects(f.save(one,f.body({originalAddressHash:hash(above)})));assert.equal(f.store.saved,0);
 f.move();f.liveAddress=()=>raw;await f.save();
 const r=await f.selected();assert.equal(r.originalAddress,raw);
 assert.equal(r.current.correctedSearchAddressHash,hash(under));assert.equal(r.current.originalAddressHash,hash(raw));
});
await check(5,'같은 상가 복수 고객을 코드별로 분리 저장하고 투영',async f=>{
 f.move({rows:[mkRow(),mkRow(two)],codes:[one,two]});
 await f.save();assert.equal((await f.selected(two)).revision,0);await f.save(two);
 const p=await f.project();assert.deepEqual(new Set(p.map(x=>x.customerCode)),new Set([one,two]));
 assert.equal(p[0].latitude,p[1].latitude);assert.equal(f.store.value.manualPins.operations,2);
});
await check(6,'같은 건물의 구주소와 현재 등록주소가 다르면 과거 좌표 보류',async f=>{
 await f.save();f.move({rows:[mkRow(one,under)],version:v2});f.liveAddress=()=>under;
 const p=(await f.project())[0];assert.equal(p.latitude,null);assert.equal(p.resolutionStatus,'ADDRESS_CHANGED_REVIEW_REQUIRED');
 const detail=await f.selected();assert.equal(detail.addressChanged,true);assert.equal(detail.revision,1);
 await assert.rejects(f.save(one,f.body({expectedRevision:1})));assert.equal(f.store.saved,1);
});
await check(7,'고객코드 교체 시 구코드의 수동 기록을 신코드에 자동 승계하지 않음',async f=>{
 await f.save();f.move({rows:[mkRow(two)],codes:[two],version:v2});
 assert.deepEqual(await f.project(),[]);assert.equal((await f.selected(two)).revision,0);await assert.rejects(f.selected(one));
 assert.equal(f.store.value.manualPins.customers[one].history.length,1);
});
await check(8,'90일 확정배차에서 이탈한 등록 고객은 선택·저장·지도 투영 제외',async f=>{
 await f.save();f.move({rows:[mkRow(),mkRow(two)],codes:[two],version:v2});
 await assert.rejects(f.selected());await assert.rejects(f.save(one,f.body({expectedRevision:1})));
 assert.equal(f.store.saved,1);assert.deepEqual(await f.project(),[]);
});
await check(9,'주소 변경 후 과거 좌표 미노출 및 신규 주소의 검증 좌표 보호',async f=>{
 await f.save();const old=await staffView(await f.project());
 const changed=mkRow(one,'테스트시 가상로 913');f.move({rows:[changed],version:v2});
 const current=await staffView(await f.project());
 for(const view of [old,current]){
  const p=view.apply({customerCode:one,currentAddressHash:changed.addressHash,coordinateAddressHash:changed.addressHash,
   lat:37.5,lng:127.1,coordinateStatus:'CONFIRMED',coordinateSource:'OFFICIAL_ADDRESS_DATA'});
  assert.equal(p.lat,37.5);assert.notEqual(p.coordinateSource,'MANUAL_PIN');
 }
 const noPoint=current.apply({customerCode:one,currentAddressHash:changed.addressHash});assert.equal(noPoint.lat,null);
});
await check(10,'실제 운영 등록판의 원본 ref.dispatchVersion과 배차 판본 불일치 차단',async f=>{
 f.move({version:v2,original:v1});await assert.rejects(f.save());assert.equal(f.store.saved,0);
});
await check(11,'저장 후 재기동 및 다음 수집 판본으로 전환해 고정핀과 증빙 유지',async f=>{
 await f.save();f.move({version:v2,rows:[{...mkRow(),customerName:'최신 시험점'}]});f.mount();
 const current=await f.selected();assert.equal(current.customerName,'최신 시험점');assert.equal(current.revision,1);
 const view=await staffView(await f.project()),p=view.apply({customerCode:one,currentAddressHash:hash(raw)});
 assert.equal(p.lat,point.latitude);assert.equal(p.coordinateAccuracy,'ADDRESS');
 assert.equal(p.coordinateEvidence,'CORRECTED_ADDRESS_CONFIRMED');assert.equal(f.store.saved,1);
});
await check(10,'최종 실시간 조회 중 배차 이탈로 판본이 바뀌면 저장 직전 재검증',async f=>{
 f.after=n=>{if(n===2)f.move({version:v2,rows:[mkRow(two)],codes:[two]});};
 await assert.rejects(f.save());assert.equal(f.store.saved,0);
});
await check(10,'부분 수집 269개 범위에서 차단',async f=>{
 f.move({n:269});await assert.rejects(f.save());assert.equal(f.store.saved+f.current,0);
});
await check(12,'직원 상세카드에서 보정 주소 대표·건물·실측 증빙 분리',async f=>{
 await f.save();const view=await staffView(await f.project());
 const p=view.apply({customerCode:one,currentAddressHash:hash(raw)});
 assert.match(label(p),/대표/);assert.doesNotMatch(label(p),/수동 확정|매장 직접 확인/);
 assert.match(label({...p,coordinateEvidence:'BUILDING_LOCATION',coordinateAccuracy:'BUILDING'}),/건물/);
 assert.match(label({...p,coordinateEvidence:'DIRECT_SITE_MEASUREMENT',coordinateAccuracy:'MANUAL'}),/직접|실측/);
});
