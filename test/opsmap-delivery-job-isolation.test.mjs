import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {runInNewContext} from 'node:vm';

// The deployed collector has a different job graph from the map server. Load
// only its local, pinned Git objects; never launch a CLI worker, cron schedule or real provider.
const revision='d98184946d5c11cc4555ff5126c8fb550323c65a';
const root=new URL('../',import.meta.url);
function blob(path){
  return execFileSync('git',['--no-lazy-fetch','show',revision+':'+path],{cwd:fileURLToPath(root),encoding:'utf8'});
}
function collectorModule(path){
  const code=blob('src/'+path).replace(/from '([.][^']+)'/g,(_,name)=>"from '"+new URL(name,new URL('src/'+path,root)).href+"'");
  return import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
}
const {createStageScheduledJobs}=await collectorModule('stageScheduledJobs.js');
const recent=await collectorModule('stageRecentOperations.js');
const {createStageDatedDeliveryReader}=await collectorModule('stageDatedDelivery.js');
const {STAGE_ORIGIN,STAGE_SERVICE}=await collectorModule('stageScope.js');
const {STAGE_OSAN_SYNC_CENTERS}=await collectorModule('opsmapSyncPolicy.js');
const script=blob('scripts/run-opsmap-data-sync.mjs');
const runner=blob('src/opsmapScheduledRun.js');
const requiredDailyJobs=runInNewContext(blob('src/opsmapCollector.js').match(/const dailyJobs=(\[.*?\]);/)[1]);
const env={OPSMAP_STAGE_NATIONAL_REGISTRY_INCREMENTAL_APPROVED:'1',OPSMAP_STAGE_RECENT_OPERATIONS_DELIVERY_APPROVED:'1',OPSMAP_STAGE_RECENT_OPERATIONS_ORDERS_APPROVED:'1',
  OPSMAP_STAGE_RECENT_OPERATIONS_AUTO_REPAIR_APPROVED:'1',OPSMAP_STAGE_CURRENT_POSTAL_REFRESH_APPROVED:'1',
  OPSMAP_STAGE_WMS_FRESHON_VALIDATION_APPROVED:'1'};
const plan=[...runInNewContext(runner.slice(runner.indexOf('const splitRecent='),runner.indexOf('if(requiredDailyJobs&&(!durable'))+';jobPlan',
  {env,primaryRecent:true,requiredDailyJobs,fullJob:false,fixedJob:true,recentJob:true,nationalJob:true,wmsPublish:true,opsmapArchiveSite:()=> 'primary'})];
const branch=script.slice(script.indexOf('async function runScheduled('),script.indexOf('try { await run(); }'))
  .replaceAll('import(', 'mockImport(');
const start=Date.parse('2026-12-15T21:15:00Z'), day='2026-12-15';
const receipt={date:'2026-12-16',runId:'a'.repeat(64),issuedAt:new Date(start).toISOString()};
const row=(source,centerKey,code,evidence)=>({date:day,centerKey,source,coverage:'partial',rows:[{customerCode:code,evidence}]});
const old=row('delivery_admin','osan','A11','delivery_completed');
old.date='2026-12-14';

