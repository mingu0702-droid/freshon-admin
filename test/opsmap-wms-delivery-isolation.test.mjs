import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createOpsmapDispatchReferenceReader} from '../src/opsmapDispatchReference.js';
import {dispatchPeriodDates} from '../src/opsmapDispatchPeriod.js';
import {officialDay} from '../src/opsmapWmsAmountWindow.js';
import {decodeWmsOfficialRound,encodeWmsOfficialRound} from '../src/stageWmsOfficialRound.js';
import {FRESHON_JSON_WMS_SOURCE} from '../src/stageFreshonWmsDispatch.js';
import {coordinateAddressHash} from '../src/opsmap-abc/opsmapAutoCoordinates.js';
import {deliverySourceObservation} from '../src/snapshotRefreshEvidence.js';
import {createDispatchReference} from '../public/opsmap/dispatch-reference.mjs';
import {summarizeDispatchPeriod} from '../public/opsmap/dispatch-reference-period.mjs';

// Synthetic official pairs. Two customer codes occupy one point. A third
// customer's present address cannot be substituted for its delivery address.
const end='2026-11-25';
const dates=dispatchPeriodDates(end,7);
const address='경기도 오산시 합성로 10';
const hash=coordinateAddressHash(address);
const point={lat:37.15,lng:127.04};
const stops=[['S91001',120],['S91002',230],['S91003',0]];
function fixtures(retained){
  const calendar=new Map(),exportsByDate=new Map();
  for(const date of dates){
    const scope={date,warehouse:'011',roundId:date.replaceAll('-',''),observedAt:date+'T00:00:00.000Z'};
    const assigned=new Date(date).getUTCDay()!==0;
    const route={WH_CD:'011',DLVRY_DATE:date,DISPATCH_YN:'Y',DISPATCH_NO:'D201',ROUTE_NM:'201'};
    const bytes=encodeWmsOfficialRound({
      plan:{...scope,rows:assigned?[{...route,SELL_AMT:350,STOP_LOC_CNT:3}]:[]},
      dispatch:{...scope,rows:assigned?stops.map(([code,amount],i)=>({
        ...route,DLVRY_NO:'T'+i,CUST_CD:code,SELL_AMT:amount
      })):[]}
    },date);
    const {data,roundId}=decodeWmsOfficialRound(bytes,scope);
    exportsByDate.set(date,{...data,roundId});
    calendar.set(date,{observedAt:scope.observedAt,sha256:createHash('sha256').update(bytes).digest('hex')});
  }
  const readWmsExport=date=>exportsByDate.get(date);
  readWmsExport.officialCalendar=()=>calendar;
  readWmsExport.dates=dates;
  readWmsExport.addressEvidence=date=>({
    date,center:'osan',observedAt:calendar.get(date).observedAt,source:FRESHON_JSON_WMS_SOURCE,sourceComplete:true,
    vehicles:[{vehicle:'201',details:stops.map(([customerCode])=>({customerCode,addressHash:hash,amount:999}))}]
  });
  const registry=new Map(stops.map(([code],i)=>[code,{customerCode:code,center:'osan',hasPoint:true,...point,
    addressHash:i===2?coordinateAddressHash('경기도 오산시 합성로 20'):hash}]));
  const pub={generation:'test-generation',registry};
  const calls={retained:0,live:0};
  const read=createOpsmapDispatchReferenceReader({
    getPublication:()=>pub,readWmsExport,
    readRetainedDated:async date=>{calls.retained++;return retained(date);},
    readDated:async()=>{calls.live++;throw Error('Unexpected live request');}
  });
  return {read,calls,calendar};
}

for(const [reason,retained] of [
  ['missing',()=>null],
  ['unavailable',()=>{throw Error('DELIVERY_SOURCE_READ_UNAVAILABLE');}]
]){
  test('Official WMS day and period keep dispatch independent of '+reason+' Delivery evidence',async()=>{
    const {read,calls,calendar}=fixtures(retained);
    const day=officialDay(await read.day(end),calendar,end);
    const model=createDispatchReference(day,[],end);
    assert.equal(day.amountWindow.day,'VERIFIED');
    assert.equal(model.wmsScopeComplete,true);
    assert.deepEqual(model.sourceTotals,{amount:350,deliveryCount:3});
    assert.deepEqual([...model.vehicles.keys()],['201']);
    const truck=model.vehicles.get('201');
    assert.equal(truck.storeCount,3);
    assert.equal(truck.waypointCount,3);
    assert.equal(truck.amount,350);
    assert.deepEqual([...truck.detail],stops);
    assert.deepEqual(truck.stops.map(row=>[row.customerCode,row.point]),
      [['S91001',point],['S91002',point],['S91003',null]]);
    assert.deepEqual(calls,{retained:0,live:0});

    const period=await read.period(end,7);
    assert.deepEqual(calls,{retained:7,live:0});
    assert.equal(period.amountWindow.ready,true);
    assert.ok(period.dates.every(day=>day.officialRound&&!Object.hasOwn(day,'completed')));
    const selected=new Set(['201']);
    const dispatch=summarizeDispatchPeriod(period,selected);
    assert.deepEqual(dispatch.wms,dates);
    assert.equal(dispatch.vehicles.get('201').stops,18);
    assert.deepEqual(dispatch.vehicles.get('201').trend,dates.filter(d=>new Date(d).getUTCDay()!==0).map(d=>[d,350]));
    const completed=summarizeDispatchPeriod(period,selected,'completed');
    assert.deepEqual(completed.completed,[]);
    assert.deepEqual(completed.partialCompleted,[]);
    assert.equal(completed.vehicles.get('201').days,0);
  });
}

test('Only recorded completion is counted and it cannot replace the official route or repair a missing amount day',async()=>{
  const {read,calls,calendar}=fixtures(date=>date!==end?null:{
    date,centerScope:'osan',sourceReadState:'STALE_VERIFIED',generatedAt:date+'T07:00:00.000Z',
    sourceObservation:deliverySourceObservation([{deliveryDate:date},{deliveryDate:date}],
      {date,pages:1,complete:true,resolveVehicle:()=>true}),
    vehicles:[{vehicle:'205',stops:stops.slice(0,2).map(([customerCode],i)=>({customerCode,address,appRecorded:i===0}))}]
  });
  calendar.delete(dates[0]);
  const period=await read.period(end,7);
  assert.equal(period.amountWindow.ready,false);
  assert.deepEqual(period.amountWindow.missingDays,[dates[0]]);
  assert.ok(period.dates.every(day=>!day.wmsVerified&&day.amounts.length===0));
  const last=period.dates.at(-1);
  assert.deepEqual(Object.keys(last.routes),['201']);
  assert.equal(last.routes['201'][0],3);
  assert.deepEqual(Object.keys(last.completed.routes),['205']);
  assert.equal(last.completed.routes['205'][0],1);
  assert.equal(calls.live,0);
});
