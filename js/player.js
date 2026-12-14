// Reproductor: línia de temps, càmera, transicions de fronteres, fletxes i narració.
import { territoryAt, applyChanges, realmById, arrowPath, resolvePoint } from './story.js';
import { labelPoint, unitFeature, resolveUnits, boundsOf } from './geo.js';
import { snapshotFor, loadSnapshot, setContextLang } from './context.js';
import { readingTime } from './narrator.js';
import { formatYear, personHome, peopleIn } from './story.js';
import { spriteFor } from './sprites.js';

const d3 = window.d3;

export class Player {
  constructor({ hmap, overlay, narrator, ui }) {
    this.hmap = hmap; this.map = hmap.map; this.overlay = overlay; this.narrator = narrator; this.ui = ui;
    this.t = 0; this.playing = false; this.hold = false;
    this.speed = 1; this.stopAtEvents = true; this.contextOn = true;
    this.lastShown = -1;
    this.ctxKey = null; this.ctxLabelCache = new Map();
    this.raf = requestAnimationFrame(this.tick.bind(this));
  }

  load(story) {
    this.story = story;
    if ((story.lang || 'ca') !== this._lang) { this._lang = story.lang || 'ca'; setContextLang(this._lang); this.ctxLabelCache.clear(); this.ctxKey = null; }
    this.pause();
    this.narrator.cancel();
    this.overlay.clear({ people: true });
    this.lastShown = -1;
    this.hmap.lastKey = null;
    this.t = story.start;
    const c = story.camera || this.overviewCamera(story);
    if (c) this.map.jumpTo({ center: c.center, zoom: c.zoom, padding: c.padding || this.pad(), pitch: c.pitch ?? 0, bearing: c.bearing ?? 0 });
    this.renderStateAt(this.t, false);
    this.ui.onStory?.(story);
    this.ui.onTime?.(this.t);
  }

  get span() { return Math.max(1, this.story.end - this.story.start); }
  get yearsPerSecond() { return Math.max(0.6, Math.min(60, this.span / 40)) * this.speed; }

  play() {
    if (!this.story) return;
    if (this.t >= this.story.end) this.seek(this.story.start);
    if (this.narrator.enabled && this.narrator.prepareTexts && this.story.events?.length) {
      const texts = this.story.events
        .slice(Math.max(0, this.lastShown + 1))
        .map(ev => ev.narration || [ev.title, ev.text].filter(Boolean).join('. '))
        .filter(Boolean);
      if (texts.length) this.narrator.prepareTexts(texts, this.story.lang);
    }
    this.playing = true; this.lastFrame = performance.now();
    this.narrator.resume();
    this.ui.onPlayState?.(true);
  }
  pause() {
    this.playing = false;
    this.narrator.pause();
    this.ui.onPlayState?.(false);
  }
  toggle() { this.playing ? this.pause() : this.play(); }

  /** Salta a un any (sense animació de càmera). */
  seek(year, { silent = false } = {}) {
    this.narrator.cancel();
    this.hold = false; this.holdToken = null;
    this.t = Math.max(this.story.start, Math.min(this.story.end, year));
    // l'últim esdeveniment ja passat
    this.lastShown = this.story.events.findLastIndex(e => e.year <= this.t);
    this.overlay.clear({ people: true });
    this.renderStateAt(this.t, false);
    if (!silent) this.ui.onEvent?.(null);
    this.ui.onTime?.(this.t);
  }

  /** Va a l'esdeveniment i (amb càmera i narració). */
  goToEvent(i) {
    const ev = this.story.events[i];
    if (!ev) return;
    this.narrator.cancel();
    this.t = ev.year;
    this.lastShown = i - 1;
    this.renderStateAt(ev.year - 1e-6, false, i);
    this.ui.onTime?.(this.t);
    this.showEvent(i);
  }
  next() { const i = Math.min(this.story.events.length - 1, this.lastShown + 1); this.goToEvent(i); }
  prev() { const i = Math.max(0, this.lastShown - (this.hold ? 1 : 0) - (this.lastShown >= 0 && this.story.events[this.lastShown].year === this.t ? 1 : 0)); this.goToEvent(i); }