for(const scenario of ['no-session','login-rejected',401,403,'timeout','offline','offline-with-prior-order-gap'])test('collector isolates Delivery '+scenario,async t=>{
  const orderGap=scenario==='offline-with-prior-order-gap';
  const failure=orderGap?'offline':scenario;
  const recovery=orderGap?[{date:old.date,centerKey:'yeongnam',source:'freshon_orders',state:'READ_FAILED',
    attemptedOn:day,attemptCount:1,nextEligibleOn:receipt.date}]:[];
  let clock=start,record=null,revision=0,sha=1;
  const now=()=>clock;
  let ledger=recent.normalizeRecentOperations({startDate:'2026-09-16',endDate:'2026-12-14',days:[old],recovery});
  const checkpoints=new Map(),activity=[],logins=[],providerCalls=[],diagnostics=[];
  const store={read:async()=>({ledger,sha}),readDay:async()=>[],claimRecovery:async()=>true,
    async write(value,expected){assert.equal(expected,sha);ledger=structuredClone(value);sha++;},
    readScope:async scope=>checkpoints.get(JSON.stringify(scope)),
    async saveScope(scope,outcome,evidence){
      const saved={outcome,evidence};checkpoints.set(JSON.stringify(scope),saved);return saved;
    }};
  const queueStore={read:async()=>({value:structuredClone(record),sha:record?revision:null}),
    async write(_,next,expected){
      assert.equal(expected,record?revision:null);record=structuredClone(next);revision++;
    }};
  async function execute({kind,checkpointOnly}){
    activity.push(kind);
    // Exercise the real dispatcher and publication boundaries using no real accounts or network.
    let result;
    const publish=()=>({state:'PUBLISHED'});
    const modules={
      'stageNightDispatchArchive.js':{createStageNightDispatchArchive:()=>({}),dispatchDayPending:()=>false},
      'stageFreshonWmsWorkbookGate.js':{syncStageFreshonWmsDispatch:publish},
      'postalCurrentRegistrationStore.js':{createStageCurrentPostalRefreshStore:()=>({})},
      'postalCurrentRegistrationInputs.js':{createStageCurrentPostalProjectInputs:()=>({dispose(){}})},
      'postalCurrentRegistrationRefresh.js':{refreshStageCurrentPostalRegistration:publish},
    };
    const context={env,job:{receipt,scheduledKind:kind,checkpointOnly},recentOperationsBaseline:{},now,
      process:{memoryUsage:()=>({}),resourceUsage:()=>({maxRSS:0})},global:{},
      mockImport:async path=>{const key=path.split('/').at(-1);assert.ok(Object.hasOwn(modules,key),key);return modules[key];},
      stageFixedMasterSyncEnabled:()=>true,runStageFixedMaster:publish,
      stageNationalRegistryEnabled:()=>true,createStageNationalRegistryStorage:()=>({}),
      createStageNationalRegistryReader:()=>({}),syncStageNationalRegistry:publish,
      memory(){},release(){},stageRecentOperationsSyncEnabled:()=>true,opsmapArchiveSite:()=> 'primary',
      opsmapArchiveWriteApproved:()=>true,createStageRecentOperationsStore:()=>store,createStageRecentOperationsSeed:()=>null,
      STAGE_OSAN_SYNC_CENTERS,recentOperationsCenters:recent.recentOperationsCenters,historicalRecoveryOutcome:recent.historicalRecoveryOutcome,
      createStageDatedDeliveryReader:({syncCenters})=>createStageDatedDeliveryReader({syncCenters,now,
        env:{RENDER_EXTERNAL_URL:STAGE_ORIGIN,RENDER_SERVICE_ID:STAGE_SERVICE,OPSMAP_STAGE_DELIVERY_DATED_ENABLED:'1',
          ...(failure==='no-session'?{}:failure==='login-rejected'?{
            OPSMAP_STAGE_DELIVERY_DATED_REUSE_APPROVED:'1',OPSMAP_STAGE_DELIVERY_PHOTO_USE_EXISTING_ADMIN:'1',
            DELIVERY_ADMIN_ID:'synthetic',DELIVERY_ADMIN_PASSWORD:'synthetic'
          }:{OPSMAP_STAGE_DELIVERY_DATED_COOKIE:'test=mock'})},
        async fetchImpl(url){
          if(url.pathname==='/api/auth/login'){logins.push(kind);return new Response(null,{status:401});}
          providerCalls.push([kind,url.searchParams.get('logisticsCenterId')]);
          if(typeof failure==='number')return new Response(null,{status:failure});
          if(failure==='timeout')throw new DOMException('test','AbortError');
          throw Error('offline');
        }}),
      createStageRecentOrdersReader:()=>async(d,skip,{onScopeDiagnostic})=>{
        const centerKey=recent.recentOperationsCenters.find(c=>!skip.has(c));
        onScopeDiagnostic({centerKey,state:'VERIFIED'});
        return [{...row('freshon_orders',centerKey,'A12','order_confirmed'),date:d}];
      },
      createStageWmsDispatchExportReader:()=>null,
      syncStageRecentSource:options=>recent.syncStageRecentSource({...options,now}),
      syncStageRecentOperations:options=>recent.syncStageRecentOperations({...options,now,
        // Inject verified FreshOn rows at the supplier boundary, before the real publication logic.
        readNightDispatch:options.readNightDispatch?async()=>({scopes:recent.recentOperationsCenters.map(c=>
          row('wms_dispatch',c,'A13','dispatch_confirmed'))}):undefined}),
      console:{log(line){
        const event=JSON.parse(line);
        if(event.component==='opsmap-stage-job-result')result=event;
      },info(line){const event=JSON.parse(line);if(event.component==='opsmap-recent-delivery-source'&&event.centerKey==='osan')
        diagnostics.push([kind,event.state]);}}};
    await runInNewContext(branch+';runScheduled(job)',context);
    assert.equal(result.job,kind);
    return result;
  }
  const queue=createStageScheduledJobs({store:queueStore,namespace:'primary-jobs',secret:'q'.repeat(48),now,execute,log(){},
    requireCoherentPublication:true,recoverInterruptedJobs:true,allowDeliveryCheckpointRecovery:true,
    measure:async()=>({bytes:100*1048576,limit:512*1048576,measured:'fixture'})});
  assert.deepEqual(plan.slice().sort(),[...requiredDailyJobs].sort());
  await queue.accept(receipt,plan);
  let result;
  for(let i=0;i<16;i++){
    result=await queue.drain();
    if(result.done)break;
    if(result.nextAt)clock=result.nextAt;
  }
  const status=Object.fromEntries(record.jobs.map(j=>[j.kind,[j.state,j.attempts,j.error]]));
  const expectedCode={
    'no-session':'SESSION_REQUIRED','login-rejected':'AUTH_REQUIRED',401:'AUTH_REQUIRED',
    403:'FORBIDDEN',timeout:'TIMEOUT',offline:'READ_UNAVAILABLE'
  }[failure];
  const expectedCalls=orderGap?4:{'no-session':0,'login-rejected':0,401:3,403:2,timeout:6,offline:6}[failure];
  assert.equal(logins.length,failure==='login-rejected'?3:0);
  assert.equal(providerCalls.length,expectedCalls);
  assert.ok(diagnostics.every(([,code])=>code==='DELIVERY_SOURCE_'+expectedCode));
  assert.deepEqual(status['recent-delivery'],failure===403?
    ['RECOVERY_CHECKPOINTED',1,null]:['FAILED',2,'RECENT_OPERATIONS_SCOPE_RETRY']);
  assert.deepEqual(status['recent-repair'],[orderGap?'PUBLISHED':'RECOVERY_CHECKPOINTED',1,null]);
  assert.equal(ledger.recovery.find(entry=>entry.source==='delivery_admin'&&entry.date===day)?.state,
    failure===403?'SCOPE_BLOCKED':'RETRY_LATER');
  t.diagnostic(JSON.stringify({failure,logins:logins.length,tasks:providerCalls.length,
    recentDelivery:status['recent-delivery'],repair:status['recent-repair'][0]}));
  assert.ok(result.done);
  for(const name of ['recent','fixed','national','postal','wms','recent-orders']){
    assert.equal(status[name][0],'PUBLISHED',name);
    assert.equal(activity.filter(kind=>kind===name).length,1);
  }
  assert.ok(providerCalls.every(([kind,id])=>['recent-delivery','recent-repair'].includes(kind)&&id==='1'));
  assert.ok(diagnostics.length>0);
  assert.deepEqual(ledger.days.filter(d=>d.source==='delivery_admin'),[old]);
  for(const source of ['wms_dispatch','freshon_orders'])assert.equal(ledger.days.filter(d=>d.date===day&&d.source===source).length,3);
  if(orderGap){
    assert.ok(ledger.days.some(d=>d.date===old.date&&d.source==='freshon_orders'&&d.centerKey==='yeongnam'&&d.rows[0]?.evidence==='order_confirmed'));
    assert.ok(!providerCalls.some(([kind])=>kind==='recent-repair'));
  }
});
