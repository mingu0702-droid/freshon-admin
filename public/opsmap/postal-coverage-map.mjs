import { postalClusters } from './postal-clusters.mjs?v=20261214-clusters3';
import { decodePostalOverview, decodePostalTile, intersects, postalText, postalTilePosition, postalTilesLevel, POSTAL_VIEWPORT_TILE_BYTES } from './postal-geometry.mjs?v=20261204-viewport';

const viewportCacheLimit = 16 * 1024 * 1024;
const styles = {
  UNKNOWN: ['rgba(202,213,224,.24)', 'rgba(87,111,134,.45)'],
  UNVERIFIED: ['rgba(107,119,133,.45)', '#566577'],
  CANDIDATE: ['rgba(239,163,67,.68)', '#b87730'],
  LOW: ['rgba(120,179,227,.63)', '#4780b5'],
  HIGH: ['rgba(41,96,172,.73)', '#205295'],
  DENSITY_HIGH: ['rgba(46,105,223,.62)', '#477fd0'],
  DENSITY_MEDIUM: ['rgba(91,154,241,.43)', '#6d9bd5'],
  DENSITY_LOW: ['rgba(171,207,253,.39)', '#97b9e3'],
  COMPLETED: ['rgba(31,140,113,.69)', '#126c56'],
  DISPATCH: ['rgba(57,126,203,.65)', '#245d9c'],
  ORDER: ['rgba(141,118,185,.61)', '#695091'],
};
const svgNS = 'http://www.w3.org/2000/svg';
const projectionCacheLimit = 150000;
const maxCachedPixels = 2_500_000;

// The index stores the public SDK's WCONG plane. Verify its pixel transform
// against the active native projection before advertising support.
export function postalWorldProjection(maps, projection, center) {
  if (typeof center.toCoords !== 'function' || typeof maps.Coords !== 'function') return null;
  try {
    const { x: ox, y: oy } = projection.pointFromCoords(center);
    const world = center.toCoords(), x = world.getX(), y = world.getY();
    const step = 1_048_576;
    const project = (a,b) => projection.pointFromCoords(new maps.Coords(a,b).toLatLng());
    const east = project(x + step,y), north = project(x,y + step);
    const sx = (east.x - ox) / step, sy = (oy - north.y) / step;
    if (!(sx > 0 && sy > 0) || Math.abs(east.y - oy) > 1 || Math.abs(north.x - ox) > 1) return null;
    for (const [dx,dy] of [[-step / 2,step / 2],[step / 3,-step / 2]]) {
      const sample = project(x + dx,y + dy);
      if (Math.abs(sample.x - (ox + dx * sx)) > 1 || Math.abs(sample.y - (oy - dy * sy)) > 1) return null;
    }
    return { x,y,sx,sy };
  } catch {
    return null;
  }
}

function rasterOutline(ctx, pixels) {
  const { width,height } = pixels;
  const rgba = new Uint32Array(pixels.data.buffer);
  rgba.fill(0);
  return {
    line(fromX, fromY, toX, toY) {
      const deltaX = toX - fromX, deltaY = toY - fromY;
      const steps = Math.max(Math.abs(deltaX), Math.abs(deltaY));
      if (Math.max(fromX, toX) < 0 || Math.min(fromX, toX) >= width ||
          Math.max(fromY, toY) < 0 || Math.min(fromY, toY) >= height) return;
      const limit = Math.min(steps, 4 * (width + height));
      for (let i = 0; i <= limit; i++) {
        const fraction = limit ? i / limit : 0;
        const x = Math.round(fromX + fraction * deltaX), y = Math.round(fromY + fraction * deltaY);
        if (x >= 0 && y >= 0 && x < width && y < height) rgba[y * width + x] = 0x638a7966;
      }
    },
    show() { ctx.putImageData(pixels, 0, 0); },
  };
}

