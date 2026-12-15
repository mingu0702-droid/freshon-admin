import { performance } from 'node:perf_hooks';
import { randomUUID } from 'node:crypto';

const endpoints = new Set([
  '/api/map-phase2b/auth/login', '/api/map-phase2b/auth/session', '/api/map-phase2b/auth/logout',
  '/api/map-phase2b/private/customer-current-detail',
  '/api/map-phase2b/private/delivery-photos', '/api/map-phase2b/private/delivery-photos/history',
  '/api/map-phase2b/private/customer-detail', '/api/map-phase2b/private/driver-history', '/api/map-phase2b/preview/detail', '/api/map-phase2b/preview/route-plan',
  '/api/map-phase2b/private/dispatch-reference-day', '/api/map-phase2b/private/dispatch-reference-overlaps'
]);
const stageReadEndpoints = new Set([
  '/api/map-phase2b/private/dated-delivery',
  '/api/map-phase2b/private/stage-address-evidence',
  '/api/map-phase2b/private/address-lookup', '/api/map-phase2b/private/address-lookup-diagnostic',
  '/api/map-phase2b/private/customer-search/targeted',
  '/api/map-phase2b/private/shadow-coverage/point',
  '/api/map-phase2b/private/shadow-coverage/view',
  '/api/map-phase2b/private/shadow-coverage/postal/view',
  '/api/map-phase2b/private/shadow-coverage/postal/bootstrap',
  '/api/map-phase2b/private/shadow-coverage/postal/geometry',
  '/api/map-phase2b/private/shadow-coverage/postal/dispatch-density'
]);
const searchPaths = new Set([
  '/api/map-phase2b/private/stage-address-evidence',
  '/api/map-phase2b/private/address-lookup',
  '/api/map-phase2b/private/customer-search/targeted'
]);
export function isSmallInteractiveSearchResponse(req, res) {
  if(req.method!=='POST'||!searchPaths.has(req.path))return false;
  const length=Number(res.getHeader('Content-Length'));
  if(!(length>0&&length<=8192))return false;
  if(req.path.endsWith('/stage-address-evidence'))return req.body?.includeCustomers===true&&req.body.rows?.length===1;
  if(req.path.endsWith('/targeted'))return req.body?.groups?.length===1;
  return true;
}
export function addStaffTiming(res, name, duration) {
  if (res.locals.staffTiming && Number.isFinite(duration)) res.locals.staffTiming[name] = (res.locals.staffTiming[name] || 0) + duration;
}
export function addHubReadTiming(res, profile = {}, prefix = 'History') {
  for (const key of ['responseHeadersMs','bodyReadMs','parseMs','hubDurationMs','sourceLookupMs','sourceReadMs','historyOpenMs','historyHeaderMs','historySelectMs','historyDiscoverMs','historyNormalizeMs','beforeHubMs','afterHubMs']) {
    if (Number.isFinite(profile[key])) addStaffTiming(res, key.replace(/Ms$/, ''), profile[key]);
  }
  res.setHeader('X-' + prefix + '-Upstream-Status', String(Number(profile.upstreamStatus) || 0));
  res.setHeader('X-' + prefix + '-Response-Kind', ['json','health-json','html','invalid-json','none'].includes(profile.responseKind) ? profile.responseKind : 'unknown');
  res.setHeader('X-' + prefix + '-Phase', ['HEADERS','BODY','PARSE','CONTRACT','DONE'].includes(profile.phase) ? profile.phase : 'unknown');
  if (Number.isFinite(profile.sentAt)) res.setHeader('X-Hub-Sent-At', String(profile.sentAt));
  if (Number.isFinite(profile.hubExecutionStartAt)) res.setHeader('X-Hub-Execution-Start-At', String(profile.hubExecutionStartAt));
}
export function staffLatency(req, res, next, { stageSearch = false } = {}) {
  if (!endpoints.has(req.path) && !(stageSearch && stageReadEndpoints.has(req.path))) return next();
  const started = performance.now(), receivedAt = new Date().toISOString(), endpoint = req.path;
  const trace = searchPaths.has(endpoint) ? randomUUID() : null;
  const renderId = trace&&/^[A-Za-z0-9-]{8,64}$/.test(req.get('rndr-id')||'') ? req.get('rndr-id') : null;
  let headersAt;
  const timings = res.locals.staffTiming = { authVerify: 0, session: 0, upstream: 0, parseNormalize: 0, hub: 0 };
  const original = res.writeHead;
  res.writeHead = function (...args) {
    timings.total = performance.now() - started;
    if(trace)headersAt=new Date().toISOString();
    const measured = Object.entries(timings).map(([name, ms]) => name + ';dur=' + ms.toFixed(2));
    const existing = res.getHeader('Server-Timing');
    if (existing) measured.unshift(String(existing));
    res.setHeader('Server-Timing', measured.join(', '));
    res.setHeader('X-Request-Received-At', receivedAt);
    if(trace)res.setHeader('X-Opsmap-Search-Trace', trace);
    res.setHeader('X-App-Uptime-Ms', Math.round(process.uptime() * 1000));
    const cookie = String(res.getHeader('Set-Cookie') || '');
    if (cookie.includes('__Host-map-staff=')) {
      res.setHeader('X-Staff-Cookie-Policy', JSON.stringify({ httpOnly: /;\s*HttpOnly/i.test(cookie), secure: /;\s*Secure/i.test(cookie), sameSite: /;\s*SameSite=Strict/i.test(cookie) ? 'Strict' : 'OTHER' }));
    }
    return original.apply(this, args);
  };
  const report=(delivery)=>console.info(JSON.stringify({
    component: 'staff-latency', endpoint, status: res.statusCode, receivedAt,
    ...(trace&&{trace,renderId,headersAt:headersAt||null,completedAt:new Date().toISOString(),delivery,
      elapsedMs:Math.round((performance.now()-started)*100)/100,
      headersToCompleteMs:Number.isFinite(timings.total)?Math.round((performance.now()-started-timings.total)*100)/100:null}),
    ...Object.fromEntries(Object.entries(timings).map(([key, ms]) => [key + 'Ms', Math.round(ms * 100) / 100])),
    processUptimeMs: Math.round(process.uptime() * 1000)
  }));
  res.once('finish',()=>report('FINISHED'));
  if(trace)res.once('close',()=>{if(!res.writableFinished)report('CLOSED');});
  next();
}
