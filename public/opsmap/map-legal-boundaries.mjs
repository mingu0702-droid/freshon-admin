const schema = 'opsmap-legal-boundaries-v1';
const assetRoot = new URL('./legal-boundaries/v1/', import.meta.url);
const provinceCodes = new Set(['11','12','26','27','28','29','30','31','36','41','43','44','46','47','48','50','51','52']);
const coordinate = ([lng, lat]) => Number.isFinite(lng) && Number.isFinite(lat) && lng >= 124 && lng <= 132 && lat >= 32 && lat <= 40;
const validBox = box => Array.isArray(box) && box.length === 4 && coordinate(box.slice(0,2)) &&
  coordinate(box.slice(2)) && box[0] <= box[2] && box[1] <= box[3];
const intersects = (a,b) => a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];
const validCode = code => typeof code === 'string' && /^\d{8}00$/.test(code) &&
  provinceCodes.has(code.slice(0,2)) && code.slice(2,5) !== '000' && code.slice(5,8) !== '000';
const sourceUrl = 'https://www.data.go.kr/data/15029173/standard.do';
const viewportLimit = 12;
const viewportByteLimit = 3 * 1024 * 1024;
const shardByteLimit = 2 * 1024 * 1024;
const cacheLimit = 12;
const contentAddressed = /^[a-f0-9]{64}\//;

async function readJson(filename,signal,limit) {
  const response = await fetch(new URL(filename,assetRoot),{signal,credentials:'same-origin'});
  if (response.status===404 && filename!=='manifest.json') throw Error('LEGAL_BOUNDARY_SHARD_MISSING');
  if (!response.ok || !response.body) throw Error('LEGAL_BOUNDARY_UNAVAILABLE');
  const reader=response.body.getReader();
  const decode=new TextDecoder('utf-8',{fatal:true});
  const chunks=[];
  let bytes=0;
  try {
    for (;;) {
      const chunk=await reader.read();
      if (chunk.done) break;
      bytes+=chunk.value.byteLength;
      if (bytes>limit) throw Error('LEGAL_BOUNDARY_SIZE');
      chunks.push(decode.decode(chunk.value,{stream:true}));
    }
    if (contentAddressed.test(filename) && bytes!==limit) throw Error('LEGAL_BOUNDARY_SIZE');
    chunks.push(decode.decode());
    return JSON.parse(chunks.join(''));
  } finally {
    await reader.cancel().catch(()=>{});
  }
}

function readManifest(value) {
  if (value?.schema !== schema || value.kind !== 'LEGAL_EMD' || value.sourceUrl !== sourceUrl ||
      value.license !== 'KOGL-1' || !Array.isArray(value.shards) || value.shards.length > 500) throw Error('LEGAL_BOUNDARY_MANIFEST');
  if (value.state === 'UNAVAILABLE' && value.shards.length === 0) return value;
  if (value.state !== 'VERIFIED' || !/^\d{4}-\d{2}-\d{2}$/.test(value.sourceDate ?? '') ||
      !/^[a-f0-9]{64}$/.test(value.sourceSha256 ?? '') ||
      value.release!==undefined && (typeof value.release!=='string' || !/^[a-f0-9]{64}$/.test(value.release)) ||
      !value.shards.length || new Set(value.shards.map(shard=>shard?.file)).size !== value.shards.length ||
      value.shards.some(shard=>!validBox(shard?.box)||(value.release ? !/^emd-\d{5}-\d+\.json$/.test(shard.file??'') : !/^emd-[a-z0-9-]{1,48}\.json$/.test(shard.file??'')) ||
        !Number.isSafeInteger(shard.bytes) || shard.bytes<1 || shard.bytes>shardByteLimit)) {
    throw Error('LEGAL_BOUNDARY_MANIFEST');
  }
  return value;
}

