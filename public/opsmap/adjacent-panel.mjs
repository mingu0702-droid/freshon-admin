// One non-interactive canvas below the exact, selectable pair pins. The SDK
// moves its pane while dragging. Only the visible area is repainted on idle.
export function createAdjacentBackdrop(map){
  const canvas=document.createElement('canvas');
  canvas.className='adjacent-context';
  canvas.style.cssText='position:absolute;pointer-events:none;opacity:.46;z-index:0';
  canvas.setAttribute('aria-hidden','true');
  const ctx=canvas.getContext('2d');
  class Backdrop extends kakao.maps.AbstractOverlay {
    onAdd(){this.getPanels().overlayLayer.append(canvas);}
    onRemove(){canvas.remove();canvas.width=canvas.height=0;}
    draw(){
      if(!this.center)return;
      const pt=this.getProjection().pointFromCoords(this.center);
      canvas.style.left=Math.round(pt.x-canvas.width/2)+'px';
      canvas.style.top=Math.round(pt.y-canvas.height/2)+'px';
      canvas.hidden=map.getLevel()!==this.level;
    }
    paint(view,viewport,bounds,project){
      const center=map.getCenter(),level=map.getLevel();
      const stamp=[center.getLat(),center.getLng(),level,viewport.width,viewport.height].join('|');
      if(this.stamp===stamp||!bounds)return;
      this.stamp=stamp;this.center=center;this.level=level;
      if(canvas.width!==viewport.width)canvas.width=viewport.width;
      if(canvas.height!==viewport.height)canvas.height=viewport.height;
      this.draw();
      ctx.clearRect(0,0,canvas.width,canvas.height);
      ctx.fillStyle='#77879a';ctx.strokeStyle='#fff';ctx.lineWidth=1.4;
      const size=level<=5?7:level<=7?5:3;
      ctx.beginPath();
      view.contextIndex.query(bounds).forEach(row=>{
        if(view.pairCodes.has(row.customerCode)||view.excludeNew&&row.baseVehicle==='오산신규'||
          view.excludeCheok&&String(row.baseVehicle).startsWith('척'))return;
        const {x,y}=project(row);
        if(x<0||y<0||x>canvas.width||y>canvas.height)return;
        ctx.moveTo(x,y);
        ctx.arc(x,y-1.65*size,size,Math.PI*.8,Math.PI*2.2);
        ctx.closePath();
      });
      ctx.fill();ctx.stroke();
    }
  }
  const layer=new Backdrop();layer.setMap(map);return layer;
}

