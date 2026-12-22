/* Pure period selection: driver history never comes from today's vehicle master. */
(function(root) {
  function select(rows, vehicles = [], driverKey = '', options = {}) {
    const wanted = new Set(vehicles);
    const unique = new Map();
    for (const row of rows) {
      const code = String(row.customerCode || '');
      if (!code) continue;
      const previous = unique.get(code);
      unique.set(code, { ...row, history: [...(previous?.history || []), ...(row.history || [])] });
    }
    return [...unique.values()].flatMap(row => {
      const seen = new Set();
      row.history = row.history.filter(item => {
        const key = item.sourceKey || [item.deliveryDate, item.vehicle, item.driverKey].join('|');
        if (seen.has(key)) return false; seen.add(key); return true;
      }).sort((a,b) => b.deliveryDate.localeCompare(a.deliveryDate));
      const useBase=options.vehicleBasis==='base';
      if(useBase&&wanted.size&&!wanted.has(String(row.baseVehicle||'')))return [];
      if(options.useResidentSummary&&!driverKey){const s=row.residentSummary;return [{...row,vehicle:String(row.baseVehicle||''),visitCount:s?.verified?s.count:null,
        periodVisitCount:s?.verified?s.count:null,knownVisitCount:s?.count??null,lastDeliveryDate:s?.lastDeliveryDate||'',history:[],historyCoverage:'NOT_LOADED',vehicles:[],drivers:[],
        representativeLabel:s?.verified?'게시본 방문 집계 · 상세 이력 별도 조회':'방문횟수·기간 완전성 미확인'}];}
      // The completed range aggregate is separate from the currently displayed
      // history page; never turn an aggregate into fabricated dated events.
      if(!driverKey&&row.periodAggregate?.verified===true){
        const all=row.periodAggregate.groups,groups=all.filter(g=>useBase||!wanted.size||wanted.has(String(g.vehicle)));
        if(!groups.length)return options.includeUnvisited?[{...row,vehicle:useBase?String(row.baseVehicle||''):row.vehicle,history:[],visitCount:0,periodVisitCount:all.reduce((n,g)=>n+g.count,0),historyCoverage:'DISPLAY_PAGE_ONLY'}]:[];
        const latest=[...groups].sort((a,b)=>b.lastDeliveryDate.localeCompare(a.lastDeliveryDate))[0];
        return [{...row,vehicle:useBase?String(row.baseVehicle||''):latest.vehicle,actualVehicle:latest.vehicle,lastDeliveryDate:latest.lastDeliveryDate,
          visitCount:groups.reduce((n,g)=>n+g.count,0),periodVisitCount:all.reduce((n,g)=>n+g.count,0),vehicles:[...new Set(all.map(g=>g.vehicle))],drivers:[],
          representativeLabel:'선택 기간 검증 집계 · 상세 이력은 기간 페이지',historyCoverage:'DISPLAY_PAGE_ONLY'}];
      }
      const history = (row.history || []).filter(item => (useBase || !wanted.size || wanted.has(String(item.vehicle))) && (!driverKey || item.driverKey === driverKey))
        .sort((a,b) => b.deliveryDate.localeCompare(a.deliveryDate));
      if (!history.length) {
        if(!options.includeUnvisited||driverKey)return [];
        const unconfirmed=options.periodComplete===false||row.staffRegistrationOnly;
        const visits=unconfirmed?null:0;
        return [{ ...row,
          vehicle: String(row.baseVehicle || ''), actualVehicle: '', driverKey: '', driverName: '',
          lastDeliveryDate: '', visitCount:visits, periodVisitCount:visits, knownVisitCount:0, vehicles: [], drivers: [],
          status: '', order: null, representativeLabel:row.staffRegistrationOnly?'방문 이력 미확인':
            unconfirmed?'표시 페이지 이력 없음 · 전체 기간 미확인':'선택 기간 이력 없음', history: [] }];
      }
      const latest = history[0];
      return [{ ...row, vehicle: useBase ? String(row.baseVehicle||'') : latest.vehicle, actualVehicle:latest.vehicle, driverKey: latest.driverKey, driverName: latest.driverName,
        lastDeliveryDate: latest.deliveryDate, visitCount: options.periodComplete===false?null:history.reduce((n,item)=>n+(item.count || 1),0),
        knownVisitCount:history.reduce((n,item)=>n+(item.count || 1),0),
        periodVisitCount: options.periodComplete===false?null:row.history.reduce((n,item)=>n+(item.count || 1),0), vehicles: [...new Set(row.history.map(item => item.vehicle))],
        drivers: [...new Set(row.history.map(item => item.driverKey).filter(Boolean))],
        status: '', order: null, representativeLabel: options.periodComplete===false?'표시 페이지 내 최신 배차 · 전체 기간 미확인':'선택 기간 내 최신 배차', history: row.history }];
    });
  }
  function cluster(rows, project, level, selectedCode = '', viewport = null, options = {}) {
    if(root.MapViewPolicy)return root.MapViewPolicy.stableClusters(rows,project,level,selectedCode,viewport,options);
    const points = rows.map(row => ({ row, point: project(row) })).filter(({ row, point }) =>
      row.customerCode === selectedCode || !viewport ||
      (point.x >= -60 && point.y >= -60 && point.x <= viewport.width + 60 && point.y <= viewport.height + 60));
    if ((level < 9 && points.length <= 200) || points.length < 50) return points.map(item => item.row);
    const buckets = new Map(), selected = [];
    const size = viewport ? Math.max(44, Math.ceil(Math.sqrt((viewport.width + 120) * (viewport.height + 120) / 160))) : 44;
    for (const { row, point } of points) {
      if (row.customerCode === selectedCode) { selected.push(row); continue; }
      const key = Math.floor(point.x / size) + ':' + Math.floor(point.y / size);
      if (!buckets.has(key)) buckets.set(key, []); buckets.get(key).push(row);
    }
    return [...selected, ...[...buckets.values()].flatMap(group => group.length === 1 ? group : [{ ...group[0], clusterCount: group.length }])];
  }
  function recentRange(status, days = 90) {
    if (days !== 60 && days !== 90) return null;
    const end = status?.completedThrough;
    if (!status?.ready || status.completionVerified!==true || end!==status.expectedThrough || !Array.isArray(status.gaps) || status.gaps.length || !/^\d{4}-\d{2}-\d{2}$/.test(end || '') || !Number.isFinite(Date.parse(end+'T00:00:00Z')) || new Date(end+'T00:00:00Z').toISOString().slice(0,10)!==end) return null;
    return { start: new Date(Date.parse(end + 'T00:00:00Z') - (days - 1) * 86400000).toISOString().slice(0,10), end };
  }
  function spatialIndex(rows) {
    const bins=new Map(), byCode=new Map(), valid=[];
    for(const row of rows){
      if(!Number.isFinite(row.lat)||!Number.isFinite(row.lng))continue;
      valid.push(row);
      if(row.customerCode)byCode.set(row.customerCode,row);
      const y=Math.floor(row.lat*20),x=Math.floor(row.lng*20);
      let columns=bins.get(y);
      if(!columns){columns=new Map();bins.set(y,columns);}
      let bucket=columns.get(x);
      if(!bucket){bucket=[];columns.set(x,bucket);}
      bucket.push(row);
    }
    return { valid, byCode, query(bounds) {
      if (!bounds) return valid;
      const {south,north,west,east} = bounds;
      if (![south,north,west,east].every(Number.isFinite) || east < west || north < south) return valid;
      const result=[],y0=Math.floor(south*20),y1=Math.floor(north*20),x0=Math.floor(west*20),x1=Math.floor(east*20);
      for(const [y,columns] of bins){
        if(y<y0||y>y1)continue;
        for(const [x,bucket] of columns){
          if(x<x0||x>x1)continue;
          for(const row of bucket)if(row.lat>=south&&row.lat<=north&&row.lng>=west&&row.lng<=east)result.push(row);
        }
      }
      return result;
    }};
  }
  function reconcile(previous, entries, create, remove, update) {
    const next = new Map(); let created = 0, removed = 0, reused = 0;
    for (const entry of entries) {
      const old = previous.get(entry.key);
      if (old && old.fingerprint === entry.fingerprint) { update?.(old.value,entry); next.set(entry.key,old); reused++; }
      else { if (old) { remove(old.value,entry.key,old.fingerprint); removed++; } next.set(entry.key,{fingerprint:entry.fingerprint,value:create(entry)}); created++; }
    }
    for (const [key, old] of previous) if (!next.has(key)) { remove(old.value,key,old.fingerprint); removed++; }
    return { next, created, removed, reused };
  }
  function areaPostcode(value) {
    const code=String(value??'').trim();
    return /^\d{4,5}$/.test(code)?code.padStart(5,'0'):'';
  }

  function parseAreaInput(text,{addressOnly=false}={}) {
    const records=[];let cells=[],cell='',quoted=false,raw='';
    const finish=()=>{
      cells.push(cell);
      const originalAddress=cells[0]||'', customer=addressOnly?'':cells[1]||'';
      const prefix=!addressOnly&&originalAddress.trim().match(/^(?:\[(\d{4,5})\]|\((\d{4,5})\)|(\d{4,5}))\s+(?=[가-힣]+(?:시|도|특별자치도)?\s+.*(?:로|길|동|리|가|읍|면)\s*\d)/);
      const zip=prefix&&(prefix[1]||prefix[2]||prefix[3]);
      records.push({address:originalAddress.trim().slice(prefix?prefix[0].length:0),...(zip?{postalInputRaw:zip}:{}),customer,originalAddress,originalCustomer:customer,
        originalInput:raw.replace(/\r?\n$/,''),inputAmbiguous:quoted||!addressOnly&&cells.length>2});
      cells=[];cell='';raw='';
    };
    const input=String(text||'');
    for(let i=0;i<input.length;i++){
      const c=input[i];raw+=c;
      if(c==='"'&&(quoted||!cell.trim())){if(quoted&&input[i+1]==='"'){cell+='"';raw+=input[++i];}else quoted=!quoted;}
      else if(c==='\t'&&!quoted){cells.push(cell);cell='';}
      else if(c==='\r'&&input[i+1]==='\n'&&!quoted){raw+=input[++i];finish();}
      else if(c==='\n'&&!quoted)finish();else cell+=c;
    }
    if(raw||cells.length||cell)finish();return records;
  }
  function regionForAddress(address) {
    const province=String(address||'').trim().split(/\s+/)[0];
    if (isJejuDeliveryAddress(address)) return '제주도';
    if (/^(부산|대구|울산)(광역시)?$|^경(상)?[남북](도)?$/.test(province)) return '영남권';
    if (/^전남광주(통합특별시)?$|^광주(광역시)?$|^전(라)?[남북](도)?$|^전북특별자치도$/.test(province)) return '호남권';
    return '';
  }
  const weekdays = '월화수목금토일';
  function formatDeliveryWeekdays(value) {
    const text = (Array.isArray(value) ? value.join(' ') : String(value ?? '')).trim();
    const expanded = text.replace(/([월화수목금토일])요일/g, '$1')
      .replace(/([월화수목금토일])\s*[~～〜]\s*([월화수목금토일])/g, (_match, first, last) => {
        const start = weekdays.indexOf(first);
        const count = (weekdays.indexOf(last) - start + 7) % 7 + 1;
        return Array.from({length:count}, (_, index) => weekdays[(start + index) % 7]).join(' ');
      });
    if (!/^[월화수목금토일\s·ㆍ,\/]+$/.test(expanded)) return text;
    return expanded.match(/[월화수목금토일]/g)?.join(' ') || text;
  }
  const areaRadius = value=>[30,40,50].includes(Number(value))?Number(value):30;
  const areaDispatchVehicles = (row,radius)=>root.Phase2bUi.vehiclesAtRadius(row.dispatchVehicles||[],areaRadius(radius));
  const areaDispatchDays = item=>formatDeliveryWeekdays(item.weekdays)||'미확인';
  const dayOrder = [...'월화수목금토일'];
  function areaDays(raw) {
    const parts = Array.isArray(raw) ? raw : [raw];
    const days = new Set();
    for (const part of parts) {
      const text = String(part ?? '').normalize('NFKC').replace(/[;|、ㆍ·/]+/g, ' ')
        .replace(/([월화수목금토일])\s*[-–—]\s*(?=[월화수목금토일])/g, '$1~');
      const expanded = formatDeliveryWeekdays(text);
      if (/^[월화수목금토일 ]+$/.test(expanded)) {
        for (const day of expanded) if (day !== ' ') days.add(day);
      }
    }
    return dayOrder.filter(day => days.has(day)).join(' ');
  }

  function areaDayComparison(row) {
    const nearest=areaDays((row.nearestDispatch||[]).map(item=>areaDays(item.weekdays)));
    const nearby=areaDays(row.fixedNearbyWeekdays);
    const comparison=!nearest||!nearby?'미확인':nearest===nearby?'일치':'불일치';
    return {nearest,nearby,comparison};
  }
  function areaFixedWeekdayLabel(row) {
    const days=formatDeliveryWeekdays(row.fixedNearbyWeekdays);
    if(days)return days+(row.fixedNearbyWeekdaysStale?' (이전 배차표)':row.fixedNearbyWeekdayState==='PARTIAL'?' (일부 자료 미확인)':'');
    return ({NO_DELIVERY:'등록된 배송요일 없음',NO_NEARBY_STORES:'500m 내 등록 매장 없음'})[row.fixedNearbyWeekdayState]||'미확인';
  }
  function areaDispatchReference({dispatchCheckedAt,dispatchStale}) {
    const checkedAt=Date.parse(dispatchCheckedAt);
    const day=Number.isFinite(checkedAt)?new Date(checkedAt+9*3600000).toISOString().slice(0,10):null;
    const status=day&&dispatchStale===false?'배정 자료 확인':'최신 배정 미확인';
    return `배차표 기준일 ${day||'미확인'} · ${status}`;
  }
  function isJejuDeliveryAddress(address) {
    return /^(?:제주(?:특별자치도|도)?|제주시|서귀포시)(?:\s|$)/.test(String(address||'').normalize('NFKC').trim());
  }
  function logisticsDecisionBasis(report, master) {
    const day=value=>{
      if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return '';
      const time=Date.parse(value);
      return Number.isFinite(time)&&new Date(time).toISOString().slice(0,10)===value?value:'';
    };
    const observedAt=Date.parse(master?.sourceObservedAt);
    const sourceDay=day(master?.sourceObservationDate)||
      (Number.isFinite(observedAt)?new Date(observedAt+9*3600000).toISOString().slice(0,10):'');
    const start=day(report?.startDate),end=day(report?.endDate);
    const windowValid=start&&end&&Date.parse(end)-Date.parse(start)===89*86400000;
    const fmt=value=>value.replaceAll('-','.');
    const fixedReference='기준호차 원장 기준일 '+(sourceDay?fmt(sourceDay):'미확인')+
      (sourceDay&&(master?.stale!==false||master?.lastError)?' · 최신 배정 미확인':'');
    const period='배차 조회기간 '+(windowValid?fmt(start)+' ~ '+fmt(end):'미확인')+
      (windowValid&&(report?.complete!==true||report?.staleWindow)?' · 최신 확정배차 확인 필요':'');
    return {fixedReference,label:fixedReference+' | '+period};
  }
  const areaDistance = km=>km<1?Math.round(km*1000)+'m':km.toFixed(1)+'km';
  // SGIS 2025-06-30 nationwide full-resolution manifest. Union of each
  // province's original envelopes, rounded outwards. Unknown areas stay open.
  const areaProvinceEnvelopes = new Map([
    ['서울 서울시 서울특별시',[126.76,37.42,127.19,37.71]],
    ['부산 부산시 부산광역시',[128.76,34.88,129.31,35.39]],
    ['대구 대구시 대구광역시',[128.35,35.60,128.91,36.33]],
    ['인천 인천시 인천광역시',[124.60,36.92,126.80,37.99]],
    ['광주 광주시 광주광역시',[126.64,35.05,127.03,35.26]],
    ['대전 대전시 대전광역시',[127.24,36.18,127.56,36.51]],
    ['울산 울산시 울산광역시',[128.97,35.32,129.47,35.73]],
    ['세종 세종시 세종특별자치시',[127.12,36.40,127.42,36.74]],
    ['경기 경기도',[126.37,36.89,127.85,38.29]],
    ['강원 강원도 강원특별자치도',[127.09,37.02,129.37,38.62]],
    ['충북 충청북도',[127.27,36.01,128.66,37.26]],
    ['충남 충청남도',[125.54,35.97,127.64,37.09]],
    ['전북 전라북도 전북특별자치도',[125.96,35.29,127.92,36.16]],
    ['전남 전라남도 전남광주 전남광주통합특별시',[125.07,33.96,127.91,35.49]],
    ['경북 경상북도',[127.79,35.56,131.88,37.56]],
    ['경남 경상남도',[127.57,34.49,129.22,35.91]],
    ['제주 제주도 제주특별자치도',[126.14,33.11,126.98,34.02]]
  ].flatMap(([names,box])=>names.split(' ').map(name=>[name,box])));
  function areaMissingLocationEnvelope(address) {
    const normalized=root.Phase2bUi.addressLookupText(address);
    const [province,municipality]=normalized.split(/\s+/).map(part=>part.replace(/[,，]+$/,''));
    if(!/(?:시|군|구)$/.test(municipality||'')&&!/(?:광역시|특별시|특별자치시|특별자치도)$/.test(province)&&
        !/^(?:세종|세종시)$/.test(province))return null;
    // A current address can establish a province even if its building number is incomplete.
    if(/^(?:전남광주|전남광주통합특별시)$/.test(province)&&/^(?:동구|서구|남구|북구|광산구)$/.test(municipality))return areaProvinceEnvelopes.get('광주');
    return areaProvinceEnvelopes.get(province)||null;
  }
  const areaProvinceNames=new Map([
    ['서울특별시','서울 서울시'],['부산광역시','부산 부산시'],['대구광역시','대구 대구시'],
    ['인천광역시','인천 인천시'],['광주광역시','광주 광주시'],['대전광역시','대전 대전시'],
    ['울산광역시','울산 울산시'],['세종특별자치시','세종 세종시'],['경기도','경기'],
    ['강원특별자치도','강원 강원도'],['충청북도','충북'],['충청남도','충남'],
    ['전북특별자치도','전북 전라북도'],['전라남도','전남'],['경상북도','경북'],
    ['경상남도','경남'],['제주특별자치도','제주 제주도']
  ].flatMap(([name,aliases])=>aliases.split(' ').map(alias=>[alias,name])));
  function prepareAreaLocalityEvidence(data) {
    if(data?.schema!=='opsmap-area-locality-v1'||!data.counties||!data.legal||!data.postcodes||!data.points)return null;
    const converted=new WeakMap(), shapes=new Map();
    const matchesRegistryAddress=row=>row?.customerRegistryStatus==='ACTIVE'&&
      /^[a-f0-9]{64}$/.test(row.currentAddressHash||'')&&row.currentAddressHash===row.customerRegistryAddressHash;
    function boundary(box) {
      if(!Array.isArray(box)||box.length!==4||!box.every(Number.isSafeInteger)||
          box[0]<12400000||box[1]<3300000||box[2]>13200000||box[3]>3950000||box[0]>box[2]||box[1]>box[3])return null;
      if(!converted.has(box)){
        const key=box.join(',');
        if(!shapes.has(key))shapes.set(key,box.map(value=>value/100000));
        converted.set(box,shapes.get(key));
      }
      return converted.get(box);
    }
    function sharedBoundary(a,b){
      const box=[Math.max(a[0],b[0]),Math.max(a[1],b[1]),Math.min(a[2],b[2]),Math.min(a[3],b[3])];
      if(box[0]>box[2]||box[1]>box[3])return null;
      const key=box.join(',');
      if(!shapes.has(key))shapes.set(key,box);
      return shapes.get(key);
    }
    function parsed(address) {
      const part=root.Phase2bUi.parseAddress(address);
      const [prefix,...tail]=(part.prefix||root.Phase2bUi.addressLookupText(address)).split(/\s+/).map(value=>value.replace(/[,，]+$/,''));
      if(!prefix)return null;
      const province=/^(?:전남광주|전남광주통합특별시)$/.test(prefix)
        ?(/^(?:동구|서구|남구|북구|광산구)$/.test(tail[0])?'광주광역시':'전라남도')
        :areaProvinceNames.get(prefix)||prefix;
      return {part,prefix,province,tail,key:province+part.base.slice(prefix.length).replace(/\s/g,'')};
    }
    function forStore(row) {
      const address=row?.address, locator=parsed(address);
      if(!locator)return null;
      const {part,province,tail}=locator;
      const district=[2,1].find(length=>tail.length>=length&&Object.hasOwn(data.counties,province+tail.slice(0,length).join('')));
      const county=district?province+tail.slice(0,district).join(''):null;
      const districtBox=boundary(data.counties[county])||areaMissingLocationEnvelope(address);
      const clean=district?tail.slice(district):[];
      const town=clean.find(text=>/^[가-힣0-9]+(?:읍|면)$/.test(text));
      const candidates=new Set([
        ...clean,part.kind==='lot'?part.name:'',
        ...(part.annotations||[]).map(value=>value.slice(1,-1).split(',')[0].trim())
      ].filter(text=>/^[가-힣0-9]+(?:읍|면|동|동\d+가|리|가)$/.test(text)));
      // A village name can repeat in a county. Intersect its official envelope
      // with the explicitly present town when both enclose the same address.
      let addressBox=districtBox;
      if(district&&(candidates.size===1||town&&candidates.size===2&&[...candidates].every(name=>name===town||name.endsWith('리')))){
        const boxes=[...candidates].map(name=>boundary(data.legal[county+'|'+name]));
        if(boxes.length===1&&boxes[0])addressBox=boxes[0];
        else if(boxes.every(Boolean))addressBox=sharedBoundary(...boxes)||districtBox;
      }
      const postal=row.postalEvidence;
      const linkedPost=/^[a-f0-9]{64}$/.test(row.currentAddressHash||'')&&postal?.addressHash===row.currentAddressHash&&
        /^[0-9]{5}$/.test(postal.postalCode||'')?postal.postalCode:null;
      const officialPost=matchesRegistryAddress(row)&&['road','lot'].includes(part.kind)?
        data.addressPostcodes?.[locator.key]:null;
      if(linkedPost&&officialPost&&linkedPost!==officialPost)return addressBox;
      const trustedPost=linkedPost||officialPost;
      if(/^[0-9]{5}$/.test(trustedPost||'')){
        const box=boundary(data.postcodes[trustedPost]);
        if(box)return addressBox?sharedBoundary(addressBox,box):box;
      }
      return addressBox;
    }
    function officialBuilding(locator) {
      if(!['road','lot'].includes(locator?.part.kind))return null;
      const point=data.points[locator.key];
      if(!Array.isArray(point)||point.length!==2||!point.every(Number.isFinite)||point[0]<33||point[0]>39.5||point[1]<124||point[1]>132)return null;
      return {lat:point[0],lng:point[1],coordinateSource:'OFFICIAL_PUBLIC_BUILDING',coordinateEvidence:'BUILDING_LOCATION'};
    }
    function verifiedQueryBuilding(address) {
      const locator=parsed(address);
      const point=locator&&data.addressPostcodes?.[locator.key]&&officialBuilding(locator);
      const forms=data.buildingAddressForms?.[locator?.key];
      return point?{address:forms?.road||address,...point,
        ...(forms&&{officialRoad:forms.road,officialLot:forms.lot})}:null;
    }
    function verifiedQueryBuildingOptions(address) {
      const locator=parsed(address);
      const record=locator&&data.buildingOptions?.[locator.key];
      if(!['road','lot'].includes(locator?.part.kind)||!/^\d{25}$/.test(record?.buildingId||'')||
         !Object.hasOwn(data.postcodes,record.postal)||!Array.isArray(record.positions)||
         record.positions.length<2||record.positions.length>8)return null;
      const points=record.positions.map(([lat,lng])=>({lat,lng}));
      return points.every(({lat,lng})=>Number.isFinite(lat)&&lat>=33&&lat<=39.5&&
        Number.isFinite(lng)&&lng>=124&&lng<=132)?{road:record.road,lot:record.lot,points}:null;
    }
    function verifiedStoreBuildingBounds(row) {
      if(row.coordinateStatus!=='MISSING'||!matchesRegistryAddress(row))return null;
      const locator=parsed(row.address);
      const proof=locator&&data.buildingBounds?.[locator.key];
      if(!['road','lot'].includes(locator?.part.kind)||!/^\d{25}$/.test(proof?.buildingId||'')||
          !/^\d{5}$/.test(proof.postal)||row.postalEvidence?.addressHash===row.currentAddressHash&&
            areaPostcode(row.postalEvidence.postalCode)!==proof.postal)return null;
      return boundary(proof.box);
    }
    function verifiedBuilding(row) {
      if(row.coordinateStatus!=='MISSING'||!matchesRegistryAddress(row))return null;
      const locator=parsed(row.address);
      const officialPostal=data.addressPostcodes?.[locator?.key];
      const linkedPostal=row.postalEvidence;
      if(officialPostal&&linkedPostal?.addressHash===row.currentAddressHash&&
          areaPostcode(linkedPostal.postalCode)&&areaPostcode(linkedPostal.postalCode)!==officialPostal)return null;
      const point=officialBuilding(locator);
      return point?{...row,...point,coordinateStatus:'CONFIRMED',originalAddressHash:row.currentAddressHash,resolutionStatus:'CONFIRMED'}:null;
    }
    function postalReference(address) {
      const loc=parsed(address);
      if(!['road','lot'].includes(loc?.part.kind))return null;
      const district=loc.province==='서울특별시'&&/^[가-힣]{1,5}구$/.test(loc.tail[0])?loc.tail[0]:null;
      return {key:loc.key,postal:data.addressPostcodes?.[loc.key],district};
    }
    return {forStore,verifiedBuilding,verifiedQueryBuilding,verifiedQueryBuildingOptions,verifiedStoreBuildingBounds,postalReference};
  }
  function areaLocationCoverage(point, {dispatchComplete, missingEnvelopes, unlocatedRegion, unlinkedCustomers=0,
      missingStores, center, recovered}, radiusKm=0.5) {
    const radians=Math.PI/180, angle=radiusKm/6371;
    const latitude=point.lat*radians;
    // The fast rectangle check includes both sides of administrative borders.
    const lat=angle/radians+1e-9, lng=Math.asin(Math.sin(angle)/Math.cos(latitude))/radians+1e-9;
    let nearbyUnlocated=0;
    const stores=missingStores&&new Map();
    for(const [box,count] of missingEnvelopes){
      const [west,south,east,north]=box;
      if(point.lng+lng<west||point.lng-lng>east||point.lat+lat<south||point.lat-lat>north)continue;
      const deltaLng=Math.max(west-point.lng,point.lng-east,0)*radians;
      const nearestLatitude=Math.max(south*radians,Math.min(north*radians,
        Math.atan2(Math.sin(latitude),Math.cos(latitude)*Math.cos(deltaLng))));
      const haversine=Math.sin((latitude-nearestLatitude)/2)**2+
        Math.cos(latitude)*Math.cos(nearestLatitude)*Math.sin(deltaLng/2)**2;
      if(haversine>Math.sin((angle+1e-11)/2)**2)continue;
      if(stores){
        for(const store of missingStores.get(box)||[]){
          if(!(center&&store.center&&store.center!==center)&&!recovered?.has(store.customerCode))stores.set(store.customerCode,store);
        }
      }else nearbyUnlocated+=count;
    }
    if(stores)nearbyUnlocated=stores.size;
    return {complete:dispatchComplete&&nearbyUnlocated===0&&unlocatedRegion===0&&unlinkedCustomers===0,
      dispatchComplete,nearbyUnlocated,unlocatedRegion,unlinkedCustomers,...(stores&&{stores:[...stores.values()]})};
  }
  function areaVehicleLabel({vehicle,center}) {
    const depot={osan:'오산',yeongnam:'영남',honam:'호남'}[center]||'센터 미확인';
    return root.Phase2bUi.normalizeVehicleLabel(vehicle)+' ('+depot+')';
  }
  const areaExportHeadings=Object.freeze(['주소(X)','고객정보(Y)','판단(BV)','사유(BW)','적용일자(BX)','센터/권역(BY)',
    '가까운 등록 매장의 배차표상 호차','가까운 등록 매장','직선거리km','가까운 등록 매장 고객코드','직선거리m',
    '최근접 매장 배정 요일','배차표 기준일·확인 상태','500m 내 등록 매장 배송요일','판정 근거',
    '위치 조회 상태','500m 내 등록 매장 수','최근접 등록 매장 기준호차']);
  function approvalRegion(row) {
    if(isJejuDeliveryAddress(row.decisionAddress||row.resolvedAddress||row.address)||row.reason==='제주도')return '제주도';
    const direct=row.actualDispatchCenter;
    const map={osan:'011',yeongnam:'012',honam:'013'};
    const code=direct?.state==='LATEST_VERIFIED'?direct.code:
      row.decision==='O'?map[row.areaCenter]:null;
    return ({'011':'오산','012':'영남권','013':'호남권'})[code]||'미확인';
  }

  function areaExportRows(rows, applyDate) {
    const date=/^\d{4}-\d{2}-\d{2}$/.test(applyDate||'')?Number(applyDate.slice(5,7))+'-'+Number(applyDate.slice(8)):'';
    return rows.map(row=>{
      // A blank X:Y spacer must not write a decision or an effective date into the approval ledger.
      if(!row.inputAmbiguous&&typeof row.originalAddress==='string'&&typeof row.originalCustomer==='string'&&
          !row.originalAddress.trim()&&!row.originalCustomer.trim())return Array(areaExportHeadings.length).fill('');
      const decision=['O','X'].includes(row.decision)?row.decision:'미확인';
      const reviewReason=row.lookupError||row.lookupState==='LOOKUP_BLOCKED'
        ?row.evidence||row.reason||'조회 실패':row.reason||'확인 자료 부족';
      const reason=decision==='미확인'
        ?[reviewReason,Number.isFinite(row.nearestDistanceMeters)?'최근접 직선 '+row.nearestDistanceMeters.toLocaleString('ko-KR')+'m':'거리 미확인'].join(' · ')
        :String(row.reason||'').replace('배송동선 맞지 않음','배송동선 맞지않음');
      const assigned=row.nearestDispatch||[];
      const vehicleNames=assigned.map(item=>root.Phase2bUi.normalizeVehicleLabel(item.vehicle));
      const weekdays=assigned.map((item,index)=>vehicleNames[index]+' '+areaDispatchDays(item)).join(' ');
      const region=approvalRegion(row);
      const cells=[row.originalAddress??row.address??'',row.originalCustomer??row.customer??'',decision,reason,date,
        ['오산','미확인'].includes(region)?'':region,vehicleNames.join(' · ')||(row.nearestStoreCode?row.nearestDispatchLabel:''),row.nearestStore||'',
        Number.isFinite(row.nearestDistance)?Number(row.nearestDistance.toFixed(3)):'',row.nearestStoreCode||'',
        Number.isFinite(row.nearestDistanceMeters)?row.nearestDistanceMeters:'',weekdays||(row.nearestStoreCode?'미확인':''),
        areaDispatchReference(row),areaFixedWeekdayLabel(row),row.evidence||'',row.lookupState||'',
        row.storeCounts?.[0.5]??'',row.nearestBaseVehicle||''];
      cells[3]=approvalReason(cells);
      cells[14]=[row.evidence?.replace('반올림 전 직선거리','직선거리'),region!=='미확인'&&'담당 권역 '+region,reason!==cells[3]?reason:'',row.weekdayEvidence,row.boundaryEvidence,row.activityEvidence?.includes('확인 중')?'기간별 이력 미확인':row.activityEvidence]
        .filter(Boolean).join('\n');
      return cells;
    });
  }
  // BV:BY and BJ:BK are projections of the same unfiltered evidence rows.
  function approvalReason(row) {
    const reason=String(row[3]||'');
    if(row[2]==='O'){
      const days=String(row[13]||'').replace(/\s*\(일부 자료 미확인\)$/,'').replace(/\s/g,'');
      if(!/^[월화수목금토일]+$/.test(days))return '배송요일 확인';
      const cycle=[...'월화수목금토'].filter(day=>days.includes(day)).join('');
      return cycle.length===6?'':cycle==='월화수목금'?'월~금':cycle||'배송요일 확인';
    }
    if(row[2]==='X'){
      if(/제주/.test(reason))return '제주도';
      if(/아파트/.test(reason))return '아파트';
      if(/동선/.test(reason))return '배송동선 맞지않음';
    }
    if(/경계 좌표/.test(reason))return '경계 좌표 확인';
    if(/미처리/.test(reason))return '미처리';
    if(/입력 열|따옴표/.test(reason))return '입력 확인';
    if(/고객코드/.test(reason))return '고객코드 확인';
    if(/주변|운영 매장 좌표|비교 가능한 매장|등록 매장 좌표/.test(reason))return '주변 매장 위치 미확인';
    if(/등록 주소 미연결|주소 권역/.test(reason))return '등록 주소 확인';
    if(/확정배차/.test(reason))return '확정배차 확인';
    if(/복수|후보|동일 주소/.test(reason))return '주소 후보 확인';
    if(/실패|차단|시간 초과|HTTP|조회 제한/.test(reason))return '주소 재조회';
    if(/좌표|위치/.test(reason))return '위치 확인';
    if(/주소/.test(reason))return '주소 확인';
    return /^[가-힣 ·]{1,16}$/.test(reason)?reason:'판정 근거 확인';
  }
  function areaPasteRows(details,applyDate,kind) {
    const date=/^\d{4}-\d{2}-\d{2}$/.test(applyDate||'')?Number(applyDate.slice(5,7))+'-'+Number(applyDate.slice(8)):'';
    return details.map(row=>{
      if(kind==='matching')return [row[7],Number.isFinite(row[8])?row[8]:''];
      if(!row[2])return ['','','',''];
      return [row[2],row[3],date,['영남권','호남권','제주도'].includes(row[5])?row[5]:''];
    });
  }
  function areaTsv(rows, applyDate, kind) {
    return areaPasteRows(areaExportRows(rows,applyDate),applyDate,kind).map(row=>row
      .map(v=>{const s=String(v??'');return /[\t\n\r"]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s;}).join('\t')).join('\r\n');
  }
  function acceptsBaseVersion(previous, incoming) {
    if(!previous?.version)return true;
    const before=Date.parse(previous.viewUpdatedAt||previous.checkedAt),after=Date.parse(incoming?.viewUpdatedAt||incoming?.checkedAt);
    if(!Number.isFinite(after))return incoming?.version===previous.version;
    if(Number.isFinite(before)&&after<before)return false;
    return !Number.isFinite(before)||after!==before||incoming?.version===previous.version;
  }
  function mergeBaseVehicles(previous, rows) {
    const next=new Map(previous);
    for(const row of rows){
      const old=next.get(row.customerCode);
      if(old?.baseVehicleVersion&&!acceptsBaseVersion({version:old.baseVehicleVersion,checkedAt:old.baseVehicleCheckedAt},{version:row.baseVehicleVersion,checkedAt:row.baseVehicleCheckedAt}))continue;
      const verifiedChange=row.baseVehicleVersion&&['VERIFIED_MASTER','UNASSIGNED','CONFLICT','NOT_IN_MASTER'].includes(row.baseVehicleState);
      if(!verifiedChange&&old?.baseVehicle&&(!row.baseVehicle||old.baseVehicleState==='VERIFIED_MASTER'&&row.baseVehicleState!=='VERIFIED_MASTER'))continue;
      next.set(row.customerCode,row);
    }
    return next;
  }
  function fixedVehicleEvidence(row) {
    if(row?.baseVehicleSource!=='FIXED_DISPATCH_PRIMARY'||!/^[a-f0-9]{64}$/.test(row.baseVehicleVersion||'')||
      !Number.isFinite(Date.parse(row.baseVehicleCheckedAt))||!['VERIFIED_MASTER','UNASSIGNED','CONFLICT','NOT_IN_MASTER'].includes(row.baseVehicleState))return null;
    const baseVehicle=row.baseVehicleState==='VERIFIED_MASTER'?root.MapViewPolicy.pinAssignment(row).code:'';
    if(row.baseVehicleState==='VERIFIED_MASTER'&&!baseVehicle)return null;
    return {baseVehicle,baseVehicleGroup:row.baseVehicleGroup||'',baseVehicleState:row.baseVehicleState,
      baseVehicleSource:row.baseVehicleSource,baseVehicleVersion:row.baseVehicleVersion,baseVehicleCheckedAt:row.baseVehicleCheckedAt,
      baseVehicleStale:row.baseVehicleStale===true,baseVehicleEmptyVerified:row.baseVehicleState==='UNASSIGNED'&&row.baseVehicleEmptyVerified===true,weekdays:row.weekdays};
  }
  function baseVehicleLabel(row) {
    if(row.baseVehicleState==='CONFLICT')return '기준 충돌';
    if(row.baseVehicleState==='NOT_IN_MASTER')return row.baseVehicleStale===true?'기준호차 확인 필요':'고정배차표에 없음';
    if(row.baseVehicleState==='UNASSIGNED')return row.baseVehicleEmptyVerified===true?'미지정':'확인 필요';
    const route=root.MapViewPolicy?.pinAssignment({baseVehicle:row.baseVehicle,baseVehicleState:row.baseVehicleState}).code??row.baseVehicle;
    return /^\d+$/.test(route||'')?route+'호':route==='보류'?'오산보류':route||'확인 필요';
  }
  root.MapPeriodUi = Object.freeze({ select, cluster, recentRange, spatialIndex, reconcile, parseAreaInput,
    approvalRegion, areaPostcode, regionForAddress, formatDeliveryWeekdays, areaRadius, areaDispatchVehicles, areaDispatchDays, areaDayComparison, areaDispatchReference, areaFixedWeekdayLabel, areaDistance, areaVehicleLabel, areaExportHeadings, areaExportRows, areaPasteRows, areaTsv,
    areaMissingLocationEnvelope, areaLocationCoverage, prepareAreaLocalityEvidence, isJejuDeliveryAddress, logisticsDecisionBasis,
    acceptsBaseVersion, mergeBaseVehicles, fixedVehicleEvidence, baseVehicleLabel });
})(typeof window === 'undefined' ? globalThis : window);
