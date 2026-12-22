import {brotliDecompressSync} from 'node:zlib';
import assert from 'node:assert/strict';
import test from 'node:test';
import {createHash,webcrypto} from 'node:crypto';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {gunzipSync} from 'node:zlib';
import express from 'express';
import {createMapStartupReader,mountMapStartup,scheduledPublicationFailed} from '../src/opsmapMapStartup.js';

const checkedAt='2026-11-25T01:00:00Z';
const sha=value=>createHash('sha256').update(value).digest('hex');
const version=sha('registry');
const fixedVersion=sha('fixed');
const customerCode=index=>'S'+String(100000+index);
const registryRow=index=>{
  const basicAddress=`서울 강남구 합성로 ${index}`;
  return {customerCode:customerCode(index),customerName:`검증용 매장 ${index}`,basicAddress,lifecycle:'ACTIVE',
    addressHash:sha(basicAddress),centerGroup:'osan',sourceUpdatedAt:'',accessMemo:'fixture private value'};
};
const fixedMeta=total=>({basis:'FIXED_DISPATCH_PRIMARY',version:fixedVersion,checkedAt,total,stale:false});
const fixedRow=index=>({customerCode:customerCode(index),baseVehicle:'101',baseVehicleGroup:'osan',
  baseVehicleState:'VERIFIED_MASTER',baseVehicleCheckedAt:checkedAt,baseVehicleVersion:fixedVersion,
  baseVehicleStale:false,baseVehicleSource:'FIXED_DISPATCH_PRIMARY'});
function reader({snapshot,registry,fixed,prepareAddresses,readOperating}) {
  return createMapStartupReader({readSnapshot:snapshot,readRegistry:registry,readFixed:fixed,prepareAddresses,readOperating,
    snapshotMeta:map=>({sourceGeneration:map.sourceGeneration,latestDate:map.latestDate}),projectSnapshot:map=>map.rows});
}
const base={sourceGeneration:sha('map'),latestDate:'2026-11-07',rows:[{customerCode:customerCode(0),lat:37.5,lng:127}]};

test('a full-size startup response is compressed once, reuses source versions and preserves verified absences',async(t)=>{
  const rows=Array.from({length:17186},(_,index)=>registryRow(index));
  const snapshot={...base,rows:Array.from({length:6043},(_,index)=>({customerCode:customerCode(index),lat:37.5,lng:127,deliveryCount90d:1}))};
  let registry={ref:{version,count:rows.length,checkedAt},rows};
  let transfers=0;
  const fixedTransfer=sha('fixed-transfer');
  const read=reader({snapshot:()=>snapshot,registry:()=>registry,fixed:known=>{
    const meta=fixedMeta(rows.length-1);
    if(known===fixedTransfer)return {ok:true,notModified:true,meta,transferVersion:fixedTransfer};
    transfers++;
    return {ok:true,meta,data:rows.slice(1).map((_,index)=>fixedRow(index+1)),transferVersion:fixedTransfer};
  }});
  const started=performance.now();
  const [first,concurrent]=await Promise.all([read(),read()]);
  const firstMs=Math.round(performance.now()-started);
  assert.equal(concurrent,first);assert.equal(transfers,1);
  assert.equal(Object.hasOwn(first,'body'),false);
  const decoding=first.identity();
  assert.equal(first.identity(),decoding);
  const identity=await decoding;
  assert.ok(first.compressed.length<identity.length/3);
  assert.ok(gunzipSync(first.compressed).equals(identity));
  assert.ok(first.br.length<first.compressed.length);
  assert.ok(brotliDecompressSync(first.br).equals(identity));
  const result=JSON.parse(identity);
  assert.equal(result.data.registry.rows.length,17186);
  assert.equal(result.data.snapshot.rows.length,6043);
  assert.equal(result.data.fixed.rows.length,17186);
  assert.equal(result.data.fixed.rows[0].baseVehicleState,'NOT_IN_MASTER');
  assert.equal(result.data.registry.rows[0].accessMemo,undefined);
  assert.equal(await read(),first);assert.equal(transfers,1);
  registry={...registry,ref:{...registry.ref,checkedAt:'2026-11-25T03:00:00Z'}};
  assert.notEqual((await read()).version,first.version);
  t.diagnostic(JSON.stringify({firstMs,rawBytes:identity.length,gzipBytes:first.compressed.length,brotliBytes:first.br.length,
    maxRssMiB:Math.round(process.resourceUsage().maxRSS/1024)}));
});

