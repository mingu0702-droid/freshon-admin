import assert from 'node:assert/strict';
import test from 'node:test';
import {dispatchDistances,projectConfirmedPostalDensity,projectPostalDispatchDensity,projectPostalOperations} from '../src/shadowCoverage/postalOperations.js';

const order='order_confirmed', dispatch='dispatch_confirmed', delivery='delivery_completed';
const dates=(date,centerKey,entries)=>({date,centerKey,rows:entries.map(([customerCode,evidence])=>({customerCode,evidence}))});
const assignments=new Map([
  ['S1',{area:6241,registered:true,center:0}], ['S2',{area:6241,registered:true,center:0}],
  ['S3',{area:6241,registered:true,center:0}], ['S4',{area:6253,registered:true,center:0}],
  ['S5',{area:6241,registered:true,center:1}], ['S6',{area:null,reviewArea:6241,registered:true,center:0}],
  ['S7',{area:6241,registered:false,center:0}],
]);
const ledger={startDate:'2026-08-26',endDate:'2026-11-23',days:[
  dates('2026-09-14','osan',[['S4',dispatch]]),
  dates('2026-10-01','osan',[['S2',delivery]]),
  dates('2026-11-16','osan',[['S3',delivery]]),
  dates('2026-11-17','osan',[['S1',delivery],['S2',order]]),
  dates('2026-11-23','osan',[['S1',order],['S1',dispatch],['S1',dispatch],['S6',delivery],['S7',order],['S8',dispatch]]),
  dates('2026-11-23','yeongnam',[['S1',delivery],['S5',order]]),
  dates('2026-11-24','osan',[['S2',delivery]]),
]};

test('postal operations count distinct verified customers by evidence, retaining earlier stronger evidence',()=>{
  const report=projectPostalOperations(ledger,assignments,{days:7,center:'osan',end:'2026-11-23'});
  assert.deepEqual(report.period,{days:7,start:'2026-11-17',end:'2026-11-23'});
  assert.equal(report.publishedThrough,'2026-11-23');
  assert.deepEqual(report.areas.get(6241).counts,{registered:3,observed:2,orders:2,dispatch:1,completed:1});
  assert.deepEqual([...report.areas.get(6241).members],[['S1',7],['S2',1],['S3',0]]);
  assert.equal(report.summary.unplaced,3);
  assert.equal(report.areas.get(6253).counts.observed,0);
  assert.equal(report.summary.missingAreas,1);
});

test('each supported window and center uses its own positive records with no geometry guess',()=>{
  for(const [days,completed,confirmedDispatch] of [[7,1,1],[30,2,1],[60,3,1],[90,3,2]]){
    const report=projectPostalOperations(ledger,assignments,{days,center:'osan',end:'2026-11-23'});
    assert.deepEqual([report.summary.completed,report.summary.dispatch],[completed,confirmedDispatch]);
  }
  const yeongnam=projectPostalOperations(ledger,assignments,{days:7,center:'yeongnam',end:'2026-11-23'});
  assert.equal(yeongnam.summary.completed,0);
  assert.equal(yeongnam.summary.unplaced,1);
  assert.deepEqual([...yeongnam.areas.get(6241).members],[['S5',1]]);
});

