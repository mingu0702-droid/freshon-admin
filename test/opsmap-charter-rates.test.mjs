import assert from 'node:assert/strict';
import {createHash,createHmac,generateKeyPairSync} from 'node:crypto';
import {once} from 'node:events';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import test from 'node:test';
import express from 'express';
import {createCharterRateReader,mountCharterRates,projectCharterRateSheet,readOsanCharterRateSheet} from '../src/opsmapCharterRates.js';
import {createCharterRateEstimator} from '../public/opsmap/opsmap-charter-rates.mjs';
import {CHARTER_OWNER_PUBLISH_ROUTE,configuredStageCharterValidation,mountCharterOwnerPublish} from '../src/opsmapCharterPrivateArchive.js';
import {PRIMARY_ORIGIN,STAGE_ORIGIN,STAGE_SERVICE} from '../src/stageScope.js';

const headers=['구분','기준권역','톤수','기본운임','적용 시작일','적용 종료일','적용 승인',
  '유형','조건','톤수','기준 금액','가산','포함 착지','추가 착지 단가','방식','우선순위·예외','시작일','종료일','사용','승인','근거'];
const policy=(type,region,amount,{ton='',add='',included='',extra='',mode='',priority='',start='',end='',use='사용',approval=''}={})=>
  [...Array(7),'',region,ton,amount,add,included,extra,mode,priority,start,end,use,approval].map((value,i)=>i===7?type:value);
const estimateDate=Date.parse('2026-12-05T00:00:00+09:00');
const bookId='fixture_example_charter_spreadsheet';
const currentSheet=()=>[headers,
  policy('지역 기본','경기 / 오산',120000), policy('지역 기본','충북 / 충주',200000,{approval:'승인'}),
  policy('지역 기본','충남 / 충주',110000,{approval:'미승인'}), policy('지역 기본','인천 / 영종도',240000),
  policy('지역 기본','인천 / 중구',170000), policy('지역 기본','대전 / 대전',190000),
  policy('톤수·착지','*','',{ton:'1톤',add:1000,included:1,extra:9000}),
  policy('주소 예외','인천 / 영종도 / 인천 중구 하늘길 25','',{priority:100}),
  policy('권역수당','경기/충북',2000,{ton:'1*',mode:'최소보정',priority:'60 · 척 제외'}),
  policy('권역수당','정선 / 강릉/동해/삼척',50000,{ton:'1*',mode:'정액',priority:'20 · 척 제외'})];

test('the owner feed keeps regional rows at their source cells and omits free-text notes',()=>{
  const script=readFileSync(new URL('../integrations/apps-script/opsmap-charter-owner/CharterOwner.gs',import.meta.url),'utf8');
  const project=runInNewContext(script+'\nprojectOpsmapCharterOwnerRows_');
  const sheet=currentSheet();
  const osan=projectCharterRateSheet(JSON.parse(JSON.stringify(project(sheet))),estimateDate);
  while(sheet.length<398)sheet.push([]);
  sheet.push(['센터','지역','회당 용차단가','적용 여부','비고'],
    ['영남','경북/울진',280000,'사용','source note'],
    ['호남','전남/장성',110000,'사용'],
    ['호남','전남/해남',180000,'미사용']);
  const output=JSON.parse(JSON.stringify(project(sheet)));
  const all=projectCharterRateSheet(output,estimateDate);
  assert.deepEqual(all.rates,osan.rates);
  assert.deepEqual(all.regionalRates.map(row=>[row.center,row.amount,row.cell]),[['yeongnam',280000,'AL401'],['honam',110000,'AL402']]);
  assert.equal(output[399].length,4);
  sheet.push(['호남','경북/울진',200000,'사용']);
  assert.throws(()=>project(sheet),/CHARTER_OWNER_REGIONAL_ROW/);
});

