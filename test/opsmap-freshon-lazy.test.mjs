import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

test('고객 단건 HTTP 인증이 일자별 브라우저 모듈을 먼저 불러오지 않는다',()=>{
  const src=readFileSync(new URL('../src/scraper/freshonDailyRoute.js',import.meta.url),'utf8');
  assert.doesNotMatch(src,/^import\s+.*\bfrom\s+['"]playwright['"]/m);
  assert.match(src,/async function createLoggedInContext[\s\S]*?await import\(['"]playwright['"]\)/);
});

test('세션 교체 중에는 이전 세션을 재사용하지 않고 동일 로그인에 합류한다',async()=>{
  const src=readFileSync(new URL('../src/server.js',import.meta.url),'utf8');
  const block=src.slice(src.indexOf('async function ensureFreshonSession('),src.indexOf('async function freshonFetch('));
  let calls=0;
  const ensure=runInNewContext('('+block.trim().replace('import("./scraper/freshonDailyRoute.js")','mockImport()')+')',{
    config:{freshonId:true,freshonPassword:true},freshonSession:{cookie:1},recordAuthDiagnostic(){},performance,
    mockImport:async()=>({async loginFreshonSession(){calls++;return {cookie:2};}})
  });
  const times=[];
  const timing=(k,v)=>times.push([k,v]);
  const [a,b]=await Promise.all([ensure(true,timing),ensure(false,timing)]);
  assert.equal(a,b);
  assert.equal(calls,1);
  assert.equal(await ensure(),a);
  assert.equal(calls,1);
  assert.deepEqual(times.map(([k])=>k).sort(),['freshonLogin','freshonLoginWait','freshonModule']);
  assert.ok(times.every(([,v])=>Number.isFinite(v)&&v>=0));
});
