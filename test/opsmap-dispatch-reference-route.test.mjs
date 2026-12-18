import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { once } from 'node:events';
import { createOpsmapDispatchReferenceReader, mountOpsmapDispatchReference } from '../src/opsmapDispatchReference.js';
import { deliverySourceObservation } from '../src/snapshotRefreshEvidence.js';
import { coordinateAddressHash } from '../src/opsmap-abc/opsmapAutoCoordinates.js';
import {createDispatchReference} from '../public/opsmap/dispatch-reference.mjs';
import { summarizeDispatchPeriod } from '../public/opsmap/dispatch-reference-period.mjs';
import {mountMapStaffEntryGate} from '../src/opsmap-abc/mapStaffEntryGate.js';
import {mountProductionMapApi} from '../src/opsmap-abc/productionMapIntegration.js';
import {createStaffPasswordHash} from '../src/opsmap-abc/mapStaffAuth.js';

const date = '2026-11-21';
const timestamp = date+'T09:00:00.000Z';
const address = 'a'.repeat(64), otherAddress = 'b'.repeat(64);
const tasks = [
  ['id-1','S91001','101','osan',address,'COMPLETED'],
  ['id-2','S91001','101','osan',address,'OPEN'],
  ['id-3','S91002','108','osan',otherAddress,'COMPLETED'],
  ['id-4','S91003',null,'osan',null,'OPEN'],
  ['id-5','S91004','108','osan',null,'CANCELLED'],
  ['id-6','S91005','301','yeongnam',null,'OPEN'],
];
const event = source => [source,'UNKNOWN','NO_INDIVIDUAL_RECORD',null,null,'DELIVERY_TASK_LIST','NO_INDIVIDUAL_RECORD'];
const day = {date,tasks,dispatch:{sources:[['1',1,5,0],['3',1,1,0]],events:tasks.map(row=>event(row[3]==='osan'?'1':'3'))}};
const registry = new Map([['S91001',{name:'검증 매장',addressHash:address,matchHash:address,hasPoint:true,lat:37.1,lng:127.1}],
  ['S91002',{name:'이전한 매장',addressHash:address,hasPoint:true,lat:37.2,lng:127.2}]]);
const publication = {generation:'generation-1',postalGeneration:'postal-1',publishedAt:timestamp,observedAt:()=>timestamp,readDay:async()=>day,registry};
const amounts = async requested => ({date:requested,state:'VERIFIED',observedAt:timestamp,
  vehicles:[{vehicle:'101',amount:12000,routeCode:null,detailState:'UNAVAILABLE'}]});

test('one exact published Osan day keeps separate WMS provenance and exact postal matches',async()=>{
  const read = createOpsmapDispatchReferenceReader({getPublication:()=>publication,readAmounts:amounts,
    readPostcodes:async(codes,generation)=>{
      assert.deepEqual(codes,['S91001']);
      assert.equal(generation,'postal-1');
      return new Map([['S91001','01234']]);
    }});
  const data = await read(date);
  assert.deepEqual(data.route.rows,[{vehicle:'101',customerCode:'S91001',customerName:'검증 매장',postalCode:'01234',lat:37.1,lng:127.1,coordinateVerified:true},
    {vehicle:'108',customerCode:'S91002',customerName:'이전한 매장',postalCode:null,lat:null,lng:null,coordinateVerified:false,
      coordinateReason:'DELIVERY_ADDRESS_UNVERIFIED'}]);
  assert.equal(data.center,'osan');
  assert.equal(data.route.source,'PUBLISHED_DELIVERY_ARCHIVE');
  assert.equal(data.route.unassigned,1);
  assert.deepEqual(data.amounts,await amounts(date));
  assert(!JSON.stringify(data).includes('id-1'));
});

