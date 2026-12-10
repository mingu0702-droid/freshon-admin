import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {createGithubArchiveWriteLease} from '../src/githubArchiveWriteLease.js';

const blobSha=bytes=>createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex');

function fixture(){
  let time=Date.parse('2026-12-11T06:00:00+09:00');
  let state={schema:1,owner:null,generation:randomUUID(),expiresAt:0};
  let reads=0,updates=0;
  const advance=ms=>{time+=ms;};
  const create=()=>createGithubArchiveWriteLease({repo:'mingu0702-droid/freshon-cache',branch:'stage/opsmap-snapshots',
    controlRef:'stage/opsmap-write-coordination',token:'fixture',now:()=>time,pause:async ms=>advance(ms),
    fetchImpl:async(_url,request)=>{
      const headers={Date:new Date(time).toUTCString()};
      const bytes=Buffer.from(JSON.stringify(state));
      if(request.method==='PUT'){
        updates++;
        const body=JSON.parse(request.body);
        if(body.sha!==blobSha(bytes))return Response.json({message:'Conflict'},{status:409,headers});
        const next=Buffer.from(body.content,'base64');
        state=JSON.parse(next.toString());
        return Response.json({content:{sha:blobSha(next)}},{headers});
      }
      reads++;
      return Response.json({content:bytes.toString('base64'),encoding:'base64',sha:blobSha(bytes)},{headers});
    }});
  return {create,advance,state:()=>state,now:()=>time,counts:()=>[reads,updates]};
}

test('an uncertain write keeps the distributed fence until expiration',async()=>{
  const f=fixture();
  const first=f.create();
  await assert.rejects(first(async()=>{throw Object.assign(new Error('ambiguous'),{code:'FIXED_STORE_NETWORK'});}));
  const held=f.state();
  assert.ok(held.owner);
  const second=f.create();
  await assert.rejects(second(async()=>assert.fail('old write could still be committing'),{notAfter:f.now()+19_000}),
    {code:'FIXED_STORE_WRITE_LEASE_TIMEOUT'});
  assert.equal(f.state().owner,held.owner);
  f.advance(39_000);
  assert.equal(await second(async()=>201),201);
  assert.equal(f.state().owner,null);
  assert.notEqual(f.state().generation,held.generation);
});

test('known validation failure releases its lease, and renewal respects its original deadline',async()=>{
  const f=fixture();
  await f.create().verify();
  assert.deepEqual(f.counts(),[1,0]);
  const first=f.create();
  assert.equal(await first(async()=>422),422);
  assert.deepEqual(f.counts(),[2,2]);
  assert.equal(f.state().owner,null);
  await assert.rejects(first(async()=>assert.fail('expired deadline'),{notAfter:f.now()+16_000,priority:true}),
    {code:'FIXED_STORE_WRITE_LEASE_TIMEOUT'});
  assert.deepEqual(f.counts(),[2,2]);
  assert.equal(await f.create()(async()=>201),201);
});
