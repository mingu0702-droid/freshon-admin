import X from 'xlsx'
import {join} from 'node:path'
import {period} from '../public/opsmap/sales/engine.mjs'
import {historyWindow} from '../src/managerHistory.mjs'
import assert from 'node:assert/strict'
export function exportNaver(src,days,out){
 const book=X.utils.book_new()
 function sheet(name,rows){
  const sh=X.utils.aoa_to_sheet(rows)
  sh['!cols']=rows[0].map((v,i)=>({wch:Math.max(16,v.length*2+4,...rows.slice(1).map(x=>typeof x[i]==='string'?Math.min(62,x[i].length*2+1):0))}))
  sh['!autofilter']={ref:sh['!ref']}
  for(const cell of Object.values(sh))if(cell.t==='n')cell.z=Number.isInteger(cell.v)?'#,##0':'#,##0.00'
  X.utils.book_append_sheet(book,sh,name)
 }
 const names=['오산','영남','호남'],read=src.naver,end=src.index.end
 const range=kind=>historyWindow({kind,end},period)
 const week=range('week'),month=range('month')
 const overall=read({win:range('cumulative'),kind:'cumulative'})
 const observed=overall.series
 const monthReport=read({win:month,kind:'month'})
 const shops=new Map()
 const detail=[]
 for(const d of days)if(d.date>=month.start&&d.date<=month.end)for(const [id,v,n,count,p,k] of d.rows){
  shops.set(id,(shops.get(id)||0)+n)
  detail.push([id,d.date,d.center,p,k,v,n,count])
 }
 const [top,value]=[...shops].sort(([i,a],[j,b])=>b-a||i-j)[0]
 const daily=detail.filter(x=>x[0]===top).sort((a,b)=>a[1].localeCompare(b[1]))
 assert.equal(detail.reduce((s,x)=>s+x[6],0),monthReport.current.a.amount)
 assert.equal(value+monthReport.current.focus.rest,monthReport.current.a.amount)
 sheet('최대 거래처 일별',[['비식별 점포','배송일','센터','시도','시군구','확정호차','배송금액','원천 횟수'],...daily])
 const f=monthReport.current.focus
 sheet('당월 집중도',[['최대 비중(%)','상위 5(%)','상위 10(%)','최대 제외(원)','비교 동일코드 제외(원)','제외 증감(원)','공통 성장률(%)','첫 관측 금액','첫 관측 기여도(%)'],[f.topShare,f.fiveShare,f.tenShare,f.rest,f.restBefore,f.restChange,f.commonRate,f.freshAmount,f.freshShare]])
 console.log('focus',JSON.stringify(f),daily.length,new Set(daily.map(x=>x[1])).size,daily.map(x=>[x[1],x[6]]))

 const plus=(xs,f)=>xs.reduce((a,x)=>a+f(x),0)
 for(const d of days){
  assert.ok(d.rows)
  assert.equal(plus(d.rows,x=>x[2]),d.amount)
 }
 assert.equal(plus(days,d=>d.amount),overall.current.a.amount)
 assert.equal(plus(observed.week,d=>d.amount),overall.current.a.amount)
 assert.equal(plus(observed.month,d=>d.amount),overall.current.a.amount)
 const table=[['구분','센터','시작','종료','확인 센터·일','미확인','네이버 금액','사업장','참여 호차','추정 착지','착지 생산성','금액 생산성','착지당 금액','금액 비중(%)','점포 비중(%)','참여 호차 금액 비중(%)','참여 호차 착지 비중(%)','생산성 대상','미배정','그 외 제외']]
 for(const [kind,label] of [['day','일간'],['week','주간'],['month','월간'],['year','연간'],['cumulative','누계']]){
  for(const name of ['전체',...names]){
   const t=read({keys:name==='전체'?names:[name],win:range(kind),kind})
   const {a,observations,missing}=t.current
   assert.equal(a.amount,a.assigned+a.pending+a.excluded)
   assert.equal(plus(t.current.area,x=>x.amount),a.amount)
   table.push([label,name,t.window.start,end,observations,missing,a.amount,a.stores,a.vehicles,a.stops,a.stopsPerVehicle,a.amountPerVehicle,a.perStop,a.share,a.reach,a.routeShare,a.stopShare,a.assigned,a.pending,a.excluded])
  }
  assert.equal(table.at(-4)[6],plus(table.slice(-3),x=>x[6]))
 }
 sheet('실적',table)
 sheet('최초 확인',[['센터','최초 확인일','거래처','금액','권역','시군구'],...observed.first.map(x=>[x.center,x.date||'관측 없음',x.stores,x.amount,x.regions.join(' · '),x.districts.join(' · ')])])
 for(const [key,label] of [['week','주차'],['month','월간']])sheet(label,[['시작','종료','배송금액','거래처','신규 관측','누적 거래처','참여 호차','착지','착지당 금액','전체 비중(%)','동일 길이 증감','증감률(%)','거래처 순증','미확보 센터·일'],...observed[key].map(x=>[x.lo,x.hi,x.amount,x.stores,x.first,x.cumulative,x.vehicles,x.stops,x.perStop,x.share,x.delta,x.rate,x.storeDelta,x.missing])])
 const dates=new Map(observed.events.map(x=>[x.key,x.date]))
 const ranks=[]
 for(const [win,title] of [[week,'전주'],[month,'전월']]){
  const total=read({win})
  if(!total.before)continue
  const change=total.current.a.amount-total.before.a.amount
  const business=[['시도','시군구','비식별 점포','현재','비교','증감','구분','등록위치 연결']]
  const data=[['센터','시도','시군구','현재','비교','증감','증감률(%)','기여도(%)','사업장','비교 사업장','순증','신규 관측','재거래','공통','미거래','공통금액 증감','착지','착지증감','착지당 금액','금액 비중(%)','점포 비중(%)','상태','전국 최초 확인일']]
  function visit(center,path,t){
   const keys=center==='전체'?names:[center]
   const a=new Map(t.current.area.map(x=>[x.key,x])),b=new Map(t.before.area.map(x=>[x.key,x]))
   for(const [k,c] of t.cohorts.area){
    const now=a.get(k)?.amount||0,prior=b.get(k)?.amount||0,delta=now-prior
    const row=[center,path[0]||k,path.length?k:'',now,prior,delta,prior?100*delta/prior:null,change?100*delta/change:null,c.stores,c.prevStores,c.storeDelta,c.first,c.resumed,c.shared,c.lost,c.common,c.stops,c.stopDelta,c.perStop,c.share,c.reach,c.state,dates.get(k)]
    data.push(row)
    if(!path.length)visit(center,[k],read({win,keys,path:[k]}))
    else if(center==='전체'){
     const result=read({win,keys,path:[...path,k],skipComparison:true})
     const now=new Map(result.current.shops),before=new Map(result.before.shops)
     for(const [id,label,pos] of result.cohorts.shops){
      const value=now.get(id)||0,prev=before.get(id)||0
      business.push([path[0],k,'점포 '+id,value,prev,value-prev,label,pos?.[2]==='display'?'대표좌표':pos?'검증 좌표':'미연결'])
     }
    }
   }
  }
  visit('전체',[],total)
  for(const center of names)visit(center,[],read({win,keys:[center]}))
  const areas=data.slice(1).filter(x=>x[0]==='전체'&&!x[2]).sort((a,b)=>b[5]-a[5])
  assert.equal(plus(areas,x=>x[5]),change)
  assert.equal(plus(business.slice(1),x=>x[5]),change)
  sheet(title+' 시도',[data[0],...areas])
  sheet(title+' 시군구',[data[0],...data.slice(1).filter(x=>x[0]==='전체'&&x[2]).sort((a,b)=>b[5]-a[5])])
  sheet(title+' 센터권역',[data[0],...data.slice(1).filter(x=>x[0]!=='전체')])
  sheet(title+' 점포',business)
  ranks.push([title,change,areas.map(x=>[x[1],x[5],x[21]])])
 }
 sheet('판본 대조',[['배송일','센터','전체 배송금액','네이버','이외 금액','네이버 거래처','확인 근거'],...days.sort((a,b)=>a.date.localeCompare(b.date)).map(d=>[d.date,d.center,d.total,d.amount,d.total-d.amount,d.stores,d.empty?'무배차 확인':d.mode==='prior'?'기존 검산':'배송행 대조'])])
 sheet('산정 기준',[['항목','설명'],['원천','FreshOn MIS 배차현황 배송일 표기 기준. POS 및 회계 매출과 구분'],['최초 확인','2026년 9월 1일 이후 보관분 기준. 공식 사업 시작일과 구분'],['기간','진행 주·월은 직전 동기간과 비교. 추이표는 기간 길이가 같은 경우만 직전 구간과 비교'],['착지','일자·센터·확정호차별 고유 고객 추정. 실차 및 배송완료 횟수와 구분'],['금액','전체 배송금액 안에서 네이버를 분리. 미배정 및 생산성 제외도 총액에 포함'],['미거래','비교기에만 거래가 관측된 점포. 계약 종료나 폐점을 의미하지 않음'],['중복','개별 시군구와 센터의 거래처 수 및 참여 호차 수는 단순 합산 금지'],['기여도','해당 권역 증감액을 전체 네이버 순증감으로 나눈 값'],['조회판',src.version]])
 const file=join(out,'naver-audit.xlsx')
 X.writeFile(book,file,{compression:true})
 assert.deepEqual(X.readFile(file).SheetNames,book.SheetNames)
 console.log(JSON.stringify({ranks,first:observed.first,summary:table.filter(x=>x[1]==='전체').map(x=>x.slice(0,10))}))
}
