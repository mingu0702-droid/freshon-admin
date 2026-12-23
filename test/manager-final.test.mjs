import test from 'node:test'
import assert from 'node:assert/strict'
import {managerIdentity} from '../src/managerBinding.mjs'
import {deliveryMessage,reportSidecar} from '../src/managerDispatchBridge.mjs'
import {naverReader} from '../src/managerNaver.mjs'
import {naverPacket,verifyNaver} from '../src/managerNaverInput.mjs'
const end='2026-12-22'
test('verified zero, new, re-entry, decline and missing are distinct without publishing small amounts',()=>{
 const days=[]
 for(let n=14;n<=22;n++)for(const center of ['오산','영남','호남']){
  const rows=center!=='오산'?[]:(n===14?[[1,'재진입도']]:n===15?[[2,'이전도']]:n===22?[[1,'재진입도'],[3,'신규도']]:[]).map(([id,p])=>[id,'101',128931,1,p,'소수시군구','네이버'])
  days.push({date:'2026-12-'+n,center,rows,stores:rows.length,amount:rows.length*128931,total:rows.length*128931,version:'fixture'})
 }
 const packet=()=>naverPacket(naverReader(days),end,'day','v')
 const p=packet(),g=p.geography[0]
 assert.equal(g.comparison,'COMPLETE')
 assert.deepEqual(Object.keys(g.evidence).map(k=>p.metrics[g.evidence[k]].value),[2,1,1,1,1])
 assert.equal(g.states.find(x=>x.province==='신규도').zeroBefore,true)
 assert.ok(!JSON.stringify(p).includes('소수시군구'))
 assert.ok(!Object.values(p.metrics).some(x=>x.value===128931))
 const key=g.evidence.expanded
 const doc={kind:'day',window:p.win,version:p.inputDigest,writtenAt:new Date().toISOString(),sections:p.headings.map(()=>[{text:'{'+key+'}를 검토합니다.',refs:[key]}])}
 assert.equal(verifyNaver(p,doc,p.inputDigest).length,10)
 days.splice(3,1)
 const m=packet()
 assert.equal(m.ready,false)
 assert.equal(m.geography[0].comparison,'MISSING')
 assert.deepEqual(m.geography[0].evidence,{})
})
test('staff identity is bound to a personal session, live grant and independent export flags',async()=>{
 let individual=true,excel=false
 const resolve=managerIdentity({readPerson:()=>({individual,active:true,sessionId:'x',staffId:'a',credentialVersion:'v',expiresAt:88}),
 readGrant:()=>({active:true,staffId:'a',allCenters:true,view:true,detail:true,excel,expiresAt:77})})
 assert.equal(await resolve('y','v'),null)
 assert.equal((await resolve('x','v')).grants.includes('sales.excel'),false)
 excel=true
 assert.equal((await resolve('x','v')).grants.includes('sales.excel'),true)
 individual=false
 assert.equal(await resolve('x','v'),null)
})
test('collector sends only necessary fields, stable aliases keep the assignment and wait for publication',async()=>{
 const m=deliveryMessage({date:end,center:'011',version:'a'.repeat(64),payload:{status:200,data:[
 {logCd:'011',stockDate:end,isSum:false,estCd:'S1',estName:'[N+] SECRET',confirmCarSeq:'101',totalCnt:1,maechul:21,baesongCnt:1},
 {stockDate:'',estCd:'',isSum:false,confirmCarSeq:'소계',totalCnt:0,maechul:21,baesongCnt:1}]}})
 assert.ok(!JSON.stringify(m).includes('SECRET'))
 const items=[],tail=reportSidecar({queue:{enqueue:d=>items.push(d)},alias:()=>123,ready:()=>({requiredPublished:false})})
 tail.receive(m)
 assert.equal(await tail.afterUnlock(),'DEFERRED')
 assert.equal(items[0].rows[0][0],123)
 assert.equal(items[0].rows[0][6],'네이버')
})
