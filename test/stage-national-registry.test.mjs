import test from 'node:test';
import {buildOperatingRegistryOverlay,materializeOperatingRegistryOverlay} from '../src/operatingRegistrationOverlay.js';
import {assertStageNationalRegistryDelta,planDispatchScopedNationalRegistry,publishDispatchScopedRegistryRefresh} from '../src/stageNationalRegistry.js';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createStageNationalRegistrationSource,createStageNationalRegistryReader,readApprovedOsanRegistryRecovery,
  publishVerifiedDispatchRegistryAdditions,readNewConfirmedDispatchRegistrations,scopedNationalRegistryMembership,syncStageNationalRegistry,verifiedNationalRegistryMembership}
  from '../src/stageNationalRegistry.js';
import {customerRegistryAddressHash} from '../src/customerRegistry.js';
import {STAGE_ORIGIN,STAGE_SERVICE} from '../src/stageScope.js';
import {createStageSyncReaders} from '../src/stageVerificationEntry.js';
import {createStageShadowRuntime} from '../src/shadowCoverage/stageArchive.js';

const day=24*60*60_000;
const codes={osan:'S10001',yeongnam:'S10002',honam:'S10003'};
const centerIds={osan:'011',yeongnam:'012',honam:'013'};
const row=(center,overrides={})=>({customerCode:codes[center],customerName:'합성 매장',basicAddress:'경기 합성시 합성로 10',
  centerGroup:center,lifecycle:'ACTIVE',...overrides});

test('the bulk-change guard still rejects overwrites and unscoped additions',()=>{
  const before=Array.from({length:200},(_,i)=>row('osan',{customerCode:'S'+(20000+i)}));
  const admissions=Array.from({length:103},(_,i)=>row('osan',{customerCode:'S'+(30000+i)}));
  const dispatchScopedCodes=new Set(admissions.map(row=>row.customerCode));
  const after=[...before,...admissions];
  assert.throws(()=>assertStageNationalRegistryDelta(before,after),{code:'NATIONAL_REGISTRY_BULK_CHANGE'});
  assert.doesNotThrow(()=>assertStageNationalRegistryDelta(before,after,{dispatchScopedCodes}));
  const overwritten=before.map(r=>({...r,customerName:'변경'}));
  assert.throws(()=>assertStageNationalRegistryDelta(before,[...overwritten,...admissions],{dispatchScopedCodes}),
    {code:'NATIONAL_REGISTRY_BULK_CHANGE'});
});

test('a changed declared total identifies the failed center and page without exposing rows',async()=>{
  const env={RENDER_EXTERNAL_URL:STAGE_ORIGIN,RENDER_SERVICE_ID:STAGE_SERVICE,OPSMAP_STAGE_NATIONAL_REGISTRY_APPROVED:'1',
    FRESHON_COOKIE:'fixture',OPSMAP_STAGE_NATIONAL_REGISTRY_CONTRACT_JSON:JSON.stringify({method:'POST',mode:'PAGED',
      rowsKey:'data',totalField:'totalCnt',totalLocation:'BODY',centerField:'logCd',activeField:'useYn',addressField:'address'})};
  const read=createStageNationalRegistrationSource({env,membership:new Map(),fetchImpl:async(_url,request)=>{
    const page=Number(new URLSearchParams(request.body).get('page'));
    return Response.json({totalCnt:1001+page,data:Array.from({length:page?2:1000},(_,i)=>({
      estCd:'S'+(10000+page*1000+i),logCd:'012',useYn:'Y',address:'합성 주소'}))});
  }});
  await assert.rejects(()=>read('yeongnam'),error=>{
    assert.equal(error.code,'NATIONAL_REGISTRY_CENTER_TOTAL_DRIFT');
    assert.deepEqual(error.registryDiagnostic,{center:'yeongnam',status:'Y',page:2,reason:'TOTAL_CHANGED',
      expectedTotal:1001,reportedTotal:1002,collectedRows:1000,pageRows:2});
    return true;
  });
});

test('Stage can read all three sync stores when its archive token is excluded from the app environment',async()=>{
  const env={RENDER_EXTERNAL_URL:STAGE_ORIGIN,RENDER_SERVICE_ID:STAGE_SERVICE,
    OPSMAP_STAGE_SYNC_REMOTE_APPROVED:'1',OPSMAP_STAGE_NATIONAL_REGISTRY_APPROVED:'1',
    OPSMAP_STAGE_FIXED_MASTER_SYNC_APPROVED:'1',OPSMAP_STAGE_RECENT_OPERATIONS_SYNC_APPROVED:'1',
    OPSMAP_SHADOW_GITHUB_READ_TOKEN:'stage-reader-test',OPSMAP_SHADOW_POSTAL_ASSET_KEY_B64:Buffer.alloc(32,9).toString('base64')};
  assert.equal(createStageShadowRuntime(env).env.OPSMAP_SHADOW_GITHUB_READ_TOKEN,undefined);
  const paths=[];
  const readers=createStageSyncReaders({env,fetchImpl:async(input,options)=>{
    const url=new URL(input);
    assert.equal(url.origin,'https://api.github.com');
    assert.equal(options.method??'GET','GET');
    assert.equal(options.headers.Authorization,'Bearer stage-reader-test');
    if(!url.search)return Response.json({private:true});
    assert.equal(url.searchParams.get('ref'),'stage/opsmap-snapshots');
    paths.push(url.pathname.split('/contents/opsmap-stage/')[1]);
    return new Response(null,{status:404});
  }});
  assert.equal(await readers.recentOperations.read(),null);
  assert.deepEqual(await readers.nationalRegistry.readHead(),{sha:null,value:null});
  assert.equal(await readers.fixedMaster().loadBaseline(),null);
  assert.deepEqual(paths.sort(),['fixed-vehicle-projection-v1.json','recent-operations-v1/current.json','stage-national-registry-v1/head.json']);
  assert.equal(readers.recentOperations.write,undefined);
  assert.equal(readers.nationalRegistry.writeHead,undefined);
  assert.equal(readers.fixedMaster().write,undefined);
});

test('a signed daily candidate preserves missing rows, updates new or revised rows and requires an explicit inactive record',async()=>{
  let tick=Date.parse('2026-11-18T02:00:00Z'), head=null, etag=null, serial=0;
  const commit='a'.repeat(40);
  let commitReads=0;
  const objects=new Map();
  const store={key:Buffer.alloc(32,9),async readHead(){return {value:structuredClone(head),sha:etag};},
    async writeHead(value,expected){assert.equal(expected,etag);head=structuredClone(value);etag=(++serial).toString(16).padStart(40,'0');},
    async readObject(id,ref){
      if(ref!==undefined){
        assert.equal(ref,commit);
        commitReads++;
      }else if(head?.attempt?.state==='RUNNING'&&id!==head.current?.version){
        return null;
      }
      return objects.get(id);
    },
    async writeObject(id,value){assert(!objects.has(id));objects.set(id,value);return commit;}};
  const original=row('yeongnam');
  const location={addressHash:customerRegistryAddressHash(original.basicAddress),lat:35.5,lng:128,kind:'BUILDING'};
  const known={...original,verifiedLocation:location};
  let rows={osan:[row('osan')],yeongnam:[row('yeongnam')],honam:[row('honam')]};
  let broken=null;
  const readCenter=async center=>{
    if(broken==='count'&&center==='honam')throw Object.assign(Error('NATIONAL_REGISTRY_CENTER_TOTAL_DRIFT'),{
      code:'NATIONAL_REGISTRY_CENTER_TOTAL_DRIFT'});
    return {center,rows:rows[center],total:rows[center].length+(broken===center?1:0),complete:true};
  };
  const publish=(id,nationalRetry=false)=>syncStageNationalRegistry({store,receipt:{date:new Date(tick).toISOString().slice(0,10),runId:id.repeat(64)},
    readCenter,readOfficial:async()=>[known],nationalRetry,now:()=>tick});
  const first=await publish('a');
  assert.equal(first.state,'PUBLISHED');
  assert.equal(commitReads,1);
  assert.equal((await publish('b')).state,'ALREADY_VERIFIED');
  const initial=await createStageNationalRegistryReader({store,now:()=>tick}).read();
  assert.equal(initial.rows.find(r=>r.customerCode===codes.yeongnam).verifiedLocation.lat,location.lat);
  assert(!JSON.stringify([...objects.values()]).includes(original.basicAddress));
  tick+=day; broken='honam';
  await assert.rejects(publish('b'),{code:'NATIONAL_REGISTRY_CENTER_INCOMPLETE'});
  assert.equal((await createStageNationalRegistryReader({store,now:()=>tick}).read()).ref.version,first.version);
  assert.equal((await publish('b')).state,'ALREADY_ATTEMPTED');
  assert.equal((await publish('b',true)).state,'ALREADY_ATTEMPTED');
  broken=null;
  rows={osan:[row('osan',{lifecycle:'DELETED'})],yeongnam:[row('yeongnam',{basicAddress:'경기 합성시 새로 20'})],
    honam:[row('honam',{customerCode:'S10004',customerName:'합성 신규'})]};
  const next=await publish('c');
  assert.equal(next.state,'PUBLISHED');
  assert.equal(head.previous.version,first.version);
  const saved=(await createStageNationalRegistryReader({store,now:()=>tick}).read()).rows;
  assert.deepEqual(saved.map(r=>[r.customerCode,r.lifecycle]),[
    ['S10001','DELETED'],['S10002','ACTIVE'],['S10003','ACTIVE'],['S10004','ACTIVE']]);
  assert(!saved[1].verifiedLocation);
  assert.equal(objects.size,2);
  const reference=structuredClone(head.current);
  tick+=day;
  const repeated=await publish('d');
  assert.equal(repeated.state,'VERIFIED_NOOP');
  assert.deepEqual(head.current,reference);
  assert.notEqual(head.lastSuccessAt,reference.checkedAt);
  assert.equal(objects.size,2);
  tick+=day;broken='count';
  await assert.rejects(publish('e'),{code:'NATIONAL_REGISTRY_CENTER_TOTAL_DRIFT'});
  assert.deepEqual(head.current,reference);
  assert.equal((await publish('e')).state,'ALREADY_ATTEMPTED');
  broken=null;
  assert.equal((await publish('e',true)).state,'VERIFIED_NOOP');
  assert.equal(head.attempt.nationalRetry,true);
  assert.deepEqual(head.current,reference);
  assert.equal(objects.size,2);
});

