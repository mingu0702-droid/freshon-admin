import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import test from 'node:test';
import {createStageFreshonNightDispatchReader} from '../src/stageFreshonNightDispatch.js';

import {collectTodayNightDispatch,collectStageNightDispatchRun,nightDispatchCenters,createNightDispatchOperatingReader} from '../src/stageNightDispatchArchive.js';
import {datesFor} from '../src/shadowCoverage/coverageFiles.js';
const date='2026-11-25';
const previous='2026-11-24';
const fixedTime=Date.parse('2026-11-25T21:15:00.000Z');
const digest=value=>createHash('sha256').update(value).digest('hex');
const row=({day=date,center='011',customer='S1',vehicle='101',amount=11,total=1}={})=>({
  stockDate:day,logCd:center,isSum:false,estCd:customer,confirmCarSeq:vehicle,carSeq:'999',
  totalCnt:total,maechul:amount,baesongCnt:1
});
const subtotal=(amount,count=1)=>({stockDate:'',estCd:'',isSum:false,confirmCarSeq:'소계',
  totalCnt:0,maechul:amount,baesongCnt:count});
const response=records=>Response.json({status:200,data:records});
const create=fetchImpl=>createStageFreshonNightDispatchReader({
  login:async()=>({cookie:'fixture=1'}),fetchImpl,now:()=>fixedTime
});

test('Sunday needs all three same-center range proofs, counts as a day and Monday collects only open scopes',async()=>{
  const saturday='2026-12-12',sunday='2026-12-13',monday='2026-12-14',days=new Map(),calls=[];
  const scopes=d=>nightDispatchCenters.map(centerKey=>({date:d,centerKey,detail:1,state:'VERIFIED',sourceSha256:digest(d+centerKey),rows:[['S9',['101']]]}));
  const archive={readDay:async d=>days.get(d)??(d<=saturday?scopes(d):[]),
    readOperatingBaseline:async()=>datesFor('2026-11-25',90).flatMap(scopes),
    saveDay:async(d,rows)=>{days.set(d,rows);return rows;},
    readCheckpoint:async()=>({checkpoint:{through:saturday,pending:[]}}),saveCheckpoint:async()=>{}};
  const source=create(async(_,o)=>{
    const f=new URLSearchParams(o.body),start=f.get('calStartDate'),center=f.get('logCd');
    calls.push([start,center]);
    return response(start===sunday?[]:[row({center,day:start}),subtotal(11)]);
  });
  await collectTodayNightDispatch({date:sunday,archive,read:source});
  assert.equal(calls.length,6);
  assert.deepEqual(days.get(sunday).map(s=>s.state),Array(3).fill('ZERO_VERIFIED'));
  const projection=async d=>createNightDispatchOperatingReader({archive,now:()=>Date.parse(d+'T06:15:00+09:00')})();
  const sun=await projection(sunday);
  assert.equal(sun.verifiedScopes,270);assert.equal(sun.startDate,'2026-09-15');assert.equal(sun.endDate,sunday);
  assert.deepEqual(sun.rows,[['S9',saturday]]);
  const mondayReader=create(async(_,o)=>response([row({day:monday,center:new URLSearchParams(o.body).get('logCd')}),subtotal(11)]));
  await collectTodayNightDispatch({date:monday,archive,read:mondayReader});
  const run=await collectStageNightDispatchRun({date:sunday,archive,read:async()=>assert.fail('verified Sunday re-read')});
  assert.equal(run.scopes.length,3);
  const mon=await projection(monday);
  assert.equal(mon.verifiedScopes,270);assert.equal(mon.startDate,'2026-09-16');assert.equal(mon.endDate,monday);
  assert.equal(mon.rows.find(([c])=>c==='S1')[1],monday);
});
test('Sunday permits a real assigned center, never infers zero after an error, retries only failed scopes',async()=>{
  const day='2026-12-13',calls=[],reports=[],writes=[];
  const archive={readDay:async d=>d===day?[]:nightDispatchCenters.map(centerKey=>({centerKey,date:d,state:'VERIFIED',detail:1})),
    saveDay:async(_,data)=>{writes.push(data);return data;}};
  const source=create(async(_,o)=>{
    const f=new URLSearchParams(o.body),start=f.get('calStartDate'),center=f.get('logCd');
    calls.push(center);
    if(center==='013'&&calls.filter(c=>c==='013').length===1)throw Error('network');
    return response(start===day&&center!=='011'?[]:[row({center,day:start}),subtotal(11)]);
  });
  await collectTodayNightDispatch({date:day,archive,read:source,recheckMs:1,onCenter:e=>reports.push(e)});
  assert.deepEqual(calls,['011','012','012','013','013','013']);
  assert.equal(reports.filter(e=>e.state==='SOURCE_UNAVAILABLE').length,1);
  assert.deepEqual(writes[0].map(s=>s.state),['VERIFIED','ZERO_VERIFIED','ZERO_VERIFIED']);
  for(const read of [create(async()=>response([])),create(async()=>{throw Error('network')}),create(async(_,o)=>response([row({day,center:new URLSearchParams(o.body).get('logCd'),vehicle:''}),subtotal(11)]))]){
    await collectTodayNightDispatch({date:day,archive,read});
  }
  assert.equal(writes.length,1);
});

