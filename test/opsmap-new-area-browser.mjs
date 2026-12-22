// Isolated local production HTML/runtime; synthetic records, no SDK/source/pin APIs.
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import XLSX from 'xlsx';

const base=path.resolve('public/opsmap'),app=express();
const template=fs.readFileSync(path.join(base,'map-phase2b-preview.html'),'utf8');
assert.equal(template.match(/href="(map-phase2b-runtime\.js[^"]+)"/)?.[1],
  template.match(/data-src="(map-phase2b-runtime\.js[^"]+)"/)?.[1]);
const html=template.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'');
const row={customerCode:'S990001',customerName:'합성 배송처',address:'경기도 화성시 합성로 1',lat:37.2,lng:127,deliveryPattern:'월수금',lastDeliveryDate:'2026-11-02'};
const version='a'.repeat(64),checkedAt='2026-09-24T04:37:59.102Z',basis='FIXED_DISPATCH_PRIMARY';
const assignment={customerCode:row.customerCode,baseVehicle:'101',baseVehicleGroup:'osan',baseVehicleState:'VERIFIED_MASTER',
  weekdays:{Mon:'101',Wed:'122'},baseVehicleSource:basis,baseVehicleVersion:version,baseVehicleCheckedAt:checkedAt,baseVehicleStale:true};
app.get('/',(_q,r)=>r.send(html));
app.get('/api/map-phase2b/preview/snapshot',(_q,r)=>r.json({data:[row],meta:{complete:true,latestDate:'2026-11-02'}}));
app.post('/api/map-phase2b/preview/base-vehicles',(_q,r)=>r.json({ok:true,data:[assignment],meta:{basis,version,checkedAt,stale:true}}));
app.post('/api/map-phase2b/private/stage-address-evidence',express.json(),(req,res)=>{
  const {generation,rows}=req.body;
  return res.json({generation,data:rows.map(()=>({status:'OFFICIAL_ADDRESS_AMBIGUOUS',state:'CANDIDATE_REVIEW',points:[
    {address:'합성 공식 후보 하나',lat:37.2,lng:127},{address:'합성 공식 후보 둘',lat:37.3,lng:127.1}
  ]}))});
});
app.get('/opsmap/vendor/xlsx-populate-no-encryption.min.js',(_req,res)=>
  res.sendFile(path.resolve('node_modules/xlsx-populate/browser/xlsx-populate-no-encryption.min.js')));
