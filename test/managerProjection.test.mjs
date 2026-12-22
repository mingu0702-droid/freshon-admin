import test from 'node:test'
import assert from 'node:assert/strict'
import {classify,parseHistoryPage} from '../src/managerHistoryPage.mjs'
import {projectDay,rangeReport} from '../src/managerProjection.mjs'
import {managerService} from '../src/managerReport.mjs'
import {projectedSource} from '../src/managerProjectedSource.mjs'

const date='2023-01-01',center='오산'
const detail={estCd:'A1',logCd:'011',totalCnt:1,confirmCarSeq:'202-1',stockDate:date,maechul:50,isSum:false,baesongCnt:1}
const subtotal={...detail,estCd:'',stockDate:'',totalCnt:0}
const parse=(x,y)=>parseHistoryPage({data:[x,y]},date,'011',()=>1)
test('empty requires evidence, mismatches fail closed',()=>{
 assert.equal(parseHistoryPage({data:[]},date,'011'),null)
 assert.throws(()=>parse(detail,{...subtotal,maechul:49}))
 assert.throws(()=>parse({...detail,logCd:'012'},subtotal))
 assert.throws(()=>parse({...detail,stockDate:'2023-01-02'},subtotal))
 assert.equal(parse(detail,subtotal).amount,50)
})
test('confirmed delivery routes and explicit exclusions',()=>{
 assert.deepEqual(classify('중앙02','오산'),['중앙냉동','assigned'])
 assert.notEqual(classify('중앙02','영남')[0],'중앙냉동')
 for(const k of ['CJ','CJ 택배','택배배송','픽업','호남간선'])assert.equal(classify(k)[1],'excluded')
 for(const k of ['101','용1','척3','중앙02','임시02','HY01','202-1','주01','C01','용인','폐점(오)','오산신규'])assert.equal(classify(k)[1],'assigned')
})
const rows=[[1,'1',10,1,'서울','서울 중구'],[1,'1',5,1,'서울','서울 중구'],[2,'CJ',20,1,'경기','경기 하남시']]
const day=projectDay(date,center,rows,35,classify)
const month={...day,start:date,end:date,dates:[date]}
test('unique store and route stops, review preserved, center-day completeness',()=>{
 const other={...month,center:'영남'}
 const q={start:date,end:date,centers:[center,'영남','호남']}
 const {missing,a}=rangeReport([month,other],q)
 assert.equal(missing,1);assert.equal(a.stores,2);assert.equal(a.vehicles,2)
 assert.equal(a.stops,2);assert.equal(a.excludedStops,2);assert.equal(a.excluded,40)
 assert.equal(a.amountPerVehicle,15)
 assert.throws(()=>rangeReport([month,month],q))
 assert.equal(rangeReport([month,{...other,namespace:'legacy'}],q).a.stores,null)
})
test('summary bypasses heavy load, rechecks identity, excludes other centers and private rows',async()=>{
 const src=projectedSource({version:'test',index:{end:date,months:[{...month,scopes:{'[]':['amounts','daily','private']}}]},read:key=>{
  assert.equal(key,'amounts')
  return day.items.map(n=>({...n,bits:[0,6]}))
 }})
 const actor={staffId:'one',sessionId:'s',active:true,expiresAt:Date.now()+60000,centers:[center],grants:['sales.summary','sales.assigned']}
 const q={kind:'year',end:date,filters:{center}}
 let calls=0
 const run=managerService({source:()=>src,verify:()=>{calls++;return actor}})
 const r=JSON.parse(await run('s',q))
 assert.equal(r.a.amount,35);assert.equal(r.shops,undefined);assert.equal(calls,2)
 await assert.rejects(run('s',{...q,action:'detail'}))
 await assert.rejects(run('s',{...q,filters:{center:'영남'}}))
 await assert.rejects(run('s',{...q,filters:{center,channel:'기타'}}))
 let active=true
 const revoked=managerService({source:()=>src,verify:()=>{const a={...actor,active};active=false;return a}})
 await assert.rejects(revoked('s',q))
})