test('only the approved active Osan recovery set enters the scheduled registration membership',async()=>{
  const addressHash=customerRegistryAddressHash(row('osan').basicAddress);
  const recovery=Array.from({length:374},(_,i)=>row('osan',{customerCode:'S'+(20000+i),addressHash}));
  const text=JSON.stringify({schema:1,approval:'FRESHON_OSAN_RECOVERY_20261125',rows:recovery.map(r=>[r.customerCode,addressHash])});
  const digest=createHash('sha256').update(text).digest('hex');
  const env={RENDER_EXTERNAL_URL:STAGE_ORIGIN,RENDER_SERVICE_ID:STAGE_SERVICE,
    OPSMAP_STAGE_NATIONAL_REGISTRY_APPROVED:'1',OPSMAP_OSAN_REGISTRY_RECOVERY_SHA256:digest};
  const readRegistry=async()=>({ref:{version:'a'.repeat(64)},rows:recovery});
  const readManifest=async()=>text;
  const available=await readApprovedOsanRegistryRecovery({env,readRegistry,readManifest});
  assert.equal(available.length,374);
  const extra=Array.from({length:24},(_,i)=>row('osan',{customerCode:'S'+(24000+i),addressHash}));
  const cutover=JSON.stringify({schema:1,approval:'FRESHON_OSAN_CUTOVER_20261125',
    rows:[...recovery,...extra].map(r=>[r.customerCode,addressHash])});
  const cutoverEnv={...env,OPSMAP_OSAN_REGISTRY_RECOVERY_SHA256:createHash('sha256').update(cutover).digest('hex')};
  assert.equal((await readApprovedOsanRegistryRecovery({env:cutoverEnv,readManifest:async()=>cutover,
    readRegistry:async()=>({ref:{version:'a'.repeat(64)},rows:[...recovery,...extra]})})).length,398);
  await assert.rejects(readApprovedOsanRegistryRecovery({env:cutoverEnv,readRegistry,readManifest:async()=>cutover}),/RECOVERY_SCOPE/);
  const original=Object.entries(codes).map(([center,code])=>[code,center,addressHash]);
  const membership=scopedNationalRegistryMembership(original,[],available);
  assert.equal(membership.size,377);
  assert.deepEqual(membership.get(recovery[0].customerCode),{center:'osan',addressHash});
  assert.equal(membership.has('S29999'),false);
  assert.equal(scopedNationalRegistryMembership([...original,available[0]],[],available).size,377);
  await assert.rejects(readApprovedOsanRegistryRecovery({env,readRegistry,readManifest:async()=>text+' '}),/RECOVERY_SCOPE/);
  await assert.rejects(readApprovedOsanRegistryRecovery({env,readManifest,
    readRegistry:async()=>({...await readRegistry(),rows:recovery.slice(1)})}),/RECOVERY_SCOPE/);
  recovery[0].lifecycle='DELETED';recovery[1].addressHash='b'.repeat(64);recovery[2].centerGroup='honam';
  assert.equal((await readApprovedOsanRegistryRecovery({env,readRegistry,readManifest})).length,371);
  assert.deepEqual(await readApprovedOsanRegistryRecovery({env:{}}),[]);
  const held={customerCode:'S29999',legacyVersion:'c'.repeat(64),state:'SOURCE_INACTIVE_UNCONFIRMED'};
  const includingHeld=JSON.stringify({...JSON.parse(text),held});
  const heldEnv={...env,OPSMAP_OSAN_REGISTRY_RECOVERY_SHA256:createHash('sha256').update(includingHeld).digest('hex')};
  const activeOnly=await readApprovedOsanRegistryRecovery({env:heldEnv,readRegistry,readManifest:async()=>includingHeld});
  assert(!activeOnly.some(([code])=>code===held.customerCode));
  const invalid=JSON.stringify({...JSON.parse(text),held:{...held,customerCode:recovery[0].customerCode}});
  const invalidEnv={...env,OPSMAP_OSAN_REGISTRY_RECOVERY_SHA256:createHash('sha256').update(invalid).digest('hex')};
  await assert.rejects(readApprovedOsanRegistryRecovery({env:invalidEnv,readRegistry,readManifest:async()=>invalid}),/RECOVERY_SCOPE/);
});

test('the registration transport reads only the exact FreshOn master, rejects incomplete or unrelated pages and never calls Delivery Admin',async()=>{
  const env={RENDER_EXTERNAL_URL:STAGE_ORIGIN,RENDER_SERVICE_ID:STAGE_SERVICE,OPSMAP_STAGE_NATIONAL_REGISTRY_APPROVED:'1',
    FRESHON_COOKIE:'isolated-fixture-only',OPSMAP_STAGE_NATIONAL_REGISTRY_CONTRACT_JSON:JSON.stringify({method:'POST',mode:'FULL',
      rowsKey:'data',totalField:'totalCnt',totalLocation:'BODY',centerField:'logCd',activeField:'useYn',addressField:'address'})};
  let conflict=false, missingAddress=false;
  const calls=[];
  const source=createStageNationalRegistrationSource({env,fetchImpl:async(url,options)=>{
    assert.equal(url.href,'https://mis.freshon.co.kr/bo/sm/standard/ciList');
    assert.equal(options.method,'POST');
    const {logCd,useYn}=Object.fromEntries(new URLSearchParams(options.body));
    calls.push([logCd,useYn]);
    const item={estCd:codes.yeongnam,estName:'합성 매장',address:'경기 합성시 합성로 10',
      logCd:conflict?centerIds.honam:logCd,useYn};
    if (missingAddress) delete item.address;
    return Response.json(useYn==='Y'?{totalCnt:1,data:[item]}:{totalCnt:0,data:[]});
  }});
  const checked=await source('yeongnam');
  assert.equal(checked.rows[0].centerGroup,'yeongnam');
  assert.deepEqual(calls,[['012','Y'],['012','N']]);
  conflict=true;
  await assert.rejects(source('yeongnam'),{code:'NATIONAL_REGISTRY_SOURCE_SCOPE'});
  conflict=false;
  missingAddress=true;
  await assert.rejects(source('yeongnam'),{code:'NATIONAL_REGISTRY_SOURCE_CONTRACT'});
  await assert.rejects(source('osanColdStorage'),{code:'NATIONAL_REGISTRY_SOURCE_SCOPE'});
});

test('Stage registry accepts only known customer, center and address combinations from the broader active master',async()=>{
  const address=row('osan').basicAddress;
  const current=[['S10001','osan',customerRegistryAddressHash(address)]];
  const regional=[row('yeongnam'),row('honam')];
  const membership=scopedNationalRegistryMembership(current,regional);
  assert.throws(()=>scopedNationalRegistryMembership(current,[row('osan'),...regional]),/SCOPE_UNAVAILABLE/);
  const env={RENDER_EXTERNAL_URL:STAGE_ORIGIN,RENDER_SERVICE_ID:STAGE_SERVICE,OPSMAP_STAGE_NATIONAL_REGISTRY_APPROVED:'1',
    FRESHON_COOKIE:'isolated-fixture-only',OPSMAP_STAGE_NATIONAL_REGISTRY_CONTRACT_JSON:JSON.stringify({method:'POST',mode:'PAGED',
      rowsKey:'data',totalField:'totalCnt',totalLocation:'FIRST_ROW',centerField:'logCdName',activeField:'useYn',addressField:'address'})};
  const incoming=[
    {estCd:'S10001',address},
    {estCd:'S10002',address},
    {estCd:'S99999',address:'경기 합성시 미승인로 31'}
  ];
  const read=createStageNationalRegistrationSource({env,membership,fetchImpl:async(_url,options)=>{
    const query=new URLSearchParams(options.body);
    assert.equal(query.get('useYn'),'Y');
    assert.equal(query.get('logCd'),'011');
    assert.equal(query.get('sort'),'est_cd,ASC');
    return Response.json({data:incoming.map(row=>({...row,estName:'새 이름',useYn:'Y',logCdName:'오산물류센터',totalCnt:3}))});
  }});
  const selected=await read('osan');
  assert.equal(selected.complete,true);
  assert.deepEqual(selected.rows.map(row=>row.customerCode),['S10001']);
  incoming[0].address='경기 합성시 주소변경로 20';
  assert.deepEqual((await read('osan')).rows,[]);
});

