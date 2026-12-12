import assert from 'node:assert/strict';
import test from 'node:test';
import {createLegalBoundaryLayer,mountMapBoundaries} from '../public/opsmap/map-legal-boundaries.mjs';

const source={schema:'opsmap-legal-boundaries-v1',kind:'LEGAL_EMD',
  sourceUrl:'https://www.data.go.kr/data/15029173/standard.do',license:'KOGL-1'};
const boundary=[[127,37],[127.1,37],[127.1,37.1],[127,37]];
const box=[127,37,127.1,37.1];
const otherBox=[129,35,129.1,35.1];
const row={code:'1168010600',box,rings:[boundary]};
const verified={...source,state:'VERIFIED',sourceDate:'2026-12-01',sourceSha256:'a'.repeat(64),shards:[
  {file:'emd-11680.json',box,bytes:1000},{file:'emd-26110.json',box:otherBox,bytes:1000}
]};
const flush=async()=>{for(let i=0;i<14;i++)await Promise.resolve();};
function fixture({manifest=verified,rows=[row],hold=false,read=null}={}){
  const requests=[], overlays=[], listeners=new Set(), states=[];
  let level=13, bounds=box, release;
  const waiting=new Promise(resolve=>{release=resolve;});
  const map={getLevel:()=>level,getBounds:()=>({
    getSouthWest:()=>({getLng:()=>bounds[0],getLat:()=>bounds[1]}),
    getNorthEast:()=>({getLng:()=>bounds[2],getLat:()=>bounds[3]})
  })};
  const maps={
    event:{addListener(map,event,fn){assert.equal(event,'idle');listeners.add(fn);},removeListener(map,event,fn){listeners.delete(fn);}},
    LatLng:class {constructor(lat,lng){this.lat=lat;this.lng=lng;}},
    Polyline:class {constructor(options){this.options=options;this.map=options.map;overlays.push(this);}setMap(value){this.map=value;}}
  };
  const layer=createLegalBoundaryLayer({map,maps,report:(status,meta)=>states.push({status,meta}),
    async fetchJson(name,signal){
      requests.push({name,signal});
      if(read)return read(name);
      if(name==='manifest.json')return manifest;
      if(hold)await waiting;
      return {...source,sourceDate:verified.sourceDate,rows};
    },
    async importCoarse(){
      requests.push({name:'coarse-module'});
      return {loadCoarseMapBoundaries:async province=>{
        requests.push({name:province??'national'});
        return [[province?'서울특별시 강남구':'서울특별시',[127,37],[[boundary]]]];
      },coarseBoundaryPath:parts=>parts.flat()};
    }
  });
  function view(next,nextBounds=box){level=next;bounds=nextBounds;for(const idle of listeners)idle();}
  return {layer,requests,overlays,listeners,states,view,release};
}
const names=f=>f.requests.map(v=>v.name);

test('OFF has zero map work; ON selects coarse zoom levels and approved viewport shards only',async()=>{
  const f=fixture();
  f.view(6);
  assert.deepEqual(names(f),[]);
  assert.equal(f.listeners.size,0);
  f.view(13);
  f.layer.setEnabled(true);
  await flush();
  assert.equal(f.states.at(-1).status,'PROVINCE');
  assert.deepEqual(names(f),['coarse-module','national']);
  f.view(9);await flush();
  assert.equal(f.states.at(-1).status,'DISTRICT');
  f.view(6);await flush();
  assert.equal(f.states.at(-1).status,'READY');
  assert.equal(f.states.at(-1).meta.sourceDate,verified.sourceDate);
  assert.deepEqual(names(f).slice(-2),['manifest.json','emd-11680.json']);
  assert.equal(f.overlays.filter(p=>p.map).length,1);
  assert.deepEqual(f.overlays.map(o=>o.options.strokeWeight),[4,3,2]);
  assert.deepEqual(f.overlays.map(o=>o.options.strokeColor),['#181c21','#282f37','#343d47']);
  for(const {options} of f.overlays){
    assert.ok(options.strokeOpacity>=.75);
    assert.equal(options.clickable,false);
    assert.equal(options.zIndex,0);
    assert.ok(!('fillColor' in options));
  }
  f.view(5);await flush();
  assert.equal(names(f).filter(name=>name==='emd-11680.json').length,1);
  f.layer.setEnabled(false);
  assert.equal(f.listeners.size,0);
  assert.equal(f.overlays.filter(p=>p.map).length,0);
  const before=names(f);
  f.view(6);await flush();
  assert.deepEqual(names(f),before);
});