// Mounted only inside the active adjacent-route control. The grid and all
// customer references belong to that one view of the verified ledger.
export function mountAdjacentPanel(host,{vehicleLabel,esc,filterPairs,onFilter,onExpand,onGroup,onRelation,onStore}){
  const root=document.createElement('div');
  root.id='adjacentPairs';
  root.innerHTML=`<style>
.approvedShellCandidate.adjacent-mode #mapTopControls:has(#adjacentFold[aria-expanded="true"]){width:min(310px,calc(100vw - 44px))}
#adjacentOptions #adjacentResult{padding:5px 0 1px}
.adjacent-mode{--adj-base:#1D4ED8;--adj-peer:#EA580C}
.adjacent-mode #map .marker.approvedMarker[data-side=base]{--side:var(--adj-base)}
.adjacent-mode #map .marker.approvedMarker[data-side=peer]{--side:var(--adj-peer)}
.adjacent-mode #map .marker.approvedMarker[data-side=both]{--side:linear-gradient(225deg,var(--adj-base) 50%,var(--adj-peer) 50%)}
.adjacent-mode #map .marker.approvedMarker[data-side=both][data-reversed]{--side:linear-gradient(225deg,var(--adj-peer) 50%,var(--adj-base) 50%)}
.adjacent-mode #map .marker.approvedMarker[data-side=both] .pin{width:43px;height:43px}
.adjacent-mode #map .marker.approvedMarker[data-side] .pin span{color:#fff;font-weight:800;text-shadow:0 1px 2px #1f293780}
.adjacent-mode #map div:has(> button.marker[data-side]:is(:hover,:focus-visible)){z-index:65!important}
.adjacent-mode #periodStoreList [data-side=base] .vehicleColorBadge,.adjacent-mode .adjacentList [data-side=base] b{--vehicle-color:var(--adj-base)!important;color:var(--adj-base)}
.adjacent-mode #periodStoreList [data-side=peer] .vehicleColorBadge,.adjacent-mode .adjacentList [data-side=peer] b{--vehicle-color:var(--adj-peer)!important;color:var(--adj-peer)}
#adjacentPanel .pair-totals b::before,#adjacentRelations .pair-edge b::before{content:'';display:inline-block;width:8px;height:8px;margin:0 5px 1px 0;background:var(--adj-base);border-radius:50%}
#adjacentPanel .pair-totals>div+div b::before,#adjacentRelations .pair-edge b+b::before{background:var(--adj-peer)}
#adjacentPanel .pair-edge b{color:#17202e}
.adjacent-mode #map .marker.approvedMarker[data-side] .pin{background:var(--side);color:white;box-shadow:0 1px 4px #12335855}
.adjacent-mode #map .marker.approvedMarker[data-side].selected .pin{outline:2px solid #152942;outline-offset:1px}
.adjacent-mode #map .marker.approvedMarker[data-focus=other]{opacity:.44;filter:grayscale(1)}
.adjacent-mode #map .marker.approvedMarker[data-focus=other]:hover{opacity:1;filter:none}
.adjacent-mode #map .marker.approvedMarker[data-focus=neighbor] .pin{outline:2px solid #fff;box-shadow:0 0 0 4px #24304988}
.adjacent-mode #map .marker.approvedMarker[data-focus=anchor] .pin{outline:3px solid #11284a;outline-offset:1px}
.adjacent-mode #map .marker.approvedMarker[data-side] .pin:before{display:none!important}
#adjacentPanel .pair-note{display:block;font-size:11px;color:#546882;padding:0 2px;text-align:left;white-space:nowrap}
#adjacentPanel .pair-totals{display:grid;grid-template-columns:1fr 1fr;gap:6px;white-space:nowrap;text-align:left}
#adjacentPanel .pair-totals>div{display:flex;justify-content:space-between;align-items:center;padding:6px 7px;background:#edf4ff;border-radius:6px;color:#124eb5}
#adjacentPanel .pair-totals>div+div{background:#fff1e6;color:#a63e00}
#adjacentPanel .pair-stats{display:grid;grid-template-columns:1fr 1fr;gap:4px 12px;padding:7px 4px;border-bottom:1px solid #dbe4f1}
#adjacentPanel .pair-stats>span{display:flex;justify-content:space-between;color:#52647d;white-space:nowrap;font-size:11px;align-items:center}
#adjacentPanel .pair-stats b{font-size:12px;color:#192f50}
#adjacentPairs{grid-column:1/-1;min-width:0;color:#203556;font-size:12px;font-variant-numeric:tabular-nums}
#adjacentPairs [hidden]{display:none!important}
#adjacentPairs #adjacentFold{height:19px;min-height:19px;width:100%;padding:0;display:grid;place-items:center}
#adjacentFold:before{content:'';width:7px;height:7px;border:solid #48668d;border-width:0 2px 2px 0;transform:translateY(-2px) rotate(45deg)}
#adjacentFold[aria-expanded=true]:before{transform:translateY(2px) rotate(225deg)}
#adjacentPanel{margin:0;padding:6px 5px 3px;border-top:1px solid #dbe4f1}
#adjacentPanel label{display:block;font-size:13px;font-weight:700;margin:3px 4px 6px}
#adjacentPanel input{box-sizing:border-box;width:100%;height:32px;padding:5px 8px;border:1px solid #d6dfef;border-radius:6px;font:inherit;background:white;color:#182e4e}
#adjacentPanel #adjacentBack{min-height:26px;padding:3px;color:#2258b5;font-size:12px}
#adjacentPanel strong{display:flex;align-items:center;gap:4px;white-space:nowrap}
#adjacentPanel .pair-filters{display:grid;grid-template-columns:1fr 1fr 1.48fr;gap:5px;margin:8px 0 6px}
#adjacentPanel .pair-filters label{margin:0;min-width:0;font-size:11px;color:#44536b;text-align:left}
#adjacentPanel .pair-filters select{display:block;box-sizing:border-box;width:100%;min-width:0;height:30px;margin-top:3px;padding:3px 1px 3px 4px;border:1px solid #d6dfef;border-radius:5px;background:white;color:#203556;font-size:12px;font-weight:500}
#adjacentPanel .pair-filters select:disabled{background:#f7f9fc;color:#687890}
#adjacentPanel .pair-base{color:#174ba3;font-weight:700}
#adjacentPanel .pair-peer{color:#344157;font-weight:600}
#adjacentPanel .pair-heading{font-size:12px;margin-top:3px}
#adjacentPairs #adjacentRelations{max-height:min(34vh,310px,max(80px,100dvh - 414px));overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain;margin-top:6px}
#adjacentPairs #adjacentRelations button{height:auto;text-align:left;font-size:12px;line-height:1.4}
#adjacentPairs #adjacentRelations .pair-row,#adjacentRelations .pair-columns{box-sizing:border-box;width:100%;display:grid;align-items:center;grid-template-columns:1fr 1fr 1.12fr 1fr;gap:3px;padding:6px 5px;text-align:left;white-space:nowrap}
#adjacentPairs #adjacentRelations .pair-row{min-height:35px;border-radius:0;border-top:1px solid #e8eef6;font-weight:400}
#adjacentRelations .pair-columns{position:sticky;top:0;z-index:1;background:#f4f6fa;color:#536480;font-size:11px;font-weight:600}
#adjacentRelations .pair-columns span:nth-child(n+3),#adjacentRelations .pair-row:not(.pair-edge) span{text-align:right}
#adjacentRelations .pair-row b{overflow:hidden;text-overflow:ellipsis}
#adjacentPairs #adjacentRelations .pair-row:not(.pair-edge) span{color:#344157;font-weight:400}
#adjacentPairs #adjacentRelations .pair-row small{color:#536480;font-size:11px;text-align:right;min-width:42px}
#adjacentPairs #adjacentRelations .pair-edge{grid-template-columns:minmax(0,1fr) auto}
#adjacentPairs #adjacentRelations .pair-edge b{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere;white-space:normal;font-weight:600}
#adjacentPairs #adjacentRelations button:hover,#adjacentPairs #adjacentFold:hover{background:#f7f8fa}
#adjacentPairs #adjacentRelations button[aria-pressed=true]{background:#edf4ff}
#adjacentPairs #adjacentRelations .pair-actions{display:flex;gap:5px;padding:2px 4px 5px;background:#edf4ff}
#adjacentPairs #adjacentRelations .pair-actions button{min-height:28px;text-align:center;font-size:11px;padding:3px}
#adjacentPairs #adjacentRelations p{text-align:center;color:#637494}
</style>
<button type="button" id="adjacentFold" aria-controls="adjacentPanel" aria-label="호차별 인접 현황" aria-expanded="false"></button>
<section id="adjacentPanel" hidden>
  <div data-find><label for="adjacentQuery">호차별 인접 현황</label>
    <input id="adjacentQuery" type="search" placeholder="호차번호 · 매장명 검색" autocomplete="off">
    <div class="pair-filters">
      <label>기준호차<select id="adjacentBase"></select></label>
      <label>상대호차<select id="adjacentPeer"></select></label>
      <label>정렬<select id="adjacentSort">
        <option value="number">호차번호순</option>
        <option value="distance">최단거리순</option>
        <option value="stores">인접 매장 많은 순</option>
      </select></label>
    </div>
    <small class="pair-note">인접 사업장은 두 호차의 고유 사업장 합계입니다.</small>
  </div>
  <div data-pair hidden><button type="button" id="adjacentBack">‹ 인접호차 목록</button><div class="pair-heading"></div></div>
  <div id="adjacentRelations"></div>
</section>`;
  host.append(root);
  const get=selector=>root.querySelector(selector);
  const fold=get('#adjacentFold'),panel=get('#adjacentPanel'),list=get('#adjacentRelations');
  const search=get('#adjacentQuery'),find=get('[data-find]'),head=get('[data-pair]');
  const base=get('#adjacentBase'),peer=get('#adjacentPeer'),sort=get('#adjacentSort');
  let grid,radius,excludeNew,excludeCheok,group,items=[],shown=0,previous,active,lastPair;
  const badge=(route,role)=>`<b class="pair-${role}">${esc(vehicleLabel(route))}</b>`;
  function title(g){
    const counts=new Map([[g.left,new Set()],[g.right,new Set()]]);
    for(const row of g.stores)counts.get(String(row.baseVehicle).trim()).add(row.customerCode);
    const side=(route,role)=>`<div><b>${role} ${esc(vehicleLabel(route))}</b><span>${counts.get(route).size}개소</span></div>`;
    return `<div class="pair-totals">${side(g.left,'기준')}${side(g.right,'상대')}</div>
      <div class="pair-stats"><span>인접 사업장<b>${g.stores.size}개소</b></span><span>인접 관계<b>${g.count.toLocaleString('ko-KR')}건</b></span>
      <span>최단거리<b>${+g.min.toFixed(1)}m</b></span><span>적용 반경<b>${radius===1000?'1km':radius+'m'}</b></span></div>`;
  }
  const name=row=>`<b title="${esc(row.customerName)} · ${esc(row.customerCode)}">${esc(row.customerName||row.customerCode)}</b>`;
  const summary=(g,i)=>`<button type="button" class="pair-row" data-index="${i}" aria-pressed="${lastPair===g.left+'|'+g.right}">
    ${badge(g.left,'base')}${badge(g.right,'peer')}<span>${g.stores.size}개소</span><span>${+g.min.toFixed(1)}m</span></button>`;
  function setRoutes(select,routes,value){
    const options='<option value="">전체</option>'+routes.map(route=>
      `<option value="${esc(route)}">${esc(vehicleLabel(route))}</option>`).join('');
    if(select.innerHTML!==options)select.innerHTML=options;
    select.value=value;
    select.disabled=!routes.length;
  }
  function filters(){
    const result=filterPairs(grid.pairs(radius,excludeNew,excludeCheok),{
      base:base.value,peer:peer.value,sort:sort.value,query:search.value
    });
    setRoutes(base,result.bases,result.base);
    setRoutes(peer,result.peers,result.peer);
    items=result.items;
    if(result.base&&result.peer)lastPair=result.base+'|'+result.peer;
    return {base:result.base,peer:result.peer};
  }
  const edge=(item,i)=>`<button type="button" class="pair-row pair-edge" data-index="${i}" aria-pressed="false">
    <span>${name(item.left)}${name(item.right)}</span><small>${item.meters.toFixed(2)}m</small></button>`;
  function append(count=32){
    const end=Math.min(shown+count,items.length);
    if(end<=shown)return;
    const format=group?edge:summary;
    let html='';
    for(;shown<end;shown++)html+=format(items[shown],shown);
    list.insertAdjacentHTML('beforeend',html);
  }
  function unselect(){
    if(!active)return;
    active.setAttribute('aria-pressed','false');
    get('.pair-actions')?.remove();
    active=null;
  }
  function render(restore){
    unselect();
    find.hidden=!!group;head.hidden=!group;
    if(group){
      get('.pair-heading').innerHTML=title(group);
      items=grid.relations(group,radius);
    }
    const selected=group?undefined:filters();
    list.replaceChildren();
    if(!group)get('.pair-heading').replaceChildren();
    if(!group)list.innerHTML='<div class="pair-columns"><span>기준호차</span><span>상대호차</span><span>인접 사업장</span><span>최단거리</span></div>';
    shown=0;
    if(items.length)append(restore?.shown);
    else list.insertAdjacentHTML('beforeend','<p>해당 인접호차가 없습니다.</p>');
    list.scrollTop=restore?.top||0;
    return selected;
  }
  function collapse(){
    panel.hidden=true;
    fold.setAttribute('aria-expanded','false');
  }
  fold.onclick=()=>{
    if(!panel.hidden)return collapse();
    if(!grid)return;
    onExpand();
    fold.setAttribute('aria-expanded','true');
    panel.hidden=false;
    if(!list.childElementCount)render();
  };
  search.oninput=sort.onchange=()=>{if(grid&&!group)render();};
  base.onchange=peer.onchange=e=>{
    if(!grid||group)return;
    if(e.target===base)peer.value='';
    lastPair=null;
    onFilter(render());
  };
  list.onscroll=()=>{if(list.scrollTop+list.clientHeight>=list.scrollHeight-90)append();};
  get('#adjacentBack').onclick=()=>{
    group=null;
    render(previous);
    previous=null;
    onGroup(null);
  };
  list.onclick=e=>{
    const detail=e.target.closest('[data-member]');
    if(detail&&active){
      onStore(items[Number(active.dataset.index)][detail.dataset.member]);
      return;
    }
    const button=e.target.closest('[data-index]');
    if(!button)return;
    const item=items[Number(button.dataset.index)];
    if(!group){
      previous={shown,top:list.scrollTop};
      group=item;lastPair=item.left+'|'+item.right;
      render();
      onGroup(group,items);
      return;
    }
    onRelation(item,e.target.closest('b')===button.querySelector('b:last-child')?'right':'left');
    unselect();
    active=button;
    active.setAttribute('aria-pressed','true');
    active.insertAdjacentHTML('afterend',`<div class="pair-actions">
      <button type="button" data-member="left">${badge(group.left,'base')} 상세</button>
      <button type="button" data-member="right">${badge(group.right,'peer')} 상세</button></div>`);
    if(active.nextElementSibling.offsetHeight+active.getBoundingClientRect().bottom>list.getBoundingClientRect().bottom){
      active.nextElementSibling.scrollIntoView({block:'nearest'});
    }
  };
  return {
    update(next,meters,exclude,cheok){
      unselect();
      grid=next;radius=meters;excludeNew=exclude;excludeCheok=cheok;
      group=previous=null;items=[];list.replaceChildren();shown=0;
      head.hidden=true;find.hidden=false;
      get('.pair-heading').replaceChildren();
      fold.disabled=search.disabled=!grid;
      lastPair=null;
      if(!grid)return;
      if(!panel.hidden)return render();
      if(base.value||peer.value)return filters();
    },
    unselect,collapse,
    destroy(){root.remove();}
  };
}
