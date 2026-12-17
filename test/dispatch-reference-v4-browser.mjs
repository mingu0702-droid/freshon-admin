import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {chromium} from 'playwright';
import {dispatchDailyRoster,dispatchOverlapDetail,dispatchOverlapOverview,dispatchOverlapVehicles} from '../public/opsmap/dispatch-reference-v4.mjs';
import {createDispatchReference} from '../public/opsmap/dispatch-reference.mjs';

const origin='https://dispatch-v4.test', day='2026-11-28', previous='2026-11-27';
import {officialDay,officialPeriod} from '../src/opsmapWmsAmountWindow.js';
import {dispatchPeriodDates} from '../src/opsmapDispatchPeriod.js';
const amountCase=process.argv.includes('--amount-window');
const distributionCase=process.argv.includes('--distribution');
const entryCase=process.argv.includes('--entry-order');
const sampleIndex=new Map(dispatchPeriodDates(day,7).map(date=>[date,{date,observedAt:date+'T10:12:00Z',sha256:'a'.repeat(64)}]));
function amountDay(date) {
  const data=daily(date);
  if(date===day)for(const pair of [data.route,data.amounts]){
    pair.source='WMS_CONFIRMED_DISPATCH_OFFICIAL_ROUND';
    pair.roundId='a'.repeat(32);
  }
  return officialDay(data,sampleIndex,day);
}
function amountPeriod(end,days){
  const dates=dispatchPeriodDates(end,days).map(date=>({date,state:'VERIFIED',routes:{'201':[1,1,[]]},
    neighbors:[],wmsVerified:true,amounts:[['201',10000]],officialRound:true,amountObservedAt:sampleIndex.get(date)?.observedAt}));
  return officialPeriod({contract:'opsmap-dispatch-period-v1',center:'osan',start:dates[0].date,end,days,dates},sampleIndex,sampleIndex,day);
}
const assets=new URL('../public/opsmap/',import.meta.url);
const fixture=await fs.readFile(new URL('./fixtures/opsmap-dispatch-preview-map.js',import.meta.url),'utf8');
const meta={contract:'opsmap-dispatch-overlaps-v1',state:'VERIFIED',center:'osan',version:'a'.repeat(64),
  fixedVersion:'b'.repeat(64),registryVersion:'c'.repeat(64)};
const excludedCustomerCodes=['S9300'];
const point=(index,located=true)=>({lat:located?37.48+index*.0002:null,lng:located?127.05+index*.00004:null,coordinateVerified:located});
const member=(vehicle,customerCode,index,located)=>({vehicle,customerCode,customerName:'검증용 매장 '+index,...point(index,located)});
const longArea='충청남도 검증시 배송지역명이 길어도 화면에서 읽을 수 있는 우편행정구역';
const zone={postalCode:'01234',routeCount:3,storeCount:4,routes:[
  {vehicle:'201',storeCount:2},{vehicle:'228',storeCount:1},{vehicle:'315',storeCount:1}],
  stores:[member('201','S1000',0),member('201','S9000',1,false),member('228','S1027',27),member('315','S9010',5)]};
const other={postalCode:'01235',routeCount:2,storeCount:2,routes:[{vehicle:'211',storeCount:1},{vehicle:'229',storeCount:1}],
  stores:[member('211','S1010',10),member('229','S1028',28)]};
const extraZones=Array.from({length:80},(_,index)=>({postalCode:String(20000+index),routeCount:2,storeCount:2,
  routes:[{vehicle:'211',storeCount:1},{vehicle:'229',storeCount:1}],
  stores:[member('211','S'+(2000+index*2),index),member('229','S'+(2001+index*2),index+1)]}));
const zones=new Map([other,zone,...extraZones].map(candidate=>[candidate.postalCode,candidate]));
const candidates=[...zones.values()].map(({stores,...summary})=>summary);
const outlineBoxes=new Map([['01234',[127.0499,37.4799,127.05115,37.48555]],
  ['01235',[127.05034,37.4816,127.0512,37.4862]]]);
function outline(id) {
  const box=outlineBoxes.get(id);
  if(!box)return null;
  const [west,south,east,north]=box;
  return {id,box,rings:[[[west,south],[east,south],[east,north],[west,north],[west,south]]]};
}
const overview=dispatchOverlapOverview({...meta,excludedCustomerCodes,candidates});
assert.equal(overview.candidates[0].postalCode,'01234');
assert.equal(dispatchOverlapDetail({...meta,candidate:zone},overview,overview.candidates[0]).stores.filter(row=>row.point).length,3);
assert.throws(()=>dispatchOverlapDetail({...meta,version:'e'.repeat(64),candidate:zone},overview,overview.candidates[0]));
assert.throws(()=>dispatchOverlapDetail({...meta,candidate:{...zone,stores:[...zone.stores.slice(0,3),zone.stores[1]]}},
  overview,overview.candidates[0]));
assert.throws(()=>dispatchOverlapDetail({...meta,candidate:{...zone,stores:[member('201','S9300',0),...zone.stores.slice(1)]}},
  overview,overview.candidates[0]),/UNVERIFIED/);