test('the short-lived Stage tariff handoff accepts only the Stage audience and expires',async t=>{
  let clock=estimateDate;
  const key=Buffer.alloc(32,2);
  const env={RENDER_SERVICE_ID:STAGE_SERVICE,RENDER_EXTERNAL_URL:STAGE_ORIGIN,
    OPSMAP_STAGE_CHARTER_VALIDATION_KEY_B64:key.toString('base64'),
    OPSMAP_STAGE_CHARTER_VALIDATION_UNTIL:new Date(clock+60_000).toISOString()};
  assert.equal(configuredStageCharterValidation({env:{...env,RENDER_EXTERNAL_URL:PRIMARY_ORIGIN},now:()=>clock}),null);
  const setup=configuredStageCharterValidation({env,now:()=>clock});
  const app=express();
  mountCharterOwnerPublish(app,{archive:setup.archive,key:setup.publishKey,audience:STAGE_ORIGIN,now:()=>clock});
  const server=app.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();}));
  const url='http://127.0.0.1:'+server.address().port+CHARTER_OWNER_PUBLISH_ROUTE;
  const body=JSON.stringify({schema:1,rows:currentSheet()});
  const seen=[];
  const send=(audience,clockRun='a'.repeat(64))=>{
    const issuedAt=new Date(clock).toISOString(), bodySha=createHash('sha256').update(body).digest('hex');
    const signature=createHmac('sha256',key).update(JSON.stringify(['opsmap-charter-owner-v1',audience,CHARTER_OWNER_PUBLISH_ROUTE,issuedAt,bodySha,clockRun])).digest('hex');
    return fetch(url,{method:'POST',body,headers:{'content-type':'application/json','x-opsmap-charter-issued-at':issuedAt,
      'x-opsmap-charter-body-sha256':bodySha,'x-opsmap-charter-signature':signature,'x-opsmap-charter-clock-run':clockRun}});
  };
  assert.equal((await send(PRIMARY_ORIGIN)).status,403);
  const first=await send(STAGE_ORIGIN);
  assert.equal(first.status,200);
  seen.push(await first.json());
  assert.equal(seen[0].clockRun,'a'.repeat(64));
  assert.deepEqual(await (await send(STAGE_ORIGIN)).json(),seen[0]);
  assert.equal((await (await send(STAGE_ORIGIN,'b'.repeat(64))).json()).state,'VERIFIED_NOOP');
  assert.equal((await setup.archive.read()).snapshot.rates.length,5);
  clock+=60_001;
  assert.equal(setup.active(),false);
  await assert.rejects(setup.archive.read(),/STAGE_VALIDATION_EXPIRED/);
});

test('verified geography and center control the amount, including special address and older district labels',()=>{
  const estimate=createCharterRateEstimator({snapshot:projectCharterRateSheet(currentSheet(),estimateDate),day:'2026-12-05'});
  assert.equal(estimate('경기도 오산시 테스트로 10','011').amount,123000);
  assert.equal(estimate('충청북도 충주시 테스트로 10','오산센터').amount,203000);
  assert.equal(estimate('충청남도 충주시 테스트로 10','오산센터').amount,null);
  assert.equal(estimate('경기도 오산시 테스트로 10','호남센터').amount,null);
  assert.equal(estimate('대전광역시 유성구 테스트로 10','011').amount,191000);
  assert.equal(estimate('인천 중구 하늘길 25','011').amount,241000);
  assert.equal(estimate('인천 중구 하늘길 251','011').amount,null);
  assert.equal(estimate('인천 중구 테스트로 25','011',{officialLot:'인천 중구 중산동 12-1'}).amount,241000);
  assert.equal(estimate('인천 중구 테스트로 25','011',{officialLot:'인천 중구 신포동 12-1'}).amount,171000);
  assert.equal(estimate('인천 중구 테스트로 25','011',{officialLot:'인천 영종구 중산동 12-1',officialRoad:'인천 제물포구 테스트로 25'}).amount,null);
});

