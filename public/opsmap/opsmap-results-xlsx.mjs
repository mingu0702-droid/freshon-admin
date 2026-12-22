import {logisticsResultHeadings} from './logistics-review.mjs?v=20261222-cost2';

const workbookTypes = {
  logistics: {
    title: '순증물류비검토',
    headings: logisticsResultHeadings,
    widths: [46, 16, 19, 18, 36, 18, 19, 18],
    detailWidths: [8, 42, 42, 18, 16, 17, 19, 25, 13, 53, 20, 18, 32, 65, 58, 16, 16, 24, 16],
    summaryRow: row => [row[1], row[3], row[5], row[6], row[9], row[4], null, null],
    centerColumns: [2, 3, 4, 6, 8],
    detailCenterColumns: [1, 4, 5, 6, 7, 12]
  },
  area: {
    title: '신규권역판정',
    detailWidths: [43, 23, 16, 40, 17, 18, 22, 27, 15, 19, 15, 32, 33, 31, 45, 26, 21, 21],
    detailCenterColumns: [3, 5, 6, 7, 10, 16, 18],
    detailStatus: 3
  }
};

// Only the area workbook receives the structured result. Keep the clipboard and CSV layouts intact.
const dayOrder = [...'월화수목금토일'];
function exportDays(raw) {
  const parts = Array.isArray(raw) ? raw : [raw];
  const days = new Set();
  for (const part of parts) {
    const text = String(part ?? '').normalize('NFKC').replace(/[;|、ㆍ·/]+/g, ' ')
      .replace(/([월화수목금토일])\s*[-–—]\s*(?=[월화수목금토일])/g, '$1~');
    const expanded = globalThis.MapPeriodUi.formatDeliveryWeekdays(text);
    if (/^[월화수목금토일 ]+$/.test(expanded)) {
      for (const day of expanded) if (day !== ' ') days.add(day);
    }
  }
  return dayOrder.filter(day => days.has(day)).join(' ');
}

function areaWorkbookRow(row, result) {
  if (row.every(value => value === '')) return Array(row.length + 2).fill('');
  const routes = result.nearestDispatch || [];
  const assigned = routes.map(item => exportDays(item.weekdays));
  const nearest = exportDays(assigned);
  const nearby = exportDays(result.fixedNearbyWeekdays);
  const notes = [String(row[12]||'').replace(/^배차표 기준일 [0-9.-]+ · 배정 자료 확인$/, '확인')];
  if (routes.length > 1) notes.push('최근접 호차별 ' + row[11]);
  else if (!nearest && row[11]) notes.push('최근접 ' + row[11]);
  if (!nearby) notes.push('500m 내 ' + String(row[13] || '미확인').replace(/^500m 내 /, ''));
  if (result.fixedNearbyWeekdaysStale && nearby) notes.push('500m 내 이전 배차표');
  if (result.fixedNearbyWeekdayState === 'PARTIAL') notes.push('500m 내 일부 자료 미확인');
  return [...row.slice(0, 11), row[6], nearest, nearby,
    nearest && nearest === nearby ? '일치' : '', notes.filter(Boolean).join('\n'), ...row.slice(14)];
}

const baseStyle = { fontFamily: '맑은 고딕', fontSize: 10, verticalAlignment: 'center' };
const headerStyle = { ...baseStyle, bold: true, fill: 'FF17365D', fontColor: 'FFFFFFFF',
  horizontalAlignment: 'center', wrapText: true };
const tableBorder = { style: 'thin', color: 'FFDCE4EF' };
const logisticsBorder = { style: 'thin', color: 'FF000000' };
const logisticsHeader = { ...headerStyle, fill: 'FFFFFF00', fontColor: 'FF000000', border: logisticsBorder };
const statuses = {
  O: { fill: 'FFE5F0FE', fontColor: 'FF134E94', bold: true },
  X: { fill: 'FFFDEBEC', fontColor: 'FFB42318', bold: true },
  '미확인': { fill: 'FFFFF1DC', fontColor: 'FF9A4C08', bold: true }
};
const excelType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

let vendorLoad;

