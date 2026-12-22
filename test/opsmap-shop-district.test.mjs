import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {publishApproved,inspectNotices} from '../scripts/prepare-shop-publication.mjs';
import {releaseReader,prepareDistrict,district,automaticSupply} from '../src/opsmapDistrictFeed.js';
import {OFFICIAL_BUSINESS_SOURCE} from '../src/opsmapOfficialAddressLookup.js';
const hash=b=>createHash('sha256').update(b).digest('hex');
const now=Date.UTC(2026,11,18);
const make=k=>({date:'2026-09-30',kind:k,sha256:hash(k),parts:{'서울-중구':{bytes:k.length,rows:1,sha256:hash(k),asset:2}}});
const manifest=()=>({schema:'opsmap-district-v1',postal:make('postal'),market:{...make('market'),source:OFFICIAL_BUSINESS_SOURCE,postalSha256:hash('postal')},validThrough:now+86400000});
async function temp(t){
 const d=await mkdtemp(join(tmpdir(),'supply-test-'));
 t.after(()=>rm(d,{recursive:true,force:true}));return d;
}
test('시군구 키의 개편 전후 행정구역을 함께 검토한다',()=>{
 assert.equal(district('인천광역시 서해구 가상로 1'),district('인천 서구 가상로 1'));
 assert.equal(district('광주 북구 가상로 1'),district('전남광주통합특별시 북구 가상로 1'));
});
test('재기동 복원과 장애 시 이전 검증본 사용, 손상·만료 자료 거절',async t=>{
 const dir=await temp(t),directory=join(dir,'isolated'),m=manifest();
 let count=0;
 const read=async part=>{
   if(!part)return Buffer.from(JSON.stringify(m));
   count++;return Buffer.from(part.sha256===hash('postal')?'postal':'market');
 };
 const load=(f=read,at=now)=>prepareDistrict({directory,read:f},[{basicAddress:'서울 중구 가상로 1'}],at,{},process.cwd(),{});
 const first=await load();await first.commit();assert.equal(count,2);
 await load();assert.equal(count,2);
 const off=()=>{throw Error('OFFLINE');};
 assert.equal((await load(off)).hash,first.hash);
 m.market.postalSha256=hash('other');
 assert.equal((await load()).hash,first.hash);
 await assert.rejects(load(off,now+86400001));
 await writeFile(first.packs[0].postal.file,'broken');
 await assert.rejects(load(off));
 await writeFile(join(directory,'verified.json'),'{}');
 await assert.rejects(load(off));
});
test('리다이렉트에서 인증을 제거하고 승인 도메인과 용량을 제한한다',async()=>{
 let n=0;
 const read=releaseReader('fixture',async(url,opt)=>{
  if(++n===1)return Response.redirect('https://release-assets.githubusercontent.com/a',302);
  assert.equal(opt.headers,undefined);return new Response('ok');
 });
 assert.equal((await read({asset:1,bytes:2})).length,2);
 await assert.rejects(read({asset:1,bytes:1}));
 await assert.rejects(releaseReader('fixture',async()=>Response.redirect('https://invalid.example',302))({asset:1,bytes:1}));
});
for(const conflict of [false,true])test('격리 게시, 동일판 반복 방지와 저장 충돌 '+conflict,async()=>{
 let pointer,reads=0,writes=0,builds=0;
 const spec={...manifest(),automaticRead:true};
 for(const k of ['postal','market'])spec[k].districts=1;
 const encode=v=>Buffer.from(JSON.stringify(v)).toString('base64');
 const fetcher=async(url,{method,body})=>{
   if(url.endsWith('freshon-cache'))return Response.json({private:true});
   if(url.includes('approved.json'))return Response.json({sha:'a',content:encode(spec)});
   if(url.includes('current.json')){
     if(method==='PUT'){writes++;pointer=JSON.parse(body);}
     if(conflict&&++reads===2)return Response.json({sha:'b'});
     return pointer?Response.json({...pointer,sha:'p'}):new Response(null,{status:404});
   }
   if(url.includes('/tags/'))return Response.json({id:1});
   if(method==='GET')return Response.json([]);
   return Response.json({id:2,size:body.length,digest:'sha256:'+hash(body),state:'uploaded'});
 };
 const prepare=async(k,s,d)=>{builds++;await writeFile(join(d,s.sha256+'.zip'),k);return make(k);};
 const run=()=>publishApproved({token:'fixture',fetcher,prepare,now,pause:async()=>{}});
 if(conflict){await assert.rejects(run());assert.equal(writes,0);}
 else{assert.equal((await run()).uploads,2);assert.equal((await run()).uploads,0);assert.equal(writes,1);}
 assert.equal(builds,2);
});
test('Windows 표준입력의 한글과 암호화 보관, 잘못된 UTF-8 차단',{skip:process.platform!=='win32'},async t=>{
 const dir=await temp(t);
 const run=(file,input)=>spawnSync('pwsh',['-NoProfile','-NonInteractive','-File','scripts/protect-shop-review.ps1',join(dir,file+'.dpapi')],{input,windowsHide:true}).status;
 const s=JSON.stringify({status:'REVIEW_ONLY',candidate:{canonicalRoad:'서울 중구 가상로 1',canonicalLot:'서울 중구 가상동 2'}});
 assert.equal(run('ok','\ufeff'+s),0);
 assert.equal(run('bad',s.replace('서울','\\ufffd')),2);
 assert.equal(run('invalid',Buffer.concat([Buffer.from(s),Buffer.from([0xff])])),2);
 assert.equal(run('ok',s),2);
});

