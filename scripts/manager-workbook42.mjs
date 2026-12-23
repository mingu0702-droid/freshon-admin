import {Workbook,SpreadsheetFile} from '@oai/artifact-tool'
import fs from 'node:fs'
import {join} from 'node:path'
const dir=process.argv[2];for(const id of ['실무','근거']){const a=JSON.parse(fs.readFileSync(join(dir,id+'.json')))
const w=Workbook.create()
const money='#,##0;[Red](#,##0);0'
for(const [name,table] of Object.entries(a)){
 const sh=w.worksheets.add(name),n=table.length,m=table[0].length,last=String.fromCharCode(65+m)
 sh.showGridLines=false
 sh.getRange('A1').format.columnWidth=2.83
 const title=sh.getRange('B2:'+last+'2');title.merge();title.values=[['통합42    '+name+'    2023.01.01 – 2026.12.22']]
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
 if(n>1&&table.some(r=>typeof r[i]==='number'))sh.getRangeByIndexes(5,i+1,n-1,1).setNumberFormat(table[0][i].includes('%')?'0.00':table[0][i]==='호차당착지'?'0.000':money)
 }
 const head=sh.getRangeByIndexes(4,1,1,m)
 head.format.fill='#D4E5F7';head.format.font={bold:true,color:'#14365A',size:10};head.format.rowHeight=25
 if(id==='실무'&&n>1){
 sh.getRangeByIndexes(5,m-3,n-1,4).format.fill='#FFF3CE'
 sh.getRangeByIndexes(5,1,n-1,m).format.wrapText=true
 sh.getRangeByIndexes(5,1,n-1,m).format.rowHeight=44
 }
 sh.freezePanes.freezeRows(5)
}
const file=await SpreadsheetFile.exportXlsx(w)
await file.save(join(dir,id==='실무'?'통합42_실무확인.xlsx':'통합42_근거와실적.xlsx'))
console.log('저장',Object.keys(a).length)
}
