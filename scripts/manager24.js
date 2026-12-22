const $=id=>document.getElementById(id),txt=(id,t)=>$(id).textContent=t
const fmt=(v,d=0)=>v==null?'—':v.toLocaleString('ko-KR',{maximumFractionDigits:d})
const sign=(v,d=0)=>(v>0?'+':'')+fmt(v,d)
const esc=t=>String(t??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const fields={center:'센터',channel:'판매채널',brand:'브랜드',type:'거래유형',mode:'배송방식'}
const labels={day:'일간',week:'주간',month:'월간'}
let detailSeq=0
let kind='week',path=[],filters={},seq=0,r,info,page=0,shapes=[],summary,ai,details,measure,stamp
async function get(url,q){
 const res=await fetch(url,{method:q?'POST':'GET',body:q?JSON.stringify(q):null,cache:'no-store'})
 if(!res.ok){$('result').hidden=true;$('print').replaceChildren();txt('error','접근 권한과 자료를 재확인하세요.');throw Error()}
 return res.json()
}
const input=action=>({kind,path,filters,end:$('end').value,action,page,previousBusiness:kind==='day'&&!!$('compare').selectedIndex})
const table=(a,click=false)=>'<table>'+a.map((row,i)=>'<tr'+(click&&i?' data-i="'+(i-1)+'"':'')+'>'+row.map(v=>'<'+(i?'td':'th')+'>'+esc(typeof v==='number'?fmt(v,2):v)+'</'+(i?'td':'th')+'>').join('')+'</tr>').join('')+'</table>'
const totalKeys=[['amount','배송금액'],['stopsPerVehicle','호차당 추정 착지'],['amountPerVehicle','호차당 배송금액'],['vehicles','누적 투입 호차'],['stops','추정 착지'],['perStop','추정 착지당 금액'],['assigned','생산성 배정액'],['pending','미배정'],['excluded','기타 제외'],['stores','거래 점포']]
const scope=()=>[info.name,labels[kind],...Object.values(filters),...path].join(' · ')
const regionTable=a=>[['지역','배송금액','증감액','증감률','점포'],...a.map(x=>[x.key,x.amount,x.delta,x.rate==null?x.delta>0?'비교 불가':'—':sign(x.rate,1)+'%',x.stores])]
const rate=(x,b)=>x!=null&&b?100*(x-b)/b:null
const tone=x=>x>0?'up':x<0?'down':''
const arrow=x=>x>0?'▲ ':x<0?'▼ ':''
function render(){
 const {a,b,win:w,current:c,before:h,area,mix:m}=r
 const narrow=!!path.length||Object.keys(filters).some(k=>k!=='center')
 const desc=d=>d.open.length+'영업일 · 휴무 '+d.closed.length+'일 · 미수집 '+d.missing.length+'일'
 stamp=w.start+' ~ '+w.end+'  ('+desc(c)+')　/　비교 '+w.prevStart+' ~ '+w.prevEnd+'  ('+desc(h)+')'
 txt('period',stamp)
 $('path').replaceChildren()
 ;['전국',...path].forEach((v,i)=>{const el=document.createElement('button');el.textContent=v;el.onclick=()=>{path=path.slice(0,i);run()};$('path').append(el)})
 const title=k=>k==='stopsPerVehicle'?(narrow?'취급 ':'')+'호차당 추정 착지수':k==='amountPerVehicle'&&narrow?'취급 호차당 선택 배송금액':k==='amount'?(c.missing.length?'확보일 ':'')+'배송금액':k==='vehicles'&&narrow?'누적 취급 호차':totalKeys.find(t=>t[0]===k)[1]
 summary=[['지표','현재','비교','증감','증감률'],...totalKeys.map(([k])=>{
  const x=a[k],y=b?.[k],z=rate(x,y)
  return [title(k),x??'—',y??'—',x==null||y==null?'—':x-y,z==null?'—':sign(z,2)+'%']
 })]
 $('headline').innerHTML=esc(labels[kind]+' 실적  ·  '+(path.at(-1)||filters.center||'전국')+'  ·  '+fmt(a.stores)+'곳')+(b?'<span class="'+tone(a.amount-b.amount)+'">'+arrow(a.amount-b.amount)+esc(summary[1][3]===0?'변동 없음':fmt(Math.abs(a.amount-b.amount))+'원 '+(a.amount>b.amount?'증가':'감소'))+'</span>':'')
 $('cards').innerHTML=summary.slice(1,4).map(([key,x,y,d,z],i)=>{const n=i===1?2:0
 return '<div class="tile">'+esc(key)+' · '+(r.done?'기간 종료':'진행 중')+'<strong>'+fmt(x,n)+(i===1?'착':'원')+'</strong><small class="'+tone(d)+'">'+(b?arrow(d)+sign(d,n)+' ('+z+')  ·  이전 '+fmt(y,n):'비교 보류 · 미수집일 있음')+'</small></div>'}).join('')
 $('aux').innerHTML=[...summary.slice(4,10).map(x=>x[0]+' <b>'+fmt(x[1])+'</b>'),'영업일 평균 <b>'+fmt(r.avg)+'원</b>'].map(x=>'<span>'+x+'</span>').join('')
 const top=area.filter(x=>x.delta>0).sort((x,y)=>y.delta-x.delta)[0],bottom=area.filter(x=>x.delta<0).sort((x,y)=>x.delta-y.delta)[0]
 const descChange=x=>x.key+' '+sign(x.delta)+'원'
 measure=b?[top?'증가 '+descChange(top):'',bottom?'감소 '+descChange(bottom):''].filter(Boolean).join('　'):'비교 기간의 미수집일을 확인하세요.'
 ai=r.approved?.sections?.flatMap(g=>g.lines.map(x=>x.text))||[]
 $('ai').innerHTML='<b>뚜비 종합 분석　</b>'+esc(ai[0]||'승인된 분석 없음')+'　<span class="muted">집계 요약　'+esc(measure)+'</span>'+(ai.length?'<details><summary>보고서 전체 보기</summary>'+ai.map(x=>'<p>'+esc(x)+'</p>').join('')+'</details>':'')
 txt('areaTitle',(path.at(-1)||'전국')+' · '+fmt(a.stores)+'곳')
 txt('mix',b?'관측 첫 거래 '+m.first+'곳 · 재거래 '+m.resumed+'곳 · 비교기에만 거래 '+m.lost+'곳':'이전 기간 자료 부족으로 점포 변화 비교 보류')
 txt('share','선택 금액 비중 '+(r.share==null?'—':fmt(r.share,2)+'%')+' · 동일 센터 범위 기준')
 const unlinked=area.find(x=>x.key==='미분류')
 txt('audit',(unlinked?'지역 미분류 '+fmt(unlinked.amount)+'원 · ':'')+measure+'\n비교 영업일 평균 '+(r.prevAvg==null?'미확인':fmt(r.prevAvg)+'원'))
 txt('basis','자료판 '+r.version.slice(0,10)+' · FreshOn MIS 배송금액 · 실차 대수와 공식 착수 미확인 · 일자·센터·확정호차별 고유 고객 기준 추정 · '+info.basis)
 txt('detail','상세 조회 시에만 점포별 금액을 불러옵니다.')
 $('days').innerHTML=table([['배송일','배송금액'],...c.open.map(d=>[d,new Map(r.series).get(d)||0]),...c.missing.map(d=>[d,'미수집']),...c.closed.map(d=>[d,'휴무'])])
 $('prev').disabled=$('next').disabled=true
 draw()
}
function draw(){
 const metric=$('metric').value,area=r.area
 const max=Math.max(1,...area.map(x=>Math.abs(x[metric]||0)))
 const absolute=metric==='amount'||metric==='first'
 const color=x=>{
  const v=x?.[metric]
  if(v==null)return '#e2e7ee'
  if(!v)return '#bfcad4'
  const h=absolute?259:v<0?215:354
  return 'hsl('+h+' 72% '+(85-39*Math.sqrt(Math.abs(v)/max))+'%)'
 }
 const key=absolute?[['#ded4fa','낮음'],['#a280e3','중간'],['#6133bd','높음']]:[['#d52238','▲ 증가'],['#2264cf','▼ 감소']]
 $('legend').innerHTML=[...key,['#bfcad4',absolute?'0':'변동 없음'],['#e2e7ee','자료 부족']].map(([c,t])=>'<span><i style="background:'+c+'"></i>'+t+'</span>').join('')
 txt('where',['전국',...path].join(' › '))
 $('backArea').disabled=$('homeArea').disabled=!path.length
 document.querySelectorAll('[data-view]').forEach(el=>el.classList.toggle('on',el.dataset.view===metric))
 $('focusArea').hidden=!shapes.length
 $('map').parentElement.parentElement.hidden=!shapes.length
 const click=x=>{if(x&&path.length<3){path=[...path,x.key];run()}}
 $('regions').innerHTML=table(regionTable(area),true)
 const trs=[...$('regions').querySelectorAll('[data-i]')]
 function focus(x){
  trs.forEach(tr=>tr.classList.toggle('selected',area[tr.dataset.i]===x))
  if(!x){txt('focusArea','지역 자료 없음');return}
  const change=x.delta==null?'비교 보류':arrow(x.delta)+sign(x.delta)+'원'+(x.rate==null?'':'  ('+sign(x.rate,1)+'%)')
  $('focusArea').innerHTML='<h2>'+esc(x.key)+'</h2><small>배송금액</small><strong>'+fmt(x.amount)+'원</strong><div class="'+tone(x.delta)+'">'+change+'</div><p>이전 '+fmt(x.prev)+'원</p><hr><p>거래 '+fmt(x.stores)+'곳　'+sign(x.storeDelta)+'곳</p><p>첫 관측 '+fmt(x.first)+'곳<br>재거래 '+fmt(x.resumed)+'곳</p><p>공통 거래처 증감<br><b class="'+tone(x.common)+'">'+sign(x.common)+'원</b></p><p>순증 기여 '+fmt(x.share,2)+'%</p><button id="enterArea">지역 상세 보기 →</button>'
  $('enterArea').onclick=()=>click(x)
 }
 for(const tr of trs){
  const x=area[tr.dataset.i]
  tr.onclick=()=>click(x);tr.onmouseenter=()=>focus(x)
  for(const [index,value] of [[2,x.delta],[3,x.rate]]){
   const cell=tr.cells[index]
   cell.className=tone(value)
   if(value)cell.textContent=arrow(value)+fmt(Math.abs(value),index===3?1:0)+(index===3?'%':'')
  }
 }
 focus([...area].sort((a,b)=>Math.abs(b[metric]||0)-Math.abs(a[metric]||0))[0])
 $('map').style.display=shapes.length?'':'none';$('town').hidden=!!shapes.length
 $('town').replaceChildren()
 if(!shapes.length){
  txt('town',path.length===3?'검증 위치가 있는 점포만 표시합니다.':'읍면동 경계 미확보 · 지역별 목록')
  for(const x of area){const b=document.createElement('button');b.textContent=x.key+' '+fmt(x[metric]);b.onclick=()=>click(x);$('town').append(b)}
  return
 }
 let min=180,maxX=0,minY=90,maxY=0
 for(const [,,rings] of shapes)for(const polygon of rings)for(const ring of polygon)for(const [x,y] of ring){min=Math.min(min,x);maxX=Math.max(maxX,x);minY=Math.min(minY,y);maxY=Math.max(maxY,y)}
 const scale=Math.min(540/((maxX-min)*.8),360/(maxY-minY))
 const point=([x,y])=>[320+(x-(min+maxX)/2)*.8*scale,200-(y-(minY+maxY)/2)*scale].map(v=>v.toFixed(1))
 const width=Math.min(640,Math.max(path.length?290:345,(maxX-min)*.8*scale+90))
 $('map').setAttribute('viewBox', [320-width/2,0,width,400].join(' '))
 const callouts={'서울특별시':[-121,39],'인천광역시':[-121,85],'경기도':[0,16],'강원특별자치도':[126,42],'충청북도':[121,108],'충청남도':[-125,136],'세종특별자치시':[-117,181],'대전광역시':[113,169]}
 const placed=[]
 const values=shapes.map(([k])=>area.find(x=>x.key===k))
 $('map').innerHTML=shapes.map(([k,c,rings],i)=>'<path fill-rule="evenodd" fill="'+color(values[i])+'" d="'+rings.map(p=>p.map(t=>'M'+t.map(point).join('L')+'Z').join('')).join('')+'"/>').join('')+
 shapes.map(([k,c],i)=>{const x=values[i];if(!x)return ''
 if(!path.length&&callouts[k]){
  const [dx,y]=callouts[k],px=320+dx,[a,b]=point(c)
  const val=x[metric],unit=metric==='rate'?'%':metric==='first'||metric==='storeDelta'?'곳':'만'
  const num=val==null?'비교 보류':(absolute?'':arrow(val))+fmt(Math.abs(val)/(unit==='만'?10000:1),unit==='%'?1:0)+unit
  const ink=absolute?'#523197':val>0?'#bc1730':val<0?'#0958bd':'#57637a'
  return '<g pointer-events="none"><line x1="'+a+'" y1="'+b+'" x2="'+px+'" y2="'+y+'" stroke="#62748a" stroke-width=".9"/><circle cx="'+a+'" cy="'+b+'" r="2.5" stroke="white" fill="'+ink+'"/><text x="'+px+'" y="'+y+'" text-anchor="middle">'+esc(k.replace(/특별자치시|특별시|광역시|특별자치도/g,''))+'</text><text x="'+px+'" y="'+(y+15)+'" text-anchor="middle" style="fill:'+ink+';font-size:13px">'+num+'</text></g>'
 }
 if([...area].sort((a,b)=>b.amount-a.amount).indexOf(x)>5)return ''
 const [a,b]=point(c)
 if(placed.some(([u,v])=>Math.abs(a-u)<58&&Math.abs(b-v)<15))return ''
 placed.push([a,b]);return '<text x="'+a+'" y="'+b+'">'+esc(k.split(' ').at(-1).replace(/특별시|광역시|특별자치도/g,''))+'</text>'}).join('')
 $('map').querySelectorAll('path').forEach((g,i)=>{
  const x=values[i];if(!x)return
  g.onclick=()=>click(x)
  g.onmouseenter=()=>focus(x)
  g.setAttribute('tabindex','0');g.setAttribute('aria-label',x.key)
  g.onfocus=()=>focus(x);g.onkeydown=e=>{if(e.key==='Enter')click(x)}
 })
}
async function run(){
 const s=++seq;page=0;$('print').replaceChildren();$('tip').hidden=true;$('result').hidden=true;txt('error','조회 중')
 try{
  const [data,geo]=await Promise.all([get('/report',input('summary')),path.length<2?get('/geo/'+encodeURIComponent(path[0]||'all')):[]])
  if(seq!==s)return
  shapes=geo;r=data
  for(const [k,label] of Object.entries(fields)){
   const el=$(k)
   el.replaceChildren(new Option(label+' 전체',''),...r.fields[k].map(v=>new Option(v,v)));el.value=filters[k]||''
   el.disabled=r.fields[k].length===1&&r.fields[k][0]==='미분류'
   if(el.disabled)el.options[0].text=label+' 미확인'
   el.onchange=()=>{if(el.value)filters[k]=el.value;else delete filters[k];path=[];run()}
  }
  document.querySelectorAll('[data-k]').forEach(b=>b.classList.toggle('on',b.dataset.k===kind))
  $('compare').hidden=kind!=='day';render();$('result').hidden=false;txt('error','')
  if(path.length===3)await detail()
 }catch{if(seq===s)txt('error','자료와 열람 범위를 확인하세요.')}
}
const shops=x=>[['사업장','배송금액','이전','증감','거래 변화','기존 배송처 거리'],...x.list.map(t=>[t.key,t.amount,t.prev,t.delta,t.first?'관측 첫 거래':t.resumed?'재거래':t.lost?'비교기 거래':t.delta>0?'증가':t.delta<0?'감소':'—',t.nearby||'—'])]
const routes=x=>[['배송일','센터','확정호차','배정액','추정 착지'],...x.routes]
async function detail(route=false){
 const s=seq,ticket=++detailSeq
 const d=await get('/report',input('detail'))
 if(s!==seq||ticket!==detailSeq||d.version!==r.version)return
 $('detail').innerHTML=table(route?routes(d):shops(d));$('prev').disabled=route||!page;$('next').disabled=route||d.size<=(page+1)*50
 if(path.length===3){
  const points=d.list.filter(x=>x.point)
  if(!points.length)return txt('town','선택 지역 점포의 검증 좌표 미확보 · 위치 임의 표시 제외')
  const xy=points.map(x=>x.point),cx=xy[0][0],cy=xy[0][1],k=150/Math.max(.001,...xy.flatMap(([x,y])=>[Math.abs(x-cx),Math.abs(y-cy)]))
  $('town').innerHTML='<svg viewBox="0 0 640 400">'+points.map(x=>'<circle cx="'+(320+(x.point[0]-cx)*k*.8)+'" cy="'+(200-(x.point[1]-cy)*k)+'" r="7" fill="#2570bf"><title>'+esc(x.key)+'</title></circle>').join('')+'</svg>'
  txt('areaTitle',path.at(-1)+' · 현재 페이지 검증 위치 '+points.length+'곳')
 }
}
$('shops').onclick=()=>detail();$('routes').onclick=()=>detail(true)
$('prev').onclick=()=>{page--;detail()};$('next').onclick=()=>{page++;detail()}
$('metric').onchange=draw
document.querySelectorAll('[data-k]').forEach(b=>b.onclick=()=>{kind=b.dataset.k;run()})
$('end').onchange=$('compare').onchange=run
$('backArea').onclick=()=>{path=path.slice(0,-1);run()}
$('homeArea').onclick=()=>{path=[];run()}
document.querySelectorAll('[data-view]').forEach(btn=>btn.onclick=()=>{$('metric').value=btn.dataset.view;draw()})
$('all').onclick=()=>{filters={};path=[];run()}
async function printReport(excel){
 const s=seq
 const d=await get('/report',input(excel?'excel':'pdf'))
 if(s!==seq||r.version!==d.version||JSON.stringify(d.approved)!==JSON.stringify(r.approved))return run()
 const meta=[[scope()],[stamp],[$('basis').textContent],[measure],[ai[0]||'승인된 뚜비 분석 없음'],[$('audit').innerText.split('\n').at(-1)]]
 if(excel){
  if(!window.XLSX)await new Promise(resolve=>{const script=document.createElement('script');script.src='/xlsx.js';script.onload=resolve;document.head.append(script)})
  if(s!==seq)return
  const wb=XLSX.utils.book_new()
  for(const [n,rows] of Object.entries({'종합':[...meta,...summary,['기준 판본',d.version],['영업일 평균',r.avg,r.prevAvg]],'권역':regionTable(r.area),'점포':shops(d),'호차':routes(d),'분석':ai.length?ai.map(x=>[x]):[meta[4]]})){
   const sh=XLSX.utils.aoa_to_sheet(rows)
   if(n==='종합'){sh['!merges']=meta.map((_,i)=>({s:{r:i,c:0},e:{r:i,c:4}}));sh['!rows']=meta.map(()=>({hpt:24}))}
   sh['!cols']=[{wch:n==='분석'?120:40},...Array(5).fill({wch:22})]
   for(const [a,v] of Object.entries(sh))if(v.t==='n')v.z=Number.isInteger(v.v)?'#,##0':'#,##0.00'
   if(n==='종합')for(const col of ['B','C','D'])for(const row of [8,9,10,11,12,13,14,15,16,17,19]){
    const cell=sh[col+row]
    if(cell?.t==='n')cell.z=row===9?'#,##0.00':'#,##0'
   }
   if(n!=='종합')sh['!autofilter']={ref:sh['!ref']}
   XLSX.utils.book_append_sheet(wb,sh,n)
  }
  XLSX.writeFile(wb,kind+'.xlsx')
 }else{
  $('print').innerHTML='<h1>'+esc(scope())+'　배송금액 및 생산성</h1><p>'+esc(stamp)+'</p>'+table(summary)+'<h2>권역 변화 및 관리자 확인</h2><p>'+esc(measure+' · '+$('mix').innerText)+'</p><p>'+esc($('share').innerText+' · '+meta[5][0])+'</p><h2>뚜비 종합 분석</h2><p>'+esc(meta[4][0])+'</p><small>'+esc(meta[2][0])+'</small>'
  window.print()
 }
}
$('excel').onclick=()=>printReport(true);$('pdf').onclick=()=>printReport(false)
info=await get('/meta');txt('label',info.name);$('end').value=info.end;$('end').max=info.end;await run()
