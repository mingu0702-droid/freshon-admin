import test from 'node:test'
import assert from 'node:assert/strict'
import {tagOf,inspectName} from '../src/managerChannel38.mjs'
import {stageChanges,resolve40,alerts,crossLabel} from '../src/managerMaster40.mjs'
for(const [expected,examples] of [[1,['(RS)_가상매장','(폐업)(RS)_가상매장','(폐업) (RS)_가상매장','(RS)_가상매장(폐업)','（폐점）［ＲＳ］_가상매장','(이전) (중단) RS_예시']],[2,['N+_가상매장','(폐업)N+_가상매장','[중단] N＋ 예시']],[0,['기타RS메뉴','(폐점) 임시','(RS)_N+_중복']]]){
 for(const name of examples)test(name,()=>assert.equal(tagOf(name),expected))
}
test('상태와 소속을 분리',()=>{
 assert.deepEqual(inspectName('(폐업) (RS)_매장').states,['폐업'])
 assert.equal(tagOf('(폐업)척척밥상 예시'),tagOf('척척밥상 예시'))
 assert.equal(crossLabel({code:'A',name:'킹콩',hq:'킹콩',major:'킹콩',middle:'다름'}),null)
 assert.ok(alerts('Ｔ.Ｅ.Ｓ.Ｔ',''))
})
test('코드 충돌은 보류하고 부분 갱신으로 기존 고객을 지우지 않는다',()=>{
 const m=new Map([['X',{name:'a',state:true}]])
 const r=stageChanges(m,[[' x ',{name:'b',state:false}],['Y',{tag:1}],['y',{tag:2}]])
 assert.deepEqual(r.conflicts,['Y'])
 assert.deepEqual(r.updates[0].diff,['명칭','재개 후보'])
 assert.equal(m.get('X').name,'a')
})
test('현재 N+ 소급과 의심 계정 강제 분류 금지',()=>{
 const q={t:0,basis:0,linked:true}
 assert.equal(resolve40({...q,observed:2})[0],0)
 assert.equal(resolve40({...q,alert:'시험 표기',observed:1})[0],0)
 assert.equal(resolve40({...q,dayMixed:true,day:3})[0],0)
 assert.deepEqual(resolve40({...q,day:3}),[3,2,'당일 귀속 보완'])
})
