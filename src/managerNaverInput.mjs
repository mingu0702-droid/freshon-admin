import {historyWindow} from './managerHistory.mjs'
import {period} from '../public/opsmap/sales/engine.mjs'
import {verify,reviewDraft,headings} from './salesPublication.mjs'
import {digest} from './salesPacket.mjs'
const regional={expanded:'신규 거래 발생 권역',declined:'감소 권역',absent:'당기 미거래 권역',returned:'재진입 권역',observed:'첫 관측 권역'}
const units={...Object.fromEntries(Object.keys(regional).map(k=>[k,'개'])),topShare:'%',fiveShare:'%',tenShare:'%',rest:'원',restBefore:'원',restChange:'원',restRate:'%',commonRate:'%',freshAmount:'원',freshShare:'%',amount:'원',prev:'원',delta:'원',rate:'%',assigned:'원',pending:'원',excluded:'원',vehicles:'호차',stops:'착',stopsPerVehicle:'착/호차',amountPerVehicle:'원/호차',perStop:'원/착',stores:'개소',storeDelta:'개소',prevStores:'개소',first:'개소',resumed:'개소',lost:'개소',shared:'개소',common:'원',stopDelta:'착',share:'%',reach:'%',routeShare:'%',stopShare:'%',contribution:'%'}
export function naverPacket(reader,end,kind,version,schema='long-v6-naver'){
 const revised=schema==='long-v6-naver'
 if(!revised&&schema!=='long-v5-naver')throw Error('NAVER_SCHEMA')
 const changes=[]
 const small=a=>a?.stores>0&&a.stores<5
 const protectedScopes=new Set()
 const win=historyWindow({kind,end},period),series=[],metrics={}
 const all=['오산','영남','호남']
 function add(center,path,t){
  const {current:c,before:b,cohorts}=t
  const comparable=!!(b?.full&&c.full&&!c.missing&&!b.missing)
  const masked=small(c.a)||small(b?.a)
  if(revised&&path.length&&comparable&&path.every(v=>v&&!/미분류|미확인/.test(v))){
   const state=!b.a.stores&&c.a.stores?cohorts.mix?.state||'거래 발생':!c.a.stores&&b.a.stores?'당기 미거래':c.a.amount>b.a.amount?'증가':c.a.amount<b.a.amount?'감소':'보합'
   changes.push({center,path,state,zeroBefore:b.a.stores===0,zeroNow:c.a.stores===0})
  }
  if(revised){
   if(masked||path.some((_,i)=>protectedScopes.has(JSON.stringify([center,...path.slice(0,i)])))||!c.full||c.missing||(!win.noComparison&&!comparable)||protectedScopes.has(JSON.stringify([center,...path])))return
  }else if(path.length&&(c.a.stores<5||b&&b.a.stores<5))return
  const row={center,path,coverage:[c.observations,c.missing],state:c.missing?'PARTIAL':!c.full?'TOTAL_ONLY':'OBSERVED',evidence:{}}
  const put=(prefix,obj)=>{
   for(const [k,unit] of Object.entries(units)){
    if(!Number.isFinite(obj?.[k]))continue
    const id='naver_'+series.length+'_'+prefix+k
    row.evidence[prefix+k]=id
    metrics[id]={value:obj[k],unit}
   }
  }
  if(!path.length&&center==='전체'&&c.a.stores>=10&&(!b||b.a.stores>=10))put('now_',c.focus)
  if(c.observations)put('now_',c.a)
  if(b){
   put('prev_',b.a)
   const delta=c.a.amount-b.a.amount
   put('change_',{...cohorts.mix,delta,rate:b.a.amount?100*delta/b.a.amount:null,stopDelta:c.a.stops!=null&&b.a.stops!=null?c.a.stops-b.a.stops:null,contribution:net?100*delta/net:null})
   if(!b.a.stores&&b.a.stores===0&&c.a.stores>0)row.activity=cohorts.mix?.resumed?'재진입':'확보분 첫 관측'
   if(!c.a.stores&&c.a.stores===0&&b.a.stores>0)row.activity='당기 미거래'
  }
  series.push(row)
 }
 const root=reader({win,kind}),net=root.before?root.current.a.amount-root.before.a.amount:null
 Object.assign(win,root.window)
 // Suppress a complementary sibling so subtraction from the parent cannot isolate one small cell.
 function protect(group,items){
  if(!revised)return
  const exposed=items.filter(([,a,b])=>small(a)||small(b))
  if(!exposed.length)return
  for(const [key] of exposed)protectedScopes.add(JSON.stringify(group(key)))
  const spare=items.filter(([,a,b])=>!small(a)&&!small(b)&&(a?.stores||b?.stores)).sort((a,b)=>(a[1]?.stores||0)+(a[2]?.stores||0)-(b[1]?.stores||0)-(b[2]?.stores||0))
  if(exposed.length===1&&spare.length)protectedScopes.add(JSON.stringify(group(spare[0][0])))
 }
 const byCenter=all.map(center=>[center,reader({win,keys:[center],skipComparison:true})])
 protect(k=>[k],byCenter.map(([k,t])=>[k,t.current.a,t.before?.a]))
 for(const center of ['전체',...all]){
  const keys=center==='전체'?all:[center]
  const visit=(path,t)=>{
   add(center,path,t)
   if(path.length===2||!t.current.full||t.before&&!t.before.full)return
   const regions=new Set([...t.current.area,...(t.before?.area||[])].map(x=>x.key))
   protect(k=>[center,...path,k],[...regions].map(k=>[k,t.current.area.find(a=>a.key===k),t.before?.area.find(a=>a.key===k)]))
   for(const k of regions){
    const next=[...path,k]
    visit(next,reader({win,keys,path:next,skipComparison:true}))
   }
  }
  visit([],center==='전체'?root:byCenter.find(x=>x[0]===center)[1])
 }
 const geography=[]
 if(revised){
  for(const center of ['전체',...all])for(const level of [1,2]){
   const group=changes.filter(x=>x.center===center&&x.path.length===level)
   const comparison=win.noComparison?'NONE':root.current.full&&!root.current.missing&&root.before?.full?'COMPLETE':'MISSING'
   const evidence={}
   if(comparison==='COMPLETE'){
    const count=fn=>group.filter(fn).length
    for(const [k,value] of Object.entries({expanded:count(x=>x.zeroBefore&&!x.zeroNow),declined:count(x=>['감소','당기 미거래'].includes(x.state)),absent:count(x=>x.zeroNow),returned:count(x=>x.state==='재진입'),observed:count(x=>x.state==='첫 관측')})){
     const id='naver_geo_'+geography.length+'_'+k
     evidence[k]=id;metrics[id]={value,unit:'개'}
    }
   }
   geography.push({center,path:[level===1?'시도':'시군구'],comparison,evidence,
    ...(level===1&&comparison==='COMPLETE'?{states:group.map(({path,state,zeroBefore,zeroNow})=>({province:path[0],state,zeroBefore,zeroNow}))}:{})})
  }
 }
 const trends={week:[],month:[]}
 for(const grain of ['week','month'])for(const x of root.series[grain]){
  const evidence={}
  if(revised&&small(x)){trends[grain].push({lo:x.lo,hi:x.hi,missing:x.missing,protected:true,evidence});continue}
  for(const [k,unit] of Object.entries({...units,cumulative:'개소'}))if(Number.isFinite(x[k])){
   const id='naver_'+grain+'_'+trends[grain].length+'_'+k
   metrics[id]={value:x[k],unit};evidence[k]=id
  }
  trends[grain].push({lo:x.lo,hi:x.hi,missing:x.missing,evidence})
 }
 const allowed=new Set(series.flatMap(x=>x.path))
 const firstObserved=root.series.events.filter(x=>allowed.has(x.key)||all.includes(x.key))
 const packet={headings,trends,firstObserved,schema,...(revised?{geography}:{}),channel:'네이버',kind,win,version,sourceDigest:root.sourceDigest,series,metrics,
 ready:root.series.week.every(x=>!x.missing)&&!!root.current.observations&&!root.current.missing&&root.current.full&&(win.noComparison||!!root.before?.full),
 limitations:['확보분 첫 관측은 신규 계약을 의미하지 않음','미거래는 폐점과 구분','참여 호차는 혼재 가능, 착지는 확정호차별 고유 고객 추정','분류 미확보일은 0원 처리 금지','소수 권역은 비공개, 반복 감소는 연속 비교기간이 확보된 경우에 한함']}
 return {...packet,inputDigest:digest(packet)}
}

