const historical=()=>$('center').value.startsWith('@')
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
   if(!historical()){$('center').value='@전체';kind='cumulative'}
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
 const now=await projectedRange(index,readBlock,win.start,win.end,selectedCenters,scope,scope.length===2)
 if(id!==ticket)return
 const prev=win.noComparison||now.missing?null:await projectedRange(index,readBlock,win.prevStart,win.prevEnd,selectedCenters,scope,scope.length===2)
 if(id!==ticket)return
 const valid=prev&&!prev.missing&&prev.observations
 const old=valid?prev.area:[]
 const values=[...new Set([...now.area,...old].map(x=>x.key))].map(key=>{
  const current=now.area.find(x=>x.key===key),before=old.find(x=>x.key===key)
  const amount=current?.amount??0,v=valid?before?.amount??0:null
  return {key,amount,prev:v,stores:now.mixed?null:current?.stores??0,delta:valid?amount-v:null,rate:pc(amount,v),storeDelta:null}
 })
 r={a:now.a,b:valid?prev.a:null,win,area:values,avg:null,history:now}
 const asRows=t=>t.shops.map(([id,amount])=>({code:'점포 '+id,amount}))
 rows=asRows(now);prior=valid?asRows(prev):[]
 const open=now.observations>0
 stamp=c+' · '+win.start+' ~ '+win.end+'　검산 '+fmt(now.observations)+'센터·일　미확정 '+fmt(now.missing)+'센터·일'+(valid?'　비교 '+win.prevStart+' ~ '+win.prevEnd:win.noComparison?'　누계':'　증감 보류')
 $('period').textContent=stamp
 $('compare').hidden=true
 for(const k of ['channel','brand','type','mode'])$(k).hidden=true
 document.querySelectorAll('[data-k]').forEach(x=>x.classList.toggle('active',x.dataset.k===kind))
 for(const x of ['cards','analysis','geo','aux','detailBox'])$(x).hidden=!open
 $('facts').hidden=true;html('detail','')
 $('historyCenter').value=c
 centers();trend()
 if(!open){$('result').hidden=false;$('error').textContent='선택 기간에 검산된 실적 없음 · 0원으로 판정하지 않습니다.';return}
 $('excel').disabled=$('pdf').disabled=false
 $('shops').disabled=scope.length!==2
 if(!valid||['first','storeDelta'].includes($('metric').value))$('metric').value='amount'
 cards();analysis();draw()
 $('stopKpi').disabled=$('cashKpi').disabled=$('routes').disabled=true
 $('prev').disabled=$('next').disabled=true
 $('detailTitle').textContent='점포별 합산 · 비식별'
 $('result').hidden=false
 if(scope.length===2)show('shops',false)
}
function historyNotes(link){
 const t=r.history,a=t.a,lead=[...r.area].filter(x=>x.key!=='미분류').sort((x,y)=>y.amount-x.amount)[0]
 const sections=[['검산 범위',fmt(t.observations)+'센터·일 합산',t.missing?'빈 응답과 미수집을 포함한 '+fmt(t.missing)+'센터·일이 남아 있어 기간 전체 증감을 확정하지 않았습니다.':'전체 센터·일의 금액을 검산했습니다.',link('집계 근거','facts')],
 ['생산성','확정호차별 고유 고객을 한 착으로 계산합니다.','기타 생산성 제외 금액 '+fmt(a.excluded)+'원과 호차별 고유 고객 '+fmt(a.excludedStops)+'착은 총액에만 반영했습니다. 미배정 '+fmt(a.pending)+'원은 별도입니다.',link('검산표','facts')],
 ['거래처',t.mixed?'비식별 기준이 서로 다른 자료가 포함됐습니다.':'기간 내 중복을 제거한 거래처 '+fmt(a.stores)+'곳',t.mixed?'통합 거래처 수는 보류합니다. P 표시는 이전 보관자료입니다.':'판매유형과 브랜드는 당시 공식 분류가 없어 미분류로 보존합니다.',path.length===2?link('점포별 금액','shops'):link('집계 근거','facts')]]
 if(lead&&a.amount>0)sections.push(['권역 집중',lead.key+'의 배송금액이 가장 큽니다.',fmt(lead.amount)+'원으로 선택 실적의 '+fmt(100*lead.amount/a.amount,1)+'%입니다. 미분류는 순위에서 제외했습니다.',link('해당 지역',[...path,lead.key])])
 return {title:(t.missing?'확보한 자료의 ':'')+'배송금액은 '+money(a.amount)+'입니다.',lines:[r.b?'비교 기간보다 '+delta(a.amount-r.b.amount,'원')+' 변동했습니다.':sections[0][2],a.excluded?'택배·간선·픽업 등은 총 배송금액에만 포함합니다.':'확정호차별 고유 고객 수를 착지수로 사용했습니다.'],sections}
}
