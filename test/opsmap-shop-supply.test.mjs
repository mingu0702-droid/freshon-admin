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

import {publishedParcel,createPublishedShopReview} from '../src/opsmapPublishedShopReview.js';
test('공식 한 필지의 복수 건물은 일치하는 실제 관측점만 사용한다',async t=>{
  const directory=await temporary(t),bundle=fixture(1);
  const link={...bundle.links[0],pnu:'1234567890100010000'};
  const other={...link,buildingId:'2'.repeat(25)};
  const row={customerCode:'T1',basicAddress:link.road,postalCode:link.postal};
  bundle.links=[link,other];
  bundle.shopEvidence.rows=[{...link,lat:37.1,lng:127.1},{...other,lat:37.10001,lng:127.1}];
  const config=await writeShopSupply({directory,...bundle});
  const c=withShopSupply(base,config);
  await c.prepareForMissing([{...row,customerName:'가상점'}],at);
  assert.equal(c.addressLink(link.road),null);
  const p=publishedParcel(c,row,at);
  assert.equal(p.representative.identifier,'PNU:'+link.pnu);
  assert.equal(p.coordinateSource,'ADDRESS_REPRESENTATIVE');
  assert.equal(publishedParcel(c,{...row,basicAddress:link.lot},at).lat,p.lat);
  assert.equal(publishedParcel(c,{...row,postalCode:'99999'},at),null);
  for(const bad of [{postal:'00000'},{lat:37.2},{pnu:'1234567890100020000'},{lot:'다른 주소'}]){
    assert.equal(publishedParcel({...c,shopEvidence:{...c.shopEvidence,rows:[c.shopEvidence.rows[0],{...c.shopEvidence.rows[1],...bad}]}},row,at),null);
  }
  const second=publishedParcel(c,{...row,customerCode:'T2'},at);
  assert.equal(second.customerCode,'T2');assert.equal(second.lat,p.lat);
});

test('분할 공급 실제 실행에서 미확보 수별 로컬 비용과 저장 후 재시작을 확인한다',async t=>{
  const directory=await temporary(t),bundle=fixture(50);
  bundle.rows=[];
  bundle.links.forEach((l,i)=>{
    l.pnu='12345678901'+String(i+1).padStart(4,'0')+'0000';
    bundle.shopEvidence.rows[i].pnu=l.pnu;
  });
  const config=await writeShopSupply({directory,...bundle});
  for(const size of [0,1,10,50]){
    const rows=bundle.links.map((l,i)=>({customerName:bundle.shopRecords[i].name,customerCode:'T'+(i+1),
      registered:true,centerGroup:'osan',basicAddress:l.road,addressHash:coordinateAddressHash(l.road),
      postalCode:l.postal,lifecycle:'ACTIVE'}));
    const registry={schema:'opsmap-fixed-store-coordinates-v1',revision:0,records:{}};
    let state={version:0,ledger:{...registry,sha256:syncDigest(registry)},checkpoint:null};
    let reads=0,writes=0,calls=0,bytes=0,tick=at;
    const store={read:async()=>{reads++;return state;},commit:async next=>{
      assert.equal(next.version,state.version);
      writes++;state=structuredClone({...next,version:state.version+1});
    }};
    const run=async list=>{
      const catalog=withShopSupply(base,config);
      const shopReview=createPublishedShopReview({catalog,deadline:at+90000,publishJuso:true,reviewJuso:async()=>{calls++;}});
      const result=await runPublishedCoordinateRecovery({catalog,shopReview,state:store,
        national:{read:()=>({rows:list,ref:{version:syncDigest(list),dispatchVersion:syncDigest(list)}})},
        readOperating:()=>({complete:true,verifiedScopes:270,version:syncDigest(list),endDate:'2026-12-17',rows:list.map(r=>[r.customerCode,'2026-12-17'])}),
        history:{scanCoordinateHistory:()=>({version:digest}),readDay:()=>[],readCoordinateScope:()=>({})},
        wms:{coordinateEvidenceVersion:()=>null},evidenceVersion:digest,now:()=>tick,reviewBacklog:true,...(size!==10&&{reviewMissingAddress:async()=>{calls++;return true;}})});
      bytes+=result.archives.shopSupply.bytes;
      return result.result.located;
    };
    const list=rows.slice(0,size||1);
    if(!size){assert.equal(await run(list),1);reads=writes=calls=bytes=0;}
    const start=performance.now(),cpu=process.cpuUsage();let n=0,located=0,peak=0;
    do{located=await run(list);peak=Math.max(peak,process.memoryUsage().heapUsed);n++;tick++;}while(located<list.length&&n<13);
    const usage=process.cpuUsage(cpu);
    t.diagnostic(JSON.stringify({size,located,n,ms:Math.round(performance.now()-start),cpuMs:Math.round((usage.user+usage.system)/1000),peakHeapKiB:Math.round(peak/1024),rssKiB:process.resourceUsage().maxRSS,reads,writes,calls,bytes}));
    assert.equal(located,list.length);assert.equal(calls,0);assert.equal(n,1);if(!size)assert.equal(bytes,0);
    const rev=state.ledger.revision;
    await run(list);assert.equal(state.ledger.revision,rev);
  }
});

