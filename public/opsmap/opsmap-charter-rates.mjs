import {addressRegionParts} from './vehicle-picker-regions.js';

const centerCodes = new Set(['011', 'osan', '오산', '오산센터']);
const regionalCenters = Object.freeze({'012':'yeongnam',yeongnam:'yeongnam',영남:'yeongnam',영남센터:'yeongnam',
  '013':'honam',honam:'honam',호남:'honam',호남센터:'honam'});
const regionalLabels = Object.freeze({yeongnam:'영남',honam:'호남'});
const clean = value => String(value ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ');
const provinceName = value => value.replace(/(?:특별자치[도시]|특별시|광역시|[도시])$/, '')
  .replace(/^경기도?$/, '경기').replace(/^강원도?$/, '강원')
  .replace(/^충청북$/, '충북').replace(/^충청남$/, '충남')
  .replace(/^전라북$/, '전북').replace(/^전라남$/, '전남')
  .replace(/^경상북$/, '경북').replace(/^경상남$/, '경남');
const areaName = value => /^(?:동|서|중|남|북)구$/.test(value) ? value : value.replace(/[시군구]$/, '');
const rateKey = (province, area) => province + '/' + area;
const kstDay = now => new Date(now + 9 * 3600000).toISOString().slice(0, 10);
const won = value => Number.isSafeInteger(value) && value >= 0;
const active = (rule, day) => (!rule.start || rule.start <= day) && (!rule.end || day <= rule.end);

function addressParts(value, evidence, exceptions, day) {
  const address = clean(value);
  const parsed = addressRegionParts(address);
  if (!parsed) return null;
  const province = provinceName(parsed.region.split(' ')[0]);
  const municipality = parsed.municipality;
  let area = areaName(municipality);
  if (province !== '인천') return {province, area, municipality, address, exception: null};

  // A whole address match includes the building number. A branch name alone
  // cannot establish that a verified address is inside the special-rate area.
  const rest = address.replace(/^(?:인천광역시|인천시|인천) (?:중구|영종구) /, '');
  const exception = exceptions.find(rule => rule.province === province && /^\S+(?:대로|로|길) \d/.test(rule.address) &&
    active(rule, day) && (rest === rule.address || rest.startsWith(rule.address + ' ') || rest.startsWith(rule.address + ',')));
  const sameRegion = item => {
    const region = addressRegionParts(item);
    return region && provinceName(region.region.split(' ')[0]) === province &&
      (region.municipality === municipality || municipality === '중구' && ['제물포구','영종구'].includes(region.municipality));
  };
  const sameAddressEvidence = [evidence?.officialRoad,evidence?.officialLot].map(clean).filter(sameRegion);
  const locality = [address, ...sameAddressEvidence].join(' ').split(/[\s(),]+/);
  const evidenceDistricts = sameAddressEvidence.map(item => addressRegionParts(item).municipality);
  const island = evidenceDistricts.includes('영종구') ||
    locality.some(token => /^(?:영종(?:도|동)|영종[12]동|운서[12]?동|운남동|운북동|중산동|용유동|을왕동|남북동|덕교동|무의동)$/.test(token));
  const mainland = evidenceDistricts.includes('제물포구') ||
    locality.some(token => /^(?:신포동|연안동|신흥동|도원동|율목동|동인천동|개항동|북성동)$/.test(token));
  if (municipality === '중구' && island && mainland) return null;
  if (exception && ['중구', '영종구'].includes(municipality)) area = exception.area;
  else if (municipality === '영종구' || municipality === '중구' && island) area = '영종도';
  else if (municipality === '중구' && mainland) area = '중구';
  else if (municipality === '중구') return null;
  else if (municipality === '제물포구') area = '동구';
  else if (municipality === '미추홀구') area = '남구';
  else if (municipality === '검단구') area = '서구';
  else if (municipality === '서해구') area = '서구';
  return {province, area, municipality, address:[address,...sameAddressEvidence].join(' '), exception};
}

function rankRates(candidates, day) {
  const current = (candidates || []).filter(rule => active(rule, day)).sort((a,b) =>
    Number(b.period) - Number(a.period) || (b.start || '').localeCompare(a.start || '') ||
    Number(Boolean(b.ton)) - Number(Boolean(a.ton)));
  const best = current[0];
  if (!best) return null;
  const conflict = current.some(rule => rule.period === best.period && rule.start === best.start &&
    Boolean(rule.ton) === Boolean(best.ton) && rule.amount !== best.amount);
  return conflict ? null : best;
}

function zoneAllowance(rules, place, day, stopFee) {
  const {province, area, municipality, address} = place;
  const matches = rules.filter(rule => active(rule, day));
  const districtTokens = address.split(/[\s(),]+/);
  const replacements = matches.filter(rule => rule.mode === '대체' && (
    rule.condition === 'BO' && province === '충북' && area === '보은' ||
    rule.condition === 'ISY' && municipality === '옹진군' &&
      districtTokens.some(token => /^(?:영흥면|영흥도)$/.test(token)) ||
    rule.condition === 'ISD' && municipality === '안산시' &&
      districtTokens.some(token => /^(?:대부도|대부[북남]동|대부동동|대부동)$/.test(token)) ||
    rule.condition === 'ISG' && municipality === '화성시' &&
      districtTokens.some(token => /^(?:궁평항|궁평리)$/.test(token))));
  if (replacements.length) return rankRates(replacements, day);
  // When the address cannot distinguish a possible nonzero island/port rule,
  // avoid pricing the mainland as a default.
  if (matches.some(rule => rule.mode === '대체' && rule.amount > 0 &&
    ({ISY:'옹진군', ISD:'안산시', ISG:'화성시'})[rule.condition] === municipality) &&
    !districtTokens.some(token => /[읍면동리]$/.test(token))) return null;

  const normal = matches.filter(rule => rule.mode !== '대체' &&
    !rule.requiresDifferentAreas && (!rule.provinces.length || rule.provinces.includes(province)) &&
    (!rule.areas.length || rule.areas.includes(area))).sort((a,b) => a.priority-b.priority);
  const first = normal[0];
  if (!first) return {amount: 0};
  if (normal.some(rule => rule.priority === first.priority && (rule.amount !== first.amount || rule.mode !== first.mode))) return null;
  return {...first, amount:first.mode === '최소보정' ? Math.max(first.amount - stopFee, 0) : first.amount};
}

function regionalAddress(value) {
  const parsed=addressRegionParts(clean(value));
  if(!parsed)return null;
  const [administration,...rest]=parsed.region.split(' ');
  const province=administration==='전남광주통합특별시'?
    rest.includes('광주광역시')||parsed.municipality.endsWith('구')?'광주':'전남':provinceName(administration);
  const district=rest.at(-1);
  const specialty=({마산합포구:'마산',마산회원구:'마산',진해구:'진해'})[district];
  const area=province==='경남'&&parsed.municipality==='창원시'&&specialty?specialty:
    ['부산','울산','광주'].includes(province)||province==='대구'&&parsed.municipality!=='군위군'?
      province:areaName(parsed.municipality);
  return {province,area};
}

export function createCharterRateEstimator(payload) {
  const snapshot = payload?.snapshot;
  const day = payload?.day || kstDay(Date.now());
  const meta = {version:snapshot?.version || null, verifiedAt:snapshot?.verifiedAt || null, stale:payload?.stale === true};
  const rates = new Map();
  const regionalRates = new Map((snapshot?.regionalRates||[]).map(rule=>[
    [rule.center,rule.province,rule.area].join('/'),rule
  ]));
  const cache = new Map();
  for (const rule of snapshot?.rates || []) {
    const key = rateKey(rule.province, rule.area);
    if (!rates.has(key)) rates.set(key, []);
    rates.get(key).push(rule);
  }
  const missing = basis => ({...meta, amount:null, reason:'단가 확인 필요', basis});
  return (address, center, evidence) => {
    const centerCode=String(center||'');
    const regional=regionalCenters[centerCode];
    if (!centerCodes.has(centerCode)&&!regional) return missing('담당 센터의 용차 단가 근거 없음');
    if (!snapshot) return missing('마감장 검증 단가를 읽을 수 없음');
    const key = [centerCode,address,evidence?.officialRoad,evidence?.officialLot].map(clean).join('\n');
    if (cache.has(key)) return cache.get(key);
    const result = (() => {
      if(regional){
        const areas=[address,evidence?.officialRoad,evidence?.officialLot].map(regionalAddress).filter(Boolean);
        const area=areas[0];
        if(!area||areas.some(place=>place.province!==area.province||place.area!==area.area))
          return missing('주소의 행정구역 확인 필요');
        const rule=regionalRates.get([regional,area.province,area.area].join('/'));
        if(!rule||!won(rule.amount)||rule.amount===0)return missing(regionalLabels[regional]+'센터 단가 원장에 '+area.province+' / '+area.area+' 적용 단가 없음');
        return {...meta,amount:rule.amount,reason:null,center:regional,rateRegion:rule.province+'/'+rule.area,
          basis:regionalLabels[regional]+' 용차단가 / '+rule.area+' / '+rule.amount.toLocaleString('ko-KR')+'원 ('+rule.cell+')'};
      }
      const place = addressParts(address, evidence, snapshot.exceptions, day);
      if (!place) return missing('주소의 행정구역 또는 특수권역 확인 필요');
      const exact = rates.get(rateKey(place.province, place.area));
      const fallbackArea = ({서울:'기타',대전:'대전'})[place.province];
      const candidates = exact?.some(rule => active(rule, day)) ? exact :
        fallbackArea && rates.get(rateKey(place.province, fallbackArea));
      const base = rankRates(candidates, day);
      const ton = rankRates(snapshot.tonRules, day);
      if(!base){
        const sourceRules=candidates||exact;
        const until=sourceRules?.map(rule=>rule.end).filter(Boolean).sort().at(-1);
        const label=place.province+' / '+place.area;
        return missing(!sourceRules?.length?'오산센터 단가 원장에 '+label+' 기본운임 없음':
          sourceRules.every(rule=>rule.end&&rule.end<day)&&until
            ?label+' 기본운임 적용 종료 ('+until+')':label+' 현재 적용 기본운임 확인 필요');
      }
      if(!ton)return missing('현재 적용 1톤 착지 단가 확인 필요');
      const stops = Math.max(0, 1 - ton.included) * ton.perStop;
      const zone = zoneAllowance(snapshot.zones, place, day, stops);
      if (!zone || ![base.amount, ton.amount, stops, zone.amount].every(won)) return missing('주소별 권역수당 확인 필요');
      const surcharges = (snapshot.periodSurcharges || []).filter(rule=>active(rule,day) &&
        (rule.condition==='*' || rule.condition===rateKey(place.province,place.area)));
      const surcharge = surcharges.length ? rankRates(surcharges,day) : {amount:0};
      if (!surcharge || !won(surcharge.amount)) return missing('적용 기간 할증 확인 필요');
      const amount = base.amount + ton.amount + stops + zone.amount + surcharge.amount;
      if (!won(amount)) return missing('산출한 운임 확인 필요');
      const basis = ['오산센터 마감장 · 1톤 용차 · 1착지 · 1회',
        base.province + ' / ' + base.area + ' 기본운임 ' + base.amount.toLocaleString('ko-KR') + '원 (' + base.cell + ')',
        '톤수 가산 ' + ton.amount.toLocaleString('ko-KR') + '원, 추가 착지 ' + stops.toLocaleString('ko-KR') + '원 (' + ton.cell + ')',
        zone.cell && '권역수당 ' + zone.amount.toLocaleString('ko-KR') + '원 (' + zone.cell + ')',
        surcharge.cell && '기간 할증 ' + surcharge.amount.toLocaleString('ko-KR') + '원 (' + surcharge.cell + ')',
        place.exception && '주소 예외 (' + place.exception.cell + ')'].filter(Boolean).join(' · ');
      return {...meta, amount, basis, reason:null,center:'osan',rateRegion:base.province+'/'+base.area};
    })();
    cache.set(key, result);
    return result;
  };
}
