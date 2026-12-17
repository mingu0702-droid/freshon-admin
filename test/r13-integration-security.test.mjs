import test from 'node:test';import assert from 'node:assert/strict';import crypto from 'node:crypto';import fs from 'node:fs';import vm from 'node:vm';
import {customerRegistryPage,mountPrivateCustomerRegistry} from '../src/privateCustomerRegistry.js';import {createCustomerRegistryStorage} from '../src/customerRegistryStorage.js';
const sha=v=>crypto.createHash('sha256').update(v).digest('hex'),secret='synthetic-cursor-secret-only',row=(i=1)=>({customerCode:'S99'+String(i).padStart(4,'0'),customerName:'합성 매장',basicAddress:'합성시 합성로 '+i,addressHash:sha('합성시 합성로 '+i),sourceUpdatedAt:'2026-11-04T00:00:00.000Z',lifecycle:'ACTIVE'}),snapshot={contract:'customer-registry-v1',version:'a'.repeat(64),sourceVersion:'b'.repeat(64),complete:true,rows:Array.from({length:6004},(_,i)=>row(i)),deletionPolicy:'EXPLICIT_ONLY'};
function mountRegistryFixture(t, options = {}) {
 const registry = {
  refresh: t.mock.fn(async () => {}),
  read: async () => ({...snapshot, rows: [row()]}),
  status: () => ({})
 };
 let now = 1;
 let invoke;
 let handler;
 const requireStaff = (req, res, next) => req.staff ? next() : res.status(401).json({ok:false});
 const app = {
  get(route, auth, run) {
   assert.equal(route, '/api/map-phase2b/private/customer-registry');
   handler = (req, res) => auth(req, res, () => run(req, res));
  }
 };
 const timer = {unref: t.mock.fn()};
 const schedule = t.mock.method(globalThis, 'setInterval', (callback, delay) => {
  assert.equal(delay, 60_000);
  invoke = callback;
  return timer;
 });
 const cancel = t.mock.method(globalThis, 'clearInterval', () => {});
 const mount = mountPrivateCustomerRegistry({app, requireStaff, registry, secret, now: () => now, ...options});
 return {
  mount, registry, schedule, cancel, timer,
  advanceInterval() {
   now += 60_000;
   invoke?.();
  },
  async request(staff) {
   const res = {
    statusCode: 200,
    set() {},
    status(status) {this.statusCode = status; return this;},
    json(data) {this.data = data; return this;}
   };
   await handler({staff, query: {}}, res);
   return res;
  }
 };
}

test('primary mode leaves the legacy registry protected and refreshes it only on demand', async t => {
 const fixture = mountRegistryFixture(t, {refreshInBackground: false});
 fixture.advanceInterval();
 assert.equal(fixture.schedule.mock.callCount(), 0);
 assert.equal(fixture.registry.refresh.mock.callCount(), 0);
 assert.equal((await fixture.request(false)).statusCode, 401);
 assert.equal(fixture.registry.refresh.mock.callCount(), 0);
 const response = await fixture.request(true);
 assert.equal(response.statusCode, 200);
 assert.equal(response.data.data.rows[0].customerCode, row().customerCode);
 assert.equal(fixture.registry.refresh.mock.callCount(), 1);
});

