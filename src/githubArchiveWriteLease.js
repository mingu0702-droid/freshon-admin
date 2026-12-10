import {createHash,randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';

const remoteTimeoutMs=5_000;
const writeTimeoutMs=12_000;
const leaseMs=38_000;
const waitMs=43_000;
const renewReserveMs=writeTimeoutMs+remoteTimeoutMs;
const refPattern=/^stage\/opsmap-(?:snapshots|postal-v1|wms-exports|write-test-[a-z0-9-]+)$/;
const controlPattern=/^stage\/opsmap-write-(?:coordination|test-lock-[a-z0-9-]+)$/;
const validBlob=sha=>/^[0-9a-f]{40}$/.test(sha??'');
const error=(code,reason,status)=>Object.assign(new Error(code),{code,fixedDiagnostic:{reason,...(status&&{status})}});
const clock=response=>Date.parse(response.headers.get('date')||'');
const transient=new Set([408,409,429,500,502,503,504]);

export const archiveWriteLeasePath=branch=>'opsmap-write-leases/'+createHash('sha256').update(branch).digest('hex')+'.json';

export function createGithubArchiveWriteLease({repo,branch,controlRef,token,fetchImpl=fetch,now=Date.now,
  pause=delay}={}){
  if(repo!=='mingu0702-droid/freshon-cache'||!refPattern.test(branch)||!controlPattern.test(controlRef)||
      branch===controlRef||!token)throw error('FIXED_STORE_WRITE_LEASE_CONFIG','INVALID_COORDINATION_SCOPE');
  const endpoint='https://api.github.com/repos/'+repo+'/contents/'+archiveWriteLeasePath(branch);
  const ref='?ref='+encodeURIComponent(controlRef);
  const headers={Authorization:'Bearer '+token,Accept:'application/vnd.github+json','Content-Type':'application/json',
    'User-Agent':'freshon-archive-write-lease','Cache-Control':'no-cache'};

  async function request(suffix,options,deadline){
    const remaining=Math.min(remoteTimeoutMs,deadline-now());
    if(remaining<=0)throw error('FIXED_STORE_WRITE_LEASE_TIMEOUT','COORDINATION_DEADLINE');
    try{
      return await fetchImpl(endpoint+suffix,{...options,headers,redirect:'error',signal:AbortSignal.timeout(remaining)});
    }catch{throw error('FIXED_STORE_NETWORK','COORDINATION_REQUEST_INTERRUPTED');}
  }

  async function read(deadline){
    const response=await request(ref,{},deadline);
    if(transient.has(response.status))return null;
    if(!response.ok)throw error('FIXED_STORE_WRITE_LEASE_CONFIG','COORDINATION_READ_HTTP',response.status);
    const observedAt=clock(response);
    const meta=await response.json().catch(()=>null);
    let value;
    try{
      if(!validBlob(meta?.sha)||meta.encoding!=='base64'||typeof meta.content!=='string'||meta.content.length>900||
        !Number.isFinite(observedAt))throw Error();
      value=JSON.parse(Buffer.from(meta.content,'base64').toString('utf8'));
      if(value.schema!==1||!(value.owner===null||/^[0-9a-f-]{36}$/.test(value.owner))||
        !/^[0-9a-f-]{36}$/.test(value.generation)||!Number.isSafeInteger(value.expiresAt)||value.expiresAt<0||
        (value.owner===null)!==(value.expiresAt===0))throw Error();
    }catch{throw error('FIXED_STORE_WRITE_LEASE_CONFIG','COORDINATION_STATE_INVALID');}
    return {observedAt,value,sha:meta.sha};
  }

  async function put(value,sha,deadline){
    const bytes=Buffer.from(JSON.stringify(value));
    const expected=createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex');
    const response=await request('',{method:'PUT',body:JSON.stringify({
      message:value.owner?'Claim archive write lease':'Release archive write lease',
      branch:controlRef,sha,content:bytes.toString('base64')
    })},deadline);
    if(transient.has(response.status))return null;
    if(!response.ok)throw error('FIXED_STORE_WRITE_LEASE_CONFIG','COORDINATION_WRITE_HTTP',response.status);
    const result=await response.json().catch(()=>null);
    if(result?.content?.sha!==expected||!Number.isFinite(clock(response)))
      throw error('FIXED_STORE_NETWORK','COORDINATION_ACK_UNCERTAIN');
    return {sha:expected,observedAt:clock(response)};
  }

  async function withArchiveWriteLease(write,{notAfter=Infinity,priority=false}={}){
    // Lease expiry uses GitHub's clock. Local time is only used to bound this request.
    const deadline=Math.min(now()+waitMs,notAfter-renewReserveMs);
    const owner=randomUUID();
    let acquired;
    while(now()<deadline){
      try{
        const remote=await read(deadline);
        if(remote?.value.owner===owner){
          acquired={sha:remote.sha,expiresAt:remote.value.expiresAt,observedAt:remote.observedAt};
          break;
        }
        if(remote&&(!remote.value.owner||remote.value.expiresAt+1000<=remote.observedAt)){
          const expiresAt=remote.observedAt+leaseMs;
          const claimed=await put({schema:1,owner,generation:owner,expiresAt},remote.sha,deadline);
          if(claimed){
            acquired={...claimed,expiresAt};
            break;
          }
        }
      }catch(problem){
        if(problem.code!=='FIXED_STORE_NETWORK')throw problem;
        // An ambiguous claim can only be reused by this exact owner.
      }
      const remaining=deadline-now();
      if(remaining>0)await pause(Math.min(remaining,priority?350:850));
    }
    if(!acquired)throw error('FIXED_STORE_WRITE_LEASE_TIMEOUT','COORDINATION_DEADLINE');
    let writeStarted=false, acknowledged=false;
    try{
      if(acquired.expiresAt-acquired.observedAt<renewReserveMs||notAfter-now()<renewReserveMs)
        throw error('FIXED_STORE_WRITE_LEASE_TIMEOUT','INSUFFICIENT_LEASE_REMAINING');
      writeStarted=true;
      const result=await write(writeTimeoutMs);
      acknowledged=true;
      return result;
    }finally{
      // A timed-out data request may still be committing. Keep the fence until expiry.
      if(!writeStarted||acknowledged){
        try{
          await put({schema:1,owner:null,generation:randomUUID(),expiresAt:0},acquired.sha,now()+remoteTimeoutMs);
        }catch{/* SHA fencing and bounded expiry still protect the next owner. */}
      }
    }
  }
  withArchiveWriteLease.verify=async()=>{
    if(!await read(now()+remoteTimeoutMs))
      throw error('FIXED_STORE_WRITE_LEASE_CONFIG','COORDINATION_NOT_READY');
  };
  return withArchiveWriteLease;
}

export function githubArchiveStorageDiagnostic(value){
  if(value?.component!=='opsmap-github-storage'||!['snapshots','postal','wms'].includes(value.archive)||
      !['CREATE','UPDATE'].includes(value.operation)||!Number.isSafeInteger(value.status)||
      value.status<400||value.status>599||!/^[A-Z_]{3,50}$/.test(value.reason??''))return null;
  return {component:value.component,archive:value.archive,operation:value.operation,status:value.status,reason:value.reason,
    ...(/^[a-z0-9-]{3,70}$/.test(value.family??'')&&{family:value.family}),
    ...(/^[a-f0-9:]{6,80}$/i.test(value.requestId??'')&&{requestId:value.requestId}),
    ...Object.fromEntries(['objectVersion','expectedBlob','currentRef','expectedRef']
      .filter(key=>/^[a-f0-9]{12}$/.test(value[key]??'')).map(key=>[key,value[key]]))};
}