import {governmentProof} from '../src/opsmapPublishedShopReview.js';
import {OFFICIAL_ADDRESS_COORDINATE_API} from '../src/opsmapOfficialAddressLookup.js';

test('정부 보관 응답은 동일 건물·양쪽 주소·출처·시점이 검증될 때만 재사용한다',async t=>{
  const directory=await temporary(t),bundle=fixture(1),link=bundle.links[0];
  const row={customerCode:'T1',basicAddress:link.road,postalCode:link.postal};
  const point={source:'juso',sourceUrl:OFFICIAL_ADDRESS_COORDINATE_API,buildingId:link.buildingId,
    measurementKind:'BUILDING_ENTRANCE',canonicalRoad:link.road,canonicalLot:link.lot,lat:37.1,lng:127.1,
    sourceCrs:'EPSG:5179',license:'공공데이터 제공 조건',observedAt:at-1};
  const c=withShopSupply(base,await writeShopSupply({directory,...bundle,government:[point]}));
  await c.prepareForMissing([row],at);
  assert.equal(createPublishedShopReview({catalog:{...c,shopEvidence:null,government:[{...point,observedAt:1}]},deadline:at+100}).canResolveLocally(row),true);
  assert.equal(governmentProof(c,row,at)?.coordinateSource,'BUILDING_VERIFIED');
  for(const bad of [{canonicalLot:'다른 필지'},{canonicalRoad:'다른 도로'},{observedAt:at+1},{license:''},{buildingId:'0'.repeat(25)}])
    assert.equal(governmentProof({...c,government:[{...point,...bad}]},row,at),null);
  assert.equal(governmentProof({...c,government:[point,point]},row,at),null);
  assert.equal(governmentProof(c,{...row,postalCode:'99999'},at),null);
});
test('동일 필지 복수 도로명은 공식 연결별 관측점을 대조하고 다른 필지 위치는 제외한다',()=>{
  const b=fixture(1),a={...b.links[0],pnu:'1234567890100010000'};
  const second={...a,road:'경기도 오산시 경기대로 3',buildingId:'2'.repeat(25)};
  const row={customerCode:'T2',basicAddress:a.lot,postalCode:a.postal};
  const other={...a,pnu:'1234567890100020000',lot:'경기도 오산시 원동 2',lat:37.2,lng:127.1};
  const c={parcelLinks:()=>[a,second],shopEvidence:{...b.shopEvidence,rows:[
    {...a,lat:37.1,lng:127.1},{...second,lat:37.10001,lng:127.1},other]}};
  assert.ok(publishedParcel(c,row,at));
  assert.equal(publishedParcel(c,{...row,basicAddress:a.road},at),null);
  assert.equal(publishedParcel({...c,shopEvidence:{...c.shopEvidence,rows:[other]}},row,at),null);
});
test('미승인 지역 공급 묶음은 열지 않고 기존 원장을 유지한다',async t=>{
  const dir=await temporary(t),manifest=path.join(dir,'manifest.json');
  await writeFile(manifest,'{}');
  const c=withShopSupply(base,{manifest,approved:[]});
  assert.equal((await c.prepareForMissing([],at)).status,'IDLE');
  assert.equal((await c.prepareForMissing([{basicAddress:fixture(1).links[0].road}],at)).status,'UNAVAILABLE');
  assert.equal(c.resolveMany,base.resolveMany);
});