test('dispatch density counts one confirmed customer per date and center, and leaves unmatched evidence visible',()=>{
  const day=(date,centerKey,source,rows,coverage='partial')=>({...dates(date,centerKey,rows),source,coverage});
  const archive={endDate:'2026-11-25',days:[
    day('2026-09-10','osan','wms_dispatch',[['S1',dispatch]]),
    day('2026-10-29','osan','wms_dispatch',[['S1',dispatch]]),
    day('2026-11-24','osan','wms_dispatch',[['S1',dispatch],['S1',dispatch],['S2',dispatch]]),
    day('2026-11-25','osan','wms_dispatch',[['S1',dispatch],['S3',dispatch],['S4',dispatch]]),
    day('2026-11-25','yeongnam','wms_dispatch',[['S3',dispatch]]),
    day('2026-11-25','honam','wms_dispatch',[]),
    day('2026-11-25','osan','delivery_admin',[['S5',delivery],['S6',dispatch]]),
    day('2026-11-25','osan','freshon_orders',[['S7',order]]),
  ]};
  const points=new Map([['S1',{area:6241,center:'osan'}],['S3',{area:6253,center:'yeongnam'}],
    ['S4',{area:6254,center:'osan'}],['S5',{area:6241,center:'osan'}],['S6',{area:6241,center:'osan'}]]);
  const read=(days,center)=>projectPostalDispatchDensity(archive,points,{
    days,center,end:'2026-11-25',highAt:100,areaSize:id=>new Map([[6241,.01],[6253,1]]).get(id)
  });
  assert.deepEqual([7,30,60,90].map(days=>read(days,'osan').summary.located),[2,3,3,4]);
  const recent=read(7,'all');
  assert.deepEqual(recent.summary,{located:3,unlocated:3,observedScopeDays:3,missingScopeDays:18});
  assert.equal(recent.observedDays,2);
  assert.deepEqual(recent.tones,[[6241,'HIGH'],[6253,'LOW']]);
  assert.deepEqual(recent.areas.get(6241),{areaKm2:.01,dispatchCount:2,density:200});
  assert.equal(read(7,'honam').observedDays,0);
  assert.deepEqual(read(7,'honam').tones,[]);
});

test('sealed dispatch density separates dated dispatches, unique stores and three relative bands',()=>{
  const data={endDate:'2026-12-02',batches:[
    {date:'2026-09-04',centerKey:'osan',codes:['S1']},
    {date:'2026-12-01',centerKey:'osan',codes:['S1','S2']},
    {date:'2026-12-02',centerKey:'osan',codes:['S1','S2','S3','S4']},
    {date:'2026-12-02',centerKey:'yeongnam',codes:['S4']},
    {date:'2026-12-02',centerKey:'honam',codes:[]},
  ]};
  const locations=new Map([['S1',{area:6241,center:'osan'}],['S2',{area:6242,center:'osan'}],
    ['S3',{area:6243,center:'osan'}],['S4',{area:6241,center:'yeongnam'}]]);
  const report=projectConfirmedPostalDensity(data,locations,{days:30,center:'osan',areaSize:()=>1});
  assert.deepEqual(report.period,{days:30,start:'2026-11-03',end:'2026-12-02'});
  assert.deepEqual(report.summary,{located:5,unlocated:1,operatingStores:3,observedScopeDays:2,missingScopeDays:28});
  assert.equal(report.areas.get(6241).dispatchCount,2);
  assert.equal(report.areas.get(6241).members.size,1);
  assert.deepEqual(report.areas.get(6241).members.get('S1'),{lastDispatchDay:'2026-12-02',dispatchCount:2});
  assert.equal(report.areas.get(6241).lastDispatchDay,'2026-12-02');
  assert.deepEqual(report.tones,[[6241,'HIGH'],[6242,'HIGH'],[6243,'LOW']]);
  const all=projectConfirmedPostalDensity(data,locations,{days:90,center:'all',areaSize:()=>1});
  assert.deepEqual(all.tones,[[6241,'HIGH'],[6242,'MEDIUM'],[6243,'LOW']]);
  assert.equal(all.summary.observedScopeDays,5,'verified zero counts as a covered center day');
  assert.equal(all.summary.operatingStores,4);
  assert.deepEqual([...all.areas.get(6241).members],[
    ['S1',{lastDispatchDay:'2026-12-02',dispatchCount:3}],
    ['S4',{lastDispatchDay:'2026-12-02',dispatchCount:1}],
  ]);
  assert.deepEqual(dispatchDistances(all.active.keys(),new Map([
    ['S1',{lat:37.001,lng:127}],['S2',{lat:37.007,lng:127}],['S4',{lat:35,lng:127}]
  ]),[37,127],1000),{nearest:111,nearby500:1,nearby:2,radius:1000});
});
