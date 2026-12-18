import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {once} from 'node:events';
import {gunzipSync} from 'node:zlib';
import express from 'express';
import compression from 'compression';
import {createOpsmapTransferAccounting} from '../src/opsmapTransferAccounting.js';

test('accounts for completed gzip bodies, KST periods and bounded privacy-safe collector reports', async t => {
  let time = Date.parse('2026-12-31T23:59:00+09:00');
  const reports = [];
  const accounting = createOpsmapTransferAccounting({service:'collector',now:()=>time,log:line=>reports.push(JSON.parse(line))});
  const app = express();
  app.use(accounting.middleware, compression({threshold:0}));
  const content = '압축된 지도 자료'.repeat(500);
  app.get('/opsmap/api/map-phase2b/private/map-startup', (_req, res) => res.type('text').send(content));
  app.get('/opsmap/api/map-phase2b/private/driver-history', (_req, res) => res.status(304).end());
  app.post('/internal/opsmap/scheduled-sync', (_req, res) => res.json({ok:true}));
  app.get('/opsmap/api/map-phase2b/private/transfer-usage', (_req, res) => res.json(accounting.read()));
  const server = app.listen(0,'127.0.0.1');
  t.after(()=>server.close());
  await once(server, 'listening');
  const request = (path, method='GET') => new Promise((resolve,reject) => {
    http.request({hostname:'127.0.0.1',port:server.address().port,path,method,
      headers:{'Accept-Encoding':'gzip','Authorization':'never-store-this'}}, response => {
      const chunks = [];
      response.on('data', chunk => chunks.push(chunk));
      response.on('end', () => resolve({headers:response.headers, body:Buffer.concat(chunks)}));
      response.on('error',reject);
    }).on('error',reject).end();
  });
  const startup = '/opsmap/api/map-phase2b/private/map-startup?customer=private-identifier';
  const {body,headers} = await request(startup);
  assert.equal(headers['content-encoding'],'gzip');
  assert.equal(gunzipSync(body).toString(),content);
  await request(startup,'HEAD');
  await request('/opsmap/api/map-phase2b/private/driver-history');
  await request('/opsmap/api/map-phase2b/auth/session');
  await request('/opsmap/api/map-phase2b/private/dispatch-reference-day?date=private-identifier');
  time += 120_000;
  const result = await request('/internal/opsmap/scheduled-sync','POST');
  await request('/opsmap/api/map-phase2b/private/transfer-usage');
  const {byDay,byMonth}=accounting.read();
  assert.equal(byDay['2026-12-31'].wms.requests,1);
  assert.equal(byDay['2026-12-31'].auth.requests,1);
  assert.deepEqual(byDay['2026-12-31'].startup,{bytes:body.length,requests:2});
  assert.deepEqual(byDay['2026-12-31'].history,{bytes:0,requests:1});
  assert.deepEqual(byMonth['2027-01'],{collection:{bytes:result.body.length,requests:1}});
  assert.deepEqual(reports.map(report=>report.day),['2026-12-31','2027-01-01']);
  assert.ok(reports.every(report=>report.scope==='process-http-response-body' &&
    report.since==='2026-12-31T14:59:00.000Z'));
  assert.deepEqual(reports[0].dayTotal,byDay['2026-12-31']);
  assert.deepEqual(reports[1].monthTotal,byMonth['2027-01']);
  assert.doesNotMatch(JSON.stringify(reports),/never-store-this|private-identifier/);
});
