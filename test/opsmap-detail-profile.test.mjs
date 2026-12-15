import test from 'node:test';
import assert from 'node:assert/strict';
import {callHub,hubRequestProfile} from '../src/opsmap-abc/phase2bHubReadClient.js';

const customerCode='S970001', date='2026-09-19';
const detailProfile={openMs:12,lookupMs:31,rowReadMs:18,sourceRowReads:2,sheetsReadMs:46,sheetsReadCalls:4,
  normalizeMs:1,dateMetadataReadMs:6,dateMetadataReads:1,accessMemo:'PRIVATE_SENTINEL'};
const historyProfile={lookupMs:83,readMs:51,sourceRows:14,openMs:3};

function mockHub(t,{missing=false}={}){
  const original={...process.env};
  t.after(()=>{process.env=original;});
  Object.assign(process.env,{OPSMAP_PRIVATE_READER_ENABLED:'true',
    OPSMAP_PRIVATE_READER_URL:'https://script.google.com/macros/s/abcdefghijklmnopqrst/exec',
    OPSMAP_PRIVATE_READER_SECRET:'x'.repeat(32),HUB_API_URL:'https://hub.test/exec',HUB_API_SECRET:'y'.repeat(32)});
  const logs=[];
  for(const method of ['info','warn'])t.mock.method(console,method,line=>logs.push(line));
  t.mock.method(globalThis,'fetch',async(_url,{body})=>{
    const {requestId,params}=JSON.parse(body);
    const meta={requestId,detailDate:params.date||null,historyProfile,detailProfile};
    if(missing)return Response.json({ok:false,error:{code:'NOT_FOUND'},meta:{...meta,httpStatus:404,
      detailProfile:{...detailProfile,rowReadMs:0,sourceRowReads:0,normalizeMs:'PRIVATE_SENTINEL'}}});
    return Response.json({ok:true,data:{customerCode,deliveryDate:params.date,accessMemo:'PRIVATE_SENTINEL'},meta});
  });
  t.after(()=>assert.doesNotMatch(logs.join(' '),/PRIVATE_SENTINEL|S970001|accessMemo/));
  return logs;
}

for(const action of ['customerDetail','staffCustomerDetail']){
  test(action+' records only numeric detail metrics even when historyProfile is present',async t=>{
    const logs=mockHub(t);
    const current=action==='customerDetail';
    const result=await callHub(action,current?{customerCode}:{customerCode,date},current?{maxResponseBytes:65536}:{});
    const p=hubRequestProfile(result);
    assert.deepEqual([p.sourceLookupMs,p.sourceReadMs,p.sourceRows],[31,18,2]);
    assert.deepEqual([p.detailOpenMs,p.detailNormalizeMs,p.detailSheetsReadMs,p.detailSheetsReadCalls],[12,1,46,4]);
    assert.deepEqual([p.detailDateMetadataReadMs,p.detailDateMetadataReads],[6,1]);
    assert.ok(logs.some(line=>JSON.parse(line).sourceLookupMs===31));
  });
}

test('verified 404 retains lookup time and zero rows without copying private fields',async t=>{
  const logs=mockHub(t,{missing:true});
  for(const options of [{maxResponseBytes:65536},{}])await assert.rejects(callHub('customerDetail',{customerCode},options),error=>{
    assert.equal(error.sourceNotFound,true);
    const p=hubRequestProfile(error);
    assert.deepEqual([p.sourceLookupMs,p.sourceReadMs,p.sourceRows],[31,0,0]);
    assert.doesNotMatch(JSON.stringify(p),/PRIVATE_SENTINEL/);
    return true;
  });
  assert.ok(logs.some(line=>JSON.parse(line).sourceLookupMs===31));
});

test('driver history retains history metrics',async t=>{
  mockHub(t);
  const p=hubRequestProfile(await callHub('staffDriverHistory',{date},{privateRead:true}));
  assert.deepEqual([p.sourceLookupMs,p.sourceReadMs,p.sourceRows,p.historyOpenMs],[83,51,14,3]);
  assert.equal(p.detailOpenMs,undefined);
});
