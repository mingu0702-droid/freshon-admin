import {fixedDeliveryWeekdays} from './fixed-delivery-weekdays.mjs';

const names=['브랜드별 종합현황','권역별 분포현황','전체 사업장 상세목록','호차별 프랜차이즈 배송현황','브랜드별 월간 실적현황','신규·이탈 사업장 현황'];
const labels={osan:'오산',yeongnam:'영남',honam:'호남'};
const dateAt=ms=>new Date(ms).toISOString().slice(0,10);
const kst=()=>new Date(Date.now()+32400000).toISOString().slice(0,19).replace('T',' ');
const day=86400000;
function group(items,key){
  const m=new Map();
  for(const item of items){
    const k=key(item);
    if(!m.has(k))m.set(k,[]);
    m.get(k).push(item);
  }
  return m;
}
const order=(a,b)=>b[1].length-a[1].length||a[0].localeCompare(b[0],'ko');
const uniq=(items,key)=>new Set(items.map(key).filter(Boolean)).size;
const count=(items,key)=>items.filter(key).length;
const sum=(items,key)=>items.length&&items.every(i=>Number.isFinite(i.stats?.[key]))?items.reduce((s,i)=>s+i.stats[key],0):null;
// Archived evidence is partial. An absent event does not establish a verified zero.
function confirmedDays(items,key,month){
  let total=0;
  for(const {stats} of items){
    const n=month?stats?.[key]?.[month]:stats?.[key];
    if(Number.isSafeInteger(n)&&n>0)total+=n;
  }
  return total||null;
}
const ratio=(x,y)=>Number.isFinite(x)&&y?x/y:null;
const district=e=>e.district?.label||'미분류';
const province=e=>e.province?.label||'미분류';
const route=e=>e.vehicle?JSON.stringify([e.center,e.vehicle]):'';
const centerOf=row=>labels[row.baseVehicleGroup]||labels[row.raw?.centerGroup]||labels[row.centerGroup]||row.centerName||'미분류';
function project(row={}){
  const schedule=fixedDeliveryWeekdays(row);
  return {center:centerOf(row),vehicle:row.baseVehicleState==='VERIFIED_MASTER'&&row.baseVehicleSource==='FIXED_DISPATCH_PRIMARY'?String(row.baseVehicle??''):'',
    days:schedule.days.join(' ')+(schedule.status==='PARTIAL'?' (일부 확인)':''),name:row.customerName,
    postal:String(row.postalCode||row.raw?.postalCode||row.zipCode||''),address:row.address,detail:row.detailAddress,
    legal:row.legalDongName,driver:row.currentDriverName};
}
function select(context,scope){
  const {entries,selection,province:p,district:d,asOf,allRows}=context;
  const allowed=e=>(scope==='all'||!selection||selection.has(e.brand))&&
    (scope!=='current'||((!p||e.province?.label===p)&&(!d||e.district?.label===d)));
  const unique=new Map(),routes=new Map();
  for(const e of entries)if(e.code&&e.brand&&!unique.has(e.code))unique.set(e.code,e);
  const totals=new Map();
  const records=[];
  for(const e of unique.values()){
    totals.set(e.brand,(totals.get(e.brand)||0)+1);
    if(allowed(e))records.push({...project(e.row),code:String(e.code),brand:e.brand,located:e.located,latest:e.latest,
      province:e.province?.label,district:e.district?.label,stats:e.stats});
  }
  for(const row of allRows||[]){
    if(!row.customerCode||row.virtual||row.deliveryOnly||row.raw?.deliveryOnly||row.customerRegistryStatus==='DELETED')continue;
    const key=route(project(row));
    if(!key)continue;
    if(!routes.has(key))routes.set(key,new Set());
    routes.get(key).add(row.customerCode);
  }
  const region=scope==='current'&&(d||p)||'전국';
  const brands=scope==='all'||!selection?'전체 브랜드':[...selection].join(', ')||'선택 없음';
  return {records,asOf,region,brands,totals,routeCounts:new Map([...routes].map(([k,v])=>[k,v.size])),download:kst()};
}
function tables({records:r,asOf,totals,routeCounts},sheets){
  const byBrand=[...group(r,e=>e.brand)].sort(order);
  const tables=[];
  const add=(id,headers,rows,note,footer)=>tables.push({name:names[id-1],headers:headers.split('|'),rows,note,footer});
  const centerCounts=items=>['오산','영남','호남'].map(k=>count(items,e=>e.center===k));
  const other=e=>!['오산','영남','호남'].includes(e.center);
  const total90=sum(r,'amount90');
  // Only the verified Osan WMS snapshot for the export date is comparable.
  const hasWms=e=>e.stats?.wmsDate===asOf&&Number.isSafeInteger(e.stats.wmsAmount);
  const wmsSummary=items=>{
    const matched=items.filter(hasWms);
    return matched.length?[matched.length,sum(matched,'wmsAmount')]:[null,null];
  };
  const wmsLabel=asOf+' 오산 WMS 확정배차 금액(원)';
  const wmsNote=r.some(hasWms)?'오산 WMS는 기준일 확인분만 합산하며 발주금액·회계 매출과 다릅니다.':'기준일 오산 WMS 연결 자료가 없습니다.';
  const summary=(items)=>[items.length,...centerCounts(items),count(items,other),uniq(items,route),sum(items,'amount30'),sum(items,'amount60'),sum(items,'amount90'),
    sum(items,'dispatch90'),ratio(sum(items,'amount90'),items.length),sum(items,'newCount'),ratio(sum(items,'amount90'),total90),
    count(items,e=>e.located),count(items,e=>e.district),sum(items,'dispatch30'),sum(items,'dispatch60'),
    confirmedDays(items,'orderDays90'),confirmedDays(items,'delivered90'),count(items,e=>e.stats?.orderDays90>0)||null,count(items,e=>e.stats?.delivered90>0)||null,...wmsSummary(items)];
  if(sheets.includes(1))add(1,'순위|브랜드명|전체 사업장|오산|영남|호남|기타·미분류|담당 기준호차 수|30일 발주금액|60일 발주금액|90일 발주금액|90일 확정배차 일수|사업장당 90일 평균발주금액|운영 범위 편입|선택 범위 발주금액 비중|지도 표시 가능|시군구 분류 가능|30일 확정배차 일수|60일 확정배차 일수|발주 확인 일수 합계(부분)|배송완료 확인 일수 합계(부분)|발주 확인 매장 수(부분)|배송완료 확인 매장 수(부분)|오산 WMS 확인 매장 수|'+wmsLabel,
    byBrand.map(([k,items],i)=>[i+1,k,...summary(items)]),'발주·배송완료는 보관일 기준입니다. 발주금액 원장이 없으면 금액·평균·비중은 공란입니다. '+wmsNote, [null,'합계',...summary(r)]);
  if(sheets.includes(2)){
    const areas=[];
    for(const [p,prov] of group(r,e=>e.province||'미분류')){
      for(const [d,items] of [['시도 소계',prov],...group(prov,e=>e.district||'미분류')]){
        for(const [brand,part] of [...group(items,e=>e.brand)].sort(order)){
          areas.push([brand,p,d,part.length,[...new Set(part.map(x=>x.center))].join(', '),uniq(part,route),sum(part,'amount30'),sum(part,'amount90'),
            confirmedDays(part,'delivered90'),ratio(part.length,items.length),ratio(part.length,totals.get(brand)),count(part,e=>e.located),d==='시도 소계'?'광역':'상세',sum(part,'dispatch90'),confirmedDays(part,'orderDays90')]);
        }
      }
    }
    add(2,'브랜드명|시도|시군구|사업장 수|담당 센터|기준호차 수|30일 발주금액|90일 발주금액|배송완료 확인 일수(부분)|권역 내 선택 브랜드 비중|브랜드 전국 대비 비중|지도 표시 가능|집계 단위|90일 확정배차 일수|발주 확인 일수(부분)',
      areas,'광역과 상세는 같은 사업장입니다. 필터에서 한 단위만 선택하세요. 전국 대비 비중은 해당 브랜드 전국 기준입니다.',
      ['상세 합계',null,null,r.length,null,uniq(r,route),sum(r,'amount30'),total90,confirmedDays(r,'delivered90'),null,null,count(r,e=>e.located),null,sum(r,'dispatch90'),confirmedDays(r,'orderDays90')]);
  }
  if(sheets.includes(3))add(3,'브랜드명|매장명|고객코드|운영 상태|운영 범위 편입|담당 센터|기준호차|현재 담당 기사|배송요일|최근 실제 배송호차|최근 배송완료 확인일|30일 배송완료 확인 일수(부분)|60일 배송완료 확인 일수(부분)|90일 배송완료 확인 일수(부분)|시도|시군구|법정 읍면동|우편번호|기본주소|상세주소|최근 발주 확인일|최근 발주금액|30일 발주금액|60일 발주금액|90일 발주금액|90일 발주 확인 일수(부분)|발주일 평균금액|달력 일평균금액|전월 대비 증감액|전월 대비 증감률|최근 확정배차일|90일 확정배차 일수|지도 표시 가능|30일 확정배차 일수|60일 확정배차 일수|오산 WMS 기준일|오산 WMS 확정배차 금액(원)',
    byBrand.flatMap(([,items])=>items.map(e=>{
      const s=e.stats||{};
      return [e.brand,e.name,e.code,'90일 확정배차',s.entryType,e.center,e.vehicle,e.driver,e.days,s.lastDeliveredVehicle,s.lastDelivery,s.delivered30,s.delivered60,s.delivered90,
        e.province||'미분류',e.district||'미분류',e.legal,e.postal,e.address,e.detail,s.lastOrder,s.lastAmount,s.amount30,s.amount60,s.amount90,s.orderDays90,
        s.orderCoverageComplete===true?ratio(s.amount90,s.orderDays90):null,ratio(s.amount90,90),s.delta,s.deltaRate,e.latest,s.dispatch90,e.located?'예':'아니요',s.dispatch30,s.dispatch60,hasWms(e)?s.wmsDate:null,hasWms(e)?s.wmsAmount:null];
    })),'발주 확인일은 주문이 확인된 조회 기준일이며 주문 생성일과 다를 수 있습니다. 배송완료는 보관분 기준이며 공란은 0이 아닙니다. '+wmsNote);
  if(sheets.includes(4)){
    const rows=[];
    for(const [key,items] of group(r,e=>JSON.stringify([e.center,e.vehicle]))){
      for(const [brand,part] of [...group(items,e=>e.brand)].sort(order)){
        const total=routeCounts.get(key);
        rows.push([part[0].center,part[0].vehicle,part[0].driver,brand,part.length,total,ratio(part.length,total),sum(part,'amount30'),sum(part,'amount90'),
          null,null,null,[...new Set(part.map(e=>e.days).filter(Boolean))].join(' / '),part[0].vehicle?'기준호차 등록':'미분류']);
      }
    }
    add(4,'담당 센터|기준호차|현재 담당 기사|브랜드명|사업장 수|해당 호차 전체 사업장 수|호차 내 브랜드 비중|30일 발주금액|90일 발주금액|90일 실제 배송 착수|실제 운행일수|운행일당 평균 배송 착수|배송요일|배정 상태',
      rows,'현재 담당 기준으로 집계합니다. 과거 실제 운행 원장이 연결되지 않은 경우 착수와 운행일은 공란입니다.', ['합계',null,null,null,r.length]);
  }
  if(sheets.includes(5)){
    const monthly=[];
    const start=dateAt(Date.parse(asOf)-89*day);
    for(let month=start.slice(0,7);month<=asOf.slice(0,7);month=dateAt(Date.parse(month+'-01')+32*day).slice(0,7)){
      const last=dateAt(Date.parse(dateAt(Date.parse(month+'-01')+32*day).slice(0,7)+'-01')-day);
      for(const [brand,items] of byBrand){
        const counts=count(items,e=>e.latest?.startsWith(month));
        const verified=items.every(e=>e.stats?.months);
        const days=e=>e.stats.months[month]||0;
        monthly.push([month,brand,verified?count(items,days):null,null,confirmedDays(items,'orderMonths',month),verified?items.reduce((n,e)=>n+days(e),0):null,null,null,null,null,null,month+'-01'<start?'일부 기간':last>asOf?'기준일 누적':'기간 내',counts,confirmedDays(items,'deliveryMonths',month)]);
      }
    }
    add(5,'기준월|브랜드명|현재 범위 내 월 배차 사업장 수|총발주금액|발주 확인 일수(부분)|확정배차 일수 합계|사업장당 평균발주금액|전월 대비 증감액|전월 대비 증감률|운영 범위 편입|운영 범위 이탈|달력 범위|최종 확정배차월 기준 사업장 수|배송완료 확인 일수(부분)',
      monthly,'일수는 매장별 하루 한 번입니다. 발주·배송완료는 보관분만 반영합니다. 월별 금액 및 편입·이탈은 월별 원장 비교가 필요합니다.');
  }
  if(sheets.includes(6)){
    const changes=r.filter(e=>e.stats?.entryType&&e.stats?.entryDate);
    const status=changes.length?'비교로 확인한 편입만 표시합니다. 신규 개업 여부와 다르며 이탈은 폐점이 아닙니다.':'표시할 편입 내역이 없습니다. 이전 90일과 대조할 수 없는 경우도 있으므로 변동 0건을 뜻하지 않습니다.';
    add(6,'브랜드명|고객코드|매장명|담당 센터|기준호차|주소|구분|최초 배송완료 확인일|최근 배송완료 확인일|편입일|이탈일|최근 발주금액|90일 발주금액',
      changes.map(e=>[e.brand,e.code,e.name,e.center,e.vehicle,e.address,e.stats.entryType,e.stats.firstDelivery,e.stats.lastDelivery,e.stats.entryDate,null,e.stats.lastAmount,e.stats.amount90]),
      status+' 현재 목록만으로 과거 이탈을 판정하지 않습니다.');
  }
  return tables;
}