export function createPostalGeometryReader(api) {
  const cache = new Map(), pending = new Set(), pendingByTile = new Map();
  let bytes = 0, transferMs = 0, parseMs = 0;
  function retain(key, payload) {
    if (cache.has(key)) {
      bytes -= cache.get(key).bytes;
      cache.delete(key);
    }
    while (cache.size && bytes + payload.bytes > viewportCacheLimit) {
      const oldest = cache.keys().next().value;
      bytes -= cache.get(oldest).bytes;
      cache.delete(oldest);
    }
    cache.set(key, payload);
    bytes += payload.bytes;
  }

  function decodeBatch(source, list, boundary, duration) {
    const started = performance.now();
    const tiles = new Map();
    let offset = source.byteOffset;
    for (const [id, size, vertices] of list) {
      const zones = vertices ? decodePostalOverview(new Uint8Array(source.buffer,offset,size),vertices)
        : decodePostalTile(source.buffer.slice(offset,offset + size));
      const occupied = (vertices ? vertices * 8 : size) + zones.length * 176 +
        zones.reduce((count, zone) => count + zone.rings.length * 72,0);
      const item = { zones, bytes:occupied, overview:Boolean(vertices) };
      tiles.set(id,item);
      retain(boundary + ':' + id,item);
      offset += size;
    }
    transferMs = duration;
    parseMs = performance.now() - started;
    return tiles;
  }

  function startBatch(boundary, list, length) {
    const ids = list.map(tile => tile[0]).join(',');
    const controller = new AbortController();
    const entry = { controller };
    // Each tile belongs to just one in-flight request within its immutable version.
    const keys = list.map(([id]) => boundary + ':' + id);
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(16000)]);
    entry.work = (async () => {
      const started = performance.now();
      const query = new URLSearchParams({ v: boundary, ids });
      const response = await fetch(api + '/geometry?' + query, { signal, cache:'no-store' });
      if (!response.ok) throw Object.assign(Error('POSTAL_GEOMETRY_UNAVAILABLE'), { status:response.status });
      const buffer = await response.arrayBuffer();
      signal.throwIfAborted();
      if (buffer.byteLength !== length) throw Error('POSTAL_GEOMETRY_SIZE');
      return decodeBatch(new Uint8Array(buffer),list,boundary,performance.now() - started);
    })().finally(() => {
      pending.delete(entry);
      for (const key of keys) if (pendingByTile.get(key) === entry) pendingByTile.delete(key);
    });
    pending.add(entry);
    for (const key of keys) pendingByTile.set(key,entry);
    return entry;
  }

  return {
    acceptBootstrap(view, bytes, duration) {
      const tiles = view.frameTiles === undefined ? view.tiles : view.tiles.filter(([id]) => view.frameTiles.includes(id));
      const loaded = decodeBatch(bytes,tiles,view.overview || view.boundary,duration);
      return tiles.length === view.tiles.length ? [...loaded.values()].map(item => item.zones) : null;
    },
    knownTiles(version) {
      if (!version) return '';
      const prefix = version + ':';
      const ids = [...cache.keys()].filter(key => key.startsWith(prefix)).slice(-32).map(key => key.slice(prefix.length));
      return ids.length ? prefix + ids.join(',') : '';
    },
    async read(view, signal) {
      signal.throwIfAborted();
      const found = new Map();
      const ids = new Set(view.tiles.map(([id]) => id));
      if (ids.size !== view.tiles.length) throw Error('POSTAL_GEOMETRY_INVALID');
      const version = view.overview || view.boundary;
      while (found.size < view.tiles.length) {
        const waiting = new Set(), missing = [];
        for (const tile of view.tiles) {
          const [id] = tile;
          if (found.has(id)) continue;
          const key = version + ':' + id;
          const saved = cache.get(key), inflight = pendingByTile.get(key);
          if (saved) {
            cache.delete(key);
            cache.set(key,saved);
            found.set(id,saved);
          } else if (inflight) waiting.add(inflight);
          else missing.push(tile);
        }
        if (found.size === view.tiles.length) break;
        let first=0;
        while (first<missing.length && pending.size < 2) {
          let length = 0;
          const list = [];
          while(first<missing.length) {
            const tile=missing[first];
            if (list.length === 24 || length + tile[1] > POSTAL_VIEWPORT_TILE_BYTES) break;
            list.push(tile);
            length += tile[1];
            first++;
          }
          if (!list.length) throw Error('POSTAL_GEOMETRY_BUDGET');
          waiting.add(startBatch(version,list,length));
        }
        const work = waiting.size ? [...waiting].map(entry => entry.work) :
          [...pending].map(entry => entry.work.catch(() => null));
        if (!work.length) throw Error('POSTAL_GEOMETRY_INVALID');
        // Both bounded slots can carry tiles. Retain both completions even
        // if the second batch evicted a tile before the first read resumes.
        const results = waiting.size ? await Promise.all(work) : [await Promise.race(work)];
        signal.throwIfAborted();
        for(const tiles of results)if(tiles)for(const [id,item] of tiles)if(ids.has(id))found.set(id,item);
      }
      return view.tiles.map(([id]) => found.get(id).zones);
    },
    hasOverview() {
      for (const tile of cache.values()) if (tile.overview) return true;
      return false;
    },
    clear(keepOverview = false) {
      for (const entry of pending.values()) entry.controller.abort();
      pending.clear();
      pendingByTile.clear();
      for (const [key, tile] of cache) {
        if (keepOverview && tile.overview) continue;
        cache.delete(key);
        bytes -= tile.bytes;
      }
      transferMs = parseMs = 0;
    },
    metrics: () => ({ bytes, tiles: cache.size, limit: viewportCacheLimit,
      transferMs:+transferMs.toFixed(2), parseMs:+parseMs.toFixed(2) }),
  };
}

export function postalAreaCameraLevel({box,level}, areaBox, mapClick) {
  const minimum=5;
  if(level<=minimum)return level;
  const ratio=areaBox?Math.max(
    (areaBox[2]-areaBox[0])/(box[2]-box[0]),
    (areaBox[3]-areaBox[1])/(box[3]-box[1])):0;
  const fit=ratio>0?level+Math.ceil(Math.log2(ratio/.55)):minimum;
  return Math.min(level,Math.max(minimum,mapClick?level-4:minimum,fit));
}

