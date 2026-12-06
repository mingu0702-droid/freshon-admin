import express from 'express';
import {createCipheriv,createDecipheriv,createHash,createHmac,randomBytes,timingSafeEqual} from 'node:crypto';
import {createPrivateGithubJsonStore} from './fixedVehicleStore.js';
import {projectCharterRateSheet} from './opsmapCharterRates.js';
import {opsmapArchiveSite,opsmapArchiveWriteApproved,PRIMARY_ORIGIN,STAGE_ORIGIN} from './stageScope.js';

export const CHARTER_OWNER_PUBLISH_ROUTE='/internal/opsmap/charter-rates/owner-publish';
const file='latest.json', schema='opsmap-charter-private-v1';
const repo='mingu0702-droid/freshon-cache', branch='stage/opsmap-snapshots';
const prefix='opsmap-stage/charter-rates-v1';
const limit=64*1024, heartbeatMs=30*60_000, receiptAgeMs=5*60_000, staleMs=45*60_000;
const hash=value=>createHash('sha256').update(value).digest('hex');
const digest=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const fail=code=>Object.assign(Error(code),{code});
const parseKey=value=>{
  if(typeof value!=='string'||!/^[A-Za-z0-9+/]{43}=$/.test(value))return null;
  const bytes=Buffer.from(value,'base64');
  return bytes.length===32&&bytes.toString('base64')===value?bytes:null;
};

function seal(snapshot,key){
  const iv=randomBytes(12);
  const cipher=createCipheriv('aes-256-gcm',key,iv);
  cipher.setAAD(Buffer.from(schema));
  const content=Buffer.concat([cipher.update(JSON.stringify(snapshot),'utf8'),cipher.final()]);
  return {schema,iv:iv.toString('base64'),content:content.toString('base64'),tag:cipher.getAuthTag().toString('base64')};
}

function unseal(value,key){
  if(value===null)return null;
  try {
    if(value?.schema!==schema||typeof value.content!=='string'||value.content.length>limit*1.4)throw Error();
    const decipher=createDecipheriv('aes-256-gcm',key,Buffer.from(value.iv,'base64'));
    decipher.setAAD(Buffer.from(schema));
    decipher.setAuthTag(Buffer.from(value.tag,'base64'));
    const snapshot=JSON.parse(Buffer.concat([decipher.update(Buffer.from(value.content,'base64')),decipher.final()]).toString('utf8'));
    const {version,verifiedAt,...data}=snapshot;
    if(!digest(version)||hash(JSON.stringify(data))!==version||!Number.isFinite(Date.parse(verifiedAt))||
      new Date(verifiedAt).toISOString()!==verifiedAt)throw Error();
    return snapshot;
  } catch { throw fail('CHARTER_RATES_ARCHIVE_INTEGRITY'); }
}

export function createCharterArchive({reader,writer,key,now=Date.now}){
  async function read(){
    const snapshot=unseal(await reader.readRaw(file,limit*2),key);
    if(!snapshot)throw fail('CHARTER_RATES_ARCHIVE_EMPTY');
    return {snapshot,stale:now()-Date.parse(snapshot.verifiedAt)>staleMs};
  }
  async function publish(rows,issuedAt){
    if(!writer)throw fail('CHARTER_RATES_ARCHIVE_WRITE_DISABLED');
    const snapshot=projectCharterRateSheet(rows,Date.parse(issuedAt));
    const time=Date.parse(issuedAt);
    for(let attempt=0;attempt<2;attempt++){
      const current=await writer.read(file);
      const saved=unseal(current.value,key);
      if(saved){
        const previousTime=Date.parse(saved.verifiedAt);
        if(time<previousTime||time===previousTime&&snapshot.version!==saved.version)throw fail('CHARTER_RATES_CAPTURE_OLD');
        if(snapshot.version===saved.version&&time-previousTime<heartbeatMs)
          return {state:'VERIFIED_NOOP',version:saved.version,verifiedAt:saved.verifiedAt};
      }
      try {await writer.write(file,seal(snapshot,key),current.sha);}
      catch(error){if(error?.code==='FIXED_STORE_CONFLICT'&&!attempt)continue;throw error;}
      const check=unseal((await writer.read(file)).value,key);
      if(check?.version!==snapshot.version||check.verifiedAt!==snapshot.verifiedAt)
        throw fail('CHARTER_RATES_ARCHIVE_READBACK');
      return {state:'VERIFIED_PUBLISHED',version:check.version,verifiedAt:check.verifiedAt};
    }
    throw fail('CHARTER_RATES_ARCHIVE_CONFLICT');
  }
  return {read,publish};
}

