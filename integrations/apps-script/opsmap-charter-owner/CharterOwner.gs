const charterOwnerRange_ = '단가설정!AJ2:BE500';
const charterOwnerOrigin_ = 'https://freshon-admin-1.onrender.com';
const charterOwnerRoute_ = '/internal/opsmap/charter-rates/owner-publish';
const charterOwnerHeartbeatMs_ = 30 * 60 * 1000;
const charterOwnerApproved_ = value => value === '승인' || value === true;
const charterOwnerBlank_ = value => value == null || value === '';
const charterStageOrigin_ = 'https://freshon-admin-stage-preview-template.onrender.com';
const charterStageTrial_ = '__STAGE_VALIDATION_ID__';
const charterStageUntil_ = '__STAGE_VALIDATION_UNTIL__';

function installOpsmapCharterOwnerSync() {
  const accepted = syncOpsmapCharterOwnerRates();
  const lock=LockService.getScriptLock();
  if(!lock.tryLock(1000))throw new Error('CHARTER_OWNER_BUSY');
  try {
    const timers = ScriptApp.getProjectTriggers().filter(trigger =>
      trigger.getHandlerFunction() === 'syncOpsmapCharterOwnerRates' && trigger.getEventType() === ScriptApp.EventType.CLOCK);
    if (timers.length > 1) throw new Error('CHARTER_OWNER_TRIGGER_DUPLICATE');
    if (!timers.length) ScriptApp.newTrigger('syncOpsmapCharterOwnerRates').timeBased().everyMinutes(5).create();
  } finally {lock.releaseLock();}
  console.info('CHARTER_OWNER_SYNC_READY ' + accepted.state);
}

function syncOpsmapCharterOwnerRates(event) {
  let stageHandoff;
  const result=syncOpsmapCharterOwnerRatesPrimary_(event?.triggerUid?handoff=>{stageHandoff=handoff;}:null);
  if(stageHandoff) {
    try {sendOpsmapCharterStageTrial_(event,stageHandoff);}
    catch (_) {console.info('CHARTER_OWNER_STAGE_TRIAL_FAILED');}
  }
  return result;
}

function syncOpsmapCharterOwnerRatesPrimary_(captureStage) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) throw new Error('CHARTER_OWNER_BUSY');
  try {
    const properties = PropertiesService.getScriptProperties();
    let setup;
    try {setup=JSON.parse(properties.getProperty('OPSMAP_CHARTER_SETUP')||'{}');}
    catch {throw new Error('CHARTER_OWNER_SETUP');}
    if(!setup||typeof setup!=='object'||Array.isArray(setup))throw new Error('CHARTER_OWNER_SETUP');
    const {workbook,owner:expectedOwner,key}=setup;
    const owner = Session.getEffectiveUser().getEmail().toLowerCase();
    if (!owner || expectedOwner?.toLowerCase() !== owner || !/^[A-Za-z0-9_-]{15,128}$/.test(workbook || '') ||
        !/^[A-Za-z0-9+/]{43}=$/.test(key || '')) throw new Error('CHARTER_OWNER_SETUP');
    // Sheets Advanced Service is read-only in this project. The workbook and
    // range are fixed by owner config and are never accepted from callers.
    const rows = projectOpsmapCharterOwnerRows_(readOpsmapCharterOwnerRange_(workbook));
    const body = JSON.stringify({schema:1,rows});
    const bodySha = charterOwnerDigest_(body);
    const sentAt = Number(properties.getProperty('OPSMAP_CHARTER_LAST_SENT') || 0);
    const now = Date.now();
    if(captureStage&&now<Date.parse(charterStageUntil_))captureStage({body,bodySha,key});
    const local = new Date(now+9*60*60*1000);
    const minutes = local.getUTCHours()*60+local.getUTCMinutes();
    const working = minutes>=13*60+50 || minutes<7*60;
    if (properties.getProperty('OPSMAP_CHARTER_LAST_HASH') === bodySha &&
        (!working || now - sentAt < charterOwnerHeartbeatMs_))
      return {state:'VERIFIED_NOOP'};
    const issuedAt = new Date(now).toISOString();
    const signed = JSON.stringify(['opsmap-charter-owner-v1',charterOwnerOrigin_,charterOwnerRoute_,issuedAt,bodySha]);
    const signature = charterOwnerHex_(Utilities.computeHmacSha256Signature(
      Utilities.newBlob(signed).getBytes(),Utilities.base64Decode(key)));
    const response = UrlFetchApp.fetch(charterOwnerOrigin_+charterOwnerRoute_,{
      method:'post',contentType:'application/json',payload:body,followRedirects:false,muteHttpExceptions:true,
      headers:{'X-Opsmap-Charter-Issued-At':issuedAt,'X-Opsmap-Charter-Body-Sha256':bodySha,'X-Opsmap-Charter-Signature':signature}
    });
    if(response.getResponseCode()!==200)throw new Error('CHARTER_OWNER_PUBLISH_HTTP_'+response.getResponseCode());
    const receipt=JSON.parse(response.getContentText());
    if(!['VERIFIED_PUBLISHED','VERIFIED_NOOP'].includes(receipt?.state)||!/^[a-f0-9]{64}$/.test(receipt?.version||'')||
      !Number.isFinite(Date.parse(receipt?.verifiedAt)))throw new Error('CHARTER_OWNER_READBACK');
    properties.setProperties({OPSMAP_CHARTER_LAST_HASH:bodySha,OPSMAP_CHARTER_LAST_SENT:String(now)});
    console.info('CHARTER_OWNER_PUBLISH '+receipt.state+' '+receipt.version);
    return {state:receipt.state};
  } finally {lock.releaseLock();}
}

