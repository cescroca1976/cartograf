// Mode documental: la narració llegeix el document sencer, paràgraf a paràgraf,
// i el mapa (esdeveniments ancorats a cada paràgraf) i les imatges l'acompanyen.
import { readingTime } from './narrator.js';
import { formatYear, withEra, peopleIn, personHome } from './story.js';
import { speechText } from './speechtext.js';
import { localLookup } from './analyzer/gazetteer.js';

const WPS = 2.6; // paraules per segon de lectura (aprox. una veu neuronal a velocitat 1)

export function splitSentences(text) {
  // talla on hi ha [.!?…] + espai + majúscula; no talla abreviatures ni numeracions (1.2., s. XII, 1.575)
  const out = [];
  const re = /[.!?…]+[»"')\]]*\s+(?=[«"(\-–—]?[\p{Lu}\d])/gu;
  let last = 0, buf = '';
  for (const m of text.matchAll(re)) {
    const end = m.index + m[0].length;
    buf += text.slice(last, end); last = end;
    if (/\b(?:s|St|Sant|Dr|Sr|Sra|pp|núm|vol)\.\s*$/u.test(buf) && buf.length < 400) continue;
    if (/^[\s\dIVXLCDM.]+$/.test(buf)) continue;
    if (buf.trim().length < 12) continue;
    out.push(buf.trim()); buf = '';
  }
  buf += text.slice(last);
  if (buf.trim()) { if (out.length && buf.trim().length < 12) out[out.length - 1] += ' ' + buf.trim(); else out.push(buf.trim()); }
  return out.length ? out : [text];
}

export class DocDirector {
  constructor({ player, narrator, ui }) {
    this.player = player; this.narrator = narrator; this.ui = ui;
    this.playing = false; this.token = null;
    this.bi = 0; this.si = 0;
  }

  get active() { return !!this.story?.doc?.blocks?.length; }

  load(story) {
    this.stop();
    this.story = story;
    if (!this.active) return;
    const blocks = story.doc.blocks;
    // sense numeració de subcapítols («2.3.», «0.1») ni a la veu ni a la pantalla
    blocks.forEach(b => { b.text = stripNumbering(b.text); });
    this.sent = blocks.map(b => (b.k === 'h' ? [b.text] : splitSentences(b.text)));
    // durada estimada de cada bloc (per a la línia de temps i el rellotge)
    this.dur = this.sent.map(ss => ss.reduce((a, s) => a + s.split(/\s+/).length / WPS + 0.35, 0) + 0.6);
    this.cum = []; let acc = 0;
    for (const d of this.dur) { this.cum.push(acc); acc += d; }
    this.total = acc;
    this.anchorEvents();
    // imatges: cada grup d'imatges es mostra durant el paràgraf anterior i el següent a on apareix
    this.imgAt = new Map();
    const imgs = story.doc.images || [];
    const groups = new Map(), hides = [];
    imgs.forEach((im, k) => { const a = im.block ?? (im.after ?? -1); if (!groups.has(a)) groups.set(a, []); groups.get(a).push(k); });
    for (const [after, list] of groups) {
      const from = Math.max(0, after), to = Math.min(blocks.length - 1, after + 1);
      const slots = [];
      for (let b = from; b <= to; b++) for (let s = 0; s < this.sent[b].length; s++) slots.push(b + ':' + s);
      list.forEach((k, j) => { const key = slots[Math.floor(j * slots.length / list.length)]; if (key && !this.imgAt.has(key)) this.imgAt.set(key, k); });
      hides.push([from, to + 1]);
    }
    // s'amaga la imatge en acabar el seu tram, si no n'ha començat una altra mentrestant
    for (const [from, endB] of hides) {
      if (endB >= blocks.length) continue;
      const other = [...this.imgAt.entries()].some(([key, k]) => { const b = +key.split(':')[0]; return k >= 0 && b > from && b <= endB; });
      if (!other && !this.imgAt.has(endB + ':0')) this.imgAt.set(endB + ':0', -1);
    }
    this.bi = 0; this.si = 0;
    this.ui.onDocLoad?.(this);
    this.showPosition(0, 0);
  }