  tick(now) {
    this.raf = requestAnimationFrame(this.tick.bind(this));
    if (!this.story) return;
    const dt = Math.min(0.1, (now - (this.lastFrame || now)) / 1000);
    this.lastFrame = now;
    if (!this.playing || this.hold) return;
    const prevT = this.t;
    let nt = prevT + dt * this.yearsPerSecond;
    const nextIdx = this.lastShown + 1;
    const nextEv = this.story.events[nextIdx];
    if (nextEv && nextEv.year <= nt) {
      nt = nextEv.year;
      this.t = nt;
      this.ui.onTime?.(this.t);
      this.showEvent(nextIdx);
      return;
    }
    if (nt >= this.story.end) { nt = this.story.end; this.t = nt; this.ui.onTime?.(nt); this.pause(); return; }
    this.t = nt;
    this.updateContext(this.t);
    this.ui.onTime?.(this.t);
  }

  /** Mostra l'estat territorial per a un any (o fins a l'esdeveniment uptoIndex exclòs). */
  renderStateAt(year, animate, uptoIndex = null) {
    const owner = uptoIndex != null ? territoryAt(this.story, { uptoIndex }) : territoryAt(this.story, { year });
    this.drawTerritory(owner, animate, []);
    this.updateContext(year);
  }

  drawTerritory(owner, animate, gained) {
    const fc = this.hmap.renderTerritory(owner, this.story.realms, { animate, gained });
    const labels = [];
    for (const f of fc.features) {
      const lp = labelPoint(f.geometry);
      const realm = realmById(this.story, f.properties.realm);
      if (lp) labels.push({ text: realm.short || realm.name, coord: lp.coord, color: realm.color, area: lp.area });
    }
    this.overlay.setRealmLabels(labels);
    this.realmFC = fc;
    this.refreshContextLabels();
    this.ui.onRealms?.([...new Set(owner.values())].map(r => realmById(this.story, r)));
  }

  async updateContext(year) {
    if (!this.contextOn) return;
    const { key, year: sy } = snapshotFor(year);
    if (key === this.ctxKey) return;
    this.ctxKey = key;
    try {
      const fc = await loadSnapshot(key);
      if (this.ctxKey !== key) return;
      this.hmap.setContext(fc);
      if (!this.ctxLabelCache.has(key)) {
        const items = [];
        for (const f of fc.features) {
          const lp = labelPoint(f.geometry);
          if (!lp || lp.area <= 0.6) continue;
          // polígons que travessen l'antimeridià o el pol donen etiquetes en llocs absurds: fora
          const [[w], [e]] = d3.geoBounds(f);
          const span = e >= w ? e - w : e + 360 - w;
          if (span > 120 || !d3.geoContains(f, lp.coord)) continue;
          items.push({ text: f.properties.LABEL || f.properties.NAME, coord: lp.coord, area: lp.area });
        }
        items.sort((a, b) => b.area - a.area);
        this.ctxLabelCache.set(key, items);
      }
      this.refreshContextLabels();
      this.ui.onContext?.(sy);
    } catch (e) {
      console.warn('No s\'han pogut carregar les fronteres de context', e);
      this.ui.onContext?.(null);
    }
  }

  refreshContextLabels() {
    if (!this.contextOn || !this.ctxKey || !this.ctxLabelCache.has(this.ctxKey)) return;
    const items = this.ctxLabelCache.get(this.ctxKey);
    const feats = this.realmFC?.features || [];
    const bboxes = feats.map(f => d3.geoBounds(f));
    const free = items.filter(it => !feats.some((f, k) => {
      const [[w, s], [e, n]] = bboxes[k];
      return it.coord[0] >= w && it.coord[0] <= e && it.coord[1] >= s && it.coord[1] <= n && d3.geoContains(f, it.coord);
    }));
    this.overlay.setContextLabels(free);
  }

  setContextVisible(on) {
    this.contextOn = on;
    this.hmap.setContextVisible(on);
    if (!on) { this.overlay.setContextLabels([]); this.ctxKey = null; }
    else this.updateContext(this.t);
  }

