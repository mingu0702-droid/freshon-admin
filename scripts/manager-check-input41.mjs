import {claim,verify41} from '../src/managerVerify41.mjs'
import {claim as before,verify39} from '../src/managerVerify39.mjs'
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
 if(ok(()=>claim(p,ref,topic)))return {topic,claims:[claim(p,ref,topic)],interpretation:'집계 범위와 배송 일정을 함께 확인해 주세요.'}
 }
 return {topic,claims:[],unavailable:true,interpretation:'근거 부족으로 해석을 보류합니다.'}
 })
 const doc={schema:'long-v10-integrated',inputSha:x.sha,kind:p.kind,scope:p.scope,classification:p.classification,sourceDigest:p.sourceDigest,window:p.window,writtenAt:new Date().toISOString(),sections}
 const run=()=>verify41(input,doc,x.sha)
 assert.equal(run().publishable,false)
 console.log(x.kind,'정상',sections.filter(t=>t.claims.length).length)
 if(x.kind!=='week')continue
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
 const counts=[before,claim].map(fn=>refs.filter(ref=>ok(()=>{
 const c=fn(p,ref,topic)
 return ref!=='r0.yearAgo'||c.window.bl===p.coverage.전체.yearDate.start
 })).length)
 assert.equal(counts[0],0);console.log(topic,refs.length,counts)
 assert.equal(counts[1],refs.length)
 for(const ref of refs){
 const c=claim(p,ref,topic)
 s.claims=[c];const view=run()
 if(c.window.bl)assert(view.facts.find(x=>x.topic===topic).lines[0].includes(c.window.bl+'~'+c.window.bh))
 if(ref==='r0.yearAgo')assert.equal(c.window.bl,p.coverage.전체.yearDate.start)
 if(ref.includes('yearWeekday'))assert.equal(c.window.bl,p.coverage.전체.yearWeekday.start)
 if(ref.startsWith('naver.'))assert.equal(c.value,+(100*c.basis.returned/c.basis.denominator).toFixed(5))
 for(const key of ['unit','subject','value','direction','window','basis','source','classification','metric']){
 s.claims=[{...c,[key]:null}];assert(!ok(run))
 }
 }
 s.claims=save
 }
 const used=new Set()
 const prior={...doc,schema:p.schema,sections:topics.map(topic=>{
 for(const i of Object.keys(p.policy))for(const k of p.columns){
 const ref='r'+i+'.'+k
 if(!used.has(ref)&&ok(()=>before(p,ref,topic))){used.add(ref);return {topic,claims:[before(p,ref,topic)],interpretation:'집계 범위를 확인해 주세요.'}}}
 return {topic,claims:[],unavailable:true,interpretation:'근거 부족으로 해석을 보류합니다.'}
 })}
 for(const msg of ['전체 배송금액은 감소했습니다.','전체 배송금액이 줄었습니다.','주요 권역의 실적이 하락했습니다.']){
 for(const d of [prior,doc])d.sections[0]={topic:'총괄',claims:[(d===doc?claim:before)(p,'r0.delta','총괄')],interpretation:msg}
 assert(ok(()=>verify39(input,prior,x.sha)));console.log('반대 해설',ok(()=>verify39(input,prior,x.sha)),ok(run))
 assert(!ok(run))
 }
}
