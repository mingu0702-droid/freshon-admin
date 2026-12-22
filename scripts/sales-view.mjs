// Offline review only. No production data endpoint, credentials or remote resources.
const $=id=>document.getElementById(id), put=(id,value)=>$(id).textContent=value
const esc=s=>String(s).replace(/[&<>"']/g,x=>'&#'+x.charCodeAt(0)+';')
const num=n=>n==null?'—':Math.round(n).toLocaleString('ko-KR')
const sign=n=>n==null?'—':(n>0?'+':'')+num(n)
const pct=n=>n==null?'—':(n>0?'+':'')+n.toFixed(1)+'%'
const tint=n=>n<0?'down':n>0?'up':''
const labels={code:'점포',brand:'브랜드',channel:'판매 채널',type:'고객 유형',center:'출고센터',province:'시도',district:'시군구',town:'읍면동',vehicle:'배정호차',baseVehicle:'기준호차',mode:'배송 형태',weekday:'요일',category:'카테고리',product:'품목'}
const rows=payload.data,dates=payload.totals.map(d=>d.date),latest=dates.at(-1)
const option=(v,label)=>'<option value="'+esc(v)+'">'+esc(label)+'</option>'
$('dim').innerHTML=Object.entries(labels).map(([v,l])=>option(v,l)).join('')
for(const d of ['center','channel','brand']){
 const items=[...new Set(rows.map(r=>r[d]).filter(Boolean))]
 $(d).innerHTML=option('',labels[d]+(items.length?' 전체':' 미확인'))+items.map(v=>option(v,v)).join('')
 $(d).disabled=!items.length
}
let R,kind='week',page=0,selected=null,focused=null,shown=[],filters={}
const cap=8
const shift=(d,n)=>new Date(Date.parse(d)+n*86400000).toISOString().slice(0,10)
const latestRange=()=>R.start+' ~ '+R.end+'　 /　비교 '+R.prevStart+' ~ '+R.prevEnd
const sliceRows=()=>rows.filter(r=>r.date>=R.start&&r.date<=R.end&&Object.entries(filters).every(([k,v])=>r[k]===v))
function run(){
 const date=$('asof').value,mode=$('range').value
 if(!date||date>latest||date<dates[0]){$('asof').value=R?.end||latest;return put('answer','보관 범위 안의 기준일을 선택하세요.')}
 let opts=period(kind,date)
 if(mode==='6'&&new Date(date).getUTCDay()===0)opts=period('week',shift(date,-1))
 if(mode==='custom'||+mode>6){
   const start=mode==='custom'?$('from').value:shift(date,1-Number(mode))
   if(!start||start>date||start<dates[0]){$('range').value='';$('from').classList.add('hide');run();return put('answer','보관 기간이 부족해 기본 기간으로 돌아왔습니다.')}
   opts={start,end:date,prevEnd:shift(start,-1),prevStart:shift(start,-1-(Date.parse(date)-Date.parse(start))/86400000)}
 }
 filters={}
 for(const k of ['center','brand','channel'])if($(k).value)filters[k]=$(k).value
 if(focused)filters.province=focused
 R=analyze(rows,{...opts,filters,coveredDates:dates,thresholds:{minAmount:Math.max(0,+$('min').value),days:+$('silent').value,dropPercent:Math.max(0,+$('drop').value)}})
 const a=R.current,c=R.composition
 put('note','FreshOn MIS · 오산 배송금액　 /　확정호차·고객 기준 착지 추정　 /　'+latestRange()+'　 /　'+(R.complete?'선택일 확보':'확보일 소계')+(focused?'　 /　'+focused:''))
 const cards=[['총 배송금액'+(R.complete?'':' · 일부'),num(a.amount)+'원',R.days.length-R.missing.length+'일 확보 / '+R.days.length+'일'],[kind==='week'?'전주 대비':'전월 대비',sign(R.delta),R.comparable?pct(R.rate):'비교 기간 미확보'],['거래 점포',num(a.stores)+'곳','미배정 포함'],['점포당 배송금액',num(a.avgStore)+'원','원 단위 표시'],['공통 거래점',c?num(c.common)+'곳':'—',c?'증감 '+sign(c.commonDelta)+'원':'비교 보류'],['배송 건수',a.amount==null?'—':num(sliceRows().reduce((s,r)=>s+r.deliveries,0))+'건','미배정 포함']]
 $('cards').innerHTML=cards.map(([l,v,n],i)=>'<div>'+l+'<b class="'+(i===1?tint(R.delta):i?'':'blue')+'">'+v+'</b><small>'+n+'</small></div>').join('')
 const facts=R.feedback.slice(0,2)
 const regions=R.groups.province.filter(x=>x.key!=='미분류'&&x.lines)
 if(R.comparable){
   for(const dir of [1,-1]){
    const x=regions.filter(r=>r.delta*dir>0).sort((a,b)=>(b.delta-a.delta)*dir)[0]
    if(x)facts.push({text:x.key+' '+sign(x.delta)+'원 · 지역별 '+(dir>0?'증가':'감소')+'액 최대',key:x.key,evidence:'province'})
   }
   facts.push(...R.feedback.filter(f=>f.evidence==='code'&&f.key).slice(0,2))
 }else{
   for(const x of regions.slice(0,2))facts.push({text:x.key+' '+num(x.amount)+'원 · 확보 금액의 '+x.share.toFixed(1)+'%',key:x.key,evidence:'province'})
   facts.push(...R.feedback.filter(f=>f.text.includes('상위 10')))
 }
 $('facts').innerHTML=facts.map((f,i)=>'<button data-i="'+i+'">'+esc(f.text)+'　›</button>').join('')
 renderFleet()
 renderSaved()
 $('facts').onclick=e=>{const f=facts[e.target.dataset.i];if(f)focusGroup(f.evidence,f.key?[f.key]:null,f.text)}
 if(!c) {
 const weeks=new Map()
 for(const x of R.days)if(x.amount!==null){
  const k=period('week',x.date).start
  const w=weeks.get(k)||{n:0,sum:0};w.n++;w.sum+=x.amount;weeks.set(k,w)
 }
 $('cohort').innerHTML='<table>'+[...weeks].map(([k,w])=>'<tr><td>'+k.slice(5)+' 시작 주</td><td>'+w.n+'일 확보</td><td>'+num(w.sum)+'</td></tr>').join('')+'</table><small>선택 기간 내 확보일만 합산했습니다. 기간 비교는 보류합니다.</small>'
 }
 $('cohort').previousElementSibling.innerHTML=(c?'점포 구성별 변동':'주차별 확보 금액')+'　<small>단위 원</small>'
 const max=Math.max(1,...R.days.map(x=>Math.abs(x.amount)))
 $('chart').innerHTML=R.days.map(x=>'<div title="'+x.date+' · '+num(x.amount)+'원">'+(x.amount==null?'자료 없음':(x.amount/1e8).toFixed(2))+'<i style="height:'+Math.round(98*Math.abs(x.amount)/max)+'px"></i>'+x.date.slice(5).replace('-','/')+'</div>').join('')
 if(R.days.length>10)for(const [i,el]of Array.from($('chart').children).entries()){
   el.firstChild.textContent='';el.lastChild.textContent=i%4?'':R.days[i].date.slice(-2)
 }
 put('quality',R.missing.length?'자료 없음 '+R.missing.join(', ')+' · 0원 처리하지 않음':'배차 원본과 일자별 금액 검산 완료')
 $('cohort').innerHTML=c?'<table>'+[['공통 거래점',c.common,c.commonDelta],['이번 기간에만 거래',c.onlyCurrent,c.gained],['직전 기간에만 거래',c.onlyPrevious,c.lost],['전체 증감',null,R.delta]].map(([l,n,v])=>'<tr><td>'+l+'</td><td>'+(n==null?'':num(n)+'곳')+'</td><td class="'+tint(v)+'">'+sign(v)+'</td></tr>').join('')+'</table><small>이번 기간만 거래한 곳 중 관측 내 첫 거래 '+c.firstObserved+'곳, 앞선 거래가 확인된 곳 '+c.resumed+'곳</small>':'<p>비교 기간의 자료가 불완전합니다.</p><p>누락일은 0원으로 계산하지 않습니다.</p>'
 $('questions').innerHTML=R.questions.map((q,i)=>option(i,q.title)).join('')
 put('stamp','보관 기준 '+dates[0]+' ~ '+latest+' · '+dates.length+'개 판본　 /　최근 관측 '+new Date(payload.totals.at(-1).observedAt).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'})+' KST')
 focusGroup('code',null,'점포 행을 선택하면 기간별 상세와 직전 실적을 확인할 수 있습니다.')
 draw()
}
function focusGroup(d,keys,msg){
 $('dim').value=labels[d]?d:'code';selected=keys?new Set(keys):null;page=0;$('search').value='';put('answer',msg);renderTable()
}
function renderTable(){
 const d=$('dim').value,q=$('search').value.trim().toLowerCase(),order=$('sort').value
 shown=R.groups[d].filter(r=>(!selected||selected.has(r.key))&&r.label.toLowerCase().includes(q))
 shown.sort((a,b)=>order==='gain'?b.delta-a.delta:order==='loss'?a.delta-b.delta:order==='key'?a.label.localeCompare(b.label):b.amount-a.amount)
 put('label',labels[d]);$('list').innerHTML=shown.slice(page*cap,(page+1)*cap).map((r,i)=>'<tr data-i="'+i+'"><td>'+esc(r.label)+'</td><td>'+num(r.amount)+'</td><td>'+num(R.comparable?r.previous:null)+'</td><td class="'+tint(r.delta)+'">'+sign(r.delta)+'</td><td>'+pct(r.rate)+'</td><td>'+num(r.stores)+'</td><td>'+esc(r.lastDate||'—')+'</td></tr>').join('')||'<tr><td colspan="7">근거가 확인된 항목이 없습니다.</td></tr>'
 put('count',num(shown.length)+'개 항목 · '+(page+1)+' / '+Math.max(1,Math.ceil(shown.length/cap))+'쪽')
 $('back').disabled=page===0;$('next').disabled=(page+1)*cap>=shown.length
}
$('list').onclick=e=>{
 const i=e.target.closest('tr')?.dataset.i;if(i==null)return
 const d=$('dim').value,r=shown[page*cap+Number(i)]
 const sub=analyze(rows,{start:R.start,end:R.end,prevStart:R.prevStart,prevEnd:R.prevEnd,coveredDates:dates,filters:{...filters,[d]:r.key}})
 $('inside').innerHTML='<h2>'+esc(r.label)+' · '+labels[d]+' 상세</h2><p>'+latestRange()+'</p><h2 class="blue">'+num(r.amount)+'원　'+pct(r.rate)+'</h2><p>최근 관측 '+esc(r.lastDate||'—')+' · 거래점 '+num(r.stores)+'곳 · 전체 비중 '+(r.share??0).toFixed(2)+'%</p><p>지역 '+esc(sub.groups.province.map(x=>x.key).join(', '))+' · 채널 및 브랜드는 원천 미확인</p><table>'+sub.days.map(x=>'<tr><td>'+x.date+'</td><td>'+num(x.amount)+'원</td></tr>').join('')+'</table><p>'+esc(sub.feedback.slice(0,3).map(x=>x.text).join(' / '))+'</p>'
 $('detail').showModal()
}
$('close').onclick=()=>$('detail').close()
function draw(){
 const field=$('paint').value,items=R.groups.province
 const m=Math.max(1,...items.map(x=>Math.abs(x[field])))
 $('map').innerHTML=shapes.map(([name,path],i)=>{
 const item=items.find(r=>r.key===name),v=item?.[field]
 const fill=v==null?'#e4eaf0':'hsl('+(v<0?5:211)+' 70% '+(88-50*Math.sqrt(Math.abs(v)/m))+'%)'
 return '<path fill-rule="evenodd" data-i="'+i+'" d="'+path+'" fill="'+fill+'"><title>'+esc(name)+' '+(field==='rate'?pct(v):num(v))+'</title></path>'}).join('')
 $('legend').innerHTML=items.filter(x=>x.key!=='미분류').map(x=>'<button class="region" data-v="'+esc(x.key)+'">'+esc(x.key)+'<b>'+(field==='rate'?pct(x.rate):x[field]==null?'—':(x[field]/1e8).toFixed(2)+'억')+'</b></button>').join('')+(focused?'<button class="mini" data-v="">전국 보기</button>':'')
 const u=items.find(r=>r.key==='미분류')
 put('unmapped','주소 기준 · 시도 미분류 '+num(u?.stores??0)+'곳 / '+num(u?.amount??0)+'원 포함. 회색은 근거 미확인.')
}
$('map').onclick=e=>{const n=shapes[e.target.dataset.i]?.[0];if(n&&R.groups.province.some(x=>x.key===n)){focused=n===focused?null:n;run()}}
$('legend').onclick=e=>{const b=e.target.closest('button');if(b){focused=b.dataset.v||null;run()}}
$('paint').onchange=draw
$('ask').onclick=()=>{const q=R.questions[$('questions').value];focusGroup(q.dimension,q.keys,q.answer)}
$('dim').onchange=()=>focusGroup($('dim').value,null,'전체 '+labels[$('dim').value]+' · 행 선택으로 상세 조회')
for(const id of ['sort','search'])$(id).oninput=()=>{page=0;renderTable()}
$('back').onclick=()=>{page--;renderTable()};$('next').onclick=()=>{page++;renderTable()}
$('print').onclick=()=>window.print()
$('excel').onclick=()=>{
 const book=XLSX.utils.book_new()
 function sheet(title,values){
   const sh=XLSX.utils.aoa_to_sheet(values);sh['!cols']=Array(8).fill({wch:24})
   for(const [k,v] of Object.entries(sh))if(v.t==='n')v.z='#,##0.##'
   XLSX.utils.book_append_sheet(book,sh,title)
 }
 sheet('검산 요약',[['FreshOn MIS 오산 배송금액','확정호차·고객 기준 착지 추정'],['기간',R.start,R.end],['비교',R.prevStart,R.prevEnd],['필터',JSON.stringify(filters)],['확보분',R.current.amount],['비교 차이',R.delta],['미수집',R.missing.join(',')],...R.feedback.map(x=>[x.text])])
 for(const d of ['code','brand','channel','province','district','vehicle','weekday','center','mode','type','selected']){
 const list=d==='selected'?shown:R.groups[d]
 sheet(labels[d]||'화면 선택',[['항목','금액','비교','증감','증감률(%)','점포 수','마지막 관측일'],...list.map(r=>[r.label,r.amount,R.comparable?r.previous:null,r.delta,r.rate,r.stores,r.lastDate])])
 }
 sheet('일별 대조',[['기준일','선택 금액','원본 전체','전체 행 수','미배정 건수'],...R.days.map(x=>{const y=payload.totals.find(t=>t.date===x.date);return [x.date,x.amount,y?.sum,y?.rows,y?.m]})])
 for(const [title,values] of Object.entries(fleetSheets))sheet(title,values)
 XLSX.writeFile(book,'배송금액-'+R.end+'.xlsx')
}
for(const id of ['asof','range','from','center','channel','brand'])$(id).onchange=()=>{$('from').classList.toggle('hide',$('range').value!=='custom');run()}
$('apply').onclick=run
function change(k){kind=k;for(const x of ['week','month'])$(x).classList.toggle('on',x===kind);$('range').value='';$('from').classList.add('hide');run()}
$('week').onclick=()=>change('week');$('month').onclick=()=>change('month')
$('asof').min=dates[0];$('asof').max=latest
function reset(){focused=null;$('sort').value='amount';$('paint').value='amount';$('asof').value=latest;$('from').value=dates[0];for(const k of ['center','brand','channel'])$(k).value='';change('week')}
$('clear').onclick=reset
reset()

async function renderSaved(){
 const nonce=renderSaved.current=Symbol()
 delete fleetSheets['뚜비 분석']
 const h=$('history'),body=$('reportBody')
 body.replaceChildren()
 h.replaceChildren(new Option('저장 보고서 선택',''))
 const list=payload.reports.filter(x=>x.kind===kind)
 for(const item of list)h.add(new Option(item.window.end,item.window.end))
 h.onchange=()=>{
  if(!h.value)return
  $('asof').value=h.value
  for(const id of ['center','brand','channel','range'])$(id).value=''
  focused=null;change(kind)
 }
 if(Object.keys(filters).length||$('range').value)return put('reportState','선택 조건 실적 · 전체 분석 제외')
 let report=list.find(x=>['start','end','prevStart','prevEnd'].every(k=>x.window[k]===R[k]))
 if(report&&payload.dynamic){
  put('reportState','승인본 확인 중')
  const {version,window:{end}}=report
  try{
   const res=await fetch('/approved?'+new URLSearchParams({kind,end,version}),{cache:'no-store'})
   const value=await res.json()
   if(renderSaved.current!==nonce)return
   if(!res.ok||value.state!=='검증 완료')return put('reportState',value.state||'분석 실패')
   if(value.version!==version||value.kind!==kind||JSON.stringify(value.window)!==JSON.stringify(report.window))return put('reportState','재분석 필요')
   report=value
  }catch{if(renderSaved.current===nonce)put('reportState','읽기 실패');return}
 }
 if(!report||report.state!=='검증 완료')return put('reportState',report?.state||'생성 전')
 h.value=report.window.end
 put('reportState',report.previous?'읽기 지연 · 이전 승인본':'검증 완료 · 격리 작성 예시 · 예약 미연결')
 const out=[['기준일',R.end,'작성시각',report.writtenAt],['분야','분석','근거 지표']]
 for(const group of report.sections){
  const p=document.createElement('p'),title=document.createElement('strong')
  title.textContent=group.title
  p.append(title)
  for(const line of group.lines){
   p.append(document.createTextNode(line.text+' '))
   out.push([group.title,line.text,line.refs.join(', ')])
  }
  body.append(p)
 }
 fleetSheets['뚜비 분석']=out
}
