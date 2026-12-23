const $=x=>document.getElementById(x),fmt=(n,d=0)=>n==null?'—':n.toLocaleString('ko-KR',{minimumFractionDigits:d,maximumFractionDigits:d})
const day=86400000,date=n=>new Date(n).toISOString().slice(0,10),shift=(d,n)=>date(Date.parse(d)+n*day),dow=d=>new Date(d).getUTCDay(),month=(d,n)=>{let x=new Date(d.slice(0,7)+'-01');x.setUTCMonth(x.getUTCMonth()+n);let a=date(x);x.setUTCMonth(x.getUTCMonth()+1);return shift(a,Math.min(+d.slice(-2),+shift(date(x),-1).slice(-2))-1)}
const arr=n=>n>0?'▲ ':n<0?'▼ ':'',cl=n=>n>0?'up':n<0?'down':'',diff=(v,d=0,u='')=>'<b class="'+cl(v)+'">'+arr(v)+fmt(Math.abs(v),d)+u+'</b>',rate=(v,y)=>y?diff((v/y-1)*100,2,'%'):v?'비교 기준 없음':'—'
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;')
let exact=false,zoom=false,c='',t='',p='',q='',hi=end,lo,bl,bh,k=1,R,seq=0,compare=true,districtPick='',sort=0,brandSort=0
const short=x=>x.replace('충청북도','충북').replace('충청남도','충남').replace('경상남도','경남').replace('경상북도','경북').replace('전라남도','전남').replace('전라북도','전북').slice(0,2)
const compact=x=>x>=1e12?Math.floor(x/1e12)+'조 '+fmt(Math.floor(x%1e12/1e8))+'억':x>=1e8?fmt(x/1e8,2)+'억':fmt(x)
const money=n=>n==null?'—':'<span title="'+fmt(n)+'원">'+(exact?fmt(n):compact(n))+'원</span>',plain=x=>fmt(x)+'원',mark=x=>x>=1e8?compact(x):fmt(x)+'원',num=plain,known=x=>x!=null,tidy=x=>x.replace(/\s/g,'')
const state=x=>!x.m&&x.n?x.old?'거래 재개':'첫 관측':x.m&&!x.n?'미거래':'',zVal=x=>compare?x.b:x.a,color=x=>compare&&!x.m&&x.n?x.old?'#783ac4':'#008565':!compare?'#154776':x.b>0?'#cb1a36':x.b<0?'#075bca':'#56667a'
function fillColor(x,m){if(!x)return '#e8edf3';return 'color-mix(in srgb,'+color(x)+' '+(32+60*Math.sqrt(Math.abs(zVal(x))/m))+'%, white)'}
const btn=(name,fn,on=false)=>'<button class="'+(on?'strong':'')+'" onclick="'+fn+'">'+name+'</button>',table=(h,a)=>'<table><thead><tr>'+h.map(x=>'<th>'+x+'</th>').join('')+'</tr></thead><tbody>'+a.map(r=>'<tr>'+r.map(x=>'<td>'+x+'</td>').join('')+'</tr>').join('')+'</tbody></table>'
const periods=['일간','주간','월간','연간','누계','직접'],metrics=['총 배송금액','착지 생산성','배송금액 생산성','착지당 배송금액'],ratio=(x,y)=>y?x/y:null,values=(a,b,v,s)=>[a,ratio(s,v),ratio(b,v),ratio(b,s)],metric=(x,i)=>x==null?'—':i===1?fmt(x,2)+'착':money(Math.round(x))
const get=prefix=>R.rows.filter(r=>r.label.startsWith(prefix)),label=r=>r.label.slice(1),delta=r=>r.a-r.y,sorted=xs=>xs.sort((a,b)=>delta(b)-delta(a))
function period(i){
 k=i;lo=[hi,shift(hi,-((dow(hi)+6)%7)),hi.slice(0,7)+'-01',hi.slice(0,4)+'-01-01',first,lo||hi][k]
 if(k<4){const prev=d=>k<2?shift(d,-7):month(d,k===2?-1:-12);bl=prev(lo);bh=prev(hi)}
 else if(k===4)bl=bh=''
 if(lo<first)lo=first;if(bl<first)bl=bh=''
 load()
}
let confirmed=false,showAll=false
const scope=()=>({lo,hi,bl,bh,c,t,p,q,confirmed})
function strip(r){
 const unknown=label(r)==='네이버'&&hi<navStart
 const valid=compare&&!(label(r)==='네이버'&&bl<navStart)
 const headline=label(r)+'　'+(unknown?'미확보':money(r.a))
 return btn(headline+'<br><small>'+(valid?diff(delta(r),0,'원')+'　'+rate(r.a,r.y)+'　'+diff(r.n-r.m,0,'개소'):bl?'비교 근거 부족':'누적 실적')+'</small>','choose(types['+types.indexOf(label(r))+'])',t===label(r))
}
async function proof(){
 const o=scope(),rows=R.rows,group=await annual(o)
 if(JSON.stringify(o)!==JSON.stringify(scope()))return
 const cell=(v,a)=>money(v)+'<br><small>'+(a?fmt(100*v/a,2)+'%':'—')+'</small>'
 modal('분류 근거 · '+lo+' ~ '+hi,'<p>배송 당시 분류 표기와 참고 분류를 분리했습니다. 공식 기타로 확정할 원천 표시는 미확보입니다. 판매유형과 브랜드는 선택 센터·지역 내 전체 유형을 비교합니다.</p>'+table(['대상','배송금액',...basisNames], [...rows.filter(x=>x.label==='*'||x.label.startsWith('c')||x.label.startsWith('t')),...group,...rows.filter(x=>x.label.startsWith('b')&&x.n)].map(x=>[label(x)||'현재 선택',money(x.a),...x.proof.map((v,i)=>i===5?'근거 없음':cell(v,x.a))])))
}
async function load(){
 const n=++seq
 if(!lo||hi<lo||hi>end||lo<first||bl&&(bh<bl||bh>end||bl<first)||!!bl!==!!bh){alert('보관 기간과 날짜 순서를 확인하세요.');return}
 $('dlg').close();$('app').inert=true;$('status').textContent='실적 조회 중…'
 try{const data=await query(scope());if(seq!==n)return;R=data;compare=!R.rows[0].hold&&!!bl&&!(t==='네이버'&&bl<navStart);draw();$('status').textContent='사내 검토'}
 catch{$('app').textContent='자료 검증 실패 · 새로고침 후 다시 확인하세요.';$('status').textContent='조회 중단'}
 finally{if(seq===n)$('app').inert=false}
}
function modal(name,html){$('title').textContent=name;$('content').innerHTML=html;$('dlg').showModal();$('dlg').scrollTop=0;$('content').scrollTop=0}
function flip(){exact=!exact;const h=$('dlg').open?$('title').textContent:'';$('dlg').close();draw();if(h.startsWith('상세 실적'))sales();else if(h.startsWith('상세 분석'))details();else if(h.includes('과거 비교')||h.includes(hi))historyView(metricIndex,lastMode)}
function select(a,v,f){return '<select onchange="'+f+'">'+a.map(x=>'<option '+(x===v?'selected':'')+'>'+esc(x)+'</option>').join('')+'</select>'}
async function choose(x){
 t=x
 await load()
 if(x===types[3]&&R.reasons&&t===x)modal('기타·미분류 상세　'+lo+' ~ '+hi,table(['분류 근거','거래 사업장','배송금액'],R.reasons.map(([name,n,v],i)=>[audit41&&n?btn(name,'group41('+i+')'):name,n==null?'—':fmt(n),v==null?(name.startsWith('공식')?'미확인':'해당 내역 없음'):fmt(v)+'원']))+'<p>시험·특수 거래는 확인 후보입니다. 원장과 생산성에는 그대로 포함합니다. 고객 수는 사유 간 중복될 수 있습니다.</p>')
}
function go(i){if(q)return;q=p?label(R.rows[i]):'';if(!q)p=label(R.rows[i]);load()}
function back(){if(q)q='';else p='';load()}
function line(r){
 return label(r)+' '+(delta(r)>0?'증가 ':delta(r)<0?'감소 ':'변동 없음 ')+money(Math.abs(delta(r)))
}
function narrative(){
 const a=R.rows[0],z=sorted(get('z')),b=sorted(get('b').filter(r=>!r.hold&&!r.caution&&(r.n||r.m))),u=sorted(get('t')),h=sorted(get('c'))
 const swing=xs=>[xs[0]].filter(x=>x&&delta(x)>0).concat([xs.at(-1)].filter(x=>x&&delta(x)<0)).map(line).join(' · ')
 if(t==='네이버'&&hi<navStart)return ['해당 기간의 네이버 분류 자료 미확보','확보한 기간부터 조회할 수 있습니다.','']
 if(a.hold)return ["증감 판단 보류 · "+t,"참고 포함 차액 "+fmt(a.d)+"원 · 직접 대조 차액 "+fmt(a.dh)+"원","분류 근거에 따라 증감 방향이 달라집니다."]
 if(!compare)return [money(a.a)+' · 거래 '+fmt(a.n)+'개소', '조회 기간 중 실적이 가장 큰 대상은 '+(z[0]?label(z[0])+' '+money(z[0].a):'없음')+'입니다.','생산성 산정 대상 '+money(a.b)+' · 누적 '+fmt(a.v)+'호차']
 const now=values(a.a,a.b,a.v,a.s),old=values(a.y,a.yb,a.yv,a.ys)
 const move=(x,u)=>x?diff(x,0,u)+(x>0?' 늘고':' 줄고'):'변동 없고'
 const text=[money(a.a)+' '+rate(a.a,a.y)+'　호차는 '+move(a.v-a.yv,'호차')+' 착지는 '+(a.s===a.ys?'같습니다.':diff(a.s-a.ys,0,'착')+(a.s>a.ys?' 늘었습니다.':' 줄었습니다.')),
 (!t?swing(u)+'　':'')+(!t||t===types[0]?swing(b):t+' · 공통 거래처 '+diff(a.change,0,'원')),
 (q?'사업장 ':'권역 ')+swing(z)+(a.v&&a.yv?'　착지 생산성 '+fmt(old[1],2)+' → '+fmt(now[1],2)+'착':''),
 '우선 확인　'+(z.at(-1)&&delta(z.at(-1))<0?label(z.at(-1))+'의 공통 거래처 증감 '+diff(z.at(-1).change,0,'원')+' · 당기 미거래 '+(z.at(-1).m-z.at(-1).common)+'개소':'최대 거래처 비중 '+(a.a?fmt(100*a.max/a.a,2)+'%':'—')),
 '센터별 변화　'+swing(h),
 '거래 구성　공통 '+a.common+'개소 '+diff(a.change,0,'원')+' · 신규 관측 '+a.fresh+'개소 · 재개 '+a.ret+'개소 · 미거래 '+(a.m-a.common)+'개소',
 '금액 생산성　'+metric(old[2],2)+' → '+metric(now[2],2)+'　착지당 '+metric(old[3],3)+' → '+metric(now[3],3)]
 if(!t)for(const r of u.filter(r=>label(r)!=='네이버'||hi>=navStart))text.push(line(r)+' '+rate(r.a,r.y)+' · 거래 '+r.m+' → '+r.n+'개소 · 공통 거래처 '+diff(r.change,0,'원')+(delta(a)?' · 순증감 기여 '+fmt(100*delta(r)/delta(a),2)+'%':''))
 if(!p&&!t&&delta(a)>0){const top=z.filter(x=>delta(x)>0).slice(0,2);if(top.length)text.push(top.map(label).join('·')+' 합산 증가액은 '+money(top.reduce((s,x)=>s+delta(x),0))+'으로 전체 순증액의 '+fmt(100*top.reduce((s,x)=>s+delta(x),0)/delta(a),2)+'%입니다.')}
 if(a.a)text.push('거래 집중도　최대 거래처가 해당 실적의 '+fmt(a.max/a.a*100,2)+'%입니다.')
 if(!t||t===types[0]){const byStore=b.slice().sort((x,y)=>(y.n-y.m)-(x.n-x.m))[0];if(byStore&&byStore.n>byStore.m)text.push('거래처 순증 최대　'+label(byStore)+' '+(byStore.n-byStore.m)+'개소');const x=b.filter(r=>r.n>r.m&&delta(r)<0);if(x.length)text.push('거래처 증가에도 금액 감소　'+x.map(label).join(', '))}
 if(hi>=navStart&&(t==='네이버'||!t)){const n=get('t')[2];text.push('네이버 거래 변화　신규 관측 '+n.fresh+'개소 · 재개 '+n.ret+'개소 · 양 기간 거래 '+n.common+'개소. 공통 거래처 외 순변화 '+diff(delta(n)-n.change,0,'원')+'입니다.')}
 return text.filter(x=>x.trim())
}
const note='생산성은 일자·센터·확정호차별 고유 고객을 한 착으로 계산합니다. 간선·픽업·택배·미배정 등은 생산성에서 제외합니다. 유형별 호차는 참여 호차입니다. 첫 관측은 보유 분류 기준이며 미거래는 폐점이 아닙니다. 배송일이 2일 이상이면 반복 배송입니다. 실적일 평균은 선택 실적 발생일 기준이며 별도 영업 달력은 미확보입니다. 당일만 보기에서는 참고 거래를 기타·미분류에 보존합니다. 별도 주문번호·시각이 없어 추가발주는 산정하지 않습니다.'
function details(){if(R.ai)return modal('뚜비 · 기술 확인 / 관리자 미승인',R.ai.map(x=>'<h3>'+esc(x.topic)+'</h3>'+x.lines.map(l=>'<p>'+esc(l.text)+'</p>').join('')+'<p>검토 의견 · '+esc(x.review)+'</p>').join(''));modal('상세 분석 · 검산자료 해설',narrative().map(x=>'<p class="paragraph">'+x+'</p>').join('')+stats(get('c'))+table(['센터','이전 착지 생산성','현재 착지 생산성','이전 금액 생산성','현재 금액 생산성'],get('c').map(x=>[label(x),metric(ratio(x.ys,x.yv),1),metric(ratio(x.s,x.v),1),metric(ratio(x.yb,x.yv),2),metric(ratio(x.b,x.v),2)]))+'<p>'+note+'</p>')}
function stats(rows){return table(['대상','배송금액','대상금액','호차','착지','착지 생산성','배송금액 생산성','착지당'],rows.map(r=>[label(r),money(r.a),money(r.b),fmt(r.v),fmt(r.s),...values(r.a,r.b,r.v,r.s).slice(1).map((x,i)=>metric(x,i+1))]))}
function draw(){
 document.body.className=zoom?'expand':''
 if(t==='네이버'&&hi<navStart){
 $('app').innerHTML='<section class="box panel"><h2>네이버 · '+lo+' ~ '+hi+'</h2><p>이 기간은 네이버 분류 자료가 없습니다. 확인 범위는 '+navStart+' ~ '+end+'입니다.</p>'+btn('전체 판매유형으로 복귀','choose(String())')+btn('최근 주간 보기','hi=end;period(1)',true)+'</section>'
 return
 }
 const a=R.rows[0],now=values(a.a,a.b,a.v,a.s),old=values(a.y,a.yb,a.yv,a.ys),story=narrative()

 const dt=(id,val)=>'<input id="'+id+'" type=date min="'+first+'" max="'+end+'" value="'+val+'">'
 $('app').innerHTML='<div class=top><h1>배송·생산성 리포트</h1>'+select(['3센터 전체',...centers],c||'3센터 전체','c=this.selectedIndex?this.value:undefined;c=c||String();load()')+select(['전체 판매유형',...types,...brands],t||'전체 판매유형','choose(this.selectedIndex?this.value:String())')+'<div class=push></div><div class=tabs>'+periods.map((x,i)=>btn(x,'period('+i+')',k===i)).join('')+'</div>'+btn(exact?'단위 축약':'원 단위','flip()')+btn('Excel ↓','excel()')+btn('인쇄 · PDF','print()',true)+'</div>'+
 '<div class="row range">'+(k===5?dt('start',lo)+' ~ ':lo+' ~ ')+dt('end',hi)+(k===5?'　비교 '+dt('prev',bl)+' ~ '+dt('until',bh):a.hold?'　판단 보류 · 비교 '+bl+' ~ '+bh:compare?'　비교 '+bl+' ~ '+bh:'　보유 기간 합계')+btn('조회','applyRange()')+(lo<navStart?'<small>네이버 분류 확인 '+navStart+' 이후</small>':'')+(audit41?btn('3개년 마감 · 네이버 재배송','review41()'):'')+btn('참고분 '+money(a.f)+' · 근거 ↗','proof()')+btn(confirmed?'당일만 · 참고 포함으로':'참고 포함 · 당일만 보기','confirmed=!confirmed;load()')+'</div>'+
 '<div class=kpis>'+metrics.map((x,i)=>'<article class="box metric" role=button tabindex=0 onclick="historyView('+i+')" onkeydown="if(event.keyCode===13)this.click()"><h3>'+x+'</h3><div class=big>'+metric(now[i],i)+'</div><div class=row>'+(compare&&now[i]!=null&&old[i]!=null?rate(now[i],old[i])+'<small>이전 '+metric(old[i],i)+'</small>':'<small>기간 합산 기준</small>')+'</div></article>').join('')+'</div>'+
 '<div class=meta>'+['투입 호차 '+fmt(a.v)+'호차','추정 착지 '+fmt(a.s)+'착','거래 사업장 '+fmt(a.n)+'개소','실적일 '+a.days+'일','실적일 평균 '+money(a.days?Math.round(a.a/a.days):null)].join('<i></i>')+'</div>'+
 '<section class="brief box"><div class=tag>✦ 종합 분석<br><small>검산자료 해설</small></div><div class=insight><h2>'+story[0]+'</h2><p>'+story.slice(1,3).join('<br>')+(get('b').some(x=>x.hold)&&!t?'<br><strong>증감 판단 보류　'+get('b').filter(x=>x.hold).slice(0,3).map(label).join(' · ')+(get('b').filter(x=>x.hold).length>3?' 외 '+(get('b').filter(x=>x.hold).length-3)+'개':'')+'</strong>':'')+'</p></div>'+btn(R.ai?'뚜비 검토 ↗':'상세 분석 ↗','details()')+'</section>'+
 '<div class="row strip box">'+get('t').map(strip).join('')+btn('상세 실적 ↗','sales()')+'</div>'+
 '<div class=lower><section class="panel box"><div class=row><h2>'+[p||'전국 시도',q].filter(Boolean).join(' › ')+' 실적</h2><div class=push></div>'+(p?btn('← 이전','back()')+btn('전국','p=q=String();load()'):'')+btn(zoom?'↙ 기본 보기':'↗ 지도 확대','zoom=!zoom;draw()')+'</div><svg class=map viewBox="0 0 700 340"></svg><div class=legend><span class=up>▲ 증가</span><span class=down>▼ 감소</span><span class=fresh>● 첫 관측</span><span class=again>◆ 거래 재개</span> 회색 · 표시 외</div><small>'+(q?'현 등록 위치 참고 · 원은 검증, 사각형은 주소 대표 · 배송 당시 좌표 미확정':'배송 당시 행정구역 · 좌표 미확보 실적 포함')+'</small></section><section class="panel box"><div class=row><h2>'+(q?'사업장':p?'시군구':'시도')+'별 비교</h2><div class=push></div>'+['증가순','감소순','금액순'].map((x,i)=>btn(x,'sort='+i+';draw()',sort===i)).join('')+'</div><div class=list id=regionBox></div><div class=focus>'+(story[3]||story[2])+'</div></section></div>'+
 (audit41&&!t&&!confirmed&&a.a?'<p>판매유형 분류 '+fmt(100*(a.h+a.f)/a.a,2)+'%　·　원천 및 당일 대조 '+fmt(100*a.h/a.a,2)+'%　·　등록 참고 '+fmt(100*a.proof[3]/a.a,2)+'%　·　타일자 참고 '+fmt(100*a.proof[4]/a.a,2)+'%　·　미분류 '+money(a.a-a.h-a.f)+'</p>':'')+'<details><summary>산정 기준 · 거래처 구성 · 센터별 실적</summary><p>'+note+'</p><p>당일 대조 '+money(a.h)+' · 참고 재분류 '+money(a.f)+' · 기타 '+money(a.a-a.h-a.f)+' · 유형 간 거래처 중복 가능</p>'+stats(get('c'))+'</details>'
 regions()
}
function applyRange(){hi=$('end').value;if(!hi)return;if(k===5){lo=$('start').value;bl=$('prev').value;bh=$('until').value;load()}else period(k)}
function regions(){
 const rows=get('z').sort((a,b)=>[delta(b)-delta(a),delta(a)-delta(b),b.a-a.a][sort])
 const list=rows.map(x=>({...x,r:label(x),b:delta(x)}))
 $('regionBox').innerHTML=table([q?'사업장':'권역','배송금액',compare?'증감액':'사업장','증감률','개소'],rows.map((x,i)=>[btn((q?'#':'')+label(x),'pick('+i+')'),money(x.a),compare?diff(delta(x),0,'원'):fmt(x.n),compare?(state(x)||rate(x.a,x.y)):'—',x.n]))
 window.pick=i=>{const r=rows[i];if(!q)go(R.rows.indexOf(r));else modal('사업장 #'+label(r),stats([r])+'<p>이전 '+money(r.y)+' · 실적 '+r.days+'일 · '+(r.xy?r.xy[2]?'주소 대표':'등록 검증':'위치 미연결')+'</p>')}
 const map=document.querySelector('.map')
 if(q){
 const xy=list.filter(x=>x.xy),rings=(R.shape||[]).flat(),points=[...rings.flat(),...xy.map(x=>x.xy)],ax=points.map(x=>x[0]),ay=points.map(x=>x[1]),lx=Math.min(...ax),ly=Math.min(...ay),w=Math.max(.002,Math.max(...ax)-lx),h=Math.max(.002,Math.max(...ay)-ly),scale=Math.min(630/(.8*w),292/h),X=a=>350+(a-lx-w/2)*scale*.8,Y=b=>170-(b-ly-h/2)*scale
 const paths=rings.map(poly=>'<path d="M'+poly.map(([a,b])=>X(a)+','+Y(b)).join('L')+'Z" fill="#e1eff8" stroke="#87a8bd"/>').join('')
 map.innerHTML=xy.length?paths+xy.map(x=>{let [a,b,r]=x.xy;return '<g data-name="'+x.r+'" transform="translate('+X(a)+' '+Y(b)+')" fill="'+color(x)+'" stroke="white"><title>#'+x.r+' '+plain(x.a)+'</title>'+(r?'<rect x="-6" y="-6" width="12" height="12"/>':'<circle r="7"/>')+'</g>'}).join(''):'<text x="245" y="160">현재 등록 좌표 연결 없음</text>'
 }else if(p)drawDistrict(p,list);else drawCountry(list)
 map.querySelectorAll('[data-name]').forEach(el=>{el.onclick=()=>window.pick(list.findIndex(x=>x.r===el.dataset.name))})
}
async function alternate(which){
 const earlier=n=>which===0?shift(n,-7):month(n,which===1?-1:-12)
 if(earlier(lo)<first||earlier(hi)>=lo){alert('현재 조회 기간보다 앞선 비교 구간을 직접 선택하세요.');return}
 bl=earlier(lo);bh=earlier(hi);k=5;await load();sales()
}
function sales(){
 const all=get('b'),a=all.filter(r=>showAll||r.n||r.m),max=Math.max(1,...a.flatMap(x=>[x.a,x.y])),f=get('t')[0]
 const growth=x=>x.y?delta(x)/x.y:null
 a.sort((u,v)=>{if(brandSort&&(u.hold||v.hold))return Number(!!u.hold)-Number(!!v.hold);const x=growth(u),y=growth(v);return [-u.a+v.a,delta(v)-delta(u),delta(u)-delta(v),x==null||y==null?(x==null)-(y==null):y-x,x==null||y==null?(x==null)-(y==null):x-y,(v.n-v.m)-(u.n-u.m)][brandSort]})
 const line=r=>[btn(label(r),'choose(R.rows['+R.rows.indexOf(r)+'].label.slice(1))'),compare?money(r.y):'—',money(r.a),r.caution?'거래 검토':r.hold?'판단 보류':compare?diff(delta(r)):'—',r.hold||r.caution?'—':compare?rate(r.a,r.y):'—',fmt(r.n),compare?diff(r.n-r.m):'—',money(r.n?Math.round(r.a/r.n):null)]
 modal('상세 실적 · '+lo+' ~ '+hi,'<div class=hnav><small>비교 '+(bl?bl+' ~ '+bh:'없음')+' · 참고 분류 포함</small>'+['전주','전월','전년'].map((v,i)=>btn(v+' 동기간','alternate('+i+')')).join('')+'</div>'+(all.some(x=>x.hold)?'<p><strong>분류 근거에 따라 방향이 달라 증감 판정을 보류합니다.</strong></p>'+table(['브랜드','이전 직접','현재 직접','직접 차액','이전 참고 포함','현재 참고 포함','포함 차액'],all.filter(r=>r.hold).map(r=>[label(r),...[r.prior,r.h,r.dh,r.y,r.a,r.d].map(v=>fmt(v)+'원')])):'')+table(['판매유형','이전','현재','증감액','증감률','개소','순증','사업장당'],get('t').map(r=>label(r)==='네이버'&&hi<navStart?['네이버','미확보',...Array(6).fill('—')]:line(r)))+
 '<div class=hnav><h3>당기 거래 '+all.filter(x=>x.n).length+'개 · 사전 '+all.length+'개 '+btn(showAll?'거래만':'사전 전체','showAll=!showAll;sales()')+'　<small>회색 이전 · 청록 현재</small></h3>'+select(['배송금액순','증가액순','감소액순','증가율순','감소율순','거래처 증가순'],['배송금액순','증가액순','감소액순','증가율순','감소율순','거래처 증가순'][brandSort],'brandSort=this.selectedIndex;sales()')+'</div>'+
 table(['브랜드','금액 비교','이전','현재','증감액','증감률','개소','순증','평균','비중','순증 기여'],a.map(r=>{const v=line(r);v.splice(1,0,'<div style="width:125px"><div style="background:#b2c4d8;height:7px;width:'+r.y/max*100+'%"></div><div style="margin-top:3px;background:#038780;height:7px;width:'+r.a/max*100+'%"></div></div>');return [...v,f.a?fmt(100*r.a/f.a,2)+'%':'—',compare&&!r.hold&&!r.caution&&delta(f)?fmt(delta(r)*100/delta(f),2)+'%':'—']}))+
 '<details><summary>거래처 산정</summary>'+note+'</details>')
}
let metricIndex=0,lastMode=0
async function historyView(i,mode=k<4?[0,2,3,4][k]:4){
 metricIndex=i;lastMode=mode
 modal(metrics[i]+' · 과거 비교','기간별 실적 조회 중…')
 const ranges=[],week=shift(hi,-((dow(hi)+6)%7)),mon=hi.slice(0,7)+'-01'
 const add=(a,b,name)=>{if(a>=first&&b<=end&&b>=a)ranges.push([a,b,name||a+' ~ '+b])}
 if(mode<2){for(let j=mode?3:6;j>=0;j--){let d=shift(hi,-j*(mode?7:1));add(d,d,d+' ('+'일월화수목금토'[dow(d)]+')')}}
 else if(mode===2||mode===5||mode===6){for(let j=mode===5?4:mode===6?11:7;j>=0;j--){if(mode===5&&!j)continue;add(shift(week,-7*j),j?shift(week,6-7*j):hi)}}
 else if(mode===3||mode===8){for(let j=mode===8?12:11;j>=0;j--){if(mode===8&&!j)continue;add(month(mon,-j),j?shift(month(mon,1-j),-1):hi)}}
 else for(let y=+first.slice(0,4);y<=+hi.slice(0,4);y++){const offset=(y-Number(hi.slice(0,4)))*12;add(mode===7?month(mon,offset):y+'-01-01',mode===9&&offset?y+'-12-31':month(hi,offset))}
 const working=c?calendar[c]:calendar.all;const prev=working.filter(d=>d<hi).at(-1)
 const options=k===0?[[shift(hi,-1),'전일'],[prev,'직전 영업일'],[shift(hi,-7),'전주 동일 요일']]:[]
 const refs=options.filter(([d])=>d&&d>=first).map(([d,n])=>[d,d,n+' '+d])
 if(k===1&&shift(week,-7)>=first)refs.push([shift(week,-7),shift(hi,-7),'전주 동기간'])
 if(k===2)for(const j of [-1,-12])if(month(mon,j)>=first)refs.push([month(mon,j),month(hi,j),j===-1?'전월 동기간':'전년 동월 동기간'])
 if(k===5&&bl)refs.push([bl,bh,'직접 비교 '+bl+' ~ '+bh])
 const begin=[...ranges,...refs].map(x=>x[0]).sort()[0]||hi
 const series=await trend({...scope(),lo:begin,hi:bh>hi?bh:hi,bl:'',bh:''})
 const calc=([a,b,n])=>{
 const ds=Object.entries(series).filter(([d])=>d>=a&&d<=b),total=ds.reduce((z,[,v])=>z.map((s,i)=>s+v[i]),[0,0,0,0]),[am,as,v,s]=total,N=ds.filter(([,x])=>x[0]||x[2]).length,sun=a===b&&!dow(a)
 const off=sun&&!working.includes(a)
 if(t==='네이버'&&b<navStart)return [n,'분류 미확보',...Array(6).fill('—')]
 return [sun?'<b class=up>'+n+(off?' 휴무':' 휴무 예정 · 예외 배송')+'</b>':n,...(off||!N?[off?'휴무':'무배차 / 실적 없음',...Array(6).fill('—')]:[money(am),fmt(v),fmt(s),...values(...total).slice(1).map((x,j)=>metric(x,j+1)),N+'일 · '+money(Math.round(am/N))])]
 }
 if(mode===2||mode===6){const weekRef=shift(hi,-7);if(weekRef>=begin&&weekRef>=first&&k!==1)refs.push([shift(week,-7),weekRef,'전주 동기간'])}
 const headings=['기간','총 배송금액','호차','착지','착지 생산성','금액 생산성','착지당','실적일 · 일평균']
 const rows=ranges.map(calc)
 const metricTotal=([a,b])=>values(...Object.entries(series).filter(([d])=>d>=a&&d<=b).reduce((z,[,v])=>z.map((s,i)=>s+v[i]),[0,0,0,0]))[i]
 const current=values(R.rows[0].a,R.rows[0].b,R.rows[0].v,R.rows[0].s)[i]
 const reference=refs.map(r=>{const prev=metricTotal(r);return [...calc(r),!R.rows[0].hold&&prev&&current!=null?rate(current,prev):'—']})
 modal(metrics[i]+' · '+hi,'<div class=hnav>'+['최근 7일','동일 요일','8주','12개월','연도 동기간','마감 4주','12주','동일 월','마감 월','연간'].map((x,j)=>btn(x,'historyView('+i+','+j+')',mode===j)).join('')+'</div><div class=history data-focus="'+i+'">'+table(headings,rows)+(refs.length?'<h3>비교 기준</h3>'+table([...headings,'선택 실적 증감률'],reference):'')+'</div><p>'+note+'</p>'+stats(get('c')))
 document.querySelectorAll('.history tr').forEach(tr=>tr.children[[1,4,5,6][i]].style.background='#e3f5f3')
}
function excel(){if(t==='네이버'&&hi<navStart){alert('선택 기간에는 네이버 분류 자료가 없습니다.');return}saveBook(scope()).then(bytes=>{const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([Uint8Array.from(atob(bytes),c=>c.charCodeAt(0))]));a.download='관리자_'+hi+'.xlsx';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),3000)})}
period(1)