  async showEvent(i, { narrate = true } = {}) {
    const story = this.story, ev = story.events[i];
    this.lastShown = i;
    const token = this.holdToken = Symbol();
    this.hold = narrate ? (this.stopAtEvents || !this.playing) : true;
    if (!narrate) { this.t = ev.year; this.ui.onTime?.(this.t); this.updateContext(ev.year); }
    this.overlay.clear();
    this.ui.onEvent?.(ev, i);

    // 1) càmera
    const before = territoryAt(story, { uptoIndex: i });
    const after = new Map(before);
    const gained = applyChanges(after, ev.territory);
    const cam = this.cameraFor(ev, gained);
    const flyMs = cam ? Math.max(3500, Math.min(8500, cam.duration)) : 0;
    if (cam) this.map.flyTo({ ...cam, duration: flyMs, essential: true, curve: 1.15, easing: easeInOutCubic });

    // 2) narració (comença amb el vol de la càmera)
    const text = ev.narration || [ev.title, ev.text].filter(Boolean).join('. ');
    const speaking = narrate && this.narrator.enabled ? this.narrator.speak(text, story.lang) : Promise.resolve(false);
    const t0 = performance.now();

    await wait(flyMs * 0.85);
    if (this.holdToken !== token) return;

    // 3) llocs, figureta, fronteres i fletxes
    this.showPlaces(ev);
    this.peopleOf(ev).forEach((p, k) => this.showPerson(p, ev.year, 400 + k * 350, this.story._fitxa?.[ev.block]));
    this.drawTerritory(after, true, gained);
    const arrowsMs = this.drawArrows(ev);
    if (!narrate) return;

    // 4) espera: final de la narració, de les fletxes i un mínim de lectura
    const minRead = this.narrator.enabled ? 1500 : readingTime(text);
    const spoke = await Promise.race([speaking, wait(60000)]);
    const elapsed = performance.now() - t0;
    const rest = Math.max(arrowsMs + 900 - (elapsed - flyMs * 0.85), (spoke ? 1500 : minRead) - elapsed, 900);
    await wait(rest);
    if (this.holdToken !== token) return;
    this.hold = false;
    this.ui.onEventDone?.(ev, i);
  }

  /** Llocs de l'escena + figureta animada que representa el que passa + rètol de l'any. */
  showPlaces(ev) {
    ev.places.forEach((p, k) => p.coord && this.overlay.addPlace({ name: p.name, coord: p.coord, kind: p.kind, delay: k * 180 }));
    const coord = this.sceneCoord(ev);
    if (coord) this.overlay.addScene({ coord, sprite: spriteFor(ev), year: formatYear(ev.year, this.story.lang), delay: 150 });
  }

  /** Mostra un personatge al mapa allà on era (o vivia) l'any donat, amb el nom al costat. */
  showPerson(person, year = this.t, delay = 0, fx = null) {
    let h = personHome(person, year);
    // amb fitxa: la figura surt en un dels llocs de la fitxa (on viu, si n'és un; si no, al lloc principal)
    if (fx?.main) {
      const at = h && fx.places.find(q => Math.abs(q.coord[0] - h.coord[0]) < 0.5 && Math.abs(q.coord[1] - h.coord[1]) < 0.5);
      if (!at) h = { place: fx.main.name, coord: fx.main.coord };
    }
    if (!h) return false;
    const added = this.overlay.addPerson({ id: person.id, name: person.short || person.name, coord: h.coord, place: h.place || '', delay });
    if (added) this.ui.onPerson?.(person, h);
    return !!added;
  }

  /** Personatges d'un esdeveniment: els de ev.who o, si no n'hi ha, els que s'anomenen al text. */
  peopleOf(ev) {
    const byId = new Map((this.story.people || []).map(p => [p.id, p]));
    if (ev.who?.length) return ev.who.map(id => byId.get(id)).filter(Boolean);
    return peopleIn(this.story, [ev.title, ev.text, ev.narration].filter(Boolean).join('. '), ev.year).map(x => x.person);
  }

  /** On va la figureta: el primer lloc de l'esdeveniment, o el final de la primera fletxa. */
  sceneCoord(ev) {
    const p = ev.places.find(p => p.coord);
    if (ev.sceneAt && Array.isArray(ev.sceneAt)) return ev.sceneAt;
    if (p) return p.coord;
    for (const a of ev.arrows) { const pth = arrowPath(this.story, ev, a); if (pth) return pth[pth.length - 1]; }
    return ev.camera?.center || null;
  }

