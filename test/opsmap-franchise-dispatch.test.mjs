import test from 'node:test';
import assert from 'node:assert/strict';
import {withObservedDays,dispatchDayCounts,mountRecentOperations} from '../src/stageRecentOperations.js';
import {WMS_OFFICIAL_ROUND_SOURCE} from '../src/stageWmsOfficialRound.js';
const endDate='2026-12-12';
test('partial evidence deduplicates by day and ignores dispatch-only, out-of-window and unselected codes',()=>{
 const rows=[['S1',[1,1,1,{}]]];
 const day={date:endDate,source:'freshon_orders',rows:[{customerCode:'S1',evidence:'order_confirmed'}]};
 const delivery={date:endDate,source:'delivery_admin',rows:[{customerCode:'S1',evidence:'delivery_completed'}]};
 const result=withObservedDays(rows,{days:[day,day,delivery,{...delivery,date:'2026-08-01'},{...day,date:'2026-12-13'},
  {...delivery,date:'2026-12-03',rows:[{customerCode:'S1',evidence:'dispatch_confirmed'}]}]},endDate);
 assert.deepEqual(result[0][1][4],{orderDays90:1,lastOrder:endDate,orderMonths:{'2026-12':1},deliveryMonths:{'2026-12':1},
 delivered90:1,delivered60:1,delivered30:1,lastDelivery:endDate});
 assert.equal(rows[0][1].length,4);
});
const batches=Array.from({length:90},(_,i)=>['osan','honam','yeongnam'].map(centerKey=>({date:new Date(Date.parse(endDate)-i*86400000).toISOString().slice(0,10),centerKey,codes:i%2?['S1']:['S2','S1']}))).flat();
test('count code once a day across centers, exact periods, fail closed on gaps',()=>{
 const source={version:'v1',endDate,batches};
 const {rows}=dispatchDayCounts(source);
 assert.deepEqual(rows.map(([code,v])=>[code,v.slice(0,3)]),[['S2',[15,30,45]],['S1',[30,60,90]]]);
 assert.deepEqual(rows[1][1][3],{'2026-09':17,'2026-10':31,'2026-11':30,'2026-12':12});
 assert.throws(()=>dispatchDayCounts({...source,batches:batches.slice(1)}));
});
test('prior cohort comparison and official WMS are independent of order and completion evidence',async()=>{
 let handler,response,missing=false,invalid=false;
 const days=batches.map(b=>({...b,codes:b.date===endDate?b.centerKey==='osan'?['S1','S2']:['S3']:[]}));
 const readOperating=Object.assign(async()=>({notModified:true}),{confirmedWindow:async()=>({version:'v1',endDate,batches:days}),
   outgoingDayCodes:()=>missing?null:new Set(['S2'])});
 const readWmsExport=async date=>({source:WMS_OFFICIAL_ROUND_SOURCE,sourceComplete:true,date,center:'osan',total:invalid?12:11,
   deliveryCount:1,vehicles:[{vehicle:'103',amount:11,detailTotal:11,deliveryCount:1,details:[{customerCode:'S1',amount:11}]}]});
 mountRecentOperations({get:(url,a,b)=>handler=b},{requireStaff:(q,r,next)=>next(),readOperating,readWmsExport});
 const request=()=>handler({query:{operating:'dispatch-days'},get:k=>k.endsWith('Selection')?'Bw==':'v1'},
   {set(){return this},vary(){return this},json(data){response=new Map(data.rows)}});
 await request();
 assert.deepEqual(response.get('S1')[4],{newCount:1,entryDate:endDate,entryType:'운영 범위 편입',wmsAmount:11,wmsDate:endDate});
 assert.deepEqual(response.get('S2')[4],{newCount:0});
 assert.equal(response.get('S3')[4].wmsAmount,undefined);
 invalid=missing=true;
 await request();assert.equal(response.get('S1')[4],undefined);assert.equal(response.get('S1')[2],1);
});
test('dispatch analytics requires staff and exact operating version',async()=>{
 let fn,checks=0,status=200,output;
 const auth=(req,res,next)=>{checks++;return next();};
 mountRecentOperations({get:(url,a,b)=>{assert.equal(a,auth);fn=b;}},{requireStaff:auth,readOperating:Object.assign(async v=>({notModified:v==='v1'}),{confirmedWindow:async()=>({version:'v1',endDate,batches})})});
 const res={set(){return this},vary(){return this},status(n){status=n;return this},json(data){output=data}};
 await fn({query:{operating:'dispatch-days'},get:()=> 'old'},res);
 assert.equal(status,409);assert.equal(output.rows,undefined);
 await fn({query:{operating:'dispatch-days'},get:k=>k.endsWith('Selection')?'AQ==':'v1'},res);
 assert.equal(checks,1);assert.equal(output.rows.length,1);assert.equal(output.rows[0][0],'S1');
});

test('panel never loads evidence, concurrent details share WMS and check version before return',async()=>{
 let handler,calls=0,observed=0,finish;
 const gate=new Promise(resolve=>{finish=resolve});
 const readOperating=Object.assign(async()=>({notModified:true}),{confirmedWindow:async()=>({version:'v1',endDate,batches})});
 const readWmsExport=async()=>{calls++;await gate;return null};
 const read={ledger:async()=>{observed++;return null}};
 mountRecentOperations({get:(url,a,b)=>handler=b},{requireStaff:(q,r,next)=>next(),readOperating,readWmsExport,read});
 const request=kind=>handler({query:{operating:'dispatch-days'},get:k=>k.endsWith('Selection')?'AQ==':k.endsWith('Projection')?kind:'v1'},
   {set(){return this},vary(){return this},json(data){return data.rows}});
 assert.deepEqual(await request('days-only'),[['S1',[null,null,90]]]);
 assert.equal(calls+observed,0);
 const area=await request('area-days');
 assert.equal(calls,0);assert.equal(observed,1);assert.deepEqual(area[0][1].slice(0,3),[30,60,90]);
 const pending=Promise.all([request(),request()]);
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(calls,1);assert.ok(observed>0);
 finish();assert.deepEqual(...await pending);
});