export function configuredCharterArchive({env=process.env,fetchImpl=fetch,now=Date.now}={}){
  if(opsmapArchiveSite(env)!=='primary'||env.OPSMAP_CHARTER_OWNER_LINK!=='1')return null;
  const key=parseKey(env.OPSMAP_CHARTER_ARCHIVE_KEY_B64);
  const token=env.OPSMAP_PRIMARY_ARCHIVE_READ_TOKEN;
  if(!key||!token)return null;
  function adapter(token,write){
    const root='https://api.github.com/repos/'+repo;
    const object=root+'/contents/'+prefix+'/'+file;
    return createPrivateGithubJsonStore({now,env:{GITHUB_CACHE_REPO:repo,GITHUB_CACHE_BRANCH:branch,GITHUB_CACHE_DIR:prefix,GITHUB_TOKEN:token},
      fetchImpl(input,options){
        const url=new URL(input),address=url.origin+url.pathname,method=options.method||'GET';
        const lookup=method==='GET'&&(address===root&&!url.search||
          address===object&&url.searchParams.size===1&&url.searchParams.get('ref')===branch);
        const replace=write&&method==='PUT'&&address===object&&!url.search&&JSON.parse(options.body).branch===branch;
        if((!lookup&&!replace)||url.username||url.password||url.hash)throw fail('CHARTER_RATES_ARCHIVE_SCOPE');
        return fetchImpl(input,{...options,redirect:'error',signal:AbortSignal.any([options.signal,AbortSignal.timeout(4500)])});
      }});
  }
  const writer=opsmapArchiveWriteApproved(env)?adapter(env.OPSMAP_PRIMARY_ARCHIVE_WRITE_TOKEN,true):null;
  return {archive:createCharterArchive({reader:adapter(token,false),writer,key,now}),
    publishKey:writer?parseKey(env.OPSMAP_CHARTER_OWNER_PUBLISH_KEY_B64):null};
}

// The short-lived Stage validation keeps only the verified tariff projection in
// memory. It does not use the production archive or its publishing credential.
export function configuredStageCharterValidation({env=process.env,now=Date.now}={}){
  if(opsmapArchiveSite(env)!=='stage')return null;
  const publishKey=parseKey(env.OPSMAP_STAGE_CHARTER_VALIDATION_KEY_B64);
  const expiresAt=Date.parse(env.OPSMAP_STAGE_CHARTER_VALIDATION_UNTIL||'');
  if(!publishKey||!Number.isFinite(expiresAt)||expiresAt<=now()||expiresAt-now()>4*60*60_000)return null;
  let record={value:null,sha:null};
  const active=()=>{if(expiresAt<=now())throw fail('CHARTER_RATES_STAGE_VALIDATION_EXPIRED');};
  const store={
    async read(){active();return record;},
    async readRaw(){active();return record.value;},
    async write(filename,value,previous){
      active();
      if(filename!==file||previous!==record.sha)throw fail('FIXED_STORE_CONFLICT');
      record={value,sha:hash(JSON.stringify(value))};
    }
  };
  return {archive:createCharterArchive({reader:store,writer:store,key:randomBytes(32),now}),publishKey,active:()=>now()<expiresAt};
}

