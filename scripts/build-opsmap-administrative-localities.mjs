import { readFile, writeFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';

const source = new URL('../public/opsmap/assets/new-area-localities-v1.json.gz', import.meta.url);
const target = new URL('../src/opsmap-abc/administrative-localities.json', import.meta.url);
const evidence = JSON.parse(gunzipSync(await readFile(source)));
if (evidence.schema !== 'opsmap-area-locality-v1') throw new Error('Unexpected locality schema');

const localities = new Map(Object.keys(evidence.counties).map(key => [key, new Set()]));
for (const key of Object.keys(evidence.legal)) {
  const [county, name] = key.split('|');
  if (/^[가-힣\d.]+(?:읍|면|동|가)$/.test(name || '')) localities.get(county)?.add(name);
}
const rows = [...localities].map(([county, names]) => JSON.stringify([county, [...names].sort()]));
await writeFile(target, '[\n' + rows.join(',\n') + '\n]\n');
