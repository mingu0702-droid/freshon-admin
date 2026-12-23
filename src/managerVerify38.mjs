import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
export const topics=['총괄','센터','브랜드','RS','네이버','권역','거래처','생산성','집중도','관리 확인']
const check=v=>{if(!v)throw Error('REVIEW_REQUIRED')}
export const digest=x=>createHash('sha256').update(x).digest('hex')
export function verify38(input,doc,pin){
 check(digest(input)===pin)
 const p=JSON.parse(input)
 check(p.ready===true&&p.schema==='long-v7-integrated'&&doc.inputSha===pin)
 for(const k of ['schema','kind','sourceDigest','classification','scope','window'])check(JSON.stringify(doc[k])===JSON.stringify(p[k]))
 check(Object.keys(doc).sort().join()==='classification,inputSha,kind,schema,scope,sections,sourceDigest,window,writtenAt'&&Number.isFinite(Date.parse(doc.writtenAt))&&Date.parse(doc.writtenAt)>=Date.parse(p.generatedAt)&&Date.parse(doc.writtenAt)<=Date.now()+60000)
 check(Array.isArray(doc.sections)&&doc.sections.length===topics.length)
 const seen=new Set()
 return doc.sections.map(({topic,facts,review},i)=>{
 check(topic===topics[i]&&Object.keys(doc.sections[i]).sort().join()==='facts,review,topic'&&Array.isArray(facts)&&facts.length>0&&facts.length<=10)
 check(typeof review==='string'&&review.length<=800&&!/[<>@\u0000-\u001f]|https?:|[A-Za-z]\d{5,}|(?:\d[- ]*){9}/i.test(review))
 const lines=facts.map(ref=>{
 check(typeof ref==='string'&&/^r\d+\.[a-zA-Z0-9]+$/.test(ref)&&!seen.has(ref));seen.add(ref)
 const [idx,k]=ref.split('.'),row=p.rows[+idx.slice(1)],col=p.columns.indexOf(k)
 check(row&&col>=0&&Number.isFinite(row[col+1]))
 const [label,unit,change]=p.dictionary[k],v=row[col+1]
 check(typeof unit==='string'&&unit.length>0)
 return {ref,text:row[0]+' · '+label+' '+(change?Math.abs(v):v).toLocaleString('ko-KR',{maximumFractionDigits:2})+unit+(change?(v>0?' 증가':v<0?' 감소':' 변동 없음'):'')}
 })
 return {topic,lines,review,requiresApproval:true}
 })
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{const [, ,file,result,pin]=process.argv
 const output=verify38(readFileSync(file),JSON.parse(readFileSync(result)),pin)
 console.log('정형 근거 확인 · 내용 승인 전',output.length)}
 catch{console.error('판본 또는 근거 검토 필요');process.exitCode=1}
}
