const historical=()=>$('center').value.startsWith('@')
const connected=false
let selectedFile,index
async function readBlock([offset,length,hash]){
 if(!Number.isSafeInteger(offset)||offset<0||length<1||length>4194304||offset+length>selectedFile.size)throw Error('RANGE')
 const raw=await selectedFile.slice(offset,offset+length).arrayBuffer()
 const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',raw)),v=>v.toString(16).padStart(2,'0')).join('')
 if(hash!==digest)throw Error('REVISION')
 return new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('gzip'))).json()
}
if(db.history){
 const file=document.createElement('input')
 file.type='file';file.accept='.mis';file.id='historyFile'
 const label=document.createElement('label')
 label.textContent='장기 검산 파일　'
 label.append(file)
 $('center').parentNode.append(label)
 file.onchange=async()=>{
  ticket++;index=null;selectedFile=file.files[0]
  if(historical())$('result').hidden=true
  try{
   index=await readBlock(db.history.index)
   if(!historical()){$('center').value=('@'+(db.assigned||'전체'));kind='cumulative'}
   path=[];switchSource()
  }catch{index=null;$('error').textContent='같은 판본의 장기검산.mis 파일을 선택하세요.'}
 }
}
let ticket=0
async function historyRender(id){
 if(!index){$('error').textContent='리포트와 함께 받은 장기검산.mis 파일을 선택하세요.';return}
 const c=$('center').value.slice(1),selectedCenters=c==='전체'?['오산','영남','호남']:[c]
 const comparison=$('basisCompare').value
 const win=historyWindow({kind,end:day(),comparison,...(comparison==='custom'?{start:$('start').value,prevStart:$('priorFrom').value,prevEnd:$('priorTo').value}:{})},period)
 const scope=[...path]
 const remote=connected?await requestWindow({kind,end:day(),comparison,path:scope,filters:{...(c==='전체'?{}:{center:c}),...($('channel').value?{channel:$('channel').value}:{})},...(comparison==='custom'?win:{})}):null
 if(id!==ticket)return
 if(remote?.window)Object.assign(win,remote.window)
 if(remote)index.summary=remote.summary
 const now=remote?remote.current:await projectedRange(index,readBlock,win.start,win.end,selectedCenters,scope,scope.length===2)
 if(id!==ticket)return
 const prev=remote?remote.before:win.noComparison||now.missing?null:await projectedRange(index,readBlock,win.prevStart,win.prevEnd,selectedCenters,scope,scope.length===2)
 if(id!==ticket)return
 const valid=prev&&!prev.missing&&prev.observations
 const old=valid?prev.area:[]
 const counts=new Map(remote?.cohorts?.area||[])
 const values=[...new Set([...now.area,...old].map(x=>x.key))].map(key=>{
  const current=now.area.find(x=>x.key===key),before=old.find(x=>x.key===key)
  const amount=current?.amount??0,v=valid?before?.amount??0:null
  return {key,amount,prev:v,stores:now.mixed?null:current?.stores??null,delta:valid?amount-v:null,rate:pc(amount,v),storeDelta:null,...counts.get(key)}
 })
 r={focus:remote?.current?.focus,series:remote?.series,naver:remote?.naver,preview:remote?.preview,mix:remote?.cohorts?.mix,shopInfo:new Map(remote?.cohorts?.shops.map(([id,label,pos])=>['점포 '+id,{label,pos}])||[]),comparison:remote?.comparison,opinion:remote?.opinion,a:now.a,b:valid?prev.a:null,win,area:values,avg:null,history:now}
 const asRows=t=>t.shops.map(([id,amount])=>({code:'점포 '+id,amount}))
 rows=asRows(now);prior=valid?asRows(prev):[]
 const open=now.observations>0
 stamp=(r.naver?'네이버 · '+(now.missing?'확보분만 · ':''):'')+(scope.length?scope.join(' › ')+'　':'')+(remote?.stale?'이전 검증본 · 최신 자료 확인 대기 · ':'')+c+' · '+win.start+' ~ '+win.end+'　검산 '+fmt(now.observations)+'센터·일　미확정 '+fmt(now.missing)+'센터·일'+(valid?'　비교 '+win.prevStart+' ~ '+win.prevEnd:win.noComparison?'　누계':'　증감 보류')
 $('period').textContent=stamp
 $('compare').hidden=true
 for(const k of ['brand','type','mode'])$(k).hidden=true
 document.querySelectorAll('[data-k]').forEach(x=>x.classList.toggle('active',x.dataset.k===kind))
 for(const x of ['cards','analysis','geo','aux','detailBox'])$(x).hidden=!open
 $('facts').hidden=true;html('detail','')
 $('historyCenter').value=c
 $('sources').hidden=$('showChannel').hidden=!!r.naver||!db.classification
 $('historyCenter').hidden=$('grain').hidden=!!r.naver
 $('geo').hidden=!open||!!r.naver&&!now.full
 for(const opt of $('metric').options)if(['stops','lost'].includes(opt.value))opt.disabled=!r.naver||opt.value==='lost'&&!valid
 centers();trend()
 if(!open){$('centers').hidden=$('history').hidden=true;$('result').hidden=false;$('error').textContent='선택 기간에 검산된 실적 없음 · 0원으로 판정하지 않습니다.';return}
 $('excel').disabled=$('pdf').disabled=false
 $('shops').disabled=scope.length!==2
 $('detailBox').hidden=scope.length!==2
 $('centers').hidden=!!scope.length
 $('history').hidden=!!scope.length
 $('showCenters').disabled=$('showHistory').disabled=!!scope.length
 for(const opt of $('metric').options)if(['first','lost','storeDelta','rate','delta'].includes(opt.value))opt.disabled=!valid||(['first','lost','storeDelta'].includes(opt.value)&&!remote?.cohorts)
 if(valid&&$('metric').value==='amount'&&sort==='amount'&&!scope.length){$('metric').value='delta';sort='delta'}
 if(!valid||$('metric').selectedOptions[0].disabled)$('metric').value='amount'
 if(!valid)sort='amount'
 cards();analysis();draw()
 $('stopKpi').onclick=$('cashKpi').onclick=openFacts
 $('routes').disabled=true
 $('prev').disabled=$('next').disabled=true
 $('detailTitle').textContent='점포별 합산 · 비식별'
 $('result').hidden=false
 if(scope.length===2)show('shops',false)
}
function historyNotes(link){
 if(r.naver)return naverNotes(link)
 const t=r.history,a=t.a,lead=[...r.area].filter(x=>x.key!=='미분류').sort((x,y)=>y.amount-x.amount)[0]
 const sections=[['검산 범위',fmt(t.observations)+'센터·일 합산',t.missing?'빈 응답과 미수집을 포함한 '+fmt(t.missing)+'센터·일이 남아 있어 기간 전체 증감을 확정하지 않았습니다.':'전체 센터·일의 금액을 검산했습니다.',link('집계 근거','facts')],
 ['생산성','확정호차별 고유 고객을 한 착으로 계산합니다.','기타 생산성 제외 금액 '+fmt(a.excluded)+'원과 호차별 고유 고객 '+fmt(a.excludedStops)+'착은 총액에만 반영했습니다. 미배정 '+fmt(a.pending)+'원은 별도입니다.',link('검산표','facts')],
 ['거래처',t.mixed?'비식별 기준이 서로 다른 자료가 포함됐습니다.':'기간 내 중복을 제거한 거래처 '+fmt(a.stores)+'곳',t.mixed?'통합 거래처 수는 보류합니다. P 표시는 이전 보관자료입니다.':'판매유형과 브랜드는 당시 공식 분류가 없어 미분류로 보존합니다.',path.length===2?link('점포별 금액','shops'):link('집계 근거','facts')]]
 sections.push(...trajectory(link))
 if(lead&&a.amount>0)sections.push(['권역 집중',lead.key+'의 배송금액이 가장 큽니다.',fmt(lead.amount)+'원으로 선택 실적의 '+fmt(100*lead.amount/a.amount,1)+'%입니다. 미분류는 순위에서 제외했습니다.',link('해당 지역',[...path,lead.key])])
 if(connected)return insight(link,sections)
 return {title:(t.missing?'확보한 자료의 ':'')+'배송금액은 '+money(a.amount)+'입니다.',lines:[r.b?'비교 기간보다 '+delta(a.amount-r.b.amount,'원')+' 변동했습니다.':sections[0][2],a.excluded?'택배·간선·픽업 등은 총 배송금액에만 포함합니다.':'확정호차별 고유 고객 수를 착지수로 사용했습니다.'],sections}
}
function trajectory(link){
 if(path.length||!['year','cumulative','month'].includes(kind))return []
 const c=$('center').value.slice(1),keys=c==='전체'?['오산','영남','호남']:[c]
 function totals(start,end,selected=keys){
  const expected=((Date.parse(end)-Date.parse(start))/86400000+1)*selected.length
  const xs=index.summary.filter(d=>d.date>=start&&d.date<=end&&selected.includes(d.center))
  if(xs.length!==expected)return null
  const plus=k=>xs.reduce((s,t)=>s+t[k],0)
  return {amount:plus('amount'),assigned:plus('assigned'),vehicles:plus('vehicles'),stops:plus('stops')}
 }
 const result=[],annual=[]
 const action=link('기간 검산표','history')
 for(let y=+r.win.start.slice(0,4)+1;y<=+r.win.end.slice(0,4);y++){
  const stop=r.win.end.slice(0,4)===String(y)?r.win.end.slice(4):'-12-31'
  const prev=stop==='-02-29'?'-02-28':stop
  if(String(y-1)+'-01-01'<r.win.start)continue
  const a=totals(y+'-01-01',y+stop),b=totals((y-1)+'-01-01',(y-1)+prev)
  if(!a||!b?.amount)continue
  const change=a.amount-b.amount
  annual.push(y+'년'+(stop==='-12-31'?'':' '+stop.slice(1).replace('-','.')+'까지')+' '+rate(pc(a.amount,b.amount)))
  if(y===+r.win.end.slice(0,4)){
   const parts=keys.map(k=>{
    const d=totals(y+'-01-01',y+stop,[k]).amount-totals((y-1)+'-01-01',(y-1)+prev,[k]).amount
    return [k,d]
   }).sort((a,b)=>Math.abs(b[1])-Math.abs(a[1]))
   result.push(['센터별 전년 동기 비교',parts[0][0]+'의 변동 폭이 가장 큽니다.',parts.map(([k,v])=>k+' '+signed(v)+money(v)).join(' · ')+'으로 합계는 '+signed(change)+money(change)+' 변동했습니다.',action])
   if(a.vehicles&&b.vehicles)result.push(['생산성 변화','같은 경과 기간의 호차당 실적을 비교했습니다.','착지수는 '+fmt(b.stops/b.vehicles,2)+'착에서 '+fmt(a.stops/a.vehicles,2)+'착으로, 배송금액은 '+money(b.assigned/b.vehicles)+'에서 '+money(a.assigned/a.vehicles)+'으로 변했습니다. 차량 증감과 건당 배송금액을 함께 확인하세요.',link('산정 기준','facts')])
  }
 }
 if(annual.length)result.unshift(['연도별 흐름','전년 같은 기간 대비 배송금액',annual.join(' · ')+'입니다. 두 기간의 모든 대상일을 검산한 경우만 비교했습니다.',action])
 const changes=[]
 for(let month=2;month<=12;month++){
  const samples=[]
  for(let y=+r.win.start.slice(0,4);y<=+r.win.end.slice(0,4);y++){
   const first=y+'-'+String(month-1).padStart(2,'0')+'-01',next=y+'-'+String(month).padStart(2,'0')+'-01'
   const last=new Date(Date.UTC(y,month,0)).toISOString().slice(0,10)
   if(first<r.win.start||last>r.win.end)continue
   const a=totals(next,last),b=totals(first,new Date(Date.parse(next)-86400000).toISOString().slice(0,10))
   if(a&&b?.amount)samples.push(pc(a.amount,b.amount))
  }
  if(samples.length>=3&&(samples.every(v=>v>0)||samples.every(v=>v<0)))changes.push(month+'월 '+(samples[0]>0?'증가':'감소')+'('+samples.length+'회)')
 }
 if(changes.length)result.push(['반복 변동','전월 대비 방향이 같았던 달',changes.join(', ')+'가 관측됐습니다. 영업일 수와 명절 배치 차이가 있어 계절적 원인으로 단정할 수 없습니다.',action])
 return result
}
