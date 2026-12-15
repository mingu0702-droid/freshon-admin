import {addStaffTiming} from './staffLatency.js';
import {staffCustomerDetail} from './mapStaffDetail.js';
import {createPrivateDetailReadScope,privateDetailFailure} from './privateDetailRequest.js';
// Join a concurrent master read in either order. Each HTTP handler still
// validates and projects its own response. No fallback or settled data is kept.
export function createPendingStoreReads(){
  const pending=new Map();
  function identity(res,customerCode){
    const session=res.locals.staffSession?.key;
    return res.locals.sensitiveAuthenticated===true && session && res.locals.staffCredentialVersion
      ? JSON.stringify([session,res.locals.staffCredentialVersion,customerCode]) : null;
  }
  return {
    track(res,customerCode,load,signal){
      const key=identity(res,customerCode);
      if(!key)return load(signal);
      if(signal?.aborted)return Promise.reject(signal.reason);
      let read=pending.get(key);
      if(!read){
        const controller=new AbortController();
        const clients=new Map();
        const release=()=>{if(pending.get(key)===read)pending.delete(key);};
        const task=Promise.resolve().then(()=>load(controller.signal)).finally(()=>{
          release();
          for(const [client,abort] of clients)client.removeEventListener('abort',abort);
          clients.clear();
        });
        read={task,controller,clients,release,addressPending:false};
        pending.set(key,read);
      }
      // Closing the notes panel cannot abort a live address update or a
      // second authorized reader. Drop an abandoned read before a new click.
      if(!signal)read.addressPending=true;
      else if(!read.clients.has(signal)){
        const abort=()=>{
          read.clients.delete(signal);
          if(!read.addressPending&&!read.clients.size){read.release();read.controller.abort();}
        };
        read.clients.set(signal,abort);
        signal.addEventListener('abort',abort,{once:true});
      }
      return read.task;
    },
    lookup(res,customerCode){return pending.get(identity(res,customerCode))?.task;}
  };
}

export function mountCurrentCustomerDetailRoute(app,{requireStaff,previewEnabled,callHub,env=process.env,pendingStoreReads,readFreshonCurrentDetail}={}){
  // Current notes are a different scope from address-only and dated reads.
  const pendingNotes=createPendingStoreReads();
  app.get('/api/map-phase2b/private/customer-current-detail',async(req,res)=>{
    res.set('Cache-Control','private, no-store');
    if(res.locals.sensitiveAuthenticated!==true)return res.status(401).json({ok:false,data:null,error:'STAFF_LOGIN_REQUIRED'});
    if(!previewEnabled()||env.OPSMAP_PRIVATE_READER_ENABLED!=='true')return res.status(503).json({ok:false,data:null,error:'CURRENT_DETAIL_NOT_ENABLED'});
    const customerCode=String(req.query.customerCode||'').trim().toUpperCase();
    if(!/^[A-Z]\d{3,20}$/.test(customerCode)||req.query.date)return res.status(400).json({ok:false,data:null,error:'INVALID_CURRENT_DETAIL_QUERY'});
    const scope=createPrivateDetailReadScope(req,res,{deadline:Date.now()+15000});
    try{
      const started=performance.now();
      const shared=readFreshonCurrentDetail?pendingNotes:req.query.refresh==='1'?null:pendingStoreReads;
      const joined=shared?.lookup(res,customerCode);
      const load=signal=>readFreshonCurrentDetail
        ?readFreshonCurrentDetail(customerCode,{signal,deadline:scope.deadline,timing:(key,ms)=>addStaffTiming(res,key,ms)})
        :callHub('customerDetail',{customerCode},{useCache:false,privateRead:true,maxResponseBytes:65536,deadline:scope.deadline,signal});
      let result;
      try{
        result=await (shared?shared.track(res,customerCode,load,scope.signal):load(scope.signal));
      }finally{addStaffTiming(res,joined?'sharedWait':'upstream',performance.now()-started);}
      const valid=readFreshonCurrentDetail
        ?result?.source==='FRESHON_CUSTOMER'&&result.customerCode===customerCode&&result.memoDate===null&&result.sourceBasis==='CURRENT_CUSTOMER_LOOKUP'
        :result?.ok===true&&result.data?.customerCode===customerCode&&result.meta?.sourceBasis==='CURRENT_CUSTOMER_LOOKUP';
      if(!valid)throw Object.assign(Error('DETAIL_INVALID_RESPONSE'),{failureType:'contract'});
      const data=readFreshonCurrentDetail?result:{...staffCustomerDetail(result.data,{customerCode,date:null}),sourceBasis:'CURRENT_CUSTOMER_LOOKUP'};
      if(!scope.canRespond())return;
      const respond=()=>scope.canRespond()&&res.json({ok:true,data,meta:{cache:{cache:'LIVE_SOURCE',checkedAt:new Date().toISOString(),stale:false,currentness:'LIVE_SOURCE'}},error:null});
      return await (res.locals.sendVerifiedDetail ? res.locals.sendVerifiedDetail(respond) : requireStaff(req,res,respond));
    }catch(error){if(!scope.canRespond())return;const failure=privateDetailFailure(error);return res.status(failure.status).json({ok:false,data:null,error:failure.code,meta:{failure}});}
    finally{scope.dispose();}
  });
}