test('the response is protected before loading, after loading, and when the version matches',async()=>{
  const app=express();let active=true,reads=0,release,recovery='RESTORING';
  const fixture=reader({snapshot:()=>base,registry:()=>({ref:{version,count:1,checkedAt},rows:[registryRow(0)]}),
    fixed:()=>({ok:true,meta:fixedMeta(1),data:[fixedRow(0)],transferVersion:sha('fixed-transfer')})});
  const requireStaff=(req,res,next)=>active&&req.get('authorization')==='fixture'?next():res.sendStatus(401);
  mountMapStartup(app,{requireStaff,recovery:()=>recovery,restoreMs:()=>575,read:async()=>{
    reads++;
    if(reqWait)await new Promise(resolve=>{release=resolve;});
    return recovery==='READY'?fixture():null;
  }});
  let reqWait=false;
  const server=app.listen(0,'127.0.0.1');
  try{
    if(!server.listening)await new Promise(resolve=>server.once('listening',resolve));
    const url='http://127.0.0.1:'+server.address().port+'/api/map-phase2b/private/map-startup';
    assert.equal((await fetch(url,{headers:{'X-Opsmap-Operating-Startup':'1'}})).status,401);
    assert.equal(reads,0);
    const headers={authorization:'fixture','accept-encoding':'gzip'};
    const preparing=await fetch(url,{headers:{...headers,'X-Opsmap-Operating-Startup':'1'}});
    assert.equal(preparing.status,503);
    assert.equal(preparing.headers.get('retry-after'),'2');
    assert.deepEqual(await preparing.json(),{error:'OPSMAP_STARTUP_NOT_READY'});
    recovery='UNAVAILABLE';
    const unavailable=await fetch(url,{headers});
    assert.equal(unavailable.status,503);
    assert.equal(unavailable.headers.get('retry-after'),null);
    assert.deepEqual(await unavailable.json(),{error:'OPSMAP_STARTUP_UNAVAILABLE'});
    recovery='READY';
    const response=await fetch(url,{headers});
    assert.equal(response.status,200);
    assert.equal(response.headers.get('content-encoding'),'gzip');
    assert.equal(response.headers.get('cache-control'),'private, no-store');
    assert.equal(response.headers.get('x-opsmap-restore-ms'),'575');
    assert.match(response.headers.get('server-timing'),/^opsmap-startup-prepare;dur=\d+\.\d{2}$/);
    const firstVersion=response.headers.get('x-opsmap-startup-version');
    const gzipBody=await response.json();
    assert.equal(gzipBody.data.fixed.rows.length,1);
    const identity=await fetch(url,{headers:{...headers,'accept-encoding':'identity'}});
    assert.equal(identity.status,200);
    assert.equal(identity.headers.get('content-encoding'),null);
    assert.deepEqual(await identity.json(),gzipBody);
    const same=await fetch(url,{headers:{...headers,'x-opsmap-known-startup':firstVersion}});
    assert.equal((await same.json()).notModified,true);
    reqWait=true;
    const pending=fetch(url,{headers});
    while(!release)await new Promise(resolve=>setImmediate(resolve));
    active=false;release();
    assert.equal((await pending).status,401);
    assert.equal((await fetch(url,{headers:{...headers,'x-opsmap-known-startup':firstVersion}})).status,401);
  }finally{await new Promise(resolve=>server.close(resolve));}
});

test('a missing current registry or unverified fixed master cannot serve the old base as a ready map',async()=>{
  const read=reader({snapshot:()=>base,registry:()=>null,fixed:()=>{throw Error('must not read fixed');}});
  assert.equal(await read(),null);
  const noMaster=reader({snapshot:()=>base,registry:()=>({ref:{version,count:1,checkedAt},rows:[registryRow(0)]}),
    fixed:()=>({ok:false,meta:{basis:'UNAVAILABLE'}})});
  assert.equal(await noMaster(),null);
});

