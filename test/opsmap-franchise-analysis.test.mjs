import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {setImmediate as settle} from 'node:timers/promises';
import {createFranchiseRegions,franchiseBusinesses,franchiseScope,mountFranchiseLayer} from '../public/opsmap/franchise-layer.mjs';

const read=name=>JSON.parse(readFileSync(new URL('../public/opsmap/assets/franchise-boundaries-v1/'+name, import.meta.url)));
const regions=createFranchiseRegions(read('regions.json'));
const stores=[
 ['S1','할맥 남양주A','경기 남양주시',true],['S2','할맥 남양주B','경기 남양주시',false],
 ['S3','준코 남양주','경기 남양주시',true],['S4','후참잘 광주','경기 광주시',true],
 ['S5','준코 서울','서울 강남구',true],['S6','(RS) 할맥','경기 남양주시',true],
 ['S7','N+ 준코','경기 남양주시',true],['S8','할맥 미배차','경기 남양주시',true]
].map(([customerCode,customerName,address,located])=>({customerCode,customerName,address,located}));
const latest=new Map(stores.slice(0,-1).map(row=>[row.customerCode,'2026-12-11']));
const isLocated=row=>row.located;
const entries=franchiseBusinesses(stores,latest,regions,isLocated);
const district='경기도 남양주시', beer='역전할머니맥주';
test('regional ranking, national comparison, checked brands and validated pin count are independent',()=>{
  const selected=new Set([beer,'준코']);
  const scope=franchiseScope(entries,selected,'경기도',district);
  assert.deepEqual(scope.ranking.slice(0,2),[[beer,2],['준코',1]]);
  assert.equal(scope.national.get('준코'),2);
  assert.equal(scope.total,3);assert.equal(scope.missing,1);
  assert.deepEqual([...scope.codes.keys()],['S1','S3']);
  assert.notEqual(scope.colorForBrand(beer),scope.colorForBrand('준코'));
  const empty=franchiseScope(entries,new Set(),'경기도',district);
  assert.equal(empty.total,0);assert.equal(empty.codes.size,0);
  assert.deepEqual(empty.ranking,scope.ranking);
  const current=franchiseScope(entries,null,'경기도');
  assert.equal(current.areas.get(district).total,3);
  assert.equal(current.areas.get('경기도 광주시').total,1);
});

// Minimal host for click/state transitions only. Read real SGIS display assets
// locally and never request the SDK or call a private service.
class Element extends EventTarget{
  constructor(tag){super();this.tag=tag;this.children=[];this.attrs=new Map();this.style={setProperty(){}};this.dataset={};}
  append(...nodes){this.children.push(...nodes.filter(node=>typeof node==='object'));}
  replaceChildren(...nodes){this.children=[];this.append(...nodes);}
  setAttribute(k,v){this.attrs.set(k,v);}
  getAttribute(k){return this.attrs.get(k);}
  get lastElementChild(){return this.children.at(-1);}
  getBoundingClientRect(){return {top:0,bottom:55};}
  click(){if(!this.disabled)this.dispatchEvent(new Event('click'));}
  focus(){}
  querySelectorAll(tag){return this.children.flatMap(n=>n.tag===tag?[n]:n.querySelectorAll(tag));}
}
test('national → Gyeonggi → Namyangju → store and back; no stale district data or overlays on exit',async t=>{
  const before={window:globalThis.window,document:globalThis.document};
  globalThis.window=Object.assign(new EventTarget(),{matchMedia:()=>({matches:true})});
  globalThis.document={createElement:tag=>new Element(tag)};
  t.after(()=>Object.assign(globalThis,before));
  const requests=[], items=new Set(), listeners=new Set();
  t.mock.method(globalThis,'fetch',async url=>{
    const name=url.pathname.split('/').at(-1);
    requests.push(name);
    return {ok:true,json:async()=>read(name)};
  });
  class Shape{
    constructor(o){this.options=o;}
    setMap(map){if(map)items.add(this);else items.delete(this);}
  }
  const maps={Polygon:Shape,CustomOverlay:Shape,LatLng:class{},LatLngBounds:class{},
    event:{addListener:(_shape,_name,handler)=>listeners.add(handler),removeListener:(_shape,_name,handler)=>listeners.delete(handler)}};
  const map={getCenter(){},getLevel(){return 10;},setCenter(){},setBounds(){},relayout(){}};
  const host=new Element('div');host.parentNode=new Element('div');
  const state={eligible:true,map,rows:stores,latest,isLocated};
  let selected,view;
  const redraw=()=>{view=layer.prepare(state);};
  const layer=mountFranchiseLayer({host,maps,regions,redraw,selectStoreByCode:code=>{selected=code;}});
  const [panel,summary]=host.parentNode.children;
  const [head,,actions,,brands,storeList]=panel.children;
  const [trail,metrics,,areas]=summary.children;
  const region=name=>areas.children[1].children.find(item=>item.children[0].textContent===name);
  assert.equal(requests.length,0);
  layer.open(map);await settle();
  assert.equal(view.pins,false);
  region('경기도').click();await settle();
  region('남양주시').click();await settle();
  assert.deepEqual(requests,['national.json','province-2.json']);
  assert.equal(view.pins,true);assert.equal(items.size,0);
  assert.deepEqual([...view.codes.keys()],['S1','S3']);
  brands.children[0].children[2].click();
  assert.deepEqual([...view.codes.keys()],['S1']);
  assert.equal(trail.lastElementChild.textContent,'남양주시');
  assert.equal(metrics.children[2].lastElementChild.textContent,'1개');
  assert.equal(metrics.children[1].lastElementChild.textContent,'1곳');
  assert.equal(metrics.children[4].lastElementChild.textContent,'2곳');
  const check=brands.children[1].children[0];check.checked=true;check.onchange();
  assert.deepEqual([...view.codes.keys()],['S1','S3']);
  layer.setVisibleStores({count:2,markerCount:1,selectedCode:''});
  assert.equal(metrics.children[3].lastElementChild.textContent,'1');
  brands.children[0].children[3].children[0].click();
  assert.equal(storeList.children.length,1);
  storeList.children[0].click();
  assert.equal(selected,'S1');assert.equal(panel.dataset.collapsed,'true');
  head.children[2].click();head.children[0].click();
  // Brand switch after inspecting a formerly selected storefront at street scale.
  let jumps=0;
  stores[2].lat=37;stores[2].lng=127;
  map.getBounds=()=>({contain:()=>false});map.jump=()=>{jumps++;};
  brands.children[1].children[2].click();
  assert.equal(jumps,1);
  map.getBounds=()=>({contain:()=>true});
  brands.children[1].children[2].click();
  assert.equal(jumps,1);
  actions.children[1].click();assert.equal(view.codes.size,0);
  assert.equal(jumps,1);
  delete map.getBounds;
  actions.children[0].click();assert.equal(view.codes.size,2);
  state.latest=new Map([['S8','2026-12-12']]);redraw();
  assert.deepEqual([...view.codes.keys()],['S8']);
  trail.children[0].click();await settle();
  assert.equal(view.pins,false);assert.ok(items.size>0);
  layer.close();
  assert.equal(items.size,0);assert.equal(listeners.size,0);
  assert.ok(panel.hidden&&summary.hidden);
  assert.equal(requests.length,2);
});