test('a mismatched delivery day or switched generation cannot be compared with WMS',async()=>{
  let published = publication;
  const read = createOpsmapDispatchReferenceReader({getPublication:()=>published,readAmounts:amounts,
    readPostcodes:async()=>{published={...publication,generation:'generation-2'};return new Map();}});
  const result = await read(date);
  assert.equal(result.route.state,'UNAVAILABLE');
  assert.equal(result.amounts.state,'VERIFIED');
  assert.equal((await read('2026-11-22')).route.state,'UNAVAILABLE');

  const wrongDayAmounts = createOpsmapDispatchReferenceReader({getPublication:()=>publication,readAmounts:()=>amounts('2026-11-22'),
    readPostcodes:()=>{throw Error('postal access unavailable');}});
  const split = await wrongDayAmounts(date);
  assert.equal(split.route.state,'VERIFIED');
  assert(split.route.rows.every(row=>row.postalCode===null));
  assert.equal(split.amounts.state,'UNAVAILABLE');
  assert.equal(split.amounts.date,date);
});

test('published historical observations remain partial and include only positively observed Osan vehicles',async()=>{
  const visits = [['visit-1','S91001','101','osan',address],['visit-2','S91005','301','yeongnam',address]];
  let archived = {date,visits};
  const read = createOpsmapDispatchReferenceReader({getPublication:()=>({...publication,readDay:async()=>archived}),readAmounts:amounts});
  const result = await read(date);
  assert.equal(result.route.state,'PARTIAL');
  assert.equal(result.route.unassigned,null);
  assert.equal(result.route.rows.length,1);
  assert.equal(result.route.rows[0].coordinateVerified,true);
  const period=await read.period(date,7);
  const summary=summarizeDispatchPeriod(period,new Set(['101','301']),'completed');
  assert.deepEqual(summary.verified,[]);
  assert.deepEqual(summary.completed,[]);
  assert.deepEqual(summary.partialCompleted,[date]);
  assert.equal(summary.vehicles.get('101').stops,1);
  assert.equal(summary.vehicles.has('301'),false);
  assert.equal(period.dates.at(-1).routes,undefined);
  archived = {...archived,planningOnly:true};
  assert.equal((await read(date)).route.state,'UNAVAILABLE');
});

test('a cold-storage-only archive cannot prove an Osan main-center delivery',async()=>{
  const visited=['id-cold','S91001','101','osan',address];
  const archive={date,visits:[visited],tasks:[[...visited,'COMPLETED']],
    dispatch:{sources:[['2',1,1,0]],events:[event('2')]}};
  const read=createOpsmapDispatchReferenceReader({getPublication:()=>({...publication,readDay:async()=>archive})});
  assert.equal((await read(date)).route.state,'UNAVAILABLE');
  const period=await read.period(date,7);
  assert.equal(period.dates.at(-1).state,'UNAVAILABLE');
  assert.equal(period.dates.at(-1).completed,undefined);
});

test('historical explicit and retained delivery reads keep exact address and route evidence without starting period source reads', async()=>{
  const otherDate='2026-11-18';
  const actualAddress='경기도 오산시 합성로 10';
  const known=new Map([['S91001',{name:'현재 이름',addressHash:coordinateAddressHash(actualAddress),
    hasPoint:true,lat:37.12,lng:127.12}]]);
  const roster={
    date:otherDate,centerScope:'osan',sourceReadState:'STALE_VERIFIED',generatedAt:timestamp,
    sourceObservation:deliverySourceObservation([{deliveryDate:otherDate}],{date:otherDate,pages:1,complete:true,resolveVehicle:()=>true}),
    vehicles:[{vehicle:'177',stops:[{customerCode:'S91001',customerName:'원천 당시 이름',address:actualAddress}]}],
  };
  let retained, sourceReads=0;
  const read=createOpsmapDispatchReferenceReader({getPublication:()=>({...publication,registry:known,dispatchDates:[date]}),
    readAmounts:async()=>null,
    readDated:async day=>{sourceReads++;assert.equal(day,otherDate);return roster;},
    readPostcodes:async()=>new Map([['S91001','06241']]),
    readRetainedDated:day=>day===otherDate?retained:null,retainedDatedDates:()=>retained?[otherDate]:[],
  });
  assert.equal((await read(otherDate)).route.state,'UNAVAILABLE');
  assert.equal(sourceReads,0);
  assert.equal((await read.dated(otherDate)).route.rows[0].vehicle,'177');
  assert.equal(sourceReads,1);
  retained=roster;
  const exact=await read(otherDate);
  assert.equal(exact.route.rows[0].customerName,'원천 당시 이름');
  assert.equal(exact.route.rows[0].postalCode,'06241');
  assert.equal(exact.amounts.state,'UNAVAILABLE');
  assert(!JSON.stringify(exact).includes(actualAddress));
  const period=await read.period(date,7);
  const summary=summarizeDispatchPeriod(period,new Set(['177','101']));
  assert.deepEqual(summary.verified,[otherDate,date]);
  assert.equal(summary.unavailable.length,5);
  assert.equal(summary.vehicles.get('177').trend.length,0);
  assert.equal(sourceReads,1);
});

