// Isolated regression checks. Only synthetic responses and in-memory checkpoints.
import test from 'node:test';
import assert from 'node:assert/strict';

import {createStageNationalRegistrationSource} from '../src/stageNationalRegistry.js';
import {STAGE_ORIGIN,STAGE_SERVICE} from '../src/stageScope.js';
const lowerBound='2026-12-11T06:00:00+09:00';
const upperBound='2026-12-12T06:00:00+09:00';
const customer=i=>'S'+(500000+i);
const total=83592;
const scope='011:Y';
const optionCount=(requests,scope)=>requests.filter(r=>r.scope===scope).length;

function simulate({count=4247,offsetShuffle=false,drift='',reverseTies=false}={}){
  const env={RENDER_EXTERNAL_URL:STAGE_ORIGIN,RENDER_SERVICE_ID:STAGE_SERVICE,
    OPSMAP_STAGE_NATIONAL_REGISTRY_APPROVED:'1', FRESHON_COOKIE:'fixture',
    OPSMAP_STAGE_NATIONAL_REGISTRY_CONTRACT_JSON:JSON.stringify({method:'POST',mode:'PAGED',rowsKey:'data',
      totalField:'totalCnt',totalLocation:'FIRST_ROW',centerField:'logCd',activeField:'useYn',
      addressField:'address',updatedAtField:'updateDate'})};
  const calls=[], details=[], checkpoints=[];
  let completePasses=0, shuffleCount=0, mutationCount=0;
  const day=i=>i<16?'2026-12-12':i<count?'2026-12-11':'2026-12-10';
  const operatingCodes=new Set([0,1,16,17,1599,1600,count-1,count].map(customer));
  const row=i=>({estCd:customer(i),estName:'검증용 '+i,address:'가상시 평가로 '+(i+1),logCd:'011',
    useYn:'Y',updateDate:day(i),zipCode:'012-34',totalCnt:String(total)});
  const fetchImpl=async(url,options)=>{
    const q=new URLSearchParams(options.body);
    assert.ok(calls.length<100,'bounded attempts, no unbounded rescan');
    if(url.pathname.endsWith('/getDetailInfoForSOSTCU001Page')){
      const code=q.get('reqEstCd'),i=Number(code?.slice(1))-500000;
      assert.ok(operatingCodes.has(code)&&i<count,'no detail for non-operating or older rows');
      assert.ok(!details.includes(code),'one scoped detail per code');
      details.push(code);
      const time=i===0?'06:00:01':i===17?'05:59:59':i===1||i===16?'06:00:00':'12:30:00';
      const info={...row(i),updateDate:day(i)+'T'+time+'+09:00',address2:''};
      if(drift==='detail'&&i===count-1)info.address='가상시 불일치로 99';
      return Response.json({data:info});
    }
    assert.equal(url.pathname,'/bo/sm/standard/ciList');
    assert.deepEqual(q.getAll('sort'),['update_date,DESC'],'no customer-code scan of the registry');
    assert.equal(q.get('isPaging'),'true');
    const logCd=q.get('logCd'),useYn=q.get('useYn'),key=logCd+':'+useYn;
    const page=Number(q.get('page')),size=Number(q.get('size')),start=page*size;
    assert.ok(Number.isInteger(page)&&page>=0&&Number.isInteger(size)&&size>0&&size<total);
    calls.push({scope:key,page,size,start});
    if(key!==scope){
      assert.ok(['011:N','012:Y','012:N','013:Y','013:N'].includes(key));
      assert.equal(page,0,'no overflow scan of other scopes');
      return Response.json({data:[{...row(count+1),logCd,useYn,totalCnt:'1'}]});
    }
    assert.ok(start<total,'no request past source total');
    const n=Math.min(size,total-start);
    const records=Array.from({length:n},(_,j)=>{
      const offset=start+j;
      const i=reverseTies&&completePasses%2&&offset>=16&&offset<count?count-1-(offset-16):offset;
      return row(i);
    });
    if(offsetShuffle&&size>1&&start>=17&&start<count){
      // The source can return a different ordering inside a same-day tie.
      // Produce a duplicate from the preceding page; never corrupt a size-one date probe.
      records[0]=row(16);
      shuffleCount++;
    }
    if(drift==='total'&&calls.length>=2){records[0].totalCnt=String(total+1);mutationCount++;}
    if(drift==='short'&&size>1&&start+n>1600){records.pop();mutationCount++;}
    if(drift==='moving'&&size>1&&completePasses>0){
      for(const r of records)if(r.estCd===customer(count-1)){r.address='가상시 변경로 '+completePasses;mutationCount++;}
    }
    if(size>1&&start<count&&start+n>count)completePasses++;
    return Response.json({data:records});
  };
  const reader=createStageNationalRegistrationSource({env,fetchImpl,allowFullScopeScan:false});
  const windowOptions={lowerBound,upperBound,baseRegistryVersion:'f'.repeat(64),dispatchVersion:'a'.repeat(64),operatingCodes,
    saveCheckpoint:async(snapshot,previous)=>{
      assert.equal(previous,checkpoints.length);
      checkpoints.push(structuredClone(snapshot));
      return true;
    }};
  return {calls,details,checkpoints,operatingCodes,reader,windowOptions,
    summary:()=>({completePasses,shuffleCount,mutationCount}),scan:()=>reader.readUpdatedSince('osan','Y',lowerBound,{operatingCodes}),
    run:()=>reader.readIncrementalWindow(windowOptions)};
}