function workbookLibrary() {
  if (globalThis.XlsxPopulate?.fromBlankAsync) return Promise.resolve(globalThis.XlsxPopulate);
  vendorLoad ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    const finish = () => {
      clearTimeout(timeout);
      script.remove();
      if (globalThis.XlsxPopulate?.fromBlankAsync) resolve(globalThis.XlsxPopulate);
      else reject(new Error('EXCEL_EXPORT_UNAVAILABLE'));
    };
    const timeout = setTimeout(finish, 10_000);
    script.src = '/opsmap/vendor/xlsx-populate-no-encryption.min.js';
    script.onload = script.onerror = finish;
    document.head.append(script);
  }).catch(error => {
    vendorLoad = null;
    throw error;
  });
  return vendorLoad;
}

function dateLabel(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return '';
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value ? value : '';
}

function rowHeight(values, widths) {
  const lines = values.map((value, index) => {
    const capacity = Math.max(4, widths[index] - 2);
    return String(value ?? '').split(/\r\n?|\n/).reduce((count, line) => {
      const width = line.replace(/[^\u0000-\u007f]/gu, 'xx').length;
      return count + Math.max(1, Math.ceil(width / capacity));
    }, 0);
  });
  return Math.min(400, 8 + 15 * Math.max(1, ...lines));
}

function writeSheet(sheet, options) {
  const { title, date, headings, rows, widths, centers, statusColumn, workflow, detail } = options;
  const logistics = workflow === 'logistics';
  const columns = headings.length;
  const headerRow = 4;
  const firstRow = headerRow + 1;
  const lastRow = headerRow + rows.length;
  sheet.gridLinesVisible(false);
  sheet.range(1, 1, 1, columns).merged(true)
    .style({ ...baseStyle, bold: true, fontSize: 16, fontColor: 'FF17365D', fill: 'FFFFFFFF' });
  sheet.cell(1, 1).value(title);
  sheet.row(1).height(29);
  sheet.range(2, 1, 2, columns).merged(true)
    .style({ ...baseStyle, fill: logistics ? 'FFFFFFFF' : 'FFF2F6FC', fontColor: 'FF384A62' });
  sheet.cell(2, 1).value(date);
  sheet.row(2).height(21);
  sheet.row(3).height(7);
  sheet.range(headerRow, 1, headerRow, columns).value([headings]).style(logistics ? logisticsHeader : headerStyle);
  sheet.row(headerRow).height(29);
  widths.forEach((width, index) => sheet.column(index + 1).width(width));
  if (rows.length) {
    const values = rows.map(row => row.map(value => value === '' ? undefined : value));
    sheet.range(firstRow, 1, lastRow, columns).value(values);
    rows.forEach((row, index) => {
      const rowNumber = firstRow + index;
      sheet.range(rowNumber, 1, rowNumber, columns).style({
        ...baseStyle, fontColor: logistics ? 'FF000000' : 'FF1F2937', wrapText: true,
        border: logistics ? logisticsBorder : tableBorder,
        fill: !logistics && index % 2 ? 'FFF5F8FC' : 'FFFFFFFF', horizontalAlignment: 'left'
      });
      sheet.row(rowNumber).height(rowHeight(row, widths));
      const status = row[statusColumn - 1];
      if (workflow === 'area' && Object.hasOwn(statuses, status)) {
        sheet.cell(rowNumber, statusColumn).style(statuses[status]);
      }
      if (workflow === 'area' && headings[14] === '배송요일 일치 여부' && row[14] === '일치') {
        sheet.cell(rowNumber, 15).style({ ...statuses.O, fill:'FFDFF5E4' });
      }
    });
    centers.forEach(column =>
      sheet.range(firstRow, column, lastRow, column).style('horizontalAlignment', 'center'));
    if (workflow === 'area') {
      const distances = detail ? [[9, '0.000'], [11, '#,##0']] : [[6, '#,##0" m"']];
      distances.forEach(([column, format]) =>
        sheet.range(firstRow, column, lastRow, column).style('numberFormat', format));
    }
    if (logistics && !detail) sheet.range(firstRow,7,lastRow,7).style({numberFormat:'#,##0',horizontalAlignment:'right'});
    if (logistics && detail) sheet.range(firstRow, 9, lastRow, 9).style('numberFormat', '#,##0" m"');
  }
  sheet.freezePanes('A' + firstRow);
  sheet.range(headerRow, 1, lastRow, columns).autoFilter();
}

