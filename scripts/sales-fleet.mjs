let fleetSheets
function renderFleet(){
 const subset=rows.filter(r=>Object.entries(filters).every(([k,v])=>r[k]===v))
 const daily=dailyDelivery(subset)
 const take=(lo,hi)=>daily.filter(d=>d.date>=lo&&d.date<=hi)
 const days=take(R.start,R.end),prev=take(R.prevStart,R.prevEnd)
 const routes=days.flatMap(x=>x.routes),before=prev.flatMap(x=>x.routes)
 const now=productivity(routes),old=productivity(R.comparable?before:[])
 const header=['배송일','센터','확정호차','착지 추정','배송건수','배정 배송금액']
 const line=r=>[r.date,r.center,r.vehicle,r.stops,r.deliveries,r.amount]
 const diff=(a,b)=>a==null||b==null?null:a-b
 const rate=(a,b)=>a==null||!b?null:(a/b-1)*100
 const two=n=>n==null?'—':n.toFixed(2)
 const excluded=days.reduce((s,d)=>s+d.unlinked,0)
 const scope='누적 '+num(now.routes)+'호차　/　'+num(now.stops)+'착 추정　/　배정 '+num(now.amount)+'원'
 const items=[['차량당 착지수','stopsPerVehicle','착',two],['차량당 배송금액','amountPerVehicle','원',num],
 ['투입 호차','vehicles'],['착지 추정','stops'],['배정 배송금액','amount'],['착지당 배송금액','perStop']]
 const metrics=items.map(([label,key])=>[label,now[key],old[key],diff(now[key],old[key]),rate(now[key],old[key])])
 put('basis',R.start+' ~ '+R.end+'　'+(R.complete?'':'확보일 소계　')+scope+'　/　생산성 제외 '+num(excluded)+'원')
 $('fleet').innerHTML=items.slice(0,2).map(([label,k,u,fmt])=>{
   const delta=diff(now[k],old[k])
   return '<button><span>'+label+'　<small>호차 기준</small></span><b>'+fmt(now[k])+u+'</b><span>비교 '+fmt(old[k])+'　 증감 '+(delta>0?'+':'')+fmt(delta)+'　 '+pct(rate(now[k],old[k]))+'</span><strong>호차별 근거 보기 ›</strong></button>'
 }).join('')
 const dailyTable=[['배송일','센터','총 배송금액','제외','투입 호차','착지 추정','배정 배송금액','착지당 금액'],...days.map(d=>{
  const p=productivity(d.routes)
  return [d.date,d.center,d.total,d.unlinked,p.vehicles,p.stops,p.amount,p.perStop]
 })]
 const table=lines=>'<table>'+lines.map(line=>'<tr>'+line.map(x=>'<td>'+esc(typeof x==='number'?num(x):x)+'</td>').join('')+'</tr>').join('')+'</table>'
 const show=()=>{
  $('inside').innerHTML='<h2>생산성 산출 근거</h2><p>'+latestRange()+'</p><p>같은 날짜·센터·확정호차 안에서 고객코드를 한 번 셉니다. 실제 차량과 회전 수는 미확인입니다.</p>'+table(dailyTable)+'<h2>기간 내 배정</h2>'+table([header,...routes.map(line)])+(R.comparable?'<h2>비교 기간</h2>'+table([header,...before.map(line)]):'')
  $('detail').showModal()
 }
 $('fleet').onclick=show
 const remark=R.comparable&&old.amountPerVehicle&&old.stopsPerVehicle?
  '직전 기간보다 투입 호차는 '+pct(rate(now.vehicles,old.vehicles))+', 착지수는 '+pct(rate(now.stops,old.stops))+' 변했습니다. 착지당 배송금액은 '+num(now.perStop)+'원으로 '+pct(rate(now.perStop,old.perStop))+'입니다. 차량당 금액과 착지당 금액의 방향이 다르면 호차별 소액 배송 분포부터 확인하세요.':
  '확보한 기간의 착지당 배송금액은 '+num(now.perStop)+'원입니다. 비교 자료가 충분하지 않아 증가·감소 판단은 보류합니다.'
 put('fleetText',remark+'　›')
 $('fleetText').onclick=show
 fleetSheets={'차량 생산성':[['FreshOn MIS','누적 호차 기준','동일 호차 고객 중복 제거','실차·회전 미확인'],['지표','현재','비교','증감','증감률(%)'],...metrics,['제외 금액',excluded],['해석',remark],...Array.from($('facts').children,b=>[b.textContent])],
 '일별 생산성':dailyTable,'호차 근거':[header,...routes.map(line)],'비교 호차':[header,...(R.comparable?before.map(line):[])],
 '제외 근거':[['배송일','센터','구분','배송금액'],...days.flatMap(d=>Object.entries(d.excluded).map(([key,v])=>[d.date,d.center,key,v]))]}
}
