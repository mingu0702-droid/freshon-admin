import test from 'node:test';
import assert from 'node:assert/strict';
import {setTimeout as wait} from 'node:timers/promises';
import {createStageDatedDeliveryReader} from '../src/stageDatedDelivery.js';
import {STAGE_ORIGIN,STAGE_SERVICE} from '../src/stageAbValidation.js';

const date='2026-05-16', next='2026-05-17';
const env={RENDER_EXTERNAL_URL:STAGE_ORIGIN,RENDER_SERVICE_ID:STAGE_SERVICE,
  OPSMAP_STAGE_DELIVERY_DATED_ENABLED:'1',OPSMAP_STAGE_DELIVERY_DATED_COOKIE:'fixture'};
const query=(day=date,customerCode='S1')=>({startDate:date,endDate:next,customerCode,
  scope:{date:day,center:'osan',version:'test'}});
function fixture({fail=-1,invalid=-1}={}){
  const calls=[];
  let now=Date.parse(date+'T03:00:00Z'),active=0,peak=0;
  const reader=createStageDatedDeliveryReader({env,now:()=>now,async fetchImpl(url,{signal}){
    const page=Number(url.searchParams.get('page')),day=url.searchParams.get('enteringDatedAtBetween').slice(0,10);
    calls.push(page);active++;peak=Math.max(peak,active);
    try{
      await wait(page%2?12:4,null,{signal});
      if(fail===page)return new Response(null,{status:403});
      const content=Array.from({length:page===4?1:300},(_,i)=>{
        const n=page*300+i+1;
        return {id:(day===date?0:2000)+n,enteringDatedAt:day+'T00:00:00+09:00',
          customer:{erpCode:'S'+n},carrier:{fixedNo:now===Date.parse(date+'T03:00:00Z')?'101':'102'},status:'COMPLETED'};
      });
      return Response.json({content,totalElements:1201,totalPages:5,number:invalid===page?9:page});
    }finally{active--;}
  }});
  return {reader,calls,peak:()=>peak,advance:()=>{now+=61_000;}};
}

test('첫 장 검증 후 한 장만 추가로 읽고 날짜별 진행 중 요청을 공유한다',async()=>{
  const {reader,calls,peak,advance}=fixture();
  const timings=[];
  const [a,b]=await Promise.all(['S1','S1201'].map(code=>reader.readStaffHistory(query(date,code),{timing:(key,ms)=>timings.push([key,ms])})));
  assert.equal(peak(),2);
  assert.deepEqual(calls,[0,1,2,3,4]);
  assert.equal(a.data.length,1);
  assert.equal(b.data.length,1);
  assert.notEqual(a.data[0].deliveryId,b.data[0].deliveryId);
  assert.equal(a.data[0].vehicle,'101');
  assert.ok(timings.every(([,ms])=>Number.isFinite(ms)&&ms>=0));
  for(const name of ['historyHeaders','historyDecode','historyPages','historySharedWait','historyFilter','historyNormalize','historyRoster'])
    assert.ok(timings.some(([k])=>k===name));
  await reader.readStaffHistory(query());
  assert.equal(calls.length,5);
  advance();
  const changed=await reader.readStaffHistory(query());
  assert.equal(calls.length,10);
  assert.equal(changed.data[0].vehicle,'102');
  assert.notEqual(a.version,changed.version);
});

test('첫 장 오류 또는 중간 장 충돌이 부분 이력으로 게시되지 않는다',async()=>{
  for(const [options,limit] of [[{fail:0},1],[{invalid:1},3],[{fail:2},3]]){
    const {reader,calls}=fixture(options);
    const result=await reader.readStaffHistory(query());
    assert.equal(result.version,null);
    assert.equal(result.meta.coverageComplete,false);
    assert.equal(result.data.length,0);
    assert.match(result.meta.recordState,/^DELIVERY_SOURCE_/);
    assert.equal(calls.length,limit);
    assert.equal(reader.readRetained(date),null);
  }
});

test('날짜가 다른 동시 요청 및 일자별 지도 조회는 추가 페이지 병렬화를 제한한다',async()=>{
  const {reader,peak,calls}=fixture();
  await Promise.all([reader.readStaffHistory(query()),reader.readStaffHistory(query(next))]);
  assert.equal(calls.length,10);
  assert.equal(peak(),2);
  const normal=fixture();
  await normal.reader.readContract(date,'osan',null);
  assert.equal(normal.peak(),1);
  assert.equal(normal.calls.length,5);
});

test('다른 배송일이 추가 페이지 진행 중 진입해도 총 동시 조회 수를 두 건 이하로 제한한다',async()=>{
  const {reader,peak,calls}=fixture();
  const first=reader.readStaffHistory(query());
  for(let i=0;i<100&&calls.length<3;i++)await wait(1);
  assert.ok(calls.length>=3);
  const second=reader.readStaffHistory(query(next));
  const [a,b]=await Promise.all([first,second]);
  assert.ok(a.version&&b.version);
  assert.equal(peak(),2);
  assert.equal(calls.length,10);
});