test('new registrations need a verified night order and later refreshes preserve existing registry safeguards',async()=>{
  let tick=Date.parse('2026-11-19T02:00:00Z'), head=null, etag=null, revision=0;
  const objects=new Map();
  const store={key:Buffer.alloc(32,9),async readHead(){return {value:structuredClone(head),sha:etag};},
    async writeHead(value,expected){assert.equal(expected,etag);head=structuredClone(value);etag=(++revision).toString(16).padStart(40,'0');},
    async readObject(id){return objects.get(id);},async writeObject(id,value){objects.set(id,value);}};
  const receipt=id=>({date:new Date(tick+9*3600000).toISOString().slice(0,10),runId:id.repeat(64)});
  const location={addressHash:customerRegistryAddressHash(row('osan').basicAddress),lat:37.5,lng:127,kind:'BUILDING'};
  const pending='S10004', added='S10005', unproven='S10006', omitted='S10007', stable='S10008',
    parcel='S10009', noAddress='S10010', retired='S10011', missingClass='S10012', noOrder='S10013';
  const original={
    osan:[row('osan'),row('osan',{customerCode:omitted}),row('osan',{customerCode:retired,lifecycle:'DELETED'})],
    yeongnam:[row('yeongnam'),row('yeongnam',{customerCode:stable})],
    honam:[row('honam'),row('honam',{customerCode:pending})]
  };
  const scoped=new Map(Object.entries(original).flatMap(([center,rows])=>rows.map(r=>[r.customerCode,
    {center,addressHash:customerRegistryAddressHash(r.basicAddress)}])));
  const publish=await syncStageNationalRegistry({store,receipt:receipt('a'),now:()=>tick,
    readCenter:async center=>({center,complete:true,rows:original[center],total:original[center].length}),
    readOfficial:async()=>[{...row('osan'),verifiedLocation:location}]});
  tick+=day;
  const observations={
    osan:[row('osan',{basicAddress:'경기 합성시 새주소로 20'}),row('osan',{customerCode:added}),
      row('osan',{customerCode:unproven,dispatch:'3',dispatchName:'주간 CJ'}),
      row('osan',{customerCode:noAddress,basicAddress:''}),row('osan',{customerCode:retired}),row('osan',{customerCode:noOrder})],
    yeongnam:[row('yeongnam',{customerCode:pending}),row('yeongnam',{customerCode:stable}),
      row('yeongnam',{customerCode:parcel,dispatch:'1',dispatchName:'택배배송'})],
    honam:[row('honam'),row('honam',{customerCode:codes.yeongnam}),
      row('honam',{customerCode:missingClass,dispatch:null,dispatchName:null})]
  };
  const env={RENDER_EXTERNAL_URL:STAGE_ORIGIN,RENDER_SERVICE_ID:STAGE_SERVICE,OPSMAP_STAGE_NATIONAL_REGISTRY_APPROVED:'1',
    FRESHON_COOKIE:'fixture',OPSMAP_STAGE_NATIONAL_REGISTRY_CONTRACT_JSON:JSON.stringify({method:'POST',mode:'PAGED',
      rowsKey:'data',totalField:'totalCnt',totalLocation:'BODY',centerField:'logCd',activeField:'useYn',addressField:'address'})};
  const orderCustomersByCenter=new Map([['osan',new Set([added,unproven,retired,noAddress])],['yeongnam',new Set([parcel])]]);
  const skipRefresh=new Set();
  const prepareSource=async previous=>{
    const selection=verifiedNationalRegistryMembership(scoped,previous,{orderCustomersByCenter,skipRefresh});
    const readCenter=createStageNationalRegistrationSource({env,...selection,fetchImpl:async(url,options)=>{
      assert.equal(url.pathname,'/bo/sm/standard/ciList');
      const query=new URLSearchParams(options.body);
      const center=Object.keys(centerIds).find(key=>centerIds[key]===query.get('logCd'));
      assert.equal(query.get('useYn'),'Y');
      const rows=observations[center];
      return Response.json({totalCnt:rows.length,data:rows.map(r=>({estCd:r.customerCode,estName:r.customerName,address:r.basicAddress,
        logCd:centerIds[center],useYn:'Y',baecha:r.dispatch===undefined?'2':r.dispatch,
        baechaName:r.dispatchName===undefined?'야간배송':r.dispatchName}))});
    }});
    return {...selection,readCenter};
  };
  const run=id=>syncStageNationalRegistry({store,receipt:receipt(id),now:()=>tick,prepareSource,
    confirmCenterMoves:async requested=>new Map(requested.includes(codes.yeongnam)?[[codes.yeongnam,'honam']]:[])});
  const result=await run('b');
  assert.deepEqual(result.changes,{admitted:2,addressChanged:1,centerMoved:1,centerMoveUnconfirmed:1});
  assert.equal(head.previous.version,publish.version);
  const published=async()=>new Map((await createStageNationalRegistryReader({store,now:()=>tick}).read()).rows.map(r=>[r.customerCode,r]));
  let admitted=await published();
  assert.equal(admitted.get(codes.osan).basicAddress,'경기 합성시 새주소로 20');
  assert.equal(admitted.get(codes.osan).verifiedLocation,undefined);
  assert.equal(admitted.get(codes.yeongnam).centerGroup,'honam');
  assert.equal(admitted.get(pending).centerGroup,'honam');
  assert.equal(admitted.get(omitted).lifecycle,'ACTIVE');
  assert.equal(admitted.get(added).lifecycle,'ACTIVE');
  assert.equal(admitted.get(noAddress).basicAddress,'');
  assert.equal(admitted.get(noAddress).verifiedLocation,undefined);
  assert.equal(admitted.get(retired).lifecycle,'DELETED');
  assert(!admitted.has(unproven)&&!admitted.has(parcel)&&!admitted.has(missingClass)&&!admitted.has(noOrder));

  tick+=day;
  observations.osan[1].basicAddress='경기 합성시 등록후이전로 51';
  orderCustomersByCenter.clear();
  skipRefresh.add(codes.honam);
  observations.honam[0].basicAddress='경기 합성시 미발주로 55';
  observations.yeongnam[1].basicAddress='경기 합성시 제외로 99';
  observations.yeongnam[1].dispatch='3';
  observations.yeongnam[1].dispatchName='주간배송';
  const subsequent=await run('c');
  assert.deepEqual(subsequent.changes,{admitted:0,addressChanged:1,centerMoved:0,centerMoveUnconfirmed:1});
  admitted=await published();
  assert.equal(admitted.get(added).basicAddress,'경기 합성시 등록후이전로 51');
  assert.equal(admitted.get(stable).basicAddress,original.yeongnam[1].basicAddress);
  assert.equal(admitted.get(codes.honam).basicAddress,original.honam[0].basicAddress);

  tick+=day;
  observations.honam.push(row('honam',{customerCode:added,dispatch:'1',dispatchName:'택배배송'}));
  await assert.rejects(run('d'),{code:'NATIONAL_REGISTRY_DUPLICATE_CUSTOMER'});
  assert.equal(head.current.version,subsequent.version);
});
test('a registry page validates fragmented JSON through the end of the response',async()=>{
  const sourceRow={estCd:'S10101',estName:'검증 매장',address:'경기 합성시 합성로 20',logCd:'011',useYn:'Y',
    totalCnt:'1',unused:{text:'{ [ ] , } " escaped '+String.fromCharCode(92)+' 한글'}};
  const valid='{"metadata":{"list":[1,"\\uD55C",{"nested":[]}]}, "data":'+JSON.stringify([sourceRow])+' ,"status":200}';
  let payload=valid;
  const env={RENDER_EXTERNAL_URL:STAGE_ORIGIN,RENDER_SERVICE_ID:STAGE_SERVICE,OPSMAP_STAGE_NATIONAL_REGISTRY_APPROVED:'1',
    FRESHON_COOKIE:'isolated-fixture-only',OPSMAP_STAGE_NATIONAL_REGISTRY_CONTRACT_JSON:JSON.stringify({method:'POST',mode:'PAGED',
      rowsKey:'data',totalField:'totalCnt',totalLocation:'FIRST_ROW',centerField:'logCd',activeField:'useYn',addressField:'address'})};
  const membership=new Map([[sourceRow.estCd,{center:'osan',addressHash:customerRegistryAddressHash(sourceRow.address)}]]);
  const read=createStageNationalRegistrationSource({env,membership,fetchImpl:async()=>{
    const input=Buffer.from(payload);
    let offset=0;
    return new Response(new ReadableStream({pull(controller){
      if(offset===input.length)controller.close();
      else controller.enqueue(input.subarray(offset,++offset));
    }}));
  }});
  assert.deepEqual((await read('osan')).rows.map(row=>row.customerCode),[sourceRow.estCd]);
  for(const invalid of [valid.slice(0,-1),valid+' null',valid.slice(0,-1)+',"data":[]}',valid.slice(0,-1)+',}']){
    payload=invalid;
    await assert.rejects(read('osan'),{code:'NATIONAL_REGISTRY_SOURCE_CONTRACT'});
  }
  payload=JSON.stringify([sourceRow]);
  const contract=JSON.parse(env.OPSMAP_STAGE_NATIONAL_REGISTRY_CONTRACT_JSON);
  const unwrapped=createStageNationalRegistrationSource({env:{...env,OPSMAP_STAGE_NATIONAL_REGISTRY_CONTRACT_JSON:
    JSON.stringify({...contract,rowsKey:null,totalField:'length',totalLocation:'BODY'})},membership,
    fetchImpl:async()=>new Response(payload)});
  assert.equal((await unwrapped('osan')).rows.length,1);
});

test('duplicate detection remembers a code that can qualify by order in a later center',async()=>{
  const code='S72101';
  const env={RENDER_EXTERNAL_URL:STAGE_ORIGIN,RENDER_SERVICE_ID:STAGE_SERVICE,OPSMAP_STAGE_NATIONAL_REGISTRY_APPROVED:'1',
    FRESHON_COOKIE:'isolated-fixture-only',OPSMAP_STAGE_NATIONAL_REGISTRY_CONTRACT_JSON:JSON.stringify({method:'POST',mode:'PAGED',
      rowsKey:'data',totalField:'totalCnt',totalLocation:'BODY',centerField:'logCd',activeField:'useYn',addressField:'address'})};
  const read=createStageNationalRegistrationSource({env,membership:new Map(),excludedCustomers:new Set(),
    orderCustomersByCenter:new Map([['yeongnam',new Set([code])]]),skipRefresh:new Set(),
    fetchImpl:async(_url,options)=>{
      const logCd=new URLSearchParams(options.body).get('logCd');
      return Response.json({totalCnt:1,data:[{estCd:code,estName:'검증 매장',address:'경기 합성시 합성로 20',
        logCd,useYn:'Y',baecha:'2',baechaName:'야간배송'}]});
    }});
  assert.deepEqual((await read('osan')).rows,[]);
  await assert.rejects(read('yeongnam'),{code:'NATIONAL_REGISTRY_DUPLICATE_CUSTOMER'});
});

