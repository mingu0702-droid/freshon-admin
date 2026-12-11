import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import os from 'node:os';
import {chromium} from 'playwright';

// Independent candidate UI/runtime check. Every source, identity and SDK is synthetic.
// This cannot certify Kakao or Production; no remote request or real pin write is allowed.
const root=path.resolve(process.env.OPSMAP_QA_PUBLIC_ROOT||'public/opsmap');
const output=path.resolve('reports/r9-search-independent');fs.mkdirSync(output,{recursive:true});
const day='2026-11-02',version='f'.repeat(64),checks=[],external=[],errors=[],requests=[];
const rows=[
 {customerCode:'S990001',customerName:'합성 와플 매장',lat:37.5,lng:127,vehicle:'101'},
 {customerCode:'S990002',customerName:'합성 공동매장',lat:37.52,lng:127.02,vehicle:'122'},
 {customerCode:'S990003',customerName:'합성 공동매장',lat:37.52,lng:127.02,vehicle:'122'},
 {customerCode:'B990004',customerName:'합성 미확인 매장',lat:null,lng:null,vehicle:'202'},
 {customerCode:'S990005',customerName:'합성 주소변경 매장',lat:37.54,lng:127.04,vehicle:'172'}
].map(row=>({...row,address:'',lastDeliveryDate:day,coordinateSource:'SYNTHETIC_GPS'}));
const scripts=['phase2b-ui-helpers.js','map-period-ui.js','map-view-policy.js','road-route-ui.js','new-area-requests.js','new-area-detail-panel.js','new-area-viewport.js','manual-waypoints.js','manual-road-route-ui.js','map-dot-ui.js','opsmap-daily.js','recent-searches.js','administrative-region-search.js','map-phase2b-runtime.js','map-approved-shell-candidate.js','navigation-ui.js'];
const fixture=`
window.VEHICLE_AREA_DATA={vehicles:${JSON.stringify(['101','122','172','202'].map(vehicle=>({vehicle,group:'osan',customers:[]})))}};
window.KAKAO_MAP_CONFIG={allowExternalAddressLookup:false};window.fixturePurges=[];window.fixtureOverlays=[];window.fixtureGeocodes=0;
document.body.dataset.mapStaffState='authenticated';
window.MapStaffEntry={status(){},registerPurge(fn){window.fixturePurges.push(fn)}};
window.MapManualPins={apply(row){if(row.customerCode==='S990001')Object.assign(row,{lat:37.511,lng:127.011,coordinateSource:'MANUAL_PIN',resolutionStatus:'MANUAL_CONFIRMED',manualPinRevision:7});if(row.customerCode==='S990005')Object.assign(row,{lat:37.541,lng:127.041,coordinateSource:'MANUAL_PIN',resolutionStatus:'MANUAL_CONFIRMED',manualPinRevision:4});return row;},open(){}};
window.MapTerritoryUi={renderForSelection(){},toggle(){}};
class Coord{constructor(lat,lng){this.lat=lat;this.lng=lng}getLat(){return this.lat}getLng(){return this.lng}}
class Bounds{extend(){}getSouthWest(){return new Coord(33,124)}getNorthEast(){return new Coord(39.5,132)}}
class FixtureMap{constructor(el,opts){this.el=el;this.center=opts.center;this.level=5;this.listeners={};el.addEventListener('click',()=>{window.fixtureMapClicks=(window.fixtureMapClicks||0)+1;for(const fn of this.listeners.click||[])fn({latLng:new Coord(37.571,126.981)})})}getCenter(){return this.center}setCenter(p){this.center=p}panTo(p){this.center=p}getLevel(){return this.level}setLevel(n){this.level=n}getBounds(){return new Bounds()}setBounds(){}relayout(){}getProjection(){return {containerPointFromCoords:p=>({x:400+(p.lng-127)*100,y:300+(p.lat-37.5)*100}),coordsFromContainerPoint:p=>new Coord(37.5+(p.y-300)/100,127+(p.x-400)/100)}}}
class Overlay{constructor(opts){this.opts=opts;this.position=opts.position;window.fixtureOverlays.push(this)}setMap(map){this.map=map;if(this.opts.content instanceof Node){this.opts.content.remove();if(map)map.el.append(this.opts.content)}}setPosition(p){this.position=p}getPosition(){return this.position}setZIndex(){}setOptions(o){Object.assign(this.opts,o)}}
class Geocoder{addressSearch(text,callback){window.fixtureGeocodes++;setTimeout(()=>callback([{x:text.includes('702')?'127.12':'127.11',y:text.includes('702')?'37.62':'37.61',address_name:text}], 'OK'),40)}}
window.kakao={maps:{LatLng:Coord,LatLngBounds:Bounds,Point:class{constructor(x,y){this.x=x;this.y=y}},Map:FixtureMap,CustomOverlay:Overlay,Circle:Overlay,Polygon:Overlay,Polyline:Overlay,services:{Geocoder,Places:class{},Status:{OK:'OK',ZERO_RESULT:'ZERO_RESULT'}},event:{addListener(o,n,f){(o.listeners||={})[n]??=[];o.listeners[n].push(f)},removeListener(){}}}};
window.KakaoMapsAdapter={ready:()=>Promise.resolve(),reset(){}};`;
let html=fs.readFileSync(path.join(root,'map-phase2b-preview.html'),'utf8').replace(/<script\b[\s\S]*?<\/script>/gi,'');
html=html.replace('</body>','<script>'+fixture+'</script>'+scripts.map(f=>'<script src="'+f+'"></script>').join('')+'<script>MapDotUi.mount();</script></body>');
let searchCalls=0;
const server=http.createServer((req,res)=>{
 const u=new URL(req.url,'http://127.0.0.1');
 if(u.pathname.startsWith('/api/')){
  requests.push({method:req.method,path:u.pathname});let data={data:[],meta:{}};
  if(u.pathname.endsWith('/snapshot'))data={ok:true,data:rows,meta:{complete:true,latestDate:day,startDate:'2026-09-04',endDate:day}};
  else if(u.pathname.endsWith('/base-vehicles'))data={ok:true,data:rows.map(r=>({customerCode:r.customerCode,baseVehicle:r.vehicle,baseVehicleGroup:'osan',baseVehicleState:'VERIFIED_MASTER',baseVehicleSource:'FIXED_DISPATCH_PRIMARY',baseVehicleVersion:version,baseVehicleStale:false,baseVehicleCheckedAt:'2026-11-02T00:00:00Z'})),meta:{version,stale:false,basis:'FIXED_DISPATCH_PRIMARY',checkedAt:'2026-11-02T00:00:00Z'}};
  else if(u.pathname.endsWith('/customer-search')){
   searchCalls++;const q=decodeURIComponent(req.headers['x-map-customer-query']||'').normalize('NFKC').trim();
   if(q.includes('원천조회실패')){res.writeHead(503,{'content-type':'application/json'});res.end(JSON.stringify({ok:false,error:'CUSTOMER_LOOKUP_UNAVAILABLE'}));return;}
   const compact=q.replace(/서울특별시|서울시/g,'서울').replace(/경기도/g,'경기').replace(/\s/g,'');
   const delayed=q==='늦은 검색 결과';
   let found=/^[SB]\d+$/.test(q)?rows.filter(r=>r.customerCode===q):rows.filter(r=>r.customerName.includes(q));
   if(compact==='서울강남구합성대로101')found=rows.filter(r=>['S990002','S990003'].includes(r.customerCode));
   if(compact==='서울강남구수동대로7')found=[rows[0]];
   if(compact==='서울강남구변경된길900')found=[rows[4]];
   if(delayed)found=[rows[1]];
   if(q==='울진')found=[{...rows[0],customerName:'합성 울진점'}];
   if(q==='password=test-only-fixture')found=[rows[0]];
   data={ok:true,data:found.map(r=>r.customerCode==='S990005'?{...r,lat:null,lng:null,addressChanged:true,resolutionStatus:'ADDRESS_CHANGED_REVIEW_REQUIRED'}:r),meta:{source:'SYNTHETIC_CURRENT_CUSTOMER',customerMatchVerified:true,matchedBy:compact.includes('합성대로')?'ADDRESS':'NAME'}};
   if(delayed){setTimeout(()=>{if(!res.destroyed){res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify(data));}},450);return;}
  }else if(u.pathname.endsWith('/assignments')){const date=u.searchParams.get('date')==='latest'?day:u.searchParams.get('date');data={ok:true,data:rows.map(r=>({...r,deliveryDate:date})),meta:{complete:true,date,reviewOnly:true}};}
  else if(u.pathname.endsWith('/customer-detail')||u.pathname.endsWith('/current-customer')){const code=u.searchParams.get('customerCode');const row=rows.find(r=>r.customerCode===code)||{};data={ok:true,data:{...row,address:code==='S990001'?'서울특별시 강남구 수동대로 7':'서울특별시 강남구 합성대로 101',detailAddress:code==='S990002'?'합성 2층':'합성 3층'},meta:{}};}
  else if(u.pathname.endsWith('/driver-contact'))data={ok:true,data:{driverName:null,phone:null},meta:{state:'UNREGISTERED'}};
  else if(u.pathname.endsWith('/session'))data={authenticated:true};
  res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify(data));return;
 }
 if(u.pathname==='/'||u.pathname==='/opsmap/'){res.writeHead(200,{'content-type':'text/html'});res.end(html);return;}
 const file=u.pathname.endsWith('/assets/administrative-regions-v1.json')?
  path.join(root,'assets','administrative-regions-v1.json'):path.join(root,path.basename(u.pathname));
 if(fs.existsSync(file)&&fs.statSync(file).isFile()){res.writeHead(200,{'content-type':file.endsWith('.css')?'text/css':/\.m?js$/.test(file)?'application/javascript':'application/octet-stream'});res.end(fs.readFileSync(file));}
 else{res.writeHead(404);res.end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
let browser,page;
const check=(name,condition)=>{assert(condition,name);checks.push(name);};
try{
 browser=await chromium.launch({headless:true,executablePath:process.env.OPSMAP_TEST_CHROMIUM||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'});
 page=await browser.newPage({viewport:{width:1366,height:900}});page.setDefaultTimeout(7000);page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',route=>{if(!route.request().url().startsWith(origin)){external.push(new URL(route.request().url()).hostname);return route.abort();}return route.continue();});
 await page.goto(origin+'/opsmap/');await page.waitForFunction(()=>window.MapUiLocalBridge?.isDataReady()&&MapUiLocalBridge.state.map,null,{timeout:15000});
 const search=async value=>{
  await page.locator('#query').fill(value);
  await page.locator('#searchBtn').click();
  await page.waitForFunction(()=>!document.querySelector('#searchState .spinner'));
 };
 const selected=code=>page.waitForFunction(c=>MapUiLocalBridge.state.selected?.customerCode===c,code);
 const virtual=()=>page.evaluate(()=>MapUiLocalBridge.state.virtual?.searchTemporary===true);
 const recent=target=>target.locator('#recentSearchSection .recentSearchRun').allTextContents();
 check('empty history does not use sidebar space',await page.locator('#recentSearchSection').isHidden());
 await page.locator('#query').fill('입력 중인 합성 검색');
 check('typing alone does not populate history',await page.locator('#recentSearchSection').isHidden());
 const initial=await page.evaluate(()=>({count:MapUiLocalBridge.navigationStores().length,coordinates:MapUiLocalBridge.navigationStores().map(r=>[r.customerCode,r.lat,r.lng])}));
 await search('S990001');await selected('S990001');
 await search('합성 와플');await selected('S990001');
 check('store name and customer-code searches save one entry with the current customer name',
  await page.locator('#query').inputValue()==='합성 와플 매장'&&
  (await recent(page)).filter(term=>term==='합성 와플 매장').length===1&&
  await page.evaluate(()=>JSON.parse(localStorage.getItem('opsmap:recent-searches:v1')).filter(
   row=>row.selection?.customerCode==='S990001').length===1));
 check('code selects existing manual coordinate before historical GPS',await page.evaluate(()=>MapUiLocalBridge.state.selected.lat===37.511&&MapUiLocalBridge.state.selected.lng===127.011&&MapUiLocalBridge.state.selected.coordinateSource==='MANUAL_PIN'));
 check('single match closes dropdown and never creates a temporary pin',await page.locator('#results').isHidden()&&!await virtual());
 checks.push('partial existing name selects same customer');
 await search('서울 강남구 수동대로 7');await selected('S990001');check('existing address selects the same customer and its manual coordinate',await page.evaluate(()=>MapUiLocalBridge.state.selected.lat===37.511&&MapUiLocalBridge.state.selected.customerCode==='S990001'&&!MapUiLocalBridge.state.virtual));
 await search('서울특별시 강남구 합성대로 101');await page.waitForFunction(()=>document.querySelectorAll('#results [data-search-code]').length===2);
 const shared=await page.locator('#results [data-search-code]').evaluateAll(e=>e.map(x=>x.dataset.searchCode));assert.deepEqual(shared,['S990002','S990003']);checks.push('one address preserves separate customer candidates');
 await page.locator('#results [data-search-code="S990003"]').click();await selected('S990003');check('candidate selection closes dropdown',await page.locator('#results').isHidden());
 await search('서울 강남구 합성대로101');await page.waitForFunction(()=>document.querySelectorAll('#results [data-search-code]').length===2);checks.push('normalized address server results are not discarded for omitted address fields');
 await search('B990004');await selected('B990004');check('unlocated customer is selected without a fake position',await page.evaluate(()=>MapUiLocalBridge.state.selected.lat==null&&MapUiLocalBridge.state.selected.lng==null&&!MapUiLocalBridge.state.virtual));
 await search('서울 강남구 변경된길 900');await selected('S990005');check('current address change never reuses old coordinate automatically',await page.evaluate(()=>MapUiLocalBridge.state.selected.lat==null&&MapUiLocalBridge.state.selected.lng==null));
 await page.evaluate(()=>MapUiLocalBridge.refreshManualCoordinates());check('manual projection refresh cannot erase the selected source address conflict',await page.evaluate(()=>MapUiLocalBridge.state.selected.lat==null&&MapUiLocalBridge.state.selected.lng==null));
 await search('늦은 검색 결과');await page.waitForTimeout(50);await search('S990001');await selected('S990001');await page.waitForTimeout(550);check('late preceding result cannot overwrite current selection',await page.evaluate(()=>MapUiLocalBridge.state.selected?.customerCode==='S990001'));
 await search('원천조회실패');await page.waitForTimeout(100);check('source failure is not reported as master absence',await page.locator('#searchState').innerText().then(t=>!/고객\s*마스터에\s*없|미등록\s*확정/.test(t)));
 await page.evaluate(()=>KAKAO_MAP_CONFIG.allowExternalAddressLookup=true);await search('서울 중구 원천조회실패길 703');await page.waitForFunction(()=>document.querySelector('#map')?.dataset.searchPositionPending==='true');await page.locator('#map').click({position:{x:200,y:180}});await page.waitForFunction(()=>MapUiLocalBridge.state.virtual?.searchTemporary===true);
 check('failed Customer source permits only unconfirmed manual point and never calls geocoder',await page.evaluate(()=>MapUiLocalBridge.state.virtual.customerMatchState==='UNCONFIRMED'&&window.fixtureGeocodes===0));await page.locator('#clearQuery').click();await page.evaluate(()=>KAKAO_MAP_CONFIG.allowExternalAddressLookup=false);
 await search('원동380-38');await page.locator('[data-search-address-guide]').waitFor({state:'visible'});
 check('incomplete address keeps guidance in the map without an external link',await page.locator('#results a').count()===0&&browser.contexts()[0].pages().length===1);
 check('incomplete address asks for city or district instead of inventing regional candidates',await page.locator('[data-search-address-guide]').innerText().then(t=>t.includes('지역이 빠진 주소')&&t.includes('시·군·구'))&&!await virtual()&&await page.evaluate(()=>window.fixtureGeocodes)===0);
 await page.locator('#map').click({position:{x:200,y:180}});await page.waitForFunction(()=>MapUiLocalBridge.state.virtual?.searchTemporary===true);
 check('incomplete address map click produces only one unsaved point and closes the search guidance',await page.locator('[data-search-temporary-pin]').count()===1&&await page.locator('[data-search-address-guide]').count()===0&&await page.evaluate(()=>MapUiLocalBridge.state.virtual.coordinateSource==='MAP_CLICK_TEMPORARY'&&MapUiLocalBridge.navigationStores().length===5));
 await page.locator('#clearQuery').click();
 await search('서울 중구 합성로 701');await page.waitForTimeout(100);check('OFF geocoding does not create an unverified automatic pin',!await virtual());
 check('qualified address guidance has no missing-region warning',await page.locator('#results a').count()===0&&await page.locator('[data-search-address-guide]').innerText().then(t=>!t.includes('지역이 빠진 주소')));
 await page.locator('#map').click({position:{x:200,y:180}});await page.waitForFunction(()=>MapUiLocalBridge.state.virtual?.searchTemporary===true);
 check('manual map position creates exactly one temporary pin',await page.locator('[data-search-temporary-pin]').count()===1);
 check('the approved shell retains the temporary panel and its bounded list styles',await page.evaluate(()=>{
   const panel=document.querySelector('.newAreaTemporaryPanel'),list=document.createElement('div');
   list.className='areaPanelScroll';panel.append(list);
   const style=getComputedStyle(list), bounded=style.maxHeight==='180px'&&style.overflowY==='auto';
   list.remove();return bounded;
 }));
 check('temporary map point has all three route actions',await page.locator('#detail [data-nav-pick]:enabled').count()===3);
 await page.locator('#detail [data-nav-pick="waypoint"]').click();
 check('temporary map point enters the existing route editor',await page.evaluate(()=>MapNavigationEditor.values().some(value=>/^POINT_/.test(value))));
 const markerCount=await page.evaluate(()=>MapUiLocalBridge.state.overlays.filter(x=>x.map).length);
 await search('서울 중구 합성로 702');check('next search removes old temporary pin before lookup',await page.locator('[data-search-temporary-pin]').count()===0);
 await page.locator('#map').click({position:{x:210,y:190}});await page.waitForFunction(()=>MapUiLocalBridge.state.virtual?.searchTemporary===true);check('second new address has only its own one temporary pin',await page.locator('[data-search-temporary-pin]').count()===1);
 check('temporary pin does not replace all existing markers or data rows',await page.evaluate(n=>MapUiLocalBridge.state.overlays.filter(x=>x.map).length>=n&&MapUiLocalBridge.navigationStores().length===5,markerCount));
 await page.locator('#clearQuery').click();check('clear button removes temporary state and query',!await virtual()&&await page.locator('#query').inputValue()===''&&await page.locator('[data-search-temporary-pin]').count()===0);
 check('clear retains only the temporary point explicitly assigned to the route',await page.evaluate(()=>MapNavigation.metrics().temporaryPointCount===1));
 await page.evaluate(()=>MapNavigationEditor.clear());
 check('clearing the route releases its temporary point',await page.evaluate(()=>MapNavigation.metrics().temporaryPointCount===0));
 for(const cleanup of ['mapReset','modeDaily']){
  await search('서울 중구 합성로 701');await page.locator('#map').click({position:{x:220,y:200}});await page.waitForFunction(()=>MapUiLocalBridge.state.virtual?.searchTemporary===true);
  await page.locator('#'+cleanup).click();
  if(cleanup==='mapReset')check('map overview preserves the temporary position for later inspection',await virtual()&&await page.locator('[data-search-temporary-pin]').count()===1);
  else check('daily mode preserves the temporary position without changing the saved stores',await virtual()&&await page.evaluate(()=>MapUiLocalBridge.navigationStores('BASE_60D').length===5));
  if(cleanup==='modeDaily'){await page.locator('#modePeriod').click();await page.waitForFunction(()=>MapUiLocalBridge.state.mode==='BASE_60D');}
 }
 await search('S990001');await selected('S990001');
 for(const width of [1920,1366,760,390]){
  await page.setViewportSize({width,height:width<800?900:1000});await page.locator('#query').scrollIntoViewIfNeeded();await search('원동380-38');await page.locator('[data-search-address-guide]').waitFor({state:'visible'});
  const fallback=await page.locator('#results').evaluate(e=>{const box=e.getBoundingClientRect(),guide=e.querySelector('[data-search-address-guide]');return {bounded:box.left>=0&&box.right<=innerWidth+1&&e.scrollWidth<=e.clientWidth+1,wrapped:getComputedStyle(guide).whiteSpace==='normal',guideVisible:guide.getBoundingClientRect().height>0};});
  check('address fallback '+width+' fits unified search with wrapping guidance',fallback.bounded&&fallback.wrapped&&fallback.guideVisible);
  await page.screenshot({path:path.join(output,'address-fallback-'+width+'.png')});await page.locator('#clearQuery').click();
  await page.setViewportSize({width,height:width<800?900:1000});await page.locator('#query').scrollIntoViewIfNeeded();await search('합성 공동');await page.waitForFunction(()=>document.querySelectorAll('#results [data-search-code]').length===2);
  const bounds=await page.evaluate(()=>{const a=document.querySelector('#query').getBoundingClientRect(),b=document.querySelector('#results').getBoundingClientRect();return {left:b.left,right:b.right,viewport:innerWidth,queryLeft:a.left,hasDuplicate:!!document.querySelector('.addressBlock:not([hidden]):not([inert])')&&getComputedStyle(document.querySelector('.addressBlock')).display!=='none',overflow:document.documentElement.scrollWidth>innerWidth+2};});
  check('viewport '+width+' has one bounded input/dropdown and no duplicate address UI',bounds.left>=-1&&bounds.right<=bounds.viewport+1&&!bounds.hasDuplicate&&!bounds.overflow);
  await page.screenshot({path:path.join(output,'search-'+width+'.png')});await page.locator('#results [data-search-code="S990002"]').click();
 }
 await page.locator('#clearQuery').click();const final=await page.evaluate(()=>({count:MapUiLocalBridge.navigationStores().length,coordinates:MapUiLocalBridge.navigationStores().map(r=>[r.customerCode,r.lat,r.lng])}));
 assert.deepEqual(final,initial);checks.push('all original rows and coordinates remain unchanged');
 const terms=await recent(page);
 check('history contains up to five confirmed terms and omits failed or superseded queries',
  terms.length===5&&terms[0]==='합성 공동매장'&&
  terms.every(term=>!['늦은 검색 결과','입력 중인 합성 검색'].includes(term)));
 await page.locator('#recentSearchSection').scrollIntoViewIfNeeded();
 check('recent searches occupy the previous list position and fit the 390px layout',await page.evaluate(()=>{
   const section=document.querySelector('#recentSearchSection');
   const header=document.querySelector('.recentSearchHeader');
   const list=section.querySelector('ul');
   return section.nextElementSibling?.id==='periodStoreListSection'&&
     section.getBoundingClientRect().right<=innerWidth&&
     section.scrollWidth<=section.clientWidth+1&&
     getComputedStyle(header).display==='flex'&&getComputedStyle(list).listStyleType==='none';
 }));
 await page.screenshot({path:path.join(output,'recent-search-390.png')});
 const query=page.locator('#query');
 const historyButtons=page.locator('#recentSearchSection .recentSearchRun');
 await query.fill('작성 중인 다른 검색어');
 await historyButtons.getByText('합성 와플 매장',{exact:true}).click();
 await page.waitForFunction(()=>document.querySelector('#recentSearchSection .recentSearchRun')?.textContent==='합성 와플 매장');
 await selected('S990001');
 check('store history restores the current store without replacing the draft',
   (await recent(page))[0]==='합성 와플 매장'&&await query.inputValue()==='작성 중인 다른 검색어');
 await page.locator('#clearQuery').click();
 await historyButtons.getByText('합성 와플 매장',{exact:true}).click();
 await selected('S990001');
 check('store history leaves an empty search field empty',await query.inputValue()==='');
 const savedAddress=await page.evaluate(()=>JSON.parse(localStorage.getItem('opsmap:recent-searches:v1'))
   .find(entry=>entry.selection?.type==='temporary'));
 assert.ok(savedAddress);
 await query.fill('아직 검색하지 않은 주소');
 await historyButtons.getByText(savedAddress.label,{exact:true}).click();
 await page.waitForFunction(address=>MapUiLocalBridge.state.virtual?.address===address,savedAddress.selection.address);
 check('address history restores one temporary pin and detail without replacing the draft',
   await query.inputValue()==='아직 검색하지 않은 주소'&&
   await page.locator('[data-search-temporary-pin]').count()===1&&await page.locator('#detail').isVisible());
 await page.setViewportSize({width:1440,height:960});
 await page.locator('#recentSearchSection').scrollIntoViewIfNeeded();
 await page.screenshot({path:path.join(output,'recent-search-1440.png')});
 await search('password=test-only-fixture');
 await page.waitForFunction(()=>JSON.parse(document.querySelector('#map').dataset.searchMetrics||'{}').kind==='store');
 check('credential-shaped input is not saved even when a result resolves',
  !(await recent(page)).includes('password=test-only-fixture')&&
  await page.evaluate(()=>!localStorage.getItem('opsmap:recent-searches:v1').includes('test-only-fixture')));
 await page.getByRole('button',{name:'합성 와플 매장 검색기록 삭제',exact:true}).click();
 check('single delete preserves the remaining history',!(await recent(page)).includes('합성 와플 매장')&&(await recent(page)).length===4);
 await page.getByRole('button',{name:'전체 삭제',exact:true}).click();
 check('clear all deletes local storage and hides the list',await page.locator('#recentSearchSection').isHidden()&&
  await page.evaluate(()=>localStorage.getItem('opsmap:recent-searches:v1')===null));
 await search('서울 중구 합성로 701');await page.locator('#map').click({position:{x:200,y:180}});await page.waitForFunction(()=>MapUiLocalBridge.state.virtual?.searchTemporary===true);
 await page.evaluate(()=>window.dispatchEvent(new Event('map-navigation-logout')));check('logout clears temporary position',!await virtual()&&await page.locator('[data-search-temporary-pin]').count()===0);
 await page.reload();await page.waitForFunction(()=>window.MapUiLocalBridge?.isDataReady());check('page reload never restores temporary coordinate',!await virtual()&&await page.locator('[data-search-temporary-pin]').count()===0);
 check('no remote geocoding or writes',external.length===0&&await page.evaluate(()=>window.fixtureGeocodes)===0&&requests.every(r=>r.method!=='PUT'&&r.method!=='DELETE'&&!/manual-pins/.test(r.path)));
 const profile=fs.mkdtempSync(path.join(os.tmpdir(),'opsmap-recent-profile-'));
 const openProfile=()=>chromium.launchPersistentContext(profile,{headless:true,
  executablePath:process.env.OPSMAP_TEST_CHROMIUM||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'});
 let persisted;
 try {
  persisted=await openProfile();
  await persisted.route('**/*',route=>route.request().url().startsWith(origin)?route.continue():route.abort());
  let reopened=persisted.pages()[0];
  await reopened.goto(origin+'/opsmap/');
  await reopened.waitForFunction(()=>window.MapUiLocalBridge?.isDataReady());
  await reopened.locator('#query').fill('S990002');
  await reopened.locator('#searchBtn').click();
  await reopened.waitForFunction(()=>document.querySelector('#recentSearchSection .recentSearchRun')?.textContent==='합성 공동매장');
  await persisted.close();
  persisted=await openProfile();
  await persisted.route('**/*',route=>route.request().url().startsWith(origin)?route.continue():route.abort());
  reopened=persisted.pages()[0];
  await reopened.goto(origin+'/opsmap/');
  await reopened.waitForFunction(()=>window.MapUiLocalBridge?.isDataReady());
  assert.deepEqual(await recent(reopened),['합성 공동매장']);
  check('browser restart restores history only in the original profile',!(await recent(page)).includes('합성 공동매장'));
 } finally {
  await persisted?.close();
  fs.rmSync(profile,{recursive:true,force:true,maxRetries:3});
 }
 for(const width of [1440,390]){
  await page.setViewportSize({width,height:900});
  const before=searchCalls;
  const beforeChoice=await recent(page);
  await search('울진');
  const candidates=page.locator('#results [data-address-candidate]');
  await candidates.nth(1).waitFor({state:'visible'});
  check(`administrative ambiguity at ${width} keeps both parent labels and creates no map marker`,
   await candidates.count()===2&&await candidates.nth(1).innerText().then(t=>t.includes('경상북도 울진군 울진읍'))&&
   !await virtual()&&await page.locator('[aria-label^="지도에서 위치 후보"]').count()===0);
  assert.deepEqual(await recent(page),beforeChoice);
  await page.screenshot({path:path.join(output,`administrative-choices-${width}.png`)});
  await candidates.nth(1).click();
  await page.waitForFunction(()=>MapUiLocalBridge.state.virtual?.coordinateSource==='SGIS_ADMINISTRATIVE_REFERENCE');
  check(`selected administrative region at ${width} uses the official point without a provider lookup`,
   await page.locator('[data-search-temporary-pin][aria-label^="행정구역 대표 위치"]').count()===1&&
   await page.locator('.newAreaTemporaryPanel').innerText().then(t=>t.includes('행정구역 대표 위치'))&&
   before===searchCalls&&await page.locator('#searchPointToBatch').count()===0&&
   await page.evaluate(()=>MapUiLocalBridge.navigationStores().length===5));
  await page.locator('#detail [data-nav-pick="destination"]').click();
  check(`regional navigation at ${width} asks for vehicle access confirmation`,await page.locator('[data-nav-feedback]').innerText().then(t=>t.includes('차량 접근이 확인되지 않은')));
  await page.locator('#detail [data-nav-pick="destination"]').click();
  check(`regional navigation at ${width} sends the region name and representative coordinate`,await page.locator('#plannerEnd').inputValue().then(t=>t.includes('울진읍')));
  await page.screenshot({path:path.join(output,`administrative-reference-${width}.png`)});
  const previous=await page.evaluate(()=>{const p=MapUiLocalBridge.state.virtual;return [p.regionCode,p.lat,p.lng];});
  await search('부산');
  await page.waitForFunction(()=>MapUiLocalBridge.state.virtual?.address==='부산광역시');
  const directSearchLabel=await query.inputValue();
  assert.equal(directSearchLabel,'부산광역시');
  await page.getByRole('button',{name:'경상북도 울진군 울진읍',exact:true}).click();
  await page.waitForFunction(()=>MapUiLocalBridge.state.virtual?.address?.endsWith('울진읍'));
  const restored=await page.evaluate(()=>{const p=MapUiLocalBridge.state.virtual;return [p.regionCode,p.lat,p.lng];});
  assert.deepEqual(restored,previous);
  check(`history restores the previously chosen region at ${width} without another search`,
   await query.inputValue()===directSearchLabel&&await candidates.count()===0&&before===searchCalls&&
   await page.locator('[data-search-temporary-pin]').count()===1&&
   await page.locator('.newAreaTemporaryPanel').innerText().then(t=>t.includes('울진읍')));
  await page.locator('#clearQuery').click();
 }
 check('no JavaScript errors',errors.length===0);
 const result={scope:'LOCAL_BROWSER_SYNTHETIC_SDK_AND_CUSTOMERS_NOT_PRODUCTION',pass:checks.length,fail:0,checks,externalRequests:external.length,sourceWrites:0,geocodeCalls:0,searchCalls,errors};fs.writeFileSync(path.join(output,'RESULT.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));
}catch(error){await page?.screenshot({path:path.join(output,'failure.png')});const state=await page?.evaluate(()=>({status:document.querySelector('#searchState')?.textContent,pending:document.querySelector('#map')?.getAttribute('data-search-position-pending'),clicks:window.fixtureMapClicks,clickListeners:window.MapUiLocalBridge?.state.map?.listeners?.click?.length,virtual:window.MapUiLocalBridge?.state.virtual,searchOwner:window.MapUiLocalBridge?.state.searchRequestId,addressOwner:window.MapUiLocalBridge?.state.addressRequestId}));console.error(JSON.stringify({completed:checks,errors,external,state}));throw error;}
finally{await browser?.close();await new Promise(r=>server.close(r));}