export function mountCharterOwnerPublish(app,{archive,key,audience=PRIMARY_ORIGIN,now=Date.now,invalidate=()=>{},report=()=>{}}){
  if(!archive||!Buffer.isBuffer(key)||key.length!==32||![PRIMARY_ORIGIN,STAGE_ORIGIN].includes(audience))return false;
  const parse=express.raw({type:'application/json',limit,inflate:false});
  const stage=audience===STAGE_ORIGIN;
  const acceptedStageRuns=new Map();
  let currentRequest;
  app.post(CHARTER_OWNER_PUBLISH_ROUTE,(req,res)=>{
    res.set('Cache-Control','no-store');
    if(req.url!==CHARTER_OWNER_PUBLISH_ROUTE)return res.status(404).end();
    const issuedAt=req.get('X-Opsmap-Charter-Issued-At'),bodySha=req.get('X-Opsmap-Charter-Body-Sha256'),
      signature=req.get('X-Opsmap-Charter-Signature'),time=Date.parse(issuedAt);
    const clockRun=stage?req.get('X-Opsmap-Charter-Clock-Run'):null;
    if(!Number.isFinite(time)||issuedAt!==new Date(time).toISOString()||Math.abs(now()-time)>receiptAgeMs||
      !digest(bodySha)||!digest(signature)||stage&&!digest(clockRun))return res.status(403).json({error:'CHARTER_HANDOFF_REJECTED'});
    const signed=JSON.stringify(['opsmap-charter-owner-v1',audience,CHARTER_OWNER_PUBLISH_ROUTE,issuedAt,bodySha,
      ...(stage?[clockRun]:[])]);
    if(!timingSafeEqual(createHmac('sha256',key).update(signed).digest(),Buffer.from(signature,'hex')))
      return res.status(403).json({error:'CHARTER_HANDOFF_REJECTED'});
    if(!req.is('application/json')||req.get('Content-Encoding')&&req.get('Content-Encoding')!=='identity')
      return res.status(415).json({error:'CHARTER_HANDOFF_MEDIA_TYPE'});
    if(currentRequest)return res.status(429).json({error:'CHARTER_HANDOFF_BUSY'});
    const active={};
    currentRequest=active;
    let saving=false;
    const release=()=>{clearTimeout(timeout);res.off('close',disconnected);if(currentRequest===active)currentRequest=null;};
    const disconnected=()=>{if(!saving)release();};
    const timeout=setTimeout(()=>{release();req.destroy();},5000);
    timeout.unref();
    res.once('close',disconnected);
    parse(req,res,async error=>{
      clearTimeout(timeout);
      try {
        if(res.destroyed||currentRequest!==active)return;
        if(error||!Buffer.isBuffer(req.body)||hash(req.body)!==bodySha)
          return res.status(error?.status===413?413:400).json({error:'CHARTER_HANDOFF_BODY'});
        let body;
        try{body=JSON.parse(req.body.toString('utf8'));}catch{return res.status(400).json({error:'CHARTER_HANDOFF_BODY'});}
        if(!body||body.schema!==1||Object.keys(body).length!==2||!Array.isArray(body.rows))
          return res.status(400).json({error:'CHARTER_HANDOFF_BODY'});
        if(stage&&acceptedStageRuns.has(clockRun))return res.json(acceptedStageRuns.get(clockRun));
        saving=true;
        const result=await archive.publish(body.rows,issuedAt);
        if(result.state==='VERIFIED_PUBLISHED')invalidate();
        if(stage){
          const {snapshot}=await archive.read();
          const region=snapshot.regionalRates??[];
          const receipt={...result,clockRun,sourceIssuedAt:issuedAt,receivedAt:new Date(now()).toISOString(),
            osan:snapshot.rates.length,yeongnam:region.filter(r=>r.center==='yeongnam').length,
            honam:region.filter(r=>r.center==='honam').length,uljin:region.find(r=>r.center==='yeongnam'&&r.area==='울진')?.amount??null};
          while(acceptedStageRuns.size>=48)acceptedStageRuns.delete(acceptedStageRuns.keys().next().value);
          acceptedStageRuns.set(clockRun,receipt);
          report({event:'STAGE_CLOCK_RECEIPT',...receipt});
          if(!res.destroyed)res.json(receipt);
        }else{
          if(result.state==='VERIFIED_PUBLISHED')report(result);
          if(!res.destroyed)res.json(result);
        }
      }catch(error){
        const code=/^CHARTER_RATES_[A-Z0-9_]+$/.test(error?.code||error?.message||'')?
          error.code||error.message:'CHARTER_RATES_ARCHIVE_UNAVAILABLE';
        const storageCode=/^FIXED_STORE_[A-Z0-9_]+$/.test(error?.code||'')?error.code:null;
        report({state:'PUBLISH_REJECTED',code,...(storageCode?{storageCode}:{})});
        if(!res.destroyed)res.status(code==='CHARTER_RATES_CAPTURE_OLD'?409:503).json({error:code});
      }finally{release();}
    });
  });
  return true;
}
