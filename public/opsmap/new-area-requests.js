(function (root) {
  'use strict';
  const failure = code => Object.assign(new Error(code), { code });
  const customerCode = /^[A-Z]\d{3,}$/;
  const parcelNumber = /^\d{10}[12](?!0000)\d{8}$/;
  const archiveView = () => root.location?.origin==='https://freshon-admin-stage-preview-template.onrender.com' ||
    root.location?.origin==='https://freshon-admin-1.onrender.com'&&root.document?.documentElement?.dataset?.opsmapArchive==='primary';
  const lookupIdentity = value => String(value ?? '').normalize('NFKC').trim().toUpperCase();
  // Search identity is separate from the unchanged X/Y cells and address hash.
  function addressQueries(address, variants = root.Phase2bUi.addressVariants, {historicCatalog = false} = {}) {
    const normalized = String(address || '').normalize('NFKC').replace(/\s+/g, ' ').trim();
    const [primary=''] = variants(normalized);
    if(/[()[\]]/.test(primary)||!/(?:대로|로|길|동\d+가|동|읍|면|리|가)\s+(?:(?:산|지하)\s*)?\d+(?:-\d+)?$/.test(primary))return [];
    let query = primary;
    // Official search aliases only; the original address and its identity are untouched.
    // https://www.incheon.go.kr/IC01070101 (2026-07-01 administrative reorganization)
    const districtHints=[['제물포구','송림동','동구'],['영종구','운남동','중구'],['검단구',historicCatalog?'(?:당하동|원당동)':'당하동','서구']];
    for(const [current,dong,previous] of districtHints){
      if(new RegExp('(?:^|[\\s(,])'+dong+'(?=[\\s),]|$)').test(normalized))query=query.replace(new RegExp('^인천(?:광역시|시)?\\s+'+current+'(?=\\s)'), '인천광역시 '+previous);
    }
    // https://www.hscity.go.kr/manse/index.do ; https://www.hscity.go.kr/www/user/bbs/BD_selectBbs.do?q_bbsCode=1051&q_bbscttSn=20260506132845387
    query=query.replace(/^((?:경기도|경기)\s+화성시)\s+(?:만세구|효행구|병점구|동탄구)\s+/, '$1 ');
    // Law 21446 (2026-07-01), Jeonnam Education Office official copy:
    // https://www.jne.go.kr/upload/open/na/bbs_297/ntt_5170418/doc_3519ab36-5a2c-41ed-a852-2eb33fc1588f1773a1213b74675.pdf
    const formerJeonnam=historicCatalog?'순천시|광양시|목포시|강진군|고흥군':'순천시|광양시|강진군';
    query=query.replace(new RegExp('^전남광주통합특별시\\s+(?=(?:'+formerJeonnam+')\\s)'),'전라남도 ');
    if(/(?:^|[\s(,])용봉동(?=[\s),]|$)/.test(normalized))query=query.replace(/^전남광주통합특별시\s+북구(?=\s)/,'광주광역시 북구');
    // Equivalent province spellings already share an official index key.
    // Reserve the second query for a scoped administrative boundary change.
    return query !== primary ? [primary,query] : [primary];
  }
  function decisionAddressInput(value) {
    const text=String(value||'').normalize('NFKC').replace(/\s+/g,' ').trim()
      // Punctuation between a road and its number, or before clearly separated suite text.
      .replace(/(대로|로|길),\s+(?=\d+(?:-\d+)?(?:\s|$))/,'$1 ')
      .replace(/((?:대로|로|길)\s+\d+(?:-\d+)?)\.\s+(?=[가-힣A-Za-z]|\d+\s*(?:호|층|동))/, '$1, ')
      .replace(/^([가-힣]+)틀별자치([도시])(?=\s)/,'$1특별자치$2');
    const parse=root.Phase2bUi.parseAddress;
    const parsed=parse(text);
    if(parsed.base){
      const region=root.MapVehiclePickerRegions?.addressRegionParts;
      const canonical=region?.(parsed.base,{inferProvince:true});
      return canonical&&!region(parsed.base)?canonical.region.split(' ')[0]+' '+text:text;
    }
    // A shop's unit identifiers sometimes look like a second lot number.
    // Strip only a clearly marked suite after a complete road/building address.
    const suite=text.match(/^(.+?),\s*((?:제)?(?:상가|근생)[가-힣0-9]*동\s+\d.*)$/);
    return suite&&parse(suite[1]).kind==='road'?suite[1]:text;
  }
  function decisionAddressQueries(address,variants) {
    return addressQueries(decisionAddressInput(address),variants,{historicCatalog:true});
  }
  function canSupplementDecisionAddress(evidence) {
    if(!evidence||evidence.error)return false;
    return evidence.status==='ADDRESS_NOT_MATCHED'&&evidence.state==='SOURCE_NOT_COVERED'||
      evidence.status==='STORED_COORDINATE_UNVERIFIED'&&evidence.externalEligible===true||
      ['OFFICIAL_COORDINATE_UNVERIFIED','OFFICIAL_ADDRESS_REVIEW_REQUIRED'].includes(evidence.status)&&
        Boolean(evidence.officialRoad||evidence.officialLot);
  }

  function addressQuery(address, variants) { return addressQueries(address,variants)[0] || ''; }
  function parseAreaInput(text, parse = root.MapPeriodUi.parseAreaInput) {
    return parse(text).map(row => {
      const key = lookupIdentity(row.address);
      const parsed = root.Phase2bUi.parseAddress(decisionAddressInput(row.originalAddress));
      const inputKind = row.inputAmbiguous ? 'AMBIGUOUS' : customerCode.test(key) ? 'CUSTOMER_CODE' :
        parcelNumber.test(key) ? 'PARCEL_NUMBER' : parsed.kind ? parsed.kind.toUpperCase() : 'UNPARSED';
      return {...row,inputKind,lookupAddress:parsed.base,detailAddress:parsed.details,addressAnnotations:parsed.annotations};
    });
  }
  function batchAddressQueries(rows, variants) {
    const unique = new Map();
    const indexes = rows.map(row => {
      if (row.inputAmbiguous) return -1;
      const code = lookupIdentity(row.address);
      const queries = customerCode.test(code) || parcelNumber.test(code) ? [code] : decisionAddressQueries(row.address,variants);
      if (!queries.length || queries.some(query=>query.length>200)) return -1;
      const key = JSON.stringify(queries.map(addressKey));
      if (!unique.has(key)) unique.set(key, {index:unique.size, queries});
      return unique.get(key).index;
    });
    return { inputs:[...unique.values()].map(item=>item.queries), indexes };
  }
  function addressFailureHint(address, variants) {
    const base = addressQuery(address, variants);
    if (!base) return '시·군·구와 도로명 주소 또는 지번을 확인해 주세요.';
    const type = /(?:대로|로|길)\s+(?:지하\s*)?\d+(?:-\d+)?$/.test(base) ? '도로명과 건물번호' : '법정동·리와 지번';
    return /(?:^|\s)[가-힣]+[시군구]\s/.test(base)
      ? `${type}, 시·군·구 표기를 확인해 주세요.` : `지역이 빠진 주소입니다. 시·군·구를 포함해 ${type} 표기를 확인해 주세요.`;
  }
  function stopsExternal(error) {
    return /^(?:KAKAO_|GEOCODE_(?:DAILY_LIMIT|AUTOMATICALLY_BLOCKED|LEDGER_|DURABLE_|SESSION_|ORIGIN_)|GEOCODING_DISABLED|TARGET_APP_)/.test(error?.code || '');
  }
  function addressProviderUnavailable(error) {
    return /^(?:KAKAO_(?:TIMEOUT|NETWORK_FAILED)|GEOCODE_RETRY_COOLDOWN|GEOCODER_TIMEOUT)$/.test(error?.code || '');
  }
  function storedAddressConflict(error) {
    return (error?.status ?? error?.httpStatus) === 409 &&
      (error.code ?? error.error) === 'STAGE_BATCH_GENERATION_CHANGED';
  }
  function storedAddressUnavailable(error) {
    return (error?.status ?? error?.httpStatus) === 503 &&
      ['STAGE_BATCH_UNAVAILABLE','PHASE2B_SNAPSHOT_RESTORING'].includes(error.code ?? error.error);
  }
  function createBatchAddressLookup({signal, lookup, enabled, serial=false}) {
    const requests = new Map();
    const next = [];
    let inFlight = 0, stopped;
    function assertEnabled() {
      if (signal?.aborted) throw signal.reason;
      if (stopped) throw stopped;
      if (!enabled()) throw failure('GEOCODING_DISABLED');
    }
    function drain() {
      if (inFlight >= (serial?1:2) || !next.length) return;
      const {address, queries, resolve, reject} = next.shift();
      inFlight++;
      // Overlap two staff/ledger round trips; the REST service still admits
      // provider requests one at a time.
      Promise.resolve().then(async () => {
        assertEnabled();
        try { return await lookup(address, signal, queries, assertEnabled); }
        catch (error) {
          if (addressProviderUnavailable(error)||stopsExternal(error)||
              [401,403,429].includes(error?.status)||[401,403,429].includes(error?.providerHttp)) stopped??=error;
          throw error;
        }
      }).then(resolve,reject).finally(() => { inFlight--; drain(); });
    }
    return (address, queries) => {
      const key = JSON.stringify(queries.map(addressKey));
      if (!requests.has(key)) {
        requests.set(key, new Promise((resolve,reject) => next.push({address,queries,resolve,reject})));
        drain();
      }
      return requests.get(key);
    };
  }
  function outcome(error) { return error?.code === 'GEOCODE_DAILY_LIMIT' ? 'LIMIT' : ['GEOCODE_AUTOMATICALLY_BLOCKED','NEW_AREA_ROW_TIMEOUT','REQUEST_TIMEOUT','GEOCODER_TIMEOUT'].includes(error?.code)||/^GEOCODER_(?:MULTIPLE_CANDIDATES|RESULT_TRUNCATED|ADDRESS_MISMATCH)$/.test(error?.code||'') ? 'DEFERRED' : 'FAILED'; }
  function lookup(geocoder, query, { signal, mode, onTiming, timeout = geocoder?.serverProxy?45000:7000 } = {}) {
    return new Promise((resolve, reject) => {
      let settled = false, timer;
      const finish = (error, rows) => {
        if (settled) return;
        settled = true; clearTimeout(timer); signal?.removeEventListener('abort', abort);
        error ? reject(error) : resolve(rows);
      };
      const abort = () => finish(Object.assign(failure('CANCELLED'), { name: 'AbortError', silent: true }));
      if (signal?.aborted) return abort();
      if (!geocoder?.addressSearch) return finish(failure('GEOCODER_UNAVAILABLE'));
      signal?.addEventListener('abort', abort, { once: true });
      timer = setTimeout(() => finish(failure('GEOCODER_TIMEOUT')), timeout);
      try {
        geocoder.addressSearch(query, (rows, status, meta) => {
          if(!settled&&meta)onTiming?.(meta);
          const problem=code=>Object.assign(failure(code),{status:meta?.status??meta?.httpStatus,httpStatus:meta?.httpStatus??meta?.status,providerHttp:Number.isInteger(meta?.providerHttp)?meta.providerHttp:null});
          if (status === 'ZERO_RESULT') {
            if (mode==='official' && meta?.resolution?.kind==='MANUAL') return finish(null,{rows:[],resolution:meta.resolution});
            const reasons={MULTIPLE_CANDIDATES:'GEOCODER_MULTIPLE_CANDIDATES',TRUNCATED:'GEOCODER_RESULT_TRUNCATED',ADDRESS_OR_COORDINATE_MISMATCH:'GEOCODER_ADDRESS_MISMATCH',INVALID_RESPONSE:'GEOCODER_INVALID_RESPONSE'};
            return reasons[meta?.resolution?.kind]?finish(problem(reasons[meta.resolution.kind])):finish(null, Object.defineProperty([], 'zeroResult', { value:true }));
          }
          if (status !== 'OK' || !Array.isArray(rows)) return finish(problem(/^[A-Z_]+$/.test(meta?.code || '')?meta.code:/^GEOCODE_(?:DAILY_LIMIT|SESSION_EXPIRED|ORIGIN_REJECTED|AUTOMATICALLY_BLOCKED)$/.test(status)?status:'GEOCODER_FAILED'));
          const valid = row => row && row.x != null && row.y != null && String(row.x).trim() !== '' && String(row.y).trim() !== ''
            && Number.isFinite(Number(row.x)) && Number.isFinite(Number(row.y)) && Math.abs(Number(row.x)) <= 180 && Math.abs(Number(row.y)) <= 90;
          if (!rows.every(valid)) return finish(failure('GEOCODER_INVALID_COORDINATES'));
          finish(null, mode?{rows,resolution:meta?.resolution}:rows);
        }, { signal, mode });
      } catch { finish(failure('GEOCODER_FAILED')); }
    });
  }
  function message(error) {
    if(error?.status===401)return '직원 로그인이 필요합니다';
    if(error?.status===403)return '주소 조회 권한을 확인해 주세요';
    if(error?.status===409)return '지도 자료가 바뀌었습니다 · 새로고침 후 다시 조회해 주세요';
    return ({ GEOCODE_DAILY_LIMIT: '일일 주소 조회 한도 대기', GEOCODE_AUTOMATICALLY_BLOCKED: '주소 조회 차단 · 보류',
      NEW_AREA_ROW_TIMEOUT: '주소 응답 지연 · 다시 조회 필요', REQUEST_TIMEOUT: '고객 주소 응답 지연 · 다시 조회 필요',
      GEOCODE_QUERY_INVALID: '주소·상호 검색어를 확인해 주세요',
      GEOCODING_DISABLED:'외부 주소 검색 비활성',TARGET_APP_FREE_QUOTA_UNVERIFIED:'외부 주소 검색 무료 한도 미확인',
      TARGET_APP_KEYWORD_FREE_QUOTA_UNVERIFIED:'외부 상호 검색 무료 한도 미확인',DIAGNOSTIC_REQUIRED:'외부 주소 검색 연결 미확인',
      GEOCODE_DURABLE_LEDGER_REQUIRED:'외부 검색 사용 원장 미연결',GEOCODE_RETRY_COOLDOWN:'외부 검색 응답 대기 · 잠시 후 재시도', GEOCODER_UNAVAILABLE: '주소 조회 서비스 미연결', GEOCODER_TIMEOUT: '주소 조회 시간 초과',
      STAGE_BATCH_UNAVAILABLE:'저장 주소 자료 조회 실패 · 다시 시도해 주세요',PHASE2B_SNAPSHOT_RESTORING:'저장 매장 자료 확인 중',
      KAKAO_TIMEOUT:'외부 주소 조회 시간 초과',KAKAO_NETWORK_FAILED:'외부 주소 조회 연결 실패',
      GEOCODER_FAILED: '주소 조회 오류', GEOCODER_INVALID_COORDINATES: '주소 좌표 응답 오류',
      GEOCODE_SESSION_EXPIRED:'직원 인증이 만료되었습니다',GEOCODE_ORIGIN_REJECTED:'주소 조회 권한 확인 필요',
      GEOCODER_MULTIPLE_CANDIDATES:'주소 후보 복수 · 선택 필요',GEOCODER_RESULT_TRUNCATED:'주소 범위 확인 필요',
      GEOCODER_ADDRESS_MISMATCH:'원본 주소와 위치 불일치',GEOCODER_INVALID_RESPONSE:'주소 응답 형식 확인 필요' })[error?.code] || '주소 조회 실패';
  }
  function singleStoredLocation(rows) {
    if (!Array.isArray(rows) || !rows.length) return null;
    const first=rows[0];
    if (!rows.every(row=>typeof row.lat==='number'&&typeof row.lng==='number'&&Number.isFinite(row.lat)&&Number.isFinite(row.lng)&&row.lat===first.lat&&row.lng===first.lng)) return {candidates:rows};
    return {...first,coordinateReferenceCustomers:[...new Set(rows.map(row=>row.customerCode).filter(Boolean))]};
  }
  const flights = new Map(), retained = new Map(), temporary = new Map();
  let addressEpoch = 0;
  let addressGeneration;
  let storedBatch;
  const addressKey = value => String(value || '').normalize('NFKC').toLowerCase().replace(/\s+/g,' ').trim();
  function remember(cache,key,value) {
    if (cache.size >= 64) cache.delete(cache.keys().next().value);
    cache.set(key,value);
  }
  function staffSessionExpiry() {
    const session=root.MapStaffEntry?.session?.();
    return session?.authenticated && Date.now()<Math.min(session.expiresAt,session.idleExpiresAt) ? session.expiresAt : null;
  }
  // 단건 조회보다 판단용 캐시가 먼저 열리는 경우에도 같은 세대를 공유한다.
  function ensureAddressGeneration(generation) {
    if(addressGeneration===generation)return;
    resetStageAddress();
    addressGeneration=generation;
  }
  function stageStoredAddressCache(generation, version) {
    const sessionExpiry = staffSessionExpiry();
    if (!archiveView() ||
        !sessionExpiry || !/^[a-f0-9]{64}$/.test(generation || '')) return null;
    ensureAddressGeneration(generation);
    if (storedBatch?.generation !== generation || storedBatch.version !== version || storedBatch.sessionExpiry !== sessionExpiry) {
      storedBatch = {generation,version,sessionExpiry,entries:new Map()};
    }
    const scope = storedBatch, entries = scope.entries;
    const active = () => storedBatch === scope && staffSessionExpiry() === sessionExpiry;
    const key = queries => JSON.stringify(queries.map(addressKey));
    return {
      isCurrent: active,
      get(queries) {
        const lookup = key(queries), previous = entries.get(lookup);
        if (active() && previous?.until > Date.now()) return previous.result;
        entries.delete(lookup);
      },
      set(queries, result) {
        const {lat,lng,coordinateSource} = result?.point || {};
        if (!active() || result?.status !== 'STORED' || coordinateSource !== 'STAGE_PRESERVED_COORDINATE' ||
            !Number.isFinite(lat) || !Number.isFinite(lng) || lat < 33 || lat > 39.5 || lng < 124 || lng > 132) return;
        const lookup = key(queries);
        entries.delete(lookup);
        if (entries.size >= 256) entries.delete(entries.keys().next().value);
        entries.set(lookup,{until:Date.now()+60_000,result:{status:'STORED',point:{lat,lng,coordinateSource}}});
      },
      clear() { if (storedBatch === scope) storedBatch = null; }
    };
  }
  const stageAddressVariants = query => {
    const key=lookupIdentity(query);
    return customerCode.test(key) || parcelNumber.test(key) ? [key] : addressQueries(query,root.Phase2bUi.addressVariants);
  };
  const stageAddressKey = variants => JSON.stringify(variants.map(addressKey));
  function readRetainedAddress(key,sessionExpiry) {
    const saved=retained.get(key);
    if(saved?.expiresAt>Date.now()&&sessionExpiry&&saved.sessionExpiry===sessionExpiry)return saved.result;
    if(saved)retained.delete(key);
  }
  function cachedStageAddress(query,generation) {
    if(addressGeneration!==generation||!/^[a-f0-9]{64}$/.test(generation||''))return null;
    return readRetainedAddress(stageAddressKey(stageAddressVariants(query)),staffSessionExpiry())??null;
  }
  function stageAddress(query,generation,{signal,external,onTiming}={}) {
    if (!archiveView()||signal?.aborted) return Promise.resolve(null);
    const variants=stageAddressVariants(query);
    if (!variants.length) return Promise.resolve(null);
    ensureAddressGeneration(generation);
    const key=stageAddressKey(variants),sessionExpiry=staffSessionExpiry();
    const cached=readRetainedAddress(key,sessionExpiry);
    if(cached&&!(external==='resolve'&&cached.status==='ADDRESS_NOT_MATCHED'))return Promise.resolve(cached);
    const flightKey=external?key+'|'+external:key;
    let flight=flights.get(flightKey);
    if (!flight) {
      const epoch = addressEpoch;
      const controller=new AbortController();
      flight={controller,consumers:0};
      flight.task=fetch('/api/map-phase2b/private/stage-address-evidence',{
        method:'POST', credentials:'same-origin', cache:'no-store',
        signal:AbortSignal.any([controller.signal,AbortSignal.timeout(external==='resolve'?20000:10000)]),
        headers:{'Content-Type':'application/json'},body:JSON.stringify({generation,rows:[variants],includeCustomers:true,...(external?{external}:{})})
      }).then(async response=>{
        const timing=new Map((response.headers?.get?.('Server-Timing')||'').split(',').map(item=>item.trim().split(';dur=')));
        const github=response.headers?.get?.('X-Opsmap-Geocode-Github')?.match(/^(\d+),(\d+)$/);
        let parseMs,payload;
        if(onTiming&&typeof response.text==='function'){
          const body=await response.text();
          const start=performance.now();
          try{payload=JSON.parse(body);}catch{payload=null;}
          parseMs=performance.now()-start;
        }else payload=await response.json().catch(()=>null);
        if(!response.ok)throw Object.assign(failure(payload?.error||'STAGE_BATCH_UNAVAILABLE'),
          {status:response.status,providerHttp:Number.isInteger(payload?.providerHttp)?payload.providerHttp:null});
        const durations={
          officialLookupMs:Number(timing.get('opsmap-address-official')),
          customerLookupMs:Number(timing.get('opsmap-address-customer')),
          registryReadMs:Number(timing.get('opsmap-address-read')),
          serverIndexMs:Number(timing.get('opsmap-address-index')),
          protectedSessionMs:Number(timing.get('session')),
          providerUpstreamMs:Number(timing.get('opsmap-kakao-provider')),
          ledgerReservationMs:Number(timing.get('geocodeLedger')),
          ledgerQueueMs:Number(timing.get('geocodeLedgerQueue')),ledgerReadMs:Number(timing.get('geocodeLedgerRead')),
          ledgerWriteMs:Number(timing.get('geocodeLedgerWrite')),providerQueueMs:Number(timing.get('geocodeProviderQueue')),
          providerHeadersMs:Number(timing.get('geocodeProviderHeaders')),providerBodyMs:Number(timing.get('geocodeProviderBody')),
          addressPermitReady:Number(timing.get('geocodePermitReady')),
          evidenceServerMs:Number(timing.get('total')),
          clientParseMs:parseMs, githubReads:github?Number(github[1]):NaN, githubWrites:github?Number(github[2]):NaN
        };
        if(epoch!==addressEpoch)return null;
        if(payload?.generation!==generation||payload.data?.length!==1)throw failure('STAGE_BATCH_UNAVAILABLE');
        const [result]=payload.data;
        const exact=['STORED','OFFICIAL'].includes(result.status)&&result.point;
        const verifiedMiss=result.status==='ADDRESS_NOT_MATCHED';
        if(generation&&sessionExpiry&&sessionExpiry===staffSessionExpiry()&&!result.external&&(exact||verifiedMiss)){
          // Briefly share an authoritative miss across repeated submissions.
          // Geometry from an external provider never enters this cache.
          remember(retained,key,{result,sessionExpiry,expiresAt:Date.now()+(exact?60_000:2_000)});
        }
        return {result,durations};
      }).finally(()=>{if(flights.get(flightKey)===flight)flights.delete(flightKey);});
      flights.set(flightKey,flight);
    }
    flight.consumers++;
    return new Promise((resolve,reject)=>{
      let released=false;
      const finish=(fn,value)=>{
        if(released)return;
        released=true;signal?.removeEventListener('abort',cancel);
        if(--flight.consumers===0&&flights.get(flightKey)===flight){flights.delete(flightKey);flight.controller.abort();}
        fn(value);
      };
      const cancel=()=>finish(resolve,null);
      signal?.addEventListener('abort',cancel,{once:true});
      flight.task.then(value=>{
        if(!released&&value)onTiming?.(value.durations);
        finish(resolve,value?.result??null);
      },error=>finish(reject,error));
    });
  }
  function rememberTemporary(query,point) {
    if(point?.coordinateSource==='MAP_CLICK_TEMPORARY' && Number.isFinite(point.lat)&&Number.isFinite(point.lng)) {
      remember(temporary,addressKey(query),{lat:point.lat,lng:point.lng,coordinateSource:point.coordinateSource});
    }
  }
  function forgetTemporary(query,point) {
    const key=addressKey(query),saved=temporary.get(key);
    if(point.coordinateSource==='MAP_CLICK_TEMPORARY'&&saved?.lat===point.lat&&saved?.lng===point.lng)temporary.delete(key);
  }
  function resetStageAddress(){
    addressEpoch++;retained.clear();storedBatch=null;
    for(const flight of flights.values())flight.controller.abort();
    flights.clear();
  }
  root.addEventListener?.('map-staff-signed-out',()=>{resetStageAddress();temporary.clear();});
  root.NewAreaRequests = { lookup, message, parseAreaInput, addressQuery, addressQueries, batchAddressQueries, addressFailureHint,decisionAddressInput,decisionAddressQueries,canSupplementDecisionAddress, stopsExternal, outcome, singleStoredLocation,
    addressProviderUnavailable, storedAddressConflict, storedAddressUnavailable, createBatchAddressLookup, stageAddress, cachedStageAddress, stageStoredAddressCache, rememberTemporary, forgetTemporary, temporaryPoint:query=>temporary.get(addressKey(query)) };
})(typeof window === 'object' ? window : globalThis);

