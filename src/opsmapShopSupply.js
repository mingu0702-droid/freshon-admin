import {openRegionalFeed} from './opsmapRegionalFeed.js';
import path from 'node:path';
import {realpath,writeFile} from 'node:fs/promises';
import {gzipSync,gunzipSync} from 'node:zlib';
import {privateCoverageDirectory,boundedRead} from './shadowCoverage/coverageFiles.js';
import {syncHash,syncSha256,syncDigest} from './opsmapSyncGeneration.js';
import {withAddressRepresentatives} from './opsmapAddressRepresentativeSupplement.js';
import {jusoComparisonKey,priorDistrict,postalLinkIndex} from './opsmapRecoverySearch.js';
import {shopSupplyKey,prepareShopAddress} from './opsmapShopRecovery.js';
import {prepareRecoveryCoordinateAddress} from './coordinateLookupOutcome.js';

const bytes=512*1024, maxRows=1500, schema='opsmap-shop-supply-v1';
const json=value=>Buffer.from(JSON.stringify(value));
const requireValid=value=>{if(!value)throw Error('SHOP_SUPPLY_INVALID');};
const addressKey=a=>priorDistrict(jusoComparisonKey(a));
const shard=id=>syncDigest(id).slice(0,2);
const pick=(item,fields)=>Object.fromEntries(fields.map(k=>[k,item[k]]));
const fields=['road','lot','buildingId','postal','pnu'];
const keys={
  links:r=>[addressKey(r.road),addressKey(r.lot)],
  shops:r=>[shopSupplyKey(r)],
  government:r=>[r.buildingId],
  points:r=>[r.buildingId,r.pnu],
  representatives:r=>[r.queryHash]
};

async function checkedRead(dir,file,hash){
  requireValid(syncHash(hash));
  const target=await realpath(path.join(dir,file));
  requireValid(path.dirname(target)===dir);
  const raw=await boundedRead(target,bytes);
  requireValid(syncSha256(raw)===hash);
  return raw;
}

// 내용 주소로 변경된 분할 파일만 신규 작성한다. 마지막에 생성한 목록의 검증값이 게시 단위다.
export async function writeShopSupply({directory,links=[],shopRecords=[],government=[],shopEvidence,rows=[],postalSha256,
  validThrough,appRoot=process.cwd()}){
  const dir=await privateCoverageDirectory(directory,appRoot);
  requireValid(syncHash(postalSha256)&&Number.isSafeInteger(validThrough));
  const index={schema,postalSha256,validThrough,parts:{},evidence:shopEvidence&&
    pick(shopEvidence,['datasetSha256','source','date'])};
  async function store(raw,ext){
    requireValid(raw.length<=bytes);
    const hash=syncSha256(raw),name=hash+ext;
    try{await writeFile(path.join(dir,name),raw,{flag:'wx',mode:0o600});}
    catch(e){if(e.code!=='EEXIST')throw Error('SHOP_SUPPLY_WRITE');await checkedRead(dir,name,hash);}
    return hash;
  }
  let parts=0;
  for(const [kind,items,columns] of [
    ['links',links,fields],
    ['shops',shopRecords,[...fields,'source','name','customerName','branch','status']],
    ['government',government,['buildingId','lat','lng','source','sourceUrl','license','sourceCrs','canonicalRoad','canonicalLot','measurementKind','observedAt']],
    ['points',shopEvidence?.rows??[],[...fields,'lat','lng','observation']],
    ['representatives',rows,['queryHash','datasetSha256','sourceDataset','datasetDate','scope','postal','boundHash','reference','lat','lng']]
  ]){
    const buckets=new Map(),group=index.parts[kind]={};
    async function flush(id,bin){
      requireValid(++parts<=6000);
      const digest=await store(gzipSync(json(bin.rows)),'.gz');
      (group[id]??=[]).push(digest);
      bin.rows=[];bin.size=2;
    }
    for await(const item of items){
      const row=pick(item,columns),size=json(row).length+1;
      requireValid(size<8192);
      if(kind==='links')postalLinkIndex([row]);
      const ids=new Set(keys[kind](row).filter(Boolean).map(shard));
      requireValid(ids.size);
      for(const id of ids){
        if(!buckets.has(id))buckets.set(id,{rows:[],size:2});
        const bin=buckets.get(id);
        if(bin.rows.length===maxRows||bin.size+size>65536)await flush(id,bin);
        bin.rows.push(row);bin.size+=size;
      }
    }
    for(const [id,bin] of buckets)await flush(id,bin);
  }
  const sha256=await store(json(index),'.json');
  return {file:path.join(dir,sha256+'.json'),sha256};
}

async function selectParts(dir,index,kind,ids,stats){
  const wanted=new Set(ids.filter(Boolean)),output=[];
  const seen=new Set();
  for(const prefix of new Set([...wanted].map(shard))){
    for(const hash of index.parts[kind][prefix]??[]){
      const compressed=await checkedRead(dir,hash+'.gz',hash);
      stats.files++;stats.bytes+=compressed.length;
      requireValid(stats.bytes<=16*1024*1024);
      const rows=JSON.parse(gunzipSync(compressed,{maxOutputLength:bytes}));
      requireValid(Array.isArray(rows)&&rows.length<=maxRows);
      for(const r of rows){
        if(!keys[kind](r).some(id=>wanted.has(id)))continue;
        const h=syncDigest(r);
        if(!seen.has(h)){output.push(r);seen.add(h);}
        requireValid(output.length<=12000);
      }
    }
  }
  return output;
}

