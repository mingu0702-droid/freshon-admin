const bytes=Uint8Array.from(atob('BLOB_DATA'),c=>c.charCodeAt(0))
const db=await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).json()
const {calc,days,rollup,projectedRange,rangeReport,historyWindow,period}=(()=>{
 /*MODEL*/
 return {calc:buildReport,days:dailyDelivery,rollup,projectedRange,rangeReport,historyWindow,period}
})()
const $=id=>document.getElementById(id),html=(id,s)=>$(id).innerHTML=s
const esc=s=>String(s??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const fmt=(v,d=0)=>v==null?'—':v.toLocaleString('ko-KR',{maximumFractionDigits:d,minimumFractionDigits:d})
const signed=x=>x>0?'+':''
const money=x=>x==null?'—':(x<0?'−':'')+short(Math.abs(x))
function short(x){
 if(x<10000)return fmt(x)+'원'
 if(x<1e8)return fmt(x/10000,1)+'만원'
 const n=Math.round(x/10000)
 return (n>=1e8?fmt(Math.floor(n/1e8))+'조 ':'')+fmt(Math.floor(n/10000)%10000)+'억 '+fmt(n%10000)+'만원'
}
const pc=(x,y)=>x==null||!y?null:100*(x-y)/y
const dir=x=>x>0?'up':x<0?'down':''
const arrow=x=>x>0?'▲ ':x<0?'▼ ':''
const delta=(x,s='',d=0)=>x==null?'—':arrow(x)+fmt(Math.abs(x),d)+s
const rate=x=>delta(x,'%',2)
const table=(grid,inter=false)=>'<table><thead><tr>'+grid[0].map(k=>'<th>'+esc(k)+'</th>').join('')+'</tr></thead><tbody>'+grid.slice(1).map((row,i)=>'<tr'+(inter?' data-i="'+i+'"':'')+'>'+row.map(v=>'<td>'+esc(typeof v==='number'?fmt(v,Number.isInteger(v)?0:2):v)+'</td>').join('')+'</tr>').join('')+'</tbody></table>'
const latest=db.asOf,previous=new Date(Date.parse(latest)-86400000).toISOString().slice(0,10)
const base=db.pack.totals.at(-1).date
const names=['총 배송금액','착지 생산성','배송금액 생산성','착지당 배송금액','투입 호차','착지수','거래 사업장','생산성 배정금액','미배정금액','기타 생산성 제외금액']
const keys=['amount','stopsPerVehicle','amountPerVehicle','perStop','vehicles','stops','stores','assigned','pending','excluded']
const basis='일자별 투입 호차 및 호차별 고유 고객 기준. 실차량 수와 WMS 공식 착수는 별도입니다.'
const formula='착지 생산성 = 착지수 ÷ 투입 호차. 배송금액 생산성 = 생산성 배정금액 ÷ 투입 호차. 착지당 배송금액 = 생산성 배정금액 ÷ 착지수. 일자·센터·확정호차별 고객코드를 한 번씩 셉니다. 오산 중앙냉동·임시·분할·신규·폐점 등 확정호차를 포함합니다. 미배정, CJ 등 택배·간선·픽업과 명시적 직송·자체배송은 총액에만 포함합니다.'
const modes={day:'일간',week:'주간',month:'월간',year:'연간',cumulative:'누계'}
let kind='week',path=[],filters={},r,area,rows,prior,stamp,notes,summary,links=[],page=0,opened=false,scroll=0,zoomY=0,restore,chosen,detailGrid,detailKind
const day=()=>$('end').value
/*LONG*/
const recent=()=>!historical()&&$('center').value!==''
const get=(action='summary',extra={})=>calc(db.pack,{action,end:day(),kind,path,filters,comparison:$('basisCompare').value,...($('basisCompare').value==='custom'?{start:$('start').value,prevStart:$('priorFrom').value,prevEnd:$('priorTo').value}:{}),previousBusiness:!!$('compare').selectedIndex,...extra})
function centerStats(date,center){
 const items=(date===latest?db.latest:db.prior).filter(x=>center==='전체'||x[0]===center)
 const [amount,assigned,pending,excluded,vehicles,stops]=[1,2,3,4,5,6].map(i=>items.reduce((v,t)=>v+t[i],0))
 return {amount,assigned,pending,excluded,vehicles,stops,stores:null,stopsPerVehicle:stops/vehicles,amountPerVehicle:assigned/vehicles,perStop:assigned/stops}
}
function compareGrid(){
 if(r?.naver)return [['센터','확보 배송금액','증감액','증감률','거래처','금액 비중(%)','거래처 비중(%)','참여 호차','추정 착지','미확보 센터·일'],...(r.comparison||[]).map(([k,a,b])=>!a?[k,'미확보',null,null]:[k,a[0],b?a[0]-b[0]:null,pc(a[0],b?.[0]),a[4]??'—',a[5],a[6]??'—',a[2]??'—',a[3]??'—',a[7]])]

 if(historical()&&r?.comparison)return [['센터','배송금액','증감액','증감률','투입 호차','착지수','착지 생산성','배송금액 생산성','착지당 배송금액'],...r.comparison.map(([k,a,b])=>!a?[k,...Array(8).fill(null)]:[k,a[0],b?a[0]-b[0]:null,pc(a[0],b?.[0]),a[2],a[3],a[2]?a[3]/a[2]:null,a[2]?a[1]/a[2]:null,a[3]?a[1]/a[3]:null])]
 const date=$('centerDay').value
 return [['센터','배송금액','전일 증감','증감률','투입 호차','착지수','착지 생산성','배송금액 생산성','착지당 배송금액'],...[...db.latest.map(x=>x[0]),'전체'].map(k=>{
 const a=centerStats(date,k),b=date===latest&&db.prior?centerStats(previous,k):null
 return [k,a.amount,b?a.amount-b.amount:null,pc(a.amount,b?.amount),a.vehicles,a.stops,a.stopsPerVehicle,a.amountPerVehicle,a.perStop]})]
}
function centers(){
 const grid=compareGrid()
 $('centerDay').hidden=!!r?.comparison
 $('centers').querySelector('.badge').textContent=r?.comparison?r.win.start+' ~ '+r.win.end:'일간'
 html('centerTable',r?.comparison?table(grid,true)+'<p>전국 배송지 기준 · 센터를 선택하면 같은 기간의 해당 센터로 전환합니다.</p>':table(grid,true)+'<p class="sub">야간배송 · TC 포함 · 센터별 별도 관측. 행을 선택하면 해당 날짜의 실적으로 전환합니다. 전일 비교는 두 날짜가 모두 있는 경우에만 제공합니다.</p>')
 $('centerTable').querySelectorAll('tbody tr').forEach((tr,i)=>{
  const row=grid[i+1]
  for(const k of [2,3]){tr.cells[k].textContent=delta(row[k],k===3?'%':'',k===3?2:0);tr.cells[k].className=dir(row[k])}
  tr.onclick=()=>{if(r.comparison){$('center').value='@'+row[0];switchSource();window.scrollTo(0,0);return}$('center').value=row[0];$('end').value=$('centerDay').value;switchSource();window.scrollTo(0,0)}
 })
}
function currentRows(w,depth=path){
 return db.pack.data.filter(x=>x.date>=w.start&&x.date<=w.end&&depth.every((v,i)=>(x[['province','district','town'][i]]||'미분류')===v)&&Object.entries(filters).every(([k,v])=>(x[k]||'미분류')===v))
}
function cards(){
 const {a,b}=r
 summary=[['지표','현재','비교','증감','증감률(%)'],...keys.map((k,i)=>[names[i],a[k],b?.[k]??null,a[k]!=null&&b?.[k]!=null?a[k]-b[k]:null,pc(a[k],b?.[k])])]
 if(r.naver){summary[1][0]=r.history.missing?'네이버 확보분':'네이버 배송금액';summary[5][0]='참여 호차'}
 if(r.current?.missing.length)summary[1][0]='확보일 배송금액'
 const tile=i=>{
 const [title,v,y,d,z]=summary[i+1],unit=x=>x==null?'—':i===1?fmt(x,2)+'착':money(x)
 return '<span title="'+fmt(v,i===1?2:0)+(i===1?'착':'원')+'">'+title+(i===1||i===2?'　›':'')+'<strong class="big">'+unit(v)+'</strong><b class="stat '+dir(z)+'">'+rate(z)+'</b><small>'+(y==null?'비교자료 없음':(recent()?'전일 ':$('basisCompare').value==='custom'?'비교 ':kind==='year'||$('basisCompare').value==='year'?'전년 ':kind==='month'?'전월 ':kind==='day'&&$('compare').selectedIndex?'직전 ':'전주 ')+unit(y))+'</small><div class="'+dir(d)+'">'+(d==null?'':signed(d)+unit(d))+'</div></span>'
 }
 html('cards','<article class="hero">'+tile(0)+'</article><div class="panel pair"><button id="stopKpi">'+tile(1)+'</button><button id="cashKpi">'+tile(2)+'</button></div><article>'+tile(3)+'</article>')
 $('stopKpi').onclick=()=>show('stops');$('cashKpi').onclick=()=>show('cash')
 html('aux',[[r.naver?'참여 호차':'투입 호차',fmt(a.vehicles)+'호차'],['착지수',fmt(a.stops)+'착'],['거래 사업장',a.stores==null?null:fmt(a.stores)+'곳'],['공통 거래처',b&&r.mix?fmt(a.stores-r.mix.first-r.mix.resumed)+'곳':null],['영업일 평균 배송금액',money(r.avg)]].filter(x=>x[1]!=null).map(x=>'<span>'+x[0]+'<b>'+x[1]+'</b></span>').join('')+'<button id="evidence" class="link">집계 근거 보기 ↗</button>')
 $('evidence').onclick=()=>openFacts()
 const t=db.pack.totals.find(x=>x.date===day())
 const facts=[basis,formula,'생산성 배정 '+fmt(a.assigned)+'원 + 미배정 '+fmt(a.pending)+'원 + 기타 제외 '+fmt(a.excluded)+'원 = '+fmt(a.amount)+'원 · 차이 '+fmt(a.amount-a.assigned-a.pending-a.excluded)+'원',
 historical()?'FreshOn MIS · '+db.history.version.slice(0,12)+' · 분류 근거 미확보분은 미분류 · '+stamp:'FreshOn MIS · 판본 '+(recent()?db.centerVersion:db.stamp).slice(0,12)+' · '+(recent()?'센터별 관측, 동일 시각 마감 미확정':'기준일 관측 '+(t?.observedAt?new Date(t.observedAt).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'})+' KST':'시각 미제공')+' · 지역 미분류 '+fmt(r.area.find(x=>x.key==='미분류')?.amount||0)+'원'),
 path.length||Object.keys(filters).length?'선택 범위의 취급 호차 기준입니다. 여러 권역의 호차 수는 합산할 수 없습니다.':'총 배송금액은 POS 또는 회계 매출과 구분합니다.']
 if(r.naver){
 facts[0]='참여 호차에는 일반 배송이 섞일 수 있습니다. '+basis
 if(!r.history.full)facts.splice(1,2,'센터별 네이버 검산표로 확인한 금액입니다. 행별 연결 전에는 참여 호차·추정 착지와 권역을 산출하지 않습니다.')
 else facts.push('참여 호차 전체 중 네이버 착지 '+fmt(a.stopShare,2)+'% · 배송금액 '+fmt(a.routeShare,2)+'%')
 }
 html('facts','<h2>집계 근거</h2>'+facts.map(x=>'<p>'+esc(x)+'</p>').join('')+table(summary))
}
function openFacts(){$('facts').hidden=false;$('facts').scrollIntoView()}
function group(items,key){
 const m=new Map()
 for(const x of items){const k=key(x);m.set(k,(m.get(k)||0)+x.amount)}
 return m
}
function compare(items,old,key){
 const x=group(items,key),y=group(old,key)
 return [...new Set([...x.keys(),...y.keys()])].map(k=>[k,x.get(k)||0,y.get(k)||0,(x.get(k)||0)-(y.get(k)||0)]).sort((a,b)=>b[3]-a[3])
}
function proofButton(label,target){links.push(target);return '<button class="link" data-proof="'+(links.length-1)+'">'+esc(label)+' ↗</button>'}
function explain(){
 const {a,b,mix:m}=r
 const sorted=r.area.filter(x=>x.key!=='미분류').sort((x,y)=>y.delta-x.delta)
 const high=sorted.find(x=>x.delta>0),low=sorted.findLast(x=>x.delta<0)
 const lines=[],sections=[]
 links=[]
 const link=proofButton
 if(historical())return historyNotes(link)
 const part=(name,title,text,action='')=>sections.push([name,title,text,action])
 const diff=b?a.amount-b.amount:null
 const change=x=>x==null?'비교 보류':money(Math.abs(x))+(x>0?' 증가':x<0?' 감소':' 변동 없음')
 let title=b?'배송금액 '+change(diff)+' · 착지 생산성 '+rate(pc(a.stopsPerVehicle,b.stopsPerVehicle)):'확보된 기간 배송금액은 '+money(a.amount)+'입니다.'
 lines.push(b?'비교 기간 '+money(b.amount)+'에서 '+money(a.amount)+'으로 변했습니다. 투입 호차는 '+fmt(b.vehicles)+'호차에서 '+fmt(a.vehicles)+'호차로 바뀌었습니다.':'비교 기간 자료가 충분하지 않아 증감 분석을 보류했습니다.')
 lines.push('착지 생산성 '+fmt(a.stopsPerVehicle,2)+'착, 배송금액 생산성 '+money(a.amountPerVehicle)+'. 착지당 배송금액은 '+money(a.perStop)+'입니다.')
 const main=[high,low].filter(Boolean).map(x=>x.key+' '+change(x.delta)).join(' · ')
 if(b&&a.stops&&b.stops)lines[1]='착지수 '+rate(pc(a.stops,b.stops))+' · 착지당 배송금액 '+rate(pc(a.perStop,b.perStop))+' · 배송금액 생산성 '+rate(pc(a.amountPerVehicle,b.amountPerVehicle))+'입니다.'
 if(main)lines.push(main+'. '+(low?low.key+'의 거래처 수와 공통 거래처 금액을 먼저 대조하세요.':'증가 지역의 신규 관측과 재거래를 나눠 보세요.'))
 else lines.push(recent()?'센터별 일간 합계만 확보했습니다. 배송지별 기여도는 산정하지 않았습니다.':'미수집일과 지역 미분류 금액을 집계 근거에서 확인하세요.')
 part('전체 실적',modes[kind]+' '+money(a.amount),lines[0]+' '+(kind==='day'?'당일 미배정 '+money(a.pending)+'과 기타 제외 '+money(a.excluded)+'을 구별합니다.':kind==='week'?'같은 요일 구간으로 비교하며, 주 전체 실적으로 환산하지 않습니다.':'확보된 날짜의 누계이며 누락일을 0원으로 합산하지 않습니다.'),link('검산 자료','facts'))
 if(b&&a.stops&&b.stops){
  const vol=Math.round((a.stops-b.stops)*b.perStop),ticket=a.assigned-b.assigned-vol
  part('배송금액 기여 요인','배정금액 '+change(a.assigned-b.assigned),'비교기 착지당 금액을 고정한 착지수 효과 '+signed(vol)+fmt(vol)+'원, 단가 효과 '+signed(ticket)+fmt(ticket)+'원입니다. 미배정 변동 '+fmt(a.pending-b.pending)+'원, 기타 제외 변동 '+fmt(a.excluded-b.excluded)+'원을 더하면 전체 차이 '+fmt(diff)+'원입니다. 거래처 구성 분석과 중복 합산하지 않습니다.')
 }
 part('차량 생산성',lines[1],b?'투입 호차 '+rate(pc(a.vehicles,b.vehicles))+' 대비 착지수 '+rate(pc(a.stops,b.stops))+'입니다. 배송금액 생산성은 '+rate(pc(a.amountPerVehicle,b.amountPerVehicle))+', 착지당 배송금액은 '+rate(pc(a.perStop,b.perStop))+'입니다. 실운송비 자료가 없어 비용 절감 여부는 산정하지 않습니다.':basis,link('착지 생산성','stops')+link('배송금액 생산성','cash'))
 part('센터별 실적 비교',recent()?$('center').value+' · '+money(a.amount):'오산센터 보관자료 기준',recent()?'선택 일자 세 센터 합계는 '+money(centerStats(day(),'전체').amount)+'입니다. 같은 날짜의 센터별 관측 합계이며 제주 자료는 포함되지 않습니다.':'세 센터의 일간 관측 결과는 하단에서 별도로 조회합니다. 해당 관측액을 현재 기간에 더하지 않습니다.',link('센터별 비교','centers'))
 if(main){
 const parts=[],acts=[]
 for(const v of [high,low].filter(Boolean)){
  const p=[...path,v.key]
  parts.push(v.key+' 거래처 '+delta(v.storeDelta,'곳')+', 공통 거래처 '+change(v.common)+(v.share!=null?' · 순증감 기여 '+fmt(v.share,2)+'%':'')+'.')
  acts.push(link(v.key,p))
  if(path.length===0){
   const d=compare(rows.filter(x=>x.province===v.key),prior.filter(x=>x.province===v.key),x=>x.district)
   const u=v===low?d.at(-1):d[0]
   if(u&&u[0]&&u[3]*v.delta>0){
    parts.push(u[0]+' '+change(u[3])+'로 권역 순변동의 '+fmt(100*u[3]/v.delta,1)+'%입니다.')
    acts.push(link(u[0],p.concat(u[0])))
    if(v===low){
     const match=x=>x.province===v.key&&x.district===u[0]
     const dr=compare(rows.filter(match),prior.filter(match),x=>x.code).at(-1)
     if(dr&&dr[3]<0)parts.push('이 중 '+dr[0]+'의 감소액은 '+money(-dr[3])+'으로 '+u[0]+' 순감액의 '+fmt(100*dr[3]/u[3],1)+'%입니다.')
    }
   }
  }
 }
 part('권역별 증감',main,parts.join(' '),acts.join(''))
 }
 part('네이버·척척·RS·브랜드','배송일 기준 네이버 분류','영업담당 자료는 교차검산에만 사용합니다. 판매유형에 센터 생산성을 배분하지 않았습니다.',link('표기 근거','sources'))
 if(m&&b){
 const composition=diff-m.common
 part('거래 사업장 구성','공통 '+fmt(a.stores-m.first-m.resumed)+'곳, 현재만 '+fmt(m.first+m.resumed)+'곳, 비교기에만 '+fmt(m.lost)+'곳','공통 거래처 '+change(m.common)+', 거래처 구성 효과 '+change(composition)+(diff?'로 전체 순변동 대비 '+fmt(composition/diff*100,1)+'%입니다.':'입니다.')+' 현재만 거래한 곳 중 '+fmt(m.resumed)+'곳은 재거래, '+fmt(m.first)+'곳은 보유자료 내 첫 관측입니다. 신규 계약으로 단정할 수 없습니다.',link('거래처 변동','shops'))
 const st=compare(rows,prior,x=>x.code),top=st[0],bottom=st.at(-1)
 const small=list=>[...group(list.filter(x=>/^(용|척)?[0-9]+$/.test(x.vehicle)),x=>JSON.stringify([x.date,x.center,x.vehicle,x.code])).values()].filter(v=>v<100000).length
 if(top)part('집중 관리 대상','증감 폭이 큰 사업장',top[0]+' '+change(top[3])+', '+bottom[0]+' '+change(bottom[3])+'. 감소가 일시적 배송 간격 차이인지 거래 중단인지 구별하려면 추가 기간이 필요합니다. '+('참고 구간으로 본 10만원 미만 착지는 '+small(prior)+'건에서 '+small(rows)+'건입니다. 이 구간은 업무 판정 기준이 아닙니다.'),link('사업장별 확인','shops'))
 }
 part('관리자 우선 확인사항',low?low.key+' 감소 원인 분리':'배정과 제외 금액 확인',low?'비교기에만 거래한 '+fmt(low.lost)+'곳의 배송일 이동을 먼저 확인하고, 공통 거래처의 금액 변동 '+change(low.common)+'을 점포별로 대조하세요.':'생산성 산정에서 빠진 '+money(a.pending+a.excluded)+' 중 미배정 '+money(a.pending)+'과 기타 제외 '+money(a.excluded)+'의 귀속을 구분하세요.',low?link(low.key+' 비교',[...path,low.key]):link('집계 근거','facts'))
 part('종합 의견 및 한계',title,'이 분석은 선택한 기간과 판본의 산술적 분해입니다. 현장 물량 이동이나 영업상 원인을 입증하지 않으며, 실제 차량 수 및 배송 완료 여부는 포함하지 않습니다.')
 if(!recent()&&['year','cumulative'].includes(kind)&&r.current.missing.length){
  title='확보된 '+r.current.open.length+'영업일의 부분 합계 · '+money(a.amount)
  lines[0]='미수집 '+fmt(r.current.missing.length)+'일을 제외했습니다. 연도 성장률, 계절성 및 지속 감소 여부는 비교할 수 없습니다.'
 }
 return {title,lines,sections}
}
function analysis(){
 notes=explain()
 // Preserve approved text and proofs. Normalize Korean metric labels and particles for display only.
 const prose=s=>s.replaceAll('월 경과 네이버 배송금액 전체 배송금액','이달 네이버 배송금액')
  .replaceAll('전체 비교 배송금액','배송금액').replaceAll('배송금액은 전체 배송금액','배송금액은')
  .replaceAll('네이버 누계는 전체 배송금액','네이버 누적 배송금액은').replaceAll('거래처는 전체 거래처','거래처는')
  .replaceAll('날짜별 참여 호차 합은 전체 참여 호차','누적 참여 호차는')
  .replaceAll('전주 동일 요일 대비 비교 전체 배송금액','전주 같은 요일의 배송금액')
  .replaceAll('현재 전체 배송금액','이번 배송금액').replaceAll('증감률 전체 배송금액','증감률')
  .replaceAll('증감 전체 배송금액','증감액').replaceAll('증감 생산성 대상 배정금액','생산성 대상 배정금액의 변동분')
  .replaceAll('증감 미배정금액','미배정금액의 변동분')
  .replace(/(\d[원착곳건일])([가를는와])(?=\s|[.,]|$)/g,(_,v,p)=>v+({가:'이',를:'을',는:'은',와:'과'})[p])
  .replace(/(\d[%개회])([이을은과])(?=\s|[.,]|$)/g,(_,v,p)=>v+({이:'가',을:'를',은:'는',과:'와'})[p])
 const narrative=(r.opinion||r.preview)?.map(x=>({...x,lines:x.lines.map(y=>({...y,text:prose(y.text)}))}))
 if(narrative?.length){
  const lines=narrative[0].lines.map(x=>x.text)
  const link=proofButton
  const refs=x=>{
   const evidence=x.lines.flatMap(l=>l.proof||[])
   const region=r.area.find(t=>evidence.some(v=>/^(region|district)/.test(v.id)&&v.label.startsWith(t.key+' ')||v.id.startsWith('naver_')&&v.label.includes(' '+t.key+' ')))
   const source=evidence.map(v=>esc(v.label+' '+fmt(v.value,2)+v.unit+' ['+v.id+']')).join(' · ')
   return '<small>'+source+'</small> '+(region?link(region.key+' 지도',[region.key]):link('산정 기준','facts'))
  }
  notes={title:lines[0],lines:lines.slice(1),sections:narrative.map(x=>[x.title,x.lines[0].text,x.lines.slice(1).map(y=>y.text).join(' '),refs(x)])}
 }
 const {title,lines,sections}=notes
 const factsLink=links.push('facts')-1
 html('analysis','<div><h3>✦　뚜비 종합 분석</h3><small>'+(r.preview?'문장 검토 필요 · 관리자 미승인':r.opinion?'승인된 뚜비 분석':'검산자료 기반 해설<br>AI 승인 전')+'</small></div><div><h2>'+esc(title)+'</h2>'+lines.map(x=>'<p>'+esc(x)+'</p>').join('')+'<div class="line"><button id="expand"></button><button class="link" data-proof="'+factsLink+'">분석 근거 보기</button><button class="link" id="full">분석 보고서 출력</button></div></div><div id="long"><div class="line"><button id="unfold">전체 펼치기</button><button id="fold">전체 접기</button></div>'+sections.map(([name,t,s,action],i)=>'<details open><summary>'+String(i+1).padStart(2,'0')+'　'+esc(name)+'</summary><b>'+esc(t)+'</b><p>'+esc(s)+'</p>'+action+'</details>').join('')+'<button id="close">분석 접기 ∧</button> <button id="jump">지도 바로가기 ↓</button></div>')

 const toggle=()=>{$('long').hidden=!opened;$('expand').textContent=opened?'상세 분석 접기 ∧':'상세 분석 펼치기 ∨'}
 toggle()
 $('expand').onclick=$('close').onclick=()=>{if(!opened)scroll=scrollY;opened=!opened;toggle();if(!opened)window.scrollTo(0,scroll)}
 $('unfold').onclick=$('fold').onclick=e=>$('long').querySelectorAll('details').forEach(el=>el.open=e.target.id==='unfold')
 $('jump').onclick=()=>$('geo').scrollIntoView()
 $('full').onclick=()=>output('full')
 $('analysis').querySelectorAll('[data-proof]').forEach(btn=>btn.onclick=()=>proof(links[btn.dataset.proof]))
}
function proof(target){
 const state={path,kind,channel:$('channel').value,filters,date:day(),center:$('center').value,opened,y:scrollY,closed:[...$('long').querySelectorAll('details')].map(x=>!x.open)}
 restore=async()=>{path=state.path;kind=state.kind;$('channel').value=state.channel;filters=state.filters;$('center').value=state.center;$('end').value=state.date;opened=state.opened;await render();$('long').querySelectorAll('details').forEach((x,i)=>x.open=!state.closed[i]);window.scrollTo(0,state.y)}
 $('proofBack').hidden=false
 if(Array.isArray(target)){
  path=target;render().then(()=>$('geo').scrollIntoView())
  if(!historical()&&path.length>=2)show(r.delta<0?'decline':'shops',false)
 }else if(target==='history')$('showHistory').click()
 else if(target==='facts')openFacts()
 else if(['sources','centers'].includes(target)){if(target==='sources')$('sources').querySelector('details').open=true;$(target).scrollIntoView()}
 else show(target)
}
let sort='delta'
function draw(){
 const metric=$('metric').value
 const shapes=recent()||path.length>=2?[]:db.shapes[path[0]||'all']||[]
 const values=shapes.map(([k])=>r.area.find(x=>x.key===k))
 const max=Math.max(1,...r.area.map(x=>Math.abs(x[metric]||0)))
 const fresh=x=>x&&(!!x.state&&x.stores>0||metric==='first'&&x.first>0)
 const color=x=>fresh(x)?'#239968':x?.[metric]==null?'#e0e7f1':!x[metric]?'#b3becc':'hsl('+(metric==='amount'?255:x[metric]>0?350:214)+' 65% '+(89-40*Math.sqrt(Math.abs(x[metric])/max))+'%)'
 const map=$('map')
 map.hidden=!shapes.length;map.replaceChildren()
 $('town').hidden=!!shapes.length
 html('legend',metric==='amount'?'보라색이 진할수록 배송금액이 큽니다':(metric==='first'?'':'<b class="up">▲ 증가</b><b class="down">▼ 감소</b>')+'<b class="new">● 신규 관측</b>　회색 자료 없음 · 중립색 변동 없음')
 $('legend').hidden=!shapes.length
 $('back').disabled=$('home').disabled=!path.length
 $('path').textContent=['전국',...path.map((x,i)=>i?x.replace(path[i-1]+' ',''):x)].join(' › ')
 area=r.area.filter(x=>x.key!=='미분류').sort((x,y)=>sort==='amount'?y.amount-x.amount:sort==='low'?x.delta-y.delta:y.delta-x.delta)
 document.querySelectorAll('[data-sort]').forEach(x=>x.classList.toggle('active',x.dataset.sort===sort))
 const enter=x=>{if(x&&path.length<(historical()?2:3)){path=path.concat(x.key);render().then(()=>$(path.length===2?'detailBox':'geo').scrollIntoView())}}
 if(!shapes.length){
  html('town',recent()?'해당 센터의 일간 합계만 확보되어 권역 지도를 표시할 수 없습니다.':(path.length===3||historical()&&path.length===2)?'사업장별 실적은 아래 상세자료에서 확인하세요.':area.map(x=>'<button>'+esc(x.key)+'　'+money(x.amount)+'</button>').join('')||'지역 자료 없음')
  $('town').querySelectorAll('button').forEach((el,i)=>el.onclick=()=>enter(area[i]))
 }else{
 const coords=shapes.flatMap(x=>x[2].flat(2))
 const xs=coords.map(x=>x[0]),ys=coords.map(x=>x[1])
 const l=Math.min(...xs),h=Math.max(...xs),b=Math.min(...ys),t=Math.max(...ys)
 const scale=Math.min(285/((h-l)*.8),340/(t-b))
 const point=([x,y])=>[300+(x-(l+h)/2)*.8*scale,195-(y-(b+t)/2)*scale].map(a=>+a.toFixed(2))
 map.setAttribute('viewBox','0 0 600 380')
 const tags=shapes.map(([key,c],i)=>({key,i,p:point(c),v:values[i]})).filter(x=>x.v).sort((a,b)=>b.v.amount-a.v.amount).slice(0,12).sort((a,b)=>a.p[0]-b.p[0])
 let labels=''
 for(const side of [0,1]){
 const half=tags.slice(side?Math.ceil(tags.length/2):0,side?tags.length:Math.ceil(tags.length/2)).sort((a,b)=>a.p[1]-b.p[1])
 let last=-25
 half.forEach(({key,p:[x,y],v,i},j)=>{
 const py=Math.min(350-47*(half.length-j-1),Math.max(22,last+47,y)),px=side?507:93
 last=py
 const value=v[metric],unit=metric==='rate'?'%':['storeDelta','first','stores','lost'].includes(metric)?'곳':metric==='stops'?'착':'만원'
 const str=fresh(v)&&metric==='rate'?v.state||'신규':value==null?'—':unit==='만원'&&Math.abs(value)>=1e8?(metric==='amount'?'':arrow(value))+fmt(Math.abs(value)/1e8,1)+'억':(metric==='amount'||metric==='first'?'':arrow(value))+fmt(Math.abs(value)/(unit==='만원'?10000:1),unit==='%'?1:0)+unit
 const name=key.replace(/광역시|특별시|특별자치도|특별자치시/g,'').split(' ').at(-1)
 const ink=fresh(v)?'#087751':metric==='amount'?'#5d36a0':value>0?'#c61534':value<0?'#0957b5':'#54657a'
 labels+='<g data-label="'+i+'" style="cursor:pointer"><line x1="'+x+'" y1="'+y+'" x2="'+px+'" y2="'+py+'" stroke="#768ba1"/><circle cx="'+x+'" cy="'+y+'" r="4" stroke="white" fill="'+ink+'"/><rect x="'+(px-90)+'" y="'+(py-17)+'" width="180" height="34" rx="7" fill="white" stroke="#d8e2ee"/><text x="'+px+'" y="'+(py+5)+'" text-anchor="middle" style="font-size:'+(name.length+str.length>16?12:15)+'px">'+esc(name)+' <tspan fill="'+ink+'">'+str+'</tspan></text></g>'
 })
 }
 map.innerHTML=shapes.map(([k,c,rings],i)=>'<path fill-rule="evenodd" fill="'+color(values[i])+'" d="'+rings.map(p=>p.map(t=>'M'+t.map(point).join('L')+'Z').join('')).join('')+'"/>').join('')+labels
 }
 html('regions',table([['배송지','배송금액(원)','증감액(원)','증감률','점포'],...area.map(x=>[x.key.replace(path[0]+' ',''),x.amount,delta(x.delta),x.state||fresh(x)&&x.prev===0?x.state||'신규':delta(x.rate,'%',1),fmt(x.stores)])],true))
 const trs=$('regions').querySelectorAll('tbody tr'),paths=map.querySelectorAll('path')
 function focus(x){
 if(!x)return
 chosen=x.key
 trs.forEach((tr,i)=>tr.classList.toggle('selected',area[i]===x))
 paths.forEach((p,i)=>p.classList.toggle('selected',values[i]===x))
 if(r.naver){
 html('focus','<b>'+esc(x.key)+'</b>　'+fmt(x.amount)+'원 · '+fmt(x.stores)+'곳 · '+fmt(x.stops)+'착 · 착지당 '+fmt(x.perStop)+'원<br>네이버 비중　금액 '+fmt(x.share,2)+'% · 점포 '+fmt(x.reach,2)+'%'+(x.first==null?'':'<br>첫 관측 '+x.first+' · 재거래 '+x.resumed+' · 미거래 '+x.lost+' · 공통 '+x.shared+'곳 '+delta(x.common,'원')))
 return
 }
 if(historical()&&x.stores!=null){html('focus','<b>'+esc(x.key)+'</b>　거래 '+fmt(x.stores)+'곳'+(x.first==null?'':' · 첫 관측 '+fmt(x.first)+' · 재거래 '+fmt(x.resumed)+' · 미거래 '+fmt(x.lost)+'<br>공통 거래처 증감 <b class="'+dir(x.common)+'">'+delta(x.common,'원')+'</b>'));return}
 if(historical()){html('focus','<b>'+esc(x.key)+'</b>　'+fmt(x.amount)+'원 · '+(x.delta==null?'비교 없음':delta(x.delta,'원')));return}
 html('focus','<b>'+esc(x.key)+'</b>　'+fmt(x.stores)+'곳 · '+money(x.amount)+'　<b class="'+dir(x.delta)+'">'+delta(x.delta,'원')+'</b><br>공통 거래처 '+money(x.common)+' 증감 · 첫 관측 '+fmt(x.first)+'곳 · 재거래 '+fmt(x.resumed)+'곳')
 }
 function bind(el,x){if(!x)return;el.onmouseenter=()=>focus(x);el.onclick=()=>enter(x)}
 html('focus','')
 trs.forEach((tr,i)=>{bind(tr,area[i]);tr.cells[2].className=dir(area[i].delta);tr.cells[3].className=dir(area[i].rate)})
 paths.forEach((p,i)=>bind(p,values[i]))
 map.querySelectorAll('[data-label]').forEach(g=>bind(g,values[g.dataset.label]))
 focus(area.find(x=>x.key===chosen)||area[0])
 $('local').textContent=document.body.classList.contains('zoom')?'집계 해설 · '+notes.lines.at(-1):''
}
function routeGrid(){
 const rs=list=>days(list).flatMap(d=>d.routes.map(x=>[x.date,x.center,x.vehicle,x.stops,x.amount,x.amount/x.stops]))
 return [['기간','배송일','센터','확정호차','착지수','배정액','착지당 금액'],...rs(rows).map(x=>['현재',...x]),...(r.b?rs(prior).map(x=>['비교',...x]):[])]
}
function storeGrid(){if(r.shopInfo?.size)return [['사업장','현재 배송금액','비교 배송금액','증감액','거래 구분','지도 대조'],...compare(rows,prior,x=>x.code).map(([id,a,b,d])=>[id,a,r.b?b:null,r.b?d:null,r.shopInfo.get(id)?.label,r.shopInfo.get(id)?.pos?.[2]==='display'?'대표좌표':r.shopInfo.get(id)?.pos?'등록 위치':'미연결'])]
 return [['사업장','현재 배송금액','비교 배송금액','증감액'],...compare(rows,r.b?prior:[],x=>x.code).map(x=>r.b?x:[x[0],x[1],null,null])]}
function show(k,jump=true){
 detailKind=k;page=0
 $('detailTitle').textContent=({shops:'거래처 증감',decline:'감소 상위 거래처',stops:'착지 생산성 · 호차별',cash:'배송금액 생산성 · 호차별'})[k]
 detailGrid=['shops','decline'].includes(k)?storeGrid():routeGrid()
 if(k==='decline')detailGrid=[detailGrid[0],...detailGrid.slice(1).filter(x=>x[3]<0).reverse()]
 if(k==='cash'||k==='stops')detailGrid=[detailGrid[0],...detailGrid.slice(1).sort((a,b)=>b[k==='cash'?5:4]-a[k==='cash'?5:4])]
 paint();if(jump)$('detailBox').scrollIntoView()
}
function paint(){
 $('place').hidden=true
 html('detail',table([detailGrid[0],...detailGrid.slice(page*50+1,page*50+51)]))
 for(const [i,tr] of [...$('detail').querySelectorAll('tbody tr')].entries()){
  const row=detailGrid[page*50+1+i]
  if(r.shopInfo?.size){tr.cells[3].className=dir(row[3]);tr.onclick=()=>locate(row)}
 }
 $('prev').disabled=!page;$('next').disabled=detailGrid.length-1<=(page+1)*50;$('detail').scrollTop=0
}
async function render(){
 const id=++ticket
 $('error').textContent='';$('result').hidden=true;$('print').replaceChildren();$('excel').disabled=$('pdf').disabled=true
 try{
 const c=$('center').value
 $('basisCompare').hidden=recent()
 $('basisCompare').options[1].hidden=!['week','month'].includes(kind)
 $('basisCompare').options[2].hidden=kind!=='year'
 $('ranges').hidden=recent()||$('basisCompare').value!=='custom'
 $('shops').disabled=$('routes').disabled=false
 $('centers').hidden=false
 for(const opt of $('metric').options)if(['first','storeDelta'].includes(opt.value))opt.disabled=historical()
 if(historical()){await historyRender(id);return}
 if(recent()){
 const a=centerStats(day(),c),b=day()===latest&&db.prior?centerStats(previous,c):null
 r={a,b,area:[],avg:a.amount};rows=prior=[]
 stamp=c+' · '+day()+'　'+(b?'전일 '+previous+' 대비':'전일 자료 없음')+' · 일간 센터 합계'
 }else{
 if(!db.pack.totals.some(t=>t.date===day())){
  $('period').textContent=day()
  $('error').textContent='기준일 상세자료 없음 · 장기 실적에서 별도 센터 표본을 확인하세요.'
  rows=[];prior=[];$('result').hidden=false
  for(const x of ['cards','analysis','geo','aux','detailBox','facts'])$(x).hidden=true
  $('excel').disabled=$('pdf').disabled=true
  centers();trend();return
 }
 r=get();rows=currentRows(r.win);prior=currentRows({start:r.win.prevStart,end:r.win.prevEnd})
 if(!r.current.open.length&&!r.current.closed.length){
 $('period').textContent=r.win.start+' ~ '+day()
 $('error').textContent='이 기간에 확보된 상세자료가 없습니다. 장기 실적에서 별도 센터 표본을 확인하세요.'
 $('result').hidden=false
 for(const x of ['cards','analysis','geo','aux','detailBox','facts'])$(x).hidden=true
 $('excel').disabled=$('pdf').disabled=true
 centers();trend();return
 }
 stamp='오산센터 · '+modes[kind]+(path.length?' · '+path.at(-1):'')+'　'+r.win.start+' ~ '+day()+'　영업 '+r.current.open.length+'일　/　비교 '+r.win.prevStart+' ~ '+r.win.prevEnd+'　영업 '+r.before.open.length+'일　·　미수집 '+r.current.missing.length+'일 / '+r.before.missing.length+'일'
 }
 if(!recent()&&r.win.noComparison)stamp=stamp.split('　/')[0]+' · 비교 없음'
 if(!recent()&&r.current.missing.length)stamp+='　⚠ 확보일만 합산 · 미수집 '+r.current.missing.length+'일'
 for(const x of ['cards','analysis','geo','aux'])$(x).hidden=false
 $('excel').disabled=$('pdf').disabled=false
 $('period').textContent=stamp
 document.querySelectorAll('[data-k]').forEach(x=>x.classList.toggle('active',x.dataset.k===kind))
 $('compare').hidden=recent()||kind!=='day'
 for(const [key,label] of Object.entries({channel:'판매유형',brand:'브랜드',type:'거래유형',mode:'배송방식'})){
 const el=$(key),v=r.fields?.[key]||[]
 el.hidden=!v.some(t=>t!=='미분류')
 el.replaceChildren(new Option(label+' 전체',''),...v.map(t=>new Option(t,t)));el.value=filters[key]||''
 el.onchange=()=>{if(el.value)filters[key]=el.value;else delete filters[key];path=[];render()}
 }
 cards();analysis();draw();centers();trend()
 $('facts').hidden=true;$('detailBox').hidden=recent()
 $('stopKpi').disabled=$('cashKpi').disabled=recent()
 $('prev').disabled=$('next').disabled=true
 $('detailTitle').textContent='상세 실적';html('detail','');detailGrid=null
 if(path.length===3)show('shops',false)
 $('result').hidden=false
 }catch(e){if(id!==ticket)return;$('error').textContent=e.message==='BUSY'?'다른 작업을 처리하고 있습니다. 잠시 후 다시 조회하세요.':'선택 기간의 검증 자료를 확인할 수 없습니다.'}
}
let printing=false
async function output(type){
 if(printing)return
 printing=true
 try{await generateOutput(type)}finally{printing=false}
}
async function generateOutput(type){
 if(connected){const id=ticket;try{await authorizeOutput(type);if(id!==ticket)return}catch{return}}
 if($('result').hidden||$('pdf').disabled)return
 const grid=[['배송지','배송금액','증감액','증감률(%)','점포','첫 관측','재거래','미거래',...(r.naver&&type==='excel'?['비교금액','비교점포','순증','착지','착지증감','착지당','공통','공통 증감','금액 비중(%)','점포 비중(%)','상태']:[])],...r.area.map(x=>[x.key,x.amount,x.delta,x.rate,x.stores,x.first,x.resumed,x.lost,...(r.naver&&type==='excel'?[x.prev,x.prevStores,x.storeDelta,x.stops,x.stopDelta,x.perStop,x.shared,x.common,x.share,x.reach,x.state]:[])])]
 const facts=[...$('facts').querySelectorAll('p')].map(x=>x.innerText||x.textContent)
 const analysisRows=notes.sections.map(x=>x.slice(0,3))
 if(!r.naver&&!r.preview&&db.classification&&!path.length&&!db.channels){const before=ticket;await channelOpen();if(ticket!==before)return}
 const extra=db.channels?[['센터','네이버 거래처','표기 금액'],...db.channels.sample.rows.map(x=>[x.center,x.stores,x.amount])]:[['센터','네이버 거래처','표기 금액','전체 금액'],...db.plus]
 if(type==='excel'){
 const wb=XLSX.utils.book_new()
 for(const [name,data] of Object.entries({종합:[[stamp],...summary,[basis],[formula],...facts.map(s=>[s])],권역:grid,...(historical()?longSheets():recent()?{}:{점포:storeGrid(),호차:routeGrid()}),...(!r.naver&&!r.preview&&db.channels&&!path.length?{당일표기:[[db.channels.sample.date+' 네이버 일간'],...extra],분류대조:[['별도 검산',db.channels.start,db.channels.end,db.channels.prevStart,db.channels.prevEnd],['유형','센터','시도','시군구','현재','전주','증감','분류 근거'],...db.channels.channels.flatMap(x=>x.rows.length?x.rows.map(t=>[x.name,t.center,t.province,t.district,t.now,t.prev,t.now-t.prev,x.basis]):[[x.name,null,null,null,null,null,null,x.basis]])]}:{}),...(!path.length?{센터:[[r.comparison?r.win.start+' ~ '+r.win.end:$('centerDay').value+' · 별도 일간 조회'],...compareGrid()]}:{}),분석:[[r.preview?'문장 검토 필요 · 관리자 미승인':r.opinion?'승인된 뚜비 분석':'검산자료 예시 · AI 승인 전'],...analysisRows],...(db.history?{}:{분류근거:[[db.asOf+' · 공식 귀속 미확정'],...extra]})})){
 const sh=XLSX.utils.aoa_to_sheet(data)
 sh['!cols']=Array.from({length:Math.max(...data.map(a=>a.length))},(_,i)=>({wch:name==='분석'?65:i?21:34}))
 for(const [address,cell] of Object.entries(sh))if(cell.t==='n')cell.z=Number.isInteger(cell.v)?'#,##0':'#,##0.00'
 XLSX.utils.book_append_sheet(wb,sh,name)
 }
 XLSX.writeFile(wb,'매출생산성_'+day()+'.xlsx');return
 }
 const heading='<h1>매출·생산성 리포트　'+(type==='pdf'?'요약':'상세 분석')+'</h1><p>'+esc(stamp)+'</p>'
 const note='<h2>'+(r.preview?'문장 검토 필요 · 관리자 미승인':r.opinion?'승인된 뚜비 분석':'검산자료 기반 해설 · 승인 전')+'</h2><b>'+esc(notes.title)+'</b><p>'+esc(notes.lines.join(' '))+'</p>'
 const center=path.length?'':'<h2>센터별 핵심 실적 · '+(r.comparison?'선택 기간':$('centerDay').value+' 별도 일간 조회')+'</h2>'+table(compareGrid())
 const top=[...area].sort((x,y)=>r.b?y.delta-x.delta:y.amount-x.amount)
 const map=$('geo').hidden||$('map').hidden?'':$('map').outerHTML.replace('id="map"','')
 $('print').className=type;let body=heading
 if(type==='pdf'){
 body+=table(summary.slice(0,5))+note+(map?'<div class="split">'+map+'<div><h2>'+(r.b?'주요 권역 증감':'주요 권역 배송금액')+' · 원</h2>'+table([grid[0].slice(0,4),...[...new Set((r.b?[...top.slice(0,4),...top.slice(-3)]:top.slice(0,7)))].map(x=>[x.key,x.amount,x.delta,x.rate])])+'</div></div>':table(grid.slice(0,6)))+center
 }else{
 body+=note+'<div class="narrative">'+analysisRows.map(([n,t,s])=>'<div class="block"><h2>'+esc(n)+'</h2><b>'+esc(t)+'</b><p>'+esc(s)+'</p></div>').join('')+'</div><div class="page"><h2>생산성 상세</h2>'+table(summary)+center+(!r.naver&&!r.preview&&!path.length?'<h2>네이버 검산 · '+db.asOf+'</h2>'+table(extra):'')+'</div><div class="page"><h2>집계 근거</h2>'+facts.map(x=>'<p>'+esc(x)+'</p>').join('')+'<h2>권역별 실적</h2>'+table(grid)+'</div>'
 if(!recent()&&!historical()){
 const st=storeGrid(),rt=routeGrid()
 body+='<div class="page"><h2>사업장별 변동 · 상하위</h2>'+table([st[0],...[...new Set([...st.slice(1,7),...st.slice(-6).filter(x=>x!==st[0])])]])+'<h2>배정금액 상위 호차 · 현재</h2>'+table([rt[0],...rt.slice(1).filter(x=>x[0]==='현재').sort((a,b)=>b[5]-a[5]).slice(0,5)])+'</div>'
 }
 }
 html('print',body+'<small>'+basis+' 금액은 원 기준 · 실적과 승인 전 집계 해설을 구분합니다.</small>')
 for(const tr of $('print').querySelectorAll('tbody tr')){const cells=tr.cells
 const heads=[...tr.closest('table').querySelectorAll('th')]
 heads.forEach((th,i)=>{if(th.textContent.includes('증감'))cells[i].className=dir(Number(cells[i].textContent.replaceAll(',','')))})}
 print()
}
function switchSource(){
 path=[];filters={}
 $('end').min=recent()?(db.prior?previous:latest):'2023-01-01'
 $('end').max=recent()?latest:base
 if(recent()){kind='day';if(!db.prior||![previous,latest].includes(day()))$('end').value=latest;$('centerDay').value=day()}
 render()
}
$('center').replaceChildren(...(db.history?[]:[new Option('오산센터 · 기간 조회','')]),...(db.history?(db.assigned?[db.assigned]:['전체','오산','영남','호남']).map(k=>new Option(k+(k==='전체'?' 센터':'센터'),'@'+k)):[]),...(connected?[]:['전체',...db.latest.map(x=>x[0])].map(x=>new Option(x+' · 일간 비교',x))))
$('centerDay').replaceChildren(...(db.prior?[latest,previous]:[latest]).map(x=>new Option(x,x)))
$('end').value=base
$('centerDay').onchange=centers
$('center').onchange=switchSource
$('compare').onchange=render
$('end').onchange=()=>{if(recent()&&![previous,latest].includes(day())){$('result').hidden=true;$('error').textContent='해당 날짜 센터 합계 없음';return}if(recent())$('centerDay').value=day();render()}
$('options').onclick=()=>$('more').hidden=!$('more').hidden
$('formula').onclick=openFacts
$('showCenters').onclick=()=>$('centers').scrollIntoView()
async function channelOpen(){
 if(!db.classification||db.channels)return
 html('channelInfo','분류 검산자료 조회 중')
 try{db.channels=(await requestWindow({action:'classification'})).channels;classification()}
 catch{html('channelInfo','분류자료를 확인할 수 없습니다. 총액에는 미분류 금액도 포함됩니다.')}
}
$('sources').querySelector('details').ontoggle=e=>{if(e.target.open)channelOpen()}
$('showChannel').onclick=()=>{$('sources').querySelector('details').open=true;$('sources').scrollIntoView()}
$('proofBack').onclick=()=>{$('proofBack').hidden=true;restore?.()}
$('zoom').onclick=()=>{
 const z=document.body.classList.toggle('zoom')
 $('zoom').textContent=z?'↙ 지도 축소 · 복귀':'지도 확대 ↗'
 if(z){zoomY=scrollY;window.scrollTo(0,0)}else window.scrollTo(0,zoomY)
 draw()
}
$('metric').onchange=draw
$('back').onclick=()=>{path.pop();render().then(()=>$('geo').scrollIntoView())}
$('home').onclick=()=>{path=[];render().then(()=>$('geo').scrollIntoView())}
if(connected&&db.naver){
 $('channel').hidden=false
 $('channel').replaceChildren(new Option('판매유형 전체',''),new Option('네이버','네이버'))
 $('channel').onchange=()=>{opened=false;switchSource()}
}
$('reset').onclick=()=>{$('channel').value='';kind='week';$('basisCompare').value='';$('end').value=base;$('center').value=db.history?('@'+(db.assigned||'전체')):'';$('metric').value='delta';sort='delta';$('compare').selectedIndex=0;opened=false;$('proofBack').hidden=true;switchSource()}
document.querySelectorAll('[data-k]').forEach(btn=>btn.onclick=()=>{
 if(recent()&&btn.dataset.k!=='day'){$('error').textContent='선택한 일간 합계에는 기간별 상세가 없습니다. 오산센터 기간 조회에서 주간·월간을 선택하세요.';return}
 kind=btn.dataset.k;$('basisCompare').value='';render()
})
document.querySelectorAll('[data-sort]').forEach(btn=>btn.onclick=()=>{sort=btn.dataset.sort;draw()})
$('shops').onclick=()=>show('shops');$('routes').onclick=()=>show('stops')
$('prev').onclick=()=>{page--;paint()};$('next').onclick=()=>{page++;paint()}
$('excel').onclick=()=>output('excel');$('pdf').onclick=()=>output('pdf')
html('channelInfo','<p>'+db.asOf+' · 네이버 배송일 기준 검산자료입니다. 척척·RS·브랜드는 분류 근거가 부족합니다.</p>'+table([['센터','표기 고객','표기 배송금액','전체 대비 비중'],...db.plus.map(([k,n,v,t])=>[k,n,v,fmt(v/t*100,2)+'%'])]))
$('basisCompare').onchange=()=>{
 $('ranges').hidden=$('basisCompare').value!=='custom'
 if($('ranges').hidden)render()
 else if(r?.win){$('start').value=r.win.start;$('priorFrom').value=r.win.prevStart;$('priorTo').value=r.win.prevEnd}
}
$('apply').onclick=render
$('showHistory').onclick=()=>{$('history').querySelector('details').open=true;$('history').scrollIntoView()}
$('historyCenter').replaceChildren(...(db.assigned?[db.assigned]:['전체','오산','영남','호남']).map(k=>new Option(k,k)))
$('historyCenter').onchange=$('grain').onchange=trend
function bucket(d,mode=$('grain').value){
 if(mode!=='week')return d.slice(0,mode==='year'?4:7)
 return new Date(Date.parse(d)-((new Date(d).getUTCDay()+6)%7)*86400000).toISOString().slice(0,10)
}
function historyGrid(grain=$('grain').value,choice=$('historyCenter').value,merge=false){
 const keys=choice==='전체'?['오산','영남','호남']:[choice]
 const groups=new Map()
 const key=(date,c)=>bucket(date,grain)+' '+(merge?choice:c)
 for(let i=Date.parse(r.win.start);i<=Date.parse(r.win.end);i+=86400000){
  for(const c of keys){
   const k=key(new Date(i).toISOString().slice(0,10),c)
   if(!groups.has(k))groups.set(k,[k,0,0,0,0,0,0,0,0,0])
   groups.get(k)[1]++
  }
 }
 for(const d of index.summary){
  if(d.date<r.win.start||d.date>r.win.end||!keys.includes(d.center))continue
  const z=groups.get(key(d.date,d.center))
  z[d.empty?3:2]++
  z[4]+=d.amount;z[5]+=d.assigned;z[6]+=d.pending;z[7]+=d.excluded;z[8]+=d.vehicles;z[9]+=d.stops
 }
 return [['기간 · 센터','대상 센터·일','실적 확인','무배차','미확정','확보 배송금액','배정','미배정','기타 제외','호차','착지','착지 생산성','배송금액 생산성','차이(원)'],...[...groups.values()].map(x=>[
 ...x.slice(0,4),x[1]-x[2]-x[3],...(x[2]+x[3]?x.slice(4):Array(6).fill(null)),x[8]?x[9]/x[8]:null,x[8]?x[5]/x[8]:null,x[2]+x[3]?x[4]-x[5]-x[6]-x[7]:null])]
}
function longSheets(){
 if(r.naver)return path.length===2?{점포:storeGrid()}:{...(!path.length?{네이버:navGrid(),집중도:[['최대 비중(%)','상위 5(%)','상위 10(%)','최대 제외(원)','비교기 동일 코드 제외(원)','제외 후 증감(원)','공통 성장률(%)','첫 관측 기여도(%)'],['topShare','fiveShare','tenShare','rest','restBefore','restChange','commonRate','freshShare'].map(k=>r.focus?.[k]??null)],주차별:navPeriod('week'),월별:navPeriod('month'),권역최초:[['센터 또는 권역','최초 확인일'],...r.series.events.map(x=>[x.key,x.date])]}:{}),참여호차:[['상위 참여 호차','네이버 금액','네이버 착지','전체 금액','전체 착지'],...r.history.routes]}
 if(path.length)return path.length===2?{점포:storeGrid()}:{}
 const choice=$('center').value.slice(1),byType=[['기간','센터','호차 유형','산정','최초일','최종일','배송금액','누적 호차','고유 고객 착지']]
 const sums=new Map()
 for(const d of index.summary){
  if(d.date<r.win.start||d.date>r.win.end||choice!=='전체'&&d.center!==choice)continue
  for(const [group,state,amt,n,s] of d.classes||[]){
   const k=[d.date.slice(0,4),d.center,group,state]
   const id=k.join('|')
   if(!sums.has(id))sums.set(id,[...k.slice(0,3),state==='assigned'?'포함':'제외',d.date,d.date,0,0,0])
   const row=sums.get(id)
   row[5]=d.date;row[6]+=amt;row[7]+=n;row[8]+=s
  }
 }
 byType.push(...sums.values())
 return {연도별:historyGrid('year',choice,true),연도센터:historyGrid('year',choice),월간검산:historyGrid('month',choice,true),월별센터:historyGrid('month',choice),호차유형:byType}
}
function trend(){
 if(r?.naver){html('trend','');html('historic',path.length?'':'<h3>최초 확인 이후 주차별 추이</h3>'+table(navPeriod('week'))+'<h3>월별 추이</h3>'+table(navPeriod('month'))+'<h3>일자별 대조</h3>'+table(navGrid()));return}
 const centers=$('historyCenter').value==='전체'?['오산','영남','호남']:[$('historyCenter').value]
 if(historical()){if(!index||!r?.history)return;html('trend','');html('historic','<p>선택 기간 · 센터 전체 권역 · 검산 완료일만 포함 · 확정호차별 고유 고객 기준</p>'+table(historyGrid()));return}
 if(db.history){html('historic','<p>장기검산.mis 파일을 선택하면 동일한 생산성 기준으로 기간별 실적을 확인할 수 있습니다.</p>');html('trend','');return}
 const sample=db.samples.filter(x=>centers.includes(x.center))
 const trendGrid=[['기간','관측일','배송금액','배정금액','투입 호차','착지수','착지 생산성','배송금액 생산성']]
 for(const date of [...new Set(sample.map(x=>bucket(x.date)))]){
 const group=sample.filter(x=>bucket(x.date)===date)
 const t=rollup(group,{start:group[0].date,end:group.at(-1).date,centers}).available
 trendGrid.push([date,new Set(group.map(x=>x.date)).size,t.amount,t.assigned,t.vehicles,t.stops,t.stopsPerVehicle,t.amountPerVehicle])
 }
 const daily=[['대표일','센터','배송금액','배정액','미배정','기타 제외','투입 호차','착지수','주소 공란'],...sample.map(x=>[x.date,x.center,x.amount,x.assigned,x.pending,x.excluded,x.vehicles,x.stops,x.blank])]
 html('historic','<h3>전 센터 과거 표본 · 선택 기간과 별도</h3><p>대표일만 합산합니다. 연간 확정 실적이 아닙니다. 과거 표본은 분류 변경 전 참고용입니다. 과거 주소 및 브랜드별 상세 미보관.</p>'+table(trendGrid)+table(daily))
 if(recent()||!rows?.length){html('trend','');return}
 const list=[['선택 권역 · 확보일','배송금액','배정금액','투입 호차','착지수','착지 생산성','배송금액 생산성']]
 const groups=new Map()
 for(const d of days(rows)){
 const k=bucket(d.date),x=groups.get(k)||[k,0,0,0,0]
 x[1]+=d.total;x[3]+=d.routes.length
 for(const v of d.routes){x[2]+=v.amount;x[4]+=v.stops}
 groups.set(k,x)
 }
 for(const x of [...groups.values()].sort())list.push([...x,x[3]?x[4]/x[3]:null,x[3]?x[2]/x[3]:null])
 html('trend','<p>오산센터 · '+esc(path.at(-1)||'전국')+' · 선택 기간 중 관측된 실적만 표시합니다.</p>'+table(list))
}
if(db.history){kind=connected?'week':'cumulative';$('sources').hidden=$('showChannel').hidden=!db.classification}
switchSource()

if(db.sample.length){
 $('sample').hidden=false
 $('district').replaceChildren(new Option('전체 지역',''),...[...new Set(db.sample.map(x=>x[3]))].sort().map(k=>new Option(k,k)))
 $('district').onchange=()=>{
 const points=db.sample.filter(x=>!$('district').value||x[3]===$('district').value)
 $('count').textContent=points.length+'곳'
 const xs=points.map(x=>x[2]),ys=points.map(x=>x[1])
 const x=(Math.max(...xs)+Math.min(...xs))/2,y=(Math.max(...ys)+Math.min(...ys))/2
 const scale=Math.min(490/Math.max(.01,(Math.max(...xs)-Math.min(...xs))*.8),340/Math.max(.01,Math.max(...ys)-Math.min(...ys)))
 const proj=(a,b)=>[270+(a-x)*.8*scale,190-(b-y)*scale]
 const layer=db.shapes.all.map(([,,rings])=>'<path fill="#e8eff7" style="pointer-events:none" d="'+rings.map(p=>p.map(t=>'M'+t.map(pt=>proj(...pt)).join('L')+'Z').join('')).join('')+'"/>').join('')
 html('points',layer+points.map(([id,b,a])=>{const [cx,cy]=proj(a,b);return '<circle cx="'+cx+'" cy="'+cy+'" r="5" fill="#16815e" stroke="white" style="cursor:pointer"/>'}).join(''))
 $('point').textContent='점을 누르면 지역과 비식별 점포번호를 확인할 수 있습니다.'
 $('points').querySelectorAll('circle').forEach((el,i)=>el.onclick=()=>$('point').textContent=points[i][3]+' · 위치 표본 '+points[i][0])
 }
 $('district').onchange()
}
