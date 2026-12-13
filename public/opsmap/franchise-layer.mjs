import {brandAliases} from './franchise-brands.mjs';
import {coarseBoundaryPath,loadCoarseMapBoundaries} from './map-boundary-assets.mjs';

const fold = value => String(value ?? '').normalize('NFKC').toLowerCase().replace(/[^a-z0-9가-힣]/g, '');
const excluded = /^(?:[\[(]\s*RS\s*[\])]|RS|[\[(]\s*N\s*\+\s*[\])]|N\s*\+|네이버\s*플러스)/i;
const decorations = /^(?:(?:[\[(](?:신|구|직영|신규|이전|중단|중단예정|종료|폐업|폐점|페점|양수|양도|로얄티\s*미지급)[\])]|(?:\(주\)|주식회사)|(?:[aso]|fr)\s*[-_]|\d{2,4}\s*[.)_-])\s*[-_]*\s*)+/i;
const aliases = Object.entries(brandAliases).flatMap(([brand, names]) =>
  names.map(name => ({brand, alias:fold(name)}))).sort((a,b) => b.alias.length-a.alias.length);
const initials=new Map();
for(const entry of aliases){
  const first=entry.alias[0];
  if(!initials.has(first))initials.set(first,[]);
  initials.get(first).push(entry);
}
const matchingAlias = text => initials.get(text[0])?.find(({alias}) => text.startsWith(alias));

export function classifyFranchise(name) {
  const raw = String(name ?? '').normalize('NFKC').trim();
  if (excluded.test(raw)) return null;
  const core = raw.replace(decorations,'');
  if (excluded.test(core) || core.includes('취급점')) return null;
  const match = matchingAlias(fold(core));
  if (!match || /^족야\s*[&+/]?\s*무청/.test(core)) return null;
  for (const part of core.split(/[&+/(]/).slice(1)) {
    const other = matchingAlias(fold(part));
    if (other && other.brand !== match.brand) return null;
  }
  return match.brand;
}

const provinceAliases = Object.fromEntries([
  ['서울','서울특별시'],['부산','부산광역시'],['대구','대구광역시'],['인천','인천광역시'],['광주','광주광역시'],
  ['대전','대전광역시'],['울산','울산광역시'],['세종','세종특별자치시'],['경기','경기도'],['강원','강원특별자치도'],
  ['충북','충청북도'],['충남','충청남도'],['전북','전북특별자치도'],['전남','전라남도'],['경북','경상북도'],
  ['경남','경상남도'],['제주','제주특별자치도'],['전라북도','전북특별자치도'],['강원도','강원특별자치도'],['제주도','제주특별자치도']
]);

export function createFranchiseRegions(rows) {
  const regions = new Map(), districts = new Map();
  const parents = new Set();
  for (const [label,lat,lng] of rows) {
    const parts=label.split(' ');
    if (parts.length>3 || !parts.slice(1).every(part=>/[시군구]$/.test(part))) continue;
    const point={label,lat,lng};
    regions.set(label,point);
    if (parts.length>1) {
      const name=parts.slice(1).join(' ');
      const candidates=districts.get(name)??[];
      candidates.push(point);
      districts.set(name,candidates);
    }
    if (parts.length===3) parents.add(parts.slice(0,2).join(' '));
  }
  function identify(address) {
    const parts=String(address??'').normalize('NFKC').trim().replace(/^\d{5}[\s,]+/,'').replace(/[,]/g,' ').split(/\s+/);
    const first=parts[0];
    const dual=['전남광주','전남광주통합특별시'].includes(first);
    const explicit=dual&&/^(?:광주광역시|전라남도)$/.test(parts[1]);
    const province=regions.get(explicit?parts[1]:provinceAliases[first]??provinceAliases[first?.replace(/시$/,'')]??first);
    const rest=explicit?parts.slice(2):province||dual?parts.slice(1):parts;
    for (const name of [rest.slice(0,2).join(' '),rest[0]]) {
      const hits=(districts.get(name)??[]).filter(item=>province?item.label.startsWith(province.label+' '):
        !dual||/^(광주광역시|전라남도) /.test(item.label));
      if (hits.length===1) return {province:regions.get(hits[0].label.split(' ')[0]),
        district:parents.has(hits[0].label)?null:hits[0]};
      if (hits.length>1) break;
    }
    // SGIS gives Sejong's only district its own label. Use the catalogue entry, never a province as a district.
    const district=province?.label==='세종특별자치시'?regions.get('세종특별자치시 세종시')??null:null;
    return {province,district};
  }
  return {identify};
}

export function franchiseBusinesses(rows, latest, regions, isLocated, cache) {
  const entries=[], seen=new Set();
  for (const row of rows) {
    const code=row.customerCode;
    if (!code || seen.has(code) || !latest.has(code) || row.virtual || row.deliveryOnly ||
        row.raw?.deliveryOnly || row.customerRegistryStatus==='DELETED') continue;
    seen.add(code);
    const previous=cache?.get(row);
    const brand=previous?.name===row.customerName&&previous?previous.brand:classifyFranchise(row.customerName);
    const region=brand?(previous?.address===row.address&&previous?.region||regions.identify(row.address)):null;
    cache?.set(row,{name:row.customerName,address:row.address,brand,region});
    if (!brand) continue;
    entries.push({code,brand,located:isLocated(row),...region});
  }
  return entries;
}

export function summarizeFranchises(entries, selection, scope) {
  const areas=new Map(), brands=new Map(), byCode=new Map();
  let total=0, missing=0;
  for (const item of entries) {
    brands.set(item.brand,(brands.get(item.brand)??0)+1);
    if (selection && !selection.has(item.brand)) continue;
    total++;
    if (!item.located) missing++;
    byCode.set(item.code,item.brand);
    const region=item[scope], key=region?.label??'권역 미확인';
    if (!areas.has(key)) areas.set(key,{region,label:key,total:0,missing:0,brands:new Map()});
    const area=areas.get(key);
    area.total++;
    if (!item.located) area.missing++;
    area.brands.set(item.brand,(area.brands.get(item.brand)??0)+1);
  }
  return {total,missing,areas,brands,byCode};
}

const number = new Intl.NumberFormat('ko-KR');
const shades=['#d6e8f8','#a0c7e9','#609cd3','#286ba6','#154675'];
const colors=['#1856aa','#be5124','#06715e','#784ca7','#9f355a','#80601d','#296a83','#584ab6'];
const sorted = counts => [...counts].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0],'ko'));
const format = count => number.format(count)+'곳';
const tint = (count,maximum) => count===0?'#eef2f5':shades[Math.min(4,Math.floor(5*Math.sqrt(count/maximum)))];
const inScope = (item,province,district) => (!province||item.province?.label===province)&&(!district||item.district?.label===district);
const shortProvince = name => Object.keys(provinceAliases).find(alias=>provinceAliases[alias]===name)??name;
const districtName = name => name.split(' ').slice(1).join(' ');