test('only approved, effective 1-ton changes supersede regular rates',()=>{
  const sheet=currentSheet();
  sheet.push(['용차','경기 / 오산','1톤',220000,'2026-12-05','2026-12-05','승인'],
    ['용차','경기 / 오산','1톤',310000,'2026-12-05','','미승인'],
    ['척차','경기 / 오산','1톤',320000,'2026-12-05','','승인'],
    policy('기간 할증','*',10000,{ton:'*',start:'2026-12-05',end:'2026-12-05',approval:'승인'}),
    policy('기간 할증','*',30000,{ton:'*',start:'2026-12-05',end:'2026-12-05',approval:'승인',use:'미사용'}));
  const snapshot=projectCharterRateSheet(sheet,estimateDate);
  const lookup=day=>createCharterRateEstimator({snapshot,day})('경기 오산시 테스트로 10','011');
  assert.equal(lookup('2026-12-04').amount,123000);
  assert.equal(lookup('2026-12-05').amount,233000);
  assert.equal(lookup('2026-12-06').amount,123000);
  sheet.push(['용차','경기 / 오산','1톤',410000,'2026-12-05','2026-12-05','승인']);
  const conflict=projectCharterRateSheet(sheet,estimateDate);
  assert.equal(createCharterRateEstimator({snapshot:conflict,day:'2026-12-05'})('경기 오산시 테스트로 10','011').amount,null);
});

test('the same sheet carries independent center rates and resolves special districts without replacing Osan',()=>{
  const sheet=currentSheet();
  sheet.push(policy('지역 기본','경기 / 광주',155000));
  while(sheet.length<398)sheet.push([]);
  sheet.push(['센터','지역','회당 용차단가','적용 여부','비고'],
    ['영남','경북/울진',277000,'사용'],
    ['영남','대구/대구',181000,'사용'],
    ['영남','대구/군위',221000,'사용'],
    ['영남','경남/창원',141000,'사용'],
    ['영남','경남/마산',142000,'사용'],
    ['영남','경남/진해',143000,'미사용'],
    ['호남','광주/광주',151000,'사용']);
  const snapshot=projectCharterRateSheet(sheet,estimateDate);
  const estimate=createCharterRateEstimator({snapshot});
  assert.equal(estimate('경상북도 울진군 울진읍 테스트로 1','yeongnam').amount,277000);
  assert.equal(estimate('경상북도 울진군 울진읍 테스트로 1','osan').amount,null);
  assert.equal(estimate('대구광역시 군위군 군위읍 테스트로 1','영남').amount,221000);
  assert.equal(estimate('경상남도 창원시 마산회원구 테스트로 1','012').amount,142000);
  assert.equal(estimate('경상남도 창원시 진해구 테스트로 1','012').amount,null);
  assert.equal(estimate('광주광역시 서구 테스트로 1','honam').amount,151000);
  assert.equal(estimate('경기도 광주시 테스트로 1','honam').amount,null);
  assert.equal(estimate('경기도 광주시 테스트로 1','osan').amount,158000);
  assert.equal(estimate('광주광역시 서구 테스트로 1','honam',{officialLot:'경기도 광주시 테스트동 1'}).amount,null);
  sheet.push(['영남','경북/울진',300000,'사용']);
  assert.throws(()=>projectCharterRateSheet(sheet,estimateDate),/CHARTER_RATES_REGIONAL_ROW/);
});

test('a regional sheet update refreshes the cached single-source quote without restarting',async()=>{
  const sheet=currentSheet();
  while(sheet.length<398)sheet.push([]);
  sheet.push(['센터','지역','회당 용차단가','적용 여부','비고'],['호남','전남/장성',110000,'사용']);
  let now=estimateDate,reads=0;
  const read=createCharterRateReader({now:()=>now,readSheet:async()=>{reads++;return sheet;}});
  const quote=async()=>createCharterRateEstimator(await read())('전라남도 장성군 장성읍 테스트로 1','honam').amount;
  assert.deepEqual(await Promise.all([quote(),quote()]),[110000,110000]);
  sheet.at(-1)[2]=115000;
  assert.equal(await quote(),110000);
  now+=300001;
  assert.equal(await quote(),115000);
  assert.equal(reads,2);
});

