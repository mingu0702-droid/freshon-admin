// Owner-only WMS Apps Script candidate. Uses the existing external_request scope.
const OPSMAP_WMS_HANDOFF_ROUTE_='/internal/opsmap/scheduled-sync/wms-official-round';
const OPSMAP_WMS_HANDOFF_LIMIT_=512*1024;
const OPSMAP_WMS_HANDOFF_AUDIENCES_=[
  'https://freshon-admin-stage-preview-template.onrender.com',
  'https://freshon-admin-1.onrender.com'
];
const OPSMAP_WMS_PLAN_FIELDS_=['WH_CD','DLVRY_DATE','DISPATCH_NO','DISPATCH_YN','ROUTE_NM','VEHICLE_NO','ROUTE_CD','SELL_AMT','STOP_LOC_CNT'];
const OPSMAP_WMS_DETAIL_FIELDS_=['WH_CD','DLVRY_DATE','DLVRY_NO','DISPATCH_NO','DISPATCH_YN','ROUTE_NM','ROUTE_CD_ORG','ROUTE_CD','CUST_CD','SELL_AMT'];
const OPSMAP_WMS_PAIR_CAPTURE_=new WeakMap();
const OPSMAP_WMS_PAIR_PENDING_=new WeakMap();

function opsmapWmsHex_(bytes){
  return bytes.map(byte=>(byte&255).toString(16).padStart(2,'0')).join('');
}

// 승인된 소유자 코드 릴리스에서만 적용한다. 별도 속성을 설치하지 않는다.
// 이전 야간 허용 프로젝트의 누락된 항목에만 적용하며 명시적 차단을 존중한다.
const OPSMAP_WMS_MORNING_RELEASE_=true;
function opsmapWmsHandoffSettings_(){
  const props=PropertiesService.getScriptProperties();
  let settings;
  try{settings=JSON.parse(props.getProperty('OPSMAP_WMS_OFFICIAL_HANDOFF_V1')||'null');}catch(_){return null;}
  if(settings?.enabled!==true||!OPSMAP_WMS_HANDOFF_AUDIENCES_.includes(settings.audience))return null;
  const encoded=props.getProperty('OPSMAP_WMS_OFFICIAL_CAPABILITY_B64');
  if(!/^[A-Za-z0-9+/]{43}=$/.test(encoded||''))return null;
  const key=Utilities.base64Decode(encoded);
  if(key.length!==32||Utilities.base64Encode(key)!==encoded)return null;
  const nightly=settings.nightly===true;
  const dayRecheck=Object.prototype.hasOwnProperty.call(settings,'dayRecheck')
    ?settings.dayRecheck===true:nightly&&OPSMAP_WMS_MORNING_RELEASE_;
  return {audience:settings.audience,key,nightly,dayRecheck};
}

function opsmapWmsMinimizeRows_(rows,fields){
  if(!Array.isArray(rows)||rows.length>=10000)throw Error('OPSMAP_WMS_HANDOFF_SCOPE');
  return rows.map(source=>{
    const record={};
    for(const field of fields){
      const value=source[field];
      if(value==null)continue;
      if(!(typeof value==='string'&&value.length<=200)&&!Number.isSafeInteger(value))
        throw Error('OPSMAP_WMS_HANDOFF_SCOPE');
      record[field]=value;
    }
    return record;
  });
}

function opsmapCaptureWmsOfficialRound_(report,day,checkedAt,plans,dispatch){
  try{
    if(report?.code!=='011'||!report.fullyReconciled||!opsmapWmsHandoffSettings_())return;
    OPSMAP_WMS_PAIR_CAPTURE_.set(report,{day,observedAt:new Date(checkedAt).toISOString(),
      plans:opsmapWmsMinimizeRows_(plans,OPSMAP_WMS_PLAN_FIELDS_),
      dispatch:opsmapWmsMinimizeRows_(dispatch,OPSMAP_WMS_DETAIL_FIELDS_)});
  }catch(_){/* Optional handoff capture cannot change the WMS sheet result. */}
}