async function select(base,config,appRoot,targets,at,stats,cache){
  if(config.manifest||config.directory&&!config.file){
    const input=await openRegionalFeed({...config,expectedPostal:base.representativePostalVersion},appRoot,targets,at,stats,addressKey,cache);
    if(base.representativePostalVersion&&base.representativePostalVersion!==input.postalSha256)throw Error('POSTAL_VERSION');
    return assemble(base,input,input.links,input.shops,input.points,input.government,[],input.hash);
  }
  const dir=await privateCoverageDirectory(path.dirname(config.file),appRoot);
  const header=await checkedRead(dir,path.basename(config.file),config.sha256);
  stats.files++;stats.bytes+=header.length;
  const index=JSON.parse(header);
  requireValid(index.schema===schema&&syncHash(index.postalSha256)&&Number.isSafeInteger(index.validThrough)&&at<=index.validThrough);
  // 서로 다른 우편 원장으로 만든 기존 대표점과 새 분할 증빙은 결합하지 않는다.
  if(base.representativePostalVersion)requireValid(base.representativePostalVersion===index.postalSha256);
  const read=(kind,ids)=>selectParts(dir,index,kind,ids,stats);
  const shops=await read('shops',targets.map(shopSupplyKey));
  requireValid(shops.every(r=>['MARKET','LICENSE','PLACE'].includes(r.source)));
  const queries=targets.flatMap(t=>[t.basicAddress,...prepareShopAddress(t.basicAddress,t.postalCode).queries]);
  const links=await read('links',[...queries,...shops.flatMap(s=>[s.road,s.lot,...prepareShopAddress(s.road,s.postal).queries,...prepareShopAddress(s.lot,s.postal).queries])].filter(Boolean).map(addressKey));
  const evidence=await read('points',links.flatMap(l=>[l.buildingId,l.pnu]));
  const government=index.parts.government?await read('government',links.map(l=>l.buildingId)):[];
  const reps=await read('representatives',queries.map(q=>prepareRecoveryCoordinateAddress(q).queryHash));
  return assemble(base,index,links,shops,evidence,government,reps,config.sha256);
}
function assemble(base,index,links,shops,evidence,government,reps,version){
  const unique=new Map();
  for(const r of reps){
    requireValid(!unique.has(r.queryHash));
    unique.set(r.queryHash,r);
  }
  let wrapped=base;
  for(let i=0;i<reps.length;i+=400){
    const raw=json({schema:'opsmap-address-representatives-v1',postalSha256:index.postalSha256,rows:reps.slice(i,i+400)});
    wrapped=withAddressRepresentatives(wrapped,raw,syncSha256(raw));
  }
  // 분할 경계에서 다른 건물과 충돌하는 주소도 전체 후보를 대조한다.
  const byAddress=new Map();
  for(const link of links)for(const a of [link.road,link.lot]){
    const id=addressKey(a);
    if(!byAddress.has(id))byAddress.set(id,[]);
    byAddress.get(id).push(link);
  }
  function addressLink(address,postal){
    if(index.blocked?.has(addressKey(address)))return base.addressLink?.(address,postal)??null;
    const options=byAddress.get(addressKey(address));
    const old=base.addressLink?.(address,postal);
    if(!options)return old??null;
    if(options.length+(old?1:0)>maxRows)return null;
    return postalLinkIndex(old?[...options,old]:options)(address,postal);
  }
  function parcelLinks(query){
    if(index.blocked?.has(addressKey(query)))return [];
    const options=byAddress.get(addressKey(query));
    if(!options?.length)return [];
    const prior=base.addressLink?.(query);
    if(prior&&!options.some(x=>fields.slice(0,4).every(k=>x[k]===prior[k])))return [];
    return options;
  }
  return {...wrapped,addressLink,parcelLinks,government,acceptsDistrict:index.acceptsDistrict,shopVersion:version,shopRecords:shops,
    shopEvidence:index.evidence&&{...index.evidence,sharded:true,rows:evidence},shopValidThrough:index.validThrough};
}

// 기본 원장과 무관한 보완 자료는 실패 시 전체 묶음을 버린다. 부분 응답으로 단일 후보를 만들지 않는다.
export function withShopSupply(base,config,{appRoot=process.cwd()}={}){
  const original={...base,...(config.district&&{deferDistrict:true}),addressLink:base.addressLink??(()=>null)};
  const cache={};
  let generation=0;
  const reset=()=>{
    for(const key of Object.keys(catalog))if(key!=='prepareForMissing')delete catalog[key];
    Object.assign(catalog,original);
  };
  const catalog={...original,async prepareForMissing(targets,at=Date.now(),deadline){
    const current=++generation;
    reset();
    const stats={files:0,bytes:0,status:'IDLE'};
    let next=original;
    if(!targets.length)cache.last=null;
    if(targets.length)try{
      let source=config;
      if(Number.isFinite(deadline)&&(config.manifest||config.directory&&!config.file)){
        // ZIP 보완에 남은 시간을 모두 쓰지 않고 기존 주소 공급자 처리 시간을 남긴다.
        const seconds=Math.floor((deadline-at)/1000)-20;
        if(seconds<1)return {...stats,status:'DEFERRED'};
        source={...config,seconds:Math.min(seconds,Number(config.seconds)||45)};
      }
      next=await select(base,source,appRoot,targets,at,stats,cache);
      stats.status='READY';
    }catch(e){cache.last=null;stats.status='UNAVAILABLE';stats.reason??=e?.code==='ENOSPC'?'STORAGE_FULL':'SUPPLY_CHECK';}
    if(current!==generation)return {...stats,status:'STALE'};
    Object.assign(catalog,next);
    return stats;
  }};
  return catalog;
}