// One ground anchor per exact WGS84 point. Only the search caption can move,
// never the source locations used for distances, selection or map bounds.
function operatingPins(base, host, maps) {
  const layer=document.createElement('div');
  layer.className='postal-pin-layer';
  layer.style.cssText='position:absolute;left:0;top:0;z-index:2;pointer-events:none';
  const groups=new Map(), byCode=new Map();
  let selected, choose, lastLevel, target, visible=[];
  function refresh({point:entry,rows,kind}) {
    const {pin,anchor}=entry;
    const current=byCode.get(selected)===entry;
    const row=(current&&rows.find(item=>item.code===selected))||rows[0];
    const routes=[...new Set(rows.map(item=>item.baseVehicle||''))];
    const mixed=routes.length>1;
    const vehicle=mixed?'':routes[0];
    const summary=routes.map(n=>n?(globalThis.Phase2bUi?.normalizeVehicleLabel(n)||n):'호차 미확인').join(', ');
    const prefix=kind==='cluster'?'인접 위치 ':rows.length>1?'같은 위치 ':'';
    entry.members=rows;
    entry.kind=kind;
    anchor.style.zIndex=current?'3':kind==='route'?'2':'1';
    pin.setAttribute('aria-pressed',String(current));
    pin.dataset.code=kind==='cluster'&&!current?'':row.code;
    const key=JSON.stringify([kind,rows.map(r=>[r.code,r.name,r.baseVehicle]),current?row.code:null]);
    if(entry.key===key)return;
    entry.key=key;
    pin.title=prefix+rows.length+'곳 · '+summary+' · '+rows.map(r=>r.name||r.code).join(' · ');
    pin.setAttribute('aria-label',pin.title);
    pin.dataset.count=String(rows.length);
    pin.dataset.kind=kind;
    pin.className='postal-operating-pin';
    pin.replaceChildren();
    delete pin.dataset.vehicle;
    if(vehicle)pin.dataset.vehicle=vehicle;
    pin.classList.add('postal-route-badge');
    const ordered=current?[row.baseVehicle||'',...routes.filter(n=>n!==(row.baseVehicle||''))]:routes;
    for(const route of ordered){
      const label=document.createElement('span');
      label.className='pin';
      label.style.setProperty('--route-color',route&&globalThis.Phase2bUi?.vehicleColor(route)||'#203a59');
      label.textContent=route||'—';
      if(current&&route===(row.baseVehicle||''))label.classList.add('chosen-route');
      pin.append(label);
    }
    if(rows.length>1) {
      const count=document.createElement('span');
      count.className='postal-pin-count';
      count.textContent=String(rows.length);
      pin.append(count);
    }
  }
  function make(row) {
    const anchor=document.createElement('div'),pin=document.createElement('button');
    anchor.style.cssText='position:absolute;left:0;top:0';
    pin.type='button';
    const entry={anchor,pin,location:new maps.LatLng(row.lat,row.lng)};
    const consume=event=>{event.stopPropagation();maps.event.preventMap?.();};
    for(const name of ['mousedown','touchstart','dblclick'])pin.addEventListener(name,consume);
    pin.onclick=event=>{
      consume(event);
      if(byCode.get(entry.rows[0].code)!==entry)return;
      const peers=entry.members;
      choose?.(peers.length>1?null:peers[0],peers.length>1?peers:undefined);
    };
    anchor.append(pin);
    return entry;
  }
  function draw() {
    if(!groups.size){visible=[];return;}
    const projection=base.getProjection(),level=base.getLevel();
    function project(entry){
      const {x,y}=projection.pointFromCoords(entry.location);
      entry.x=x;entry.y=y;
      return entry;
    }
    if(lastLevel!==level){
      const points=Array.from(groups.values(),project);
      const origin=target&&projection.pointFromCoords(target.location);
      if(origin){
        // Prefer the actual searched store as the anchor of a close group.
        const i=points.findIndex(p=>Math.abs(p.x-origin.x)<1&&Math.abs(p.y-origin.y)<1);
        if(i>0)points.unshift(...points.splice(i,1));
      }
      const layout=postalClusters(points,level,selected);
      if(origin){
        const rectangles=layout.map(({point,rows})=>{
          const x=point.x-origin.x,y=point.y-origin.y;
          return [x-24,y-36-24*(new Set(rows.map(r=>r.baseVehicle)).size-1)-(rows.length>1?10:0),x+(rows.length>1?36:24),y+2];
        });
        const positions=[[0,30],[58,20],[-58,20],[58,-18],[-58,-18],[0,-65],[0,58]];
        const hits=([x,y])=>rectangles.filter(([l,t,r,b])=>l<x+41&&r>x-41&&t<y+16&&b>y-16).length;
        const [x,y]=positions.reduce((a,b)=>hits(b)<hits(a)?b:a);
        target.caption.style.transform='translate(calc(-50% + '+x+'px), calc(-50% + '+y+'px))';
      }
      const next=new Set(layout.map(item=>item.point));
      for(const entry of visible)if(!next.has(entry))entry.anchor.remove();
      for(const item of layout){
        refresh(item);
        if(!item.point.anchor.parentNode)layer.append(item.point.anchor);
      }
      visible=[...next];
      lastLevel=level;
    }else visible.forEach(project);
    for(const {anchor,x,y} of visible)anchor.style.transform='translate('+x+'px,'+y+'px)';
  }
  function fit(entries,{right=0,bottom=0,onlyIfClipped=false}={},single=false) {
    if(!entries.length)return;
    const projection=base.getProjection();
    const width=Math.max(110,host.clientWidth-right), height=Math.max(150,host.clientHeight-Math.max(100,bottom));
    const points=entries.map(entry=>projection.containerPointFromCoords(entry.location));
    const xs=points.map(p=>p.x),ys=points.map(p=>p.y);
    const left=Math.min(...xs),top=Math.min(...ys),end=Math.max(...xs),low=Math.max(...ys);
    const clipped=points.some(({x,y})=>x<36||x>width-36||y<80||y>height-14);
    if((single||onlyIfClipped)&&!clipped)return;
    const level=base.getLevel();
    const size=Math.max((end-left)/(width-92),(low-top)/(height-122));
    const next=single?level:Math.min(14,Math.max(onlyIfClipped?level:Math.min(level,3),size?level+Math.ceil(Math.log2(size)):3));
    if(!clipped&&next>=level)return;
    const ratio=2**(next-level);
    const center=projection.coordsFromContainerPoint(new maps.Point(
      (left+end)/2+(host.clientWidth-width)*ratio/2,
      (top+low)/2+((host.clientHeight-height)/2-41)*ratio));
    if(next!==level)base.setLevel(next,{animate:false});
    base.setCenter(center);
  }
  return {
    layer,draw,
    target(value){target=value;lastLevel=undefined;draw();},

    update(rows,onSelect){
      choose=onSelect;
      const next=new Map();
      byCode.clear();
      for(const row of rows){
        if(!Number.isFinite(row.lat)||!Number.isFinite(row.lng)||!row.code||byCode.has(row.code))continue;
        const key=row.lat+','+row.lng;
        if(!next.has(key)){
          const entry=groups.get(key)||make(row);
          entry.rows=[];
          next.set(key,entry);
        }
        const entry=next.get(key);
        entry.rows.push(row);
        byCode.set(row.code,entry);
      }
      for(const [key,entry] of groups)if(!next.has(key))entry.anchor.remove();
      groups.clear();
      if(!byCode.has(selected))selected=null;
      for(const [key,entry] of next){groups.set(key,entry);}
      lastLevel=undefined;
      draw();
    },
    fit(options){fit([...groups.values()],options);},
    select(code,options={}){
      const entry=byCode.get(code),next=entry?code:null;
      if(selected!==next){selected=next;lastLevel=undefined;draw();}
      if(entry&&options.focus)fit([entry],options,true);
    }
  };
}

