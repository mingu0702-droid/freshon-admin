import test from 'node:test';
import assert from 'node:assert/strict';
import {officialDay,officialPeriod,indexedRange,verifiedAmountDay} from '../src/opsmapWmsAmountWindow.js';
import {dispatchPeriodDates,projectDispatchPeriodDay} from '../src/opsmapDispatchPeriod.js';
import {WMS_OFFICIAL_ROUND_SOURCE as source} from '../src/stageWmsOfficialRound.js';
import {summarizeDispatchPeriod} from '../public/opsmap/dispatch-reference-period.mjs';
import {createDispatchReference} from '../public/opsmap/dispatch-reference.mjs';
import {dispatchDailyRoster} from '../public/opsmap/dispatch-reference-v4.mjs';

const end='2026-12-16';
const entries=n=>new Map(dispatchPeriodDates(end,n).map(date=>[date,{date,observedAt:date+'T01:00:00.000Z',sha256:'a'.repeat(64)}]));
function fixture(date,empty=false){
  const pair={state:'VERIFIED',observedAt:date+'T01:00:00.000Z',roundId:'a'.repeat(32),source};
  const rows=empty?[]:[{vehicle:'101',customerCode:'S10001',amountReview:{officialAmount:0,freshonAmount:10}}];
  return {contract:'opsmap-dispatch-reference-v1',center:'osan',date,route:{...pair,sourceComplete:true,unassigned:0,rows},
    amounts:{...pair,date,sourceTotals:{amount:0,deliveryCount:rows.length},vehicles:empty?[]:[{vehicle:'101',amount:0}]}};
}
test('calendar distinguishes an internal gap, a pending date, historical cutoff and unavailable index',()=>{
  const table=entries(19);
  table.delete('2026-12-12');
  assert.deepEqual(indexedRange(table,'2026-12-17'),{state:'INDEXED',first:'2026-11-28',last:end,
    todayPending:true,missing:['2026-12-12']});
  assert.deepEqual(indexedRange(null,end),{state:'UNAVAILABLE'});
  assert.deepEqual(indexedRange(new Map(),end),{state:'EMPTY'});
});
test('no estimates or supplemental amounts, even on missing Sunday, but keep dispatch and verified zeros',()=>{
  const table=entries(19),day=fixture(end),sun='2026-12-13';
  assert.equal(officialDay(fixture(sun,true),table,end).amountWindow.day,'CLOSED');
  assert.equal(officialDay(fixture(sun,true),null,end).amountWindow.day,'UNVERIFIED');
  assert.equal(officialDay(fixture(sun,true),new Map(),end).amountWindow.day,'MISSING');
  assert.equal(officialDay(fixture(sun),table,end).amountWindow.day,'VERIFIED');
  assert.equal(createDispatchReference(officialDay(day,table,end),[],end).amountTotal,0);
  for(const invalid of [null,new Map(),new Map([[end,{observedAt:'stale'}]])]){
    const snapshot=officialDay(day,invalid,end);
    const model=createDispatchReference(snapshot,[],end);
    assert.equal(model.amountTotal,null);
    assert.equal(dispatchDailyRoster(model).length,1);
    assert.equal(snapshot.route.rows[0].amountReview,undefined);
    assert(day.route.rows[0].amountReview);
  }
  for(const override of [{source:'WMS_CONFIRMED_DISPATCH_FRESHON_JSON'},{roundId:'b'.repeat(32)},
    {sourceTotals:{deliveryCount:1,amount:999}},{date:sun}]){
    assert.equal(officialDay({...day,amounts:{...day.amounts,...override}},table,end).amountWindow.day,'UNVERIFIED');
  }
});
for(const days of [7,30,60,90])test(days+' days require full, stable dated evidence, including rest days',()=>{
  const all=entries(days);
  const dates=[...all].map(([date,entry])=>{
    const day=fixture(date,new Date(date).getUTCDay()===0);
    assert(verifiedAmountDay(day,entry));
    return {...projectDispatchPeriodDay(day),amountObservedAt:day.amounts.observedAt};
  });
  const input={end,days,dates};
  const limited=officialPeriod(input,entries(19),entries(19),end);
  assert.equal(limited.amountWindow.ready,days<=19);
  assert.equal(limited.amountWindow.missingDays.length,Math.max(0,days-19));
  const complete=officialPeriod(input,all,all,end);
  assert.equal(complete.amountWindow.ready,true);
  assert.equal(summarizeDispatchPeriod(complete,new Set(['101'])).wms.length,days);
  const changed=new Map(all);
  changed.set(end,{...all.get(end),sha256:'b'.repeat(64)});
  const corrupt=structuredClone(input);
  corrupt.dates.at(-1).officialRound=false;
  for(const result of [officialPeriod(input,all,changed,end),officialPeriod(corrupt,all,all,end)]){
    assert.deepEqual(result.amountWindow.missingDays,[end]);
    assert.deepEqual(result.amountWindow.absentDays,[]);
    assert(result.dates.every(day=>!day.amounts.length));
    const history=summarizeDispatchPeriod(result,new Set(['101']));
    assert.equal(history.verified.length,days);
    assert.deepEqual(history.wms,[]);
    assert.deepEqual(history.vehicles.get('101').trend,[]);
  }
});
