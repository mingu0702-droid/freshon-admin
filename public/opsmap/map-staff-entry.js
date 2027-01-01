(() => {
  'use strict';
  const rawFetch = window.fetch.bind(window), ACTIVITY_THROTTLE_MS = 60000;
  const primary = location.origin==='https://freshon-admin-1.onrender.com'&&document.documentElement?.dataset?.opsmapArchive==='primary';
  const stage = primary || location.origin === 'https://freshon-admin-stage-preview-template.onrender.com';
  const preloadedScripts = new Set([...document.querySelectorAll('link[data-map-staff-preload]')].map(link => link.getAttribute('href')));
  let session = null, epoch = 0, timer = null, booted = false, booting = null, lastActivityCheck = 0, checking = null, checkingOwner = -1, confirming = null, confirmingOwner = -1, signingOut = null, logoutRequired = false;
  let recoveryTimer = null, initialSnapshot, loggingIn = false, recheckAfterLogin = false;
  const requests = new Set(), purges = new Set();
  const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('map-staff-session') : null;
  // Only authenticated server replies can enable this link. The report still
  // authorizes each request separately. Never store a role or user identity.
  let salesAllowed = false;
  const sessionEventKey = 'opsmap.session53';
  let assistant73;
  function stopAssistant73(){
    const item=assistant73; assistant73=undefined;
    item?.controller.abort();
  }
  function assistantMenu73(usable){
    const current=document.querySelector('#logisticsAssistant73');
    if(!usable){current?.remove();stopAssistant73();return;}
    if(current)return;
    const button=document.createElement('a');
    button.setAttribute('role','button');button.tabIndex=0;button.id='logisticsAssistant73';button.textContent='AI 비서';
    button.style.cursor='pointer';
    button.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();button.click();}};
    button.onclick=async e=>{
      e.preventDefault();
      const owner=epoch,item=assistant73??={controller:new AbortController()};
      const signal=item.controller.signal;
      const alive=()=>assistant73===item&&!signal.aborted&&epoch===owner&&session&&salesAllowed&&!logoutRequired&&
        !document.hidden&&document.body.dataset.mapStaffState==='authenticated'&&Math.min(session.expiresAt,session.idleExpiresAt)>Date.now();
      if(!alive())return stopAssistant73();
      // User-open only. Do not load reports, send a question or wait on availability.
      if(!item.opening&&(!item.panel||document.getElementById('assistant73')?.hidden===true)&&
         (item.preparedUntil22||0)<=Date.now()){
        item.preparedUntil22=Date.now()+120000;
        item.processor74='PENDING';
        void rawFetch('/api/opsmap/sales53/assistant73',{method:'POST',credentials:'same-origin',mode:'same-origin',
          redirect:'error',cache:'no-store',signal,headers:{'Content-Type':'application/json','X-Assistant-Ready':'wait'},body:'{"prepareMap22":true}'})
          .then(r=>{
            if(!alive())return;
            const state=r.headers.get('X-Assistant-Processor');
            item.processor74=[401,403].includes(r.status)?'AUTH':
              r.status===204&&state==='READY'?'READY':
              r.status===202&&['PENDING','POLICY'].includes(state)?state:'FAILED';
            const ttl=Number(r.headers.get('X-Assistant-Cache-Ms'));
            const cap=item.processor74==='READY'?600000:120000;
            item.preparedUntil22=Date.now()+(Number.isSafeInteger(ttl)&&ttl>0?Math.min(ttl,cap):Math.min(30000,cap));
          })
          .catch(()=>{if(alive())item.processor74='FAILED';});
      }
      if(item.panel)return item.panel.show();
      if(item.opening)return;
      item.opening=true;
      button.setAttribute('aria-busy','true');button.removeAttribute('title');button.textContent='AI 비서';
      const ask=async body=>{
        if(!alive())throw Error('SESSION_OVER');
        const reply=await rawFetch('/api/opsmap/sales53/assistant73',{method:'POST',credentials:'same-origin',mode:'same-origin',
          redirect:'error',cache:'no-store',signal,headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
        if(!alive())throw Error('SESSION_OVER');
        if([401,403].includes(reply.status)){stopAssistant73();void expire();throw Error('SESSION_OVER');}
        if(!reply.ok)throw Error('ANSWER_UNAVAILABLE');
        const result=await reply.json();
        if(!alive())throw Error('SESSION_OVER');
        observe(reply);
        return result;
      };
      try {
        const {open73}=await import('/api/opsmap/sales53/assistant73.js');
        if(alive())item.panel=await open73({ask,signal,map:window.MapStaffEntry});
        if(!alive())item.panel?.destroy?.();
      } catch {
        if(alive()){button.title='연결할 수 없습니다. 잠시 후 다시 시도해 주세요.';button.textContent='AI 비서 재시도';stopAssistant73();}
      } finally {button.removeAttribute('aria-busy');item.opening=false;}
    };
    document.querySelector('#approvedShortcuts')?.prepend(button);
  }
  function salesMenu() {
    const menu = document.querySelector('#salesReport53');
    const usable = salesAllowed && session && !logoutRequired && !document.hidden &&
      document.body.dataset.mapStaffState === 'authenticated' &&
      Math.min(session.idleExpiresAt,session.expiresAt) > Date.now();
    assistantMenu73(usable);
    if (!usable) { menu?.remove(); return; }
    if (menu) return;
    const link = document.createElement('a');
    link.id = 'salesReport53'; link.href = '/opsmap/sales53';
    link.textContent = '관리자 리포트'; link.rel = 'noopener noreferrer';
    document.querySelector('#approvedShortcuts')?.prepend(link);
  }
  function salesGrant(value) {
    salesAllowed = value?.authenticated === true && value.canViewSales53 === true &&
      Number.isSafeInteger(value.expiresAt) && Number.isSafeInteger(value.idleExpiresAt);
    salesMenu();
  }
  function broadcastState(state) {
    try {
      if (channel) { channel.postMessage(state); return; }
    } catch { /* Same-origin storage signal is the fallback. */ }
    try { localStorage.setItem(sessionEventKey, state + ':' + Date.now()); }
    catch { /* Session validation and logout must still run. */ }
  }
  const entry = document.createElement('section'); entry.id = 'mapStaffEntry';
  entry.setAttribute('aria-label', '운영지도 직원 로그인');
  entry.innerHTML = '<form><h1>운영지도</h1><p>직원 로그인 후 지도를 사용할 수 있습니다.</p><label>공용 아이디<input name="username" autocomplete="username" maxlength="128" required></label><label>비밀번호<input name="password" type="password" autocomplete="current-password" maxlength="1024" required></label><button type="submit">로그인</button><p role="status" aria-live="polite">직원 로그인 상태를 확인하고 있습니다.</p></form>';
  document.body.append(entry);
  const form = entry.querySelector('form'), account = form.elements.username, password = form.elements.password;
  const submit = form.querySelector('button'), message = form.querySelector('[role="status"]');
  function entryMode(mode) {
    const loading=mode!=='signed-out';
    for(const label of form.querySelectorAll('label'))label.style.display=loading?'none':'';
    submit.style.display=loading?'none':'';
    account.disabled=loading;password.disabled=loading;
    if(loading)password.value='';
    form.querySelector('h1').textContent=loading?'운영지도 여는 중':'운영지도';
    form.querySelector('p').textContent=mode==='loading'?'직원 인증이 확인됐습니다. 지도 자료를 준비하고 있습니다.':loading?'직원 로그인 상태를 확인하고 있습니다.':'직원 로그인 후 지도를 사용할 수 있습니다.';
  }
  document.body.dataset.mapStaffState = 'checking'; submit.disabled = true;
  entryMode('checking');
  function isMapRequest(input) {
    let url; try { url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url, location.href); } catch { return false; }
    if (url.origin !== location.origin) return false;
    return /^\/api\/map-phase2b\/(?!auth(?:\/|$)|admin(?:\/|$))/.test(url.pathname)
      || /^\/api\/(?:fixed-dispatch(?:\/customer-search)?|monthly-dispatch-summary|monthly-dispatch-route|vehicle-driver-master|mobile\/customer-search|daily-route|status|delivery-admin\/status)\/?$/.test(url.pathname)
      || /^\/(?:vehicle-data|new-area-data|admin-features)\.js$/.test(url.pathname);
  }
  function status() {
    salesMenu();
    const unknown = document.body.dataset.mapStaffState === 'checking';
    const button = document.querySelector('#staffLogout');
    if (button) { button.textContent = session ? '직원 로그아웃' : unknown ? '연결 재확인' : '직원 로그인'; button.onclick = session ? logout : unknown ? () => void check() : () => account.focus(); }
  }
  function deadline(value) {
    if (!session || value?.authenticated !== true) return;
    const expiresAt = Number(value.expiresAt), idleExpiresAt = Number(value.idleExpiresAt);
    if (!Number.isFinite(expiresAt) || !Number.isFinite(idleExpiresAt)) return;
    session = { authenticated: true, expiresAt, idleExpiresAt };
    clearTimeout(timer);
    // Server deadlines include activity from other tabs of this same session.
    const end = Math.min(expiresAt, idleExpiresAt);
    timer = setTimeout(() => expire('직원 인증이 만료되었습니다. 다시 로그인해 주세요.'), Math.max(0, end - Date.now()));
  }
  function observe(response) {
    if (!session) return;
    const expiresAt = Number(response.headers.get('x-staff-expires-at'));
    const idleExpiresAt = Number(response.headers.get('x-staff-idle-expires-at'));
    if (expiresAt && idleExpiresAt) deadline({ authenticated: true, expiresAt, idleExpiresAt });
  }
  function revoke(text, unknown = false) {
    salesGrant(null);
    epoch++; session = null; clearTimeout(timer); clearTimeout(recoveryTimer); password.value = '';
    initialSnapshot?.controller.abort(); initialSnapshot = null;
    for (const controller of requests) controller.abort(); requests.clear();
    delete window.VEHICLE_AREA_DATA;
    document.body.dataset.mapStaffState = unknown ? 'checking' : 'signed-out'; entry.hidden = false; submit.disabled = unknown;
    entryMode(unknown?'checking':'signed-out');
    account.disabled = unknown; password.disabled = unknown;
    message.textContent = text || '직원 로그인 후 지도를 사용할 수 있습니다.'; status();
    window.MapStaff?.clear();
    window.dispatchEvent(new CustomEvent('map-staff-signed-out'));
    window.dispatchEvent(new CustomEvent('map-navigation-logout'));
    return Promise.allSettled([...purges].map(purge => Promise.resolve().then(purge)));
  }
  async function unavailable(error, retryOnce = true) {
    const serverUnavailable=error?.status>=500;
    const pending=revoke(serverUnavailable?'서버에서 직원 로그인 상태를 확인하지 못했습니다.':'연결이 지연되어 직원 로그인 상태를 확인하지 못했습니다.',true);
    const owner=epoch;
    await pending;
    if(owner!==epoch||logoutRequired)return;
    form.querySelector('h1').textContent='직원 로그인 연결 지연';
    const retry=document.createElement('button');retry.type='button';retry.textContent='연결 재확인';
    const recheck=()=>{clearTimeout(recoveryTimer);retry.disabled=true;void check({retryOnce:false});};
    retry.onclick=recheck;message.append(retry);
    if(retryOnce&&navigator.onLine!==false&&(serverUnavailable||!error?.status))
      recoveryTimer=setTimeout(()=>{if(owner===epoch&&!logoutRequired)recheck();},2500+Math.floor(Math.random()*1000));
  }
  async function auth(path, options = {}) {
    const controller = new AbortController(), timeout = setTimeout(() => controller.abort(), ['login','logout'].includes(path)?60000:10000);
    try {
      const response = await rawFetch('/api/map-phase2b/auth/' + path, { cache: 'no-store', credentials: 'same-origin',
        ...options, signal: controller.signal, headers: { 'content-type': 'application/json', ...options.headers } });
      let value;
      try { value = await response.json(); }
      catch { throw Object.assign(Error('STAFF_AUTH_RESPONSE_INVALID'), { status: response.status }); }
      if (!response.ok) throw Object.assign(Error('STAFF_AUTH_FAILED'), { status: response.status, code: typeof value?.error === 'string' ? value.error : '' });
      return value;
    } catch (error) {
      if (controller.signal.aborted) throw Object.assign(Error('STAFF_AUTH_TIMEOUT'), {status:408});
      throw error;
    } finally { clearTimeout(timeout); }
  }
  function confirmSession(activity = false) {
    // This promise covers only the status request, never the map bootstrap.
    // A map401 during bootstrap must not await its own enclosing check().
    if (confirming && confirmingOwner===epoch) return confirming;
    const owner=epoch;confirmingOwner=owner;
    const request = () => auth('session', activity ? {headers:{'x-map-staff-activity':'1'}} : {});
    confirming=request().catch(async error=>{
      const interrupted=error?.name==='TypeError' && !error.status && navigator.onLine!==false;
      if(!primary||owner!==epoch||logoutRequired||(!interrupted&&![408,500,502,503,504].includes(error.status)))throw error;
      // 서버 저장 응답을 잃어도 활동 기록 쓰기를 반복하지 않는다. 확인 전 업무 화면을 숨긴다.
      const previous = session;
      const covered = previous && document.body.dataset.mapStaffState === 'authenticated';
      if (covered) {
        document.body.dataset.mapStaffState='checking';
        entryMode('checking');
        message.textContent='직원 인증을 다시 확인하고 있습니다.';
        entry.hidden=false;
      }
      await new Promise(resolve=>setTimeout(resolve,400));
      if(owner!==epoch||logoutRequired)throw error;
      // 활동 갱신의 저장 결과가 불명확해도 재시도는 현재 유효기간을 새로 읽기만 한다.
      const result = await auth('session');
      if (covered && owner===epoch && !logoutRequired && result?.authenticated===true) {
        if (!session || result.expiresAt !== previous.expiresAt ||
            !Number.isSafeInteger(result.expiresAt) || !Number.isSafeInteger(result.idleExpiresAt) ||
            Math.min(result.expiresAt,result.idleExpiresAt)<=Date.now())
          throw Object.assign(Error('STAFF_SESSION_RECHECK_INVALID'), {status:401});
        entry.hidden=true;
        document.body.dataset.mapStaffState='authenticated';
      }
      return result;
    }).finally(()=>{if(confirmingOwner===owner)confirming=null;});
    return confirming;
  }
  async function loadData(owner) {
    const optional=document.documentElement.dataset.referenceDataOptional==='true';
    const current=()=>{if(owner!==epoch||!session)throw new DOMException('Session changed','AbortError');};
    function missing(){
      current();window.VEHICLE_AREA_DATA=null;document.body.dataset.mapReferenceDataState='unconfirmed';
      let notice=document.getElementById('mapReferenceDataNotice');
      if(!notice){notice=document.createElement('p');notice.id='mapReferenceDataNotice';notice.setAttribute('role','status');(document.getElementById('approvedSiteHeader')||document.body).prepend(notice);}
      notice.textContent='기준자료 일부 미연결 · 저장 매장 조회 가능';
    }
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),optional?3000:10000);
    requests.add(controller);
    try{
      const response=await window.fetch('/vehicle-data.js',{credentials:'same-origin',cache:'no-store',signal:controller.signal});
      current();
      if(optional&&[401,403,404,503].includes(response.status)){await response.body?.cancel();missing();return;}
      if(!response.ok)throw Error('MAP_DATA_UNAVAILABLE');
      const text=await response.text();current();
      const match=text.match(/^\s*window\.VEHICLE_AREA_DATA\s*=\s*([\s\S]*?);?\s*$/);
      if(!match)throw Error('MAP_DATA_UNAVAILABLE');
      window.VEHICLE_AREA_DATA=JSON.parse(match[1]);
      document.body.dataset.mapReferenceDataState='ready';
    }catch(error){
      current();
      if(optional){missing();return;}
      throw error;
    }finally{clearTimeout(timer);requests.delete(controller);}
  }
  function primeMapStartup(owner, beforeSession = false) {
    if (initialSnapshot?.owner === owner) return;
    const controller = new AbortController(), started = performance.now();
    const request = { owner, controller, beforeSession, started };
    initialSnapshot = request;
    requests.add(controller);
    request.timer = setTimeout(() => {
      if (initialSnapshot === request) initialSnapshot = null;
      controller.abort();
    }, 22000);
    controller.signal.addEventListener('abort', () => {
      clearTimeout(request.timer);
      requests.delete(controller);
    }, { once: true });
    // The startup endpoint still verifies the employee session before reading or returning data.
    const fetchStartup = beforeSession ? rawFetch : window.fetch;
    request.response = fetchStartup('/api/map-phase2b/private/map-startup', {
      cache: 'no-store', credentials: 'same-origin', priority: 'high', signal: controller.signal,
      headers: primary ? {'X-Opsmap-Operating-Startup':'1'} : undefined
    }).catch(() => null);
  }
  async function takeInitialSnapshot(signal) {
    const request = initialSnapshot;
    if (!request || request.owner !== epoch || !session) return null;
    initialSnapshot = null;
    const cancel = () => request.controller.abort();
    if (signal.aborted) cancel();
    else signal.addEventListener('abort', cancel, { once: true });
    try {
      const response = await request.response;
      if (!response || request.owner !== epoch || !session || signal.aborted ||
          (request.beforeSession && !response.ok)) {
        cancel();
        return null;
      }
      const json = await response.json().catch(error => {
        if (response.ok) throw error;
        return {};
      });
      return !signal.aborted && request.owner === epoch && session
        ? { response, json, ms: Math.round(performance.now() - request.started) } : null;
    } catch {
      return null;
    } finally {
      clearTimeout(request.timer);
      requests.delete(request.controller);
      signal.removeEventListener('abort', cancel);
    }
  }
  async function bootstrap(owner) {
    if (stage) primeMapStartup(owner);
    if (document.documentElement.dataset.referenceDataOptional === 'true') {
      performance.mark('opsmap-sdk-request');
      void window.KakaoMapsAdapter?.ready().catch(() => {});
    }
    const placeholders = document.querySelectorAll('script[type="application/x-map-staff"]');
    for (const placeholder of placeholders) {
      const src = placeholder.dataset.src;
      if (!src || placeholder.dataset.loaded === '1' || preloadedScripts.has(src)) continue;
      const preload = document.createElement('link');
      preload.rel = placeholder.dataset.module === '1' ? 'modulepreload' : 'preload';
      if (preload.rel === 'preload') preload.as = 'script';
      preload.href = src;
      preloadedScripts.add(src);
      document.head.append(preload);
    }
    // Fetch static dependencies in parallel while retaining their execution order.
    if(!stage)await loadData(owner);
    if (!booted) {
      for (const placeholder of placeholders) {
        if (placeholder.dataset.loaded === '1') continue;
        if (owner !== epoch || !session) throw new DOMException('Session changed', 'AbortError');
        const script = document.createElement('script');
        if (placeholder.dataset.module === '1') script.type = 'module';
        if (placeholder.dataset.src) {
          await new Promise((resolve, reject) => {
            script.onload = resolve; script.onerror = () => reject(Error('MAP_UI_UNAVAILABLE'));
            script.src = placeholder.dataset.src; document.body.append(script);
          });
        } else { script.textContent = placeholder.textContent; document.body.append(script); }
        placeholder.dataset.loaded = '1';
      }
      booted = true;
    } else window.dispatchEvent(new CustomEvent('map-staff-authenticated'));
    if (owner !== epoch || !session) throw new DOMException('Session changed', 'AbortError');
    entry.hidden = true; document.body.dataset.mapStaffState = 'authenticated'; status();
    performance.mark('opsmap-staff-ready');
    window.dispatchEvent(new Event('map-staff-ready'));
  }
  async function accept(value) {
    if (value?.authenticated !== true) { await revoke('직원 로그인 후 지도를 사용할 수 있습니다.'); return false; }
    performance.mark('opsmap-staff-verified');
    session = value; lastActivityCheck = Date.now(); account.disabled = false; password.disabled = false; deadline(value);
    salesGrant(value);
    const owner = epoch; document.body.dataset.mapStaffState = 'loading'; message.textContent = '지도 불러오는 중…';
    entryMode('loading');
    const attempt = booting = bootstrap(owner);
    try { await attempt; return true; }
    catch (error) {
      if (owner === epoch && error.name !== 'AbortError') { message.textContent = '지도를 불러오지 못했습니다. 새로고침 후 다시 확인해 주세요.'; submit.disabled = true; }
      return false;
    } finally { if (booting === attempt) booting = null; }
  }
  async function check({activity = false, retryOnce = true} = {}) {
    if (logoutRequired || loggingIn) return null;
    if (checking && checkingOwner===epoch) return checking;
    const owner = epoch;
    checkingOwner=owner;
    checking = (async () => {
      try {
        const value = await confirmSession(activity);
        if (owner !== epoch || loggingIn) return null;
        if (!value.authenticated) { await revoke(value.reason === 'SESSION_UNAVAILABLE' ? '서버 재시작 또는 세션 종료로 다시 로그인이 필요합니다.' : '직원 로그인 후 지도를 사용할 수 있습니다.'); return null; }
        if (session) { deadline(value); salesGrant(value); return session; }
        await accept(value); return session;
      } catch (error) {
        if (owner === epoch && !loggingIn) await unavailable(error,retryOnce);
        return null;
      } finally { if(checkingOwner===owner)checking = null; }
    })();
    return checking;
  }
  function signOut(text) {
    if (signingOut) return signingOut;
    logoutRequired = true;
    let pending;
    try { pending = revoke(text); }
    catch { session=null;epoch++;password.value='';document.body.dataset.mapStaffState='signed-out';entry.hidden=false;entryMode('signed-out');pending=Promise.resolve(); }
    const owner = epoch; submit.disabled = true;
    broadcastState('logout-pending');
    signingOut = (async () => {
      try {
        await auth('logout', { method: 'POST', body: '{}' }); await pending;
        if (owner === epoch) { logoutRequired = false; submit.disabled = false; broadcastState('session-changed'); }
      } catch {
        if (owner === epoch) { message.textContent = '화면 정보는 지웠지만 서버 로그아웃을 확인하지 못했습니다. 로그아웃을 다시 시도해 주세요.'; submit.disabled = true;
          const retry = document.createElement('button'); retry.type = 'button'; retry.textContent = '로그아웃 재시도'; retry.onclick = () => { retry.remove(); void signOut(text); }; message.append(retry); }
        await pending;
      } finally { signingOut = null; }
    })();
    return signingOut;
  }
  // An availability/source error never sends an employee logout request.
  const expire = () => { salesGrant(null); return check(); };
  const logout = () => signOut('로그아웃되었습니다.');
  window.fetch = async (input, options = {}) => {
    if (!isMapRequest(input)) return rawFetch(input, options);
    if (!session || document.body.dataset.mapStaffState==='checking') throw Object.assign(Error('STAFF_LOGIN_REQUIRED'), { status: 401 });
    const owner = epoch, controller = new AbortController(), signal = options.signal || (input instanceof Request ? input.signal : null);
    const abort = () => controller.abort(); signal?.addEventListener('abort', abort, { once: true }); if (signal?.aborted) controller.abort();
    requests.add(controller); let handedOff = false;
    const current = () => { if (owner !== epoch || !session) throw new DOMException('Session changed', 'AbortError'); };
    const cleanup = () => { requests.delete(controller); signal?.removeEventListener('abort', abort); };
    try {
      const response = await rawFetch(input, { ...options, signal: controller.signal });
      if (owner !== epoch || !session) { void response.body?.cancel().catch(() => {}); throw new DOMException('Session changed', 'AbortError'); }
      if (response.status === 401) {
        let verified;
        try { verified = await confirmSession(); }
        catch (error) { if(owner===epoch)await unavailable(error); }
        if(owner===epoch&&verified?.authenticated===false)await revoke(verified.reason==='SESSION_UNAVAILABLE'?'서버 재시작 또는 세션 종료로 다시 로그인이 필요합니다.':'직원 인증이 만료되었습니다. 다시 로그인해 주세요.');
        if (!verified?.authenticated || owner !== epoch || !session) { void response.body?.cancel().catch(() => {}); throw Object.assign(Error('STAFF_LOGIN_REQUIRED'), { status: 401 }); }
        deadline(verified); salesGrant(verified);
        // Staff session is valid: preserve the original source/permission response.
      }
      observe(response);
      if (!response.body) return response;
      const reader = response.body.getReader();
      const body = new ReadableStream({
        async pull(stream) {
          try {
            current(); const value = await reader.read(); current();
            if (value.done) { stream.close(); reader.releaseLock(); cleanup(); }
            else stream.enqueue(value.value);
          } catch (error) { stream.error(error); void reader.cancel().catch(() => {}); cleanup(); }
        },
        cancel(reason) { cleanup(); return reader.cancel(reason); }
      });
      const guarded = new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
      for (const method of ['json', 'text', 'blob', 'arrayBuffer', 'formData', 'bytes']) {
        if (typeof guarded[method] !== 'function') continue;
        const consume = guarded[method].bind(guarded);
        guarded[method] = async (...args) => { current(); const value = await consume(...args); current(); return value; };
      }
      handedOff = true; return guarded;
    } finally { if (!handedOff) cleanup(); }
  };
  form.addEventListener('submit', async event => {
    event.preventDefault(); if (submit.disabled || booting || logoutRequired) return;
    submit.disabled = true; loggingIn = true; const owner = ++epoch;
    initialSnapshot?.controller.abort(); initialSnapshot = null;
    message.textContent = '직원 인증을 확인하고 있습니다.';
    let body = JSON.stringify({ id: account.value, password: password.value }); password.value = '';
    try {
      const value = await auth('login', { method: 'POST', body }); body = '';
      if (owner !== epoch) return;
      if (value?.authenticated === true) broadcastState('session-changed');
      await accept(value);
    } catch (error) {
      if (owner !== epoch) return;
      message.textContent = error.status === 401 && error.code === 'LOGIN_FAILED' ? '로그인하지 못했습니다. 아이디와 비밀번호를 확인해 주세요.'
        : error.status === 429 ? '로그인 요청이 일시 제한되었습니다. 잠시 후 다시 시도해 주세요.'
        : error.code === 'STAFF_AUTH_NOT_CONFIGURED' ? '직원 로그인 설정이 필요합니다.'
          : error.status === 403 && error.code === 'ORIGIN_REJECTED' ? '현재 접속 주소에서 로그인을 허용하지 않습니다. 직원용 지도 주소를 확인해 주세요.'
          : error.status >= 500 ? '로그인 서비스에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.'
            : '로그인 응답을 확인하지 못했습니다. 연결 상태를 확인한 후 다시 시도해 주세요.';
    } finally {
      loggingIn = false; body = ''; password.value = '';
      if (recheckAfterLogin) {
        recheckAfterLogin = false;
        if (!logoutRequired) void check();
      } else if (!session && !logoutRequired) submit.disabled = false;
    }
  });
  for (const name of ['pointerdown', 'keydown', 'wheel', 'touchstart']) document.addEventListener(name, event => {
    if (session && event.isTrusted && Date.now()-lastActivityCheck>=ACTIVITY_THROTTLE_MS) { lastActivityCheck=Date.now();void check({activity:true}); }
  }, { passive: true, capture: true });
  function otherTab(state) {
    if (state === 'logout-pending') { logoutRequired=true;void revoke('다른 탭에서 로그아웃 중입니다.');submit.disabled=true;return; }
    if (state !== 'session-changed' && state !== 'logout') return;
    salesGrant(null);
    if (signingOut) return;
    logoutRequired=false;
    if (loggingIn) {
      // Discard the overlapping login response, including its menu grant.
      // Recheck the settled session after the login or its bootstrap unwinds.
      recheckAfterLogin=true;
      void revoke('직원 로그인 상태를 확인하고 있습니다.',true);
      return;
    }
    // Revoke old scope and invalidate in-flight checks before reading a new cookie.
    if (session || checking) void revoke('직원 로그인 상태를 확인하고 있습니다.',true);
    void check();
  }
  channel?.addEventListener('message', event => otherTab(event.data));
  window.addEventListener('storage', event => {
    if (event.key === sessionEventKey && event.newValue) otherTab(event.newValue.split(':')[0]);
  });
  window.addEventListener('pagehide',()=>salesGrant(null));
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) salesGrant(null);
    else if (!logoutRequired) void check();
  });
  window.addEventListener('online', () => { if (!logoutRequired) void check(); });
  window.addEventListener('pageshow', event => { if (event.persisted) void check(); });
  window.MapStaffEntry = Object.freeze({ check, logout, expire, observe, status, takeInitialSnapshot,
    session: () => session && { ...session }, registerPurge: purge => { purges.add(purge); return () => purges.delete(purge); } });
  function start() {
    if (primary && !session && !logoutRequired) primeMapStartup(epoch, true);
    void check();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true }); else start();
})();
