// Enrich a selected, authenticated 90-day dispatch projection with ONE official
// Osan dispatch day. No remote source fallback, monthly extrapolation, or order
// amount substitution. The existing WMS reader owns signed revision caching.
import { WMS_OFFICIAL_ROUND_SOURCE } from './stageWmsOfficialRound.js';

function add(a,b) {
  if (!Number.isSafeInteger(b) || !Number.isSafeInteger(a+b)) throw Error('WMS_AMOUNT_INVALID');
  return a+b;
}

export async function withFranchiseWmsDay(rows, date, readWmsExport) {
  if (!rows.length || typeof readWmsExport !== 'function' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return rows;
  try {
    const day=await readWmsExport(date);
    if (day?.date!==date || day.center!=='osan' || day.source!==WMS_OFFICIAL_ROUND_SOURCE ||
        day.sourceComplete!==true || !Array.isArray(day.vehicles)) return rows;
    const selected=new Set(rows.map(([code])=>code)), totals=new Map();
    let total=0, planned=0, count=0;
    for (const group of day.vehicles) {
      if (!group.vehicle || !Array.isArray(group.details)) return rows;
      const seen=new Set();
      let subtotal=0;
      for (const {customerCode:code,amount} of group.details) {
        if (!/^[A-Z]\d{1,20}$/.test(code) || seen.has(code)) return rows;
        seen.add(code);
        subtotal=add(subtotal,amount);
        if (group.vehicle!=='미배정' && selected.has(code)) totals.set(code,add(totals.get(code)??0,amount));
      }
      if (subtotal!==group.detailTotal || Math.abs(subtotal-group.amount)>10 || group.deliveryCount<seen.size) return rows;
      planned=add(planned,group.amount);
      total=add(total,subtotal);
      count=add(count,group.deliveryCount);
    }
    if (planned!==day.total || total!==day.total || count!==day.deliveryCount || !totals.size) return rows;
    return rows.map(row=>{
      const [code,counts]=row;
      if (!totals.has(code)) return row;
      const copy=counts.slice();
      copy[4]={...copy[4],wmsDate:date,wmsAmount:totals.get(code)};
      return [code,copy];
    });
  } catch {
    // WMS is optional. Leave all unrelated dispatch and delivery observations intact.
    return rows;
  }
}