// Counts in the comparison columns ignore the selection; totals, fills and
// points share the same selected cohort. Addresses without a point still count.
export function franchiseScope(entries, selection, province='', district='') {
  const scoped=province?entries.filter(item=>inScope(item,province,district)):entries;
  const national=new Map();
  for(const {brand} of entries)national.set(brand,1+(national.get(brand)??0));
  const result=summarizeFranchises(scoped,selection,province?'district':'province');
  const ranking=sorted(new Map([...national.keys()].map(name=>[name,result.brands.get(name)||0])));
  const active=selection?[...selection].filter(name=>national.has(name)):[...national.keys()];
  const chosen=selection&&active.length!==national.size&&active.length>1?active:[];
  const palette=new Map(chosen.map((name,i)=>[name,colors[i]??('hsl('+Math.round(i*137.508%360)+' 62% 35%)')]));
  const codes=new Map();
  for(const item of scoped)if(item.located&&result.byCode.has(item.code))codes.set(item.code,item.brand);
  return {...result,ranking,national,active,palette,codes,scoped,
    colorForBrand:brand=>palette.get(brand)??'#1d568b'};
}

function el(tag,className,text) {
  const node=document.createElement(tag);
  if(className)node.className=className;
  if(text!=null)node.textContent=text;
  return node;
}
function button(text,action,className='') {
  const node=el('button',className,text);
  node.type='button';
  node.addEventListener('click',action);
  return node;
}

