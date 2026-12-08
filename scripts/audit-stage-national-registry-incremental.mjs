import assert from 'node:assert/strict';
import {readFile, rename, writeFile} from 'node:fs/promises';
import {createNightDispatchOperatingReader, createStageNightDispatchArchive} from '../src/stageNightDispatchArchive.js';
import {
  createStageNationalRegistrationSource, createStageNationalRegistryReader, createStageNationalRegistryStorage,
  planDispatchScopedNationalRegistry, readStageNationalRegistryRows, reconcileStageNationalRegistryWindow
} from '../src/stageNationalRegistry.js';
import {createStageDailyFixedMasterReader, stageFixedMasterBaseline, stageFixedMasterStorage} from '../src/stageFixedMasterSync.js';

const [expectedDate, baselineVersion, lowerBound, checkpointFile] = process.argv.slice(2);
assert.match(expectedDate ?? '', /^\d{4}-\d{2}-\d{2}$/);
assert.match(baselineVersion ?? '', /^[a-f0-9]{64}$/);
assert.ok(Number.isFinite(Date.parse(lowerBound)) && checkpointFile, 'A verified baseline timestamp and a local checkpoint path are required');

const store = createStageNationalRegistryStorage({env: process.env, write: false});
const archive = createStageNightDispatchArchive({env: process.env, write: false});
const source = createStageNationalRegistrationSource({env: process.env});
assert.ok(store && archive && source, 'Existing read-only archives and the verified FreshOn source contract are required');
const full = await createStageNationalRegistryReader({store}).read();
const fullAt = Date.parse(full?.lastSuccessAt);
const fullDate = Number.isFinite(fullAt) ? new Date(fullAt + 9 * 3600000).toISOString().slice(0, 10) : '';
if (fullDate !== expectedDate || fullAt <= Date.parse(lowerBound)) {
  console.log(JSON.stringify({state: 'SCHEDULED_FULL_REGISTRY_NOT_AVAILABLE', fullDate, expectedDate}));
  process.exit(2);
}

const dispatch = await createNightDispatchOperatingReader({archive})();
if (dispatch.endDate !== expectedDate || !dispatch.complete || dispatch.verifiedScopes !== 270) {
  console.log(JSON.stringify({state: 'SCHEDULED_DISPATCH_WINDOW_NOT_COMPLETE', endDate:dispatch.endDate, expectedDate}));
  process.exit(2);
}
const previousRows = await readStageNationalRegistryRows(store, baselineVersion);
const operatingCodes = new Set(dispatch.rows.map(([code]) => code));
const priorCheckpoint = await readFile(checkpointFile, 'utf8').then(JSON.parse).catch(error => {
  if (error.code === 'ENOENT') return undefined;
  throw error;
});
let checkpoint = priorCheckpoint;
async function writeCheckpoint(next) {
  const temporary = checkpointFile + '.next';
  await writeFile(temporary, JSON.stringify(next), {mode:0o600});
  await rename(temporary, checkpointFile);
  checkpoint = next;
}

const window = await source.readIncrementalWindow({
  lowerBound, upperBound: full.lastSuccessAt, baseRegistryVersion: baselineVersion, dispatchVersion: dispatch.version,
  operatingCodes, checkpoint,
  async saveCheckpoint(next, expectedScopes) {
    if (Object.keys(checkpoint?.completed ?? {}).length !== expectedScopes) return false;
    await writeCheckpoint(next);
    return true;
  }
});
const fixedStore = stageFixedMasterStorage({env:process.env});
const fixed = createStageDailyFixedMasterReader({store:fixedStore,baseline:stageFixedMasterBaseline({env:process.env,store:fixedStore})});
const priorDay = new Date(Date.parse(expectedDate) - 86400000).toISOString().slice(0,10);
const codes = [...operatingCodes];
const [currentFixed,previousFixed] = await Promise.all([fixed.readObservation(expectedDate,codes),fixed.readObservation(priorDay,codes)]);
if (currentFixed?.meta.state !== 'SCHEDULED_OBSERVATION') {
  console.log(JSON.stringify({state:'CURRENT_FIXED_OBSERVATION_NOT_AVAILABLE',expectedDate}));
  process.exit(2);
}
const projected = await planDispatchScopedNationalRegistry({dispatch,previousRows,window,currentFixed,previousFixed,
  readCustomer:source.readScopedCustomer, targetCheckpoint:checkpoint?.targeted,
  async saveTargetCheckpoint(next, expectedTargets) {
    if (Object.keys(checkpoint?.targeted?.outcomes??{}).length !== expectedTargets) return false;
    await writeCheckpoint({...checkpoint,targeted:next});
    return true;
  }});
const audit = reconcileStageNationalRegistryWindow({previousRows,fullRows:full.rows,
  projectedRows:projected.rows,window,operatingCodes});
const discrepancyTypes = {};
for (const {reason,fields} of audit.discrepancies) {
  const key = reason + ':' + fields.join(',');
  discrepancyTypes[key] = (discrepancyTypes[key] ?? 0) + 1;
}
console.log(JSON.stringify({
  state:audit.state, expectedDate, registryVersion:full.ref.version, compared:audit.compared,
  discrepancyTypes, projectionState:projected.state, targetedLookups:projected.targetedReads,
  fixedVehicleChanges:projected.fixedVehicleChanges.length, weekdayChanges:projected.weekdayChanges.length,
  metadataUnresolved:projected.unresolved.length, unverifiedFields:audit.unverifiedFields, candidates:window.candidates.length,
  scannedRows:window.scanned, detailRequests:window.detailReads,
  listRequests:Object.values(window.checkpoint.completed).reduce((sum, scope) => sum + scope.pages, 0)
}));
