import {digest} from './salesPacket.mjs'
import {binding,managerPacket} from './managerReport.mjs'
import {bridge} from './managerLedger.mjs'
import {headings,verify} from './salesPublication.mjs'
const check=x=>{if(!x)throw Error('SEMANTIC_REJECTED')}
const terms={
 amount:['전체 배송금액','원','배정·미배정·기타 제외를 모두 포함한 MIS 배송금액'],
 assigned:['생산성 대상 배정금액','원','유효 투입 호차의 금액만 포함'],
 pending:['미배정금액','원','확정호차가 없는 배송금액. 건수가 아님'],
 excluded:['기타 생산성 제외금액','원','미배정 외 생산성에서 빠진 금액. 건수가 아님'],
 vehicles:['누적 투입 호차','개','일자·센터별 확정호차 합계. 실차 대수와 운행 횟수가 아님'],
 stops:['추정 착지수','착','일자·센터·호차별 고유 거래처. 공식 착수 아님'],
 perStop:['추정 착지당 배송금액','원','생산성 대상 금액을 추정 착지수로 나눈 값'],
 stopsPerVehicle:['호차당 추정 착지수','착','추정 착지수를 누적 투입 호차로 나눈 값'],
 amountPerVehicle:['호차당 배송금액','원','배정금액을 누적 투입 호차로 나눈 값'],
 stores:['거래 사업장','곳','선택 범위의 고유 고객 수'],
 avg:['영업일 평균 배송금액','원','확보된 영업일 기준'],
 stopEffect:['착지 변화 기여액','원','전기 착지당 금액 고정 기준의 산술 효과'],
 ticketEffect:['착지당 금액 변화 효과','원','배정 증감에서 착지 변화 기여액을 뺀 금액'],
 commonDelta:['공통 거래처 증감','원','양쪽 기간 모두 거래한 사업장'],
 mix:['거래 구성 변화액','원','전체 증감에서 공통 거래처 증감을 차감'],
 firstObserved:['관측 첫 거래','곳','신규 계약으로 확정하지 않음'],
 resumed:['재거래','곳','비교기 이전 이력 보유, 비교기 거래 없음'],
 onlyPrevious:['비교기에만 거래','곳','폐업으로 추정하지 않음'],
 channel_share:['선택 비중','%','동일 센터 전체 대비 선택 금액']
}
export const actions={
 scope:'동일한 조회 범위와 확보일을 기준으로 해석합니다.',
 check:'미배정과 기타 제외 내역을 구분해 확인하세요.',
 route:'실차와 회전 증빙을 확인한 후 배차 효율을 판단하세요.',
 area:'증감이 큰 지역의 거래일 이동과 점포 구성을 확인하세요.',
 change:'처음 관측된 거래와 기존 거래처의 재거래를 구분하세요.',
 caution:'산술적 기여액만으로 실제 영업 원인을 확정할 수 없습니다.'
}
export function languagePacket(r,allowed){
 const p=managerPacket(r,allowed),dictionary={}
 const flow=bridge(r)
 if(flow?.volume!=null){
  p.metrics.stopEffect=Math.round(flow.volume)
  p.metrics.ticketEffect=flow.assigned-p.metrics.stopEffect
 }
 for(const id of Object.keys(p.metrics)){
  const base=id.replace(/^(now|prev|diff|pct)_/,'')
  const [label,unit,meaning]=terms[base]||[p.names[id],id.endsWith('_share')?'%':id.endsWith('_stores')?'곳':'원','해당 지역 내 선택 조건의 집계']
  const prefix=id.startsWith('prev_')?'비교 ':id.startsWith('diff_')?'증감 ':id.startsWith('pct_')?'증감률 ':id.startsWith('now_')?'현재 ':''
  dictionary[id]={label:prefix+label,unit:id.startsWith('pct_')?'%':unit,meaning,scope:'선택 기간·센터·필터',exclude:'취소 및 미수집일 제외. 생산성은 미배정과 기타 제외도 제외'}
 }
 return {...p,schema:3,version:digest([binding(r),dictionary,p.metrics]),dictionary,headings,actions}
}
// No arbitrary generated prose can change the meaning of a metric. Only ordered evidence and review actions.
export function compileOpinion(p,proposal){
 const exact=(x,keys)=>check(x&&Object.keys(x).sort().join(' ')===[...keys].sort().join(' '))
 exact(proposal,['kind','version','window','writtenAt','sections'])
 check(p.schema===3&&proposal.kind===p.kind&&proposal.version===p.version&&digest(proposal.window)===digest(p.window))
 check(Array.isArray(proposal.sections)&&proposal.sections.length===headings.length)
 const sections=proposal.sections.map(x=>{
  exact(x,['refs','action'])
  check(Array.isArray(x.refs)&&x.refs.length>0&&x.refs.length<=3&&new Set(x.refs).size===x.refs.length&&Object.hasOwn(actions,x.action))
  const refs=x.refs
  const text=refs.map(id=>{
   check(typeof id==='string'&&Object.hasOwn(p.dictionary,id))
   const d=p.dictionary[id]
   return d.label+' {'+id+'}'+d.unit
  }).join(' · ')+'. '+actions[x.action]
  return [{text,refs}]
 })
 const doc={...proposal,sections}
 verify(p,doc)
 return doc
}
