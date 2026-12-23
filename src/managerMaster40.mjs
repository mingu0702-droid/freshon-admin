export {inspectName} from './managerChannel38.mjs'
export function alerts(name,hq){
 const norm=x=>String(x??'').normalize('NFKC').toUpperCase().replace(/[^\p{L}\p{N}]/gu,'')
 const n=norm(name),p=norm(hq)
 const test=/TEST|테스트|DUMMY|더미|가상|교육용|연습용|검증용|개발용|관리자용|시스템계정|^([A-Z0-9])\1{4,}$/
 const special=/SAMPLE|샘플|임시|물류센터|재고이동|센터간이동|임직원|내부사용|내부거래|반품전용|회수전용|정산용|전산처리|공장|생산시설|협력업체|공급업체|행사용|일회성/
 return test.test(n)?'시험 표기':test.test(p)?'본사 시험 표기':special.test(n)?'특수 표기':''
}
export function groupCodes(rows){
 const result=new Map()
 for(const row of rows){
 const key=String(row[0]??'').trim().toUpperCase()
 if(!key)continue
 if(!result.has(key))result.set(key,[])
 result.get(key).push(row)
 }
 return result
}
export function changes(a,b){
 if(!a)return ['신규 관측']
 return ['name','hq','state','tag'].filter(k=>a[k]!==b[k]).map(k=>k==='state'?(b.state?'중단 표기':'재개 후보'):{name:'명칭',hq:'본사',tag:'유형'}[k])
}
export function resolve40({t,basis,observed,hq,conflict,alert,linked,blocked,day,dayMixed}){
 // Same-day attribution never changes the amount or vehicle.
 if(day>0&&day!==2&&(!t||t===day)&&![1,2].includes(basis)&&!dayMixed)return [day,2,'당일 귀속 보완']
 if(t)return [t,basis,'유지']
 if(!linked)return [0,0,'고객코드 미연결']
 if(conflict||dayMixed||basis===6||day&&observed&&day!==observed)return [0,6,'분류 충돌']
 if(alert)return [0,0,alert.includes('시험')?'시험 의심':'특수 거래 검토']
 if(blocked||observed===2)return [0,0,'기타 확인 필요']
 if(observed===1||observed>2&&(!hq||hq===observed))return [observed,3,'등록 참고 보완']
 return [0,0,'본사 또는 브랜드 근거 부족']
}
// Supplemental candidates belong to the review release, never the map dictionary.
export const extra40=['킹콩','샤브르정원','쇼부라멘','푸줏간']
export function crossLabel({name,hq,major,middle,code}){
 if(!code||!name||/취급점|[&+]/u.test(name))return null
 const only=extra40.filter(k=>[name,hq,major,middle].every(x=>x?.normalize('NFKC').includes(k)))
 return only.length===1?only[0]:null
}
export function stageChanges(previous,incoming){
 const grouped=groupCodes(incoming),updates=[],conflicts=[]
 for(const [key,rows] of grouped){
 const variants=new Set(rows.map(x=>JSON.stringify(x)))
 if(variants.size!==1){conflicts.push(key);continue}
 const [,record]=rows[0]
 const diff=changes(previous.get(key),record)
 if(diff.length)updates.push({key,record,diff})
 }
 return {updates,conflicts}
}