  /** Dibuixa les fletxes de l'esdeveniment; durMs = temps que triga cada fletxa a créixer. Retorna la durada total. */
  drawArrows(ev, durMs = null) {
    const story = this.story;
    let total = 0;
    ev.arrows.forEach((a, k) => {
      const path = arrowPath(story, ev, a);
      if (!path) return;
      const realm = story.realms.find(r => r.id === a.realm);
      const dur = durMs ?? (2200 + Math.min(2000, d3.geoLength({ type: 'LineString', coordinates: path }) * 6000));
      const delay = k * Math.min(500, dur * 0.18);
      this.overlay.addArrow({ path, kind: a.kind, color: a.color || realm?.color || '#e0a040', label: a.label, duration: dur, delay });
      total = Math.max(total, dur + delay);
    });
    return total;
  }

  /**
   * Mode documental: prepara l'escena i (vol de càmera; en arribar, llocs i figureta).
   * Les fletxes i els canvis de fronteres no surten fins que es crida cue(), en el moment exacte
   * en què la veu llegeix el moviment.
   */
  stageEvent(i) {
    const story = this.story, ev = story.events[i];
    this.lastShown = i;
    const token = this.holdToken = Symbol();
    this.hold = true;
    this.t = ev.year; this.ui.onTime?.(this.t); this.updateContext(ev.year);
    this.overlay.clear();
    this.ui.onEvent?.(ev, i);
    const before = territoryAt(story, { uptoIndex: i });
    const after = new Map(before);
    const gained = applyChanges(after, ev.territory);
    const cam = this.cameraFor(ev, gained);
    const flyMs = cam ? Math.max(2200, Math.min(4200, cam.duration * 0.62)) : 0;
    if (cam) this.map.flyTo({ ...cam, duration: flyMs, essential: true, curve: 1.15, easing: easeInOutCubic });
    let cued = false;
    const arrived = wait(flyMs).then(() => { if (this.holdToken === token) this.showPlaces(ev); });
    const cue = (durMs = 2600) => {
      if (cued || this.holdToken !== token) return 0;
      cued = true;
      this.drawTerritory(after, true, gained);
      return this.drawArrows(ev, durMs);
    };
    return { arrived, cue, flyMs, hasMotion: ev.arrows.length > 0 || gained.length > 0 };
  }

  /**
   * Escena automàtica per a una frase que no té esdeveniment propi però parla d'un lloc:
   * la càmera hi va (si no és ja a la vista), s'hi marca el lloc, la figureta del que passa i l'any;
   * si la frase descriu un moviment entre dos llocs, una fletxa.
   * Retorna { arrived, cue } o null.
   */
  autoScene({ text, places, year = this.t, move = false, sprite = null, arrows = null }) {
    if (!places?.length) return null;
    const token = this.holdToken = Symbol();
    if (year !== this.t) { this.t = year; this.ui.onTime?.(year); this.updateContext(year); }
    this.overlay.clear();
    const coords = places.map(p => p.coord);
    const z = this.map.getZoom(), P = this.pad(), W = this.map.getContainer().clientWidth, H = this.map.getContainer().clientHeight;
    const inView = coords.every(c => { const q = this.map.project(c); return q.x > P.left && q.x < W - P.right && q.y > P.top + 40 && q.y < H - P.bottom; });
    let flyMs = 0;
    const regionOnly = places.every(p => p.region);
    if (!inView || (z < 4.2 && !regionOnly)) {
      const cam = this.cameraFor({ places, arrows: [], maxZoom: regionOnly ? 5.2 : 6.4 }, []);
      if (cam) {
        if (places.length === 1) cam.zoom = Math.max(Math.min(cam.zoom, regionOnly ? 5 : 6.2), regionOnly ? 4 : 5.2);
        flyMs = Math.max(1800, Math.min(3200, cam.duration * 0.5));
        this.map.flyTo({ ...cam, duration: flyMs, essential: true, curve: 1.15, easing: easeInOutCubic });
      }
    }
    const ev = { title: text, text: '', places, arrows: move ? [{ kind: 'army' }] : [], sprite, noDefault: true };
    const arrived = wait(flyMs).then(() => {
      if (this.holdToken !== token) return;
      places.forEach((p, k) => this.overlay.addPlace({ name: p.name, coord: p.coord, kind: p.region ? 'region' : 'city', delay: k * 160 }));
      const sp = spriteFor(ev);
      this.overlay.addScene({ coord: coords[move && coords.length > 1 ? coords.length - 1 : 0], sprite: sp, year: formatYear(this.t, this.story.lang), delay: 120 });
    });
    let cued = false;
    const cue = (durMs = 2600) => {
      if (cued || this.holdToken !== token || !move || coords.length < 2) return 0;
      cued = true;
      if (arrows) {
        // fletxes de la fitxa: origen → destí tal com diu la fitxa del paràgraf
        arrows.forEach((a, k) => this.overlay.addArrow({ path: a.path, kind: a.kind, color: '#e0a040', label: a.label || '', duration: durMs, delay: k * 300 }));
        return durMs + arrows.length * 300;
      }
      const kind = /vaixell|nau|naus|flota|navega|naveg|mar\b|port\b|barco|fleet|ship|sail/i.test(text) ? 'fleet' : /comer|mercader|ruta|caravana|trade|merchant/i.test(text) ? 'trade' : /exili|fugi|emigr|diàspora|poble|famíli|migr/i.test(text) ? 'migration' : 'army';
      this.overlay.addArrow({ path: [coords[0], coords[coords.length - 1]], kind, color: '#e0a040', label: '', duration: durMs });
      return durMs;
    };
    return { arrived, cue, flyMs };
  }

