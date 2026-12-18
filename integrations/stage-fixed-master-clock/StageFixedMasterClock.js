// Keep this handler in the Stage clock project, separate from the Hub publisher.
const OPSMAP_STAGE_HOURLY_PROFILE = 'STAGE_HOURLY_WMS_V1';
const OPSMAP_STAGE_CLOCK_ENDPOINT = 'https://freshon-admin-stage-preview-template.onrender.com/internal/opsmap/scheduled-sync';
const OPSMAP_PRIMARY_PROFILE = 'PRIMARY_HOURLY_WMS_V1';
const OPSMAP_PRIMARY_AUDIENCE = 'https://freshon-admin-1.onrender.com';
// 원본 요청·인증정보 없이 06시 회차와 재확인 시각만 보존한다.
const OPSMAP_DAILY_UNCONFIRMED_='OPSMAP_DAILY_UNCONFIRMED_V1';
function opsmapRetryDue_(properties,now){
  const state=opsmapDailyState_(properties);
  if(!state||state.held||state.due>now||now>=state.end)return false;
  return properties.getProperty('OPSMAP_PRIMARY_CLOCK_ACK_DAILY')!==String(state.slot);
}
function opsmapDailyState_(properties){
  const value=properties.getProperty(OPSMAP_DAILY_UNCONFIRMED_);
  if(!value)return null;
  const legacy=/^\d{13}$/.test(value);
  let item;
  try{item=legacy?{sent:Number(value),due:Number(value)}:JSON.parse(value);}catch{return null;}
  if(!Number.isSafeInteger(item?.sent)||!Number.isSafeInteger(item.due)||item.due<item.sent)return null;
  const slot=Math.floor(item.sent/3600000);
  if((slot+9)%24!==6)return null;
  // 기존 기동 정책의 마지막 분(07:15)까지만 재접수할 수 있다.
  return {legacy,sent:item.sent,due:item.due,slot,end:slot*3600000+(legacy?60:76)*60000,held:item.held===true};
}
function opsmapDailyPending_(props,sent,due,held=false){
  const end=Math.floor(sent/3600000)*3600000+76*60000;
  const stop=held||!Number.isSafeInteger(due)||due>=end;
  props.setProperty(OPSMAP_DAILY_UNCONFIRMED_,JSON.stringify({sent,due:Number.isSafeInteger(due)?due:end,held:stop}));
  return stop?'REVIEW_REQUIRED':'RETRY_PENDING';
}
function opsmapDailyRetryTime_(response,now){
  const headers=response?.getAllHeaders?.()||{};
  const key=Object.keys(headers).find(k=>k.toLowerCase()==='retry-after');
  const raw=key?String(headers[key]).trim():'0';
  const next=/^\d+$/.test(raw)?now+Number(raw)*1000:Date.parse(raw);
  return Number.isSafeInteger(next)?Math.max(now+65000,next):Infinity;
}
function opsmapStageFixedMasterClockTick(event) {
  return opsmapDispatchClock_(event, false);
}
function opsmapDispatchClock_(event, recovery) {
  let runId = null, lock = null;
  try {
    const properties = PropertiesService.getScriptProperties();
    const raw = properties.getProperty('OPSMAP_STAGE_SYNC_DISPATCH_V1');
    if (!raw) return;

    const settings = JSON.parse(raw);
    if (settings?.enabled !== true) return;
    const primary=settings.profile===OPSMAP_PRIMARY_PROFILE;
    if (settings.profile !== undefined && settings.profile !== OPSMAP_STAGE_HOURLY_PROFILE && !primary) {
      throw Error('OPSMAP_SCHEDULE_PROFILE_SCOPE');
    }
    const hourly = primary||settings.profile === OPSMAP_STAGE_HOURLY_PROFILE;

    const eventId = String(event?.triggerUid ?? '');
    if (recovery) {
      if (!primary || properties.getProperty('OPSMAP_PRIMARY_COLLECTOR_CLOCK_V1')!=='1' ||
          !eventId || eventId!==properties.getProperty('OPSMAP_PRIMARY_HEALTH_TRIGGER_ID')) return;
      const health = ScriptApp.getProjectTriggers().filter(t=>t.getHandlerFunction()==='opsmapPrimaryHealthClockTick');
      if (health.length!==1 || health[0].getTriggerSource()!==ScriptApp.TriggerSource.CLOCK ||
          health[0].getUniqueId()!==eventId) return;
    }
    const triggerId = recovery ? settings.triggerId : eventId;
    const secret = properties.getProperty(primary?'OPSMAP_PRIMARY_CLOCK_SECRET':'OPSMAP_STAGE_SYNC_SCHEDULER_SECRET');
    if (!/^\d{1,30}$/.test(triggerId) || settings.triggerId !== triggerId ||
        typeof secret !== 'string' || secret.length < 32 || secret.length > 512) {
      throw Error('OPSMAP_SCHEDULE_TRIGGER_SCOPE');
    }

    const triggers = ScriptApp.getProjectTriggers().filter(
      trigger => trigger.getHandlerFunction() === 'opsmapStageFixedMasterClockTick'
    );
    if (triggers.length !== 1 || triggers[0].getUniqueId() !== triggerId ||
        triggers[0].getTriggerSource() !== ScriptApp.TriggerSource.CLOCK) {
      throw Error('OPSMAP_SCHEDULE_TRIGGER_SCOPE');
    }

    const account = String(Session.getEffectiveUser().getEmail() || '').trim().toLowerCase();
    const principal = account && stageFixedMasterClockDigest_(account);
    if (!principal || principal !== settings.executorHash) {
      throw Error('OPSMAP_SCHEDULE_EXECUTOR_SCOPE');
    }

    // Match the receipt consumed by verifyOpsmapScheduleReceipt.
    const time = new Date();
    const pending=opsmapDailyState_(properties);
    if(recovery&&(!pending||!opsmapRetryDue_(properties,time.getTime())))return;
    const issuedAt = recovery&&!pending.legacy ? new Date(pending.sent).toISOString() : time.toISOString();
    const slot = recovery ? pending.slot : Math.floor(time.getTime() / 3600000);
    const hour = (slot + 9) % 24;
    if (hourly && hour !== 6 && hour !== 20 && hour !== 21) return;
    const night = hourly && (hour === 20 || hour === 21);
    const origin = night ? 'APPS_SCRIPT_TIME_TRIGGER_WMS_NIGHT' : 'APPS_SCRIPT_TIME_TRIGGER';
    const version = primary?2:1, audience=primary?[OPSMAP_PRIMARY_AUDIENCE]:[];
    const acknowledgment = (primary?'OPSMAP_PRIMARY_CLOCK_ACK_':'OPSMAP_STAGE_CLOCK_ACK_') + (night ? 'WMS_NIGHT' : 'DAILY');
    if (hourly) {
      const candidate = LockService.getScriptLock();
      if (!candidate.tryLock(1000)) return;
      lock = candidate;
      if (properties.getProperty(acknowledgment) === String(slot)) return;
    }
    const date = Utilities.formatDate(time, 'Asia/Seoul', 'yyyy-MM-dd');
    runId = stageFixedMasterClockDigest_(JSON.stringify([version, origin, triggerId, principal, slot,...audience]));
    const retryAt=recovery&&!pending.legacy?time.getTime():undefined;
    const signed = (retryAt!==undefined?'opsmap-daily-retry-v1:'+retryAt+':':'')+JSON.stringify([version, origin, triggerId, principal, issuedAt, slot, date, runId,...audience]);
    const signature = stageFixedMasterClockHex_(
      Utilities.computeHmacSha256Signature(signed, secret, Utilities.Charset.UTF_8)
    );
    // Keep the signed primary run identity while changing its delivery address.
    const collector = primary && properties.getProperty('OPSMAP_PRIMARY_COLLECTOR_CLOCK_V1')==='1';
    const endpoint = primary && !collector ? OPSMAP_PRIMARY_AUDIENCE+'/internal/opsmap/scheduled-sync' : OPSMAP_STAGE_CLOCK_ENDPOINT;
    if (recovery && (!collector || night)) return;
    const daily=collector&&!night;
    if(daily){
      if(recovery){
        if(!opsmapRetryDue_(properties,Date.now())||opsmapDailyState_(properties)?.sent!==pending.sent)return;
        // 잠금 안에서 먼저 소진한다. 실행이 강제 종료돼도 같은 요청을 반복하지 않는다.
        opsmapDailyPending_(properties,pending.sent,pending.due,true);
      }else{
        if(opsmapDailyState_(properties)?.slot===slot)return;
        // GAS가 전송 중 종료되더라도 다음 기존 점검에서 접수를 확인한다.
        opsmapDailyPending_(properties,time.getTime(),time.getTime()+360000);
      }
    }
    const target = endpoint + (night ? '/wms-night' : '');
    const options = {
      method: 'post',
      contentType: 'application/json',
      payload: JSON.stringify({version, origin, triggerId, principal, issuedAt, slot, date, runId, signature, retryAt,
        ...(primary?{audience:OPSMAP_PRIMARY_AUDIENCE}:{})}),
      followRedirects: false,
      muteHttpExceptions: true
    };
    let response;
    try { response = UrlFetchApp.fetch(target, options); }
    catch (failure) { if (!collector) throw failure; }
    // A cold or restarting Free instance can briefly fail before admission.
    // Retry the same signed payload once so an uncertain 202 cannot duplicate work.
    const transient=r=>!r||[502,503,504].includes(r.getResponseCode());
    const now=new Date().getTime();
    const immediate=collector&&!recovery&&transient(response)&&
      (!daily||(now+65000<(slot+1)*3600000&&opsmapDailyRetryTime_(response,now)<=now+65000));
    if(immediate){
      Utilities.sleep(65000);
      try{response=UrlFetchApp.fetch(target,options);}
      catch(error){if(!daily)throw error;response=null;}
    }
    const status = response?.getResponseCode()??null;
    let disposition, retryNotBefore;
    if(daily&&status!==202){
      const canRetry=!recovery&&(status===429||transient(response));
      const sent=recovery?pending.sent:time.getTime();
      const due=opsmapDailyRetryTime_(response,Date.now());
      disposition=opsmapDailyPending_(properties,sent,due,!canRetry);
      if(canRetry&&Number.isSafeInteger(due))retryNotBefore=due;
    }
    if (hourly && status === 202) {
      properties.setProperty(acknowledgment, String(slot));
      if(daily)properties.deleteProperty(OPSMAP_DAILY_UNCONFIRMED_);
      if (collector && !night) opsmapTrackCollectorDaily_(response, runId, time.getTime(), properties);
    }
    console.log(JSON.stringify({
      component: 'opsmap-stage-fixed-master-dispatch', runId, status, issuedAt, disposition, retryNotBefore,
      ...(hourly ? {purpose: night ? 'WMS_NIGHT' : 'DAILY'} : {})
    }));
  } catch (error) {
    const allowed = ['OPSMAP_SCHEDULE_TRIGGER_SCOPE', 'OPSMAP_SCHEDULE_EXECUTOR_SCOPE', 'OPSMAP_SCHEDULE_PROFILE_SCOPE'];
    console.log(JSON.stringify({
      component: 'opsmap-stage-fixed-master-dispatch',
      runId,
      error: allowed.includes(error?.message) ? error.message : 'OPSMAP_SCHEDULE_DISPATCH_FAILED'
    }));
  } finally {
    if (lock) lock.releaseLock();
  }
}

