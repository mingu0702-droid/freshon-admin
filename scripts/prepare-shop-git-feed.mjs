import {build} from './prepare-shop-publication.mjs';
import {mkdtemp,rm,copyFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
// Run outside Render. Only public, verified regional files enter the staging tree.
import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {validateFeed,feedStatus,verifyReplacement,OFFICIAL_BUSINESS_SOURCE} from './shop-public-format.mjs';
const check=v=>{if(!v)throw Error('PUBLIC_FEED_INVALID')};
const digest=b=>createHash('sha256').update(b).digest('hex');
const pack=v=>Buffer.from(JSON.stringify(v));
export async function inspectGitFeed(folder,now=Date.now()){
  const m=JSON.parse(await readFile(join(folder,'current.json')));
  const raw=await readFile(join(folder,'approved.json')),a=JSON.parse(raw);
  check(m.approval===createHash('sha1').update('blob '+raw.length+'\0').update(raw).digest('hex'));
  check(a.automaticRead===true&&a.transport==='git-sha256'&&a.validThrough===m.validThrough&&
    a.market.postalSha256===m.postal.sha256);
  const status=feedStatus(m,now);
  const files=new Map();
  for(const k of ['postal','market']){
    const parts=m[k].parts;
    check(a[k].date===m[k].date&&a[k].sha256===m[k].sha256&&
      a[k].districts===Object.keys(parts).length&&a[k].partsSha256===digest(pack(parts)));
    for(const p of Object.values(parts)){
      check(p.transport===a.transport&&!p.asset);
      files.set(p.sha256,p.bytes);
    }
  }
  return {...status,files:files.size,bytes:[...files.values()].reduce((a,b)=>a+b,0)};
}
export async function prepareGitFeed(folder,approval,now=Date.now(),prepare=build){
  const {validThrough}=approval;
  check(Number.isSafeInteger(validThrough)&&validThrough>now&&validThrough-now<=32*86400000);
  const read=name=>readFile(join(folder,name));
  const before=await read('current.json').catch(e=>{if(e.code!=='ENOENT')throw e});
  const old=before&&JSON.parse(before);
  if(old)await inspectGitFeed(folder,now);
  check(approval.market.postalSha256===approval.postal.sha256);
  verifyReplacement(old,approval);
  const spec={automaticRead:true,validThrough,transport:'git-sha256'};
  const m={schema:'opsmap-district-v1',validThrough};
  let bytes=0,changed=0;
  for(const kind of ['postal','market']){
    const {sha256,date,districts}=approval[kind];
    check(/^[a-f0-9]{64}$/.test(sha256)&&Number.isSafeInteger(districts)&&districts>0);
    const same=old?.[kind].sha256===sha256;
    check(!old||same&&date===old[kind].date||!same&&date>old[kind].date);
    const built=same?old[kind]:await read('parts/'+sha256+'.json').then(b=>JSON.parse(b),async e=>{
      if(e.code!=='ENOENT'||!approval[kind].url)throw e;
      const temp=await mkdtemp(join(tmpdir(),'opsmap-public-build-'));
      try{
        const index=await prepare(kind,approval[kind],temp,fetch);
        check(index.kind===kind&&index.sha256===sha256);
        for(const p of Object.values(index.parts)){
          check(/^[a-f0-9]{64}$/.test(p.sha256));
          const name=p.sha256+'.zip';
          if(await read('parts/'+name).then(b=>digest(b)===p.sha256,()=>false))continue;
          check(digest(await readFile(join(temp,name)))===p.sha256);
          await copyFile(join(temp,name),join(folder,'parts',name));
        }
        return index;
      }finally{await rm(temp,{recursive:true,force:true})}
    });
    check(built.kind===kind&&built.sha256===sha256&&Object.keys(built.parts).length===districts);
    const parts={};
    for(const [area,p] of Object.entries(built.parts)){
      check(/^[a-f0-9]{64}$/.test(p.sha256));
      const buf=await read('parts/'+p.sha256+'.zip');
      check(buf.length===p.bytes&&digest(buf)===p.sha256);
      bytes+=buf.length;
      if(old?.[kind].parts[area]?.sha256!==p.sha256)changed++;
      parts[area]={sha256:p.sha256,bytes:p.bytes,rows:p.rows,transport:spec.transport};
    }
    spec[kind]={sha256,date,districts,partsSha256:digest(pack(parts))};
    m[kind]={kind,sha256,date,parts};
  }
  check(approval.market.postalSha256===spec.postal.sha256);
  spec.market.postalSha256=m.market.postalSha256=spec.postal.sha256;
  m.market.source=OFFICIAL_BUSINESS_SOURCE;
  // 고시 원문과 요청 헤더는 게시하지 않고 검토자가 승인한 비교 해시만 남긴다.
  const notices=approval.notices??(old?JSON.parse(await read('approved.json')).notices:null);
  if(notices){
    spec.notices={};
    for(const k of ['postal','market']){
      check(/^[a-f0-9]{64}$/.test(notices[k]?.hash));
      spec.notices[k]={hash:notices[k].hash};
    }
  }
  const raw=pack(spec);
  m.approval=createHash('sha1').update('blob '+raw.length+'\0').update(raw).digest('hex');
  validateFeed(m,now);
  const bytesOut=pack(m);
  check(bytesOut.length<512*1024);
  if(before?.equals(bytesOut)&&raw.equals(await read('approved.json')))return {state:'UNCHANGED',changed,bytes};
  // Publication is a single non-force git push after staging both manifests and their exact files.
  await writeFile(join(folder,'approved.json'),raw);
  await writeFile(join(folder,'current.json'),bytesOut);
  return {state:'PREPARED',changed,bytes};
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
  try{
    const [dir,approval]=process.argv.slice(2);
    if(dir==='--status')console.log(await inspectGitFeed(approval));
    else console.log(await prepareGitFeed(dir,JSON.parse(await readFile(approval))));
  }catch{console.error('PUBLIC_FEED_BLOCKED');process.exitCode=1}
}
