import {createCipheriv,createDecipheriv,createHash,hkdfSync,randomBytes} from 'node:crypto';
import {gzipSync,gunzipSync} from 'node:zlib';
import {createPrivateGithubJsonStore} from './fixedVehicleStore.js';
import {validateFixedCoordinateLedger} from './fixedStoreCoordinates.js';
import {opsmapArchiveSite,opsmapPrimaryCollector} from './stageScope.js';

const repo='mingu0702-droid/freshon-cache';
const branch='stage/opsmap-snapshots';
const file='coordinate-recovery-v1/current.json';
const aad=Buffer.from('opsmap-stage/'+file);
const maxClear=12*1024*1024;
const maxWire=4*1024*1024;
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const hash=/^[a-f0-9]{64}$/;
const empty={schema:'opsmap-fixed-store-coordinates-v1',revision:0,records:{}};
const failure=code=>Object.assign(Error(code),{code});

function openEnvelope(value,key){
  if(value.schema!==1||!hash.test(value.version||'')||!/^[a-f0-9]{24}$/.test(value.nonce||'')||
      !/^[a-f0-9]{32}$/.test(value.tag||'')||typeof value.content!=='string'||value.content.length>maxWire)
    throw failure('COORDINATE_STORE_INTEGRITY');
  const cipher=createDecipheriv('aes-256-gcm',key,Buffer.from(value.nonce,'hex'));
  cipher.setAAD(aad);
  cipher.setAuthTag(Buffer.from(value.tag,'hex'));
  return gunzipSync(Buffer.concat([cipher.update(Buffer.from(value.content,'base64')),cipher.final()]),
    {maxOutputLength:maxClear});
}

function unpack(value,key){
  if(!value)return null;
  const clear=openEnvelope(value,key);
  const body=JSON.parse(clear.toString('utf8'));
  if(body?.schema!==1||digest(body)!==value.version||!body.checkpoint||typeof body.checkpoint!=='object')
    throw failure('COORDINATE_STORE_INTEGRITY');
  return {ledger:validateFixedCoordinateLedger(body.ledger),checkpoint:body.checkpoint,contentVersion:value.version};
}