app.use('/opsmap',express.static(base));
app.use(express.static(base));
const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
const origin='http://127.0.0.1:'+server.address().port;
const artifacts=fs.mkdtempSync(path.join(os.tmpdir(),'opsmap-r9-new-area-'));
const browser=await chromium.launch({headless:true,...(process.env.OPSMAP_TEST_CHROMIUM?{executablePath:process.env.OPSMAP_TEST_CHROMIUM}:{})});
let page;
const errors=[],blocked=[],result={scope:'LOCAL_PRODUCTION_HTML_RUNTIME_SYNTHETIC_NO_KAKAO',checks:[]};
try{
  const context=await browser.newContext({acceptDownloads:true,permissions:['clipboard-read','clipboard-write']});
  page=await context.newPage();page.setDefaultTimeout(5000);page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',route=>{const u=new URL(route.request().url());if(u.origin!==origin){blocked.push(u.hostname);return route.abort();}return route.continue();});
  await page.goto(origin);
  await page.evaluate(()=>{document.body.dataset.mapStaffState='authenticated';window.MapStaffEntry={registerPurge(){},status(){}};
    window.KAKAO_MAP_CONFIG={allowExternalAddressLookup:false};window.VEHICLE_AREA_DATA={vehicles:[]};window.KakaoMapsAdapter={ready:()=>new Promise(()=>{})};window.kakaoGeocoder={addressSearch(){throw Error('EXTERNAL_GEOCODING_FORBIDDEN');}};});
  for(const name of ['phase2b-ui-helpers.js','map-period-ui.js','map-view-policy.js','manual-waypoints.js','new-area-requests.js','opsmap-daily.js','new-area-detail-panel.js','new-area-viewport.js','new-area-row-edit.js'])await page.addScriptTag({path:path.join(base,name)});
  await page.evaluate(()=>import('/opsmap/fixed-delivery-weekdays.mjs').then(()=>true));
  await page.addScriptTag({path:path.resolve('node_modules/xlsx/dist/xlsx.full.min.js')});
  const runtime=fs.readFileSync(path.join(base,'map-phase2b-runtime.js'),'utf8')
    .replace('function stageAddressBatchEnabled(){return ','function stageAddressBatchEnabled(){return window.__stageChoiceFixture||');
  await page.addScriptTag({content:runtime.replace('\n  initVehicles();',`\n  window.newAreaBrowser={setup(){state.rangeStart='2026-09-01';state.rangeEnd='2026-11-02';},setJudge:fn=>judgeNewAreaRow=fn,realJudge:judgeNewAreaRow,enableMapClick(){state.map={};$('#map').onclick=()=>searchTemporaryClick?.({latLng:{getLat:()=>37.2,getLng:()=>127}});},changeFixedVersion(){baseVehicleMeta={...baseVehicleMeta,version:'e'.repeat(64)};window.dispatchEvent(new Event('map-fixed-master-ready'));}};\n  initVehicles();`)});
  await page.waitForFunction(()=>window.MapUiLocalBridge?.stores().length===1&&!!window.MapUiLocalBridge.fixedTerritoryMasterState()?.version);
  await page.addScriptTag({path:path.join(base,'map-approved-shell-candidate.js')});
  await page.evaluate(()=>window.newAreaBrowser.setup());
  for(const width of [1440,390]){
    await page.setViewportSize({width,height:1100});
    await page.evaluate(()=>{if(!document.querySelector('#mapBatchDialog').open)document.querySelector('#sourceBatch').click();});
    await page.locator('#newAreaBatchInput').fill('S990001\t"합성 고객\n상세주소"\n대구광역시 동구 합성로 2\t합성 고객2\n입력\t오류\t추가열');
    await page.locator('#judgeNewAreaBatch').click();await page.waitForFunction(()=>MapUiLocalBridge.state.newAreaResults.length===3);
    const rows=await page.evaluate(()=>MapUiLocalBridge.state.newAreaResults);
    assert.equal(rows[0].decision,'O');assert.equal(rows[0].nearestDistanceMeters,0);assert.equal(rows[1].reason,'주소 확인 필요');assert.equal(rows[2].reason,'입력 열 확인 필요');
    assert.match(await page.locator('#newAreaBatchResults').innerText(),/배송 가능 \(O\)/);
    assert.doesNotMatch(await page.locator('#newAreaBatchResults').innerText(),/(?:30|40|50)km|참고 배차호차/);
    assert.equal(await page.locator('#newAreaBatchResults [data-area-bw]').first().count(),1);
    assert.equal(await page.getByRole('button',{name:'합성 배송처 지도에서 보기'}).count(),1);
    await page.getByText('조회 근거',{exact:true}).first().click();
    assert.equal(await page.locator('#newAreaBatchResults [data-area-nearest-weekdays]').first().innerText(),'월 수');
    assert.match(await page.locator('#newAreaBatchResults [data-area-nearest-vehicles]').first().innerText(),/101호.*122호/);
    assert.match(await page.locator('#newAreaBatchResults [data-area-fixed-weekdays]').first().innerText(),/월 수/);
    assert.equal(await page.locator('#newAreaBatchRadius').count(),0);
    assert.equal(await page.locator('#newAreaBatchResults [data-area-dispatch-reference]').first().innerText(),
      '배차표 기준일 2026-09-24 · 최신 배정 미확인');
    await page.locator('#newAreaApplyDate').fill('2026-11-02');await page.locator('#copyAreaDecision').click();
    assert.equal((await page.evaluate(()=>navigator.clipboard.readText())).split('\r\n').length,3);
    await page.locator('#copyAreaMatching').click();assert.match(await page.evaluate(()=>navigator.clipboard.readText()),/합성 배송처/);
    const csvPending=page.waitForEvent('download');await page.locator('#exportNewAreaCsv').click();const csv=await csvPending;await csv.saveAs(path.join(artifacts,'result-'+width+'.csv'));
    const csvText=fs.readFileSync(path.join(artifacts,'result-'+width+'.csv'),'utf8');assert.match(csvText,/"미확인","주소 확인"/);assert.doesNotMatch(csvText,/검토필요/);assert.match(csvText,/S990001/);assert.match(csvText,/합성 고객\n상세주소/);
    assert.match(csvText,/2026-09-24 · 최신 배정 미확인/);
    assert.doesNotMatch(csvText,/(?:30|40|50)km/);
    const excelPending=page.waitForEvent('download');await page.locator('#exportNewAreaExcel').click();const excel=await excelPending;await excel.saveAs(path.join(artifacts,'result-'+width+'.xlsx'));
    const book=XLSX.readFile(path.join(artifacts,'result-'+width+'.xlsx'));
    assert.deepEqual(book.SheetNames,['상세 근거']);
    const same=await page.locator('#newAreaBatchResults [data-area-day-comparison]').first().innerText();
    assert.equal(same,'배송요일 일치');
    const cells=XLSX.utils.sheet_to_json(book.Sheets['상세 근거'],{header:1,range:3});
    assert.equal(cells.length,4);assert.equal(cells[1][0],'S990001');assert.equal(cells[1][2],'O');
    assert.match(cells[1][cells[0].indexOf('판정 근거')],/500m 이내/);
    assert.equal(cells[1][cells[0].indexOf('배차표 기준일·확인 상태')],'배차표 기준일 2026-09-24 · 최신 배정 미확인\n최근접 호차별 101호 월 122호 수\n500m 내 이전 배차표\n500m 내 일부 자료 미확인');
    assert.deepEqual(cells[1].slice(11,15),['101호 · 122호','월 수','월 수','일치']);
    assert.equal(cells[2][14],'미확인');
    assert(cells[0].every(heading=>!/(?:30|40|50)km/.test(heading)));
    await page.locator('[data-judged="1"]').click();assert.equal(await page.locator('#manualLabel').inputValue(),'대구광역시 동구 합성로 2');assert.equal(await page.locator('#manualLat').inputValue(),'');
    await page.locator('#manualLat').fill('35.9');await page.locator('#manualLng').fill('128.65');await page.locator('#manualAdd').click();
    await page.evaluate(()=>{if(!document.querySelector('#mapBatchDialog').open)document.querySelector('#sourceBatch').click();});
    await page.locator('#judgeNewAreaBatch').click();await page.waitForFunction(()=>MapUiLocalBridge.state.newAreaResults[1]?.coordinateSource==='MANUAL_WAYPOINT');
    result.checks.push({width,passed:true,rows:3,copy:true,csv:true,xlsx:true,manualCoordinates:true});
    await page.screenshot({path:path.join(artifacts,'ui-'+width+'.png'),fullPage:true});
    await page.evaluate(()=>{document.querySelector('#manualClear').click();});
  }
  await page.evaluate(()=>{window.newAreaBrowser.setJudge(row=>new Promise(resolve=>window.finishBatch=()=>resolve({...row,decision:'검토',nearby:[]})));document.querySelector('#judgeNewAreaBatch').click();});
  await page.locator('#cancelNewAreaBatch').click();await page.evaluate(()=>window.finishBatch());assert.equal(await page.locator('#newAreaBatchInput').inputValue(),'S990001\t"합성 고객\n상세주소"\n대구광역시 동구 합성로 2\t합성 고객2\n입력\t오류\t추가열');
  assert.equal(await page.evaluate(()=>MapUiLocalBridge.state.newAreaResults.length),0);
  await page.evaluate(()=>{window.newAreaBrowser.setJudge(window.newAreaBrowser.realJudge);document.querySelector('#judgeNewAreaBatch').click();});await page.waitForFunction(()=>MapUiLocalBridge.state.newAreaResults.length===3);
  await page.locator('#newAreaBatchInput').fill('성공행\n실패행\n미완료행');
  await page.evaluate(()=>{
    window.firstPass=[];
    newAreaBrowser.setJudge(row=>{
      firstPass.push(row.address);
      if(row.address==='미완료행')return new Promise(resolve=>window.finishOldBatch=resolve);
      if(row.address==='실패행')throw Error('SYNTHETIC_RETRY');
      return {...row,decision:'O',lookupStatus:'SUCCESS',lat:37.2,lng:127};
    });
    document.querySelector('#judgeNewAreaBatch').click();
  });
  await page.waitForFunction(()=>window.finishOldBatch&&document.querySelector('#newAreaBatchProgress').value===2);
  await page.locator('#closeBatch').click();
  await page.waitForFunction(()=>!document.querySelector('#mapBatchDialog').open);
  await page.locator('#sourceBatch').click();
  assert.equal(await page.locator('#cancelNewAreaBatch').isEnabled(),true);
  await page.keyboard.press('Escape');
  await page.waitForFunction(()=>!document.querySelector('#mapBatchDialog').open);
  await page.locator('#sourceBatch').click();
  assert.equal(await page.locator('#cancelNewAreaBatch').isEnabled(),true);
  assert.equal(await page.locator('#newAreaBatchProgress').evaluate(progress=>progress.value),2);
  assert.equal(await page.locator('[data-judged]').count(),0);
  assert.equal(await page.evaluate(()=>MapUiLocalBridge.state.newAreaResults.length),0);
  assert.equal(await page.locator('#exportNewAreaExcel').isDisabled(),true);
  await page.locator('#cancelNewAreaBatch').click();
  assert.equal(await page.evaluate(()=>MapUiLocalBridge.state.newAreaResults.length),2);
  assert.equal(await page.locator('[data-judged]').count(),2);
  assert.equal(await page.locator('#exportNewAreaExcel').isDisabled(),true);
  assert.equal(await page.locator('#retryNewAreaBatch').isEnabled(),true);
  await page.evaluate(()=>{
    window.retryPass=[];
    newAreaBrowser.setJudge(row=>{
      retryPass.push(row.address);
      return {...row,decision:'O',lookupStatus:'SUCCESS',lat:37.2,lng:127};
    });
    finishOldBatch({address:'STALE_SYNTHETIC',decision:'검토'});
    window.retryAddedRows=[];
    const list=document.querySelector('#newAreaBatchResults');
    new MutationObserver(records=>{
      for(const mutation of records){
        const rows=[...mutation.addedNodes].filter(item=>item.nodeType===1&&item.hasAttribute('data-area-index'));
        if(rows.length)retryAddedRows.push(rows.map(row=>row.dataset.areaIndex));
      }
    }).observe(list,{childList:true});
  });
  await page.locator('#retryNewAreaBatch').click();
  await page.waitForFunction(()=>MapUiLocalBridge.state.newAreaResults.length===3);
  assert.deepEqual(await page.evaluate(()=>retryPass.sort()),['미완료행','실패행']);
  assert.deepEqual(await page.evaluate(()=>MapUiLocalBridge.state.newAreaResults.map(row=>row.address)),['성공행','실패행','미완료행']);
  assert.deepEqual(await page.evaluate(()=>retryAddedRows),[['0','1','2']]);
  await page.evaluate(()=>{
    newAreaBrowser.enableMapClick();
    window.manualLookups=[];
    newAreaBrowser.setJudge(row=>{
      manualLookups.push({address:row.address,customer:row.customer});
      const candidates=row.customer==='후보 확인'?[{address:'합성 후보 하나',lat:37.2,lng:127},{address:'합성 후보 둘',lat:37.3,lng:127.1}]:undefined;
      return {...row,decision:'검토',lookupStatus:'DEFERRED',candidates};
    });
  });
  for(const width of [1440,390]){
    await page.setViewportSize({width,height:900});
    const input='경기도 화성시 합성로 2\t지도 선택\n경기도 화성시 합성로 2\t후보 확인';
    await page.locator('#newAreaBatchInput').fill(input);
    await page.locator('#judgeNewAreaBatch').click();
    const first=page.locator('[data-judged="0"]'),second=page.locator('[data-judged="1"]');
    const control=page.locator('.newAreaPositionControl');
    await first.click();
    assert.equal(await control.isVisible(),true);
    const bounds=await control.boundingBox();
    assert.ok(bounds.x>=0&&bounds.x+bounds.width<=width);
    await control.getByRole('button',{name:'취소하고 목록으로'}).click();
    assert.equal(await page.locator('#newAreaBatchInput').inputValue(),input);
    assert.equal(await first.count(),1);
    await first.click();
    await page.locator('#map').click({position:{x:135,y:230}});
    await page.waitForFunction(()=>MapUiLocalBridge.state.newAreaResults[0]?.coordinateSource==='MAP_CLICK_TEMPORARY');
    assert.match(await page.locator('[data-area-index="0"]').innerText(),/사용자가 지정한 임시 위치.*미확인.*위치 확인/s);
    await second.click();
    await control.getByRole('button',{name:'합성 후보 둘'}).click();
    assert.equal(await page.evaluate(()=>MapUiLocalBridge.state.newAreaResults[1]?.resolvedAddress),'합성 후보 둘');
    await page.evaluate(()=>{manualLookups.length=0;});
    await page.locator('#judgeNewAreaBatch').click();
    await first.waitFor();
    assert.deepEqual(await page.evaluate(()=>manualLookups),[]);
    assert.deepEqual(await page.evaluate(()=>MapUiLocalBridge.state.newAreaResults.map(row=>row.customer)),['지도 선택','후보 확인']);
    const edit=page.locator('[data-area-index="1"] .areaRowEdit');
    await edit.locator('summary').click();
    await edit.getByRole('textbox',{name:'주소',exact:true}).fill('경기도 화성시 합성로 19');
    await edit.getByRole('textbox',{name:'고객정보',exact:true}).fill('수정한 고객');
    await edit.getByRole('button',{name:'이 행 재조회'}).click();
    await page.waitForFunction(()=>MapUiLocalBridge.state.newAreaResults[1]?.address==='경기도 화성시 합성로 19');
    assert.equal(await page.evaluate(()=>MapUiLocalBridge.state.newAreaResults[0]?.coordinateSource),'MAP_CLICK_TEMPORARY');
    assert.deepEqual(await page.evaluate(()=>manualLookups),[{address:'경기도 화성시 합성로 19',customer:'수정한 고객'}]);
    const editedCsvEvent=page.waitForEvent('download');await page.locator('#exportNewAreaCsv').click();
    const editedCsv=await editedCsvEvent;
    const editedText=fs.readFileSync(await editedCsv.path(),'utf8');
    assert.match(editedText,/경기도 화성시 합성로 2","지도 선택/);
    assert.match(editedText,/경기도 화성시 합성로 19","수정한 고객/);
    result.checks.push({width,manualMapClick:true,manualCandidate:true,cancelPreservesRows:true,rerunPreservesChoices:true,singleRowEdit:true,editedCsv:true});
    await page.screenshot({path:path.join(artifacts,'manual-results-'+width+'.png'),fullPage:true});
    await page.locator('#clearNewAreaBatch').click();
  }
  // Verify pending address choices in live, incrementally rendered table rows.
  await page.setViewportSize({width:1440,height:1000});
  await page.evaluate(()=>{window.__stageChoiceFixture=true;});
  await page.locator('#newAreaBatchInput').fill('경기도 화성시 합성로 2\n경기도 화성시 합성로 3');
  await page.locator('#judgeNewAreaBatch').click();
  const stageReview=page.locator('[data-area-index="0"][data-location-state="CANDIDATE_REVIEW"]');
  await stageReview.locator('[data-judged="0"]').click();
  await page.locator('.newAreaPositionControl').getByRole('button',{name:'합성 공식 후보 둘'}).click();
  const visibleChoice=page.locator('#newAreaBatchResults [data-area-index="0"][data-location-state="USER_SELECTED_LOCATION"]');
  await visibleChoice.waitFor();
  assert.match(await visibleChoice.innerText(),/사용자가 지정한 임시 위치.*미확인.*위치 확인/s);
  assert.equal(await page.locator('#newAreaBatchResults [data-area-index="1"][data-location-state="CANDIDATE_REVIEW"]').count(),1);
  await page.evaluate(()=>newAreaBrowser.changeFixedVersion());
  assert.equal(await page.locator('#newAreaRecheck').isVisible(),true);
  assert.equal(await page.locator('#exportNewAreaExcel').isDisabled(),true);
  assert.equal(await page.locator('#newAreaBatchResults tr').count(),2);
  result.stageChoiceVisible=true;
  result.cancelRerun=true;result.failedAndPendingOnly=true;assert.deepEqual(errors,[]);assert.deepEqual(blocked,[]);result.externalRequests=0;result.artifacts=artifacts;console.log(JSON.stringify(result));
}catch(error){await page?.screenshot({path:path.join(artifacts,'failure.png'),fullPage:true});console.error(JSON.stringify({artifacts,errors}));throw error;}finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
