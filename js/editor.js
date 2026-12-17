// Editor: crear una història a partir d'un text i revisar-ne els esdeveniments.
import { enrichStoryImages, peopleFromEvents } from './analyzer/images.js';
import { analyzeText } from './analyzer/extract.js';
import { buildPrompt, parseStoryJSON, planParts, mergeStories, wordCount, eventsTarget } from './analyzer/prompt.js';
import { readTextFile, readDocument } from './analyzer/docfile.js';
import { runGemini, listModels, getKey, setKey, setModel, repairTruncated, DEFAULT_MODEL } from './analyzer/gemini.js';
import { localLookup } from './analyzer/gazetteer.js';
import { lookup as wdLookup } from './analyzer/wikidata.js';
import { seaRoute } from './analyzer/searoute.js';
import { unitAt, unitInfo, resolveUnits } from './geo.js';
import { PALETTE, slug, ARROW_KINDS, formatYear } from './story.js';

// ---------- memòria cau de històries completes (text + imatges + personatges) a IndexedDB ----------
const STORY_DB = 'cartograf_full_stories', STORY_STORE = 'stories', STORY_TTL = 30 * 24 * 3600e3;
let _storyDb = null;
function openStoryDb() {
  return _storyDb ||= new Promise((res, rej) => {
    try {
      const r = indexedDB.open(STORY_DB, 1);
      r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains(STORY_STORE)) r.result.createObjectStore(STORY_STORE, { keyPath: 'k' }); };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    } catch (e) { rej(e); }
  });
}
async function storyCacheKey(text, lang, isDoc) {
  const normText = String(text || '').replace(/\s+/g, ' ').trim();
  const raw = `${lang}|${isDoc ? 1 : 0}|${normText}`;
  try {
    const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw));
    return Array.from(new Uint8Array(b), x => x.toString(16).padStart(2, '0')).join('');
  } catch {
    let h = 2166136261;
    for (let i = 0; i < raw.length; i++) h = Math.imul(h ^ raw.charCodeAt(i), 16777619);
    return 's' + (h >>> 0).toString(16) + '_' + raw.length;
  }
}
async function getCachedStory(k) {
  try {
    const db = await openStoryDb();
    return await new Promise(res => {
      const r = db.transaction(STORY_STORE, 'readonly').objectStore(STORY_STORE).get(k);
      r.onsuccess = () => res(r.result && Date.now() - (r.result.ts || 0) < STORY_TTL ? r.result.story : null);
      r.onerror = () => res(null);
    });
  } catch (e) { console.warn('getCachedStory error:', e); return null; }
}
async function putCachedStory(k, story) {
  try {
    const clean = JSON.parse(JSON.stringify(story));
    const db = await openStoryDb();
    await new Promise(res => {
      const tx = db.transaction(STORY_STORE, 'readwrite');
      tx.objectStore(STORY_STORE).put({ k, story: clean, ts: Date.now() });
      tx.oncomplete = () => res();
      tx.onerror = e => { console.warn('putCachedStory tx error:', e); res(); };
    });
    console.log('Història completa desada a memòria cau local (IndexedDB).');
  } catch (e) { console.warn('putCachedStory error:', e); }
}
export async function listCachedStories() {
  try {
    const db = await openStoryDb();
    const all = await new Promise(res => {
      const r = db.transaction(STORY_STORE, 'readonly').objectStore(STORY_STORE).getAll();
      r.onsuccess = () => res(r.result || []);
      r.onerror = () => res([]);
    });
    const seen = new Set();
    return all
      .filter(x => x?.story?.events?.length && Date.now() - (x.ts || 0) < STORY_TTL)
      .sort((a, b) => (b.ts || 0) - (a.ts || 0))
      .filter(x => { const id = (x.story.title || '') + '|' + x.story.events.length; if (seen.has(id)) return false; seen.add(id); return true; });
  } catch { return []; }
}
export async function deleteCachedStory(k) {
  try {
    const db = await openStoryDb();
    await new Promise(res => {
      const tx = db.transaction(STORY_STORE, 'readwrite');
      tx.objectStore(STORY_STORE).delete(k);
      tx.oncomplete = tx.onerror = () => res();
    });
    return true;
  } catch { return false; }
}

const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const SAMPLE = `La Segona Guerra Púnica

L'any 218 aC, Anníbal va sortir de Cartago Nova amb un gran exèrcit i va travessar l'Ebre i els Pirineus cap a la Gàl·lia. Després va creuar els Alps i va entrar a Itàlia.
El 217 aC va vèncer els romans a la batalla del llac Trasimè. L'any següent els va derrotar de nou a la batalla de Cannes.
L'any 209 aC Escipió va conquerir Cartago Nova. El 206 aC els romans van ocupar Gades i els cartaginesos van perdre Hispània.
L'any 204 aC Escipió va desembarcar a Utica amb una flota que havia salpat de Sicília. Finalment, el 202 aC Escipió va vèncer Anníbal a la batalla de Zama.`;

export class Editor {
  constructor({ root, player, hmap, loadStory }) {
    this.root = root; this.player = player; this.hmap = hmap; this.loadStoryFn = loadStory;
    this.tab = 'text';
    this.openEv = null;
    this.pick = null; // {type:'units'|'place'|'initial', ...}
    this.render();
    hmap.map.on('click', e => this.onMapClick(e));
  }

  get story() { return this.player.story; }