function sendOpsmapCharterStageTrial_(event,{body,bodySha,key}) {
  const now=Date.now(), expiry=Date.parse(charterStageUntil_);
  if(!/^[a-f0-9]{32}$/.test(charterStageTrial_)||!Number.isFinite(expiry)||expiry<=now||expiry-now>4*60*60*1000)return;
  const triggers=ScriptApp.getProjectTriggers().filter(t=>t.getHandlerFunction()==='syncOpsmapCharterOwnerRates'&&
    t.getEventType()===ScriptApp.EventType.CLOCK);
  if(triggers.length!==1||String(triggers[0].getUniqueId())!==String(event.triggerUid))return;
  const sign=(value,bytes)=>Utilities.computeHmacSha256Signature(Utilities.newBlob(value).getBytes(),bytes);
  const stageKey=sign(JSON.stringify(['opsmap-stage-charter-key-v1',charterStageOrigin_,charterStageTrial_,charterStageUntil_]),Utilities.base64Decode(key));
  const issuedAt=new Date(now).toISOString();
  const runId=charterOwnerDigest_(JSON.stringify([charterStageTrial_,String(event.triggerUid),Math.floor(now/300000)]));
  const signature=charterOwnerHex_(sign(JSON.stringify(['opsmap-charter-owner-v1',charterStageOrigin_,
    charterOwnerRoute_,issuedAt,bodySha,runId]),stageKey));
  const response=UrlFetchApp.fetch(charterStageOrigin_+charterOwnerRoute_,{
    method:'post',contentType:'application/json',payload:body,followRedirects:false,muteHttpExceptions:true,
    headers:{'X-Opsmap-Charter-Issued-At':issuedAt,'X-Opsmap-Charter-Body-Sha256':bodySha,
      'X-Opsmap-Charter-Signature':signature,'X-Opsmap-Charter-Clock-Run':runId}
  });
  if(response.getResponseCode()!==200)throw Error('CHARTER_STAGE_TRIAL_HTTP');
  const receipt=JSON.parse(response.getContentText());
  if(receipt.clockRun!==runId)throw Error('CHARTER_STAGE_TRIAL_RECEIPT');
  console.info('CHARTER_OWNER_STAGE_TRIAL_RECEIPT '+runId+' '+receipt.state);
}

function readOpsmapCharterOwnerRange_(workbook) {
  const source=Sheets.Spreadsheets.get(workbook,{
    ranges:[charterOwnerRange_],
    fields:'spreadsheetId,sheets(properties(sheetId,title),data(startRow,startColumn,rowData(values(effectiveValue))))'
  });
  const [sheet]=source.sheets||[], [grid]=sheet?.data||[];
  if(source.spreadsheetId!==workbook||source.sheets?.length!==1||sheet.properties?.sheetId!==430004||
    sheet.properties.title!=='단가설정'||sheet.data?.length!==1||grid.startRow!==1||grid.startColumn!==35||
    !Array.isArray(grid.rowData)||grid.rowData.length>499)
    throw new Error('CHARTER_OWNER_SOURCE_SCOPE');
  const rows=grid.rowData.map(row=>{
    const values=row?.values||[];
    if(!Array.isArray(values)||values.length>22)throw new Error('CHARTER_OWNER_SOURCE_SCOPE');
    return values.map(cell=>{
      const value=cell?.effectiveValue;
      return value?.numberValue??value?.stringValue??value?.boolValue??(value?.errorValue?'#ERROR':null);
    });
  });
  while(rows.length>1&&rows.at(-1).every(charterOwnerBlank_))rows.pop();
  return rows;
}

