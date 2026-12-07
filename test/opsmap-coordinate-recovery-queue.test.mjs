import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {coordinateAddressHash} from '../src/opsmap-abc/opsmapAutoCoordinates.js';
import {atomicCoverageWrite} from '../src/shadowCoverage/fileStore.js';
import {OFFICIAL_BUSINESS_SOURCE, officialAddressKey} from '../src/opsmapOfficialAddressLookup.js';
import {syncDigest} from '../src/opsmapSyncGeneration.js';
import {planCoordinateRecovery, runCoordinateRecoveryBatch} from '../src/opsmapCoordinateRecoveryQueue.js';

const sha = v => syncDigest(v);
const address = n => '경기도 오산시 경기대로 ' + n;
const hex = 'a'.repeat(64);
const now = Date.parse('2026-12-08T06:00:00+09:00');
const store = (code,n,extra) => ({code, center:'osan', address:address(n), registered:true, ...extra});
const delivery = (code,n,extra) => ({customerCode:code, date:'2026-12-08', finalized:true, center:'osan',
  deliveryAddressHash:n && coordinateAddressHash(address(n)), ...extra});
const sources = (stores, deliveries = [], extra) => ({stores, deliveries, complete:true, registryVersion:hex,
  dispatchVersion:hex, evidenceVersion:hex, ...extra});
const proof = (addr,lat) => ({customerAddressHash:coordinateAddressHash(addr), evidenceSource:'OFFICIAL_ADDRESS_DATA',
  sourceDataset:OFFICIAL_BUSINESS_SOURCE, datasetDate:'2026-11-01', datasetSha256:hex, buildingSha256:sha(officialAddressKey(addr)),
  indexSha256:hex, measurementKind:'BUILDING_LOCATION', lat, lng:127});
const ledgerBase = {schema:'opsmap-fixed-store-coordinates-v1',revision:0,records:{}};
const empty = {ledger:{...ledgerBase,sha256:sha(ledgerBase)},version:0};

async function tempStore(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(),'opsmap-coord-queue-'));
  t.after(() => rm(dir,{recursive:true,force:true}));
  const file = path.join(dir,'test.private.json');
  await atomicCoverageWrite(file, JSON.stringify(empty));
  const read = async () => JSON.parse(await readFile(file,'utf8'));
  return {file, read, async commit({version, ledger, checkpoint}) {
    assert.equal((await read()).version,version);
    await atomicCoverageWrite(file,JSON.stringify({version:version+1,ledger,checkpoint}));
  }};
}

test('deduplicates dated deliveries, preserves shared addresses and rejects missing identity or delivery proof', () => {
  const result = planCoordinateRecovery({stores:[store('S2',12),store('S3',12),store('S5',10),store('S7',8,{lifecycle:'INACTIVE'})],
    deliveries:[delivery(' ｓ２ ',12),delivery('S2',12,{date:'2026-12-07'}),delivery('S8',1),
      delivery('S3',13),delivery('S5',null),delivery('',12),delivery('S9',12,{finalized:false})]});
  assert.equal(result.targets.get('S2').dates.length,2);
  assert.equal(result.targets.get('S2').reason,'MISSING_REGISTRY_POINT');
  assert.equal(result.targets.get('S3').deliveryReview,'REGISTRY_ADDRESS_MISMATCH');
  assert.equal(result.targets.get('S5').deliveryReview,'DELIVERY_ADDRESS_UNVERIFIED');
  assert.equal(result.targets.get('S8').reason,'REGISTRY_CUSTOMER_NOT_FOUND');
  assert.equal(result.targets.has('S7'),false);
  assert.equal(result.targets.has('S9'),false);
  assert.equal(result.unkeyed,1);
});

