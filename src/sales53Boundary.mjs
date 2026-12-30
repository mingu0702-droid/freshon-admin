import {externalEntry69} from './externalEntry69.mjs';
import express from 'express';
import {posix} from 'node:path';
import {reportReadNames53} from './reportBridge53.mjs';

const page = '/opsmap/sales53';
const api = '/api/opsmap/sales53';
// Keep report transport and staff ingress on a single explicit, immutable read-only contract.
const allowedRead = new Set([...reportReadNames53,'print53','weeks65','assistant73'].map(name => '/'+name));
const parse = express.json({limit:'32kb', inflate:false});
function denyCache(res) {
  res.set({'Cache-Control':'private, no-store, max-age=0','Pragma':'no-cache','Vary':'Cookie',
    'X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Referrer-Policy':'no-referrer',
    'Cross-Origin-Resource-Policy':'same-origin'});
}

// Public static files are never a report API. Refuse aliases before the static
// middleware, including encoded directory names and Windows path variants.
export function protectSales53Assets(req,res,next) {
  let path;
  try {
    path=posix.normalize('/'+decodeURIComponent(req.path).replaceAll('\\','/')).toLowerCase();
  } catch { return res.status(400).end(); }
  if(!/^\/(?:opsmap\/)?(?:assets\/)?sales(?:53)?[. ]*(?:\/|$)/.test(path)
      && !/^\/(?:opsmap\/)?api\/opsmap\/sales53[. ]*(?:\/|$)/.test(path))return next();
  denyCache(res);
  return res.status(404).end();
}

// Both the protected HTML and RPC share the map's existing session authority.
// Only the trusted process bootstrap supplies an implementation. Never resolve
// a path, handler, permission or role from a browser request.
export function mountSales53(app,{handler,origin}={}) {
  const enabled=typeof handler==='function';
  let staff;
  function ingress(req,res,next) {
    denyCache(res);
    if(!enabled || !staff) return res.status(404).end();
    if(externalEntry69(req,res)) return;
    const enter70=performance.now();
    return staff.requireStaff(req,res,()=>{
      res.locals.admission61=performance.now()-enter70;
      if(!res.locals.sensitiveAuthenticated || !res.locals.staffSession?.sales53Proof)
        return res.status(403).json({error:'REPORT_ACCESS_DENIED'});
      if(req.method==='GET'&&['fixed','closed','latest'].some(mode=>req.originalUrl===page+'?view='+mode))return next();
      if(req.originalUrl.includes('?'))return res.status(400).end();
      if(req.method==='GET' && (req.originalUrl===page || req.originalUrl===page+'/' || req.originalUrl===api+'/session' || req.originalUrl===api+'/assistant73.js'))return next();
      if(req.method!=='POST'|| !allowedRead.has(req.path)||req.originalUrl!==api+req.path)return res.status(404).end();
      if(!origin || req.get('origin')!==origin||!req.is('application/json'))return res.status(403).end();
      return parse(req,res,error=>error ? res.status(error.status===413?413:400).end() : next());
    });
  }
  async function dispatch(req,res) {
    const {key:sessionKey,expiresAt,idleExpiresAt}=res.locals.staffSession;
    const context=Object.freeze({
      canView:true,canDownload:true,canApprove:false,sessionKey,
      ...(req.originalUrl===api+'/assistant73'?{readMap73:staff.readMap73}:{}),
      expiresAt:Math.min(expiresAt,idleExpiresAt),
      isLocalCurrent:()=>!res.destroyed && staff.isSessionCurrent(req,sessionKey),
      isCurrent:async()=>{
        const start70=performance.now();
        const valid70=!res.destroyed && await staff.verifySales53Session(req,sessionKey);
        if(valid70&&!res.destroyed&&!res.headersSent){
          const end70=performance.now();
          res.locals.finalAuth61=end70-start70;
          res.set('Server-Timing','admission;dur='+res.locals.admission61.toFixed(2)+', finalAuth;dur='+res.locals.finalAuth61.toFixed(2));
        }
        return valid70;
      }
    });
    try {
      if(!staff.isSessionCurrent(req,sessionKey)) return res.status(401).end();
      await handler(req,res,context);
    } catch {
      if(res.headersSent)res.destroy();
      else res.status(503).json({error:'REPORT_UNAVAILABLE'});
    }
  }
  app.use([page,api],ingress,dispatch);
  app.use(protectSales53Assets);
  return {enabled, bind(binding){staff=binding;}};
}