function projectOpsmapCharterOwnerRows_(values) {
  const expected=['구분','기준권역','톤수','기본운임','적용 시작일','적용 종료일','적용 승인',
    '유형','조건','톤수','기준 금액','가산','포함 착지','추가 착지 단가','방식','우선순위·예외','시작일','종료일','사용','승인','근거'];
  if (!Array.isArray(values) || values.length < 3 || values.length >= 499 ||
      !expected.every((cell,index)=>values[0][index]===cell)) throw new Error('CHARTER_OWNER_SOURCE_HEADER');
  const businessTypes=new Set(['지역 기본','톤수·착지','권역수당','신규 권역수당','기간 할증','주소 예외']);
  const regionalStart=398; // AJ400 is the first cell of the regional table in AJ2:BE500.
  const regionalHeader=['센터','지역','회당 용차단가','적용 여부','비고'];
  const hasRegionalTable=values[regionalStart]?.[0]===regionalHeader[0];
  const rows=[expected];
  const osanEnd=hasRegionalTable?regionalStart:values.length;
  for (let index=1;index<osanEnd;index++){
    const original=values[index];
    if(!Array.isArray(original))throw new Error('CHARTER_OWNER_SOURCE_ROW');
    const [periodKind,,periodTon,,,,periodApproval,type,condition,ton]=original;
    const period = charterOwnerApproved_(periodApproval) && periodKind!=='척차' &&
      ['',null,undefined,'1톤','*'].includes(periodTon);
    if(period&&!['용차','지역 기본','공통'].includes(periodKind))throw new Error('CHARTER_OWNER_PERIOD_TYPE');
    let current = businessTypes.has(type) && original[18]==='사용' &&
      (charterOwnerBlank_(original[19])||charterOwnerApproved_(original[19])) &&
      (charterOwnerBlank_(original[16])&&charterOwnerBlank_(original[17])||charterOwnerApproved_(original[19])) &&
      (type!=='기간 할증'&&type!=='신규 권역수당'||charterOwnerApproved_(original[19]));
    if(type==='주소 예외')current=current&&/^인천\s*\/\s*영종도\s*\/\s*인천(?:광역시|시)? (?:중구|영종구) \S+ \d+(?:-\d+)?$/.test(condition||'');
    if(type==='톤수·착지')current=current&&ton==='1톤'&&['*','용차'].includes(condition);
    if(type==='지역 기본')current=current&&['',null,undefined,'1톤','*'].includes(ton);
    if(type==='권역수당'||type==='신규 권역수당'||type==='기간 할증')current=current&&['1톤','1*','*'].includes(ton);
    // Preserve the source row numbers for workbook citations without copying
    // unrelated rows, owner notes, customer names or driver settlement detail.
    const row=Array.from({length:20},(_,i)=>
      (i<7?period:current)?original[i]??null:null);
    rows.push(row);
  }
  if(hasRegionalTable){
    if(!regionalHeader.every((field,index)=>values[regionalStart][index]===field))
      throw new Error('CHARTER_OWNER_REGIONAL_HEADER');
    rows.push(regionalHeader);
    const provinces={영남:new Set(['부산','대구','울산','경북','경남']),호남:new Set(['광주','전북','전남'])};
    const seen=new Set();
    for(let index=regionalStart+1;index<values.length;index++){
      const entry=values[index];
      if(!Array.isArray(entry))throw new Error('CHARTER_OWNER_REGIONAL_ROW');
      const [center,region,amount,use]=entry;
      if(entry.slice(0,5).every(charterOwnerBlank_)){rows.push([]);continue;}
      const terms=typeof region==='string'?region.split('/').map(value=>value.trim()):[];
      const [province,area]=terms;
      if(terms.length!==2||!provinces[center]?.has(province)||!/^[가-힣]{1,12}$/.test(area||'')||
          !Number.isSafeInteger(amount)||amount<=0||!['사용','미사용'].includes(use))
        throw new Error('CHARTER_OWNER_REGIONAL_ROW');
      const key=[center,province,area].join('/');
      if(seen.has(key))throw new Error('CHARTER_OWNER_REGIONAL_DUPLICATE');
      seen.add(key);
      rows.push([center,region,amount,use]);
    }
  }
  while(rows.length>1&&rows.at(-1).every(charterOwnerBlank_))rows.pop();
  return rows;
}

function charterOwnerDigest_(body) {
  return charterOwnerHex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,body,Utilities.Charset.UTF_8));
}

function charterOwnerHex_(bytes) {
  return bytes.map(byte=>(byte&255).toString(16).padStart(2,'0')).join('');
}
