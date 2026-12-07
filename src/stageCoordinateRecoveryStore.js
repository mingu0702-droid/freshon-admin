import {createDecipheriv,createHash,hkdfSync} from 'node:crypto';
import {gunzipSync} from 'node:zlib';
import {createPrivateGithubJsonStore} from './fixedVehicleStore.js';
import {validateFixedCoordinateLedger} from './fixedStoreCoordinates.js';
import {opsmapArchiveSite} from './stageScope.js';

const repo='mingu0702-droid/freshon-cache';
const branch='stage/opsmap-snapshots';
const file='coordinate-recovery-v1/current.json';
const aad=Buffer.from('opsmap-stage/'+file);
const maxClear=12*1024*1024;
const maxWire=4*1024*1024;
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const hash=/^[a-f0-9]{64}$/;
const failure=code=>Object.assign(Error(code),{code});

function unpack(value,key){
  if(!value)return null;
  if(value.schema!==1||!hash.test(value.version||'')||!/^[a-f0-9]{24}$/.test(value.nonce||'')||
      !/^[a-f0-9]{32}$/.test(value.tag||'')||typeof value.content!=='string'||value.content.length>maxWire)
    throw failure('COORDINATE_STORE_INTEGRITY');
  const cipher=createDecipheriv('aes-256-gcm',key,Buffer.from(value.nonce,'hex'));
  cipher.setAAD(aad);
  cipher.setAuthTag(Buffer.from(value.tag,'hex'));
  const clear=gunzipSync(Buffer.concat([cipher.update(Buffer.from(value.content,'base64')),cipher.final()]),
    {maxOutputLength:maxClear});
  const body=JSON.parse(clear.toString('utf8'));
  if(body?.schema!==1||digest(body)!==value.version||!body.checkpoint||typeof body.checkpoint!=='object')
    throw failure('COORDINATE_STORE_INTEGRITY');
  return {ledger:validateFixedCoordinateLedger(body.ledger),checkpoint:body.checkpoint,contentVersion:value.version};
}

export function createStageCoordinateRecoveryStore({env=process.env,fetchImpl=fetch,now=Date.now,write=false}={}){
  if(write || env.OPSMAP_PRIMARY_COORDINATE_RECOVERY_APPROVED!=='1' || opsmapArchiveSite(env)!=='primary') return null;
  const token=env.OPSMAP_PRIMARY_ARCHIVE_READ_TOKEN;
  const raw=Buffer.from(env.OPSMAP_SHADOW_POSTAL_ASSET_KEY_B64||'','base64');
  if(!token||raw.length!==32)return null;
  const key=Buffer.from(hkdfSync('sha256',raw,Buffer.alloc(0),aad,32));
  const root='https://api.github.com/repos/'+repo, contentPath=root+'/contents/opsmap-stage/'+file;
  const client=createPrivateGithubJsonStore({now,env:{GITHUB_CACHE_REPO:repo,GITHUB_CACHE_BRANCH:branch,
    GITHUB_CACHE_DIR:'opsmap-stage',GITHUB_TOKEN:token},
    fetchImpl(input,options={}){
      const url=new URL(input), address=url.origin+url.pathname, method=options.method||'GET';
      const read=method==='GET'&&(address===contentPath&&url.searchParams.size===1&&url.searchParams.get('ref')===branch||
        address===root&&!url.search);
      if(!read||url.username||url.password||url.hash)throw failure('COORDINATE_STORAGE_SCOPE');
      return fetchImpl(input,{...options,redirect:'error'});
    }});
  let result,lastRead=-Infinity,pending;
  return {read(){
    if(now()-lastRead<60_000)return Promise.resolve(result);
    pending??=(async()=>{
      const value=await client.readRaw(file,maxWire+1024);
      const next=value?.version===result?.contentVersion?result:unpack(value,key);
      result=next;
      lastRead=now();
      return result;
    })().finally(()=>{pending=null;});
    return pending;
  }};
}
