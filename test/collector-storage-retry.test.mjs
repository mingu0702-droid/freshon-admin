import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createPrivateGithubJsonStore} from '../src/fixedVehicleStore.js';
const branch='stage/opsmap-snapshots',file='fixed-master-daily-v1/projection-'+'a'.repeat(64)+'.json',commit='c'.repeat(40);
function fixture(errors=[],mode='',name=file,body={version:'fixture'},archive={}){
 const target=archive.branch??branch;
 let put=0,reads=0,held=false,clock=Date.parse('2026-12-18T06:16:20+09:00'),stored=null;
 const waits=[];
 const json=(obj,status=200,headers={})=>Response.json(obj,{status,headers});
 const store=createPrivateGithubJsonStore({env:{GITHUB_CACHE_BRANCH:target,GITHUB_CACHE_DIR:archive.prefix??'opsmap-stage',GITHUB_TOKEN:'fixture',GITHUB_CACHE_REPO:'fixture/archive'},
 recoverWrites:true,now:()=>clock,pause:async n=>{assert.equal(held,false);waits.push(n);clock+=mode==='next'?86400000:n;},
 writeLease:async submit=>{held=true;try{return await submit()}finally{held=false}},
 fetchImpl:async(url,opts)=>{
 if(opts.method==='PUT'){
  const code=errors[put++],bytes=Buffer.from(JSON.parse(opts.body).content,'base64');
  const sha=createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex');
  if(!code||['lost','lateConflict','limited','longDelay'].includes(mode)||mode==='stale'||mode==='delayed')stored=sha;
  if(code==='timeout'||code==='disconnect')throw Error();
  return code?json({},code,code===429?{'retry-after':'6'}:{}):json({content:{sha},commit:{sha:commit}});
 }
 if(!url.includes('/contents/')&&!url.includes('/git/ref/'))return json({private:true});
 reads++;
 if(reads===2&&['limited','longDelay'].includes(mode))return json({},429,{'retry-after':mode==='limited'?'8':'100'});
 if(reads===3&&mode==='lateConflict')stored='e'.repeat(40);
 if(mode==='delayed'&&reads===2||mode==='down')return json({},503);
 if(mode==='stale'&&reads===2)return json({},404);
 if(url.includes('/git/ref/'))return json({ref:'refs/heads/'+target,object:{type:'commit',sha:commit}});
 const path=new URL(url).pathname.split('/contents/')[1];
 const sha=path.endsWith('/head.json')?('b'.repeat(40)):mode==='other'?'f'.repeat(40):stored;
 return sha?json({sha,path,type:'file'}):json({},404);
 }});
 return {run:()=>store.write(name,body,null,{confirmCommit:true}),stats:()=>({put,reads,waits})};
}
for(const code of [408,429,500,502,503,504,'timeout','disconnect',409])test('recover '+code,async()=>{
 const f=fixture([code]);assert.equal(await f.run(),commit);assert.equal(f.stats().put,2);
 assert.deepEqual(f.stats().waits,[code===429?6000:2000]);
});
test('normal day no additional reads',async()=>{const f=fixture();await f.run();assert.deepEqual(f.stats(),{put:1,reads:0,waits:[]})});
test('lost response uses pinned commit without duplicate creation',async()=>{const f=fixture([500],'lost');assert.equal(await f.run(),commit);assert.equal(f.stats().put,1)});
test('응답 유실 후 첫 재확인 장애는 재조회만 한다',async()=>{
 const f=fixture([500],'delayed');await f.run();assert.deepEqual(f.stats(),{put:1,reads:5,waits:[2000,5000]});
});
test('재확인 장기 장애 시 중복 저장 없이 중단한다',async()=>{
 const f=fixture([500],'down');await assert.rejects(f.run());
 assert.deepEqual(f.stats(),{put:1,reads:4,waits:[2000,5000,15000,1000]});
});
test('저장 후 고정 커밋의 첫 읽기가 이전 세대를 반환하면 현재 브랜치와 대조한다',async()=>{
 const f=fixture([500],'stale');await f.run();
 assert.equal(f.stats().put,1);assert.deepEqual(f.stats().waits,[2000,5000]);
});
test('bounded retries',async()=>{const f=fixture([500,500,500]);await f.run();assert.deepEqual(f.stats().waits,[2000,5000,15000])});
for(const [code,mode] of [[500,'other'],[503,'next'],[401,''],[403,''],[422,'']])test('block '+code+mode,async()=>{
 const f=fixture([code],mode);await assert.rejects(f.run());assert.equal(f.stats().put,1);
});
const postal={branch:'stage/opsmap-postal-v1',prefix:'opsmap-stage/postal-v1'};
const wms={branch:'stage/opsmap-wms-exports',prefix:'opsmap-stage/wms-dispatch-v1'};
const queue='fixed-master-daily-v1/primary-jobs-2026-12-18.json';
const job={lease:null,expiresAt:Date.parse('2026-12-18T08:00:00+09:00')};
for(const [name,body,archive] of [
 ...['release','official-round'].flatMap(s=>[[s+'-index-v1.json',{},wms],[s+'-2026-12-18-'+'c'.repeat(64)+'.json',{},wms]]),
 [queue,job], [queue.replace('jobs-','jobs-wms-night-'),job],
 ['current-registration-head-v1.json',{},postal],['current-registration-object-'+'d'.repeat(64)+'.json',{},postal],
 ...['day-2026-12-17','night-dispatch-checkpoint','night-dispatch-2026-12-18','current',
  'source-2026-12-18-delivery_admin-osan','source-2026-12-18-freshon_orders-yeongnam'].map(s=>['recent-operations-v1/'+s+'.json'])
])test('저장 중단 후 동일 파일 확인 및 새 세대 보호 '+name,async()=>{
 for(const [mode,n] of [['lost',1],['',2],['other',1]]){
  const f=fixture([500],mode,name,body,archive);
  if(mode==='other')await assert.rejects(f.run(),{code:'FIXED_STORE_CONFLICT'});
  else assert.equal(await f.run(),commit);
  assert.equal(f.stats().put,n);
 }
});
test('만료 직전·실행 잠금·권한 밖 자료는 재쓰기 금지',async()=>{
 for(const [name,body] of [[queue,{...job,expiresAt:1}],[queue,{...job,lease:{kind:'national'}}],
  ['recent-operations-v1/repair-2026-12-18.json',{}],['coordinate-recovery-v1/current.json',{}]]){
  const f=fixture([500],'',name,body);await assert.rejects(f.run());assert.equal(f.stats().put,1);assert.equal(f.stats().reads,0);
 }
});
test('permanent failure stops',async()=>{const f=fixture([500,500,500,500]);await assert.rejects(f.run());assert.equal(f.stats().put,4)});

test('정상 고정 커밋 이후 현재 포인터가 달라지면 성공으로 판정하지 않는다',async()=>{
 const f=fixture([500],'lateConflict','recent-operations-v1/current.json');
 await assert.rejects(f.run(),{code:'FIXED_STORE_CONFLICT'});
 assert.deepEqual(f.stats(),{put:1,reads:3,waits:[2000]});
});
test('저장 결과 확인 중 재시도 대기시간을 준수하고 제한시간 초과 시 중단한다',async()=>{
 const f=fixture([500],'limited');assert.equal(await f.run(),commit);
 assert.deepEqual(f.stats(),{put:1,reads:5,waits:[2000,8000]});
 const g=fixture([500],'longDelay');await assert.rejects(g.run());
 assert.deepEqual(g.stats(),{put:1,reads:2,waits:[2000]});
});