test('already verified startup rows can prepare address lookups without delaying the map',async()=>{
  const registry={ref:{version,count:1,checkedAt},rows:[registryRow(0)]};
  const calls=[];
  let finish;
  const preparing=new Promise(resolve=>{finish=resolve;});
  const fixedTransfer=sha('fixed-transfer');
  const read=reader({snapshot:()=>base,registry:()=>registry,prepareAddresses:(...args)=>{
    calls.push(args);
    return preparing;
  },fixed:known=>known===fixedTransfer
    ?{ok:true,notModified:true,meta:fixedMeta(1),transferVersion:fixedTransfer}
    :{ok:true,meta:fixedMeta(1),data:[fixedRow(0)],transferVersion:fixedTransfer}});
  try {
    const first=await read();
    assert.equal(calls.length,0);
    await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(calls,[[base,registry]]);
    assert.equal(await read(),first);
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(calls.length,1);
  } finally { finish(); }
});

test('the browser associates a bulk registry atomically, refuses a partial bundle and revokes pending work',async()=>{
  const context={window:{crypto:webcrypto},TextEncoder,AbortController};
  vm.runInNewContext(readFileSync(new URL('../public/opsmap/customer-registry.js',import.meta.url),'utf8'),context);
  const api=context.window.MapCustomerRegistry.create();
  const rows=Array.from({length:1001},(_,index)=>({...registryRow(index),nationalRegistry:true}));
  const full={contract:'customer-registry-v1',version,complete:true,mode:'FULL',deletionPolicy:'EXPLICIT_ONLY',
    total:rows.length,rows};
  await assert.rejects(api.installVerifiedComplete({...full,total:rows.length+1},()=>true),/CUSTOMER_REGISTRY_PAGE_INVALID/);
  assert.equal(api.summary().count,0);
  const request=api.installVerifiedComplete(full,()=>true);
  api.purge();
  await assert.rejects(request,/CUSTOMER_REGISTRY_CANCELLED/);
  assert.equal(api.summary().count,0);
  assert.equal((await api.installVerifiedComplete(full,()=>true)).count,1001);
  assert.equal(api.merge([]).length,1001);
});

test('operating startup uses the verified 90-day scope with a distinct transfer version',async(t)=>{
  const rows=Array.from({length:17533},(_,index)=>registryRow(index));
  const snapshots={...base,rows:rows.slice(0,6043).map((row,index)=>({customerCode:row.customerCode,
    lat:37.5+index/10000,lng:127,address:row.basicAddress}))};
  const approved=rows.filter((_row,index)=>index%9<4);
  const report={ok:true,version:sha('dispatch'),startDate:'2026-09-03',endDate:'2026-12-01',
    expectedEndDate:'2026-12-01',complete:true,verifiedScopes:270,
    centers:{osan:approved.length,yeongnam:0,honam:0},rows:approved.map(row=>[row.customerCode,'2026-12-01'])};
  let reportUnavailable=false,preparations=0;
  const scoped=reader({snapshot:()=>snapshots,registry:()=>({ref:{version,count:rows.length,checkedAt},rows}),
    fixed:known=>{const meta=fixedMeta(rows.length-1),transferVersion=sha('fixed-transfer');
      return known===transferVersion?{ok:true,notModified:true,meta,transferVersion}:
        {ok:true,meta,data:rows.slice(1).map((_,index)=>fixedRow(index+1)),transferVersion};},
    readOperating:()=>{if(reportUnavailable)throw Error('OPERATING_UNAVAILABLE');return report;},
    prepareAddresses:()=>{preparations++;}});
  const [map,shared]=await Promise.all([scoped(true),scoped(true)]);
  assert.equal(map,shared);
  const nationwide=await scoped();
  assert.notEqual(map.version,nationwide.version);
  const [projection,full]=[map,nationwide].map(result=>JSON.parse(gunzipSync(result.compressed)));
  assert.equal(projection.meta.scope,'OPERATING');
  assert.equal(full.meta.scope,undefined);
  assert.equal(projection.data.registry.version,full.data.registry.version);
  assert.deepEqual(projection.data.registry.rows.map(row=>row.customerCode),approved.map(row=>row.customerCode));
  const byCode=new Set(approved.map(row=>row.customerCode));
  assert.deepEqual(projection.data.snapshot.rows,full.data.snapshot.rows.filter(row=>byCode.has(row.customerCode)));
  assert.deepEqual(projection.data.fixed.rows,full.data.fixed.rows.filter(row=>byCode.has(row.customerCode)));
  assert.equal(projection.data.operating.rows.length,approved.length);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(preparations,1);
  reportUnavailable=true;
  const retained=await scoped(true);
  assert.equal(retained.retained,true);
  assert.equal(retained.version,map.version);
  assert.equal(retained.compressed,map.compressed);
  const cold=reader({snapshot:()=>snapshots,registry:()=>({ref:{version,count:rows.length,checkedAt},rows}),
    fixed:()=>{throw Error('must not materialize the full registry');},readOperating:()=>({...report,complete:false,verifiedScopes:269})});
  assert.equal(await cold(true),null);
  t.diagnostic(JSON.stringify({fullBytes:nationwide.compressed.length,operatingBytes:map.compressed.length,
    fullRows:rows.length,operatingRows:approved.length}));
});

