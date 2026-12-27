import {isDeepStrictEqual} from 'node:util';
import crypto from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';

// Production-only branch/file in the approved private cache repo; never Stage records.
// Stores only HMAC session identifiers, signed expiry metadata and credential revision.
export function createProductionStaffSessionStore({env=process.env,fetchImpl=fetch,now=Date.now}={}){
  if(env.OPSMAP_PRODUCTION_SESSION_ENABLED!=='1')return undefined;
  if(env.GITHUB_CACHE_REPO!=='mingu0702-droid/freshon-cache'||!env.GITHUB_TOKEN||env.OPSMAP_MANUAL_PIN_GITHUB_BRANCH!=='production/opsmap-auth'||!env.MAP_STAFF_SESSION_SECRET)throw Error('STAFF_SESSION_STORE_CONFIG');
  const root='https://api.github.com/repos/'+env.GITHUB_CACHE_REPO;
  const branch='production/opsmap-auth',file=root+'/contents/opsmap-production/staff-sessions-v1.json';
  const headers={Authorization:'Bearer '+env.GITHUB_TOKEN,Accept:'application/vnd.github+json','Content-Type':'application/json','User-Agent':'opsmap-production-staff-session'};
  const transientStatuses=new Set([408,500,502,503,504]);
  const failure=(storePhase,upstreamStatus,retryable=false)=>Object.assign(Error('STAFF_SESSION_STORE_UNAVAILABLE'),{storePhase,upstreamStatus,retryable});
  const fail=(phase,status)=>{throw failure(phase,status,transientStatuses.has(status));};
  async function retryTransient(run){
    try{return await run();}
    catch(error){
      if(error?.retryable!==true)throw error;
      await delay(200);
      return run();
    }
  }
  const mac=value=>crypto.createHmac('sha256',env.MAP_STAFF_SESSION_SECRET).update('staff-session-v1:'+JSON.stringify(value)).digest('hex');
  async function request(phase,url,options={}){
    try{return await fetchImpl(url,{...options,headers,redirect:'error',signal:AbortSignal.timeout(10000)});}
    catch(error){throw failure(phase,null,['TimeoutError','AbortError','TypeError'].includes(error?.name));}
  }
  async function requirePrivateWrite(){
    const info=await request('repository-proof',root);
    if(!info.ok)fail('repository-proof',info.status);
    const repo=await info.json();
    if(repo.private!==true||repo.permissions?.push!==true)fail('repository-proof');
  }
  const readFile=()=>request('session-read',file+'?ref='+encodeURIComponent(branch));
  async function read(){
    const [,contents]=await Promise.all([requirePrivateWrite(),readFile()]);
    return decodeFile(contents);
  }
  async function decodeFile(r){
    if(r.status===404)return {sha:null,state:{schema:1,sessions:{}}};if(!r.ok)fail('session-read',r.status);
    const data=await r.json();if(data.encoding!=='base64'||! /^[a-f0-9]{40}$/.test(data.sha||'')||data.size>512000)fail('session-decode');
    let state;try{const bytes=Buffer.from(data.content,'base64');if(bytes.length>512000)fail();state=JSON.parse(bytes.toString('utf8'));}catch{fail('session-decode');}
    if(state.schema!==1||!state.sessions||Array.isArray(state.sessions)||Object.keys(state.sessions).length>1000)fail('session-decode');
    return {sha:data.sha,state};
  }
  function valid(key,entry){
    if(!entry||! /^[a-f0-9]{64}$/.test(key))return false;
    const {signature,...body}=entry;const expected=mac({key,...body});
    return /^[a-f0-9]{64}$/.test(signature||'')&&crypto.timingSafeEqual(Buffer.from(signature),Buffer.from(expected))&&Number.isFinite(entry.expiresAt)&&Number.isFinite(entry.idleExpiresAt)&&entry.idleExpiresAt<=entry.expiresAt;
  }
  let pendingRead=null,writeTail=Promise.resolve(),identityWriteTail=writeTail;
  async function measure(timings,phase,operation){
    const started=performance.now();
    try{return await operation();}
    finally{timings[phase]=performance.now()-started;}
  }
  function sharedRead({parallelValidation=false,parallelContents=false}={}){
    if(!pendingRead){
      const timings={};
      let contents;
      const startContents=()=>{
        if(!contents){
          contents=measure(timings,'sessionContentsHeaders',readFile)
            .then(response=>measure(timings,'sessionContentsDecode',()=>decodeFile(response)));
          // Keep decoded state private until the independent repository proof succeeds.
          void contents.catch(()=>{});
        }
        return contents;
      };
      const current={startContents,ready:measure(timings,'sessionRepoProof',requirePrivateWrite)
        .then(startContents).then(snapshot=>({snapshot,timings}))
        .finally(()=>{if(pendingRead===current)pendingRead=null;})};
      pendingRead=current;
    }
    // A fast read joining an ordinary read can overlap its file request with
    // that same in-flight private-repository proof. Both are still required.
    if(parallelValidation||parallelContents)pendingRead.startContents();
    return pendingRead.ready;
  }
  // 서명은 원래 순서로 검증한다. 검증된 본문에서 유휴 기한만 단조 증가할 수 있다.
  function compatible(key,current,expected){
    if(!valid(key,current)||!(current.idleExpiresAt>=expected.idleExpiresAt))return false;
    const body=({signature,idleExpiresAt,...fields})=>fields;
    return isDeepStrictEqual(body(current),body(expected));
  }
  async function confirmWrite(key,expected,previousKey,priorSha,renew,onTiming){
    for(let attempt=0;attempt<2;attempt++){
      if(attempt)await delay(200);
      let snapshot;
      const started=performance.now();
      try{snapshot=await read();}
      catch(e){
        if(!attempt&&e.retryable===true){
          onTiming?.('sessionRetryRead',performance.now()-started);
          continue;
        }
        throw failure(e.storePhase==='repository-proof'?'readback-access':e.storePhase==='session-decode'?'readback-decode':'readback-fetch',e.upstreamStatus);
      }
      const {state,sha}=snapshot,actual=state.sessions[key];
      if(expected&&state.credentialFingerprint!==expected.fingerprint&&!(sha===priorSha&&!renew))
        fail('readback-revision');
      if(actual&&!valid(key,actual))fail('readback-signature');
      if(expected&&actual&&compatible(key,actual,expected)&&state.credentialFingerprint===expected.fingerprint&&
        (!previousKey||!state.sessions[previousKey])){
        if(now()>=actual.idleExpiresAt||now()>=actual.expiresAt)fail('readback-expired');
        if(actual.idleExpiresAt>expected.idleExpiresAt)onTiming?.('sessionLaterRenewal',performance.now()-started);
        return true;
      }
      if(!expected&&!actual)return true;
      if(renew&&!actual)return false;
      if(sha!==null&&sha===priorSha){
        if(attempt)fail('readback-stale');
        onTiming?.('sessionRetryStale',performance.now()-started);
        continue;
      }
      fail('session-readback');
    }
  }
  async function write(key,entry,requireExisting=false,previousKey=null,onTiming){
    const phase=async(name,fn)=>{
      if(!onTiming)return fn();
      const start=performance.now();
      try{return await fn();}finally{onTiming(name,performance.now()-start);}
    };
    const work=writeTail.catch(()=>{}).then(()=>retryTransient(async()=>{
      pendingRead=null;
      const {sha,state}=await phase('sessionRenewRead',read);
      const before=JSON.stringify(state);
      const at=now();
      for(const [id,value] of Object.entries(state.sessions)){
        if(!valid(id,value)||at>=value.expiresAt||at>=value.idleExpiresAt)delete state.sessions[id];
      }
      if(requireExisting&&(!valid(key,state.sessions[key])||state.sessions[key].fingerprint!==entry.fingerprint||state.credentialFingerprint!==entry.fingerprint))return false;
      if(requireExisting){
        const existing=state.sessions[key];
        if(existing.expiresAt!==entry.expiresAt)return false;
        if(compatible(key,existing,entry))return true;
        if(!compatible(key,existing,{...entry,idleExpiresAt:existing.idleExpiresAt}))return false;
      }
      if(previousKey)delete state.sessions[previousKey];
      if(entry){
        if(state.credentialFingerprint!==entry.fingerprint){state.sessions={};state.credentialFingerprint=entry.fingerprint;}
        if(Object.keys(state.sessions).length>=1000&&!state.sessions[key])fail('session-capacity');
        state.sessions[key]={...entry,signature:mac({key,...entry})};
      }else delete state.sessions[key];
      const updated=JSON.stringify(state);
      // An interrupted write can have succeeded upstream. A fresh signed read already confirms that state.
      if(updated===before)return true;
      const bytes=Buffer.from(updated);
      if(bytes.length>512000)fail('session-capacity');
      const result=await phase('sessionRenewPut',()=>request('session-write',file,{method:'PUT',body:JSON.stringify({
        message:'Update isolated Production staff session metadata',branch,...(sha?{sha}:{}),content:bytes.toString('base64')
      })}));
      if(!result.ok){
        if(result.status===409)throw failure('session-write',409,true);
        fail('session-write',result.status);
      }
      await result.body?.cancel();
      pendingRead=null;
      return phase('sessionRenewReadback',()=>confirmWrite(key,state.sessions[key],previousKey,sha,requireExisting,onTiming));
    }));
    writeTail=work;
    if(!requireExisting)identityWriteTail=work;
    return work;
  }
  return {kind:'PRIVATE_GITHUB_CAS',async get(key,fingerprint,options){
    // An idle renewal only extends an existing deadline. The address path can
    // verify the currently signed deadline without waiting behind that write.
    const started=performance.now();
    await (options?.parallelValidation?identityWriteTail:writeTail).catch(()=>{});
    options?.onTiming?.('sessionIdentityWriteBarrier',performance.now()-started);
    const reading=performance.now();
    let value;
    try{value=await retryTransient(()=>sharedRead(options));}
    finally{options?.onTiming?.('sessionDurableRoundTrip',performance.now()-reading);}
    for(const [phase,ms] of Object.entries(value.timings))options?.onTiming?.(phase,ms);
    const {state}=value.snapshot,entry=state.sessions[key];
    if(state.credentialFingerprint!==fingerprint||!valid(key,entry)||entry.fingerprint!==fingerprint)return null;
    return {expiresAt:entry.expiresAt,idleExpiresAt:entry.idleExpiresAt,
      ...(Object.hasOwn(entry,'sales53Proof')?{sales53Proof:entry.sales53Proof}:{})};
  },set:(key,session,fingerprint)=>write(key,{...session,fingerprint}),
    replace:(previous,key,session,fingerprint)=>write(key,{...session,fingerprint},false,previous),
    touch:(key,session,fingerprint,onTiming)=>write(key,{...session,fingerprint},true,null,onTiming),delete:key=>write(key,null)};
}
