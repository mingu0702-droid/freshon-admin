import { readFileSync } from 'node:fs';
import { coordinateAddressHash } from './opsmap-abc/opsmapAutoCoordinates.js';
import { createOfficialAddressLookup } from './opsmapOfficialAddressLookup.js';
import { syncSha256 } from './opsmapSyncGeneration.js';

const path = new URL('./data/opsmap-official-coordinate-supplement.json', import.meta.url);
const revision = 'a1c60cba60f5ae4c0adc70b7c87fe21841daa31363d438e7648b84a95d6b74e4';

export function withOfficialBuildingSupplement(catalog) {
  const bytes = readFileSync(path);
  if (syncSha256(bytes) !== revision) throw Error('COORDINATE_SUPPLEMENT_DIGEST');
  const { index, postcodes } = JSON.parse(bytes.toString('utf8'));
  const serialized = Buffer.from(JSON.stringify(index));
  const official = createOfficialAddressLookup(serialized, { sha256: syncSha256(serialized) });

  function resolve(address, postcode) {
    const point = official.resolve(address);
    const verifiedPostcode = point && postcodes[point.buildingSha256];
    if (!/^\d{5}$/.test(verifiedPostcode || '') || postcode && postcode !== verifiedPostcode) return null;
    return { ...point, sourceDataset: index.source, customerAddressHash: coordinateAddressHash(address) };
  }

  return {
    ...(catalog.canResolve && {
      canResolve: (address, row) => Boolean(resolve(address, row?.postalCode)) || catalog.canResolve(address)
    }),
    evidenceRevision: (address, row) => resolve(address, row?.postalCode) ? revision : undefined,
    async resolveMany(addresses, customers = []) {
      const base = await catalog.resolveMany(addresses, customers);
      const approved = new Set(addresses);
      const byCode = new Map(customers.map(row => [row.customerCode, row]));
      return {
        status: base.status,
        resolve(address, code) {
          const previous = base.resolve(address, code);
          if (previous || !approved.has(address)) return previous;
          const row = byCode.get(code);
          return row?.address === address ? resolve(address, row.postalCode) : null;
        }
      };
    }
  };
}
