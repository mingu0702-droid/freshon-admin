import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {performance} from 'node:perf_hooks';
import {recoveryCustomerCode} from '../src/opsmapCoordinateRecoveryQueue.js';

const started = performance.now();
if (process.argv.length < 4) throw Error('Pass both private verified fleet exports');
const unique = new Map(), dated = new Set(), existingSomeDay = new Set(), datedTotals = [];
let noCode = 0, normalized = 0, withRegisteredPoint = 0;
for (const file of process.argv.slice(2)) {
  const value = JSON.parse(await readFile(file, 'utf8'));
  const {date, route, amounts, registry} = value;
  assert(!dated.has(date) && route?.state === 'VERIFIED' && amounts?.state === 'VERIFIED' &&
    route.sourceComplete === true && typeof route.roundId === 'string' && route.roundId === amounts.roundId &&
    route.source === amounts.source && amounts.date === date && value.center === 'osan');
  dated.add(date);
  const stores = new Map(registry.stores.map(row => [recoveryCustomerCode(row.code), row]));
  let count = 0;
  const reasons = {};
  for (const row of route.rows) {
    const code = recoveryCustomerCode(row.customerCode);
    if (row.coordinateVerified === true) {
      if (code) existingSomeDay.add(code);
      continue;
    }
    count++;
    const reason = row.coordinateReason;
    reasons[reason] = (reasons[reason] ?? 0) + 1;
    if (!code) {
      noCode++;
      continue;
    }
    if (row.customerCode !== code) normalized++;
    if (stores.get(code)?.hasPoint) withRegisteredPoint++;
    const entry = unique.get(code) ?? {dates:new Set(), reasons:new Set()};
    entry.dates.add(date);
    entry.reasons.add(reason);
    // The employee export does not expose a verified dated address for these
    // rows. A registered point or another day's pin cannot supply that proof.
    unique.set(code,entry);
  }
  datedTotals.push({date, missingRecords:count, reasons});
}
const byReason = {};
for (const [code, entry] of unique) {
  const label = [...entry.reasons].sort().join('+');
  const bucket = byReason[label] ??= {customers:0, recovered:0, hasPinOnOtherDate:0};
  bucket.customers++;
  if (existingSomeDay.has(code)) bucket.hasPinOnOtherDate++;
}
console.log(JSON.stringify({datedTotals, uniqueCustomers:unique.size, noCode, normalized,
  withRegisteredPoint, byReason, providerCalls:0, writes:0,
  elapsedMs:Math.round(performance.now()-started), peakProcessRssMiB:+(process.resourceUsage().maxRSS/1024).toFixed(2)}, null, 2));
