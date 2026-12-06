import assert from 'node:assert/strict';
import test from 'node:test';
import {verifyStagePilotRegistryScans} from '../scripts/run-opsmap-stage-pilot.mjs';

test('scoped registry measurement requires complete active pages from each center',()=>{
  const rows=['osan','yeongnam','honam'].map(center=>({
    center,registrationState:'Y',state:'VERIFIED',pages:2,expectedTotal:1500,collectedRows:1500
  }));
  assert.equal(verifyStagePilotRegistryScans(rows),true);
  assert.equal(verifyStagePilotRegistryScans(rows.slice(1)),false);
  assert.equal(verifyStagePilotRegistryScans([...rows.slice(0,2),rows[0]]),false);
  assert.equal(verifyStagePilotRegistryScans([...rows.slice(0,2),{...rows[2],collectedRows:1499}]),false);
  assert.equal(verifyStagePilotRegistryScans([...rows.slice(0,2),{...rows[2],registrationState:'N'}]),false);
});
