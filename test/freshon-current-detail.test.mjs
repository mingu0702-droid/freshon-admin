import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import {randomBytes} from 'node:crypto';
import {createStaffPasswordHash} from '../src/opsmap-abc/mapStaffAuth.js';
import {mountProductionMapApi} from '../src/opsmap-abc/productionMapIntegration.js';
import {createStageStoreDetails} from '../src/stageStoreDetails.js';
import {customerRegistryAddressHash} from '../src/customerRegistry.js';
import {createFreshonCurrentDetail,projectFreshonDetail} from '../src/opsmap-abc/freshonCurrentDetail.js';
import {privateDetailFailure} from '../src/opsmap-abc/privateDetailRequest.js';

const code='S970001', baseUrl='https://mis.freshon.co.kr/bo/main';
const row=(specialRemark,estCd=code)=>({estCd,specialRemark,address:'테스트로 1',address2:'상가동',keyTakeYn:'Y',other:'NEVER_OUTPUT'});
const project=m=>projectFreshonDetail(row(m),code);

test('only unambiguous labels, no inference from keyTakeYn, free text or key as password',()=>{
  const v=project('출입방법: 시험용 열쇠 사용\n공동현관 비밀번호: ENTRY_TEST\n매장 내부 비밀번호: STORE_TEST\n보안키: TEST_A\n일반 키: TEST_B\n특이사항: 테스트 배송\n배송요일: 월수금');
  assert.deepEqual([v.accessInfo,v.entrancePassword,v.storePassword,v.securityKey,v.generalKey,v.specialRemark,v.deliveryPattern],
    ['시험용 열쇠 사용','ENTRY_TEST','STORE_TEST','TEST_A','TEST_B','테스트 배송','월수금']);
  assert.equal(v.password,null);
  assert.equal(v.detailAddress,'상가동');
  assert(!JSON.stringify(v).includes('NEVER_OUTPUT'));
  assert.equal(project('출입방법: 테스트\n설명').accessInfo,'테스트');
  assert.equal(project('출입방법: 열쇠 사용').generalKey,null);
  assert.equal(project('보안키: DEMO').password,null);
  assert.equal(project('비밀번호: TEST').entrancePassword,null);
  assert.equal(project('비밀번호: TEST\n비밀번호: OTHER').password,null);
  assert.equal(project('비밀번호: TEST 설명 포함').memoState,'NEEDS_CONFIRMATION');
  assert.equal(project('전달사항 불명').memoState,'NEEDS_CONFIRMATION');
  assert.equal(project('').memoState,'UNREGISTERED');
  assert.throws(()=>projectFreshonDetail({estCd:code,address:'x'},code));
  assert.throws(()=>projectFreshonDetail(row('', 'S970002'),code));
});

test('multiline and informal delivery guidance survives, unrelated private sections never leave the server',()=>{
  const v=project(['출입방법:', '테스트 동측', '후문도 이용 가능', '출입방법: 테스트 서측',
    '배송 특이사항', '시험용 보관 위치', '냉장고 위에 놓아주세요', '점주 연락처: DO_NOT_SEND',
    '내부 관리: DO_NOT_SEND','보안키: TEST_A', '일반키:', 'TEST_B',
    '센터 메모: 배송 DO_NOT_SEND', '고객명: DO_NOT_SEND', '배송 특이사항: 추가 안내',
    '관리자: DO_NOT_SEND', '클레임: DO_NOT_SEND'].join('\n'));
  assert.equal(v.accessInfo,'테스트 동측 · 테스트 서측');
  assert.equal(v.specialRemark,'시험용 보관 위치 · 추가 안내');
  assert.equal(v.additionalInstructions,'후문도 이용 가능\n냉장고 위에 놓아주세요');
  assert.equal(v.securityKey,'TEST_A');
  assert.equal(v.generalKey,'TEST_B');
  assert(!JSON.stringify(v).includes('DO_NOT_SEND'));
  const mixed=project('열쇠를 이용해 출입\n출입방법: 테스트\n비밀번호: TEST 설명 포함');
  assert.equal(mixed.password,null);
  assert(mixed.additionalInstructions.includes('열쇠를 이용해 출입'));
  assert(mixed.additionalInstructions.includes('TEST 설명 포함'));
  assert.equal(project('출입방법: 배송 테스트 / 보관위치: 냉장고').specialRemark,'보관위치: 냉장고');
  assert.equal(project('출입방법:\n센터 메모: DO_NOT_SEND').accessInfo,null);
  const slash=project('출입방법: 시험 경로 / [냉장]: 지정 선반 / [냉동]: 창고 / 배송 특이사항: 점주님 확인 후 배송');
  assert.equal(slash.accessInfo,'시험 경로');
  assert.equal(slash.additionalInstructions,'[냉장]: 지정 선반\n[냉동]: 창고');
  assert.equal(slash.specialRemark,'점주님 확인 후 배송');
  const hidden=project('내부 관리:\n후문 DO_NOT_SEND\n점주님 성함: DO_NOT_SEND\n출입방법: 시험');
  assert(!JSON.stringify(hidden).includes('DO_NOT_SEND'));
  assert.equal(hidden.accessInfo,'시험');
  const guarded=project('출입방법: 시험 연락처: DO_NOT_SEND\n배송위치: 시험\n두 번째 칸');
  assert.equal(guarded.accessInfo,'시험');
  assert.equal(guarded.additionalInstructions,'두 번째 칸');
  assert(!JSON.stringify(guarded).includes('DO_NOT_SEND'));
  const ambiguous=project('비밀번호: FIRST_TEST\n비밀번호: SECOND_TEST');
  assert.equal(ambiguous.password,null);
  assert(ambiguous.additionalInstructions.includes('FIRST_TEST')&&ambiguous.additionalInstructions.includes('SECOND_TEST'));
});

