import test from 'node:test';
import assert from 'node:assert/strict';
import {versionPublicShell} from '../src/opsmapStaticVersions.js';
import express from 'express';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
test('공개 셸의 현재 정적 파일만 재사용하고 주소 변형 및 동적 자료는 제외한다',async t=>{
  const root=fileURLToPath(new URL('../public/opsmap/',import.meta.url));
  const html=readFileSync(root+'map-phase2b-preview.html','utf8');
  const shell=versionPublicShell(html,root);
  const versions=[...shell.page.matchAll(/(map-phase2b-runtime\.js\?v=[\w-]+)"/g)].map(m=>m[1]);
  assert.equal(versions.length,2);assert.equal(versions[0],versions[1]);
  assert.match(versions[0],/-[a-f0-9]{24}$/);
  const app=express().use('/opsmap',express.static(root,{setHeaders:shell.setHeaders}));
  const server=app.listen(0,'127.0.0.1');
  t.after(()=>server.close());
  await new Promise(r=>server.once('listening',r));
  const url='http://127.0.0.1:'+server.address().port+'/opsmap/';
  for(const path of [versions[0],versions[0]+'x','map-phase2b-runtime.js','map-phase2b-preview.html']){
    const res=await fetch(url+path,{method:'HEAD'});
    assert.equal(res.ok,true);
    assert.equal(res.headers.get('cache-control').includes('immutable'),path===versions[0]);
  }
});
