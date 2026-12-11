import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright';
import test from 'node:test';

test('Chrome releases daily route click handlers after repeated route replacement', {timeout:30000}, async () => {
  const relative='public/opsmap/map-phase2b-runtime.js';
  const readFunctions=source=>{
    const start=source.indexOf('  function clearActualRoute()');
    const end=source.indexOf('  function scheduleDetailPosition()',start);
    assert.ok(start>=0&&end>start);
    return source.slice(start,end);
  };
  const current=await readFile(new URL('../'+relative,import.meta.url),'utf8');
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try{
    const page=await browser.newPage();
    const cdp=await page.context().newCDPSession(page);
    await page.setContent('<div id="map"></div>');
    await page.addScriptTag({content:`
      const $=selector=>document.querySelector(selector);
      const state={map:{},selectedDate:'2026-12-12'};
      let actualRouteLayer,franchiseView=false,range=0;
      const count=60, listeners=new Map();
      const selectedVehicles=()=>['222'], isDailyDataReady=()=>true, routeAuditEnabled=()=>false;
      const runVisitId=row=>row.deliveryId, esc=value=>value, formatTime=value=>value;
      const visibleActualPoints=()=>Array.from({length:count},(_,i)=>({
        at:'08:00',row:{deliveryId:i,lat:37+i/1e4,lng:127,customerName:'연속 조회 '+range+' / '+i,customerCode:'T'+i}
      }));
      class Overlay{
        constructor(options){this.content=options.content;this.setMap(options.map);}
        setMap(map){if(this.content)map?$('#map').append(this.content):this.content.remove();}
      }
      const kakao={maps:{
        LatLng:class {constructor(lat,lng){this.lat=lat;this.lng=lng;}},
        Polyline:Overlay,CustomOverlay:Overlay,
        InfoWindow:class{setContent(html){$('#map').dataset.info=html;}setPosition(){}open(){}close(){}},
        event:{addListener(target,name,fn){listeners.set(target,[name,fn]);},
          removeListener(target,name,fn){const old=listeners.get(target);if(old?.[0]===name&&old[1]===fn)listeners.delete(target);}}
      }};
      ${readFunctions(current)}
      window.runCycle=()=>{range++;drawRoute();const live=actualRouteLayer.items[0];
        listeners.get(live)[1]({latLng:{}});const label=$('#map').dataset.info;clearActualRoute();
        return {handlers:listeners.size,badges:$('#map').children.length,clickWorks:label.includes('연속 조회')};};
    `});
    const heap=async()=>{
      await cdp.send('HeapProfiler.collectGarbage');
      return (await cdp.send('Runtime.getHeapUsage')).usedSize;
    };
    const before=await heap();
    const result=await page.evaluate(()=>{
      let state;for(let i=0;i<100;i++)state=runCycle();return state;
    });
    const after=await heap();
    console.log(JSON.stringify({cycles:100,...result,heapBefore:before,heapAfter:after}));
    assert.equal(result.handlers,0);
    assert.equal(result.badges,0);
    assert.equal(result.clickWorks,true);
    await page.close();
  }finally{await browser.close();}
});