  /** Document per al mode documental: el carregat del Word o, si no n'hi ha, els paràgrafs del text. */
  docFor(text) {
    if (this.doc && this.docText === text) return this.doc;
    const paras = text.split(/\n+/).map(t => t.trim()).filter(Boolean);
    return { blocks: paras.map(t => ({ k: t.length < 170 && !/[.!»"]$/.test(t) ? 'h' : 'p', text: t })), images: (this.doc?.images || []).map(im => ({ ...im, after: Math.min(im.after, paras.length - 1) })) };
  }
  /** Ancora als paràgrafs els esdeveniments que no en porten (anàlisi automàtica o respostes incompletes). */
  anchorEvents(story, doc) {
    const norm = t => (t || '').toLowerCase();
    const B = doc.blocks.map(b => norm(b.text));
    let cur = 0;
    for (const e of story.events) {
      if (Number.isFinite(+e.block) && e.block !== null && e.block !== '') { cur = +e.block; continue; }
      const keys = [norm(e.text).slice(0, 40), ...(e.places || []).map(p => norm(p.name)), String(Math.round(e.year))].filter(k => k && k.length > 2);
      let found = -1;
      for (const k of keys) { const i = B.findIndex((t, j) => j >= cur && t.includes(k)); if (i >= 0) { found = i; break; } }
      e.block = found >= 0 ? found : cur;
      cur = e.block;
    }
    story.doc = doc;
    // paràgrafs no narratius (subtítols, peus d'imatge, crèdits, notes) que l'anàlisi ha marcat: la veu no els llegeix
    for (const n of story.silent || []) { const bl = doc.blocks[n]; if (bl && bl.k !== 'h' && bl.text.length < 400) bl.skip = true; }
    return story;
  }

  open() { this.root.hidden = false; document.body.classList.add('editing'); this.render(); }
  close() { this.root.hidden = true; document.body.classList.remove('editing'); this.stopPick(); }

  /** Aplica els canvis i recarrega la història mantenint la posició. */
  apply({ keepEvent = true } = {}) {
    clearTimeout(this.applyT);
    this.applyT = setTimeout(() => {
      const idx = this.player.lastShown;
      const s = this.loadStoryFn(this.story);
      saveLocal(s);
      if (keepEvent && idx >= 0 && s.events[idx]) this.player.seek(s.events[idx].year);
      this.renderPane();
    }, 350);
  }

  render() {
    this.root.innerHTML = `
      <header><h3>Crea la teva història</h3><button class="btn small" data-act="close">✕</button></header>
      <div class="tabs">
        ${[['text', 'Text'], ['events', 'Esdeveniments'], ['realms', 'Regnes'], ['file', 'Fitxer']].map(([k, l]) => `<button data-tab="${k}" class="${this.tab === k ? 'on' : ''}">${l}</button>`).join('')}
      </div>
      <div class="pane on" id="ed-pane"></div>`;
    this.root.querySelector('[data-act=close]').onclick = () => this.close();
    this.root.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => { this.tab = b.dataset.tab; this.render(); });
    this.renderPane();
  }

  renderPane() {
    const pane = this.root.querySelector('#ed-pane');
    if (!pane) return;
    ({ text: () => this.paneText(pane), events: () => this.paneEvents(pane), realms: () => this.paneRealms(pane), file: () => this.paneFile(pane) })[this.tab]();
  }

  // ---------------- Text ----------------
  paneText(pane) {
    const saved = localStorage.getItem('ed-text') || '';
    let method = localStorage.getItem('ed-method') || 'auto';
    if (!['auto', 'gemini', 'assist'].includes(method)) method = 'auto';
    const lang = localStorage.getItem('ed-lang') || 'ca';
    pane.innerHTML = `
      <p class="note">Enganxa un text històric o puja un document Word. L'eina en detecta les dates, els llocs, els protagonistes, els moviments i els canvis de fronteres, i en fa una animació. Després pots revisar-ho tot a la pestanya <b>Esdeveniments</b>.</p>
      <div class="field">Text històric<textarea id="ed-text" placeholder="Enganxa aquí el text, o arrossega-hi un document Word…">${esc(saved)}</textarea></div>
      <div class="row"><button class="btn small" id="ed-file" title="Word (.docx), OpenDocument (.odt) o text (.txt)">📄 Puja un Word…</button>
        <input type="file" id="ed-file-in" accept=".docx,.odt,.txt,.md" hidden>
        <button class="btn small" id="ed-drive" title="Tria un Word, un Google Docs o un text del teu Google Drive">☁ Des de Google Drive…</button>
        <button class="btn small" id="ed-sample">Posa un text d'exemple</button>
        <label class="row" style="margin-left:auto;font-size:12px">Idioma
          <select id="ed-lang">${['ca', 'es', 'en', 'fr', 'it', 'pt'].map(l => `<option ${l === lang ? 'selected' : ''}>${l}</option>`).join('')}</select></label></div>
      <label class="row" style="font-size:12.5px;margin:8px 0 2px" title="La narració llegeix el document sencer i el mapa i les imatges l'acompanyen paràgraf a paràgraf">
        <input type="checkbox" id="ed-doc" ${localStorage.getItem('ed-doc') === '1' ? 'checked' : ''}> <b>Mode documental</b>: llegeix tot el text i el mapa l'acompanya</label>
      <label class="row" style="font-size:12.5px;margin:2px 0 2px" title="Per a cada escena busca la imatge de l'article de Wikipedia (personatges, llocs, edificis) i fotos de Wikimedia Commons. Gratuït.">
        <input type="checkbox" id="ed-imgs" ${localStorage.getItem('ed-imgs') !== '0' ? 'checked' : ''}> Busca <b>imatges</b> de cada escena a Wikipedia i Wikimedia Commons (gratuït)</label>
      <div class="method">
        <label><input type="radio" name="m" value="auto" ${method === 'auto' ? 'checked' : ''}><span><b>Automàtic</b> · gratuït, al navegador
          <small>Regles lingüístiques + nomenclàtor propi + Wikidata per trobar coordenades i dates que falten. Ràpid; després convé revisar-ho.</small></span></label>
        <label><input type="radio" name="m" value="gemini" ${method === 'gemini' ? 'checked' : ''}><span><b>Gemini amb la teva clau gratuïta</b> · recomanat
          <small>Google Gemini interpreta el text (llocs, dates, fronteres, moviments). Fa servir la teva clau del nivell gratuït d'AI Studio: no paga res.</small></span></label>
        <label><input type="radio" name="m" value="assist" ${method === 'assist' ? 'checked' : ''}><span><b>Assistit amb el teu xat d'IA</b> · gratuït
          <small>Copia unes instruccions, enganxa-les a Claude.ai, ChatGPT o Gemini amb el teu compte, i enganxa aquí la resposta. És el que dona més qualitat.</small></span></label>
      </div>
      <div id="ed-method-ui"></div>
      <div class="status" id="ed-status"></div>`;
    const ta = pane.querySelector('#ed-text');
    ta.oninput = () => localStorage.setItem('ed-text', ta.value);
    const fileIn = pane.querySelector('#ed-file-in');
    const loadFile = async f => {
      const st = pane.querySelector('#ed-status');
      st.textContent = 'Llegint ' + f.name + '…';
      try {
        let t;
        if (/\.docx$/i.test(f.name)) {
          this.doc = await readDocument(f);
          t = this.doc.blocks.map(b => b.text).join('\n');
          this.docText = t;
          pane.querySelector('#ed-doc').checked = true; localStorage.setItem('ed-doc', '1');
        } else { t = await readTextFile(f); this.doc = null; }
        if (!t) throw new Error('El document no té text.');
        ta.value = t; localStorage.setItem('ed-text', t);
        this.lastFileName = f.name || '';
        const firstLine = (t.split(/\r?\n/).find(l => l.trim().length > 2) || '').trim();
        // 1) Comprova memòria cau local (per contingut o nom de fitxer)
        const curLang = pane.querySelector('#ed-lang')?.value || 'ca';
        const curDocMode = !!pane.querySelector('#ed-doc')?.checked;
        const autoKey = await storyCacheKey(t, curLang, curDocMode);
        const fileKey = f.name ? 'file:' + f.name.toLowerCase().trim() : null;
        let autoCached = await getCachedStory(autoKey) || (fileKey ? await getCachedStory(fileKey) : null);

        // 2) Si no era a la cau local, comprova si ja existeix processat al teu Google Drive!
        if (!autoCached && window.cartografCloud?.findSavedStory) {
          st.textContent = 'Comprovant si ja tens aquest documental desat a Google Drive…';
          autoCached = await window.cartografCloud.findSavedStory(f.name, firstLine, msg => { st.textContent = msg; });
          if (autoCached?.events?.length) {
            await putCachedStory(autoKey, autoCached);
            if (fileKey) await putCachedStory(fileKey, autoCached);
          }
        }

        if (autoCached?.events?.length) {
          if (this.doc?.images?.length && autoCached.doc?.images?.length) {
            autoCached.doc.images.forEach((im, idx) => {
              if (this.doc.images[idx]?.src) im.src = this.doc.images[idx].src;
            });
          }
          this.loadStoryFn(autoCached);
          saveLocal(this.story);
          this.root.hidden = true;
          const tEl = document.getElementById('toast');
          if (tEl) { tEl.textContent = '✓ Documental ja processat recuperat (imatges, retrats i àudio) — reproduint!'; tEl.hidden = false; setTimeout(() => { tEl.hidden = true; }, 5500); }
          setTimeout(() => {
            const ctl = window.app?.director?.active ? window.app.director : this.player;
            if (ctl && !ctl.playing) ctl.play();
          }, 450);
          return;
        }
        const words = t.split(/\s+/).length;
        const mins = Math.round(words / 150);
        st.innerHTML = `✓ He llegit «${esc(f.name)}»: ${words.toLocaleString('ca')} paraules` + (this.doc ? ` (sense peus de figura ni sumari), ${this.doc.images.length} imatges. Lectura completa: uns ${mins} minuts.` : '.') +
          (words > 3000 ? ' És un text llarg: per interpretar-lo bé, fes servir <b>Gemini</b>.' : '') + ' Ara tria com l\'analitzes i prem el botó de sota.';
        if (words > 3000 && !pane.querySelector('input[value=gemini]').checked) { pane.querySelector('input[value=gemini]').checked = true; localStorage.setItem('ed-method', 'gemini'); this.methodUI(pane); }
      } catch (e) { st.textContent = 'No he pogut llegir el fitxer: ' + e.message; }
    };
    pane.querySelector('#ed-file').onclick = () => fileIn.click();
    pane.querySelector('#ed-drive').onclick = async () => {
      const st = pane.querySelector('#ed-status');
      if (!window.cartografCloud) return (st.textContent = 'Google Drive no està disponible.');
      try {
        const [f] = await window.cartografCloud.pickFiles({ kind: 'doc', onProgress: t => { st.textContent = t; } });
        if (f) loadFile(f); else st.textContent = '';
      } catch (e) { st.textContent = 'No s\'ha pogut obrir des de Drive: ' + (e.message || e); }
    };
    fileIn.onchange = () => { if (fileIn.files[0]) loadFile(fileIn.files[0]); fileIn.value = ''; };
    ta.addEventListener('dragover', e => { e.preventDefault(); ta.classList.add('drop'); });
    ta.addEventListener('dragleave', () => ta.classList.remove('drop'));
    ta.addEventListener('drop', e => { e.preventDefault(); ta.classList.remove('drop'); const f = e.dataTransfer.files[0]; if (f) loadFile(f); });
    pane.querySelector('#ed-sample').onclick = () => { ta.value = SAMPLE; localStorage.setItem('ed-text', SAMPLE); };
    pane.querySelector('#ed-lang').onchange = e => localStorage.setItem('ed-lang', e.target.value);
    pane.querySelector('#ed-doc').onchange = e => { localStorage.setItem('ed-doc', e.target.checked ? '1' : '0'); this.methodUI(pane); };
    pane.querySelector('#ed-imgs').onchange = e => localStorage.setItem('ed-imgs', e.target.checked ? '1' : '0');
    pane.querySelectorAll('input[name=m]').forEach(r => r.onchange = () => { localStorage.setItem('ed-method', r.value); this.methodUI(pane); });
    this.methodUI(pane);
  }

  methodUI(pane) {
    const m = pane.querySelector('input[name=m]:checked').value;
    const box = pane.querySelector('#ed-method-ui');
    const status = t => {
      const el = pane.querySelector('#ed-status');
      if (!el) return;
      el.innerHTML = t;
      try { el.scrollIntoView({ behavior: 'smooth', block: 'end' }); } catch { /* res */ }
    };
    const text = () => pane.querySelector('#ed-text').value.trim();
    const lang = () => pane.querySelector('#ed-lang').value;
    const docMode = () => pane.querySelector('#ed-doc').checked;
    const promptFor = () => docMode() ? buildPrompt(text(), lang(), { blocks: this.docFor(text()).blocks }) : buildPrompt(text(), lang());
    const finish = async story => {
      story = docMode() ? this.anchorEvents(story, this.docFor(text())) : story;
      placeEveryEvent(story);   // cada escena ha de sortir al mapa
      if (story.doc) docPlates(story);   // la làmina del mateix document, si n'hi ha una en aquell tros
      peopleFromEvents(story);   // si la IA no ha fet la llista de personatges, se'n fa una amb les escenes
      if (pane.querySelector('#ed-imgs')?.checked && story?.events?.length) {
        try { const r = await enrichStoryImages(story, { perEvent: 1, onProgress: t => status(esc(t) + '…') }); status(`✓ ${r.found} imatges trobades a Wikimedia.`); }
        catch (e) { console.warn(e); }
      }
      return story;
    };
    if (m === 'auto') {
      box.innerHTML = `<div class="row"><label class="row" style="font-size:12px"><input type="checkbox" id="ed-web" checked> Busca a Wikidata les dades que falten</label>
        <button class="btn primary" id="ed-go" style="margin-left:auto">Analitza i crea el mapa</button></div>`;
      box.querySelector('#ed-go').onclick = async () => {
        if (!text()) return status('Primer enganxa un text.');
        status('Analitzant…');
        try {
          const { story, stats, log } = await analyzeText(text(), { lang: lang(), useWeb: box.querySelector('#ed-web').checked, onProgress: t => status(esc(t)) });
          if (!story.events.length) return status('No he trobat esdeveniments localitzables. Prova el mode assistit o afegeix-los a mà.');
          this.loadStoryFn(await finish(story));
          saveLocal(this.story);
          status(`✓ ${stats.events} esdeveniments, ${stats.places} llocs, ${stats.arrows} moviments i ${stats.territory} canvis de fronteres.` +
            (stats.webDates ? ` ${stats.webDates} dates trobades a Wikidata.` : '') + (stats.estimated ? ` ${stats.estimated} dates estimades (marcades amb ⚠).` : '') +
            (log.length ? `<br><small>${log.map(esc).join('<br>')}</small>` : '') + `<br><button class="btn small" id="ed-review">Revisa els esdeveniments →</button>`);
          pane.querySelector('#ed-review').onclick = () => { this.tab = 'events'; this.render(); };
          this.player.goToEvent(0);
        } catch (e) { console.error(e); status('Error: ' + esc(e.message)); }
      };
    } else if (m === 'gemini') {
      const model0 = localStorage.getItem('gemini-model') || DEFAULT_MODEL;
      const hasKey = !!getKey();
      box.innerHTML = `<div class="field">Clau de Gemini
          <div class="row" id="ed-gkeyset" ${hasKey ? '' : 'hidden'}><span class="note" style="margin:0;flex:1">✓ Es fa servir la teva clau desada (no es mostra).</span>
            <button class="btn small" id="ed-gchange" title="Escriu una clau nova">Canvia la clau</button></div>
          <div class="row" id="ed-gkeynew" ${hasKey ? 'hidden' : ''}><input type="password" id="ed-gkey" value="" placeholder="Enganxa aquí la clau" style="flex:1" autocomplete="off"></div>
          ${hasKey ? '' : `<small class="note" style="margin:2px 0 0">Si ja l'havies desada, inicia sessió a <b>☁ Drive</b> i es carregarà sola.</small>`}</div>
        <p class="note" style="margin:4px 0">Aconsegueix-la gratis a <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener">aistudio.google.com/apikey</a> (projecte sense facturació = no es cobra mai).
          La clau es guarda en aquest navegador i, si has iniciat sessió a <b>☁ Drive</b>, també al teu Google Drive: a qualsevol altre ordinador es carregarà sola quan hi iniciïs sessió. Al nivell gratuït Google pot utilitzar el text enviat per millorar els seus models.</p>
        <div class="row"><label class="row" style="font-size:12px">Model <select id="ed-gmodel" style="background:#142338;color:#e9dfc6;border:1px solid rgba(233,223,198,.35);border-radius:6px;padding:3px 6px"><option>${esc(model0)}</option></select></label>
          <button class="btn small" id="ed-glist">Carrega models</button>
          <label class="row" style="font-size:12px;margin-left:auto" title="Gemini busca a Google les dates i dades que el text no diu"><input type="checkbox" id="ed-gsearch" ${(localStorage.getItem('gemini-search') ?? (docMode() ? '1' : '0')) === '1' ? 'checked' : ''}> Cerca a Google</label></div>
        <div class="row" style="margin-top:8px;gap:6px;flex-wrap:wrap"><button class="btn small" id="ed-gstop" hidden>Atura</button><button class="btn small" id="ed-gload" title="Recupera el vídeo ja processat (memòria local o Google Drive) i el reprodueix sense tornar a analitzar">▶ Carrega vídeo ja fet</button><button class="btn primary" id="ed-ggo" style="margin-left:auto">Analitza amb Gemini</button></div>`;
      const keyIn = box.querySelector('#ed-gkey'), sel = box.querySelector('#ed-gmodel');
      let maxOut = 65536, ctrl = null;
      // la clau no es mostra mai: el camp només serveix per escriure'n una de nova
      const curKey = () => keyIn.value.trim() || getKey();
      keyIn.onchange = () => { if (keyIn.value.trim()) { setKey(keyIn.value); keyIn.value = ''; this.methodUI(pane); } };
      box.querySelector('#ed-gchange').onclick = () => { box.querySelector('#ed-gkeyset').hidden = true; box.querySelector('#ed-gkeynew').hidden = false; keyIn.focus(); };
      sel.onchange = () => { setModel(sel.value); maxOut = +sel.selectedOptions[0].dataset.max || 65536; };
      box.querySelector('#ed-gsearch').onchange = e => localStorage.setItem('gemini-search', e.target.checked ? '1' : '0');
      const loadModels = async () => {
        const key = curKey(); if (!key) return status('Primer enganxa la clau.');
        if (keyIn.value.trim()) setKey(key);
        try {
          const ms = await listModels(key);
          if (!ms.length) return status('Aquesta clau no té cap model Gemini disponible.');
          const cur = localStorage.getItem('gemini-model') || DEFAULT_MODEL;
          sel.innerHTML = ms.map(m => `<option value="${esc(m.id)}" data-max="${m.maxOut}" ${m.id === cur ? 'selected' : ''}>${esc(m.name)}</option>`).join('');
          if (!ms.some(m => m.id === cur)) sel.value = ms[0].id;
          sel.onchange();
          status(`✓ ${ms.length} models disponibles amb la teva clau.`);
        } catch (e) { status('No he pogut llistar els models: ' + esc(e.message)); }
      };
      box.querySelector('#ed-glist').onclick = loadModels;
      // sense cap model triat encara: es carrega la llista i es tria el «flash» més nou
      if (getKey() && !localStorage.getItem('gemini-model')) loadModels();
      const stopBtn = box.querySelector('#ed-gstop');
      stopBtn.onclick = () => ctrl?.abort();
      const openAndPlay = (storyObj, label = 'Documental recuperat') => {
        if (this.doc?.images?.length && storyObj.doc?.images?.length) {
          storyObj.doc.images.forEach((im, idx) => {
            if (this.doc.images[idx]?.src) im.src = this.doc.images[idx].src;
          });
        }
        this.loadStoryFn(storyObj);
        saveLocal(this.story);
        this.root.hidden = true;
        const tEl = document.getElementById('toast');
        if (tEl) { tEl.textContent = `✓ ${label} (${this.story.events.length} esdeveniments) — reproduint!`; tEl.hidden = false; setTimeout(() => { tEl.hidden = true; }, 5500); }
        setTimeout(() => {
          const ctl = window.app?.director?.active ? window.app.director : this.player;
          if (ctl && !ctl.playing) ctl.play();
        }, 450);
      };
      box.querySelector('#ed-gload').onclick = async () => {
        status('Buscant el vídeo ja processat (memòria local i Google Drive)…');
        const t = text();
        const firstLine = (t.split(/\r?\n/).find(l => l.trim().length > 2) || '').trim();
        let found = null;
        if (t) {
          const k = await storyCacheKey(t, lang(), docMode());
          found = await getCachedStory(k);
        }
        if (!found && this.lastFileName) {
          found = await getCachedStory('file:' + this.lastFileName.toLowerCase().trim());
        }
        if (!found && window.cartografCloud?.findSavedStory) {
          found = await window.cartografCloud.findSavedStory(this.lastFileName || '', firstLine, msg => status(esc(msg)));
        }
        if (found?.events?.length) {
          openAndPlay(found, 'Vídeo ja processat carregat');
          return;
        }
        // Si no hi ha coincidència exacta, mostra tots els vídeos ja processats locals (o obre el panell de Drive)
        const locals = await listCachedStories();
        if (locals.length) {
          status('Tria un vídeo ja processat de la memòria local:<div id="ed-cached-list" style="display:flex;flex-direction:column;gap:5px;margin-top:6px">' +
            locals.map((x, i) => `<button class="btn small" data-ci="${i}" style="text-align:left">▶ ${esc(x.story.title || 'Història sense títol')} (${x.story.events.length} esdev.)</button>`).join('') +
            '</div>');
          pane.querySelectorAll('#ed-cached-list [data-ci]').forEach(b => {
            b.onclick = () => openAndPlay(locals[+b.dataset.ci].story, 'Vídeo carregat de memòria local');
          });
        } else if (window.cartografCloud?.openPanel) {
          status('No s\'ha trobat cap vídeo desat en local. Obrint <b>☁ Drive</b> perquè triïs el teu documental desat…');
          window.cartografCloud.openPanel();
        } else {
          status('Encara no hi ha cap vídeo processat desat. Prem «Analitza amb Gemini» el primer cop.');
        }
      };
      box.querySelector('#ed-ggo').onclick = async () => {
        if (!text()) return status('Primer enganxa un text.');
        const key = curKey(); if (!key) return status('Primer enganxa la clau de Gemini.');
        if (keyIn.value.trim()) { setKey(key); keyIn.value = ''; }
        const model = sel.value, search = box.querySelector('#ed-gsearch').checked;
        setModel(model);
        const doc = docMode() ? this.docFor(text()) : null;

        // 0) Si aquest mateix document ja s'havia analitzat i enriquit (imatges + personatges), es recupera a l'instant i es reprodueix!
        const fullKey = await storyCacheKey(text(), lang(), docMode());
        const cachedFull = await getCachedStory(fullKey);
        if (cachedFull?.events?.length) {
          // Si el Word té làmines locals (blob:), actualitza les adreces amb les del fitxer acabat de carregar
          if (doc?.images?.length && cachedFull.doc?.images?.length) {
            cachedFull.doc.images.forEach((im, idx) => {
              if (doc.images[idx]?.src) im.src = doc.images[idx].src;
            });
          }
          this.loadStoryFn(cachedFull);
          saveLocal(this.story);
          status(`✓ Història recuperada a l'instant amb totes les imatges i personatges (${this.story.events.length} esdeveniments). Reproduint…`);
          this.root.hidden = true;
          const tEl = document.getElementById('toast');
          if (tEl) { tEl.textContent = '✓ Documental complet recuperat (text, imatges i personatges) — reproduint!'; tEl.hidden = false; setTimeout(() => { tEl.hidden = true; }, 5000); }
          setTimeout(() => {
            const ctl = window.app?.director?.active ? window.app.director : this.player;
            if (ctl && !ctl.playing) ctl.play();
          }, 400);
          return;
        }

        ctrl = new AbortController(); stopBtn.hidden = false;
        const t0 = Date.now();
        // textos llargs: per parts, perquè cada resposta hi càpiga i no se superi el límit per minut
        const parts = planParts(text(), doc?.blocks);
        const target = eventsTarget(wordCount(text()));
        const stories = [];
        let usedModel = model, noSearch = false, truncated = false;
        try {
          for (let k = 0; k < parts.length; k++) {
            const P = parts[k], tp = Date.now();
            const tag = parts.length > 1 ? `Part ${k + 1} de ${parts.length}: ` : '';
            const known = stories.length ? mergeStories(stories) : null;
            const prompt = buildPrompt(P.text, lang(), {
              blocks: doc ? P.items : null, minEvents: eventsTarget(P.words),
              part: parts.length > 1 ? { k: k + 1, K: parts.length } : null, known,
            });
            status(`${tag}enviant el text a ${esc(usedModel)}… (pot trigar 1-3 minuts)`);
            const r = await runGemini(prompt, {
              key, model: usedModel, search, maxOut, signal: ctrl.signal,
              onProgress: n => status(`${tag}Gemini està escrivint… ${n.toLocaleString('ca')} caràcters · ${Math.round((Date.now() - tp) / 1000)} s (total ${Math.round((Date.now() - t0) / 1000)} s)`),
            });
            usedModel = r.model || usedModel; noSearch ||= r.noSearch; truncated ||= r.truncated;
            let st;
            try { st = parseStoryJSON(r.text); }
            catch (e) {
              // Intenta rescatar fins a l'últim esdeveniment complet encara que no s'hagi marcat com a truncat
              try { st = parseStoryJSON(repairTruncated(r.text)); }
              catch { throw e; }
            }
            stories.push(st);
          }
          const story = mergeStories(stories);
          story.generatedBy = 'gemini:' + usedModel;
          const finishedStory = await finish(story);
          await putCachedStory(fullKey, finishedStory);
          if (this.lastFileName) await putCachedStory('file:' + this.lastFileName.toLowerCase().trim(), finishedStory);
          this.loadStoryFn(finishedStory);
          saveLocal(this.story);
          // Si Google Drive està connectat, desa automàticament la història completa a Drive
          window.cartografCloud?.autoSave?.(this.story);
          const few = this.story.events.length < target ? ` ⚠ Gemini n'ha trobat menys dels ${target} que tocarien (5 per minut).` : '';
          status(`✓ ${this.story.events.length} esdeveniments i ${this.story.realms.length} regnes.` + few + (usedModel !== model ? ` (${esc(model)} ja havia gastat el límit gratuït d'avui: he fet servir ${esc(usedModel)}.)` : '') + (noSearch ? ' (La «Cerca a Google» no tenia quota gratuïta disponible: he analitzat el text sense cercar a internet.)' : '') + (truncated ? ' ⚠ La resposta s\'ha tallat pel límit de llargada: falten els últims esdeveniments (prova amb un tros del text cada vegada).' : '') +
            `<br><button class="btn small" id="ed-review">Revisa els esdeveniments →</button>`);
          pane.querySelector('#ed-review').onclick = () => { this.tab = 'events'; this.render(); };
          this.player.goToEvent(0);
        } catch (e) {
          status(e.name === 'AbortError' ? 'Aturat.' : 'Error amb Gemini: ' + esc(e.message));
        } finally { stopBtn.hidden = true; ctrl = null; }
      };
    } else if (m === 'assist') {
      box.innerHTML = `<ol class="note" style="padding-left:18px;margin:6px 0">
          <li><button class="btn small" id="ed-copy">Copia les instruccions</button> (inclouen el teu text)</li>
          <li>Obre el teu xat d'IA (<a href="https://claude.ai/new" target="_blank" rel="noopener">Claude.ai</a>, ChatGPT, Gemini…) i enganxa-les.</li>
          <li>Copia la resposta sencera i enganxa-la aquí:</li></ol>
        <textarea id="ed-json" style="min-height:120px" placeholder='{"title": …, "events": [ … ]}'></textarea>
        <div class="row" style="margin-top:8px"><button class="btn primary" id="ed-load" style="margin-left:auto">Crea el mapa amb la resposta</button></div>`;
      box.querySelector('#ed-copy').onclick = async () => {
        if (!text()) return status('Primer enganxa un text.');
        const p = promptFor();
        try { await navigator.clipboard.writeText(p); status('✓ Instruccions copiades. Enganxa-les al teu xat d\'IA.'); }
        catch { box.querySelector('#ed-json').value = p; status('No s\'ha pogut copiar automàticament: les instruccions són al quadre de sota. Copia-les, i després substitueix-les per la resposta.'); }
      };
      box.querySelector('#ed-load').onclick = async () => {
        try {
          const story = parseStoryJSON(box.querySelector('#ed-json').value);
          story.generatedBy = 'assist';
          this.loadStoryFn(await finish(story));
          saveLocal(this.story);
          status(`✓ Història carregada: ${this.story.events.length} esdeveniments.`);
          this.player.goToEvent(0);
        } catch (e) { status('No he pogut llegir la resposta: ' + esc(e.message)); }
      };
    }
  }

  // ---------------- Esdeveniments ----------------
  paneEvents(pane) {
    const s = this.story;
    const realmOpts = sel => `<option value="">—</option>` + s.realms.map(r => `<option value="${esc(r.id)}" ${r.id === sel ? 'selected' : ''}>${esc(r.name)}</option>`).join('');
    pane.innerHTML = `<div class="row" style="margin-bottom:10px"><button class="btn small" data-act="add-ev">+ Afegeix esdeveniment</button>
      <span class="note" style="margin:0 0 0 auto">${s.events.length} esdeveniments</span></div>` +
      s.events.map((e, i) => `
      <div class="ev-item ${this.openEv === i ? 'open' : ''} ${e.dateSource === 'estimated' ? 'warn' : ''}" data-i="${i}">
        <div class="ev-head" data-act="toggle"><b>${esc(formatYear(e.year, s.lang))}</b><span>${esc(e.title)}</span><em>${e.places.length}◉ ${e.arrows.length}➜ ${e.territory.length}▦</em></div>
        <div class="ev-body">${this.openEv === i ? `
          <div class="row" style="margin:8px 0"><button class="btn small" data-act="show">▶ Mostra</button><button class="btn small" data-act="del">Elimina</button></div>
          <div class="row"><div class="field" style="flex:0 0 90px">Any<input type="number" step="1" data-f="year" value="${e.year}"></div>
            <div class="field" style="flex:1">Data (text)<input type="text" data-f="date" value="${esc(e.date || '')}"></div></div>
          <div class="field">Títol<input type="text" data-f="title" value="${esc(e.title)}"></div>
          <div class="field">Text de la targeta<textarea data-f="text" style="min-height:90px">${esc(e.text)}</textarea></div>
          <div class="field">Narració (si és buida, es llegeix el text)<textarea data-f="narration" style="min-height:60px">${esc(e.narration || '')}</textarea></div>
          <div class="field">Llocs
            <div class="mini-list">${e.places.map((p, k) => `<div class="row" data-k="${k}"><input type="text" data-pf="name" value="${esc(p.name)}">
              <input class="num" type="number" step="0.001" data-pf="lon" value="${p.coord?.[0] ?? ''}"><input class="num" type="number" step="0.001" data-pf="lat" value="${p.coord?.[1] ?? ''}">
              <button class="btn small" data-act="del-place">✕</button></div>`).join('')}</div>
            <div class="row"><input type="text" id="ed-psearch" placeholder="Cerca un lloc (p. ex. Palerm)" style="flex:1"><button class="btn small" data-act="search-place">Afegeix</button><button class="btn small" data-act="pick-place">Clica al mapa</button></div>
          </div>
          <div class="field">Moviments (fletxes)
            <div class="mini-list">${e.arrows.map((a, k) => `<div class="row" data-k="${k}">
              <select data-af="kind">${Object.entries(ARROW_KINDS).map(([v, o]) => `<option value="${v}" ${a.kind === v ? 'selected' : ''}>${o.ca}</option>`).join('')}</select>
              <select data-af="realm">${realmOpts(a.realm)}</select>
              <input type="text" data-af="label" value="${esc(a.label || '')}" placeholder="Etiqueta">
              <button class="btn small" data-act="sea" title="Ruta per mar">≈</button><button class="btn small" data-act="del-arrow">✕</button>
              <div class="note" style="margin:0;width:100%">${(a.path || []).length} punts: ${esc(pathLabel(e, a))}</div></div>`).join('')}</div>
            <div class="row"><select id="ed-afrom">${e.places.map((p, k) => `<option value="${k}">${esc(p.name)}</option>`).join('')}</select> →
              <select id="ed-ato">${e.places.map((p, k) => `<option value="${k}" ${k === e.places.length - 1 ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>
              <button class="btn small" data-act="add-arrow">+ Fletxa</button></div>
          </div>
          <div class="field">Canvis de fronteres
            ${e.territory.map((t, k) => `<div data-k="${k}" style="margin-bottom:6px"><div class="row"><select data-tf="realm">${realmOpts(t.realm)}</select>
              <select data-tf="mode"><option value="add" ${t.remove ? '' : 'selected'}>guanya</option><option value="remove" ${t.remove ? 'selected' : ''}>perd</option></select>
              <button class="btn small" data-act="pick-units">Selecciona al mapa</button><button class="btn small" data-act="del-terr">✕</button></div>
              <div>${(t.add || t.remove || []).map((u, j) => `<span class="chip">${esc(unitLabel(u))}<button data-act="del-unit" data-j="${j}">✕</button></span>`).join('')}</div></div>`).join('')}
            <button class="btn small" data-act="add-terr">+ Canvi de fronteres</button>
          </div>` : ''}
        </div>
      </div>`).join('');
    this.bindEvents(pane);
  }

  bindEvents(pane) {
    const s = this.story;
    pane.querySelector('[data-act=add-ev]').onclick = () => {
      const y = Math.round(this.player.t);
      s.events.push({ year: y, title: 'Nou esdeveniment', text: '', places: [], arrows: [], territory: [], dateSource: 'manual' });
      this.openEv = null; this.apply();
      setTimeout(() => { this.openEv = this.story.events.findIndex(e => e.title === 'Nou esdeveniment' && e.year === y); this.renderPane(); }, 450);
    };
    pane.querySelectorAll('.ev-item').forEach(item => {
      const i = Number(item.dataset.i), e = s.events[i];
      item.querySelector('[data-act=toggle]').onclick = () => { this.openEv = this.openEv === i ? null : i; this.renderPane(); if (this.openEv === i) this.player.goToEvent(i); };
      if (this.openEv !== i) return;
      const on = (act, fn) => item.querySelectorAll(`[data-act=${act}]`).forEach(b => b.onclick = ev => { ev.stopPropagation(); fn(b, ev); });
      on('show', () => this.player.goToEvent(i));
      on('del', () => { if (confirm('Vols eliminar aquest esdeveniment?')) { s.events.splice(i, 1); this.openEv = null; this.apply({ keepEvent: false }); } });
      item.querySelectorAll('[data-f]').forEach(inp => inp.onchange = () => {
        const f = inp.dataset.f;
        e[f] = f === 'year' ? Number(inp.value) : inp.value;
        if (f === 'year') { e.dateSource = 'manual'; this.openEv = null; }
        this.apply();
      });
      item.querySelectorAll('[data-pf]').forEach(inp => inp.onchange = () => {
        const p = e.places[Number(inp.closest('[data-k]').dataset.k)];
        if (inp.dataset.pf === 'name') p.name = inp.value;
        else { p.coord ||= [0, 0]; p.coord[inp.dataset.pf === 'lon' ? 0 : 1] = Number(inp.value); }
        this.apply();
      });
      on('del-place', b => { e.places.splice(Number(b.closest('[data-k]').dataset.k), 1); this.apply(); });
      on('search-place', async () => {
        const q = item.querySelector('#ed-psearch').value.trim();
        if (!q) return;
        const r = localLookup(q) || await wdLookup(q, s.lang);
        if (!r?.coord) return alert('No he trobat aquest lloc. Prova "Clica al mapa".');
        e.places.push({ name: q, coord: r.coord }); this.apply();
      });
      on('pick-place', () => this.startPick({ type: 'place', ev: e }, 'Clica al mapa on és el lloc'));
      item.querySelectorAll('[data-af]').forEach(inp => inp.onchange = () => {
        const a = e.arrows[Number(inp.closest('[data-k]').dataset.k)];
        a[inp.dataset.af] = inp.value || undefined; this.apply();
      });
      on('del-arrow', b => { e.arrows.splice(Number(b.closest('[data-k]').dataset.k), 1); this.apply(); });
      on('sea', b => {
        const a = e.arrows[Number(b.closest('[data-k]').dataset.k)];
        const p = a.path || [];
        if (p.length < 2) return;
        const r = seaRoute(p[0], p[p.length - 1]);
        if (r) { a.path = r; a.kind = a.kind === 'army' ? 'fleet' : a.kind; this.apply(); } else alert('No he trobat cap ruta per mar entre aquests punts.');
      });
      on('add-arrow', () => {
        const f = e.places[Number(item.querySelector('#ed-afrom')?.value)], t = e.places[Number(item.querySelector('#ed-ato')?.value)];
        if (!f || !t || f === t) return alert('Tria dos llocs diferents (afegeix-los primer a "Llocs").');
        e.arrows.push({ kind: 'army', realm: e.territory[0]?.realm || s.realms[0]?.id, path: [f.coord, t.coord] }); this.apply();
      });
      item.querySelectorAll('[data-tf]').forEach(inp => inp.onchange = () => {
        const t = e.territory[Number(inp.closest('[data-k]').dataset.k)];
        if (inp.dataset.tf === 'realm') t.realm = inp.value;
        else { const units = t.add || t.remove || []; delete t.add; delete t.remove; t[inp.value] = units; }
        this.apply();
      });
      on('add-terr', () => { e.territory.push({ realm: s.realms[0]?.id || '', add: [] }); this.apply(); });
      on('del-terr', b => { e.territory.splice(Number(b.closest('[data-k]').dataset.k), 1); this.apply(); });
      on('del-unit', b => { const t = e.territory[Number(b.closest('[data-k]').dataset.k)]; (t.add || t.remove).splice(Number(b.dataset.j), 1); this.apply(); });
      on('pick-units', b => {
        const t = e.territory[Number(b.closest('[data-k]').dataset.k)];
        this.startPick({ type: 'units', list: t.add || (t.remove ||= []), realm: t.realm }, 'Clica les províncies que canvien de mans');
      });
    });
  }

  // ---------------- Regnes ----------------
  paneRealms(pane) {
    const s = this.story;
    pane.innerHTML = `<p class="note">Estats, pobles o faccions que apareixen al mapa. L'<b>estat inicial</b> és el territori que tenen abans del primer esdeveniment.</p>` +
      s.realms.map((r, i) => `<div class="realm-row" data-i="${i}"><input type="color" value="${r.color}" data-rf="color"><input type="text" value="${esc(r.name)}" data-rf="name" style="flex:1">
        <button class="btn small" data-act="initial" title="Territori inicial">▦ ${resolveUnits(s.initial[r.id] || []).length}</button><button class="btn small" data-act="del">✕</button></div>`).join('') +
      `<button class="btn small" data-act="add">+ Afegeix un regne</button>`;
    pane.querySelectorAll('[data-rf]').forEach(inp => inp.onchange = () => { const r = s.realms[Number(inp.closest('[data-i]').dataset.i)]; r[inp.dataset.rf] = inp.value; this.apply(); });
    pane.querySelectorAll('[data-act=del]').forEach(b => b.onclick = () => { const r = s.realms.splice(Number(b.closest('[data-i]').dataset.i), 1)[0]; delete s.initial[r.id]; this.apply(); });
    pane.querySelectorAll('[data-act=initial]').forEach(b => b.onclick = () => {
      const r = s.realms[Number(b.closest('[data-i]').dataset.i)];
      s.initial[r.id] = resolveUnits(s.initial[r.id] || []);
      this.player.seek(s.start);
      this.startPick({ type: 'units', list: s.initial[r.id], realm: r.id }, `Clica les províncies inicials de ${r.name}`);
    });
    pane.querySelector('[data-act=add]').onclick = () => { const n = prompt('Nom del regne o poble'); if (!n) return; s.realms.push({ id: slug(n), name: n, color: PALETTE[s.realms.length % PALETTE.length] }); this.apply(); };
  }

  // ---------------- Fitxer ----------------
  paneFile(pane) {
    const s = this.story;
    pane.innerHTML = `
      <div class="field">Títol<input type="text" data-sf="title" value="${esc(s.title)}"></div>
      <div class="field">Subtítol<input type="text" data-sf="subtitle" value="${esc(s.subtitle || '')}"></div>
      <div class="row"><div class="field" style="flex:1">Any d'inici<input type="number" data-sf="start" value="${s.start}"></div>
        <div class="field" style="flex:1">Any final<input type="number" data-sf="end" value="${s.end}"></div>
        <div class="field" style="flex:1">Idioma de la veu<select data-sf="lang">${['ca', 'es', 'en', 'fr', 'it', 'pt'].map(l => `<option ${l === s.lang ? 'selected' : ''}>${l}</option>`).join('')}</select></div></div>
      <div class="row" style="margin:6px 0 14px"><button class="btn small" data-act="cam">Fes servir la vista actual com a inicial</button></div>
      <div class="row"><button class="btn primary" data-act="drive" title="Desa la història i les seves imatges a la carpeta «Cartògraf» del teu Google Drive">☁ Desa a Google Drive</button><button class="btn" data-act="download">Descarrega (.json)</button><label class="btn">Obre un fitxer…<input type="file" accept=".json,application/json" hidden></label></div>
      <p class="note">La història es desa automàticament en aquest navegador. Per compartir-la, envia el fitxer .json: qualsevol persona el pot obrir amb aquesta mateixa web.</p>
      <div class="row"><button class="btn small" data-act="demo">Carrega la demo (Corona d'Aragó)</button><button class="btn small" data-act="new">Història en blanc</button></div>`;
    pane.querySelectorAll('[data-sf]').forEach(inp => inp.onchange = () => { s[inp.dataset.sf] = inp.type === 'number' ? Number(inp.value) : inp.value; this.apply(); });
    pane.querySelector('[data-act=cam]').onclick = () => {
      const m = this.hmap.map, c = m.getCenter();
      s.camera = { center: [+c.lng.toFixed(3), +c.lat.toFixed(3)], zoom: +m.getZoom().toFixed(2), pitch: +m.getPitch().toFixed(0), bearing: +m.getBearing().toFixed(0) };
      this.apply();
    };
    pane.querySelector('[data-act=drive]').onclick = async () => {
      if (!window.cartografCloud) return alert('Google Drive no està disponible.');
      try { await window.cartografCloud.saveCurrent(); } catch (e) { alert('No s\'ha pogut desar a Drive: ' + e.message); }
    };
    pane.querySelector('[data-act=download]').onclick = async () => {
      const out = structuredClone(s);
      // les imatges del Word van dins del fitxer perquè la història es pugui tornar a obrir
      for (const im of out.doc?.images || []) if (/^blob:/.test(im.src)) im.src = await blobToDataURL(im.src);
      const blob = new Blob([JSON.stringify(out, null, 2)], { type: 'application/json' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = slug(s.title || 'historia') + '.json'; a.click();
    };
    pane.querySelector('input[type=file]').onchange = async ev => {
      const f = ev.target.files[0]; if (!f) return;
      try { this.loadStoryFn(parseStoryJSON(await f.text())); saveLocal(this.story); this.renderPane(); }
      catch (e) { alert('No s\'ha pogut obrir: ' + e.message); }
    };
    pane.querySelector('[data-act=demo]').onclick = async () => { this.loadStoryFn(await fetch('stories/corona-arago.json').then(r => r.json())); this.renderPane(); };
    pane.querySelector('[data-act=new]').onclick = () => {
      this.loadStoryFn({ title: 'Nova història', lang: s.lang, start: 0, end: 100, realms: [], initial: {}, events: [] });
      this.tab = 'events'; this.render();
    };
  }

  // ---------------- selecció al mapa ----------------
  startPick(pick, msg) {
    this.stopPick();
    this.pick = pick;
    const b = document.createElement('div');
    b.className = 'pickbanner';
    b.innerHTML = `<span>${esc(msg)}</span><button>Fet</button>`;
    b.querySelector('button').onclick = () => { this.stopPick(); this.apply(); };
    document.body.appendChild(b);
    this.banner = b;
    this.hmap.map.getCanvas().style.cursor = 'crosshair';
    this.refreshPick();
  }
  stopPick() {
    this.pick = null;
    this.banner?.remove(); this.banner = null;
    this.hmap.map.getCanvas().style.cursor = '';
    this.hmap.setPicked([], '#000');
  }
  refreshPick() {
    if (this.pick?.type !== 'units') return;
    const realm = this.story.realms.find(r => r.id === this.pick.realm);
    this.hmap.setPicked(resolveUnits(this.pick.list), realm?.color || '#c33');
  }
  onMapClick(e) {
    if (!this.pick) return;
    const c = [+e.lngLat.lng.toFixed(3), +e.lngLat.lat.toFixed(3)];
    if (this.pick.type === 'place') {
      const name = prompt('Nom del lloc', '');
      if (name) { this.pick.ev.places.push({ name, coord: c }); }
      this.stopPick(); this.apply();
    } else if (this.pick.type === 'units') {
      const u = unitAt(c);
      if (!u) return;
      const list = this.pick.list;
      const resolved = resolveUnits(list);
      if (resolved.includes(u)) {
        // si estava inclosa per un selector de grup, s'expandeix abans de treure-la
        const expanded = resolved.filter(x => x !== u);
        list.splice(0, list.length, ...expanded);
      } else list.push(u);
      this.refreshPick();
    }
  }
}

function unitLabel(sel) {
  if (sel.startsWith('c:')) return 'País ' + sel.slice(2);
  if (sel.startsWith('r:')) return sel.split(':').slice(2).join(':');
  if (sel.startsWith('p:') || sel.startsWith('n:')) return sel.slice(2);
  const base = sel.replace(/\*$/, '');
  const i = unitInfo(base);
  return i ? `${i.n}${sel.endsWith('*') ? ' +' : ''} (${i.c})` : sel;
}

function pathLabel(e, a) {
  const near = c => { let b = null, bd = 1e9; for (const p of e.places) if (p.coord) { const d = (p.coord[0] - c[0]) ** 2 + (p.coord[1] - c[1]) ** 2; if (d < bd) { bd = d; b = p.name; } } return bd < 0.5 ? b : `${c[0].toFixed(1)}, ${c[1].toFixed(1)}`; };
  const p = a.path || [];
  return p.length ? `${near(p[0])} → ${near(p[p.length - 1])}` : (a.from && a.to ? `${a.from} → ${a.to}` : '');
}

/** Cada escena surt al mapa: si no porta cap lloc, agafa el de l'escena anterior (o la següent). */
function placeEveryEvent(story) {
  const has = e => (e.places || []).some(p => Array.isArray(p.coord));
  const ev = story.events || [];
  for (let i = 0; i < ev.length; i++) {
    if (has(ev[i])) continue;
    let j = i - 1; while (j >= 0 && !has(ev[j])) j--;
    if (j < 0) { j = i + 1; while (j < ev.length && !has(ev[j])) j++; }
    const src = ev[j];
    if (!src) continue;
    ev[i].places = src.places.filter(p => Array.isArray(p.coord)).map(p => ({ ...p }));
    if (!ev[i].camera && src.camera) ev[i].camera = { ...src.camera };
  }
}

/** Mode documental: si el document té una làmina dins el tros de text d'una escena, aquella és la seva imatge. */
function docPlates(story) {
  const imgs = (story.doc?.images || []).filter(im => im.src);
  if (!imgs.length) return;
  const ev = [...story.events].sort((a, b) => (a.block ?? 0) - (b.block ?? 0));
  const used = new Set();
  ev.forEach((e, k) => {
    const from = e.block ?? 0, to = k + 1 < ev.length ? Math.max(from + 1, ev[k + 1].block ?? from + 1) : Infinity;
    const im = imgs.find(x => !used.has(x.src) && x.after >= from && x.after < to);
    if (!im) return;
    used.add(im.src);
    e.images = [{ src: im.src, full: im.src, caption: im.caption || '', title: im.caption || e.title, type: 'làmina', fromDoc: true }];
  });
}

/** Desa la història al navegador (les imatges temporals del Word no hi caben: només es desen al fitxer descarregat). */
function saveLocal(story) {
  const s = structuredClone(story);
  if (s.doc?.images) s.doc.images = s.doc.images.filter(im => !/^blob:/.test(im.src));
  try { localStorage.setItem('story', JSON.stringify(s)); } catch { /* massa gran per al navegador */ }
}
async function blobToDataURL(url) {
  const b = await fetch(url).then(r => r.blob());
  return new Promise(res => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.readAsDataURL(b); });
}
