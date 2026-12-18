import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import test from 'node:test';
import {createStageCoordinateRecoveryStore} from '../src/stageCoordinateRecoveryStore.js';
import {PRIMARY_ORIGIN,STAGE_ORIGIN,STAGE_SERVICE} from '../src/stageScope.js';

const hash=(value,algo='sha256')=>createHash(algo).update(value).digest('hex');
const preservation=JSON.stringify({schema:1,destination:PRIMARY_ORIGIN,legacyRegistryVerified:true,legacyRegistryUnconfirmed:0,
  legacyFixedUnconfirmed:0,stagePinsUnconfirmed:0,legacyRegistryChecked:1,legacyFixedChecked:1,
  ...Object.fromEntries(['operationsArchive','wmsArchive','legacySnapshotArchive','legacyAuthArchive','legacyPinsArchive','stagePinsArchive']
    .map(key=>[key,'a'.repeat(40)]))});
const env={RENDER_SERVICE_ID:STAGE_SERVICE,RENDER_EXTERNAL_URL:STAGE_ORIGIN,OPSMAP_PRIMARY_COLLECTOR_APPROVED:'1',
  OPSMAP_PRIMARY_CUTOVER_APPROVED:'1',OPSMAP_PRIMARY_ARCHIVE_READ_APPROVED:'1',OPSMAP_PRIMARY_ARCHIVE_READ_TOKEN:'fixture-read',
  OPSMAP_PRIMARY_SYNC_OWNER:'1',OPSMAP_PRIMARY_ARCHIVE_WRITE_APPROVED:'1',OPSMAP_PRIMARY_ARCHIVE_WRITE_TOKEN:'fixture-write',
  OPSMAP_PRIMARY_PRESERVATION_JSON:preservation,OPSMAP_PRIMARY_PRESERVATION_SHA256:hash(preservation),
  OPSMAP_SHADOW_POSTAL_ASSET_KEY_B64:Buffer.alloc(32,3).toString('base64'),OPSMAP_PRIMARY_COORDINATE_RECOVERY_APPROVED:'1'};
import {reviseFixedCoordinateLedger} from '../src/fixedStoreCoordinates.js';

