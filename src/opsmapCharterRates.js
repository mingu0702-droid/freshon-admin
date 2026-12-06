import {createHash, createPrivateKey, sign} from 'node:crypto';
import {readFileSync, statSync} from 'node:fs';
import {readBoundedHubText} from './opsmap-abc/boundedHubResponse.js';

const sheetId = 430004;
const tokenUrl = 'https://oauth2.googleapis.com/token';
const scope = 'https://www.googleapis.com/auth/spreadsheets.readonly';
const gridRange = {sheetId, startRowIndex:1, endRowIndex:500, startColumnIndex:35, endColumnIndex:57};
const periodHeader = ['구분','기준권역','톤수','기본운임','적용 시작일','적용 종료일','적용 승인'];
const currentHeader = ['유형','조건','톤수','기준 금액','가산','포함 착지','추가 착지 단가','방식','우선순위·예외','시작일','종료일','사용','승인','근거'];
const regionalHeader = ['센터','지역','회당 용차단가','적용 여부','비고'];
const regionalStart = 398; // Row 400 in the existing AJ2:BE500 owner feed.
const regionalProvinces={영남:new Set(['부산','대구','울산','경북','경남']),호남:new Set(['광주','전북','전남'])};
const provinces = new Set('서울 부산 대구 인천 광주 대전 울산 경기 강원 충북 충남 세종 전북 전남 경북 경남 제주'.split(' '));
const splitTerms = value => String(value || '').split('/').map(value => value.trim()).filter(Boolean);
const clean = value => typeof value === 'string' ? value.normalize('NFKC').trim() : '';
const failure = code => Error('CHARTER_RATES_' + code);
const kstDay = now => new Date(now + 9 * 3600000).toISOString().slice(0,10);
const activeApproval = approval => approval === '승인' || approval === true;
const isEmpty = value => value === '' || value == null;
const maxBytes = 131072;

function day(value) {
  if (isEmpty(value)) return null;
  const asDate = Number.isInteger(value) && value >= 36526 && value <= 73415 ?
    new Date(Date.UTC(1899,11,30) + value * 86400000).toISOString().slice(0,10) : clean(value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(asDate) || !Number.isFinite(Date.parse(asDate)) ||
    new Date(asDate).toISOString().slice(0,10) !== asDate) throw failure('DATE');
  return asDate;
}

function dates(startValue,endValue) {
  const start = day(startValue), end = day(endValue);
  if (start && end && end < start) throw failure('DATE_RANGE');
  return {start,end};
}

function number(value, minimum = 0) {
  if (!Number.isSafeInteger(value) || value < minimum) throw failure('AMOUNT');
  return value;
}

function baseRate({condition,ton,amount,period,range,cell}) {
  const [province,area,...extra] = splitTerms(condition);
  if (extra.length || !provinces.has(province) || !/^[가-힣]{1,12}$/.test(area || '')) throw failure('AREA');
  // The obsolete Chungnam labels have no administrative match. Sejong's
  // published legacy label describes the same destination, with no rate change.
  return {province:province === '충남' && area === '세종' ? '세종' : province,area,ton,amount:number(amount,1),period,...range,cell};
}

function parseZone({condition, amount, mode, priority, range, cell, period}) {
  const terms = splitTerms(condition);
  if (mode === '대체') {
    if (!['ISY','ISD','ISG','ISDG','ISYM','YJ','BO','WH'].includes(priority)) throw failure('ZONE_CONDITION');
    return {condition:priority,amount:number(amount),mode,...range,cell,period};
  }
  const rank = /^([0-9]+)(?:\s*·\s*척 제외)?$/.exec(priority);
  if (!rank || !['정액','최소보정'].includes(mode) || !terms.length || terms.some(term=>!/^[가-힣]+$/.test(term))) {
    throw failure('ZONE_CONDITION');
  }
  const hasProvinces = terms.every(term => provinces.has(term));
  const requiresDifferentAreas = /\s+\/\s+/.test(condition) && !hasProvinces;
  return {amount:number(amount),mode,priority:number(Number(rank[1]),1),
    provinces:hasProvinces?terms:[],areas:hasProvinces?[]:terms,requiresDifferentAreas,...range,cell};
}