// Inline strings prevent spreadsheet formulas and preserve customer and postal codes.
const enc=new TextEncoder();
const x=s=>String(s).replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g,'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const xml='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const ns='http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const rel='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const type='application/vnd.openxmlformats-officedocument.spreadsheetml.';
const col=i=>(i>=26?col(Math.floor(i/26)-1):'')+String.fromCharCode(65+i%26);
const styles=xml+'<styleSheet xmlns="'+ns+'"><fonts count="2"><font><sz val="10"/><name val="맑은 고딕"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="맑은 고딕"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF1B405E"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="4">'+
  [0,0,3,10].map((fmt,i)=>'<xf numFmtId="'+fmt+'" fontId="'+(i===1?1:0)+'" fillId="'+(i===1?2:0)+'" borderId="0" xfId="0" applyNumberFormat="1" applyFill="1" applyFont="1"><alignment vertical="center"/></xf>').join('')+
  '</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';
function worksheet({name,headers:h,rows,note,footer},c){
  const end=col(h.length-1);
  const sheetRow=(a,n,style=0)=>'<row r="'+n+'">'+a.map((v,i)=>{
    if(v==null||v==='')return '';
    const id=col(i)+n;
    if(Number.isFinite(v))return '<c r="'+id+'" s="'+(/비중|증감률/.test(h[i])?3:2)+'"><v>'+v+'</v></c>';
    return '<c r="'+id+'" s="'+style+'" t="inlineStr"><is><t xml:space="preserve">'+x(v)+'</t></is></c>';
  }).join('')+'</row>';
  const columns=h.map((t,i)=>'<col min="'+(i+1)+'" max="'+(i+1)+'" width="'+Math.max(/주소/.test(t)?55:/명|요일/.test(t)?28:17,t.length*2+4)+'" customWidth="1"/>').join('');
  return xml+'<worksheet xmlns="'+ns+'"><sheetViews><sheetView workbookViewId="0"><pane ySplit="4" topLeftCell="A5" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="20"/><cols>'+columns+'</cols><sheetData>'+
    sheetRow([name+'    •    '+c.region+'    /    '+c.brands],1,1)+
    sheetRow([dateAt(Date.parse(c.asOf)-89*day)+' ~ '+c.asOf+'    |    다운로드 '+c.download+' KST    |    공란은 자료 미제공 또는 확인 불가'],2)+
    sheetRow([note],3)+sheetRow(h,4,1)+rows.map((r,i)=>sheetRow(r,i+5)).join('')+(footer?sheetRow(footer,rows.length+5,1):'')+
    '</sheetData><autoFilter ref="A4:'+end+(rows.length+4)+'"/><mergeCells count="3">'+[1,2,3].map(n=>'<mergeCell ref="A'+n+':'+end+n+'"/>').join('')+'</mergeCells></worksheet>';
}
// ZIP STORE, no binary dependency or remote transfer. CRC is calculated in the export worker.
function zip(files){
  const lut=Uint32Array.from({length:256},(_,v)=>{for(let i=0;i<8;i++)v=(v>>>1)^(v&1?0xedb88320:0);return v;});
  const chunks=[],index=[];
  let offset=0,size=0;
  for(const [path,content] of files){
    const name=enc.encode(path),data=enc.encode(content);
    let crc=-1;
    for(const b of data)crc=lut[(crc^b)&255]^(crc>>>8);
    const head=new Uint8Array(30),v=new DataView(head.buffer);
    v.setUint32(0,0x04034b50,true);v.setUint16(4,20,true);v.setUint16(12,33,true);
    v.setUint32(14,~crc,true);v.setUint32(18,data.length,true);v.setUint32(22,data.length,true);v.setUint16(26,name.length,true);
    chunks.push(head,name,data);
    const dir=new Uint8Array(46),d=new DataView(dir.buffer);
    d.setUint32(0,0x02014b50,true);d.setUint16(4,20,true);dir.set(head.subarray(4),6);d.setUint32(42,offset,true);
    index.push(dir,name);size+=46+name.length;offset+=30+name.length+data.length;
  }
  const end=new Uint8Array(22),v=new DataView(end.buffer);
  v.setUint32(0,0x06054b50,true);v.setUint16(8,files.length,true);v.setUint16(10,files.length,true);v.setUint32(12,size,true);v.setUint32(16,offset,true);
  const out=new Uint8Array(offset+size+22);
  let n=0;
  for(const a of [...chunks,...index,end]){out.set(a,n);n+=a.length;}
  return out;
}
function compile(c,sheets){
  if(!c.records.length||!/^\d{4}-\d\d-\d\d$/.test(c.asOf))throw Error('조회 범위와 기준일을 확인해 주세요.');
  const pages=tables(c,sheets);
  if(!pages.length)throw Error('시트를 선택해 주세요.');
  const rels=rs=>xml+'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'+rs.map(([k,t],i)=>'<Relationship Id="rId'+(i+1)+'" Type="'+rel+'/'+k+'" Target="'+t+'"/>').join('')+'</Relationships>';
  const paths=pages.map((_,i)=>'worksheets/sheet'+(i+1)+'.xml');
  return zip([
    ['[Content_Types].xml',xml+'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'+[['workbook.xml','sheet.main'],['styles.xml','styles'],...paths.map(p=>[p,'worksheet'])].map(([p,f])=>'<Override PartName="/xl/'+p+'" ContentType="'+type+f+'+xml"/>').join('')+'</Types>'],
    ['_rels/.rels',rels([['officeDocument','xl/workbook.xml']])],
    ['xl/_rels/workbook.xml.rels',rels([...paths.map(p=>['worksheet',p]),['styles','styles.xml']])],
    ['xl/workbook.xml',xml+'<workbook xmlns="'+ns+'" xmlns:r="'+rel+'"><sheets>'+pages.map(({name},i)=>'<sheet name="'+x(name)+'" sheetId="'+(i+1)+'" r:id="rId'+(i+1)+'"/>').join('')+'</sheets></workbook>'],
    ['xl/styles.xml',styles],...pages.map((p,i)=>['xl/'+paths[i],worksheet(p,c)])
  ]);
}
export function buildFranchiseExcel(context,scope='current',sheets=[1,2,3,4,5,6]){
  return compile(select(context,scope),sheets);
}