test('같은 검색 주소에 잘못된 우편 행이 하나 있어도 다른 주소는 복구한다',async t=>{
 const dir=await temp(t);
 const py=process.platform==='win32'?'python':'python3';
 const result=spawnSync(py,['-I','-B','-X','utf8','-c',`
import sys,zipfile,os
for k in ['postal','market']:
    postal=k=='postal'
    with zipfile.ZipFile(os.path.join(sys.argv[1],k+'.zip'),'w') as z:
        head=['']* (24 if postal else 39)
        head[13 if postal else 29]='건물관리번호'
        rows=[('|' if postal else ',').join(head)]
        if postal:
            for num,building in [('1','1'),('1','0'),('2','2')]:
                a=['']*24
                a[0]='00001'
                a[1]='서울특별시'
                a[3]='중구'
                a[8]='가상로'
                a[10]='0'
                a[11]=num
                a[13]=building*25
                a[16]='1'*10
                a[18]='가상동'
                a[21]=num
                rows.append('|'.join(a))
        z.writestr('서울.txt' if postal else 'market_서울_data.csv',chr(10).join(rows))
`,dir],{windowsHide:true});
 assert.equal(result.status,0);
 const m=manifest(),files=new Map();
 const {readFile}=await import('node:fs/promises');
 for(const k of ['market','postal']){
   const b=await readFile(join(dir,k+'.zip'));files.set(hash(b),b);
   Object.assign(m[k].parts['서울-중구'],{bytes:b.length,sha256:hash(b)});
 }
 const {withShopSupply}=await import('../src/opsmapShopSupply.js');
 const data=withShopSupply({},{district:true,directory:join(dir,'cache'),
   read:async p=>p?files.get(p.sha256):Buffer.from(JSON.stringify(m))},{appRoot:process.cwd()});
 const st=await data.prepareForMissing([1,2].map(i=>({basicAddress:'서울 중구 가상로 '+i})),now);
 assert.equal(st.status,'READY');
 for(const kind of ['postal','market']){
   const body=Buffer.from('가상 손상 ZIP '+kind);
   files.set(hash(body),body);
   m[kind].parts['서울-강남구']={bytes:body.length,asset:4,rows:1,sha256:hash(body)};
 }
 const mixed=await data.prepareForMissing(['서울 중구 가상로 2','서울 강남구 가상로 2'].map(basicAddress=>({basicAddress})),now);
 assert.equal(mixed.reason,'ZIP_CORRUPT');
 assert.equal(mixed.readyAreas,1);
 assert.equal(data.acceptsDistrict({basicAddress:'서울 강남구 가상로 2'}),false);
 assert.equal(data.acceptsDistrict({basicAddress:'서울 중구 가상로 2'}),true);
 assert.equal(st.invalidLinks,1);
 assert.equal(data.addressLink('서울 중구 가상로 1'),null);
 assert.deepEqual(data.parcelLinks('서울 중구 가상동 1'),[]);
 assert.equal(data.addressLink('서울 중구 가상로 2')?.postal,'00001');
});