function opsmapWmsPairPayload_(date,id,observedAt,plans,dispatch){
  const stamp={date,warehouse:'011',roundId:id,observedAt:new Date(observedAt).toISOString()};
  const payload=JSON.stringify({plan:{...stamp,rows:plans},dispatch:{...stamp,rows:dispatch}});
  return Utilities.newBlob(payload).getBytes().length<=OPSMAP_WMS_HANDOFF_LIMIT_?payload:null;
}

function opsmapQueueWmsOfficialRound_(reports,job,outcome,lease){
  try{
    if(outcome?.ok!==true||outcome.published!==true||outcome.metadataPending||lease?.id!==job.id||
        !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(job.id||''))return;
    const osan=reports?.find(report=>report.code==='011'&&report.fullyReconciled===true);
    if(!osan)return;
    const capture=OPSMAP_WMS_PAIR_CAPTURE_.get(osan);
    OPSMAP_WMS_PAIR_CAPTURE_.delete(osan);
    if(!capture||capture.day!==job.day)return;
    const captured=Date.parse(capture.observedAt);
    const payload=opsmapWmsPairPayload_(job.day,job.id,captured,capture.plans,capture.dispatch);
    if(payload)OPSMAP_WMS_PAIR_PENDING_.set(lease,{date:job.day,captured,payload});
  }catch(_){/* The native sheet keeps its verified state. */}
}

function opsmapSendWmsOfficialRound_(lease){
  const pair=OPSMAP_WMS_PAIR_PENDING_.get(lease);
  OPSMAP_WMS_PAIR_PENDING_.delete(lease);
  if(!pair)return;
  try{
    soOwner_();
    const settings=opsmapWmsHandoffSettings_();
    const now=Date.now();
    if(!settings||now<pair.captured||now-pair.captured>10*60*1000)return;
    opsmapPostWmsOfficialRound_(pair,settings,now);
  }catch(_){
    console.warn('OPSMAP_WMS_HANDOFF_NOT_ACKNOWLEDGED');
  }
}

function opsmapPostWmsOfficialRound_(pair,settings,now){
  const issuedAt=new Date(now).toISOString();
  const bodySha=opsmapWmsHex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,Utilities.newBlob(pair.payload).getBytes()));
  const signed=JSON.stringify(['opsmap-wms-owner-handoff-v1',settings.audience,OPSMAP_WMS_HANDOFF_ROUTE_,'011',pair.date,issuedAt,bodySha]);
  const signature=opsmapWmsHex_(Utilities.computeHmacSha256Signature(Utilities.newBlob(signed).getBytes(),settings.key));
  const response=UrlFetchApp.fetch(settings.audience+OPSMAP_WMS_HANDOFF_ROUTE_,{
    method:'post',contentType:'application/json; charset=utf-8',payload:pair.payload,
    followRedirects:false,muteHttpExceptions:true,validateHttpsCertificates:true,
    headers:{'X-Opsmap-Wms-Date':pair.date,'X-Opsmap-Wms-Issued-At':issuedAt,
      'X-Opsmap-Wms-Body-Sha256':bodySha,'X-Opsmap-Wms-Signature':signature}
  });
  const status=response.getResponseCode();
  if(pair.probe){
    if(status===200){
      const body=JSON.parse(response.getContentText());
      if(body?.date===pair.date&&['INDEX_PRESENT','INDEX_ABSENT'].includes(body.state))return body.state;
    }
    throw Error('OPSMAP_WMS_INDEX_UNKNOWN');
  }
  let acknowledged=false;
  if(status===200){
    try{
      const body=JSON.parse(response.getContentText());
      acknowledged=body?.date===pair.date&&['PUBLISHED','VERIFIED_NOOP'].includes(body.state);
    }catch(_){/* A proxy/error response must not acknowledge a publish. */}
  }
  const state=acknowledged?'ACKNOWLEDGED':'NOT_ACKNOWLEDGED';
  console.log(JSON.stringify({component:'opsmap-wms-official-handoff',date:pair.date,state,status}));
  return state;
}

const OPSMAP_WMS_NIGHT_STATE_='OPSMAP_WMS_OFFICIAL_NIGHT_V1';
const OPSMAP_WMS_NIGHT_RUN_MS_=110*1000;
const OPSMAP_WMS_NIGHT_START_=21*60+10;
const OPSMAP_WMS_NIGHT_END_=22*60+10;