if(typeof WorkerGlobalScope!=='undefined'&&self instanceof WorkerGlobalScope){
  self.onmessage=({data})=>{
    try{const b=compile(data.c,data.ids);self.postMessage(b,[b.buffer]);}
    catch{self.postMessage(null);}
  };
}
export function openFranchiseExcel(button,context){
  const dlg=document.createElement('dialog');
  dlg.setAttribute('aria-label','프랜차이즈 Excel 다운로드');
  dlg.style.cssText='margin:auto;width:min(380px,90vw);padding:22px;border:1px solid #d3dae3;border-radius:14px;background:white;color:#18304d;font:14px/1.7 system-ui;max-height:90dvh;overflow:auto';
  dlg.innerHTML='<strong style="font-size:18px">프랜차이즈 Excel 다운로드</strong><label style="display:block;margin:14px 0">조회 범위<select style="display:block;width:100%;padding:8px;margin-top:5px"><option value="current">현재 선택 브랜드 · 현재 권역</option><option value="selected">현재 선택 브랜드 · 전국</option><option value="all">전국 전체 브랜드</option></select></label><div style="display:flex;justify-content:space-between"><b>포함할 시트</b><button type="button">전체 해제</button></div>'+
    names.map((n,i)=>'<label style="display:block;padding:4px 0"><input type="checkbox" checked value="'+(i+1)+'"> '+n+'</label>').join('')+
    '<p style="font-size:12px;color:#52667a">지도 위치와 관계없이 선택 범위의 모든 사업장을 포함합니다. 원장에 없는 실적과 편입·이탈 정보는 공란입니다.</p><div role="status"></div><footer style="display:flex;justify-content:flex-end;gap:10px"><button type="button">닫기</button><button type="button" style="background:#174d85;color:white">다운로드</button></footer>';
  const [all,close,save]=dlg.querySelectorAll('button'),inputs=[...dlg.querySelectorAll('input')],scope=dlg.querySelector('select'),msg=dlg.querySelector('[role=status]');
  for(const b of [all,close,save])b.style.cssText+=';padding:5px 12px;border-radius:6px;border:1px solid #c3ceda;cursor:pointer';
  let worker,busy=false;
  function refresh(){
    all.textContent=inputs.every(i=>i.checked)?'전체 해제':'전체 선택';
    save.disabled=!inputs.some(i=>i.checked);
  }
  all.onclick=()=>{const check=inputs.some(i=>!i.checked);inputs.forEach(i=>i.checked=check);refresh();};
  dlg.onchange=refresh;
  close.onclick=()=>dlg.close();
  dlg.onclose=()=>{context.cancel?.();worker?.terminate();dlg.remove();button?.focus();};
  save.onclick=async()=>{
    if(worker||busy)return;
    busy=true;
    try{
      save.disabled=true;
      msg.textContent='파일을 만드는 중입니다.';
      scope.disabled=all.disabled=true;inputs.forEach(i=>i.disabled=true);
      await context.validate(scope.value);
      if(!dlg.open)return;
      const c=select(context,scope.value);
      const ids=inputs.filter(i=>i.checked).map(i=>Number(i.value));
      if(!c.records.length)throw Error('empty');
      worker=new Worker(import.meta.url,{type:'module'});
      const data=await new Promise((resolve,reject)=>{
        worker.onmessage=e=>e.data?resolve(e.data):reject(Error('failed'));
        worker.onerror=reject;
        worker.postMessage({c,ids});
      });
      if(!dlg.open)return;
      await context.validate('check');
      if(!dlg.open)return;
      const a=document.createElement('a');
      a.href=URL.createObjectURL(new Blob([data],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));
      a.download=['프랜차이즈',c.brands.length>40?'선택브랜드':c.brands,c.region,c.asOf].join('_').replace(/[\\/:*?"<>|]/g,'-')+'.xlsx';
      dlg.append(a);a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);dlg.close();
    }catch(err){
      worker?.terminate();worker=null;busy=false;scope.disabled=all.disabled=false;inputs.forEach(i=>i.disabled=false);refresh();
      msg.textContent=err.message==='empty'?'선택한 범위에 사업장이 없습니다.':'내보내지 못했습니다. 조회 기준일과 브라우저를 확인하세요.';
    }
  };
  document.body.append(dlg);dlg.showModal();
  return ()=>{worker?.terminate();dlg.close();};
}
