function locate(row){
 const [id,v,b,d,label]=row,pos=r.shopInfo.get(id)?.pos
 let map=''
 if(pos){
  const [lng,lat]=pos
  const region=db.shapes[path[0]]||[]
  const color=label==='확보분 첫 관측'?'#158152':d<0?'#0957b5':d>0?'#c61534':'#54657a'
  const project=([x,y])=>[170+(x-lng)*820,80-(y-lat)*1025].map(z=>+z.toFixed(1))
  const layer=region.map(([k,,poly])=>'<path fill="'+(k===path[1]?'#bad9fe':'#e6eef9')+'" stroke="white" fill-rule="evenodd" d="'+poly.map(a=>a.map(t=>'M'+t.map(project).join('L')+'Z').join('')).join('')+'"/>').join('')
  map='<svg viewBox="0 0 340 160" width="340" height="160" style="background:#f5f9ff;border-radius:10px">'+layer+'<circle cx="170" cy="80" r="13" fill="'+color+'" opacity=".18"/><circle cx="170" cy="80" r="6" fill="'+color+'" stroke="white" stroke-width="2"/></svg>'
 }
 html('place',map+'<div><h2>'+esc(id)+'　'+esc(label)+'</h2><p>'+esc(path.join(' › '))+' · 배송 당시 집계 권역</p><b>'+fmt(v)+'원</b>　'+(b!=null?'비교 '+fmt(b)+'원　<span class="'+dir(d)+'">'+delta(d,'원')+'</span>':'')+'<p>'+(pos?(pos[2]==='display'?'주소 대표좌표 · 표시 전용':'검증 좌표')+' · 현재 등록 위치입니다. 배송 당시 상세주소는 확인되지 않았습니다.':'현재 명단과 검증 좌표의 연결 근거가 부족합니다. 과거 실적은 유지합니다.')+'</p></div>')
 $('place').hidden=false
}
function classification(){
 const info=db.channels
 if(!info)return
 html('channelInfo','<div class="line" id="chOptions"></div><p id="chBasis"></p><div id="chRows"></div><h3>네이버 · '+esc(info.sample.date)+' 배송일 검산</h3>'+table([['센터','표기 점포','배송금액(원)'],...info.sample.rows.map(x=>[x.center,x.stores,x.amount])])+'<p>당일 표기 실적은 배송금액 합계에 이미 포함됩니다. 한 번만 집계합니다.</p>')
 for(const x of info.channels){
  const btn=document.createElement('button')
  btn.textContent=x.name
  $('chOptions').append(btn)
  btn.onclick=()=>{
   for(const t of $('chOptions').children)t.classList.toggle('active',t===btn)
   $('chBasis').textContent=info.start+' ~ '+info.end+'　비교 '+info.prevStart+' ~ '+info.prevEnd+'　·　'+x.basis
   const grid=x.rows.slice().sort((a,b)=>(b.now-b.prev)-(a.now-a.prev))
   html('chRows',grid.length?table([['센터','시도','시군구','배송금액(원)','전주(원)','증감(원)','거래 점포','전주 점포'],...grid.map(t=>[t.center,t.province,t.district,t.now,t.prev,delta(t.now-t.prev,'원'),t.stores,t.prevStores])]):'<div class="notice"><strong>'+esc(x.name)+' 권역별 비교 보류</strong><p>센터·시도·시군구별 금액과 신규 거래지역을 계산할 수 있는 두 기간의 연결 자료가 없습니다. 미확인 실적은 0원으로 표시하지 않습니다.</p></div>')
   $('chRows').querySelectorAll('tbody tr').forEach((tr,i)=>tr.cells[5].className=dir(grid[i].now-grid[i].prev))
  }
 }
 $('chOptions').firstChild.click()
}
function insight(link,sections){
 const {a,b,mix}=r
 const ranked=r.area.filter(x=>x.key!=='미분류').sort((x,y)=>y.delta-x.delta)
 const top=ranked.find(x=>x.delta>0),low=ranked.findLast(x=>x.delta<0)
 const change=x=>x===0?'변동 없음':money(Math.abs(x))+(x>0?' 증가':' 감소')
 const lines=[]
 let title='선택 기간 배송금액 '+money(a.amount)
 if(b){
  const diff=a.amount-b.amount
  title='배송금액 '+change(diff)+(a.amountPerVehicle!=null&&b.amountPerVehicle?' · 배송금액 생산성 '+rate(pc(a.amountPerVehicle,b.amountPerVehicle)):'')
  if(top||low)lines.push([top,low].filter(Boolean).map(t=>t.key+' '+change(t.delta)).join('　·　'))
  if(a.stops&&b.stops&&a.vehicles&&b.vehicles){
   const stops=Math.round((a.stops-b.stops)*b.perStop)
   const ticket=a.assigned-b.assigned-stops
   lines.push('착지수 '+delta(a.stops-b.stops,'착')+' · 투입 '+delta(a.vehicles-b.vehicles,'호차')+' · 착지당 '+delta(a.perStop-b.perStop,'원'))
   sections.unshift(['생산성 변화','착지수 효과 '+change(stops)+' · 착지당 금액 효과 '+change(ticket),'비교기 착지당 금액을 고정해 수량 효과를 먼저 계산했습니다. 두 효과의 합은 배정금액 증감 '+fmt(a.assigned-b.assigned)+'원입니다. 미배정과 기타 제외금액 증감 '+fmt(diff-(a.assigned-b.assigned))+'원을 더하면 총액 증감과 일치합니다.',link('검산 근거','facts')])
  }
  if(mix&&mix.common!=null)sections.push(['거래처 구성','공통 거래처 '+change(mix.common)+' · 구성 변화 '+change(diff-mix.common),'선택 범위에서 첫 관측 '+fmt(mix.first)+'곳, 재거래 '+fmt(mix.resumed)+'곳, 비교기에만 거래 '+fmt(mix.lost)+'곳입니다. 첫 관측은 신규 계약을 뜻하지 않습니다.',link('집계 근거','facts')])
  for(const t of [top,low].filter(Boolean)){
   sections.push([t.delta>0?'증가 기여':'감소 기여',t.key+' '+change(t.delta),(diff?'전체 순변동 대비 '+fmt(t.delta/diff*100,1)+'%. ':'')+(t.common!=null?'공통 거래처는 '+change(t.common)+', 나머지 거래처 구성 변화는 '+change(t.delta-t.common)+'입니다. ':'')+(t.delta<0?'비교기에만 거래한 점포와 배송일 이동부터 대조하세요.':'기존 거래처 규모 변화와 첫 거래를 구분하세요.'),link('권역 확인',[...path,t.key])])
  }
  if(r.comparison){
   const data=r.comparison.slice(0,3).filter(x=>x[1]&&x[2]).map(([k,x,y])=>[k,x[0]-y[0]]).sort((a,b)=>b[1]-a[1])
   if(data.length)sections.push(['센터별 기여','전체 센터 기준 · '+data.map(([c,v])=>c+' '+change(v)).join(' / '),'센터별 합산 증감은 '+fmt(data.reduce((s,x)=>s+x[1],0))+'원입니다. 센터 선택 시 상단 실적과 범위가 다릅니다.',link('센터 비교','centers')])
  }
  if(path.length===2){
   const a=storeGrid().slice(1)
   for(const x of [a.find(t=>t[3]>0),a.findLast(t=>t[3]<0)].filter(Boolean))sections.push(['주요 기여 사업장',x[0]+' '+change(x[3]),'현재 '+fmt(x[1])+'원, 비교 '+fmt(x[2])+'원입니다. 거래 구분과 배송 주기를 대조하세요.',link('점포별 확인','shops')])
  }
 }else{
  const lead=ranked.sort((a,b)=>b.amount-a.amount)[0]
  if(lead&&a.amount)lines.push(lead.key+' 실적은 '+money(lead.amount)+'으로 선택 기간의 '+fmt(lead.amount/a.amount*100,1)+'%입니다.')
  if(!r.naver||r.history.missing)lines.push(r.history.missing?'미수집 구간이 있어 증감을 계산하지 않았습니다.':'비교 가능한 기간이 없어 증감은 표시하지 않습니다.')
 }
 if(!r.naver&&db.classification&&!path.length)sections.push(['판매유형 및 브랜드','네이버는 배송 당시 표기를 기준으로 집계합니다.','척척밥상은 등록 시점의 브랜드로 재분류한 별도 주간 검산입니다. 과거 거래유형을 확인하지 못한 금액도 총액에 포함했습니다.',link('분류 확인','sources')])
 return {title,lines,sections}
}

