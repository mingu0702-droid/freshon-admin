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
const clean=s=>['SOURCE_APPROVAL','SOURCE_READ','SOURCE_SIZE','SOURCE_VERIFY','REGION_REVIEW','STALE_BASE','STAGING','FREE_LIMIT','INPUT_LIMIT','NOTICE_READ','NOTICE_REVIEW'].includes(s)?s:'BLOCKED';
const regular=async path=>{guard((await lstat(path)).isFile(),'STAGING');return readFile(path)};

export async function reviewSources(folder,now=Date.now(),fetcher=fetch){
 const current=await inspectGitFeed(folder,now);
 const approved=parse(await regular(join(folder,names[0])));
 const diff=await inspectNotices(approved.notices,fetcher);
 const alerts=[];
 if(current.expiry!=='VALID')alerts.push(current.expiry);
 for(const kind of kinds){
   if(diff[kind].state==='UNAVAILABLE')alerts.push(kind+'_UNAVAILABLE');
   else if(!approved.notices?.[kind]?.hash)alerts.push(kind+'_BASELINE_REQUIRED');
   else if(diff[kind].state==='REVIEW')alerts.push(kind+'_REVIEW');
 }
 return {...current,postal:diff.postal.state,market:diff.market.state,alerts};
}

// Notice changes alone are not trusted publications. Check again at release time.
export async function verifyNotices(spec,fetcher=fetch){
 for(const kind of kinds)guard(/^[a-f0-9]{64}$/.test(spec?.notices?.[kind]?.hash??''),'NOTICE_REVIEW');
 const actual=await inspectNotices({},fetcher);
 for(const kind of kinds){
   guard(actual[kind].state!=='UNAVAILABLE','NOTICE_READ');
   guard(actual[kind].hash===spec.notices[kind].hash,'NOTICE_REVIEW');
 }
}

// 비공개 공급 실행기의 검토자가 확인한 한도와 판본을 연결한다.
// 실행 환경의 실제 과금 차단과 무료 잔량 확인을 대신하지 않는다.
export async function planRefresh(folder,spec,now=Date.now()){
 const current=await inspectGitFeed(folder,now);
 const raw=await regular(join(folder,'current.json')),m=parse(raw);
 if(kinds.every(k=>m[k].sha256===spec[k]?.sha256&&m[k].date===spec[k]?.date)){
   guard(m.validThrough===spec.validThrough,'SOURCE_APPROVAL');
   return {parts:[],inputBytes:0,oldBytes:0};
 }
 guard(spec.automaticRead===true&&spec.previousManifestSha256===digest(raw),'STALE_BASE');
 const b=spec.freeBudget;
 guard(b?.paidExecutionBlocked===true&&Number.isSafeInteger(b.checkedAt)&&
   b.checkedAt<=now&&now-b.checkedAt<86400000&&
   Number.isSafeInteger(b.minutes)&&b.minutes>=60&&
   Number.isSafeInteger(b.maxDeltaBytes)&&b.maxDeltaBytes>0&&b.maxDeltaBytes<=1024**3&&
   Number.isSafeInteger(b.maxReadBytes)&&b.maxReadBytes>0&&b.maxReadBytes<=2*1024**3,'FREE_LIMIT');
 const parts=new Set();
 let inputBytes=0;
 for(const kind of kinds){
   const source=spec[kind];
   if(m[kind].sha256!==source?.sha256){
     guard(Number.isSafeInteger(source?.bytes)&&source.bytes>0&&source.bytes<=512*1024**2,'INPUT_LIMIT');
     inputBytes+=source.bytes;
   }
   for(const p of Object.values(m[kind].parts))parts.add('/opsmap-public-shop/parts/'+p.sha256+'.zip');
 }
 guard(inputBytes+current.bytes<=b.maxReadBytes,'INPUT_LIMIT');
 return {parts:[...parts].sort(),inputBytes,oldBytes:current.bytes,maxDeltaBytes:b.maxDeltaBytes};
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
export async function refresh(folder,out,spec,{now=Date.now(),prepare=build,fetcher=fetch,maxDeltaBytes=Infinity}={}){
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
   let total=bytes;
   for(const name of names)total+=(await regular(join(out,name))).length;
   guard(total<=maxDeltaBytes,'FREE_LIMIT');
   return {state:result.state,downloads,files,bytes,changed:result.changed};
 }finally{await rm(tmp,{recursive:true,force:true})}
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 try{
  const [mode,folder,input,out]=process.argv.slice(2);
  if(mode==='--inspect'||mode==='--monitor'){
    const report=await reviewSources(folder);
    console.log(JSON.stringify(report));
    if(mode==='--monitor'&&report.alerts.length)process.exitCode=1;
  }
  else{
   guard(['--plan','--prepare','--runner'].includes(mode),'SOURCE_APPROVAL');
   const spec=parse(await regular(input));
   const plan=mode==='--prepare'?{}:await planRefresh(folder,spec);
   if(plan.parts?.length)await verifyNotices(spec);
   if(mode==='--plan'){
     for(const part of plan.parts)console.log(part);
   }else console.log(JSON.stringify(await refresh(folder,out,spec,{maxDeltaBytes:plan.maxDeltaBytes})));
  }
 }catch(e){console.error('PUBLIC_REFRESH_'+clean(e.message));process.exitCode=1}
}
