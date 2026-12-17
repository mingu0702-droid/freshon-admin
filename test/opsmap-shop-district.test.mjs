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
