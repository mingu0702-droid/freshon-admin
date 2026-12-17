import path from 'node:path';
import {mkdir,rename,rm,writeFile,rmdir,stat} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {boundedRead,privateCoverageDirectory} from './shadowCoverage/coverageFiles.js';
import {syncSha256,syncHash} from './opsmapSyncGeneration.js';
import {prepareShopAddress} from './opsmapShopRecovery.js';
import {OFFICIAL_BUSINESS_SOURCE} from './opsmapOfficialAddressLookup.js';

const check=x=>{if(!x)throw Error('SHOP_PARTS_INVALID');};
const max=32*1024**2;
const types=['postal','market'];
const root='https://api.github.com/repos/mingu0702-droid/freshon-cache';
export const pointer='/contents/opsmap-public-shop/current.json';
export const feedBranch='opsmap-public-shop';
export function district(address){
  const [p,c]=address.trim().split(/\s+/);
  const province=[['경상북','경북'],['경상남','경남'],['충청북','충북'],['충청남','충남'],['전라북','전북'],
    ['광주','전남광주'],['전남','전남광주'],['전라남','전남광주']].find(([s])=>p.startsWith(s))?.[1]??p.slice(0,2);
  let city=province==='세종'?'세종':c;
  if(province==='인천'&&['검단구','서해구'].includes(c))city='서구';
  if(province==='인천'&&c==='영종구')city='중구';
  return province+'-'+city;
}
export function validateFeed(m,at){
  check(!m.government&&m.schema==='opsmap-district-v1'&&Number.isSafeInteger(m.validThrough)&&m.validThrough>=at&&
    m.market.source===OFFICIAL_BUSINESS_SOURCE&&m.market.postalSha256===m.postal.sha256);
  for(const type of types){
    const s=m[type];
    check(syncHash(s.sha256)&&/^\d{4}-\d\d-\d\d$/.test(s.date)&&Date.parse(s.date)<=at&&
      new Date(s.date).toISOString().slice(0,10)===s.date&&s.kind===type&&Object.keys(s.parts).length<=350);
    for(const [area,r] of Object.entries(s.parts)){
      check(/^[가-힣]{2,4}-[가-힣]{1,15}$/.test(area)&&syncHash(r.sha256)&&Number.isSafeInteger(r.rows)&&r.rows>0&&
        Number.isSafeInteger(r.bytes)&&r.bytes>0&&r.bytes<=max);
    }
  }
  const ids=Object.keys(m.postal.parts);
  check(ids.length>0&&ids.length===Object.keys(m.market.parts).length&&ids.every(x=>m.market.parts[x]));
  return m;
}
export function releaseReader(token,fetchImpl=fetch){
  check(typeof token==='string'&&token.length>0);
  return async(part,signal)=>{
    const asset=part!==null;
    if(asset)check(Number.isSafeInteger(part.asset)&&part.asset>0);
    const route=asset?'/releases/assets/'+part.asset:pointer+'?ref='+feedBranch;
    let r=await fetchImpl(root+route,{signal,redirect:'manual',headers:{Authorization:'Bearer '+token,
      Accept:asset?'application/octet-stream':'application/vnd.github.raw+json'}});
    check(!r.headers.has('x-ratelimit-remaining')||Number(r.headers.get('x-ratelimit-remaining'))>=500);
    if(asset&&r.status===302){
      const dest=new URL(r.headers.get('location'));
      check(dest.origin==='https://release-assets.githubusercontent.com'&&!dest.username&&!dest.password);
      r=await fetchImpl(dest,{signal,redirect:'error'});
    }
    check(r.ok&&r.body);
    const limit=asset?part.bytes:512*1024;
    const chunks=[];let n=0;
    for await(const chunk of r.body){
      n+=chunk.length;check(n<=limit);chunks.push(chunk);
    }
    return Buffer.concat(chunks);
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
  try{raw=await read(null,deadline);stats.pointerReads=1;}
  catch{stats.offline=true;}
  async function open(bytes,offline){
    check(bytes?.length<=512*1024);
    const m=validateFeed(decode(bytes),at);
    if(config.expectedPostal)check(m.postal.sha256===config.expectedPostal);
    const hash=syncSha256(bytes),packs=[];
    if(previous&&!offline){
      let old;
      try{old=validateFeed(decode(previous),at);}catch{}
      if(old)for(const k of types)check(m[k].date>=old[k].date);
    }
    if(!offline&&previous&&previous.equals(bytes)&&cache.last?.data.hash===hash){
      stats.sameRelease=true;
    }
    const selected=new Set();
    for(const area of areas){
      if(m.postal.parts[area]){selected.add(area);continue;}
      // 시도 또는 시군구가 빠진 검색어로 전국 자료를 내려받거나 임의 지역을 지정하지 않는다.
      stats.unresolvedAreas=(stats.unresolvedAreas||0)+1;
    }
    for(const area of selected){
      const pack={region:area.split('-')[0]};
      for(const k of types){
        const part=m[k].parts[area],file=path.join(dir,part.sha256+'.zip');
        let valid=false;
        try{valid=syncSha256(await boundedRead(file,part.bytes))===part.sha256;}catch{}
        if(!valid){
          check(!offline&&stats.downloadBytes+part.bytes<=limit&&stats.downloads<100);
          stats.downloadBytes+=part.bytes;stats.downloads++;
          let task=downloaded.get(part.sha256);
          if(!task){
            task=Promise.resolve().then(()=>read(part,deadline)).finally(()=>downloaded.delete(part.sha256));
            downloaded.set(part.sha256,task);
          }
          const b=await task;
          check(b.length===part.bytes&&syncSha256(b)===part.sha256);
          await atom(file,b);
        }
        pack[k]={file,sha256:part.sha256};
      }
      packs.push(pack);
    }
    check(packs.length>0);
    return {release:m,bytes,hash,packs,async commit(){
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
  stats.downloadBytes=0;stats.downloads=0;
  if(raw)try{return await open(raw,false);}catch{stats.invalid=true;}
  stats.offline=true;
  return open(previous,true);
}
