import {readFileSync,writeFileSync,mkdirSync,renameSync,rmdirSync,existsSync} from 'node:fs'
import {join} from 'node:path'
import {digest} from './salesPacket.mjs'
export const headings=['종합 실적','배송금액 증감','차량 생산성','센터·권역','브랜드·판매유형','거래 점포','특이사항','관리자 우선 확인','종합 의견','분석 한계']
const check=x=>{if(!x)throw Error('REPORT_REJECTED')}
const exact=(x,keys)=>check(x&&typeof x==='object'&&Object.keys(x).sort().join()===keys.split(' ').sort().join())
// Do not infer facts from prose. Each predicate is bound to one immutable input metric.
export const actions=Object.freeze({
 scope:'동일한 조회 범위와 확보일을 기준으로 해석합니다.',
 check:'미배정과 기타 제외 내역을 구분해 확인하세요.',
 route:'실차와 회전 증빙을 확인한 후 배차 효율을 판단하세요.',
 area:'증감이 큰 지역의 거래일 이동과 점포 구성을 확인하세요.',
 change:'처음 관측된 거래와 기존 거래처의 재거래를 구분하세요.',
 caution:'산술적 기여액만으로 실제 영업 원인을 확정할 수 없습니다.'
})
function factLine(p,x){
 const [facts,action,...extra]=x.text.split(' | ')
 if(extra.length||action!==undefined&&!Object.hasOwn(actions,action))return null
 const lines=[]
 for(const part of facts.split(' · ')){
  const m=/^\{(\w+)\}(?: (증가|감소|보합)(?:했습니다)?\.?)?$/.exec(part)
  if(!m){
   if(/^\{\w+\}(?:[와과] \{\w+\})*[을를] (?:확인|검토)합니다\.$/.test(part)&&
      x.refs.every(id=>!(p.metrics[id]!==0&&Math.abs(p.metrics[id])<0.005)))continue
   return null
  }
  const [,id,assertion]=m,d=p.dictionary[id],v=p.metrics[id]
  const change=d.change??(/^(diff_|pct_)|_delta$|^commonDelta$/.test(id))
  const direction=change?(v>0?'증가':v<0?'감소':'보합'):null
  if(assertion&&direction!==assertion)return null
  const number=(change?Math.abs(v):v).toLocaleString('ko-KR',{maximumFractionDigits:2})
  if(v!==0&&Number(number)===0)return null
  lines.push(d.label+' '+number+(d.displayUnit||d.unit)+(direction?' '+direction:'')+(d.states?' ('+d.states+')':''))
 }
 return lines.length===x.refs.length?lines.join(' · ')+(action?' — '+actions[action]:''):lines.length||action?null:''
}
export function verify(p,doc){return inspect(p,doc,false)}
// Isolated review only. No call from publication, display or approval.
export function reviewDraft(p,doc){return inspect(p,doc,true)}
function inspect(p,doc,draft){
 check(JSON.stringify(doc).length<32000)
 exact(doc,'kind window version writtenAt sections')
 check(doc.kind===p.kind&&doc.version===p.version&&digest(doc.window)===digest(p.window))
 check(typeof doc.writtenAt==='string'&&new Date(doc.writtenAt).toISOString()===doc.writtenAt&&Date.parse(doc.writtenAt)<=Date.now()+60000)
 check(['day','week','month','year','cumulative'].includes(doc.kind))
 check(Array.isArray(doc.sections)&&doc.sections.length===headings.length)
 return doc.sections.map((items,i)=>{
  check(Array.isArray(items)&&items.length&&items.length<=5)
  const lines=items.map(x=>{
   exact(x,'text refs')
   check(typeof x.text==='string'&&x.text.length<=360&&x.text.trim()&&Array.isArray(x.refs)&&x.refs.length&&x.refs.length<=12)
   if(p.schema===4){
    const unique=new Set(x.refs)
    check(unique.size===x.refs.length&&x.refs.every(k=>typeof k==='string'&&/^[a-zA-Z0-9_]+$/.test(k)&&Object.hasOwn(p.metrics,k)&&Number.isFinite(p.metrics[k])&&p.dictionary[k]?.unit))
    const tags=[...x.text.matchAll(/\{([a-zA-Z0-9_]+)\}/g)]
    check(tags.length===unique.size&&tags.every(t=>unique.delete(t[1]))&&!unique.size)
    const prose=x.text.normalize('NFKC').replace(/\{[a-zA-Z0-9_]+\}/g,' ')
    check(!/[\p{N}<>@{}=\x00-\x1f\u202a-\u202e\u2066-\u2069%]|https?:|javascript:|예측|전망|억\s*원|만\s*원|호차당\s*수익/u.test(prose))
    check(!/\}\s*(?:원|만원|회|건|개|곳|착|대|일|%|호차|명)/.test(x.text))
    check(!/비밀번호|전화번호|연락처|휴대폰|출입코드|상세주소|인증정보|개인키|토큰|쿠키|Bearer|[가-힣]+(?:로|길)\s*[가-힣]*번지/i.test(prose))
    const fact=factLine(p,x)
    if(!draft&&fact==null)throw Error('FACT_REVIEW_REQUIRED')
    const rendered=x.text.replace(/\{(\w+)\}/g,(_,id)=>{
     const d=p.dictionary[id]
     check(['원','만원','%','착','개','곳','일','건','회'].includes(d.unit))
     return d.label+' '+p.metrics[id].toLocaleString('ko-KR',{maximumFractionDigits:2})+(d.displayUnit||d.unit)+(d.states?' ('+d.states+')':'')
    })
    return {text:fact||rendered,refs:x.refs,...(draft?{requiresReview:fact==null}:{})}
   }
   const rest=x.text.normalize('NFKC').replace(/\{([a-zA-Z][a-zA-Z0-9_]*)\}/g,(_,k)=>{check(x.refs.includes(k));return ''})
   check(!/[\p{N}<>{}\x00-\x1f\u202a-\u202e\u2066-\u2069]|https?:|javascript:|[가-힣]억\s*원|[가-힣]만\s*원|예측|전망/u.test(rest))
   check(!/[=]|[일이삼사오육칠팔구십백천만억조]+(?:원|퍼센트|호차|개소)|[a-zA-Z]+:|@/.test(rest))
   for(const [,k,unit] of x.text.matchAll(/\{(\w+)\}(원|%|착|곳|개|대)?/g)){
    const rate=k.startsWith('pct_')||k.endsWith('_share')
    const count=!rate&&/(?:vehicles|routes|trips|stops|stores|trucks|stopsPerVehicle|smallStops|common|firstObserved|resumed|onlyCurrent|onlyPrevious)$/.test(k)
    check(rate?unit==='%':count?['착','곳','개','대'].includes(unit):unit==='원')
   }
   for(const k of x.refs)check(typeof k==='string'&&Object.hasOwn(p.metrics,k)&&Number.isFinite(p.metrics[k]))
   return {text:x.text.replace(/\{(\w+)\}/g,(_,k)=>p.metrics[k].toLocaleString('ko-KR')),refs:x.refs}
  })
  return {title:headings[i],lines}
 })
}
function folder(root,p){
 check(['day','week','month','year','cumulative'].includes(p.kind)&&/^\d{4}-\d\d-\d\d$/.test(p.window.end)&&/^[a-f0-9]{64}$/.test(p.version))
 return join(root,(p.kind==='day'?'daily':p.kind==='cumulative'?'cumulative':p.kind+'ly'),p.window.end)
}
const read=f=>JSON.parse(readFileSync(f,'utf8'))
function change(root,p,fn){
 const dir=folder(root,p);mkdirSync(dir,{recursive:true,mode:0o700})
 const lock=join(dir,'.lock'),path=join(dir,'index.json')
 mkdirSync(lock)
 try{
  const index=existsSync(path)?read(path):{active:null,history:[]}
  fn(index,dir)
  writeFileSync(path+'.next',JSON.stringify(index),{mode:0o600})
  renameSync(path+'.next',path)
  return index.active
 }finally{rmdirSync(lock)}
}
export function publish(root,p,doc,{approved=false,previous=null}={}){
 check(approved===true)
 verify(p,doc)
 const id=digest(doc)
 return change(root,p,(index,dir)=>{
  if(index.active===id)return
  check(index.active===previous&&!index.history.includes(id))
  const path=join(dir,id+'.json')
  if(!existsSync(path))writeFileSync(path,JSON.stringify(doc),{flag:'wx',mode:0o600})
  check(digest(read(path))===id)
  index.history.push(id);index.active=id
 })
}
export function rollback(root,p,id,previous){
 return change(root,p,(index,dir)=>{
  check(index.active===previous&&index.history.includes(id)&&/^[a-f0-9]{64}$/.test(id))
  const doc=read(join(dir,id+'.json'));check(digest(doc)===id);verify(p,doc);index.active=id
 })
}
export function display(root,p){
 try{
  const dir=folder(root,p),idx=join(dir,'index.json')
  if(!existsSync(idx))return {state:'생성 전'}
  const {active}=read(idx);check(/^[a-f0-9]{64}$/.test(active))
  const doc=read(join(dir,active+'.json'));check(digest(doc)===active)
  if(doc.version!==p.version)return {state:'재분석 필요'}
  return {state:'검증 완료',window:p.window,kind:p.kind,version:p.version,sections:verify(p,doc),writtenAt:doc.writtenAt}
 }catch{return {state:'분석 실패'}}
}