test('an operating registry upgrades to the full same-version registry and never downgrades',async()=>{
  const context={window:{crypto:webcrypto},TextEncoder,AbortController};
  vm.runInNewContext(readFileSync(new URL('../public/opsmap/customer-registry.js',import.meta.url),'utf8'),context);
  const api=context.window.MapCustomerRegistry.create();
  const rows=[0,1,2].map(index=>({...registryRow(index),nationalRegistry:true}));
  const full={contract:'customer-registry-v1',version,complete:true,mode:'FULL',deletionPolicy:'EXPLICIT_ONLY',total:rows.length,rows};
  const operating={...full,scope:'OPERATING',total:1,rows:rows.slice(0,1)};
  await assert.rejects(api.installVerifiedComplete(operating,()=>true),/CUSTOMER_REGISTRY_PAGE_INVALID/);
  await api.installVerifiedComplete(operating,()=>true,{scope:'OPERATING'});
  assert.equal(api.summary().complete,false);
  assert.equal(api.summary().count,1);
  assert.equal(api.operatingOnly(),true);
  await api.installVerifiedComplete(full,()=>true);
  assert.equal(api.summary().count,3);
  assert.equal(api.summary().complete,true);
  assert.equal(api.operatingOnly(),false);
  await assert.rejects(api.installVerifiedComplete(operating,()=>true,{scope:'OPERATING'}),/CUSTOMER_REGISTRY_PAGE_INVALID/);
  api.purge();
  assert.equal(api.summary().count,0);
});


test('changing only the dispatch window replaces the scoped client rows without deleting saved registration history',async()=>{
  const context={window:{crypto:webcrypto},TextEncoder,AbortController};
  vm.runInNewContext(readFileSync(new URL('../public/opsmap/customer-registry.js',import.meta.url),'utf8'),context);
  const api=context.window.MapCustomerRegistry.create();
  const [expired,added]=[registryRow(0),registryRow(1)].map(row=>({...row,nationalRegistry:true}));
  const payload=row=>({contract:'customer-registry-v1',version,sourceVersion:version,mode:'FULL',complete:true,
    deletionPolicy:'EXPLICIT_ONLY',scope:'OPERATING',afterCursor:null,nextCursor:null,total:1,rows:[row]});
  await api.installVerifiedComplete(payload(expired),()=>true,{scope:'OPERATING'});
  assert.deepEqual(Array.from(api.merge([]),r=>r.customerCode),[expired.customerCode]);
  await api.installVerifiedComplete(payload(added),()=>true,{scope:'OPERATING'});
  assert.deepEqual(Array.from(api.merge([]),r=>r.customerCode),[added.customerCode]);
  assert.equal(api.isRetired(expired.customerCode),false);
  assert.equal(api.operatingOnly(),true);
});

test('the compact index shares the operating read, omits retired and out-of-scope rows and does not wait for fixed',async()=>{
  const rows=[registryRow(0),registryRow(1),registryRow(2),{...registryRow(3),lifecycle:'INACTIVE'}];
  rows[0].verifiedLocation={addressHash:rows[0].addressHash,lat:37.4,lng:127.2};
  rows[1].verifiedLocation={addressHash:sha('old-address'),lat:37.4,lng:127.2};
  const operating={ok:true,complete:true,verifiedScopes:270,version:sha('test-scope'),rows:[[customerCode(0)],[customerCode(1)],[customerCode(3)]]};
  let release,registryReads=0;
  const fixedWait=new Promise(resolve=>{release=resolve;});
  const read=reader({snapshot:()=>base,registry:()=>{registryReads++;return {ref:{version,count:rows.length,checkedAt},rows};},
    readOperating:()=>operating,fixed:()=>fixedWait});
  const main=read(true);
  try{
    const index=await read.searchIndex();
    const decoded=JSON.parse(gunzipSync(index.compressed));
    assert.equal(registryReads,1);
    assert.deepEqual(decoded.rows,[
      [customerCode(0),rows[0].customerName,rows[0].basicAddress,'osan',37.4,127.2],
      [customerCode(1),rows[1].customerName,rows[1].basicAddress,'osan']
    ]);
    assert.equal(await read.searchIndex(),index);
    assert.ok(index.compressed.length<1000);
  }finally{release(null);await main;}
});