test('same national registry version retains its verified rows and only rereads the head',async()=>{
  let now=Date.parse('2026-11-18T02:00:00Z'),head=null,revision=0,objectReads=0,headReads=0;
  const objects=new Map();
  const etag=()=>revision?revision.toString(16).padStart(40,'0'):null;
  const store={key:Buffer.alloc(32,9),
    async readHead(){headReads++;return {value:structuredClone(head),sha:etag()};},
    async writeHead(value,before){assert.equal(before,etag());head=structuredClone(value);revision++;},
    async readObject(version){objectReads++;return objects.get(version);},
    async writeObject(version,value){objects.set(version,value);}
  };
  await syncStageNationalRegistry({store,now:()=>now,receipt:{runId:'a'.repeat(64),date:'2026-11-18'},
    readCenter:async center=>({center,rows:[row(center)],total:1,complete:true})});
  objectReads=0;headReads=0;
  const reader=createStageNationalRegistryReader({store,now:()=>now});
  const first=await reader.read();
  assert.deepEqual([headReads,objectReads],[1,1]);
  assert.equal(await reader.read(),first);
  now+=60_001;
  head.current.checkedAt=new Date(now).toISOString();head.lastSuccessAt=head.current.checkedAt;revision++;
  const checked=await reader.read();
  assert.equal(checked.ref.checkedAt,head.current.checkedAt);
  assert.equal(checked.rows,first.rows);
  assert.equal(reader.lastVerified(),checked);
  assert.deepEqual([headReads,objectReads],[2,1]);
});

test('collector can recover its abandoned national reservation once and keeps the verified head',async()=>{
  let tick=Date.parse('2026-11-18T02:00:00Z'), head=null, serial=0, etag=null;
  const objects=new Map();
  const store={key:Buffer.alloc(32,9),async readHead(){return {value:structuredClone(head),sha:etag};},
    async writeHead(value,expected){assert.equal(expected,etag);head=structuredClone(value);etag=(++serial).toString(16).padStart(40,'0');},
    async readObject(id){return objects.get(id);},async writeObject(id,value){objects.set(id,value);}};
  const read=async center=>({center,rows:[row(center)],total:1,complete:true});
  const apply=(receipt,readCenter=read,workerRecovery=false)=>syncStageNationalRegistry({store,receipt,readCenter,workerRecovery,now:()=>tick});
  const previous=await apply({date:'2026-11-18',runId:'a'.repeat(64)});
  const run={date:'2026-11-19',runId:'b'.repeat(64)};
  tick+=day;
  const entered=Promise.withResolvers(), resume=Promise.withResolvers();
  const abandoned=apply(run,async center=>{entered.resolve();await resume.promise;return read(center);});
  await entered.promise;
  assert.equal(head.current.version,previous.version);
  assert.equal((await apply(run,()=>assert.fail('an unsigned recovery started a source'))).state,'BUSY');
  tick+=92_000;
  assert.equal((await apply(run,read,true)).state,'VERIFIED_NOOP');
  assert.equal(head.attempt.nationalRetry,true);
  resume.resolve();
  await assert.rejects(abandoned,{code:'NATIONAL_REGISTRY_SUPERSEDED'});
  assert.equal((await apply(run,()=>assert.fail('completed source ran twice'),true)).state,'ALREADY_VERIFIED');
  assert.equal(head.current.version,previous.version);
  assert.equal(objects.size,1);
});

test('the same approved FreshOn registration source supports bounded exact customer reads',async()=>{
  const env={RENDER_EXTERNAL_URL:STAGE_ORIGIN,RENDER_SERVICE_ID:STAGE_SERVICE,OPSMAP_STAGE_NATIONAL_REGISTRY_APPROVED:'1',
    FRESHON_COOKIE:'fixture',OPSMAP_STAGE_NATIONAL_REGISTRY_CONTRACT_JSON:JSON.stringify({method:'POST',mode:'PAGED',
      rowsKey:'data',totalField:'totalCnt',totalLocation:'FIRST_ROW',centerField:'logCd',activeField:'useYn',addressField:'address'})};
  const record={totalCnt:'1',estCd:codes.honam,estName:'합성 매장',address:'전남 합성시 합성로 10',
    logCd:'013',useYn:'Y',updateDate:'2026-12-08T11:00:00+09:00',zipCode:'012-34',phone:'must not be projected'};
  let response=[record],calls=0;
  const read=createStageNationalRegistrationSource({env,fetchImpl:async(url,options)=>{
    calls++;
    const params=new URLSearchParams(options.body);
    assert.equal(url.pathname,'/bo/sm/standard/ciList');
    assert.equal(params.get('estCd'),codes.honam);
    assert.equal(params.get('logCd'),'');
    assert.equal(params.get('useYn'),'');
    assert.equal(params.get('size'),'5');
    return Response.json({data:response});
  }});
  const found=await read.readCustomer(codes.honam);
  assert.deepEqual(found,{...row('honam',{basicAddress:record.address}),addressHash:customerRegistryAddressHash(record.address),
    sourceUpdatedAt:record.updateDate,postalCode:'01234'});
  response=[];
  assert.equal(await read.readCustomer(codes.honam),null);
  response=[{...record,estCd:codes.osan}];
  await assert.rejects(read.readCustomer(codes.honam),{code:'NATIONAL_REGISTRY_TARGET_NOT_EXACT'});
  response=[{...record,totalCnt:'2'}];
  await assert.rejects(read.readCustomer(codes.honam),{code:'NATIONAL_REGISTRY_TARGET_NOT_EXACT'});
  await assert.rejects(read.readCustomer('not-a-code'),{code:'NATIONAL_REGISTRY_SOURCE_SCOPE'});
  assert.equal(calls,4);
});

test('update-window reads expand page zero for equal timestamps and reject duplicates within the result',async()=>{
  const env={RENDER_EXTERNAL_URL:STAGE_ORIGIN,RENDER_SERVICE_ID:STAGE_SERVICE,OPSMAP_STAGE_NATIONAL_REGISTRY_APPROVED:'1',
    FRESHON_COOKIE:'fixture',OPSMAP_STAGE_NATIONAL_REGISTRY_CONTRACT_JSON:JSON.stringify({method:'POST',mode:'PAGED',
      rowsKey:'data',totalField:'totalCnt',totalLocation:'BODY',centerField:'logCd',activeField:'useYn',addressField:'address'})};
  const cutoff='2026-12-08T12:00:00+09:00';
  const raw=(i,updateDate)=>({estCd:'S'+(50000+i),estName:'합성 매장',address:'경기 합성시 합성로 10',
    logCd:'011',useYn:'Y',updateDate,zipCode:'012-34'});
  const first=Array.from({length:100},(_,i)=>raw(i,'2026-12-08 12:00:00'));
  let tail=[raw(100,'2026-12-08 12:00:00'),raw(101,'2026-12-08 11:59:59')];
  const read=createStageNationalRegistrationSource({env,fetchImpl:async(_url,options)=>{
    const params=new URLSearchParams(options.body);
    assert.equal(params.get('sort'),'update_date,DESC');
    assert(['100','400'].includes(params.get('size')));
    assert.equal(params.get('page'),'0');
    assert.equal(params.get('logCd'),'011');
    return Response.json({totalCnt:102,data:params.get('size')==='100'?first:[...first,...tail]});
  }});
  const result=await read.readUpdatedSince('osan','Y',cutoff);
  assert.equal(result.changes.length,101);
  assert.equal(result.changes.at(-1).sourceUpdatedAt,cutoff);
  assert.equal(result.scanned,202);
  assert.equal(result.boundaryTie,false);
  await assert.rejects(read.readUpdatedSince('osan','Y',cutoff,{maxPages:1}),
    {code:'NATIONAL_REGISTRY_INCREMENTAL_WINDOW_INCOMPLETE'});
  tail=[raw(100,'2026-12-08 12:00:01'),tail[1]];
  await assert.rejects(read.readUpdatedSince('osan','Y',cutoff),{code:'NATIONAL_REGISTRY_INCREMENTAL_ORDER_UNVERIFIED'});
  tail=[raw(0,'2026-12-08 12:00:00'),tail[1]];
  await assert.rejects(read.readUpdatedSince('osan','Y',cutoff),{code:'NATIONAL_REGISTRY_INCREMENTAL_ORDER_UNVERIFIED'});
});

test('an incremental checkpoint resumes incomplete center and lifecycle scopes without advancing the publication',async()=>{
  const env={RENDER_EXTERNAL_URL:STAGE_ORIGIN,RENDER_SERVICE_ID:STAGE_SERVICE,OPSMAP_STAGE_NATIONAL_REGISTRY_APPROVED:'1',
    FRESHON_COOKIE:'fixture',OPSMAP_STAGE_NATIONAL_REGISTRY_CONTRACT_JSON:JSON.stringify({method:'POST',mode:'PAGED',
      rowsKey:'data',totalField:'totalCnt',totalLocation:'BODY',centerField:'logCd',activeField:'useYn',addressField:'address'})};
  const requested=[];
  let checkpoint, fail=true, saves=0;
  const values={
    '011:Y':[
      ['S50001','2026-12-08 12:02:00'],
      ['S50003','2026-12-08 12:01:00'],
      ['S50004','2026-12-08 11:59:59']
    ],
    '011:N':[
      ['S50002','2026-12-08 12:00:30']
    ],
    '012:Y':[
      ['S50002','2026-12-08 12:00:55'],
      ['S50003','2026-12-08 12:01:00']
    ],
    '013:N':[
      ['S50005','2026-12-08 12:00:00']
    ]
  };
  // Serve a conflicting equal timestamp for S50003 across different centers.
  values['012:Y'].reverse();
  const read=createStageNationalRegistrationSource({env,fetchImpl:async(_url,options)=>{
    const params=new URLSearchParams(options.body);
    const logCd=params.get('logCd'), useYn=params.get('useYn'), scope=logCd+':'+useYn;
    requested.push(scope);
    if(fail&&scope==='012:Y')throw Error('FIXTURE_INTERRUPTION');
    const rows=(values[scope]??[]).map(([estCd,updateDate])=>({estCd,updateDate,logCd,useYn,estName:'합성 매장',
      address:'경기 합성시 합성로 10',zipCode:'012-34'}));
    return Response.json({totalCnt:rows.length,data:rows});
  }});
  const window={lowerBound:'2026-12-08T12:00:00+09:00',upperBound:'2026-12-08T12:01:00+09:00',
    baseRegistryVersion:'f'.repeat(64),dispatchVersion:'a'.repeat(64),
    operatingCodes:new Set(['S50002','S50003','S50004','S50005']),
    async saveCheckpoint(next,expectedScopes){assert.equal(expectedScopes,saves++);checkpoint=structuredClone(next);return true;}};
  await assert.rejects(read.readIncrementalWindow(window),/FIXTURE_INTERRUPTION/);
  assert.equal(saves,2);
  fail=false;
  const result=await read.readIncrementalWindow({...window,checkpoint});
  assert.deepEqual(requested,['011:Y','011:N','012:Y','012:Y','012:N','013:Y','013:N']);
  assert.equal(result.state,'WAITING_RECONCILIATION');
  assert.deepEqual(result.conflictedCodes,['S50003']);
  assert.deepEqual(result.candidates.map(r=>[r.customerCode,r.centerGroup,r.lifecycle]),
    [['S50002','yeongnam','ACTIVE'],['S50005','honam','DELETED']]);
  await assert.rejects(read.readIncrementalWindow({...window,checkpoint,operatingCodes:new Set(['S50005'])}),
    {code:'NATIONAL_REGISTRY_INCREMENTAL_CHECKPOINT'});
  await assert.rejects(read.readIncrementalWindow({...window,saveCheckpoint:async()=>false}),
    {code:'NATIONAL_REGISTRY_INCREMENTAL_CHECKPOINT_CONFLICT'});
});

