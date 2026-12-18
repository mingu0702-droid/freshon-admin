// 승인 목록 게시 작업 전용. 운영지도·수집 서버에서 import하지 않는다.
import {setTimeout as wait} from 'node:timers/promises';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdtemp,readFile,rm,stat} from 'node:fs/promises';
import {createWriteStream} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {pipeline} from 'node:stream/promises';
import {pointer,feedBranch,validateFeed,verifyReplacement,OFFICIAL_BUSINESS_SOURCE} from './shop-public-format.mjs';

const repo='/repos/mingu0702-droid/freshon-cache';
const verify=v=>{if(!v)throw Error('SUPPLY_BLOCKED');};
const hash=b=>createHash('sha256').update(b).digest('hex');
const approved=pointer.replace('current.json','approved.json');
const kinds=['postal','market'];
// 공개 고시 변경은 재승인 신호다. 새 원본의 무결성 증빙으로 대신하지 않는다.
export async function inspectNotices(previous={},fetcher=fetch){
  const notices={postal:'https://www.epost.go.kr/search/zipcode/areacdAddressDown.jsp',market:OFFICIAL_BUSINESS_SOURCE};
  const changes={};
  for(const k of kinds){
    try{
      const prev=previous[k]??{};
      const headers={};
      if(prev.etag)headers['If-None-Match']=prev.etag;
      if(prev.modified)headers['If-Modified-Since']=prev.modified;
      const r=await fetcher(notices[k],{headers,redirect:'error',signal:AbortSignal.timeout(12000)});
      if(r.status===304&&prev.hash){changes[k]={...prev,state:'UNCHANGED'};continue;}
      verify(r.ok&&r.body);
      const chunks=[];let n=0;
      for await(const c of r.body){n+=c.length;verify(n<=2*1024**2);chunks.push(c);}
      verify(n>0);
      const digest=hash(Buffer.concat(chunks));
      changes[k]={state:prev.hash===digest?'UNCHANGED':'REVIEW',hash:digest,
        etag:r.headers.get('etag'),modified:r.headers.get('last-modified')};
    }catch{changes[k]={state:'UNAVAILABLE'};}
  }
  return changes;
}
export async function build(k,s,dir,fetcher){
  const url=new URL(s.url);
  const allowed=k==='postal'?['www.epost.go.kr','www.koreapost.go.kr']:['www.data.go.kr','www.sbiz.or.kr'];
  verify(url.protocol==='https:'&&!url.username&&!url.password&&!url.port&&allowed.includes(url.hostname));
  const maxBytes=s.bytes??512*1024**2;
  verify(Number.isSafeInteger(maxBytes)&&maxBytes>0&&maxBytes<=512*1024**2);
  const r=await fetcher(url,{redirect:'error',signal:AbortSignal.timeout(300000)});
  verify(r.ok&&r.body);
  const file=join(dir,k+'.zip');
  let bytes=0;
  const digest=createHash('sha256');
  await pipeline(r.body,async function*(chunks){
    for await(const c of chunks){bytes+=c.length;verify(bytes<=maxBytes);digest.update(c);yield c;}
  },createWriteStream(file,{flags:'wx',mode:0o600}));
  verify(bytes>0&&(s.bytes===undefined||bytes===s.bytes)&&digest.digest('hex')===s.sha256);
  const worker=fileURLToPath(new URL('./build-shop-parts.py',import.meta.url));
  await new Promise((resolve,reject)=>{
    const p=spawn(process.platform==='win32'?'python':'python3',['-I','-B','-X','utf8',worker],{stdio:['pipe','ignore','ignore'],timeout:900000,windowsHide:true,env:{PATH:process.env.PATH,...(process.platform==='win32'?{SystemRoot:process.env.SystemRoot}:{})}});
    p.once('error',reject);p.stdin.on('error',reject);
    p.once('close',c=>c===0?resolve():reject(Error('BUILD_FAILED')));
    p.stdin.end(JSON.stringify({file,output:dir,sha256:s.sha256,kind:k}));
  });
  const m=JSON.parse(await readFile(join(dir,s.sha256+'.json'),'utf8'));
  verify(m.sha256===s.sha256&&m.kind===k);
  return m;
}
export async function publishApproved({token,fetcher=fetch,prepare=build,now=Date.now(),pause=wait}){
  const started=Date.now();
  verify(token);
  let lastWrite=0;
  async function gh(route,method='GET',body=null,optional=false){
    if(method!=='GET'){
      if(lastWrite)await pause(Math.max(0,lastWrite+12000-Date.now()));
      lastWrite=Date.now();
    }
    const upload=Buffer.isBuffer(body);
    const res=await fetcher((upload?'https://uploads.github.com':'https://api.github.com')+repo+route,{
      redirect:'error',signal:AbortSignal.timeout(90000),method,
      headers:{Authorization:'Bearer '+token,'Content-Type':upload?'application/zip':'application/json'},
      body:upload?body:body?JSON.stringify(body):null});
    if(res.status===404&&optional)return null;
    verify(res.ok&&(!res.headers.has('x-ratelimit-remaining')||Number(res.headers.get('x-ratelimit-remaining'))>=500));
    return res.json();
  }
  verify((await gh('')).private===true);
  const get=(path,opt)=>gh(path+'?ref='+feedBranch,'GET',null,opt);
  const decode=x=>JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.from(x.content,'base64')));
  const approval=await get(approved),spec=decode(approval);
  const before=await get(pointer,true),prev=before&&decode(before);
  verify(spec.automaticRead===true&&spec.validThrough>now&&Number.isSafeInteger(spec.validThrough));
  for(const k of kinds)verify(/^[a-f0-9]{64}$/.test(spec[k].sha256)&&(!prev||spec[k].date>=prev[k].date));
  verify(spec.market.postalSha256===spec.postal.sha256);
  verifyReplacement(prev,spec);
  if(prev&&prev.approval===approval.sha){validateFeed(prev,now);return {status:'UNCHANGED',uploads:0};}
  if(prev)verify(spec.previousManifestSha256===hash(Buffer.from(before.content,'base64')));
  const dir=await mkdtemp(join(tmpdir(),'opsmap-public-'));
  try{
    const m={schema:'opsmap-district-v1',approval:approval.sha,validThrough:spec.validThrough};
    const pending=[];
    for(const k of kinds){
      const s=spec[k];
      if(prev?.[k].sha256===s.sha256){verify(prev[k].date===s.date);m[k]={...prev[k]};continue;}
      const built=await prepare(k,s,dir,fetcher);
      m[k]={...built,date:s.date};pending.push(k);
      verify(built.sha256===s.sha256&&Object.keys(built.parts).length===s.districts);
    }
    m.market.source=OFFICIAL_BUSINESS_SOURCE;m.market.postalSha256=m.postal.sha256;
    validateFeed(m,now);
    let uploads=0;
    for(const k of pending){
      const tag='opsmap-'+k+'-'+m[k].sha256;
      const release=await gh('/releases/tags/'+tag,'GET',null,true)||
        await gh('/releases','POST',{tag_name:tag,target_commitish:feedBranch,make_latest:'false',prerelease:true});
      verify(Number.isSafeInteger(release.id));
      const path='/releases/'+release.id+'/assets',known=new Map();
      for(let p=1;p<=5;p++){
        const page=await gh(path+'?per_page=100&page='+p);
        for(const a of page)known.set(a.name,a);
        if(page.length<100)break;
      }
      for(const part of Object.values(m[k].parts)){
        const name=part.sha256+'.zip';
        let a=known.get(name);
        if(!a){
          const file=join(dir,name);
          verify((await stat(file)).size===part.bytes);
          const bytes=await readFile(file);
          verify(hash(bytes)===part.sha256);
          a=await gh(path+'?name='+name,'POST',bytes);uploads++;
          known.set(name,a);
        }
        verify(a.state==='uploaded'&&a.size===part.bytes&&a.digest==='sha256:'+part.sha256&&Number.isSafeInteger(a.id)&&a.id>0);
        part.asset=a.id;
      }
    }
    validateFeed(m,now+Math.max(0,Date.now()-started));
    const bytes=Buffer.from(JSON.stringify(m));
    verify(bytes.length<512*1024&&(await get(approved)).sha===approval.sha);
    verify((await get(pointer,true))?.sha===before?.sha);
    await gh(pointer,'PUT',{branch:feedBranch,sha:before?.sha,message:'검증된 지역 자료 목록 교체',content:bytes.toString('base64')});
    verify(hash(Buffer.from((await get(pointer)).content,'base64'))===hash(bytes));
    return {status:'PUBLISHED',uploads};
  }finally{await rm(dir,{force:true,recursive:true});}
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
  try{
    if(process.argv.includes('--notices')){
      const prior=process.argv.includes('--compare')?
        JSON.parse(await readFile('opsmap-public-shop/approved.json','utf8')).notices:{};
      const info=await inspectNotices(prior);
      console.log(JSON.stringify(Object.fromEntries(kinds.map(k=>[k,{state:info[k].state,hash:info[k].hash}]))));
    }else{
      verify(process.argv.includes('--publish'));
      console.log(JSON.stringify(await publishApproved({token:process.env.GITHUB_TOKEN})));
    }}
  catch{console.error('SUPPLY_BLOCKED');process.exitCode=1;}
}
