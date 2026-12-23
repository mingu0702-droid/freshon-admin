import {topics,digest} from './managerVerify38.mjs'
import {readFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import {isDeepStrictEqual as eq} from 'node:util'
const check=v=>{if(!v)throw Error('REVIEW_REQUIRED')}
export const resultSchema='long-v12-review'
export function compareBasis(r){
 const prior=r.prevProof[1]+r.prevProof[2], d=r.a-r.y, dh=r.h-prior
 return {prior,d,dh,hold:Math.sign(d)!==Math.sign(dh)}
}
export function claim(p,ref,topic){
 check(typeof ref==='string'&&topics.includes(topic))
 const trend43=/^management\.(0|[1-9]\d*)$/.exec(ref)
 if(trend43){
 const item=p.management43.facts[+trend43[1]]
 check(item&&item.topics.includes(topic)&&Number.isFinite(item.value))
 const {topics:allowed,...meta}=item
 return {ref,...meta,classification:p.classification,source:p.sourceDigest}
 }
 const time=/^r(0|[1-9]\d*)\.(yearDate|yearWeekday|previous|current)(Days|WonPerActiveDay|Coverage)$/.exec(ref)
 if(time){
 const [,i,kind,col]=time,subject=p.rows[i]?.[0],o=p.coverage[subject]?.[kind]
 check(['센터','총괄','생산성','관리 확인'].includes(topic)&&[...p.centers,'전체'].includes(subject)&&o&&!p.policy[i]?.protected&&o.미수집===0)
 const value=col==='Coverage'?100:col==='Days'?o.실적일:o.wonPerActiveDay
 check(Number.isFinite(value)&&(col!=='WonPerActiveDay'||o.실적일>0&&Math.round(o.amountKRW/o.실적일)===value))
 return {ref,subject,period:kind,window:{lo:o.start,hi:o.stop,bl:null,bh:null},source:p.sourceDigest,classification:p.classification,basis:{comparison:({yearDate:'전년 동일 날짜',yearWeekday:'전년 동일 요일',current:'현재',previous:'직전 비교기간'})[kind],active:o.실적일,missing:o.미수집},metric:col==='Days'?'실적일':col==='Coverage'?'수집일 충족률':'배송일 평균',unit:col==='Days'?'일':col==='Coverage'?'%':'원/일',value,direction:'실적'}
 }
 const fleet=/^fleet\.(A|B)\.(singleRoutes|mixedRoutes|commonAssigned|commonRoutes|commonStops)$/.exec(ref)
 if(fleet){
 const [,side,k]=fleet,z=p.fleet42[side],current=side==='A'
 check(['생산성','거래처','총괄','관리 확인'].includes(topic)&&Number.isSafeInteger(z?.[k])&&z[k]>=0)
 return {ref,subject:'전체',period:p.kind,window:current?p.window:{lo:p.window.bl,hi:p.window.bh,bl:p.window.lo,bh:p.window.hi},source:p.sourceDigest,classification:p.classification,basis:{comparison:k.startsWith('common')?'두 기간 공통 거래처 · 적격 호차 기준':'일자·센터·호차별 판매유형 수 기준'},metric:({singleRoutes:'단일 유형 호차',mixedRoutes:'혼합 유형 호차',commonAssigned:'공통 생산성 대상액',commonRoutes:'공통 참여 호차',commonStops:'공통 추정 착지'})[k],unit:k==='commonAssigned'?'원':k==='commonStops'?'착':'호차',value:z[k],direction:'실적'}
 }
 const rank=/^rank\.(up|down)\.([1-5])$/.exec(ref)
 if(rank){
 const direction=rank[1]==='up'?'증가':'감소',pos=+rank[2],refs=p.ranking[direction]
 check(refs&&refs[pos-1]&&/^r\d+\.delta$/.test(refs[pos-1]))
 const actual=claim(p,refs[pos-1],topic)
 check(actual.direction===direction)
 return {...actual,ref,metric:'원본 선정 목록 '+direction+' '+pos+'위 · '+actual.metric}
 }
 const annualRef=/^annual\.(0|[1-9]\d*)\.(amount|direct|reference|unknown|conflict|days|assigned|routes|stops|stores)$/.exec(ref)
 if(annualRef){
 const a=p.annual42,r=a.periods[+annualRef[1]],k=annualRef[2]
 check(r&&a.classification===p.classification&&['센터','총괄','관리 확인','생산성'].includes(topic)&&Number.isSafeInteger(r[k])&&r.amount===r.direct+r.reference+r.unknown+r.conflict)
 return {ref,subject:r.center,period:r.closed?'마감':'진행',window:{lo:r.start,hi:r.stop,bl:null,bh:null},source:a.sourceDigest,classification:a.classification,basis:{comparison:a.definition},metric:({amount:'전체',direct:'직접 근거',reference:'참고',unknown:'근거 부족',conflict:'충돌',days:'배송일',assigned:'생산성 대상',routes:'누적 투입 호차',stops:'추정 착지',stores:'고유 거래처'})[k],unit:({days:'일',routes:'호차',stops:'착',stores:'개소'})[k]||'원',value:r[k],direction:'실적'}
 }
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
 if(level==='브랜드')check(!p.annual42.holds.some(h=>h.brand===subject))
 const rules=[center==='전체'&&!level,!level&&p.centers.includes(center),level==='브랜드'||level==='판매유형'&&subject==='프랜차이즈'&&['delta','net','rate','a','y'].includes(k),level==='판매유형'&&subject==='RS',level==='판매유형'&&subject==='네이버',level==='시도'||level==='시군구',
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
 if(k==='rate')metric='자체 증감률'
 if(k==='net')metric='순증 기여율'
 check(unit&&metric)
 return {ref,subject:row[0],period:p.kind,window,source:p.sourceDigest,classification:p.classification,basis:policy,metric,unit,value,direction:signed?(value>0?'증가':value<0?'감소':'변동 없음'):'실적'}
}
export function verify43(input,doc,pin){
 check(digest(input)===pin)
 const p=JSON.parse(input)
 check(p.ready===true&&p.schema==='long-v12-review'&&['day','week','month','year','cumulative'].includes(p.kind))
 const {sections,writtenAt,...rest}=doc
 check(eq(rest,{schema:"long-v12-review",kind:p.kind,inputSha:pin,scope:p.scope,classification:p.classification,sourceDigest:p.sourceDigest,window:p.window}))
 check(doc.schema==='long-v12-review'&&typeof writtenAt==='string'&&Date.parse(writtenAt)>=Date.parse(p.generatedAt)&&Date.parse(writtenAt)<=Date.now()+60000)
 check(Array.isArray(sections)&&sections.length===topics.length)
 const seen=new Set()
 const output=sections.map((x,i)=>{
 const {topic,claims,interpretation,unavailable,...extra}=x
 check(!Object.keys(extra).length&&topic===topics[i]&&Array.isArray(claims)&&claims.length<=10)
 // Only typed facts are eligible for rendering. No free prose is auto-published.
 const {intent,refs,checkId,priority,...more}=interpretation
 check(!Object.keys(more).length&&['원인 가설','관리 확인'].includes(intent)&&eq(refs,claims.map(c=>c.ref)))
 check(['일정','거래처 구성','판매유형 근거','호차 혼재','지역 변화','자료 범위'].includes(checkId)&&[1,2,3].includes(priority))
 if(!claims.length){
 check(unavailable===true&&!['센터','총괄','관리 확인','생산성'].includes(topic)&&![7,14,30].some(n=>{try{return !!claim(p,'naver.'+n+'.rate',topic)}catch{return false}})&&!p.rows.some((row,j)=>p.columns.some((col,n)=>{
 if(!Number.isFinite(row[n+1]))return false
 try{return !!claim(p,'r'+j+'.'+col,topic)}catch{return false}
 })))
 }else check(unavailable===undefined)
 const lines=claims.map(c=>{
 const actual=claim(p,c.ref,topic)
 check(eq(c,actual)&&!seen.has(topic+c.ref));seen.add(topic+c.ref)
 const w=actual.window
 const where=actual.subject.split(' / ').join(' · '),n=(actual.direction==='실적'?actual.value:Math.abs(actual.value)).toLocaleString('ko-KR',{maximumFractionDigits:5})+actual.unit
 const when=w.lo===w.hi?w.lo:w.lo+'부터 '+w.hi+'까지'
 const compare=w.bl?' ('+w.bl+'~'+w.bh+' 비교)':''
 const change=actual.direction==='증가'?' '+n+' 증가했습니다.':actual.direction==='감소'?' '+n+' 감소했습니다.':actual.direction==='변동 없음'?' 변동이 없습니다.':' '+n+'입니다.'
 return when+' '+where+' 기준 '+actual.metric+compare+' '+change.trim()+' ('+actual.basis.comparison+')'
 })
 return {topic,lines,unavailable:!claims.length}
 })
 // Free prose is intentionally absent from the machine-verified output.
 return {facts:output,manualReview:sections.map(({topic,interpretation})=>({topic,interpretation})),status:'관리자 해석 검토 필요',publishable:false}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{const [input,result,sha]=process.argv.slice(2)
 const r=verify43(readFileSync(input),JSON.parse(readFileSync(result)),sha)
 console.log('정형 근거 확인',r.facts.length,r.status);process.exitCode=2
 }catch{console.error('형식 또는 근거 불일치');process.exitCode=1}
}
