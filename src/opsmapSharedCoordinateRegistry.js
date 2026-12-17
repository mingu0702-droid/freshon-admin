import {coordinateAddressHash} from './opsmap-abc/opsmapAutoCoordinates.js';
import {createFixedCoordinateResolver, GEOAPIFY_BUILDING_EVIDENCE, hasFixedCoordinatePoint} from './fixedStoreCoordinates.js';
import {syncDigest, syncHash} from './opsmapSyncGeneration.js';
import {DISPLAY_REPRESENTATIVE_POLICY} from './opsmapCoordinateRepresentative.js';

const centers = new Set(['osan', 'yeongnam', 'honam']);
const restoredKinds = new Map([
  ['BUILDING_VERIFIED', 'BUILDING'],
  ['CORRECTED_ADDRESS_VERIFIED', 'ADDRESS'],
  ['ADDRESS_REPRESENTATIVE', 'ADDRESS'],
  ['PARCEL_REPRESENTATIVE', 'PARCEL'],
  ['CAMPUS_REPRESENTATIVE', 'CAMPUS']
]);
const recoveredSource = 'SHARED_FIXED_COORDINATE_LEDGER';
const pinnedSnapshots = new WeakMap();

export function manualPinsInSnapshot(snapshot) {
  if (!snapshot || !Array.isArray(snapshot.rows)) return undefined;
  const existing = pinnedSnapshots.get(snapshot);
  if (existing) return existing;
  const codes = new Set();
  for (const row of snapshot.rows) {
    if (row.coordinateSource === 'MANUAL_PIN' || row.raw?.coordinateSource === 'MANUAL_PIN')
      codes.add(row.customerCode || row.code);
  }
  pinnedSnapshots.set(snapshot,codes);
  return codes;
}

const unresolved = row => row?.addressChanged === true || row?.coordinateStatus === 'CONFLICT' ||
  row?.resolutionStatus === 'ADDRESS_CHANGED_REVIEW_REQUIRED';

import {markStartup} from './opsmapStartupTiming.js';
export function createSharedCoordinateRegistry({baseReader, recoveryStore, getPublication, getSnapshot, now = Date.now} = {}) {
  if (!baseReader || !recoveryStore) return baseReader;
  let saved, ledger, resolver, pending, nextRead = -Infinity;

  function install(candidate) {
    if (!syncHash(candidate?.ledger?.sha256) || candidate.ledger.sha256 === ledger?.sha256) return;
    if (ledger && (candidate.ledger.revision <= ledger.revision ||
        Object.entries(ledger.records).some(([code, events]) =>
          syncDigest(candidate.ledger.records[code]?.slice(0, events.length) ?? []) !== syncDigest(events)))) return;
    const next = createFixedCoordinateResolver(candidate.ledger);
    ledger = candidate.ledger;
    resolver = next;
  }

  function project(base) {
    if (!base?.rows || !resolver) return base;
    const registry = getPublication?.()?.registry;
    const snapshot = getSnapshot?.();
    if (saved?.base === base && saved.ledger === ledger && saved.registry === registry &&
        saved.snapshot === snapshot) return saved.result;
    const linkAt=performance.now();

    const protectedCodes = manualPinsInSnapshot(snapshot);
    const snapshotBindings = new Map();
    for (const row of snapshot?.rows ?? []) {
      const code = row.customerCode || row.code;
      if (hasFixedCoordinatePoint(row) && !unresolved(row)) {
        const address = row.currentAddressHash || row.originalAddressHash || row.addressHash ||
          coordinateAddressHash(row.customerAddress || row.basicAddress || row.address);
        if (syncHash(address)) snapshotBindings.set(code, address);
      }
    }
    const added = [];
    const rows = base.rows.map(row => {
      const {customerCode, addressHash, basicAddress} = row;
      if (row.lifecycle !== 'ACTIVE' || !centers.has(row.centerGroup) || row.verifiedLocation ||
          !syncHash(addressHash) || customerCode === 'S191541' || protectedCodes?.has(customerCode) ||
          snapshotBindings.get(customerCode) === addressHash) return row;
      const existing = registry?.get(customerCode);
      if (existing?.coordinateSource === 'MANUAL_PIN' || existing?.proof?.coordinateSource === 'MANUAL_PIN' ||
          unresolved(existing) || existing?.addressHash === addressHash && hasFixedCoordinatePoint(existing)) return row;
      const point = resolver.get(customerCode, addressHash);
      const kind = restoredKinds.get(point?.coordinateSource);
      if (!kind || coordinateAddressHash(basicAddress) !== addressHash) return row;
      // The resolver has validated the full evidence and dataset before this projection.
      const campus = kind === 'CAMPUS' && point.representative?.kind === 'CAMPUS' && point.evidenceSource === 'OPEN_ADDRESS_DATA';
      if (!campus && !['OFFICIAL_ADDRESS_DATA','OFFICIAL_PARCEL_DATA',GEOAPIFY_BUILDING_EVIDENCE].includes(point.evidenceSource)) return row;
      const displayOnly = campus || point.representative?.policy === DISPLAY_REPRESENTATIVE_POLICY;
      const verifiedLocation = {addressHash, lat:point.lat, lng:point.lng, kind, ...(displayOnly ? {displayOnly:true} : {})};
      added.push([customerCode, verifiedLocation]);
      return {...row, verifiedLocation, coordinateRecoverySource:recoveredSource};
    });
    const result = added.length ? {...base, rows, ref:{...base.ref,
      version:syncDigest([base.ref.version, added]), registrationVersion:base.ref.version}} : base;
    saved = {base, ledger, registry, snapshot, result};
    markStartup('coordinateLink',linkAt);
    return result;
  }

  function refresh() {
    if (now() < nextRead) return pending;
    pending ??= Promise.resolve().then(() => recoveryStore.read()).then(install)
      .catch(() => { /* Keep the existing validated version on a failed read. */ })
      .finally(() => {
        pending = null;
        nextRead = now() + 60_000;
      });
    return pending;
  }

  return {
    refresh,
    historicalReader:()=>resolver?.getHistorical,
    lastVerified:() => project(baseReader.lastVerified?.()),
    async read() {
      void refresh();
      return project(await baseReader.read());
    }
  };
}

export function isSharedFixedCoordinate(row) {
  return row?.coordinateRecoverySource === recoveredSource;
}