export function projectCharterRateSheet(values, now = Date.now()) {
  if (!Array.isArray(values) || values.length < 3 || values.length >= 499 ||
    values.some(row => !Array.isArray(row) || row.length > 22 || row.some(cell => String(cell ?? '').length > 1000))) {
    throw failure('SHEET_RANGE');
  }
  if (![...periodHeader,...currentHeader].every((title,index) => values[0][index] === title)) throw failure('SHEET_HEADER');
  const rates = [], tonRules = [], zones = [], exceptions = [], periodSurcharges = [];
  const regionalRows=values.slice(regionalStart);
  const hasRegionalTable=regionalRows[0]?.[0]==='센터';
  const regionalRates=[];
  if(hasRegionalTable){
    if(!regionalHeader.every((title,i)=>regionalRows[0][i]===title))throw failure('REGIONAL_HEADER');
    const seen=new Set();
    for(const [i,row] of regionalRows.slice(1).entries()){
      const [center,region,amount,use,note]=row;
      if([center,region,amount,use,note].every(isEmpty))continue;
      const [province,area,...extra]=splitTerms(region);
      const key=[center,province,area].join('/');
      if(!regionalProvinces[center]?.has(province)||!/^[가-힣]{1,12}$/.test(area||'')||extra.length||
        !['사용','미사용'].includes(use)||seen.has(key))throw failure('REGIONAL_ROW');
      seen.add(key);
      const fee=number(amount,1);
      if(use==='사용')regionalRates.push({center:center==='영남'?'yeongnam':'honam',province,area,amount:fee,cell:'AL'+(401+i)});
    }
  }
  for (const [index,row] of values.slice(1).entries()) {
    const rowNumber = index + 3;
    const [kind,periodArea,periodTon,periodAmount,periodStart,periodEnd,periodApproval] = row;
    const [type,condition,ton,amount,addition,included,perStop,mode,priority,start,end,use,approval] = row.slice(7);
    const typeName = clean(type), tonName = clean(ton), area = clean(condition), precedence = clean(String(priority ?? ''));

    if (activeApproval(periodApproval) && ['','*','1톤'].includes(clean(periodTon))) {
      if (!['용차','지역 기본','공통'].includes(clean(kind))) {
        if (clean(kind) !== '척차') throw failure('PERIOD_TYPE');
      } else {
        const range = dates(periodStart,periodEnd);
        if (!range.start) throw failure('PERIOD_START');
        rates.push(baseRate({condition:periodArea,ton:clean(periodTon),amount:periodAmount,period:true,range,cell:'AM'+rowNumber}));
      }
    }
    if (use !== '사용' || !isEmpty(approval) && !activeApproval(approval)) continue;
    if (typeName === '지역 기본' && ['', '*', '1톤'].includes(tonName)) {
      const range = dates(start,end);
      if ((range.start || range.end) && !activeApproval(approval)) continue;
      rates.push(baseRate({condition:area,ton:tonName,amount,period:!!range.start,range,cell:'AT'+rowNumber}));
    }
    if (typeName === '톤수·착지' && ['*','용차'].includes(area) && tonName === '1톤') {
      const range = dates(start,end);
      if ((range.start || range.end) && !activeApproval(approval)) continue;
      tonRules.push({amount:number(addition),included:number(included),perStop:number(perStop),
        period:!!range.start,ton:area==='용차'?tonName:'',...range,cell:'AU'+rowNumber+':AW'+rowNumber});
    }
    if (typeName === '주소 예외') {
      const range = dates(start,end);
      if ((range.start || range.end) && !activeApproval(approval)) continue;
      const [province,destination,term,...tail] = splitTerms(area);
      if (!provinces.has(province) || !destination || !term || tail.length) throw failure('ADDRESS_RULE');
      // A named branch alone provides no address evidence for an address-only review.
      if (province === '인천' && /^인천(?:광역시|시)? (?:중구|영종구) \S+ \d/.test(term)) {
        exceptions.push({province,area:destination,address:term.replace(/^인천(?:광역시|시)? (?:중구|영종구) /,''),
          priority:number(Number(precedence),1),...range,cell:'AR'+rowNumber});
      }
    }
    if (['권역수당','신규 권역수당'].includes(typeName) && ['*','1*','1톤'].includes(tonName)) {
      const range = dates(start,end);
      if ((range.start || range.end || typeName === '신규 권역수당') && !activeApproval(approval)) continue;
      zones.push(parseZone({condition:area,amount,mode:clean(mode),priority:precedence,range,
        cell:'AT'+rowNumber,period:!!range.start}));
    }
    if (typeName === '기간 할증' && activeApproval(approval) && ['*','1*','1톤'].includes(tonName)) {
      const range = dates(start,end);
      if (!range.start) throw failure('SURCHARGE_START');
      const [province,region,...tail] = splitTerms(area);
      if (area !== '*' && (tail.length || !provinces.has(province) || !/^[가-힣]{1,12}$/.test(region || ''))) {
        throw failure('SURCHARGE_SCOPE');
      }
      periodSurcharges.push({condition:area === '*' ? '*' : province+'/'+region,amount:number(amount),period:true,
        ton:tonName==='1톤'?tonName:'',...range,cell:'AT'+rowNumber});
    }
  }
  if (!rates.some(rule => !rule.period) || !tonRules.length) throw failure('SHEET_INCOMPLETE');
  exceptions.sort((a,b)=>b.priority-a.priority);
  const data = {rates,tonRules,zones,exceptions,periodSurcharges,...(hasRegionalTable&&{regionalRates})};
  return {...data,version:createHash('sha256').update(JSON.stringify(data)).digest('hex'),verifiedAt:new Date(now).toISOString()};
}

