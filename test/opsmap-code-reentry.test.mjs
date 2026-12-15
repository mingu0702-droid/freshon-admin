import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source=fs.readFileSync(new URL('../public/opsmap/map-phase2b-runtime.js',import.meta.url),'utf8');
const code=source.slice(source.indexOf('  let completedCodeQuery='),source.indexOf('  function normalizeApiStore('));
function setup(text='S12345',kind='store',updateQuery=true,storage=new Map()){
  const timers=new Map(),nodes={},classes=new Set(),scheduled=[];
  function node(){
    const callbacks={};
    return {addEventListener(type,fn){callbacks[type]=fn;},
      dispatchEvent(e){callbacks[e.type]?.(e);},setAttribute(k,v){this[k]=v;},
      fire(type,props={}){this.dispatchEvent({type,pointerType:'mouse',...props});}};
  }
  const input=Object.assign(node(),{value:text,focus(){document.activeElement=this;},getClientRects:()=>[{}]});
  const box=Object.assign(node(),{matches:()=>true,classList:{add:x=>classes.add(x),remove:x=>classes.delete(x)}});
  const hint={},toggle=node(),undo={},map={dataset:{}};
  Object.assign(nodes,{'#query':input,'#map':map,'#autoClearUndo':undo,'#autoClearToggle':toggle,'#clearQuery':{}});
  const document={activeElement:null,hasFocus:()=>true};
  const ctx={document,state:{mode:'BASE_60D'},searchFlight:null,searchSequence:0,searchInputAt:0,
    window:Object.assign(node(),{sessionStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)}}),
    temporarySearchLabel:row=>row.address,performance,Event,requestAnimationFrame:f=>f(),recentSearches:null,
    setTimeout(fn,ms){scheduled.push(ms);timers.set(ms,fn);return ms;},clearTimeout(ms){timers.delete(ms);},
    $:selector=>nodes[selector]};
  vm.runInNewContext(code,ctx);
  ctx.bindCodeReentry(input,box,{querySelector:ctx.$},hint);
  ctx.startSearchTrace(null,text,{updateQuery}).finish(kind,kind==='store'?{customerCode:'S12345',customerName:'selected'}:
    kind==='temporary'?{address:'road 12',searchTemporary:true}:null);
  return {input,box,ctx,document,hint,toggle,undo,storage,classes,timers,scheduled,
    expire:(ms=500)=>timers.get(ms)?.()};
}

