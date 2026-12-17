// Capa SVG sobre el mapa: fletxes de moviments, llocs i etiquetes dels regnes.
// Tot es reprojecta a cada frame amb map.project(), de manera que segueix la càmera,
// el globus i el relleu 3D.
import { shade } from './map.js';
import { SPRITES, MOVERS } from './sprites.js';

const NS = 'http://www.w3.org/2000/svg';
// figureta de persona (mantell i cap), en daurat com la resta de la interfície
const PERSON_SVG = `<svg viewBox="0 0 28 40" width="22" height="32" aria-hidden="true">
  <ellipse cx="14" cy="38" rx="9" ry="2" fill="rgba(0,0,0,.45)"/>
  <path d="M14 15c-5 0-8 3.5-9 9l-2 13h22l-2-13c-1-5.5-4-9-9-9z" fill="#1b2433" stroke="#e8c27a" stroke-width="1.6"/>
  <path d="M14 15l-3 22M14 15l3 22" stroke="#e8c27a" stroke-width=".9" opacity=".55"/>
  <circle cx="14" cy="9" r="5.2" fill="#f1d9b0" stroke="#e8c27a" stroke-width="1.4"/>
</svg>`;
const d3 = window.d3;

export class Overlay {
  constructor(map, svg) {
    this.map = map;
    this.svg = svg;
    this.arrows = [];   // {id, path:[[lon,lat]], kind, color, label, progress, opacity, el}
    this.places = [];   // {name, coord, el, born}
    this.labels = [];   // {text, coord, color, size, el}
    svg.innerHTML = `
      <defs>
        <filter id="shadow" x="-20%" y="-20%" width="140%" height="140%">
          <feDropShadow dx="0" dy="1.5" stdDeviation="2" flood-color="#000" flood-opacity=".45"/>
        </filter>
        <filter id="soft" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="3"/></filter>
        <radialGradient id="pulse"><stop offset="0" stop-color="#ffd796" stop-opacity=".9"/><stop offset="1" stop-color="#ffd796" stop-opacity="0"/></radialGradient>
        <filter id="arrow-glow" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="3.2"/></filter>
        <filter id="soft-shadow" x="-40%" y="-40%" width="180%" height="180%"><feDropShadow dx="0" dy="1.5" stdDeviation="1.6" flood-color="#000" flood-opacity=".6"/></filter>
      </defs>
      <g class="g-labels"></g><g class="g-arrows"></g><g class="g-places"></g>`;
    this.gLabels = svg.querySelector('.g-labels');
    this.gArrows = svg.querySelector('.g-arrows');
    this.gPlaces = svg.querySelector('.g-places');
    // capa HTML per a les figuretes animades i el rètol de l'any (segueixen el mapa)
    this.layer = document.getElementById('sprites') || document.body.appendChild(Object.assign(document.createElement('div'), { id: 'sprites' }));
    this.scenes = [];   // {coord, el, fadeOut}
    map.on('render', () => this.draw());
    this.loop();
  }