function credentials(env) {
  const dedicated = env.OPSMAP_CHARTER_GOOGLE_SERVICE_ACCOUNT_FILE || env.OPSMAP_CHARTER_GOOGLE_SERVICE_ACCOUNT_JSON_BASE64;
  const file = dedicated ? env.OPSMAP_CHARTER_GOOGLE_SERVICE_ACCOUNT_FILE : env.OPSMAP_STAGE_DRIVER_GOOGLE_SERVICE_ACCOUNT_FILE;
  const encoded = dedicated ? env.OPSMAP_CHARTER_GOOGLE_SERVICE_ACCOUNT_JSON_BASE64 :
    env.OPSMAP_STAGE_DRIVER_GOOGLE_SERVICE_ACCOUNT_JSON_BASE64 || (!file && env.GOOGLE_SERVICE_ACCOUNT_JSON_BASE64);
  if (!file && !encoded) throw failure('CREDENTIAL_MISSING');
  try {
    if (file && (encoded || !/^\/etc\/secrets\/[A-Za-z0-9._-]+\.json$/.test(file) || statSync(file).size>16384)) throw Error();
    if (!file && (encoded.length>22000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded))) throw Error();
    const data = JSON.parse(file?readFileSync(file,'utf8'):Buffer.from(encoded,'base64').toString('utf8'));
    if (data.type !== 'service_account' || !/^[^\s@]{1,256}@[^\s@]{1,256}\.gserviceaccount\.com$/.test(data.client_email || '')) throw Error();
    const key = createPrivateKey(data.private_key);
    if (key.asymmetricKeyType !== 'rsa') throw Error();
    return {email:data.client_email,key};
  } catch {
    throw failure('CREDENTIAL_INVALID');
  }
}

