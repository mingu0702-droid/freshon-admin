(function (root) {
  "use strict";
  // Display only: callers must keep the original vehicle value for keys/requests.
  function normalizeVehicleLabel(value) {
    const label = String(value ?? "").replace(/\s+/g, "");
    if (!label || label === "-") return label;
    const number = label.replace(/(?:호(?:차)?)+$/, "");
    return /\d$/.test(number) ? number + "호" : label;
  }
  // Color identity is independent of list order, active filters and browser storage.
  // Do not strip letters or leading zeroes: 101, 0101, 용01 and 임시01 are different keys.
  function vehicleColorKey(value) {
    const key = String(value ?? "").trim().replace(/호(?:차)?$/, "");
    return /^(?:|[-?]|미확인|호차 미확인)$/.test(key) ? "" : key;
  }
  function vehicleMatches(query, vehicle) {
    const key = vehicleColorKey(query).toLocaleLowerCase();
    return !key || vehicleColorKey(vehicle).toLocaleLowerCase().includes(key);
  }
  function vehicleColor(value) {
    const key = vehicleColorKey(value);
    if (key === '오산신규') return '#087f83';
    if (key === '오산보류' || key === '보류') return '#7950a2';
    if (!key) return "#64748b";
    let hash = 2166136261;
    for (const character of key) { hash ^= character.codePointAt(0); hash = Math.imul(hash, 16777619) >>> 0; }
    // Golden-angle spacing keeps adjacent numeric vehicle numbers apart. Other
    // identifiers use all characters; no first-palette-color fallback is used.
    const seed = /^(?:0|[1-9]\d{0,8})$/.test(key) ? Number(key) : hash;
    const hue = ((seed * 137.50776405003785) % 360 + 360) % 360;
    const saturation = [0.78, 0.70, 0.86][seed % 3];
    const rgb = lightness => {
      const a = saturation * Math.min(lightness, 1 - lightness);
      return [0, 8, 4].map(n => {
        const k = (n + hue / 30) % 12;
        return Math.round(255 * (lightness - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
      });
    };
    const luminance = channels => channels.map(v => { const s = v / 255; return s <= .04045 ? s / 12.92 : ((s + .055) / 1.055) ** 2.4; })
      .reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i], 0);
    let lightness = [0.40, 0.34, 0.45][seed % 3], channels = rgb(lightness);
    while (1.05 / (luminance(channels) + .05) < 4.5 && lightness > .20) channels = rgb(lightness -= .01);
    return "#" + channels.map(v => v.toString(16).padStart(2, "0")).join("");
  }
  // Shared immutable assignments for the general and adjacent maps. Updated
  // offline only. Keep removed routes reserved so a returning route is stable.
  const operatingColors = Object.freeze({
    "101": "#777700",
    "102": "#00755d",
    "103": "#004400",
    "104": "#770022",
    "105": "#004466",
    "106": "#bb00ff",
    "107": "#bb5500",
    "108": "#0000ff",
    "109": "#774455",
    "110": "#770022",
    "111": "#777700",
    "112": "#777700",
    "113": "#553300",
    "114": "#a73701",
    "115": "#bb5500",
    "116": "#880055",
    "117": "#777700",
    "118": "#bb5500",
    "119": "#aa0077",
    "120": "#880055",
    "121": "#dd0044",
    "122": "#a73701",
    "123": "#555522",
    "124": "#bb00ff",
    "125": "#a73701",
    "126": "#004400",
    "127": "#0000ff",
    "151": "#004400",
    "152": "#bb5500",
    "153": "#bb5500",
    "154": "#770022",
    "155": "#770022",
    "156": "#dd0099",
    "157": "#770022",
    "158": "#770022",
    "159": "#bb5500",
    "160": "#553300",
    "161": "#bb5500",
    "162": "#dd0044",
    "163": "#a73701",
    "164": "#3366ff",
    "165": "#880055",
    "166": "#777700",
    "167": "#3366ff",
    "168": "#a73701",
    "169": "#dd0044",
    "170": "#a73701",
    "171": "#dd0099",
    "172": "#bb00ff",
    "173": "#bb00ff",
    "175": "#3366ff",
    "176": "#004400",
    "177": "#dd0044",
    "178": "#777700",
    "181": "#bb00ff",
    "182": "#bb00ff",
    "183": "#3366ff",
    "184": "#dd0099",
    "185": "#004400",
    "186": "#770022",
    "187": "#bb00ff",
    "188": "#005544",
    "189": "#bb5500",
    "190": "#553300",
    "191": "#0000ff",
    "201": "#bb5500",
    "202": "#3366ff",
    "203": "#dd0044",
    "204": "#553300",
    "205": "#996666",
    "206": "#bb00ff",
    "207": "#dd0044",
    "208": "#880055",
    "209": "#004400",
    "210": "#bb5500",
    "211": "#770022",
    "212": "#004400",
    "213": "#553300",
    "214": "#2200bb",
    "215": "#770022",
    "216": "#777700",
    "217": "#bb00ff",
    "218": "#bb00ff",
    "219": "#a73701",
    "220": "#bb5500",
    "221": "#bb00ff",
    "222": "#004400",
    "223": "#553355",
    "225": "#3366ff",
    "226": "#880055",
    "227": "#5522aa",
    "228": "#777700",
    "229": "#770022",
    "230": "#bb5500",
    "231": "#664499",
    "232": "#dd0099",
    "233": "#770022",
    "234": "#bb00ff",
    "235": "#770022",
    "236": "#a73701",
    "301": "#bb00ff",
    "302": "#0000ff",
    "303": "#445577",
    "304": "#681583",
    "305": "#cc11cc",
    "307": "#cc11cc",
    "308": "#1052bc",
    "309": "#cc11cc",
    "310": "#2200bb",
    "311": "#004400",
    "312": "#00755d",
    "313": "#553300",
    "314": "#004400",
    "316": "#004400",
    "317": "#dd0044",
    "401": "#bb00ff",
    "402": "#dd0099",
    "404": "#dd0099",
    "405": "#cc11cc",
    "406": "#776699",
    "409": "#bb5500",
    "410": "#776699",
    "412": "#cc11cc",
    "413": "#004400",
    "414": "#004400",
    "416": "#9900bb",
    "417": "#cc11cc",
    "418": "#9955cc",
    "419": "#9900bb",
    "501": "#a73701",
    "502": "#004466",
    "503": "#6600ee",
    "504": "#6600ee",
    "505": "#3366ff",
    "506": "#6600ee",
    "507": "#553300",
    "508": "#0077bb",
    "509": "#681583",
    "512": "#0000ff",
    "513": "#0000ff",
    "514": "#770022",
    "515": "#0000ff",
    "516": "#774455",
    "517": "#aa0077",
    "518": "#2200bb",
    "519": "#9955cc",
    "520": "#996666",
    "521": "#dd0044",
    "오산신규": "#2200bb",
    "척06": "#0000ff",
    "척08": "#3366ff",
    "호남신규": "#bb5500",
    "척07": "#3366ff",
    "척02": "#2200bb",
    "영남신규": "#004400",
    "척05": "#0000ff",
    "척04": "#777700",
    "척01": "#3366ff",
    "척09": "#2200bb",
    "척03": "#bb00ff",
    "용09": "#1052bc"
  });
  function operatingVehicleColor(value) {
    const key=vehicleColorKey(value);
    return Object.hasOwn(operatingColors,key)?operatingColors[key]:vehicleColor(value);
  }
  const provinceAliases = new Map(Object.entries({
    서울:'서울특별시', 서울시:'서울특별시', 부산:'부산광역시', 대구:'대구광역시', 인천:'인천광역시', 인천시:'인천광역시',
    광주:'광주광역시', 대전:'대전광역시', 울산:'울산광역시', 세종:'세종특별자치시', 경기:'경기도',
    강원:'강원특별자치도', 강원도:'강원특별자치도', 충북:'충청북도', 충남:'충청남도',
    전북:'전북특별자치도', 전라북도:'전북특별자치도', 전남:'전라남도', 경북:'경상북도', 경남:'경상남도',
    제주:'제주특별자치도', 제주도:'제주특별자치도'
  }));
  const provinces = new Set([...provinceAliases.values(),'전남광주통합특별시']);
  const regionPrefix = [...new Set([...provinceAliases.keys(),...provinces])].sort((a,b)=>b.length-a.length).join('|');
  const attachedProvince = new RegExp(`^(${regionPrefix})(?=[가-힣]+[시군구](?:\\s|$))`);
  function normalizeAddressText(input) {
    const text=String(input ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim()
      .replace(/^\d{5}\s+(?=[가-힣])/, '')
      .replace(/(대로|로)\s+(\d+(?:번)?길)(?=\s|\d|$)/g, '$1$2')
      .replace(/(\d)\s*[-‐‑‒–—−]\s*(?=\d)/g, '$1-');
    const first=text.split(' ',1)[0];
    return provinceAliases.has(first)||provinces.has(first) ? text : text.replace(attachedProvince, '$1 ');
  }
  const roadName = '[가-힣\\d·.]+(?:대로|로|길)';
  const lotName = '[가-힣\\d·.]+(?:동\\d+가|동|리|읍|면|가)';
  const roadNumber = '(?:지하\\s*)?\\d+(?:-\\d+)?';
  const lotNumber = '(?:산\\s*)?\\d+(?:-\\d+)?';
  const roadAddress = new RegExp(`(?:^|\\s)(${roadName})\\s*(${roadNumber})(?=$|[\\s,])`, 'g');
  const lotAddress = new RegExp(`(?:^|\\s)(${lotName})\\s*(${lotNumber})(?:\\s*번지)?(?=$|[\\s,])`, 'g');
  // Mask location numbers only when checking a separate residential-unit shorthand.
  const hyphenatedAddressNumber = new RegExp(
    `(?<![가-힣A-Za-z\\d·.])((?:${roadName})\\s*(?:지하\\s*)?|(?=[가-힣])${lotName}\\s*(?:산\\s*)?)\\d+-\\d+(?=$|[^가-힣A-Za-z\\d-]|번지)`, 'g');
  function withoutHyphenatedAddressNumbers(input) {
    return normalizeAddressText(input).replace(hyphenatedAddressNumber, '$1');
  }
  function parseAddress(input) {
    const original = String(input ?? '');
    const text = normalizeAddressText(original);
    const absent = {original,base:'',kind:'',details:'',annotations:[]};
    let base = '';
    const notes = [];
    const annotations = [];
    let annotationStart = 0;
    let offset = 0;
    for (const char of text) {
      if (char === '(' || char === '[') {
        if (!notes.length) { base += ' '; annotationStart = offset; }
        notes.push(char === '(' ? ')' : ']');
      } else if (char === ')' || char === ']') {
        if (notes.pop() !== char) return absent;
        if (!notes.length) annotations.push(text.slice(annotationStart,offset+1));
      } else if (!notes.length) base += char;
      offset += char.length;
    }
    if (notes.length) return absent;
    base = base.replace(/\s+/g, ' ').trim();
    const road = [...base.matchAll(roadAddress)];
    const lot = [...base.matchAll(lotAddress)].filter(match => !/^\d+동$/.test(match[1]));
    if (road.length + lot.length !== 1) return {...absent,annotations};
    const match = road[0] || lot[0];
    const tail = base.slice(match.index+match[0].length).trim();
    // A dangling separator may be the missing half of a primary lot number.
    if (/^[-‐‑‒–—−]/.test(tail)) return {...absent,annotations};
    const prefix = base.slice(0,match.index).trim();
    const number = match[2];
    return {original,base:[prefix,match[1],number].filter(Boolean).join(' '),kind:road.length?'road':'lot',
      name:match[1],number,details:tail.replace(/^,\s*/,''),annotations,prefix};
  }
  function addressLookupText(input, { exact = false } = {}) {
    return parseAddress(input).base || (exact ? '' : normalizeAddressText(input));
  }
  function addressVariants(input, {equivalents = false} = {}) {
    const {base}=parseAddress(input);
    if (!base) return [];
    const [region,...parts]=base.split(' ');
    const official=provinceAliases.get(region);
    return equivalents && official ? [base,[official,...parts].join(' ')] : [base];
  }
  function addressMatches(query, candidate) {
    const source=parseAddress(query), target=parseAddress(candidate);
    if (!source.base || !target.base || source.kind!==target.kind || source.name!==target.name ||
        source.number.replace(/\s/g,'')!==target.number.replace(/\s/g,'')) return false;
    const [sourceRegion,...sourceParts]=source.prefix.split(' ');
    const [targetRegion,...targetParts]=target.prefix.split(' ');
    const region=provinceAliases.get(sourceRegion)||sourceRegion;
    if (provinces.has(region) && region!==(provinceAliases.get(targetRegion)||targetRegion)) return false;
    const districts=provinces.has(region)?sourceParts:[sourceRegion,...sourceParts];
    return districts.filter(part=>/[시군구읍면]$/.test(part)).every(part=>[targetRegion,...targetParts].includes(part));
  }
  function distanceKm(a, b) {
    if ([a.lat, a.lng, b.lat, b.lng].some((v) => v == null || v === "" || !Number.isFinite(Number(v)))) return Infinity;
    const rad = Math.PI / 180;
    const deltaLat = (b.lat - a.lat) * rad, deltaLng = (b.lng - a.lng) * rad;
    const n = Math.sin(deltaLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(deltaLng / 2) ** 2;
    return 6371 * 2 * Math.atan2(Math.sqrt(n), Math.sqrt(1 - n));
  }
  function nearbyVehicles(point, stores, radius = 30) {
    const nearest = new Map();
    for (const store of stores) {
      const distance = distanceKm(point, store);
      if (!store.vehicle || distance > radius) continue;
      const old = nearest.get(store.vehicle);
      if (!old || distance < old.distance) nearest.set(store.vehicle, { ...store, distance });
    }
    return [...nearest.values()].sort((a, b) => a.distance - b.distance);
  }
  function nearestRegisteredStore(point, stores) {
    let nearest = null;
    for (const store of stores) {
      if (!store.customerCode) continue;
      const distance = distanceKm(point, store);
      if (!Number.isFinite(distance) || nearest && (distance > nearest.distance ||
          distance === nearest.distance && store.customerCode >= nearest.customerCode)) continue;
      nearest = {customerCode:store.customerCode,customerName:store.customerName,distance};
    }
    return nearest;
  }
  // Return candidates only when the searched circle contains enough stores to
  // prove the requested nearest results. A caller can otherwise scan the index.
  function indexedNearbyStores(point, index, count) {
    if (!Number.isFinite(point?.lat) || !Number.isFinite(point?.lng) ||
        point.lat < 33 || point.lat > 39.5 || point.lng < 124 || point.lng > 132 ||
        typeof index?.query !== 'function') return null;
    const radians = Math.PI / 180;
    for (const radiusKm of [0.5, 2, 8, 32]) {
      const angle = radiusKm / 6371;
      const latDelta = angle / radians + 1e-9;
      const lngDelta = Math.asin(Math.sin(angle) / Math.cos(point.lat * radians)) / radians + 1e-9;
      const rows = index.query({south:point.lat-latDelta,north:point.lat+latDelta,
        west:point.lng-lngDelta,east:point.lng+lngDelta});
      if (rows.length < count) continue;
      const within = rows.filter(row => distanceKm(point,row) <= radiusKm);
      if (within.length >= count) return within;
    }
    return null;
  }
  const WEEKDAYS = ['일','월','화','수','목','금','토'];
  let compareVehicleNumber;
  function observedWeekdays(mask) {
    return [1,2,3,4,5,6,0].filter(day => mask & (1 << day)).map(day => WEEKDAYS[day]);
  }
  function nearbyVehicleWeekdays(point, stops, maxRadius = 50) {
    const byVehicle = new Map(), distances = new Map();
    for (const stop of stops) {
      const {customerCode,vehicle,center,mask,lat,lng}=stop;
      if (!vehicle || !Number.isInteger(mask) || mask<0 || mask>127) continue;
      const key = customerCode+'|'+lat+'|'+lng;
      if (!distances.has(key)) distances.set(key,distanceKm(point,{lat,lng}));
      const distance = distances.get(key);
      if (!Number.isFinite(distance) || distance > maxRadius) continue;
      const identity = (center||'')+'|'+vehicle;
      let group = byVehicle.get(identity);
      if (!group) byVehicle.set(identity,group={vehicle,center,distance,nearestStop:stop,dayDistances:Array(7).fill(Infinity)});
      if (distance<group.distance || distance===group.distance&&customerCode<group.nearestStop.customerCode) {
        group.distance=distance;
        group.nearestStop=stop;
      }
      for (let day=0;day<7;day++) if (mask & (1 << day)) group.dayDistances[day] = Math.min(group.dayDistances[day],distance);
    }
    return [...byVehicle.values()].sort((a,b)=>a.distance-b.distance||
      (compareVehicleNumber ||= new Intl.Collator('ko',{numeric:true}).compare)(a.vehicle,b.vehicle));
  }
  function vehiclesAtRadius(vehicles, radius) {
    return vehicles.filter(item=>item.distance<=radius).map(({dayDistances,...item})=>({...item,
      weekdays:observedWeekdays(dayDistances.reduce((mask,distance,day)=>distance<=radius?mask | (1 << day):mask,0))}));
  }
  function deliveryBoundary(stores) {
    const unique = new Map(stores.filter((row) => Number.isFinite(row.lat) && Number.isFinite(row.lng)).map((row) => [`${row.lat}:${row.lng}`, { lat: row.lat, lng: row.lng }]));
    const points = [...unique.values()].sort((a, b) => a.lng - b.lng || a.lat - b.lat);
    if (points.length < 3) return [];
    const cross = (a, b, c) => (b.lng - a.lng) * (c.lat - a.lat) - (b.lat - a.lat) * (c.lng - a.lng);
    const half = (rows) => { const result = []; for (const row of rows) { while (result.length >= 2 && cross(result.at(-2), result.at(-1), row) <= 0) result.pop(); result.push(row); } return result.slice(0, -1); };
    const hull = [...half(points), ...half(points.slice().reverse())];
    return hull.length >= 3 ? hull : [];
  }
  function storeDetailMatches(detail, customerCode, requestedDate) {
    if (!detail || detail.customerCode !== customerCode) return false;
    if (detail.sourceBasis === 'CURRENT_CUSTOMER_LOOKUP') return detail.detailDate === null;
    if (detail.sourceBasis === 'STORED_DAY' && detail.sourceDate !== requestedDate) return false;
    return detail.detailDate === requestedDate;
  }
  function requestError(error, { stale = false, aborted = false, reason } = {}) {
    if (stale || (aborted && reason !== "timeout") || (error?.name === "AbortError" && reason !== "timeout")) {
      return Object.assign(new Error("REQUEST_CANCELLED"), { silent: true, code: "REQUEST_CANCELLED" });
    }
    if (reason === "timeout" || /This operation was aborted|AbortError/i.test(error?.message || "")) {
      return Object.assign(new Error("요청 시간이 초과되었습니다. 잠시 후 다시 시도해주세요."), { code: "REQUEST_TIMEOUT" });
    }
    return error;
  }
  function normalizeSearchText(value) {
    return String(value || "").normalize("NFKC").trim().toLowerCase().replace(/[\s\-_()[\]{}.,/\\]+/g, " ").replace(/\s+/g, " ").trim();
  }

  function normalizeSearchAddress(value) {
    return Phase2bUi.addressLookupText(value).toLowerCase()
      .replace(/서울특별시|서울시/g,'서울').replace(/부산광역시|부산시/g,'부산')
      .replace(/대구광역시|대구시/g,'대구').replace(/인천광역시|인천시/g,'인천')
      .replace(/광주광역시|광주시/g,'광주').replace(/대전광역시|대전시/g,'대전')
      .replace(/울산광역시|울산시/g,'울산').replace(/세종특별자치시|세종시/g,'세종')
      .replace(/경기도/g,'경기').replace(/강원특별자치도|강원도/g,'강원')
      .replace(/충청북도/g,'충북').replace(/충청남도/g,'충남')
      .replace(/전북특별자치도|전라북도/g,'전북').replace(/전라남도/g,'전남')
      .replace(/경상북도/g,'경북').replace(/경상남도/g,'경남')
      .replace(/제주특별자치도|제주도/g,'제주').replace(/[\s,·.]+/g,'');
  }

  function searchTokens(value) { return normalizeSearchText(value).split(" ").filter(Boolean); }

  function rankSearchRow(query) {
    const compact = value => normalizeSearchText(value).replace(/\s/g, '');
    const target = compact(query);
    const tokens = searchTokens(query).map(compact);
    const address = normalizeSearchAddress(query);
    const addressEndsInNumber = /\d$/.test(address);
    return (row, indexed) => {
      if(!target)return 99;
      const code = indexed?.code ?? compact(row.customerCode), name = indexed?.name ?? compact(row.customerName);
      if(code === target)return 0;
      if(name === target)return 1;
      if(name.includes(target))return 2;
      if(code.includes(target))return 3;
      if(tokens.every(token => name.includes(token)))return 4;
      if(address && (indexed?.addresses ?? [row.address,row.customerAddress,row.roadAddress,row.roadNameAddress,row.jibunAddress].filter(Boolean).map(normalizeSearchAddress))
        .some(normalized => {
          const at=normalized.indexOf(address);
          return at>=0&&(!addressEndsInNumber||!/[\d-]/.test(normalized.charAt(at+address.length)));
        }))return 5;
      return 99;
    };
  }

  root.Phase2bUi = Object.freeze({ storeDetailMatches, normalizeVehicleLabel, vehicleColorKey, vehicleMatches, vehicleColor, operatingVehicleColor, parseAddress, withoutHyphenatedAddressNumbers, addressLookupText, addressVariants, addressMatches, distanceKm, nearbyVehicles,
    normalizeSearchText, normalizeSearchAddress, rankSearchRow,
    nearestRegisteredStore, indexedNearbyStores, observedWeekdays, nearbyVehicleWeekdays, vehiclesAtRadius, deliveryBoundary, requestError });
})(typeof window === "undefined" ? globalThis : window);