test('fixed ledger survives restart and rebinds an address change without modifying the old point or manual pin', async t => {
  const disk = await tempStore(t);
  let input = sources([store('S1',10),store('S2',11,{coordinateSource:'MANUAL_PIN',lat:37,lng:127})]);
  let queries = [];
  const catalog = {async resolveMany(addresses) {
    queries.push(...addresses);
    return {resolve:addr => addresses.includes(addr) ? proof(addr,addr===address(10)?37.1:37.2) : null};
  }};
  const run = () => runCoordinateRecoveryBatch({store:disk,catalog,readInputs:async()=>input,now:()=>now});
  assert.equal((await run()).todayRecovered,1);
  assert.equal((await run()).located,2);
  assert.deepEqual(queries,[address(10)]);
  input = sources([store('S1',12,{lat:37.1,lng:127}),store('S2',13,{coordinateSource:'MANUAL_PIN',lat:37,lng:127})]);
  assert.equal((await run()).todayRecovered,2);
  const {ledger} = await disk.read();
  assert.equal(ledger.records.S1[0].point.lat,37.1);
  assert.equal(ledger.records.S1[1].point.lat,37.2);
  assert.equal(ledger.records.S2,undefined);
  assert.equal((await run()).todayRecovered,2);
  assert.deepEqual(queries,[address(10),address(12)]);
});

test('holds unchanged evidence gaps, reopens on new evidence and caps transient retries', async t => {
  const disk = await tempStore(t);
  let at = now, tries=0;
  let input = sources([store('S1',10)]);
  const negativeCatalog = {async resolveMany() {tries++; return {resolve:()=>null};}};
  const failedCatalog = {async resolveMany() {tries++; throw Object.assign(Error(),{code:'ETIMEDOUT'});}};
  const run = catalog => runCoordinateRecoveryBatch({store:disk,catalog,readInputs:async()=>input,now:()=>at});
  assert.equal((await run(negativeCatalog)).reasons.PENDING_OFFICIAL_COVERAGE,1);
  await run(negativeCatalog);
  assert.equal(tries,1);
  input = {...input,evidenceVersion:'b'.repeat(64)};
  assert.equal((await run(failedCatalog)).reasons.RETRY_PENDING,1);
  await run(failedCatalog);
  assert.equal(tries,2);
  at += 86400000;
  await run(failedCatalog);
  at += 86400000;
  assert.equal((await run(failedCatalog)).reasons.RETRY_EXHAUSTED,1);
  at += 86400000;
  await run(failedCatalog);
  assert.equal(tries,4);
});

test('registry recovery never reassigns a dated WMS proof and incomplete inputs do not commit', async t => {
  const disk = await tempStore(t);
  const input = sources([store('S1',10)],[delivery('S1',20)]);
  const catalog = {async resolveMany() {return {resolve:addr=>proof(addr,37.1)};}};
  const run = complete => runCoordinateRecoveryBatch({store:disk,catalog,readInputs:async()=>({...input,complete}),now:()=>now});
  await assert.rejects(run(false),/COORDINATE_QUEUE_INCOMPLETE/);
  assert.equal((await disk.read()).version,0);
  const result=await run(true);
  assert.equal(result.todayRecovered,1);
  assert.equal(result.reasons.REGISTRY_ADDRESS_MISMATCH,1);
  assert.equal(result.unresolved,1);
  const saved = await disk.read();
  assert(!JSON.stringify(saved.checkpoint).includes(address(10)));
});


test('a failed atomic commit leaves the old ledger and a restarted run applies the batch once', async t => {
  const disk = await tempStore(t);
  const input = sources([store('S1',10),store('S2',11)]);
  const catalog = {async resolveMany() {return {resolve:addr=>proof(addr,37.1)};}};
  const run = store => runCoordinateRecoveryBatch({store,catalog,readInputs:async()=>input,now:()=>now,batchSize:1});
  await assert.rejects(run({...disk,commit:async()=>{throw Error('CONFLICT');}}),/CONFLICT/);
  assert.equal((await disk.read()).ledger.revision,0);
  assert.equal((await run(disk)).todayRecovered,1);
  assert.equal((await run(disk)).todayRecovered,2);
  assert.equal((await run(disk)).todayRecovered,2);
  assert.equal((await disk.read()).ledger.revision,2);
});
