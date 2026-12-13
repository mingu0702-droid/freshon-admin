import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source=fs.readFileSync(new URL('../public/opsmap/map-phase2b-runtime.js',import.meta.url),'utf8');
const code=source.slice(source.indexOf('  let completedCodeQuery='),source.indexOf('  function normalizeApiStore('));
function setup(text='S12345',kind='store',updateQuery=true,storage=new Map()){
  const timers=new Map(),nodes={},classes=new Set();
  function node(){
    const callbacks={};
    return {addEventListener(type,fn){callbacks[type]=fn;},
      dispatchEvent(e){callbacks[e.type]?.(e);},setAttribute(k,v){this[k]=v;},
      fire(type,props={}){this.dispatchEvent({type,pointerType:'mouse',...props});}};
  }
  const input=Object.assign(node(),{value:text,focus(){document.activeElement=this;},getClientRects:()=>[{}]});
  const box=Object.assign(node(),{matches:()=>true,classList:{add:x=>classes.add(x),remove:x=>classes.delete(x)}});
  const hint={},toggle=node(),undo={},count={},map={dataset:{}};
  Object.assign(nodes,{'#query':input,'#map':map,'#autoClearUndo':undo,'#autoClearToggle':toggle,'#autoClearCount':count,'#clearQuery':{}});
  const document={activeElement:null,hasFocus:()=>true};
  const ctx={document,state:{mode:'BASE_60D'},searchFlight:null,searchSequence:0,searchInputAt:0,
    window:Object.assign(node(),{sessionStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)}}),
    temporarySearchLabel:row=>row.address,performance,Event,requestAnimationFrame:f=>f(),recentSearches:null,
    setTimeout(fn,ms){timers.set(ms,fn);return ms;},clearTimeout(ms){timers.delete(ms);},
    $:selector=>nodes[selector]};
  vm.runInNewContext(code,ctx);
  ctx.bindCodeReentry(input,box,{querySelector:ctx.$},hint);
  ctx.startSearchTrace(null,text,{updateQuery}).finish(kind,kind==='store'?{customerCode:'S12345',customerName:'selected'}:
    kind==='temporary'?{address:'road 12',searchTemporary:true}:null);
  return {input,box,ctx,document,hint,toggle,undo,count,storage,classes,timers,
    expire:(ms=500)=>timers.get(ms)?.()};
}

test('code or selected name clears after 500ms, counts once, restores only the field',()=>{
  for(const text of ['S12345','selected']){
    const f=setup(text);
    f.box.fire('pointerenter');f.box.fire('pointermove');
    assert.equal(f.input.value,'selected');assert.equal(f.hint.textContent,'0.5초 후 자동삭제');
    assert.equal(f.timers.size,1);assert.equal(f.undo.disabled,true);
    f.expire();assert.equal(f.input.value,'');assert.equal(f.document.activeElement,f.input);
    assert.equal(f.count.textContent,'삭제 1회');assert.equal(f.undo.disabled,false);
    assert.equal(f.hint.textContent,'자동삭제 완료 · 바로 입력하세요.');
    f.expire(2000);assert.equal(f.hint.hidden,true);
    f.undo.onclick();f.box.fire('pointerenter');f.expire();
    assert.equal(f.input.value,'selected');assert.equal(f.undo.disabled,true);
    assert.equal(f.count.textContent,'삭제 1회');
    assert.equal(f.hint.textContent,'이전 검색어가 복원되었습니다.');
  }
});
test('no clearing or counting on pass-through, touch, edits, composition, another editor or pending lookup',()=>{
  for(const mode of ['pointerleave','pointerdown','touch','input','compositionstart','busy','editor','new-search','disabled','blur']){
    const f=setup();f.box.fire('pointerenter',{pointerType:mode==='touch'?'touch':'mouse'});
    if(mode==='busy')f.ctx.searchFlight={};
    else if(mode==='editor')f.document.activeElement={closest:()=>true};
    else if(mode==='new-search')f.ctx.startSearchTrace(null,'S23456');
    else if(mode==='disabled')f.toggle.onclick();
    else if(mode==='blur')f.ctx.window.fire('blur');
    else if(mode.startsWith('pointer'))f.box.fire(mode);
    else f.input.fire(mode);
    f.expire();assert.equal(f.input.value,'selected',mode);assert.notEqual(f.document.activeElement,f.input);
    assert.equal(f.hint.hidden,true);assert.equal(f.count.textContent,'삭제 0회');assert.equal(f.undo.disabled,true);
  }
});
test('recent history, errors and unfinished keyword candidates stay intact',()=>{
  for(const args of [['shop','matches'],['road 1','matches'],['S12345','store',false],['S12345','error']]){
    const f=setup(...args);const value=f.input.value;f.box.fire('pointerenter');f.expire();assert.equal(f.input.value,value);
  }
});
test('tab settings persist without the query, undo never overwrites typing',()=>{
  const f=setup('S12345','matches');f.box.fire('pointermove');f.expire();f.input.value='S2';f.input.fire('input');f.undo.onclick();
  assert.equal(f.input.value,'S2');assert.equal(f.undo.disabled,true);f.toggle.onclick();
  const g=setup('S12345','matches',true,f.storage);
  g.box.fire('pointerenter');g.expire();assert.equal(g.input.value,'S12345');assert.equal(g.count.textContent,'삭제 1회');
  assert.equal(g.toggle['aria-pressed'],'false');assert.equal(g.undo.disabled,true);
  assert.deepEqual(JSON.parse([...f.storage.values()][0]),{enabled:false,count:1});
});

test('temporary pin allows reentry and undo without resetting the map or touching history restores',()=>{
  const f=setup('road 12 (shop)','temporary');
  f.box.fire('pointerenter');f.expire();
  assert.equal(f.input.value,'');assert.equal(f.document.activeElement,f.input);
  assert.equal(f.count.textContent,'삭제 1회');assert.equal(f.undo.disabled,false);
  f.undo.onclick();f.box.fire('pointermove');f.expire();
  assert.equal(f.input.value,'road 12');assert.equal(f.count.textContent,'삭제 1회');
  const recent=setup('draft','temporary',false);
  recent.box.fire('pointerenter');recent.expire();
  assert.equal(recent.input.value,'draft');assert.equal(recent.count.textContent,'삭제 0회');
});