test('period evidence separates dispatch, completion and an amount-only day without filling gaps', async()=>{
  const amountDay='2026-11-19';
  let sourceReads=0;
  const readAmounts=async requested=>requested===amountDay?await amounts(amountDay):null;
  readAmounts.latest=()=>amounts(amountDay);
  const read=createOpsmapDispatchReferenceReader({getPublication:()=>({...publication,dispatchDates:[date]}),
    readAmounts,readDated:()=>{sourceReads++;},
    readPostcodes:async()=>new Map([['S91001','01234']])});
  const period=await read.period(date,7);
  const result=summarizeDispatchPeriod(period,new Set(['101','108']),'completed');
  assert.deepEqual(result.verified,[date]);
  assert.deepEqual(result.completed,[date]);
  assert.deepEqual(result.wms,[]);
  assert.equal(period.amountWindow.ready,false);
  assert.equal(period.amountWindow.missingDays.length,7);
  assert.deepEqual(result.osanScoped,[date]);
  assert.deepEqual(result.exportScoped,[]);
  assert.equal(result.unavailable.length,6);
  assert.equal(result.areas[0].members.get('101').stops,1);
  assert.deepEqual(result.vehicles.get('101').trend,[]);
  assert.equal(period.dates.find(day=>day.date===amountDay).routes,undefined);
  assert.equal(sourceReads,0);
});

test('the day route requires staff before reads and rechecks staff before sending the projection',async t=>{
  const app = express();
  let current = true, reads = 0;
  mountOpsmapDispatchReference(app,{today:()=>date,
    requireStaff(req,res,next){
      if (!current || req.get('X-Test-Staff')!=='yes') return res.status(401).json({error:'STAFF_LOGIN_REQUIRED'});
      next();
    },
    async read(){
      reads++;
      current = false;
      return {privateTestValue:123};
    }});
  const listener=app.listen(0,'127.0.0.1');
  await once(listener,'listening');
  t.after(()=>new Promise(resolve=>listener.close(resolve)));
  const endpoint='http://127.0.0.1:'+listener.address().port+'/api/map-phase2b/private/dispatch-reference-day';
  assert.equal((await fetch(endpoint+'?date='+date)).status,401);
  const headers={'X-Test-Staff':'yes'};
  for(const query of ['date=2026-02-30','date=2026-11-22','date='+date+'&center=yeongnam','date='+date+'&date='+date]){
    assert.equal((await fetch(endpoint+'?'+query,{headers})).status,400);
  }
  assert.equal(reads,0);
  const revoked = await fetch(endpoint+'?date='+date,{headers});
  assert.equal(revoked.status,401);
  assert.equal(revoked.headers.get('cache-control'),'private, no-store');
  assert.equal(reads,1);
  assert.deepEqual(await revoked.json(),{error:'STAFF_LOGIN_REQUIRED'});
});


