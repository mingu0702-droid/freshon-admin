import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import '../public/opsmap/phase2b-ui-helpers.js';
import '../public/opsmap/map-view-policy.js';

const source=readFileSync(new URL('../public/opsmap/map-phase2b-runtime.js',import.meta.url),'utf8');
const section=(start,end)=>source.slice(source.indexOf('  function '+start+'('),source.indexOf('  function '+end+'('));
const code=section('markerPinKey','markerIsSelected')+section('selectFranchiseStoreByCode','markerElement');
const row=(customerCode,lng,lat=37.5)=>({customerCode,customerName:'브랜드 '+customerCode+'점',lat,lng,vehicle:'104'});
const project=store=>({x:(store.lng-127)*10000,y:(store.lat-37.5)*10000+70});
const viewport={width:390,height:540};
function harness(values={}){
  const state={mode:'BASE_60D',map:{getLevel:()=>6},selected:null};
  const element=()=>({children:[],dataset:{},style:{setProperty(k,v){this[k]=v;}},classList:{toggle(){}},
    append(...items){this.children.push(...items);},setAttribute(k,v){this[k]=v;}});
  return vm.runInNewContext(code+'\n({state,selectFranchiseStoreByCode,franchiseViewportPins,franchisePinAppearance,franchiseMarkerElement})',
    {state,adjacent:null,franchiseView:true,dateReady:true,document:{createElement:element},markerIsSelected:()=>false,
      bindMapMarkerSelection(button,store,kind){button.kind=kind;},...values});
}

test('franchise viewport trims the buffered query and keeps the real anchor and exact co-location picker',()=>{
  const a=row('A',127.001),b=row('B',127.001),c=row('C',127.007),d=row('D',127.031);
  const rows=MapViewPolicy.exactLocations([a,b,c,d,row('OUT',126.999)]);
  const {state,franchiseViewportPins:draw}=harness();
  const {pins,codes}=draw(rows,project,viewport,5);
  assert.deepEqual([...codes],['A','B','C','D']);
  assert.equal(pins.length,2);
  assert.equal(pins[0].clusterKind,'franchise');
  assert.equal(pins[0].lng,a.lng);
  assert.equal(pins[0].clusterCount,3);
  assert.equal(pins[1],d);
  state.selected=b;
  const selected=draw(rows,project,viewport,2).pins[0];
  assert.equal(selected.customerCode,'B');
  assert.equal(selected.clusterRows.length,2);
  assert.equal(selected.clusterCount,undefined);
  assert.equal(rows[0].clusterKind,'location');
  assert.equal(rows[0].customerCode,'');
});

test('brand legend controls colors, zoom exposes the store name and grouping never exposes a vehicle',()=>{
  const {franchisePinAppearance:style,franchiseMarkerElement:marker}=harness();
  const a=row('A',127.001),b=row('B',127.001);
  const settings={codes:new Map([['A','커피'],['B','빵']]),colorForBrand:brand=>brand==='커피'?'#123456':'hsl(62 62% 35%)'};
  assert.equal(style(a,settings,5).storeName,'');
  const single=marker(a,style(a,settings,2));
  assert.equal(single.kind,'franchise');
  assert.equal(single.style['--fa-pin'],'#123456');
  assert.equal(single.children[0].children[1].textContent,a.customerName);
  const group=MapViewPolicy.exactLocations([a,b])[0];
  const mixed=style(group,settings,2);
  assert.equal(mixed.label,'2개 매장');
  assert.deepEqual([...mixed.colors],['#123456','hsl(62 62% 35%)']);
  assert.doesNotMatch(mixed.title,/104|호차/);
  settings.codes.set('B','커피');
  assert.equal(style(group,settings,2).count,2);
  assert.equal(style(group,settings,2).label,'커피');
});

test('the list opens only an eligible verified customer in the current 90-day scope',()=>{
  const a=row('A',127.001),calls=[];
  const {state,selectFranchiseStoreByCode:select}=harness({
    storesByCode:new Map(['A','B','C','D'].map(key=>[key,key==='A'?a:row(key,127.002)])),
    recentOperationsReport:{complete:true,latest:new Set(['A','B','C'])},
    franchiseLayer:{contains:key=>key!=='B'},hasVerifiedStageStorePoint:item=>item.customerCode!=='C',
    allStores:[a],focusMapPoint:(item,{pinOffset})=>calls.push([item,pinOffset.x,pinOffset.y]),
    renderStops:(items,opts)=>calls.push([items.length,opts.viewportOnly]),
    jumpToMapRegion:(item,zoom)=>calls.push([item,zoom]),selectStore:(item,el,zoom)=>calls.push([item,el,zoom]),
  });
  for(const code of ['B','C','D'])assert.equal(select(code),false);
  assert.equal(select('A'),true);
  assert.deepEqual(calls,[[a,2],[a,null,false],[a,0,0],[1,true]]);
  state.mode='DATE_ROUTE';
  assert.equal(select('A'),false);
});
