import assert from 'node:assert/strict';
import test from 'node:test';
import {createDriverContactReader, createDriverAssignmentReader} from '../src/privateDriverContact.js';
import {createStageDatedDeliveryReader} from '../src/stageDatedDelivery.js';
import {STAGE_ORIGIN, STAGE_SERVICE} from '../src/stageScope.js';

// Exercise the actual approved account -> shared session -> task reader -> dated
// contract. Only the network boundary is replaced. No process credentials or cookies.
const date = '2026-03-10';
const env = {
  RENDER_EXTERNAL_URL:STAGE_ORIGIN, RENDER_SERVICE_ID:STAGE_SERVICE,
  OPSMAP_STAGE_DELIVERY_DATED_ENABLED:'1', OPSMAP_STAGE_DELIVERY_DATED_REUSE_APPROVED:'1',
  OPSMAP_STAGE_DELIVERY_PHOTO_USE_EXISTING_ADMIN:'1',
  DELIVERY_ADMIN_ID:'synthetic', DELIVERY_ADMIN_PASSWORD:'synthetic'
};
const task = {id:7, enteringDatedAt:date+'T00:00:00+09:00', customer:{erpCode:'S1'},
  carrier:{fixedNo:'101',logisticsCenterId:1},status:'COMPLETED'};

function fixture({login, roster, exact, config=env}={}) {
  const calls = [];
  let now = Date.parse(date);
  const read = createStageDatedDeliveryReader({env:config, now:()=>now, async fetchImpl(url, options) {
    const path = url.pathname;
    calls.push(path);
    if (path === '/api/auth/login' && options.method === 'POST') {
      return login ? login() : Response.json({accessToken:'fixture-only'});
    }
    if (options.method !== 'GET' || options.headers.Authorization !== 'Bearer fixture-only') {
      throw Error('wrong request context');
    }
    if (path === '/api/bali/task/7' && exact) return exact();
    if (path !== '/api/bali/task' || url.searchParams.get('logisticsCenterId') !== '1') {
      throw Error('unexpected request');
    }
    return roster ? roster() : success();
  }});
  return {read, calls, advance:ms=>{now+=ms;}, load:()=>read.readContract(date,'osan',null)};
}

const success = () => Response.json({content:[task],totalElements:1,totalPages:1});
const http = status => () => new Response(null,{status});
const timeout = () => {throw new DOMException('fixture timeout','AbortError');};
const unavailable = () => {throw new TypeError('fixture unavailable');};
const auth = '/api/auth/login', list = '/api/bali/task';
const failures = [
  ['no approved credentials', {config:{...env,DELIVERY_ADMIN_ID:''}}, 'SESSION_REQUIRED', [], null],
  ['login denial in a 200 payload', {login:()=>Response.json({ok:false})}, 'READ_UNAVAILABLE', [auth], 'source-login'],
  ['login HTTP 401', {login:http(401)}, 'AUTH_REQUIRED', [auth], 'source-login'],
  ['login HTTP 403', {login:http(403)}, 'FORBIDDEN', [auth], 'source-login'],
  ['login timeout', {login:timeout}, 'LOGIN_TIMEOUT', [auth], 'source-login'],
  ['login offline', {login:unavailable}, 'READ_UNAVAILABLE', [auth], 'source-login'],
  ['roster persistent HTTP 401', {roster:http(401)}, 'AUTH_REQUIRED', [auth,list,auth,list], 'source-session'],
  ['roster HTTP 403', {roster:http(403)}, 'FORBIDDEN', [auth,list], 'source-task-search'],
  ['roster timeout', {roster:timeout}, 'TIMEOUT', [auth,list], 'source-timeout'],
  ['roster offline', {roster:unavailable}, 'READ_UNAVAILABLE', [auth,list,list], 'source-task-search'],
  ['roster gateway timeout', {roster:http(504)}, 'PROVIDER_TIMEOUT', [auth,list,list], 'source-task-search']
];
for (const [name, options, reason, sequence, stage] of failures) {
  test('dated delivery rejects instead of confirming an empty day on '+name, async () => {
    const {read,load,calls} = fixture(options);
    await assert.rejects(load(), failure => {
      assert.equal(failure.code,'DELIVERY_SOURCE_'+reason);
      if (stage) assert.equal(failure.diagnostic.stage,stage);
      return true;
    });
    assert.deepEqual(calls,sequence);
    assert.equal(read.sourceStatus().osan.complete,false);
    assert.equal(read.readRetained(date),null);
  });
}