test('tomorrow only reads the verified WMS archive and refuses delivery or future period queries',async t=>{
  const current='2026-11-30',tomorrow='2026-12-01';
  let wmsReads=0,otherReads=0,available=true;
  const noDelivery=()=>{otherReads++;return null;};
  const read=createOpsmapDispatchReferenceReader({getPublication:()=>({generation:'fixed',readDay:noDelivery}),
    readAmounts:noDelivery,readDated:noDelivery,readRetainedDated:noDelivery,
    readWmsExport:day=>{
      wmsReads++;
      assert.equal(day,tomorrow);
      return available ? {source:'WMS_CONFIRMED_DISPATCH_FRESHON_JSON',date:tomorrow,center:'osan',
        observedAt:'2026-11-30T12:00:00Z',total:10,deliveryCount:2,vehicles:[{vehicle:'101',amount:10,detailTotal:10,difference:0,
          deliveryCount:1,details:[{customerCode:'S91001',amount:10}]}]} : null;
    },
  });
  const app=express();
  mountOpsmapDispatchReference(app,{read,today:()=>current,requireStaff(req,res,next){
    if(req.get('X-Test-Staff')!=='yes')return res.sendStatus(401);
    next();
  }});
  const listener=app.listen(0,'127.0.0.1');
  await once(listener,'listening');
  t.after(()=>new Promise(resolve=>listener.close(resolve)));
  const url='http://127.0.0.1:'+listener.address().port+'/api/map-phase2b/private/dispatch-reference-';
  const options={headers:{'X-Test-Staff':'yes'}};
  assert.equal((await fetch(url+'day?date='+tomorrow)).status,401);
  assert.equal((await fetch(url+'day?date='+tomorrow+'&source=dated',options)).status,400);
  assert.equal((await fetch(url+'day?date=2026-12-02',options)).status,400);
  assert.equal((await fetch(url+'period?end='+tomorrow+'&days=7',options)).status,400);
  assert.equal(wmsReads,0);
  const answer=await fetch(url+'day?date='+tomorrow,options);
  assert.equal(answer.status,200);
  assert.equal(answer.headers.get('cache-control'),'private, no-store');
  const data=await answer.json();
  assert.equal(data.route.state,'VERIFIED');
  assert.equal(data.route.source,'WMS_CONFIRMED_DISPATCH_FRESHON_JSON');
  // A FreshOn-only archive still confirms dispatch but cannot supply official WMS amounts.
  assert.equal(data.amounts.state,'UNAVAILABLE');
  assert.deepEqual(data.amounts.vehicles,[]);
  assert.equal(createDispatchReference(data,[],tomorrow).sourceTotals,null);
  assert.equal(data.route.rows.length,1);
  const conflicting={...data,amounts:{...data.amounts,sourceTotals:{amount:9,deliveryCount:2}}};
  assert.equal(createDispatchReference(conflicting,[],tomorrow).sourceTotals,null);
  assert.equal(data.route.completedRows,undefined);
  assert.equal(wmsReads,1);
  available=false;
  const absent=await (await fetch(url+'day?date='+tomorrow,options)).json();
  assert.equal(absent.route.state,'UNAVAILABLE');
  assert.equal(absent.amounts.state,'UNAVAILABLE');
  assert.equal(wmsReads,2);
  assert.equal(otherReads,0);
});

test('a stable WMS day reuses the verified projection and refreshes on source or postal changes',async()=>{
  const readyRegistry=new Map([['S91001',{...registry.get('S91001'),center:'osan'}]]);
  let publication={generation:'active-generation',postalGeneration:'postal-1',registry:readyRegistry};
  let posted={source:'WMS_CONFIRMED_DISPATCH_FRESHON_JSON',date,center:'osan',observedAt:timestamp,deliveryCount:1,total:10,
    vehicles:[{vehicle:'101',amount:10,detailTotal:10,difference:0,deliveryCount:1,
      details:[{customerCode:'S91001',amount:10,addressHash:address}]}]};
  let postalReads=0,postalUnavailable=false;
  const read=createOpsmapDispatchReferenceReader({getPublication:()=>publication,readWmsExport:()=>posted,
    readPostcodes:async()=>{
      postalReads++;
      if(postalUnavailable)return null;
      await new Promise(resolve=>setTimeout(resolve,25));
      return new Map([['S91001','01234']]);
    }});
  const readTiming={},joinTiming={},warmTiming={};
  const [first,joined]=await Promise.all([read.day(date,readTiming),read.day(date,joinTiming)]);
  assert.strictEqual(first,joined);
  const warm=await read.day(date,warmTiming);
  assert.strictEqual(first,warm);
  assert.equal(postalReads,1);
  assert.equal(warm.route.rows[0].postalCode,'01234');
  assert(Number.isFinite(readTiming.wmsPostcodes)&&Number.isFinite(readTiming.wmsProject));
  assert(Number.isFinite(joinTiming.wmsModelReuse)&&Number.isFinite(warmTiming.wmsModelReuse));
  assert.equal(warmTiming.wmsPostcodes,undefined);
  publication={...publication,postalGeneration:'postal-2'};
  postalUnavailable=true;
  assert.equal((await read(date)).route.rows[0].postalCode,null);
  postalUnavailable=false;
  assert.equal((await read(date)).route.rows[0].postalCode,'01234');
  assert.equal(postalReads,3);
  posted={...posted,observedAt:date+'T10:00:00Z'};
  assert.equal((await read(date)).route.observedAt,posted.observedAt);
  assert.equal(postalReads,4);
});

