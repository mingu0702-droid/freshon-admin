import {createHash, randomUUID} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {registerStagePilotEnvironment} from './opsmapStagePilotRole.js';

const stageOrigin='https://freshon-admin-stage-preview-template.onrender.com';
const stageService='srv-da47hugu01pc73etpfa0';
const github='https://api.github.com';
const repo='/repos/mingu0702-droid/freshon-cache';
const scratchToken='opsmap-pilot-local-cas-only';
const maxPayload=24*1024*1024;
const sha=/^[a-f0-9]{40}$/;
const branches=new Set(['stage/opsmap-snapshots','stage/opsmap-wms-exports','stage/opsmap-postal-v1']);
const freshonPaths=new Set(['/loginProcessing','/bo/wm/standard/fixedAlctnList','/bo/sm/standard/ciList',
  '/bo/sm/order/orderInfoList','/bo/wm/dispatch/baecha_list']);
const error=code=>Object.assign(Error(code),{code});
const hash=(algorithm,data)=>createHash(algorithm).update(data).digest('hex');
const notFound=()=>new Response(null,{status:404});

function guardInstance(env) {
  if(env.RENDER_SERVICE_ID!==stageService||env.RENDER_EXTERNAL_URL!==stageOrigin)throw error('OPSMAP_PILOT_INSTANCE');
}

export function pilotGithubOverlay({scratchDir,readToken,deadlineAt,fetchImpl=fetch,now=Date.now}) {
  const pending = new Map();
  let touched=false;
  const archiveRequest=(url,init)=>{
    const headers=new Headers(init.headers);
    headers.set('Authorization','Bearer '+readToken);
    return fetchImpl(url,{...init,headers,redirect:'error'});
  };
  const contents=repo+'/contents/';
  const localPath=(branch,name)=>path.join(scratchDir,hash('sha256',JSON.stringify([branch,name]))+'.json');
  async function readLocal(location) {
    try{return JSON.parse(await fs.readFile(location,'utf8'));}
    catch(failure){if(failure.code==='ENOENT')return null;throw failure;}
  }
  async function update(url,init) {
    const body=JSON.parse(init.body);
    if(!branches.has(body.branch)||typeof body.content!=='string'||body.content.length>maxPayload||
      !/^[A-Za-z0-9+/]*={0,2}$/.test(body.content)||body.sha!==undefined&&!sha.test(body.sha))throw error('OPSMAP_PILOT_WRITE_SCOPE');
    const location=localPath(body.branch,url.pathname);
    if(pending.has(location))return new Response(null,{status:409});
    pending.set(location,true);
    try{
      const previous=await readLocal(location);
      let expected=previous?.sha;
      if(!previous){
        const lookup=new URL(url);
        lookup.searchParams.set('ref',body.branch);
        const original=await archiveRequest(lookup,{headers:{Accept:'application/vnd.github.object+json'},signal:init.signal});
        if(original.ok){const meta=await original.json();expected=meta.sha;if(!sha.test(expected))throw error('OPSMAP_PILOT_READBACK');}
        else if(original.status!==404)return new Response(null,{status:original.status});
      }
      if(expected!==(body.sha??undefined))return new Response(null,{status:409});
      if(now()>=deadlineAt)throw error('OPSMAP_PILOT_DEADLINE');
      const bytes=Buffer.from(body.content,'base64');
      const fileSha=createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex');
      const item={sha:fileSha,content:body.content,encoding:'base64',size:bytes.length,type:'file'};
      const tmp=location+'.'+randomUUID();
      await fs.writeFile(tmp,JSON.stringify(item),{flag:'wx',mode:0o600});
      await fs.rename(tmp,location);
      if((await readLocal(location))?.sha!==fileSha)throw error('OPSMAP_PILOT_READBACK');
      touched=true;
      return Response.json({content:{sha:fileSha}},{status:previous||expected?200:201});
    }finally{pending.delete(location);}
  }
  async function request(input,init={}) {
    if(now()>=deadlineAt)throw error('OPSMAP_PILOT_DEADLINE');
    const deadline=AbortSignal.timeout(Math.min(deadlineAt-now(),2**31-1));
    init={...init,signal:init.signal?AbortSignal.any([init.signal,deadline]):deadline};
    if(input instanceof Request)throw error('OPSMAP_PILOT_REQUEST_SCOPE');
    const url=new URL(input), method=String(init.method||'GET').toUpperCase();
    if(url.username||url.password||url.hash)throw error('OPSMAP_PILOT_REQUEST_SCOPE');
    if(url.origin===github){
      const access=url.pathname===repo||url.pathname.startsWith(contents)||url.pathname.startsWith(repo+'/git/blobs/');
      if(!access)throw error('OPSMAP_PILOT_GITHUB_REPO');
      if(method==='PUT'&&url.pathname.startsWith(contents+'opsmap-stage/')&&!url.search&&
        new Headers(init.headers).get('Authorization')==='Bearer '+scratchToken)return update(url,init);
      if(method!=='GET'&&method!=='HEAD')throw error('OPSMAP_PILOT_REMOTE_WRITE');
      const branch=url.searchParams.get('ref');
      if(method==='GET'&&branches.has(branch)&&url.pathname.startsWith(contents)&&url.searchParams.size===1){
        const saved=await readLocal(localPath(branch,url.pathname));
        if(saved){
          const accept=new Headers(init.headers).get('Accept')||'';
          return accept.includes('raw')?new Response(Buffer.from(saved.content,'base64')):Response.json(saved);
        }
      }
      return archiveRequest(url,init);
    }
    const freshon=url.origin==='https://mis.freshon.co.kr'&&freshonPaths.has(url.pathname)&&/^(?:GET|POST)$/.test(method);
    const delivery=url.origin==='https://delivery-bali.chabyulhwa.com'&&
      (method==='POST'&&url.pathname==='/api/auth/login'||method==='GET'&&url.pathname.startsWith('/api/'));
    if(!freshon&&!delivery)throw error('OPSMAP_PILOT_UPSTREAM_SCOPE');
    return fetchImpl(url,{...init,redirect:init.redirect==='manual'?'manual':'error'});
  }
  return {fetchImpl:request,hasScratchWrite:()=>touched};
}