test('고시 변경·미변경·장애는 게시 승인과 별개다',async()=>{
 const initial=await inspectNotices({},async()=>new Response('v1',{headers:{etag:'a'}}));
 const next=await inspectNotices(initial,async(u,{headers})=>{
   assert.equal(headers['If-None-Match'],'a');
   return u.includes('epost')?new Response(null,{status:304}):new Response('v2');
 });
 assert.equal(next.postal.state,'UNCHANGED');assert.equal(next.market.state,'REVIEW');
 const failure=await inspectNotices(initial,async()=>new Response(null,{status:503}));
 assert.equal(failure.market.state,'UNAVAILABLE');
});

test('추가 환경설정 없이 기존 읽기 자격으로 승인 목록만 선택하고 해시와 비활성화를 검증한다',async()=>{
 let n=0;
 const m=manifest();
 const a={...m,automaticRead:true};
 for(const k of ['market','postal'])a[k]={...a[k],districts:1};
 const raw=Buffer.from(JSON.stringify(a));
 m.approval=createHash('sha1').update('blob '+raw.length+'\0').update(raw).digest('hex');
 const read=automaticSupply({},'fixture',async(url,opts)=>{
    n++;assert.equal(opts.body,undefined);
    return url.includes('approved.json')?new Response(raw):Response.json(m);
 });
 assert.equal(n,0);
 assert.equal(automaticSupply({shopSupply:null},'fixture'),null);
 assert.equal(automaticSupply({},''),null);
 const stats={};
 assert.equal(JSON.parse(await read.read(null,undefined,stats)).approval,m.approval);
 assert.equal(stats.githubReads,2);assert.ok(stats.inputBytes>0);
 const before=Buffer.from(JSON.stringify(m));
 a.previousManifestSha256=hash(before);
 const updating=automaticSupply({},'fixture',async url=>url.includes('approved.json')?Response.json(a):new Response(before));
 assert.equal(JSON.parse(await updating.read(null)).approval,m.approval);
 a.automaticRead=false;
 await assert.rejects(updating.read(null),/SUPPLY_DISABLED/);
 assert.equal(n,2);
 m.postal.sha256=hash('changed');
 await assert.rejects(read.read(null),/SUPPLY_DISABLED/);
 const disabled=automaticSupply({},'fixture',async()=>new Response(null,{status:404}));
 await assert.rejects(disabled.read(null),/SUPPLY_DISABLED/);
});

test('지역 분할 파일은 승인한 쌍의 해시로만 요청하며 바뀐 목록을 거절한다',async()=>{
 const m=manifest(),a={automaticRead:true,transport:'git-sha256',validThrough:m.validThrough};
 for(const k of ['postal','market']){
   const p=m[k].parts['서울-중구'];delete p.asset;p.transport=a.transport;
   a[k]={date:m[k].date,sha256:m[k].sha256,districts:1,partsSha256:hash(JSON.stringify(m[k].parts))};
 }
 a.market.postalSha256=m.postal.sha256;
 const raw=Buffer.from(JSON.stringify(a));
 m.approval=createHash('sha1').update('blob '+raw.length+'\0').update(raw).digest('hex');
 const read=releaseReader('fixture',async url=>{
   if(url.includes('approved.json'))return new Response(raw);
   if(url.includes('current.json'))return new Response(JSON.stringify(m));
   assert.ok(url.endsWith('/parts/'+hash('postal')+'.zip?ref=opsmap-public-shop'));
   return new Response('postal');
 });
 const stats={};
 await read(null,null,stats);
 const p=m.postal.parts['서울-중구'];
 assert.equal(String(await read(p,null,stats)),'postal');
 assert.equal(stats.githubReads,3);
 p.sha256=hash('changed');
 await assert.rejects(read(null),/SUPPLY_DISABLED/);
 await assert.rejects(read({...p,sha256:'../'}),/SHOP_PARTS_INVALID/);
});

