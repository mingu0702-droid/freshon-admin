import {topics,digest} from './managerVerify38.mjs'
import {readFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import {isDeepStrictEqual as eq} from 'node:util'
const check=v=>{if(!v)throw Error('REVIEW_REQUIRED')}
export const resultSchema='long-v10-integrated'
export function compareBasis(r){
 const prior=r.prevProof[1]+r.prevProof[2], d=r.a-r.y, dh=r.h-prior
 return {prior,d,dh,hold:Math.sign(d)!==Math.sign(dh)}
}
export function claim(p,ref,topic){
 check(typeof ref==='string'&&topics.includes(topic))
 const cohort=typeof ref==='string'&&/^naver\.(7|14|30)\.(returned|rate|denominator|insufficient)$/.exec(ref)
 if(cohort){
 const r=p.recurrenceSinceFirst,z=r.cohorts.네이버.find(o=>o.days===+cohort[1]),k=cohort[2]
 check(['네이버','거래처','관리 확인'].includes(topic)&&z&&Number.isInteger(z.denominator)&&Number.isInteger(z.returned)&&z.returned>=0&&z.denominator>=z.returned&&Number.isInteger(z.insufficient))
 const value=k==='rate'?+(100*z.returned/z.denominator).toFixed(5):z[k]
 check(Number.isFinite(value)&&r.through===p.window.hi)
 return {ref,subject:'전체 / 네이버 / 첫 관측 후 '+z.days+'일',period:'cohort',window:{lo:r.naverObservation,hi:r.through,bl:null,bh:null},source:p.sourceDigest,classification:p.classification,basis:{comparison:'관찰기간 충족 사업장',...z},metric:({returned:'재배송',rate:'재배송률',denominator:'관찰 충족',insufficient:'관찰 미충족'})[k],unit:k==='rate'?'%':'개소',value,direction:'실적'}
 }
 check(typeof ref==='string'&&/^r(0|[1-9]\d*)\.[a-zA-Z][a-zA-Z0-9]*$/.test(ref))
 const [id,k]=ref.split('.'),i=+id.slice(1),row=p.rows[i],j=p.columns.indexOf(k),policy=p.policy[i]
 check(row&&topics.includes(topic))
 const trend=/^(day|weekday|week|month) (\d{4}-\d\d-\d\d)~(\d{4}-\d\d-\d\d)$/.exec(row[0])
 if(trend){
 check(['총괄','생산성','관리 확인'].includes(topic)&&['a','b','v','s','sv','bv','bs','pending','excluded','days'].includes(k)&&j>=0&&Number.isFinite(row[j+1])&&!policy?.hold&&!policy?.protected)
 const [metric,unit]=p.dictionary[k]
 return {ref,subject:'전체 / '+row[0],period:trend[1],window:{lo:trend[2],hi:trend[3],bl:null,bh:null},source:p.sourceDigest,classification:p.classification,basis:{comparison:'추이 단독 실적'},metric,unit,value:row[j+1],direction:'실적'}
 }
 check(policy&&!policy.hold&&!policy.protected)
 const year=/^(yearDate|yearWeekday)(Delta)?$/.exec(k),annual=year||['yearAgo','yoy'].includes(k)
 check(year||j>=0&&Number.isFinite(row[j+1]))
 const [center,level,subject]=row[0].split(' / ')
 const rules=[center==='전체'&&!level,!level&&p.centers.includes(center),level==='브랜드'||level==='판매유형'&&subject==='프랜차이즈'&&['delta','net','a','y'].includes(k),level==='판매유형'&&subject==='RS',level==='판매유형'&&subject==='네이버',level==='시도'||level==='시군구',
 ['common','change','fresh','ret','lost','repeat','n','m','repeatAmount','dn'].includes(k),
 !level&&['a','pending','excluded'].includes(k)||['b','v','s','sv','bv','bs','dv','ds','dsv','dbv'].includes(k),
 ['top','top5','top10','rest','restBefore'].includes(k),true]
 check(rules[topics.indexOf(topic)]&&[...p.centers,'전체'].includes(center))
 let window=p.window, [metric,unit,signed]=p.dictionary[k]||[],value=row[j+1]
 if(annual){
 const cov=p.coverage[row[0]],prior=cov?.[year?.[1]||'yearDate']
 check(prior&&prior.미수집===0&&Number.isFinite(prior.amountKRW)&&cov.current.미수집===0&&cov.current.amountKRW===row[p.columns.indexOf('a')+1])
 window={...window,bl:prior.start,bh:prior.stop}
 signed=!!year?.[2]||k==='yoy'
 const amount=signed?cov.current.amountKRW-prior.amountKRW:prior.amountKRW
 check(year||amount===value)
 value=amount;unit='원';metric=(year?.[1]==='yearWeekday'?'전년 동일 요일':'전년 동일 날짜')+(signed?' 증감':' 금액')
 }
 check(unit&&metric)
 return {ref,subject:row[0],period:p.kind,window,source:p.sourceDigest,classification:p.classification,basis:policy,metric,unit,value,direction:signed?(value>0?'증가':value<0?'감소':'변동 없음'):'실적'}
}
export function verify41(input,doc,pin){
 check(digest(input)===pin)
 const p=JSON.parse(input)
 check(p.ready===true&&p.schema==='long-v9-integrated'&&['day','week','month','year','cumulative'].includes(p.kind))
 const {sections,writtenAt,...rest}=doc
 check(eq(rest,{schema:"long-v10-integrated",kind:p.kind,inputSha:pin,scope:p.scope,classification:p.classification,sourceDigest:p.sourceDigest,window:p.window}))
 check(doc.schema==='long-v10-integrated'&&typeof writtenAt==='string'&&Date.parse(writtenAt)>=Date.parse(p.generatedAt)&&Date.parse(writtenAt)<=Date.now()+60000)
 check(Array.isArray(sections)&&sections.length===topics.length)
 const seen=new Set()
 const output=sections.map((x,i)=>{
 const {topic,claims,interpretation,unavailable,...extra}=x
 check(!Object.keys(extra).length&&topic===topics[i]&&Array.isArray(claims)&&claims.length<=10)
 // Only typed facts are eligible for rendering. No free prose is auto-published.
 check(typeof interpretation==='string'&&/[가-힣]{2}/u.test(interpretation)&&interpretation.trim().length>=8&&interpretation.length<=800&&!/[<>@\p{C}]|https?:|[A-Za-z]\d{5,}|(?:\d[- ]*){8}/iu.test(interpretation))
 check(!/[0-9０-９▲▼%]|증가|감소|상승|하락|늘[어었]|줄[어었]|성장|위축|개선됐|악화|폐점|종료|확대|축소|신규|재진입|증대|반등|하향|상향|급등|급락/u.test(interpretation))
 if(!claims.length){
 check(unavailable===true&&![7,14,30].some(n=>{try{return !!claim(p,'naver.'+n+'.rate',topic)}catch{return false}})&&!p.rows.some((row,j)=>p.columns.some((col,n)=>{
 if(!Number.isFinite(row[n+1]))return false
 try{return !!claim(p,'r'+j+'.'+col,topic)}catch{return false}
 })))
 }else check(unavailable===undefined)
 const lines=claims.map(c=>{
 const actual=claim(p,c.ref,topic)
 check(eq(c,actual)&&!seen.has(topic+c.ref));seen.add(topic+c.ref)
 const w=actual.window
 return [actual.period,w.lo+'~'+w.hi,w.bl?w.bl+'~'+w.bh:'비교 없음',actual.subject,actual.basis.comparison,actual.metric,(actual.direction==='실적'?actual.value:Math.abs(actual.value)).toLocaleString('ko-KR',{maximumFractionDigits:5})+actual.unit,actual.direction].join(' · ')
 })
 return {topic,lines,unavailable:!claims.length}
 })
 // Free prose is intentionally absent from the machine-verified output.
 return {facts:output,manualReview:sections.map(({topic,interpretation})=>({topic,interpretation})),status:'관리자 해석 검토 필요',publishable:false}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{const [input,result,sha]=process.argv.slice(2)
 const r=verify41(readFileSync(input),JSON.parse(readFileSync(result)),sha)
 console.log('정형 근거 확인',r.facts.length,r.status);process.exitCode=2
 }catch{console.error('형식 또는 근거 불일치');process.exitCode=1}
}