  loop() {
    // anima progressos encara que el mapa estigui quiet
    const tick = () => {
      let active = false;
      const now = performance.now();
      for (const a of this.arrows) {
        if (a.target != null && a.progress < a.target) {
          a.progress = Math.min(a.target, (now - a.t0) / a.duration);
          active = true;
        }
        if (a.fadeOut) { a.opacity = Math.max(0, 1 - (now - a.fadeOut) / 700); active = true; }
      }
      this.arrows = this.arrows.filter(a => { if (a.fadeOut && a.opacity <= 0) { a.el.remove(); a.mover?.remove(); return false; } return true; });
      this.places = this.places.filter(p => { if (p.fadeOut && now - p.fadeOut > 600) { p.el.remove(); return false; } return true; });
      this.scenes = this.scenes.filter(c => { if (c.fadeOut && now - c.fadeOut > 600) { c.el.remove(); return false; } return true; });
      // els personatges es queden uns segons (encara que canviï l'escena) i després marxen
      for (const c of this.people || []) if (!c.fadeOut && now - c.born > 24000) { c.fadeOut = now; c.el.classList.add('out'); }
      this.people = (this.people || []).filter(c => { if (c.fadeOut && now - c.fadeOut > 600) { c.el.remove(); return false; } return true; });
      if (active || this.places.length || this.scenes.length || this.people?.length) this.draw();
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  clear({ arrows = true, places = true, scenes = true, people = false } = {}) {
    const now = performance.now();
    if (arrows) this.arrows.forEach(a => { a.fadeOut ||= now; a.mover?.classList.add('out'); });
    if (places) this.places.forEach(p => { p.fadeOut ||= now; });
    if (scenes) this.scenes.forEach(c => { c.fadeOut ||= now; c.el.classList.add('out'); });
    if (people) (this.people || []).forEach(c => { c.fadeOut ||= now; c.el.classList.add('out'); });
  }

  /** Treu del mapa els personatges que no són a la llista (canvi de paràgraf: només els de la seva fitxa). */
  keepPeople(ids) {
    const now = performance.now();
    (this.people || []).forEach(c => { if (!c.fadeOut && !ids.has(c.id)) { c.fadeOut = now; c.el.classList.add('out'); } });
  }

  /** Figureta animada que representa l'escena, amb el rètol de l'any a sota (estil ChronoMap). */
  addScene({ coord, sprite, year, delay = 0 }) {
    if (!coord) return;
    const el = document.createElement('div');
    el.className = 'scene';
    el.innerHTML = (sprite && SPRITES[sprite] ? `<div class="scene-sprite s-${sprite}">${SPRITES[sprite]}</div>` : '') +
      (year ? `<div class="map-pin-pill"><span class="pin-dot"></span><span>${esc(year)}</span></div>` : '');
    el.style.animationDelay = delay + 'ms';
    this.layer.appendChild(el);
    this.scenes.push({ coord, el });
    this.draw();
  }

  /** Figureta d'un personatge, amb el nom al costat, allà on era aquell any. */
  addPerson({ id, name, coord, place = '', delay = 0 }) {
    if (!coord) return null;
    const live = (this.people ||= []).filter(x => !x.fadeOut);
    if (live.some(x => x.id === id)) return null;
    // com a molt 5 personatges alhora: els més antics marxen
    live.slice(0, Math.max(0, live.length - 4)).forEach(x => { x.fadeOut = performance.now(); x.el.classList.add('out'); });
    const el = document.createElement('div');
    el.className = 'person';
    el.innerHTML = `<div class="person-fig">${PERSON_SVG}</div><div class="person-name"><b>${esc(name)}</b>${place ? `<i>${esc(place)}</i>` : ''}</div>`;
    el.style.animationDelay = delay + 'ms';
    this.layer.appendChild(el);
    // diversos personatges al mateix lloc: s'apilen
    const same = live.filter(x => !x.fadeOut && Math.abs(x.coord[0] - coord[0]) < 0.05 && Math.abs(x.coord[1] - coord[1]) < 0.05).length;
    const pr = { id, coord, el, stack: same, born: performance.now() };
    this.people.push(pr);
    this.draw();
    return pr;
  }

  addArrow({ path, kind = 'army', color = '#c33', label = '', duration = 2600, delay = 0, instant = false }) {
    const g = document.createElementNS(NS, 'g');
    g.classList.add('arrow', 'k-' + kind);
    g.innerHTML = `<path class="a-glow" filter="url(#arrow-glow)"/><path class="a-under"/><path class="a-main"/><path class="a-head" filter="url(#soft-shadow)"/><circle class="a-origin" r="4.5"/>` +
      `<g class="a-pill"><rect rx="10" height="20" y="-11"/><text y="3" text-anchor="middle"></text></g>`;
    const hidden = null;
    g.querySelector('.a-pill text').textContent = label || '';
    this.gArrows.appendChild(g);
    const mv = MOVERS[kind] && !instant ? Object.assign(document.createElement('div'), { className: 'mover m-' + kind, innerHTML: MOVERS[kind] }) : null;
    if (mv) this.layer.appendChild(mv);
    const a = { path: densify(path), ctrl: path.length <= 8 ? path : null, straight: path.length === 2, idx: this.arrows.filter(x => !x.fadeOut).length, kind, color, label, el: g, hidden, mover: mv,
      progress: instant ? 1 : 0, target: 1, t0: performance.now() + delay, duration, opacity: 1 };
    if (instant) a.target = null;
    this.arrows.push(a);
    return a;
  }

  addPlace({ name, coord, kind = 'city', delay = 0 }) {
    if (this.places.some(p => !p.fadeOut && p.name === name)) return;
    const g = document.createElementNS(NS, 'g');
    g.classList.add('place', 'k-' + kind);
    g.innerHTML = `<circle class="p-pulse" r="18" fill="url(#pulse)"/><circle class="p-dot" r="4.5"/><text class="p-halo" x="9" y="4"></text><text class="p-name" x="9" y="4"></text>`;
    g.querySelector('.p-halo').textContent = name;
    g.querySelector('.p-name').textContent = name;
    g.style.animationDelay = delay + 'ms';
    this.gPlaces.appendChild(g);
    this.places.push({ name, coord, el: g, born: performance.now() + delay });
  }

  /**
   * Rius amb nom: es preparen uns quants punts d'ancoratge al llarg de cada riu (amb l'angle del traç).
   * El nom surt quan el zoom arriba al nivell del riu (min_label de Natural Earth).
   */
  setRivers(fc, lang = 'ca') {
    const groups = new Map();
    for (const f of fc?.features || []) {
      if (!f.geometry) continue;
      const p = f.properties || {};
      const text = ((lang === 'ca' && p.ca) || p.local || p.name || '').replace(/^riu /i, '');
      if (!text || /canal|channel|branch|protoka|delta|outlet|bratul|borcea/i.test(p.name || '')) continue;
      const lines = f.geometry.type === 'LineString' ? [f.geometry.coordinates] : f.geometry.type === 'MultiLineString' ? f.geometry.coordinates : [];
      const g = groups.get(text) || { text, ml: Math.max(3.5, (p.ml ?? 6) - 1.2), lines: [] };
      g.ml = Math.min(g.ml, Math.max(3.5, (p.ml ?? 6) - 1.2));
      g.lines.push(...lines);
      groups.set(text, g);
    }
    this.rivers = [];
    for (const g of groups.values()) {
      // ancoratges cada ~1,2° al llarg dels trams llargs
      for (const ln of g.lines) {
        let acc = 0;
        for (let i = 1; i < ln.length - 1; i++) {
          const [x0, y0] = ln[i - 1], [x1, y1] = ln[i];
          acc += Math.hypot(x1 - x0, y1 - y0);
          if (acc >= 1.2) {
            acc = 0;
            const a = ln[Math.max(0, i - 2)], b = ln[Math.min(ln.length - 1, i + 2)];
            this.rivers.push({ text: g.text, ml: g.ml, coord: ln[i], a, b });
          }
        }
        if (ln.length >= 2 && !this.rivers.some(r => r.text === g.text)) {
          const i = Math.floor(ln.length / 2);
          this.rivers.push({ text: g.text, ml: g.ml + 0.6, coord: ln[i], a: ln[Math.max(0, i - 1)], b: ln[Math.min(ln.length - 1, i + 1)] });
        }
      }
    }
    this.gRivers ||= (() => { const g = document.createElementNS(NS, 'g'); g.classList.add('g-rivers'); this.svg.insertBefore(g, this.gLabels); return g; })();
    this.riverPool = [];
    this.draw();
  }

  /** Etiquetes dels regnes, a partir de [{text, coord, color, area}] */
  setRealmLabels(items) { this.labels = this.syncLabels(this.labels, items, 'realm-label'); this.draw(); }

  /** Etiquetes de context (altres entitats polítiques) */
  setContextLabels(items) { this.ctxLabels = this.syncLabels(this.ctxLabels || [], items, 'ctx-label'); this.draw(); }

  syncLabels(current, items, cls) {
    const keep = new Map(current.map(l => [l.text, l]));
    const next = [];
    for (const it of items) {
      let l = keep.get(it.text);
      if (!l) {
        const el = document.createElementNS(NS, 'g');
        el.classList.add(cls);
        el.innerHTML = '<text class="rl-halo"></text><text class="rl-text"></text>';
        this.gLabels.appendChild(el);
        l = { text: it.text, el };
      }
      keep.delete(it.text);
      Object.assign(l, it);
      const lines = splitLabel(it.text);
      for (const c of ['.rl-halo', '.rl-text']) {
        const t = l.el.querySelector(c);
        if (t.dataset.v !== it.text) {
          t.innerHTML = lines.map((s, i) => `<tspan x="0" dy="${i === 0 ? -(lines.length - 1) * 0.55 : 1.1}em">${esc(s)}</tspan>`).join('');
          t.dataset.v = it.text;
        }
      }
      if (it.color) l.el.querySelector('.rl-text').setAttribute('fill', shade(it.color, -0.55));
      next.push(l);
    }
    for (const l of keep.values()) l.el.remove();
    return next;
  }

  draw() {
    const m = this.map;
    const W = m.getCanvas().clientWidth, H = m.getCanvas().clientHeight;
    const zoom = m.getZoom();
    const center = m.getCenter();
    const visible = (c) => {
      // amaga punts a la cara oculta del globus
      return d3.geoDistance(c, [center.lng, center.lat]) < 1.45;
    };

    // Etiquetes de regnes: mida segons l'àrea en pantalla
    // zones ocupades per la interfície: no hi posem etiquetes
    const placed = [];
    const bb = m.getBounds();
    const inBounds = c => c[0] >= bb.getWest() - 2 && c[0] <= bb.getEast() + 2 && c[1] >= bb.getSouth() - 2 && c[1] <= bb.getNorth() + 2;
    const realmTexts = new Set(this.labels.map(l => l.text.toLowerCase()));
    const svgRect = this.svg.getBoundingClientRect();
    for (const sel of ['.top-left', '.top-right', '.map-controls-right', '.viewer:not([hidden])', '.edit-tools:not([hidden])', '.tlbar', '.legend', '.drawer:not([hidden])']) {
      const el = document.querySelector(sel);
      if (!el) continue;
      const r = el.getBoundingClientRect();
      if (r.width) placed.push({ x: r.left - svgRect.left + r.width / 2, y: r.top - svgRect.top + r.height / 2, w: r.width + 20, h: r.height + 10 });
    }
    const scenePts = this.scenes.filter(c => !c.fadeOut).map(c => m.project(c.coord));
    for (const c of this.people || []) {
      const p = m.project(c.coord);
      // si hi ha la figureta de l'escena al mateix lloc, el personatge es posa al costat
      const q = scenePts.find(q => Math.hypot(q.x - p.x, q.y - p.y) < 90);
      const x = q ? q.x + 56 : p.x, y = (q ? q.y + 4 : p.y) + c.stack * 38;
      c.el.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`;
      if (visible(c.coord)) placed.push({ x: x + 60, y: y - 16, w: 150, h: 40 });
      c.el.style.display = visible(c.coord) ? '' : 'none';
    }


    for (const l of [...this.labels, ...(this.ctxLabels || [])]) {
      const ctx = l.el.classList.contains('ctx-label');
      // al globus, punts llunyans es poden projectar dins la pantalla: només els que són dins la vista
      if (!visible(l.coord) || !inBounds(l.coord)) { l.el.style.opacity = 0; continue; }
      if (ctx && realmTexts.has(l.text.toLowerCase())) { l.el.style.opacity = 0; continue; }
      const p = m.project(l.coord);
      const pxArea = l.area * Math.pow(1.422 * Math.pow(2, zoom), 2) * 0.7; // àrea (graus²) → píxels²
      let size = ctx ? Math.max(9, Math.min(15, Math.sqrt(pxArea) / 10)) : Math.max(10, Math.min(30, Math.sqrt(pxArea) / 7));
      const box = { x: p.x, y: p.y, w: size * l.text.length * 0.42, h: size * 1.4 };
      const collide = placed.some(b => Math.abs(b.x - box.x) < (b.w + box.w) / 2 && Math.abs(b.y - box.y) < (b.h + box.h) / 2);
      const on = !collide && size > (ctx ? 9.5 : 10.5) && p.x - box.w / 2 > 6 && p.x + box.w / 2 < W - 6 && p.y - box.h > 0 && p.y + box.h < H;
      if (on) placed.push(box);
      l.el.style.opacity = on ? 1 : 0;
      l.el.setAttribute('transform', `translate(${p.x.toFixed(1)},${p.y.toFixed(1)})`);
      l.el.style.fontSize = size.toFixed(1) + 'px';
    }

    const riverBoxes = [];
    if (this.rivers?.length) {
      let k = 0;
      const shown = new Map();
      const inView = c => c[0] >= bb.getWest() && c[0] <= bb.getEast() && c[1] >= bb.getSouth() && c[1] <= bb.getNorth();
      if (this.riversOn !== false && zoom >= 4) for (const r of this.rivers) {
        if (zoom < r.ml || !inView(r.coord) || !visible(r.coord)) continue;
        const p = m.project(r.coord);
        if (p.x < 40 || p.x > W - 40 || p.y < 30 || p.y > H - 30) continue;
        const prev = shown.get(r.text);
        if (prev && prev.some(q => Math.hypot(q.x - p.x, q.y - p.y) < 420)) continue;
        const size = Math.max(10.5, Math.min(14, 9 + (zoom - r.ml) * 1.3));
        const w = r.text.length * size * 0.56 + 8;
        const box = { x: p.x, y: p.y, w, h: size * 1.6 };
        if (placed.some(b => Math.abs(b.x - box.x) < (b.w + box.w) / 2 && Math.abs(b.y - box.y) < (b.h + box.h) / 2)) continue;
        if (riverBoxes.some(b => Math.abs(b.x - box.x) < (b.w + box.w) / 2 && Math.abs(b.y - box.y) < (b.h + box.h) / 2)) continue;
        const pa = m.project(r.a), pb = m.project(r.b);
        let ang = Math.atan2(pb.y - pa.y, pb.x - pa.x) * 180 / Math.PI;
        if (ang > 90) ang -= 180; if (ang < -90) ang += 180;
        if (Math.abs(ang) > 60) ang = ang > 0 ? 60 : -60;
        riverBoxes.push(box);
        shown.set(r.text, [...(prev || []), p]);
        let el = this.riverPool[k];
        if (!el) {
          el = document.createElementNS(NS, 'g'); el.classList.add('river-label');
          el.innerHTML = '<text class="rv-halo" text-anchor="middle" dy=".35em"></text><text class="rv-text" text-anchor="middle" dy=".35em"></text>';
          this.gRivers.appendChild(el); this.riverPool.push(el);
        }
        for (const t of el.children) if (t.textContent !== r.text) t.textContent = r.text;
        el.setAttribute('transform', `translate(${p.x.toFixed(1)},${p.y.toFixed(1)}) rotate(${ang.toFixed(1)})`);
        el.style.fontSize = size.toFixed(1) + 'px';
        el.style.display = '';
        if (++k >= 40) break;
      }
      for (let i = k; i < this.riverPool.length; i++) this.riverPool[i].style.display = 'none';
    }

    // Llocs
    for (const pl of this.places) {
      const p = m.project(pl.coord);
      pl.el.setAttribute('transform', `translate(${p.x.toFixed(1)},${p.y.toFixed(1)})`);
      pl.el.style.display = visible(pl.coord) ? '' : 'none';
      pl.el.classList.toggle('out', !!pl.fadeOut);
    }

    // Figuretes de l'escena
    for (const c of this.scenes) {
      const p = m.project(c.coord);
      c.el.style.transform = `translate(${p.x.toFixed(1)}px,${p.y.toFixed(1)}px)`;
      c.el.style.display = visible(c.coord) ? '' : 'none';
    }

    // Personatges
    // Fletxes
    for (const a of this.arrows) this.drawArrow(a, zoom);
  }

  drawArrow(a, zoom) {
    const m = this.map;
    const el = a.el;
    const prog = easeOutCubic(Math.max(0, Math.min(1, a.progress)));
    el.style.opacity = a.progress <= 0 ? 0 : a.opacity;
    if (a.mover) a.mover.style.opacity = a.progress <= 0 ? 0 : a.opacity;
    const proj = c => { const p = m.project(c); return [p.x, p.y]; };
    // dues puntes: corba elegant (Bézier quadràtica) com a ChronoMap; amb punts intermedis, corba suau que hi passa
    let pts;
    if (a.straight) { const q = a.path.map(proj); pts = bezier(q[0], q[q.length - 1], a.idx % 2 ? 1 : -1); }
    else if (a.ctrl) pts = catmull(a.ctrl.map(proj), 16);
    else pts = chaikin(chaikin(a.path.map(proj)));
    const total = length(pts);
    if (total < 10 || prog <= 0) return;
    const part = cut(pts, Math.max(2, total * prog));
    const d = 'M' + part.map(p => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join('L');
    const naval = a.kind === 'fleet', thin = a.kind === 'trade' || a.kind === 'migration';
    const k = Math.max(0.8, Math.min(1.35, (zoom - 2) / 3.2));
    const col = brighten(a.color);
    const set = (sel, attrs) => { const n = el.querySelector(sel); for (const [kk, v] of Object.entries(attrs)) n.setAttribute(kk, v); return n; };
    set('.a-glow', { d, stroke: col, 'stroke-width': ((naval || thin) ? 10 : 13) * k, 'stroke-opacity': 0.38 });
    set('.a-under', { d, 'stroke-width': ((naval || thin) ? 6 : 7.4) * k });
    const main = set('.a-main', { d, stroke: col, 'stroke-width': ((naval || thin) ? 3.4 : 4.4) * k });
    const done = a.progress >= 0.999;
    main.classList.toggle('flow', (naval || thin) && done);
    main.setAttribute('stroke-dasharray', (naval || thin) && done ? (naval ? '9 6' : '3 5') : 'none');
    // punta de fletxa que segueix l'extrem del traç
    const tip = part[part.length - 1], prev = part[Math.max(0, part.length - 4)];
    const ang = Math.atan2(tip[1] - prev[1], tip[0] - prev[0]) * 180 / Math.PI;
    const hs = ((naval || thin) ? 13 : 17) * k;
    set('.a-head', { d: `M ${-hs} ${-hs * 0.56} L 2 0 L ${-hs} ${hs * 0.56} L ${-hs * 0.68} 0 Z`, fill: col, transform: `translate(${tip[0].toFixed(1)},${tip[1].toFixed(1)}) rotate(${ang.toFixed(1)})` });
    set('.a-origin', { cx: pts[0][0].toFixed(1), cy: pts[0][1].toFixed(1), fill: col });
    // figureta que avança amb la punta (exèrcit, vaixell, caravana, gent)
    if (a.mover) {
      const flip = Math.abs(ang) > 90 ? -1 : 1;
      a.mover.style.transform = `translate(${tip[0].toFixed(1)}px,${tip[1].toFixed(1)}px) translate(-50%,-115%) scaleX(${flip})`;
    }
    // etiqueta en píndola al mig del traçat
    const pill = el.querySelector('.a-pill');
    if (a.label && prog > 0.65) {
      const mid = cut(pts, total * 0.5).pop();
      const w = Math.min(240, a.label.length * 6.7 + 20);
      pill.setAttribute('transform', `translate(${mid[0].toFixed(1)},${(mid[1] - 14).toFixed(1)})`);
      pill.setAttribute('opacity', Math.min(1, (prog - 0.65) / 0.3).toFixed(2));
      set('.a-pill rect', { x: (-w / 2).toFixed(1), width: w.toFixed(1), stroke: col });
    } else pill.setAttribute('opacity', 0);
  }
}

function chaikin(pts) {
  if (pts.length < 3) return pts;
  const out = [pts[0]];
  for (let i = 0; i < pts.length - 1; i++) {
    const [a, b] = [pts[i], pts[i + 1]];
    out.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25], [a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]);
  }
  out.push(pts[pts.length - 1]);
  return out;
}

function bezier(p1, p2, sign = 1) {
  const dx = p2[0] - p1[0], dy = p2[1] - p1[1], dist = Math.hypot(dx, dy) || 1;
  const off = Math.min(110, Math.max(24, dist * 0.22)) * sign;
  const cx = (p1[0] + p2[0]) / 2 - dy / dist * off, cy = (p1[1] + p2[1]) / 2 + dx / dist * off;
  const out = [];
  for (let i = 0; i <= 48; i++) { const t = i / 48, u = 1 - t; out.push([u * u * p1[0] + 2 * u * t * cx + t * t * p2[0], u * u * p1[1] + 2 * u * t * cy + t * t * p2[1]]); }
  return out;
}

/** Colors de fletxa prou lluminosos per veure's sobre el satèl·lit. */
function brighten(hex) {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) return hex;
  const n = parseInt(hex.slice(1), 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255;
  const l = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return l < 0.62 ? shade(hex, Math.min(0.55, 0.62 - l + 0.15)) : hex;
}
function easeOutCubic(t) { return 1 - Math.pow(1 - t, 3); }

// ---------- geometria de les fletxes ----------
function densify(path) {
  // interpolació de gran cercle perquè les fletxes llargues es corbin bé al globus
  const out = [];
  for (let i = 0; i < path.length - 1; i++) {
    const interp = d3.geoInterpolate(path[i], path[i + 1]);
    const n = Math.max(2, Math.ceil(d3.geoDistance(path[i], path[i + 1]) / 0.01));
    for (let k = 0; k < n; k++) out.push(interp(k / n));
  }
  out.push(path[path.length - 1]);
  // redueix punts: màxim ~80
  const step = Math.max(1, Math.floor(out.length / 80));
  const r = out.filter((_, i) => i % step === 0);
  if (r[r.length - 1] !== out[out.length - 1]) r.push(out[out.length - 1]);
  return r;
}

function catmull(pts, seg = 8) {
  if (pts.length < 3) return pts;
  const out = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2;
    const n = pts.length > 20 ? 1 : seg;
    for (let k = 0; k < n; k++) {
      const t = k / n, t2 = t * t, t3 = t2 * t;
      out.push([0, 1].map(j => 0.5 * ((2 * p1[j]) + (-p0[j] + p2[j]) * t + (2 * p0[j] - 5 * p1[j] + 4 * p2[j] - p3[j]) * t2 + (-p0[j] + 3 * p1[j] - 3 * p2[j] + p3[j]) * t3)));
    }
  }
  out.push(pts[pts.length - 1]);
  return out;
}

function length(pts) { let L = 0; for (let i = 1; i < pts.length; i++) L += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); return L; }

function cut(pts, L) {
  const out = [pts[0]]; let acc = 0;
  for (let i = 1; i < pts.length; i++) {
    const d = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    if (acc + d >= L) {
      const k = (L - acc) / d;
      out.push([pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * k, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * k]);
      return out;
    }
    acc += d; out.push(pts[i]);
  }
  return out;
}

function normalAt(pts, i) {
  const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
  const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1;
  return [-dy / l, dx / l];
}

function offsetPath(pts, off) { return pts.map((p, i) => { const n = normalAt(pts, i); return [p[0] + n[0] * off, p[1] + n[1] * off]; }); }

/** Polígon d'una fletxa amb cos que s'eixampla i punta triangular. */
function taperedArrow(pts, w0, w1, headLen, headW) {
  // separa el cos de la punta
  const L = length(pts);
  if (L < 2) return '';
  const bodyPts = cut(pts, Math.max(1, L - headLen));
  const tip = pts[pts.length - 1];
  const base = bodyPts[bodyPts.length - 1];
  const left = [], right = [];
  let acc = 0;
  for (let i = 0; i < bodyPts.length; i++) {
    if (i > 0) acc += Math.hypot(bodyPts[i][0] - bodyPts[i - 1][0], bodyPts[i][1] - bodyPts[i - 1][1]);
    const k = acc / Math.max(1, L - headLen);
    const w = (w0 + (w1 - w0) * Math.pow(k, 0.8)) / 2;
    const n = normalAt(bodyPts, i);
    left.push([bodyPts[i][0] + n[0] * w, bodyPts[i][1] + n[1] * w]);
    right.push([bodyPts[i][0] - n[0] * w, bodyPts[i][1] - n[1] * w]);
  }
  const dx = tip[0] - base[0], dy = tip[1] - base[1], l = Math.hypot(dx, dy) || 1;
  const n = [-dy / l, dx / l];
  const hw = Math.max(headW, w1 * 1.9) / 2;
  const hl = [base[0] + n[0] * hw, base[1] + n[1] * hw];
  const hr = [base[0] - n[0] * hw, base[1] - n[1] * hw];
  // lleugera "cintura" a la punta per un aspecte més elegant
  const notchL = [base[0] + dx / l * -headLen * 0.12 + n[0] * hw * 0.98, base[1] + dy / l * -headLen * 0.12 + n[1] * hw * 0.98];
  const notchR = [base[0] + dx / l * -headLen * 0.12 - n[0] * hw * 0.98, base[1] + dy / l * -headLen * 0.12 - n[1] * hw * 0.98];
  const f = p => p[0].toFixed(1) + ',' + p[1].toFixed(1);
  return 'M' + left.map(f).join('L') + 'L' + f(notchL) + 'L' + f(tip) + 'L' + f(notchR) + 'L' + right.reverse().map(f).join('L') + 'Z';
  // (hl/hr es deixen per si es vol una punta més simple)
}

function easeInOut(t) { return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2; }
function esc(s) { return String(s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])); }
function splitLabel(t) {
  const w = t.split(' ');
  if (t.length < 14 || w.length < 2) return [t];
  let best = [t], bestD = Infinity;
  for (let i = 1; i < w.length; i++) {
    const a = w.slice(0, i).join(' '), b = w.slice(i).join(' ');
    const d = Math.abs(a.length - b.length);
    if (d < bestD) { bestD = d; best = [a, b]; }
  }
  return best;
}