const labels={...regional,topShare:'최대 거래처 비중',fiveShare:'상위 다섯 곳 비중',tenShare:'상위 열 곳 비중',rest:'최대 거래처 제외 금액',restBefore:'같은 거래처 제외 비교액',restChange:'최대 거래처 제외 증감',restRate:'최대 거래처 제외 증감률',commonRate:'공통 거래처 증감률',freshAmount:'첫 관측 금액',freshShare:'첫 관측 순증 기여도',amount:'배송금액',assigned:'배정금액',pending:'미배정',excluded:'제외금액',vehicles:'참여 호차',stops:'추정 착지',stores:'거래처',delta:'금액 증감',rate:'증감률',stopsPerVehicle:'참여 호차당 착지',amountPerVehicle:'참여 호차당 금액',perStop:'착지당 금액',shared:'공통 거래처',common:'공통 증감',first:'첫 관측',resumed:'재거래',lost:'미거래',share:'금액 비중',reach:'거래처 비중',routeShare:'참여 호차 내 금액 비중',stopShare:'참여 호차 내 착지 비중',stopDelta:'착지 증감',storeDelta:'거래처 순증',contribution:'순증 기여도',prevStores:'비교 거래처',cumulative:'누적 거래처'}
export function verifyNaver(packet,doc,pinned,proof=false){return inspectNaver(packet,doc,pinned,proof,verify)}
export function reviewNaverDraft(packet,doc,pinned,proof=false){return inspectNaver(packet,doc,pinned,proof,reviewDraft)}
function inspectNaver(packet,doc,pinned,proof,validate){
 const {inputDigest,...payload}=packet
 const check=x=>{if(!x)throw Error('NAVER_INPUT')}
 check(packet.ready===true&&packet.channel==='네이버'&&['long-v5-naver','long-v6-naver'].includes(packet.schema)&&digest(payload)===pinned&&inputDigest===pinned)
 const dictionary={},metrics={}
 for(const item of [...packet.series,...packet.trends.week,...packet.trends.month,...(packet.geography||[])]){
  const scope=item.path?[item.center,...item.path].join(' '):item.lo+' ~ '+item.hi
  for(const [name,id] of Object.entries(item.evidence)){
   const k=name.replace(/^(now|prev|change)_/,'')
   const {unit,value}=packet.metrics[id]
   check(labels[k]&&unit===(units[k]||'개소')&&Number.isFinite(value)&&!Object.hasOwn(metrics,id))
   const label=scope+(name.startsWith('prev_')?' 비교 ':' ')+labels[k]
   const state={observed:'첫 관측',returned:'재진입',absent:'당기 미거래',declined:'감소',expanded:'확대'}[k]
   const states=state&&item.states?.filter(x=>k==='expanded'?x.zeroBefore&&!x.zeroNow:k==='declined'?['당기 미거래','감소'].includes(x.state):x.state===state).map(x=>x.province+' '+x.state).join(', ')
   dictionary[id]={label,states,displayUnit:unit,change:['delta','rate','storeDelta','common','stopDelta','restChange','restRate','commonRate'].includes(k),unit:({'개소':'곳','호차':'개','원/착':'원','원/호차':'원','착/호차':'착'})[unit]||unit}
   metrics[id]=value
  }
 }
 check(Object.keys(metrics).length===Object.keys(packet.metrics).length)
 const result=validate({schema:4,kind:packet.kind,window:packet.win,version:pinned,metrics,dictionary},doc)
 if(proof)return result.map(s=>({...s,lines:s.lines.map(line=>({...line,proof:line.refs.map(id=>({id,label:dictionary[id].label,...packet.metrics[id]}))}))}))
 return result
}

// Only a trusted independent approval store may supply this record. Never read an inbox here.
export async function approvedNaver(readApproved,{kind,win,version,revision,sourceDigest}){
 if(!revision||!sourceDigest)return null
 const item=await readApproved({kind,version,win,revision,sourceDigest})
 if(!item)return null
 const {packet,doc,receipt}=item
 if(!receipt?.approved||receipt.approved!==true||receipt.revision!==revision||receipt.resultDigest!==digest(doc)||
    receipt.sourceDigest!==sourceDigest||packet.sourceDigest!==sourceDigest||packet.version!==version||
    packet.kind!==kind||digest(packet.win)!==digest(win))return null
 return verifyNaver(packet,doc,receipt.inputDigest,true)
}
