import {runPublishedCoordinateRecovery} from '../src/stageCoordinateRecovery.js';
import {coordinateAddressHash} from '../src/opsmap-abc/opsmapAutoCoordinates.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {writeShopSupply,withShopSupply} from '../src/opsmapShopSupply.js';
import {syncDigest} from '../src/opsmapSyncGeneration.js';
import {OFFICIAL_BUSINESS_SOURCE} from '../src/opsmapOfficialAddressLookup.js';
import {prepareRecoveryCoordinateAddress} from '../src/coordinateLookupOutcome.js';

const digest=syncDigest('fixture'),at=Date.parse('2026-12-17T00:00:00Z'),date='2026-09-30';
const base={canResolve:()=>false,resolveMany:async()=>({resolve:()=>null})};
const fixture=n=>{
  const links=Array.from({length:n},(_,i)=>({road:'경기도 오산시 경기대로 '+(i+1),lot:'경기도 오산시 원동 '+(i+1),
    postal:'18100',buildingId:String(i+1).padStart(25,'0')}));
  return {validThrough:at+100,postalSha256:digest,links,
    shopRecords:links.map((r,i)=>({...r,name:'가상점'+i,source:'MARKET'})),
    shopEvidence:{date,datasetSha256:digest,source:OFFICIAL_BUSINESS_SOURCE,rows:links.map(r=>({...r,lat:37.1,lng:127.1}))},
    rows:links.map(r=>({queryHash:prepareRecoveryCoordinateAddress(r.road).queryHash,datasetSha256:digest,
      sourceDataset:OFFICIAL_BUSINESS_SOURCE,datasetDate:date,scope:'ROAD',postal:r.postal,boundHash:null,
      reference:'BUILDING:'+r.buildingId,lat:37.1,lng:127.1}))};
};
async function temporary(t){
  const dir=await mkdtemp(path.join(os.tmpdir(),'shop-fixture-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  return dir;
}
test('분할 공급은 경계 이후 자료를 누락하지 않고 대상 없는 날에는 파일을 열지 않는다',async t=>{
  const directory=await temporary(t),bundle=fixture(1501);
  const config=await writeShopSupply({directory,...bundle});
  const c=withShopSupply(base,config);
  assert.deepEqual(await c.prepareForMissing([],at),{status:'IDLE',files:0,bytes:0});
  const before=process.memoryUsage().heapUsed,start=performance.now();
  const report=await c.prepareForMissing([999,1000,1001,1500,1501].map(i=>({
    customerName:bundle.shopRecords[i-1].name,basicAddress:bundle.links[i-1].road})),at);
  t.diagnostic(JSON.stringify({...report,elapsedMs:Math.round(performance.now()-start),heapKiB:Math.round((process.memoryUsage().heapUsed-before)/1024),peakKiB:process.resourceUsage().maxRSS}));
  assert.equal(report.status,'READY');
  assert.equal(c.shopRecords.length,5);
  assert.equal(c.shopEvidence.rows.length,5);
  assert.equal(c.addressLink(bundle.links.at(-1).road).buildingId,bundle.links.at(-1).buildingId);
  assert.equal(c.addressLink(bundle.links[0].road),null);
  assert.ok(c.canResolve(bundle.links.at(-1).road,{postalCode:'18100'}));
  const manifest=JSON.parse(await readFile(config.file));
  const parts=Object.values(manifest.parts).flatMap(group=>Object.values(group).flat());
  assert.ok(report.files<parts.length);
  assert.ok(report.bytes<512*1024);
});
test('중복 이름은 분할 경계를 넘어 모두 대조하며 자료 장애·만료 시 기본 색인을 보존한다',async t=>{
  const directory=await temporary(t),bundle=fixture(1);
  bundle.shopRecords=Array.from({length:1501},(_,i)=>({...bundle.shopRecords[0],road:'경기도 오산시 경기대로 '+(i+1)}));
  const config=await writeShopSupply({directory,...bundle});
  const targets=[{customerName:'가상점0',basicAddress:bundle.links[0].road}];
  const c=withShopSupply(base,config);
  assert.equal((await c.prepareForMissing(targets,at)).status,'READY');
  assert.equal(c.shopRecords.length,1501);
  const next=await writeShopSupply({directory,...bundle,validThrough:at+500});
  assert.notEqual(next.sha256,config.sha256);
  assert.equal((await c.prepareForMissing(targets,at+101)).status,'UNAVAILABLE');
  assert.equal(c.shopRecords,undefined);
  assert.equal((await withShopSupply(base,next).prepareForMissing(targets,at+101)).status,'READY');
  assert.equal((await c.prepareForMissing(targets,at)).status,'READY');
  const index=JSON.parse(await readFile(config.file));
  await writeFile(path.join(directory,Object.values(index.parts.shops)[0].at(-1)+'.gz'),'invalid');
  assert.equal((await c.prepareForMissing(targets,at)).status,'UNAVAILABLE');
  assert.equal(c.shopRecords,undefined);
  assert.equal(c.resolveMany,base.resolveMany);
});

test('정기 실행의 미확보 대상만 선별하고 원장 저장 뒤 다음 실행에서 색인을 열지 않는다',async t=>{
  const directory=await temporary(t),bundle=fixture(1);
  const config=await writeShopSupply({directory,...bundle});
  const catalog=withShopSupply(base,config),basicAddress=bundle.links[0].road;
  const row={customerCode:'S10',customerName:bundle.shopRecords[0].name,centerGroup:'osan',registered:true,
    basicAddress,addressHash:coordinateAddressHash(basicAddress),lifecycle:'ACTIVE',postalCode:'18100'};
  const initial={schema:'opsmap-fixed-store-coordinates-v1',revision:0,records:{}};
  let state={version:null,ledger:{...initial,sha256:syncDigest(initial)},checkpoint:null};
  const run=()=>runPublishedCoordinateRecovery({catalog,state:{read:()=>state,commit({ledger,checkpoint}){
    state={ledger,checkpoint,version:'stored'};
  }},national:{read:()=>({rows:[row],ref:{version:digest,dispatchVersion:digest}})},
  history:{scanCoordinateHistory:()=>({version:digest}),readDay:()=>[],readCoordinateScope:()=>({})},
  readOperating:()=>({complete:true,verifiedScopes:270,version:digest,endDate:'2026-12-17',rows:[[row.customerCode,'2026-12-17']]}),
  wms:{coordinateEvidenceVersion:()=>null},evidenceVersion:digest,now:()=>at});
  const first=await run();
  assert.equal(first.archives.shopSupply.status,'READY');
  assert.equal(first.result.located,1);
  assert.equal(state.ledger.records.S10[0].point.coordinateSource,'ADDRESS_REPRESENTATIVE');
  const repeat=await run();
  assert.equal(repeat.archives.shopSupply.files,0);
  assert.equal(repeat.result.located,1);
  assert.equal(state.ledger.records.S10.length,1);
});

test('기존 대표점의 우편 버전이 다르면 새 분할 자료를 섞지 않는다',async t=>{
  const directory=await temporary(t),bundle=fixture(1);
  const config=await writeShopSupply({directory,...bundle});
  const targets=[{basicAddress:bundle.links[0].road,customerName:bundle.shopRecords[0].name}];
  const old=withShopSupply({...base,representativePostalVersion:syncDigest('prior')},config);
  assert.equal((await old.prepareForMissing(targets,at)).status,'UNAVAILABLE');
  assert.equal(old.shopEvidence,undefined);
  const c=withShopSupply({...base,representativePostalVersion:bundle.postalSha256},config);
  assert.equal((await c.prepareForMissing(targets,at)).status,'READY');
  const prior=c.prepareForMissing(targets,at);
  assert.equal(c.shopEvidence,undefined);
  await c.prepareForMissing([],at);
  assert.equal((await prior).status,'STALE');
  assert.equal(c.shopEvidence,undefined);
});