test('승인된 변경 원본만 분할하고 검증 실패 시 현재 게시 목록을 보존한다',async t=>{
 const {prepareGitFeed}=await import('../scripts/prepare-shop-git-feed.mjs');
 const {mkdir,readFile}=await import('node:fs/promises');
 const d=await temp(t);await mkdir(join(d,'parts'));
 const m=manifest(),calls=[];
 for(const k of ['postal','market'])Object.assign(m[k],{districts:1,url:'fixture'});
 const build=async(k,s,dir)=>{
   calls.push(k);await writeFile(join(dir,hash(k)+'.zip'),k);
   return {...make(k),sha256:s.sha256};
 };
 const run=()=>prepareGitFeed(d,m,now,build);
 assert.equal((await run()).changed,2);
 assert.equal((await run()).state,'UNCHANGED');
 const {inspectGitFeed}=await import('../scripts/prepare-shop-git-feed.mjs');
 assert.equal((await inspectGitFeed(d,now)).expiry,'EXPIRING');
 await assert.rejects(prepareGitFeed(d,{...m,validThrough:m.validThrough+1},now,build));
 assert.deepEqual(calls,['postal','market']);
 m.notices={postal:{hash:hash('np')},market:{hash:hash('nm')}};
 m.postal.date='2026-12-07';m.market.postalSha256=m.postal.sha256=hash('new');
 assert.equal((await run()).changed,0);
 assert.deepEqual(calls,['postal','market','postal']);
 const file=join(d,'current.json'),prev=await readFile(file);
 m.market.postalSha256=hash('bad');
 await assert.rejects(run());assert.deepEqual(await readFile(file),prev);
});

test('만료 임박 및 만료를 구분하고 원본 변경 없는 연장을 거절한다',async t=>{
 const {feedStatus,verifyReplacement}=await import('../scripts/shop-public-format.mjs');
 const m=manifest(),day=86400000;
 assert.equal(feedStatus(m,now-7*day).expiry,'VALID');
 assert.equal(feedStatus(m,now-6*day).expiry,'EXPIRING');
 assert.equal(feedStatus(m,m.validThrough+1).expiry,'EXPIRED');
 const later={...m,validThrough:m.validThrough+day};
 assert.throws(()=>verifyReplacement(m,later));
 assert.throws(()=>verifyReplacement(m,{...later,market:{...m.market,date:'2026-11-01'}}));
 assert.throws(()=>verifyReplacement(m,{...later,market:{...m.market,sha256:hash('fake')}}));
 const directory=await temp(t),stats={};
 let reads=0;
 const read=async p=>{if(p)reads++;return Buffer.from(JSON.stringify(m));};
 await assert.rejects(prepareDistrict({directory,read},[{basicAddress:'서울 중구 가상로 1'}],m.validThrough+1,stats,process.cwd(),{}));
 assert.equal(stats.expiry,'EXPIRED');
 assert.equal(stats.postalDate,m.postal.date);
 assert.equal(reads,0);
});