test('retained startup and known versions expose collection failure without replacing the last verified map',async t=>{
  const app=express();
  const rows=[registryRow(0)];
  const operating={ok:true,complete:true,verifiedScopes:270,version:sha('ops'),
    startDate:'2026-08-10',endDate:'2026-11-07',expectedEndDate:'2026-11-07',
    rows:[[customerCode(0),'2026-11-07']]};
  let available=true;
  const read=reader({snapshot:()=>base,registry:()=>({ref:{version,count:1,checkedAt},rows}),
    fixed:()=>({ok:true,meta:fixedMeta(1),data:[fixedRow(0)],transferVersion:sha('fixed-export')}),
    readOperating:()=>{if(!available)throw Error('UNAVAILABLE');return operating;}});
  let successAt='2026-11-07T22:00:00Z';
  let failureAt=null;
  const requireStaff=(req,res,next)=>req.get('X-Test-Staff')==='1'?next():res.sendStatus(401);
  let starts=0;
  mountMapStartup(app,{requireStaff,read,afterOperatingStart:()=>{starts++;},scheduledFailed:()=>scheduledPublicationFailed(successAt,failureAt)});
  const server=app.listen(0,'127.0.0.1');
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  await new Promise(resolve=>server.once('listening',resolve));
  const url='http://127.0.0.1:'+server.address().port+'/api/map-phase2b/private/map-startup';
  const headers={'X-Test-Staff':'1','X-Opsmap-Operating-Startup':'1'};
  const first=await fetch(url,{headers});
  const firstBody=await first.json();
  const known=first.headers.get('X-Opsmap-Startup-Version');
  assert.equal(first.headers.get('X-Opsmap-Startup-Retained'),null);
  assert.equal(firstBody.data.operating.endDate,'2026-11-07');
  available=false;failureAt='2026-11-08T22:00:00Z';
  const saved=await fetch(url,{headers});
  assert.equal(saved.headers.get('X-Opsmap-Startup-Retained'),'1');
  assert.equal(saved.headers.get('X-Opsmap-Scheduled-Failed'),'1');
  assert.deepEqual(await saved.json(),firstBody);
  const same=await fetch(url,{headers:{...headers,'X-Opsmap-Known-Startup':known}});
  assert.equal((await same.json()).notModified,true);
  assert.equal(same.headers.get('X-Opsmap-Startup-Retained'),'1');
  assert.equal(same.headers.get('X-Opsmap-Scheduled-Failed'),'1');
  assert.equal((await fetch(url)).status,401);
  assert.equal(starts,1);
  successAt='2026-11-08T23:00:00Z';available=true;
  const restored=await fetch(url,{headers:{...headers,'X-Opsmap-Known-Startup':known}});
  assert.equal(restored.headers.get('X-Opsmap-Startup-Retained'),null);
  assert.equal(restored.headers.get('X-Opsmap-Scheduled-Failed'),null);
  assert.equal((await restored.json()).notModified,true);
  assert.equal(starts,2);
});

test('운영 원장이 바뀔 때만 갱신 주기에 준비하고 직원 요청과 공유하며 실패 시 기존 검증본을 유지한다',async()=>{
  const {runStartupTiming}=await import('../src/opsmapStartupTiming.js');
  let loads=0,fail=false,release,hold,versionId=version;
  const registry=()=>({ref:{version:versionId,count:1,checkedAt},rows:[registryRow(0)]});
  const report={ok:true,complete:true,verifiedScopes:270,version:sha('night'),rows:[[customerCode(0),'2026-12-01']]};
  const scoped=reader({snapshot:()=>base,registry:async()=>{loads++;await hold;return registry();},
    fixed:known=>{if(fail)throw Error('NOT_READY');
      const transferVersion=sha('fixed'),meta=fixedMeta(1);
      return known===transferVersion?{ok:true,meta,transferVersion,notModified:true}:{ok:true,meta,transferVersion,data:[fixedRow(0)]};},
    readOperating:()=>report});
  const prior=await scoped(true);
  assert.ok(prior.compressed.length);
  await scoped.prepareUpdate(registry(),base);
  assert.equal(loads,1);
  versionId=sha('changed');
  hold=new Promise(resolve=>{release=resolve;});
  const phases={};
  const refresh=runStartupTiming(phases,()=>scoped.prepareUpdate(registry(),base));
  const staff=scoped(true);
  assert.equal(scoped.operatingReady(),true);
  release();
  const next=await refresh;
  assert.equal(await staff,next);
  assert.notEqual(prior.version,next.version);
  assert.equal(loads,2);
  assert.ok(['registry','dispatch','fixed','join','json','gzip'].every(k=>Number.isFinite(phases[k])));
  assert.equal(JSON.parse(gunzipSync(next.compressed)).data.registry.version,versionId);
  fail=true;
  versionId=sha('invalid');
  const retained=await scoped.prepareUpdate(registry(),base);
  assert.equal(retained.version,next.version);
  assert.equal(retained.retained,true);
  assert.equal(scoped.operatingReady(),true);
});

