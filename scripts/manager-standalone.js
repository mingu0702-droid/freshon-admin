const bytes=Uint8Array.from(atob('BLOB_DATA'),c=>c.charCodeAt(0))
const db=await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).json()
const calculate=(()=>{
 /*MODEL*/
 return buildReport
})()
async function get(url,q){
 if(url==='/meta')return {name:'오산센터 · 보관판 · 내부 검토',basis:'보관 지역 기준 · 배송 당시 주소 여부 미확인',end:db.pack.totals.at(-1).date}
 if(url.startsWith('/geo/'))return db.shapes[decodeURIComponent(url.slice(5))]||[]
 return {...calculate(db.pack,q),version:db.stamp}
}
/*UI*/
let active='archive',origin='archive',chosen='',dateIndex=0
function switchPanel(id){
 if(id==='points'&&active!=='points')origin=active
 active=id
 for(const k of ['archive','current','points'])$(k).classList.toggle('on',k===id)
 $('additional').replaceChildren()
 seq++
 document.querySelector('main').hidden=id!=='archive'
 $('additional').hidden=id==='archive';$('print').replaceChildren()
 $('tip').hidden=true
 txt('label',id==='current'?'3센터 현행판 · 시차 조회':id==='points'?'점포 위치 대조 · 별도 표본':'오산센터 · 보관판')
 if(id==='archive'){run();return}
 if(id==='current'){
  $('additional').innerHTML='<h1>3센터 배송금액 · 현행 조회</h1><article><div class="line"><select id="periodDay"><option>12월 22일</option></select><select id="pick"></select><button id="pout">인쇄 · PDF</button><button id="xout">Excel</button></div><div id="pool"></div></article>'
  $('pick').replaceChildren(new Option('세 센터 합계',''),...db.latest.map(x=>new Option(x[0],x[0])))
  if(db.prior)$('periodDay').add(new Option('12월 21일'))
  $('periodDay').selectedIndex=dateIndex;$('pick').value=chosen
  let grid
  function rebuild(){
   chosen=$('pick').value;dateIndex=$('periodDay').selectedIndex
   const rows=($('periodDay').selectedIndex?db.prior:db.latest).filter(t=>!$('pick').value||t[0]===$('pick').value)
   const sum=rows.reduce((s,x)=>s.map((v,i)=>i?v+x[i]:v),['합계',0,0,0,0,0,0])
   grid=[['센터','배송금액','배정액','미배정','기타 제외','투입 호차','추정 착지수','호차당 추정 착지수','호차당 배송금액','착지당 배송금액'],...[...rows,sum].map(t=>[...t,t[6]/t[5],Math.round(t[2]/t[5]),Math.round(t[2]/t[6])])]
   $('pool').innerHTML='<h2>'+esc($('periodDay').value)+' · FreshOn MIS 야간배송 / TC 포함</h2><h1>'+fmt(sum[1])+'원</h1><p>투입 호차 '+fmt(sum[5])+'대　·　추정 착지 '+fmt(sum[6])+'착　·　호차당 배송금액 '+fmt(Math.round(sum[2]/sum[5]))+'원</p><br>'+table(grid)+'<p>12월 23일 센터별 분리 조회 · 제주 자료 미확인 · 보관판 합산 제외</p><p>센터별 상세 합산 차이 0원 · 호차와 착지는 실차 및 공식 착수와 구분합니다.</p>'
  }
  $('periodDay').onchange=$('pick').onchange=rebuild;rebuild()
  $('pout').onclick=()=>{$('print').innerHTML=$('pool').innerHTML;print()}
  $('xout').onclick=()=>{const w=XLSX.utils.book_new(),sh=XLSX.utils.aoa_to_sheet([[$('periodDay').value+' · 야간배송 TC 포함 · 3센터 현행 조회'],...grid]);sh['!cols']=grid[0].map(()=>({wch:24}));for(const [a,v] of Object.entries(sh))if(v.t==='n')v.z=a.startsWith('H')?'0.00':'#,##0';XLSX.utils.book_append_sheet(w,sh,'현행판');XLSX.writeFile(w,'센터별_현행조회.xlsx')}
  return
 }
 $('additional').innerHTML='<div class="line"><button id="returnReport">← 리포트로 돌아가기</button><h1>실제 점포 위치 대조</h1></div><article><p>기간별 배차 파일의 고객코드와 기본주소가 일치하는 검증 건물만 표시합니다. 배송일이 특정되지 않아 금액 집계에서 분리했습니다.</p><select id="loc"></select> <label><input id="nplus" type="checkbox"> N+ 표기만 보기 · 네이버 확정 아님</label> <b id="count"></b><div class="atlas"><svg id="plot" viewBox="0 0 640 420"></svg><div id="pointInfo">점을 선택하면 비식별 점포와 지역을 확인할 수 있습니다.</div></div></article>'
 $('returnReport').onclick=()=>switchPanel(origin)
 $('loc').replaceChildren(new Option('전체 지역',''),...[...new Set(db.marks.map(m=>m[4]))].sort().map(x=>new Option(x,x)))
 function drawPoints(){
  const points=db.marks.filter(m=>(!$('loc').value||m[4]===$('loc').value)&&(!$('nplus').checked||m[3]))
  txt('count',points.length+'곳')
  txt('pointInfo','점포를 선택하세요.')
  const extent=i=>{const p=points.map(m=>m[i]);return [Math.min(...p),Math.max(...p)]}
  const [l,h]=extent(1),[w,e]=extent(2),scale=Math.min(560/Math.max(.001,(e-w)*.8),380/Math.max(.001,h-l))
  const boundaries=points.length?db.shapes.all.map(([name,,rings])=>'<path fill="#edf3f8" stroke="white" style="pointer-events:none" d="'+rings.map(poly=>poly.map(ring=>'M'+ring.map(([x,y])=>[(320+(x-(w+e)/2)*.8*scale).toFixed(1),(210-(y-(l+h)/2)*scale).toFixed(1)]).join('L')+'Z').join('')).join('')+'"/>').join(''):''
  $('plot').innerHTML=boundaries+points.map(([id,y,x,n])=>'<circle data-id="'+id+'" cx="'+(320+(x-(w+e)/2)*.8*scale)+'" cy="'+(210-(y-(l+h)/2)*scale)+'" r="'+(points.length<100?5:2)+'" fill="'+(n?'#218561':'#285798')+'"><title>점포 '+id+'</title></circle>').join('')
  $('plot').onclick=e=>{const p=points.find(m=>m[0]===Number(e.target.dataset.id));if(p)txt('pointInfo','점포 '+p[0]+' · '+p[4]+' · 건물 위치 확인'+(p[3]?' · N+ 표기':''))}
 }
 $('loc').onchange=$('nplus').onchange=drawPoints;drawPoints()
}
for(const id of ['archive','current','points'])$(id).onclick=()=>switchPanel(id)
