import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {setImmediate as flush} from 'node:timers/promises';

const source=name=>readFileSync(new URL('../public/opsmap/'+name,import.meta.url),'utf8');
const runtime=source('map-phase2b-runtime.js');
const activity=runtime.slice(runtime.indexOf('  const activityPending='),runtime.indexOf('  function cancelNewAreaWork('));
const address='경남 거제시 예시로9길 4';
const generation='a'.repeat(64);

function fixture(){
  const session={authenticated:true,expiresAt:Date.now()+600_000,idleExpiresAt:Date.now()+300_000};
  const status={textContent:''}, list={replaceChildren(){},querySelectorAll(){return [];}};
  let calls=0;
  const context={
    window:{
      location:{origin:'https://freshon-admin-1.onrender.com'},
      document:{documentElement:{dataset:{opsmapArchive:'primary'}}},
      MapStaffEntry:{session:()=>session},Phase2bUi:{addressVariants:s=>[s]}
    },
    AbortController,AbortSignal,performance,
    fetch:async(path,options)=>{
      calls++;
      assert.equal(path,'/api/map-phase2b/private/stage-address-evidence');
      return Response.json({generation:JSON.parse(options.body).generation,
        data:[{status:'OFFICIAL',state:'EXTERNAL_VERIFIED',external:{}}]});
    },
    newAreaBatch:null,newAreaRequestId:1,newAreaWorkflow:'area',newAreaBatchStale:()=>false,
    areaActivity:async()=>[],publishNewAreaResults(){},$:key=>key==='#newAreaBatchStatus'?status:list
  };
  runInNewContext(source('new-area-requests.js'),context);
  runInNewContext(activity,context);
  const req=context.window.NewAreaRequests;
  const open=(gen=generation,version='v1')=>context.newAreaBatch={
    staffScope:req.stageStoredAddressCache(gen,version),
    judged:[{nearestStoreCode:'T100'}],sourceVersion:version
  };
  async function supplement(owner){
    status.textContent='';
    context.supplementAreaActivity(owner,{report:{complete:true,version:'same'}},1);
    await flush();
    return status.textContent;
  }
  return {req,open,supplement,calls:()=>calls,session};
}

test('첫 단건 신규권역 조회 후 기간별 이력 보완이 동일 세대의 판정 결과를 지우지 않는다',async()=>{
  const {open,req,supplement,calls}=fixture();
  for(const gen of [generation,generation,'b'.repeat(64)]){
    const owner=open(gen);
    assert.ok(owner.staffScope.isCurrent());
    const result=await req.stageAddress(address,gen,{external:'resolve'});
    assert.equal(result.state,'EXTERNAL_VERIFIED');
    assert.equal(await supplement(owner),'');
    assert.ok(owner.staffScope.isCurrent());
    assert.equal(owner.sourceVersion,'v1');
    assert.equal(req.cachedStageAddress(address,gen),null);
  }
  assert.equal(calls(),3);
});

test('실제 세대, 원장 버전 또는 세션 변경 시 이전 판정은 그대로 무효화한다',async()=>{
  const {req,open,session,supplement}=fixture();
  const first=open();
  req.stageStoredAddressCache(generation,'v2');
  assert.equal(first.staffScope.isCurrent(),false);
  const second=open(generation,'v2');
  await req.stageAddress(address,'b'.repeat(64),{external:'resolve'});
  assert.match(await supplement(second),/조회 조건이 바뀌었습니다/);
  assert.equal(second.sourceVersion,null);
  const third=open('b'.repeat(64),'v2');
  session.authenticated=false;
  assert.equal(third.staffScope.isCurrent(),false);
  assert.match(await supplement(third),/조회 조건이 바뀌었습니다/);
});