export function createStageCoordinateRecoveryStore({env=process.env,fetchImpl=fetch,now=Date.now,write=false,workerSession=false}={}){
  if(env.OPSMAP_PRIMARY_COORDINATE_RECOVERY_APPROVED!=='1'||opsmapArchiveSite(env)!=='primary'||
      write&&!opsmapPrimaryCollector(env)) return null;
  const token=write?env.OPSMAP_PRIMARY_ARCHIVE_WRITE_TOKEN:env.OPSMAP_PRIMARY_ARCHIVE_READ_TOKEN;
  const raw=Buffer.from(env.OPSMAP_SHADOW_POSTAL_ASSET_KEY_B64||'','base64');
  if(!token||raw.length!==32)return null;
  const key=Buffer.from(hkdfSync('sha256',raw,Buffer.alloc(0),aad,32));
  const root='https://api.github.com/repos/'+repo, contentPath=root+'/contents/opsmap-stage/'+file;
  const client=createPrivateGithubJsonStore({now,env:{GITHUB_CACHE_REPO:repo,GITHUB_CACHE_BRANCH:branch,
    GITHUB_CACHE_DIR:'opsmap-stage',GITHUB_TOKEN:token},
    fetchImpl(input,options={}){
      const url=new URL(input), address=url.origin+url.pathname, method=options.method||'GET';
      const read=method==='GET'&&(address===contentPath&&url.searchParams.size===1&&url.searchParams.get('ref')===branch||
        !url.search&&(address===root||write&&address.startsWith(root+'/git/blobs/')&&/^[a-f0-9]{40}$/.test(address.split('/').at(-1))));
      const put=write&&method==='PUT'&&address===contentPath&&!url.search&&JSON.parse(options.body).branch===branch;
      if((!read&&!put)||url.username||url.password||url.hash)throw failure('COORDINATE_STORAGE_SCOPE');
      return fetchImpl(input,{...options,redirect:'error'});
    }});
  if(!write){
    let result,lastRead=-Infinity,pending;
    return {read(){
      if(now()-lastRead<60_000)return Promise.resolve(result);
      pending??=(async()=>{
        const value=await client.readRaw(file,maxWire+1024);
        const next=value && value.version===result?.contentVersion?result:unpack(value,key);
        result=next;
        lastRead=now();
        return result;
      })().finally(()=>{pending=null;});
      return pending;
    }};
  }
  let confirmed;
  // Copy only changed paths before the first await. Never hold a caller's
  // mutable object in the confirmed worker cache, even on quota-only commits.
  const owned=new WeakSet();
  function snapshot(value,fromRead=false){
    if(value===null||typeof value==='string'||typeof value==='boolean'||Number.isFinite(value))return value;
    if(typeof value!=='object')throw failure('COORDINATE_STORE_INTEGRITY');
    if(owned.has(value))return value;
    const list=Array.isArray(value);
    if(!list&&![Object.prototype,null].includes(Object.getPrototypeOf(value)))
      throw failure('COORDINATE_STORE_INTEGRITY');
    const result=fromRead?value:list?new Array(value.length):{};
    for(const name of Object.keys(value)){
      const item=value[name];
      if(!list&&item===undefined)continue;
      const child=snapshot(item===undefined?null:item,fromRead);
      if(!fromRead){
        if(name==='__proto__')Object.defineProperty(result,name,{value:child,enumerable:true});
        else result[name]=child;
      }
    }
    owned.add(result);
    return Object.freeze(result);
  }
  async function readRemote(){
    const {value,sha}=await client.read(file);
    if((!value)!==(!sha))throw failure('COORDINATE_STORE_INTEGRITY');
    const state={version:sha,...(value?unpack(value,key):{ledger:{...empty,records:{},sha256:digest(empty)},checkpoint:null})};
    return workerSession?snapshot(state,true):state;
  }
  const read=workerSession?async()=>confirmed??=await readRemote():readRemote;
  const temporary=e=>e?.code==='FIXED_STORE_NETWORK'||e?.code==='FIXED_STORE_CONFLICT'||
    e?.code==='FIXED_STORE_WRITE'&&[408,429,500,502,503,504].includes(e.fixedDiagnostic?.status);
  async function commit({version,ledger,checkpoint},batchWrite=false){
    if(workerSession){
      if(!checkpoint||typeof checkpoint!=='object')throw failure('COORDINATE_STORE_INTEGRITY');
      ledger=snapshot(ledger);
      checkpoint=snapshot(checkpoint);
    }
    validateFixedCoordinateLedger(ledger);
    const text=JSON.stringify({schema:1,ledger,checkpoint});
    if(Buffer.byteLength(text)>maxClear)throw failure('COORDINATE_STORE_LIMIT');
    const nextVersion=createHash('sha256').update(text).digest('hex');
    const nonce=randomBytes(12), cipher=createCipheriv('aes-256-gcm',key,nonce);
    cipher.setAAD(aad);
    const ciphertext=Buffer.concat([cipher.update(gzipSync(text)),cipher.final()]).toString('base64');
    if(ciphertext.length>maxWire)throw failure('COORDINATE_STORE_LIMIT');
    try{
      const envelope={schema:1,version:nextVersion,nonce:nonce.toString('hex'),
        tag:cipher.getAuthTag().toString('hex'),content:ciphertext};
      const sha=await client.write(file,envelope,version,{confirmBlob:workerSession});
      const onlyCheckpoint=confirmed&&confirmed.version===version&&confirmed.ledger.sha256===ledger.sha256;
      if(workerSession){
        if(!onlyCheckpoint){
          // The PUT verified the blob SHA. Re-read that revision and verify
          // its authenticated plaintext against the exact validated JSON.
          const saved=await client.read(file);
          if(saved.sha!==sha||saved.value?.version!==nextVersion||
              createHash('sha256').update(openEnvelope(saved.value,key)).digest('hex')!==nextVersion)
            throw failure('COORDINATE_STORE_READBACK');
        }
        confirmed=Object.freeze({version:sha,contentVersion:nextVersion,ledger,checkpoint});
      }else{
        const saved=await readRemote();
        if(saved.contentVersion!==nextVersion)throw failure('COORDINATE_STORE_READBACK');
      }
    }catch(error){
      confirmed=undefined;
      if(workerSession&&batchWrite&&temporary(error)&&error.code!=='FIXED_STORE_CONFLICT'){
        // Acknowledgement may have been lost. Replaying a reservation would charge the same request twice.
        if(error.retryAt>now()+5000)throw failure('COORDINATE_STORE_RATE_LIMIT');
        await new Promise(resolve=>setTimeout(resolve,Math.max(1200,(error.retryAt||0)-now())));
        const current=await readRemote().catch(()=>{throw failure('COORDINATE_STORE_READBACK')});
        if(current.contentVersion===nextVersion){confirmed=current;return;}
        if(current.version!==version)throw failure('COORDINATE_STORE_READBACK');
        // Retry the identical mutation with its original compare-and-swap token, never recompute against another version.
        return commit({version,ledger,checkpoint},false).catch(()=>{throw failure('COORDINATE_STORE_READBACK')});
      }
      throw error;
    }
  }
  if(!workerSession)return {read,commit};
  let queue=[],timer,tail=Promise.resolve();
  function flush(){
    timer=null;
    const batch=queue;
    queue=[];
    tail=tail.then(async()=>{
      for(let attempt=0;attempt<2;attempt++){
        let original,state;
        const results=[];
        try{
          original=state=await read();
          for(const item of batch){
            try{
              const value=item.compute(state);
              if(value.next)state={...state,...value.next};
              results.push([item,value.result]);
            }catch(error){results.push([item,undefined,error]);}
          }
          if(state!==original)await commit(state,true);
          for(const [item,value,error] of results)error?item.reject(error):item.resolve(value);
          return;
        }catch(error){
          if(attempt===0&&temporary(error)&&!error.retryAt){
            await new Promise(resolve=>setTimeout(resolve,1200));
          }else{
            for(const item of batch)item.reject(error);
          }
        }
      }
    });
  }
  return {read,commit,mutate(compute){
    return new Promise((resolve,reject)=>{
      queue.push({compute,resolve,reject});
      timer??=setTimeout(flush,125);
    });
  }};
}
