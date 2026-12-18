// The installed ten-minute health trigger is shared. Only this branch may wake the collector.
const OPSMAP_COLLECTOR_WAKE_FLAG_ = 'OPSMAP_PRIMARY_COLLECTOR_WAKE_V1';
const OPSMAP_COLLECTOR_WAKE_SLOT_ = 'OPSMAP_PRIMARY_COLLECTOR_WAKE_LAST_SLOT_V1';
const OPSMAP_COLLECTOR_DAILY_EXPIRY_ = 'OPSMAP_PRIMARY_COLLECTOR_DAILY_EXPIRY_V1';
const OPSMAP_COLLECTOR_DAILY_MS_ = 3 * 60 * 60000;

function opsmapCollectorWakeAllowed_(now, properties) {
  if (properties.getProperty(OPSMAP_COLLECTOR_WAKE_FLAG_) !== '1') return false;
  const kstMinutes = Math.floor(now / 60000) + 540;
  const minute = kstMinutes % 1440;
  // Start before the earliest signed 06:00 or 20:00 slot. The ten-minute
  // health trigger can then wake a sleeping instance before the POST arrives.
  if (minute >= 345 && minute <= 435 || minute >= 1185 && minute <= 1295) return true;
  const expiry = Number(properties.getProperty(OPSMAP_COLLECTOR_DAILY_EXPIRY_));
  if (!Number.isSafeInteger(expiry) || Math.floor((expiry / 60000 + 540) / 1440) !== Math.floor(kstMinutes / 1440)) return false;
  // A completed queue clears this marker. After the normal deadline the worker
  // may only recover or verify its already-collected delivery checkpoint.
  if (minute >= 1350 && minute <= 1375) return true;
  return minute > 435 && minute < 600 && now < expiry && expiry - now <= OPSMAP_COLLECTOR_DAILY_MS_;
}

function opsmapTrackCollectorDaily_(response, runId, sentAt, properties) {
  if (properties.getProperty(OPSMAP_COLLECTOR_WAKE_FLAG_) !== '1') return;
  try {
    const body = response.getContentText();
    const ack = body.length <= 512 ? JSON.parse(body) : null;
    const expiry = ack?.expiresAt;
    if (ack?.state !== 'ACCEPTED' || ack.runId !== runId || !Number.isSafeInteger(expiry) ||
        expiry <= Date.now() || expiry < sentAt ||
        expiry > sentAt + OPSMAP_COLLECTOR_DAILY_MS_ + 10 * 60000) return;
    properties.setProperty(OPSMAP_COLLECTOR_DAILY_EXPIRY_, String(expiry));
  } catch { /* A malformed acknowledgment cannot extend the wake window. */ }
}

function opsmapCollectorKeepalive_(now, properties) {
  if (!opsmapCollectorWakeAllowed_(now, properties)) return;
  const slot = String(Math.floor(now / 600000));
  if (properties.getProperty(OPSMAP_COLLECTOR_WAKE_SLOT_) === slot) return;
  properties.setProperty(OPSMAP_COLLECTOR_WAKE_SLOT_, slot);

  let status = null, vacant = false, queue = 'UNCONFIRMED';
  try {
    const response = UrlFetchApp.fetch('https://freshon-admin-stage-preview-template.onrender.com/api/health', {
      method: 'get', followRedirects: false, muteHttpExceptions: true
    });
    status = response.getResponseCode();
    if (status === 200) {
      const body = response.getContentText();
      const health = body.length <= 512 ? JSON.parse(body) : null;
      vacant = health?.ok === true && health.scope === 'collector' && !Object.prototype.hasOwnProperty.call(health,'dailyQueue');
      if (vacant) queue='NO_QUEUE_REPORTED';
      else if (health?.ok===true && health.scope==='collector' &&
          typeof health.dailyQueue?.pending==='boolean' && Number.isSafeInteger(health.dailyQueue.expiresAt)) {
        const retry=typeof opsmapDailyState_==='function'&&opsmapDailyState_(properties);
        const end=health.dailyQueue.expiresAt;
        if(retry&&now<retry.end&&end>now&&end>=retry.sent&&end<=retry.sent+OPSMAP_COLLECTOR_DAILY_MS_+600000){
          // 상태 확인은 재전송 억제와 기존 가동 한도 복원만 담당한다. 서명된 접수증을 만들지 않는다.
          if(health.dailyQueue.pending)properties.setProperty(OPSMAP_COLLECTOR_DAILY_EXPIRY_,String(end));
          opsmapDailyPending_(properties,retry.sent,retry.due,true);
        }
        queue=health.dailyQueue.started===true?(health.dailyQueue.pending?'STARTED':'STOPPED'):'ACCEPTED_ONLY';
      }
      if (health?.ok === true && health.scope === 'collector' && health.dailyQueue?.pending === false &&
          Number.isSafeInteger(health.dailyQueue.expiresAt) &&
          String(health.dailyQueue.expiresAt) === properties.getProperty(OPSMAP_COLLECTOR_DAILY_EXPIRY_)) {
        properties.deleteProperty(OPSMAP_COLLECTOR_DAILY_EXPIRY_);
      }
    }
  } catch { /* Preserve the accepted expiry after a temporary health failure. */ }
  console.log(JSON.stringify({component:'opsmap-collector-wake',status,queue}));
  return vacant;
}
