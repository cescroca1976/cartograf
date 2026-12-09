// Dades geogràfiques: unitats administratives (províncies) que es combinen per formar
// els territoris històrics, i utilitats de geometria.
const topojson = window.topojson;
const d3 = window.d3;

const state = {
  topo: null,        // TopoJSON de les unitats
  geoms: new Map(),  // id -> geometria topojson
  features: new Map(), // id -> GeoJSON feature (lazy)
  units: [],         // [{id, n, c, r}]
  land: null, rivers: null, lakes: null, ocean: null,
  places: [],        // gazetteer NE populated places
};

export async function loadGeo(base = 'data/') {
  const [admin, land, rivers, lakes, places, ocean] = await Promise.all([
    fetch(base + 'admin1.topo.json').then(r => r.json()),
    fetch(base + 'land.topo.json').then(r => r.json()),
    fetch(base + 'rivers.topo.json').then(r => r.json()),
    fetch(base + 'lakes.topo.json').then(r => r.json()),
    fetch(base + 'places.json').then(r => r.json()),
    fetch(base + 'ocean.topo.json').then(r => r.json()),
  ]);
  state.ocean = topojson.feature(ocean, ocean.objects[Object.keys(ocean.objects)[0]]);
  state.topo = admin;
  const obj = admin.objects[Object.keys(admin.objects)[0]];
  for (const g of obj.geometries) {
    state.geoms.set(g.properties.id, g);
    state.units.push(g.properties);
  }
  state.land = topojson.feature(land, land.objects[Object.keys(land.objects)[0]]);
  state.rivers = topojson.feature(rivers, rivers.objects[Object.keys(rivers.objects)[0]]);
  state.lakes = topojson.feature(lakes, lakes.objects[Object.keys(lakes.objects)[0]]);
  state.places = places.map(([name, ascii, lon, lat, rank, iso]) => ({ name, ascii, coord: [lon, lat], rank, iso }));
  return state;
}

