import assert from 'node:assert/strict';
import test from 'node:test';
import XlsxPopulate from 'xlsx-populate';
import XLSX from 'xlsx';
import '../public/opsmap/map-period-ui.js';
import { buildOpsmapResultsXlsx } from '../public/opsmap/opsmap-results-xlsx.mjs';

const logisticsHeaders = ['순번', '입력 주소', '검색 주소', '담당 물류센터', '배송예정 호차',
  '배송가능횟수', '배송주기', '근거 운영 매장', '직선거리', '비고 및 검토 사유',
  '고객정보', '근거 매장 고객코드', '배차표 기준일·확인 상태', '호차 후보', '용차비 산정 근거',
  '조회 위도', '조회 경도', '좌표 확인 상태', '검토 상태'];
const areaHeaders = ['주소(X)', '고객정보(Y)', '판단(BV)', '사유(BW)', '적용일자(BX)', '센터/권역(BY)',
  '가까운 등록 매장의 배차표상 호차', '가까운 등록 매장', '직선거리km', '가까운 등록 매장 고객코드',
  '직선거리m', '최근접 매장 배정 요일', '배차표 기준일·확인 상태', '500m 내 등록 매장 배송요일',
  '판정 근거', '위치 조회 상태', '500m 내 등록 매장 수', '최근접 등록 매장 기준호차'];