function navGrid(){
 return [['배송일','센터','네이버 배송금액','센터 내 거래처','전체 중 비중(%)'],...index.summary.map(x=>[x.date,x.center,x.amount,x.stores,x.total?100*x.amount/x.total:null])]
}
function naverNotes(link){
 const {a,b,history:h}=r
 const lines=[(h.missing?'확인한 센터·일만 집계했습니다. ':'')+'같은 범위의 전체 배송금액 중 '+(a.share==null?'비중 미확인':fmt(a.share,2)+'%')+' · '+fmt(h.observations)+'센터·일 확인']
 const sections=[['집계 범위',stamp,'판매유형은 배송 당시 표기를 사용하고 영업담당은 교차검산에만 사용합니다. 첫 관측은 보유한 분류자료 기준입니다.',link('집계 근거','facts')]]
 const f=r.focus
 if(f?.topShare!=null){
  const rate=v=>v==null?'산정 불가':fmt(v,2)+'%'
  sections.push(['거래처 집중도','최대 거래처 '+rate(f.topShare)+' · 상위 5곳 '+rate(f.fiveShare)+' · 상위 10곳 '+rate(f.tenShare),
   '최대 거래처를 제외한 배송금액은 '+fmt(f.rest)+'원입니다.'+(f.restBefore!=null?' 비교 기간에서도 같은 고객코드를 제외하면 '+fmt(f.restBefore)+'원으로, 증감액은 '+fmt(f.restChange)+'원입니다. 공통 거래처 증감률은 '+rate(f.commonRate)+', 첫 관측 거래처의 순증 기여도는 '+rate(f.freshShare)+'입니다.':''),link('집계 근거','facts')])
 }
 if(!h.full){
  lines.push('센터 합계만 확인했습니다. 권역·참여 호차·점포별 실적은 배송행 대조가 필요합니다.')
  if(!path.length)sections.push(['센터별 확인분','전체 배송금액에 포함된 네이버 실적',index.summary.map(x=>x.date.slice(5)+' '+x.center+' '+fmt(x.amount)+'원 · '+fmt(x.stores)+'곳').join(' / '),link('센터별 확인','centers')])
 }else{
  if(r.series?.first&&['year','cumulative'].includes(kind))lines.push('최초 배송 확인일 기준입니다. 공식 사업 개시일은 별도입니다.')
  if(a.vehicles)lines.push('참여 호차 전체에서 네이버가 차지하는 비중은 착지 '+fmt(a.stopShare,2)+'%, 금액 '+fmt(a.routeShare,2)+'%입니다.')
  if(b&&r.area.length){
   const fresh=r.area.filter(x=>x.state&&x.stores>0),gone=r.area.filter(x=>x.state&&!x.stores)
   const down=r.area.filter(x=>x.common<0).sort((a,b)=>a.common-b.common)
   for(const [name,list] of [['거래 발생',fresh],['당기 미거래',gone],['공통 거래처 감소',down]]){
    if(list.length)sections.push([name,list.length+'개 권역',list.slice(0,6).map(x=>x.key+' '+(name==='공통 거래처 감소'?delta(x.common,'원'):x.state)).join(' · '),link('지역 확인',[...path,list[0].key])])
   }
  }
  if(r.series?.first)sections.push(['도입 이후 관측','센터별 첫 배송 확인일',r.series.first.map(x=>x.center+' '+(x.date?x.date+' · '+x.stores+'곳 · '+fmt(x.amount)+'원':'관측 없음')).join(' / ')+'입니다. 공식 개시일과 구분합니다.',link('주차별 실적','history')])
  if(h.routes.length)sections.push(['배송 집중 호차','네이버 배정금액 상위',h.routes.slice(0,5).map(([k,v,n])=>k+' · '+fmt(v)+'원 · '+n+'착').join(' / '),link('집계 근거','facts')])
  if(!b&&r.series?.week?.length>1){
   const whole=r.series.week.filter(x=>!x.missing&&Date.parse(x.hi)-Date.parse(x.lo)===6*86400000)
   const peak=whole.slice().sort((a,b)=>b.amount-a.amount)[0]
   if(peak)sections.push(['주간 추이','완료 주간 중 최고 배송금액 '+fmt(peak.amount)+'원',peak.lo+' ~ '+peak.hi+'에 '+fmt(peak.stores)+'곳이 거래했습니다. 진행 중인 주는 같은 경과일끼리 비교하세요.',link('추이 확인','history')])
  }
  const result=insight(link,sections)
  result.lines.push(...lines)
  return result
 }
 return {title:'네이버 '+(h.missing?'확인분 ':'')+fmt(a.amount)+'원'+(b?' · '+delta(a.amount-b.amount,'원'):''),lines,sections}
}

function navPeriod(k){
 return [['시작','마지막','배송금액','증감액','증감률(%)','사업장','순증','첫 관측','누적 점포','참여 호차','착지','착지당 금액','전체 비중(%)','미확보 센터·일'],...(r.series?.[k]||[]).map(x=>[x.lo,x.hi,x.amount,x.delta,x.rate,x.stores,x.storeDelta,x.first,x.cumulative,x.vehicles,x.stops,x.perStop,x.share,x.missing])]
}