function cleanEnvironment(original) {
  const env={};
  for(const [name,value] of Object.entries(original)){
    if(name==='OPSMAP_STAGE_RECENT_OPERATIONS_RETRY_DATES'||name==='OPSMAP_STAGE_RECENT_OPERATIONS_REPAIR_REQUEST')continue;
    if(/^(?:PATH|LANG|TZ|NODE_ENV|HOME|TMPDIR|RENDER_SERVICE_ID|RENDER_EXTERNAL_URL|PORT|OPSMAP_SHADOW_POSTAL_ASSET_KEY_B64|OPSMAP_SHADOW_POSTAL_REMOTE_CONFIG|OPSMAP_PRIMARY_BASELINE_ONLY_APPROVED)$/.test(name)||
      /^(?:OPSMAP_STAGE_|FRESHON_|DELIVERY_)/.test(name)){
      if(!/(?:WRITE_TOKEN|PUBLISH_KEY|CLOCK_SECRET|SCHEDULER_SECRET|TRIGGER_ID|EXECUTOR_SHA256)/.test(name))env[name]=value;
    }
  }
  return env;
}

export async function verifyStagePilotReadCredential(readToken, explicitStageToken, deadlineAt, fetchImpl=fetch) {
  const signal=AbortSignal.timeout(Math.max(1,Math.min(8_000,deadlineAt-Date.now())));
  const headers={Authorization:'Bearer '+readToken,Accept:'application/vnd.github+json',
    'X-GitHub-Api-Version':'2022-11-28'};
  const read=pathname=>fetchImpl(github+pathname,{method:'GET',headers,redirect:'error',signal});
  const fail=()=>error('OPSMAP_PILOT_READ_CREDENTIAL_UNVERIFIED');
  const check=await read(repo);
  if(!check.ok)throw fail();
  const info=await check.json();
  const repository=repo.slice('/repos/'.length);
  if(info.private!==true||info.full_name?.toLowerCase()!==repository||info.permissions?.pull!==true)throw fail();
  if(info.permissions?.push===false&&info.permissions?.admin===false)return;

  // The repository role can show push/admin for the owner even when a
  // fine-grained token was restricted by GitHub. Verify the token's own access.
  const mergeSettings=['allow_merge_commit','allow_rebase_merge','allow_squash_merge','allow_auto_merge','delete_branch_on_merge'];
  if(!explicitStageToken||!/^github_pat_[A-Za-z0-9_]+$/.test(readToken)||
      mergeSettings.some(key=>Object.hasOwn(info,key)))throw fail();
  const [accessible,administration]=await Promise.all([
    read('/user/repos?visibility=private&per_page=2'),
    read(repo+'/actions/permissions')
  ]);
  if(!accessible.ok||/rel="next"/.test(accessible.headers.get('link')||'')||administration.status!==403||
      administration.headers.get('x-accepted-github-permissions')!=='administration=read')throw fail();
  const [repositories,denial]=await Promise.all([accessible.json(),administration.json()]);
  if(!Array.isArray(repositories)||repositories.length!==1||
      repositories[0]?.full_name?.toLowerCase()!==repository||repositories[0]?.private!==true||
      denial.message!=='Resource not accessible by personal access token')throw fail();
}

