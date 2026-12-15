// Mounted only inside the active adjacent-route control. The grid and all
// customer references belong to that one view of the verified ledger.
export function mountAdjacentPanel(host,{vehicleColor,vehicleLabel,esc,matchingPairs,onExpand,onGroup,onRelation,onStore}){
  const root=document.createElement('div');
  root.id='adjacentPairs';
  root.innerHTML=`<style>
#adjacentOptions #adjacentResult{padding:5px 0 1px}
.adjacent-mode:has(#adjacentRelations>.pair-actions) #map .marker.approvedMarker.selected .pin{background-color:var(--pin);outline:2px solid #ad1457}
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
#adjacentPanel i{font-style:normal;color:#71829e;font-weight:400}
#adjacentPanel .pair-heading{display:flex;align-items:center;justify-content:space-between;padding:3px;font-size:12px}
#adjacentPairs #adjacentRelations{max-height:min(34vh,310px);overflow:auto;overscroll-behavior:contain;margin-top:6px}
#adjacentPairs #adjacentRelations button{height:auto;text-align:left;font-size:12px;line-height:1.4}
#adjacentPairs #adjacentRelations .pair-row{width:100%;display:grid;align-items:center;grid-template-columns:minmax(0,1fr) auto auto auto;gap:5px;min-height:38px;padding:6px 3px;border-radius:0;border-top:1px solid #e8eef6}
#adjacentPairs #adjacentRelations .pair-row small{color:#536480;font-size:11px;text-align:right;min-width:42px}
#adjacentPairs #adjacentRelations .pair-edge{grid-template-columns:minmax(0,1fr) auto}
#adjacentPairs #adjacentRelations .pair-edge b{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere;white-space:normal;font-weight:600}
#adjacentPairs #adjacentRelations button:hover,#adjacentPairs #adjacentRelations button[aria-pressed=true],#adjacentPairs #adjacentFold:hover{background:#edf4ff}
#adjacentPairs #adjacentRelations .pair-actions{display:flex;gap:5px;padding:2px 4px 5px;background:#edf4ff}
#adjacentPairs #adjacentRelations .pair-actions button{min-height:28px;text-align:center;font-size:11px;padding:3px}
#adjacentPairs #adjacentRelations p{text-align:center;color:#637494}
</style>
<button type="button" id="adjacentFold" aria-controls="adjacentPanel" aria-label="호차별 인접 현황" aria-expanded="false"></button>
<section id="adjacentPanel" hidden>
  <div data-find><label for="adjacentQuery">호차별 인접 현황</label>
    <input id="adjacentQuery" type="search" placeholder="호차번호 · 매장명 검색" autocomplete="off">
  </div>
  <div data-pair hidden><button type="button" id="adjacentBack">‹ 인접호차 목록</button><div class="pair-heading"></div></div>
  <div id="adjacentRelations"></div>
</section>`;
  host.append(root);
  const get=selector=>root.querySelector(selector);
  const fold=get('#adjacentFold'),panel=get('#adjacentPanel'),list=get('#adjacentRelations');
  const search=get('#adjacentQuery'),find=get('[data-find]'),head=get('[data-pair]');
  let grid,radius,excludeNew,group,items=[],shown=0,previous,active;
  const badge=route=>`<b style="color:${vehicleColor(route)}">${esc(vehicleLabel(route))}</b>`;
  const title=g=>`<strong>${badge(g.left)}<i>↔</i>${badge(g.right)}</strong>`;
  const name=row=>`<b style="color:${vehicleColor(row.baseVehicle)}" title="${esc(row.customerName)} · ${esc(row.customerCode)}">${esc(row.customerName||row.customerCode)}</b>`;
  const summary=(g,i)=>`<button type="button" class="pair-row" data-index="${i}">${title(g)}<span>${g.stores.size}곳</span><small>${+g.min.toFixed(1)}m</small><i>›</i></button>`;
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
      get('.pair-heading').innerHTML=title(group)+`<span>${group.stores.size}곳 · ${group.count}건</span>`;
      items=grid.relations(group,radius);
    }else items=matchingPairs(grid.pairs(radius,excludeNew),search.value);
    list.replaceChildren();
    shown=0;
    if(items.length)append(restore?.shown);
    else list.innerHTML='<p>해당 인접호차가 없습니다.</p>';
    list.scrollTop=restore?.top||0;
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
  search.oninput=()=>{if(grid)render();};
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
      group=item;
      render();
      onGroup(group);
      return;
    }
    onRelation(item);
    unselect();
    active=button;
    active.setAttribute('aria-pressed','true');
    active.insertAdjacentHTML('afterend',`<div class="pair-actions">
      <button type="button" data-member="left">${badge(group.left)} 상세</button>
      <button type="button" data-member="right">${badge(group.right)} 상세</button></div>`);
    if(active.nextElementSibling.offsetHeight+active.getBoundingClientRect().bottom>list.getBoundingClientRect().bottom){
      active.nextElementSibling.scrollIntoView({block:'nearest'});
    }
  };
  return {
    update(next,meters,exclude){
      unselect();
      grid=next;radius=meters;excludeNew=exclude;
      group=previous=null;items=[];list.replaceChildren();shown=0;
      head.hidden=true;find.hidden=false;
      get('.pair-heading').replaceChildren();
      fold.disabled=search.disabled=!grid;
      if(grid&&!panel.hidden)render();
    },
    unselect,collapse,
    destroy(){root.remove();}
  };
}
