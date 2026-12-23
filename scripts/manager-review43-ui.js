let view43=0,focus43='전체',range43='마감',tab43='연간 비교',data43=[],query43=''
const list43=['연간 비교','센터 기여','고객군 변화','지역과 유형','귀속 추이','귀속 지역','브랜드 고객군','동일고객 회복','마지막 배송','코드 전환','집중 월','집중월 귀속','공통 감소','시군구 연간']
const reviewList43=['후보 확인','후보 센터','후보 적용 가정','본사 영향순','본사 규모순','브랜드 양방향','잔여 등록','코드와 실적','택배 잔여','호차 근거','팀 차집합','중복 기준','유지율','재배송']
const style43=document.createElement('style')
style43.textContent='.bar43{display:grid;grid-template-columns:repeat(auto-fit,minmax(175px,1fr));gap:10px;margin:16px 0}.bar43 section{background:#f0f6fc;padding:14px;border-radius:9px}.bar43 b{font-size:20px;display:block;margin:5px 0}.bar43 i{display:block;background:#057f7c;height:7px;border-radius:4px;margin-top:9px}.guide43{background:#ecf4ff;padding:12px 15px;border-left:4px solid #2864b3;margin:12px 0;line-height:1.7;word-break:keep-all}.nav43{display:flex;flex-wrap:wrap;gap:7px;align-items:center;margin:10px 0}.nav43 input{padding:8px;border:1px solid #bccddd;border-radius:5px}.body43{overflow:auto;max-height:49vh}.body43 th{position:sticky;top:0;background:#eaf2fa;z-index:2}.body43 table{width:max-content;min-width:100%}.body43 td{white-space:nowrap} @media print{.body43{max-height:none;overflow:visible}}'
document.head.append(style43)
async function overview43(name='연간 비교',keep=false){
 const id=++view43,manage=reviewList43.includes(name)
 if(keep&&name!==tab43){query43='';range43='마감'}if(!keep){focus43=c||'전체';query43='';range43='마감'}
 tab43=name
 const [rows,annual]=await Promise.all([read43(name),name==='연간 비교'?null:read43('연간 비교')])
 if(id!==view43)return
 if(!rows[0].includes('센터'))focus43='전체'
 data43=rows
 const years=(annual||rows).slice(1).filter(r=>r[2]===focus43&&(r[0]===range43||r[1]==='2026')).sort((a,b)=>a[1]-b[1]),maximum=Math.max(...years.map(r=>r[3]))
 const cards=years.map(r=>'<section>'+r[1]+(r[0]==='동기'?' · 12.22까지':' · 연간 마감')+'<b>'+money(r[3])+'</b>'+(r[5]==null?'비교 시작':diff(r[5],2,'%')+' '+(r[0]==='동기'?'전년 동기':'전년 마감'))+'<i style="width:'+r[3]/maximum*100+'%"></i></section>').join('')
 const [movement,guide43]=await Promise.all([read43('고객군 변화'),read43('안내')])
 if(id!==view43)return
 const explain=years.slice(-2).map(r=>{
 const changes=movement.slice(1).filter(x=>x[0]===r[0]&&x[1]===r[1]&&x[2]===focus43)
 const v=k=>changes.find(x=>x[3]===k)?.[7]
 return '<b>'+r[1]+(r[0]==='동기'?' 동기':' 마감')+'　</b>'+diff(r[4]/1e8,2,'억')+'　 공통 '+diff(v('공통')/1e8,2,'억')+' · 첫 관측과 재관측 '+diff((v('첫 관측')+v('재관측'))/1e8,2,'억')+' · 미거래 '+diff(v('미거래')/1e8,2,'억')
 }).join('<br>')
 const hints={...guide43,'브랜드 양방향':'통합39와 통합40의 귀속 차이입니다. 통합42는 기존 귀속을 유지합니다. 과거 직접 증빙 미확보 기간의 직접 차액은 표시하지 않습니다.','동일고객 회복':'매년 12월 22일까지 같은 고객코드를 추적했습니다. 고객일은 고객별 배송일 수의 합입니다.','코드 전환':'전년 귀속액은 순감소액과 다릅니다. 3조건은 유효 사업자번호·명칭·주소가 모두 같은 경우입니다. 코드 변경을 단정하지 않습니다.','마지막 배송':'마지막 관측일은 계약 종료일을 뜻하지 않습니다. 금액은 해당 고객군의 연간 귀속 합계입니다.'}
 const nav=select(manage?reviewList43:list43,name,'overview43(this.value,true)')
 const h=rows[0],scope43=h.includes('센터')?select(['전체',...centers],focus43,'focus43=this.value;overview43(tab43,true)'):'전 센터'
 const period43=h.includes('기준')&&rows.some(r=>r[0]==='동기'||r[1]==='동기')?select(name==='귀속 추이'?['마감','동기','월별']:['마감','동기'],range43,'range43=this.value;overview43(tab43,true)'):''
 modal(manage?'관리자 분류 검토':'3개년 경영분석 · '+focus43, '<div class=nav43>'+nav+scope43+period43+'<input id=q43 placeholder="브랜드 · 지역 검색" oninput="query43=this.value;draw43()">'+btn('거래처 · 네이버 재배송','review41()')+btn(manage?'경영분석':'분류 검토',manage?'overview43()':"overview43(&quot;후보 확인&quot;)")+'</div>'+
 (!manage?'<div class=bar43>'+cards+'</div>':'')+
 '<div class=guide43>'+(name==='연간 비교'?explain:esc(hints[name]||(manage?'관리자 참고 자료입니다. 현재 등록과 같은 자료에서 나온 규칙 일치는 과거 소속의 독립 증빙이 아닙니다.':'2025년 마감 감소는 공통 고객과 전년만 거래한 고객의 실적을 함께 보세요. 2026년은 전년 12월 22일까지와 비교합니다. 브랜드는 현재 등록정보를 포함한 참고 귀속입니다.')))+'</div><div id=body43 class=body43></div>')
 $('q43').value=query43;draw43()
}
function draw43(){
 const [head,...rows]=data43,ci=head.indexOf('센터'),pi=head.indexOf('기준'),byPeriod=rows.some(r=>r[pi]==='동기'),combined=['연간 비교','고객군 변화','지역과 유형','귀속 추이'].includes(tab43)
 const filtered=rows.filter(r=>(ci<0||(focus43==='전체'&&!combined)||r[ci]===focus43)&&(!byPeriod||r[pi]===(range43==='월별'&&tab43!=='귀속 추이'?'마감':range43))&&r.join(' ').includes(query43.trim()))
 $('body43').innerHTML=filtered.length?table(head,filtered.map(r=>r.map((v,i)=>{if(tab43==='브랜드 양방향'&&i===6&&!String(r[0]).startsWith('2026'))return '미확보'
 if(v==null)return '—'
 if(typeof v!=='number')return esc(v)
 if(/증감|차이원|분류영향/.test(head[i]))return diff(v,head[i].includes('%')?2:0,head[i].includes('%')?'%':'')
 return fmt(v,Number.isInteger(v)?0:2)
 }))):'<p>해당 조건의 확인 자료가 없습니다.</p>'
}
