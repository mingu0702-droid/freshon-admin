import test from 'node:test'
import assert from 'node:assert/strict'
import '../public/opsmap/phase2b-ui-helpers.js'
import '../public/opsmap/new-area-requests.js'
import {logisticsResultCells,logisticsClipboardText} from '../public/opsmap/logistics-review.mjs'
import {buildOpsmapResultsXlsx} from '../public/opsmap/opsmap-results-xlsx.mjs'
import XP from 'xlsx-populate'

test('복사와 Excel은 동일한 네 열, 공란, 중복, 숫자 단가 및 부족요일을 유지',async()=>{
 const row={address:'합성',logisticsCenter:'osan',logisticsBand:'WITHIN_1KM',logisticsCharterUnitRate:123000,
 logisticsWeek:{frequency:'주 5회',cycle:'월~금',complete:true,missingDays:['토']},reviewStatus:'READY'}
 const list=[row,{blankInput:true},row,{address:'불명',lookupState:'SOURCE_NOT_COVERED',reviewStatus:'REVIEW'}]
 const out=list.map(logisticsResultCells)
 assert.equal(logisticsClipboardText(list).split('\r\n')[0],'오산센터\t주 5회\t월~금\t')
 assert.equal(out[3][2],'미확인')
 const args={workflow:'logistics',logisticsRows:out,detailHeadings:Array(19).fill('근거'),detailRows:out.map(r=>['',r[0],...Array(17).fill('')])}
 const {blob}=await buildOpsmapResultsXlsx(args,XP)
 const sheet=(await XP.fromDataAsync(await blob.arrayBuffer())).sheet(0)
 assert.equal(sheet.cell('G5').value(),123000)
 assert.equal(sheet.cell('G5').style('numberFormat'),'#,##0')
 assert.equal(sheet.cell('H7').value(),'토')
 assert.equal(sheet.cell('G8').value(),undefined)
 assert.deepEqual(sheet.range('B5:E8').value().map(a=>a.map(x=>x??'')),out.map(r=>r.slice(1,5)))
 await assert.rejects(buildOpsmapResultsXlsx({...args,logisticsRows:out.slice(1)},XP))
})