test('Chrome 압축 우선순위 동률과 Brotli 거절, 두 차례 인증 유지',async t=>{
  const app=express();
  const rows=Array.from({length:300},(_,i)=>registryRow(i));
  const read=reader({snapshot:()=>base,registry:()=>({ref:{version,count:rows.length,checkedAt},rows}),
    fixed:()=>({ok:true,meta:fixedMeta(1),data:[fixedRow(0)],transferVersion:sha('fixed-transfer')})});
  let checks=0;
  mountMapStartup(app,{requireStaff:(_req,_res,next)=>{checks++;return next();},read});
  const server=app.listen(0,'127.0.0.1');
  t.after(()=>server.close());
  await new Promise(r=>server.once('listening',r));
  const url='http://127.0.0.1:'+server.address().port+'/api/map-phase2b/private/map-startup';
  const get=enc=>fetch(url,{headers:{'accept-encoding':enc}});
  const br=await get('gzip, deflate, br, zstd'),gz=await get('gzip, br;q=0');
  assert.equal(br.headers.get('content-encoding'),'br');
  assert.equal(gz.headers.get('content-encoding'),'gzip');
  assert.equal(br.headers.get('cache-control'),'private, no-store');
  assert.deepEqual(await br.json(),await gz.json());
  assert.equal(checks,4);
});

test('early name index negotiates Brotli once and retains only a weak registry reference',async t=>{
  const app=express();
  let rows=Array.from({length:8492},(_,i)=>registryRow(i));
  const operating={ok:true,complete:true,verifiedScopes:270,version:sha('ops'),rows:rows.map(row=>[row.customerCode])};
  const read=reader({snapshot:()=>base,registry:()=>({ref:{version,count:rows.length,checkedAt},rows}),
    readOperating:()=>operating,fixed:()=>null});
  let checks=0;
  mountMapStartup(app,{read,searchIndex:true,requireStaff:(req,res,next)=>{checks++;return req.get('X-Test-Staff')==='1'?next():res.sendStatus(401);}});
  const server=app.listen(0,'127.0.0.1');
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  await new Promise(resolve=>server.once('listening',resolve));
  const url='http://127.0.0.1:'+server.address().port+'/api/map-phase2b/private/store-name-index';
  const query=encoding=>fetch(url,{headers:{'X-Test-Staff':'1','Accept-Encoding':encoding}});
  const [a,b]=await Promise.all([query('gzip, deflate, br'),query('gzip, deflate, br')]);
  assert.equal(checks,4);
  assert.equal(a.headers.get('Content-Encoding'),'br');
  assert.equal(a.headers.get('Cache-Control'),'private, no-store');
  const raw=await a.text();
  assert.equal(raw,await b.text());
  const index=await read.searchIndex();
  assert.equal(index.rows.deref(),rows);
  assert.equal(raw.includes('fixture private value'),false);
  const c=await query('gzip, br;q=0');
  assert.equal(c.headers.get('Content-Encoding'),'gzip');
  assert.equal(raw,await c.text());
  assert.equal((await fetch(url)).status,401);
  assert.equal(index,await read.searchIndex(true));
  rows=rows.slice(1);
  const refreshed=await read.searchIndex(true);
  assert.notEqual(index,refreshed);
  assert.equal(JSON.parse(await refreshed.identity()).rows.length,8491);
  t.diagnostic(JSON.stringify({indexRaw:Buffer.byteLength(raw),gzip:index.compressed.length,br:index.br.length}));
});