  /** Reparteix les escenes (esdeveniments) estrictament dins del seu paràgraf, ancorant-les a la frase exacta. */
  anchorEvents() {
    const story = this.story, blocks = story.doc.blocks;
    this.evAt = new Map();
    const byBlock = new Map();
    const findSentenceInBlock = (b, ev) => {
      const sents = this.sent[b] || [];
      if (sents.length <= 1) return 0;
      const normSents = sents.map(x => norm(x));
      // 1) Coincidència exacta per "cue" (paraules literals del paràgraf)
      if (ev.cue) {
        const nc = norm(ev.cue);
        const idx = normSents.findIndex(ns => ns.includes(nc));
        if (idx >= 0) return idx;
        const cWords = nc.split(/\s+/).filter(w => w.length >= 4);
        if (cWords.length) {
          let bestI = -1, bestScore = 0;
          normSents.forEach((ns, i) => {
            const sc = cWords.filter(w => ns.includes(w)).length;
            if (sc > bestScore) { bestScore = sc; bestI = i; }
          });
          if (bestI >= 0) return bestI;
        }
      }
      // 2) Coincidència per llocs o any mencionats a la frase
      const terms = [
        ...(ev.places || []).map(p => norm(p.name)).filter(w => w.length >= 3),
        ...(Number.isFinite(ev.year) ? [String(Math.abs(Math.round(ev.year)))] : []),
      ];
      if (terms.length) {
        let bestI = -1, bestScore = 0;
        normSents.forEach((ns, i) => {
          const sc = terms.filter(t => ns.includes(t)).length;
          if (sc > bestScore) { bestScore = sc; bestI = i; }
        });
        if (bestI >= 0) return bestI;
      }
      return -1;
    };

    story.events.forEach((e, i) => {
      if (e.block == null || !Number.isFinite(+e.block)) return;
      const b = Math.max(0, Math.min(blocks.length - 1, Math.round(+e.block)));
      e.block = b;
      if (!byBlock.has(b)) byBlock.set(b, []);
      byBlock.get(b).push(i);
    });

    for (const [b, list] of byBlock) {
      const n = this.sent[b]?.length || 1;
      let lastS = -1;
      list.forEach((ei, k) => {
        const ev = story.events[ei];
        let s;
        if (ev.manual && ev.sentence != null) {
          s = Math.max(0, Math.min(n - 1, ev.sentence));
        } else if (ev.sentence != null) {
          s = Math.max(0, Math.min(n - 1, ev.sentence));
        } else {
          const matched = findSentenceInBlock(b, ev);
          if (matched >= 0) s = matched;
          else s = list.length === 1 ? 0 : Math.floor(k * n / list.length);
          // Mantén ordre creixent DINS del mateix paràgraf b — MAI salta a b + 1!
          if (s <= lastS && lastS + 1 < n) s = lastS + 1;
          lastS = Math.max(lastS, s);
        }
        const key = b + ':' + s;
        if (!this.evAt.has(key)) this.evAt.set(key, []);
        this.evAt.get(key).push(ei);
      });
    }
  }

  /**
   * Mou l'entrada de l'escena ei una frase endavant (+1, més tard) o enrere (−1, més aviat).
   * Retorna la nova posició [bloc, frase] o null.
   */
  shiftEvent(ei, dir) {
    const key = this.firstKeyOf(ei);
    if (!key) return null;
    let [b, s] = key;
    s += dir;
    while (s < 0 && b > 0) { b--; s += this.sent[b].length; }
    while (b < this.sent.length && s >= this.sent[b].length) { s -= this.sent[b].length; b++; }
    if (s < 0 || b >= this.sent.length) return null;
    const ev = this.story.events[ei];
    ev.block = b; ev.sentence = s; ev.manual = true;
    this.anchorEvents();
    this.ui.onDocLoad?.(this);
    return [b, s];
  }

  /** Posició de l'última paraula dita: [bloc, frase, caràcter dins de la frase]. */
  spokenPosition() {
    const sent = this.sent[this.bi]?.[this.si] || '';
    let f = this.lastFrac || 0;
    if (!this.boundaryOk && this.sentT0) f = Math.min(1, (performance.now() - this.sentT0) / Math.max(1, this.sentEst || 1));
    return [this.bi, this.si, Math.round(f * sent.length)];
  }