function daily(date) {
  const source=date===day?'WMS_CONFIRMED_DISPATCH_FRESHON_JSON':'WMS_CONFIRMED_DISPATCH_EXPORT',rows=[],vehicles=[];
  for(let i=0;i<110;i++){
    const vehicle=i===106?'척01':i===108?'오산신규':String(201+i),customerCode='S'+(1000+i);
    const amount=(date===day?10_000:20_000)+i+(i>=108?12_000_000:0);
    rows.push({...member(vehicle,customerCode,i,i!==109),postalCode:i===0||i===27?'01234':'01235',
      ...(i===27&&{coordinateSource:'OFFICIAL_ADDRESS_BUILDING',
        amountReview:{state:'SOURCE_AMOUNT_MISMATCH',officialAmount:amount,freshonAmount:amount-1}}),
      ...(i===109&&{coordinateReason:'REGISTRY_ADDRESS_MISMATCH'}),
      deliveryArea:i===109?longArea:i%2?'충남 검증시':'경기 가상시'});
    vehicles.push({vehicle,amount,deliveryCount:3,waypointCount:i===0?2:null,uniqueCustomerCount:1,
      detailState:'VERIFIED',detailRows:[{customerCode,amount}]});
  }
  rows.push({...member('201','S9500',29),postalCode:'01235'});
  rows.push({...member('201','S9300',12),postalCode:'01234'});
  vehicles[0].detailRows[0].amount-=25;
  vehicles[0].detailRows.push({customerCode:'S9500',amount:10});
  vehicles[0].detailRows.push({customerCode:'S9300',amount:15});
  vehicles[0].uniqueCustomerCount=3;
  vehicles.push({vehicle:'미배정',amount:205,deliveryCount:2,uniqueCustomerCount:2,waypointCount:null});
  return {contract:'opsmap-dispatch-reference-v1',center:'osan',date,route:{source,state:'VERIFIED',rows,unassigned:2,
    sourceComplete:date===day,observedAt:date+'T10:12:00Z'},
    amounts:{source,date,observedAt:date+'T10:12:00Z',state:'VERIFIED',vehicles,sourceTotals:{
      amount:vehicles.reduce((sum,r)=>sum+r.amount,0),deliveryCount:vehicles.reduce((sum,r)=>sum+r.deliveryCount,0)}}};
}

// Browser-only fixture. Each stop is generated locally; no operational data.
function distributionDay(date){
  const data=daily(date), rows=[], vehicles=[];
  for(let k=0;k<62;k++){
    const vehicle=String(201+k), count=k===0?25:k===1?4:28, detailRows=[];
    for(let i=0;i<count;i++){
      const customerCode='S'+(100000+k*100+i), amount=10000+i;
      const index=k*28+i, c=k===0&&i===1?0:index;
      let lat=37.48+(Math.floor(c/42)-20)*.00147;
      let lng=127.05+(c%42-21)*.00145;
      if(k===1){lat=36+i*.43;lng=127.2+i*.26;}
      if((k===2||k===3)&&!i){lat=37.4806;lng=127.0506;}
      rows.push({vehicle,customerCode,customerName:'검증 전용 '+index,lat,lng,coordinateVerified:true,postalCode:'01234'});
      detailRows.push({customerCode,amount});
    }
    vehicles.push({vehicle,amount:detailRows.reduce((sum,r)=>sum+r.amount,0),deliveryCount:count,
      uniqueCustomerCount:count,detailState:'VERIFIED',detailRows});
  }
  data.route.rows=rows;
  data.amounts.vehicles=vehicles;
  data.amounts.sourceTotals={amount:vehicles.reduce((sum,r)=>sum+r.amount,0),deliveryCount:rows.length};
  return data;
}

const model=createDispatchReference(daily(day),[],day);
assert.equal(dispatchDailyRoster(model).length,110);
assert.deepEqual(['waypointCount','deliveryCount','uniqueCustomerCount'].map(key=>model.vehicles.get('201')[key]),[2,3,3]);
assert.equal(model.vehicles.get('228').waypointCount,null);
assert.equal(model.wmsScopeComplete,true);
assert.equal(createDispatchReference(daily(previous),[],previous).wmsScopeComplete,false);
const differentObservation=daily(day);
differentObservation.route.observedAt=day+'T10:13:00Z';
assert.equal(createDispatchReference(differentObservation,[],day).wmsScopeComplete,false);
const routesWithSpacing={vehicles:new Map(['용 01','용1','척 02','척02','101','0101']
  .map(vehicle=>[vehicle,{vehicle,wmsConfirmed:true}]))};
const overlapRoutes=dispatchOverlapVehicles(routesWithSpacing);
assert.equal(overlapRoutes.get('용01').vehicle,'용 01');
assert.equal(overlapRoutes.get('용1').vehicle,'용1');
assert.equal(overlapRoutes.has('척02'),false);
assert.equal(overlapRoutes.get('0101').vehicle,'0101');

