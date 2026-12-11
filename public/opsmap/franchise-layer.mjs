import {brandAliases} from './franchise-brands.mjs';
import {coarseBoundaryPath,loadCoarseMapBoundaries} from './map-boundary-assets.mjs';

const fold = value => String(value ?? '').normalize('NFKC').toLowerCase().replace(/[^a-z0-9가-힣]/g, '');
const excluded = /^(?:[\[(]\s*RS\s*[\])]|RS|[\[(]\s*N\s*\+\s*[\])]|N\s*\+|네이버\s*플러스)/i;
const decorations = /^(?:(?:[\[(](?:신|구|직영|신규|이전|중단|중단예정|종료|폐업|폐점|페점|양수|양도|로얄티\s*미지급)[\])]|(?:\(주\)|주식회사)|(?:[aso]|fr)\s*[-_]|\d{2,4}\s*[.)_-])\s*[-_]*\s*)+/i;
const aliases = Object.entries(brandAliases).flatMap(([brand, names]) =>
  names.map(name => ({brand, alias:fold(name)}))).sort((a,b) => b.alias.length-a.alias.length);
const matchingAlias = text => aliases.find(({alias}) => text.startsWith(alias));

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

export function franchiseBusinesses(rows, latest, regions, isLocated) {
  const entries=[], seen=new Set();
  for (const row of rows) {
    const code=row.customerCode;
    if (!code || seen.has(code) || !latest.has(code) || row.virtual || row.deliveryOnly ||
        row.raw?.deliveryOnly || row.customerRegistryStatus==='DELETED') continue;
    seen.add(code);
    const brand=classifyFranchise(row.customerName);
    if (!brand) continue;
    entries.push({code,brand,located:isLocated(row),...regions.identify(row.address)});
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
const shades=['#ddebf8','#a4c7ec','#5d98d3','#235f9b','#113c70'];
const sorted = counts => [...counts].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0],'ko'));
const format = count => number.format(count)+'곳';
const tint = (count,maximum) => count===0?'#e5eaf0':shades[Math.min(4,Math.floor(5*Math.sqrt(count/maximum)))];

function el(tag,className,text) {
  const node=document.createElement(tag);
  if(className)node.className=className;
  if(text)node.textContent=text;
  return node;
}
function button(text,action) {
  const node=el('button','',text);
  node.type='button';
  node.addEventListener('click',action);
  return node;
}