test('unavailable or administrative detailed data uses explicitly identified district fallback',async()=>{
  for(const manifest of [{...source,state:'UNAVAILABLE',shards:[]},{...verified,kind:'ADMINISTRATIVE_EMD'}]){
    const f=fixture({manifest});
    f.view(5);
    f.layer.setEnabled(true);
    await flush();
    assert.equal(f.states.at(-1).status,'DISTRICT_FALLBACK');
    assert.equal(f.overlays.at(-1).options.strokeWeight,3);
    assert.equal(f.states.at(-1).meta.kind,'DISTRICT');
    assert.ok(!names(f).includes('emd-11680.json'));
  }
  const invalid=fixture({rows:[{...row,code:'1168069'}]});
  invalid.view(6);invalid.layer.setEnabled(true);await flush();
  assert.equal(invalid.states.at(-1).status,'DISTRICT_FALLBACK');
});

test('disabling during a shard read aborts and prevents late overlays',async()=>{
  const f=fixture({hold:true});
  f.view(6);
  f.layer.setEnabled(true);
  await flush();
  assert.equal(names(f).at(-1),'emd-11680.json');
  f.layer.setEnabled(false);
  assert.equal(f.requests.at(-1).signal.aborted,true);
  f.release();
  await flush();
  assert.equal(f.states.at(-1).status,'OFF');
  assert.deepEqual(f.overlays,[]);
  assert.equal(f.listeners.size,0);
});

test('a detailed viewport over its byte budget suggests zoom and reads no detailed shards',async()=>{
  const manifest={...verified,shards:[
    {file:'emd-a.json',box,bytes:1800000},{file:'emd-b.json',box,bytes:1800000}
  ]};
  const f=fixture({manifest});
  f.view(6);f.layer.setEnabled(true);await flush();
  assert.equal(f.states.at(-1).status,'DETAIL_ZOOM_IN');
  assert.equal(names(f).some(name=>name.startsWith('emd-')),false);
});

test('franchise mode suspends the operating legal overlay and resumes only a previously enabled layer',async t=>{
  const fakeWindow=new EventTarget();
  const activeListeners=new Set();
  const requests=[];
  const overlays=[];
  let franchise=false;
  fakeWindow.MapStaffEntry={session:()=>true,registerPurge(){}};
  fakeWindow.MapUiLocalBridge={state:{map:{getLevel:()=>5,getBounds:()=>({
    getSouthWest:()=>({getLng:()=>box[0],getLat:()=>box[1]}),
    getNorthEast:()=>({getLng:()=>box[2],getLat:()=>box[3]})
  })}}};
  fakeWindow.kakao={maps:{
    event:{addListener(_map,_event,callback){activeListeners.add(callback);},
      removeListener(_map,_event,callback){activeListeners.delete(callback);}},
    LatLng:class {},
    Polyline:class {constructor(options){this.map=options.map;overlays.push(this);}setMap(value){this.map=value;}}
  }};
  t.mock.method(globalThis,'fetch',async url=>{
    const name=url.pathname.split('/').at(-1);
    requests.push(name);
    return Response.json(name==='manifest.json'?verified:{...source,sourceDate:verified.sourceDate,rows:[row]});
  });
  globalThis.window=fakeWindow;
  globalThis.document={body:{classList:{contains:()=>franchise}}};
  t.after(()=>{delete globalThis.window;delete globalThis.document;});
  const button={setAttribute(){},classList:{toggle(){}}};
  const toggle=mountMapBoundaries({buttons:[button],statuses:[{}]});
  function switchView(active){
    franchise=active;
    fakeWindow.dispatchEvent(new CustomEvent('map-franchise-view-changed',{detail:{active}}));
  }
  const settle=()=>new Promise(resolve=>setImmediate(resolve));
  switchView(true);
  toggle();
  switchView(false);
  await settle();
  assert.deepEqual(requests,[]);
  toggle();
  await settle();
  assert.equal(activeListeners.size,1);
  assert.ok(overlays.some(overlay=>overlay.map));
  switchView(true);
  assert.equal(activeListeners.size,0);
  assert.ok(overlays.every(overlay=>!overlay.map));
  const pausedRequests=requests.slice();
  await settle();
  assert.deepEqual(requests,pausedRequests);
  switchView(false);
  await settle();
  assert.equal(activeListeners.size,1);
  assert.ok(overlays.some(overlay=>overlay.map));
});

test('a missing old shard refreshes the manifest once without reusing the wrong file',async()=>{
  const file='emd-11680-1.json', old='b'.repeat(64), next='c'.repeat(64);
  let manifestReads=0;
  const f=fixture({read(name){
    if(name==='manifest.json') {
      manifestReads++;
      return {...verified,release:manifestReads===1?old:next,shards:[{file,box,bytes:1000}]};
    }
    if(name===old+'/'+file)throw Error('LEGAL_BOUNDARY_SHARD_MISSING');
    assert.equal(name,next+'/'+file);
    return {...source,sourceDate:verified.sourceDate,rows:[row]};
  }});
  f.view(5);f.layer.setEnabled(true);await flush();
  assert.deepEqual(names(f),['manifest.json',old+'/'+file,'manifest.json',next+'/'+file]);
  assert.equal(f.states.at(-1).status,'READY');
});