test('4,247 in-range rows include the final date tie and only operating codes; the next older row is excluded',async()=>{
  const state=simulate(), result=await state.scan();
  const expected=[...state.operatingCodes].filter(c=>c!==customer(4247)).sort();
  const found=result.changes.map(r=>r.customerCode).sort();
  assert.equal(found.length,expected.length);
  assert.deepEqual(found,expected);
  assert.equal(result.changes.find(r=>r.customerCode===customer(4246)).sourceUpdatedAt,'2026-12-11');
  assert.ok(state.calls.every(r=>r.scope===scope));
  assert.equal(state.details.length,0);
  assert.equal(result.boundaryTie,false);
});

test('unstable offsets inside 5,000 rows recover without merging partial pages; details respect both cutoff instants',async()=>{
  const state=simulate({count:5000,offsetShuffle:true,reverseTies:true});
  const result=await state.run();
  assert.equal(result.state,'WAITING_RECONCILIATION');
  assert.deepEqual(result.candidates.map(x=>x.customerCode).sort(),[1,16,1599,1600,4999].map(customer).sort());
  assert.ok(result.candidates.every(x=>x.postalCode==='01234'));
  assert.deepEqual(state.details.slice().sort(),[0,1,16,17,1599,1600,4999].map(customer).sort());
  for(const other of ['011:N','012:Y','012:N','013:Y','013:N'])
    assert.equal(optionCount(state.calls,other),1,other+' is scanned only once');
  assert.equal(state.checkpoints.length,6);
  assert.equal(state.checkpoints[0].completed['osan:Y'].changes.length,5);
  assert.ok(state.calls.some(r=>r.scope===scope&&r.size===1),'date boundary sized independently');
  assert.ok(state.calls.some(r=>r.scope===scope&&r.page===0&&r.size===5001),'full prefix includes just the first older row');
  const before=[state.calls.length,state.details.length];
  const replay=await state.reader.readIncrementalWindow({...state.windowOptions,checkpoint:result.checkpoint});
  assert.deepEqual(replay.candidates,result.candidates);
  assert.deepEqual([state.calls.length,state.details.length],before,'completed scopes resume without touching source');
});

for(const [fault,description] of [['moving','scoped address changes across verification reads'],
    ['short','source silently shortens a large page'],['total','declared total moves'],
    ['detail','same-day detail address conflicts with the list']]){
  test(description+' prevents committing an incomplete scope',async()=>{
    const state=simulate({drift:fault});
    await assert.rejects(state.run(),err=>{
      assert.match(err.code||'',/^NATIONAL_REGISTRY_(?:INCREMENTAL_|CENTER_|SOURCE_SIZE)/);
      if(fault==='detail')assert.equal(err.code,'NATIONAL_REGISTRY_INCREMENTAL_DETAIL_MISMATCH');
      return true;
    });
    if(fault==='moving')assert.ok(state.summary().completePasses>=1,'source crossed the tested cutoff');
    if(fault!=='detail')assert.ok(state.summary().mutationCount>=1,'the injected source fault was actually reached');
    assert.equal(state.checkpoints.length,0,'the failing scope never advances the checkpoint');
    assert.ok(state.calls.every(r=>r.scope===scope));
    assert.ok(state.calls.length<100);
  });
}

// Of 4,247 in-window list rows, 1,062 operating codes have date-only changes
// on the same day. All their details are strictly inside the time fence.
function largeOperatingScope(){
  const fixture=simulate({offsetShuffle:true,reverseTies:true});
  fixture.operatingCodes.clear();
  for(let i=0;i<1062;i++)fixture.operatingCodes.add(customer(20+3*i));
  return fixture;
}

