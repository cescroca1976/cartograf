// Revisió de les coordenades dels llocs: un lloc de terra (ciutat, regió, país) no pot quedar al mar.
// Errors típics de la IA: longitud amb el signe canviat (Occitània a [-2, 43.8], dins l'Atlàntic), latitud i
// longitud intercanviades o un homònim d'un altre continent. Quan passa, es tria la coordenada bona segons el
// context del text: el nomenclàtor local i els altres llocs del mateix paràgraf i de la història.
import { geo } from './geo.js';
import { localLookup } from './analyzer/gazetteer.js';

const d3 = window.d3;
// noms de llocs d'aigua o de costa: poden ser al mar
const WATER = /\b(mar|mars|oce[àa]|oc[ée]ano?|golf|golfo|estret|estrecho|badia|bah[ií]a|canal|llac|lago|riu|r[ií]o|delta|costa|costes|cap|illa|illes|isla|islas|arxip[èe]lag|mediterrani|mediterr[áa]neo|atl[àá]ntic|adri[àa]tic|egeu|caspi|sea|ocean|gulf|strait|bay|lake|river|island|islands|coast|cape)\b/i;
const fold = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[’`´]/g, "'").trim();

// màscara de terra: el mapa de terra dibuixat una sola vegada en una graella de 0,1° (consulta instantània)
const MW = 3600, MH = 1800;
let mask = null;
function landMask() {
  if (mask) return mask;
  const cv = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(MW, MH) : Object.assign(document.createElement('canvas'), { width: MW, height: MH });
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  const proj = d3.geoEquirectangular().scale(MW / (2 * Math.PI)).translate([MW / 2, MH / 2]).precision(0.5);
  ctx.fillStyle = '#000';
  ctx.beginPath();
  d3.geoPath(proj, ctx)(geo.land);
  ctx.fill();
  const px = ctx.getImageData(0, 0, MW, MH).data;
  mask = new Uint8Array(MW * MH);
  for (let i = 0, j = 3; i < mask.length; i++, j += 4) mask[i] = px[j] > 60 ? 1 : 0;
  return mask;
}
const cell = (lon, lat) => {
  const x = Math.floor((((lon + 180) % 360) + 360) % 360 * 10), y = Math.floor((90 - lat) * 10);
  return landMask()[Math.max(0, Math.min(MH - 1, y)) * MW + Math.max(0, Math.min(MW - 1, x))] === 1;
};

/** El punt és a terra (o a tocar de la costa, amb tol graus de marge)? Si no hi ha dades de terra, sí. */
export function onLand(c, tol = 0.3) {
  if (!Array.isArray(c) || !Number.isFinite(c[0]) || !Number.isFinite(c[1]) || Math.abs(c[1]) > 90) return false;
  if (!geo.land?.features?.length) return true;
  if (cell(c[0], c[1])) return true;
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7], [-0.7, 0.7], [0.7, -0.7], [-0.7, -0.7]]) if (cell(c[0] + dx * tol, c[1] + dy * tol)) return true;
  return false;
}

const gd = (a, b) => d3.geoDistance(a, b) * 180 / Math.PI;
const valid = c => Array.isArray(c) && Number.isFinite(c[0]) && Number.isFinite(c[1]) && Math.abs(c[0]) <= 180 && Math.abs(c[1]) <= 90;
function lookupAny(name) {
  const base = String(name || '').split(',')[0].replace(/\s*\(.*\)$/, '').trim();
  for (const v of [base, 'El ' + base, 'La ' + base, "L'" + base]) { const r = localLookup(v); if (r?.coord) return r; }
  return null;
}
function centroid(pts) {
  if (!pts.length) return null;
  return d3.geoCentroid({ type: 'MultiPoint', coordinates: pts });
}

/**
 * Corregeix (a lloc) les coordenades de story.events[].places, de les fletxes que hi comencen o acaben i de les
 * residències dels personatges. Retorna la llista de canvis [{name, from, to}].
 */
export function fixPlaces(story) {
  const fixes = [];
  if (!geo.land?.features?.length) return fixes;
  const all = (story.events || []).flatMap(e => (e.places || []).map(p => p.coord)).filter(c => valid(c) && onLand(c));
  const storyCtx = centroid(all);
  const choose = (name, cur, ctxPts) => {
    if (WATER.test(name || '')) return null;
    const ctx = centroid(ctxPts.filter(c => valid(c) && onLand(c) && (!cur || gd(c, cur) > 0.05))) || storyCtx;
    const loc = lookupAny(name);
    // el nomenclàtor curat (exònims i noms històrics: Occitània, Septimània, Narbona…) mana
    if (loc?.coord && loc.rank === 0 && (!valid(cur) || gd(loc.coord, cur) > 3)) return loc.coord;
    if (valid(cur) && onLand(cur)) return null;
    const cands = [];
    if (loc?.coord) cands.push(loc.coord, ...(loc.alts || []));
    if (valid(cur)) cands.push([cur[1], cur[0]], [-cur[0], cur[1]], [cur[0], -cur[1]], [-cur[0], -cur[1]]);
    const geoMem = story.geo?.[fold(String(name).split(',')[0])];
    if (valid(geoMem)) cands.push(geoMem);
    const ok = cands.filter(c => valid(c) && onLand(c));
    if (!ok.length) return null;
    return ctx ? ok.sort((a, b) => gd(a, ctx) - gd(b, ctx))[0] : ok[0];
  };
  const moveRefs = (ev, from, to) => {
    for (const a of ev.arrows || []) {
      if (!Array.isArray(a.path)) continue;
      a.path = a.path.map(p => (valid(p) && Math.abs(p[0] - from[0]) < 0.02 && Math.abs(p[1] - from[1]) < 0.02 ? [...to] : p));
    }
    if (ev.camera?.center && Array.isArray(ev.camera.center) && Math.abs(ev.camera.center[0] - from[0]) < 0.02 && Math.abs(ev.camera.center[1] - from[1]) < 0.02) ev.camera.center = [...to];
  };
  const blockPts = new Map();
  for (const e of story.events || []) {
    const k = e.block ?? e.id;
    if (!blockPts.has(k)) blockPts.set(k, []);
    blockPts.get(k).push(...(e.places || []).map(p => p.coord));
  }
  for (const e of story.events || []) {
    for (const p of e.places || []) {
      const cur = p.coord;
      const to = choose(p.name, cur, blockPts.get(e.block ?? e.id) || []);
      if (!to || (valid(cur) && gd(to, cur) < 0.01)) continue;
      const nt = to.map(x => Math.round(x * 1000) / 1000);
      fixes.push({ name: p.name, from: cur, to: nt });
      if (valid(cur)) moveRefs(e, cur, nt);
      p.coord = nt;
    }
  }
  for (const person of story.people || []) {
    for (const h of person.homes || []) {
      const to = choose(h.place, h.coord, all);
      if (!to || (valid(h.coord) && gd(to, h.coord) < 0.01)) continue;
      const nt = to.map(x => Math.round(x * 1000) / 1000);
      fixes.push({ name: h.place, from: h.coord, to: nt });
      h.coord = nt;
    }
  }
  return fixes;
}
