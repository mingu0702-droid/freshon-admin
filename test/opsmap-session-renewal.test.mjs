import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const code=readFileSync(new URL('../public/opsmap/map-staff-entry.js',import.meta.url),'utf8');
function harness(auth){
  const ctx=vm.createContext({auth,primary:true,session:null,epoch:1,logoutRequired:false,confirming:null,confirmingOwner:-1,
    setTimeout:fn=>queueMicrotask(fn)});
  const body=code.slice(code.indexOf('  function confirmSession('),code.indexOf('  async function loadData('));
  vm.runInContext(body,ctx);return ctx;
}
const fail=status=>Object.assign(Error('TEST'),{status});
test('활동 확인 장애 후 재시도는 읽기만 하고 현재 기한과 철회 판정을 그대로 받는다',async()=>{
  for(const status of [408,500,502,503,504]){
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

test('재확인 동안 직원 화면 차단, 유효한 같은 기한만 복원하고 종료 및 철회는 유지',async()=>{
  for(const mode of ['valid','expired','changed','revoked','logout','unavailable']){
    const previous={authenticated:true,expiresAt:Date.now()+60000,idleExpiresAt:Date.now()+30000};
    let n=0;
    const c=harness(async(path,opts)=>{
      if(++n===1)throw fail(408);
      assert.equal(opts,undefined);
      assert.equal(c.entry.hidden,false);
      assert.equal(c.document.body.dataset.mapStaffState,'checking');
      if(mode==='logout'){c.logoutRequired=true;c.epoch++;}
      if(mode==='unavailable')throw fail(503);
      return {...previous,authenticated:mode!=='revoked',
        expiresAt:previous.expiresAt+(mode==='changed'?1:0),
        idleExpiresAt:mode==='expired'?Date.now()-1:previous.idleExpiresAt+300};
    });
    Object.assign(c,{session:previous,entryMode:()=>{},entry:{hidden:true},message:{},
      document:{body:{dataset:{mapStaffState:'authenticated'}}}});
    const p=c.confirmSession(true);
    if(['expired','changed','unavailable'].includes(mode))await assert.rejects(p);
    else await p;
    assert.equal(c.entry.hidden,mode==='valid');
    assert.equal(c.document.body.dataset.mapStaffState,mode==='valid'?'authenticated':'checking');
    assert.equal(n,2);
  }
});

test('10초 세션 시간 제한은 요청 및 본문 수신 단계 모두 한 번만 읽기로 재확인한다',async()=>{
  for(const phase of ['headers','body']){
    const calls=[];
    const ctx=vm.createContext({AbortController,primary:true,session:null,epoch:1,logoutRequired:false,
      confirming:null,confirmingOwner:-1,setTimeout:(fn,ms)=>{if(ms===400||!calls.length)queueMicrotask(fn);},clearTimeout(){},
      rawFetch:async(_,opts)=>{
        calls.push(opts.headers['x-map-staff-activity']??null);
        const failOnAbort=()=>new Promise((resolve,reject)=>{
          if(opts.signal.aborted)reject(Error('aborted'));
          else opts.signal.addEventListener('abort',()=>reject(Error('aborted')));
        });
        if(calls.length===1)return phase==='headers'?failOnAbort():{status:200,ok:true,json:failOnAbort};
        return {status:200,ok:true,json:async()=>({authenticated:true})};
      }});
    vm.runInContext(code.slice(code.indexOf('  async function auth('),code.indexOf('  async function loadData(')),ctx);
    assert.equal((await ctx.confirmSession(true)).authenticated,true);
    assert.deepEqual(calls,['1',null]);
  }
});

test('온라인 순간 단절에서만 상태를 한 번 읽고 오프라인·거절 시 복귀 금지',async()=>{
  for(const online of [true,false]){
    const calls=[];
    const c=harness(async(path,opts)=>{
      calls.push(!!opts?.headers);
      if(calls.length===1)throw new TypeError('connection');
      return {authenticated:false};
    });
    c.navigator={onLine:online};
    if(online)assert.equal((await c.confirmSession(true)).authenticated,false);
    else await assert.rejects(c.confirmSession(true),TypeError);
    assert.deepEqual(calls,online?[true,false]:[true]);
  }
});
