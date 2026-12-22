import test from 'node:test'
import assert from 'node:assert/strict'
import {reviewDailyAmounts} from '../src/stageFreshonNightDispatch.js'
for(const [centerKey,logCd] of [['osan','011'],['yeongnam','012'],['honam','013']])test('센터별 독립 금액과 유효기간 분류 '+centerKey,()=>{
 const date='2025-02-14',args={date,centerKey,alias:()=> '점포 0001'}
 const a={stockDate:date,logCd,isSum:false,estCd:'S1',confirmCarSeq:'101',totalCnt:1,maechul:12,baesongCnt:1}
 const s={stockDate:'',estCd:'',isSum:false,confirmCarSeq:'소계',totalCnt:0,maechul:12,baesongCnt:1}
 const p={data:[a,s]}
 const r=reviewDailyAmounts(p,args)
 assert.equal(r.length,1);assert.equal(r[0].amount,12);assert.equal(r[0].brand,undefined)
 const active={verified:true,from:date,until:date,channel:'N+',brand:'예시'}
 const [b]=reviewDailyAmounts(p,{...args,lookup:()=>[active,{...active,channel:'RS'},{...active,brand:'다른',until:'2025-02-13'}]})
 assert.equal(b.channel,undefined);assert.equal(b.brand,'예시')
 assert.throws(()=>reviewDailyAmounts({data:[{...a,logCd:'999'},s]},args))
 assert.throws(()=>reviewDailyAmounts({data:[a,{...s,maechul:13}]},args))
 assert.throws(()=>reviewDailyAmounts({data:[]},args))
})