test('1,062 of 4,247 rows resume in 200-detail checkpoints without rereading confirmed codes',async()=>{
  const first=largeOperatingScope(),expected=[...first.operatingCodes];
  const partialSizes=[],scopeCommits=[];
  let durable;
  const saveCheckpoint=async(snapshot,previous)=>{
    assert.equal(previous,scopeCommits.length);
    if(snapshot.pending){
      const {key,checked}=snapshot.pending;
      assert.equal(key,'osan:Y');
      assert.deepEqual(snapshot.completed,{},'an incomplete scope cannot be promoted');
      assert.deepEqual(checked.map(r=>r.customerCode),expected.slice(0,checked.length));
      partialSizes.push(checked.length);
    }else scopeCommits.push(Object.keys(snapshot.completed).length);
    durable=JSON.stringify(snapshot);
    if(snapshot.pending?.checked.length===400)throw new Error('worker stopped after durable write');
    return true;
  };
  await assert.rejects(first.reader.readIncrementalWindow({...first.windowOptions,saveCheckpoint}),
    /worker stopped after durable write/);
  assert.deepEqual(partialSizes,[200,400]);
  assert.equal(first.details.length,400);
  assert.ok(first.calls.every(r=>r.scope===scope));
  const resumed=largeOperatingScope(),checkpoint=JSON.parse(durable),before=durable;
  const result=await resumed.reader.readIncrementalWindow({...resumed.windowOptions,checkpoint,saveCheckpoint});
  assert.equal(JSON.stringify(checkpoint),before,'resume cannot mutate its input checkpoint');
  assert.deepEqual(partialSizes,[200,400,600,800,1000]);
  assert.deepEqual(scopeCommits,[1,2,3,4,5,6]);
  assert.equal(result.detailReads,662);
  assert.deepEqual([...first.details,...resumed.details].sort(),expected);
  assert.deepEqual(result.candidates.map(v=>v.customerCode),expected);
  assert.ok(result.candidates.every(v=>v.postalCode==='01234'&&v.sourceUpdatedAt==='2026-12-11T12:30:00+09:00'));
  assert.equal(result.state,'WAITING_RECONCILIATION');
  assert.equal(result.checkpoint.completed['osan:Y'].changes.length,1062);
  assert.deepEqual(JSON.parse(durable),result.checkpoint);
  assert.equal(Object.hasOwn(result.checkpoint,'pending'),false);
});

test('failed CAS at detail 400 stops immediately and preserves the committed 200-row prefix atomically',async()=>{
  const fixture=largeOperatingScope(),attempts=[];
  let durable,before;
  const saveCheckpoint=async(snapshot,previous)=>{
    assert.equal(previous,0);
    assert.deepEqual(snapshot.completed,{});
    assert.equal(snapshot.pending?.key,'osan:Y');
    const size=snapshot.pending.checked.length;
    attempts.push(size);
    if(size===200){
      durable=snapshot;
      before=JSON.stringify(durable);
      return true;
    }
    return false;
  };
  await assert.rejects(fixture.reader.readIncrementalWindow({...fixture.windowOptions,saveCheckpoint}),
    {code:'NATIONAL_REGISTRY_INCREMENTAL_CHECKPOINT_CONFLICT'});
  assert.deepEqual(attempts,[200,400]);
  assert.equal(JSON.stringify(durable),before);
  assert.deepEqual(durable.completed,{});
  assert.deepEqual(durable.pending.checked.map(r=>r.customerCode),[...fixture.operatingCodes].slice(0,200));
  assert.equal(fixture.details.length,400,'no subsequent detail pair after a failed CAS');
  assert.ok(fixture.calls.every(r=>r.scope===scope),'no later scope or reconciliation');
});