// Run in the Stage clock editor as the approved owner. Never modifies triggers.
function opsmapStageClockStatus() {
  const properties = PropertiesService.getScriptProperties();
  let settings = {};
  try { settings = JSON.parse(properties.getProperty('OPSMAP_STAGE_SYNC_DISPATCH_V1') || '{}') || {}; }
  catch { /* Report invalid scope below without dumping the property. */ }
  const triggers = ScriptApp.getProjectTriggers().filter(
    trigger => trigger.getHandlerFunction() === 'opsmapStageFixedMasterClockTick'
  );
  const singleClock = triggers.length === 1 && triggers[0].getTriggerSource() === ScriptApp.TriggerSource.CLOCK;
  const account = String(Session.getEffectiveUser().getEmail() || '').trim().toLowerCase();
  const key = properties.getProperty(settings.profile===OPSMAP_PRIMARY_PROFILE?
    'OPSMAP_PRIMARY_CLOCK_SECRET':'OPSMAP_STAGE_SYNC_SCHEDULER_SECRET');
  const status = {
    enabled: settings.enabled === true,
    profile: settings.profile === undefined ? 'LEGACY' :
      [OPSMAP_STAGE_HOURLY_PROFILE,OPSMAP_PRIMARY_PROFILE].includes(settings.profile) ? settings.profile : 'INVALID',
    triggerCount: triggers.length,
    clockTriggerId: singleClock ? triggers[0].getUniqueId() : null,
    triggerMatched: singleClock && triggers[0].getUniqueId() === settings.triggerId,
    executorMatched: Boolean(account && stageFixedMasterClockDigest_(account) === settings.executorHash),
    secretConfigured: typeof key === 'string' && key.length >= 32 && key.length <= 512
  };
  console.log(JSON.stringify(status));
  return status;
}

function stageFixedMasterClockDigest_(value) {
  return stageFixedMasterClockHex_(
    Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, value, Utilities.Charset.UTF_8)
  );
}

function stageFixedMasterClockHex_(bytes) {
  return bytes.map(byte => (byte & 255).toString(16).padStart(2, '0')).join('');
}
