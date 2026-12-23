import {claim,verify43} from '../src/managerVerify43.mjs'
import {digest,topics} from '../src/managerVerify38.mjs'
import fs from 'node:fs'
import {join} from 'node:path'
import assert from 'node:assert/strict'
const dir=process.argv[2],list=JSON.parse(fs.readFileSync(join(dir,'manifest.json'))).inputs
const ok=f=>{try{return !!f()}catch{return false}}
for(const x of list){
 const input=fs.readFileSync(join(dir,x.path)),p=JSON.parse(input)
 assert.equal(digest(input),x.sha)
 const sections=topics.map(topic=>{
 for(const i of Object.keys(p.policy))for(const k of p.columns){
 const ref='r'+i+'.'+k
 if(ok(()=>claim(p,ref,topic)))return {topic,claims:[claim(p,ref,topic)],interpretation:{intent:'관리 확인',refs:[],checkId:'일정',priority:2}}
 }
 return {topic,claims:[],unavailable:true,interpretation:{intent:'관리 확인',refs:[],checkId:'일정',priority:2}}
 })
 for(const s of sections)s.interpretation.refs=s.claims.map(c=>c.ref)
 const doc={schema:'long-v12-review',inputSha:x.sha,kind:p.kind,scope:p.scope,classification:p.classification,sourceDigest:p.sourceDigest,window:p.window,writtenAt:new Date().toISOString(),sections}
 const run=()=>verify43(input,doc,x.sha)
 assert.equal(run().publishable,false)
 console.log(x.kind,'정상',sections.filter(t=>t.claims.length).length)
 for(const side of Object.keys(p.fleet42))for(const k of Object.keys(p.fleet42[side]))assert(Number.isSafeInteger(claim(p,'fleet.'+side+'.'+k,'생산성').value))
 for(const [i,row] of p.rows.entries())if([...p.centers,'전체'].includes(row[0]))for(const key of ['previous','yearDate','yearWeekday']){
 const cov=p.coverage[row[0]]?.[key]
 if(!cov||cov.미수집!==0||!cov.start)continue
 for(const k of ['Days','Coverage',...(cov.실적일?['WonPerActiveDay']:[])])assert.equal(claim(p,'r'+i+'.'+key+k,'센터').window.lo,cov.start)
 }
 if(x.kind!=='week')continue
 assert.equal(claim(p,'r1.rate','브랜드').metric,'자체 증감률')
 assert.equal(claim(p,'r1.net','브랜드').metric,'순증 기여율')
 assert.throws(()=>claim(p,'r1.yearDateDays','브랜드'))
 assert.throws(()=>claim(p,'fleet.A.commonRoutes','브랜드'))
 const f=p.rows.findIndex(r=>r[0]==='전체 / 판매유형 / 프랜차이즈')
 const tests=[
 ['집중도',['r0.top5','r0.top10']],
 ['생산성',p.rows.flatMap((r,i)=>/^(week|weekday|day|month) .*~/.test(r[0])?['r'+i+'.a']:[])],
 ['네이버',[7,14,30].map(n=>'naver.'+n+'.rate')],
 ['총괄',['r0.yearAgo','r0.yearDate','r0.yearWeekday','r0.yearWeekdayDelta']],
 ['브랜드',['r'+f+'.delta','r'+f+'.net']],
 ['생산성',['r0.a','r0.pending']]]
 assert.deepEqual(tests.map(x=>x[1].length),[2,30,3,4,2,2]);
 for(const [topic,refs] of tests){
 const s=sections.find(x=>x.topic===topic),save=s.claims
 console.log(topic,refs.length)
 for(const ref of refs){
 const c=claim(p,ref,topic)
 s.claims=[c];s.interpretation.refs=[ref];const view=run()
 if(c.window.bl)assert(view.facts.find(x=>x.topic===topic).lines[0].includes(c.window.bl+'~'+c.window.bh))
 if(ref==='r0.yearAgo')assert.equal(c.window.bl,p.coverage.전체.yearDate.start)
 if(ref.includes('yearWeekday'))assert.equal(c.window.bl,p.coverage.전체.yearWeekday.start)
 if(ref.startsWith('naver.'))assert.equal(c.value,+(100*c.basis.returned/c.basis.denominator).toFixed(5))
 for(const key of ['unit','subject','value','direction','window','basis','source','classification','metric']){
 s.claims=[{...c,[key]:null}];assert(!ok(run))
 }
 }
 s.claims=save;s.interpretation.refs=save.map(c=>c.ref)
 }

 for(const [i,item] of p.management43.facts.entries())assert.equal(claim(p,'management.'+i,item.topics[0]).value,item.value)
 const s=sections[0],c=claim(p,'r0.delta',s.topic),old=s.interpretation
 s.claims=[c];old.refs=[c.ref];assert(run().manualReview.length===10);assert(run().facts[0].lines[0].includes('증가했습니다'))
 for(const msg of ['전주보다 배송금액이 줄어든 원인을 확인할까요?','전체 배송금액이 전주보다 적었습니다.','전체 배송금액이 줄었습니다.','전체 배송금액이 하락했습니다.']){
 s.interpretation=msg;assert.throws(run)
 s.interpretation={...old,question:msg};assert.throws(run)
 }
 s.interpretation=old
 for(const i of p.annual42.periods.keys()){
 const a=claim(p,'annual.'+i+'.amount',s.topic)
 s.claims=[c,a];old.refs=[c.ref,a.ref];assert(run().facts[0].lines.length===2)
 s.claims=[{...c,direction:'감소'},a];assert.throws(run)
 }
 console.log('연간 근거',p.annual42.periods.length,'주간 반례 차단')
}
