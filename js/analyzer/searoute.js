// Rutes marítimes: camí més curt per mar entre dos punts (A* sobre una graella de terra/mar),
// perquè les fletxes de flotes voregin les costes en lloc de travessar la terra.
import { geo } from '../geo.js';
const d3 = window.d3;
const RES = 0.2; // graus per cel·la

export function seaRoute(a, b) {
  const pad = 12;
  const w0 = Math.max(-180, Math.min(a[0], b[0]) - pad), e0 = Math.min(180, Math.max(a[0], b[0]) + pad);
  const s0 = Math.max(-80, Math.min(a[1], b[1]) - pad), n0 = Math.min(84, Math.max(a[1], b[1]) + pad);
  const W = Math.ceil((e0 - w0) / RES), H = Math.ceil((n0 - s0) / RES);
  if (W * H > 2_500_000) return null;
  const mask = rasterLand(w0, s0, W, H);
  const dil = dilate(mask, W, H);
  const toCell = ([x, y]) => [Math.floor((x - w0) / RES), Math.floor((n0 - y) / RES)];
  const toLL = (i, j) => [w0 + (i + 0.5) * RES, n0 - (j + 0.5) * RES];
  const start = nearestWater(mask, dil, W, H, toCell(a));
  const goal = nearestWater(mask, dil, W, H, toCell(b));
  if (!start || !goal) return null;
  const path = astar(dil, mask, W, H, start, goal);
  if (!path) return null;
  const ll = path.map(([i, j]) => toLL(i, j));
  const simple = simplify(ll, 0.25);
  return [a, ...simple.slice(1, -1), b];
}

function rasterLand(w0, s0, W, H) {
  const canvas = new OffscreenCanvas(W, H);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const proj = d3.geoEquirectangular().scale(1).translate([0, 0]);
  // transformació lineal lon/lat -> cel·la
  const n0 = s0 + H * RES;
  const path = d3.geoPath(d3.geoTransform({ point(x, y) { this.stream.point((x - w0) / RES, (n0 - y) / RES); } }), ctx);
  ctx.fillStyle = '#000';
  ctx.beginPath();
  path(geo.land);
  ctx.fill();
  const data = ctx.getImageData(0, 0, W, H).data;
  const m = new Uint8Array(W * H);
  for (let k = 0; k < W * H; k++) m[k] = data[k * 4 + 3] > 100 ? 1 : 0;
  void proj;
  return m;
}

function dilate(m, W, H) {
  const o = new Uint8Array(m);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    if (!m[j * W + i]) continue;
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      const x = i + di, y = j + dj;
      if (x >= 0 && y >= 0 && x < W && y < H) o[y * W + x] = 1;
    }
  }
  return o;
}

function nearestWater(mask, dil, W, H, [i, j]) {
  i = Math.max(0, Math.min(W - 1, i)); j = Math.max(0, Math.min(H - 1, j));
  for (let r = 0; r < 40; r++) {
    let best = null, bd = Infinity;
    for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) {
      if (Math.max(Math.abs(di), Math.abs(dj)) !== r) continue;
      const x = i + di, y = j + dj;
      if (x < 0 || y < 0 || x >= W || y >= H) continue;
      if (!dil[y * W + x]) { const d = di * di + dj * dj; if (d < bd) { bd = d; best = [x, y]; } }
    }
    if (best) return best;
  }
  return null;
}

function astar(grid, mask, W, H, [si, sj], [gi, gj]) {
  const N = W * H;
  const g = new Float32Array(N).fill(Infinity);
  const from = new Int32Array(N).fill(-1);
  const closed = new Uint8Array(N);
  const heap = new Heap();
  const s = sj * W + si, t = gj * W + gi;
  g[s] = 0;
  heap.push(s, h(si, sj));
  function h(i, j) { const dx = i - gi, dy = j - gj; return Math.sqrt(dx * dx + dy * dy); }
  const D = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2]];
  let it = 0;
  while (heap.size && it++ < 3_000_000) {
    const c = heap.pop();
    if (c === t) break;
    if (closed[c]) continue;
    closed[c] = 1;
    const ci = c % W, cj = (c / W) | 0;
    for (const [di, dj, cost] of D) {
      const x = ci + di, y = cj + dj;
      if (x < 0 || y < 0 || x >= W || y >= H) continue;
      const k = y * W + x;
      if (grid[k] && k !== t) continue;
      const ng = g[c] + cost;
      if (ng < g[k]) { g[k] = ng; from[k] = c; heap.push(k, ng + h(x, y)); }
    }
  }
  if (from[t] < 0 && s !== t) return null;
  const out = [];
  for (let c = t; c >= 0; c = from[c]) { out.push([c % W, (c / W) | 0]); if (c === s) break; }
  return out.reverse();
}

class Heap {
  constructor() { this.k = []; this.p = []; }
  get size() { return this.k.length; }
  push(k, p) {
    const K = this.k, P = this.p; let i = K.length; K.push(k); P.push(p);
    while (i > 0) { const j = (i - 1) >> 1; if (P[j] <= p) break; K[i] = K[j]; P[i] = P[j]; i = j; }
    K[i] = k; P[i] = p;
  }
  pop() {
    const K = this.k, P = this.p, top = K[0], lk = K.pop(), lp = P.pop();
    if (K.length) {
      let i = 0; const n = K.length;
      while (true) {
        let l = 2 * i + 1, r = l + 1, m = i, mp = lp;
        if (l < n && P[l] < mp) { m = l; mp = P[l]; }
        if (r < n && P[r] < mp) { m = r; mp = P[r]; }
        if (m === i) break;
        K[i] = K[m]; P[i] = P[m]; i = m;
      }
      K[i] = lk; P[i] = lp;
    }
    return top;
  }
}

function simplify(pts, tol) {
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    let md = 0, mi = -1;
    for (let i = a + 1; i < b; i++) {
      const d = segDist(pts[i], pts[a], pts[b]);
      if (d > md) { md = d; mi = i; }
    }
    if (md > tol) { keep[mi] = 1; stack.push([a, mi], [mi, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}
function segDist(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}