test('code or selected name clears after 500ms, restores only the field',()=>{
  for(const text of ['S12345','selected']){
    const f=setup(text);
    f.box.fire('pointerenter');f.box.fire('pointermove');
    assert.equal(f.input.value,'selected');assert.equal(f.hint.textContent,'0.5초 후 자동삭제');
    assert.equal(f.timers.size,1);assert.equal(f.undo.disabled,true);
    f.expire();assert.equal(f.input.value,'');assert.equal(f.document.activeElement,f.input);
    assert.equal(f.undo.disabled,false);
    assert.equal(f.hint.textContent,'자동삭제 완료 · 바로 입력하세요.');
    f.expire(2000);assert.equal(f.hint.hidden,true);
    f.undo.onclick();f.box.fire('pointerenter');f.expire();
    assert.equal(f.input.value,'selected');assert.equal(f.undo.disabled,true);
    assert.equal(f.hint.textContent,'이전 검색어가 복원되었습니다.');
  }
});
test('no clearing on pass-through, touch, edits, composition, another editor or pending lookup',()=>{
  for(const mode of ['pointerleave','pointerdown','touch','input','compositionstart','busy','editor','new-search','disabled','in-page-blur','hidden']){
    const f=setup();f.box.fire('pointerenter',{pointerType:mode==='touch'?'touch':'mouse'});
    if(mode==='busy')f.ctx.searchFlight={};
    else if(mode==='editor')f.document.activeElement={closest:()=>true};
    else if(mode==='new-search')f.ctx.startSearchTrace(null,'S23456');
    else if(mode==='disabled')f.toggle.onclick();
    else if(mode==='in-page-blur')f.input.fire('blur',{relatedTarget:{}});
    else if(mode==='hidden')f.document.hidden=true;
    else if(mode.startsWith('pointer'))f.box.fire(mode);
    else f.input.fire(mode);
    f.expire();assert.equal(f.input.value,'selected',mode);assert.notEqual(f.document.activeElement,f.input);
    assert.equal(f.hint.hidden,true);assert.equal(f.undo.disabled,true);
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
  g.box.fire('pointerenter');g.expire();assert.equal(g.input.value,'S12345');
  assert.equal(g.toggle['aria-pressed'],'false');assert.equal(g.undo.disabled,true);
  assert.deepEqual(JSON.parse([...f.storage.values()][0]),{enabled:false});
});

test('temporary pin allows reentry and undo without resetting the map or touching history restores',()=>{
  const f=setup('road 12 (shop)','temporary');
  f.box.fire('pointerenter');f.expire();
  assert.equal(f.input.value,'');assert.equal(f.document.activeElement,f.input);
  assert.equal(f.undo.disabled,false);
  f.undo.onclick();f.box.fire('pointermove');f.expire();
  assert.equal(f.input.value,'road 12');assert.equal(f.undo.disabled,true);
  const recent=setup('draft','temporary',false);
  recent.box.fire('pointerenter');recent.expire();
  assert.equal(recent.input.value,'draft');assert.equal(recent.undo.disabled,true);
});

test('a visible unfocused window clears only after mouse dwell and never borrows keyboard focus',()=>{
  for(const transfer of ['before','during']){
    const f=setup();
    let active=transfer==='during',focusCalls=0;
    f.document.hasFocus=()=>active;
    f.input.focus=()=>{focusCalls++;};
    f.ctx.window.fire('blur');
    assert.equal(f.timers.size,0,'a focus change alone is not a hover');
    f.box.fire('pointerenter');
    const deadline=f.timers.get(500);
    assert.equal(typeof deadline,'function');
    active=false;
    f.ctx.window.fire('blur');f.input.fire('blur',{relatedTarget:null});
    for(let i=0;i<100;i++)f.box.fire('pointermove');
    assert.equal(f.input.value,'selected');
    assert.equal(f.timers.get(500),deadline,'movement within the field must not restart the timer');
    assert.equal(f.scheduled.filter(ms=>ms===500).length,1);
    f.expire();
    assert.equal(f.input.value,'');assert.equal(focusCalls,0);
    assert.equal(f.undo.disabled,false);
    f.undo.onclick();f.box.fire('pointermove');f.expire();
    assert.equal(f.input.value,'selected');
  }
});

test('a stationary mouse over the query at Enter starts a fresh dwell after the result, including temporary pins',()=>{
  for(const kind of ['store','temporary']){
    const f=setup();
    f.input.value='typing';f.input.fire('input');f.box.fire('pointerenter');
    f.box.fire('pointerdown',{buttons:1});f.box.fire('pointerup',{buttons:0});
    f.input.fire('keydown',{key:'Enter'});
    const trace=f.ctx.startSearchTrace(null,'typing');
    assert.equal(f.timers.size,0);
    trace.finish(kind,kind==='store'?{customerName:'new result',customerCode:'S9988'}:{address:'road address',searchTemporary:true});
    assert.equal(f.hint.textContent,'0.5초 후 자동삭제');
    assert.equal(f.input.value,kind==='store'?'new result':'road address');
    f.expire();assert.equal(f.input.value,'');assert.equal(f.document.activeElement,f.input);
  }
});

test('a lookup in flight waits for completion, ignores old flights and never clears edits or a departed pointer',async()=>{
  for(const mode of ['success','leave','edit','hidden','touch','composition','disabled','stale','reject','editor','selection']){
    const f=setup();
    let resolve,reject;
    const trace=f.ctx.startSearchTrace(null,'S9988');
    const task=new Promise((ok,fail)=>{resolve=ok;reject=fail;});
    f.ctx.searchFlight={task};
    f.box.fire('pointerenter');
    for(let i=0;i<10;i++)f.box.fire('pointermove');
    trace.finish('store',{customerCode:'S9988',customerName:'store result'});
    assert.equal(f.timers.size,0);
    if(mode==='leave')f.box.fire('pointerleave');
    if(mode==='edit'){f.input.value='S123';f.input.fire('input');}
    if(mode==='hidden')f.document.hidden=true;
    if(mode==='touch')f.box.fire('pointerenter',{pointerType:'touch'});
    if(mode==='composition')f.input.fire('compositionstart');
    if(mode==='disabled')f.toggle.onclick();
    if(mode==='stale')f.ctx.startSearchTrace(null,'S0001');
    if(mode==='editor')f.document.activeElement={closest:()=>true};
    if(mode==='selection'){f.document.activeElement=f.input;f.input.selectionStart=0;f.input.selectionEnd=3;}
    f.ctx.searchFlight=null;
    if(mode==='reject')reject(new Error('cancelled'));else resolve();
    await task.catch(()=>{});
    assert.equal(f.scheduled.filter(n=>n===500).length,mode==='success'?1:0,mode);
    f.expire();
    assert.equal(f.input.value,mode==='edit'?'S123':mode==='success'?'':'store result',mode);
  }
});

test('superseded paint callbacks and the result of a cancelled operation cannot start countdown',()=>{
  const f=setup();
  const frames=[];
  f.ctx.requestAnimationFrame=fn=>frames.push(fn);
  const old=f.ctx.startSearchTrace(null,'S55555');
  f.box.fire('pointerenter');
  old.finish('store',{customerCode:'S55555',customerName:'first'});
  const current=f.ctx.startSearchTrace(null,'S66666');
  current.finish('store',{customerCode:'S66666',customerName:'second'});
  frames.shift()();assert.equal(f.timers.size,0);
  f.input.value='S123';f.input.fire('input');
  frames.shift()();f.expire();
  assert.equal(f.input.value,'S123');
  assert.equal(f.undo.disabled,true);
});