export function mountFranchiseLayer({host,regions,maps,redraw}) {
  let on=false, selectedBrands=null, province='', district='';
  let context,dataset,summary,wholeSummary,rendered,viewChange=0;
  const panel=el('section','franchisePanel');
  panel.id='franchisePanel';
  panel.hidden=true;
  panel.setAttribute('aria-label','프랜차이즈 분포');
  const toolbar=el('div','franchiseToolbar');
  const selector=el('details','franchiseSelector');
  const selectorTitle=el('summary','','전체 브랜드');
  const picker=el('div','franchisePicker');
  const search=el('input','franchiseSearch');
  search.type='search';
  search.placeholder='브랜드명 검색';
  search.setAttribute('aria-label','브랜드명 검색');
  const brandList=el('div','franchiseBrandList');
  const actions=el('div','franchiseActions');
  actions.append(button('전체 선택',()=>chooseBrands(null)),button('선택 해제',()=>chooseBrands(new Set())));
  picker.append(search,actions,brandList);
  selector.append(selectorTitle,picker);
  const back=button('전국',()=>goTo(''));
  const parent=button('',()=>goTo(province));
  const current=el('span','franchiseCrumb');
  const trail=el('nav','franchiseTrail');
  trail.setAttribute('aria-label','분포 단계');
  trail.append(back,parent,current);
  const status=el('div','franchiseStatus');
  status.setAttribute('role','status');
  const scale=el('div','franchiseScale','적음');
  scale.setAttribute('aria-label','사업장 수가 많을수록 진한 파랑');
  for(const color of shades){
    const chip=el('i');
    chip.style.backgroundColor=color;
    scale.append(chip);
  }
  scale.append('많음');
  toolbar.append(selector,trail,status,scale);
  const areas=el('select','franchiseAreaSelect');
  areas.setAttribute('aria-label','권역 바로가기');
  toolbar.append(areas);
  const details=el('section','franchiseDetails');
  details.hidden=true;
  details.setAttribute('aria-label','선택한 권역 현황');
  panel.append(toolbar,details);
  host.append(panel);
  selector.addEventListener('toggle',()=>{if(selector.open)drawBrands();});
  search.addEventListener('input',drawBrands);
  areas.addEventListener('change',()=>{if(areas.value)openArea(areas.value);});

  function chooseBrands(value,focusBrand) {
    selectedBrands=value;
    summary=null;
    redraw();
    if(focusBrand)[...brandList.querySelectorAll('input')].find(node=>node.value===focusBrand)?.focus();
  }
  function drawBrands() {
    if(!selector.open||!summary)return;
    const term=fold(search.value);
    const options=sorted(summary.brands).filter(([name])=>fold(name).includes(term)||
      brandAliases[name].some(alias=>fold(alias).includes(term)));
    brandList.replaceChildren(...options.map(([brand,count])=>{
      const option=el('div','franchiseBrandOption');
      const label=el('label','franchiseBrandName');
      const check=el('input');
      check.type='checkbox';
      check.value=brand;
      check.checked=!selectedBrands||selectedBrands.has(brand);
      check.onchange=()=>{
        const next=new Set(selectedBrands??summary.brands.keys());
        if(check.checked)next.add(brand);
        else next.delete(brand);
        chooseBrands(next,brand);
      };
      const single=button('이 브랜드만',()=>{chooseBrands(new Set([brand]));selector.open=false;selectorTitle.focus();});
      single.setAttribute('aria-label',brand+'만 보기');
      label.append(check,el('span','',brand),el('small','',format(count)));
      option.append(label,single);
      return option;
    }));
    if(!options.length)brandList.append(el('p','','일치하는 브랜드가 없습니다.'));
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
    for(const [, ,parts] of rows)for(const rings of parts)for(const [lng,lat] of rings[0]){
      south=Math.min(south,lat);north=Math.max(north,lat);
      west=Math.min(west,lng);east=Math.max(east,lng);
    }
    if(!Number.isFinite(south))return;
    const bounds=new maps.LatLngBounds(new maps.LatLng(south,west),new maps.LatLng(north,east));
    context.map.setBounds(bounds,115,38,38,38);
  }
  async function goTo(nextProvince,nextDistrict='',owner=context?.map){
    const change=++viewChange;
    province=nextProvince;
    district=nextDistrict;
    summary=null;
    selector.open=false;
    redraw();
    try {
      const rows=await loadCoarseMapBoundaries(nextDistrict?nextProvince:'');
      if(!on||context?.map!==owner||!context.eligible||change!==viewChange)return;
      const name=nextDistrict||nextProvince;
      fit(name?rows.filter(([label])=>label===name):rows);
    }catch{
      if(on&&context?.map===owner&&change===viewChange)status.textContent='공식 경계를 불러오지 못했습니다.';
    }
  }
  function openArea(name){
    if(!province)void goTo(name);
    else if(name!==district)void goTo(province,name);
  }
  function drawDetails(){
    const name=district||province;
    details.hidden=!name;
    details.replaceChildren();
    if(!name)return;
    const selected=summary.areas.get(name);
    const all=wholeSummary.areas.get(name);
    const header=el('div','franchiseDetailsHeader');
    header.append(el('h2','',name),button('닫기',()=>{details.hidden=true;}));
    details.append(header,el('p','franchiseCounts','선택 브랜드 '+format(selected?.total??0)+
      '  /  전체 '+format(all?.total??0)+' · 좌표 미확인 '+format(selected?.missing??0)));
    if(district&&context.map.getLevel()>5&&selected?.total>selected?.missing){
      const showPins=button('매장 핀 보기',()=>{
        const entry=dataset.entries.find(item=>item.district?.label===district&&item.located&&
          (!selectedBrands||selectedBrands.has(item.brand)));
        const row=dataset.rows.find(item=>item.customerCode===entry?.code);
        if(row){
          viewChange++;
          context.map.setCenter(new maps.LatLng(row.lat,row.lng));
          context.map.setLevel(5);
        }
      });
      showPins.className='franchiseShowPins';
      details.append(showPins);
    }
    const rank=el('ol','franchiseRank');
    for(const [brand,count] of sorted(all?.brands??[])){
      const line=el('li');
      if(selectedBrands?.has(brand))line.dataset.chosen='true';
      line.append(el('span','',brand),el('b','',format(count)));
      rank.append(line);
    }
    if(!rank.children.length)rank.append(el('li','','집계된 사업장이 없습니다.'));
    details.append(rank);
  }
  function placeLabels({map,labels}) {
    if(!labels.length||!window.MapViewPolicy?.placeOverlayLabels)return;
    const projection=map.getProjection();
    const anchors=labels.map(({name,node,position,count})=>{
      const {x,y}=projection.containerPointFromCoords(position);
      const width=node.offsetWidth||node.textContent.length*9+8;
      return {id:name,left:x-width/2,top:y-10,width,height:20,priority:count,x,y};
    });
    const toolbarRect=toolbar.getBoundingClientRect(),hostRect=host.getBoundingClientRect();
    const limit={left:6,top:Math.max(6,toolbarRect.bottom-hostRect.top+6),right:host.clientWidth-6,bottom:host.clientHeight-10};
    const placements=new Map(window.MapViewPolicy.placeOverlayLabels(anchors,limit,[],{maxColumns:1,maxRows:2})
      .map(item=>[item.id,item]));
    for(const [i,{name,node,overlay}] of labels.entries()){
      const point=placements.get(name);
      node.hidden=!point||point.hidden;
      if(!node.hidden){
        const {x,y}=anchors[i];
        overlay.setPosition(projection.coordsFromContainerPoint(new maps.Point(x+point.x,y+point.y)));
      }
    }
  }
  async function drawShapes(map,target,scopeSummary){
    if(rendered?.map===map&&rendered.target===target&&rendered.summary===scopeSummary){
      placeLabels(rendered);
      return;
    }
    clearShapes();
    const request={map,target,summary:scopeSummary,polygons:[],labels:[]};
    rendered=request;
    try {
      let rows=await loadCoarseMapBoundaries(target);
      if(rendered!==request)return;
      if(district)rows=rows.filter(([name])=>name===district);
      const maximum=Math.max(1,...rows.map(([name])=>scopeSummary.areas.get(name)?.total??0));
      areas.replaceChildren(new Option('권역 바로가기',''),...rows.map(([name])=>
        new Option(name+' · '+format(scopeSummary.areas.get(name)?.total??0),name)));
      for(const [name,[lng,lat],parts] of rows){
        const count=scopeSummary.areas.get(name)?.total??0;
        const path=coarseBoundaryPath(parts,maps);
        const polygon=new maps.Polygon({path,fillColor:tint(count,maximum),fillOpacity:count ? 0.62 : 0.19,
          strokeColor:'#375d81',strokeOpacity:.84,strokeWeight:1.5,zIndex:3});
        const onClick=()=>openArea(name);
        maps.event.addListener(polygon,'click',onClick);
        polygon.setMap(map);
        request.polygons.push({polygon,onClick});
        if(!target&&count){
          const short=Object.keys(provinceAliases).find(alias=>provinceAliases[alias]===name)??name;
          const node=button(short+' '+format(count),()=>openArea(name));
          node.className='franchiseAreaLabel';
          node.setAttribute('aria-label',name+' '+format(count));
          const position=new maps.LatLng(lat,lng);
          const overlay=new maps.CustomOverlay({position,content:node,xAnchor:.5,yAnchor:.5,zIndex:6,clickable:true});
          overlay.setMap(map);
          request.labels.push({name,node,count,position,overlay});
        }
      }
      placeLabels(request);
    }catch{
      if(rendered===request){clearShapes();status.textContent='공식 경계를 불러오지 못했습니다.';}
    }
  }

  function prepare(next) {
    context=next;
    const visible=on&&next.eligible;
    panel.hidden=!visible;
    if(!visible||!next.latest){
      clearShapes();
      if(visible)status.textContent=next.notice||'최근 90일 확정배차 확인 중';
      return visible?{pins:false}:null;
    }
    if(dataset?.rows!==next.rows||dataset?.latest!==next.latest){
      dataset={rows:next.rows,latest:next.latest,entries:franchiseBusinesses(next.rows,next.latest,regions,next.isLocated)};
      summary=null;
    }
    const scope=district?'district':'province';
    if(!summary){
      summary=summarizeFranchises(dataset.entries,selectedBrands,scope);
      wholeSummary=selectedBrands?summarizeFranchises(dataset.entries,null,scope):summary;
      drawBrands();
      drawDetails();
    }
    const area=summary.areas.get(district||province);
    const stores=next.map.getLevel()<=5&&Boolean(district);
    panel.dataset.storeScale=String(stores);
    const unknown=summary.areas.get('권역 미확인')?.total??0;
    parent.hidden=!province;
    parent.textContent=province;
    current.textContent=district?district.split(' ').slice(1).join(' '):'';
    selectorTitle.textContent=selectedBrands
      ?selectedBrands.size===1?[...selectedBrands][0]:'브랜드 '+selectedBrands.size+'개 선택'
      :'전체 브랜드';
    status.textContent=format(province?area?.total??0:summary.total)+' · 좌표 미확인 '+format(province?area?.missing??0:summary.missing)+
      (!province&&unknown?' · 권역 미확인 '+format(unknown):'');
    status.title=next.notice??'';
    scale.hidden=stores;
    areas.hidden=stores||Boolean(district);
    if(stores)clearShapes();
    else {
      let shapeSummary=summary;
      if(province&&!district){
        if(!dataset.districtSummary||dataset.districtSelection!==selectedBrands){
          dataset.districtSelection=selectedBrands;
          dataset.districtSummary=summarizeFranchises(dataset.entries,selectedBrands,'district');
        }
        shapeSummary=dataset.districtSummary;
      }
      void drawShapes(next.map,province,shapeSummary);
    }
    if(!stores)return {pins:false};
    const codes=new Map();
    for(const item of dataset.entries)if(item.located&&item.province?.label===province&&
        (!district||item.district?.label===district)&&summary.byCode.has(item.code)){
      codes.set(item.code,item.brand);
    }
    return {pins:true,codes};
  }
  function close(){
    on=false;
    viewChange++;
    panel.hidden=true;
    clearShapes();
    context=dataset=summary=wholeSummary=null;
    province=district='';
    selector.open=false;
    search.value='';
    brandList.replaceChildren();
    details.replaceChildren();
    areas.replaceChildren();
  }
  return {
    open(map){
      if(on)return;
      on=true;
      void goTo('','',map);
    },
    close,
    reset(){
      close();
      selectedBrands=null;
    },
    prepare
  };
}
