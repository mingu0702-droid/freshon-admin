import {tmpdir} from 'node:os';
import path from 'node:path';
import {mkdir,rename,rm,writeFile,rmdir,stat} from 'node:fs/promises';
import {randomUUID,createHash} from 'node:crypto';
import {boundedRead,privateCoverageDirectory} from './shadowCoverage/coverageFiles.js';
import {syncSha256} from './opsmapSyncGeneration.js';
import {prepareShopAddress} from './opsmapShopRecovery.js';
import {pointer,feedBranch,validateFeed,feedStatus,verifyReplacement} from '../scripts/shop-public-format.mjs';
export {pointer,feedBranch,validateFeed};

const fault=reason=>Object.assign(Error('SHOP_PARTS_INVALID'),{supplyReason:reason});
const check=(x,reason='MANIFEST_INVALID')=>{if(!x)throw fault(reason);};
const record=(stats,error,signal,fallback)=>{
  stats.reason??=signal?.aborted?'PREPARE_TIMEOUT':error?.name==='TimeoutError'?'REQUEST_TIMEOUT':
    error?.code==='ENOSPC'?'STORAGE_FULL':error?.supplyReason??fallback;
};
const types=['postal','market'];
const root='https://api.github.com/repos/mingu0702-droid/freshon-cache';
export function district(address){
  const [p,c]=address.trim().split(/\s+/);
  const province=[['경상북','경북'],['경상남','경남'],['충청북','충북'],['충청남','충남'],['전라북','전북'],
    ['광주','전남광주'],['전남','전남광주'],['전라남','전남광주']].find(([s])=>p.startsWith(s))?.[1]??p.slice(0,2);
  let city=province==='세종'?'세종':c;
  if(province==='인천'&&['검단구','서해구'].includes(c))city='서구';
  if(province==='인천'&&c==='영종구')city='중구';
  return province+'-'+city;
}
export function automaticSupply(source,token,fetchImpl=fetch){
  // 기존 명시적인 비활성화 및 파일 공급 방식은 그대로 유지한다.
  if(Object.hasOwn(source,'shopSupply'))return source.shopSupply;
  if(!token)return null;
  return {district:true,directory:path.join(tmpdir(),'opsmap-approved-public-v1'),
    read:releaseReader(token,fetchImpl)};
}

