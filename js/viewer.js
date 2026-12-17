// Visor d'imatges únic (a l'esquerra): làmines del document, imatges de cada escena i retrats dels personatges,
// una rere l'altra al mateix requadre gran. Cada imatge recorda d'on ve (ref) per poder-la substituir.
const BADGE = { doc: 'Làmina del document', personatge: 'Personatge', lloc: 'Paratge', paratge: 'Paratge', edifici: 'Edifici', monument: 'Monument', objecte: 'Objecte', esdeveniment: 'Escena', mapa: 'Mapa', obra: 'Obra d\'art' };
import { quickCaption, fullCaption } from './imagemeta.js';
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export class Viewer {
  constructor(el, { dwell = () => 4000, onShow, story } = {}) {
    this.el = el; this.dwell = dwell; this.onShow = onShow; this.story = story || (() => null);
    this.queue = []; this.current = null; this.shownAt = 0; this.timer = null;
    el.innerHTML = `<div class="viewer-pic"><img alt=""><button class="viewer-full" title="Pantalla completa">⛶</button><button class="viewer-minbtn" title="Fes la imatge petita / gran">▾</button></div>
      <div class="viewer-cap"><div class="vc-title"></div><div class="vc-line"></div><div class="vc-desc"></div></div>`;
    this.cap = el.querySelector('.viewer-cap'); this.pic = el.querySelector('.viewer-pic');
    this.img = el.querySelector('img');
    this.img.onerror = () => { if (this.current) { this.current.broken = true; this.next(true); } };
    this.img.onload = () => { this.good = this.current; this.fit(); };
    this.pic.onclick = () => { if (!document.body.classList.contains('cinema')) this.fullscreen(); };
    addEventListener('resize', () => this.fit());
    el.querySelector('.viewer-full').onclick = e => { e.stopPropagation(); this.fullscreen(); };
    // mòbil: la imatge es pot fer petita perquè no tapi el mapa (es recorda)
    if (localStorage.getItem('viewer-mini') === '1') document.body.classList.add('viewer-mini');
    el.querySelector('.viewer-minbtn').onclick = e => {
      e.stopPropagation();
      const on = document.body.classList.toggle('viewer-mini');
      localStorage.setItem('viewer-mini', on ? '1' : '0');
      this.fit();
      dispatchEvent(new Event('cartograf:layout'));
    };
  }

  /** item: {src, full, title, caption, credit, type, kind:'doc'|'ev'|'person', ref}. now = es mostra de seguida. */
  show(item, { now = false } = {}) {
    if (!item?.src) return;
    if (this.current?.src === item.src || this.queue.some(q => q.src === item.src)) return;
    if (now) { this.queue = this.queue.filter(q => q.kind !== item.kind || item.kind !== 'doc'); this.display(item); return; }
    this.queue.push(item);
    if (this.queue.length > 8) this.queue.splice(this.queue.findIndex(q => q.kind !== 'doc'), 1);
    this.schedule();
  }

  /** Treu de la cua (i de la pantalla, si hi és) les imatges d'un tipus. */
  drop(kind) {
    this.queue = this.queue.filter(q => q.kind !== kind);
    if (this.current?.kind === kind) this.next(true);
  }

  clear() { this.queue = []; this.current = null; this.good = null; clearTimeout(this.timer); this.el.hidden = true; document.body.classList.remove('has-viewer'); }

  schedule() {
    clearTimeout(this.timer);
    if (!this.queue.length) return;
    const wait = this.current ? Math.max(0, this.dwell(this.current) - (performance.now() - this.shownAt)) : 0;
    this.timer = setTimeout(() => this.next(), wait);
  }

  next(force = false) {
    const it = this.queue.shift();
    if (it) this.display(it);
    else if (this.current?.broken && this.good && this.good !== this.current && !this.good.broken) this.display(this.good);
    else if (force) { this.current = null; this.el.hidden = true; document.body.classList.remove('has-viewer'); this.onShow?.(null); }
  }

  display(item) {
    this.current = item; this.shownAt = performance.now();
    const el = this.el;
    el.hidden = false; document.body.classList.add('has-viewer');
    el.classList.remove('swap'); void el.offsetWidth; el.classList.add('swap');
    el.title = item.credit || '';
    item.capText = quickCaption(item); this.setCaption(item.capText);
    fullCaption(item, this.story()).then(c => { if (!c) return; item.capText = c; if (this.current === item) { this.setCaption(c); this.fit(); } }).catch(() => {});
    this.img.src = item.src;
    this.onShow?.(item);
    this.schedule();
  }

  /** Mida màxima del requadre (també la fa servir l'enquadrament del mapa). */
  static maxBox() {
    const W = innerWidth, H = innerHeight;
    // mòbil en vertical: a dalt, a tota l'amplada, fins a un terç de la pantalla
    const mini = document.body.classList.contains('viewer-mini');
    if (W <= 700 && mini) return { w: Math.round(W * 0.42), h: Math.round(H * 0.16) };
    if (W <= 700) return { w: W - 16, h: Math.max(130, Math.round(H * 0.27)) };
    if (H <= 500 && mini) return { w: Math.round(W * 0.22), h: Math.round(H * 0.32) };
    // mòbil en horitzontal: a l'esquerra, entre les barres de dalt (≈96 px) i la línia de temps (≈90 px)
    if (H <= 500) return { w: Math.round(W * 0.42), h: Math.max(120, H - 96 - 96) };
    if (document.body.classList.contains('cinema')) return { w: Math.min(860, Math.max(360, W * 0.4)), h: Math.max(200, H - 32) };
    return { w: Math.min(860, Math.max(360, W * 0.42)), h: Math.max(200, H - 16 - 140) };
  }
  minW() { return document.body.classList.contains('viewer-mini') ? 120 : (innerWidth <= 700 || innerHeight <= 500 ? 200 : 300); }
  /** El requadre adopta la proporció de la imatge: cap espai buit al voltant. */
  fit() {
    const w = this.img.naturalWidth, h = this.img.naturalHeight;
    if (!w || !h) return;
    const m = Viewer.maxBox();
    let k = Math.min(m.w / w, m.h / h);
    // el peu ocupa alçada: es mesura a l'amplada final i la imatge s'encongeix el que calgui
    for (let i = 0; i < 2; i++) {
      this.el.style.width = Math.max(Math.min(this.minW(), m.w), Math.round(w * k)) + 'px';
      const ch = this.cap.hidden ? 0 : this.cap.offsetHeight;
      k = Math.min(m.w / w, (m.h - ch) / h);
    }
    this.el.style.width = Math.max(Math.min(this.minW(), m.w), Math.round(w * k)) + 'px';
    this.el.style.height = 'auto';
    this.pic.style.height = Math.round(h * k) + 'px';
  }

  /** Torna a calcular el peu de la imatge actual (p. ex. quan s'acaba d'identificar). */
  refreshCaption(extra = {}) {
    const it = this.current;
    if (!it) return;
    Object.assign(it, extra);
    it.capText = quickCaption(it); this.setCaption(it.capText); this.fit();
    fullCaption(it, this.story()).then(c => { if (!c) return; it.capText = c; if (this.current === it) { this.setCaption(c); this.fit(); } }).catch(() => {});
  }

  setCaption(c) {
    const q = k => this.cap.querySelector(k);
    q('.vc-title').textContent = c?.title || '';
    q('.vc-line').textContent = c?.line || '';
    q('.vc-desc').textContent = c?.desc || '';
    this.cap.hidden = !(c?.title || c?.line || c?.desc);
  }

  /** Canvia la imatge que hi ha a la pantalla (p. ex. per una de l'ordinador de l'usuari). */
  replaceCurrent(src, extra = {}) {
    if (!this.current) return null;
    this.current = { ...this.current, src, full: src, file: null, meta: null, caption: '', title: '', ...extra };
    this.display(this.current);
    return this.current;
  }

  fullscreen() {
    const it = this.current;
    if (!it) return;
    const lb = document.getElementById('lightbox');
    lb.querySelector('img').src = it.full || it.src;
    const c = it.capText || {};
    lb.querySelector('.lightbox-title').textContent = c.title || '';
    lb.querySelector('.lightbox-caption').textContent = [c.line, c.desc, it.credit].filter(Boolean).join(' · ');
    lb.hidden = false;
    lb.requestFullscreen?.().catch(() => {});
    const close = () => { lb.hidden = true; if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); };
    lb.onclick = close;
    const onFs = () => { if (!document.fullscreenElement) { lb.hidden = true; document.removeEventListener('fullscreenchange', onFs); } };
    document.addEventListener('fullscreenchange', onFs);
  }
}

export { esc as escViewer };
