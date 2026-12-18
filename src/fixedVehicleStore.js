// Dedicated, private fixed-master projection. Never stores source payloads.
import crypto from 'node:crypto';
import {createGithubArchiveWriteLease} from './githubArchiveWriteLease.js';
import {isFixedMasterCustomerKey} from './fixedMasterCustomerKey.js';
import {canonicalFixedMasterVehicle, fixedRouteCenterAllowed, isProjectedFixedMasterVehicle} from './fixedMasterVehicle.js';
import {isStoredFixedWeekdayValue} from '../public/opsmap/fixed-delivery-weekdays.mjs';
export const FIXED_SCHEMA = 1;
const DAYS = ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];
const fail = (code, fixedDiagnostic) => {
  throw Object.assign(new Error(code), {code, ...(fixedDiagnostic ? {fixedDiagnostic} : {})});
};
const hash = value => crypto.createHash('sha256').update(JSON.stringify(value), 'utf8').digest('hex');
const groups = ['','osan','yeongnam','honam'];
const states = ['VERIFIED_MASTER','UNASSIGNED','CONFLICT'];
const invalid = (field, reason, rowIndex, group) => fail('FIXED_STORE_INVALID', {
  field, reason, ...(rowIndex === undefined ? {} : {rowIndex}),
  ...(groups.includes(group) && group ? {group} : {})
});
export function fixedEnvelope(data, checkedAt) {
  if (!Array.isArray(data) || !data.length) invalid('rows','EMPTY_OR_INVALID');
  if (!Number.isFinite(Date.parse(checkedAt)) || Date.parse(checkedAt)>Date.now()+300000) invalid('checkedAt','INVALID_TIME');
  const seen = new Set();
  const rows = data.map((row, index) => {
    const code = row.customerCode;
    const vehicle = String(row.baseVehicle || '');
    const group = String(row.baseVehicleGroup || '');
    const state = row.baseVehicleState;
    if (!isFixedMasterCustomerKey(code)) invalid('customerCode','INVALID_FORMAT',index,group);
    if (seen.has(code)) invalid('customerCode','DUPLICATE',index,group);
    if (!isProjectedFixedMasterVehicle(vehicle) || !fixedRouteCenterAllowed(vehicle, group)) invalid('baseVehicle','INVALID_FORMAT',index,group);
    if (!groups.includes(group)) invalid('baseVehicleGroup','UNKNOWN_CENTER',index);
    if (!states.includes(state)) invalid('baseVehicleState','INVALID_STATE',index,group);
    if ((state==='VERIFIED_MASTER') !== !!vehicle) invalid('baseVehicle','STATE_MISMATCH',index,group);
    if (row.baseVehicleEmptyVerified!==undefined && (row.baseVehicleEmptyVerified!==true || state!=='UNASSIGNED')) {
      invalid('baseVehicleEmptyVerified','STATE_MISMATCH',index,group);
    }
    seen.add(code);
    const days = row.weekdays ? DAYS.map(day => {
      const v=String(row.weekdays[day]||'');
      if(!isStoredFixedWeekdayValue(v) || !fixedRouteCenterAllowed(v, group)) invalid('weekdays.'+day,'INVALID_FORMAT',index,group);
      return v;
    }) : null;
    const tuple=[code, vehicle, group, state, days];
    if(row.baseVehicleEmptyVerified)tuple.push(true);
    return tuple;
  }).sort((a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:0);
  const body={schema:FIXED_SCHEMA,checkedAt:new Date(checkedAt).toISOString(),rows};
  return {...body,count:rows.length,version:hash(body)};
}
export function fixedTupleData(r){return {customerCode:r[0],baseVehicle:canonicalFixedMasterVehicle(r[1]),baseVehicleGroup:r[2],baseVehicleState:r[3],
  ...(r[5]===true?{baseVehicleEmptyVerified:true}:{}),
  ...(r[4]?{weekdays:Object.fromEntries(DAYS.map((d,i)=>[d,r[4][i]]))}:{}),baseVehicleSource:'FIXED_DISPATCH_PRIMARY'};}
export function validateFixedEnvelope(value,{materialize=true}={}) {
  if(value?.schema!==FIXED_SCHEMA) invalid('schema','SCHEMA_MISMATCH');
  if(!Array.isArray(value.rows)) invalid('rows','ROWS_NOT_ARRAY');
  if(!value.rows.length) invalid('rows','EMPTY_ROWS');
  if(!Number.isFinite(Date.parse(value.checkedAt)) || new Date(value.checkedAt).toISOString()!==value.checkedAt ||
      Date.parse(value.checkedAt)>Date.now()+300000) invalid('checkedAt','INVALID_TIME');
  let previous='';
  for(const [index,r] of value.rows.entries()){
    if(!Array.isArray(r) || r.length!==5 && !(r.length===6 && r[5]===true && r[3]==='UNASSIGNED')) invalid('row','INVALID_TUPLE',index);
    const [code,vehicle,group,state,days]=r;
    if(days!==null && (!Array.isArray(days) || days.length!==7)) invalid('weekdays','INVALID_TUPLE',index,group);
    if(!isFixedMasterCustomerKey(code)) invalid('customerCode','INVALID_FORMAT',index,group);
    if(code<=previous) invalid('customerCode',code===previous?'DUPLICATE':'UNSORTED',index,group);
    if(!isProjectedFixedMasterVehicle(vehicle) || !fixedRouteCenterAllowed(vehicle, group)) invalid('baseVehicle','INVALID_FORMAT',index,group);
    if(!groups.includes(group)) invalid('baseVehicleGroup','UNKNOWN_CENTER',index);
    if(!states.includes(state)) invalid('baseVehicleState','INVALID_STATE',index,group);
    if((state==='VERIFIED_MASTER')!==!!vehicle) invalid('baseVehicle','STATE_MISMATCH',index,group);
    for(let day=0;days && day<DAYS.length;day++){
      if(!isStoredFixedWeekdayValue(days[day]) || !fixedRouteCenterAllowed(days[day], group)) invalid('weekdays.'+DAYS[day],'INVALID_FORMAT',index,group);
    }
    previous=code;
  }
  // Validate the same canonical bytes without materializing 88k customer
  // objects and a second tuple tree on every load/save/read-back.
  const body={schema:FIXED_SCHEMA,checkedAt:value.checkedAt,rows:value.rows};
  if(value.version!==hash(body)||value.count!==value.rows.length||Object.keys(value).join('|')!=='schema|checkedAt|rows|count|version')fail('FIXED_STORE_INTEGRITY');
  return {envelope:value,...(materialize?{data:value.rows.map(fixedTupleData)}:{})};
}

// Reuses existing GITHUB_* credentials. Explicitly refuses public repositories.
// Contents API SHA CAS gives atomic replace/lease across overlapping processes.
export function createPrivateGithubJsonStore({env=process.env,fetchImpl=fetch,now=Date.now,diagnoseReads=false,logStorageFailure,writeLease,recoverWrites=false,pause=ms=>new Promise(resolve=>setTimeout(resolve,ms))}={}) {
  const repo=env.GITHUB_CACHE_REPO,token=env.GITHUB_TOKEN,branch=env.GITHUB_CACHE_BRANCH||'main';
  const prefix=(env.GITHUB_CACHE_DIR||'freshon-cache').replace(/^\/+|\/+$/g,'');
  const root=`https://api.github.com/repos/${repo}`;
  const collectionBranch={
    'stage/opsmap-snapshots':'snapshots',
    'stage/opsmap-postal-v1':'postal',
    'stage/opsmap-wms-exports':'wms'
  }[branch];
  const reportFailure=logStorageFailure??(repo==='mingu0702-droid/freshon-cache'&&collectionBranch
    ? event=>console.info(JSON.stringify({component:'opsmap-github-storage',archive:collectionBranch,...event}))
    : undefined);
  const coordinatedRef=process.env.OPSMAP_GITHUB_WRITE_COORDINATION_REF;
  let coordinatedWrite=writeLease, privateCheckedAt=0;
  async function request(url,options={},timeoutMs=20_000){
    let response;
    try{response=await fetchImpl(url,{...options,signal:AbortSignal.timeout(timeoutMs),headers:{Authorization:`Bearer ${token}`,Accept:'application/vnd.github+json','Content-Type':'application/json','User-Agent':'freshon-fixed-projection',...options.headers}});}catch{fail('FIXED_STORE_NETWORK');}
    return response;
  }
  async function guard(){
    if(!token||!/^[-\w.]+\/[-\w.]+$/.test(repo||'')||!prefix||prefix.includes('..'))fail('FIXED_STORE_NOT_CONFIGURED');
    if(privateCheckedAt&&now()-privateCheckedAt<60000)return;
    const r=await request(root);if(!r.ok)fail('FIXED_STORE_PERMISSION');
    const d=await r.json();if(d.private!==true)fail('FIXED_STORE_NOT_PRIVATE');privateCheckedAt=now();
  }
  const url=name=>`${root}/contents/${prefix}/${name}`;
  const transientReadStatus=new Set([408,429,500,502,503,504]);
  const readFail=(code,reason,{status,retryable=false}={})=>fail(code,diagnoseReads?
    {reason,...(status===undefined?{}:{status}),retryable}:undefined);
  async function read(name,{ref=branch}={}){
    await guard();
    const r=await request(url(name)+'?ref='+encodeURIComponent(ref));
    if(r.status===404)return {sha:null,value:null};
    if(!r.ok)readFail('FIXED_STORE_READ','CONTENTS_HTTP',{status:r.status,retryable:transientReadStatus.has(r.status)});
    let meta;
    try{meta=await r.json();}
    catch(error){
      if(!diagnoseReads)throw error;
      readFail('FIXED_STORE_INVALID','CONTENTS_METADATA_JSON',{retryable:true});
    }
    try{
      if(meta.content)return {sha:meta.sha,value:JSON.parse(Buffer.from(meta.content,'base64').toString('utf8'))};
      // >1MB Contents responses omit content. Fetch exact blob SHA, not a mutable raw URL.
      if(!/^[a-f0-9]{40}$/.test(meta.sha||''))readFail('FIXED_STORE_INVALID','CONTENTS_METADATA_SHA',{retryable:true});
      const blob=await request(`${root}/git/blobs/${meta.sha}`);
      if(!blob.ok)readFail('FIXED_STORE_READ','BLOB_HTTP',{status:blob.status,retryable:transientReadStatus.has(blob.status)});
      let body;
      try{body=await blob.json();}
      catch{readFail('FIXED_STORE_INVALID','BLOB_METADATA_JSON',{retryable:true});}
      return {sha:meta.sha,value:JSON.parse(Buffer.from(body.content,'base64').toString('utf8'))};
    }catch(error){
      if(diagnoseReads&&(error?.fixedDiagnostic||error?.code==='FIXED_STORE_NETWORK'))throw error;
      readFail('FIXED_STORE_INVALID','STORED_JSON_INVALID');
    }
  }
  async function readRaw(name,maxBytes,{ref=branch}={}){
    await guard();
    const r=await request(url(name)+'?ref='+encodeURIComponent(ref),{headers:{Accept:'application/vnd.github.raw+json'}});
    if(r.status===404)return null;
    if(!r.ok)fail('FIXED_STORE_READ');
    if(!r.body||Number(r.headers.get('content-length'))>maxBytes){
      await r.body?.cancel().catch(()=>{});
      fail('FIXED_STORE_INVALID');
    }
    const chunks=[];
    let length=0;
    try{
      for await(const chunk of r.body){
        length+=chunk.byteLength;
        if(length>maxBytes)fail('FIXED_STORE_INVALID');
        chunks.push(chunk);
      }
      return JSON.parse(Buffer.concat(chunks,length).toString('utf8'));
    }catch{fail('FIXED_STORE_INVALID');}
  }
  // Only the collector's approved, immutable projections and CAS heads opt in.
  // Wait outside the archive lease. Never repeat a PUT on a failed readback.
  async function write(name,value,sha,options={}){
    const snapshot=branch==='stage/opsmap-snapshots'&&prefix==='opsmap-stage';
    const postal=branch==='stage/opsmap-postal-v1'&&prefix==='opsmap-stage/postal-v1'&&
      /^current-registration-(?:head-v1|object-[a-f0-9]{64})\.json$/.test(name);
    const recent=snapshot&&/^recent-operations-v1\/(?:current|night-dispatch-checkpoint|(?:day|night-dispatch)-\d{4}-\d{2}-\d{2}|source-\d{4}-\d{2}-\d{2}-(?:delivery_admin|freshon_orders)-(?:osan|yeongnam|honam))\.json$/.test(name);
    // Running leases and heartbeats have their own deadline and confirmation protocol.
    const checkpoint=snapshot&&value?.lease===null&&Number.isSafeInteger(value?.expiresAt)&&
      /^fixed-master-daily-v1\/primary-jobs(?:-wms-night)?-\d{4}-\d{2}-\d{2}\.json$/.test(name);
    const master=snapshot&&
      /^(?:fixed-master-daily-v1\/(?:head|projection-[a-f0-9]{64})|stage-national-registry-v1\/(?:head|registry-[a-f0-9]{64}))\.json$/.test(name);
    // Only immutable release bytes and signed indices. The caller still verifies
    // the archive and the current signed index. Its conflict policy owns 409s.
    const wms=branch==='stage/opsmap-wms-exports'&&prefix==='opsmap-stage/wms-dispatch-v1'&&
      /^(?:release|official-round)-(?:index-v1|\d{4}-\d{2}-\d{2}-[a-f0-9]{64})\.json$/.test(name);
    if(!recoverWrites||!(master||postal||recent||checkpoint||wms))return writeOnce(name,value,sha,options);
    const day=t=>Math.floor((t+32400000)/86400000),start=now();
    const until=Math.min(options.notAfter??Infinity,checkpoint?value.expiresAt:Infinity,start+85000,(day(start)+1)*86400000-32400000);
    let failure,expected;
    const retryableRead=r=>[408,500,502,503,504].includes(r.status)&&!r.headers.has('retry-after')&&r.headers.get('x-ratelimit-remaining')!=='0';
    for(const wait of [0,2000,5000,15000,1000]){
      if(failure){
        const delay=Math.max(wait,(failure.retryAt??0)-now());
        if(now()+delay+1000>=until)break;
        await pause(delay);
        if(now()>=until)break;
        const probe=async url=>{
          try{
            const response=await request(url);
            if(!response.ok&&transientReadStatus.has(response.status)){
              const hint=response.headers.get('retry-after');
              const limited=response.status===429||response.headers.get('x-ratelimit-remaining')==='0';
              if(hint||limited){
                const at=/^\d+$/.test(hint)?now()+Number(hint)*1000:Date.parse(hint);
                const reset=response.headers.get('x-ratelimit-remaining')==='0'?Number(response.headers.get('x-ratelimit-reset'))*1000:0;
                failure.retryAt=Math.max(failure.retryAt||0,at>now()?at:now()+60000,Number.isFinite(reset)?reset:0);
                return null;
              }
            }
            return retryableRead(response)?null:response;
          }catch(problem){
            if(problem?.code==='FIXED_STORE_NETWORK')return null;
            throw problem;
          }
        };
        const refResponse=await probe(root+'/git/ref/heads/'+branch);
        if(!refResponse)continue;
        if(!refResponse.ok)fail('FIXED_STORE_READ');
        const ref=await refResponse.json().catch(()=>null);
        const commit=ref?.object?.sha;
        if(ref?.ref!=='refs/heads/'+branch||ref.object?.type!=='commit'||!/^[a-f0-9]{40}$/.test(commit??''))fail('FIXED_STORE_VERIFY');
        const inspect=async(path,rev)=>{
          const r=await probe(url(path)+'?ref='+encodeURIComponent(rev));
          if(!r)return undefined;
          if(r.status===404)return null;
          if(!r.ok)fail('FIXED_STORE_READ');
          const meta=await r.json().catch(()=>null);
          if(meta?.type!=='file'||meta.path!==prefix+'/'+path||!/^[a-f0-9]{40}$/.test(meta.sha??''))fail('FIXED_STORE_VERIFY');
          return meta.sha;
        };
        const current=await inspect(name,commit);
        if(current===undefined)continue;
        if(current===expected){
          // A pinned commit proves the object existed, not that a mutable pointer is still current.
          const latest=await inspect(name,branch);
          if(latest===undefined||latest===(sha??null))continue;
          if(latest!==expected)fail('FIXED_STORE_CONFLICT');
          return options.confirmCommit?commit:options.confirmBlob?expected:undefined;
        }
        if(current!==(sha??null))fail('FIXED_STORE_CONFLICT');
        if(wait===1000){
          if(name.startsWith('fixed-master-daily-v1/projection-')&&!sha&&failure.code!=='FIXED_STORE_VERIFY'&&
              failure.code!=='FIXED_STORE_CONFLICT')fail('FIXED_STORE_CREATE_TRANSIENT');
          break;
        }
        if(failure.code==='FIXED_STORE_VERIFY')continue;
        // A stale commit view after a lost response cannot authorize another write.
        // Confirm the old object on the live branch too; CAS still guards the final PUT.
        const currentBranch=await inspect(name,branch);
        if(currentBranch===undefined||currentBranch===expected)continue;
        if(currentBranch!==current)fail('FIXED_STORE_CONFLICT');
        if(master&&!name.endsWith('/head.json')){
          const path=name.split('/')[0]+'/head.json';
          const head=await inspect(path,commit);
          if(head===undefined)continue;
          const currentHead=await inspect(path,branch);
          if(currentHead===undefined)continue;
          if(!head||head!==currentHead)fail('FIXED_STORE_CONFLICT');
        }
        if(now()>=until)break;
      }
      try{return await writeOnce(name,value,sha,failure?{...options,notAfter:until}:options);}
      catch(e){
        if(wms&&e.code==='FIXED_STORE_CONFLICT')throw e;
        if(!['FIXED_STORE_NETWORK','FIXED_STORE_VERIFY'].includes(e.code)&&
           !((e.code==='FIXED_STORE_WRITE'||e.code==='FIXED_STORE_CONFLICT')&&
           (transientReadStatus.has(e.fixedDiagnostic?.status)||e.fixedDiagnostic?.status===409||
           e.fixedDiagnostic?.status===403&&e.fixedDiagnostic?.reason==='RATE_LIMITED'&&e.retryAt)))throw e;
        failure=e;
        if(!expected){
          const bytes=Buffer.from(JSON.stringify(value));
          expected=crypto.createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex');
        }
      }
    }
    throw failure;
  }
  async function writeOnce(name,value,sha,{confirmBlob=false,confirmCommit=false,notAfter=Infinity,priority=false}={}){
    await guard();
    const bytes=Buffer.from(JSON.stringify(value),'utf8');
    const submit=timeout=>request(url(name),{method:'PUT',body:JSON.stringify({
      message:'Update private fixed vehicle projection',branch,content:bytes.toString('base64'),...(sha?{sha}:{})
    })},timeout);
    if(repo==='mingu0702-droid/freshon-cache'&&collectionBranch&&coordinatedRef)
      coordinatedWrite??=createGithubArchiveWriteLease({repo,branch,controlRef:coordinatedRef,token});
    const r=coordinatedWrite?await coordinatedWrite(submit,{notAfter,priority}):await submit();
    if(!r.ok){
      const status=r.status;
      const code=status===409?'FIXED_STORE_CONFLICT':status===422?'FIXED_STORE_UNPROCESSABLE':'FIXED_STORE_WRITE';
      const observed=await r.json().catch(()=>null);
      const message=typeof observed?.message==='string'?observed.message:'';
      const refMismatch=message.match(/\bis at ([0-9a-f]{40}) but expected ([0-9a-f]{40})\b/i);
      const shaField=Array.isArray(observed?.errors)&&observed.errors.some(item=>item?.field==='sha');
      const rateLimited=r.headers.get('x-ratelimit-remaining')==='0'||/rate limit|abuse detection/i.test(message)||r.headers.has('retry-after');
      const reason=refMismatch||/cannot lock ref|reference update failed/i.test(message)?'BRANCH_REF_CONFLICT':
        /sha (must match|does not match|was not supplied|wasn.t supplied)/i.test(message)||shaField?'FILE_SHA_REJECTED':
        rateLimited?'RATE_LIMITED':status===422?'VALIDATION_REJECTED':status===409?'CONFLICT_UNCLASSIFIED':'WRITE_HTTP';
      const requestId=r.headers.get('x-github-request-id');
      const objectVersion=name.match(/-([a-f0-9]{64})\.json$/)?.[1];
      const detail={operation:sha?'UPDATE':'CREATE',status,reason,
        family:name.includes('/')?name.split('/')[0]:'legacy-object',
        responseKind:observed===null?'UNPARSEABLE':'JSON',
        ...(objectVersion&&{objectVersion:objectVersion.slice(0,12)}),
        ...(sha&&/^[a-f0-9]{40}$/.test(sha)&&{expectedBlob:sha.slice(0,12)}),
        ...(/^[a-f0-9:]{6,80}$/i.test(requestId??'')&&{requestId}),
        ...(refMismatch&&{currentRef:refMismatch[1].slice(0,12),expectedRef:refMismatch[2].slice(0,12)})};
      reportFailure?.(detail);
      const after=r.headers.get('retry-after'),reset=r.headers.get('x-ratelimit-reset');
      const hinted=after?(/^\d+$/.test(after)?now()+Number(after)*1000:Date.parse(after)):0;
      const retryAt=Math.max(hinted||0,r.headers.get('x-ratelimit-remaining')==='0'&&reset?Number(reset)*1000:0);
      if(retryAt||status===429||reason==='RATE_LIMITED')
        throw Object.assign(Error(code),{code,retryAt:retryAt||now()+60000,fixedDiagnostic:{reason,status}});
      fail(code,{reason,status});
    }
    if(confirmBlob||confirmCommit){
      const expected=crypto.createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex');
      const reply=await r.json().catch(()=>null);
      if(reply?.content?.sha!==expected)fail('FIXED_STORE_VERIFY');
      if(!confirmCommit)return expected;
      if(!/^[a-f0-9]{40}$/.test(reply.commit?.sha||''))fail('FIXED_STORE_VERIFY');
      return reply.commit.sha;
    }
  }
  return {read,write,readRaw};
}

export function createFixedVehicleStore(options={}) {
  const {read,write}=createPrivateGithubJsonStore(options),now=options.now||Date.now;
  const file='fixed-vehicle-projection-v1.json',leaseFile='fixed-vehicle-refresh-lease-v1.json';
  return {
    async load(){const {value}=await read(file);return value?validateFixedEnvelope(value,{materialize:false}).envelope:null;},
    async save(envelope){
      validateFixedEnvelope(envelope,{materialize:false});const old=await read(file);
      if(old.value){validateFixedEnvelope(old.value,{materialize:false});if(Date.parse(old.value.checkedAt)>Date.parse(envelope.checkedAt))fail('FIXED_STORE_SUPERSEDED');if(old.value.version===envelope.version)return;}
      await write(file,envelope,old.sha);
      const saved=await read(file);if(saved.value?.version!==envelope.version)fail('FIXED_STORE_VERIFY');validateFixedEnvelope(saved.value,{materialize:false});
    },
    async acquire(owner){
      const old=await read(leaseFile);
      if(old.value?.expiresAt>now()&&old.value.owner!==owner)return false;
      try{await write(leaseFile,{owner,expiresAt:now()+600000},old.sha);return true;}catch(e){if(e.code==='FIXED_STORE_CONFLICT')return false;throw e;}
    },
    async renew(owner){const old=await read(leaseFile);if(old.value?.owner!==owner||old.value.expiresAt<=now())fail('FIXED_STORE_LEASE_LOST');await write(leaseFile,{owner,expiresAt:now()+600000},old.sha);},
    async release(owner){const old=await read(leaseFile);if(old.value?.owner===owner)await write(leaseFile,{owner,expiresAt:0},old.sha);}
  };
}