test('single-code bounded transport, session renewal once, distinct safe errors',async()=>{
  let calls=0,login=0;
  const make=fetchImpl=>createFreshonCurrentDetail({baseUrl,getSession:async force=>force?'new'+(++login):'existing',fetchImpl});
  const read=make(async(url,opts)=>{
    assert.equal(new URL(url).origin,new URL(baseUrl).origin);
    assert.equal(opts.body,'reqEstCd='+code);
    assert.equal(opts.redirect,'manual');
    return ++calls===1?new Response(null,{status:302}):Response.json({data:row('출입방법: 시험')});
  });
  assert.equal((await read(code)).accessInfo,'시험');
  assert.equal(login,1);assert.equal(calls,2);
  for(const [send,expected] of [
    [()=>Response.json({data:null}),'DETAIL_NOT_FOUND'],
    [()=>new Response(null,{status:401}),'DETAIL_SOURCE_AUTH_REQUIRED'],
    [()=>new Response(null,{status:403}),'DETAIL_SOURCE_FORBIDDEN'],
    [()=>new Response(null,{status:503}),'PRIVATE_DETAIL_UNAVAILABLE'],
    [()=>new Response('NEVER_OUTPUT'),'DETAIL_INVALID_RESPONSE'],
    [()=>Response.json({data:row('','S970009')}),'DETAIL_INVALID_RESPONSE'],
    [()=>Response.json({data:{}}),'DETAIL_INVALID_RESPONSE'],
    [()=>new Response('x'.repeat(131073)),'DETAIL_INVALID_RESPONSE'],
    [()=>{throw new DOMException('test','TimeoutError');},'DETAIL_UPSTREAM_TIMEOUT']
  ])await assert.rejects(make(send)(code),err=>privateDetailFailure(err).code===expected&&!err.message.includes('NEVER_OUTPUT'));
});

test('login rejection and an abandoned pending login cannot issue a customer lookup',async()=>{
  let calls=0;
  const readWith=getSession=>createFreshonCurrentDetail({baseUrl,getSession,fetchImpl:async()=>{calls++;throw Error();}});
  const rejected=readWith(async()=>{throw Object.assign(Error('REJECTED'),{status:200});});
  await assert.rejects(rejected(code),err=>privateDetailFailure(err).code==='DETAIL_SOURCE_AUTH_REQUIRED');
  const waiting=Promise.withResolvers();
  const controller=new AbortController();
  const request=readWith(()=>waiting.promise)(code,{signal:controller.signal});
  controller.abort();
  await assert.rejects(request,{name:'AbortError'});
  waiting.resolve('unused');
  assert.equal(calls,0);
});