export function createPostalMap(host, maps, { idle, select }) {
  const base = new maps.Map(host, { center: new maps.LatLng(36.12, 127.92), level: 13 });
  function newSurface() {
    const canvas = document.createElement('canvas');
    canvas.className = 'postal-map-overlay';
    canvas.setAttribute('aria-hidden', 'true');
    return canvas;
  }
  let surface = newSurface();
  function swap(next) {
    if (surface === next) return;
    surface.replaceWith(next);
    surface = next;
  }
  const selection = document.createElementNS(svgNS, 'svg');
  selection.classList.add('postal-map-selection');
  selection.setAttribute('width','1');
  selection.setAttribute('height','1');
  selection.setAttribute('aria-hidden','true');
  const selectionPath = document.createElementNS(svgNS,'path');
  selection.append(selectionPath);
  const overlay = new maps.AbstractOverlay();
  let scene, marker, circle, selected, rendered, selectedGeometry, selectedLevel, callout, insetCallout;
  const pins=operatingPins(base,host,maps);
  let frame, projectedVersion, outlinePixels, selectionAnchor, interimPoints, active = true;
  let totalDraws = 0;
  const projected = new Map();
  // The SDK's immutable plane is independent of zoom and pan. Store only
  // geometry (never density or pixel positions), bounded to ~2.4 MiB of doubles.
  let planeRings = new WeakMap(), planeVertices = 0;
  function projectRing(ring) {
    const known = planeRings.get(ring);
    if (known) return known;
    const plane = new Float64Array(ring.length);
    for (let i=0; i<ring.length; i+=2) {
      const coords = new maps.LatLng(ring[i+1]/1e6,ring[i]/1e6).toCoords();
      plane[i] = coords.getX();
      plane[i+1] = coords.getY();
    }
    if (planeVertices + ring.length/2 > projectionCacheLimit) {
      planeRings = new WeakMap();
      planeVertices = 0;
    }
    if (ring.length/2 <= projectionCacheLimit) {
      planeRings.set(ring,plane);
      planeVertices += ring.length/2;
    }
    return plane;
  }

  function clearProjected(keep) {
    for (const [key, { image }] of projected) {
      if (key === keep) continue;
      image.width = image.height = 1;
      projected.delete(key);
    }
  }

  function viewport() {
    const bounds = base.getBounds();
    const sw = bounds.getSouthWest(), ne = bounds.getNorthEast();
    const box = [sw.getLng(), sw.getLat(), ne.getLng(), ne.getLat()];
    const world = postalTilesLevel(box) === 'national'
      ? postalWorldProjection(maps,overlay.getProjection(),base.getCenter()) : null;
    return { box, level: Math.max(1, Math.min(14, Math.round(base.getLevel()))), world };
  }

  function translate() {
    if (!rendered) return;
    const projection = overlay.getProjection();
    const origin = projection.pointFromCoords(rendered.anchor);
    surface.style.left = origin.x - rendered.width / 2 + 'px';
    surface.style.top = origin.y - rendered.height / 2 + 'px';
    const ratio = 2 ** (rendered.level - base.getLevel());
    surface.style.transform = ratio === 1 ? '' : 'scale(' + ratio + ')';
    if (selectionAnchor) {
      const point = projection.pointFromCoords(selectionAnchor);
      selection.style.left = point.x + 'px';
      selection.style.top = point.y + 'px';
      if (selectedLevel !== base.getLevel()) {
        selectedLevel = base.getLevel();
        const commands = [];
        for (const ring of selectedGeometry.rings) {
          for (let i = 0; i < ring.length; i += 2) {
            const coords = scene.overview
              ? new maps.Coords(ring[i],ring[i + 1]).toLatLng()
              : new maps.LatLng(ring[i + 1] / 1e6,ring[i] / 1e6);
            const vertex = projection.pointFromCoords(coords);
            commands.push((i ? 'L' : 'M') + (vertex.x - point.x).toFixed(2) + ' ' + (vertex.y - point.y).toFixed(2));
          }
          commands.push('Z');
        }
        selectionPath.setAttribute('d', commands.join(''));
      }
    }
  }

  function updateSelection() {
    let geometry;
    if (selected && scene) {
      for (const tile of scene.geometry) {
        geometry = tile.find(zone => zone.id === Number(selected.id));
        if (geometry) break;
      }
    }
    if (geometry !== selectedGeometry) {
      selectedGeometry = geometry;
      selectedLevel = undefined;
      const ring = geometry?.rings[0];
      selectionAnchor = !ring ? null : scene.overview ? new maps.Coords(ring[0],ring[1]).toLatLng()
        : new maps.LatLng(ring[1] / 1e6,ring[0] / 1e6);
      if (!selectionAnchor) selectionPath.removeAttribute('d');
    }
    translate();
  }

  function render() {
    frame = undefined;
    if (!scene || !active) return;
    const started = performance.now();
    const current = viewport(), { level } = current;
    const nextTier = postalTilesLevel(current.box.map(value => Number(value.toFixed(5))));
    const tierChange = scene.tier !== nextTier;
    // Until a new tier arrives, draw only previously certified geometry of
    // this scope. Never replace a valid picture with a provisional empty one.
    if (tierChange && (!rendered || !scene.paintVersion || scene.awaitingDensity)) { translate(); return; }
    const w = Math.ceil(host.clientWidth), h = Math.ceil(host.clientHeight);
    if (!w || !h) return;
    const anchor = base.getCenter();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    // Leave a small drag margin for detailed, buffered density tiles.
    const pad = scene.tier === 'detail' && scene.paintVersion && scene.bounds &&
      (w+128)*(h+128)*dpr*dpr <= maxCachedPixels ? 64 : 0;
    const width = w+2*pad, height = h+2*pad;
    const pixelWidth = Math.round(width * dpr), pixelHeight = Math.round(height * dpr);
    const key = [scene.version,scene.tileKey,level,anchor.getLat().toFixed(7),anchor.getLng().toFixed(7),pixelWidth,pixelHeight,dpr].join(':');
    const provisional = tierChange || !scene.bounds || !intersects(scene.bounds,current.box) ||
      current.box.some((n,i)=>i<2 ? n<scene.bounds[i]-1e-5 : n>scene.bounds[i]+1e-5);
    function finish(shown, scopedShown, vertices, cached) {
      rendered = { anchor, width, height, level, shown, scopedShown, vertices, key };
      updateSelection();
      host.dataset.postalDraw = JSON.stringify({ count: ++totalDraws, shown, scopedShown, vertices, level, cached, indexed:Boolean(scene.overview),
        tier: scene.tier, provisional, awaitingDensity:Boolean(scene.awaitingDensity),
        drawMs: +(performance.now() - started).toFixed(2) });
    }
    if (rendered?.key === key) { finish(rendered.shown, rendered.scopedShown, rendered.vertices, true); return; }
    if (projected.has(key)) {
      const saved = projected.get(key);
      projected.delete(key);
      projected.set(key, saved);
      swap(saved.image);
      finish(saved.shown, saved.scopedShown, saved.vertices, true);
      return;
    }
    const projection = overlay.getProjection();
    const world = current.world || postalWorldProjection(maps,projection,anchor);
    if (scene.overview && !world) { translate(); return; }
    const image = newSurface();
    image.width = pixelWidth;
    image.height = pixelHeight;
    image.style.width = width + 'px';
    image.style.height = height + 'px';
    const ctx = image.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const origin = projection.pointFromCoords(anchor);
    const xOffset = width / 2 - origin.x, yOffset = height / 2 - origin.y;
    const viewportBox = scene.overview ? [world.x - (width/2 + 1) / world.sx, world.y - (height/2 + 1) / world.sy,
      world.x + (width/2 + 1) / world.sx,world.y + (height/2 + 1) / world.sy]
      : current.box.map((v,i) => Math.round((v + (i<2?-1:1)*pad*
        (current.box[2+i%2]-current.box[i%2])/(i%2?h:w))*1e6));
    const tones = Object.fromEntries(Object.keys(styles).map(k => [k, new Path2D()]));
    let outline;
    if (scene.tier !== 'detail') {
      const pixels = outlinePixels?.width === pixelWidth && outlinePixels.height === pixelHeight
        ? outlinePixels : ctx.createImageData(pixelWidth,pixelHeight);
      outlinePixels = pixelWidth * pixelHeight <= maxCachedPixels ? pixels : null;
      outline = rasterOutline(ctx,pixels);
    }
    // The neutral boundary and its thematic repaint use exactly the same
    // SDK projection until the camera changes. Reuse that single scratch map
    // once, then release it. Never approximate a shifted/zoomed projection.
    const camera=[scene.version,scene.tier,level,anchor.getLat(),anchor.getLng(),width,height,dpr,origin.x,origin.y].join(':');
    const reuse = interimPoints?.camera===camera && interimPoints.points.deref();
    const verticesAt = world ? null : reuse || new Map();
    interimPoints = verticesAt&&scene.awaitingDensity&&typeof WeakRef==='function'
      ? {camera,points:new WeakRef(verticesAt)} : null;
    let shown = 0, scopedShown = 0, vertices = 0;
    let vertexX, vertexY;
    function vertex(lng, lat, inPlane = true) {
      if (world && inPlane) {
        vertexX = Math.round(((lng - world.x) * world.sx + width/2) * dpr);
        vertexY = Math.round(((world.y - lat) * world.sy + height/2) * dpr);
        return;
      }
      // Signed E6 coordinates fit exactly in this integer key throughout the validated source extent.
      const key = (lat - 32_000_000) * 10_000_001 + lng - 123_000_000;
      const known = verticesAt?.get(key);
      if (known) {
        vertexX = known[0];
        vertexY = known[1];
        return;
      }
      const point = projection.pointFromCoords(new maps.LatLng(lat / 1e6, lng / 1e6));
      vertexX = Math.round((point.x + xOffset) * dpr);
      vertexY = Math.round((point.y + yOffset) * dpr);
      if (verticesAt && verticesAt.size < projectionCacheLimit) verticesAt.set(key,[vertexX,vertexY]);
    }
    function append(path, ring) {
      let oldX, oldY;
      for (let i = 0; i < ring.length; i += 2) {
        vertex(ring[i], ring[i + 1]);
        if (!i) path.moveTo(vertexX/dpr, vertexY/dpr);
        else if (vertexX !== oldX || vertexY !== oldY) path.lineTo(vertexX/dpr, vertexY/dpr);
        oldX = vertexX;
        oldY = vertexY;
      }
      path.closePath();
    }
    for (const tile of scene.geometry) for (const zone of tile) {
      if (!intersects(zone.box, viewportBox)) continue;
      const classification = scene.tones.get(zone.id);
      const tone = classification === 'UNKNOWN' ? 'UNVERIFIED' : classification || 'UNKNOWN';
      if (classification) scopedShown++;
      for (const source of zone.rings) {
        const ring = world && !scene.overview ? projectRing(source) : source;
        if (outline && tone === 'UNKNOWN') {
          vertex(ring.at(-2), ring.at(-1));
          let x = vertexX, y = vertexY;
          for (let i = 0; i < ring.length; i += 2) {
            vertex(ring[i], ring[i + 1]);
            if (x !== vertexX || y !== vertexY) outline.line(x,y,vertexX,vertexY);
            x = vertexX;
            y = vertexY;
          }
        } else append(tones[tone], ring);
        vertices += ring.length / 2;
      }
      shown++;
    }
    outline?.show();
    ctx.lineJoin = 'round';
    for (const [tone, [fill, stroke]] of Object.entries(styles)) {
      if (outline && tone === 'UNKNOWN') continue;
      ctx.fillStyle = fill;
      ctx.strokeStyle = stroke;
      ctx.lineWidth = tone === 'UNKNOWN' ? .55 : .8;
      ctx.fill(tones[tone], 'evenodd');
      ctx.stroke(tones[tone]);
    }
    if (scene.tier !== 'national') {
      for (const [, [lat, lng], valid, missing, held] of scene.badges) {
        vertex(lng * 1e6, lat * 1e6, false);
        const x = vertexX/dpr, y = vertexY/dpr;
        const badges = [[valid, '#088478'], [missing, '#fff'], [held, '#8544a3']].filter(([value]) => value);
        badges.forEach(([, color], i) => {
          ctx.beginPath();
          ctx.arc(x + (i - (badges.length - 1) / 2) * 9, y, 3.4, 0, Math.PI * 2);
          ctx.fillStyle = color;
          ctx.strokeStyle = color === '#fff' ? '#087c71' : '#fff';
          ctx.lineWidth = 1.1;
          ctx.fill(); ctx.stroke();
        });
      }
    }
    if (!shown && provisional && rendered) { translate(); return; }
    // Commit a completely painted frame in one operation. The displayed
    // canvas is also its LRU entry, avoiding a second full-size GPU copy.
    swap(image);
    if (pixelWidth * pixelHeight <= maxCachedPixels) {
      if (projected.size === 2) {
        const oldest = projected.keys().next().value, image = projected.get(oldest).image;
        image.width = image.height = 1;
        projected.delete(oldest);
      }
      projected.set(key, { image, shown, scopedShown, vertices });
    }
    finish(shown, scopedShown, vertices, false);
  }

  function schedule() {
    if (active && frame === undefined) frame = requestAnimationFrame(render);
  }
  // Kakao hides its marker pane during zoom. Keep our non-interactive
  // surface in the same moving coordinate space, immediately below that pane.
  let pane;
  overlay.onAdd = function () {
    const markers = this.getPanels().overlayLayer;
    if (!markers.parentElement || !markers.before) {
      markers.prepend(surface, selection);
      markers.append(pins.layer);
      return;
    }
    pane = document.createElement('div');
    pane.style.cssText = 'position:absolute;left:0;top:0;z-index:1;pointer-events:none';
    markers.before(pane);
    markers.after(pins.layer);
    pane.append(surface, selection);
  };
  overlay.onRemove = () => { surface.remove(); selection.remove(); pins.layer.remove(); pane?.remove(); pane=null; };
  overlay.draw = () => {
    pins.draw();
    translate();
    if (rendered && rendered.level !== base.getLevel()) schedule();
  };
  overlay.setMap(base);

  // Keep the geographic point under the pointer fixed. Do not stretch the
  // last bitmap through the SDK's animated marker blackout on desktop wheels.
  let wheelFrame, wheelDelta = 0, lastStep = -Infinity;
  // Local frame cadence, only during interaction. No retained samples,
  // telemetry requests or idle polling.
  let sampleFrame, sampleEnd, sampleStart, previous, intervals, longest, slow;
  function sample(t) {
    if (previous!==undefined) {
      intervals++;
      longest=Math.max(longest,t-previous);
      if(t-previous>=50) slow++;
    } else sampleStart=t;
    previous=t;
    if(t<sampleEnd) {sampleFrame=requestAnimationFrame(sample); return;}
    sampleFrame=undefined;
    host.dataset.postalMotion=JSON.stringify({intervals,ms:Math.round(t-sampleStart),maxGap:Math.round(longest),slow});
  }
  function motion() {
    sampleEnd=performance.now()+400;
    if(sampleFrame!==undefined)return;
    previous=undefined;
    intervals=longest=slow=0;
    sampleFrame=requestAnimationFrame(sample);
  }
  maps.event.addListener(base,'drag',motion);
  let centerFrame;
  function cancelCenter(){
    cancelAnimationFrame(centerFrame);
    centerFrame=undefined;
  }
  host.addEventListener?.('pointerdown',cancelCenter,true);
  function wheel(event) {
    cancelCenter();
    if (!active || !scene || !rendered || !event.deltaY || event.ctrlKey ||
        event.metaKey || event.defaultPrevented || !event.cancelable ||
        event.target.closest?.('input,select,textarea,button,[role="dialog"],.postal-store-detail')) return;
    const projection=base.getProjection?.();
    if (!projection?.coordsFromContainerPoint || !maps.Point) return;
    event.preventDefault();
    event.stopPropagation();
    motion();
    const delta=event.deltaY*(event.deltaMode===1?32:event.deltaMode===2?100:1);
    if (Math.sign(delta)!==Math.sign(wheelDelta) || event.timeStamp-lastStep>180) wheelDelta=0;
    wheelDelta+=delta;
    lastStep=event.timeStamp;
    if (wheelFrame!==undefined || Math.abs(wheelDelta)<36) return;
    const {clientX,clientY}=event;
    wheelFrame=requestAnimationFrame(()=>{
      wheelFrame=undefined;
      const direction=Math.sign(wheelDelta);
      wheelDelta=0;
      if (!active || !scene || !rendered || !direction) return;
      const rect=host.getBoundingClientRect();
      const point=new maps.Point(clientX-rect.left,clientY-rect.top);
      const anchor=base.getProjection().coordsFromContainerPoint(point);
      const next=Math.max(1,Math.min(14,base.getLevel()+direction));
      if (next!==base.getLevel()) base.setLevel(next,{anchor,animate:false});
    });
  }
  host.addEventListener?.('wheel',wheel,{capture:true,passive:false});

  function previewArea(lat,lng) {
    if (scene?.tier !== 'detail' || !rendered || scene.awaitingDensity ||
        scene.overview || postalTilesLevel(viewport().box) !== 'detail' ||
        !intersects(scene.bounds,[lng,lat,lng,lat])) return null;
    let found;
    for (const tile of scene.geometry) for (const zone of tile) {
      const relation = postalTilePosition(zone,lng,lat);
      if (!relation) continue;
      if (relation === 1 || found !== undefined) return null;
      found = zone.id;
    }
    return found === undefined ? null : { id:postalText(found) };
  }
  const click = event => {
    if (!active || !event?.latLng) return;
    const location = [event.latLng.getLat(),event.latLng.getLng()];
    select(location,previewArea(...location));
  };
  // Pan in the map's native overlay pane; reproject once the camera rests.
  // A zoom must not wait for the panel's debounce/auth/network round trip.
  const settled = () => { schedule(); idle(); };
  maps.event.addListener(base, 'click', click);
  maps.event.addListener(base, 'idle', settled);
  maps.event.addListener(base, 'zoom_changed', schedule);

  return {
    viewport,
    relayout() { base.relayout(); schedule(); },
    focus(location, bounds, radius = 0) {
      if (!bounds && location && radius) {
        const dy = radius * 1.2 / 111320, dx = dy / Math.cos(location[0] * Math.PI / 180);
        bounds = [location[1] - dx, location[0] - dy, location[1] + dx, location[0] + dy];
      }
      if (bounds?.length === 4) {
        base.setBounds(new maps.LatLngBounds(new maps.LatLng(bounds[1], bounds[0]), new maps.LatLng(bounds[3], bounds[2])), 28);
      } else if (location) {
        if(base.getLevel()!==3)base.setLevel(3,{animate:false});
        base.setCenter(new maps.LatLng(...location));
      }
      idle();
    },
    focusArea(area, {mapClick=false}={}) {
      const current=viewport(), bounds=area.box;
      const location=bounds
        ? [(bounds[1]+bounds[3])/2,(bounds[0]+bounds[2])/2] : area.location;
      if(!location)return;
      const next=postalAreaCameraLevel(current,bounds,mapClick);
      const [lat,lng]=location;
      if(next===current.level&&(mapClick||intersects(current.box,[lng,lat,lng,lat])))return;
      if(next!==current.level)base.setLevel(next);
      base.setCenter(new maps.LatLng(lat,lng));
      idle();
    },
    zoom(delta) { base.setLevel(Math.max(1, Math.min(14, base.getLevel() + delta))); idle(); },
    centerSearch(location,{right=0,bottom=0}={}){
      cancelCenter();
      if(!location)return;
      // A browser can scroll a focused overlay inside a clipped Kakao pane.
      // Reset only the map viewport on a new search, never the roster.
      host.scrollTop=host.scrollLeft=0;
      const origin=new maps.LatLng(...location);
      // A first search can coincide with the SDK's initial bounds and resize.
      // Check the projected anchor briefly, stopping on any new interaction.
      let remaining=3;
      const align=()=>{
        const projection=base.getProjection();
        const pos=projection.containerPointFromCoords(origin);
        const x=pos.x+right/2,y=pos.y+bottom/2;
        if(Math.abs(x-host.clientWidth/2)>1||Math.abs(y-host.clientHeight/2)>1)
          base.setCenter(projection.coordsFromContainerPoint(new maps.Point(x,y)));
        if(--remaining>0)centerFrame=requestAnimationFrame(align);
      };
      align();
    },
    point(location, radius = 0) {

      cancelCenter();
      pins.target(null);
      marker?.setMap(null);
      circle?.setMap(null);
      marker = null;
      circle = null;
      if (!location || !maps.CustomOverlay) return;
      const pin = document.createElement('span');
      pin.className = 'coverage-search-pin';
      if(host.closest('.postal-dispatch-mode')){
        pin.classList.add('postal-search-target');
        const caption=document.createElement('span');
        caption.textContent='검색 위치';
        pin.append(caption);
        pins.target({location:new maps.LatLng(...location),caption});
      }
      pin.setAttribute('aria-label', '조회 위치');
      marker = new maps.CustomOverlay({ position: new maps.LatLng(...location), content: pin, zIndex: 30 });
      marker.setMap(base);
      if (radius && maps.Circle) {
        circle = new maps.Circle({ center:new maps.LatLng(...location), radius, strokeColor:'#294d7b',
          strokeWeight:2, strokeStyle:'shortdash', strokeOpacity:.85, fillOpacity:0 });
        circle.setMap(base);
      }
    },
    operatingStores: pins.update,
    fitOperatingStores: pins.fit,
    selectOperatingStore: pins.select,
    callout(location, content, {inset=false}={}) {
      callout?.setMap(null);
      insetCallout?.remove();
      callout=null;
      insetCallout=null;
      if(inset&&content){
        insetCallout=content;
        content.classList.add('postal-store-detail-inset');
        host.after(content);
        return;
      }
      if(!location||!content||!maps.CustomOverlay)return;
      callout=new maps.CustomOverlay({position:new maps.LatLng(...location),content,
        zIndex:35,clickable:true,xAnchor:.06,yAnchor:1.18});
      callout.setMap(base);
    },
    show(view, geometry) {
      const version = [view.generation,view.boundary,view.assignmentReview,view.period.days,view.period.start,view.period.end,view.center,view.layer].join(':');
      const paint = view.paintVersion || (scene?.rawTones === view.tones && scene.badges === view.badges ? scene.paint
        : JSON.stringify([view.tones,view.badges]));
      const tileKey = [view.tier,view.overview,...view.tiles.map(([id]) => id),paint].join(':');
      if (projectedVersion !== version || (scene?.paintVersion && scene.paintVersion !== view.paintVersion)) {
        if (rendered) {
          swap(newSurface());
          rendered = null;
          selectionPath.removeAttribute('d');
          selectedLevel = undefined;
          delete host.dataset.postalDraw;
        }
        clearProjected();
      }
      projectedVersion = version;
      scene = { version, tileKey, tier:view.tier, overview:view.overview, awaitingDensity:view.awaitingDensity,
        paintVersion:view.paintVersion, bounds:view.coveredBox || viewport().box,
        tones:scene?.rawTones === view.tones ? scene.tones : new Map(view.tones), rawTones:view.tones, paint, badges:view.badges, geometry };
      schedule();
    },
    select(area) { selected = area; updateSelection(); },
    clear(keepOverview = false) {
      cancelAnimationFrame(sampleFrame);
      sampleFrame=undefined;
      cancelAnimationFrame(wheelFrame);
      wheelFrame=undefined;
      wheelDelta=0;
      cancelAnimationFrame(frame);
      frame = undefined;
      swap(newSurface());
      planeRings = new WeakMap();
      planeVertices = 0;
      outlinePixels = null;
      interimPoints = null;
      clearProjected(keepOverview && scene?.overview ? rendered?.key : undefined);
      if (!projected.size) projectedVersion = undefined;
      selected = scene = rendered = null;
      updateSelection();
      this.operatingStores([]);

      this.callout();
      cancelCenter();
      pins.target(null);
      marker?.setMap(null);
      circle?.setMap(null);
      marker = null;
      circle = null;
      delete host.dataset.postalDraw;
    },
    destroy() {
      active = false;
      host.removeEventListener?.('pointerdown',cancelCenter,true);
      host.removeEventListener?.('wheel',wheel,true);
      maps.event.removeListener(base,'drag',motion);
      this.clear();
      maps.event.removeListener(base, 'click', click);
      maps.event.removeListener(base, 'idle', settled);
      maps.event.removeListener(base, 'zoom_changed', schedule);
      overlay.setMap(null);
    },
  };
}
