import test from 'node:test';
import assert from 'node:assert/strict';
import {createPendingStoreReads} from '../src/opsmap-abc/currentCustomerDetailRoute.js';

const response=(key,version='v1')=>({locals:{sensitiveAuthenticated:true,staffSession:{key},staffCredentialVersion:version}});
test('only simultaneous reads of the same authenticated current customer can join', async()=>{
  const p=createPendingStoreReads();
  let complete, count=0;
  const load=()=>{count++;return new Promise(resolve=>{complete=resolve;});};
  const active=p.track(response('one'),'S1001',load);
  assert.equal(p.track(response('one'),'S1001',load),active);
  assert.equal(p.lookup(response('one'),'S1001'),active);
  assert.equal(p.lookup(response('two'),'S1001'),undefined);
  assert.equal(p.lookup(response('one','v2'),'S1001'),undefined);
  assert.equal(p.lookup(response('one'),'S1002'),undefined);
  assert.equal(p.lookup({locals:{}},'S1001'),undefined);
  await Promise.resolve();
  assert.equal(count,1);
  complete(1);
  await active;
  assert.equal(p.lookup(response('one'),'S1001'),undefined);
  await assert.rejects(p.track(response('one'),'S1001',async()=>{throw Error('not available');}));
  assert.equal(p.lookup(response('one'),'S1001'),undefined);
});
