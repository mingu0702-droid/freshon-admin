import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {buildFranchiseExcel} from '../public/opsmap/franchise-excel.mjs';
const XLSX=createRequire(process.env.WMS_TEST_MODULES||import.meta.url)('xlsx');
const entry=(code,brand,located,area='경기도')=>({code,brand,located,province:{label:area},district:{label:area+' 남양주시'},row:{customerCode:code,customerName:'=1+1',postalCode:'01234',address:'가상로 1',baseVehicleGroup:'osan',baseVehicle:'102',baseVehicleSource:'FIXED_DISPATCH_PRIMARY',baseVehicleState:'VERIFIED_MASTER'},latest:'2026-12-11',stats:{dispatch90:31,dispatch30:10,dispatch60:20}});
const a=entry('001','가',true),b=entry('002','가',false),c=entry('003','나',true),d=entry('004','가',true,'서울');
const entries=[a,b,c,d,a];
const context={entries,allRows:entries.map(e=>e.row),province:'경기도',district:'경기도 남양주시',asOf:'2026-12-12',selection:new Set(['가'])};
function read(scope,sheets){
  const bytes=buildFranchiseExcel(context,scope,sheets);
  return XLSX.read(bytes,{type:'array',bookFiles:true});
}
test('current, selected nationwide and full franchise exports retain missing points and distinct codes',()=>{
  for(const [scope,n] of [['current',2],['selected',3],['all',4]]){
    const wb=read(scope);
    assert.equal(wb.SheetNames.length,6);
    const rows=wb.Sheets[wb.SheetNames[2]];
    assert.equal(XLSX.utils.sheet_to_json(rows,{header:1}).length,n+4);
    assert.equal(rows.C5.v,'001');assert.equal(rows.R5.v,'01234');assert.equal(rows.B5.f,undefined);
    assert.equal(rows.AF5.v,31);assert.equal(rows.AH5.v,10);assert.equal(rows.AI5.v,20);
    assert.equal(rows.AG6.v,'아니요');assert.equal(rows.Y5,undefined);assert.equal(rows.N5,undefined);
    assert.equal(wb.Sheets[wb.SheetNames[0]].C5.v,scope==='current'?2:3);
    assert.equal(wb.Sheets[wb.SheetNames[3]].F5.v,4);
    assert.ok(rows['!autofilter']);
    assert.match(new TextDecoder().decode(wb.files['xl/worksheets/sheet3.xml'].content),/state="frozen"/);
  }
  assert.equal(read('current',[3,6]).SheetNames.length,2);
  assert.throws(()=>read('current',[]));
});

test('verified dispatch days and partial order/delivery evidence use separate bases and retain missing data',()=>{
  const stats={dispatch90:31,dispatch30:10,dispatch60:20,months:{'2026-11':21,'2026-12':10},orderDays90:2,
    delivered90:1,lastOrder:'2026-12-03',lastDelivery:'2026-12-04',orderMonths:{'2026-12':2},deliveryMonths:{'2026-12':1}};
  const wb=XLSX.read(buildFranchiseExcel({...context,entries:[{...a,stats},{...b,stats:{dispatch90:1,months:{'2026-11':1}}}]},'all'));
  const [summary,area,detail,,months]=wb.SheetNames.map(name=>wb.Sheets[name]);
  assert.equal(summary.L5.v,32);assert.equal(summary.T5.v,2);assert.equal(summary.U5.v,1);
  assert.equal(area.I5.v,1);assert.equal(area.N5.v,32);
  assert.equal(detail.K5.v,stats.lastDelivery);assert.equal(detail.U5.v,stats.lastOrder);assert.equal(detail.Y5,undefined);
  assert.equal(detail.N6,undefined);assert.equal(detail.Z6,undefined);
  assert.equal(months.F7.v,22);assert.equal(months.F8.v,10);assert.equal(months.E7,undefined);
  assert.equal(months.E8.v,2);assert.equal(months.N8.v,1);
});

test('Osan WMS amounts cover only matched codes on the same date and never become order amounts',()=>{
  const entries=[{...a,stats:{wmsDate:context.asOf,wmsAmount:2500,entryType:'운영 범위 편입',entryDate:context.asOf}},
    {...b,stats:{wmsDate:'2026-12-11',wmsAmount:700}},c,{...d,stats:{wmsDate:context.asOf,wmsAmount:0}}];
  const wb=XLSX.read(buildFranchiseExcel({...context,entries},'all'));
  const [summary,,detail,,monthly,changes]=wb.SheetNames.map(name=>wb.Sheets[name]);
  assert.equal(summary.X5.v,2);assert.equal(summary.Y5.v,2500);assert.equal(summary.Y6,undefined);
  assert.equal(detail.AJ5.v,context.asOf);assert.equal(detail.AK5.v,2500);assert.equal(detail.AK6,undefined);
  assert.equal(detail.AK7.v,0);assert.equal(detail.V5,undefined);assert.equal(monthly.D8,undefined);
  assert.equal(changes.B5.v,'001');assert.equal(changes.J5.v,context.asOf);
  const empty=read('all',[6]);assert.match(empty.Sheets[empty.SheetNames[0]].A3.v,/이전 90일/);
});
