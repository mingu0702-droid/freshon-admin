import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import express from 'express';
import compression from 'compression';
import {mountOpsmapBoundaryStatic} from '../src/opsmapBoundaryStatic.js';

test('only public boundary files get reuse and mutable legal shards always revalidate',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'opsmap-boundary-static-test-'));
  const write=async (name,value)=>{
    const dest=path.join(root,name);
    await fs.mkdir(path.dirname(dest),{recursive:true});
    await fs.writeFile(dest,value);
  };
  const geo=JSON.stringify({rows:Array(250).fill([127.0,37.5])});
  const release=createHash('sha256').update(geo).digest('hex');
  const hashed=release+'/emd-11680-1.json';
  const manifest=JSON.stringify({schema:'opsmap-legal-boundaries-v1',release});
  await Promise.all([write('legal-boundaries/v1/'+hashed,geo),
    write('assets/franchise-boundaries-v1/national.json',geo),write('legal-boundaries/v1/manifest.json',manifest)]);
  const app=express(),router=express.Router();
  app.use('/opsmap',router);
  router.use(compression());
  router.get('/api/map-phase2b/private/probe',(_req,res)=>res.status(401).set('Cache-Control','private, no-store').end());
  mountOpsmapBoundaryStatic(router,root);
  router.use((_req,res)=>res.set('Cache-Control','no-store').status(404).end());
  const server=http.createServer(app);
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  try {
    const base='http://127.0.0.1:'+server.address().port+'/opsmap';
    const coarse=await fetch(base+'/assets/franchise-boundaries-v1/national.json');
    assert.equal(coarse.status,200);
    assert.equal(coarse.headers.get('cache-control'),'public, max-age=1800, must-revalidate');
    assert.match(coarse.headers.get('vary'),/Accept-Encoding/i);
    assert.equal(coarse.headers.get('content-encoding'),'gzip');
    assert.equal(await coarse.text(),geo);
    const immutable=await fetch(base+'/legal-boundaries/v1/'+hashed);
    assert.equal(immutable.status,200);
    assert.equal(immutable.headers.get('cache-control'),'public, max-age=31536000, immutable');
    assert.equal(await immutable.text(),geo);
    for(const route of ['manifest.json','emd-11680-1.json']){
      const url=base+'/legal-boundaries/v1/'+route;
      const response=await fetch(url);
      assert.equal(response.status,200);
      assert.equal(response.headers.get('cache-control'),'public, no-cache');
      const etag=response.headers.get('etag');
      assert.ok(etag);
      assert.equal(await response.text(),route==='manifest.json'?manifest:geo);
      assert.equal((await fetch(url,{cache:'force-cache',headers:{'if-none-match':etag}})).status,304);
    }
    for(const route of ['/api/map-phase2b/private/probe','/assets/franchise-boundaries-v1/province-88.json',
      '/legal-boundaries/v1/emd-missing.json','/legal-boundaries/v1/'+'0'.repeat(64)+'/emd-11680-1.json',
      '/assets/franchise-boundaries-v1/source.json']){
      const response=await fetch(base+route);
      assert.ok([401,404].includes(response.status));
      assert.match(response.headers.get('cache-control'),/no-store/);
    }
  } finally {
    await new Promise(resolve=>server.close(resolve));
    await fs.rm(root,{recursive:true,force:true});
  }
});