test('별도 공급 실행에서 변경 원본만 준비하고 운영 포인터를 보존한다',async t=>{
 const {prepareGitFeed}=await import('../scripts/prepare-shop-git-feed.mjs');
 const {refresh,reviewSources}=await import('../scripts/refresh-shop-feed.mjs');
 const {mkdir,readFile,cp}=await import('node:fs/promises');
 const d=await temp(t);await mkdir(join(d,'parts'));
 const m=manifest(),calls=[];
 for(const k of ['postal','market'])Object.assign(m[k],{districts:1,url:'https://www.data.go.kr/test.zip',bytes:k.length});
 const prepare=async(k,s,dir)=>{
   calls.push(k);const raw=s.sha256===hash('v2')?'v2':k;
   await writeFile(join(dir,hash(raw)+'.zip'),raw);
   return {...make(k),sha256:s.sha256,parts:{'서울-중구':{bytes:raw.length,rows:1,sha256:hash(raw)}}};
 };
 await prepareGitFeed(d,m,now,prepare);calls.length=0;
 const original=await readFile(join(d,'current.json'));
 const target=join(d,'delta');
 assert.equal((await refresh(d,target,m,{now,prepare})).downloads,0);
 m.automaticRead=true;m.previousManifestSha256=hash('other');
 m.market.sha256=hash('v2');m.market.bytes=2;m.market.date='2026-12-10';
 await assert.rejects(refresh(d,target,m,{now,prepare}),/STALE_BASE/);
 assert.deepEqual(calls,[]);
 m.previousManifestSha256=hash(original);
 const delta=await refresh(d,target,m,{now,prepare});
 assert.deepEqual(delta,{state:'PREPARED',downloads:1,files:1,bytes:2,changed:1});
 assert.deepEqual(calls,['market']);
 assert.deepEqual(await readFile(join(d,'current.json')),original);
 const dest=await temp(t);
 await cp(join(d,'parts'),join(dest,'parts'),{recursive:true});
 await cp(target,dest,{recursive:true});
 const state=await reviewSources(dest,now,async()=>{throw Error('offline')});
 assert.equal(state.market,'UNAVAILABLE');
 assert.ok(state.alerts.includes('market_UNAVAILABLE'));
 const first=await reviewSources(dest,now,async()=>new Response('notice'));
 assert.ok(first.alerts.includes('postal_BASELINE_REQUIRED'));
 const last=await reviewSources(dest,m.validThrough,async()=>new Response('notice'));
 assert.ok(last.alerts.includes('EXPIRING'));
 assert.equal(state.marketDate,'2026-12-10');
 assert.equal((await refresh(dest,target,m,{now,prepare})).state,'UNCHANGED');
 assert.deepEqual(calls,['market']);
});
test('공급 자료 지역 교체와 행수 급변은 정확한 행별 승인 전까지 격리한다',async()=>{
 const {checkRegions}=await import('../scripts/refresh-shop-feed.mjs');
 const a=manifest(),b=manifest(),s=manifest();
 b.market.parts['서울-중구'].rows=2;
 assert.throws(()=>checkRegions(a,b,s),/REGION_REVIEW/);
 s.market.approvedRows={'서울-중구':3};
 assert.throws(()=>checkRegions(a,b,s),/REGION_REVIEW/);
 s.market.approvedRows={'서울-중구':2};checkRegions(a,b,s);
 b.postal.parts={'서울-동구':{rows:1}};
 assert.throws(()=>checkRegions(a,b,s),/REGION_REVIEW/);
});
test('보호 공급 실행기는 과금 차단·신선한 검토 예산과 현재 목록에 속한 지역만 허용한다',async t=>{
 const {prepareGitFeed}=await import('../scripts/prepare-shop-git-feed.mjs');
 const {planRefresh,refresh}=await import('../scripts/refresh-shop-feed.mjs');
 const {mkdir,readFile}=await import('node:fs/promises');
 const folder=await temp(t);await mkdir(join(folder,'parts'));
 const m=manifest();
 for(const k of ['postal','market'])Object.assign(m[k],{districts:1,url:'https://www.data.go.kr/test.zip',bytes:k.length});
 const prepare=async(k,s,dir)=>{
   const raw=s.sha256===hash('v2')?'v2':k;
   await writeFile(join(dir,hash(raw)+'.zip'),raw);
   return {...make(k),sha256:s.sha256,parts:{'서울-중구':{bytes:raw.length,rows:1,sha256:hash(raw)}}};
 };
 await prepareGitFeed(folder,m,now,prepare);
 await writeFile(join(folder,'parts',hash('old')+'.zip'),'old');
 assert.deepEqual((await planRefresh(folder,m,now)).parts,[]);
 const before=await readFile(join(folder,'current.json'));
 m.automaticRead=true;m.previousManifestSha256=hash(before);
 Object.assign(m.market,{sha256:hash('v2'),bytes:2,date:'2026-12-10'});
 const limits={checkedAt:now,minutes:60,paidExecutionBlocked:true,maxReadBytes:14,maxDeltaBytes:65536};
 for(const patch of [{minutes:59},{checkedAt:now-86400000},{paidExecutionBlocked:false},{maxReadBytes:13},{maxDeltaBytes:0}]){
   m.freeBudget={...limits,...patch};
   await assert.rejects(planRefresh(folder,m,now),/FREE_LIMIT|INPUT_LIMIT/);
 }
 m.freeBudget=limits;
 const plan=await planRefresh(folder,m,now);
 assert.deepEqual(plan.parts,['postal','market'].map(k=>'/opsmap-public-shop/parts/'+hash(k)+'.zip').sort());
 assert.equal(plan.inputBytes,2);
 assert.equal(plan.oldBytes,12);
 await assert.rejects(refresh(folder,join(folder,'limited'),m,{now,prepare,maxDeltaBytes:2}),/FREE_LIMIT/);
 assert.deepEqual(await readFile(join(folder,'current.json')),before);
 const d=await refresh(folder,join(folder,'verified'),m,{now,prepare,maxDeltaBytes:plan.maxDeltaBytes});
 assert.equal(d.files,1);
});

