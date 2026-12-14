import {logisticsResultHeadings} from './logistics-review.mjs?v=20261212-logistics-rate-basis';

const workbookTypes = {
  logistics: {
    title: '순증물류비검토',
    headings: logisticsResultHeadings,
    widths: [46, 15, 14, 17, 18, 55],
    detailWidths: [8, 42, 42, 18, 16, 17, 19, 25, 13, 53, 20, 18, 32, 65, 58, 16, 16, 24, 16],
    summaryRow: row => [row[1], row[3], row[4], row[5], row[6], row[9]],
    centerColumns: [2, 3, 4, 5],
    detailCenterColumns: [1, 4, 5, 6, 7, 12]
  },
  area: {
    title: '신규권역판정',
    detailWidths: [43, 23, 16, 40, 17, 18, 22, 27, 15, 19, 15, 32, 33, 31, 45, 26, 21, 21],
    detailCenterColumns: [3, 5, 6, 7, 10, 16, 18],
    detailStatus: 3
  }
};

const baseStyle = { fontFamily: '맑은 고딕', fontSize: 10, verticalAlignment: 'center' };
const headerStyle = { ...baseStyle, bold: true, fill: 'FF17365D', fontColor: 'FFFFFFFF',
  horizontalAlignment: 'center', wrapText: true };
const tableBorder = { style: 'thin', color: 'FFDCE4EF' };
const logisticsBorder = { style: 'thin', color: 'FF000000' };
const logisticsHeader = { ...headerStyle, fill: 'FFFFFF00', fontColor: 'FF000000', border: logisticsBorder };
const statuses = {
  O: { fill: 'FFE8F5EC', fontColor: 'FF166534', bold: true },
  X: { fill: 'FFFDEBEC', fontColor: 'FFB42318', bold: true },
  '검토필요': { fill: 'FFFFF1DC', fontColor: 'FF9A4C08', bold: true }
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
    });
    centers.forEach(column =>
      sheet.range(firstRow, column, lastRow, column).style('horizontalAlignment', 'center'));
    if (workflow === 'area') {
      const distances = detail ? [[9, '0.000'], [11, '#,##0']] : [[6, '#,##0" m"']];
      distances.forEach(([column, format]) =>
        sheet.range(firstRow, column, lastRow, column).style('numberFormat', format));
    }
    if (logistics && detail) sheet.range(firstRow, 9, lastRow, 9).style('numberFormat', '#,##0" m"');
  }
  sheet.freezePanes('A' + firstRow);
  sheet.range(headerRow, 1, lastRow, columns).autoFilter();
}

export async function buildOpsmapResultsXlsx({
  workflow, lookupDate, applyDate, decisionBasisLabel, detailHeadings, detailRows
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
  if(workflow==='area'){
    const paste=(sheet,kind,widths)=>{
      const values=globalThis.MapPeriodUi.areaPasteRows(detailRows,applied,kind);
      widths.forEach((width,i)=>sheet.column(i+1).width(width));
      if(!values.length)return;
      sheet.range(1,1,values.length,widths.length).value(values.map(row=>row.map(v=>v===''?undefined:v))).style('fill','FFFFFFFF');
      if(kind==='matching'){
        sheet.range(1,1,values.length,1).style('wrapText',true);
        sheet.range(1,2,values.length,2).style('numberFormat','0.000');
      }else sheet.range(1,3,values.length,3).style('numberFormat','@');
    };
    paste(workbook.sheet(0).name('판정 결과'),'decision',[14,28,12,12]);
    paste(workbook.addSheet('매칭정보'),'matching',[42,14]);
  }else writeSheet(workbook.sheet(0).name('결과'), {
    title: type.title, date: summaryDate, workflow, headings: type.headings,
    rows: detailRows.map(type.summaryRow), widths: type.widths, centers: type.centerColumns,
    statusColumn: type.summaryStatus
  });
  writeSheet(workbook.addSheet('상세 근거'), {
    title: type.title + ' 상세 근거', date: detailDate, workflow, headings: detailHeadings,
    rows: detailRows, widths: type.detailWidths, centers: type.detailCenterColumns,
    statusColumn: type.detailStatus, detail: true
  });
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