import {spawnSync} from 'node:child_process';
import {syncSha256} from '../src/opsmapSyncGeneration.js';
test('승인 지역 원본 복원·반복 사용·새 세대 자동 인식과 손상 시 격리',async t=>{
  const directory=await temporary(t);
  const made=spawnSync(process.platform==='win32'?'python':'python3',['-I','-X','utf8','-c',`
import csv,io,zipfile
h=['']*24
h[13]='건물관리번호'
p=['']*24
for i,x in {0:'18100',1:'경기도',3:'오산시',8:'경기대로',10:'0',11:'1',12:'0',13:'1'*25,16:'1234567890',17:'원동',20:'0',21:'1',23:'0'}.items():
    p[i]=x
with zipfile.ZipFile('p.zip','w') as z:
    z.writestr('경기도.txt','|'.join(h)+chr(10)+'|'.join(p)+chr(10))
m=['']*39
m[29]='건물관리번호'
buf=io.StringIO()
w=csv.writer(buf)
w.writerow(m)
for i,x in {1:'가상점',19:'1234567890100010000',24:'경기도 오산시 원동 1',29:'1'*25,31:'경기도 오산시 경기대로 1',33:'18100',37:'127.1',38:'37.1'}.items():
    m[i]=x
w.writerow(m)
with zipfile.ZipFile('m.zip','w') as z:
    z.writestr('상권_경기_202609.csv',buf.getvalue())
`],{cwd:directory,windowsHide:true});
  assert.equal(made.status,0);
  const file=async name=>({file:path.join(directory,name),sha256:syncSha256(await readFile(path.join(directory,name)))});
  const postal=await file('p.zip'),market={...await file('m.zip'),source:OFFICIAL_BUSINESS_SOURCE,date,postalSha256:postal.sha256};
  const release=n=>Buffer.from(JSON.stringify({schema:'opsmap-regional-v1',postal,market,validThrough:at+n}));
  const approved=[syncSha256(release(2)),syncSha256(release(1))];
  const put=async i=>writeFile(path.join(directory,approved[i]+'.json'),release(2-i));
  const open=()=>withShopSupply(base,{directory,approved});
  const row={customerCode:'TEST',customerName:'가상점',basicAddress:'경기도 오산시 원동 1',postalCode:'18100'};
  await put(1);
  const c=open();
  assert.equal((await c.prepareForMissing([row],at,at+15000)).status,'DEFERRED');
  assert.equal((await c.prepareForMissing([row],at)).status,'READY');
  assert.equal(publishedParcel(c,row,at)?.lat,37.1);
  assert.equal((await c.prepareForMissing([row],at)).reused,true);
  await put(0);
  assert.equal((await c.prepareForMissing([row],at)).status,'READY');
  assert.equal(c.shopVersion,approved[0]);
  assert.equal((await open().prepareForMissing([row],at)).status,'READY');
  await writeFile(market.file,'invalid');
  assert.equal((await open().prepareForMissing([row],at)).status,'UNAVAILABLE');
  assert.equal((await c.prepareForMissing([row],at+3)).status,'UNAVAILABLE');
  assert.equal(c.shopEvidence,undefined);
});