test('Monday closes a missing Sunday with six requests and commits the checkpoint only after verified readback',async()=>{
  const day='2026-12-13',prev='2026-12-12',pending=[],calls=[],stored=new Map();
  const archive={readDay:async d=>d===prev?nightDispatchCenters.map(centerKey=>({date:d,centerKey,state:'VERIFIED',detail:1})):
      [...stored.values()],readCheckpoint:async()=>({checkpoint:{through:prev,pending:[]}}),
    saveDay:async(d,[item])=>{assert.equal(d,day);stored.set(item.centerKey,item);return [...stored.values()]},
    saveCheckpoint:async(through,left)=>pending.push([through,left.length])};
  const read=create(async(_,o)=>{
    const f=new URLSearchParams(o.body),start=f.get('calStartDate'),center=f.get('logCd');
    calls.push(center);
    return response(start===day?[]:[row({day:prev,center}),subtotal(11)]);
  });
  const run=await collectStageNightDispatchRun({date:day,archive,read,durableScopes:true});
  assert.equal(calls.length,6);assert.equal(stored.size,3);assert.equal(pending.length,0);
  assert.equal(run.scopes.every(s=>s.state==='ZERO_VERIFIED'),true);
  await run.saveProgress();assert.deepEqual(pending,[[day,0]]);
});
test('all centers reuse one login and request only the exact official night scope',async()=>{
  let loginCount=0, active=0, peak=0;
  const query=[];
  const read=createStageFreshonNightDispatchReader({
    login:async({signal})=>{
      assert.equal(signal.aborted,false);
      loginCount++;
      return {cookie:'fixture=1'};
    },
    fetchImpl:async(url,options)=>{
      assert.equal(url,'https://mis.freshon.co.kr/bo/wm/dispatch/baecha_list');
      assert.equal(options.method,'POST');
      assert.equal(options.redirect,'error');
      assert.equal(options.headers.Cookie,'fixture=1');
      const form=new URLSearchParams(options.body);
      for (const [key,value] of Object.entries({
        calStartDate:date,calEndDate:date,baecha:'2',shipGbn:'1',size:'3000',page:'0',isPaging:'true',
        isCount:'true',sort:'stock_date,ASC',excelFileNm:'baecha_list'
      })) assert.equal(form.get(key),value);
      const center=form.get('logCd');
      query.push(center);
      peak=Math.max(peak,++active);
      await new Promise(resolve=>setImmediate(resolve));
      active--;
      return response([row({center}),subtotal(11)]);
    },
    now:()=>fixedTime
  });
  const results=await Promise.all(['osan','yeongnam','honam'].map(center=>read(date,center)));
  assert.deepEqual(query,['011','012','013']);
  assert.equal(loginCount,1);
  assert.equal(peak,1);
  assert.equal(results[0].detail,1);
  assert.deepEqual(results[0],{
    state:'VERIFIED',date,centerKey:'osan',observedAt:new Date(fixedTime).toISOString(),
    sourceSha256:digest(JSON.stringify({status:200,data:[row(),subtotal(11)]})),
    rows:[{customerCode:'S1',vehicles:['101']}]
  });
});

test('repeated source detail is counted and the projection deduplicates code and assigned routes',async()=>{
  const duplicate=row({total:4});
  const records=[duplicate,{...duplicate},subtotal(22,2),row({vehicle:'208호차',total:4}),subtotal(11),
    row({customer:'S2',vehicle:'',total:4}),subtotal(11)];
  const result=await create(async()=>response(records))(date,'osan');
  assert.equal(result.detail,4);
  assert.deepEqual(result.rows,[
    {customerCode:'S1',vehicles:['101','208']},
    {customerCode:'S2',vehicles:['미배정']}
  ]);
});