test('승인 길이를 초과한 공급 스트림은 다음 묶음을 받기 전에 중단한다',async t=>{
 const {build}=await import('../scripts/prepare-shop-publication.mjs');
 const dir=await temp(t);
 let chunks=0;
 const fake=async()=>({ok:true,body:(async function*(){for(let i=0;i<3;i++){chunks++;yield Buffer.from('AB');}})()});
 await assert.rejects(build('market',{url:'https://www.data.go.kr/test.zip',bytes:1},dir,fake));
 assert.equal(chunks,1);
});

test('지역별 다운로드 손상 분리와 파일별 원인, 일치 해시 재사용',async t=>{
 const directory=await temp(t),m=manifest(),files=new Map(),fetched=new Map();
 for(const area of ['서울-중구','서울-강남구']){
   for(const k of ['market','postal']){
     const bytes=Buffer.from(k+area),sha256=hash(bytes);
     m[k].parts[area]={sha256,bytes:bytes.length,asset:1,rows:1};
     files.set(sha256,bytes);
   }
 }
 const targets=['중구','강남구','중구'].map(c=>({basicAddress:'서울 '+c+' 가상로 1'}));
 const bad=m.market.parts['서울-강남구'].sha256;
 let damaged=true;
 const read=async p=>{
   if(!p)return Buffer.from(JSON.stringify(m));
   fetched.set(p.sha256,(fetched.get(p.sha256)??0)+1);
   const b=files.get(p.sha256);
   return damaged&&p.sha256===bad?Buffer.alloc(b.length):b;
 };
 const stats={};
 const first=await prepareDistrict({directory,read},targets,now,stats,process.cwd(),{});
 assert.equal(stats.reason,'PART_HASH');
 assert.equal(stats.downloads,4);
 assert.deepEqual([...first.available],['서울-중구']);
 damaged=false;
 const next={};
 const ready=await prepareDistrict({directory,read},targets,now,next,process.cwd(),{});
 assert.equal(ready.packs.length,2);
 assert.equal(next.downloads,1);
 assert.equal(fetched.get(m.postal.parts['서울-중구'].sha256),1);
});
test('내부 잔여량 보호와 실제 API 거절 원인을 구분한다',async()=>{
 for(const [status,headers,expected] of [[200,{'x-ratelimit-remaining':'499'},'RATE_RESERVE'],[429,{},'HTTP_429']]){
   const reader=releaseReader('fixture',async()=>new Response(null,{status,headers}));
   await assert.rejects(reader({asset:2,bytes:20}),{supplyReason:expected});
 }
});
test('공급자 후행 준비는 일괄 저장된 건물을 다운로드하지 않는다',async t=>{
 const {runPublishedCoordinateRecovery}=await import('../src/stageCoordinateRecovery.js');
 const {coordinateAddressHash}=await import('../src/opsmap-abc/opsmapAutoCoordinates.js');
 const {syncDigest}=await import('../src/opsmapSyncGeneration.js');
 const {reviseFixedCoordinateLedger}=await import('../src/fixedStoreCoordinates.js');
 const digest=syncDigest('fixture'),at=Date.parse('2026-12-17T00:00:00Z'),observedAt=new Date(at).toISOString();
 for(const size of [0,1,10,50,61,100]){
   const rows=Array.from({length:size},(_,i)=>{
     const basicAddress='경기도 오산시 가상로 '+(i+1);
     return {customerCode:'S'+(500+i),customerName:'가상점',centerGroup:'osan',registered:true,basicAddress,
       addressHash:coordinateAddressHash(basicAddress),lifecycle:'ACTIVE',postalCode:'18100'};
   });
   const initial={schema:'opsmap-fixed-store-coordinates-v1',revision:0,records:{}};
   let state={version:null,ledger:{...initial,sha256:syncDigest(initial)},checkpoint:{archive:{allBindings:{}}}};
   const pending=[],calls=[],staged=[];
   const catalog={deferDistrict:true,canResolve:()=>false,resolveMany:async()=>({resolve:()=>null}),
    async prepareForMissing(r){if(r.length)pending.push(...r.map(x=>x.customerCode));return {status:r.length?'UNAVAILABLE':'IDLE'};}};
   const started=performance.now();
   const result=await runPublishedCoordinateRecovery({catalog,state:{read:()=>state,commit({ledger,checkpoint}){
     state={ledger,checkpoint,version:'stored'};
   }},national:{read:()=>({rows,ref:{version:digest,dispatchVersion:digest}})},
   history:{scanCoordinateHistory:()=>({version:digest}),readDay:()=>[],readCoordinateScope:()=>({})},
   readOperating:()=>({complete:true,verifiedScopes:270,version:digest,endDate:'2026-12-17',rows:rows.map(r=>[r.customerCode,'2026-12-17'])}),
   wms:{coordinateEvidenceVersion:()=>null},evidenceVersion:digest,now:()=>at,
   expandedRecovery:true,providerBatchSize:100,providerConcurrency:2,reviewBacklog:true,shopReview:{deadline:at+300000},
   reviewMissingAddress:async({row})=>{
     calls.push(row.customerCode);
     if(size>1&&row.customerCode===rows[size-1].customerCode)return {status:'FAILURE_RECORDED'};
     staged.push({customerCode:row.customerCode,addressHash:row.addressHash,lat:37.1,lng:127.1,
       coordinateSource:'BUILDING_VERIFIED',coordinateAccuracy:'BUILDING',evidenceSource:'OFFICIAL_ADDRESS_DATA',
       evidenceSha256:digest,observedAt,verifiedAt:observedAt,measurementKind:'BUILDING_LOCATION'});
     return {status:'PENDING_BATCH_WRITE'};
   },
   flushProviderResults:async({hasNext})=>{
     if(hasNext||!staged.length)return [];
     state.ledger=reviseFixedCoordinateLedger(state.ledger,{expectedRevision:0,rows:staged,updatedAt:observedAt});
     return staged.map(()=>({status:'AWAITING_STAFF_MAP_VERIFICATION'}));
   }});
   assert.equal(calls.length,size);
   assert.equal(result.result.located,staged.length);
   assert.deepEqual(pending,size>1?[rows.at(-1).customerCode]:[]);
   t.diagnostic(JSON.stringify({size,requests:calls.length,residual:pending.length,elapsedMs:Math.round(performance.now()-started),
    rssMiB:Math.round(process.resourceUsage().maxRSS/1024),supply:result.archives.shopSupply.status}));
 }
});

