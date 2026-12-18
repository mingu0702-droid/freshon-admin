const dayMs = 86_400_000;
const koreaOffset = 9 * 3_600_000;
const retainedDays = 62;
const reportInterval = 6 * 3_600_000;

const categories = {
  auth: '직원 인증', wms: 'WMS 조회', startup: '지도 로딩', search: '주소·매장 검색', history: '배송이력',
  boundary: '경계자료', collection: '정기수집 HTTP 응답', registry: '등록·기준호차',
  analysis: '대량 판정', other: '기타'
};

function categoryFor(path) {
  if (/\/map-phase2b\/auth\/(?:session|login|logout)$/.test(path)) return 'auth';
  if (/\/private\/dispatch-reference-(?:day|period|overlaps)$/.test(path)) return 'wms';
  if (/(?:legal-boundar|franchise-boundar|(?:admin|administrative-region)-boundar|map-boundary-assets)/.test(path)) return 'boundary';
  if (/scheduled|stage-sync|official-round|coordinate-recovery/.test(path)) return 'collection';
  if (/delivery-history|recent-delivery|recent-operations|driver-history/.test(path)) return 'history';
  if (/address.*batch|stage-address-evidence|stage-official-address-index|new-area|logistics/.test(path)) return 'analysis';
  if (/map-startup|store-name-index|snapshot|vehicle-data\.js|\/preview\/period(?:$|[-/])/.test(path)) return 'startup';
  if (/address-lookup|address-search|customer-search|kakao-address|geocod/.test(path)) return 'search';
  if (/fixed-master|fixed-vehicle|base-vehicles|staff-registry|national-registry|postal/.test(path)) return 'registry';
  return 'other';
}

function add(totals, category, bytes, requests = 1) {
  const entry = totals[category] ??= { bytes: 0, requests: 0 };
  entry.bytes += bytes;
  entry.requests += requests;
}

function bodyBytes(chunk, encoding) {
  if (typeof chunk === 'string') return Buffer.byteLength(chunk, typeof encoding === 'string' ? encoding : undefined);
  return ArrayBuffer.isView(chunk) ? chunk.byteLength : 0;
}

export function createOpsmapTransferAccounting({ service, now = Date.now, log = console.info }) {
  const startedAt = now();
  const days = new Map();
  let reportStart = startedAt, reportedDay, lastCollectionDay, pending = {};

  function report(at, day, force = false) {
    if ((!force && at - reportStart < reportInterval) || !Object.keys(pending).length) return;
    const month = day.slice(0, 7);
    const monthTotal = {};
    for (const [date, totals] of days) {
      if (!date.startsWith(month)) continue;
      for (const [category, { bytes, requests }] of Object.entries(totals)) add(monthTotal, category, bytes, requests);
    }
    log(JSON.stringify({
      component: 'opsmap-http-transfer', scope: 'process-http-response-body', service, day, month,
      since: new Date(startedAt).toISOString(), from: new Date(reportStart).toISOString(),
      through: new Date(at).toISOString(), totals: pending, dayTotal: days.get(day), monthTotal
    }));
    reportStart = at;
    pending = {};
  }

  function middleware(req, res, next) {
    const path = req.path;
    // Viewing the aggregate is deliberately excluded from the counters.
    if (path.endsWith('/private/transfer-usage')) return next();
    const category = categoryFor(path);
    const write = res.write, end = res.end;
    let bytes = 0;
    res.write = function (chunk, encoding) {
      const result = Reflect.apply(write, this, arguments);
      bytes += bodyBytes(chunk, encoding);
      return result;
    };
    res.end = function (chunk, encoding) {
      bytes += bodyBytes(chunk, encoding);
      return Reflect.apply(end, this, arguments);
    };
    res.once('finish', () => {
      const at = now();
      const day = new Date(at + koreaOffset).toISOString().slice(0, 10);
      if (req.method === 'HEAD' || [204, 304].includes(res.statusCode)) bytes = 0;
      const cutoff = new Date(at + koreaOffset - (retainedDays - 1) * dayMs).toISOString().slice(0, 10);
      for (const key of days.keys()) {
        if (key >= cutoff) break;
        days.delete(key);
      }
      if (!days.has(day)) days.set(day, {});
      add(days.get(day), category, bytes);
      if (reportedDay && reportedDay !== day) report(at, reportedDay, true);
      reportedDay = day;
      add(pending, category, bytes);
      const firstCollection = service === 'collector' && category === 'collection' && lastCollectionDay !== day;
      if (firstCollection) lastCollectionDay = day;
      report(at, day, firstCollection);
    });
    next();
  }

  function read() {
    const day = new Date(now() + koreaOffset).toISOString().slice(0, 10);
    const month = day.slice(0, 7);
    const previousMonth = new Date(Date.parse(month + '-01T00:00:00Z') - dayMs).toISOString().slice(0, 7);
    const byMonth = {};
    const byDay = {};
    for (const [key, totals] of days) {
      if (key.slice(0, 7) !== month && key.slice(0, 7) !== previousMonth) continue;
      byDay[key] = totals;
      const monthTotals = byMonth[key.slice(0, 7)] ??= {};
      for (const [category, { bytes, requests }] of Object.entries(totals)) add(monthTotals, category, bytes, requests);
    }
    return { service, since: new Date(startedAt).toISOString(), day, month, categories, byDay, byMonth };
  }

  return { middleware, read };
}