test('exact blank only verifies when the two-day range agrees with known neighbor detail',async()=>{
  const calls=[];
  const supported={date:previous,centerKey:'osan',detail:2};
  const dayRow=row({day:previous,total:2});
  const read=create(async(_url,options)=>{
    const form=new URLSearchParams(options.body);
    const start=form.get('calStartDate'),end=form.get('calEndDate');
    calls.push([start,end]);
    return start===end?response([]):response([dayRow,{...dayRow},subtotal(22,2)]);
  });
  assert.equal(await read(date,'osan'),null);
  const result=await read(date,'osan',{neighbor:supported});
  assert.deepEqual(calls,[[date,date],[date,date],[previous,date]]);
  assert.equal(result.state,'ZERO_VERIFIED');
  assert.equal(result.detail,0);
  assert.deepEqual(result.rows,[]);
  assert.match(result.sourceSha256,/^[a-f0-9]{64}$/);

  assert.equal(await read(date,'osan',{neighbor:{...supported,detail:3}}),null);
  const mixed=create(async(_url,options)=>{
    const form=new URLSearchParams(options.body);
    return form.get('calStartDate')===date?response([]):
      response([dayRow,row({total:2}),subtotal(22,2)]);
  });
  assert.equal(await mixed(date,'osan',{neighbor:supported}),null);
});

test('invalid neighbor scope leaves a blank unverified without another call',async()=>{
  let calls=0;
  const read=create(async()=>{calls++;return response([]);});
  assert.equal(await read(date,'osan',{neighbor:{date:previous,centerKey:'honam',detail:1}}),null);
  assert.equal(await read(date,'osan',{neighbor:{date:'2026-11-19',centerKey:'osan',detail:1}}),null);
  assert.equal(await read(date,'osan',{neighbor:{date:previous,centerKey:'osan',rows:[1]}}),null);
  assert.equal(calls,3);
});

test('truncated, mis-scoped and inconsistent provider results fail closed',async()=>{
  for (const [records,code] of [
    [Array(3000).fill(null),'PAGE'],
    [[row({total:2}),subtotal(11)],'COUNT'],
    [[row(),subtotal(12)],'SUBTOTAL'],
    [[row(),subtotal(11,2)],'SUBTOTAL'],
    [[row({center:'012'}),subtotal(11)],'SCOPE'],
    [[row({day:previous}),subtotal(11)],'SCOPE'],
    [[row(),subtotal(11),row(),subtotal(11)],'DETAIL']
  ]) {
    await assert.rejects(create(async()=>response(records))(date,'osan'),{code:'FRESHON_NIGHT_DISPATCH_'+code});
  }
  const mismatch=create(async()=>Response.json({data:[row(),subtotal(11)],totalCount:2}));
  await assert.rejects(mismatch(date,'osan'),{code:'FRESHON_NIGHT_DISPATCH_COUNT'});
  const contradict=create(async()=>Response.json({data:[],totalCnt:1200}));
  await assert.rejects(contradict(date,'osan'),{code:'FRESHON_NIGHT_DISPATCH_COUNT'});
  const providerFailure=create(async()=>Response.json({data:[],status:503}));
  await assert.rejects(providerFailure(date,'osan'),{code:'FRESHON_NIGHT_DISPATCH_PAGE'});
});

test('HTTP, response size, session and network failures publish only safe reason codes',async()=>{
  for (const [reply,code] of [
    [()=>new Response('private auth failure',{status:403}),'AUTH'],
    [()=>new Response('<html>signed out</html>',{headers:{'content-type':'text/html'}}),'RESPONSE'],
    [()=>new Response('{}',{headers:{'content-type':'application/json','content-length':String(9*1024*1024)}}),'RESPONSE_SIZE'],
    [()=>new Response(';',{headers:{'content-type':'application/json'}}),'RESPONSE'],
    [()=>{throw Error('private network failure');},'TRANSPORT']
  ]) {
    await assert.rejects(create(reply)(date,'osan'),error=>{
      assert.equal(error.message,'FRESHON_NIGHT_DISPATCH_'+code);
      assert.equal(error.cause,undefined);
      return true;
    });
  }
  let calls=0;
  const read=createStageFreshonNightDispatchReader({
    login:async()=>{throw Error('private credentials');},fetchImpl:async()=>{calls++;return response([]);}
  });
  await assert.rejects(read(date,'osan'),{code:'FRESHON_NIGHT_DISPATCH_AUTH'});
  await assert.rejects(read(date,'yeongnam'),{code:'FRESHON_NIGHT_DISPATCH_AUTH'});
  assert.equal(calls,0);
});