export async function createStagePilotRuntime(originalEnv,scratchDir,deadlineAt) {
  guardInstance(originalEnv);
  const explicitToken=originalEnv.OPSMAP_STAGE_SYNC_READ_TOKEN;
  const readToken=explicitToken||originalEnv.OPSMAP_SHADOW_GITHUB_READ_TOKEN||originalEnv.OPSMAP_SNAPSHOT_STORE_TOKEN;
  if(!readToken||readToken===originalEnv.OPSMAP_STAGE_SYNC_WRITE_TOKEN||readToken===originalEnv.GITHUB_TOKEN)
    throw error('OPSMAP_PILOT_READ_CREDENTIAL_REQUIRED');
  await verifyStagePilotReadCredential(readToken,Boolean(explicitToken),deadlineAt);
  const env={...cleanEnvironment(originalEnv),OPSMAP_PRIMARY_ARCHIVE_READ_TOKEN:readToken,
    OPSMAP_STAGE_SYNC_READ_TOKEN:readToken,OPSMAP_SHADOW_GITHUB_READ_TOKEN:readToken,OPSMAP_SNAPSHOT_STORE_TOKEN:readToken,
    OPSMAP_STAGE_SYNC_WRITE_TOKEN:scratchToken,OPSMAP_STAGE_WMS_DISPATCH_EXPORT_ARCHIVE_WRITE_TOKEN:scratchToken,
    OPSMAP_STAGE_SYNC_REMOTE_APPROVED:'1',OPSMAP_STAGE_SYNC_PUBLISH_APPROVED:'1',OPSMAP_STAGE_SYNC_USE_SNAPSHOT_WRITER:'0',
    OPSMAP_STAGE_FIXED_MASTER_SOURCE:'excel',OPSMAP_STAGE_RECENT_OPERATIONS_AUTO_REPAIR_APPROVED:'0',
    OPSMAP_STAGE_PILOT_SCRATCH:scratchDir,OPSMAP_STAGE_PILOT_DEADLINE:String(deadlineAt)};
  registerStagePilotEnvironment(env);
  const {fetchImpl}=pilotGithubOverlay({scratchDir,readToken,deadlineAt});
  await fs.mkdir(scratchDir,{mode:0o700});
  const preload=pathToFileURL(fileURLToPath(import.meta.url)).href;
  return {env,fetchImpl,childEnv:{...env,NODE_OPTIONS:'--import '+preload}};
}

if(process.env.OPSMAP_STAGE_PILOT_SCRATCH){
  const env=process.env;
  guardInstance(env);
  const {OPSMAP_STAGE_PILOT_SCRATCH:scratchDir,OPSMAP_STAGE_PILOT_DEADLINE:deadline}=env;
  const deadlineAt=Number(deadline);
  if(env.OPSMAP_STAGE_SYNC_WRITE_TOKEN!==scratchToken||!env.OPSMAP_PRIMARY_ARCHIVE_READ_TOKEN||
    !Number.isSafeInteger(deadlineAt)||Date.now()>=deadlineAt||!path.isAbsolute(scratchDir))throw error('OPSMAP_PILOT_WORKER_SCOPE');
  globalThis.fetch=pilotGithubOverlay({scratchDir,readToken:env.OPSMAP_PRIMARY_ARCHIVE_READ_TOKEN,deadlineAt}).fetchImpl;
  registerStagePilotEnvironment(env);
}