  /** Temps estimat (s) a l'inici del bloc b, frase s. */
  timeAt(b, s = 0) {
    let t = this.cum[b] || 0;
    for (let k = 0; k < s; k++) t += this.sent[b][k].split(/\s+/).length / WPS + 0.35;
    return t;
  }
  blockAtTime(t) {
    let b = 0;
    while (b + 1 < this.cum.length && this.cum[b + 1] <= t) b++;
    return b;
  }

  play() {
    if (!this.active || this.playing) return;
    if (this.bi >= this.story.doc.blocks.length) { this.bi = 0; this.si = 0; }
    this.playing = true;
    this.ui.onPlayState?.(true);
    this.run();
  }
  pause() {
    this.playing = false;
    this.token = null;
    this.narrator.cancel();
    this.ui.onPlayState?.(false);
  }
  stop() { this.pause(); }
  toggle() { this.playing ? this.pause() : this.play(); }
  next() { this.seekBlock(Math.min(this.story.doc.blocks.length - 1, this.bi + 1)); }
  prev() { this.seekBlock(Math.max(0, this.si > 0 ? this.bi : this.bi - 1)); }

  /** Salta a un paràgraf: estat del mapa, imatge i subtítol coherents; continua si s'estava reproduint. */
  seekBlock(b, s = 0) {
    const was = this.playing;
    this.token = null; this.narrator.cancel();
    this.bi = b; this.si = s;
    this.showPosition(b, s);
    if (was) { this.playing = false; this.play(); }
  }
  seekFraction(k) { this.seekBlock(this.blockAtTime(k * this.total)); }

  showPosition(b, s) {
    // últim esdeveniment abans d'aquesta posició
    let last = -1;
    this.story.events.forEach((e, i) => { const key = this.firstKeyOf(i); if (key && (key[0] < b || (key[0] === b && key[1] <= s))) last = i; });
    this.player.jumpToEventState(last);
    this.lastEvent = last >= 0 ? last : null;
    this.ui.onDocImage?.(this.imageAtPosition(b, s));
    this.ui.onDocBlock?.(this, b, s);
    this.ui.onSubtitle?.(this.sent[b]?.[s] || '');
  }
  firstKeyOf(ei) {
    for (const [key, list] of this.evAt) if (list.includes(ei)) return key.split(':').map(Number);
    return null;
  }
  imageAtPosition(b, s) {
    let cur = null, best = -1;
    for (const [key, k] of this.imgAt) {
      const [kb, ks] = key.split(':').map(Number);
      const pos = kb * 1e4 + ks;
      if (pos <= b * 1e4 + s && pos > best) { best = pos; cur = k; }
    }
    return cur == null || cur < 0 ? null : this.story.doc.images[cur];
  }

  _shouldSpeakYear() {
    // Mai locuta l'any flotant de la dreta: només es llegeix el que surt escrit al text del documental.
    return false;
  }