test('real staff gate, isolated flights, current/daily separation, no stale fallback, revocation and expiry',async t=>{
  const app=express(),sessions=new Map();
  const pwd=randomBytes(16).toString('hex'),origin='https://localhost';
  const env={MAP_STAFF_ID:'isolated',MAP_STAFF_PASSWORD_HASH:await createStaffPasswordHash(pwd),MAP_STAFF_SESSION_SECRET:randomBytes(32).toString('base64url'),MAP_STAFF_ORIGIN:origin,OPSMAP_PRIVATE_READER_ENABLED:'true',OPSMAP_STAGE_VERIFY_ONLY:'1'};
  let now=Date.now(),hub=0,reads=0,blocked=false,delay,failed=false;
  const sessionStore={set:(k,v)=>sessions.set(k,v),get:k=>{if(blocked)throw Error();return sessions.get(k);},delete:k=>sessions.delete(k)};
  const date='2026-01-01',generation='d'.repeat(64);
  const readStageStoreDetail=createStageStoreDetails({
    currentRegistry:()=>({ref:{version:generation},rows:[{customerCode:code,lifecycle:'ACTIVE',
      basicAddress:'테스트로 1',addressHash:customerRegistryAddressHash('테스트로 1')}]}),
    publication:()=>({generation,asOf:date,snapshot:{sourceGeneration:generation,rows:[
      {customerCode:code,originalAddressHash:generation,address:'이전 주소',accessMemo:'NEVER_OUTPUT'}]}})});
  const readFreshonCurrentDetail=createFreshonCurrentDetail({baseUrl,getSession:async()=> 'test',fetchImpl:async(_url,opts)=>{
    reads++;await delay?.promise;
    if(failed)throw Error('NEVER_OUTPUT');
    return Response.json({data:row('출입방법: 최신 시험',new URLSearchParams(opts.body).get('reqEstCd'))});
  }});
  mountProductionMapApi(app,{previewEnabled:()=>true,requireView:(_q,_r,n)=>n(),readPhase2bSnapshot:async()=>null,getSnapshotMemory:()=>null,
    phase2bKstDate:()=>date,normalizeCell:String,normalizeDateValue:String,secret:env.MAP_STAFF_SESSION_SECRET,authOptions:{env,sessionStore,now:()=>now},
    readStageStoreDetail,readFreshonCurrentDetail,callHub:async(action,p)=>{hub++;assert.equal(action,'staffCustomerDetail');assert.equal(p.date,date);return {data:{customerCode:code,accessMemo:'출입방법: 과거 시험'}};}});
  const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));t.after(()=>server.close());
  const url='http://127.0.0.1:'+server.address().port+'/api/map-phase2b/';
  const post=(path,cookie='')=>fetch(url+'auth/'+path,{method:'POST',headers:{origin,cookie,'content-type':'application/json'},body:JSON.stringify({id:env.MAP_STAFF_ID,password:pwd})});
  async function login(){const res=await post('login');assert.equal(res.status,200);return res.headers.get('set-cookie').split(';')[0];}
  const get=(cookie,path='customer-current-detail',c=code)=>fetch(url+'private/'+path+'?customerCode='+c,{headers:{cookie}});
  const a=await login(),b=await login();
  assert.equal((await get('')).status,401);
  const address=await (await get(a,'customer-detail',code+'&view=store&registryOnly=1&date='+date)).json();
  assert.equal(address.data.address,'테스트로 1');assert(!JSON.stringify(address).includes('NEVER_OUTPUT'));
  assert.equal(hub+reads,0);
  const dated=await (await get(a,'customer-detail',code+'&date='+date)).json();
  assert.equal(dated.data.accessInfo,'과거 시험');assert.equal(dated.data.memoDate,date);
  assert.equal(hub,1);assert.equal(reads,0);
  async function waitReads(n){for(let i=0;reads<n&&i<150;i++)await new Promise(r=>setTimeout(r,5));assert.equal(reads,n);}
  delay=Promise.withResolvers();
  const group=Promise.all([get(a),get(a),get(b),get(a,undefined,'S970002')]);
  await waitReads(3);delay.resolve();
  for(const r of await group){assert.equal(r.status,200);assert.match(r.headers.get('cache-control'),/no-store/);assert.equal((await r.json()).data.accessInfo,'최신 시험');}
  assert.equal(reads,3);
  failed=true;const err=await get(a);assert.equal(err.status,502);assert.equal((await err.json()).data,null);assert.equal(hub,1);failed=false;
  delay=Promise.withResolvers();const pending=get(a);await waitReads(5);
  await post('logout',a);delay.resolve();assert.equal((await pending).status,401);
  delay=Promise.withResolvers();const revoked=get(b);await waitReads(6);
  sessions.clear();delay.resolve();assert.equal((await revoked).status,401);
  const c=await login();blocked=true;assert.equal((await get(c)).status,503);blocked=false;
  delay=Promise.withResolvers();const expired=get(c);await waitReads(7);
  now+=24*3600000;delay.resolve();assert.equal((await expired).status,401);
  assert.equal(reads,7);
});

test('최초 로그인과 대기 후에만 연결 반환 기회를 주고 기존 인증 세션은 바로 조회한다',async()=>{
  for(const sample of ['freshonLogin','freshonLoginWait',null]){
    let released=false,atFetch=null,calls=0;
    const read=createFreshonCurrentDetail({baseUrl,getSession:async(force,timing)=>{
      assert.equal(force,false);
      setImmediate(()=>{released=true;});
      if(sample)timing(sample,1);
      return 'fixture';
    },fetchImpl:async()=>{
      calls++;atFetch=released;
      return Response.json({data:row(null)});
    }});
    assert.equal((await read(code)).customerCode,code);
    assert.equal(calls,1);
    assert.equal(atFetch,!!sample);
  }
});

test('인증 직후 직원이 조회를 취소하면 고객 원천 요청을 시작하지 않는다',async()=>{
  const controller=new AbortController();
  let calls=0;
  const read=createFreshonCurrentDetail({baseUrl,getSession:async(force,timing)=>{
    timing('freshonLogin',1);
    setImmediate(()=>controller.abort());
    return 'fixture';
  },fetchImpl:async()=>{calls++;return Response.json({data:row(null)});}});
  await assert.rejects(read(code,{signal:controller.signal}),{name:'AbortError'});
  assert.equal(calls,0);
});
