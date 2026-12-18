const OPSMAP_PRIMARY_HEALTH_HANDLER = 'opsmapPrimaryHealthClockTick';
const OPSMAP_PRIMARY_HEALTH_URL = 'https://freshon-admin-1.onrender.com/api/health';
const OPSMAP_PRIMARY_HEALTH_TRIGGER = 'OPSMAP_PRIMARY_HEALTH_TRIGGER_ID';
const OPSMAP_PRIMARY_HEALTH_SLOT = 'OPSMAP_PRIMARY_HEALTH_LAST_SLOT';

function opsmapPrimaryHealthSlot_(now) {
  const minuteKst = (Math.floor(now / 60000) + 540) % 1440;
  return minuteKst >= 830 || minuteKst < 420 ? Math.floor(now / 600000) : null;
}

function opsmapPrimaryHealthClockTick(event) {
  const now = Date.now();
  const properties = PropertiesService.getScriptProperties();
  const active=opsmapPrimaryHealthSlot_(now)!==null||opsmapCollectorWakeAllowed_(now,properties);
  const triggerId = properties.getProperty(OPSMAP_PRIMARY_HEALTH_TRIGGER);
  if (!triggerId || triggerId !== String(event?.triggerUid ?? '')) return;

  const pending=opsmapDailyState_(properties);
  if(pending&&!pending.held&&now>=pending.end){
    const guard=LockService.getScriptLock();
    if(guard.tryLock(100)){
      try{
        if(opsmapDailyState_(properties)?.sent===pending.sent){
          opsmapDailyPending_(properties,pending.sent,pending.due,true);
          console.log(JSON.stringify({component:'opsmap-collector-wake',queue:'RETRY_WINDOW_EXPIRED'}));
        }
      }finally{guard.releaseLock();}
    }
  }
  if(!active)return;
  const lock = LockService.getUserLock();
  if (!lock.tryLock(100)) return;
  try {
    const started = Date.now();
    const slot = opsmapPrimaryHealthSlot_(started);
    if (properties.getProperty(OPSMAP_PRIMARY_HEALTH_TRIGGER) !== triggerId) return;
    if (slot !== null && properties.getProperty(OPSMAP_PRIMARY_HEALTH_SLOT) !== String(slot)) {
      opsmapPrimaryHealthPing_(properties, slot, started);
    }
    const vacant = opsmapCollectorKeepalive_(started, properties);
    if (vacant &&
        opsmapRetryDue_(properties,started)) opsmapDispatchClock_(event,true);
  } finally {
    lock.releaseLock();
  }
}

function opsmapPrimaryHealthPing_(properties, slot, started) {
  properties.setProperty(OPSMAP_PRIMARY_HEALTH_SLOT, String(slot));
    let status = null, result = 'FETCH_FAILED';
    try {
      const response = UrlFetchApp.fetch(OPSMAP_PRIMARY_HEALTH_URL, {
        method: 'get', followRedirects: false, muteHttpExceptions: true
      });
      status = response.getResponseCode();
      result = 'HTTP_UNREADY';
      if (status === 200) {
        result = 'INVALID_HEALTH';
        const body = response.getContentText();
        const data = body.length <= 256 ? JSON.parse(body) : null;
        if (data?.ok === true && data.scope === 'primary') result = 'OK';
      }
    } catch { /* Log only the fixed result, never the response or exception body. */ }
    console.log(JSON.stringify({
      component: 'opsmap-primary-health', result, status,
      at: new Date(started).toISOString(), elapsedMs: Date.now() - started
    }));
}

function opsmapPrimaryHealthOwner_(properties) {
  const settings = JSON.parse(properties.getProperty('OPSMAP_STAGE_SYNC_DISPATCH_V1') || '{}');
  const email = String(Session.getEffectiveUser().getEmail() || '').trim().toLowerCase();
  if (settings?.profile !== 'PRIMARY_HOURLY_WMS_V1' || !email ||
      stageFixedMasterClockDigest_(email) !== settings.executorHash) {
    throw Error('OPSMAP_PRIMARY_HEALTH_OWNER_SCOPE');
  }
  return settings;
}

function installOpsmapPrimaryHealthClock() {
  const properties = PropertiesService.getScriptProperties();
  const settings = opsmapPrimaryHealthOwner_(properties);
  const lock = LockService.getUserLock();
  lock.waitLock(1000);
  let triggerId;
  try {
    const triggers = ScriptApp.getProjectTriggers();
    const signed = triggers.filter(item => item.getHandlerFunction() === 'opsmapStageFixedMasterClockTick');
    if (settings.enabled !== true || signed.length !== 1 || signed[0].getUniqueId() !== settings.triggerId ||
        signed[0].getTriggerSource() !== ScriptApp.TriggerSource.CLOCK) {
      throw Error('OPSMAP_PRIMARY_SYNC_BINDING_UNVERIFIED');
    }
    const existing = triggers.filter(item => item.getHandlerFunction() === OPSMAP_PRIMARY_HEALTH_HANDLER);
    if (existing.length > 1 || (existing[0] && existing[0].getTriggerSource() !== ScriptApp.TriggerSource.CLOCK)) {
      throw Error('OPSMAP_PRIMARY_HEALTH_TRIGGER_CONFLICT');
    }
    const trigger = existing[0] || ScriptApp.newTrigger(OPSMAP_PRIMARY_HEALTH_HANDLER).timeBased().everyMinutes(10).create();
    triggerId = trigger.getUniqueId();
    try { properties.setProperty(OPSMAP_PRIMARY_HEALTH_TRIGGER, triggerId); }
    catch (error) {
      if (!existing.length) ScriptApp.deleteTrigger(trigger);
      throw error;
    }
    console.log(JSON.stringify({component: 'opsmap-primary-health', result: existing.length ? 'REUSED' : 'INSTALLED'}));
  } finally {
    lock.releaseLock();
  }
  opsmapPrimaryHealthClockTick({triggerUid: triggerId});
}

function stopOpsmapPrimaryHealthClock() {
  const properties = PropertiesService.getScriptProperties();
  opsmapPrimaryHealthOwner_(properties);
  const lock = LockService.getUserLock();
  lock.waitLock(1000);
  try {
    properties.deleteProperty(OPSMAP_PRIMARY_HEALTH_TRIGGER);
    for (const trigger of ScriptApp.getProjectTriggers()) {
      if (trigger.getHandlerFunction() === OPSMAP_PRIMARY_HEALTH_HANDLER) ScriptApp.deleteTrigger(trigger);
    }
    console.log(JSON.stringify({component: 'opsmap-primary-health', result: 'STOPPED'}));
  } finally {
    lock.releaseLock();
  }
}