import {PRIMARY_ORIGIN} from '../src/stageScope.js';
import {syncStageNationalRegistry,createStageNationalRegistryReader} from '../src/stageNationalRegistry.js';
test('signed repair keeps archive, checkpoint and last published cursor intact on a rejected object',async()=>{
  let at=Date.parse('2026-12-10T07:42:02.775+09:00'),revision=0,head=null,etag=null,fail=false;
  const objects=new Map(), store={key:Buffer.alloc(32,3),
    async readHead(){return {value:structuredClone(head),sha:etag};},
    async writeHead(v,expected){assert.equal(etag,expected);head=structuredClone(v);etag=(++revision).toString(16).padStart(40,'0')},
    async readObject(id){return objects.get(id)},
    async writeObject(id,value){if(fail)throw Error('NATIONAL_REGISTRY_STORAGE_OBJECT');objects.set(id,value)}};
  const now=()=>at,date=()=>new Date(at+9*3600_000).toISOString().slice(0,10);
  const task=c=>({version:2,date:date(),runId:c.repeat(64),slot:Math.floor(at/3600_000),
    audience:PRIMARY_ORIGIN,origin:'APPS_SCRIPT_TIME_TRIGGER',issuedAt:new Date(at).toISOString()});
  const rows=['osan','yeongnam','honam'].map((centerGroup,i)=>({customerCode:'S1000'+i,
    customerName:'검증',basicAddress:'부천시 검증로 2',centerGroup,lifecycle:'ACTIVE'}));
  await syncStageNationalRegistry({store,now,receipt:task('a'),readCenter:async center=>({
    center,complete:true,total:1,rows:rows.filter(r=>r.centerGroup===center)})});
  const archive=structuredClone(head.current);
  const candidate=(previous,version)=>({state:'SCOPED_COMPARISON_READY',dispatchVersion:version.repeat(64),
    operatingCodes:new Set(previous.map(r=>r.customerCode)),rows:previous,upperBound:new Date(at).toISOString(),
    scanned:4247,pages:20,targetedReads:0,sourceUpdates:1});
  at+=86400_000;
  await syncStageNationalRegistry({store,now,receipt:task('b'),operatingOverlay:true,
    prepareIncremental:async({previous})=>candidate(previous,'a')});
  const last=structuredClone(head.operating);
  at=Date.parse('2026-12-12T06:13:48+09:00');
  const receipt=task('c'),base={store,now,receipt,operatingOverlay:true};
  await assert.rejects(syncStageNationalRegistry({...base,prepareIncremental:async()=>{
    throw Error('NATIONAL_REGISTRY_INCREMENTAL_WINDOW_INCOMPLETE')}}),/WINDOW_INCOMPLETE/);
  const snapshot=structuredClone(head);
  at+=3600_000;
  for(const reject of [true,false]){
    head=structuredClone(snapshot);
    const res=syncStageNationalRegistry({...base,nationalRetry:true,prepareIncremental:async({previous,lowerBound,saveCheckpoint,allowFullScopeScan})=>{
      assert.equal(lowerBound,last.incrementalThrough);assert.equal(allowFullScopeScan,false);
      await saveCheckpoint({upperBound:new Date(at).toISOString(),window:{completed:{}}});
      assert.equal(head.operating.version,last.version);
      fail=reject;
      return candidate(previous.map((r,i)=>i?r:{...r,postalCode:'12345'}),'b');
    }});
    if(reject){
      await assert.rejects(res,/STORAGE_OBJECT/);
      assert.deepEqual(head.operating,last);
      assert.ok(head.attempt.progress);
      assert.equal(head.attempt.state,'FAILED');
    } else {
      assert.equal((await res).state,'PUBLISHED');
      assert.deepEqual(head.previousOperating,last);
      assert.equal(head.operating.incrementalThrough,new Date(at).toISOString());
      const read=await createStageNationalRegistryReader({store,now}).read();
      assert.equal(read.rows.length,3);assert.equal(read.rows[0].postalCode,'12345');
      assert.equal((await syncStageNationalRegistry({...base,nationalRetry:true,prepareIncremental:async()=>assert.fail()})).state,'ALREADY_VERIFIED');
    }
    fail=false;
    assert.deepEqual(head.current,archive);
  }
});

test('a five-digit change count reads bounded pages only up to the boundary, never the archive',async()=>{
  const state=simulate({count:11005});
  const result=await state.scan();
  assert.deepEqual(result.changes.map(r=>r.customerCode).sort(),[0,1,16,17,1599,1600,11004].map(customer));
  assert.ok(state.calls.every(r=>r.size<=1600));
  assert.equal(Math.max(...state.calls.filter(r=>r.size>1).map(r=>r.start)),9600);
});
test('a duplicate across long pages fails closed before any customer detail read',async()=>{
  const state=simulate({count:11005,offsetShuffle:true});
  await assert.rejects(state.run(),{code:'NATIONAL_REGISTRY_INCREMENTAL_SOURCE_CHANGED'});
  assert.equal(state.details.length,0);
  assert.equal(state.checkpoints.length,0);
});