test('WMS postal preparation can overlap a map export without reusing stale or failed assignments',async()=>{
  const store={...registry.get('S91001'),center:'osan'};
  let pub={generation:'1',postalGeneration:'a',registry:new Map([['S91001',store]])};
  let starts=0,lookups=0;
  const posted={source:'WMS_CONFIRMED_DISPATCH_FRESHON_JSON',date,center:'osan',observedAt:timestamp,deliveryCount:1,total:10,
    vehicles:[{vehicle:'101',amount:10,detailTotal:10,difference:0,deliveryCount:1,
      details:[{customerCode:'S91001',amount:10,addressHash:address}]}]};
  let ready;
  const read=createOpsmapDispatchReferenceReader({getPublication:()=>pub,readCurrentRegistry:async()=>null,
    readWmsExport:async(_date,_timing,_prior,overlap)=>{
      overlap?.preparePostcodes();
      return posted;
    },
    preparePostcodes:async()=>{starts++;await ready.promise;},
    readPostcodes:async()=>{lookups++;return new Map([['S91001','01234']]);}});
  ready=Promise.withResolvers();
  const a=read.day(date);
  assert.equal(starts,1);
  ready.reject(Error('POSTAL_DATA_UNAVAILABLE'));
  const unavailable=await a;
  assert.equal(unavailable.route.rows[0].postalCode,null);
  assert.equal(unavailable.amounts.sourceTotals.amount,10);
  assert.equal(lookups,0);
  ready=Promise.withResolvers();
  const b=read.day(date);
  await new Promise(resolve=>setImmediate(resolve));
  pub={...pub,postalGeneration:'b'};
  ready.resolve();
  assert.equal((await b).route.projectionFailure,'PROJECTION_PUBLICATION_CHANGED');
  const current=await read.day(date);
  assert.equal(current.route.rows[0].postalCode,'01234');
  assert.strictEqual(await read.day(date),current);
  assert.equal(starts,3);
});

test('the existing map entry gate validates exactly before and after the WMS read',async t=>{
  const app=express();
  let validations=0,authorized=true,reads=0;
  const requireStaff=(_req,res,next)=>{
    validations++;
    return authorized?next():res.status(401).json({error:'STAFF_LOGIN_REQUIRED'});
  };
  mountMapStaffEntryGate(app,requireStaff);
  mountOpsmapDispatchReference(app,{requireStaff,today:()=>date,read:()=>{
    reads++;
    if(reads===2)authorized=false;
    return {date};
  }});
  const listener=app.listen(0,'127.0.0.1');
  await once(listener,'listening');
  t.after(()=>new Promise(resolve=>listener.close(resolve)));
  const endpoint='http://127.0.0.1:'+listener.address().port+'/api/map-phase2b/private/dispatch-reference-day?date='+date;
  assert.deepEqual(await (await fetch(endpoint)).json(),{date});
  assert.equal(validations,2);
  const revoked=await fetch(endpoint);
  assert.equal(revoked.status,401);
  assert.deepEqual(await revoked.json(),{error:'STAFF_LOGIN_REQUIRED'});
  assert.equal(validations,4);
  assert.equal((await fetch(endpoint)).status,401);
  assert.equal(reads,2);
});

