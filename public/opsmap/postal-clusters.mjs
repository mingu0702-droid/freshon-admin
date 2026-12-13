// Input: one projected CSS-pixel point per exact WGS84 location, with
// its own rows. The marker always belongs to an actual input location.
export function postalClusters(points, level, selectedCode) {
  const cells = new Map(), result = [];
  const radius = level >= 6 ? 68 : level >= 5 ? 60 : level >= 4 ? 48 : 38;
  const cell = 80;
  // Seed the group at the chosen store, instead of splitting off a
  // second label that would obscure its neighbour at this scale.
  const index=selectedCode?points.findIndex(p=>p.rows.some(r=>r.code===selectedCode)):-1;
  if(index>0)points=[points[index],...points.slice(0,index),...points.slice(index+1)];
  // Retain a stable order across pans. Never merge two clusters through
  // an intermediate member: every member must be near its own anchor.
  for (const point of points) {
    const {x, y, rows} = point;
    const col = Math.floor(x / cell), line = Math.floor(y / cell);
    let closest, min = Infinity;
    for (let i = col - 1; i <= col + 1; i++) {
      for (let j = line - 1; j <= line + 1; j++) {
        const bucket = cells.get(i + ',' + j);
        if (!bucket) continue;
        for (const item of bucket) {
          const dx = x - item.point.x, dy = y - item.point.y;
          const distance = dx * dx + dy * dy;
          if (distance < min && (distance < radius * radius || (Math.abs(dx)<39 && Math.abs(dy)<31))) {
            min = distance;
            closest = item;
          }
        }
      }
    }
    if (closest) {
      if (closest.kind !== 'cluster') {
        closest.rows = closest.rows.slice();
        closest.kind = 'cluster';
      }
      for (const row of rows) closest.rows.push(row);
      continue;
    }
    const item = {point, rows, kind: 'route'};
    const key = col + ',' + line;
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key).push(item);
    result.push(item);
  }
  return result;
}