async function openResults(options) {
  const output = await buildOpsmapResultsXlsx(options, XlsxPopulate);
  assert.equal(output.blob.type, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  const data = await output.blob.arrayBuffer();
  const workbook = await XlsxPopulate.fromDataAsync(data);
  const archive = XLSX.read(data, { type: 'array', bookFiles: true });
  assert.deepEqual(archive.SheetNames, options.workflow==='area'?['상세 근거']:['결과','상세 근거']);
  assert.doesNotMatch(String(archive.files['xl/styles.xml'].content), /<fill\s*\/>|<fill>\s*<\/fill>/,
    'native readers require a pattern or gradient for each fill');
  return { ...output, archive, summary: workbook.sheet(0), detail: workbook.sheet('상세 근거') };
}

function checkTable(archive, sheetNumber, endColumn, lastRow) {
  const xml = String(archive.files['xl/worksheets/sheet' + sheetNumber + '.xml'].content);
  assert.match(xml, /<pane [^>]*state="frozen"[^>]*topLeftCell="A5"/);
  assert.match(xml, new RegExp('<autoFilter ref="A4:' + endColumn + lastRow + '"'));
  assert.match(xml, new RegExp('<mergeCell ref="A1:' + endColumn + '1"'));
}

const fill = cell => cell.style('fill').color.rgb;
const cells = (sheet, address) => sheet.range(address).value().map(row => row.map(value => value ?? ''));

test('logistics XLSX keeps all evidence and text values behind its eight-column result', async () => {
  const details = [
    [1, '서울 검증주소', '서울 검색주소', '오산센터', '00123', '주 6회', '월화수목금토',
      '운영 매장', 350, '회당 용차단가 120,000원 · 추가 용차비 0원',
      '=수식처럼 보이는 텍스트', '0000123', '2026-12-05 확인', '00123', '', 37.51, 127.03, 'EXTERNAL_VERIFIED', 'READY'],
    [2, '서울 미확인주소', '', '오산센터', '', '미확인', '미확인', '', '',
      '검토필요 · 회당 용차단가 120,000원 (권역 참고)', '', '', '미확인', '', '일부 요일 배정 미확인',
      37.53, 127.05, 'EXTERNAL_VERIFIED', 'REVIEW'],
    [3, '수원 검증 주소', '', '오산센터', '00123', '', '월수금', '운영 매장', 4321,
      '배송외권역 · 회당 용차단가 162,000원', '', '0000123', '2026-12-05 확인', '00123', '확인된 수원 단가',
      '', '', '', 'OUTSIDE'],
    [4, '제주시 법원로 1', '', '', '', '', '', '', '', '배송불가', '', '', '', '', '제주도 배송 제외', '', '', '', 'UNDELIVERABLE']
  ];
  const { filename, archive, summary, detail } = await openResults({
    workflow: 'logistics', lookupDate: '2026-12-05', detailHeadings: logisticsHeaders, detailRows: details
  });
  assert.equal(filename, '순증물류비검토.xlsx');
  assert.equal(summary.cell('A2').value(), '조회 기준일 2026-12-05');
  assert.deepEqual(cells(summary, 'A4:H8'), [
    ['주소', '물류센터', '배송가능횟수', '배송주기', '비고', '배송예정 호차', '회당 용차단가', '부족요일'],
    ...details.map(row=>[...[1,3,5,6,9,4].map(col=>row[col]),'',''])
  ]);
  assert.deepEqual(cells(detail, 'A4:S8'), [logisticsHeaders, ...details]);
  assert.equal(detail.cell('K5').formula(), undefined);
  assert.equal(fill(summary.cell('A4')), 'FFFFFF00');
  assert.equal(fill(detail.cell('A4')), 'FFFFFF00');
  assert.equal(summary.cell('A4').style('fontColor').rgb, 'FF000000');
  assert.equal(fill(summary.cell('A5')), 'FFFFFFFF');
  assert.equal(fill(summary.cell('A6')), 'FFFFFFFF');
  assert.equal(fill(summary.cell('F6')), 'FFFFFFFF');
  assert.equal(fill(summary.cell('F7')), 'FFFFFFFF');
  assert.equal(summary.cell('B5').style('border').left.style, 'thin');
  assert.equal(summary.cell('B5').style('border').left.color.rgb, 'FF000000');
  assert.equal(summary.cell('F4').style('border').bottom.color.rgb, 'FF000000');
  assert.equal(summary.cell('A6').style('wrapText'), true);
  assert.equal(summary.cell('E5').style('verticalAlignment'), 'center');
  assert.equal(summary.cell('E7').style('horizontalAlignment'), 'left');
  assert.equal(summary.cell('C7').value(), undefined);
  assert.equal(summary.column('A').width(), 46);
  checkTable(archive, 1, 'H', 8);
  checkTable(archive, 2, 'S', 8);
});

test('area XLSX projects existing decisions and nearest base vehicle without dropping the 18 original columns', async () => {
  const details = ['O', 'X', '검토필요'].map((decision, index) => [
    '조회 주소 ' + index, '000' + index, decision, '기존 사유 ' + index, '12-5', '서울',
    '실제 배차 076', '최근접 매장', 0.190, '0000123', 190, '월수금', '원본 기준일',
    '화목', '보존할 근거', 'STORED_VERIFIED', 2, '기준 103'
  ]);
  const {label} = globalThis.MapPeriodUi.logisticsDecisionBasis(
    {startDate:'2026-09-13', endDate:'2026-12-11', complete:true},
    {sourceObservationDate:'2026-12-11', stale:false});
  const { filename, archive, summary, detail } = await openResults({
    workflow: 'area', lookupDate: '2026-11-07', applyDate: '2026-12-12', decisionBasisLabel: label,
    detailHeadings: areaHeaders, detailRows: details
  });
  assert.equal(filename, '신규권역판정.xlsx');
  assert.equal(detail.cell('A2').value(), '기준호차 원장 기준일 2026.12.11 | 배차 조회기간 2026.09.13 ~ 2026.12.11   적용일 2026-12-12');
  assert.deepEqual(detail.range('A4:R7').value(), [areaHeaders, ...details]);
  assert.match(String(archive.files['[Content_Types].xml'].content),/sheet1\.xml/);
  assert.equal(detail.cell('I5').style('numberFormat'), '0.000');
  checkTable(archive, 1, 'R', 7);
});

test('an unavailable lookup date stays visibly unknown and malformed columns cannot be silently lost', async () => {
  const result = await openResults({
    workflow: 'area', lookupDate: '2026-02-30', applyDate: 'not a date',
    detailHeadings: areaHeaders, detailRows: []
  });
  assert.equal(result.summary, result.detail);
  assert.equal(result.detail.cell('A2').value(), '배차 조회기간 미확인');
  await assert.rejects(buildOpsmapResultsXlsx({
    workflow: 'area', detailHeadings: areaHeaders, detailRows: [['주소']]
  }, XlsxPopulate), /EXCEL_EXPORT_INVALID_ROWS/);
});

test('approval copy and download preserve blank rows, quotes, line breaks, km zero and limited days',async()=>{
  const ui=globalThis.MapPeriodUi;
  const item={originalAddress:'서울 "본점"',originalCustomer:'1층\n안쪽',address:'서울',decision:'O',nearestStore:'A "본점"\n1층',nearestDistance:0,fixedNearbyWeekdays:'월~토'};
  const rows=[item,{originalAddress:'',originalCustomer:''},item,
    {...item,address:'부산 중구',fixedNearbyWeekdays:['화','목','토'],areaCenter:'yeongnam'},
    {...item,address:'제주도',decision:'X',reason:'제주도'},
    {...item,address:'전북특별자치도',decision:'X',reason:'아파트',actualDispatchCenter:{state:'LATEST_VERIFIED',code:'013'}},
    {...item,decision:'X',reason:'배송동선 맞지 않음'},
    {...item,decision:'검토',reason:'500m 초과 · 500m 안에 있을 수 있는 운영 매장 좌표 미확인 1곳',nearestDistanceMeters:793}];
  const date='2026-01-02',detailRows=ui.areaExportRows(rows,date);
  // The regional column requires an area decision or verified dispatch evidence.
  const addressOnly=[{...rows[3],areaCenter:undefined},{...rows[5],actualDispatchCenter:undefined}];
  assert.deepEqual(ui.areaPasteRows(ui.areaExportRows(addressOnly,date),date,'decision'),
    [['O','화목토','1-2',''],['X','아파트','1-2','']]);
  const {detail,archive}=await openResults({workflow:'area',detailHeadings:areaHeaders,detailRows,applyDate:date});
  const decisions=ui.areaPasteRows(detailRows,date,'decision');
  assert.deepEqual(decisions,[['O','','1-2',''],['','','',''],['O','','1-2',''],['O','화목토','1-2','영남권'],
    ['X','제주도','1-2','제주도'],['X','아파트','1-2','호남권'],['X','배송동선 맞지않음','1-2',''],['미확인','주변 매장 위치 미확인','1-2','']]);
  assert.deepEqual(cells(detail,'A5:R12'),detailRows);
  assert.equal(detail.cell('B5').value(),item.originalCustomer);
  assert.equal(archive.Sheets['상세 근거'].I5.v,0);
  assert.equal(archive.Sheets['상세 근거'].H7.v,item.nearestStore);
  for(const [kind,n] of [['matching',2],['decision',4]]){
    const tsv=ui.areaTsv(rows,date,kind);
    assert.ok(tsv.includes('\r\n'+'\t'.repeat(n-1)+'\r\n'));
    if(n===2)assert.ok(tsv.startsWith('"A ""본점""\n1층"\t0'));
    else assert.equal(tsv,decisions.map(r=>r.join('\t')).join('\r\n'));
  }
});