export function releaseReader(token,fetchImpl=fetch){
  check(typeof token==='string'&&token.length>0);
  async function fetchBytes(part,signal,approval=false,stats){
    const asset=part!==null;
    const gitPart=asset&&part.transport==='git-sha256';
    if(gitPart)check(/^[a-f0-9]{64}$/.test(part.sha256));
    else if(asset)check(Number.isSafeInteger(part.asset)&&part.asset>0);
    const route=gitPart?'/contents/opsmap-public-shop/parts/'+part.sha256+'.zip?ref='+feedBranch:asset?'/releases/assets/'+part.asset:(approval?pointer.replace('current.json','approved.json'):pointer)+'?ref='+feedBranch;
    if(stats)stats.githubReads=(stats.githubReads??0)+1;
    let r=await fetchImpl(root+route,{signal,redirect:'manual',headers:{Authorization:'Bearer '+token,
      Accept:asset&&!gitPart?'application/octet-stream':'application/vnd.github.raw+json'}});
    check(!r.headers.has('x-ratelimit-remaining')||Number(r.headers.get('x-ratelimit-remaining'))>=500,'RATE_RESERVE');
    if(asset&&!gitPart&&r.status===302){
      const dest=new URL(r.headers.get('location'));
      check(dest.origin==='https://release-assets.githubusercontent.com'&&!dest.username&&!dest.password);
      if(stats)stats.assetRedirects=(stats.assetRedirects??0)+1;
      r=await fetchImpl(dest,{signal,redirect:'error'});
    }
    if(!asset&&[401,403,404,410].includes(r.status))throw Error('SUPPLY_DISABLED');
    check(r.ok&&r.body,r.status===429?'HTTP_429':r.status===404?'PART_MISSING':r.status===403?'HTTP_403':'HTTP_ERROR');
    const limit=asset?part.bytes:512*1024;
    const chunks=[];let n=0;
    for await(const chunk of r.body){
      n+=chunk.length;check(n<=limit,'RESPONSE_LIMIT');chunks.push(chunk);
    }
    if(stats)stats.inputBytes=(stats.inputBytes??0)+n;
    return Buffer.concat(chunks);
  }
  return async(part,signal,stats)=>{
    if(part!==null)return fetchBytes(part,signal,false,stats);
    const guard=AbortSignal.timeout(5000);
    const limit=signal?AbortSignal.any([signal,guard]):guard;
    const bytes=await fetchBytes(null,limit,false,stats);
    const raw=await fetchBytes(null,limit,true,stats);
    try{
      const a=decode(raw),m=decode(bytes);
      const id=createHash('sha1').update('blob '+raw.length+'\0').update(raw).digest('hex');
      check(a.automaticRead===true);
      // 새 자료를 준비하는 동안에도 승인자가 명시한 직전 정상 목록만 계속 사용한다.
      if(m.approval!==id){
        check(a.previousManifestSha256===syncSha256(bytes));
        return bytes;
      }
      check(a.validThrough===m.validThrough);
      if(a.transport==='git-sha256'){
        for(const k of types){
          const parts=m[k].parts;
          check(Object.values(parts).every(p=>p.transport===a.transport&&!p.asset));
          check(a[k].partsSha256===syncSha256(Buffer.from(JSON.stringify(parts))));
        }
      }
      for(const k of types){
        check(a[k].date===m[k].date&&a[k].sha256===m[k].sha256&&
          a[k].districts===Object.keys(m[k].parts).length);
      }
      check(a.market.postalSha256===m.postal.sha256);
      return bytes;
    }catch(e){if(stats)stats.reason=e instanceof TypeError?'ENCODING':'APPROVAL_INVALID';throw Error('SUPPLY_DISABLED');}
  };
}
async function atom(file,raw){
  const tmp=file+'.'+randomUUID();
  try{await writeFile(tmp,raw,{flag:'wx',mode:0o600});await rename(tmp,file);}
  finally{await rm(tmp,{force:true});}
}
const decode=b=>JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(b));
export async function prepareDistrict(config,targets,at,stats,appRoot,cache){
  const parent=await privateCoverageDirectory(path.dirname(config.directory),appRoot);
  check(path.resolve(config.directory)===path.join(parent,path.basename(config.directory)));
  await mkdir(config.directory,{recursive:true,mode:0o700});
  const dir=await privateCoverageDirectory(config.directory,appRoot);
  check(dir===path.resolve(config.directory));
  const deadline=AbortSignal.timeout(Math.min(30000,Math.max(1,config.seconds??30)*1000));
  const limit=96*1024**2;
  const read=config.read;
  const downloaded=cache.inflight??=new Map();
  check(typeof read==='function');
  const latest=path.join(dir,'verified.json');
  const areas=new Set();
  for(const r of targets){
    const a=prepareShopAddress(r.basicAddress,r.postalCode);
    if(!a.postalConflict)for(const q of a.queries)areas.add(district(q));
  }
  check(areas.size>0);
  let previous;
  let previousBytes;
  try{
    previousBytes=await boundedRead(latest,512*1024+65);
    const payload=previousBytes.subarray(65);
    if(previousBytes.subarray(0,65).toString()===syncSha256(payload)+'\n')previous=payload;
  }catch{}
  let raw;
  try{raw=await read(null,deadline,stats);stats.pointerReads=1;}
  catch(e){
    record(stats,e,deadline,e.message==='SUPPLY_DISABLED'?'APPROVAL_MISSING':'MANIFEST_READ');
    if(e.message==='SUPPLY_DISABLED'){stats.disabled=true;throw e;}
    stats.offline=true;
  }
  async function open(bytes,offline){
    check(bytes?.length<=512*1024);
    let m;
    try{m=decode(bytes);}catch(e){throw fault(e instanceof TypeError?'ENCODING':'MANIFEST_JSON');}
    check(m.market?.postalSha256===m.postal?.sha256,'POSTAL_VERSION');
    const status=feedStatus(m,at);
    if(status.expiry==='EXPIRED'){Object.assign(stats,status);throw fault('EXPIRED');}
    validateFeed(m,at);
    if(config.expectedPostal)check(m.postal.sha256===config.expectedPostal,'POSTAL_VERSION');
    const hash=syncSha256(bytes),packs=[];
    if(previous&&!offline){
      let old;
      try{const prior=decode(previous);feedStatus(prior,at);old=prior;}catch{}
      try{verifyReplacement(old,m);}catch{throw fault('VERSION_CONFLICT');}
    }
    if(!offline&&previous&&previous.equals(bytes)&&cache.last?.data.hash===hash){
      stats.sameRelease=true;
    }
    const selected=new Set();
    for(const area of areas){
      if(m.postal.parts[area]){selected.add(area);continue;}
      // 시도 또는 시군구가 빠진 검색어로 전국 자료를 내려받거나 임의 지역을 지정하지 않는다.
      stats.reason??='DISTRICT_MISSING';
      stats.unresolvedAreas=(stats.unresolvedAreas||0)+1;
    }
    const available=new Set();
    stats.requestedAreas=areas.size;
    let halted=false;
    for(const area of selected){
      try{
        const pack={region:area.split('-')[0]};
        for(const k of types){
          const part=m[k].parts[area],file=path.join(dir,part.sha256+'.zip');
          let valid=false;
          try{valid=syncSha256(await boundedRead(file,part.bytes))===part.sha256;}catch{}
          if(!valid){
            check(!offline,'CACHE_MISS');
            check(!deadline.aborted,'PREPARE_TIMEOUT');
            check(!halted,'RATE_RESERVE');
            let task=downloaded.get(part.sha256);
            if(!task){
              check(stats.reservedBytes+part.bytes<=limit,'BYTE_LIMIT');
              check(stats.downloads<100,'FILE_LIMIT');
              stats.reservedBytes+=part.bytes;stats.downloads++;
              const signal=AbortSignal.any([deadline,AbortSignal.timeout(10000)]);
              task=Promise.resolve().then(async()=>{
                const b=await read(part,signal,stats);
                stats.downloadBytes+=b.length;
                check(b.length===part.bytes,'PART_SIZE');
                check(syncSha256(b)===part.sha256,'PART_HASH');
                await atom(file,b);
              }).finally(()=>downloaded.delete(part.sha256));
              downloaded.set(part.sha256,task);
            }
            await task;
          }
          pack[k]={file,sha256:part.sha256};
        }
        packs.push(pack);
        available.add(area);
      }catch(e){
        record(stats,e,deadline,'PART_READ');
        if(['RATE_RESERVE','HTTP_429','HTTP_403'].includes(e?.supplyReason))halted=true;
        if(deadline.aborted)break;
      }
    }
    stats.readyAreas=available.size;
    check(packs.length>0,'NO_COMPLETE_AREA');
    Object.assign(stats,status);
    return {release:m,bytes,hash,packs,available,async commit(){
      if(offline||previous?.equals(bytes))return;
      // 한 작업의 구버전이 다른 작업이 게시한 검증 목록을 되돌릴 수 없다.
      const lock=latest+'.lock';
      try{await mkdir(lock);}catch(e){
        if(e.code!=='EEXIST')throw e;
        // 동시 작업은 먼저 게시한 목록을 유지한다. 중단된 프로세스의 잠금만 다음 실행에서 회수한다.
        const {mtimeMs}=await stat(lock);
        if(Date.now()-mtimeMs<600000)return;
        await rmdir(lock);
        await mkdir(lock);
      }
      try{
        let current;
        try{current=await boundedRead(latest,512*1024+65);}catch(e){if(e.code!=='ENOENT')throw e;}
        if(current?current.equals(previousBytes??Buffer.alloc(0)):!previousBytes)await atom(latest,Buffer.concat([Buffer.from(hash+'\n'),bytes]));
      }finally{await rmdir(lock);}
    }};
  }
  stats.downloadBytes=0;stats.downloads=0;stats.reservedBytes=0;
  if(raw)try{return await open(raw,false);}catch(e){record(stats,e,deadline,'MANIFEST_INVALID');stats.invalid=true;if(!previous||previous.equals(raw))throw e;}
  stats.offline=true;
  return open(previous,true);
}