test('date-only rows use the scoped customer detail and hold a concurrent source change',async()=>{
  const env={RENDER_EXTERNAL_URL:STAGE_ORIGIN,RENDER_SERVICE_ID:STAGE_SERVICE,OPSMAP_STAGE_NATIONAL_REGISTRY_APPROVED:'1',
    FRESHON_COOKIE:'fixture',OPSMAP_STAGE_NATIONAL_REGISTRY_CONTRACT_JSON:JSON.stringify({method:'POST',mode:'PAGED',
      rowsKey:'data',totalField:'totalCnt',totalLocation:'BODY',centerField:'logCd',activeField:'useYn',addressField:'address'})};
  const address='경기도 오산시 경기대로 123';
  let detailReads=0, updateDate='2026-12-08 12:00:31';
  const read=createStageNationalRegistrationSource({env,fetchImpl:async(url,options)=>{
    const params=new URLSearchParams(options.body);
    if(new URL(url).pathname.endsWith('/getDetailInfoForSOSTCU001Page')){
      detailReads++;
      assert.equal(params.get('reqEstCd'),'S50501');
      return Response.json({data:{estCd:'S50501',logCd:'011',address,zipCode:'181-00',updateDate}});
    }
    const data=params.get('logCd')==='011'&&params.get('useYn')==='Y'?
      [{estCd:'S50501',estName:'합성 매장',logCd:'011',useYn:'Y',address,updateDate:'2026-12-08'}]:[];
    return Response.json({totalCnt:data.length,data});
  }});
  const window={lowerBound:'2026-12-08T12:00:00+09:00',upperBound:'2026-12-08T12:01:00+09:00',
    baseRegistryVersion:'f'.repeat(64),dispatchVersion:'a'.repeat(64),operatingCodes:new Set(['S50501']),
    saveCheckpoint:async()=>true};
  const first=await read.readIncrementalWindow(window);
  assert.equal(detailReads,1);
  assert.equal(first.candidates[0].sourceUpdatedAt,'2026-12-08T12:00:31+09:00');
  assert.equal(first.candidates[0].postalCode,'18100');
  updateDate='2026-12-08 12:01:01';
  const held=await read.readIncrementalWindow(window);
  assert.deepEqual(held.candidates,[]);
  assert.deepEqual(held.checkpoint.completed['osan:Y'].changes,[]);
  const next=await read.readIncrementalWindow({...window,lowerBound:window.upperBound,upperBound:'2026-12-08T12:02:00+09:00'});
  assert.equal(next.candidates[0].sourceUpdatedAt,'2026-12-08T12:01:01+09:00');
});

test('only confirmed-window customers trigger metadata requests and fixed weekdays are compared independently',async()=>{
  const first='경기도 오산시 경기대로 123';
  const second='경기도 오산시 경기대로 125';
  const update='2026-12-08T12:00:00+09:00';
  const row=(customerCode,basicAddress,extra={})=>({
    customerCode,basicAddress,customerName:'합성 매장',centerGroup:'osan',lifecycle:'ACTIVE',sourceUpdatedAt:update,...extra
  });
  const oldPoint={addressHash:customerRegistryAddressHash(first),lat:37.1,lng:127,kind:'BUILDING'};
  const previousRows=[row('S50501',first,{verifiedLocation:oldPoint,postalCode:'18100'}), row('S50502',first), row('S50503',first)];
  const window={state:'WAITING_RECONCILIATION',upperBound:'2026-12-08T12:02:00+09:00',conflictedCodes:[],
    candidates:[row('S50501',second,{postalCode:'18101'}),row('S50503',first,{centerGroup:'honam'}),row('S50502',second)]};
  const requested=[];
  const fixed=weekdays=>({data:[{customerCode:'S50501',baseVehicle:'126',baseVehicleGroup:'osan',
    baseVehicleState:'VERIFIED_MASTER',baseVehicleSource:'FIXED_DISPATCH_PRIMARY',weekdays}]});
  const result=await planDispatchScopedNationalRegistry({dispatch:{complete:true,verifiedScopes:270,version:'c'.repeat(64),endDate:'2026-12-08',
    rows:[['S50501','2026-12-08','777'],['S50503','2026-12-08','999'],['S50504','2026-12-08','300']]},
    previousDispatch:{complete:true,verifiedScopes:270,version:'b'.repeat(64),endDate:'2026-12-07',
      rows:[['S50501','2026-12-06'],['S50502','2026-09-09'],['S50503','2026-12-07']]},
    previousRows,window,currentFixed:fixed({Tue:'126'}),previousFixed:fixed({Mon:'126'}),async readCustomer(code){
      requested.push(code);
      return row(code,first,{postalCode:'18100'});
    }});
  const byCode=new Map(result.rows.map(r=>[r.customerCode,r]));
  assert.deepEqual(requested,['S50504']);
  assert.deepEqual(result.fixedVehicleChanges,[]);
  assert.deepEqual(result.weekdayChanges,['S50501']);
  assert.equal(result.operatingCodes.has('S50502'),false);
  assert.equal(byCode.get('S50502').basicAddress,first);
  assert.equal(byCode.get('S50501').postalCode,'18101');
  assert.equal(byCode.get('S50501').verifiedLocation,undefined);
  assert.equal(byCode.get('S50503').centerGroup,'osan');
  assert.equal(byCode.get('S50504').postalCode,'18100');
  assert.equal(byCode.get('S50504').baseVehicle,undefined);
  assert.deepEqual(result.unresolved,[['S50503','FIXED_MASTER_CENTER_UNCONFIRMED']]);
});

test('re-entering customers with an older update get exact verification and never inherit a previous building point',async()=>{
  const oldAddress='경기도 오산시 경기대로 123';
  const newAddress='경기도 오산시 경기대로 125';
  const oldTime='2026-11-01T10:00:00+09:00';
  const reentryTime='2026-12-05T10:00:00+09:00';
  const customer=(code,extra={})=>row('osan',{customerCode:code,basicAddress:oldAddress,postalCode:'18100',
    sourceUpdatedAt:oldTime,...extra});
  const oldPoint={addressHash:customerRegistryAddressHash(oldAddress),lat:37.1,lng:127,kind:'BUILDING'};
  const known=customer('S50601',{verifiedLocation:oldPoint});
  const departed=customer('S50603',{verifiedLocation:oldPoint});
  const request=[];
  let targetCheckpoint;
  const unavailable=customer('S50604',{verifiedLocation:oldPoint});
  const alreadyVerified=customer('S50605',{verifiedLocation:oldPoint});
  const sameFixed={data:[{customerCode:known.customerCode,baseVehicle:'126',baseVehicleGroup:'osan',
    baseVehicleState:'VERIFIED_MASTER',baseVehicleSource:'FIXED_DISPATCH_PRIMARY',weekdays:{Mon:'126'}}]};
  const args={
    dispatch:{complete:true,verifiedScopes:270,version:'c'.repeat(64),endDate:'2026-12-09',
      rows:[['S50601','2026-12-09'],['S50602','2026-12-09'],['S50604','2026-12-09'],['S50605','2026-12-09']]},
    previousDispatch:{complete:true,verifiedScopes:270,version:'b'.repeat(64),endDate:'2026-12-08',
      rows:[['S50603','2026-09-10']]},
    previousRows:[known,departed,unavailable,alreadyVerified],
    window:{state:'WAITING_RECONCILIATION',upperBound:'2026-12-09T06:20:00+09:00',conflictedCodes:[],
      candidates:[customer('S50602',{sourceUpdatedAt:'2026-12-08T10:00:00+09:00'}),
        customer('S50605',{basicAddress:newAddress,postalCode:'18101',sourceUpdatedAt:'2026-12-08T10:00:00+09:00'})]},
    currentFixed:sameFixed,previousFixed:sameFixed,
    async readCustomer(code){
      request.push(code);
      return code===known.customerCode?customer(code,{basicAddress:newAddress,postalCode:'18101',sourceUpdatedAt:reentryTime}):null;
    },
    async saveTargetCheckpoint(next){targetCheckpoint=next;return true;}
  };
  const result=await planDispatchScopedNationalRegistry(args);
  assert.deepEqual(request,['S50601','S50604']);
  assert.deepEqual(result.fixedVehicleChanges,[]);
  assert.deepEqual(result.weekdayChanges,[]);
  assert.equal(result.state,'NEEDS_REVIEW');
  assert.deepEqual(result.unresolved,[['S50604','FRESHON_CUSTOMER_UNCONFIRMED']]);
  const byCode=new Map(result.rows.map(r=>[r.customerCode,r]));
  assert.equal(byCode.get('S50601').basicAddress,newAddress);
  assert.equal(byCode.get('S50601').postalCode,'18101');
  assert.equal(byCode.get('S50601').verifiedLocation,undefined);
  assert.equal(result.operatingCodes.has('S50603'),false);
  assert.equal(byCode.get('S50603').lifecycle,'ACTIVE');
  assert.deepEqual(byCode.get('S50603').verifiedLocation,oldPoint);
  assert.equal(byCode.get('S50604').basicAddress,oldAddress);
  assert.equal(byCode.get('S50605').postalCode,'18101');
  assert.equal(byCode.get('S50605').verifiedLocation,undefined);
  const resumed=await planDispatchScopedNationalRegistry({...args,targetCheckpoint,
    readCustomer:async()=>assert.fail('a proven checkpoint must not query the same customer')});
  assert.equal(resumed.targetedReads,0);
  assert.deepEqual(resumed.rows,result.rows);
  const retryCodes=[];
  const recovered=await planDispatchScopedNationalRegistry({...args,targetCheckpoint,retryUnresolved:true,
    async readCustomer(code){retryCodes.push(code);return customer(code,{basicAddress:newAddress,postalCode:'18101',sourceUpdatedAt:reentryTime});}});
  assert.deepEqual(retryCodes,['S50604']);
  assert.equal(recovered.state,'SCOPED_COMPARISON_READY');
  await assert.rejects(planDispatchScopedNationalRegistry({...args,previousDispatch:{...args.previousDispatch,complete:false}}),
    {code:'NATIONAL_REGISTRY_PREVIOUS_DISPATCH_SCOPE_UNAVAILABLE'});
  const verified=await planDispatchScopedNationalRegistry({...args,async readCustomer(code){
    return customer(code,{basicAddress:newAddress,postalCode:'18101',sourceUpdatedAt:reentryTime});
  }});
  assert.equal(verified.state,'SCOPED_COMPARISON_READY');
});