test('legacy fallback retains startup and periodic refresh', async t => {
 const fixture = mountRegistryFixture(t);
 assert.equal(fixture.schedule.mock.callCount(), 1);
 assert.equal(fixture.timer.unref.mock.callCount(), 1);
 assert.equal(fixture.registry.refresh.mock.callCount(), 1);
 await fixture.mount.refresh();
 fixture.advanceInterval();
 await fixture.mount.refresh();
 assert.equal(fixture.registry.refresh.mock.callCount(), 2);
 fixture.mount.stop();
 assert.deepEqual(fixture.cancel.mock.calls[0].arguments, [fixture.timer]);
});
test('private pagination is bounded and rejects a changed or forged cursor',()=>{const first=customerRegistryPage(snapshot,{secret,limit:500});assert.equal(first.rows.length,500);assert.equal(first.complete,false);const next=customerRegistryPage(snapshot,{secret,cursor:first.nextCursor,limit:500});assert.equal(next.rows[0].customerCode,snapshot.rows[500].customerCode);assert.throws(()=>customerRegistryPage(snapshot,{secret,cursor:first.nextCursor+'x'}),/CURSOR_INVALID/);assert.throws(()=>customerRegistryPage({...snapshot,version:'c'.repeat(64)},{secret,cursor:first.nextCursor}),/VERSION_CHANGED/);});
test('rules-only addition or withdrawal changes the projection generation instead of returning NOOP',()=>{const plain=customerRegistryPage(snapshot,{secret}),rules={[row().customerCode]:{originalAddressHash:row().addressHash,query:'합성시 새합성로 20',accuracy:'BUILDING'}},updated=customerRegistryPage(snapshot,{secret,rules,since:plain.version});assert.equal(updated.mode,'FULL');assert.notEqual(updated.version,plain.version);assert.equal(customerRegistryPage(snapshot,{secret,rules,since:updated.version}).mode,'NOOP');assert.equal(customerRegistryPage(snapshot,{secret,since:updated.version}).mode,'FULL');});
test('two private CAS writers cannot overwrite a newer completed registry with an old checkpoint',async()=>{let value=null,revision=0;const fetchImpl=async(url,options={})=>{if(!String(url).includes('/contents/'))return Response.json({private:true});if(options.method==='PUT'){const body=JSON.parse(options.body);if((body.sha||null)!==(revision?String(revision):null))return Response.json({}, {status:409});value=JSON.parse(Buffer.from(body.content,'base64'));revision++;return Response.json({});}return value?Response.json({sha:String(revision),content:Buffer.from(JSON.stringify(value)).toString('base64')}):Response.json({}, {status:404});};const env={RENDER_SERVICE_ID:'srv-d87gc5rtqb8s7398t37g',OPSMAP_SNAPSHOT_STORE_REPO:'mingu0702-droid/freshon-cache',OPSMAP_SNAPSHOT_STORE_BRANCH:'production/opsmap-snapshots'},options={env,token:'synthetic',fetchImpl},old=createCustomerRegistryStorage(options),fresh=createCustomerRegistryStorage(options);await old.readState();await fresh.readState();await fresh.writeState({schema:1,customers:['S990001','S990002']});await assert.rejects(()=>old.writeState({schema:1,customers:['S990001']}),/STORAGE_CONFLICT/);assert.equal((await old.readState()).customers.length,2);});
test('private Customer state refuses provider points and cannot use a Stage namespace',async()=>{assert.throws(()=>createCustomerRegistryStorage({env:{RENDER_SERVICE_ID:'srv-d87gc5rtqb8s7398t37g',OPSMAP_SNAPSHOT_STORE_REPO:'mingu0702-droid/freshon-cache',OPSMAP_SNAPSHOT_STORE_BRANCH:'stage/opsmap-snapshots'},token:'synthetic'}),/STORAGE_CONFIG/);const store=createCustomerRegistryStorage({env:{RENDER_SERVICE_ID:'srv-d87gc5rtqb8s7398t37g',OPSMAP_SNAPSHOT_STORE_REPO:'mingu0702-droid/freshon-cache',OPSMAP_SNAPSHOT_STORE_BRANCH:'production/opsmap-snapshots'},token:'synthetic',fetchImpl:async()=>Response.json({private:true})});await assert.rejects(()=>store.writeState({lat:37,lng:127}),/STORAGE_FIELDS/);});
const manual=fs.readFileSync(new URL('../public/opsmap/manual-map-pins.mjs',import.meta.url),'utf8');
const applyStart=manual.indexOf('function apply(row){'),applyEnd=manual.indexOf('\nfunction refresh(',applyStart);
assert(applyStart>=0&&applyEnd>applyStart,'수동핀 적용 함수의 경계를 찾을 수 없습니다');
const applyCode=manual.slice(applyStart,applyEnd);
test('bounded historical Customer import preserves the observed cohort and prioritizes the selected store',()=>{
 const source=fs.readFileSync(new URL('../public/opsmap/map-phase2b-runtime.js',import.meta.url),'utf8');
 const a=source.indexOf('  function scheduleVisibleAddressRows('),b=source.indexOf('\n  async function syncCustomerRegistry(',a);
 const legacy=Array.from({length:105},(_,i)=>({customerCode:'S99'+i,customerOnly:false,lat:null,lng:null}));
 const imports=Array.from({length:1175},(_,i)=>({customerCode:'B99'+i,customerOnly:true,lat:null,lng:null}));
 const selected=imports[60];let scheduled=[];
 const context={Number,state:{selected},stageAddressBatchEnabled:()=>false,customerRegistry:{summary:()=>({complete:true}),locationRows:rows=>rows.slice(0,40)},registrySelection:()=>({}),liveAddressLocations:{schedule:rows=>{scheduled=rows;}}};
 vm.createContext(context);vm.runInContext(source.slice(a,b),context);
 context.scheduleVisibleAddressRows([...legacy,...imports,{customerCode:'S990001',lat:37.5,lng:127,coordinateSource:'RAW_GPS'}]);
 assert.equal(scheduled[0],selected);assert.equal(scheduled.filter(r=>!r.customerOnly).length,105);assert.equal(scheduled.filter(r=>r.customerOnly).length,41);
});
function applyFixture(record){const context={records:new Map([['S990001',record]]),bases:new WeakMap(),ORIGINAL_PIN_BASE:Symbol('original')};vm.createContext(context);vm.runInContext(applyCode,context);return context.apply;}
test('stale manual records cannot replace a verified current-address live point',()=>{
 const apply=applyFixture({resolutionStatus:'MANUAL_CONFIRMED',originalAddressHash:'a'.repeat(64),latitude:37.5,longitude:127});
 const hash='b'.repeat(64),input={customerCode:'S990001',currentAddressHash:hash,coordinateAddressHash:hash,addressChanged:true,coordinateSource:'KAKAO_ADDRESS_LIVE',coordinateStatus:'CONFIRMED',resolutionStatus:'ADDRESS_LOCATED',lat:37.7,lng:127.2};
 assert.equal(apply({...input,coordinateAddressHash:undefined}).lat,null);
 assert.equal(apply(input).lat,37.7);
 assert.equal(input.coordinateSource,'KAKAO_ADDRESS_LIVE');
});
test('a new authorized manual record bound to the current address can resolve an address conflict',()=>{const apply=applyFixture({resolutionStatus:'MANUAL_CONFIRMED',originalAddressHash:'b'.repeat(64),latitude:37.8,longitude:127.3}),input={customerCode:'S990001',currentAddressHash:'b'.repeat(64),addressChanged:true,coordinateSource:'MANUAL_PIN',resolutionStatus:'ADDRESS_CHANGED_REVIEW_REQUIRED',lat:null,lng:null};assert.equal(apply(input).lat,37.8);assert.equal(input.resolutionStatus,'MANUAL_CONFIRMED');});
test('returning from a dated delivery preserves the last current-address GPS instead of comparing a historical detail address',async()=>{
 const source=fs.readFileSync(new URL('../public/opsmap/customer-registry.js',import.meta.url),'utf8'),context={crypto:crypto.webcrypto,TextEncoder,AbortController};vm.createContext(context);vm.runInContext(source,context);const record=row(),page={contract:'customer-registry-v1',version:'a'.repeat(64),sourceVersion:'b'.repeat(64),mode:'FULL',rows:[record],afterCursor:null,nextCursor:null,complete:true,deletionPolicy:'EXPLICIT_ONLY'},registry=context.MapCustomerRegistry.create({readPage:async()=>page});await registry.sync();
 const gps={customerCode:record.customerCode,customerName:record.customerName,vehicle:'101',address:'',lat:37.5,lng:127,coordinateSource:'RAW_GPS'},prior={...gps,address:record.basicAddress,customerAddress:record.basicAddress,currentAddressHash:record.addressHash},historical={...gps,address:record.basicAddress+' 2층 이전 배송지',lat:null,lng:null};
 const runtime=fs.readFileSync(new URL('../public/opsmap/map-phase2b-runtime.js',import.meta.url),'utf8'),a=runtime.indexOf('  function retainedPointMatches('),b=runtime.indexOf('\n  let periodRows',a),c={state:{mode:'BASE_60D'},generalMap:true,temporaryDetailPoint:null,latestSnapshotRows:[gps],generalRegistryRows:new Map([[gps.customerCode,prior]]),allStores:[historical],customerRegistry:registry,SOURCE:{vehicles:[{vehicle:'101'}]},normalizeVehicle:v=>v||'',normalizeStore:(r,v)=>({...r,customerCode:r.id,customerName:r.name,vehicle:v.vehicle,raw:{...r}}),storeByVehicleAndCode:new Map(),storesByCode:new Map(),baseVehicles:new Map(),liveAddressLocations:{apply:r=>r,onSourceSync(){}},snapshotMeta:{},archivedDatedAssignments:()=>false,nationalRegistryPublished:()=>false,window:{dispatchEvent(){}},Event};
 vm.createContext(c);
 vm.runInContext(fs.readFileSync(new URL('../public/opsmap/map-period-ui.js',import.meta.url),'utf8'),c);
 c.MapPeriodUi=c.window.MapPeriodUi;
 vm.runInContext(runtime.slice(a,b),c);
 c.replaceStoreSnapshot([],{version:'test'});assert.equal(c.allStores[0].lat,37.5);assert.equal(c.allStores[0].coordinateSource,'RAW_GPS');assert.notEqual(c.allStores[0].resolutionStatus,'ADDRESS_CHANGED_REVIEW_REQUIRED');
});
