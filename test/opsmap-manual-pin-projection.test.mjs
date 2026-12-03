import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const source = readFileSync(new URL('../public/opsmap/manual-map-pins.mjs', import.meta.url), 'utf8')
  .replace(/^import[^\n]+\n/, '');
const code = 'S990001';
const oldHash = 'a'.repeat(64);
const newHash = 'b'.repeat(64);

function element() {
  const children = new Map();
  return {
    append() {}, prepend() {}, after() {}, before() {}, setAttribute() {}, replaceChildren() {},
    querySelector(key) {
      if (!children.has(key)) children.set(key, element());
      return children.get(key);
    }
  };
}

async function fixture(data, {stage = false, mounted = [], stores = () => [], statuses = []} = {}) {
  const body = element();
  let calls=0;
  const events=[];
  body.append = (...nodes) => mounted.push(...nodes);
  const window = {MapUiLocalBridge:{isStagePreview:()=>stage, stores, refreshManualCoordinates(){}},
    addEventListener(){},dispatchEvent:event=>events.push(event.type)};
  runInNewContext(source, {
    window,
    document:{createElement:element, querySelector:() => body, body},
    addressRegion:() => '', dispatchCenter:() => '', manualPinTargetCodes:() => [],
    AbortController,AbortSignal,Event,setTimeout:resolve=>queueMicrotask(resolve),
    fetch:async () => {
      const status=statuses[calls++]||200;
      return {ok:status===200,status,json:async()=>({ok:status===200,data})};
    }
  });
  await window.MapManualPins.refresh();
  assert.equal(calls,statuses.length||1);
  assert.deepEqual(events,[]);
  return window.MapManualPins;
}

const fixedPoint = originalAddressHash => ({
  customerCode:code, originalAddressHash, lat:37.51, lng:127.01,
  coordinateSource:'OFFICIAL_ADDRESS_DATA', coordinateStatus:'CONFIRMED'
});
const manualPoint = {
  customerCode:code, originalAddressHash:oldHash, currentAddressHash:oldHash,
  resolutionStatus:'MANUAL_CONFIRMED', latitude:37.49, longitude:127.02
};

test('Stage staff view loads saved manual points without building the bulk coordinate audit', async () => {
  const mounted = [];
  let reads = 0;
  const pins = await fixture([manualPoint], {stage:true, mounted, stores:()=>{reads++; return [];}});
  assert.equal(reads,0);
  assert.equal(mounted.some(node => node.id === 'manualPinTargets'),false);
  assert.equal(pins.apply(fixedPoint(oldHash)).lat,manualPoint.latitude);
});

test('a transient projection response is retried once before showing a warning',async()=>{
  const mounted=[];
  const pins=await fixture([manualPoint],{stage:true,mounted,statuses:[503,200]});
  assert.equal(pins.verified(),true);
  assert.equal(mounted.find(node=>node.id==='manualPinProjectionStatus').hidden,true);
  assert.equal(pins.apply(fixedPoint(oldHash)).lat,manualPoint.latitude);
});

test('a stale manual projection cannot replace the verified coordinate of a moved store', async () => {
  const pins = await fixture([manualPoint]);
  const verifiedNew = pins.apply(fixedPoint(newHash));
  assert.equal(verifiedNew.lat, 37.51);
  assert.equal(verifiedNew.coordinateSource, 'OFFICIAL_ADDRESS_DATA');
  const verifiedOld = pins.apply(fixedPoint(oldHash));
  assert.equal(verifiedOld.lat, manualPoint.latitude);
  const mismatched = pins.apply({...fixedPoint(oldHash), currentAddressHash:newHash});
  assert.equal(mismatched.lat, null);
  assert.equal(mismatched.resolutionStatus, 'ADDRESS_CHANGED_REVIEW_REQUIRED');
});

test('a manual address conflict only holds positions without verified evidence for the new address', async () => {
  const pins = await fixture([{...manualPoint, currentAddressHash:newHash, latitude:null, longitude:null,
    resolutionStatus:'ADDRESS_CHANGED_REVIEW_REQUIRED'}]);
  const verifiedNew = pins.apply(fixedPoint(newHash));
  assert.equal(verifiedNew.lat, 37.51);
  assert.equal(verifiedNew.coordinateSource, 'OFFICIAL_ADDRESS_DATA');
  const verifiedOld = pins.apply(fixedPoint(oldHash));
  assert.equal(verifiedOld.lat, null);
  assert.equal(verifiedOld.coordinateStatus, 'CONFLICT');
  const staleManualBase = pins.apply({...fixedPoint(newHash), coordinateSource:'MANUAL_PIN'});
  assert.equal(staleManualBase.lat, null);
});
