import {topics,digest} from './managerVerify38.mjs'
import {readFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import {isDeepStrictEqual as eq} from 'node:util'
const check=v=>{if(!v)throw Error('REVIEW_REQUIRED')}
export const schema39='long-v8-integrated'
export function compareBasis(r){
 const prior=r.prevProof[1]+r.prevProof[2], d=r.a-r.y, dh=r.h-prior
 return {prior,d,dh,hold:Math.sign(d)!==Math.sign(dh)}
}
export function claim(p,ref,topic){
 check(typeof ref==='string'&&/^r(0|[1-9]\d*)\.[a-zA-Z]+$/.test(ref))
 const [id,k]=ref.split('.'),i=+id.slice(1),row=p.rows[i],j=p.columns.indexOf(k),policy=p.policy[i]
 check(row&&policy&&j>=0&&Number.isFinite(row[j+1])&&!policy.hold)
 const [center,level,subject]=row[0].split(' / ')
 const rules=[center==='전체'&&!level,!level&&p.centers.includes(center),level==='브랜드',level==='판매유형'&&subject==='RS',level==='판매유형'&&subject==='네이버',level==='시도'||level==='시군구',
 ['common','change','fresh','ret','lost','repeat','n','m','repeatAmount','dn'].includes(k),
 ['b','v','s','sv','bv','bs','dv','ds','dsv','dbv'].includes(k),
 ['top','top5','top10','rest','restBefore'].includes(k),true]
 check(rules[topics.indexOf(topic)]&&[...p.centers,'전체'].includes(center))
 const [metric,unit,signed]=p.dictionary[k],value=row[j+1]
 check(unit&&metric)
 return {ref,subject:row[0],period:p.kind,window:p.window,source:p.sourceDigest,classification:p.classification,basis:policy,metric,unit,value,direction:signed?(value>0?'증가':value<0?'감소':'변동 없음'):'실적'}
}
export function verify39(input,doc,pin){
 check(digest(input)===pin)
 const p=JSON.parse(input)
 check(p.ready===true&&[schema39,'long-v9-integrated'].includes(p.schema)&&['day','week','month','year','cumulative'].includes(p.kind))
 const {sections,writtenAt,...rest}=doc
 check(eq(rest,{schema:p.schema,kind:p.kind,inputSha:pin,scope:p.scope,classification:p.classification,sourceDigest:p.sourceDigest,window:p.window}))
 check(typeof writtenAt==='string'&&Date.parse(writtenAt)>=Date.parse(p.generatedAt)&&Date.parse(writtenAt)<=Date.now()+60000)
 check(Array.isArray(sections)&&sections.length===topics.length)
 const seen=new Set()
 const output=sections.map((x,i)=>{
 const {topic,claims,interpretation,unavailable,...extra}=x
 check(!Object.keys(extra).length&&topic===topics[i]&&Array.isArray(claims)&&claims.length<=10)
 check(typeof interpretation==='string'&&/[가-힣]{2}/u.test(interpretation)&&interpretation.trim().length>=8&&interpretation.length<=800&&!/[<>@\p{C}]|https?:|[A-Za-z]\d{5,}|(?:\d[- ]*){8}/iu.test(interpretation))
 if(!claims.length){
 check(unavailable===true&&!p.rows.some((row,j)=>p.columns.some((col,n)=>{
 if(!Number.isFinite(row[n+1]))return false
 try{return !!claim(p,'r'+j+'.'+col,topic)}catch{return false}
 })))
 }else check(unavailable===undefined)
 const lines=claims.map(c=>{
 const actual=claim(p,c.ref,topic)
 check(eq(c,actual)&&!seen.has(c.ref));seen.add(c.ref)
 return [p.kind,p.window.lo+'~'+p.window.hi,p.window.bl?p.window.bl+'~'+p.window.bh:'비교 없음',actual.subject,actual.basis.comparison,actual.metric,(actual.direction==='실적'?actual.value:Math.abs(actual.value)).toLocaleString('ko-KR',{maximumFractionDigits:5})+actual.unit,actual.direction].join(' · ')
 })
 return {topic,lines,unavailable:!claims.length}
 })
 // Free prose is intentionally absent from the machine-verified output.
 return {facts:output,status:'관리자 해석 검토 필요',publishable:false}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{const [input,result,sha]=process.argv.slice(2)
 const r=verify39(readFileSync(input),JSON.parse(readFileSync(result)),sha)
 console.log('정형 근거 확인',r.facts.length,r.status);process.exitCode=2
 }catch{console.error('형식 또는 근거 불일치');process.exitCode=1}
}
