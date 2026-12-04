import {createHash, createPublicKey, randomBytes, verify} from 'node:crypto';
import express from 'express';
import {STAGE_ORIGIN, STAGE_SERVICE} from './stageScope.js';

export const STAGE_PILOT_ROUTE = '/internal/opsmap/stage-pilot';
const korea = 9 * 3600_000;
const kstDay = time => new Date(time + korea).toISOString().slice(0, 10);
const maxDate = date => Date.parse(date + 'T05:50:00+09:00');

export function stagePilotSigningBytes(challenge, issuedAt, deadlineAt) {
  return Buffer.from(JSON.stringify([
    'opsmap-stage-pilot-v1', STAGE_ORIGIN, STAGE_PILOT_ROUTE, challenge, issuedAt, new Date(deadlineAt).toISOString()
  ]));
}

export function createOpsmapStagePilotApp({env=process.env, publicKey, deadlineAt, runPilot, now=Date.now, log=console.log}) {
  const at=now();
  if (env.RENDER_SERVICE_ID !== STAGE_SERVICE || env.RENDER_EXTERNAL_URL !== STAGE_ORIGIN ||
      typeof runPilot !== 'function' || !Number.isSafeInteger(deadlineAt) ||
      deadlineAt <= 0 || !Number.isFinite(new Date(deadlineAt + korea).getTime()) ||
      deadlineAt > maxDate(kstDay(deadlineAt)) ||
      deadlineAt > at && kstDay(deadlineAt) !== kstDay(at))
    throw Error('OPSMAP_STAGE_PILOT_CONFIG');
  const key = publicKey?.type === 'public' ? publicKey : createPublicKey(publicKey);
  if (key.asymmetricKeyType !== 'ed25519') throw Error('OPSMAP_STAGE_PILOT_KEY');

  const app = express();
  const challenge = deadlineAt > at ? randomBytes(32).toString('base64url') : null;
  const expiry = new Date(deadlineAt).toISOString();
  let state = challenge ? 'READY' : 'EXPIRED';
  const visibleState = ()=>{
    if (state === 'READY' && now() >= deadlineAt) state = 'EXPIRED';
    return state;
  };
  app.disable('x-powered-by');
  app.set('case sensitive routing', true);
  app.set('strict routing', true);
  app.use((_req, res, next) => {res.set('Cache-Control', 'no-store'); next();});
  app.get('/api/health', (_req, res) => res.json({ok:true, scope:'collector-pilot',
    ...(visibleState() === 'EXPIRED' ? {state:'EXPIRED'} : {})}));
  app.get(STAGE_PILOT_ROUTE, (_req, res) => {
    const visible = visibleState();
    res.json({state:visible, deadlineAt:expiry, ...(visible === 'READY' ? {challenge} : {})});
  });
  app.post(STAGE_PILOT_ROUTE, express.json({limit:'1kb', strict:true, inflate:false}), (req, res) => {
    if (visibleState() !== 'READY') return res.status(409).json({error:'PILOT_UNAVAILABLE'});
    const body = req.body;
    const issuedAt = body?.issuedAt;
    const issued = Date.parse(issuedAt);
    const at = now();
    const signature = req.get('X-Opsmap-Pilot-Signature');
    if (!body || Array.isArray(body) || Object.keys(body).length !== 2 || body.challenge !== challenge ||
        !Number.isFinite(issued) || new Date(issued).toISOString() !== issuedAt || issued > at + 5000 ||
        at - issued > 60_000 || !/^[A-Za-z0-9_-]{86}$/.test(signature || '') ||
        !verify(null, stagePilotSigningBytes(challenge, issuedAt, deadlineAt), key, Buffer.from(signature,'base64url')))
      return res.status(403).json({error:'PILOT_REJECTED'});
    if (visibleState() !== 'READY') return res.status(409).json({error:'PILOT_UNAVAILABLE'});

    state = 'RUNNING';
    const runId = createHash('sha256').update(challenge + ':' + issuedAt).digest('hex');
    const controller = new AbortController();
    const alarm = setTimeout(() => controller.abort(Error('OPSMAP_STAGE_PILOT_DEADLINE')), Math.max(0, deadlineAt - now()));
    alarm.unref();
    res.status(202).json({state, runId, deadlineAt:expiry});
    void Promise.resolve().then(() => {
      if (now() >= deadlineAt) controller.abort(Error('OPSMAP_STAGE_PILOT_DEADLINE'));
      controller.signal.throwIfAborted();
      return runPilot({runId, deadlineAt, signal:controller.signal});
    }).then(result => {
      state = controller.signal.aborted ? 'DEADLINE' : result?.verified === true ? 'COMPLETED' : 'INCOMPLETE';
    }).catch(() => {
      state = controller.signal.aborted ? 'DEADLINE' : 'FAILED';
    }).finally(() => {
      clearTimeout(alarm);
      log(JSON.stringify({component:'opsmap-stage-pilot', state, runId}));
    });
  });
  app.use((_req, res) => res.status(404).json({error:'NOT_FOUND'}));
  app.use((_error, _req, res, _next) => res.status(400).json({error:'PILOT_REQUEST_INVALID'}));
  return app;
}
