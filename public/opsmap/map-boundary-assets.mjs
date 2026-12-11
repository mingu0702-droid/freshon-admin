const provinces = new Map();
const provinceCacheLimit = 4;
let national;

function readBoundary(name) {
  const url = new URL(`assets/franchise-boundaries-v1/${name}.json`, import.meta.url);
  return fetch(url).then(response => {
    if (!response.ok) throw Error('MAP_BOUNDARY_UNAVAILABLE');
    return response.json();
  });
}

// This is the coarse SGIS display geometry. Legal 읍면동 boundaries require
// their own verified source and must not fall back to these administrative data.
export function loadCoarseMapBoundaries(province = '') {
  national ??= readBoundary('national').catch(error => {
    national = undefined;
    throw error;
  });
  if (!province) return national;
  const cached = provinces.get(province);
  if (cached) {
    provinces.delete(province);
    provinces.set(province, cached);
    return cached.promise;
  }
  const entry = {ready:false};
  entry.promise = national.then(rows => {
    const index = rows.findIndex(([name]) => name === province);
    return index < 0 ? [] : readBoundary(`province-${index + 1}`);
  }).then(rows => {
    entry.ready = true;
    const settled = [...provinces].filter(([,recent]) => recent.ready);
    for (const [key] of settled.slice(0, Math.max(0, settled.length - provinceCacheLimit))) provinces.delete(key);
    return rows;
  }).catch(error => {
    if (provinces.get(province) === entry) provinces.delete(province);
    throw error;
  });
  provinces.set(province, entry);
  return entry.promise;
}

export function coarseBoundaryPath(parts, maps) {
  return parts.flatMap(rings => rings.map(ring => ring.map(([lng,lat]) => new maps.LatLng(lat,lng))));
}