function fixture(){
  const f={gets:0,puts:0,blobs:0};
  const fetchImpl=async (address,options={})=>{
    const path=new URL(address).pathname;
    if(path.endsWith('/freshon-cache'))return Response.json({private:true});
    if(path.includes('/git/blobs/')){
      assert.equal(path.split('/').at(-1),f.sha);
      f.blobs++;
      return Response.json({content:f.content});
    }
    assert.match(path,/coordinate-recovery-v1\/current\.json$/);
    if(options.method==='PUT'){
      f.attempts=(f.attempts??0)+1;
      if(f.block)return new Response(null,{status:f.block});
      const data=JSON.parse(options.body);
      if(data.sha!==f.sha)return new Response(null,{status:409});
      const bytes=Buffer.from(data.content,'base64');
      f.old=f.content;
      f.content=data.content;
      f.sha=hash(Buffer.concat([Buffer.from('blob '+bytes.length+'\0'),bytes]),'sha1');
      f.puts++;
      if(f.lost)throw Error('lost');
      return Response.json({content:{sha:f.badPut?'a'.repeat(40):f.sha}});
    }
    f.gets++;
    if(!f.content)return new Response(null,{status:404});
    if(f.blob)return Response.json({sha:f.sha});
    const reply={sha:f.sha,content:f.content};
    f.distort?.(reply);
    return Response.json(reply);
  };
  f.worker=()=>createStageCoordinateRecoveryStore({env,write:true,workerSession:true,fetchImpl});
  return f;
}
const checkpoint=()=>({archive:{operating:{rows:[['Z1000','2026-12-12']]}},providerReviews:{candidates:{}}});
function append(before,code='Z1000'){
  const updatedAt='2026-12-12T02:00:00Z';
  const point={customerCode:code,addressHash:hash(code),lat:37,lng:127,
    coordinateSource:'BUILDING_VERIFIED',coordinateAccuracy:'BUILDING',evidenceSource:'OFFICIAL_ADDRESS_DATA',
    evidenceSha256:hash('mock'),measurementKind:'BUILDING_LOCATION',observedAt:updatedAt,verifiedAt:updatedAt};
  return {...before,ledger:reviseFixedCoordinateLedger(before.ledger,
    {expectedRevision:before.ledger.revision,rows:[point],updatedAt}),checkpoint:before.checkpoint||checkpoint()};
}
test('worker confirms changed ledger via authenticated bytes, detached immutable snapshots and blob fallback',async()=>{
  const f=fixture(),worker=f.worker();
  const seed=append(await worker.read());
  const expected=structuredClone(seed);
  f.blob=true;
  const parse=JSON.parse;
  let clearParses=0;
  JSON.parse=function(text,...args){
    if(typeof text==='string'&&text.startsWith('{"schema":1,"ledger":'))clearParses++;
    return parse(text,...args);
  };
  try{
    const write=worker.commit(seed);
    seed.checkpoint.archive.operating.rows[0][0]='CHANGED';
    seed.ledger.records.Z1000[0].point.lat=0;
    await write;
  }finally{JSON.parse=parse;}
  assert.equal(clearParses,0);
  assert.deepEqual([f.gets,f.puts,f.blobs],[2,1,1]);
  const saved=await worker.read();
  assert.deepEqual(saved.ledger,expected.ledger);
  assert.deepEqual(saved.checkpoint,expected.checkpoint);
  assert.throws(()=>{saved.ledger.records.Z1000[0].point.lat=0;},TypeError);
  assert.throws(()=>{saved.checkpoint.archive.operating.rows[0][0]='CHANGED';},TypeError);
  const quota={...saved.checkpoint,quota:{charges:[1]}};
  await worker.commit({...saved,checkpoint:quota});
  quota.quota.charges.push(2);
  const after=await worker.read();
  assert.equal(saved.ledger,after.ledger);
  assert.equal(saved.checkpoint.archive,after.checkpoint.archive);
  assert.deepEqual(after.checkpoint.quota.charges,[1]);
  assert.deepEqual([f.gets,f.puts,f.blobs],[2,2,1]);
  const restored=await f.worker().read();
  assert.deepEqual(restored,after);
  assert.throws(()=>restored.checkpoint.quota.charges.push(3),TypeError);
});
test('worker rejects forged save acknowledgement before reusing the snapshot',async()=>{
  const f=fixture(),worker=f.worker();
  f.badPut=true;
  await assert.rejects(worker.commit(append(await worker.read())),/FIXED_STORE_VERIFY/);
  assert.equal(f.gets,1);
});
for(const fault of ['sha','version','tag','old-authenticated-bytes']){
  test('worker rejects mismatched readback '+fault+' and reopens remote on next read',async()=>{
    const f=fixture(),worker=f.worker();
    await worker.commit(append(await worker.read()));
    const first=await worker.read();
    const next=append(first,'Z1001');
    f.distort=reply=>{
      const body=JSON.parse(Buffer.from(reply.content,'base64'));
      if(fault==='sha')reply.sha='a'.repeat(40);
      if(fault==='version')body.version='b'.repeat(64);
      if(fault==='tag')body.tag='0'.repeat(32);
      if(fault==='old-authenticated-bytes'){
        Object.assign(body,JSON.parse(Buffer.from(f.old,'base64')),{version:body.version});
      }
      reply.content=Buffer.from(JSON.stringify(body)).toString('base64');
    };
    await assert.rejects(worker.commit(next),fault==='tag'?/authenticat/i:/COORDINATE_STORE_READBACK/);
    delete f.distort;
    const after=await worker.read();
    assert.deepEqual(after.ledger,next.ledger);
    assert.equal(f.gets,4);
  });
}

test('좌표 예약 응답 유실은 복호화 검증 후 계산과 쓰기 모두 한 번만 처리한다',async()=>{
 const f=fixture(),worker=f.worker();
 f.lost=true;
 let calls=0;
 const value=await worker.mutate(state=>{
   calls++;
   return {next:append(state),result:42};
 });
 assert.equal(value,42);
 assert.equal(calls,1);
 assert.equal(f.attempts,1);
 assert.equal((await worker.read()).ledger.revision,1);
});
test('권한 오류 및 장기 429일 때 좌표 변경을 재실행하지 않는다',async()=>{
 for(const block of [401,403,429]){
   const f=fixture(),worker=f.worker();
   f.block=block;
   await assert.rejects(worker.mutate(state=>({next:append(state)})));
   assert.equal(f.attempts,1);
   assert.equal(f.puts,0);
 }
});
