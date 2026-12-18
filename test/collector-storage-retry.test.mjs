import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createPrivateGithubJsonStore} from '../src/fixedVehicleStore.js';
const branch='stage/opsmap-snapshots',file='fixed-master-daily-v1/projection-'+'a'.repeat(64)+'.json',commit='c'.repeat(40);
function fixture(errors=[],mode=''){
 let put=0,reads=0,held=false,clock=Date.parse('2026-12-18T06:16:20+09:00'),stored=null;
 const waits=[];
 const json=(obj,status=200,headers={})=>Response.json(obj,{status,headers});
 const store=createPrivateGithubJsonStore({env:{GITHUB_CACHE_BRANCH:branch,GITHUB_CACHE_DIR:'opsmap-stage',GITHUB_TOKEN:'fixture',GITHUB_CACHE_REPO:'fixture/archive'},
 recoverWrites:true,now:()=>clock,pause:async n=>{assert.equal(held,false);waits.push(n);clock+=mode==='next'?86400000:n;},
 writeLease:async submit=>{held=true;try{return await submit()}finally{held=false}},
 fetchImpl:async(url,opts)=>{
 if(opts.method==='PUT'){
  const code=errors[put++],bytes=Buffer.from(JSON.parse(opts.body).content,'base64');
  const sha=createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex');
  if(!code||mode==='lost'||mode==='stale')stored=sha;
  if(code==='timeout'||code==='disconnect')throw Error();
  return code?json({},code,code===429?{'retry-after':'6'}:{}):json({content:{sha},commit:{sha:commit}});
 }
 if(!url.includes('/contents/')&&!url.includes('/git/ref/'))return json({private:true});
 reads++;
 if(url.includes('/git/ref/'))return json({ref:'refs/heads/'+branch,object:{type:'commit',sha:commit}});
 const path=new URL(url).pathname.split('/contents/')[1];
 const sha=path.endsWith('/head.json')?('b'.repeat(40)):mode==='other'?'f'.repeat(40):stored;
 return sha?json({sha,path,type:'file'}):json({},404);
 }});
 return {run:()=>store.write(file,{version:'fixture'},null,{confirmCommit:true}),stats:()=>({put,reads,waits})};
}
for(const code of [408,429,500,502,503,504,'timeout','disconnect',409])test('recover '+code,async()=>{
 const f=fixture([code]);assert.equal(await f.run(),commit);assert.equal(f.stats().put,2);
 assert.deepEqual(f.stats().waits,[code===429?6000:2000]);
});
test('normal day no additional reads',async()=>{const f=fixture();await f.run();assert.deepEqual(f.stats(),{put:1,reads:0,waits:[]})});
test('lost response uses pinned commit without duplicate creation',async()=>{const f=fixture([500],'lost');assert.equal(await f.run(),commit);assert.equal(f.stats().put,1)});
test('bounded retries',async()=>{const f=fixture([500,500,500]);await f.run();assert.deepEqual(f.stats().waits,[2000,5000,15000])});
for(const [code,mode] of [[500,'other'],[503,'next'],[401,''],[403,''],[422,'']])test('block '+code+mode,async()=>{
 const f=fixture([code],mode);await assert.rejects(f.run());assert.equal(f.stats().put,1);
});
test('permanent failure stops',async()=>{const f=fixture([500,500,500,500]);await assert.rejects(f.run());assert.equal(f.stats().put,4)});
