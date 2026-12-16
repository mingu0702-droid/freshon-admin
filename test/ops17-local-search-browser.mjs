// Offline component test for the real search and timer code. No map, staff login or business files.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {chromium} from 'playwright';
import {declaration} from './audit/ops17-search-snapshot.mjs';

const funcs=['storeSearchAddresses','normalizeSearchText','normalizeSearchAddress','rankSearchRow','searchIndexCurrent',
  'buildSearchIndex','searchIndexWork','advanceSearchIndex','getSearchIndex','rankLocalStoreNames','unifiedAddressQuery',
  'currentSearchStore','renderResults','executePeriodSearch','completeAddressRegion','closeUnifiedSearchResults',
  'restoreRecentSearch','invalidateUnifiedSearch','normalizeApiStore','applyUnifiedSearchCoordinateGuard','selectUnifiedSearchStore'];
const runtime='public/opsmap/map-phase2b-runtime.js';
// Optional replay takes only the search projection in memory, never credentials or detail fields.
export async function replay(input,target='S900000'){
const chrome=await chromium.launch({channel:'chrome',headless:true});
try{
  for(const baseline of [true,false]){
    const text=(baseline?execFileSync('git',['show','ddec181a:'+runtime],{encoding:'utf8',maxBuffer:4e6}):
      readFileSync(runtime,'utf8')).replaceAll('\r\n','\n');
    const page=await chrome.newPage({offline:true,viewport:{width:1920,height:1080}});
    let requests=0,errors=0;
    page.on('request',()=>requests++);
    page.on('pageerror',()=>errors++);
    await page.setContent('<!doctype html><div id="box"><input id="query"></div><div id="controls"><button id="autoClearToggle"></button><button id="autoClearUndo"></button></div><div id="hint"></div><button id="clearQuery"></button><div id="results"></div><div id="map"></div>');
    await page.addScriptTag({path:'public/opsmap/phase2b-ui-helpers.js'});
    await page.evaluate(({input,target})=>{
      const rows=(input||Array.from({length:8132},(_,i)=>({customerName:i?'가상 매장 '+i:'(가상)합성브랜드 테스트동1호점',
        customerCode:'S'+(900000+i),address:'가상로 '+(i+1)}))).map(r=>({...r,customerRegistryVersion:'verified',
          staffRegistrationOnly:true,customerRegistryStatus:'ACTIVE'}));
      Object.assign(window,{customerRegistry:{currentVersion:()=>'verified',isRetired:()=>false},
        generalRegistryRows:new Map(rows.map(r=>[r.customerCode,r])),primaryStartup:true,stageRegistrationOnly:()=>true,
        stageAddressBatchEnabled:()=>true,periodRows:[],latestSnapshotRows:[],snapshotMeta:{sourceGeneration:'test'},
        state:{mode:'BASE_60D',searchRequestId:1,map:{}},allStores:rows,searchIndex:null,pendingSearchIndex:null,
        naturalCompare:(a,b)=>a.localeCompare(b,'ko'),dateReady:true,startupStoreRowsReady:()=>true,
        setSearchState(){},NewAreaRequests:{addressQuery:q=>q},searchExternalAddress(){window.addressRouted=true},
        searchFlight:null,searchSequence:0,searchInputAt:0,recentSearches:null,
        $:q=>document.querySelector(q),$$:q=>document.querySelectorAll(q),
        esc:s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;'),
        target,normalizeVehicle:()=>'',numberOrNull:n=>Number.isFinite(n)?n:null,
        coordinateByCode:new Map(),storeByVehicleAndCode:new Map(),storesByCode:new Map(),fixedVehicleFor:()=>null,
        unifiedSearchController:null,requestControllers:new Map(),usesRecentOperations:()=>false,unifiedSelectionActive:false,
        clearTemporaryPins(){},clearSelection(){window.chosen=null;},selectStore:row=>{window.chosen=row;}});
    },{input:input?.map(({customerCode,customerName,basicAddress})=>({customerCode,customerName,address:basicAddress})),target});
    const timers=text.slice(text.indexOf('  let completedCodeQuery='),text.indexOf('  function normalizeApiStore('));
    await page.addScriptTag({content:funcs.map(f=>declaration(f,text)).join('\n')+timers});
    const result=await page.evaluate(async()=>{
      bindCodeReentry($('#query'),$('#box'),$('#controls'),$('#hint'));
      const start=performance.now(),size=getSearchIndex().records.size,indexMs=performance.now()-start;
      async function find(q){
        closeUnifiedSearchResults();$('#query').value=q;
        await executePeriodSearch(q,startSearchTrace(null,q),1,new AbortController());
        return Array.from(document.querySelectorAll('[data-search-code]')).some(el=>el.dataset.searchCode===target);
      }
      const name=generalRegistryRows.get(target).customerName;
      const title=await find(name),partial=await find(name.slice(0,-1)),elapsed=[],nameTimes=[];
      for(let i=0;i<21;i++){
        const t0=performance.now();
        await find(allStores[7200+i].customerName);
        nameTimes.push(performance.now()-t0);
        const t=performance.now();
        if(!await find(target))throw Error('CODE_MISSING');
        elapsed.push(performance.now()-t);
      }
      elapsed.sort((a,b)=>a-b);
      nameTimes.sort((a,b)=>a-b);
      return {size,indexMs,title,partial,medianCodeMs:elapsed[10],p95CodeMs:elapsed[19],medianNameMs:nameTimes[10],p95NameMs:nameTimes[19]};
    });
    assert.equal(result.size,8132);
    assert.equal(result.title,!baseline);
    assert.equal(result.partial,!baseline);
    await page.addStyleTag({content:'#box:hover{background:#eee} #query:hover{color:#333}'});
    await page.evaluate(()=>{
      const box=document.querySelector('#box');
      new MutationObserver(()=>{
        if(box.classList.contains('autoCounting'))window.started=performance.now();
        else if(!document.querySelector('#query').value)window.clearMs=Math.round(performance.now()-window.started);
      }).observe(box,{attributes:true,attributeFilter:['class']});
    });
    await page.bringToFront();
    await page.mouse.move(360,300);
    await page.locator('#query').hover();
    await page.mouse.move(35,17,{steps:4});
    await page.waitForFunction(()=>document.querySelector('#box').classList.contains('autoCounting'),null,{timeout:3000});

    await page.waitForFunction(()=>!document.querySelector('#query').value,null,{timeout:3000});
    const clearMs=await page.evaluate(()=>window.clearMs); assert.ok(clearMs>=490);
    await page.locator('[data-result]').click({timeout:1500});
    const recent=await page.evaluate(async()=>{
      if(window.chosen?.customerCode!==target)return false;
      const next={...generalRegistryRows.get(target),customerName:'가상 갱신',customerRegistryVersion:'new'};
      generalRegistryRows.set(target,next);
      await restoreRecentSearch('test',{type:'store',customerCode:target});
      return window.chosen?.customerName===next.customerName;
    });
    assert.equal(recent,true);
    const perf=await page.evaluate(()=>({heapKiB:Math.round(performance.memory.usedJSHeapSize/1024),dom:document.querySelectorAll('*').length}));
    assert.equal(requests,0);assert.equal(errors,0);
    console.log(JSON.stringify({baseline,...result,...perf,clearMs,recent,errors,requests}));
    await page.close();
  }
}finally{await chrome.close();}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await replay();