test('shared protected read refreshes updated rates and preserves the last verified version on failure',async()=>{
  let now=estimateDate, calls=0, values=currentSheet();
  const read=createCharterRateReader({now:()=>now,readSheet:async()=>{calls++;return values;}});
  const app=express();
  const requireStaff=(request,response,next)=>request.get('fixture')==='staff'?next():response.sendStatus(401);
  mountCharterRates(app,{requireStaff,read});
  const server=app.listen(0,'127.0.0.1');
  await once(server,'listening');
  const endpoint='http://127.0.0.1:'+server.address().port+'/api/charter-rates';
  const get=async()=>fetch(endpoint,{headers:{fixture:'staff'}}).then(response=>{
    assert.equal(response.headers.get('cache-control'),'private, no-store');return response.json();
  });
  try {
    assert.equal((await fetch(endpoint)).status,401);
    assert.equal((await fetch(endpoint+'?sheet=other',{headers:{fixture:'staff'}})).status,400);
    assert.equal(calls,0);
    const original=await Promise.all(Array.from({length:6},get));
    assert.equal(calls,1);
    assert.equal(new Set(original.map(result=>result.snapshot.version)).size,1);
    assert.equal(original[0].day,'2026-12-05');
    now+=300001;values=currentSheet();values[1][10]=125000;
    const updated=await get();
    assert.equal(calls,2);
    assert.notEqual(updated.snapshot.version,original[0].snapshot.version);
    now+=300001;values=[['bad source']];
    const previous=await get();
    assert.equal(previous.stale,true);
    assert.equal(previous.snapshot.version,updated.snapshot.version);
    assert.equal(createCharterRateEstimator(previous)('경기 오산시 테스트로 10','011').amount,128000);
    await get();
    assert.equal(calls,3);
  }finally{await new Promise(resolve=>server.close(resolve));}
});

test('Google fetch only requests the one read-only scope and bounded fixed tab',async()=>{
  const {privateKey}=generateKeyPairSync('rsa',{modulusLength:2048,privateKeyEncoding:{type:'pkcs8',format:'pem'},
    publicKeyEncoding:{type:'spki',format:'pem'}});
  const encoded=Buffer.from(JSON.stringify({type:'service_account',client_email:'fixture@example.iam.gserviceaccount.com',private_key:privateKey})).toString('base64');
  const urls=[];
  const rows=await readOsanCharterRateSheet({env:{OPSMAP_CHARTER_GOOGLE_SERVICE_ACCOUNT_JSON_BASE64:encoded,
    OPSMAP_CHARTER_SPREADSHEET_ID:bookId},now:()=>estimateDate,
    fetchImpl:async(url,init)=>{
      urls.push(url);
      assert.equal(init.method,'POST');
      assert.equal(init.redirect,'error');
      if (urls.length===1) {
        const claims=JSON.parse(Buffer.from(init.body.get('assertion').split('.')[1],'base64url'));
        assert.equal(claims.scope,'https://www.googleapis.com/auth/spreadsheets.readonly');
        return Response.json({access_token:'fixture-only'});
      }
      const body=JSON.parse(init.body);
      assert.deepEqual(body.dataFilters,[{gridRange:{sheetId:430004,startRowIndex:1,endRowIndex:500,startColumnIndex:35,endColumnIndex:57}}]);
      return Response.json({spreadsheetId:bookId,valueRanges:[{dataFilters:body.dataFilters,
        valueRange:{range:"'단가설정'!AJ2:BE500",values:currentSheet()}}]});
    }});
  assert.equal(rows.length,currentSheet().length);
  assert.equal(urls.length,2);
});