export async function readOsanCharterRateSheet({env=process.env,fetchImpl=fetch,now=Date.now}={}) {
  const bookId=env.OPSMAP_CHARTER_SPREADSHEET_ID;
  if (!/^[a-zA-Z0-9_-]{15,128}$/.test(bookId||'')) throw failure('SHEET_CONFIG');
  const {email,key}=credentials(env), signal=AbortSignal.timeout(4500);
  const issued=Math.floor(now()/1000);
  const jwtPart=value=>Buffer.from(JSON.stringify(value)).toString('base64url');
  const unsigned=jwtPart({alg:'RS256',typ:'JWT'})+'.'+jwtPart({iss:email,scope,aud:tokenUrl,iat:issued,exp:issued+3600});
  const assertion=unsigned+'.'+sign('RSA-SHA256',Buffer.from(unsigned),key).toString('base64url');
  async function getJson(url, step, limit, options) {
    const response=await fetchImpl(url,{...options,signal,redirect:'error',cache:'no-store'});
    if (!response.ok) {
      void response.body?.cancel().catch(()=>{});
      throw failure(step+'_HTTP_'+response.status);
    }
    return JSON.parse(await readBoundedHubText(response,limit,signal));
  }
  const token=await getJson(tokenUrl,'TOKEN',16384,{method:'POST',
    body:new URLSearchParams({grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion})});
  if (!/^[\x21-\x7e]{1,4096}$/.test(token?.access_token || '')) throw failure('OAUTH');
  const sheet=await getJson('https://sheets.googleapis.com/v4/spreadsheets/'+bookId+'/values:batchGetByDataFilter',
    'SHEET',maxBytes,{method:'POST',headers:{Authorization:'Bearer '+token.access_token,'Content-Type':'application/json'},
      body:JSON.stringify({dataFilters:[{gridRange}],majorDimension:'ROWS',valueRenderOption:'UNFORMATTED_VALUE',dateTimeRenderOption:'SERIAL_NUMBER'})});
  const [match]=sheet.valueRanges || [];
  if (sheet.spreadsheetId !== bookId || sheet.valueRanges?.length !== 1 ||
    match?.dataFilters?.length !== 1 || match.dataFilters[0]?.gridRange?.sheetId !== sheetId ||
    !/^'?단가설정'?!AJ2:BE500$/.test(match?.valueRange?.range || '')) throw failure('SHEET_SCOPE');
  return match.valueRange.values;
}

export function createCharterRateReader({readSheet=readOsanCharterRateSheet,readPublished,now=Date.now,report=()=>{}}={}) {
  let lastVerified, pending, refreshAfter=0, lastFailure, sourceStale=false, revision=0;
  function refresh() {
    if(pending)return pending;
    const expected=revision;
    pending=Promise.resolve().then(async()=>{
      const received=readPublished?await readPublished():{snapshot:projectCharterRateSheet(await readSheet(),now())};
      if(expected!==revision)return;
      const verified=received?.snapshot;
      if(!verified)throw failure('ARCHIVE_EMPTY');
      const stale=received.stale===true;
      const changed=lastVerified?.version!==verified.version||lastFailure||sourceStale!==stale;
      lastVerified=verified;sourceStale=stale;lastFailure=null;
      refreshAfter=now()+5*60_000;
      if(changed)report({state:stale?'LAST_VERIFIED_RETAINED':'VERIFIED',version:verified.version,verifiedAt:verified.verifiedAt});
    }).catch(error=>{
      if(expected!==revision)return;
      const code=/^CHARTER_RATES_[A-Z0-9_]+$/.test(error?.message||'')?error.message:'CHARTER_RATES_UPSTREAM';
      if(lastFailure!==code)report({state:lastVerified?'LAST_VERIFIED_RETAINED':'UNAVAILABLE',code,
        version:lastVerified?.version||null,verifiedAt:lastVerified?.verifiedAt||null});
      lastFailure=code;refreshAfter=now()+30_000;
    }).finally(()=>{pending=null;});
    return pending;
  }
  const read=async()=>{
    if(now()>=refreshAfter)await refresh();
    if(!refreshAfter)await refresh();
    return {snapshot:lastVerified||null,stale:!!lastVerified&&(sourceStale||!!lastFailure),day:kstDay(now()),error:lastFailure||null};
  };
  read.invalidate=()=>{revision++;refreshAfter=0;};
  return read;
}

export function mountCharterRates(app,{requireStaff,read=createCharterRateReader()}={}) {
  app.get('/api/charter-rates',requireStaff,async(req,res)=>{
    res.set('Cache-Control','private, no-store').vary('Cookie');
    if (Object.keys(req.query).length) return res.status(400).json({error:'CHARTER_RATES_QUERY'});
    const rates=await read();
    return requireStaff(req,res,()=>res.status(rates.snapshot?200:503).json(rates));
  });
}
