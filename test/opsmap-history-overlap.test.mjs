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

function targetedFixture({fault}={}){
  const calls=[];
  let now=Date.parse(date+'T03:00:00Z');
  const reader=createStageDatedDeliveryReader({env,now:()=>now,async fetchImpl(url,{signal}){
    await wait(10,null,{signal});
    const code=url.searchParams.get('customerErpCodeLike');
    const page=Number(url.searchParams.get('page'));
    assert.equal(url.searchParams.get('logisticsCenterId'),'1');
    calls.push(code?'target':'center');
    const task=(id,customer)=>({id,logisticsCenterId:1,enteringDatedAt:date+'T00:00:00+09:00',
      customer:{erpCode:customer},carrier:{fixedNo:'101'},status:'COMPLETED'});
    if(code){
      assert.equal(code,'S1201');
      if(fault==='denied')return new Response(null,{status:403});
      if(fault==='bad')return new Response(null,{status:400});
      const content=[task(1201,'S1201'),task(12011,'S12011')];
      if(fault==='empty')content.length=0;
      if(fault==='missing')content.shift();
      if(fault==='paging'||fault==='drift'){
        const batch=page===0?Array.from({length:50},(_,i)=>task(3000+i,'S1201'+i)):[task(1201,'S1201')];
        return Response.json({content:batch,totalElements:fault==='drift'&&page===1?52:51,totalPages:2,number:page});
      }
      if(fault==='center')content[0].logisticsCenterId=4;
      if(fault==='sparse')delete content[0].logisticsCenterId;
      return Response.json({content,totalElements:content.length,totalPages:1,number:0});
    }
    const content=Array.from({length:page===4?2:300},(_,i)=>{
      const id=page*300+i+1;
      return task(id,'S'+id);
    });
    return Response.json({content,totalElements:1202,totalPages:5,number:page});
  }});
  return {calls,reader,advance:()=>{now+=61000;}};
}
test('오산 기사이력 고객코드 한정 조회와 센터 전체 조회의 정확한 일치 및 보관 범위 분리',async()=>{
 const q=query(date,'S1201'), options={customerFirst:true};
 const a=targetedFixture(),b=targetedFixture();
 let t=performance.now();
 const old=await a.reader.readStaffHistory(q);
 const before=performance.now()-t;
 t=performance.now();
 const [first,second]=await Promise.all([b.reader.readStaffHistory(q,options),b.reader.readStaffHistory(q,options)]);
 const after=performance.now()-t;
 assert.equal(old.data.length,1);
 assert.deepEqual(first.data,old.data);
 assert.deepEqual(second,first);
 assert.deepEqual(b.calls,['target']);
 assert.equal(a.calls.length,5);
 assert.equal(b.reader.readRetained(date),null);
 assert.deepEqual(await b.reader.readStaffHistory(q,options),first);
 assert.equal(b.calls.length,1);
 b.advance();
 await b.reader.readStaffHistory(q,options);
 assert.equal(b.calls.length,2);
 await b.reader(date);
 assert.equal(b.calls.length,7);
 assert.deepEqual((await b.reader.readStaffHistory(q,options)).data,first.data);
 assert.equal(b.calls.length,7);
 console.log('격리 전후 밀리초',Math.round(before),Math.round(after));
});
test('부분 일치만 있거나 센터 근거가 없으면 기존 목록으로 검증, 권한·센터 오류는 우회 금지',async()=>{
 for(const fault of ['missing','empty','sparse','bad','denied','center']){
  const f=targetedFixture({fault});
  const result=await f.reader.readStaffHistory(query(date,'S1201'),{customerFirst:true});
  const blocked=['denied','center'].includes(fault);
  assert.equal(result.data.length,blocked?0:1,fault);
  assert.equal(f.calls.length,blocked?1:6,fault);
  if(blocked)assert.equal(result.version,null);
 }
});

test('다음 페이지의 정확 일치 보존 및 총건수 변경 시 센터 자료로 대조',async()=>{
 for(const fault of ['paging','drift']){
  const f=targetedFixture({fault});
  const result=await f.reader.readStaffHistory(query(date,'S1201'),{customerFirst:true});
  assert.equal(result.data.length,1);
  assert.equal(f.calls.length,fault==='paging'?2:7);
  assert.equal(f.reader.readRetained(date)===null,fault==='paging');
 }
});

test('센터 자료와 고객별 응답의 분리 및 여러 고객 연속 조회 시 센터 자료 재사용',async()=>{
 const calls=[];
 const reader=createStageDatedDeliveryReader({env,now:()=>Date.parse(date+'T03:00:00Z'),async fetchImpl(url){
  const code=url.searchParams.get('customerErpCodeLike');
  calls.push(code?'customer':'center');
  const content=Array.from({length:5},(_,i)=>({id:1000+i,logisticsCenterId:1,customer:{erpCode:'S'+(1000+i)},
    enteringDatedAt:date+'T00:00:00+09:00',carrier:{fixedNo:String(110+i)},status:'COMPLETED'}))
    .filter(task=>!code||task.customer.erpCode===code);
  return Response.json({content,totalElements:content.length,totalPages:1,number:0});
 }});
 for(let i=0;i<5;i++){
  const result=await reader.readStaffHistory(query(date,'S'+(1000+i)),{customerFirst:true});
  assert.deepEqual(result.data.map(row=>row.vehicle),[String(110+i)]);
  assert.equal(result.data[0].driverPhone,null);
 }
 assert.deepEqual(calls,['customer','customer','customer','center']);
});