function readShard(value,manifest,shard) {
  if (value?.schema !== schema || value.kind !== 'LEGAL_EMD' || value.sourceDate !== manifest.sourceDate ||
      !Array.isArray(value.rows) || !value.rows.length || value.rows.length > 400) throw Error('LEGAL_BOUNDARY_SHARD');
  const seen=new Set();
  let vertices=0;
  for (const row of value.rows) {
    if (!validCode(row?.code) || seen.has(row.code) || !validBox(row.box) ||
        !intersects(row.box,shard.box) || !Array.isArray(row.rings) || !row.rings.length) throw Error('LEGAL_BOUNDARY_SHARD');
    seen.add(row.code);
    for (const ring of row.rings) {
      if (!Array.isArray(ring) || ring.length<4 || !ring.every(point=>Array.isArray(point) && point.length===2 && coordinate(point) &&
          intersects(row.box,[...point,...point])) ||
          ring[0][0]!==ring.at(-1)[0] || ring[0][1]!==ring.at(-1)[1]) throw Error('LEGAL_BOUNDARY_SHARD');
      vertices+=ring.length;
      if (vertices>80000) throw Error('LEGAL_BOUNDARY_SIZE');
    }
  }
  return value.rows;
}

// Name only the polygon containing the map centre. Never infer a boundary from a nearby address.
function insideBoundary(x,y,rings) {
  let inside=false;
  for(const ring of rings) {
    for(let i=0,j=ring.length-1;i<ring.length;j=i++) {
      const [u,v]=ring[i], [a,b]=ring[j];
      if((v>y)!==(b>y) && x<(a-u)*(y-v)/(b-v)+u)inside=!inside;
    }
  }
  return inside;
}

function coarseBox(parts) {
  const bounds=[Infinity,Infinity,-Infinity,-Infinity];
  for (const polygon of parts) for (const ring of polygon) for (const [lng,lat] of ring) {
    bounds[0]=Math.min(bounds[0],lng);
    bounds[1]=Math.min(bounds[1],lat);
    bounds[2]=Math.max(bounds[2],lng);
    bounds[3]=Math.max(bounds[3],lat);
  }
  return bounds;
}

// Kakao levels are inverse zoom. Style the layer actually drawn, including fallback.
const lineStyles = {
  PROVINCE:{strokeWeight:4,strokeColor:'#181c21',strokeOpacity:.95},
  DISTRICT:{strokeWeight:3,strokeColor:'#282f37',strokeOpacity:.88},
  LEGAL:{strokeWeight:2,strokeColor:'#343d47',strokeOpacity:.78}
};

