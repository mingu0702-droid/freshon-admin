import {prepareDistrict,district} from './opsmapDistrictFeed.js';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {realpath,stat} from 'node:fs/promises';
import path from 'node:path';
import {boundedRead,privateCoverageDirectory} from './shadowCoverage/coverageFiles.js';
import {syncHash,syncSha256} from './opsmapSyncGeneration.js';
import {prepareShopAddress,shopSupplyKey} from './opsmapShopRecovery.js';
import {postalLinkIndex} from './opsmapRecoverySearch.js';
import {OFFICIAL_BUSINESS_SOURCE} from './opsmapOfficialAddressLookup.js';

const helper=fileURLToPath(new URL('../scripts/read-shop-regions.py',import.meta.url));
const ensure=x=>{if(!x)throw Error('REGIONAL_SUPPLY_INVALID');};
const scoped=async(file,appRoot)=>{
  ensure(path.isAbsolute(file));
  const dir=await privateCoverageDirectory(path.dirname(file),appRoot);
  const actual=await realpath(file);
  ensure(path.dirname(actual)===dir&&(await stat(actual)).isFile());
  return actual;
};

async function original(config,appRoot,at){
  // 승인된 해시의 불변 세대만 읽는다. 새 세대 전환 중이거나 손상됐으면 부분 자료를 사용하지 않는다.
  ensure(Array.isArray(config.approved)&&config.approved.length>0&&config.approved.length<=16&&config.approved.every(syncHash));
  // 사전 승인한 불변 목록 중 제공자가 게시한 최신 세대를 사용한다. 부분 파일이나 변조는 이전 버전으로 숨기지 않는다.
  let selected=config.manifest;
  if(config.directory){
    const dir=await privateCoverageDirectory(config.directory,appRoot);
    selected=null;
    for(const id of config.approved){
      const candidate=path.join(dir,id+'.json');
      try{await stat(candidate);}catch(e){if(e.code==='ENOENT')continue;throw e;}
      selected=candidate;break;
    }
    ensure(selected);
  }
  const manifest=await scoped(selected,appRoot);
  const bytes=await boundedRead(manifest,65536);
  const hash=syncSha256(bytes);
  ensure(config.approved.includes(hash)&&(!config.directory||path.basename(manifest)===hash+'.json'));
  const release=JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/,''));
  ensure(release.schema==='opsmap-regional-v1'&&Number.isSafeInteger(release.validThrough)&&release.validThrough>=at);
  const {postal,market}=release;
  ensure(syncHash(postal.sha256)&&syncHash(market.sha256)&&market.postalSha256===postal.sha256&&
    market.source===OFFICIAL_BUSINESS_SOURCE&&/^\d{4}-\d{2}-\d{2}$/.test(market.date)&&Date.parse(market.date)<=at);
  return {release,bytes,hash,async commit(){ensure(syncSha256(await boundedRead(manifest,65536))===hash);}};
}
export async function openRegionalFeed(config,appRoot,targets,at,stats,addressKey,cache){
  const start=performance.now();
  const source=config.district?await prepareDistrict(config,targets,at,stats,appRoot,cache):await original(config,appRoot,at);
  const {release,bytes,hash,packs,available}=source;
  const {postal,market}=release;
  const regions=new Set(),tails=new Set(),names=new Set(),queries=[];
  for(const r of targets){
    const a=prepareShopAddress(r.basicAddress,r.postalCode);
    if(a.postalConflict)continue;
    for(const q of a.queries){
      const parts=q.split(' ');
      if(parts.length<3)continue;
      regions.add(parts[0]);tails.add(parts.slice(-2).join(''));queries.push(q);
    }
    const key=shopSupplyKey(r);
    if(key)names.add(key);
  }
  ensure(queries.length>0&&queries.length<=1500);
  const covers=old=>old&&[...regions].every(x=>old.regions.has(x))&&
    [...names].every(x=>old.names.has(x))&&queries.every(x=>old.queries.has(x));
  if(cache.last?.data.hash===hash&&covers(cache.last)&&(!packs||stats.readyAreas===stats.requestedAreas)){
    Object.assign(stats,{files:1,bytes:bytes.length,reused:true});
    return cache.last.data;
  }
  cache.last=null;
  const government=release.government??[];
  ensure(Array.isArray(government)&&government.length<=1500);
  const desired=new Set(queries.map(addressKey));
  const args={regions:[...regions],tails:[...tails],names:[...names],parent:process.pid,
    seconds:Math.max(1,Math.min(120,Number(config.seconds)||45))};
  if(packs){
    args.packs=packs;
    args.seconds-=Math.ceil((performance.now()-start)/1000);
    ensure(args.seconds>0);
  }else for(const k of ['postal','market'])args[k]={file:await scoped(release[k].file,appRoot),sha256:release[k].sha256};
  const links=[],shops=[],points=[],blocked=new Set();
  const underground=[],observations=[];
  const orderedAreas=[...(available??[])];
  let processed=0,confirmed=[0,0,0,0,0];
  const child=spawn(process.platform==='win32'?'python':'python3',['-I','-B','-X','utf8',helper],
    {windowsHide:true,stdio:['pipe','pipe','ignore'],env:{PATH:process.env.PATH,...(process.platform==='win32'?{SystemRoot:process.env.SystemRoot}:{})}});
  const done=new Promise(resolve=>{child.once('error',()=>{stats.reason??='PYTHON_START';resolve(false);});child.once('close',code=>resolve(code===0));});
  const timer=setTimeout(()=>{stats.reason??='PARSE_TIMEOUT';child.kill('SIGKILL');},(args.seconds+4)*1000);
  child.stdin.on('error',()=>{});child.stdin.end(JSON.stringify(args));child.stdout.setEncoding('utf8');
  let buffer='',size=0;
  try{
    for await(const piece of child.stdout){
      size+=Buffer.byteLength(piece);
      ensure(size<=8*1024*1024);
      const lines=(buffer+piece).split('\n');buffer=lines.pop();
      for(const line of lines){
        const [kind,road,lot,buildingId,postal,pnu,name,branch,lat,lng,observation]=JSON.parse(line);
        if(kind==='PACK_END'){
          ensure(packs&&processed<packs.length);
          const area=orderedAreas[processed++];
          if(road!=='OK'){
            stats.reason??=['PART_ENCODING','ZIP_CORRUPT','STORAGE_READ','PARSE_TIMEOUT'].includes(road)?road:'PART_FORMAT';
            available.delete(area);
            [links.length,shops.length,points.length,underground.length,observations.length]=confirmed;
          }else confirmed=[links.length,shops.length,points.length,underground.length,observations.length];
          continue;
        }
        const row={road,lot,buildingId,postal,pnu};
        if(kind==='U'){
          ensure(underground.length<1500);
          underground.push(row);
        }else if(kind==='Q'){
          ensure(observations.length<12000);
          observations.push({...row,observation,lat:Number(lat),lng:Number(lng)});
        }else if(kind==='L'){
          if(!desired.has(addressKey(road))&&!desired.has(addressKey(lot)))continue;
          ensure(links.length<12000);
          try{postalLinkIndex([row]);}catch(e){
            if(!packs||e.message!=='SEARCH_LINK_ROW')throw e;
            // 같은 주소의 잘못된 행을 지워서 남은 건물이 유일해지는 일을 막는다.
            blocked.add(addressKey(road));blocked.add(addressKey(lot));
            stats.invalidLinks=(stats.invalidLinks??0)+1;
            continue;
          }
          links.push(row);
        }else{
          ensure(kind==='M'&&points.length<12000);
          const shop={...row,name,branch,source:'MARKET'};
          if(names.has(shopSupplyKey(shop)))shops.push(shop);
          points.push({...row,observation,lat:Number(lat),lng:Number(lng)});
        }
      }
    }
    ensure(!buffer&&await done);
    if(packs){
      stats.readyAreas=available.size;
      ensure(processed===packs.length&&available.size>0);
    }
    await source.commit();
    Object.assign(stats,{files:packs?1+2*available.size:3,bytes:size+bytes.length,regions:regions.size});
    const data={blocked,government,links,shops,points,hash,postalSha256:postal.sha256,validThrough:release.validThrough,
      evidence:{source:market.source,date:market.date,datasetSha256:market.sha256,
        ...(underground.length&&{underground:{postalHash:postal.sha256,links:underground,rows:observations,
          blocked:query=>blocked.has(addressKey(query))}})}};
    if(packs)data.acceptsDistrict=row=>{
      const a=prepareShopAddress(row.basicAddress,row.postalCode);
      return !a.postalConflict&&a.queries.length>0&&a.queries.every(q=>available.has(district(q)));
    };
    if(!packs||stats.readyAreas===stats.requestedAreas)cache.last={regions,names,queries:new Set(queries),data};
    return data;
  }finally{clearTimeout(timer);if(child.exitCode===null&&!child.signalCode)child.kill('SIGKILL');}
}
