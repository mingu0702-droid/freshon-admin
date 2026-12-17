import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const code=readFileSync(new URL('../public/opsmap/map-staff-entry.js',import.meta.url),'utf8');
function harness(auth){
  const ctx=vm.createContext({auth,primary:true,epoch:1,logoutRequired:false,confirming:null,confirmingOwner:-1,
    setTimeout:fn=>queueMicrotask(fn)});
  const body=code.slice(code.indexOf('  function confirmSession('),code.indexOf('  async function loadData('));
  vm.runInContext(body,ctx);return ctx;
}
const fail=status=>Object.assign(Error('TEST'),{status});
test('활동 확인 장애 후 재시도는 읽기만 하고 현재 기한과 철회 판정을 그대로 받는다',async()=>{
  for(const status of [500,502,503,504]){
    for(const authenticated of [true,false]){
      const calls=[],reply={authenticated,idleExpiresAt:authenticated?100:null};
      const c=harness(async(path,options)=>{calls.push([path,!!options?.headers]);if(calls.length===1)throw fail(status);return reply;});
      const request=c.confirmSession(true);
      assert.equal(c.confirmSession(true),request);
      assert.equal(await request,reply);
      assert.deepEqual(calls,[['session',true],['session',false]]);
    }
  }
});
test('인증 거절·로그아웃은 재시도하지 않고 지속 장애는 두 번째 실패로 끝낸다',async()=>{
  for(const status of [401,403,503]){
    let n=0;
    const c=harness(async()=>{n++;throw fail(status);});
    await assert.rejects(c.confirmSession(true),{status});
    assert.equal(n,status===503?2:1);
  }
  let reads=0;
  const c=harness(async()=>{reads++;throw fail(503);});
  const p=c.confirmSession(true);c.epoch++;c.logoutRequired=true;
  await assert.rejects(p,{status:503});assert.equal(reads,1);
});