function opsmapNightWmsDay_(started){
  const kst=new Date(started+9*60*60*1000);
  const minute=kst.getUTCHours()*60+kst.getUTCMinutes();
  return Number.isFinite(started)&&minute>=OPSMAP_WMS_NIGHT_START_&&minute<OPSMAP_WMS_NIGHT_END_?
    new Date(kst.getTime()+24*60*60*1000).toISOString().slice(0,10):null;
}

function opsmapOwnNightWmsClock_(event,receipt,started){
  if(receipt?.ok!==true||receipt.source!=='30-minute-clock'||!event?.triggerUid||
      !/^[FR]\d+_\d{13}$/.test(receipt.requestId||'')||!Number.isFinite(receipt.scheduledAt)||
      started-receipt.scheduledAt>45*60*1000||receipt.scheduledAt>Date.now()||
      String(event.triggerUid)!==sonState_('TRIGGERS')?.clock)return false;
  const request=sonState_(SON_CLOCK_REQUEST_PREFIX_+receipt.requestId);
  return request?.first===false&&request.uid===String(event.triggerUid)&&
    request.scheduledAt===receipt.scheduledAt&&request.day===sopKstDay_(new Date(started));
}

// 두 독립 관측의 업무 원천 행을 비교한다. 비교용 문자열은 메모리에서만 사용하고
// 실제 전송은 기존 허용 필드로 제한한다. 행 순서와 객체 필드 순서는 무관하다.
function opsmapWmsWaveIdentity_(plans,dispatch){
  function canonical(value){
    if(Array.isArray(value))return value.map(canonical);
    if(!value||typeof value!=='object')return value;
    return Object.keys(value).sort().map(name=>[name,canonical(value[name])]);
  }
  const rows=list=>list.map(row=>{
    const source={};
    for(const field of Object.keys(row)){
      if(field==='addressHash'||OPSMAP_WMS_PLAN_FIELDS_.includes(field)||OPSMAP_WMS_DETAIL_FIELDS_.includes(field)||
          /(?:STOP|LOC_|ADDR|DEST|CANCEL|CNCL|SPLIT|DIVIDE|DLVRY|DISPATCH|ORDER|ORD_|_STATUS|_STATE|_SEQ|ROUTE|_VER)/.test(field))
        source[field]=row[field];
    }
    return JSON.stringify(canonical(source));
  }).sort();
  return JSON.stringify([rows(plans),rows(dispatch)]);
}

function opsmapWmsCountedRows_(response,ymd){
  const rows=swfRows_(response,'011',ymd);
  const body=soAdapterJson_(response.getContentText('UTF-8'));
  if(!Number.isSafeInteger(body?.DS_TOTALCOUNT)||!Array.isArray(body.DS_OUT)||
     body.DS_TOTALCOUNT!==body.DS_OUT.length||!Array.isArray(rows)||rows.length!==body.DS_TOTALCOUNT)
    throw Error('OPSMAP_WMS_COUNT_MISMATCH');
  return rows;
}

function opsmapWmsShipmentProof_(row){
  return typeof row.addressHash==='string'&&/^[a-f0-9]{64}$/.test(row.addressHash)?row.addressHash:null;
}

