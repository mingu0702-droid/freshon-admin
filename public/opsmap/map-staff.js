(() => {
  'use strict';
  let generation = 0, controller = null, authController = null, expiryTimer = null, requested = null, sessionHint = null, detailPending = false, refreshTimer = null, inlineHost = null, inlineTrigger = null;
  let retainedHistory=null, historyExpiryTimer=null;
  const metrics = [];
  const trace = document.createElement('output'); trace.id = 'staffRequestMetrics'; trace.hidden = true; document.body.append(trace);
  const dialog = document.createElement('dialog');
  let surface=dialog;
  dialog.id = 'mapStaffDialog';
  dialog.setAttribute('aria-label', '직원용 보호 상세');
  document.body.append(dialog);
  const loadingStyle = document.createElement('style');
  loadingStyle.textContent = '.staffLoadingSpinner{display:inline-block;width:1em;height:1em;margin-right:.5em;border:2px solid currentColor;border-right-color:transparent;border-radius:50%;vertical-align:middle;animation:staffLoadingSpin .8s linear infinite}@keyframes staffLoadingSpin{to{transform:rotate(360deg)}}@media(prefers-reduced-motion:reduce){.staffLoadingSpinner{animation:none}}';
  document.head.append(loadingStyle);
  const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('map-staff-session') : null;
  function clearHistory() {
    retainedHistory=null;
    clearTimeout(historyExpiryTimer);
    historyExpiryTimer=null;
  }
  function clear() { clearHistory(); closePanel(); }
  function closePanel() {
    generation++; controller?.abort(); authController?.abort(); controller = null; clearTimeout(expiryTimer);
    clearTimeout(refreshTimer);refreshTimer=null;
    if(inlineHost){inlineHost.replaceChildren();inlineHost.hidden=true;}
    if(inlineTrigger)inlineTrigger.setAttribute('aria-expanded','false');
    inlineHost=null;inlineTrigger=null;surface=dialog;
    requested = null; detailPending = false; dialog.replaceChildren(); if (dialog.open) dialog.close();
  }
  function node(tag, text, parent = surface) { const item = document.createElement(tag); item.textContent = text; parent.append(item); return item; }
  function shell(title, modal = false) {
    if(dialog.open)dialog.close();dialog.replaceChildren();
    surface=!modal&&inlineHost?.isConnected?inlineHost:dialog;
    surface.replaceChildren();surface.dataset.modal=String(modal);
    if(surface!==dialog){surface.hidden=false;surface.classList.add('staffAuxCard');inlineTrigger?.setAttribute('aria-expanded','true');}
    node('h2',title);
    const close=node('button','접기');close.type='button';close.addEventListener('click',closePanel);
    if(surface===dialog){if(modal)dialog.showModal();else dialog.show();}
  }
  async function request(path, options = {}) {
    const isDetail = path.startsWith('private/'), isLogout = path === 'auth/logout', local = new AbortController();
    if (isDetail) { controller?.abort(); controller = local; }
    else if (!isLogout) { authController?.abort(); authController = local; }
    const start = performance.now(); let status = 0, receivedAt = null, serverTiming = '', headersMs = 0, parseMs = 0;
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; local.abort(); }, isDetail ? 20000 : 10000);
    try {
      const response = await fetch('/api/map-phase2b/' + path, { ...options, cache: 'no-store', credentials: 'same-origin',
        signal: local.signal, headers: { 'content-type': 'application/json', ...options.headers } });
      status = response.status; headersMs = performance.now() - start; receivedAt = response.headers.get('x-request-received-at'); serverTiming = response.headers.get('server-timing') || '';
      if (!response.ok) {
        // Classify only known availability codes; never display or retain the body.
        let notReady = false, detailCode;
        if(path.startsWith('private/customer-current-detail?')){
          try { detailCode=(await response.json()).error; } catch { detailCode='DETAIL_INVALID_RESPONSE'; }
        }
        if (path.startsWith('private/driver-history') && status === 503) {
          try { notReady = ['READ_MODEL_NOT_READY', 'READ_MODEL_RANGE_NOT_READY'].includes((await response.json()).error); } catch (_) { /* HTTP error remains an error */ }
        }
        throw Object.assign(new Error('REQUEST_FAILED'), { status, notReady, detailCode,
          sourceChanged: ['PERIOD_SOURCE_CHANGED','HISTORY_SOURCE_CHANGED','HISTORY_LOCATOR_CHANGED'].includes(response.headers.get('x-history-failure')) });
      }
      const parsedAt = performance.now(), value = await response.json(); parseMs = performance.now() - parsedAt;
      const expiresAt = Number(response.headers.get('x-staff-expires-at')), idleExpiresAt = Number(response.headers.get('x-staff-idle-expires-at'));
      if (isDetail && expiresAt && idleExpiresAt && !local.signal.aborted) deadline({ authenticated: true, expiresAt, idleExpiresAt });
      if (path.startsWith('private/driver-history?')) {
        const version=response.headers.get('X-Opsmap-History-Version');
        return {value,version};
      }
      return value;
    } catch (error) {
      if (timedOut && error.name === 'AbortError') throw Object.assign(new Error('REQUEST_TIMEOUT'), {status:504});
      throw error;
    } finally {
      clearTimeout(timer);
      metrics.push({ endpoint: path.split('?')[0], status, browserTotalMs: +(performance.now()-start).toFixed(2), headersMs: +headersMs.toFixed(2), parseMs: +parseMs.toFixed(2), receivedAt, serverTiming });
      if (metrics.length > 25) metrics.shift(); trace.textContent = JSON.stringify(metrics);
    }
  }
  function deadline(session) {
    sessionHint = session;
    clearTimeout(expiryTimer);
    if (session?.authenticated) expiryTimer = setTimeout(() => { sessionHint = null; clear(); }, Math.max(0, Math.min(session.expiresAt, session.idleExpiresAt) - Date.now()));
  }
  async function logout() {
    if(window.MapStaffEntry)return window.MapStaffEntry.logout();
    sessionHint = null; clear(); channel?.postMessage('logout');
    try { await request('auth/logout', { method: 'POST', body: '{}' }); }
    catch (error) { if (error.name !== 'AbortError') { shell('로그아웃 확인 필요'); node('p', '화면 정보는 지웠지만 서버 로그아웃을 확인하지 못했습니다. 다시 시도해 주세요.'); node('button', '로그아웃 재시도').onclick = logout; } }
  }
  function loginForm(id) {
    shell('직원 공용 로그인', true);
    node('p', '지도 보호 상세 읽기 전용 · 관리자 권한은 제공되지 않습니다.');
    const form = node('form', '');
    const accountLabel = node('label', '공용 아이디', form), account = document.createElement('input');
    account.name = 'username'; account.autocomplete = 'username'; account.required = true; account.maxLength = 128; accountLabel.append(account);
    const passwordLabel = node('label', '비밀번호', form), password = document.createElement('input');
    password.type = 'password'; password.name = 'password'; password.autocomplete = 'current-password'; password.required = true; password.maxLength = 1024; passwordLabel.append(password);
    const submit = node('button', '로그인', form); submit.type = 'submit';
    const message = node('p', '', form); message.setAttribute('role', 'status');
    form.addEventListener('submit', async event => {
      event.preventDefault(); submit.disabled = true;
      let body = JSON.stringify({ id: account.value, password: password.value }); password.value = '';
      try {
        const session = await request('auth/login', { method: 'POST', body }); body = '';
        if (id !== generation) return;
        deadline(session);
        dialog.close(); shell('로그인 완료'); node('p', '상세정보 불러오는 중…');
        // Login is complete; the explicitly requested detail runs independently.
        void showRequested(id);
      } catch (error) {
        if (error.name !== 'AbortError' && id === generation) message.textContent = error.status === 429 ? '시도가 많습니다. 잠시 후 다시 시도해 주세요.' : error.status === 503 ? '직원 로그인 설정이 필요합니다.' : '로그인하지 못했습니다. 아이디와 비밀번호를 확인해 주세요.';
      } finally { body = ''; password.value = ''; submit.disabled = false; }
    });
    account.focus();
  }
  function line(label, value, state) { const dl=node('div','');dl.className='staffDetailLine';node('b',label,dl);const blank=state==='CLEARED'?'삭제 확인':state==='DELETED'?'삭제된 정보':state==='CONFLICT'?'변경값 확인 필요':state==='UNOBSERVED'?'확인된 자료 없음':'미등록';node('span',value===true?'있음':value===false?'없음':value||blank,dl); }
  async function readHistory(query,id) {
    const path='private/driver-history?'+query;
    const authenticated=()=>window.MapStaffEntry?.session()?.authenticated===true;
    if (!authenticated() || retainedHistory?.path!==path || retainedHistory.expiresAt<=Date.now()) clearHistory();
    const saved=retainedHistory;
    try {
      let {value,version}=await request(path,{headers:saved?{'X-Opsmap-Known-History':saved.version}:undefined});
      if (id!==generation) return value;
      if (value.notModified===true) {
        if (saved && retainedHistory===saved && saved.expiresAt>Date.now() && authenticated() && version===saved.version) return saved.value;
        if (!authenticated()) throw new Error('HISTORY_REVALIDATION_MISMATCH');
        ({value,version}=await request(path));
        if (id!==generation) return value;
        if (value.notModified===true) throw new Error('HISTORY_REVALIDATION_MISMATCH');
      }
      clearHistory();
      if (authenticated() && value?.ok===true && value.meta?.complete===true && Array.isArray(value.data) &&
          value.data.length>0 && /^[a-f0-9]{64}$/.test(version??'')) {
        retainedHistory={path,value,version,expiresAt:Math.min(Date.now()+60000,sessionHint.expiresAt,sessionHint.idleExpiresAt)};
        historyExpiryTimer=setTimeout(clearHistory,Math.max(0,retainedHistory.expiresAt-Date.now()));
      }
      return value;
    } catch(error) {
      if (id===generation) clearHistory();
      throw error;
    }
  }

  async function showRequested(id) {
    const target = requested;
    if (!target || id !== generation) return;
    detailPending = true;
    shell(target.kind === 'history' ? '최근 배송기사 이력' : '출입·배송 메모');
    surface.dataset.state = 'loading';
    const loading = node('p', ''); loading.setAttribute('role', 'status'); loading.setAttribute('aria-live', 'polite');
    const spinner = node('span', '', loading); spinner.className = 'staffLoadingSpinner'; spinner.setAttribute('aria-hidden', 'true');
    const message = node('span', '상세정보 불러오는 중...', loading);
    const delayNotice = setTimeout(() => {
      if (id === generation && detailPending) message.textContent = '상세정보를 조회하고 있습니다. 잠시만 기다려 주세요.';
    }, 5000);
    try {
      const query = new URLSearchParams({ customerCode: target.customerCode, date: target.current?'':target.date || '' });
      if (target.refresh===true) query.set('refresh','1');
      if (target.rangeStart) query.set('startDate', target.rangeStart);
      if (target.rangeEnd) query.set('endDate', target.rangeEnd);
      const payload = target.kind==='history' ? await readHistory(query,id) :
        await request('private/' + (target.current?'customer-current-detail':'customer-detail') + '?' + query);
      if(target.kind !== 'history' && (payload.data?.customerCode !== target.customerCode || (target.current?payload.data?.memoDate!==null||payload.data?.sourceBasis!=='CURRENT_CUSTOMER_LOOKUP':target.date&&payload.data?.memoDate!==target.date))) throw Object.assign(new Error('DETAIL_INVALID_RESPONSE'),{status:502,detailCode:'DETAIL_INVALID_RESPONSE'});
      if (id !== generation || (inlineHost && !inlineHost.isConnected)) return;
      // Server validates the session again after the upstream read.
      shell(target.kind === 'history' ? '최근 배송기사 이력' : '출입·배송 메모');
      node('button', '로그아웃').onclick = logout;
      if (target.kind === 'history') {
        if (payload.meta?.recordState === 'DELIVERY_CENTER_UNSUPPORTED') {
          surface.dataset.state = 'unsupported';
          node('p', '최근 배송기사 이력은 오산센터에서 지원합니다.');
          return;
        }
        if (payload.meta?.complete === false) {
          surface.dataset.state = 'not-ready';
          node('p', '기사 이력이 아직 준비되지 않았습니다. 기사 없음으로 판단하지 마세요.');
          return;
        }
        const rows = Array.isArray(payload.data) ? payload.data : [];
        surface.dataset.state = rows.length ? 'ready' : payload.meta?.coverageComplete === true ? 'empty' : 'not-ready';
        if (!payload.meta?.coverageComplete) {
          node('p','전체 수집 완전성은 별도 미검증입니다.');
          const details=node('details','');node('summary','검증 상태 상세',details);
          node('p','기록 확인일: '+((payload.meta?.availableRecordDates||[]).join(', ')||'확인된 날짜 없음'),details);
          node('p','검증 미확인일: '+((payload.meta?.unconfirmedDates||[]).join(', ')||'확인 필요'),details);
        }
        if (!rows.length) node('p', payload.meta?.coverageComplete === true ? '선택 기간의 기사 이력이 없습니다.' : 'Delivery 기사정보 미확인 · 원천 완전성 확인 중 (기사 없음 아님)');
        rows.forEach(row => {
          const entry = node('div', ''); entry.className = 'staffDetailLine';
          const heading = node('b', row.deliveryDate + ' · ', entry);
          node('span', window.Phase2bUi.normalizeVehicleLabel(row.vehicle) || '미등록', heading).className = 'vehicleLabel';
          node('span', ' · ' + (row.kind === 'COMPLETED' ? '방문 완료' : '배차'), heading);
          node('span', [row.driverName || '기사 미확인', row.driverPhone || '연락처 미확인'].join(' · '), entry);
        });
      } else {
        surface.dataset.state = 'ready';
        const data = payload.data || {};
        const c=payload.meta?.cache||{};
        const checked=typeof c.checkedAt==='string'&&Number.isFinite(Date.parse(c.checkedAt))?new Date(c.checkedAt).toLocaleString('ko-KR'):null;
        const fresh=target.current&&data.source==='FRESHON_CUSTOMER';
        const note=node('p',(fresh?'FreshOn 고객관리':target.current?'현재 매장 확인값':c.stale?'저장된 이전 확인값':'저장된 정보')+(checked?' · '+checked:' · 확인시각 없음')+(c.currentness==='SOURCE_CHANGED'?' · 원천 변경 반영 대기':''));
        note.className='staffCacheNotice';note.dataset.stale=String(c.stale!==false);
        const refresh=node('button','최신 정보 확인');refresh.type='button';refresh.onclick=()=>{if(id===generation&&!detailPending){requested={...requested,refresh:true};void showRequested(id);}};
        if(fresh&&data.memoState==='UNREGISTERED')node('p','출입·배송정보 미등록');
        if(data.memoState==='NEEDS_CONFIRMATION')node('p','구분되지 않거나 충돌한 항목은 확인이 필요합니다.');
        if(data.memoState==='DELETED')node('p','원천에서 삭제가 확인된 정보입니다.');
        const fields=data.fieldState||{};
        if(fresh){
          const prior=document.getElementById('detailBasicAddress')?.textContent.trim();
          if(data.address&&prior!==data.address){
            line('FreshOn 기본주소',data.address);
            if(prior&&!/주소 (확인 중|미확인|확인을)/.test(prior))node('p','등록 주소와 표기가 다릅니다. 배송지를 확인해 주세요.');
          }
          line('최신 상세주소',data.detailAddress,fields.detailAddress);
          if(data.entrancePassword||fields.entrancePassword==='CONFLICT')line('공동현관 비밀번호',data.entrancePassword,fields.entrancePassword);
          if(data.storePassword||fields.storePassword==='CONFLICT')line('매장 비밀번호',data.storePassword,fields.storePassword);
        }
        line('출입방법',data.accessInfo,fields.accessInfo);
        if(!fresh||data.password||fields.password==='CONFLICT'||(!data.storePassword&&!data.entrancePassword))
          line(fresh&&data.password?'비밀번호 (용도 미지정)':'비밀번호',data.password,fields.password);
        line('보안키',data.securityKey,fields.securityKey||'UNOBSERVED');line('일반 키',data.generalKey,fields.generalKey||'UNOBSERVED');
        line('배송 특이사항',data.specialRemark,fields.specialRemark);line('배송요일',window.MapPeriodUi?.formatDeliveryWeekdays(data.deliveryPattern)??data.deliveryPattern,fields.deliveryPattern||'UNOBSERVED');
        if(fresh&&data.additionalInstructions){
          const extra=node('div','');extra.className='staffDetailLine';
          node('b','추가 출입·배송 안내',extra);
          node('span',data.additionalInstructions,extra).style.whiteSpace='pre-line';
        }
        clearTimeout(refreshTimer);
        if(!target.current)refreshTimer=setTimeout(()=>{if(id===generation&&requested&&!document.hidden&&!detailPending){requested={...requested,refresh:true};void showRequested(id);}},60000);

      }
    } catch (error) {
      if (error.name === 'AbortError' || id !== generation) return;
      if (error.status === 401) {
        if(target.current&&error.detailCode==='STAFF_LOGIN_REQUIRED'){
          sessionHint=null;clear();void window.MapStaffEntry?.expire();return;
        }
        sessionHint = null;
        if (!window.MapStaffEntry?.session()?.authenticated) { void window.MapStaffEntry?.expire(); return; }
        shell('원천 인증 확인 필요'); surface.dataset.state = 'source-auth';
        node('p', '직원 로그인은 유지 중입니다. 선택 매장의 원천 조회 권한 또는 원천 인증을 확인해야 합니다.');
        node('button', '다시 확인').onclick = () => { if (id === generation && !detailPending) void showRequested(id); };
        return;
      }
      if (target.current && target.kind==='notes') {
        shell('출입·배송정보');surface.dataset.state='error';
        const messages=new Map([
          ['DETAIL_NOT_FOUND','FreshOn에서 고객코드를 확인하지 못했습니다.'],
          ['DETAIL_SOURCE_AUTH_REQUIRED','FreshOn 인증이 만료됐거나 로그인이 필요합니다.'],
          ['DETAIL_SOURCE_FORBIDDEN','FreshOn 고객정보 조회 권한을 확인해 주세요.'],
          ['DETAIL_INVALID_RESPONSE','고객정보 응답 형식을 확인할 수 없습니다.'],
          ['DETAIL_UPSTREAM_TIMEOUT','FreshOn 응답이 지연되고 있습니다.'],
          ['STAFF_SESSION_STORE_UNAVAILABLE','직원 인증 상태를 확인할 수 없습니다.']
        ]);
        node('p',messages.get(error.detailCode)||(error.status===504?'원천 응답이 지연되고 있습니다.':'일시적으로 조회할 수 없습니다.'));
        node('button','다시 시도').onclick=()=>{if(id===generation&&!detailPending)void showRequested(id);};
        return;
      }
      if (error.notReady) {
        shell('기사 이력 준비 중'); surface.dataset.state = 'not-ready';
        node('p', '기사 이력이 아직 준비되지 않았습니다. 기사 없음으로 판단하지 마세요. 공개 고객정보와 지도는 계속 사용할 수 있습니다.');
        node('button', '다시 확인').onclick = () => { if (id === generation && !detailPending) void showRequested(id); };
        return;
      }
      shell(target.kind === 'history' ? '기사 이력 조회 실패' : '보호 상세 조회 실패'); node('p', error.sourceChanged ? '조회 중 원천 데이터가 변경되었습니다. 다시 시도해 주세요.' : error.status === 504 ? '원천 응답 시간이 초과되었습니다. 잠시 후 다시 시도해 주세요.' : error.status === 422 ? '원천 데이터 확인이 필요합니다.' : '원천 조회를 완료하지 못했습니다. 잠시 후 다시 시도해 주세요.');
      surface.dataset.state = 'error';
      node('p', '공개 고객정보와 지도는 계속 사용할 수 있습니다.');
      node('button', '다시 시도').onclick = () => { if (id === generation && !detailPending) void showRequested(id); };
    } finally { clearTimeout(delayNotice); if (id === generation) detailPending = false; }
  }
  async function open(target, host=null, trigger=null) {
    if(host&&host===inlineHost&&trigger===inlineTrigger&&requested?.kind===target.kind&&requested?.customerCode===target.customerCode){closePanel();return;}
    if(detailPending&&!host&&JSON.stringify(requested)===JSON.stringify(target))return;
    if(target.kind==='history') closePanel(); else clear();
    inlineHost=host?.isConnected?host:null;inlineTrigger=trigger||null;
    if(inlineHost){inlineHost.hidden=false;inlineTrigger?.setAttribute('aria-expanded','true');}
    requested={...target};const id=generation;
    // The protected endpoint still validates the session before and after the source read.
    const active = target.kind==='notes' && window.MapStaffEntry ? window.MapStaffEntry.session?.() : sessionHint;
    if (active?.authenticated && Date.now()+1000 < Math.min(active.expiresAt, active.idleExpiresAt)) { deadline(active); void showRequested(id); return; }
    if(window.MapStaffEntry){
      shell('직원 세션 확인 중');surface.dataset.state='loading';
      const session=await window.MapStaffEntry.check();
      if(id!==generation)return;
      if(!session?.authenticated){closePanel();return;}
      deadline(session);void showRequested(id);return;
    }
    loginForm(id);
    try {
      const session = await request('auth/session');
      if (id !== generation) return;
      if (session.authenticated) { deadline(session); void showRequested(id); }
    } catch (error) { /* Keep the login form; never display raw cancellation text. */ }
  }
  channel?.addEventListener('message', event => { if (event.data === 'logout') { sessionHint = null; clear(); } });
  dialog.addEventListener('cancel', closePanel);
  window.addEventListener('pagehide', clear);
  window.addEventListener('map-staff-signed-out',()=>{sessionHint=null;clear();});
  window.addEventListener('map-staff-session',event=>{if(event.detail?.authenticated===false){sessionHint=null;clear();}});
  document.addEventListener('visibilitychange', () => { if (document.hidden) clear(); });
  const hostWatcher=new MutationObserver(()=>{if(inlineHost&&!inlineHost.isConnected)clear();});hostWatcher.observe(document.body,{childList:true,subtree:true});
  window.MapStaff = Object.freeze({ open, clear, logout });
})();