async function review41(){
 const {annual,cohorts}=await overview41()
 modal('마감 3개년 및 당해 진행 실적 · 전체 판매유형',table(['연도','센터','배송금액','호차당 착지','호차당 금액','원천·당일','참고','미분류','시험·특수 검토'],annual.filter(x=>x[1]===(c||'전체')).map(x=>[x[0]+(x[0]===end.slice(0,4)?' 진행':' 마감'),x[1],money(x[2]),fmt(x[8],2),money(x[9]),...x.slice(13,16).map(v=>money(v)),money(x[17]+x[18])]))+'<p>센터 전체 권역 · '+end+'까지. 시험·특수 거래는 기존 금액에 포함됩니다. 과거 소속은 참고 분류입니다.</p><h3>네이버 재배송 · 전체 센터 · '+cohorts.naverObservation+' ~ '+cohorts.through+'</h3>'+table(['첫 배송 이후','관찰 충족','관찰 미충족','재배송','재배송률'],cohorts.cohorts.네이버.map(x=>[x.days+'일',x.denominator,x.insufficient,x.returned,x.denominator?fmt(x.returned*100/x.denominator,2)+'%':'—'])))
}
async function group41(i){
 const rows=await residual41({lo,hi,c,t,p,q,confirmed},i)
 modal(R.reasons[i][0]+' · '+lo+' ~ '+hi,table(['비식별 사업장','배송금액'],rows.map(([id,v])=>[id,fmt(v)+'원'])))
}