export function createLegalBoundaryLayer({map,maps,report=()=>{},fetchJson=readJson,
    importCoarse=()=>import('./map-boundary-assets.mjs')}) {
  let enabled=false, active=null, manifest=null, boundsCache=new WeakMap();
  const overlays=new Map(), cache=new Map();
  let cachedBytes=0, manifestReadAt=0;
  const detach=lines=>lines.forEach(line=>line.setMap(null));
  function clearLegacyCache() {
    for (const [file,entry] of cache) if (!contentAddressed.test(file)) {
      cache.delete(file);
      cachedBytes-=entry.bytes;
    }
  }
  function viewport() {
    const bounds=map.getBounds(), sw=bounds.getSouthWest(), ne=bounds.getNorthEast();
    return [sw.getLng(),sw.getLat(),ne.getLng(),ne.getLat()];
  }
  function render(next,paths,kind) {
    for (const [key,lines] of overlays) if (!next.has(key)) {
      detach(lines);
      overlays.delete(key);
    }
    for (const [key,row] of next) if (!overlays.has(key)) {
      overlays.set(key,paths(row).map(path=>new maps.Polyline({
        map,path,...lineStyles[kind],strokeStyle:'solid',clickable:false,zIndex:0
      })));
    }
  }
  const clear=()=>render(new Map());
  async function coarse(box,level,signal,detailResult) {
    const {loadCoarseMapBoundaries,coarseBoundaryPath}=await importCoarse();
    if (signal.aborted) return;
    const national=await loadCoarseMapBoundaries();
    if (signal.aborted) return;
    const inBox=([,,parts])=>{
      if (!boundsCache.has(parts)) boundsCache.set(parts,coarseBox(parts));
      return intersects(boundsCache.get(parts),box);
    };
    const provinces=national.filter(inBox);
    const provinceOnly=level>10 || provinces.length>4;
    const rows=provinceOnly?provinces:(await Promise.all(provinces.map(([name])=>loadCoarseMapBoundaries(name)))).flat().filter(inBox);
    if (signal.aborted) return;
    const kind=provinceOnly?'PROVINCE':'DISTRICT';
    render(new Map(rows.map(row=>[kind+':'+row[0],row])),([,,parts])=>coarseBoundaryPath(parts,maps),kind);
    const centre=map.getCenter?.();
    const name=centre&&rows.find(([,,parts])=>intersects(boundsCache.get(parts),[centre.getLng(),centre.getLat(),centre.getLng(),centre.getLat()])&&parts.some(rings=>insideBoundary(centre.getLng(),centre.getLat(),rings)))?.[0];
    report(detailResult==='TOO_WIDE'?'DETAIL_ZOOM_IN':
      level<=6?(rows.length?kind+'_FALLBACK':'DETAIL_OUTSIDE_SCOPE'):(rows.length?kind:'OUTSIDE_SCOPE'),{name,kind});
  }
  async function detail(box,signal) {
    if (!manifest) report('LOADING');
    if (!manifest || Date.now()-manifestReadAt>=120000) {
      const saved=readManifest(await fetchJson('manifest.json',signal,96*1024));
      if (signal.aborted) return true;
      if (manifest && (manifest.sourceSha256!==saved.sourceSha256 || manifest.release!==saved.release)) clearLegacyCache();
      manifest=saved;
      manifestReadAt=Date.now();
    }
    const publication=manifest;
    if (publication.state==='UNAVAILABLE') return false;
    const shards=publication.shards.filter(shard=>intersects(shard.box,box))
      .map(shard=>publication.release?{...shard,file:publication.release+'/'+shard.file}:shard);
    if (shards.length>viewportLimit || shards.reduce((total,shard)=>total+shard.bytes,0)>viewportByteLimit) return 'TOO_WIDE';
    const visible=new Map();
    // A small batch overlaps local reads while the manifest bounds the entire viewport.
    for (let index=0;index<shards.length;index+=3) {
      const loaded=await Promise.all(shards.slice(index,index+3).map(async shard=>({
        shard,rows:cache.get(shard.file)?.rows??readShard(await fetchJson(shard.file,signal,shard.bytes),publication,shard)
      })));
      if (signal.aborted) return true;
      for (const {shard,rows} of loaded) {
        if (cache.delete(shard.file)) cachedBytes-=shard.bytes;
        cache.set(shard.file,{rows,bytes:shard.bytes});
        cachedBytes+=shard.bytes;
        while (cache.size>cacheLimit || cachedBytes>viewportByteLimit) {
          const [old,entry]=cache.entries().next().value;
          cache.delete(old);
          cachedBytes-=entry.bytes;
        }
        for (const row of rows) if (intersects(row.box,box)) visible.set(row.code,{row,file:shard.file});
      }
    }
    if (!visible.size) return false;
    const current=new Map([...visible].map(([code,{row,file}])=>['LEGAL:'+publication.sourceSha256+':'+file+':'+code,row]));
    render(current,row=>row.rings.map(ring=>ring.map(([lng,lat])=>new maps.LatLng(lat,lng))),'LEGAL');
    const centre=map.getCenter?.();
    const selected=centre&&[...visible.values()].find(({row})=>{
      const x=centre.getLng(),y=centre.getLat();
      return intersects(row.box,[x,y,x,y])&&insideBoundary(x,y,row.rings);
    });
    let name;
    if(selected){
      const labels=await import('./map-legal-names.mjs?v=20261209').catch(()=>null);
      if(signal.aborted)return true;
      if(labels?.sourceSha256===publication.sourceSha256) name=labels?.names?.[selected.row.code];
    }
    report('READY',{sourceDate:publication.sourceDate,name,kind:'LEGAL'});
    return true;
  }
  async function refresh() {
    if (!enabled) return;
    active?.abort();
    const controller=active=new AbortController();
    const {signal}=controller;
    try {
      const box=viewport(), level=map.getLevel();
      const detailResult=level<=6?await detail(box,signal).catch(async error=>{
        if (error.message!=='LEGAL_BOUNDARY_SHARD_MISSING' || signal.aborted) return false;
        // A deployment can remove a previous shard while the tab is open.
        manifest=null;
        clearLegacyCache();
        return detail(box,signal).catch(()=>false);
      }):false;
      if (detailResult===true || signal.aborted) return;
      await coarse(box,level,signal,detailResult);
    } catch {
      if (!signal.aborted) {clear();report('UNAVAILABLE');}
    } finally {
      if (active===controller) active=null;
    }
  }
  let lastCamera='',lastDraw=0;
  const onIdle=()=>{
    const c=map.getCenter?.();
    const camera=c&&[map.getLevel(),...viewport(),c.getLat(),c.getLng()].join(':');
    if(camera&&camera===lastCamera&&Date.now()-lastDraw<250)return;
    lastCamera=camera;lastDraw=Date.now();
    void refresh();
  };
  function setEnabled(value) {
    if (enabled===value) return;
    enabled=value;
    if (enabled) {
      maps.event.addListener(map,'idle',onIdle);
      void refresh();
      return;
    }
    maps.event.removeListener(map,'idle',onIdle);
    active?.abort();
    active=null;lastCamera='';
    clear();
    cache.clear();
    cachedBytes=0;
    manifest=null;
    boundsCache=new WeakMap();
    report('OFF');
  }
  return {setEnabled};
}