test('a tied overflow is verified by customer-code pages for only the affected center and status',async()=>{
  const env={RENDER_EXTERNAL_URL:STAGE_ORIGIN,RENDER_SERVICE_ID:STAGE_SERVICE,OPSMAP_STAGE_NATIONAL_REGISTRY_APPROVED:'1',
    FRESHON_COOKIE:'fixture',OPSMAP_STAGE_NATIONAL_REGISTRY_CONTRACT_JSON:JSON.stringify({method:'POST',mode:'PAGED',
      rowsKey:'data',totalField:'totalCnt',totalLocation:'BODY',centerField:'logCd',activeField:'useYn',addressField:'address'})};
  const ordered=[];let drift=false;
  const source=createStageNationalRegistrationSource({env,fetchImpl:async(_url,opts)=>{
    const query=new URLSearchParams(opts.body),sort=query.get('sort'),page=Number(query.get('page')),size=Number(query.get('size'));
    assert.equal(query.get('logCd'),'011');
    assert.equal(query.get('useYn'),'Y');
    if(sort==='est_cd,ASC')ordered.push(page);
    const offset=sort==='est_cd,ASC'?page*size:0;
    const data=Array.from({length:Math.min(size,1801-offset)},(_,i)=>({estCd:'S'+(100000+offset+i),
      logCd:'011',useYn:'Y',estName:drift&&ordered.length===4&&page===1?'변경':'검증용 매장',
      address:'경기도 오산시 경기대로 10',updateDate:'2026-12-08'}));
    return Response.json({totalCnt:1801,data});
  }});
  const args=['osan','Y','2026-12-08T00:00:00+09:00',{operatingCodes:new Set(['S101800'])}];
  const out=await source.readUpdatedSince(...args);
  assert.deepEqual(out.changes.map(row=>row.customerCode),['S101800']);
  assert.deepEqual(ordered,[0,1,0,1]);
  assert.equal(out.overflow,true);
  ordered.length=0;drift=true;
  await assert.rejects(source.readUpdatedSince(...args),{code:'NATIONAL_REGISTRY_INCREMENTAL_SOURCE_CHANGED'});
});

test('targeted dispatch registration append preserves the signed collection receipt and existing rows',async()=>{
  const time=Date.parse('2026-11-18T04:00:00Z'), now=()=>time;
  let head=null, revision=0;
  const objects=new Map();
  const etag=()=>revision?revision.toString(16).padStart(40,'0'):null;
  const store={key:Buffer.alloc(32,9),async readHead(){return {value:structuredClone(head),sha:etag()};},
    async writeHead(value,before){assert.equal(before,etag());head=structuredClone(value);revision++;},
    async readObject(version){return objects.get(version);},
    async writeObject(version,value){objects.set(version,value);}};
  await syncStageNationalRegistry({store,now,receipt:{runId:'a'.repeat(64),date:'2026-11-18'},
    readCenter:async center=>({center,rows:[row(center)],total:1,complete:true})});
  const initial=structuredClone(head), reader=createStageNationalRegistryReader({store,now});
  const before=(await reader.read()).rows;
  const newRow=row('osan',{customerCode:'S10004',basicAddress:'경기 합성시 합성로 22'});
  newRow.verifiedLocation={addressHash:customerRegistryAddressHash(newRow.basicAddress),lat:37.1,lng:127.1,kind:'BUILDING'};
  const args={store,expectedVersion:head.current.version,additions:[newRow],operatingCodes:new Set(['S10004']),now};
  await assert.rejects(publishVerifiedDispatchRegistryAdditions({...args,operatingCodes:new Set()}),/TARGETED_SCOPE/);
  const preview=await publishVerifiedDispatchRegistryAdditions(args);
  assert.deepEqual(head,initial);
  const applied=await publishVerifiedDispatchRegistryAdditions({...args,publish:true});
  assert.deepEqual(applied,preview);
  assert.deepEqual(head.attempt,initial.attempt);
  assert.equal(head.lastSuccessAt,initial.lastSuccessAt);
  assert.deepEqual(head.previous,initial.current);
  const after=(await createStageNationalRegistryReader({store,now}).read()).rows;
  assert.deepEqual(after.slice(0,3),before);
  assert.deepEqual(after.find(r=>r.customerCode==='S10004').verifiedLocation,newRow.verifiedLocation);
  await assert.rejects(publishVerifiedDispatchRegistryAdditions({...args,publish:true}),/TARGETED_BUSY/);
});
test('only missing customers on an unambiguous confirmed route are looked up by code', async()=>{
  const requested=[];
  const selected=await readNewConfirmedDispatchRegistrations({
    scopes:[
      {state:'VERIFIED',centerKey:'osan',rows:[['S10001',['101']],['S10004',['110']],['S10005',['미배정']],['S10006',['110']]]},
      {state:'VERIFIED',centerKey:'honam',rows:[['S10006',['401']]]},
      {state:'ZERO_VERIFIED',centerKey:'yeongnam',rows:[['S10007',['212']]]}
    ],
    existingCodes:new Set(['S10001']),
    async readCustomer(customerCode){requested.push(customerCode); return row('osan',{customerCode});}
  });
  assert.deepEqual(requested,['S10004']);
  assert.equal(selected[0].customerCode,'S10004');
});

test('exact FreshOn logistics detail captures the logistics address and rejects an unrelated result',async()=>{
  const env={RENDER_EXTERNAL_URL:STAGE_ORIGIN,RENDER_SERVICE_ID:STAGE_SERVICE,OPSMAP_STAGE_NATIONAL_REGISTRY_APPROVED:'1',
    FRESHON_COOKIE:'fixture',OPSMAP_STAGE_NATIONAL_REGISTRY_CONTRACT_JSON:JSON.stringify({method:'POST',mode:'PAGED',
      rowsKey:'data',totalField:'totalCnt',totalLocation:'BODY',centerField:'logCd',activeField:'useYn',addressField:'address'})};
  const code='S10001';
  let returned=code;
  const read=createStageNationalRegistrationSource({env,fetchImpl:async(url,request)=>{
    assert.equal(url.pathname,'/bo/sm/standard/getDetailInfoForSOSTCU001Page');
    assert.equal(request.method,'POST');
    assert.deepEqual([...new URLSearchParams(request.body)],[['reqEstCd',code]]);
    return Response.json({data:{estCd:returned,logCd:'011',address:'경기 합성시 합성로 8 (합성동)',
      address2:'101호',zipCode:'01007',phone:'must not leave the source'}});
  }});
  assert.deepEqual(await read.readCustomerLogistics(code),{customerCode:code,centerGroup:'osan',
    basicAddress:'경기 합성시 합성로 8 (합성동)',postalCode:'01007',sourceUpdatedAt:'',detailAddress:'101호'});
  returned='S10099';
  assert.equal(await read.readCustomerLogistics(code),null);
});

test('a scoped follow-up preserves the original receipt and cannot alter records outside dispatch scope',async()=>{
  const clock=Date.parse('2026-11-18T04:00:00Z');
  let head=null,revision=0;
  const objects=new Map();
  const etag=()=>revision?revision.toString(16).padStart(40,'0'):null;
  const store={key:Buffer.alloc(32,9),async readHead(){return {value:structuredClone(head),sha:etag()};},
    async writeHead(value,before){assert.equal(before,etag());head=structuredClone(value);revision++;},
    async readObject(version){return objects.get(version);},async writeObject(version,value){objects.set(version,value);}};
  await syncStageNationalRegistry({store,now:()=>clock,receipt:{runId:'a'.repeat(64),date:'2026-11-18'},
    readCenter:async center=>({center,rows:[row(center)],total:1,complete:true})});
  const before=structuredClone(head), observed=await createStageNationalRegistryReader({store}).read();
  const added=row('osan',{customerCode:'S10004',postalCode:'12345'});
  const args={store,expectedVersion:before.current.version,expectedSuccessAt:before.lastSuccessAt,now:()=>clock+1000,
    projected:{state:'SCOPED_COMPARISON_READY',operatingCodes:new Set(['S10004']),rows:[...observed.rows,added]}};
  await assert.rejects(publishDispatchScopedRegistryRefresh({...args,projected:{...args.projected,
    rows:[{...observed.rows[0],customerName:'허용 범위 밖 수정'},...observed.rows.slice(1),added]}}),/TARGETED_SCOPE/);
  const outcome=await publishDispatchScopedRegistryRefresh(args);
  assert.equal(outcome.admitted,1);
  assert.deepEqual(head.attempt,before.attempt);
  assert.equal(head.lastSuccessAt,before.lastSuccessAt);
  assert.deepEqual(head.previous,before.current);
  const saved=await createStageNationalRegistryReader({store}).read();
  assert.equal(saved.rows.find(r=>r.customerCode==='S10004').postalCode,'12345');
  await assert.rejects(publishDispatchScopedRegistryRefresh(args),/TARGETED_BUSY/);
});

