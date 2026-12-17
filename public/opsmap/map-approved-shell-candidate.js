  // Approved Site design shell connected to preserved local controllers; no remote write.
(() => {
  const $=selector=>document.querySelector(selector),bridge=window.MapUiLocalBridge;
  const retainedStyles=['approved-site-source.css','map-approved-shell-candidate.css','map-staff.css','map-staff-entry.css','map-dot-ui.css','recent-searches.css','navigation-ui.css','manual-map-pins.css','map-performance.css'];
  for(const sheet of [...document.styleSheets])if(!retainedStyles.some(name=>sheet.href?.includes(name)))sheet.disabled=true;
  document.body.classList.add('approvedShellCandidate','layout-B');
  const header=document.createElement('header');header.id='approvedSiteHeader';
  const brand=document.createElement('div');brand.id='mapHeaderBrand';brand.className='brand';brand.innerHTML='<span>운영지도</span>';brand.prepend($('#officialBrand'));
  const tabs=document.createElement('nav');tabs.setAttribute('aria-label','지도 조회 모드');
  for(const id of ['modePeriod','modeDaily','modeFranchise']){const button=$('#'+id);if(button){button.classList.add('tab');tabs.append(button);}}
  const shortcuts=$('#approvedShortcuts');shortcuts.className='headerLinks';header.append(brand,tabs,shortcuts,$('#staffLogout'));
  document.body.prepend(header);
  const workspace=document.createElement('main');workspace.className='workspace';
  const sidebar=$('#leftPanel');sidebar.className='sidebar leftPanel';
  const oldHead=sidebar.querySelector('.head');oldHead.hidden=true;
  const sidehead=document.createElement('div');sidehead.className='sidehead';sidehead.innerHTML='<div><span class="eyebrow" id="modeEyebrow">매장 조회</span><h1 id="modeTitle">매장·권역 조회</h1></div><button class="count" id="totalBadge" aria-label="매장 목록">확인 중</button>';
  const scroll=document.createElement('div');scroll.className='scrollside';
  while(sidebar.firstChild)scroll.append(sidebar.firstChild);
  sidebar.append(sidehead,scroll);
  const dock=document.createElement('div');dock.id='layoutDock';
  const dailyQuery=document.createElement('div');dailyQuery.id='dailyQuerybar';dailyQuery.className='mapcontext';dailyQuery.innerHTML='<label for="selectedDate">운행일</label><button id="chooseRoutes">전체 호차 ▾</button>';
  dock.append(dailyQuery);scroll.prepend(dock);
  dailyQuery.insertBefore($('#selectedDate'),$('#chooseRoutes'));dailyQuery.insertBefore($('#todayBtn'),$('#chooseRoutes'));$('#todayBtn').textContent='최신일';
  const summary=document.createElement('div');summary.id='dailySummary';
  for(const [id,label] of [['opTotal','전체'],['opCompleted','완료'],['opRemaining','남은 방문'],['opEta','종료 예정']]){const cell=document.createElement('div');cell.innerHTML=`<span>${label}</span>`;const value=$('#'+id);if(id==='opCompleted')value.classList.add('green');cell.append(value);summary.append(cell);}
  const navigation=document.createElement('div');navigation.id='navigationPreview';
  const road=$('#roadRoutePanel');road.innerHTML='<div><span class="eyebrow">길찾기</span><h2>도로 경로 <span>자동차</span></h2><p id="navSelection"></p><p id="osanOrigin">출발지를 선택해 주세요.</p></div><div class="navMetrics"><span>주행거리 <b id="roadRouteDistance">— km</b></span><span>예상 소요 <b id="roadRouteDuration">— 분</b></span></div><p class="hint" id="roadRouteStatus">출발지와 목적지를 선택해 주세요.</p><p class="hint" id="roadRouteCoverage"></p>';
  const syncRow=document.createElement('div');syncRow.className='row';const syncButton=$('#syncOperation');syncRow.append(syncButton);syncButton.textContent='운행 새로고침';road.append(syncRow);navigation.append(road);
  dock.append(dailyQuery,summary,navigation);scroll.prepend(dock);
  const search=$('.customerBlock');search.className='customerBlock';search.querySelector('.label > span').textContent='매장·주소 검색';search.querySelector('.label').className='sourceSearchLabel';
  const searchLine=search.querySelector('.searchLine');searchLine.classList.add('row','unifiedSearchLine');
  const query=$('#query');query.placeholder='고객코드 · 매장명 · 도로명·지번 주소';query.setAttribute('aria-label','매장·주소 검색');query.setAttribute('aria-controls','results');$('#searchBtn').className='primary';
  const inputWrap=document.createElement('div');inputWrap.className='unifiedSearchInput';searchLine.insertBefore(inputWrap,query);inputWrap.append(query);
  const clearQuery=document.createElement('button');clearQuery.id='clearQuery';clearQuery.type='button';clearQuery.textContent='×';clearQuery.title='검색어 지우기';clearQuery.setAttribute('aria-label','검색어 지우기');inputWrap.append(clearQuery);
  const syncClearQuery=()=>{clearQuery.hidden=!query.value;};query.addEventListener('input',syncClearQuery);window.addEventListener('map-unified-search-clear',()=>queueMicrotask(syncClearQuery));clearQuery.onclick=()=>{window.dispatchEvent(new Event('map-unified-search-clear'));queueMicrotask(syncClearQuery);query.focus();};syncClearQuery();
  const searchField=document.createElement('div');searchField.className='unifiedSearchField';searchLine.before(searchField);searchField.append(searchLine,$('#results'));
  const searchState=$('#searchState');searchState.setAttribute('role','status');searchState.setAttribute('aria-live','polite');if(searchState.textContent==='검색 대기')searchState.textContent='';searchField.after(searchState);
  const actions=document.createElement('div');
  actions.id='autoClearCard';
  actions.setAttribute('role','group');actions.setAttribute('aria-label','검색어 자동삭제');
  actions.innerHTML='<button type="button" id="autoClearToggle" aria-pressed="true">자동삭제 ON</button><button type="button" id="autoClearUndo" disabled><span aria-hidden="true">↶</span> 되돌리기</button>';
  const hint=document.createElement('div');hint.id='autoClearHint';hint.hidden=true;
  hint.setAttribute('role','status');hint.setAttribute('aria-live','polite');
  searchState.before(hint);
  searchField.before(actions);
  bridge.bindCodeReentry(query,inputWrap,actions,hint);
  const fixedNotice=document.createElement('p');fixedNotice.id='fixedMasterNotice';fixedNotice.setAttribute('role','status');searchState.after(fixedNotice);
  const address=$('.addressBlock');address.classList.add('compatibilityHidden');address.hidden=true;address.inert=true;address.setAttribute('aria-hidden','true');
  for(const node of [$('#searchNotice'),$('#addressJudgeResults')]){node.hidden=true;node.inert=true;node.classList.add('compatibilityHidden');address.append(node);}
  const filters=$('#periodFilterPanel');filters.className='generalCenters';
  filters.querySelector('.label').remove();
  const centers=document.createElement('div');centers.className='centers';centers.id='centers';
  centers.setAttribute('role','group');centers.setAttribute('aria-label','담당 센터');
  centers.innerHTML=[['all','전체'],['osan','오산'],['yeongnam','영남'],['honam','호남']].map(([key,label])=>`<button type="button" data-source-center="${key}">${label}</button>`).join('');
  const centerButtons=centers.querySelectorAll('button');
  function syncCenterButtons(){
    if(document.body.classList.contains('adjacent-mode'))return;
    const center=$('#periodCenter').value||'all';
    const networkPlus=$('#networkPlusToggle').getAttribute('aria-pressed')==='true';
    for(const button of centerButtons){
      const active=!networkPlus&&button.dataset.sourceCenter===center;
      button.classList.toggle('active',active);button.setAttribute('aria-pressed',String(active));
    }
  }
  window.addEventListener('map-network-plus-changed',syncCenterButtons);
  const pickerShell=document.createElement('div');pickerShell.className='vehiclePickerShell';filters.append(pickerShell);
  const basePicker=document.createElement('details');basePicker.id='baseVehiclePicker';
  basePicker.innerHTML='<summary>호차 선택</summary><p id="baseVehicleCount" role="status">선택 없음 · 전체 지도</p>';
  const pickerActions=document.createElement('div');pickerActions.className='vehiclePickerActions';
  pickerShell.append(basePicker,pickerActions);
  const vehicleQuery=$('#vehicleQuery');vehicleQuery.type='search';vehicleQuery.placeholder='호차검색/권역검색';vehicleQuery.setAttribute('aria-label','호차검색/권역검색');
  function setCenter(key){if(bridge.chooseAdjacent(key))return;if(bridge.state.mode!=='BASE_60D')return;$('#periodCenter').value=key;$('#periodCenter').dispatchEvent(new Event('change'));syncCenterButtons();}
  centerButtons.forEach(button=>button.onclick=()=>setCenter(button.dataset.sourceCenter));
  const planner=document.createElement('details');planner.id='waypointPlanner';
  planner.innerHTML=`<summary class="sectiontitle"><h2>경로 설정</h2><span class="muted">자동차</span></summary>
    <div class="navEditorField" data-point-role="origin"><label for="plannerStart"><span class="pointRole origin">출발</span> 출발지</label><div class="pointInputRow"><input id="plannerStart" data-nav-role="origin" aria-label="출발지 검색" placeholder="고객코드·매장명·주소 검색" autocomplete="off"><button id="clearOrigin" type="button" class="pointClear" aria-label="출발지 지우기" title="출발지 지우기">×</button></div></div>
    <div id="plannerStops"></div><button id="addWaypoint" type="button" class="full addWaypoint">＋ 경유지 추가</button>
    <div class="navEditorField" data-point-role="destination"><label for="plannerEnd"><span class="pointRole destination">도착</span> 목적지</label><div class="pointInputRow"><input id="plannerEnd" data-nav-role="destination" aria-label="목적지 검색" placeholder="고객코드·매장명·주소 검색" autocomplete="off"><button id="clearDestination" type="button" class="pointClear" aria-label="목적지 지우기" title="목적지 지우기">×</button></div></div>
    <button id="reversePlanner" type="button" class="textbtn reversePlanner">⇅ 순서 뒤집기</button>
    <div class="row plannerActions"><button id="planRoute" type="button" class="primary">경로 조회</button><button id="clearPlanner" type="button">전체 지우기</button></div>
    <div id="plannerStatus" class="plannerStatus" role="status" aria-live="polite" hidden></div>`;
  filters.after(planner);
  // Navigation editor: these values retain their explicit roles, including empty fields.
  const waypoints=[];
  function draftChanged({clearDraft=false}={}){
    $('#plannerStatus').hidden=true;
    if(clearDraft&&bridge.clearManual)bridge.clearManual();
    else if(bridge.navigationChanged)bridge.navigationChanged();else bridge.cancelManualRoute?.();
    window.dispatchEvent(new CustomEvent('map-navigation-draft'));
  }
  function readEditorInput(input){return input.dataset.pointCode||input.value;}
  function writeEditorInput(input,code){
    delete input.dataset.pointCode;
    if(/^POINT_\d+$/.test(String(code))){const found=window.MapNavigation?.resolve(code)||[];if(found.length===1){input.dataset.pointCode=code;input.value=found[0].customerName||found[0].address||'선택한 주소';return;}}
    input.value=code;
  }
  $('#plannerStart').oninput=$('#plannerEnd').oninput=function(){delete this.dataset.pointCode;draftChanged();};
  function renderWaypoints(){
    const container=$('#plannerStops');container.replaceChildren();
    waypoints.forEach((text,index)=>{
      const row=document.createElement('div');row.className='waypointRow navEditorField';row.dataset.pointRole='waypoint';
      const label=document.createElement('label');label.htmlFor='plannerWaypoint'+index;
      const role=document.createElement('span');role.className='pointRole waypoint';role.textContent=String(index+1);label.append(role,' 경유지 '+(index+1));
      const controls=document.createElement('div');controls.className='waypointInput pointInputRow';
      const input=document.createElement('input');input.id='plannerWaypoint'+index;writeEditorInput(input,text);input.autocomplete='off';input.placeholder='고객코드·매장명·주소 검색';input.dataset.navRole='waypoint';input.dataset.navIndex=String(index);input.setAttribute('aria-label','경유지 '+(index+1)+' 검색');
      input.oninput=()=>{delete input.dataset.pointCode;waypoints[index]=input.value;draftChanged();};controls.append(input);
      for(const [name,title,disabled,action] of [['↑','경유지 '+(index+1)+' 위로',index===0,()=>{[waypoints[index-1],waypoints[index]]=[waypoints[index],waypoints[index-1]];}],['↓','경유지 '+(index+1)+' 아래로',index===waypoints.length-1,()=>{[waypoints[index+1],waypoints[index]]=[waypoints[index],waypoints[index+1]];}],['×','경유지 '+(index+1)+' 삭제',false,()=>waypoints.splice(index,1)]]){
        const button=document.createElement('button');button.type='button';button.textContent=name;button.title=title;button.setAttribute('aria-label',title);button.disabled=disabled;button.onclick=()=>{action();renderWaypoints();draftChanged();};controls.append(button);
      }
      row.append(label,controls);container.append(row);
    });
  }
  function editorValues(){return [readEditorInput($('#plannerStart')),...waypoints,readEditorInput($('#plannerEnd'))];}
  function pointIdentity(value){const text=String(value||'').trim();const found=window.MapNavigation?.resolve(text)||bridge.lookupStore(text);return found?.length===1?String(found[0].customerCode||text):text;}
  function setEditorPoint(role,value,index){
    if(!['origin','destination','waypoint'].includes(role))throw Error('출발지, 경유지, 목적지 중에서 선택해 주세요.');
    const code=String(value||'').trim();if(!code)throw Error('지점을 선택해 주세요.');
    let target=index;
    if(role==='waypoint'){
      if(index!==undefined&&(!Number.isInteger(index)||index<0||index>=waypoints.length))throw Error('변경할 경유지를 다시 선택해 주세요.');
      if(index===undefined){target=waypoints.findIndex(v=>!String(v).trim());if(target<0)target=waypoints.length;}
      if(target>=30)throw Error('경유지는 최대 30개입니다.');
    }
    const current=role==='origin'?readEditorInput($('#plannerStart')):role==='destination'?readEditorInput($('#plannerEnd')):waypoints[target];
    const id=pointIdentity(code);if(current&&pointIdentity(current)===id)return false;
    const repeated=waypoints.some((v,i)=>String(v).trim()&&i!==(role==='waypoint'?target:-1)&&pointIdentity(v)===id);
    const endpointDuplicate=role==='waypoint'&&[readEditorInput($('#plannerStart')),readEditorInput($('#plannerEnd'))].some(v=>String(v).trim()&&pointIdentity(v)===id);
    if(repeated||endpointDuplicate)throw Error('이미 경로에 지정된 매장입니다. 기존 지점을 지우거나 다른 매장을 선택해 주세요.');
    if(role==='origin')writeEditorInput($('#plannerStart'),code);
    else if(role==='destination')writeEditorInput($('#plannerEnd'),code);
    else{waypoints[target]=code;renderWaypoints();}
    draftChanged();return true;
  }
  function removeEditorPoint(role,index){
    if(role==='origin')writeEditorInput($('#plannerStart'),'');
    else if(role==='destination')writeEditorInput($('#plannerEnd'),'');
    else if(role==='waypoint'&&Number.isInteger(index)&&index>=0&&index<waypoints.length){waypoints.splice(index,1);renderWaypoints();}
    else throw Error('지울 지점을 다시 선택해 주세요.');
    draftChanged();
  }
  function replaceEditorPoints(codes){
    if(!Array.isArray(codes)||codes.length<2||codes.length>32)throw Error('출발지와 목적지를 포함해 2~32개 지점을 선택해 주세요.');
    const next=codes.map((value,index)=>{
      const code=String(value||'').trim();if(!code)throw Error((index+1)+'번째 지점을 선택해 주세요.');
      const found=window.MapNavigation?.resolve(code)||bridge.lookupStore(code);
      if(found.length!==1||found[0].coordinateStatus==='CONFLICT'||!Number.isFinite(found[0].lat)||!Number.isFinite(found[0].lng)||found[0].lat<33||found[0].lat>39.5||found[0].lng<124||found[0].lng>132)throw Error((index+1)+'번째 매장의 위치를 확인할 수 없습니다.');
      return String(found[0].customerCode||code);
    });
    const seen=new Set();
    for(let index=0;index<next.length;index++){const code=next[index];if(seen.has(code)&&!(index===next.length-1&&code===next[0]))throw Error('목록에 같은 매장이 반복되어 있습니다. 중복 방문을 확인해 주세요.');seen.add(code);}
    // Validate the complete list before mutating any role; never truncate visits.
    writeEditorInput($('#plannerStart'),next[0]);writeEditorInput($('#plannerEnd'),next[next.length-1]);waypoints.splice(0,waypoints.length,...next.slice(1,-1));renderWaypoints();draftChanged();
  }
  function reverseEditor(){const start=readEditorInput($('#plannerStart')),end=readEditorInput($('#plannerEnd'));writeEditorInput($('#plannerStart'),end);writeEditorInput($('#plannerEnd'),start);waypoints.reverse();renderWaypoints();draftChanged();}
  $('#addWaypoint').onclick=()=>{if(waypoints.length>=30){$('#plannerStatus').hidden=false;$('#plannerStatus').textContent='경유지는 최대 30개입니다.';return;}waypoints.push('');renderWaypoints();draftChanged();$('#plannerWaypoint'+(waypoints.length-1)).focus();};
  $('#clearOrigin').onclick=()=>removeEditorPoint('origin');$('#clearDestination').onclick=()=>removeEditorPoint('destination');$('#reversePlanner').onclick=reverseEditor;
  $('#clearPlanner').onclick=()=>{waypoints.length=0;writeEditorInput($('#plannerStart'),'');writeEditorInput($('#plannerEnd'),'');renderWaypoints();draftChanged({clearDraft:true});};
  $('#planRoute').onclick=async event=>{
    if($('#planRoute').disabled)return;const status=$('#plannerStatus');
    try{
      const values=editorValues();
      const points=values.map((value,index)=>{
        const role=index===0?'출발지':index===values.length-1?'목적지':'경유지 '+index;
        if(!String(value).trim())throw Error(role+'를 선택해 주세요.');
        const found=window.MapNavigation?.resolve(value)||bridge.lookupStore(value);
        if(found.length!==1)throw Error(role+' 검색 결과에서 매장이나 주소를 선택해 주세요.');
        if(found[0].coordinateStatus==='CONFLICT'||!Number.isFinite(found[0].lat)||!Number.isFinite(found[0].lng))throw Error(role+'의 위치를 확인할 수 없습니다. 다른 지점을 선택해 주세요.');
        return {...found[0],label:found[0].customerName||value};
      });
      status.hidden=false;status.textContent='도로 경로를 조회하고 있습니다.';
      bridge.replaceManualStops(points);await bridge.queryManualRoute(event?.isTrusted===true);
    }catch(error){status.hidden=false;status.textContent=error.message;}
  };
  window.MapNavigationEditor=Object.freeze({values:editorValues,setPoint:setEditorPoint,removePoint:removeEditorPoint,replacePoints:replaceEditorPoints,reverse:reverseEditor,clear:()=>$('#clearPlanner').click()});
  const stores=$('#periodStoreListSection');stores.className='storeSection';stores.querySelector('.label').className='sectiontitle';const title=document.createElement('h2');title.append('매장 목록 ',$('#periodStoreListCount'));stores.querySelector('.sectiontitle').prepend(title);$('#togglePeriodList').className='textbtn';
  const registrationScope=document.createElement('p');registrationScope.id='staffRegistrationScope';registrationScope.className='hint';registrationScope.hidden=true;
  stores.querySelector('.sectiontitle').after(registrationScope);
  const loadMore=document.createElement('button');loadMore.id='loadMore';loadMore.className='full';loadMore.textContent='매장 더 보기';loadMore.onclick=()=>stores.classList.add('showMoreStores');stores.append(loadMore);$('#periodStoreList').className='sourceStoreList';
  const route=$('#runListTool');route.className='sourceItinerary';route.open=false;
  const foot=document.createElement('footer');foot.className='sidefoot';foot.innerHTML='<button id="sourceBatch" class="full">＋ 신규권역 일괄조회</button><div class="row" id="sourceFooterLinks"></div>';
  sidebar.append(foot);const data=$('.dataHelp');data.remove();
  const locationGuide=document.createElement('p');
  locationGuide.hidden=true;data.querySelector('summary').after(locationGuide);
  const advanced=document.createElement('details');advanced.innerHTML='<summary>추가 조회 조건</summary>';data.append(advanced);for(const node of [$('.periodBasis'),$('#allStoresControl'),$('#legacyVehicleState'),$('#periodDriver'),$('#periodCenter'),$('#manualRouteTool')])advanced.append(node);
  const picker=document.createElement('details');picker.id='sourceRoutePicker';picker.hidden=true;picker.innerHTML='<summary>호차 다중 선택</summary>';picker.append($('#operationVehicle'));dock.append(picker);$('#chooseRoutes').onclick=()=>{picker.hidden=!picker.hidden;picker.open=!picker.hidden;picker.append($('#legacyVehicleState'));};
  $('#sourceFooterLinks').append(data,$('#openOperations'));sidebar.append(foot);$('#sourceBatch').onclick=()=>{$('#newAreaBatchTool').hidden=false;$('#newAreaBatchTool').open=!$('#newAreaBatchTool').open;};$('#newAreaBatchTool').hidden=true;
  const maparea=document.createElement('div');maparea.className='maparea';maparea.append($('#map'));
  const franchiseLoadStatus=$('#franchiseLoadStatus');if(franchiseLoadStatus)maparea.append(franchiseLoadStatus);
  const mapTop=document.createElement('div');mapTop.className='maptop';const context=document.createElement('div');context.className='mapcontext';context.id='generalMapContext';context.innerHTML='';
  const readout=document.createElement('div');readout.id='mapTopReadout';readout.append(context);
  const controls=document.createElement('div');controls.id='mapTopControls';controls.className='row';
  const mapReset=$('#mapReset');mapReset.addEventListener('click',()=>queueMicrotask(syncCenterButtons));
  mapReset.setAttribute('aria-label','지도 초기화');mapReset.title='지도 전체 범위로 복귀 · 필터 초기화';
  mapReset.innerHTML='<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M3 11 12 3l9 8v10h-6v-7H9v7H3z"/></svg>';
  maparea.append(mapReset);
  controls.append(centers,$('#networkPlusToggle'));
  const adjacent=document.createElement('button');
  adjacent.id='adjacentToggle';adjacent.type='button';adjacent.className='mapControl';
  adjacent.setAttribute('aria-pressed','false');adjacent.textContent='인접호차';
  adjacent.onclick=bridge.toggleAdjacent;
  const options=document.createElement('div');
  options.id='adjacentOptions';options.hidden=true;
  for(const radius of [100,300,500,1000]){
    const button=document.createElement('button');
    button.type='button';button.dataset.radius=radius;
    button.textContent=radius===1000?'1km':radius+'m';
    button.onclick=()=>bridge.chooseAdjacent(null,radius);
    options.append(button);
  }
  const adjacentResult=document.createElement('output');adjacentResult.id='adjacentResult';
  const adjacentCenter=document.createElement('span');
  adjacentCenter.id='adjacentCenter';adjacentCenter.textContent='오산센터';
  options.append(adjacentResult);controls.append(adjacentCenter,adjacent,options);
  tabs.addEventListener('click',()=>bridge.leaveAdjacent(),true);
  mapTop.append(readout,controls);maparea.append(mapTop);
  const boundaryToggle=$('#legalBoundaryToggle'),boundaryStatus=$('#legalBoundaryStatus');
  if(boundaryToggle&&boundaryStatus){
    const boundaryTools=document.createElement('div');
    boundaryTools.className='legal-boundary-tools';
    boundaryTools.append(boundaryToggle,boundaryStatus);
    readout.append(boundaryTools);
  }
  const toolbarSize=new ResizeObserver(([entry])=>maparea.style.setProperty('--map-toolbar-height',`${entry.contentRect.height}px`));
  toolbarSize.observe(mapTop);
  window.addEventListener('pagehide',event=>{if(!event.persisted)toolbarSize.disconnect();},{once:true});
  const quickVehicles=document.createElement('div');quickVehicles.id='vehicleQuickFilter';quickVehicles.hidden=true;quickVehicles.setAttribute('role','group');quickVehicles.setAttribute('aria-label','선택 호차');
  quickVehicles.innerHTML='<div id="vehicleQuickChips"></div>';
  readout.append(quickVehicles);
  const mapBottom=document.createElement('div');mapBottom.className='mapbottom';const legend=$('.legend');legend.classList.add('vehicleLegend');legend.replaceChildren();mapBottom.append(legend);maparea.append(mapBottom);
  bridge.setGeneralLegend(legend.innerHTML);
  workspace.append(sidebar,maparea);document.body.insertBefore(workspace,header.nextSibling);
  for(const selector of ['#mapModeBar','#operationBar','.mapStatus','.mobileMapControls','#mobileBack','#mobileRouteSheet','#mobileWorkspace']){const node=$(selector);if(node)node.classList.add('compatibilityHidden');}
  function sync(){const daily=$('#modeDaily').getAttribute('aria-pressed')==='true';document.body.classList.toggle('daily-mode',daily);
    for(const button of tabs.querySelectorAll('.tab'))button.classList.toggle('active',button.getAttribute('aria-pressed')==='true');
    dock.hidden=!daily;address.hidden=true;filters.hidden=daily;context.hidden=true;route.hidden=!daily;syncModeControls(daily);if(!daily){picker.hidden=true;}$('#modeEyebrow').textContent=daily?'운행 조회':'매장 조회';$('#modeTitle').textContent=daily?'일자별 운행 조회':'매장·권역 조회';const vehicles=bridge.state.selectedVehicles;$('#chooseRoutes').textContent=vehicles.length===1?`${vehicles[0]}호차 ▾`:vehicles.length?`${vehicles.length}개 호차 ▾`:'전체 호차 ▾';$('#navSelection').textContent=$('#chooseRoutes').textContent.replace(' ▾','');for(const card of $('#periodStoreList').querySelectorAll('button')){card.classList.add('storeitem');card.style.overflowWrap='anywhere';} }
  $('#totalBadge').onclick=()=>{$('#togglePeriodList').click();};
  // Match the source element roles; IDs and existing controller handlers stay intact.
  for(const id of ['opTotal','opCompleted','opRemaining','opEta']){const old=$('#'+id),strong=document.createElement('strong');strong.id=id;strong.className=old.className;strong.textContent=old.textContent;old.replaceWith(strong);}
  $('#totalBadge').classList.add('sourceCount');
  $('#openOperations').textContent='조회 옵션';
  const runHead=route.querySelector('summary');runHead.className='sectiontitle';
  const runHeading=document.createElement('h2');$('#runListTitle').replaceWith(runHeading);runHeading.id='runListTitle';runHeading.textContent='방문 순서';
  const runListPanel=$('#runListPanel'),runFilters=runListPanel.querySelector('.runFilters');
  $('#runListCount').className='muted';runFilters.className='segment';
  $('#syncOperation').className='';
  $('#roadRoutePanel').style.display='contents';
  const manualShortcut=document.createElement('button');manualShortcut.id='sourceManualShortcut';manualShortcut.textContent='경유 내비';manualShortcut.onclick=()=>{planner.hidden=false;planner.scrollIntoView({block:'start'});};data.append(manualShortcut);
  const areaShortcut=document.createElement('button');areaShortcut.id='sourceAreaShortcut';areaShortcut.textContent='신규권역 일괄조회';areaShortcut.onclick=()=>$('#sourceBatch').click();data.append(areaShortcut);
  const traffic=document.createElement('details'), trafficToggle=document.createElement('summary');
  const trafficStatus=document.createElement('p'), trafficGrid=document.createElement('table');
  trafficToggle.textContent='서버 응답 전송량';
  trafficStatus.setAttribute('role','status');
  traffic.append(trafficToggle,trafficStatus,trafficGrid);
  advanced.append(traffic);
  let trafficRequest;
  const numberFormat = new Intl.NumberFormat('ko-KR',{maximumFractionDigits:2});
  const formatTraffic = bytes => bytes < 1024 ? numberFormat.format(bytes)+' B' :
    bytes < 1048576 ? numberFormat.format(bytes/1024)+' KiB' : numberFormat.format(bytes/1048576)+' MiB';
  traffic.addEventListener('toggle',async()=>{
    trafficRequest?.abort();
    if(!traffic.open)return;
    const controller=new AbortController();
    trafficRequest=controller;
    trafficGrid.replaceChildren();
    trafficStatus.textContent='전송량 확인 중';
    try{
      const url=new URL('api/map-phase2b/private/transfer-usage',new URL('/opsmap/',location.href));
      const response=await fetch(url,{credentials:'same-origin',cache:'no-store',signal:controller.signal});
      if(!response.ok)throw Error('TRANSFER_USAGE_UNAVAILABLE');
      const {since,day,month,categories,byDay,byMonth}=await response.json();
      if(controller.signal.aborted)return;
      const heading=trafficGrid.createTHead().insertRow();
      for(const title of ['본서버 기능',day,month]){
        const cell=document.createElement('th');cell.scope='col';cell.textContent=title;heading.append(cell);
      }
      const body=trafficGrid.createTBody();
      for(const [category,label] of Object.entries(categories)){
        const row=body.insertRow();
        for(const value of [label,formatTraffic(byDay[day]?.[category]?.bytes||0),formatTraffic(byMonth[month]?.[category]?.bytes||0)])
          row.insertCell().textContent=value;
      }
      const sinceKst=new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',dateStyle:'short',timeStyle:'short'}).format(new Date(since));
      trafficStatus.textContent='내부 집계 · '+sinceKst+' 본서버 프로세스 기동 이후의 HTTP 응답 본문(KST, 압축 적용 후 크기). Render Billing에는 워크스페이스 전체의 월간 송신량이 표시됩니다. 수집 서버의 내부 집계는 해당 서버의 Render 로그에서 확인할 수 있습니다.';
    }catch{
      if(!controller.signal.aborted)trafficStatus.textContent='현재 전송량을 확인할 수 없습니다.';
    }
  });
  window.addEventListener('map-staff-signed-out',()=>{
    trafficRequest?.abort();traffic.open=false;trafficGrid.replaceChildren();trafficStatus.textContent='';
  });
  advanced.append($('#periodControls'),$('#operationsPanel'));$('#mapDateBar').classList.add('compatibilityHidden');
  const controllerCount=$('#periodStoreListCount'),displayCount=document.createElement('span');displayCount.id='sourceListCount';controllerCount.replaceWith(displayCount);advanced.append(controllerCount);
  const result=$('#results');result.className='results unifiedSearchResults';result.hidden=true;result.setAttribute('aria-label','매장 검색 후보');
  maparea.append($('#detailSection'));$('#legacyVehicleState').hidden=false;
  for(const section of scroll.querySelectorAll(':scope>section'))if(!section.children.length)section.remove();
  const routeDialog=document.createElement('dialog');routeDialog.id='routeDialog';routeDialog.innerHTML='<div class="modalhead"><div><span class="eyebrow">운행 조회</span><h2>운행 조회 조건</h2></div><button id="closeRoutes" aria-label="운행 조건 닫기">✕</button></div>';
  document.body.append(routeDialog);const dailyForm=$('#dailyControls');dailyForm.replaceChildren();dailyForm.hidden=false;routeDialog.append(dailyForm);
  const mobileRouteControls=window.matchMedia('(max-width:760px)');
  function syncRouteDialogFilters(){
    const inDialog=routeDialog.open&&bridge.state.mode==='DATE_ROUTE'&&mobileRouteControls.matches;
    if(inDialog&&runFilters.parentElement!==routeDialog)dailyForm.before(runFilters);
    if(!inDialog&&runFilters.parentElement!==runListPanel)runListPanel.prepend(runFilters);
  }
  routeDialog.addEventListener('close',syncRouteDialogFilters);
  mobileRouteControls.addEventListener('change',syncRouteDialogFilters);
  function formRow(...nodes){const row=document.createElement('div');row.className='row';row.append(...nodes);return row;}
  function formLabel(text){const label=document.createElement('label');label.textContent=text;return label;}
  const periodActions=['applyPeriod','recent60','recent90'].map(id=>$('#'+id)).filter(Boolean);
  dailyForm.append(formLabel('조회 기간'),formRow($('#rangeStart'),$('#rangeEnd')),formRow(...periodActions),formLabel('호차 · 기사 조회'));
  const basis=$('.periodBasis');basis.className='periodBasis row basis';dailyForm.append(basis,$('#periodDriver'));
  const dailyCenter=document.createElement('select');dailyCenter.id='dailyCenter';dailyCenter.setAttribute('aria-label','운행 센터');
  for(const [value,label] of [['all','전체 센터'],['osan','오산센터'],['yeongnam','영남센터'],['honam','호남센터']])dailyCenter.add(new Option(label,value));
  dailyCenter.onchange=()=>bridge.selectDailyCenter(dailyCenter.value);
  dailyForm.insertBefore(dailyCenter,basis);
  const routeChecks=$('#vehicleList');routeChecks.className='routechecks';
  const dailyVehicleActions=formRow($('#selectAllVehicles'),$('#clearVehicles'));dailyForm.append(routeChecks,dailyVehicleActions);
  const queryRoutes=document.createElement('button');queryRoutes.id='queryRoutes';queryRoutes.className='primary full';queryRoutes.textContent='운행 조회';dailyForm.append(queryRoutes);
  const queryStatus=document.createElement('p');queryStatus.id='querySubmitStatus';queryStatus.className='hint';queryStatus.setAttribute('role','status');dailyForm.append(queryStatus);
  queryRoutes.onclick=async()=>{if(queryRoutes.disabled||bridge.state.mode!=='DATE_ROUTE')return;queryRoutes.disabled=true;queryStatus.textContent='운행 내역을 불러오고 있습니다.';try{const result=await bridge.submitDailyQuery($('#selectedDate').value,$('#selectedDate').value);if(result.ok){queryStatus.textContent='';routeDialog.close();}else queryStatus.textContent=result.message;}catch(error){queryStatus.textContent='조회 실패 · '+error.message;}finally{queryRoutes.disabled=false;}};
  const routeHelp=document.createElement('p');routeHelp.className='hint';routeHelp.textContent='선택 배송일의 확인된 배차를 표시합니다.';dailyForm.append(routeHelp);
  const advancedRoutes=document.createElement('details');advancedRoutes.className='sourceAdvancedRoutes';advancedRoutes.innerHTML='<summary>호차 단일 선택</summary>';advancedRoutes.append($('#operationVehicle'),$('#vehicleTrigger'));dailyForm.append(advancedRoutes);
  $('#sourceRoutePicker').hidden=true;document.body.append(routeDialog);$('#closeRoutes').onclick=()=>routeDialog.close();
  $('#chooseRoutes').onclick=()=>{if(bridge.state.mode!=='DATE_ROUTE')return;syncModeControls(true);routeDialog.showModal();syncRouteDialogFilters();};
  const periodButton=document.createElement('button');periodButton.id='openPeriodQuery';periodButton.textContent='기간별 조회';context.append(periodButton);
  periodButton.onclick=()=>{if(bridge.fixedNightDispatchScope||bridge.state.mode!=='BASE_60D')return;dataDialog.close();dailyForm.hidden=false;syncModeControls(false,true);routeDialog.showModal();};
  for(const button of periodActions){const run=button.onclick;button.onclick=event=>{routeDialog.close();return run?.(event);};}
  // Keep the existing controller's deferred-page action reachable after closing
  // the query dialog. The page itself remains bounded to seven complete dates.
  const placeNext=()=>{const button=$('#nextPeriodPage');if(button&&button.parentNode!==context)context.append(button);};
  new MutationObserver(placeNext).observe(dailyForm,{childList:true,subtree:true});
  const batchDialog=document.createElement('dialog');batchDialog.id='mapBatchDialog';batchDialog.setAttribute('aria-labelledby','mapBatchHeading');batchDialog.innerHTML='<div class="modalhead"><h2 id="mapBatchHeading">주소 일괄조회</h2><button id="closeBatch" aria-label="주소 일괄조회 닫기">✕</button></div>';document.body.append(batchDialog);batchDialog.append($('#newAreaBatchTool'));
  $('#sourceBatch').onclick=()=>{if(bridge.state.mode!=='BASE_60D')return;$('#newAreaBatchTool').hidden=false;$('#newAreaBatchTool').open=true;if(!batchDialog.open)batchDialog.showModal();window.dispatchEvent(new Event('map-area-batch-open'));};$('#closeBatch').onclick=()=>batchDialog.close();
  batchDialog.addEventListener('close',()=>{$('#newAreaBatchTool').open=false;});
  const dataDialog=document.createElement('dialog');dataDialog.id='mapDataInfoDialog';dataDialog.innerHTML='<div class="modalhead"><h2>조회 옵션</h2><button id="closeDataInfo" aria-label="조회 옵션 닫기">✕</button></div>';document.body.append(dataDialog);
  const dataContent=document.createElement('div');dataContent.className='sourceDataContent dataHelp';for(const child of [...data.children])if(child.tagName!=='SUMMARY')dataContent.append(child);dataDialog.append(dataContent);dataContent.append(periodButton);
  function modeVisible(node,visible){if(!node)return;node.hidden=!visible;node.inert=!visible;node.dataset.modeHidden=String(!visible);}
  let controlsMode=null;
  function syncModeControls(daily,historyDialog=false){
    for(const node of [search,address,filters,stores,$('#sourceBatch'),$('#sourceAreaShortcut'),$('#sourceManualShortcut')])modeVisible(node,!daily&&node!==address&&node.id!=='sourceManualShortcut');
    modeVisible(planner,true);modeVisible(periodButton,!daily&&!bridge.fixedNightDispatchScope);modeVisible(context,false);modeVisible(centers,!daily);
    const host=daily?dailyForm:basePicker,actions=daily?dailyVehicleActions:pickerActions;
    const before=daily?dailyVehicleActions:$('#baseVehicleCount');
    if(routeChecks.parentNode!==host)host.insertBefore(routeChecks,before);
    if(vehicleQuery.parentNode!==host||vehicleQuery.nextSibling!==routeChecks)host.insertBefore(vehicleQuery,routeChecks);
    for(const node of [$('#selectAllVehicles'),$('#clearVehicles')])if(node.parentNode!==actions)actions.append(node);
    modeVisible($('#legacyVehicleState'),false);
    const byDriver=daily&&bridge.isDailyDriverQuery();
    dailyCenter.value=bridge.state.centerFilter||'all';modeVisible(dailyCenter,daily);
    const rangeRow=$('#rangeStart').parentNode,applyRow=$('#applyPeriod').parentNode;modeVisible(rangeRow,!daily);modeVisible(applyRow,!daily);
    modeVisible(basis,daily);modeVisible($('#periodDriver'),byDriver);
    modeVisible(routeChecks,!byDriver);modeVisible(vehicleQuery,!byDriver);modeVisible(dailyVehicleActions,!byDriver);
    modeVisible(queryRoutes,daily);modeVisible(routeHelp,daily);modeVisible(advancedRoutes,daily&&!byDriver);
    for(const label of dailyForm.querySelectorAll(':scope>label'))modeVisible(label,!daily);
    if(controlsMode!==daily&&routeDialog.open)routeDialog.close();if(daily&&batchDialog.open)batchDialog.close();controlsMode=daily;modeVisible($('#allStoresControl'),!daily&&!bridge.fixedNightDispatchScope);modeVisible($('#manualRouteTool'),false);
  }
  $('#openOperations').onclick=()=>{advanced.open=true;if(!dataDialog.open)dataDialog.showModal();};
  const visibleStatus=document.createElement('div');visibleStatus.id='mapSourceStatus';visibleStatus.className='mapSourceStatus';visibleStatus.setAttribute('aria-label','지도 조회 상태');visibleStatus.append($('#packageReadState'),$('#freshnessState'));maparea.append(visibleStatus);
  data.querySelector('summary').onclick=event=>{event.preventDefault();dataDialog.showModal();};$('#closeDataInfo').onclick=()=>dataDialog.close();
  manualShortcut.onclick=()=>{if(bridge.state.mode!=='DATE_ROUTE')return;dataDialog.close();planner.hidden=false;planner.scrollIntoView({block:'start'});};
  function sourceCenterLabel(row){
    const names={osan:'오산',yeongnam:'영남',honam:'호남','011':'오산','012':'영남','013':'호남','오산':'오산','영남':'영남','호남':'호남','오산센터':'오산','영남센터':'영남','호남센터':'호남'};
    const verified=['VERIFIED_MASTER','UNASSIGNED'].includes(row.baseVehicleState)&&row.baseVehicleSource==='FIXED_DISPATCH_PRIMARY'&&/^[a-f0-9]{64}$/.test(row.baseVehicleVersion||'');
    if(verified&&names[row.baseVehicleGroup])return names[row.baseVehicleGroup];
    // Only explicit dispatch-center fields may supply a center. The address is never a center source.
    for(const raw of [row.dispatchCenterCode,row.centerId,row.centerCode,row.centerName,typeof row.center==='string'?row.center:row.center?.id,typeof row.center==='object'?row.center?.name:null,row.raw?.centerGroup]){const name=names[String(raw||'').trim()];if(name)return name;}
    return '';
  }
  const sourceRouteLabel=vehicle=>/\d$/.test(vehicle)?`${vehicle}호차`:vehicle==='보류'?'오산보류':vehicle;
  function sourceVehicleLabel(row,daily,vehicle){
    if(vehicle)return sourceRouteLabel(vehicle);
    if(!daily&&row.baseVehicleState==='UNASSIGNED'&&row.baseVehicleEmptyVerified===true)return '호차 미지정';
    return !daily&&({NOT_IN_MASTER:'기준표 미등록',CONFLICT:'기준호차 충돌'}[row.baseVehicleState])||'호차 확인 필요';
  }
  function sourceCard(button,row,daily){
    if(!row)return;const vehicle=String((daily?row.vehicle:Object.hasOwn(row,'baseVehicle')?row.baseVehicle:row.vehicle)||'').trim();const key=JSON.stringify([row.customerName,row.customerCode,vehicle,row.status,daily,row.address,row.customerAddress,row.baseVehicleState,row.baseVehicleEmptyVerified,row.baseVehicleSource,row.baseVehicleVersion,row.baseVehicleStale,row.baseVehicleGroup,row.baseVehicleCheckedAt,row.dispatchCenterCode,row.centerCode,row.centerId,row.center,row.centerName,row.raw?.centerGroup,row.order,row.actualCompletedAt]);if(button.dataset.sourceCard===key)return;
    button.dataset.sourceCard=key;button.classList.add('storeitem');
    button.title=[row.customerCode,row.customerName,row.address||row.customerAddress].filter(Boolean).join(' · ');button.replaceChildren();
    const icon=document.createElement('span');icon.className='icon';icon.textContent=daily?'—':'•';icon.setAttribute('aria-hidden','true');
    const text=document.createElement('span');text.className='itemtxt';const code=document.createElement('small');code.className='storeCode';code.textContent=row.customerCode||'고객코드 확인 필요';const name=document.createElement('b');name.textContent=row.customerName||row.customerCode||'이름 없는 매장';const meta=document.createElement('small');
    const center=sourceCenterLabel(row);
    meta.textContent=center;const badge=document.createElement('span');badge.className='vehicleColorBadge';badge.dataset.vehicle=vehicle;badge.style.setProperty('--vehicle-color',daily?Phase2bUi.vehicleColor(vehicle):Phase2bUi.operatingVehicleColor(vehicle));badge.textContent=sourceVehicleLabel(row,daily,vehicle);if(meta.textContent)meta.append(' · ');meta.append(badge);text.append(code,name,meta);
    const addressText=row.address||row.customerAddress;if(addressText){const address=document.createElement('small');address.className='storeAddress';address.textContent=addressText;text.append(address);}
    if(daily){
      const facts=[];
      if(Number.isSafeInteger(row.order)&&row.order>0)facts.push(`저장 순서 ${row.order}`);
      const time=Date.parse(row.actualCompletedAt);
      if(row.status==='COMPLETED'&&Number.isFinite(time))facts.push(`완료 ${completionTime.format(time)}`);
      if(facts.length){const line=document.createElement('small');line.className='dailyStopEvidence';line.textContent=facts.join(' · ');text.append(line);}
    }
    const status=document.createElement('span');status.className='status'+(row.status==='COMPLETED'?' done':'');status.textContent=daily?(row.status==='COMPLETED'?'완료':row.status==='PENDING'?'미완료':'—'):'›';button.append(icon,text,status);
  }
  const completionTime=new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',hour:'2-digit',minute:'2-digit',hour12:false});
  let visibleStoreLimit=5;
  let vehicleLegendKey='';
  function syncVehicleLegend(){
    const keys=[...new Set(bridge.state.currentRows.map(row=>Phase2bUi.vehicleColorKey(row.vehicle)))].sort((a,b)=>a.localeCompare(b,'ko',{numeric:true}));
    const key=JSON.stringify([bridge.state.mode,keys]);if(key===vehicleLegendKey)return;vehicleLegendKey=key;legend.replaceChildren();
    const heading=document.createElement('strong');heading.textContent=bridge.state.mode==='DATE_ROUTE'?'실제 호차':'기준호차';legend.append(heading);
    for(const vehicle of keys){const item=document.createElement('span');item.dataset.vehicle=vehicle;const dot=document.createElement('i');dot.style.background=bridge.state.mode==='DATE_ROUTE'?Phase2bUi.vehicleColor(vehicle):Phase2bUi.operatingVehicleColor(vehicle);item.append(dot,vehicle?sourceRouteLabel(vehicle):'기준호차 확인 필요');legend.append(item);}
    const clusters=document.createElement('span');clusters.className='clusterLegend';clusters.textContent='숫자는 매장 수입니다';legend.append(clusters);bridge.setGeneralLegend(legend.innerHTML);
  }
  loadMore.onclick=()=>{if(bridge.isDataReady()&&bridge.state.currentRows.length&&!$('#periodStoreList').querySelector('[data-period-store]')){visibleStoreLimit=5;$('#togglePeriodList').click();sourceSync();return;}visibleStoreLimit+=5;if($('#periodStoreList').querySelectorAll('[data-period-store]').length<visibleStoreLimit&&!$('#periodListMore').hidden)$('#periodListMore').click();sourceSync();};
  function sourceSync(){
    syncVehicleLegend();
    const daily=document.body.classList.contains('daily-mode');planner.hidden=false;stores.hidden=daily;$('#sourceBatch').hidden=daily;
    syncCenterButtons();
    const selected=bridge.state.selectedVehicles;const selectedText=selected.length?selected.length+'개 호차 선택':'선택 없음 · 전체 지도';if($('#baseVehicleCount').textContent!==selectedText)$('#baseVehicleCount').textContent=selectedText;
    // Reconcile only presentation of disabled state; operational partial/error messages remain.
    const scope=daily?null:bridge.staffRegistrationScope?.();
    registrationScope.hidden=!scope;
    locationGuide.hidden=!scope?.nightDispatch||scope.operatingLocated==null;
    if(!locationGuide.hidden){
      const format=n=>n.toLocaleString('ko-KR')+'개소';
      const summary='검증 좌표 '+format(scope.operatingVerified)+' · 대표좌표 '+format(scope.operatingRepresentatives)+
        ' · 미확보 '+format(scope.operating-scope.operatingLocated);
      if(locationGuide.textContent!==summary)locationGuide.textContent=summary;
    }
    if(scope){
      const label={REGISTERED:'등록',AVAILABLE:'등록 자료',PUBLISHED:'게시본 등록'}[scope.source];
      const format=count=>count.toLocaleString('ko-KR');
      const unit=scope.nightDispatch||document.body.classList.contains('adjacent-mode')?'개소':'곳';
      const text=scope.nightDispatch?[
        scope.operating===null?'90일 확정배차 확인 중':'90일 확정배차 '+format(scope.operating)+unit,
        '위치 확보 '+(scope.operatingLocated===null?'중':format(scope.operatingLocated)+unit),
        ...(scope.operatingUnlinked>0?['등록 연결 미확인 '+format(scope.operatingUnlinked)+unit]:[])
      ].join(' · '):`${label} ${format(scope.registered)}곳 · 위치 확인 ${format(scope.located)}곳`;
      if(registrationScope.textContent!==text)registrationScope.textContent=text;
    }
    if(daily){
      const count=new Set(bridge.state.currentRows.map(row=>row.customerCode)).size;
      let badge='불러오는 중';
      if(count)badge=`${count} 매장`;
      else if(bridge.isDataReady())badge=bridge.isVerifiedDailyEmpty()?'0 매장':'매장 수 미확인';
      if($('#totalBadge').textContent!==badge)$('#totalBadge').textContent=badge;
      if($('#runListTitle').textContent!=='방문 순서')$('#runListTitle').textContent='방문 순서';
      const visits=bridge.state.currentRows.length;
      const drivers=bridge.dailyDriverNames();
      const vehicles=bridge.state.selectedVehicles;
      const queryLabel=bridge.isDailyDriverQuery()?(drivers.length===1?drivers[0]:drivers.length?`기사 ${drivers.length}명`:'기사 선택'):
        vehicles.length===1?`${vehicles[0]}호차`:vehicles.length?`${vehicles.length}개 호차`:'전체 호차';
      if($('#chooseRoutes').textContent!==queryLabel+' ▾')$('#chooseRoutes').textContent=queryLabel+' ▾';
      const navLabel=queryLabel+(visits?` · ${visits}착`:'');if($('#navSelection').textContent!==navLabel)$('#navSelection').textContent=navLabel;
      const heading='자동차 경로';if($('#navigationPreview h2 span').textContent!==heading)$('#navigationPreview h2 span').textContent=heading;
      if($('#opEta').textContent.includes('과거')){$('#opEta').title=$('#opEta').textContent;$('#opEta').textContent='—';}
      // Route controllers own status, coverage and metrics; the shell must not replace them.
    }else{
      const listCount=$('#periodStoreListCount').textContent, count=listCount.match(/^([\d,]+)/)?.[1];
      const text=count? `조회 ${Number(count.replaceAll(',','')).toLocaleString('ko-KR')}${document.body.classList.contains('adjacent-mode')?'개소':'곳'}` : listCount||'확인 중';
      if($('#totalBadge').textContent!==text)$('#totalBadge').textContent=text;
    }
    if($('#syncOperation').textContent!=='운행 새로고침')$('#syncOperation').textContent='운행 새로고침';
    const countMatch=controllerCount.textContent.match(/^([\d,]+)/),countText=countMatch?countMatch[1]+(document.body.classList.contains('adjacent-mode')?'개소':''):controllerCount.textContent;if(displayCount.textContent!==countText)displayCount.textContent=countText;
    const toggle=$('#togglePeriodList'),toggleText=toggle.getAttribute('aria-expanded')==='true'?'접기 −':'펼치기 ＋';if(toggle.textContent!==toggleText)toggle.textContent=toggleText;
    for(const [index,button] of [...$('#periodStoreList').querySelectorAll('[data-period-store]')].entries()){sourceCard(button,bridge.lookupStore(button.dataset.periodStore)[0],false);button.hidden=index>=visibleStoreLimit;}
    const listExpanded=toggle.getAttribute('aria-expanded')==='true';
    $('#periodStoreList').hidden=!listExpanded;$('#periodListMore').hidden=!listExpanded||$('#periodListMore').hidden;
    loadMore.hidden=!listExpanded||!countMatch||Number(countMatch[1].replaceAll(',',''))<=visibleStoreLimit;
    const visits=new Map(bridge.navigationVisitRows().map(row=>[row.deliveryId||`${row.vehicle}|${row.customerCode}`,row]));
    for(const button of $('#runList').querySelectorAll('[data-run-visit]'))sourceCard(button,visits.get(button.dataset.runVisit),true);
  }
  const modeTab=$('#modeDaily'),periodCount=$('#periodStoreListCount');
  const sources=new MutationObserver(changes=>{
    if(changes.some(({target})=>target===modeTab||periodCount.contains(target)))sync();
    sourceSync();
  });
  // The shell styles the existing rows itself; only list replacement comes from the controller.
  for(const node of [$('#runList'),$('#periodStoreList')])sources.observe(node,{childList:true});
  for(const node of [$('#dailySummary'),$('#roadRoutePanel')])sources.observe(node,{childList:true,subtree:true,attributes:true,attributeFilter:['data-state']});
  window.addEventListener('map-area-scope-changed',sourceSync);
  window.addEventListener('map-franchise-view-changed',sync);
  window.addEventListener('map-daily-query-basis-changed',()=>{syncModeControls(true);sourceSync();});
  sources.observe($('#togglePeriodList'),{attributes:true,attributeFilter:['aria-expanded']});
  sources.observe(modeTab,{attributes:true,attributeFilter:['aria-pressed']});
  sources.observe(periodCount,{childList:true,subtree:true,characterData:true});
  sync();sourceSync();
  window.MapStaffEntry?.status();
})();

