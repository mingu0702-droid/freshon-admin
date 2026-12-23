import test from 'node:test'
import assert from 'node:assert/strict'
import {topics,digest} from '../src/managerVerify38.mjs'
import {schema39,claim,verify39,compareBasis} from '../src/managerVerify39.mjs'
import {deliveryMessage,reportSidecar} from '../src/managerDispatchBridge.mjs'
const refs=['r0.a','r1.delta','r2.a','r3.a','r4.a','r5.delta','r0.common','r0.bv','r0.top','r0.delta']
const p={schema:schema39,kind:'week',ready:true,generatedAt:'2020-01-01',sourceDigest:'p',scope:'전체',classification:'x',centers:['오산'],window:{lo:'2020-01-01',hi:'2020-01-02',bl:'2019-12-25',bh:'2019-12-26'},
 columns:['a','delta','common','bv','top','lost'],dictionary:{a:['배송금액','원'],delta:['증감','원',1],common:['공통','개소'],bv:['생산성','원/호차'],top:['집중','%']},
 rows:['전체','오산','전체 / 브랜드 / 시험','전체 / 판매유형 / RS','전체 / 판매유형 / 네이버','전체 / 시도 / 서울','전체 / 시도 / 기타'].map((k,i)=>[k,50+i,i===5?-3:2,5,25,10,null]),
 policy:Array.from({length:7},(_,i)=>({hold:i===6,basis:'참고 포함'}))}
const input=JSON.stringify(p),pin=digest(input)
const make=()=>({schema:p.schema,inputSha:pin,scope:p.scope,kind:p.kind,sourceDigest:p.sourceDigest,classification:p.classification,window:{...p.window},writtenAt:'2020-02-01',sections:topics.map((topic,i)=>({topic,claims:[structuredClone(claim(p,refs[i],topic))],interpretation:'해당 지역의 배송 간격을 확인해 주세요.'}))})
const run=doc=>verify39(input,doc,pin)
test('자유 해설은 기계 검증 결과에서 격리',()=>{
 for(const prose of ['공통 거래처의 거래 간격을 확인해 주세요.','서울이 증가했으며 RS는 네이버입니다.','지난달 매출이 삼천만원입니다.']){
 const doc=make();doc.sections[0].interpretation=prose
 const result=run(doc)
 assert.equal(result.publishable,false)
 assert.ok(!JSON.stringify(result).includes(prose))
 assert.match(result.facts[5].lines[0],/감소/)
 }
})
for(const [k,v] of Object.entries({value:30,direction:'증가',unit:'만원',period:'month',window:{},basis:{hold:false},source:'old',classification:'old',ref:'r1.delta',subject:'전체 / 시도 / 대전',metric:'거래처 수',text:'폐점'})){
 test('주장 위변조 '+k,()=>{const doc=make();doc.sections[5].claims[0][k]=v;assert.throws(()=>run(doc))})
}
for(const [i,ref] of [[3,'r4.a'],[4,'r3.a'],[5,'r2.a'],[1,'r0.a'],[8,'r0.a'],[7,'r0.common'],[6,'r0.bv'],[5,'r6.delta'],[9,'r0.lost'],[0,'r00.a']]){
 test('근거 혼입 '+i+ref,()=>assert.throws(()=>claim(p,ref,topics[i])))
}
for(const v of ['', '    ','https://test.invalid','<img>확인 요청드립니다','고객 S123456 검토 바랍니다','전화 010-1234-5678 확인 바랍니다']){
 test('검토 불가 입력 '+v.length,()=>{const d=make();d.sections[0].interpretation=v;assert.throws(()=>run(d))})
}
for(const [k,v] of Object.entries({inputSha:'x',sourceDigest:'x',scope:'센터',kind:'month',sections:[],writtenAt:'1999-01-01'})){
 test('판본·구조 '+k,()=>assert.throws(()=>run({...make(),[k]:v})))
}
test('동일 방향과 반전',()=>{
 for(const [h,hold] of [[4,true],[1,false]]){
 assert.equal(compareBasis({a:4,y:5,h,prevProof:[0,2,0]}).hold,hold)
 }
})
test('당일 응답 분류를 암호화 대기열 경계까지 전달하고 원문을 제거',async()=>{
 for(const [name,expected] of [['(RS)_비공개','RS'],['N+ 비공개','네이버'],['척척밥상 비공개','프랜차이즈'],['사전외 비공개','미분류']]){
 const date='2020-01-02',version='a'.repeat(64)
 const m=deliveryMessage({date,version,center:'011',payload:{data:[{isSum:false,stockDate:date,estCd:'S1',estName:name,maechul:1,baesongCnt:1,confirmCarSeq:'1',totalCnt:1},{isSum:false,stockDate:'',estCd:'',maechul:1,baesongCnt:1,totalCnt:0}]}})
 assert.ok(!JSON.stringify(m).includes('비공개'))
 let day
 const service=reportSidecar({alias:()=>1,queue:{enqueue:d=>{day=d}},ready:()=>({requiredPublished:false})})
 service.receive(m);await service.afterUnlock()
 assert.equal(day.rows[0][6],expected)
 assert.ok(day.annotation.revision)
 }
})
import {matchSheet,promote,affectedLabels} from '../src/managerEvidence39.mjs'
test('당일 보강은 유일한 배송행만 허용',()=>{
 const x={v:1,c:1,t:3,h:'a',r:'R'}
 const f=(a,unique=true)=>matchSheet(a,[1,'R',1,1],unique,'R')
 for(const a of [[],[x,x],[{...x,v:null}],[{...x,r:'N'}],[{...x,c:3}],[x,{...x,h:'b'}]])assert.ok(!f(a).strong)
 assert.ok(!f([x],false).strong)
 assert.ok(promote({...f([x]),prior:3,basis:4}))
 assert.ok(!promote({...f([x]),prior:4,basis:4}))
 assert.ok(!promote({...f([x]),prior:3,basis:1}))
 assert.deepEqual(affectedLabels({read:()=>['a','b']},{annotation:{ref:'x',evidence:[{mark:'a'},{}]},rows:[[],[]]},x=>x),[{row:1,review:true}])
})
