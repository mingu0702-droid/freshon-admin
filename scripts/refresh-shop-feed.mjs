// 전용 비공개 공급 실행기에서만 호출. 승인된 신규 원본은 별도 검토 요청으로 전달한다.
import {readFile,writeFile,mkdir,mkdtemp,rm,copyFile,lstat} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {inspectGitFeed,prepareGitFeed} from './prepare-shop-git-feed.mjs';
import {inspectNotices,build} from './prepare-shop-publication.mjs';

const kinds=['postal','market'], names=['approved.json','current.json'];
const digest=b=>createHash('sha256').update(b).digest('hex');
const parse=b=>JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(b));
const guard=(ok,code)=>{if(!ok)throw Error(code)};
const clean=s=>['SOURCE_APPROVAL','SOURCE_READ','SOURCE_SIZE','SOURCE_VERIFY','REGION_REVIEW','STALE_BASE','STAGING'].includes(s)?s:'BLOCKED';
const regular=async path=>{guard((await lstat(path)).isFile(),'STAGING');return readFile(path)};

export async function reviewSources(folder,now=Date.now(),fetcher=fetch){
 const current=await inspectGitFeed(folder,now);
 const approved=parse(await regular(join(folder,names[0])));
 const diff=await inspectNotices(approved.notices,fetcher);
 return {...current,postal:diff.postal.state,market:diff.market.state};
}

export function checkRegions(before,after,spec){
 for(const kind of kinds){
  const old=before[kind].parts, parts=after[kind].parts;
  // 지역 개편·급증감이 실제로 확인된 경우 해당 원본의 지역별 행 수를 명시적으로 고정한다.
  const approved=spec[kind].approvedRows;
  if(approved){
    guard(Object.keys(approved).length===Object.keys(parts).length&&
      Object.entries(parts).every(([area,p])=>approved[area]===p.rows),'REGION_REVIEW');
    continue;
  }
  guard(Object.keys(old).length===Object.keys(parts).length,'REGION_REVIEW');
  for(const [area,p] of Object.entries(parts)){
    const prior=old[area]?.rows;
    guard(prior&&p.rows>=prior*0.8&&p.rows<=prior*1.2,'REGION_REVIEW');
  }
 }
}

// folder는 보호 브랜치의 읽기 전용 사본. 출력은 반드시 새 디렉터리에만 생성한다.
export async function refresh(folder,out,spec,{now=Date.now(),prepare=build,fetcher=fetch}={}){
 const old=await inspectGitFeed(folder,now),raw=await regular(join(folder,'current.json')),m=parse(raw);
 if(kinds.every(k=>m[k].sha256===spec[k]?.sha256&&m[k].date===spec[k]?.date)){
   guard(m.validThrough===spec.validThrough,'SOURCE_APPROVAL');
   return {state:'UNCHANGED',expiry:old.expiry,downloads:0,changed:0};
 }
 guard(spec.automaticRead===true&&spec.previousManifestSha256===digest(raw),'STALE_BASE');
 guard((await lstat(join(folder,'parts'))).isDirectory(),'STAGING');
 const tmp=await mkdtemp(join(tmpdir(),'verified-feed-'));
 let downloads=0;
 try{
   await mkdir(join(tmp,'parts'));
   for(const name of names)await copyFile(join(folder,name),join(tmp,name));
   const previous=new Set();
   for(const kind of kinds){
     if(m[kind].sha256!==spec[kind].sha256){
       guard(spec[kind].url&&Number.isSafeInteger(spec[kind].bytes)&&spec[kind].bytes>0&&spec[kind].bytes<=512*1024**2,'SOURCE_APPROVAL');
       const url=new URL(spec[kind].url);
       guard(!url.username&&!url.password&&!url.search&&!url.hash,'SOURCE_APPROVAL');
     }
     for(const p of Object.values(m[kind].parts)){
       const file=p.sha256+'.zip';
       previous.add(file);
       if(m[kind].sha256!==spec[kind].sha256)continue;
       const b=await regular(join(folder,'parts',file));
       guard(b.length===p.bytes&&digest(b)===p.sha256,'SOURCE_VERIFY');
       await writeFile(join(tmp,'parts',file),b);
     }
   }
   const result=await prepareGitFeed(tmp,spec,now,async(k,s,d)=>{
     downloads++;
     try{return await prepare(k,s,d,fetcher)}catch{throw Error('SOURCE_READ')}
   });
   await inspectGitFeed(tmp,now);
   const next=parse(await regular(join(tmp,'current.json')));
   checkRegions(m,next,spec);
   guard(digest(await regular(join(folder,'current.json')))===spec.previousManifestSha256,'STALE_BASE');
   await mkdir(out);
   await mkdir(join(out,'parts'));
   let files=0,bytes=0;
   for(const k of kinds)for(const part of Object.values(next[k].parts)){
     const file=part.sha256+'.zip';
     if(previous.has(file)){
       const b=await regular(join(folder,'parts',file));
       guard(digest(b)===part.sha256&&b.length===part.bytes,'SOURCE_VERIFY');
       continue;
     }
     const b=await regular(join(tmp,'parts',file));
     guard(digest(b)===part.sha256&&b.length===part.bytes,'SOURCE_VERIFY');
     await writeFile(join(out,'parts',file),b,{flag:'wx'});
     files++;bytes+=b.length;
   }
   for(const name of names)await copyFile(join(tmp,name),join(out,name));
   await inspectGitFeed(out,now);
   return {state:result.state,downloads,files,bytes,changed:result.changed};
 }finally{await rm(tmp,{recursive:true,force:true})}
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 try{
  const [mode,folder,input,out]=process.argv.slice(2);
  if(mode==='--inspect')console.log(JSON.stringify(await reviewSources(folder)));
  else{
   guard(mode==='--prepare','SOURCE_APPROVAL');
   console.log(JSON.stringify(await refresh(folder,out,parse(await regular(input)))));
  }
 }catch(e){console.error('PUBLIC_REFRESH_'+clean(e.message));process.exitCode=1}
}