test('one successful renewal restores the verified record and only that record', async () => {
  let count=0;
  const {load,calls} = fixture({roster:()=>++count===1?http(401)():success()});
  const view=await load();
  assert.equal(view.state,'LIVE_VERIFIED');
  assert.equal(view.rows.length,1);
  assert.equal(view.rows[0].customerCode,task.customer.erpCode);
  assert.deepEqual(calls,[auth,list,auth,list]);
});

test('expired verified day can be retained after denial, never counted as a current read',async()=>{
  let denied=false;
  const {load,calls,advance} = fixture({roster:()=>denied?http(403)():success()});
  const first=await load();
  denied=true;
  advance(61000);
  const saved=await load();
  assert.equal(saved.state,'STALE_VERIFIED');
  assert.equal(saved.currentReadComplete,false);
  assert.equal(saved.confirmedEmpty,false);
  assert.equal(saved.previousVerifiedRetained,true);
  assert.equal(saved.error,'DELIVERY_SOURCE_FORBIDDEN');
  assert.deepEqual(saved.rows,first.rows);
  assert.deepEqual(calls,[auth,list,list]);
});

test('dated driver contact requires a matching roster row and cannot replace a denied task with a current master',async()=>{
  const {read,load,calls} = fixture({exact:http(403)});
  const view=await load();
  const identity={date,center:'osan',vehicle:'101',customerCode:'S1',deliveryId:view.rows[0].deliveryId,context:'DATE_ROUTE'};
  const contact=createDriverContactReader({
    readAssignment:read.readDriverAssignment,preferExactDatedContact:true,
    datedIdentity:({center,deliveryId})=>({center,deliveryId}),
    readDriverMaster:()=>assert.fail('master lookup is not valid on an unverified assignment')
  });
  await assert.rejects(contact({...identity,customerCode:'S2'}),{code:'DRIVER_ASSIGNMENT_UNCONFIRMED'});
  await assert.rejects(contact(identity),{code:'DRIVER_ASSIGNMENT_SOURCE_HTTP_403'});
  assert.deepEqual(calls,[auth,list,'/api/bali/task/7']);
});

test('driver history with denied Osan roster keeps coverage and source failure explicit',async()=>{
  const {read,calls} = fixture({roster:http(403)});
  const query={customerCode:'S1',startDate:date,endDate:date};
  const history=await read.readStaffHistory({...query,scope:{center:'osan',date,version:'fixture'}});
  assert.equal(history.meta.coverageComplete,false);
  assert.equal(history.meta.recordState,'DELIVERY_SOURCE_FORBIDDEN');
  assert.equal(history.version,null);
  assert.equal(history.data.length,0);
  const unsupported=await read.readStaffHistory({...query,scope:{center:'yeongnam',date,version:'fixture'}});
  assert.equal(unsupported.meta.recordState,'NOT_REQUESTED');
  assert.deepEqual(calls,[auth,list]);
});

test('BASE contact uses the verified fixed assignment even when dated login is denied',async()=>{
  const {load,calls}=fixture({login:http(403)});
  await assert.rejects(load(),{code:'DELIVERY_SOURCE_FORBIDDEN'});
  const readAssignment=createDriverAssignmentReader({readBaseVehicles:async codes=>{
    assert.deepEqual(codes,['S1']);
    return {ok:true,data:[{customerCode:'S1',baseVehicle:'101',baseVehicleState:'VERIFIED_MASTER',
      baseVehicleSource:'FIXED_DISPATCH_PRIMARY',baseVehicleVersion:'a'.repeat(64),baseVehicleGroup:'osan'}]};
  }});
  const contact=createDriverContactReader({readAssignment,readDriverMaster:async (_date,assignment)=>{
    assert.equal(assignment.basis,'FIXED_DISPATCH_PRIMARY');
    return {generatedAt:new Date(date).toISOString(),vehicles:[{vehicle:'101',driverName:'fixture'}]};
  }});
  const result=await contact({context:'BASE',date,vehicle:'101',customerCode:'S1'});
  assert.equal(result.meta.source,'DRIVER_MASTER');
  assert.equal(result.meta.state,'PHONE_UNREGISTERED');
  assert.equal(result.data.driverName,'fixture');
  assert.deepEqual(calls,[auth]);
});
