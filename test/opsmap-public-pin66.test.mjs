import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

// 실제 UI 모듈을 가상 DOM과 가짜 응답으로 실행한다. 브라우저·외부 요청 없음.
const source=readFileSync(new URL('../public/opsmap/manual-map-pins.mjs',import.meta.url),'utf8').replace(/^import[^\n]+\n/,'');
const corrected='CORRECTED_ADDRESS_CONFIRMED',code='X990001',query='가상시 시험로 지하 911';
const lat=37.1234567890123,lng=127.123456789012,coords=lat+', '+lng;
async function fixture(canWrite=true){
 const ids=new Map(),events=new Map(),calls=[],saved=[],map={getLevel:()=>4,setLevel(){},panTo(){}};
 function el(tag){
  const children=[],handlers={};
  return {
   set id(value){ids.set(value,this);this.key=value;},get id(){return this.key;},
   value:'',hidden:false,dataset:{},classList:{add(){},remove(){}},setAttribute(){},append(...items){children.push(...items);},
   before(){},after(){},removeEventListener(){},replaceChildren(){for(const item of children){item.replaceChildren();ids.delete(item.id);}children.length=0;},
   addEventListener(type,fn){handlers[type]=fn;},change(value,type='input'){this.value=value;this['on'+type]?.();handlers[type]?.();},
   querySelector(){return null;}
  };
 }
 const body=el('body'),area=el('map');
 const document={body,createElement:el,querySelector(q){
  if(q==='#map'||q==='#periodStoreListSection')return area;
  return ids.get(q.slice(1))||null;
 }};
 const window={MapUiLocalBridge:{state:{map},isStagePreview:()=>true,stores:()=>[],refreshManualCoordinates(){},initMap:async()=>{},selectNavigationStore(){}},
   addEventListener:(type,fn)=>events.set(type,[...(events.get(type)||[]),fn]),dispatchEvent(){}};
 let mapClick;
 const kakao={maps:{LatLng:class{},Marker:class{setPosition(){}setMap(){}},
  event:{addListener(_target,type,fn){if(type==='click')mapClick=fn;},removeListener(){}}}};
 const fetch=async(url,options)=>{
  const path=url.split('/').at(-1);calls.push(path);
  const ok=data=>({ok:true,status:200,json:async()=>({ok:true,data,csrfToken:'synthetic'})});
  if(path==='projection')return ok([]);
  if(path===code)return ok({canWrite,customerName:'검증점',originalAddress:'가상시 시험로 911',originalAddressHash:'a'.repeat(64),revision:2,history:[]});
  if(path==='search')return ok([{latitude:lat,longitude:lng}]);
  if(path==='save'){saved.push(JSON.parse(options.body));return ok({});}
  throw Error('예상 밖 요청');
 };
 runInNewContext(source,{window,document,kakao,addressRegion(){},dispatchCenter(){},manualPinTargetCodes:()=>[],
   fetch,crypto:{randomUUID},AbortController,AbortSignal,Event,queueMicrotask,setTimeout,clearTimeout});
 const api=window.MapManualPins,open=()=>api.open(code),get=name=>ids.get('manualPin'+name);
 await api.refresh();await open();
 const changeKind=value=>get('Verification').change(value,'change');
 function authorize(value=coords){
  changeKind(corrected);get('SearchAddress').change(query);get('PublicPoint').change(value);get('PublicConfirm').onclick();
 }
 return {get,calls,saved,open,changeKind,authorize,
  mapSelect:(y,x)=>mapClick({latLng:{getLat:()=>y,getLng:()=>x}}),
  fire:(type,detail)=>events.get(type).forEach(fn=>fn({detail})),
  save:()=>get('Save').onclick()};
}
test('쓰기 권한이 없으면 입력란을 만들지 않고 기존 지도 저장도 차단',async()=>{
 const f=await fixture(false);f.changeKind(corrected);assert.equal(f.get('PublicPoint'),undefined);
 f.mapSelect(lat,lng);await f.save();assert.equal(f.saved.length,0);
});
test('보정 주소 확인에서만 표시하며 입력 후 확인과 저장은 독립 동작',async()=>{
 const f=await fixture();assert.ok(f.get('Public').hidden);f.changeKind('DIRECT_SITE_MEASUREMENT');
 assert.ok(f.get('Public').hidden);f.authorize();assert.equal(f.get('Public').hidden,false);
 assert.equal(f.saved.length,0);assert.equal(f.get('Save').disabled,false);await f.save();
 assert.equal(f.saved.length,1);assert.deepEqual(f.calls,['projection',code,'save','projection']);
 const body=f.saved[0];assert.equal(body.latitude,lat);assert.equal(body.longitude,lng);
 assert.equal(body.correctedSearchAddress,query);assert.equal(body.verificationKind,corrected);
 assert.equal(body.expectedRevision,2);assert.equal(body.originalAddressHash,'a'.repeat(64));
});
test('빈 주소와 원주소, 범위 밖, 위경도 역순 및 숫자 형식 오류를 차단',async()=>{
 const f=await fixture();
 for(const bad of ['', '127.9,37.5','39.6,127.0','37.5,132.1','37e0,127.0','37.5,127.0 메모']){
  f.authorize(bad);await f.save();assert.equal(f.get('Save').disabled,true);
 }
 for(const bad of ['','가상시 시험로 911']){
  f.get('SearchAddress').change(bad);f.get('PublicPoint').change(coords);f.get('PublicConfirm').onclick();await f.save();
 }
 assert.equal(f.saved.length,0);
});
test('주소·종류·좌표 변경 및 재선택과 판본 교체 후 재승인 필수',async()=>{
 const f=await fixture();
 for(const modify of [()=>f.get('SearchAddress').change('가상시 바뀐주소 42'),
    ()=>f.changeKind('BUILDING_LOCATION'),()=>f.get('PublicPoint').change('37.52,127.04'),
    ()=>f.fire('map-store-selected',{customerCode:code}),()=>f.fire('map-stores-replaced')]){
   f.authorize();modify();assert.equal(f.get('Save').disabled,true);await f.save();
 }
 assert.equal(f.saved.length,0);f.authorize();await f.save();assert.equal(f.saved.length,1);
});
test('이벤트 없는 변경도 저장 직전에 승인된 주소·종류·좌표와 대조',async()=>{
 for(const field of ['SearchAddress','Verification','PublicPoint']){
  const f=await fixture();f.authorize();f.get(field).value='변경';await f.save();assert.equal(f.saved.length,0);
 }
});
test('미리보기와 중복된 좌표는 재입력·반올림·패널 재개방 시에도 저장할 수 없음',async()=>{
 const f=await fixture();f.authorize();await f.get('Search').onclick();
 for(const value of [coords,lat.toFixed(6)+','+lng.toFixed(6)]){
  f.authorize(value);await f.save();assert.equal(f.get('Save').disabled,true);
 }
 await f.open();f.authorize();await f.save();assert.equal(f.saved.length,0);
 f.mapSelect(lat,lng);await f.save();assert.equal(f.saved.length,0);
 f.authorize('37.45,127.45');await f.save();assert.equal(f.saved.length,1);
});
test('기존 지도 지정 동작과 고객 전환의 편집 취소 유지',async()=>{
 const f=await fixture();f.authorize();f.fire('map-store-selected',{customerCode:'X990002'});
 assert.equal(f.get('Editor').hidden,true);await f.open();f.changeKind('BUILDING_LOCATION');
 f.mapSelect(lat,lng);await f.save();assert.equal(f.saved[0].verificationKind,'BUILDING_LOCATION');
});
