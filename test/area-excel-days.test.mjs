import assert from 'node:assert/strict';
import test from 'node:test';
import XlsxPopulate from 'xlsx-populate';
import XLSX from 'xlsx';
import '../public/opsmap/map-period-ui.js';
import '../public/opsmap/phase2b-ui-helpers.js';
import {buildOpsmapResultsXlsx} from '../public/opsmap/opsmap-results-xlsx.mjs';

const ui = globalThis.MapPeriodUi;
const cases = [
  ['월~토','월 화 수 목 금 토','일치'],
  [['금','수','월','월'],'월,수,금','일치'],
  ['화/목/토','토 목 화','일치'],
  ['월 수 금','화 목 토','불일치'],
  ['월 수 금','월 수 금 토','불일치'],
  ['미확인','미확인','미확인'],
  ['월수금',null,'미확인'],
  ['',[],'미확인'],
  ['월~금','월~토','불일치'],
  ['월요일, 수요일, 금요일','금 · 수  월','일치'],
  ['월~금','월 화 수 목 금','일치'],
  ['월수금','월수금','일치','PARTIAL'],
  ['월수금','월~토','일치','PARTIAL','화목토'],
  ['월수금','월수금','일치','PARTIAL',null],
  ['미확인','월수금','미확인']
];
const example = ([days,near,,state,extra],i) => ({
  originalAddress:'검증 주소 '+i,originalCustomer:'표본',decision:'O',areaCenter:'osan',
  nearestStoreCode:'00001',nearestDistanceMeters:123,nearestDistance:0.123,
  nearestDispatch:[{vehicle:'154',weekdays:days},...(extra!==undefined?[{vehicle:'155',weekdays:extra}]:[])],
  fixedNearbyWeekdays:near,fixedNearbyWeekdayState:state,dispatchStale:false,
  dispatchCheckedAt:'2026-12-17T01:00:00Z',evidence:'근거',nearestBaseVehicle:'154'
});
test('신규권역 XLSX 전용 요일 비교, 상태와 결재 열 보존, 일괄 출력',async()=>{
  const areaResults=Array.from({length:1000},(_,i)=>example(cases[i%cases.length],i));
  areaResults.push({originalAddress:'',originalCustomer:''});
  const date='2026-12-17', detailRows=ui.areaExportRows(areaResults,date);
  const args={workflow:'area',detailHeadings:ui.areaExportHeadings,detailRows,areaResults,
    postcodes:areaResults.map((_,i)=>i===1000?'':'01234')};
  const before=JSON.stringify(args);
  const file=await buildOpsmapResultsXlsx(args,XlsxPopulate);
  assert.equal(JSON.stringify(args),before);
  const data=await file.blob.arrayBuffer(), book=XLSX.read(data,{bookFiles:true,cellStyles:true});
  const sheet=book.Sheets['상세 근거'];
  const table=XLSX.utils.sheet_to_json(sheet,{header:1,defval:'',blankrows:true});
  assert.deepEqual(table[3].slice(11,16),['최근접 호차','최근접 매장 배정 요일','500m 내 배정 배송요일','배송요일 일치 여부','배차표 기준일·확인 상태']);
  assert.equal(sheet['!autofilter'].ref,'A4:U1005');
  assert.equal(sheet['!cols'][12].width,sheet['!cols'][13].width);
  assert.match(String(book.files['xl/worksheets/sheet1.xml'].content),/topLeftCell="A5"/);
  for(let i=0;i<1000;i++){
    const r=table[i+4], old=detailRows[i], c=cases[i%cases.length];
    assert.deepEqual(r.slice(0,11),old.slice(0,11));
    assert.deepEqual(r.slice(16),[...old.slice(14),'01234']);
    assert.equal(r[11],old[6]); assert.equal(r[14],c[2]);assert.equal(r[14],ui.areaDayComparison(areaResults[i]).comparison);
    assert.ok(r[15].includes(old[12]));
    if(c[3])assert.match(r[15],/500m 내 일부 자료 미확인/);
    if(c[4]!==undefined)assert.ok(r[15].includes(old[11]));
    for(const s of r.slice(12,14)) assert.match(s,/^(?:[월화수목금토일](?: [월화수목금토일])*)?$/);
  }
  assert.deepEqual(table[4].slice(11,15),['154호','월 화 수 목 금 토','월 화 수 목 금 토','일치']);
  assert.deepEqual(table[1004],Array(21).fill(''));
  const reopened=(await XlsxPopulate.fromDataAsync(data)).sheet(0);
  for(const col of ['L','O'])assert.equal(reopened.cell(col+'5').style('horizontalAlignment'),'center');
  assert.equal(reopened.cell('O5').style('fill').color.rgb,'FFDFF5E4');
  assert.equal(reopened.cell('O5').style('bold'),true);
  assert.equal(reopened.cell('O8').style('fill').color.rgb,reopened.cell('N8').style('fill').color.rgb);
});