  /** Deixa el mapa com quedaria just després de l'esdeveniment i (sense animació). Per al mode documental. */
  jumpToEventState(i) {
    this.holdToken = null;
    this.overlay.clear({ people: true });
    if (i < 0) {
      this.lastShown = -1;
      const c = this.story.camera || this.overviewCamera(this.story);
      if (c) this.map.jumpTo({ center: c.center, zoom: c.zoom, padding: c.padding || this.pad(), pitch: c.pitch ?? 0, bearing: c.bearing ?? 0 });
      this.renderStateAt(this.story.start, false, 0);
      this.ui.onEvent?.(null);
      return;
    }
    const ev = this.story.events[i];
    this.lastShown = i;
    this.t = ev.year;
    const before = territoryAt(this.story, { uptoIndex: i });
    const gained = applyChanges(new Map(before), ev.territory);
    const cam = this.cameraFor(ev, gained);
    if (cam) this.map.jumpTo({ center: cam.center, zoom: cam.zoom, padding: cam.padding || this.pad(), pitch: cam.pitch ?? 0, bearing: cam.bearing ?? 0 });
    this.renderStateAt(ev.year, false, i + 1);
    this.showPlaces(ev);
    this.ui.onTime?.(this.t);
    this.ui.onEvent?.(ev, i);
  }