test('operating overlay retains the exact serialized delta and reader coverage',()=>{
  const baseVersion='a'.repeat(64),dispatchVersion='b'.repeat(64);
  const baseRows=Array.from({length:17883},(_,index)=>row('osan',{customerCode:'S'+(index+1)}));
  const rows=baseRows.map((base,index)=>index%100===0?{...base,lifecycle:'INACTIVE'}:base);
  const additions=Array.from({length:32},(_,index)=>row('honam',{customerCode:'S'+(17884+index)}));
  rows.push(...additions);
  const operatingCodes=new Set([...rows.slice(0,8015),...additions].map(value=>value.customerCode));
  const baseline=new Map(baseRows.map(value=>[value.customerCode,JSON.stringify(value)]));
  const previous={schema:'opsmap-operating-registry-overlay-v1',baseVersion,dispatchVersion,
    rows:rows.filter(value=>operatingCodes.has(value.customerCode)&&JSON.stringify(value)!==baseline.get(value.customerCode))};
  const overlay=buildOperatingRegistryOverlay({baseVersion,dispatchVersion,baseRows,rows,operatingCodes});
  assert.equal(JSON.stringify(overlay),JSON.stringify(previous));
  assert.equal(overlay.rows.length,113);
  const materialized=materializeOperatingRegistryOverlay(overlay,baseRows,{baseVersion,dispatchVersion});
  assert.equal(materialized.length,17915);
  assert.equal(materialized[8100].lifecycle,'ACTIVE');
  assert.equal(materialized[8000].lifecycle,'INACTIVE');
});

test('operating overlay keeps the archive pointer frozen and removes exited changes from the next projection',async()=>{
  let tick=Date.parse('2026-11-19T02:00:00Z'), head=null, etag=null, revision=0;
  const objects=new Map();
  const store={key:Buffer.alloc(32,9),async readHead(){return {value:structuredClone(head),sha:etag};},
    async writeHead(value,expected){assert.equal(expected,etag);head=structuredClone(value);etag=(++revision).toString(16).padStart(40,'0');},
    async readObject(id){return objects.get(id);},async writeObject(id,value){objects.set(id,value);}};
  const receipt=id=>({date:new Date(tick).toISOString().slice(0,10),runId:id.repeat(64)});
  const baseline=await syncStageNationalRegistry({store,receipt:receipt('a'),now:()=>tick,
    readCenter:async center=>({center,complete:true,rows:[row(center)],total:1})});
  const frozen=structuredClone(head.current), frozenSuccess=head.lastSuccessAt;
  tick+=day;
  const code='S10004';
  const write=(id,scope,prepare)=>syncStageNationalRegistry({store,receipt:receipt(id),now:()=>tick,operatingOverlay:true,
    prepareIncremental:async({previous,lowerBound})=>({state:'SCOPED_COMPARISON_READY',rows:prepare(previous),
      operatingCodes:new Set(scope),dispatchVersion:id.repeat(64),upperBound:new Date(tick-1000).toISOString(),
      sourceUpdates:1,scanned:1,pages:1,targetedReads:0})});
  const added=await write('b',[codes.osan,code],previous=>[...previous,row('osan',{customerCode:code})]);
  assert.equal(added.overlay.rows,1);
  assert.deepEqual(head.current,frozen);
  assert.equal(head.lastSuccessAt,frozenSuccess);
  const firstRef=structuredClone(head.operating);
  assert.equal(head.operating.baseVersion,baseline.version);
  assert.equal(head.operating.count,4);
  assert.equal((await createStageNationalRegistryReader({store,now:()=>tick}).read()).rows.length,4);
  tick+=day;
  const exited=await write('c',[codes.osan],previous=>previous);
  assert.equal(exited.overlay.rows,0);
  assert.deepEqual(head.current,frozen);
  assert.deepEqual(head.previousOperating,firstRef);
  assert.ok(objects.has(firstRef.version));
  const active=(await createStageNationalRegistryReader({store,now:()=>tick}).read()).rows;
  assert.equal(active.length,3);
  assert.ok(!active.some(row=>row.customerCode===code));
});

test('an exact timestamp without a postal code reads current scoped logistics detail once',async()=>{
  const address='경기도 오산시 경기대로 123';
  const env={RENDER_EXTERNAL_URL:STAGE_ORIGIN,RENDER_SERVICE_ID:STAGE_SERVICE,OPSMAP_STAGE_NATIONAL_REGISTRY_APPROVED:'1',
    FRESHON_COOKIE:'fixture',OPSMAP_STAGE_NATIONAL_REGISTRY_CONTRACT_JSON:JSON.stringify({method:'POST',mode:'PAGED',
      rowsKey:'data',totalField:'totalCnt',totalLocation:'BODY',centerField:'logCd',activeField:'useYn',addressField:'address'})};
  let detailReads=0, detailAddress=address;
  const source=createStageNationalRegistrationSource({env,fetchImpl:async(url,options)=>{
    const p=new URLSearchParams(options.body);
    if(new URL(url).pathname.endsWith('/getDetailInfoForSOSTCU001Page')){
      detailReads++;
      assert.equal(p.get('reqEstCd'),'S50502');
      return Response.json({data:{estCd:'S50502',logCd:'011',address:detailAddress,zipCode:'181-00',updateDate:'2026-12-08 12:00:31'}});
    }
    const data=p.get('estCd')==='S50502'||p.get('logCd')==='011'&&p.get('useYn')==='Y'?
      [{estCd:'S50502',estName:'합성 매장',logCd:'011',useYn:'Y',address,updateDate:'2026-12-08T12:00:31+09:00'}]:[];
    return Response.json({totalCnt:data.length,data});
  }});
  assert.equal((await source.readScopedCustomer('S50502')).postalCode,'18100');
  assert.equal(detailReads,1);
  const window={lowerBound:'2026-12-08T12:00:00+09:00',upperBound:'2026-12-08T12:01:00+09:00',
    baseRegistryVersion:'f'.repeat(64),dispatchVersion:'a'.repeat(64),operatingCodes:new Set(['S50502']),saveCheckpoint:async()=>true};
  const result=await source.readIncrementalWindow(window);
  assert.equal(result.candidates[0].postalCode,'18100');
  assert.equal(detailReads,2);
  await source.readIncrementalWindow({...window,checkpoint:result.checkpoint});
  assert.equal(detailReads,2);
  detailAddress='경기도 오산시 경기대로 125';
  await assert.rejects(source.readIncrementalWindow(window),{code:'NATIONAL_REGISTRY_INCREMENTAL_DETAIL_MISMATCH'});
});

test('one incremental publication covers new, moved, returning and postcode-only dispatch customers',async()=>{
  const day='2026-12-11';
  const low='2026-12-11T05:59:00+09:00', high='2026-12-11T06:10:00+09:00';
  const newAt='2026-12-11T06:00:00+09:00', oldAt='2026-12-06T17:00:00+09:00';
  const first='경기도 오산시 경기대로 12', second='경기도 오산시 가상길123번길 18-2';
  const make=(customerCode,basicAddress,sourceUpdatedAt,postalCode)=>row('osan',{customerCode,basicAddress,sourceUpdatedAt,postalCode});
  const point={addressHash:customerRegistryAddressHash(first),lat:37.1,lng:127,kind:'BUILDING'};
  const before=[{...make('S50702',first,oldAt,'18100'),verifiedLocation:point},
    {...make('S50703',first,'2026-11-01T00:00:00+09:00','18100'),verifiedLocation:point},
    make('S50704',first,oldAt),make('S50705',first,oldAt,'18100')];
  const sourceRows=[make('S50701',second,newAt,'18101'),make('S50702',second,newAt),make('S50704',first,newAt)];
  const sourceDetails=new Map([
    ['S50702',make('S50702',second,newAt,'18101')],['S50704',make('S50704',first,newAt,'18100')]
  ]);
  const windowArgs={lowerBound:low,upperBound:high,baseRegistryVersion:'a'.repeat(64),dispatchVersion:'b'.repeat(64),
    operatingCodes:new Set(['S50701','S50702','S50703','S50704']),saveCheckpoint:async()=>true};
  const logistics=[];
  const source=createStageNationalRegistrationSource({env:{RENDER_EXTERNAL_URL:STAGE_ORIGIN,RENDER_SERVICE_ID:STAGE_SERVICE,
    OPSMAP_STAGE_NATIONAL_REGISTRY_APPROVED:'1',FRESHON_COOKIE:'fixture',OPSMAP_STAGE_NATIONAL_REGISTRY_CONTRACT_JSON:JSON.stringify({
      method:'POST',mode:'PAGED',rowsKey:'data',totalField:'totalCnt',totalLocation:'BODY',centerField:'logCd',
      activeField:'useYn',addressField:'address'})},fetchImpl:async(url,options)=>{
    const params=new URLSearchParams(options.body);
    if(new URL(url).pathname.endsWith('getDetailInfoForSOSTCU001Page')){
      const code=params.get('reqEstCd'),detail=sourceDetails.get(code);
      logistics.push(code);
      assert.ok(detail);
      return Response.json({data:{estCd:code,logCd:'011',address:detail.basicAddress,zipCode:detail.postalCode,updateDate:detail.sourceUpdatedAt}});
    }
    const data=params.get('logCd')==='011'&&params.get('useYn')==='Y'?
      sourceRows.map(value=>({estCd:value.customerCode,estName:value.customerName,address:value.basicAddress,
        zipCode:value.postalCode,updateDate:value.sourceUpdatedAt,logCd:'011',useYn:'Y'})):[];
    return Response.json({totalCnt:data.length,data});
  }});
  const window=await source.readIncrementalWindow(windowArgs);
  assert.deepEqual(logistics,['S50702','S50704']);
  const currentCodes=[...windowArgs.operatingCodes].map(code=>[code,day]);
  const prevCodes=['S50702','S50704','S50705'].map(code=>[code,'2026-12-10']);
  const cohort=(endDate,version,rows)=>({complete:true,verifiedScopes:270,endDate,version,rows});
  let targetCheckpoint;
  const reads=[];
  const args={dispatch:cohort(day,'b'.repeat(64),currentCodes),previousDispatch:cohort('2026-12-10','c'.repeat(64),prevCodes),
    previousRows:before,window,async readCustomer(code){reads.push(code);return make(code,second,oldAt,'18101');},
    async saveTargetCheckpoint(next){targetCheckpoint=next;return true;}};
  const after=await planDispatchScopedNationalRegistry(args);
  assert.equal(after.state,'SCOPED_COMPARISON_READY');
  assert.deepEqual(reads,['S50703']);
  const codes=new Map(after.rows.map(value=>[value.customerCode,value]));
  assert.equal(codes.get('S50701').postalCode,'18101');
  assert.equal(codes.get('S50702').verifiedLocation,undefined);
  assert.equal(codes.get('S50703').verifiedLocation,undefined);
  assert.equal(codes.get('S50703').postalCode,'18101');
  assert.equal(codes.get('S50704').postalCode,'18100');
  assert.equal(codes.get('S50705').lifecycle,'ACTIVE');
  assert.equal(after.operatingCodes.has('S50705'),false);
  const resumed=await planDispatchScopedNationalRegistry({...args,targetCheckpoint,readCustomer:async()=>assert.fail('already verified')});
  assert.deepEqual(resumed.rows,after.rows);
  const now=Date.parse(high);
  let head=null, revision=0;
  const objects=new Map();
  const etag=()=>revision?revision.toString(16).padStart(40,'0'):null;
  const store={key:Buffer.alloc(32,1),
    async readHead(){return {value:structuredClone(head),sha:etag()};},
    async writeHead(value,expected){assert.equal(expected,etag());head=structuredClone(value);revision++;},
    async readObject(version){return objects.get(version);},async writeObject(version,value){objects.set(version,value);}};
  const outside=['yeongnam','honam'].map(center=>row(center));
  await syncStageNationalRegistry({store,now:()=>now,receipt:{runId:'e'.repeat(64),date:day},readCenter:async center=>{
    const rows=center==='osan'?before:outside.filter(row=>row.centerGroup===center);
    return {center,rows,total:rows.length,complete:true};
  }});
  const result=await publishDispatchScopedRegistryRefresh({store,expectedVersion:head.current.version,
    expectedSuccessAt:head.lastSuccessAt,now:()=>now+1000,projected:{...after,rows:[...after.rows,...outside]}});
  assert.equal(result.admitted,1);
  const saved=await createStageNationalRegistryReader({store}).read();
  assert.equal(saved.rows.find(r=>r.customerCode==='S50703').postalCode,'18101');
  assert.equal(saved.rows.find(r=>r.customerCode==='S50702').verifiedLocation,undefined);
  assert.equal(saved.rows.find(r=>r.customerCode==='S50705').lifecycle,'ACTIVE');
});