  async run() {
    const token = this.token = Symbol();
    const blocks = this.story.doc.blocks;
    // Pre-genera tot el text del documental en grans blocs (incloent només les dates rellevants)
    if (this.narrator.enabled && this.narrator.prepareTexts) {
      const allTexts = [];
      let simSpokenYear = null;
      for (let b = this.bi; b < blocks.length; b++) {
        const s0 = (b === this.bi) ? this.si : 0;
        for (let s = s0; s < (this.sent[b]?.length || 0); s++) {
          const key = b + ':' + s, sentText = this.sent[b][s];
          for (const ei of this.evAt.get(key) || []) {
            const ev = this.story.events[ei];
            if (this._shouldSpeakYear(ev, sentText, simSpokenYear)) {
              allTexts.push(yearPhrase(ev, this.story.lang));
              simSpokenYear = Math.round(ev.year);
            }
          }
          allTexts.push(sentText);
        }
      }
      await this.narrator.prepareTexts(allTexts, this.story.lang);
      if (this.token !== token) return;
    }
    let lastSpokenYear = null;
    while (this.bi < blocks.length) {
      const b = this.bi;
      if (this.si === 0) this.ui.onDocBlock?.(this, b, 0);
      if (blocks[b].k === 'h' && this.si === 0) {
        this.ui.onChapter?.(blocks[b].text);
        if (b > 0) await wait(450); // pausa breu abans de començar un títol nou
      }
      while (this.si < this.sent[b].length) {
        if (this.token !== token) return;
        const s = this.si, key = b + ':' + s;
        // 1) escenes d'aquesta frase: la càmera vola en paral·lel sense aturar la veu ni crear pauses en punt i seguit
        const staged = [];
        const sentText = this.sent[b][s];
        for (const ei of this.evAt.get(key) || []) {
          const ev = this.story.events[ei];
          const st = this.player.stageEvent(ei);
          this.lastEvent = ei;
          staged.push({ ev, st });
        }
        if (this.imgAt.has(key)) { const k = this.imgAt.get(key); this.ui.onDocImage?.(k < 0 ? null : this.story.doc.images[k]); }
        const sentence = this.sent[b][s];
        this.ui.onSubtitle?.(sentence);
        this.ui.onDocBlock?.(this, b, s);
        // 2) fletxes i canvis de fronteres just quan la veu arriba a les paraules del moviment
        const est = (this.narrator.enabled ? sentence.split(/\s+/).length / WPS * 1000 : readingTime(sentence) * 0.75) / (this.narrator.rate || 1);
        const cues = staged.map(({ ev, st }) => ({ st, f: cueFraction(sentence, ev, this.story.lang), fired: false }));
        // personatges: els explícits d'aquest paràgraf (ev.who) + els que la veu anomena a la frase
        const yr = staged.length ? staged[staged.length - 1].ev.year : (yearIn(sentence) ?? this.player.t);
        if (!staged.length) {
          const explicitYr = yearIn(sentence);
          if (explicitYr != null && explicitYr !== this.player.t) {
            this.player.t = explicitYr;
            this.ui.onTime?.(explicitYr);
          }
        }
        // fitxa del paràgraf: només els seus personatges, llocs i fletxes surten al mapa
        const fx = this.story._fitxa?.[b] || null;
        const fxPlace = p => !fx || fx.places.some(q => fold(q.name.split(',')[0]) === fold(p.name.split(',')[0]) || (Math.abs(q.coord[0] - p.coord[0]) < 0.3 && Math.abs(q.coord[1] - p.coord[1]) < 0.3));
        const mentioned = peopleIn(this.story, sentence, yr).filter(x => !fx || fx.people.has(x.person.id));
        if (fx && s === 0) {
          // paràgraf nou: fora els personatges d'altres paràgrafs; els de la fitxa que el text no anomena tal qual
          // (àlies, títols: «Teodosi I el Gran») surten igualment durant la primera frase
          this.player.overlay.keepPeople(fx.people);
          const named = new Set(peopleIn(this.story, blocks[b].text, yr).map(x => x.person.id));
          const byId = new Map((this.story.people || []).map(p => [p.id, p]));
          [...fx.people].filter(id => !named.has(id) && byId.has(id)).forEach((id, k) => mentioned.push({ person: byId.get(id), f: Math.min(0.85, 0.08 + k * 0.15) }));
        }
        const addedIds = new Set();
        for (const { person, f } of mentioned) {
          addedIds.add(person.id);
          cues.push({ person, f, fired: false });
        }
        // Si l'esdeveniment d'aquest paràgraf llista personatges a "who" que no s'han detectat per text, mostra'ls igualment
        if (staged.length && this.story.people?.length) {
          const byId = new Map(this.story.people.map(p => [p.id, p]));
          for (const { ev } of staged) {
            for (const pid of (ev.who || [])) {
              if (!addedIds.has(pid) && byId.has(pid)) {
                addedIds.add(pid);
                cues.push({ person: byId.get(pid), f: 0.05, fired: false });
              }
            }
          }
        }
        // frase sense esdeveniment propi però que parla d'un lloc: escena automàtica en aquell lloc
        // amb fitxa: un cop l'escena del paràgraf ja és al mapa (tots els seus llocs i fletxes), no s'esborra fins al paràgraf següent
        if (fx && staged.length) this.fxShown = b;
        if (!staged.length && this.autoScenes !== false && blocks[b].k !== 'h' && !(fx && this.fxShown === b)) {
          let places = this.placesIn(sentence).filter(fxPlace);
          // si no hi ha cap lloc però sí un personatge, anem allà on era
          if (!places.length) {
            const pp = mentioned[0];
            const h = pp && personHome(pp.person, yr);
            if (h) places = [{ name: h.place, coord: h.coord, f: pp.f }];
          }
          if (places.length) {
            const year = yearIn(sentence) ?? this.player.t;
            // fletxes: les de la fitxa entre llocs que diu aquesta frase (amb la direcció de la fitxa)
            const onPl = c => places.some(p => Math.abs(p.coord[0] - c[0]) < 0.3 && Math.abs(p.coord[1] - c[1]) < 0.3);
            const arrows = fx ? fx.arrows.filter(a => onPl(a.path[0]) || onPl(a.path[a.path.length - 1])) : null;
            if (arrows) for (const a of arrows) for (const [c, n] of [[a.path[0], a.from], [a.path[a.path.length - 1], a.to]]) if (!onPl(c)) places.push({ name: n, coord: c, f: 1 });
            const move = arrows ? arrows.length > 0 : places.length > 1 && MOVE_RE.test(norm(sentence));
            cues.push({ f: places[0].f, fired: false, auto: () => {
              const au = this.player.autoScene({ text: sentence, places, year, move, arrows });
              if (au && move) au.arrived.then(() => au.cue(Math.max(1800, Math.min(4200, est * 0.4))));
            } });
          }
        }
        const fire = c => {
          if (c.fired) return; c.fired = true;
          if (c.person) { if (this.token === token) this.player.showPerson(c.person, yr, 0, fx); return; }
          if (c.auto) { if (this.token === token) c.auto(); return; }
          c.st.cue(Math.max(1800, Math.min(5200, (1 - c.f) * est * 0.75)));
        };
        let boundary = false;
        cues.filter(c => c.f <= 0.02).forEach(fire);
        const timers = cues.map(c => setTimeout(() => { if (!boundary) fire(c); }, c.f * est));
        this.lastFrac = 0; this.boundaryOk = false; this.sentT0 = performance.now(); this.sentEst = est;
        await this.say(sentence, token, {
          onprogress: (x, isBoundary) => { if (isBoundary) { boundary = true; this.boundaryOk = true; } this.lastFrac = x; for (const c of cues) if (x >= c.f - 0.01) fire(c); },
        });
        timers.forEach(clearTimeout);
        if (this.token !== token) return;
        cues.forEach(fire);
        this.si++;
      }
      this.si = 0; this.bi++;
      // Pausa només després d'un títol (mai en punt i seguit ni entre paràgrafs normals)
      if (blocks[b].k === 'h') await wait(450);
    }
    if (this.token !== token) return;
    this.playing = false;
    this.ui.onSubtitle?.('');
    this.ui.onPlayState?.(false);
    this.ui.onDocEnd?.();
  }

