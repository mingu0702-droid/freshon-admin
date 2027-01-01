const tabs=document.querySelector('#approvedSiteHeader nav');
const workspace=document.querySelector('body > main.workspace');
const sidebar=workspace?.querySelector('#leftPanel');
const bridge=window.MapUiLocalBridge;

if (tabs && sidebar && bridge) {
  const desktop=matchMedia('(min-width:901px) and (any-pointer:fine)');
  const requestedReview=new URLSearchParams(location.search).get('dispatch-review');
  const comparisonEnabled=bridge.isStagePreview?.()===true;
  const openFromLink=comparisonEnabled&&requestedReview==='compare';
  const tab=document.createElement('button');
  Object.assign(tab,{id:'modeDispatchReference',className:'tab',type:'button',textContent:'WMS'});
  tab.setAttribute('aria-pressed','false');
  tab.setAttribute('aria-controls','dispatchReference');

  let feature,opening,previous,stylesheet,returnCamera74;
  const scope74=()=>JSON.stringify([bridge.state.centerFilter,bridge.state.selectedVehicles])
  const session=()=>window.MapStaffEntry?.session();
  async function read(path,params,signal,wait=15_000) {
    const timeout=AbortSignal.timeout(wait);
    const response=await fetch('/api/map-phase2b/private/'+path+'?'+new URLSearchParams(params),{
      credentials:'same-origin',cache:'no-store',signal:signal?AbortSignal.any([signal,timeout]):timeout,
    });
    if (!response.ok || !session()) throw Object.assign(Error('DISPATCH_REFERENCE_UNAVAILABLE'),{status:!session()?401:response.status});
    return response.json();
  }
  async function fetchDay(date,{signal}) {
    const result=await read('dispatch-reference-day',{date},signal,comparisonEnabled?45_000:15_000);
    if (result.contract!=='opsmap-dispatch-reference-v1'||result.date!==date||result.center!=='osan') throw Error('DISPATCH_REFERENCE_DAY_INVALID');
    return result;
  }
  // Start only on a signed-in WMS click. Never retain a result across closures.
  let firstDay, activeDay;
  function cancelFirstDay(){
    firstDay?.controller.abort();
    firstDay=null;
  }
  function startFirstDay(){
    const date=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
    const controller=new AbortController();
    const promise=fetchDay(date,controller);
    firstDay={date,controller,promise};
    // Keep even an early failure for the form to report once. A new fetch
    // must follow an explicit retry, not the completion of module loading.
    promise.catch(()=>{});
  }
  function readDay(date,{signal}) {
    let promise;
    if(firstDay?.date===date && session()){
      const pending=firstDay;
      firstDay=null;
      if(signal.aborted)pending.controller.abort();
      else signal.addEventListener('abort',()=>pending.controller.abort(),{once:true});
      promise=pending.promise;
    } else {
      cancelFirstDay();
      promise=fetchDay(date,{signal});
    }
    const entry=activeDay={date,promise};
    const clear=()=>{if(activeDay===entry)activeDay=null;};
    promise.then(clear,clear);
    return promise;
  }
  async function readPeriod(end,days,{signal}) {
    const result=await read('dispatch-reference-period',{end,days},signal,90_000);
    if (result.contract!=='opsmap-dispatch-period-v1'||result.end!==end||result.days!==days||result.center!=='osan') {
      throw Error('DISPATCH_REFERENCE_PERIOD_INVALID');
    }
    return result;
  }
  async function readOutline(id,{signal}) {
    const result=await read('shadow-coverage/postal/outline',{id},signal,comparisonEnabled?40_000:15_000);
    return result.data?.id===id?result.data:null;
  }
  async function readOverlaps({date,postalCode,version,signal}) {
    if(!postalCode){
      // Board invalidates prior evidence synchronously before requesting the day.
      await Promise.resolve();
      if(activeDay?.date===date)await activeDay.promise;
      signal.throwIfAborted();
      if(!session())throw Object.assign(Error('DISPATCH_REFERENCE_UNAVAILABLE'),{status:401});
    }
    return read('dispatch-reference-overlaps',postalCode?{date,postalCode,version}:{date},signal,45_000);
  }

  async function readFixedArea(area,{signal}) {
    const generation=bridge.searchSnapshotGeneration();
    if(!/^[a-f0-9]{64}$/.test(generation||''))throw Error('POSTAL_REGISTRY_UNAVAILABLE');
    const scope={generation,center:'osan'};
    const digest=/^[a-f0-9]{64}$/;
    const summary=(await read('shadow-coverage/postal/current-registration',scope,signal)).data;
    if(summary?.generation!==generation||!digest.test(summary.registry||''))throw Error('POSTAL_REGISTRY_UNAVAILABLE');
    const members=[];
    let total,offset=0,complete=false;
    for(let i=0;i<3;i++) {
      const entry=(await read('shadow-coverage/postal/current-registration',{...scope,area,registry:summary.registry,offset},signal)).data;
      if(entry?.generation!==generation||entry.registry!==summary.registry||entry.area!==Number(area)||
          entry.offset!==offset||!Number.isSafeInteger(entry.registered)||entry.registered<0||
          total!==undefined&&total!==entry.registered||!Array.isArray(entry.members)||entry.members.length>12) {
        throw Error('POSTAL_REGISTRY_UNAVAILABLE');
      }
      total=entry.registered;
      members.push(...entry.members);
      if(entry.next==null){complete=members.length===total;break;}
      if(entry.next!==offset+12)throw Error('POSTAL_REGISTRY_UNAVAILABLE');
      offset=entry.next;
    }
    if(bridge.searchSnapshotGeneration()!==generation)throw Error('POSTAL_REGISTRY_UNAVAILABLE');
    return {members,total,complete};
  }

  function close(restoreView=true) {
    cancelFirstDay();
    activeDay=null;
    opening=null;
    tab.removeAttribute('aria-busy');
    if (!previous) return;
    for (const button of previous) button.setAttribute('aria-pressed','true');
    previous=null;
    tab.setAttribute('aria-pressed','false');
    document.body.classList.remove('dispatch-reference-open');
    delete document.body.dataset.dispatchReview;
    feature.close({restoreView});
    const camera=returnCamera74
    returnCamera74=null
    if(restoreView&&camera&&camera.period&&camera.map===bridge.state.map){
      const controller=new AbortController()
      const cancel=()=>controller.abort()
      for(const event of ['pointerdown','wheel','keydown','change','map-dispatch-reference-open','pagehide'])window.addEventListener(event,cancel,{capture:true,signal:controller.signal})
      const restore=()=>{
        if(controller.signal.aborted||previous||!session()||bridge.state.map!==camera.map||bridge.state.mode!=='BASE_60D'||camera.scope!==scope74()||!document.querySelector('#modePeriod[aria-pressed="true"]'))return cancel()
        const map=camera.map
        const center=map.getCenter()
        if(center.equals?.(camera.center)&&map.getLevel()===camera.level)return
        bridge.moveDispatchReferenceMap(()=>{
          if(controller.signal.aborted||previous||!session()||camera.map!==bridge.state.map)return
          map.relayout()
          map.setLevel(camera.level,{animate:false})
          map.setCenter(camera.center)
        })
      }
      setTimeout(restore,160)
      setTimeout(restore,650)
      setTimeout(cancel,900)
    }
    requestAnimationFrame(()=>{if (!previous && session()) bridge.state.map?.relayout();});
  }

  tab.onclick=async ()=>{
    if (opening||previous||!session()) return;
    const attempt=opening={};
    tab.setAttribute('aria-busy','true');
    try {
      if (!feature) {
        stylesheet ||= Object.assign(document.createElement('link'),{
          rel:'stylesheet',href:new URL('./dispatch-reference.css?v=20261216-wms-distribution',import.meta.url),
        });
        if (!stylesheet.isConnected) document.head.append(stylesheet);
        const started=performance.now();
        startFirstDay();
        // 메뉴 클릭 후에만 동일 URL로 병렬 로드해 가져오기 단계별 대기와 모듈 중복을 피한다.
        const [{mountDispatchReference},review]=await Promise.all([
          import('./dispatch-reference-map.mjs?v=20261219-wms-round'),
          comparisonEnabled?import('./dispatch-reference-review.mjs?v=20261217-wms-load'):null,
          import('./dispatch-reference.mjs?v=20261208-wms-verified-building'),
          import('./dispatch-reference-period.mjs?v=20261124-period-proof'),
          import('./dispatch-reference-v4.mjs?v=20261217-wms-load'),
          import('./dispatch-reference-dedicated.mjs?v=20261205-dedicated-overlaps'),
          comparisonEnabled?import('./dispatch-reference-review-model.mjs?v=20261217-wms-load'):null,
          comparisonEnabled?import('./dispatch-reference-roster.mjs?v=20261217-wms-load'):null,
        ]);
        const createReview=review?.createDispatchScreenReview;
        if (opening!==attempt||!session()) return;
        performance.clearMeasures('opsmap-wms-modules');
        performance.measure('opsmap-wms-modules',{start:started});
        const screenReview=createReview?.({bridge,readFixedArea});
        feature=mountDispatchReference({workspace,sidebar,bridge,readDay,readPeriod,readOutline,screenReview,
          ...(requestedReview==='compare'?{}:{readOverlaps})});
      }
      const map=bridge.state.map
      returnCamera74=map&&bridge.moveDispatchReferenceMap?{map,center:map.getCenter(),level:map.getLevel(),period:!!tabs.querySelector('#modePeriod[aria-pressed="true"]'),scope:scope74()}:null
      window.dispatchEvent(new Event('map-dispatch-reference-open'));
      previous=[...tabs.querySelectorAll('button[aria-pressed="true"]')];
      for (const button of previous) button.setAttribute('aria-pressed','false');
      document.body.classList.add('dispatch-reference-open');
      tab.textContent='WMS';
      tab.setAttribute('aria-pressed','true');
      feature.open();
    } catch {
      if (opening===attempt) {
        close();
        tab.textContent='WMS 다시 열기';
      }
    } finally {
      if (opening===attempt) {
        opening=null;
        tab.removeAttribute('aria-busy');
      }
    }
  };

  tabs.addEventListener('click',event=>{
    const target=event.target.closest('button');
    if (target&&target!==tab) close(target.id==='modePeriod'?!!previous?.includes(target):target.id!=='modeDaily');
  },true);
  workspace.addEventListener('keydown',event=>{
    if (event.key!=='Escape'||!event.target.closest('.dispatch-controls,.dispatch-details')) return;
    event.stopPropagation();
    close();
    tabs.querySelector('button[aria-pressed="true"]:not([hidden])')?.focus();
  });
  let openedReview=false;
  function sync() {
    if (session()) {
      if (!tab.isConnected) tabs.append(tab);
      if(openFromLink&&desktop.matches&&!openedReview){openedReview=true;requestAnimationFrame(()=>tab.click());}
    } else {
      close();
      tab.remove();
    }
  }
  desktop.addEventListener('change',sync);
  window.addEventListener('map-staff-ready',sync);
  window.addEventListener('pagehide',()=>close(false));
  window.MapStaffEntry?.registerPurge(()=>{
    close(false);
    feature?.clear();
    tab.remove();
  });
  sync();
}