test('시군구 37개까지 분산한 합성 시나리오의 공급자 전후 다운로드 비교',async t=>{
 const dir=await temp(t),m=manifest(),files=new Map();
 const rows=Array.from({length:100},(_,i)=>{
   const city=String.fromCharCode(0xac00+i%37)+'구';
   for(const kind of ['market','postal']){
     const body=Buffer.alloc(16384,i%37+(kind==='market'?80:0));
     files.set(hash(body),body);
     m[kind].parts['서울-'+city]={bytes:body.length,asset:4,rows:1,sha256:hash(body)};
   }
   return {basicAddress:'서울 '+city+' 가상로 '+(i+1)};
 });
 const read=async p=>p?files.get(p.sha256):Buffer.from(JSON.stringify(m));
 for(const n of [0,1,10,50,61,100]){
   const run=async(key,targets)=>{
     const stats={downloads:0,downloadBytes:0},started=performance.now();
     if(targets.length)await prepareDistrict({directory:join(dir,key+n),read},targets,now,stats,process.cwd(),{});
     return [stats.downloads,stats.downloadBytes,Math.round(performance.now()-started)];
   };
   const before=await run('pre',rows.slice(0,n)),after=await run('post',n>1?[rows[n-1]]:[]);
   assert.equal(before[0],Math.min(n,37)*2);
   assert.equal(after[0],n>1?2:0);
   t.diagnostic(JSON.stringify({n,before,after,peakKiB:process.resourceUsage().maxRSS}));
 }
});

test('승인한 고시와 다르거나 조회 실패 시 분할본 교체를 진행하지 않는다',async()=>{
 const {verifyNotices}=await import('../scripts/refresh-shop-feed.mjs');
 const notices={postal:{hash:hash('notice')},market:{hash:hash('notice')}};
 const approved={notices};
 await verifyNotices(approved,async()=>new Response('notice'));
 await assert.rejects(verifyNotices(approved,async()=>new Response('modified')),/NOTICE_REVIEW/);
 await assert.rejects(verifyNotices(approved,async()=>{throw Error('mock')}),/NOTICE_READ/);
 await assert.rejects(verifyNotices({},async()=>new Response('notice')),/NOTICE_REVIEW/);
});
