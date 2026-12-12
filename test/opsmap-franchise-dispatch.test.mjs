import test from 'node:test';
import assert from 'node:assert/strict';
import {withObservedDays,dispatchDayCounts,mountRecentOperations} from '../src/stageRecentOperations.js';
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
