// Cartògraf a la televisió (app d'Android TV / Chromecast amb Google TV).
// Aquest fitxer només fa alguna cosa dins de l'app de televisió (que exposa l'objecte «CartografTV»).
// Hi afegeix el que el WebView no té i el que cal per fer-ho servir amb el comandament:
//   · veu: speechSynthesis → motor de veu d'Android
//   · cerca per veu: SpeechRecognition → micròfon del comandament
//   · Google Drive: inici de sessió amb codi a google.com/device (Google no deixa iniciar sessió dins d'un WebView)
//   · navegació amb les fletxes del comandament, OK per prémer i «Enrere» per tancar
// És un script clàssic (no mòdul) perquè s'ha d'executar abans que la resta de la web.
(function () {
  'use strict';
  const B = window.CartografTV;
  if (!B) return;
  window.CARTOGRAF_TV = true;
  const root = document.documentElement;
  root.classList.add('tv');

  // la pantalla es veu com una de 1280 px d'ample (la interfície està pensada per a ordinador)
  const vp = document.querySelector('meta[name=viewport]');
  if (vp) vp.content = 'width=1280';

  // ---------- respostes asíncrones de l'app ----------
  const handlers = new Map();
  let seq = 0;
  const newId = p => (p || 'r') + (++seq) + '-' + Date.now().toString(36);
  window.__tvcb = (id, data) => { const h = handlers.get(id); if (h) h(data || {}); };
  const once = (method, ...args) => new Promise(res => {
    const id = newId();
    handlers.set(id, d => { handlers.delete(id); res(d); });
    B[method](id, ...args);
  });

  // ---------- veu: speechSynthesis ----------
  const synth = new EventTarget();
  let voices = [], queue = [], cur = null, held = null, run = 0;
  const loadVoices = () => {
    try { voices = JSON.parse(B.ttsVoices() || '[]').map(v => Object.freeze({ ...v, default: false })); }
    catch { voices = []; }
    return voices;
  };
  const fire = (u, type, extra) => {
    const ev = Object.assign(new Event(type), { utterance: u, charIndex: 0, charLength: 0, name: 'word', elapsedTime: 0 }, extra || {});
    try { u['on' + type]?.call(u, ev); } catch (e) { console.error(e); }
    u.dispatchEvent(ev);
  };
  const begin = (u, offset, resumed) => {
    const id = 't' + (++run);
    cur = { u, id, offset, last: offset, resumed };
    synth.speaking = true;
    B.ttsSpeak(id, String(u.text || '').slice(offset), u.voice?.lang || u.lang || '', u.voice?.voiceURI || '', Number(u.rate) || 1);
  };
  const next = () => {
    const u = queue.shift();
    synth.pending = queue.length > 0;
    if (!u) { synth.speaking = false; return; }
    begin(u, 0, false);
  };
  Object.assign(synth, {
    speaking: false, pending: false, paused: false, onvoiceschanged: null,
    getVoices: () => voices.length ? voices : loadVoices(),
    speak(u) { queue.push(u); synth.pending = true; if (!cur && !held && !synth.paused) next(); },
    cancel() {
      queue = []; held = null; synth.paused = false; synth.pending = false;
      if (cur) { const u = cur.u; cur = null; B.ttsStop(); fire(u, 'error', { error: 'interrupted' }); }
      synth.speaking = false;
    },
    pause() {
      if (synth.paused) return;
      synth.paused = true;
      if (cur) { held = { u: cur.u, offset: cur.last }; cur = null; B.ttsStop(); fire(held.u, 'pause'); }
    },
    resume() {
      if (!synth.paused) return;
      synth.paused = false;
      if (held) { const h = held; held = null; fire(h.u, 'resume'); begin(h.u, h.offset, true); }
      else if (!cur) next();
    },
  });
  window.__tvtts = (type, id, pos) => {
    if (type === 'voices') { loadVoices(); const e = new Event('voiceschanged'); synth.onvoiceschanged?.(e); synth.dispatchEvent(e); return; }
    if (!cur || cur.id !== id) return;
    const c = cur;
    if (type === 'start') { if (!c.resumed) fire(c.u, 'start'); }
    else if (type === 'boundary') { c.last = c.offset + pos; fire(c.u, 'boundary', { charIndex: c.last }); }
    else if (type === 'end') { cur = null; fire(c.u, 'end'); next(); }
    else if (type === 'error') { cur = null; fire(c.u, 'error', { error: 'synthesis-failed' }); next(); }
  };
  class TVUtterance extends EventTarget {
    constructor(text = '') {
      super();
      Object.assign(this, { text, lang: '', voice: null, rate: 1, pitch: 1, volume: 1,
        onstart: null, onend: null, onerror: null, onboundary: null, onpause: null, onresume: null, onmark: null });
    }
  }
  try { Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true }); } catch { window.speechSynthesis = synth; }
  window.SpeechSynthesisUtterance = TVUtterance;

  // ---------- cerca per veu: SpeechRecognition ----------
  class TVRecognition extends EventTarget {
    constructor() { super(); Object.assign(this, { lang: 'ca-ES', interimResults: false, continuous: false, maxAlternatives: 1 }); }
    emit(type, extra) { const e = Object.assign(new Event(type), extra || {}); try { this['on' + type]?.(e); } catch (x) { console.error(x); } this.dispatchEvent(e); }
    start() {
      this.emit('start');
      once('listen', this.lang || 'ca-ES').then(r => {
        if (this.aborted) return;
        if (r.text) {
          const alt = [{ transcript: r.text, confidence: 0.9 }]; alt.isFinal = true;
          this.emit('result', { results: [alt], resultIndex: 0 });
        } else this.emit('error', { error: r.error || 'no-speech' });
        this.emit('end');
      });
    }
    stop() { }
    abort() { this.aborted = true; this.emit('end'); }
  }
  window.SpeechRecognition = window.webkitSpeechRecognition = TVRecognition;

  // ---------- finestres de la televisió (inici de sessió, llistes) ----------
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  let modal = null;
  function openModal(html, onClose) {
    closeModal();
    modal = document.createElement('div');
    modal.id = 'tv-modal';
    modal.innerHTML = `<div class="tvm-box glass">${html}</div>`;
    modal._onClose = onClose;
    (document.body || root).appendChild(modal);
    setTimeout(() => (modal?.querySelector('[autofocus]') || modal?.querySelector('button, input'))?.focus(), 30);
    return modal;
  }
  function closeModal(cancelled) {
    if (!modal) return;
    const m = modal; modal = null; m.remove();
    if (cancelled) m._onClose?.();
  }

  // ---------- Google: inici de sessió per a televisors ----------
  // una sola petició alhora: si la web en demana una altra mentre es mostra el codi, s'hi afegeix
  let waiting = null;
  function signIn(cfg) {
    if (waiting) { waiting.push(cfg); return; }
    const cfgs = waiting = [cfg];
    const id = newId('a');
    const done = fn => { if (waiting === cfgs) waiting = null; cfgs.forEach(c => { try { fn(c); } catch (e) { console.error(e); } }); };
    handlers.set(id, d => {
      if (d.stage === 'code') {
        openModal(`
          <h2>Inicia sessió amb Google</h2>
          <ol class="tvm-steps">
            <li>Al mòbil o a l'ordinador, obre <b class="tvm-url">${esc(String(d.verification_url || '').replace(/^https?:\/\/(www\.)?/, ''))}</b></li>
            <li>Escriu aquest codi:</li>
          </ol>
          <div class="tvm-code">${esc(d.user_code)}</div>
          <p class="tvm-hint">Tria el teu compte de Google i accepta el permís per al Cartògraf.<br>Aquesta finestra es tancarà sola quan acabis.</p>
          <div class="tvm-row"><button class="pill-btn glass" data-x autofocus>Cancel·la</button></div>`,
          () => { handlers.delete(id); B.authCancel(); done(c => c.error_callback?.({ type: 'popup_closed' })); });
        modal.querySelector('[data-x]').onclick = () => closeModal(true);
        return;
      }
      handlers.delete(id);
      closeModal(false);
      if (d.access_token) done(c => c.callback?.({ access_token: d.access_token, expires_in: d.expires_in, scope: c.scope, token_type: 'Bearer' }));
      else if (d.error === 'no_tv_client') { if (waiting === cfgs) waiting = null; clientSetup(cfgs); }
      else done(c => c.callback?.({ error: d.error || 'error', error_description: d.error_description || 'No s\'ha pogut iniciar la sessió.' }));
    });
    B.authToken(id);
  }
  function clientSetup(cfgs) {
    openModal(`
      <h2>Falta el client de Google per a televisors</h2>
      <p class="tvm-hint">A Google Cloud (mateix projecte que la web) → Credencials → client OAuth de tipus
        «TV i dispositius d'entrada limitada». Copia'n l'identificador i el secret aquí.</p>
      <label>Identificador de client<input id="tvm-cid" type="text" placeholder="….apps.googleusercontent.com" autofocus></label>
      <label>Secret del client<input id="tvm-sec" type="text" placeholder="GOCSPX-…"></label>
      <div class="tvm-row"><button class="cta-btn glass-gold" data-ok>Desa i inicia sessió</button><button class="pill-btn glass" data-x>Cancel·la</button></div>`,
      () => cfgs.forEach(c => c.error_callback?.({ type: 'popup_closed' })));
    modal.querySelector('[data-x]').onclick = () => closeModal(true);
    modal.querySelector('[data-ok]').onclick = () => {
      const cid = modal.querySelector('#tvm-cid').value.trim(), sec = modal.querySelector('#tvm-sec').value.trim();
      if (!/\.apps\.googleusercontent\.com$/.test(cid) || !sec) { modal.querySelector('.tvm-hint').textContent = '⚠ Revisa l\'identificador (acaba en .apps.googleusercontent.com) i el secret.'; return; }
      B.authSetClient(cid, sec);
      closeModal(false);
      cfgs.forEach(signIn);
    };
  }
  window.google = window.google || {};
  google.accounts = google.accounts || {};
  google.accounts.oauth2 = {
    initTokenClient: cfg => ({ requestAccessToken: () => signIn(cfg) }),
    revoke: (_t, cb) => { B.authSignOut(); cb?.(); },
  };

  /**
   * Llista per triar amb el comandament. items: [{label, sub, value}], extra: botons al peu [{label, value}].
   * Retorna el `value` triat, o null.
   */
  function choose({ title, items = [], extra = [], empty = 'No hi ha res per triar.' }) {
    return new Promise(res => {
      openModal(`
        <h2>${esc(title)}</h2>
        <div class="tvm-list">${items.length ? items.map((it, i) => `<button class="tvm-item" data-i="${i}"><b>${esc(it.label)}</b>${it.sub ? `<small>${esc(it.sub)}</small>` : ''}</button>`).join('') : `<p class="tvm-hint">${esc(empty)}</p>`}</div>
        <div class="tvm-row">${extra.map((x, i) => `<button class="pill-btn glass" data-e="${i}">${esc(x.label)}</button>`).join('')}<button class="pill-btn glass" data-x>Tanca</button></div>`,
        () => res(null));
      const m = modal;
      m.querySelectorAll('[data-i]').forEach(b => b.onclick = () => { closeModal(false); res(items[Number(b.dataset.i)].value); });
      m.querySelectorAll('[data-e]').forEach(b => b.onclick = () => { closeModal(false); res(extra[Number(b.dataset.e)].value); });
      m.querySelector('[data-x]').onclick = () => closeModal(true);
    });
  }
  window.cartografTV = { choose, openModal, closeModal, version: () => B.version?.() || '' };

  // ---------- navegació amb el comandament ----------
  const SEL = 'button, a[href], input:not([type=hidden]), select, textarea, summary, [tabindex]:not([tabindex="-1"]), [contenteditable="true"], [contenteditable=""]';
  // finestres que, quan són obertes, «atrapen» el focus (de més a menys prioritat)
  const MODALS = ['#tv-modal', '.drive-gate', '#img-pick', '#text-ed', '#lightbox', '#editor', '#drive-panel', '#settings'];
  const shown = el => {
    if (!el || el.hidden || el.closest('[hidden]')) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    if (el.checkVisibility) return el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
    const cs = getComputedStyle(el);
    return cs.visibility !== 'hidden' && cs.display !== 'none';
  };
  const scope = () => {
    for (const s of MODALS) { const el = document.querySelector(s); if (el && shown(el)) return el; }
    return document.body;
  };
  const usable = el => !el.disabled && !el.closest('.maplibregl-ctrl-attrib, .maplibregl-canvas, [inert]') && shown(el);
  const candidates = sc => [...sc.querySelectorAll(SEL)].filter(usable);
  let lastFocus = null;
  document.addEventListener('focusin', e => {
    const t = e.target;
    if (t && t.classList) { t.classList.add('tv-focus'); if (scope() === document.body) lastFocus = t; }
  });
  document.addEventListener('focusout', e => e.target?.classList?.remove('tv-focus'));

  function focusEl(el) {
    if (!el) return false;
    el.focus({ preventScroll: true });
    el.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    return true;
  }
  function firstIn(sc) {
    if (sc === document.body) {
      if (lastFocus && document.contains(lastFocus) && usable(lastFocus)) return lastFocus;
      const play = document.querySelector('#btn-play');
      if (play && usable(play)) return play;
    }
    const c = candidates(sc);
    return sc.querySelector('[autofocus]:not([disabled])') || c.find(el => el.matches('.cta-btn, .ip-use')) || c[0];
  }
  function move(dir) {
    const sc = scope();
    const cur = document.activeElement;
    if (!cur || cur === document.body || !sc.contains(cur) || !usable(cur)) return focusEl(firstIn(sc));
    const r = cur.getBoundingClientRect();
    const cx = (r.left + r.right) / 2, cy = (r.top + r.bottom) / 2;
    let best = null, bestScore = Infinity;
    for (const el of candidates(sc)) {
      if (el === cur || el.contains(cur) || cur.contains(el)) continue;
      const q = el.getBoundingClientRect();
      const qx = (q.left + q.right) / 2, qy = (q.top + q.bottom) / 2;
      let main, cross;
      if (dir === 'right' || dir === 'left') {
        if (dir === 'right' ? qx <= cx + 1 : qx >= cx - 1) continue;
        main = dir === 'right' ? q.left - r.right : r.left - q.right;
        cross = Math.max(0, Math.max(q.top, r.top) - Math.min(q.bottom, r.bottom));
      } else {
        if (dir === 'down' ? qy <= cy + 1 : qy >= cy - 1) continue;
        main = dir === 'down' ? q.top - r.bottom : r.top - q.bottom;
        cross = Math.max(0, Math.max(q.left, r.left) - Math.min(q.right, r.right));
      }
      const score = Math.max(main, -8) + cross * 3 + (cross > 0 ? 40 : 0);
      if (score < bestScore) { bestScore = score; best = el; }
    }
    if (best) return focusEl(best);
    // no hi ha res més en aquesta direcció: si som dins d'una llista llarga, la fem córrer
    for (let p = cur.parentElement; p && p !== document.body; p = p.parentElement) {
      const cs = getComputedStyle(p);
      if (/(auto|scroll)/.test(cs.overflowY) && p.scrollHeight > p.clientHeight + 4 && (dir === 'up' || dir === 'down')) {
        p.scrollBy({ top: (dir === 'down' ? 1 : -1) * p.clientHeight * 0.6, behavior: 'smooth' });
        return true;
      }
    }
    return true;   // a la vora: no fem res (que la pàgina no es desplaci)
  }

  let synthetic = false;
  function key(k, code) {
    synthetic = true;
    try { (document.body || root).dispatchEvent(new KeyboardEvent('keydown', { key: k, code: code || '', bubbles: true, cancelable: true })); }
    finally { synthetic = false; }
  }
  const DIRS = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };
  const isText = el => el && (el.matches('textarea, [contenteditable="true"], [contenteditable=""]') ||
    (el.matches('input') && !/^(button|submit|checkbox|radio|range|color|file|reset|image)$/i.test(el.type)));

  document.addEventListener('keydown', e => {
    if (synthetic || e.defaultPrevented) return;
    const a = document.activeElement;
    const dir = DIRS[e.key];
    if (dir) {
      if (isText(a)) {
        // dins d'un text, les fletxes mouen el cursor; només se surt del camp des de les vores
        const multi = !a.matches('input');
        let s = 0, end = 0, len = 0;
        try { s = a.selectionStart ?? 0; end = a.selectionEnd ?? 0; len = (a.value ?? a.textContent ?? '').length; } catch { /* res */ }
        if (multi) {
          if (dir === 'left' || dir === 'right') return;
          if (dir === 'up' && s > 0) return;
          if (dir === 'down' && end < len) return;
        } else if ((dir === 'left' && s > 0) || (dir === 'right' && end < len)) return;
      }
      if (a?.matches('input[type=range]') && (dir === 'left' || dir === 'right')) return;
      // el cronograma: ← → passen a la fita anterior / següent
      if (a?.id === 'timeline' && (dir === 'left' || dir === 'right')) { e.preventDefault(); key(dir === 'left' ? '[' : ']'); return; }
      e.preventDefault();
      move(dir);
      return;
    }
    if (e.key === 'Enter') {
      const sc = scope();
      if (!a || a === document.body || !sc.contains(a)) {
        e.preventDefault();
        if (sc === document.body && (!a || a === document.body)) key(' ', 'Space');   // OK sense res triat: reprodueix / pausa
        else focusEl(firstIn(sc));
        return;
      }
      if (a.matches('input[type=checkbox], input[type=radio], summary, [tabindex]:not(button):not(a):not(input):not(select):not(textarea)')) {
        e.preventDefault(); a.click();
      }
    }
  });

  /** Botó «Enrere» del comandament. Retorna true si ha tancat alguna cosa (si no, l'app avisa abans de sortir). */
  window.__tvBack = () => {
    if (modal) { closeModal(true); return true; }
    const a = document.activeElement;
    const sc = scope();
    // un text llarg en edició: primer surt del camp (cap als botons)
    if (a && a.matches('textarea, [contenteditable="true"], [contenteditable=""]') && sc !== document.body) {
      a.blur(); focusEl(candidates(sc).find(el => el.matches('button')) || firstIn(sc)); return true;
    }
    if (document.fullscreenElement) { document.exitFullscreen().catch(() => {}); return true; }
    const before = MODALS.map(s => shown(document.querySelector(s)));
    const ev = new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true });
    synthetic = true;
    try { (a && a !== document.body ? a : document.body).dispatchEvent(ev); } finally { synthetic = false; }
    const changed = MODALS.some((s, i) => before[i] && !shown(document.querySelector(s)));
    if (ev.defaultPrevented || changed) { setTimeout(() => focusEl(firstIn(scope())), 30); return true; }
    const close = (sel, btn) => {
      const el = document.querySelector(sel);
      if (!el || !shown(el)) return false;
      const b = btn && el.querySelector(btn);
      if (b) b.click(); else el.hidden = true;
      setTimeout(() => focusEl(firstIn(scope())), 30);
      return true;
    };
    return close('.drive-gate', '[data-skip]') || close('#text-ed', '#te-close') || close('#editor', '[data-act=close]') ||
      close('#drive-panel') || close('#settings') || close('#lightbox') || false;
  };

  /** Tecles multimèdia (comandaments que en tenen, o l'app Google TV del mòbil) i sortir de l'app. */
  window.__tvMedia = cmd => {
    const playing = !!document.querySelector('#btn-play.playing');
    if (cmd === 'playpause') key(' ', 'Space');
    else if (cmd === 'pause') { if (playing) key(' ', 'Space'); }
    else if (cmd === 'next') key(']');
    else if (cmd === 'prev') key('[');
  };

  // ---------- estil ----------
  const css = `
  html.tv { cursor: none; }
  html.tv *:focus { outline: none; }
  html.tv .tv-focus { outline: 3px solid #f3c969 !important; outline-offset: 3px !important;
    box-shadow: 0 0 0 6px rgba(243,201,105,.28), 0 0 22px rgba(243,201,105,.55) !important; z-index: 2; }
  html.tv #timeline.tv-focus { outline-offset: 6px !important; }
  html.tv .map-btn-stack .tv-focus { outline-offset: -3px !important; background: rgba(243,201,105,.25) !important; }
  html.tv #btn-record, html.tv #btn-generate, html.tv #ip-google { display: none !important; }
  #tv-modal { position: fixed; inset: 0; z-index: 100000; display: flex; align-items: center; justify-content: center; background: rgba(4,10,18,.72); }
  #tv-modal .tvm-box { min-width: 520px; max-width: 78vw; max-height: 84vh; overflow: auto; padding: 28px 34px; border-radius: 18px; color: #f1e6c8;
    background: rgba(14,26,42,.96); border: 1px solid rgba(212,169,78,.45); font-family: Inter, system-ui, sans-serif; }
  #tv-modal h2 { margin: 0 0 14px; font-family: 'Cormorant Garamond', Georgia, serif; font-size: 30px; color: #e8c877; }
  #tv-modal .tvm-steps { font-size: 19px; line-height: 1.6; margin: 0 0 6px 20px; padding: 0; }
  #tv-modal .tvm-url { color: #fff; font-size: 22px; }
  #tv-modal .tvm-code { font: 700 52px/1.1 ui-monospace, Menlo, monospace; letter-spacing: 6px; color: #fff; text-align: center;
    padding: 16px; margin: 6px 0 14px; border-radius: 12px; background: rgba(212,169,78,.12); border: 1px dashed rgba(212,169,78,.6); }
  #tv-modal .tvm-hint { opacity: .8; font-size: 15px; line-height: 1.5; }
  #tv-modal label { display: block; margin: 12px 0; font-size: 15px; }
  #tv-modal input { display: block; width: 100%; margin-top: 6px; font-size: 18px; padding: 8px 10px; border-radius: 8px; border: 1px solid #556; background: #0b1622; color: #fff; }
  #tv-modal .tvm-row { display: flex; gap: 12px; justify-content: flex-end; margin-top: 18px; flex-wrap: wrap; }
  #tv-modal .tvm-list { display: flex; flex-direction: column; gap: 6px; max-height: 56vh; overflow: auto; padding: 6px; }
  #tv-modal .tvm-item { text-align: left; padding: 10px 14px; border-radius: 10px; border: 1px solid rgba(255,255,255,.12); background: rgba(255,255,255,.04); color: inherit; font: inherit; cursor: pointer; }
  #tv-modal .tvm-item b { display: block; font-size: 17px; font-weight: 600; }
  #tv-modal .tvm-item small { opacity: .65; font-size: 13px; }
  `;
  // el cronograma es pot triar amb el comandament (← → passen de fita)
  document.addEventListener('DOMContentLoaded', () => { document.querySelector('#timeline')?.setAttribute('tabindex', '0'); });

  const st = document.createElement('style');
  st.textContent = css;
  document.head.appendChild(st);
})();