export async function buildOpsmapResultsXlsx({
  workflow, lookupDate, applyDate, decisionBasisLabel, detailHeadings, detailRows, postcodes, areaResults, logisticsRows
}, xlsxPopulate) {
  if (!Object.hasOwn(workbookTypes, workflow)) throw new Error('EXCEL_EXPORT_INVALID_WORKFLOW');
  const type = workbookTypes[workflow];
  if (!Array.isArray(detailHeadings) || detailHeadings.length !== type.detailWidths.length ||
      !Array.isArray(detailRows) || detailRows.some(row => !Array.isArray(row) || row.length !== detailHeadings.length)) {
    throw new Error('EXCEL_EXPORT_INVALID_ROWS');
  }
  const library = xlsxPopulate ?? await workbookLibrary();
  const workbook = await library.fromBlankAsync();
  const applied = dateLabel(applyDate);
  const application = applied ? '적용일 ' + applied : '';
  const logisticsDate = workflow === 'logistics' &&
    (decisionBasisLabel || '조회 기준일 ' + (dateLabel(lookupDate) || '미확인'));
  const summaryDate = [logisticsDate, application].filter(Boolean).join('   ');
  const detailDate = workflow === 'logistics' ? summaryDate :
    [decisionBasisLabel || '배차 조회기간 미확인', application].filter(Boolean).join('   ');
  if(logisticsRows && (!Array.isArray(logisticsRows)||logisticsRows.length!==detailRows.length||
      logisticsRows.some((r,i)=>!Array.isArray(r)||r.length!==8||r[0]!==detailRows[i][1]||
        (r[6]!=null&&r[6]!==''&&(!Number.isSafeInteger(r[6])||r[6]<=0)))))throw Error('EXCEL_EXPORT_INVALID_ROWS');
  if(workflow==='logistics') writeSheet(workbook.sheet(0).name('결과'), {
    title: type.title, date: summaryDate, workflow, headings: type.headings,
    rows: logisticsRows ?? detailRows.map(type.summaryRow), widths: type.widths, centers: type.centerColumns,
    statusColumn: type.summaryStatus
  });
  const detailSheet=workflow==='area'?workbook.sheet(0).name('상세 근거'):workbook.addSheet('상세 근거');
  const showW=workflow==='area'&&postcodes!==undefined;
  if(showW&&(!Array.isArray(postcodes)||postcodes.length!==detailRows.length||
    postcodes.some(v=>typeof v!=='string'||(v!==''&&!/^\d{5}$/.test(v)))))throw new Error('INVALID_AREA_POSTCODES');
  let widths = type.detailWidths, centers = type.detailCenterColumns;
  if (workflow === 'area' && areaResults !== undefined) {
    if (!Array.isArray(areaResults) || areaResults.length !== detailRows.length) {
      throw new Error('EXCEL_EXPORT_INVALID_ROWS');
    }
    detailHeadings = [...detailHeadings.slice(0, 11), '최근접 호차', '최근접 매장 배정 요일',
      '500m 내 배정 배송요일', '배송요일 일치 여부', detailHeadings[12], ...detailHeadings.slice(14)];
    detailRows = detailRows.map((row, index) => areaWorkbookRow(row, areaResults[index]));
    widths = [...widths.slice(0, 11), 18, 28, 28, 24, 45, ...widths.slice(14)];
    centers = [3, 5, 6, 7, 10, 12, 13, 14, 15, 18, 20];
  }
  const postcodeColumn = detailHeadings.length + 1;
  writeSheet(detailSheet, {
    title: type.title + ' 상세 근거', date: detailDate, workflow, headings: showW?[...detailHeadings,"검증 우편번호 (W)"]:detailHeadings,
    rows: showW?detailRows.map((row,i)=>[...row,postcodes[i]]):detailRows,
    widths: showW?[...widths,20]:widths,
    centers: showW?[...centers,postcodeColumn]:centers,
    statusColumn: type.detailStatus, detail: true
  });
  if(showW&&detailRows.length)detailSheet.range(5,postcodeColumn,4+detailRows.length,postcodeColumn).style('numberFormat','@');
  // The bundled XlsxPopulate writer only declares the original blank sheet.
  const types=workbook._contentTypes;
  const sheetType='application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml';
  for(let i=1;i<=workbook.sheets().length;i++){
    const name='/xl/worksheets/sheet'+i+'.xml';
    if(!types.findByPartName(name))types.add(name,sheetType);
  }
  const bytes = await workbook.outputAsync('uint8array');
  return { blob: new Blob([bytes], { type: excelType }), filename: type.title + '.xlsx' };
}