test('the full production middleware validates the durable session twice and times WMS reads',async t=>{
  const app=express();
  const origin='https://staff-fixture.test';
  const lease=new Map();
  const validationOptions=[];
  let reads=0,revokeDuringRead=false;
  const password='synthetic-wms-test-password';
  const env={MAP_STAFF_ID:'fixture',MAP_STAFF_PASSWORD_HASH:await createStaffPasswordHash(password),
    MAP_STAFF_SESSION_SECRET:'m'.repeat(43),MAP_STAFF_ORIGIN:origin,OPSMAP_STAGE_VERIFY_ONLY:'1'};
  const read=()=>({date});
  read.day=(_date,timing)=>{
    reads++;
    timing.wmsProject=1;
    if(revokeDuringRead)lease.clear();
    return {date};
  };
  const readOverlaps=async (query,timing)=>{
    reads++;
    timing.overlapPostcodes=2;
    if(revokeDuringRead)lease.clear();
    return query.date;
  };
  mountProductionMapApi(app,{authOptions:{env,sessionStore:{
    async get(key,_fingerprint,options){validationOptions.push(options);return lease.get(key);},
    async set(key,value){lease.set(key,value);}
  }},previewEnabled:()=>true,requireView:(_req,_res,next)=>next(),phase2bKstDate:()=>date,
    callHub:async()=>assert.fail('No external API call is needed'),
    mountPrivateExtensions:({requireStaff})=>mountOpsmapDispatchReference(app,{requireStaff,read,readOverlaps,today:()=>date})});
  const listener=app.listen(0,'127.0.0.1');
  await once(listener,'listening');
  t.after(()=>new Promise(resolve=>listener.close(resolve)));
  const base='http://127.0.0.1:'+listener.address().port+'/api/map-phase2b';
  const login=await fetch(base+'/auth/login',{method:'POST',headers:{origin,'content-type':'application/json'},
    body:JSON.stringify({id:'fixture',password})});
  assert.equal(login.status,200);
  const options={headers:{origin,cookie:login.headers.get('set-cookie').split(';')[0]}};
  const day=base+'/private/dispatch-reference-day?date='+date;
  const overlap=base+'/private/dispatch-reference-overlaps?date='+date;
  const success=await fetch(day,options);
  assert.deepEqual(await success.json(),{date});
  assert.match(success.headers.get('server-timing'),/session;dur=[\d.]+.*wmsProject;dur=1.00/);
  assert.match(success.headers.get('x-app-uptime-ms'),/^\d+$/);
  assert.equal(validationOptions.length,2);
  const candidates=await fetch(overlap,options);
  assert.equal(await candidates.json(),date);
  assert.match(candidates.headers.get('server-timing'),/session;dur=[\d.]+.*overlapPostcodes;dur=2.00/);
  assert.equal(validationOptions.length,4);
  assert(validationOptions.every(value=>value.parallelContents===true && value.parallelValidation===false));
  revokeDuringRead=true;
  const revoked=await fetch(overlap,options);
  assert.equal(revoked.status,401);
  assert.deepEqual(await revoked.json(),{error:'STAFF_LOGIN_REQUIRED'});
  assert.equal(validationOptions.length,6);
  assert.equal((await fetch(day,options)).status,401);
  assert.equal(reads,3);
});

