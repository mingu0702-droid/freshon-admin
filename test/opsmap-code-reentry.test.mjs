import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source=fs.readFileSync(new URL('../public/opsmap/map-phase2b-runtime.js',import.meta.url),'utf8');
const code=source.slice(source.indexOf('  let completedCodeQuery='),source.indexOf('  function normalizeApiStore('));
function setup(text='S12345',kind='store',updateQuery=true){
  let pending;
  const listeners={},clear={},map={dataset:{}};
  const input={value:text,addEventListener:(type,fn)=>listeners[type]=fn,
    focus:()=>document.activeElement=input,matches:()=>true};
  const document={activeElement:null,hasFocus:()=>true};
  const ctx={document,state:{mode:'BASE_60D'},searchFlight:null,searchSequence:0,searchInputAt:0,
    performance,requestAnimationFrame:f=>f(),recentSearches:null,
    setTimeout(fn,ms){assert.equal(ms,200);pending=fn;return 1;},clearTimeout(){pending=null;},
    $:s=>({'#clearQuery':clear,'#map':map,'#query':input})[s]};
  vm.runInNewContext(code,ctx);
  ctx.bindCodeReentry(input);
  ctx.startSearchTrace(null,text,{updateQuery}).finish(kind,kind==='store'?{customerCode:'S12345',customerName:'selected'}:null);
  return {input,ctx,document,clear,enter:(pointerType='mouse')=>listeners.pointerenter({pointerType}),listeners,expire:()=>pending?.()};
}
test('code result label clears after 200 ms and focuses without emitting input',()=>{
  const f=setup();f.enter();assert.equal(f.input.value,'selected');f.expire();
  assert.equal(f.input.value,'');assert.equal(f.document.activeElement,f.input);assert.equal(f.clear.hidden,true);
});
test('no clearing on pass-through, touch, pending searches, edits or another editor',()=>{
  for(const mode of ['pointerleave','pointerdown','touch','input','compositionstart','busy','editor','new-search']){
    const f=setup();f.enter(mode==='touch'?'touch':'mouse');
    if(mode==='busy')f.ctx.searchFlight={};
    else if(mode==='editor')f.document.activeElement={matches:()=>true};
    else if(mode==='new-search')f.ctx.startSearchTrace(null,'S23456');
    else f.listeners[mode]?.();
    f.expire();assert.equal(f.input.value,'selected',mode);assert.notEqual(f.document.activeElement,f.input);
  }
});
test('name, address, recent history and errors do not arm code reentry',()=>{
  for(const args of [['shop'],['road 1'],['S12345','store',false],['S12345','error']]){
    const f=setup(...args);const value=f.input.value;f.enter();f.expire();assert.equal(f.input.value,value);
  }
});