test('batch deadline and finite request budget prevent follow-up source calls',async()=>{
  let calls=0;
  const blocked=createStageFreshonNightDispatchReader({
    deadlineMs:12,login:async()=>({cookie:'fixture=1'}),
    fetchImpl:async()=>{calls++;return new Promise(()=>{});}
  });
  // AbortSignal.timeout uses an unref'ed timer.
  const keepAlive=setTimeout(()=>{},100);
  try {
    await assert.rejects(blocked(date,'osan'),{code:'FRESHON_NIGHT_DISPATCH_TIMEOUT'});
    await assert.rejects(blocked(date,'yeongnam'),{code:'FRESHON_NIGHT_DISPATCH_TIMEOUT'});
    assert.equal(calls,1);
  } finally {clearTimeout(keepAlive);}
  const capped=create(async()=>response([]));
  for (let index=0;index<6;index++) assert.equal(await capped(date,'osan'),null);
  await assert.rejects(capped(date,'osan'),{code:'FRESHON_NIGHT_DISPATCH_REQUEST_BUDGET'});
});

test('Osan closed Sunday requires a clean exact query and consistent verified WMS evidence',async()=>{
  const date='2026-12-13',now=()=>Date.parse('2026-12-14T06:22:00+09:00');
  for(const mode of ['ok','failed','conflict','incomplete','positive']){
    const official={date,center:'osan',observedAt:'2026-12-12T12:15:00Z',source:'WMS_CONFIRMED_DISPATCH_OFFICIAL_ROUND',
      sourceComplete:mode!=='incomplete',total:0,deliveryCount:0,vehicles:[]};
    const readWms=async()=>mode==='conflict'?{...official,total:1}:official;
    readWms.coordinateEvidenceVersion=async()=>({version:'a'.repeat(64)+':',read:async()=>({official,freshon:null})});
    const read=createStageFreshonNightDispatchReader({now,readWms,login:async()=>({cookie:'a=b'}),
      fetchImpl:async(_,o)=>mode==='failed'?new Response('',{status:500}):
        response(mode==='positive'&&new URLSearchParams(o.body).get('calStartDate')!==date?
          [row({center:'011',day:date}),subtotal(11)]:[])});
    const call=()=>read(date,'osan',{neighbor:{date:'2026-12-12',centerKey:'osan',detail:2}});
    if(mode==='failed')await assert.rejects(call());
    else assert.equal((await call())?.state,mode==='ok'?'ZERO_VERIFIED':undefined,mode);
  }
});
test('일요일 전날 변경은 같은 센터의 독립 응답이 일치할 때만 인정한다',async()=>{
  const day='2027-01-03',before='2027-01-02',neighbor={date:before,centerKey:'osan',detail:1};
  for(const mode of ['ok','changed','current','auth','blank','missingStatus']){
    const proof=[],calls=[];
    const a=row({day:before,total:2}),b={...a,estCd:'S2'};
    const read=createStageFreshonNightDispatchReader({login:async()=>({cookie:'fixture=1'}),onProof:o=>proof.push(o),
      fetchImpl:async()=>{
        calls.push(1);
        if(calls.length===1)return mode==='missingStatus'?Response.json({data:[]}):response([]);
        if(calls.length===2)return response([a,mode==='current'?{...b,stockDate:day}:b,subtotal(22,2)]);
        if(mode==='auth')return new Response(null,{status:401});
        if(mode==='blank')return response([]);
        return response([mode==='changed'?{...b,estCd:'S3'}:b,a,subtotal(22,2)]);
      }});
    if(mode==='auth')await assert.rejects(read(day,'osan',{neighbor}),{code:'FRESHON_NIGHT_DISPATCH_AUTH'});
    else assert.equal((await read(day,'osan',{neighbor}))?.state,mode==='ok'?'ZERO_VERIFIED':undefined,mode);
    assert.equal(calls.length,['current','missingStatus'].includes(mode)?2:3);
    assert.ok(!JSON.stringify(proof).includes('S2'));
  }
});

test('오산 공식 일요일 무배차는 전체 센터 증빙과 오산 0건이 모두 필요하다',async()=>{
 const {sealedSundayZero}=await import('../src/stageFreshonWmsWorkbookGate.js');
 const day='2027-01-03';
 const scopes=['osan','yeongnam','honam'].map(centerKey=>({date:day,centerKey,state:'ZERO_VERIFIED',detail:0,rows:[]}));
 assert.equal(sealedSundayZero(day,scopes),true);
 assert.equal(sealedSundayZero(day,scopes.slice(1)),false);
 assert.equal(sealedSundayZero('2027-01-04',scopes),false);
 const assigned={state:'VERIFIED',detail:1,rows:[['S1',['101']]]};
 Object.assign(scopes[1],assigned);
 assert.equal(sealedSundayZero(day,scopes),true);
 Object.assign(scopes[0],assigned);
 assert.equal(sealedSundayZero(day,scopes),false);
});