  /** Llocs que s'anomenen en una frase (primer els de la pròpia història, després el nomenclàtor), amb la posició (0..1). */
  placesIn(sentence) {
    if (!this.gaz) {
      this.gaz = new Map();
      const add = (name, coord, region = false) => { if (name && Array.isArray(coord) && name.length >= 3 && !this.gaz.has(fold(name))) this.gaz.set(fold(name), { name, coord, region }); };
      for (const e of this.story.events) for (const p of e.places || []) add(p.name.replace(/\s*\(.*\)$/, ''), p.coord, p.kind === 'region');
      for (const p of this.story.people || []) for (const h of p.homes || []) add(h.place, h.coord);
      // àmbit geogràfic de la història: els noms que el nomenclàtor troba massa lluny (p. ex. «Augusta» als EUA) no compten
      const pts = [...this.gaz.values()].map(v => v.coord);
      const c = pts.length ? [d3.mean(pts, p => p[0]), d3.mean(pts, p => p[1])] : null;
      this.reach = c ? { c, r: Math.max(0.6, Math.min(2.2, 1.25 * (d3.max(pts, p => d3.geoDistance(p, c)) || 0.5) + 0.15)) } : null;
      this.skip = new Set([...(this.story.people || []).flatMap(p => [p.name, ...(p.aliases || [])]), ...this.story.realms.map(r => r.name)].map(fold));
    }
    const T = sentence, F = fold(T), out = [], taken = [];
    const take = (i, len, v) => {
      if (taken.some(([a, b]) => i < b && i + len > a)) return;
      taken.push([i, i + len]);
      if (out.some(o => Math.abs(o.coord[0] - v.coord[0]) < 0.05 && Math.abs(o.coord[1] - v.coord[1]) < 0.05)) return;
      out.push({ ...v, f: i / Math.max(1, T.length) });
    };
    // 1) noms de llocs de la història
    for (const [k, v] of [...this.gaz].sort((a, b) => b[0].length - a[0].length)) {
      let i = -1;
      while ((i = F.indexOf(k, i + 1)) >= 0) {
        if (/[\p{L}\p{N}]/u.test(F[i - 1] || ' ') || /[\p{L}\p{N}]/u.test(F[i + k.length] || ' ')) continue;
        if (T[i] !== T[i].toUpperCase()) continue;
        take(i, k.length, v); break;
      }
    }
    // 2) altres noms propis que el nomenclàtor coneix (ciutats importants, regions, països)
    const re = /\p{Lu}[\p{L}·'’-]{2,}(?:\s(?:de |del |d'|la |el |les )?\p{Lu}[\p{L}·'’-]{2,})*/gu;
    for (const m of T.matchAll(re)) {
      const name = m[0], i = m.index;
      if (i === 0 || /[.:!?«"]\s*$/.test(T.slice(Math.max(0, i - 3), i)) || this.skip.has(fold(name))) continue;
      if ([...this.skip].some(sk => sk.length > 3 && fold(name).includes(sk))) continue;
      const v = localLookup(name);
      if (!v?.coord) continue;
      const ok = v.rank === 0 || v.sel || (v.kind === 'place' && v.rank <= 6) || (v.kind === 'region' && v.rank <= 40);
      if (!ok) continue;
      let coord = v.coord;
      if (this.reach && !v.alts?.length && d3.geoDistance(coord, this.reach.c) > this.reach.r) continue;
      if (v.alts?.length) { const c = this.player.map.getCenter(); coord = v.alts.slice().sort((a, b) => Math.hypot(a[0] - c.lng, a[1] - c.lat) - Math.hypot(b[0] - c.lng, b[1] - c.lat))[0]; }
      if (this.reach && d3.geoDistance(coord, this.reach.c) > this.reach.r) continue;
      take(i, name.length, { name, coord, region: !!(v.sel || v.kind === 'region') });
    }
    return out.sort((a, b) => a.f - b.f).slice(0, 4);
  }

  async say(text, token, opts = {}) {
    const t0 = performance.now();
    let ok = false;
    if (this.narrator.enabled) ok = await this.narrator.speak(text, this.story.lang, opts);
    if (this.token !== token) return;
    // sense veu (o si el navegador no l'ha llegida) es manté el ritme de lectura
    if (!ok) await wait(Math.max(0, readingTime(text) * 0.75 / (this.narrator.rate || 1) - (performance.now() - t0)));
  }

  // ---------- gravació de vídeo (gratuïta, al navegador) ----------
  async record() {
    if (!navigator.mediaDevices?.getDisplayMedia) throw new Error('Aquest navegador no pot gravar la pantalla. Fes servir Edge o Chrome.');
    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: 30, width: { ideal: 1920 }, height: { ideal: 1080 } },
      audio: { suppressLocalAudioPlayback: false, echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      preferCurrentTab: true, selfBrowserSurface: 'include', systemAudio: 'include', surfaceSwitching: 'exclude',
    });
    const mime = ['video/mp4;codecs=avc1,mp4a.40.2', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']
      .find(m => window.MediaRecorder?.isTypeSupported?.(m)) || '';
    const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 8_000_000 });
    const chunks = [];
    rec.ondataavailable = e => e.data.size && chunks.push(e.data);
    const done = new Promise(res => { rec.onstop = res; });
    const end = () => { if (rec.state !== 'inactive') rec.stop(); stream.getTracks().forEach(t => t.stop()); };
    stream.getVideoTracks()[0].addEventListener('ended', () => { this.pause(); end(); });
    const prevEnd = this.ui.onDocEnd;
    this.ui.onDocEnd = () => { prevEnd?.(); setTimeout(end, 1500); };
    const hasAudio = stream.getAudioTracks().length > 0;
    rec.start(1000);
    this.recording = true;
    this.seekBlock(0); await wait(1200);
    this.play();
    await done;
    this.recording = false;
    this.ui.onDocEnd = prevEnd;
    const blob = new Blob(chunks, { type: mime || 'video/webm' });
    const name = (this.story.title || 'documental').replace(/[\\/:*?"<>|]+/g, '') + (mime.includes('mp4') ? '.mp4' : '.webm');
    // si hi ha sessió de Google, el vídeo es puja a Drive; si no (o falla), es descarrega
    if (!(await this.onVideo?.(blob, name))) {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = name;
      a.click();
    }
    return { hasAudio, bytes: blob.size };
  }
}

/** «L'any 451 dC», «Cap a l'any 785 dC», «L'any 2000 aC» o la data de l'esdeveniment (sempre amb aC/dC). */
export function yearPhrase(ev, lang = 'ca') {
  const y = Math.round(ev.year);
  if (ev.spokenDate) return withEra(ev.spokenDate, y, lang);
  if (ev.date && /\d{3,4}|segle|siglo|century/i.test(ev.date)) return withEra(ev.date, y, lang);
  const est = ev.dateSource === 'estimated';
  const yy = formatYear(y, lang);
  if (lang === 'es') return (est ? 'Hacia el año ' : 'En el año ') + yy;
  if (lang === 'en') return (est ? 'Around ' : 'In ') + yy;
  return (est ? "Cap a l'any " : "L'any ") + yy;
}

const d3 = window.d3;
const fold = t => String(t).normalize('NFC').toLowerCase().replace(/[’']/g, "'");
/** Any que diu una frase («l'any 711», «(451)», «218 aC»), o null. */
function yearIn(t) {
  const m = t.match(/\b(\d{1,4})\s*(aC|dC)\b/) || t.match(/\b(?:l'any|any|el|al|del|cap al?|vers el|c\.)\s+(\d{3,4})\b(?![–-]\d)/) || t.match(/\((\d{3,4})\)/);
  if (!m) return null;
  const y = Number(m[1]) * (m[2] === 'aC' ? -1 : 1);
  return Math.abs(y) <= 2100 && y !== 0 ? y : null;
}
const norm = t => t.normalize('NFC').toLowerCase().replace(/[«»"“”’']/g, "'");
const MOVE_RE = /\b(va marxar|marxa|marxen|es van traslladar|es va traslladar|es van retirar|es va retirar|van passar|va passar|va tornar|van tornar|creuant|travessa|va conquerir|van conquerir|conquereix|va ocupar|van ocupar|va entrar|van entrar|invade|va invadir|es va instal·lar|es van establir|cap a |fins a |des de )/;

/** Punt de la frase (0..1) on la veu comença a descriure el moviment de l'escena. */
export function cueFraction(sentence, ev, lang = 'ca') {
  if (typeof ev.cueAt === 'number') return Math.max(0, Math.min(0.95, ev.cueAt));
  // es mesura sobre el text tal com el llegeix la veu (números en lletres, etc.)
  const S = norm(speechText(sentence, lang));
  if (ev.cue) { const i = S.indexOf(norm(speechText(ev.cue, lang))); if (i >= 0) return Math.min(0.9, i / S.length); }
  if (ev.arrows?.length) { const m = S.match(MOVE_RE); if (m) return Math.min(0.85, Math.max(0, (m.index - 12) / S.length)); }
  return 0;
}

export function stripNumbering(t) {
  return t.replace(/^\s*(?:\d{1,2}(?:\.\d{1,2})*\.|\d{1,2}\.\d{1,2})\s+(?=[\p{L}«"¿¡(])/u, '').replace(/^\s*[IVXLCDM]+\.\d+(?:\.\d+)*\.?\s+/u, '');
}

export function fmtClock(sec) {
  sec = Math.max(0, Math.round(sec));
  const h = Math.floor(sec / 3600), m = Math.floor(sec / 60) % 60, s = sec % 60;
  return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(s).padStart(2, '0');
}

const wait = ms => new Promise(r => setTimeout(r, Math.max(0, ms)));