const html=[
  '<!doctype html><html lang="ko"><meta charset="utf-8"><body class="dotRestored">',
  '<style>.workspace{height:calc(100vh - 75px)}#leftPanel{display:flex;flex-direction:column}#map{position:relative;overflow:hidden}.pin{color:#fff;background:var(--pin);padding:5px}label{display:block}</style>',
  '<header id="approvedSiteHeader"><nav><button id="modePeriod" aria-pressed="true">매장 지도</button></nav></header>',
  '<main class="workspace"><aside id="leftPanel"><div class="scrollside"><section class="customerBlock"></section></div></aside>',
  '<section class="maparea"><div id="map"></div><button id="mapReset" type="button">전체보기</button></section></main>',
  '<script src="/fixture.js"></script><script src="/map-view-policy.js"></script><script src="/phase2b-ui-helpers.js"></script><script>',
  'window.MapStaffEntry={session:()=>true,registerPurge:fn=>window.purge=fn};',
  'const {Map:KakaoMap,LatLng}=kakao.maps;const map=new KakaoMap(document.querySelector("#map"),{center:new LatLng(37.48,127.05),level:4});',
  'window.originalMap=map;window.cameraFits=[];const originalSetBounds=map.setBounds.bind(map);',
  'map.setBounds=(bounds,...padding)=>{const sw=bounds.getSouthWest(),ne=bounds.getNorthEast();',
  'window.cameraFits.push([sw.getLng(),sw.getLat(),ne.getLng(),ne.getLat()]);originalSetBounds(bounds,...padding);};',
  'window.MapUiLocalBridge={state:{map},isStagePreview:()=>true,dispatchReferencePin:(row,{color,label,title,pick})=>{',
  'const button=document.createElement("button"),glyph=document.createElement("span");button.className="dispatch-map-pin";button.title=title;button.onclick=pick;',
  'glyph.className="pin";glyph.style.setProperty("--pin",color);glyph.textContent=label;button.append(glyph);return button;},',
  'dispatchReferenceFixedVehicle:()=>null,selectDispatchReferenceStore:()=>false,searchSnapshotGeneration:()=>null};',
  '</script><script type="module" src="/dispatch-reference-tab.mjs"></script></body></html>'
].join('');
const browser=await chromium.launch({channel:'chrome',headless:true});
async function verify(){
  const page=await browser.newPage({viewport:{width:1366,height:768}});
  page.setDefaultTimeout(10000);
  const errors=[],requests=[],modules=[];
  let overlapState='VERIFIED',detailStatus=0,dayGate,detailGate,outlineGate;
  let moduleReady,failDay=entryCase;
  const moduleGate=new Promise(resolve=>{moduleReady=resolve;});
  let releaseOverview;
  const lateOverview=new Promise(resolve=>{releaseOverview=resolve;});
  page.on('pageerror',error=>errors.push(error.message));
  await page.clock.setFixedTime(new Date('2026-11-28T08:00:00+09:00'));
  await page.route('**/*',async interceptor=>{
    const url=new URL(interceptor.request().url());
    assert.equal(url.origin,origin);
    if(url.pathname==='/')return interceptor.fulfill({contentType:'text/html',body:html});
    if(url.pathname==='/fixture.js')return interceptor.fulfill({contentType:'application/javascript',body:fixture});
    if(url.pathname.startsWith('/api/')){
      requests.push([url.pathname,url.search,interceptor.request().method()]);
      if(url.pathname.endsWith('dispatch-reference-day')){
        if(failDay)return interceptor.fulfill({status:503,json:{state:'UNAVAILABLE'}});
        if(dayGate)await dayGate;
        const date=url.searchParams.get('date');
        return interceptor.fulfill({json:amountCase?amountDay(date):distributionCase?distributionDay(date):daily(date)});
      }
      if(amountCase&&url.pathname.endsWith('dispatch-reference-period')){
        return interceptor.fulfill({json:amountPeriod(url.searchParams.get('end'),Number(url.searchParams.get('days')))});
      }
      if(url.pathname.endsWith('dispatch-reference-overlaps')){
        if(overlapState==='UNAVAILABLE')return interceptor.fulfill({status:503,json:{state:'UNAVAILABLE'}});
        const date=url.searchParams.get('date');
        assert([day,previous].includes(date));
        const zip=url.searchParams.get('postalCode');
        if(zip){
          assert.equal(url.searchParams.get('version'),meta.version);
          if(detailGate)await detailGate;
          if(detailStatus)return interceptor.fulfill({status:detailStatus,json:{state:'UNAVAILABLE'}});
          return interceptor.fulfill({json:{...meta,date,candidate:zones.get(zip)}});
        }
        await lateOverview;
        return interceptor.fulfill({json:{...meta,date,excludedCustomerCodes,candidates:overlapState==='EMPTY'?[]:candidates}});
      }
      if(url.pathname.endsWith('postal/outline')){
        const zip=url.searchParams.get('id');
        if(zip==='01234'&&outlineGate)await outlineGate;
        return interceptor.fulfill({json:{data:outline(zip)}});
      }
      return interceptor.fulfill({json:{data:null}});
    }
    if(url.pathname.startsWith('/dispatch-reference')&&url.pathname.endsWith('.mjs'))modules.push(url.pathname);
    if(entryCase&&url.pathname.endsWith('dispatch-reference-map.mjs'))await moduleGate;
    const asset=await fs.readFile(new URL(url.pathname.slice(1),assets));
    return interceptor.fulfill({contentType:url.pathname.endsWith('.css')?'text/css':'application/javascript',body:asset});
  });
  await page.goto(origin);
  assert.equal(requests.length,0);
  const tab=page.getByRole('button',{name:'WMS',exact:true}),roster=page.locator('.dispatch-v4-table');
  const overlap=page.locator('.dispatch-v4-overlaps');
  const row=vehicle=>roster.locator('[data-dispatch-v4-route="'+vehicle+'"]');
  const postal=code=>overlap.locator('[data-dispatch-v4-postal="'+code+'"]');
  if(distributionCase){
    const payload=distributionDay(day);
    const settle=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    const dataRows=payload.route.rows;
    const map=page.locator('#map');
    const apiCount=()=>requests.filter(([url])=>url.includes('/api/')).length;
    await tab.click();
    await row('201').waitFor();
    releaseOverview();
    await postal('01234').waitFor({state:'attached'});
    const calls=apiCount();
    await page.evaluate(()=>window.originalMap.setCenter(new kakao.maps.LatLng(37.48,127.05)));
    const inspect=async(vehicle='')=>{
      await settle();
      const result=await page.evaluate(({rows,vehicle})=>{
        const map=window.originalMap, projection=map.getProjection(), root=document.querySelector('#map');
        const exact=new Map(), groups=new Map();
        for(const r of rows){
          if(vehicle&&vehicle!==r.vehicle)continue;
          const p=projection.containerPointFromCoords(new kakao.maps.LatLng(r.lat,r.lng));
          if(p.x<0||p.y<0||p.x>root.clientWidth||p.y>root.clientHeight)continue;
          exact.set(r.customerCode,p);
          const key=r.lat+'|'+r.lng;
          groups.set(key,(groups.get(key)??0)+1);
        }
        const labels=[...root.querySelectorAll('.dispatch-map-pin')];
        const dots=[...root.querySelectorAll('.dispatch-route-dots circle')];
        const area=root.getBoundingClientRect();
        let maxError=0,missing=0;
        for(const dot of dots){
          const p=exact.get(dot.dataset.dispatchCustomer);
          if(!p){
            if(dot.dataset.dispatchMembers==='1')missing++;
            continue;
          }
          const rect=dot.getBoundingClientRect();
          maxError=Math.max(maxError,Math.hypot(rect.x+rect.width/2-area.x-p.x,rect.y+rect.height/2-area.y-p.y));
        }
        return {level:map.getLevel(),stops:exact.size,expectedPlaces:groups.size,visible:labels.length+dots.length,
          members:[...labels,...dots].reduce((sum,b)=>sum+Number(b.dataset.dispatchMembers),0),
          dotCount:dots.length,labelCount:labels.length,missing,maxError,
          numericLabels:labels.every(b=>/^(2\d\d)(\n2\d\d)?$/.test(b.textContent.trim()))};
      },{rows:dataRows,vehicle});
      assert.equal(result.visible,result.expectedPlaces,JSON.stringify(result));
      assert.equal(result.members,result.stops);
      assert.equal(result.missing,0);
      assert(result.maxError<1,JSON.stringify(result));
      assert(result.numericLabels);
      return result;
    };
    for(const level of [9,8,7,6]){
      await page.evaluate(level=>window.originalMap.setLevel(level),level);
      const stats=await inspect();
      console.log('Local fixture',stats);
      assert(stats.labelCount&&stats.dotCount);
      if(level>=8)assert(stats.visible>180);
    }
    const shared=map.locator('[data-dispatch-members="2"]').filter({hasText:'203'});
    await shared.click();
    const picker=page.locator('[data-pin-member]');
    assert.equal(await picker.locator('option').count(),2);
    await picker.selectOption('1');
    await page.locator('.dispatch-pin-card').filter({hasText:'S100300'}).waitFor();
    await inspect();
    await row('201').click();
    const dense=await inspect('201');
    assert.equal(dense.visible,24);
    assert.equal(dense.stops,25);
    assert.equal(await page.locator('.dispatch-stores [data-stop-key]').count(),25);
    const colocated=map.locator('[data-dispatch-members="2"]');
    await colocated.click();
    await picker.selectOption('1');
    const amount=map.locator('.dispatch-map-pin.selected');
    await amount.filter({hasText:'201'}).waitFor();
    await settle();
    assert.equal(await amount.getAttribute('data-stop-amount'),'10,001원');
    const toggle=page.locator('.dispatch-label-toggle');
    await toggle.click();
    await settle();
    assert.equal(await toggle.getAttribute('aria-pressed'),'true');
    assert.equal(await amount.getAttribute('data-stop-amount'),'10,001원');
    await toggle.click();
    await settle();
    assert.equal(await map.locator('[data-stop-amount]').count(),1);
    await row('202').click();
    assert.equal((await inspect('202')).visible,4);
    await toggle.click();
    await settle();
    assert.equal(await map.locator('[data-stop-amount]').count(),4,'sparse labels remain usable even at long-route zoom');
    await toggle.click();
    await page.evaluate(()=>window.originalMap.setLevel(14));
    assert.equal((await inspect('202')).visible,4);
    await row('201').click();
    await page.evaluate(()=>window.originalMap.setLevel(7));
    assert.equal((await inspect('201')).visible,24);
    const dot=map.locator('.dispatch-route-dots circle[data-dispatch-customer]').last();
    const code=await dot.getAttribute('data-dispatch-customer');
    await dot.click();
    await page.locator('.dispatch-pin-card').filter({hasText:code}).waitFor();
    await page.locator('#mapReset').click();
    await page.evaluate(()=>{window.originalMap.setCenter(new kakao.maps.LatLng(37.48,127.05));window.originalMap.setLevel(8);});
    await inspect();
    for(let i=0;i<10;i++){
      const area=await map.boundingBox();
      await page.mouse.move(area.x+40,area.y+70);
      await page.mouse.wheel(0,i%2?-120:120);
      await settle();
      await page.mouse.down();
      await page.mouse.move(area.x+40+(i%2?-10:10),area.y+70, {steps:3});
      await page.mouse.up();
      await inspect();
    }
    assert.equal(apiCount(),calls,'map controls do not read the ledger');
    await page.locator('#modePeriod').click();
    assert.equal(await map.locator('.dispatch-route-dots,.dispatch-map-pin').count(),0);
    assert.deepEqual(errors,[]);
    console.log('PASS: exact viewport counts, same-place picker, amounts, long route, ten wheel/drags, no extra API');
    return;
  }
  if(entryCase){
    const dayCount=()=>requests.filter(([endpoint])=>endpoint.endsWith('dispatch-reference-day')).length;
    const nextDay=()=>page.waitForResponse(r=>r.url().includes('/dispatch-reference-day?'));
    const overviewUrls=()=>requests.filter(([endpoint])=>endpoint.endsWith('dispatch-reference-overlaps'));
    assert.deepEqual(modules,['/dispatch-reference-tab.mjs']);
    const next=nextDay();
    await tab.click();
    assert.equal((await next).status(),503,'day starts without waiting for module loading');
    moduleReady();
    await page.locator('.dispatch-status').filter({hasText:'다시 조회하세요'}).waitFor();
    assert.equal(dayCount(),1,'a failed prefetch cannot trigger a second date read');
    assert.equal(modules.filter(m=>m==='/dispatch-reference.mjs').length,1);
    assert.equal(new Set(modules).size,modules.length);
    assert.equal(overviewUrls().length,0);
    failDay=false;
    let release;
    dayGate=new Promise(resolve=>{release=resolve;});
    const awaitingDay=page.waitForRequest(r=>r.url().includes('/dispatch-reference-day?'));
    await page.getByRole('button',{name:'조회',exact:true}).click();
    await awaitingDay;
    assert.equal(overviewUrls().length,0);
    dayGate=null;
    await page.getByLabel('배송일').fill(previous);
    await row('201').getByText('20,000원',{exact:true}).waitFor();
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    const fits=await page.evaluate(()=>window.cameraFits.length);
    release();
    releaseOverview();
    await postal('01234').waitFor({state:'attached'});
    assert.equal(overviewUrls().length,1);
    assert.equal(overviewUrls()[0][1],'?date='+previous);
    assert.equal(dayCount(),3);
    assert.equal(await page.evaluate(()=>window.cameraFits.length),fits,'late results cannot move the new date view');
    assert.equal(await roster.getByText('10,000원',{exact:true}).count(),0);
    for(const exit of ['tab','logout']){
      dayGate=new Promise(resolve=>{release=resolve;});
      const pending=page.waitForRequest(r=>r.url().includes('/dispatch-reference-day?'));
      if(exit==='tab')await page.getByLabel('배송일').fill(day);
      else await tab.click();
      const req=await pending;
      const aborted=page.waitForEvent('requestfailed',{predicate:other=>other===req});
      if(exit==='tab')await page.locator('#modePeriod').click();
      else await page.evaluate(()=>{window.MapStaffEntry.session=()=>null;window.purge();});
      await aborted;
      release();
      assert.equal(await roster.getByRole('button').count(),0);
      assert.equal(overviewUrls().length,1);
    }
    assert.deepEqual(errors,[]);
    console.log('PASS: early day request, no implicit retry, deferred overview, superseded date, tab exit, logout');
    return;
  }
  await tab.click();
  await row('310').waitFor();
  if(amountCase){
    releaseOverview();
    const status=page.locator('.dispatch-status'), form=page.locator('.dispatch-date');
    assert(await status.isVisible());
    assert.match(await status.innerText(),/공식 배송금액 보관 2026-11-22 ~ 2026-11-28/);
    assert.match(await row('201').locator('.dispatch-v4-amount').innerText(),/원/);
    await form.locator('[name=date]').fill(previous);
    await status.filter({hasText:'해당일 금액 검증 미완료'}).waitFor();
    assert.equal(await row('201').locator('.dispatch-v4-amount').innerText(),'미확인');
    await row('201').click();
    await page.locator('.dispatch-stores [data-stop-key]').first().waitFor();
    await form.locator('[name=date]').fill(day);
    await row('201').locator('.dispatch-v4-amount').filter({hasText:'원'}).waitFor();
    await form.locator('[name=mode]').selectOption('period');
    const info=page.locator('.dispatch-detail-body');
    await info.filter({hasText:'공식 배송금액 7일 확인'}).waitFor({state:'attached'});
    await form.locator('[name=days]').selectOption('30');
    await status.filter({hasText:'금액 분석 준비 중'}).waitFor();
    assert.match(await info.textContent(),/자료 미확보 23일/);
    assert.doesNotMatch(await info.textContent(),/10,000원|일별 공식 배송금액/);
    assert.deepEqual(errors,[]);
    console.log('PASS: official day, unavailable history, complete week, incomplete month');
    return;
  }
  // A signed-in archive reader gets both the board and the comparison module.
  // Reproduce the lagging overlap response and a selection reset from the base map.
  await row('201').click();
  const stopList=page.locator('.dispatch-stores [data-stop-key]');
  const summary=page.locator('.dispatch-day-route');
  const selectedPin=page.locator('.dispatch-map-pin.selected[data-stop-amount]');
  const dayCard=page.locator('.dispatch-pin-card');
  const moneyToggle=page.locator('.dispatch-label-toggle');
  assert.equal(await page.locator('body[data-dispatch-v4][data-dispatch-review=compare]').count(),1);
  assert.equal(await stopList.count(),3);
  assert(await stopList.first().isVisible());
  assert.match(await summary.innerText(),/201호 배송 현황/);
  await page.locator('[data-dispatch-list-customer="S1000"]').click();
  await selectedPin.waitFor();
  assert.equal(await selectedPin.getAttribute('data-stop-amount'),'9,975원');
  assert.match(await dayCard.innerText(),/9,975원/);
  releaseOverview();
  await postal('01234').waitFor({state:'attached'});
  await page.evaluate(()=>window.dispatchEvent(new CustomEvent('map-store-selected',{detail:{customerCode:null}})));
  await moneyToggle.click();
  await page.locator('#map').hover();
  await page.mouse.wheel(0,-180);
  await moneyToggle.click();
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  assert.equal(await selectedPin.count(),1);
  assert.equal(await selectedPin.getAttribute('data-stop-amount'),'9,975원');
  assert.equal(await stopList.count(),3);
  assert.equal(await page.locator('.dispatch-stores [aria-pressed=true]').count(),1);
  assert.match(await dayCard.innerText(),/S1000/);
  await page.locator('.dispatch-transfer summary').first().click();
  await page.getByLabel('가상 이관 상대 호차').selectOption('228');
  await page.locator('.dispatch-transfer h2').waitFor();
  assert.match(await summary.innerText(),/201호 배송 현황/);
  assert.equal(await selectedPin.count(),0);
  await page.getByLabel('배송일',{exact:true}).fill(previous);
  await row('201').getByText('20,000원',{exact:true}).waitFor();
  assert.equal(await dayCard.innerText(),'');
  assert.equal(await page.locator('[data-stop-amount]').count(),0);
  assert.deepEqual(errors,[]);
  if(process.argv.includes('--board-only')) {
    console.log('PASS: staff board, store selection, late overlap, zoom, amount toggle, comparison and date reset');
    return;
  }
  await page.reload();
  // 직전 문서의 가상 이관 경계 조회와 새 문서의 요청을 구분한다.
  const afterReload=requests.length;
  await tab.click();
  const postalFold=page.locator('.dispatch-postal-fold');
  const openPostalFold=async()=>{
    await postalFold.waitFor();
    if(!await postalFold.evaluate(node=>node.open))await postalFold.locator('summary').click();
  };
  await openPostalFold();
  await postal('01234').waitFor();
  const candidateList=overlap.getByRole('region',{name:'우편번호 후보'});
  const selection=overlap.getByRole('region',{name:'선택 우편번호'});
  assert.equal(await candidateList.locator('[data-dispatch-v4-postal]').count(),82);
  const viewport=await candidateList.evaluate(node=>({height:node.clientHeight,content:node.scrollHeight}));
  assert(viewport.content>2_500&&viewport.height<=256);
  await postal('20079').click();
  await selection.getByText('등록 1곳',{exact:true}).first().waitFor();
  assert(await candidateList.evaluate(node=>node.scrollTop>2_000));
  assert.equal(await page.locator('.dispatch-details').evaluate(node=>node.scrollTop),0);
  await postal('20079').click();
  assert.equal(await roster.getByRole('button').count(),110);
  assert.match(await row('201').innerText(),/201호\s+10,000원\s+경기 가상시\s+3곳 · 2착/);
  await row('201').click();
  assert.match(await page.locator('.dispatch-v4-roster [data-route-coverage]').innerText(),/공식 착수 미확인.*실제 배송 매장 3곳.*좌표 확인 3곳/);
  await row('201').click();
  assert.match(await row('228').innerText(),/228호\s+10,027원\s+충남 검증시\s+1곳 · 착수 미확인/);
  assert.equal(await row('310').locator('.dispatch-v4-area').textContent(),longArea);
  await row('310').click();
  const unlocated=page.locator('.dispatch-v4-unlocated');
  await unlocated.getByText('좌표 미확인 배송처 1곳').click();
  assert.match(await unlocated.innerText(),/S1109\s+당일 배송 주소와 등록 주소 불일치/);
  assert.equal(await page.locator('[data-dispatch-customer="S1109"]').count(),0);
  await row('310').click();
  const layout=async width=>{
    await page.setViewportSize({width,height:width===1920?1080:768});
    return page.evaluate(()=>{
      const measure=node=>({width:node.clientWidth,content:node.scrollWidth});
      const area=document.querySelector('[data-dispatch-v4-route="310"] .dispatch-v4-area');
      const rows=[...document.querySelectorAll('.dispatch-v4-route')].map(row=>{
        const cells=[...row.children];
        const [vehicle,amount,region,waypoints]=cells.map(node=>node.getBoundingClientRect());
        return cells.every(node=>node.scrollWidth<=node.clientWidth+1)&&vehicle.right<amount.left&&region.right<waypoints.left&&
          Math.abs(vehicle.top-amount.top)<4&&Math.abs(region.top-waypoints.top)<4&&
          region.top>=Math.max(vehicle.bottom,amount.bottom);
      });
      return {viewport:innerWidth,map:measure(document.querySelector('#map')),work:measure(document.querySelector('.workspace')),
        right:measure(document.querySelector('.dispatch-details')),area:measure(area),
        areaFont:parseFloat(getComputedStyle(area).fontSize),areaOverflow:getComputedStyle(area).textOverflow,
        orderedRows:rows.filter(Boolean).length};
    });
  };
  for(const width of [1366,1920]){
    const sizes=await layout(width);
    assert(sizes.map.width>=width*(width===1920?.68:.58));
    assert(sizes.work.width>=sizes.work.content&&sizes.right.width>=sizes.right.content&&sizes.area.width>=sizes.area.content);
    assert(sizes.areaFont>=13&&sizes.areaOverflow!=='ellipsis');
    assert.equal(sizes.orderedRows,110);
  }
  await layout(1366);
  assert.match(await page.locator('.dispatch-v4-unassigned').innerText(),/미배정 · 배송 2건 · 205원/);
  assert.equal(await overlap.locator('[data-dispatch-v4-postal]').first().getAttribute('data-dispatch-v4-postal'),'01234');
  assert.equal(await page.evaluate(()=>MapUiLocalBridge.state.map===window.originalMap),true);
  const candidatesShown=['201호','228호','315호'];
  const cameraFits=()=>page.evaluate(()=>window.cameraFits.slice());
  const resetCameraFits=()=>page.evaluate(()=>window.cameraFits.length=0);
  const latestFit=async()=> (await cameraFits()).at(-1);
  const waitForBoundaryFit=()=>page.getByText('공식 경계 표시',{exact:true}).waitFor();
  let releaseDetail,releaseOutline;
  detailGate=new Promise(resolve=>{releaseDetail=resolve;});
  outlineGate=new Promise(resolve=>{releaseOutline=resolve;});
  await resetCameraFits();
  const firstOutlineRequest=page.waitForRequest(request=>request.url().endsWith('postal/outline?id=01234'));
  try{
    await postal('01234').click();
    await selection.getByText('지도 표시 위치 확인 중',{exact:true}).waitFor();
    assert.deepEqual(await selection.locator('.dispatch-v4-vehicle').allTextContents(),candidatesShown);
    await page.locator('[data-dispatch-customer="S1000"]').waitFor();
    assert.equal(await page.locator('[data-dispatch-customer="S9010"]').count(),0);
    assert.equal(await page.locator('[data-dispatch-customer="S9300"]').count(),0);
    const bounds=await latestFit();
    assert(bounds[0]<point(0).lng&&bounds[1]<point(0).lat&&bounds[2]>point(27).lng&&bounds[3]>point(27).lat,
      'candidate click immediately frames the deliveries and their surroundings');
    await firstOutlineRequest;
    releaseOutline();
    await waitForBoundaryFit('01234');
    assert.equal(await page.locator('#map svg path').count(),1);
  }finally{releaseDetail();releaseOutline();detailGate=outlineGate=null;}
  await overlap.getByText('당일 배차 없음',{exact:true}).waitFor();
  assert.equal(await roster.getByRole('button').count(),110);
  assert.deepEqual(await roster.locator('[aria-pressed=true]').evaluateAll(rows=>rows.map(row=>row.dataset.dispatchV4Route)),['201','228']);
  assert.match(await overlap.locator('li').filter({hasText:'315호'}).innerText(),/등록 1곳\s+당일 배차 없음/);
  assert.match(await overlap.locator('li').filter({hasText:'201호'}).innerText(),/등록 2곳\s+2착/);
  await page.locator('[data-dispatch-customer="S9010"]').waitFor();
  assert.equal(await page.locator('[data-dispatch-customer="S9000"]').count(),0);
  const [west,south,east,north]=await latestFit();
  const boundary=outlineBoxes.get('01234');
  assert(west<boundary[0]&&south<boundary[1]&&east>boundary[2]&&north>boundary[3]);
  assert.equal(requests.slice(afterReload).filter(([endpoint,query])=>endpoint.endsWith('postal/outline')&&query==='?id=01234').length,1);
  assert.equal(await page.locator('[data-dispatch-customer="S1000"]').getAttribute('data-dispatch-overlap'),'inside');
  assert.equal(await page.locator('[data-dispatch-customer="S9500"]').getAttribute('data-dispatch-overlap'),'outside');
  assert.equal(await page.locator('[data-dispatch-customer="S9300"]').count(),0);
  await page.getByRole('complementary',{name:'배차 지도 범례'}).getByText('해당 우편번호 배송').waitFor();
  const candidateColor=await page.locator('[data-dispatch-customer="S1000"] .pin').evaluate(node=>node.style.getPropertyValue('--pin'));
  const captureDirectory=process.env.OPSMAP_DISPATCH_FIXTURE_CAPTURE_DIR;
  if(captureDirectory){
    await fs.mkdir(captureDirectory,{recursive:true});
    for(const width of [1366,1920]){
      await layout(width);
      await page.screenshot({path:path.join(captureDirectory,'dispatch-v4-fixture-'+width+'.png')});
    }
    await layout(1366);
  }
  await page.locator('[data-dispatch-customer="S9010"]').click();
  await page.locator('.dispatch-pin-card').waitFor();
  assert.match(await page.locator('.dispatch-pin-card').innerText(),/현재 기준호차\s*315호/);
  assert.equal(await page.locator('.dispatch-compare-selection').count(),0);
  await resetCameraFits();
  await postal('01235').click();
  await waitForBoundaryFit('01235');
  assert((await cameraFits()).every(([,south,,north])=>south>37.47&&north<37.51),
    'switching candidates frames the verified deliveries in the selected postcode');
  await overlap.getByText(/등록 1곳/).first().waitFor();
  assert.equal(await roster.getByRole('button').count(),110);
  await page.waitForFunction(()=>!document.querySelector('[data-dispatch-customer="S9010"]'));
  await selection.getByRole('button',{name:'선택 해제'}).click();
  assert.equal(await roster.locator('[aria-pressed=true]').count(),0);
  const waitingOutlines=requests.filter(([endpoint,query])=>endpoint.endsWith('postal/outline')&&query==='?id=01234').length;
  await postal('01234').click();
  await waitForBoundaryFit();
  await postal('01235').click();
  await waitForBoundaryFit('01235');
  assert.equal(requests.filter(([endpoint,query])=>endpoint.endsWith('postal/outline')&&query==='?id=01234').length,waitingOutlines);
  await page.waitForFunction(()=>document.querySelector('#map svg').children.length===1);
  assert.equal(await postal('01235').getAttribute('aria-expanded'),'true');
  await selection.getByRole('button',{name:'선택 해제'}).click();
  await page.getByRole('searchbox',{name:'호차 검색'}).fill('228');
  assert.equal(await roster.getByRole('button').count(),1);
  await page.getByRole('searchbox',{name:'호차 검색'}).fill('');
  await page.getByRole('button',{name:'배송금액',exact:true}).click();
  assert.equal(await roster.getByRole('button').first().getAttribute('data-dispatch-v4-route'),'310');
  await row('201').click();
  const focusedPin=page.locator('[data-dispatch-customer="S1000"] .pin');
  await focusedPin.waitFor();
  await page.locator('[data-dispatch-customer="S9300"]').waitFor();
  assert.equal(await focusedPin.evaluate(node=>node.style.getPropertyValue('--pin')),candidateColor);
  await page.locator('.dispatch-transfer summary').first().click();
  const compare=page.getByLabel('가상 이관 상대 호차');
  const compareBounds=await compare.boundingBox(),rightBounds=await page.locator('.dispatch-details').boundingBox();
  assert(compareBounds.y>=rightBounds.y&&compareBounds.y+compareBounds.height<=rightBounds.y+rightBounds.height,
    'comparison selector stays in view below the scrollable candidate list');
  assert.match(await row('척01').innerText(),/척01호/);
  await compare.selectOption('척01');
  assert.deepEqual(errors,[]);
  await compare.selectOption('228');
  await page.getByRole('heading',{name:'호차 비교 및 가상 이관'}).waitFor();
  await page.locator('[data-dispatch-customer="S1027"]').click();
  const card=page.getByRole('article',{name:'WMS 배송 매장 상세'});
  await card.getByText('조회일 확정호차',{exact:true}).waitFor();
  await card.getByText('공식 건물 좌표 · 출입구 미확인',{exact:true}).waitFor();
  // 대조 근거는 모델에 보존하고 선택 카드에는 해당일 배송금액을 적용한다.
  assert.deepEqual(model.vehicles.get('228').stops.find(stop=>stop.customerCode==='S1027').amountReview,
    {state:'SOURCE_AMOUNT_MISMATCH',officialAmount:10027,freshonAmount:10026});
  assert.equal(await card.locator('.dispatch-day-code').textContent(),'S1027');
  assert.equal(await card.locator('.dispatch-day-amount span').textContent(),'해당일 배송금액');
  assert.equal(await card.locator('.dispatch-day-amount strong').textContent(),'10,027원');
  assert.equal(await page.locator('[data-dispatch-customer="S1027"] .pin').innerText(),'228');
  const cardBounds=await card.boundingBox(), pinBounds=await page.locator('[data-dispatch-customer="S1027"] .pin').boundingBox();
  assert(cardBounds.x+cardBounds.width<=pinBounds.x+1 || cardBounds.x>=pinBounds.x+pinBounds.width-1 ||
    cardBounds.y+cardBounds.height<=pinBounds.y+1 || cardBounds.y>=pinBounds.y+pinBounds.height-1);
  await page.getByRole('button',{name:'이관 목록에 담기',exact:true}).click();
  await page.getByRole('heading',{name:'가상 이관 1곳',exact:true}).waitFor();
  assert.match(await page.locator('.dispatch-v4-simulation-values').innerText(),/201호 착수\s+전 2착\s+후 미확인/);
  await page.getByLabel('배송일').fill(previous);
  await row('201').getByText('20,000원',{exact:true}).waitFor();
  assert.equal(await roster.getByText('10,000원',{exact:true}).count(),0);
  assert.match(await page.locator('.dispatch-v4-source').innerText(),/2026-11-27 배송/);
  await openPostalFold();
  await postal('01234').click();
  await overlap.getByText(/20,000원/).waitFor();
  await selection.getByText('WMS 확인 필요',{exact:true}).waitFor();
  assert(!requests.some(([, ,method])=>method!=='GET'));
  await page.reload();
  await tab.click();
  await row('310').waitFor();
  assert.equal(await roster.getByRole('button').count(),110);
  await openPostalFold();
  await postal('01234').waitFor();
  detailStatus=503;
  await postal('01234').click();
  await overlap.getByText('권역 상세 미확인',{exact:true}).waitFor();
  assert.deepEqual(await selection.locator('.dispatch-v4-vehicle').allTextContents(),candidatesShown);
  assert.equal(await roster.locator('[aria-pressed=true]').count(),2);
  assert.equal(await page.locator('[data-dispatch-customer="S9010"]').count(),0);
  await selection.getByRole('button',{name:'선택 해제'}).click();
  detailStatus=409;
  await postal('01234').click();
  await overlap.getByText('권역 상세 미확인',{exact:true}).waitFor();
  assert.equal(await roster.locator('[aria-pressed=true]').count(),0);
  assert.equal(await page.locator('[data-dispatch-customer="S9010"]').count(),0);
  await page.getByRole('button',{name:'매장 지도'}).click();
  overlapState='EMPTY';
  await tab.click();
  await openPostalFold();
  await overlap.getByText('확인된 우편번호 겹침이 없습니다.',{exact:true}).waitFor();
  await page.getByRole('button',{name:'매장 지도'}).click();
  overlapState='UNAVAILABLE';
  await tab.click();
  await openPostalFold();
  await overlap.getByText('등록 권역 자료 미확인',{exact:true}).waitFor();
  await page.getByRole('button',{name:'매장 지도'}).click();
  overlapState='VERIFIED';detailStatus=0;
  let releaseDay;
  dayGate=new Promise(resolve=>{releaseDay=resolve;});
  const beforeDuplicate=requests.length;
  await tab.click();
  const lookup=page.getByRole('button',{name:'조회',exact:true});
  await lookup.click();
  await lookup.click();
  assert.equal(requests.slice(beforeDuplicate).filter(([route])=>route.endsWith('dispatch-reference-overlaps')).length,0);
  releaseDay();
  await openPostalFold();
  await postal('01234').click();
  await page.locator('[data-dispatch-customer="S9010"]').waitFor();
  await waitForBoundaryFit('01234');
  await overlap.getByText('당일 배차 없음',{exact:true}).waitFor();
  const buffered=requests.slice(beforeDuplicate);
  assert.equal(buffered.filter(([route])=>route.endsWith('dispatch-reference-day')).length,1);
  assert.equal(buffered.filter(([route,query])=>route.endsWith('dispatch-reference-overlaps')&&!query.includes('postalCode=')).length,1);
  assert.equal(await postal('01234').getAttribute('aria-expanded'),'true');
  assert.equal(await roster.getByRole('button').count(),110);
  await page.setViewportSize({width:390,height:844});
  await tab.waitFor({state:'visible'});
  assert.equal(await page.getByRole('button',{name:'매장 지도'}).isVisible(),true);
  assert.equal(await overlap.isVisible(),true);
  assert.deepEqual(errors,[]);
  console.log('PASS: selected postcode fits immediately, late responses preserve focus, two dates, 110 routes, preserved transfer, verified empty, unavailable and stale data');
}
try{await verify();}finally{await browser.close();}
