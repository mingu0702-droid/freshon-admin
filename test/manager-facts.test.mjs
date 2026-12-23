import test from 'node:test'
import assert from 'node:assert/strict'
import {verify,reviewDraft,headings} from '../src/salesPublication.mjs'
import {verifyNaver} from '../src/managerNaverInput.mjs'
import {digest} from '../src/salesPacket.mjs'
const window={start:'2026-12-21',end:'2026-12-22',prevStart:'2026-12-14',prevEnd:'2026-12-15'}
const kind='week'
function draft(version,text){
 const refs=[...text.matchAll(/\{(\w+)\}/g)].map(x=>x[1])
 return {kind,version,window,writtenAt:new Date().toISOString(),sections:headings.map(()=>[{refs,text}])}
}
const data={schema:'long-v6-naver',ready:true,channel:'네이버',kind,win:window,
 series:[{center:'전체',path:['서울'],evidence:{change_delta:'up',change_storeDelta:'count',change_common:'shared',now_rest:'rest',now_assigned:'fleet'}},
 {center:'전체',path:['대전'],evidence:{change_delta:'down'}}],
 geography:[{center:'전체',path:['시도'],evidence:{observed:'obs',returned:'back'},states:[{province:'부산',state:'첫 관측'},{province:'울산',state:'재진입'}]}],
 trends:{week:[],month:[]},metrics:Object.fromEntries([['up',10],['count',-2,'개소'],['shared',-5],['rest',23],['fleet',40],['down',-4],['obs',1,'개'],['back',1,'개']].map(([k,value,unit='원'])=>[k,{value,unit}]))}
const pin=digest(data),packet={...data,inputDigest:pin}
const submit=text=>verifyNaver(packet,draft(pin,text),pin)
test('each change binds its own region, unit and direction',()=>{
 const text=submit('{up} 증가 · {down} 감소 · {count} 감소 · {shared} 감소 · {obs} · {back} | area')[0].lines[0].text
 for(const part of ['서울 금액 증감 10원 증가','대전 금액 증감 4원 감소','2개소 감소','부산 첫 관측','울산 재진입'])assert.ok(text.includes(part))
})
for(const line of ['{up} 감소','{up} 감소 · {down} 증가','{up} 증가 · {count} 증가','부산 재진입 {obs} 울산 첫 관측 {back}','공통 거래처 성장 {shared}','미거래 폐점 확정 {count}','보호 금액 영 원 {down}','미수집액 0원 {up}','전월 동기 {up}','최대 거래처 포함 {rest}','네이버와 N+ 합산 {up}','전체 배송금액 {fleet}','{up} | area | 성장']){
 test('block '+line,()=>assert.throws(()=>submit(line)))
}
test('reject different period and v4 swapped directions, preserve review text only',()=>{
 assert.throws(()=>verifyNaver(packet,{...draft(pin,'{up}'),window:{...window,end:'2026-12-23'}},pin))
 const p={schema:4,version:'v',kind,window,metrics:{diff_amount:10,diff_stores:-2},dictionary:{diff_amount:{label:'배송금액 증감',unit:'원'},diff_stores:{label:'점포수 증감',unit:'곳'}}}
 const doc=draft('v','{diff_amount} 감소와 {diff_stores} 증가')
 assert.throws(()=>verify(p,doc))
 assert.ok(reviewDraft(p,doc)[0].lines[0].requiresReview)
 assert.match(verify(p,draft('v','{diff_amount} · {diff_stores}'))[0].lines[0].text,/10원 증가.*2곳 감소/)
})
test('독립 판본에서도 금액과 개소 단위를 뒤바꿀 수 없다',()=>{
 const copy=structuredClone(data)
 copy.metrics.up.unit='개소'
 copy.metrics.count.unit='원'
 const rev=digest(copy)
 assert.throws(()=>verifyNaver({...copy,inputDigest:rev},draft(rev,'{up} · {count}'),rev))
})