export const geo = state;
const fold = s => (s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();

/**
 * Resol selectors d'unitats:
 *  - "ESP-5849"           id exacte
 *  - "ESP-5849*"          id i totes les seves parts (illes, enclavaments)
 *  - "r:ITA:Sicily"       totes les unitats d'una regió d'un país
 *  - "c:MLT"              totes les unitats d'un país
 */
export function resolveUnits(selectors = []) {
  const out = new Set();
  for (const s of selectors) {
    if (!s) continue;
    if (s.startsWith('c:')) {
      const c = s.slice(2);
      for (const u of state.units) if (u.c === c) out.add(u.id);
    } else if (s.startsWith('r:')) {
      const [, c, ...rest] = s.split(':');
      const r = rest.join(':');
      for (const u of state.units) if (u.c === c && u.r === r) out.add(u.id);
    } else if (s.startsWith('p:')) {
      // unitat que conté un punt: "p:lon,lat"
      const [x, y] = s.slice(2).split(',').map(Number);
      const u = unitNear([x, y]);
      if (u) out.add(u);
    } else if (s.startsWith('n:')) {
      // per nom: "n:ESP:Valencia" (sense distingir accents ni majúscules)
      const [, c, ...rest] = s.split(':');
      const nm = fold(rest.join(':'));
      for (const u of state.units) if ((!c || u.c === c) && (fold(u.n) === nm || fold(u.n).replace(/ \(\d+\)$/, '') === nm)) out.add(u.id);
    } else if (s.endsWith('*')) {
      const p = s.slice(0, -1);
      for (const u of state.units) if (u.id === p || u.id.startsWith(p + '-')) out.add(u.id);
    } else if (state.geoms.has(s)) {
      out.add(s);
    }
  }
  return [...out];
}

export function unitFeature(id) {
  if (!state.features.has(id)) {
    const g = state.geoms.get(id);
    if (!g) return null;
    state.features.set(id, topojson.feature(state.topo, g));
  }
  return state.features.get(id);
}

/** Fusiona unitats en un sol polígon (sense fronteres internes). */
export function mergeUnits(ids) {
  const gs = ids.map(id => state.geoms.get(id)).filter(Boolean);
  if (!gs.length) return null;
  return topojson.merge(state.topo, gs);
}

/** Unitat que conté un punt (lon, lat). */
let bboxIndex = null;
function buildBBoxIndex() {
  bboxIndex = [];
  for (const u of state.units) {
    const f = unitFeature(u.id);
    let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
    const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
    for (const p of polys) for (const [x, y] of p[0]) { if (x < w) w = x; if (x > e) e = x; if (y < s) s = y; if (y > n) n = y; }
    bboxIndex.push([u.id, w, s, e, n, f]);
  }
}
export function unitAt(coord) {
  if (!coord) return null;
  if (!bboxIndex) buildBBoxIndex();
  for (const [id, w, s, e, n, f] of bboxIndex) {
    if (coord[0] < w || coord[0] > e || coord[1] < s || coord[1] > n) continue;
    if (d3.geoContains(f, coord)) return id;
  }
  return null;
}
/** Com unitAt, però si el punt cau al mar (costa simplificada) busca la unitat més propera (~30 km). */
export function unitNear(coord) {
  const u = unitAt(coord);
  if (u || !coord) return u;
  for (const r of [0.06, 0.12, 0.25]) {
    for (let k = 0; k < 12; k++) {
      const a = k / 12 * Math.PI * 2;
      const v = unitAt([coord[0] + Math.cos(a) * r / Math.cos(coord[1] * Math.PI / 180), coord[1] + Math.sin(a) * r]);
      if (v) return v;
    }
  }
  return null;
}

export function unitInfo(id) {
  return state.geoms.get(id)?.properties || null;
}

/** Punt interior òptim per a l'etiqueta d'un (Multi)Polygon: pol d'inaccessibilitat aproximat. */
export function labelPoint(geometry) {
  if (!geometry) return null;
  const polys = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
  // polígon més gran per àrea planar
  let best = null, bestA = -1;
  for (const p of polys) {
    const a = Math.abs(ringArea(p[0]));
    if (a > bestA) { bestA = a; best = p; }
  }
  if (!best) return null;
  return { coord: polylabel(best, 0.02), area: bestA, polygon: best };
}

function ringArea(r) {
  let a = 0;
  for (let i = 0, n = r.length - 1; i < n; i++) a += r[i][0] * r[i + 1][1] - r[i + 1][0] * r[i][1];
  return a / 2;
}

// --- polylabel (Mapbox, ISC) simplificat amb cua de prioritat ---
function polylabel(polygon, precision = 0.05) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of polygon[0]) {
    if (x < minX) minX = x; if (y < minY) minY = y;
    if (x > maxX) maxX = x; if (y > maxY) maxY = y;
  }
  const width = maxX - minX, height = maxY - minY;
  const cellSize = Math.min(width, height);
  if (cellSize === 0) return [minX, minY];
  let h = cellSize / 2;
  const queue = [];
  const push = c => { queue.push(c); };
  for (let x = minX; x < maxX; x += cellSize)
    for (let y = minY; y < maxY; y += cellSize) push(cell(x + h, y + h, h, polygon));
  let best = centroidCell(polygon);
  const bboxCell = cell(minX + width / 2, minY + height / 2, 0, polygon);
  if (bboxCell.d > best.d) best = bboxCell;
  let iter = 0;
  while (queue.length && iter++ < 5000) {
    queue.sort((a, b) => a.max - b.max);
    const c = queue.pop();
    if (c.d > best.d) best = c;
    if (c.max - best.d <= precision) continue;
    h = c.h / 2;
    push(cell(c.x - h, c.y - h, h, polygon));
    push(cell(c.x + h, c.y - h, h, polygon));
    push(cell(c.x - h, c.y + h, h, polygon));
    push(cell(c.x + h, c.y + h, h, polygon));
  }
  return [best.x, best.y];
}
function cell(x, y, h, polygon) {
  const d = pointToPolygonDist(x, y, polygon);
  return { x, y, h, d, max: d + h * Math.SQRT2 };
}
function centroidCell(polygon) {
  let area = 0, x = 0, y = 0;
  const pts = polygon[0];
  for (let i = 0, len = pts.length, j = len - 1; i < len; j = i++) {
    const a = pts[i], b = pts[j], f = a[0] * b[1] - b[0] * a[1];
    x += (a[0] + b[0]) * f; y += (a[1] + b[1]) * f; area += f * 3;
  }
  if (area === 0) return cell(pts[0][0], pts[0][1], 0, polygon);
  return cell(x / area, y / area, 0, polygon);
}
function pointToPolygonDist(x, y, polygon) {
  let inside = false, minDistSq = Infinity;
  for (const ring of polygon) {
    for (let i = 0, len = ring.length, j = len - 1; i < len; j = i++) {
      const a = ring[i], b = ring[j];
      if ((a[1] > y) !== (b[1] > y) && (x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0])) inside = !inside;
      minDistSq = Math.min(minDistSq, segDistSq(x, y, a, b));
    }
  }
  return (inside ? 1 : -1) * Math.sqrt(minDistSq);
}
function segDistSq(px, py, a, b) {
  let x = a[0], y = a[1], dx = b[0] - x, dy = b[1] - y;
  if (dx !== 0 || dy !== 0) {
    const t = ((px - x) * dx + (py - y) * dy) / (dx * dx + dy * dy);
    if (t > 1) { x = b[0]; y = b[1]; } else if (t > 0) { x += dx * t; y += dy * t; }
  }
  dx = px - x; dy = py - y;
  return dx * dx + dy * dy;
}

/** Bounding box [[w,s],[e,n]] d'un conjunt de coordenades. */
export function boundsOf(coords) {
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  for (const [x, y] of coords) {
    if (x < w) w = x; if (x > e) e = x; if (y < s) s = y; if (y > n) n = y;
  }
  if (!isFinite(w)) return null;
  return [[w, s], [e, n]];
}