test('non-member text excluded only after full page key, order, status and center checks',async()=>{
 const env={RENDER_EXTERNAL_URL:STAGE_ORIGIN,RENDER_SERVICE_ID:STAGE_SERVICE,OPSMAP_STAGE_NATIONAL_REGISTRY_APPROVED:'1',
 FRESHON_COOKIE:'fixture',OPSMAP_STAGE_NATIONAL_REGISTRY_CONTRACT_JSON:JSON.stringify({method:'POST',mode:'PAGED',
 rowsKey:'data',totalField:'totalCnt',totalLocation:'BODY',centerField:'logCd',activeField:'useYn',addressField:'address'})};
 const make=(estCd,estName)=>({estCd,estName,address:'합성로 1',logCd:'011',useYn:'Y',updateDate:'2026-12-18'});
 const data=[make('S1','합성점'),make('S2','https://example.invalid')];
 const scan=(scopeFirst=true,ids=['S1'])=>createStageNationalRegistrationSource({env,scopeFirst,
 fetchImpl:async()=>Response.json({data,totalCnt:data.length})}).readUpdatedSince('osan','Y','2026-12-17T06:00:00+09:00',{operatingCodes:new Set(ids)});
 await assert.rejects(scan(false),{code:'NATIONAL_REGISTRY_ROW_INVALID'});
 assert.deepEqual((await scan()).changes.map(x=>x.customerCode),['S1']);
 await assert.rejects(scan(true,['S1','S2']),{code:'NATIONAL_REGISTRY_ROW_INVALID'});
 data[1].estName='합성상점 비번 [비식별]';
 const clean=await scan(true,['S1','S2']);
 assert.equal(clean.changes[1].customerName,'합성상점');
 assert.equal(JSON.stringify(clean).includes('[비식별]'),false);
 for(const bad of ['비번 [비식별]','합성 출입코드 비번 [비식별]','합성상점 비번호','https://example.invalid 비번']){
   data[1].estName=bad;
   await assert.rejects(scan(true,['S1','S2']),{code:'NATIONAL_REGISTRY_ROW_INVALID'});
 }
 data[1].estName='https://example.invalid';
 data[1].updateDate='2026-12-17';
 await assert.rejects(scan(true,['S1','S2']),{code:'NATIONAL_REGISTRY_ROW_INVALID'});
 data[1].updateDate='2026-12-16';
 assert.deepEqual((await scan(true,['S1','S2'])).changes.map(x=>x.customerCode),['S1']);
 data[1].estCd='S1';
 await assert.rejects(scan(true,['S1','S2']),{code:'NATIONAL_REGISTRY_INCREMENTAL_ORDER_UNVERIFIED'});
 data[1].estCd='invalid';
 await assert.rejects(scan(),{code:'NATIONAL_REGISTRY_ROW_INVALID'});
 data[1].estCd='S2';data[1].logCd='012';
 await assert.rejects(scan());
});

test('future scoped display review checkpoints only safe rows and retries unresolved identities without replaying lists',async()=>{
 const env={RENDER_EXTERNAL_URL:STAGE_ORIGIN,RENDER_SERVICE_ID:STAGE_SERVICE,OPSMAP_STAGE_NATIONAL_REGISTRY_APPROVED:'1',
 FRESHON_COOKIE:'fixture',OPSMAP_STAGE_NATIONAL_REGISTRY_CONTRACT_JSON:JSON.stringify({method:'POST',mode:'PAGED',
 rowsKey:'data',totalField:'totalCnt',totalLocation:'BODY',centerField:'logCd',activeField:'useYn',addressField:'address'})};
 const make=(estCd,estName)=>({estCd,estName,logCd:'011',useYn:'Y',address:'경기도 합성시 합성로 1',zipCode:'18100',updateDate:'2027-01-18 06:05:00'});
 const entries=[make('S1','합성점 비밀번호 [비식별]'),make('S2','   '),make('S3','장'.repeat(201)),make('S4','문자\u0000차단'),
  make('S5','***'),{...make('S6','확인점'),address:'주소 출입코드 [비식별]'},make('S7','정상점'),make('S8','미편입\u0000')];
 let lists=0,failed=true,checkpoint,targetCheckpoint;
 const exact=[];
 const src=createStageNationalRegistrationSource({env,scopeFirst:true,fetchImpl:async(_u,o)=>{
   const params=new URLSearchParams(o.body),code=params.get('estCd');
   if(code){
     exact.push(code);
     return Response.json({data:[code==='S2'&&failed?entries[1]:make(code,'검증점')],totalCnt:1});
   }
   lists++;
   const data=params.get('logCd')==='011'&&params.get('useYn')==='Y'?entries:[];
   return Response.json({data,totalCnt:data.length});
 }});
 const operatingCodes=new Set(entries.slice(0,7).map(r=>r.estCd));
 const opt={lowerBound:'2027-01-18T06:00:00+09:00',upperBound:'2027-01-18T06:10:00+09:00',
   baseRegistryVersion:'f'.repeat(64),dispatchVersion:'b'.repeat(64),operatingCodes,
   async saveCheckpoint(next){checkpoint=structuredClone(next);return true;}};
 const window=await src.readIncrementalWindow(opt);
 assert.equal(lists,6);
 assert.equal(window.candidates.length,2);
 assert.equal(window.candidates[0].customerName,'합성점');
 assert.equal(window.displayReviews.length,5);
 assert.doesNotMatch(JSON.stringify(checkpoint),/비식별|차단|미편입|장장|출입코드/);
 const args={dispatch:{complete:true,verifiedScopes:270,version:opt.dispatchVersion,endDate:'2027-01-18',rows:[...operatingCodes].map(c=>[c])},
   previousDispatch:{complete:true,verifiedScopes:270,version:'a'.repeat(64),endDate:'2027-01-17',rows:[['S2']]},
   previousRows:[{customerCode:'S2',customerName:'기존점',basicAddress:entries[1].address,centerGroup:'osan',lifecycle:'ACTIVE',sourceUpdatedAt:'2027-01-17T06:01:00+09:00'}],
   readCustomer:src.readScopedCustomer,window,targetCheckpointInterval:25,
   async saveTargetCheckpoint(next){targetCheckpoint=structuredClone(next);return true;}};
 await assert.rejects(planDispatchScopedNationalRegistry(args),{code:'NATIONAL_REGISTRY_DISPLAY_REVIEW'});
 assert.equal(Object.keys(targetCheckpoint.outcomes).length,4);
 assert.deepEqual(targetCheckpoint.reviewCodes,['S2']);
 assert.equal(args.previousRows[0].customerName,'기존점');
 failed=false;
 const resumed=await src.readIncrementalWindow({...opt,checkpoint});
 const result=await planDispatchScopedNationalRegistry({...args,window:resumed,targetCheckpoint});
 assert.equal(lists,6);
 assert.deepEqual(exact,['S2','S3','S4','S5','S6','S2']);
 assert.equal(result.state,'SCOPED_COMPARISON_READY');
 assert.equal(result.rows.length,7);
 assert.equal(result.rows.find(r=>r.customerCode==='S2').customerName,'검증점');
 assert.doesNotMatch(JSON.stringify(result),/비식별|차단|미편입|장장|출입코드/);
});
