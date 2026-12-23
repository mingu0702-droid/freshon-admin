import {Workbook,SpreadsheetFile} from '@oai/artifact-tool'
import fs from 'node:fs'
import {join} from 'node:path'
const dir=process.argv[2];for(const id of ['지표','검토']){const a=JSON.parse(fs.readFileSync(join(dir,id+'.json')))
const w=Workbook.create()
const money='#,##0;[Red](#,##0);0'
for(const [name,table] of Object.entries(a)){
 const sh=w.worksheets.add(name),n=table.length,m=table[0].length,last=String.fromCharCode(65+m)
 sh.showGridLines=false
 sh.getRange('A1').format.columnWidth=2.83
 const title=sh.getRange('B2:'+last+'2');title.merge();title.values=[['통합41    '+name+'    2023.01.01 – 2026.12.22']]
 title.format={fill:'#173557',font:{bold:true,size:14,color:'#FFFFFF'},rowHeight:30}
 sh.getRange('B3').values=[[name]]
 sh.getRange('B3').format.font={size:10,color:'#3C587E',bold:true}
 const rows=sh.getRangeByIndexes(4,1,n,m)
 rows.values=table
 rows.format.font={size:10,color:'#133555'}
 rows.format.rowHeight=16
 for(let i=0;i<m;i++){
 const col=sh.getRangeByIndexes(4,i+1,n,1)
 let width=Math.max(15,...table.map(r=>typeof r[i]==='string'?r[i].replace(/[^\x00-\xff]/g,'xx').length+4:18))
 col.format.columnWidth=Math.min(58,width)
 if(table.some(r=>typeof r[i]==='number'))sh.getRangeByIndexes(5,i+1,n-1,1).setNumberFormat(table[0][i].includes('%')?'0.00':table[0][i]==='호차당착지'?'0.000':money)
 }
 const head=sh.getRangeByIndexes(4,1,1,m)
 head.format.fill='#D4E5F7';head.format.font={bold:true,color:'#14365A',size:10};head.format.rowHeight=25
 sh.freezePanes.freezeRows(5)
 if(name==='변경 전후')for(let h=6;h<=9;h++)sh.getRange('E'+h).formulas=[['=D'+h+'-C'+h]]
 if(name==='연도별 유형')for(let h=6;h<=n+4;h++)sh.getRange('I'+h).formulas=[['=G'+h+'-H'+h]]
 if(name==='브랜드 연도별')for(let h=6;h<=n+4;h++)sh.getRange('I'+h).formulas=[['=IF(H'+h+'>0,100*(F'+h+'/H'+h+'-1),"")']]
}
const file=await SpreadsheetFile.exportXlsx(w)
await file.save(join(dir,id==='검토'?'비식별_잔여검토.xlsx':'관리자_기간실적.xlsx'))
console.log('저장',Object.keys(a).length)
}
