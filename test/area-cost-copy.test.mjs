import test from 'node:test'
import assert from 'node:assert/strict'
import '../public/opsmap/phase2b-ui-helpers.js'
import '../public/opsmap/new-area-requests.js'
import {decisionBuildingFallback} from '../src/stageAbValidation.js'
import {logisticsResultCells,logisticsClipboardText} from '../public/opsmap/logistics-review.mjs'
import {buildOpsmapResultsXlsx} from '../public/opsmap/opsmap-results-xlsx.mjs'
import XP from 'xlsx-populate'

test('공식 건물 보완은 기존 판단과 후보 충돌을 유지하고 주소 검색에만 적용',()=>{
 const index={resolve:()=>({lat:37,lng:127})}
 for(const a of ['서울 강남구 합성길, 15 2층','서울 강남구 합성길 15. 102호']){
  const [q]=NewAreaRequests.decisionAddressQueries(a)
  assert.ok(q.endsWith('합성길 15'))
  assert.equal(decisionBuildingFallback(null,false,index,q).coordinateKind,'BUILDING')
  assert.equal(decisionBuildingFallback(null,true,index,q),null)
  for(const current of [{kind:'CHOOSE'},{reviewOnly:true},{lat:36,lng:128}])
   assert.equal(decisionBuildingFallback(current,false,index,q),current)
 }
 for(const x of ['S123','경기 가상시 합성길 12-3 45','경기 가상시 합성길'])assert.equal(decisionBuildingFallback(null,false,index,x),null)
})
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

test('복수 주소와 잘못된 점을 보완 자료로 채택하지 않는다',()=>{
 const query='서울 강남구 합성길 10'
 assert.equal(decisionBuildingFallback(null,false,{resolve:()=>({lat:37,lng:127})},query+' 다른길 20'),null)
 for(const lat of [NaN,0,40,'37'])assert.equal(decisionBuildingFallback(null,false,{resolve:()=>({lat,lng:127})},query),null)
})