test('검증된 오산 배차일의 우편번호 준비는 색인 조회와 겹치고 동시 요청에서 한 번만 수행한다',async()=>{
  const pub={...publication,dispatchDates:[date],registry:new Map([['S91001',{...registry.get('S91001'),center:'osan'}]])};
  const lookup=Promise.withResolvers(),postal=Promise.withResolvers();
  let starts=0,reads=0;
  const posted={source:'WMS_CONFIRMED_DISPATCH_FRESHON_JSON',date,center:'osan',observedAt:timestamp,deliveryCount:1,total:10,
    vehicles:[{vehicle:'101',amount:10,detailTotal:10,difference:0,deliveryCount:1,
      details:[{customerCode:'S91001',amount:10,addressHash:address}]}]};
  const read=createOpsmapDispatchReferenceReader({getPublication:()=>pub,readCurrentRegistry:async()=>null,
    readWmsExport:async(_date,_timing,_prior,overlap)=>{
      await lookup.promise;
      overlap?.preparePostcodes();
      return posted;
    },
    preparePostcodes:async()=>{starts++;await postal.promise;},
    readPostcodes:async()=>{reads++;return new Map([['S91001','01234']]);}});
  const timing={};
  const first=read.day(date,timing),second=read.day(date);
  assert.equal(starts,1);
  lookup.resolve();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(reads,0);
  postal.resolve();
  const [a,b]=await Promise.all([first,second]);
  assert.equal(starts,1);
  assert.equal(reads,1);
  assert.strictEqual(a,b);
  assert.strictEqual(await read.day(date),a);
  assert.equal(a.amounts.sourceTotals.amount,10);
  assert.equal(a.route.rows[0].postalCode,'01234');
  assert(Number.isFinite(timing.wmsPostalWait)&&Number.isFinite(timing.wmsPostalPrepare));
  assert.equal(starts,1);
});

test('미게시 일자와 보관 검증은 선행 준비하지 않으며 준비 실패 시 보완경로에서 재호출하지 않는다',async()=>{
  const pub={...publication,dispatchDates:[date]};
  let starts=0,reads=0;
  const read=createOpsmapDispatchReferenceReader({getPublication:()=>pub,readCurrentRegistry:async()=>null,
    readWmsExport:async()=>null,preparePostcodes:async()=>{starts++;throw Error('UNAVAILABLE');},
    readPostcodes:async()=>{reads++;return new Map();}});
  await read.day('2026-11-20');
  await read.archiveOnly(date);
  assert.equal(starts,0);
  const fallback=await read.day(date);
  assert.equal(starts,1);
  assert.equal(reads,0);
  assert.equal(fallback.route.rows[0].postalCode,null);
});

test('조회 중 도착한 공식 회차는 보관본만 1회 재검증하고 판본 변경·장애 시 금액을 보류한다',async t=>{
  const app=express(),stamp='2026-11-21T02:00:00.000Z';
  let attempts=0,checks=0,behavior='ready';
  const read=async()=>({date,center:'osan',route:{state:'VERIFIED',source:'WMS_CONFIRMED_DISPATCH_FRESHON_JSON',
    rows:[{vehicle:'101'}],observedAt:'2026-11-21T01:00:00.000Z'},amounts:{state:'VERIFIED',date}});
  read.officialCalendar=()=>new Map([[date,{observedAt:stamp,sha256:behavior==='changed'&&attempts?'b':'a'}]]);
  read.archiveOnly=async()=>{
    attempts++;
    if(behavior==='error')throw Error();
    const meta={state:'VERIFIED',observedAt:stamp,source:'WMS_CONFIRMED_DISPATCH_OFFICIAL_ROUND',roundId:'pair'};
    return {date,center:'osan',route:{...meta,sourceComplete:true,rows:[{vehicle:'102'}]},
      amounts:{...meta,date,vehicles:[{amount:123}],sourceTotals:{amount:123,deliveryCount:1}}};
  };
  mountOpsmapDispatchReference(app,{read,today:()=>date,requireStaff(req,res,next){checks++;next()}});
  const listener=app.listen(0,'127.0.0.1');await once(listener,'listening');
  t.after(()=>new Promise(resolve=>listener.close(resolve)));
  for(behavior of ['ready','changed','error']){
    checks=attempts=0;
    const r=await fetch('http://127.0.0.1:'+listener.address().port+'/api/map-phase2b/private/dispatch-reference-day?date='+date);
    assert.equal(r.status,200);
    const v=await r.json();
    assert.equal(v.amounts.state,behavior==='ready'?'VERIFIED':'UNAVAILABLE');
    assert.equal(v.route.rows[0].vehicle,behavior==='ready'?'102':'101');
    assert.equal(attempts,1);assert.equal(checks,2);
  }
});
