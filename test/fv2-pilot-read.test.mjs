import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import test from 'node:test';
import express from 'express';

const admin = 'test-admin-only';
const key = 'a'.repeat(64);
process.env.ADMIN_TOKEN = admin;
process.env.FV2_PILOT_READ_SHA256 = createHash('sha256').update(key).digest('hex');
const { enforcePilotReadScope, requireCollectorAccess, projectPilotDelivery } = await import('../src/fv2PilotRead.js');

test('only the approved GET, dates, pages and response fields are accessible with the pilot key', async t => {
  t.mock.method(Date, 'now', () => Date.parse('2026-12-24T18:00:00+09:00'));
  const app = express();
  app.use(enforcePilotReadScope);
  app.use('/api/collector', requireCollectorAccess);
  const sample = {content:[{id:1,logisticsCenterId:1,status:'COMPLETED',customerAddress:'private',carrier:{driverName:'Test',fixedNo:'100',unneeded:'private'}}],totalElements:1,totalPages:1};
  app.get('/api/collector/delivery', requireCollectorAccess, (req,res) => res.json(req.fv2PilotRead ? projectPilotDelivery(sample) : sample));
  app.get('/api/collector/freshon', (_req,res) => res.json({ok:true}));
  app.get('/public', (_req,res) => res.json({ok:true}));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const path = '/api/collector/delivery?date=2026-12-03&page=0&pageSize=250';
  const get = (url=path, headers={'x-fv2-pilot-read':key}, method='GET') => fetch(base+url,{headers,method,redirect:'manual'});
  let response = await get();
  assert.equal(response.status,200);
  assert.equal(response.headers.get('cache-control'),'no-store');
  assert.deepEqual(await response.json(),{content:[{id:1,logisticsCenterId:1,status:'COMPLETED',carrier:{fixedNo:'100',driverName:'Test'}}],totalElements:1,totalPages:1});
  assert.equal((await get(path.replace('12-03','12-24'))).status,200);
  assert.equal((await get(path.replace('pageSize=250','pageSize=1'))).status,200);
  for (const invalid of [path.replace('12-03','12-02'),path.replace('12-03','12-25'),path+'&logisticsCenterId=2',path+'&token=bad',path+'&page=1',path.replace('page=0','page=-1'),path.replace('pageSize=250','pageSize=300'),path.replace('delivery?','delivery/?'),'/api/collector/freshon','/public']) {
    assert.equal((await get(invalid)).status,403,invalid);
  }
  assert.equal((await get(path,undefined,'POST')).status,403);
  assert.equal((await get(path,undefined,'HEAD')).status,403);
  assert.equal((await get(path,{'x-fv2-pilot-read':'b'.repeat(64)})).status,401);
  assert.equal((await get(path,{})).status,401);
  response=await get(path,{'x-admin-token':admin});
  assert.equal(response.status,200);
  assert.deepEqual(await response.json(),sample);
  assert.equal((await get('/api/collector/freshon',{'x-admin-token':admin})).status,200);
  t.mock.method(Date,'now',()=>Date.parse('2027-01-08T00:00:00+09:00'));
  assert.equal((await get()).status,401);
  assert.equal((await get(path,{'x-admin-token':admin})).status,200);
});

test('projection refuses inconsistent centers and non-scalar fields',()=>{
  for (const content of [[{id:'1',logisticsCenterId:2}],[{id:'1',carrier:{logisticsCenterId:2}}],[{id:{private:'x'}}]]) {
    assert.throws(()=>projectPilotDelivery({content}));
  }
});