test('분산 관측은 독립 상권 건수와 주소별 군집을 검증하고 실제 관측점만 표시한다',()=>{
  const b=fixture(1),link={...b.links[0],pnu:'1234567890100010000'};
  const row={customerCode:'TEST',basicAddress:link.road,postalCode:link.postal};
  const atPoint=(i,lat)=>({...link,lat,lng:127.1,observation:syncDigest(i)});
  const choose=rows=>publishedParcel({parcelLinks:()=>[link],shopEvidence:{...b.shopEvidence,rows}},row,at);
  const rows=[atPoint(1,37.1),atPoint(2,37.1),atPoint(3,37.10002),atPoint(4,37.101)];
  const selected=choose(rows);
  assert.equal(selected?.lat,37.1);
  assert.equal(selected?.coordinateSource,'ADDRESS_REPRESENTATIVE');
  assert.equal(choose([...rows].reverse()).lat,37.1);
  assert.equal(choose([...rows,atPoint(5,37.101)]),null);
  assert.equal(choose([...rows,atPoint(1,37.101)]),null);
  assert.equal(choose(rows.map(r=>({...r,observation:null}))),null);
  assert.equal(choose([...rows,{...rows[0],road:'경기도 오산시 경기대로 2'}]),null);
  assert.equal(choose([rows[0],rows[0],rows[0],rows[3]]),null);
});
test('동일 필지의 다른 건물에도 별도 밀집군이 있으면 자동 선정하지 않는다',()=>{
  const b=fixture(1),a={...b.links[0],pnu:'1234567890100010000'};
  const other={...a,buildingId:'2'.repeat(25),road:'경기도 오산시 경기대로 2'};
  const row={customerCode:'TEST',basicAddress:a.lot,postalCode:a.postal};
  const rows=Array.from({length:10},(_,i)=>({...i<8?a:other,observation:syncDigest(i),lat:i<8?37.1:37.101+i/1000000,lng:127.1}));
  assert.equal(publishedParcel({parcelLinks:()=>[a,other],shopEvidence:{...b.shopEvidence,rows}},row,at),null);
});

test('도로명 대표 위치는 관련 지번과 건물관리번호를 독립적으로 검증한다',()=>{
  const b=fixture(1),a={...b.links[0],pnu:'1234567890100010000',buildingId:'1234567890100010000000001'};
  const p={...a,lot:'경기도 오산시 원동 2',pnu:'1234567890100020000',lat:37.1,lng:127.1};
  const second={...p,buildingId:p.pnu+'000002'};
  const row={customerCode:'T2',basicAddress:a.road,postalCode:a.postal};
  const run=(rows,links=[a],confirm=undefined,target=row)=>publishedParcel({parcelLinks:()=>links,
    confirmedParcelRelation:confirm,shopEvidence:{...b.shopEvidence,rows}},target,at);
  assert.equal(run([p]),null);
  const official=run([p],[a,second]);
  assert.equal(official.representative.identifier,'BUILDING:'+a.buildingId);
  assert.equal(official.representative.policy,'address-representative-v3');
  const confirm=()=> 'USER_VERIFIED_LINK';
  assert.ok(run([p],[a],confirm));
  for(const bad of [{postal:'12345'},{lot:a.lot},{lot:'경기도 오산시 다른동 2'},
    {pnu:'1234567891100020000'},{buildingId:second.buildingId},{road:a.road+'-1'},{road:'경기도 오산시 다른로 1'}])
    assert.equal(run([{...p,...bad}],[a],confirm),null);
  assert.equal(run([p,{...p,lat:37.11}],[a],confirm),null);
  assert.equal(run([p],[a,{...second,road:a.road+'-1'}]),null);
  assert.equal(run([p],[a],confirm,{...row,basicAddress:a.lot}),null);
});