const labels={
  MAP_PENDING:'지도를 준비하고 있습니다. 잠시 뒤 다시 눌러 주세요.',
  PROVINCE:'시도 경계 · 국가데이터처 SGIS',
  DISTRICT:'시군구 경계 · 국가데이터처 SGIS',
  DISTRICT_FALLBACK:'법정동 자료 미확인 · 시군구 경계(SGIS)',
  PROVINCE_FALLBACK:'법정동 자료 미확인 · 시도 경계(SGIS)',
  DETAIL_ZOOM_IN:'확대하면 법정동 경계를 표시합니다.',
  DETAIL_OUTSIDE_SCOPE:'현재 화면에 확인된 법정동 경계가 없습니다.',
  LOADING:'법정동 경계를 불러오는 중입니다.',
  UNAVAILABLE:'경계 자료를 불러올 수 없습니다.',
  OUTSIDE_SCOPE:'현재 화면에 확인된 법정동 경계가 없습니다.',
  READY:'법정 읍면동 · 국토교통부'
};

export function mountMapBoundaries(controls) {
  const bridge=window.MapUiLocalBridge;
  let layer=null;
  const inFranchiseView=()=>document.body.classList.contains('franchise-mode');
  function report(value,meta) {
    const text=value==='READY'&&meta?.sourceDate?labels.READY+' · '+meta.sourceDate:labels[value]??'';
    for (const status of controls.statuses) {
      const stroke=lineStyles[meta?.kind];
      status.style?.setProperty('--boundary-line-width',stroke?stroke.strokeWeight+'px':'0px');
      status.style?.setProperty('--boundary-line-color',stroke?.strokeColor??'transparent');
      status.textContent=meta?.name?'지도 중심 · '+meta.name+'\n'+text:text;
      status.hidden=!text;
    }
  }
  function markEnabled(enabled) {
    for (const button of controls.buttons) {
      button.setAttribute('aria-pressed',String(enabled));
      button.classList.toggle('on',enabled);
      button.textContent='법정경계';
      button.title=enabled?'법정경계 끄기':'법정경계 켜기';
    }
  }
  function reset() {
    layer?.setEnabled(false);
    layer=null;
    markEnabled(false);
    report('OFF');
  }
  function toggle() {
    if (inFranchiseView()) return;
    if (layer) {reset();return;}
    if (!window.MapStaffEntry?.session()) return;
    const map=bridge?.state?.map, maps=window.kakao?.maps;
    if (!map || !maps) {report('MAP_PENDING');return;}
    layer=createLegalBoundaryLayer({map,maps,report});
    markEnabled(true);
    layer.setEnabled(true);
  }
  window.addEventListener('map-franchise-view-changed',event=>{
    if (!layer) return;
    if (event.detail?.active) {
      layer.setEnabled(false);
      markEnabled(false);
    } else {
      // Let the operating view restore its viewport before any boundary read.
      queueMicrotask(()=>{
        if (!layer || inFranchiseView()) return;
        markEnabled(true);
        layer.setEnabled(true);
      });
    }
  });
  window.MapStaffEntry?.registerPurge(reset);
  window.addEventListener('pagehide',reset);
  return toggle;
}