function opsmapWmsStopProof_(report,plans,dispatch){
  // 원본 시트 계산과 분리. 오직 착수 불일치만 있는 경우 재검증한다.
  if(report?.code!=='011'||!report.stopMismatches||report.stopMismatches!==report.unmatched||
      report.stopConflicts!==0||report.dispatchMismatches!==0||report.unresolvedRows!==0||
      report.duplicateRows!==0||report.processedRows!==dispatch.length||report.amountMismatches!==0||
      report.emptyDetailWithAmount||report.amountVerification?.difference!==0||
      report.assignedRows+report.unassignedDispatchRows!==dispatch.length||
      report.planUnassignedAmount!=null&&report.planUnassignedAmount!==report.unassignedAmount)return false;
  const assigned=new Map();
  for(const row of dispatch){
    if(row.DISPATCH_YN!=='Y')continue;
    const key=String(row.DISPATCH_NO).trim();
    if(!assigned.has(key))assigned.set(key,[]);
    assigned.get(key).push(row);
  }
  let verified=0;
  for(const plan of plans){
    if(plan.DISPATCH_YN==='N')continue;
    const rows=assigned.get(String(plan.DISPATCH_NO).trim())||[];
    const count=Number(String(plan.STOP_LOC_CNT).replace(/,/g,''));
    const byCustomer=new Map();
    for(const row of rows){
      const code=String(row.CUST_CD).trim();
      if(!byCustomer.has(code))byCustomer.set(code,[]);
      byCustomer.get(code).push(row);
    }
    if(count===byCustomer.size)continue;
    if(count<=byCustomer.size||count!==rows.length)return false;
    for(const group of byCustomer.values()){
      if(group.length<2)continue;
      const proofs=group.map(opsmapWmsShipmentProof_);
      if(proofs.some(value=>!value)||new Set(proofs).size!==group.length)return false;
    }
    verified++;
  }
  return verified===report.stopMismatches;
}