export function mountFranchiseLayer({host,regions,maps,redraw,selectStoreByCode,clearSelection,move=action=>action()}) {
  let on=false, selectedBrands=null, province='', district='', listing=null;
  let context,dataset,summary,rendered,viewChange=0,storeScale=false,activeStore='';
  const panel=el('section','fa-panel');
  panel.id='franchisePanel';
  panel.hidden=true;
  panel.dataset.collapsed='false';
  panel.setAttribute('aria-label','프랜차이즈 분포');
  const head=el('div','fa-panel-head');
  const heading=el('strong','','브랜드별 사업장');
  const back=button('목록',()=>{listing=null;drawBrands();},'fa-back');
  back.setAttribute('aria-label','브랜드 목록으로 돌아가기');
  const collapse=button('',()=>setCollapsed(panel.dataset.collapsed!=='true'),'fa-collapse');
  let dismiss;
  const exportButton=button('Excel 다운로드',async()=>{
    if(!dataset||exportButton.disabled)return;
    const owner=dataset, snapshot={selection:selectedBrands,province,district};
    exportButton.disabled=true;
    try{
      const module=await import('./franchise-excel.mjs?v=1213-perf1');
      if(on&&owner===dataset&&snapshot.selection===selectedBrands&&snapshot.province===province&&snapshot.district===district)
        dismiss=module.openFranchiseExcel(exportButton,{...snapshot,entries:owner.all,asOf:context.asOf,
          cancel:()=>cancelStats('excel'),validate:async scope=>{
            if(!active(owner))throw Error('STALE');
            const items=scope==='check'?[]:owner.all.filter(e=>(scope==='all'||!snapshot.selection||snapshot.selection.has(e.brand))&&
              (scope!=='current'||inScope(e,snapshot.province,snapshot.district)));
            await ensureStats(owner,items,true);
          },
          allRows:owner.rows.filter(row=>owner.latest.has(row.customerCode))});
    }catch{exportButton.textContent='Excel 다시 열기';}
    finally{exportButton.disabled=false;}
  },'fa-export');
  head.append(back,heading,collapse,exportButton);
  const analysis=el('details','fa-business');
  const caption=el('summary','','운영 실적');
  const body=el('div');
  analysis.append(caption,body);
  analysis.addEventListener('toggle',()=>{if(analysis.open)drawAnalysis();else cancelStats('panel');});
  function active(owner){
    return on&&dataset===owner&&document.body.dataset.mapStaffState==='authenticated';
  }
  const consumers=new Map();
  function cancelStats(channel){
    const job=consumers.get(channel);
    consumers.delete(channel);
    if(job&&![...consumers.values()].includes(job))job.controller.abort();
  }
  function cancelAllStats(){for(const channel of consumers.keys())cancelStats(channel);}
  async function ensureStats(owner,items,check=false,channel=check?'excel':'panel'){
    if(!owner?.version||!active(owner))throw Error('STALE');
    const countsOnly=channel==='panel';
    const missing=check?items:items.filter(e=>!e.stats&&(!countsOnly||e.dayCount==null));
    if(!missing.length&&!check){cancelStats(channel);return;}
    const wanted=new Set(missing.map(e=>e.code));
    owner.sorted??=[...owner.latest.keys()].sort();
    const bits=new Uint8Array(Math.ceil(owner.sorted.length/8));
    owner.sorted.forEach((code,i)=>{if(wanted.has(code))bits[i>>3]|=1<<(i%8);});
    const key=btoa(String.fromCharCode(...bits));
    let job=[...consumers.values()].find(j=>j.owner===owner&&j.key===key&&j.countsOnly===countsOnly);
    if(!job||consumers.get(channel)!==job)cancelStats(channel);
    if(!job){
      const controller=new AbortController();
      job={key,owner,controller,countsOnly};
      job.promise=readStats(owner,missing,wanted,key,countsOnly,controller.signal,channel).finally(()=>{
        for(const [id,pending] of consumers)if(pending===job)consumers.delete(id);
      });
    }
    consumers.set(channel,job);
    return job.promise;
  }
  async function readStats(owner,missing,wanted,key,countsOnly,signal,channel){
    const r=await fetch('/api/map-phase2b/private/recent-operations?operating=dispatch-days',{
      credentials:'same-origin',cache:'no-store',headers:{'X-Opsmap-Known-Operating':owner.version,
        'X-Opsmap-Selection':key,...(countsOnly?{'X-Opsmap-Projection':'days-only'}:{})},signal:AbortSignal.any([signal,AbortSignal.timeout(channel==='excel'&&wanted.size?30000:15000)])
    });
    if(!r.ok)throw Error('unavailable');
    const data=await r.json();signal.throwIfAborted();
    if(data.version!==owner.version||data.endDate!==owner.asOf||!active(owner))throw Error('changed');
    const counts=new Map(data.rows);
    if(counts.size!==wanted.size||data.rows.length!==counts.size||missing.some(e=>!counts.has(e.code)))throw Error('scope');
    for(const entry of missing){
      const [dispatch30,dispatch60,dispatch90,months,observed]=counts.get(entry.code);
      if(countsOnly){entry.dayCount=dispatch90;continue;}
      entry.stats={...observed,dispatch30,dispatch60,dispatch90,months};
    }
  }
  async function drawAnalysis(){
    const owner=dataset,current=summary;
    if(!owner||!current||!analysis.open)return;
    const cohort=owner.all.filter(e=>inScope(e,province,district)&&(!selectedBrands||selectedBrands.has(e.brand)));
    body.replaceChildren(el('b','','운영 전체 '+format(cohort.length)+' · 지도 표시 '+format(current.total)));
    const centers=new Map(), routes=new Set();
    for(const {row} of cohort){
      const center=({osan:'오산',yeongnam:'영남',honam:'호남'})[row.baseVehicleGroup||row.raw?.centerGroup||row.centerGroup]||'기타';
      centers.set(center,1+(centers.get(center)||0));
      if(row.baseVehicleState==='VERIFIED_MASTER'&&row.baseVehicleSource==='FIXED_DISPATCH_PRIMARY'&&row.baseVehicle)routes.add(center+'/'+row.baseVehicle);
    }
    if(cohort.length)body.append(el('p','',sorted(centers).map(([name,n])=>name+' '+format(n)).join(' · ')+' / 기준호차 '+routes.size+'개'));
    const grouped=new Map();
    for(const e of cohort){
      const label=e.district?.label??e.province?.label??'권역 미분류';
      grouped.set(label,1+(grouped.get(label)||0));
    }
    body.append(el('p','','상위 권역 · '+(sorted(grouped).slice(0,3).map(([name,n])=>name+' '+format(n)).join(' / ')||'–')));
    if(!cohort.length){cancelStats('panel');return;}
    const counts=el('p','','확정배차 확인 중…');body.append(counts);
    await ensureStats(owner,cohort).catch(()=>{});
    if(dataset!==owner||current!==summary)return;
    counts.textContent=cohort.every(e=>e.stats||Number.isInteger(e.dayCount))?'90일 확정배차 · '+number.format(cohort.reduce((n,e)=>n+(e.stats?.dispatch90??e.dayCount),0))+'회 (매장별 하루 1회)':'배차 횟수 자료 미연결';
  }
  function decorateDetail(card,row){
    const owner=dataset,item=owner?.all.find(e=>e.code===row.customerCode);
    if(!item||!on)return;
    const code=card.querySelector('.detailHead .code');
    if(!code)return;
    const copy=(label,get)=>button(label,async event=>{
      const target=event.currentTarget;
      try{await navigator.clipboard.writeText(get());target.textContent='복사됨';}
      catch{target.textContent='직접 복사';}
    },'fa-copy');
    code.replaceChildren(el('strong','',item.brand),el('b','',item.code),copy('코드 복사',()=>item.code));
    const block=el('section','fa-detail-stats');
    const count=el('b','','확인 중…');
    block.append(el('strong','','최근 90일 · 확정배차'),el('span','','최근 배차 '+item.latest),count);
    if(row.address)block.append(copy('주소 복사',()=>card.querySelector('#detailBasicAddress')?.textContent||row.address));
    card.querySelector('.staffActions')?.before(block);
    void ensureStats(owner,[item],false,'card').catch(()=>{}).then(()=>{if(owner!==dataset||!block.isConnected)return;
      const s=item.stats;
      count.textContent=s?s.dispatch90+'일 배차':'배차일수 확인 불가';
      if(s){
        block.append(el('strong','','보관분 실적 · 일부 일자'));
        for(const [label,date,n] of [['주문 확인',s.lastOrder,s.orderDays90],['배송완료',s.lastDelivery,s.delivered90]]){
          block.append(el('span','',label),el('b','',date?date+' · '+n+'일':'자료 없음'));
        }
        if(s.entryType)block.append(el('span','',s.entryType),el('b','',s.entryDate));
        if(s.wmsDate===owner.asOf&&Number.isSafeInteger(s.wmsAmount)){
          block.append(el('strong','','오산 WMS · '+s.wmsDate),el('span','','확정배차 금액'),el('b','',number.format(s.wmsAmount)+'원'));
        }
        block.append(el('span','','발주금액'),el('span','','금액 자료 없음'));
      }});
  }
  const searchBox=el('label','fa-search');
  const search=el('input');
  search.type='search';
  search.placeholder='브랜드명 검색';
  search.setAttribute('aria-label','브랜드명 검색');
  searchBox.append(search);
  const actions=el('div','fa-actions');
  const all=button('전체 선택',()=>chooseBrands(null));
  const none=button('선택 해제',()=>chooseBrands(new Set()));
  actions.append(all,none,analysis);
  const columns=el('div','fa-list-heading');
  columns.append(el('span','','브랜드'),el('span','','권역'),el('span','','전국'));
  const brandList=el('div','fa-brand-list');
  const stores=el('div','fa-stores');
  panel.append(head,searchBox,actions,columns,brandList,stores);
  const toolbar=el('div','fa-summary');
  toolbar.hidden=true;
  const trail=el('div','fa-crumbs');
  trail.setAttribute('aria-label','조회 권역');
  const metrics=el('div','fa-metrics');
  metrics.setAttribute('role','status');
  const values=['선택 브랜드','지도 표시 대상','분포 권역','화면 핀','전체 운영 사업장'].map(label=>{
    const cell=el('span','',label+' ');
    const value=el('strong','','–');
    cell.append(value);
    metrics.append(cell);
    return value;
  });
  const scale=el('div','fa-legend');
  const areas=el('details','fa-region');
  const jump=el('summary','','권역');
  jump.setAttribute('aria-label','권역 바로가기');
  const areaList=el('div');
  areas.append(jump,areaList);
  toolbar.append(trail,metrics,scale,areas);
  host.parentNode.append(panel,toolbar);
  search.addEventListener('input',()=>{brandList.scrollTop=0;drawBrands();});
  function setCollapsed(value){
    panel.dataset.collapsed=String(value);
    collapse.setAttribute('aria-label',value?'브랜드 패널 열기':'브랜드 패널 접기');
    collapse.setAttribute('aria-expanded',String(!value));
    collapse.title=collapse.getAttribute('aria-label');
    if(on&&context?.map){
      const map=context.map,center=map.getCenter();
      move(()=>{map.relayout();map.setCenter(center);});
      redraw();
    }
  }
  setCollapsed(window.matchMedia('(max-width:760px)').matches);
  function chooseBrands(value,focusBrand){
    if(!summary)return;
    selectedBrands=value;
    listing=summary=null;
    clearSelection?.();
    redraw();
    // The previous detail can leave a street-scale camera on a different brand.
    if(district&&summary?.codes.size&&context.map.getBounds){
      const map=context.map, extent=map.getBounds();
      let bounds,first,n=0;
      for(const code of summary.codes.keys()){
        const row=dataset.byCode.get(code);
        if(!row||!Number.isFinite(+row.lat)||!Number.isFinite(+row.lng))continue;
        const point=new maps.LatLng(+row.lat,+row.lng);
        if(extent.contain(point)){n=0;break;}
        if(!first){first=point;bounds=new maps.LatLngBounds(point,point);}
        else bounds.extend(point);
        n++;
      }
      if(n){
        move(()=>n===1?map.jump(first,Math.min(4,map.getLevel()),{animate:false}):map.setBounds(bounds,50,48,30,48));
        redraw();
      }
    }
    if(focusBrand)[...brandList.querySelectorAll('input')].find(node=>node.value===focusBrand)?.focus({preventScroll:true});
  }
  let brandView;
  // Only retain a matching national list, never a store or performance snapshot.
  let nationalListKey=null;
  const nationalPaths=new WeakMap();
  function drawBrands(){
    if(!summary)return;
    stores.hidden=back.hidden=!listing;
    searchBox.hidden=actions.hidden=columns.hidden=brandList.hidden=Boolean(listing);
    if(listing){drawStores();return;}
    stores.replaceChildren();
    heading.textContent='브랜드별 분포';
    heading.title='지도에 표시할 수 있는 사업장 기준';
    all.setAttribute('aria-pressed',String(!selectedBrands||summary.active.length===summary.national.size));
    none.setAttribute('aria-pressed',String(summary.active.length===0));
    panel.dataset.country=String(!province);
    const term=fold(search.value);
    const listKey=!province&&!district&&!term?JSON.stringify(summary.ranking):null;
    const sameList=listKey!==null&&nationalListKey===listKey;
    nationalListKey=listKey;
    if(sameList||brandView?.source===dataset&&brandView.term===term&&brandView.province===province&&brandView.district===district){
      brandView={source:dataset,term,province,district};
      for(const option of brandList.children){
        const input=option.children[0];
        if(!input)continue;
        const checked=!selectedBrands||selectedBrands.has(input.value);
        if(input.checked!==checked)input.checked=checked;
        const selected=String(checked&&selectedBrands!=null&&summary.active.length!==summary.national.size);
        if(option.dataset.selected!==selected)option.dataset.selected=selected;
        const color=summary.colorForBrand(input.value);
        if(option.style.getPropertyValue?.('--fa-color')!==color)option.style.setProperty('--fa-color',color);
      }
      return;
    }
    brandView={source:dataset,term,province,district};
    const max=summary.ranking[0]?.[1]||1;
    const controls=[];
    for(const [i,[brand,count]] of summary.ranking.entries()){
      if(term&&!fold(brand).includes(term)&&!brandAliases[brand].some(alias=>fold(alias).includes(term)))continue;
      const option=el('div','fa-brand');
      const check=el('input');
      check.type='checkbox';check.value=brand;
      check.checked=!selectedBrands||selectedBrands.has(brand);
      check.setAttribute('aria-label',brand+' 복수 선택');
      check.onchange=()=>{
        const next=new Set(selectedBrands??summary.national.keys());
        if(check.checked)next.add(brand);else next.delete(brand);
        chooseBrands(next,brand);
      };
      option.dataset.selected=String(check.checked&&selectedBrands!=null&&summary.active.length!==summary.national.size);
      option.style.setProperty('--fa-color',summary.colorForBrand(brand));
      option.style.setProperty('--fa-ratio',(count/max*100).toFixed(2)+'%');
      const single=button(brand,()=>chooseBrands(new Set([brand])),'fa-name');
      single.title=brand+'만 보기';
      const numbers=el('div','fa-count');
      for(const nationwide of [false,true]){
        const region=nationwide?'전국':district||province||'현재 권역';
        const n=nationwide?summary.national.get(brand):count;
        const countButton=button(number.format(n),()=>{
          listing={brand,nationwide};
          if(selectedBrands&&!selectedBrands.has(brand)){
            selectedBrands=new Set([brand]);summary=null;
            clearSelection?.();redraw();
          }else drawBrands();
          stores.scrollTop=0;
        });
        countButton.disabled=!n;
        countButton.title=brand+' '+region+' 사업장 '+format(n);
        countButton.setAttribute('aria-label',countButton.title);
        numbers.append(countButton);
      }
      const bar=el('span','fa-bar');
      bar.append(el('i'));
      option.append(check,el('span','fa-rank',i+1),single,numbers,bar);
      controls.push(option);
    }
    brandList.replaceChildren(...(controls.length?controls:[el('p','','일치하는 브랜드가 없습니다.')]));
  }

  function drawStores(){
    const {brand,nationwide}=listing;
    const list=(nationwide?dataset.entries:summary.scoped).filter(item=>item.brand===brand);
    const label=nationwide?'전국':districtName(district)||province||'전국';
    heading.textContent=brand+' · '+label+' '+format(list.length);
    heading.title=heading.textContent;
    const sortedRows=list.map(item=>({item,row:dataset.byCode.get(item.code)}))
      .sort((a,b)=>a.row.customerName.localeCompare(b.row.customerName,'ko')||a.item.code.localeCompare(b.item.code));
    stores.replaceChildren(...sortedRows.map(({item,row})=>{
      const entry=button('',()=>showStore(item),'fa-store');
      entry.dataset.code=item.code;
      entry.setAttribute('aria-pressed',String(activeStore===item.code));
      entry.disabled=!item.located;
      entry.append(el('strong','',row.customerName),
        el('small','',[item.code,row.address].filter(Boolean).join(' · ')));
      return entry;
    }));
  }
  function showStore(item){
    if(!on||!item.located||!summary||!dataset.latest.has(item.code))return;
    viewChange++;
    province=item.province?.label||'';
    district=item.district?.label||'';
    summary=null;
    clearSelection?.();
    if(window.matchMedia('(max-width:760px)').matches)setCollapsed(true);
    else redraw();
    selectStoreByCode?.(item.code);
  }
  function drawSummary(){
    const nationwide=button('전국',()=>goTo(''));
    trail.replaceChildren(nationwide);
    if(province)trail.append(button(province,()=>goTo(province)));
    if(district)trail.append(el('span','',districtName(district)));
    trail.lastElementChild.setAttribute('aria-current','location');
    const unknown=summary.areas.get('권역 미확인')?.total??0;

    values[0].textContent=number.format(summary.active.length);
    values[4].textContent=format(dataset.all.filter(e=>inScope(e,province,district)&&(!selectedBrands||selectedBrands.has(e.brand))).length);
    values[4].title='선택 브랜드 및 조회 권역의 90일 공식 확정배차 사업장 · Excel과 실적 기준';
    values[1].textContent=format(summary.total);
    values[1].title='검증 좌표 기준 · 브랜드 목록과 권역 분포에 적용'+(unknown?' · 행정구역별 집계 제외 '+format(unknown):'');
    values[2].textContent=number.format([...summary.areas.values()].filter(a=>a.region&&a.total).length)+'개';
    void drawAnalysis();
    values[3].textContent='0';
    scale.replaceChildren();
    if(summary.palette.size){
      scale.setAttribute('aria-label','선택한 브랜드별 핀 색상');
      for(const [name,color] of summary.palette){
        const chip=el('span','fa-chip');
        const dot=el('i');
        dot.style.backgroundColor=color;
        chip.append(dot,name);
        scale.append(chip);
      }
    }else{
      scale.setAttribute('aria-label','사업장 수가 많을수록 진한 파랑');
      scale.append('적음');
      for(const color of shades){
        const chip=el('i');
        chip.style.backgroundColor=color;
        scale.append(chip);
      }
      scale.append('많음');
    }
  }
  function setVisibleStores({count,markerCount,selectedCode}){
    if(!on||!summary)return;
    const shown=storeScale?number.format(markerCount):values[3].textContent;
    if(values[3].textContent!==shown)values[3].textContent=shown;
    values[3].title=storeScale?'화면 내 사업장 '+format(count)+' · 같은 위치는 하나로 표시':'행정구역을 확인할 수 있는 지도 표시 대상만 집계';
    markSelection(selectedCode);
  }
  function handleSelection(event){markSelection(event.detail?.customerCode??'');}
  function markSelection(selectedCode){
    if(!selectedCode)cancelStats('card');
    if(activeStore===selectedCode)return;
    activeStore=selectedCode;
    for(const node of stores.children)node.setAttribute('aria-pressed',String(node.dataset.code===activeStore));
  }

  function clearShapes(){
    if(!rendered)return;
    for(const {polygon,onClick} of rendered.polygons){
      maps.event.removeListener?.(polygon,'click',onClick);
      polygon.setMap(null);
    }
    for(const {overlay} of rendered.labels)overlay.setMap(null);
    rendered=null;
  }
  function fit(rows){
    if(!rows?.length)return;
    let south=Infinity,north=-Infinity,west=Infinity,east=-Infinity;
    for(const [, ,parts] of rows){
      const box=extent(parts);
      south=Math.min(south,box.south);north=Math.max(north,box.north);
      west=Math.min(west,box.west);east=Math.max(east,box.east);
    }
    if(!Number.isFinite(south))return;
    const bounds=new maps.LatLngBounds(new maps.LatLng(south,west),new maps.LatLng(north,east));
    const top=Math.max(0,toolbar.getBoundingClientRect().bottom-host.getBoundingClientRect().top);
    move(()=>context.map.setBounds(bounds,top+14,18,18,18));
  }
  async function goTo(nextProvince,nextDistrict='',owner=context?.map){
    const change=++viewChange;
    areas.open=false;
    if(!nextProvince||province!==nextProvince||district!==nextDistrict){cancelStats('card');clearSelection?.();}
    province=nextProvince;district=nextDistrict;
    listing=summary=null;
    brandList.scrollTop=0;
    redraw();
    if(context?.map===owner)owner?.relayout();
    try{
      const rows=await loadCoarseMapBoundaries(nextDistrict?nextProvince:'');
      if(!on||context?.map!==owner||!context.eligible||change!==viewChange)return;
      const name=nextDistrict||nextProvince;
      fit(name?rows.filter(([label])=>label===name):rows);
      redraw();
    }catch{
      if(on&&context?.map===owner&&change===viewChange)boundaryError();
    }
  }
  function boundaryError(){
    areaList.replaceChildren(button('공식 경계 다시 불러오기',()=>goTo(province,district)));
    jump.textContent='경계 확인 필요';
  }
  function openArea(name){
    if(!province)void goTo(name);
    else void goTo(province,name);
  }
  function drawAreas(rows){
    const byName=new Map(rows.map(([name])=>[name,summary.areas.get(name)?.total??0]));
    areaList.replaceChildren(...sorted(byName).map(([name,n])=>{
      const row=button('',()=>openArea(name));
      row.append(el('span','',province?districtName(name):name),el('strong','',format(n)));
      return row;
    }));
    jump.textContent='권역 이동';
  }
  const boxes=new WeakMap();
  function extent(parts){
    if(boxes.has(parts))return boxes.get(parts);
    let west=Infinity,south=Infinity,east=-Infinity,north=-Infinity;
    for(const rings of parts)for(const [x,y] of rings[0]){
      west=Math.min(west,x);east=Math.max(east,x);south=Math.min(south,y);north=Math.max(north,y);
    }
    const box={west,south,east,north};
    boxes.set(parts,box);
    return box;
  }
  function placeLabels({map,labels,polygons}){
    const bounds=map.getBounds?.(),sw=bounds?.getSouthWest?.(),ne=bounds?.getNorthEast?.();
    for(const p of polygons){
      const visible=!sw||!ne||!(p.box.east<sw.getLng()||p.box.west>ne.getLng()||p.box.north<sw.getLat()||p.box.south>ne.getLat());
      if(p.visible!==visible){p.polygon.setMap(visible?map:null);p.visible=visible;}
    }
    for(const l of labels){
      const visible=l.count>0&&l.shape.visible;
      if(l.visible!==visible){l.overlay.setMap(visible?map:null);l.visible=visible;}
    }
    labels=labels.filter(l=>l.visible);
    if(!labels.length||!window.MapViewPolicy?.placeOverlayLabels)return;
    const projection=map.getProjection();
    const anchors=labels.map(({name,node,position,count})=>{
      const {x,y}=projection.containerPointFromCoords(position);
      const width=node.offsetWidth||node.textContent.length*9+14,height=node.offsetHeight||24;
      return {id:name,left:x-width/2,top:y-height/2,width,height,priority:count,x,y};
    });
    const toolbarRect=toolbar.getBoundingClientRect(),hostRect=host.getBoundingClientRect();
    const limit={left:6,top:Math.max(6,toolbarRect.bottom-hostRect.top+6),right:host.clientWidth-6,bottom:host.clientHeight-10};
    const placements=new Map(window.MapViewPolicy.placeOverlayLabels(anchors,limit,[],{maxColumns:0,maxRows:1})
      .map(item=>[item.id,item]));
    for(const [i,{name,node,overlay}] of labels.entries()){
      const point=placements.get(name);
      const hidden=!point||Boolean(point.hidden);
      if(node.hidden!==hidden)node.hidden=hidden;
      if(!node.hidden){
        const {x,y}=anchors[i];
        const position=projection.coordsFromContainerPoint(new maps.Point(x+point.x,y+point.y));
        if(!overlay.getPosition?.()?.equals?.(position))overlay.setPosition(position);
      }
    }
  }
  async function drawShapes(map,target,scopeSummary){
    if(rendered?.map===map&&rendered.target===target&&rendered.summary===scopeSummary){
      placeLabels(rendered);
      return;
    }
    if(rendered?.map===map&&rendered.target===target&&rendered.rows&&rendered.polygons.every(p=>p.polygon.setOptions)){
      const request=rendered;
      request.summary=scopeSummary;
      drawAreas(request.rows);
      const maximum=Math.max(1,...request.rows.map(([name])=>scopeSummary.areas.get(name)?.total??0));
      for(const p of request.polygons){
        const count=scopeSummary.areas.get(p.name)?.total??0;
        if(p.count!==count||p.maximum!==maximum){
          p.polygon.setOptions({fillColor:tint(count,maximum),fillOpacity:count ? .38 : .09});
          p.count=count;p.maximum=maximum;
        }
      }
      for(const l of request.labels){
        const count=scopeSummary.areas.get(l.name)?.total??0;
        if(count===l.count)continue;
        l.count=count;
        l.node.lastElementChild.textContent=format(count);
        l.node.setAttribute('aria-label',l.name+' '+format(count));
      }
      placeLabels(request);
      return;
    }
    clearShapes();
    const request={map,target,summary:scopeSummary,polygons:[],labels:[]};
    rendered=request;
    areaList.replaceChildren();
    try{
      const rows=await loadCoarseMapBoundaries(target);
      if(rendered!==request)return;
      request.rows=rows;drawAreas(rows);
      const maximum=Math.max(1,...rows.map(([name])=>scopeSummary.areas.get(name)?.total??0));
      for(const [name,[lng,lat],parts] of rows){
        const count=scopeSummary.areas.get(name)?.total??0;
        const path=nationalPaths.get(parts)??coarseBoundaryPath(parts,maps);
        if(!target)nationalPaths.set(parts,path);
        const polygon=new maps.Polygon({path,fillColor:tint(count,maximum),fillOpacity:count ? 0.38 : 0.09,
          strokeColor:'#365f83',strokeOpacity:.62,strokeWeight:1,zIndex:3});
        const onClick=()=>openArea(name);
        maps.event.addListener(polygon,'click',onClick);
        const shape={polygon,onClick,name,count,maximum,box:extent(parts),visible:false};
        request.polygons.push(shape);
        {
          const nameLabel=target?districtName(name):shortProvince(name);
          const node=button('',onClick,'fa-region-label');
          node.append(el('span','',nameLabel),el('strong','',format(count)));
          node.setAttribute('aria-label',name+' '+format(count));
          const position=new maps.LatLng(lat,lng);
          const overlay=new maps.CustomOverlay({position,content:node,xAnchor:.5,yAnchor:.5,zIndex:6,clickable:true});
          request.labels.push({name,node,count,position,overlay,shape,visible:false});
        }
      }
      placeLabels(request);
    }catch{
      if(rendered===request){clearShapes();boundaryError();}
    }
  }

  let classification=new WeakMap();
  function prepare(next){
    context=next;
    const visible=on&&next.eligible;
    panel.hidden=toolbar.hidden=!visible;
    if(!visible||!next.latest){
      cancelAllStats();dismiss?.();dismiss=null;
      if(visible&&dataset)clearSelection?.();
      clearShapes();
      if(visible){
        brandView=null;dataset=summary=null;
        heading.textContent=next.notice||'최근 90일 확정배차 확인 중';
        nationalListKey=null;brandList.replaceChildren();stores.replaceChildren();areaList.replaceChildren();
        toolbar.hidden=true;
      }
      return visible?{pins:false}:null;
    }
    if(dataset?.rows!==next.rows||dataset?.latest!==next.latest||dataset?.version!==next.version||dataset?.asOf!==next.asOf){
      cancelAllStats();dismiss?.();dismiss=null;
      if(dataset)clearSelection?.();
      const entries=franchiseBusinesses(next.rows,next.latest,regions,next.isLocated,classification);
      const byCode=new Map();
      for(const row of next.rows)if(!byCode.has(row.customerCode)&&!row.virtual&&!row.deliveryOnly&&!row.raw?.deliveryOnly&&row.customerRegistryStatus!=='DELETED')byCode.set(row.customerCode,row);
      const all=entries.map(e=>({...e,row:byCode.get(e.code),latest:next.latest.get(e.code)}));
      dataset={rows:next.rows,latest:next.latest,entries:all.filter(e=>e.located),all,byCode,version:next.version,asOf:next.asOf};
      summary=null;
    }
    if(!summary){
      summary=franchiseScope(dataset.entries,selectedBrands,province,district);
      drawBrands();
      drawSummary();
    }
    storeScale=Boolean(district)||next.map.getLevel()<=6;
    const captionNode=values[3].parentElement?.firstChild;
    const label=storeScale?'화면 핀 ':'권역 배정 합계 ';
    if(captionNode&&captionNode.textContent!==label)captionNode.textContent=label;
    if(!storeScale)values[3].textContent=format(summary.total-(summary.areas.get('권역 미확인')?.total??0));
    panel.dataset.storeScale=String(storeScale);
    toolbar.title=next.notice??'';
    areas.hidden=storeScale;
    scale.hidden=storeScale&&!summary.palette.size;
    if(storeScale){
      clearShapes();
      areas.open=false;
      return {pins:true,codes:summary.codes,colorForBrand:summary.colorForBrand};
    }
    void drawShapes(next.map,province,summary);
    return {pins:false};
  }
  function refreshCoordinates(){
    cancelAllStats();
    clearSelection?.();
    dataset=summary=null;
    if(on&&context?.eligible)redraw();
  }
  function close(){
    window.removeEventListener('map-store-selected',handleSelection);
    window.removeEventListener('map-coordinate-updated',refreshCoordinates);
    on=false;
    viewChange++;
    panel.hidden=toolbar.hidden=true;
    clearShapes();
    cancelAllStats();dismiss?.();dismiss=null;
    analysis.open=false;body.replaceChildren();
    brandView=null;context=dataset=summary=listing=null;
    province=district=activeStore='';
    areas.open=false;
    search.value='';
    toolbar.title='';
    for(const value of values)value.title=value.textContent='';
    if(!nationalListKey)brandList.replaceChildren();
    stores.replaceChildren();
    areaList.replaceChildren();
    scale.replaceChildren();
    trail.replaceChildren();
    heading.title=heading.textContent='';
  }
  return {
    open(map){
      if(on)return;
      on=true;
      window.addEventListener('map-store-selected',handleSelection);
      window.addEventListener('map-coordinate-updated',refreshCoordinates);
      // Let Chrome finish switching workspaces before laying out national polygons.
      const entering=++viewChange;
      const enter=()=>{if(on&&entering===viewChange)void goTo('','',map);};
      if(typeof scheduler!=='undefined'&&scheduler.yield)void scheduler.yield().then(enter);
      else enter();
    },
    close,
    reset(){
      close();
      nationalListKey=null;brandList.replaceChildren();
      classification=new WeakMap();selectedBrands=null;
      setCollapsed(false);
    },
    prepare,setVisibleStores,decorateDetail,
    contains:code=>Boolean(on&&summary?.codes.has(code))
  };
}