  cameraFor(ev, gained) {
    const pad = this.pad();
    const hasGeo = ev.places?.some(p => p.coord) || ev.arrows?.length || gained?.length;
    if (ev.camera && !hasGeo) return { ...ev.camera, padding: pad, pitch: ev.camera.pitch ?? 40, bearing: ev.camera.bearing ?? 0, duration: this.flyDuration(ev.camera.center, ev.camera.zoom) };
    const coords = [];
    for (const p of ev.places) if (p.coord) coords.push(p.coord);
    for (const a of ev.arrows) { const pth = arrowPath(this.story, ev, a); if (pth) coords.push(...pth); }
    // territori guanyat: sencer si és a la zona de l'escena (no s'allunya la càmera per terres llunyanes)
    const core = coords.length ? boundsOf(coords) : null;
    const mid = core && [(core[0][0] + core[1][0]) / 2, (core[0][1] + core[1][1]) / 2];
    for (const u of gained.slice(0, 60)) {
      const f = unitFeature(u); if (!f) continue;
      f._bbox ||= d3.geoBounds(f);
      if (mid) { const cx = (f._bbox[0][0] + f._bbox[1][0]) / 2, cy = (f._bbox[0][1] + f._bbox[1][1]) / 2; if (Math.hypot(cx - mid[0], cy - mid[1]) > 18) continue; }
      coords.push(f._bbox[0], f._bbox[1]);
    }
    const b = boundsOf(coords);
    if (!b) return ev.camera ? { ...ev.camera, padding: pad, pitch: ev.camera.pitch ?? 40, bearing: ev.camera.bearing ?? 0, duration: this.flyDuration(ev.camera.center, ev.camera.zoom) } : null;
    // el centre és el de l'escena; el padding de la càmera el posa al mig de l'espai lliure de la pantalla
    const cx = (b[0][0] + b[1][0]) / 2, cy = (b[0][1] + b[1][1]) / 2;
    // mida mínima: un lloc sol es veu amb el seu entorn (no a tocar de terra)
    const hw = Math.max(4, (b[1][0] - b[0][0]) / 2), hh = Math.max(2.6, (b[1][1] - b[0][1]) / 2);
    const fb = [[cx - hw, cy - hh], [cx + hw, cy + hh]];
    // −0.35: marge per la inclinació 3D (la perspectiva estira la part de baix i dels costats)
    const c = { center: { lng: cx, lat: cy }, zoom: Math.min(ev.maxZoom ?? 7.2, this.fitZoom(fb, pad) - 0.35) };
    const zoom = Math.max(3, Math.min(7.2, c.zoom));
    const pitch = this.story.camera?.pitch ?? 35;
    const cur = this.map.getCenter();
    const dist = d3.geoDistance([cur.lng, cur.lat], [c.center.lng, c.center.lat]);
    void dist;
    return { center: c.center, zoom, padding: pad, pitch: zoom > 4.5 ? pitch : pitch * 0.4, bearing: 0, duration: this.flyDuration([c.center.lng, c.center.lat], zoom) };
  }

  /** Espai lliure de la pantalla (fora dels panells), en píxels de marge per cada costat. */
  pad() { return this.ui.cameraPadding?.() || { top: 120, bottom: 160, left: 80, right: 80 }; }

  /** Zoom perquè el rectangle b càpiga a l'espai lliure (independent del padding que tingui ara el mapa). */
  fitZoom(b, pad) {
    const m = this.map, el = m.getContainer();
    const fw = Math.max(120, el.clientWidth - pad.left - pad.right), fh = Math.max(120, el.clientHeight - pad.top - pad.bottom);
    // mida del rectangle en coordenades Mercator (0..1) → píxels a zoom z: x * 512 * 2^z
    const mx = lng => (lng + 180) / 360;
    const my = lat => { const r = Math.max(-85, Math.min(85, lat)) * Math.PI / 180; return (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2; };
    const dx = Math.max(1e-6, Math.abs(mx(b[1][0]) - mx(b[0][0]))), dy = Math.max(1e-6, Math.abs(my(b[1][1]) - my(b[0][1])));
    return Math.log2(Math.min(fw / (dx * 512), fh / (dy * 512)));
  }

  /** Durada del vol de càmera: lenta i fluida, més llarga com més lluny i com més canvi de zoom. */
  flyDuration(center, zoom) {
    const cur = this.map.getCenter();
    const dist = d3.geoDistance([cur.lng, cur.lat], center);
    const dz = Math.abs(zoom - this.map.getZoom());
    return 3800 + dist * 6000 + dz * 450;
  }

  /** Vista general de tota la història (si no en porta cap). */
  overviewCamera(story) {
    const coords = [];
    for (const ev of story.events) {
      for (const p of ev.places) if (p.coord) coords.push(p.coord);
      for (const a of ev.arrows) { const pth = arrowPath(story, ev, a); if (pth) coords.push(...pth); }
    }
    const b = boundsOf(coords);
    if (!b) return null;
    const pad = this.pad();
    const c = { zoom: Math.min(6, this.fitZoom(b, pad)) };
    return c ? { center: { lng: (b[0][0] + b[1][0]) / 2, lat: (b[0][1] + b[1][1]) / 2 }, padding: pad, zoom: Math.max(2, c.zoom), pitch: 20, bearing: 0 } : null;
  }
}

const easeInOutCubic = t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const wait = ms => new Promise(r => setTimeout(r, Math.max(0, ms)));