function opsmapWmsCheckWave_(plans,dispatch,ymd){
  const fail=()=>{throw Error('OPSMAP_WMS_INCOMPLETE_PAIR');};
  const id=value=>String(value??'').trim().replace(/^(?:null|undefined)$/i,'');
  const amount=value=>{
    if(!/^-?(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(id(value)))fail();
    const n=Number(id(value).replace(/,/g,''));
    if(!Number.isSafeInteger(n))fail();
    return n;
  };
  const groups=new Map(),deliveries=new Set();
  const sameScope=(row,required)=>{
    if((required||id(row.WH_CD))&&id(row.WH_CD).padStart(3,'0')!=='011')fail();
    if((required||id(row.DLVRY_DATE))&&id(row.DLVRY_DATE).replace(/[-.]/g,'')!==ymd)fail();
  };
  for(const row of plans){
    sameScope(row,false);
    amount(row.SELL_AMT);
    const group=id(row.DISPATCH_NO);
    if(groups.has(group))fail();
    if(!group){
      if(id(row.DISPATCH_YN)!=='N'||id(row.ROUTE_NM)!=='미배정')fail();
    }else if(amount(row.STOP_LOC_CNT)<0||!(id(row.ROUTE_NM)||id(row.VEHICLE_NO)||id(row.ROUTE_CD)))fail();
    groups.set(group,{expected:amount(row.SELL_AMT),sum:0});
  }
  for(const row of dispatch){
    sameScope(row,true);
    amount(row.SELL_AMT);
    if(row.addressHash!=null&&!opsmapWmsShipmentProof_(row))fail();
    const delivery=id(row.DLVRY_NO),group=id(row.DISPATCH_NO);
    if(!delivery||deliveries.has(delivery)||!id(row.CUST_CD))fail();
    deliveries.add(delivery);
    const totals=groups.get(group);
    if(totals){
      totals.sum+=amount(row.SELL_AMT);
      if(!Number.isSafeInteger(totals.sum))fail();
    }
    if(group){
      if(id(row.DISPATCH_YN)!=='Y'||!groups.has(group)||!(id(row.ROUTE_CD_ORG)||id(row.ROUTE_NM)))fail();
    }else if(id(row.DISPATCH_YN)!=='N'||id(row.ROUTE_CD_ORG)||id(row.ROUTE_NM)||id(row.ROUTE_CD))fail();
  }
  // 호차 간 1원 차이가 전체 합계에서 상쇄되어도 같은 판본으로 게시하지 않는다.
  for(const {expected,sum} of groups.values())if(sum!==expected)fail();
}

// 게시 실패가 확실한 전송 전 상태만 오전 보완한다. 과거 버전 및 응답 유실은 재게시 근거가 아니다.
function opsmapWmsPreflight_(started){
  const kst=new Date(started+9*3600000);
  const minute=kst.getUTCHours()*60+kst.getUTCMinutes();
  return minute>=20*60+30&&minute<OPSMAP_WMS_NIGHT_START_?
    new Date(kst.getTime()+86400000).toISOString().slice(0,10):null;
}

function opsmapWmsArmed_(night,date,audience,started){
  return night?.state==='ARMED'&&night.schema===2&&night.date===date&&night.audience===audience&&
    night.sent===false&&night.attempt===0&&Number.isSafeInteger(night.started)&&Number.isSafeInteger(night.at)&&
    night.started<=night.at&&night.at<started&&night.at-night.started<=OPSMAP_WMS_NIGHT_RUN_MS_&&
    opsmapWmsPreflight_(night.started)===date;
}

function opsmapMorningDecision_(night,date,audience,started){
  if(opsmapWmsArmed_(night,date,audience,started))return 'PROBE';
  if(night?.date!==date||night.audience!==audience||night.schema!==2||
      night.attempt!==1||!Number.isSafeInteger(night.started)||!Number.isSafeInteger(night.at)||
      night.started>night.at||night.at>=started||opsmapNightWmsDay_(night.started)!==date)
    return 'NIGHT_UNKNOWN';
  if(night.state==='ACKNOWLEDGED'&&Number.isSafeInteger(night.observedAt)&&
      night.observedAt>=night.started&&night.observedAt<=night.at)return 'NIGHT_PUBLISHED';
  if(night.sent===false&&['SOURCE_INCOMPLETE','SOURCE_CHANGED','SOURCE_PENDING'].includes(night.state))
    return 'RECOVER';
  return 'NIGHT_UNKNOWN';
}

function opsmapRunNightWmsOfficialRound_(event,receipt,started){
  // This hook runs after the existing clock releases its Sheet lease. Its
  // result cannot affect the MIS receipt or any other scheduled job.
  const kst=new Date(started+9*3600000);
  const minute=kst.getUTCHours()*60+kst.getUTCMinutes();
  const morning=kst.getUTCDay()!==0&&minute>=400&&minute<490;
  const preflight=opsmapWmsPreflight_(started);
  const date=morning?kst.toISOString().slice(0,10):preflight||opsmapNightWmsDay_(started);
  if(!date)return;
  const stateKey=morning?'OPSMAP_WMS_OFFICIAL_MORNING_V1':OPSMAP_WMS_NIGHT_STATE_;
  const allowed=value=>morning?value?.dayRecheck:value?.nightly;
  let attempt=1;
  const marker=state=>({schema:2,date,audience:settings.audience,started,at:Date.now(),state,attempt});
  let claimed,current,settings,transmitting=false;
  let stage='SCOPE',samples=0,renewed=false,reason,planRows,detailRows;
  const trace=(state,summary={})=>console.log(JSON.stringify({
    component:'opsmap-wms-official-observation',date,period:morning?'MORNING':'NIGHT',
    attempt,stage,samples,renewed,state,reason,planRows,detailRows,...summary
  }));
  try{
    sonOwnerEffective_();
    settings=opsmapWmsHandoffSettings_();
    if(!allowed(settings)||!opsmapOwnNightWmsClock_(event,receipt,started)||
        Date.now()-started>OPSMAP_WMS_NIGHT_RUN_MS_)return;
    const disposition=()=>opsmapMorningDecision_(sonState_(OPSMAP_WMS_NIGHT_STATE_),date,settings.audience,started);
    if(preflight){
      // 같은 키를 야간 요청이 선점한다. 다시 예약하거나 기존 시도의 상태를 지우지 않는다.
      soLock_(()=>{
        if(Date.now()-started>OPSMAP_WMS_NIGHT_RUN_MS_||sonState_(stateKey)?.date===date)return;
        sonSave_(stateKey,{...marker('ARMED'),sent:false,attempt:0});
        trace('ARMED');
      });
      return;
    }
    const decision=morning?disposition():null;
    if(morning&&decision!=='RECOVER'&&decision!=='PROBE'){trace(decision);return;}
    const probe=decision==='PROBE';
    current=soRead_('ACTIVE','wms');
    if(!current?.file)return;
    claimed=soLock_(()=>{
      if(morning&&disposition()!==decision)return false;
      const old=sonState_(stateKey);
      if(old?.date===date&&(morning||!opsmapWmsArmed_(old,date,settings.audience,started))){
        if(!morning||old.schema!==2||old.sent!==false||old.state!=='SOURCE_PENDING'||old.attempt!==1||old.audience!==settings.audience||
            !Number.isFinite(old.at)||started-old.at<20*60000)return false;
        attempt=2;
      }
      sonSave_(stateKey,marker('ATTEMPTED'));
      return true;
    });
    if(!claimed)return;

    const guard=()=>{
      if((morning&&disposition()!==decision)||Date.now()-started>OPSMAP_WMS_NIGHT_RUN_MS_||!opsmapOwnNightWmsClock_(event,receipt,started)||
          soRead_('ACTIVE','wms')?.file!==current.file)throw Error('OPSMAP_WMS_NIGHT_SCOPE');
    };
    if(probe){
      stage='INDEX';
      guard();
      const payload=JSON.stringify({probe:'OFFICIAL_INDEX',date,warehouse:'011'});
      const result=opsmapPostWmsOfficialRound_({date,payload,probe:true},settings,Date.now());
      if(result!=='INDEX_ABSENT'){
        sonSave_(stateKey,marker(result));trace(result);return;
      }
      trace(result);
    }
    const before=SON_METER_;
    let plans,dispatch,observedAt;
    try{
      SON_METER_={calls:0,check:guard};
      guard();
      const login=()=>{
        stage='LOGIN';
        const session=swfLiveLogin_(sonDriverCredential_(current.file),{});
        guard();
        return session;
      };
      let session=login();
      const ymd=date.replace(/-/g,'');
      let previous=null,stable=false;
      for(let sample=0;sample<3;sample++){
        guard();
        samples++;
        stage='READ';
        const [planResponse,dispatchResponse]=swfSend_([
          swfSpec_(session,'011',ymd,false),swfSpec_(session,'011',ymd,true)
        ]);
        observedAt=Date.now();
        guard();
        const responses=[planResponse,dispatchResponse];
        const statuses=responses.map(response=>response?.getResponseCode?.());
        if(statuses.includes(403))throw Error('WMS_HTTP_403');
        if(statuses.some(value=>[408,429,500,502,503,504].includes(value)))
          throw Error('OPSMAP_WMS_SOURCE_TRANSIENT');
        try{
          plans=opsmapWmsCountedRows_(planResponse,ymd);
          dispatch=opsmapWmsCountedRows_(dispatchResponse,ymd);
        }catch(error){
          // 세션 경계를 넘어 관측을 합치지 않는다. 남은 두 쌍을 읽을 수 있을 때만 갱신한다.
          if(error?.message!=='WMS_AUTH_REJECTED'||renewed||sample>0)throw error;
          guard();
          const check=opsmapWmsHandoffSettings_();
          if(!allowed(check)||check.audience!==settings.audience)throw Error('OPSMAP_WMS_NIGHT_SCOPE');
          renewed=true;
          previous=null;
          session=login();
          continue;
        }
        stage='VERIFY';
        if(!Array.isArray(plans)||!Array.isArray(dispatch)||plans.length>=10000||dispatch.length>=10000)
          throw Error('OPSMAP_WMS_NIGHT_SCOPE');
        planRows=plans.length;detailRows=dispatch.length;
        if(!planRows||!detailRows){
          reason=!planRows&&!detailRows?'EMPTY_PAIR':!planRows?'PLAN_MISSING':'DETAIL_MISSING';
          throw Error('OPSMAP_WMS_SOURCE_PENDING');
        }
        const report=swfReport_(plans,dispatch,'011');
        if(report?.code!=='011'||(report.fullyReconciled!==true&&!opsmapWmsStopProof_(report,plans,dispatch))||!plans.length||!dispatch.length){
          reason=report?.amountMismatches?'AMOUNT_MISMATCH':report?.stopMismatches?'STOP_MISMATCH':
            report?.duplicateRows?'DUPLICATE_ID':'PLAN_DETAIL_MISMATCH';
          throw Error('OPSMAP_WMS_NIGHT_UNVERIFIED');
        }
        opsmapWmsCheckWave_(plans,dispatch,ymd);
        const identity=opsmapWmsWaveIdentity_(plans,dispatch);
        if(previous===identity){stable=true;break;}
        previous=identity;
      }
      if(!stable){
        throw Error('OPSMAP_WMS_SOURCE_CHANGED');
      }
    }finally{SON_METER_=before;}
    guard();
    const fresh=opsmapWmsHandoffSettings_();
    if(!allowed(fresh)||fresh.audience!==settings.audience)throw Error('OPSMAP_WMS_NIGHT_SCOPE');
    stage='PAYLOAD';
    const payload=opsmapWmsPairPayload_(date,Utilities.getUuid(),observedAt,
      opsmapWmsMinimizeRows_(plans,OPSMAP_WMS_PLAN_FIELDS_),opsmapWmsMinimizeRows_(dispatch,
        OPSMAP_WMS_DETAIL_FIELDS_.concat('addressHash')));
    if(!payload){reason='PAYLOAD_LIMIT';throw Error('OPSMAP_WMS_NIGHT_UNVERIFIED');}
    const wire=probe?JSON.stringify({...JSON.parse(payload),onlyIfAbsent:true}):payload;
    if(probe&&Utilities.newBlob(wire).getBytes().length>OPSMAP_WMS_HANDOFF_LIMIT_){
      reason='PAYLOAD_LIMIT';throw Error('OPSMAP_WMS_NIGHT_UNVERIFIED');
    }
    const totals={assignedRows:0,unassignedRows:0,assignedAmount:0,unassignedAmount:0,stops:0};
    const numeric=value=>Number(String(value).replace(/,/g,''));
    for(const row of plans)if(row.DISPATCH_NO){
      totals.stops+=numeric(row.STOP_LOC_CNT);
      totals.assignedAmount+=numeric(row.SELL_AMT);
    }
    for(const row of dispatch){
      if(row.DISPATCH_YN==='N'){
        totals.unassignedRows++;
        totals.unassignedAmount+=numeric(row.SELL_AMT);
      }else totals.assignedRows++;
    }
    stage='HANDOFF';
    transmitting=true;
    const state=opsmapPostWmsOfficialRound_({date,captured:observedAt,payload:wire},fresh,Date.now());
    sonSave_(stateKey,{...marker(state),observedAt});
    trace(state,{observedAt,...totals});
  }catch(error){
    if(!claimed)return;
    // 재확인은 전송 전 일시 장애에만 허용한다. 전송 결과가 불명확하면 절대 재전송하지 않는다.
    if(!reason)reason=stage==='INDEX'?'INDEX_UNKNOWN':
      error?.message==='OPSMAP_WMS_COUNT_MISMATCH'?'ROW_COUNT':
      error?.message==='OPSMAP_WMS_INCOMPLETE_PAIR'?'PAIR_VALIDATION':
      error?.message==='OPSMAP_WMS_NIGHT_SCOPE'?'SCOPE_OR_TIMEOUT':undefined;
    const pending=!transmitting&&(stage==='INDEX'||
      stage==='VERIFY'&&error?.message==='OPSMAP_WMS_SOURCE_PENDING'||
      stage==='READ'&&(error?.message==='OPSMAP_WMS_SOURCE_TRANSIENT'||
        /^WMS_HTTP_(408|429|500|502|503|504)$/.test(error?.message)));
    const state=transmitting?'RESULT_UNKNOWN':pending?(attempt===1?'SOURCE_PENDING':'SOURCE_UNRESOLVED'):
      !morning&&((stage==='VERIFY'&&['OPSMAP_WMS_NIGHT_UNVERIFIED','OPSMAP_WMS_INCOMPLETE_PAIR'].includes(error?.message))||
        (stage==='READ'&&error?.message==='OPSMAP_WMS_COUNT_MISMATCH'))?'SOURCE_INCOMPLETE':
      error?.message==='OPSMAP_WMS_SOURCE_CHANGED'?'SOURCE_CHANGED':
      error?.message==='WMS_AUTH_REJECTED'?'SOURCE_AUTH_REJECTED':
      error?.message==='WMS_HTTP_403'?'SOURCE_FORBIDDEN':'NOT_SENT';
    if(pending||state==='SOURCE_INCOMPLETE'||state==='SOURCE_CHANGED')try{sonSave_(stateKey,{...marker(state),sent:false});}catch(_){trace('MARKER_FAILED');return;}
    trace(state);
  }
}
