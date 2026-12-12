// Panell «☁ Drive»: inici de sessió de Google, desar i obrir històries, i pujar els vídeos gravats.
import * as cloud from './cloud.js';
import { getKey } from './analyzer/gemini.js';

const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
let ctx = null, panel = null, btn = null, currentId = null;

/** ctx: { toast, loadStory, getStory, director } */
export function initCloud(c) {
  ctx = c;
  btn = document.createElement('button');
  btn.id = 'btn-drive'; btn.className = 'pill-btn glass'; btn.title = 'Desa i obre les teves històries i vídeos a Google Drive';
  btn.onclick = () => { panel.hidden = !panel.hidden; if (!panel.hidden) render(); };
  document.querySelector('.top-right')?.prepend(btn);
  panel = document.createElement('div');
  panel.id = 'drive-panel'; panel.className = 'popover glass drive-panel'; panel.hidden = true;
  document.body.appendChild(panel);
  refreshBtn();
  // vídeo gravat: si hi ha sessió de Google, es puja a Drive (i no cal descarregar-lo)
  if (ctx.director) ctx.director.onVideo = (blob, name) => uploadVideo(blob, name);
  // clau de Gemini: es desa al teu Drive i es recupera sola quan inicies sessió en un altre navegador
  window.addEventListener('cartograf:gemini-model', e => { if (cloud.connected() && e.detail) cloud.saveSettings({ geminiModel: e.detail }).catch(err => console.warn(err)); });
  window.addEventListener('cartograf:gemini-key', e => { if (cloud.connected() && e.detail) cloud.saveSettings({ geminiKey: e.detail }).catch(err => console.warn(err)); });
  if (cloud.connected()) syncSettings();
  window.cartografCloud = {
    saveCurrent, autoSave, findSavedStory,
    connected: cloud.connected,
    loadAudioBundle: cloud.loadAudioBundle,
    saveAudioBundle: cloud.saveAudioBundle,
    pickFiles: o => cloud.pickFiles(o).finally(refreshBtn),
    openPanel: () => { panel.hidden = false; render(); },
  };
  return { openFromDrive, autoSave, saveCurrent };
}

/** Busca a Google Drive (carpeta «Cartògraf») una història ja desada que coincideixi amb el nom del fitxer o el títol. */
async function findSavedStory(fileName = '', firstLine = '', onProgress = () => {}) {
  if (!cloud.configured() || !cloud.connected()) return null;
  try {
    const norm = s => String(s || '')
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/\.(docx|odt|txt|md|pdf|cartograf\.json|json)$/i, '')
      .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const stop = new Set(['el','la','els','les','del','dels','de','amb','per','una','uns','unes','que','com','vers','edicio','divulgativa','documental','historia','llibre','versio','final','copia']);
    const words = s => norm(s).split(' ').filter(w => w.length >= 3 && !stop.has(w));

    const targetFile = norm(fileName);
    const targetTitle = norm(firstLine).slice(0, 100);
    const targetWords = new Set([...words(fileName), ...words(firstLine.slice(0, 120))]);
    if (!targetFile && !targetTitle) return null;

    const files = await cloud.listStories();
    if (!files.length) return null;

    // 1. Coincidència directa o per subcadena
    let match = files.find(f => {
      const fn = norm(f.name);
      if (!fn) return false;
      return (targetFile && (fn === targetFile || fn.includes(targetFile) || targetFile.includes(fn)))
        || (targetTitle && targetTitle.length >= 6 && (fn === targetTitle || fn.includes(targetTitle) || targetTitle.includes(fn)));
    });

    // 2. Coincidència intel·ligent per paraules clau compartides (p. ex. si el títol de Gemini és més curt que el nom del .docx)
    if (!match && targetWords.size >= 2) {
      let bestScore = 0;
      for (const f of files) {
        const fw = words(f.name);
        if (!fw.length) continue;
        const shared = fw.filter(w => targetWords.has(w)).length;
        const ratio = shared / Math.min(fw.length, targetWords.size);
        if (shared >= 2 && ratio >= 0.45 && (shared * 10 + ratio) > bestScore) {
          bestScore = shared * 10 + ratio;
          match = f;
        }
      }
    }

    if (!match) return null;
    currentId = match.id;
    onProgress(`Recuperant «${match.name.replace(/\.cartograf\.json$/, '')}» de Google Drive…`);
    return await cloud.openStory(match.id, { onProgress });
  } catch (e) {
    console.warn('findSavedStory error:', e);
    return null;
  }
}

/** Després d'iniciar sessió: si aquest navegador no té la clau de Gemini, l'agafa del Drive; si en té i el Drive no, la hi desa. */
async function syncSettings() {
  try {
    const { data } = await cloud.loadSettings();
    const local = getKey();
    if (!local && data.geminiKey) {
      localStorage.setItem('gemini-key', data.geminiKey);
      window.dispatchEvent(new CustomEvent('cartograf:gemini-key', { detail: data.geminiKey }));
      if (document.querySelector('#ed-gkeynew')) window.app?.editor?.renderPane?.();   // l'editor passa a «clau desada»
      ctx.toast('✓ Clau de Gemini carregada del teu Google Drive.', 5000);
    } else if (local && data.geminiKey !== local) await cloud.saveSettings({ geminiKey: local });
    // el model que vas triar també es recorda entre ordinadors
    const lm = localStorage.getItem('gemini-model');
    if (data.geminiModel && data.geminiModel !== lm) {
      localStorage.setItem('gemini-model', data.geminiModel);
      const sel = document.querySelector('#ed-gmodel');
      if (sel && ![...sel.options].some(o => o.value === data.geminiModel)) sel.add(new Option(data.geminiModel, data.geminiModel));
      if (sel) sel.value = data.geminiModel;
    } else if (lm && !data.geminiModel) await cloud.saveSettings({ geminiModel: lm });
    // Google Custom Search (Imatges): sincronitza clau API i cx amb Google Drive
    const cseKey = localStorage.getItem('google-cse-key') || '';
    const cseCx = localStorage.getItem('google-cse-cx') || '';
    if (!cseKey && data.googleCseKey) localStorage.setItem('google-cse-key', data.googleCseKey);
    else if (cseKey && data.googleCseKey !== cseKey) await cloud.saveSettings({ googleCseKey: cseKey });
    if (!cseCx && data.googleCseCx) localStorage.setItem('google-cse-cx', data.googleCseCx);
    else if (cseCx && data.googleCseCx !== cseCx) await cloud.saveSettings({ googleCseCx: cseCx });
  } catch (e) { console.warn('No s\'ha pogut llegir la configuració de Drive', e); }
}
async function afterSignIn() { refreshBtn(); await syncSettings(); }

function refreshBtn() {
  btn.innerHTML = cloud.connected() ? '☁ Drive <span class="drive-dot on"></span>' : '☁ Drive';
}

function render() {
  const cid = cloud.clientId();
  const email = cloud.userEmail();
  const on = cloud.connected();
  panel.innerHTML = `
    <div class="panel-section-title">Google Drive</div>
    ${!cloud.configured() ? `<p class="hint">Per activar-ho cal l'identificador de client de Google (gratuït). Enganxa'l aquí sota, a «Configuració».</p>` :
      on ? `<p class="hint">Connectat com a <b>${esc(email || 'compte de Google')}</b>. Les històries es desen a la carpeta «Cartògraf» del Drive.</p>` :
        `<p class="hint">No has iniciat sessió. ${cloud.account() ? 'Compte preferit: <b>' + esc(cloud.account()) + '</b>.' : 'Es farà servir el compte de Google obert al navegador.'}</p>`}
    <div class="drive-row">
      ${on ? `<button class="pill-btn glass" data-a="save">Desa la història a Drive</button>
              <button class="pill-btn glass" data-a="list">Obre una història de Drive…</button>
              <button class="pill-btn glass" data-a="folder">Obre la carpeta a Drive ↗</button>
              <button class="pill-btn glass" data-a="switch">Canvia de compte</button>
              <button class="pill-btn glass" data-a="out">Tanca la sessió</button>`
      : `<button class="cta-btn glass-gold" data-a="in" ${cloud.configured() ? '' : 'disabled'}>Inicia sessió amb Google</button>
         <button class="pill-btn glass" data-a="switch" ${cloud.configured() ? '' : 'disabled'}>Tria un altre compte…</button>`}
    </div>
    <div id="drive-list"></div>
    <div id="drive-status" class="hint"></div>
    <details class="drive-cfg" ${cloud.configured() ? '' : 'open'}><summary>Configuració</summary>
      <label>Compte de Google preferit (opcional)
        <input type="email" id="gd-acc" placeholder="buit = el compte obert al navegador" value="${esc(cloud.account())}"></label>
      <label>Identificador de client de Google
        <input type="text" id="gd-cid" placeholder="…apps.googleusercontent.com" value="${esc(cid)}"></label>
      <label>Clau de navegador per triar fitxers del Drive (opcional)
        <input type="text" id="gd-apikey" placeholder="AIza…" value="${esc(localStorage.getItem('gd-api-key') || '')}"></label>
      <label>Google Imatges (Custom Search) · Clau API
        <input type="text" id="gd-cse-key" placeholder="AIza…" value="${esc(localStorage.getItem('google-cse-key') || '')}"></label>
      <label>Google Imatges (Custom Search) · ID del motor (cx)
        <input type="text" id="gd-cse-cx" placeholder="ex: 81a2b3c4d5e6f4789" value="${esc(localStorage.getItem('google-cse-cx') || '')}"></label>
      <label class="row"><input type="checkbox" id="gd-vid" ${localStorage.getItem('gd-video') !== '0' ? 'checked' : ''}> Puja els vídeos gravats a Drive</label>
    </details>
    <p class="hint">Cada persona entra amb el seu compte de Google i desa al seu Drive. <a href="privacitat.html" target="_blank">Privacitat</a> · <a href="sobre.html" target="_blank">Sobre Cartògraf</a></p>`;
  const st = t => { const el = panel.querySelector('#drive-status'); if (el) el.innerHTML = t; };
  const act = (a, fn) => { const b = panel.querySelector(`[data-a=${a}]`); if (b) b.onclick = async () => { try { await fn(); } catch (e) { st('⚠ ' + esc(e.message)); } }; };
  act('in', async () => { st('Obrint Google…'); await cloud.signIn(); await afterSignIn(); render(); });
  act('switch', async () => { st('Tria el compte…'); cloud.signOut(); await cloud.signIn({ choose: true }); await afterSignIn(); render(); });
  act('out', async () => { cloud.signOut(); refreshBtn(); render(); });
  act('save', async () => { await saveCurrent(st); });
  act('folder', async () => { window.open(await cloud.folderLink(), '_blank', 'noopener'); });
  act('list', async () => {
    st('Buscant…');
    const files = await cloud.listStories();
    const box = panel.querySelector('#drive-list');
    st(files.length ? '' : 'Encara no hi ha cap història desada a Drive.');
    box.innerHTML = files.map(f => `<button class="drive-file" data-id="${esc(f.id)}"><b>${esc(f.name.replace(/\.cartograf\.json$/, ''))}</b><small>${new Date(f.modifiedTime).toLocaleString('ca')}</small></button>`).join('');
    box.querySelectorAll('.drive-file').forEach(b => b.onclick = () => { location.search = '?drive=' + encodeURIComponent(b.dataset.id); });
  });
  panel.querySelector('#gd-acc').onchange = e => { cloud.setAccount(e.target.value); render(); };
  panel.querySelector('#gd-cid').onchange = e => { localStorage.setItem('gd-client-id', e.target.value.trim()); cloud.signOut(); refreshBtn(); render(); };
  panel.querySelector('#gd-apikey').onchange = e => { const v = e.target.value.trim(); v ? localStorage.setItem('gd-api-key', v) : localStorage.removeItem('gd-api-key'); };
  panel.querySelector('#gd-cse-key').onchange = e => { const v = e.target.value.trim(); v ? localStorage.setItem('google-cse-key', v) : localStorage.removeItem('google-cse-key'); if (cloud.connected()) cloud.saveSettings({ googleCseKey: v }).catch(() => {}); };
  panel.querySelector('#gd-cse-cx').onchange = e => { const v = e.target.value.trim(); v ? localStorage.setItem('google-cse-cx', v) : localStorage.removeItem('google-cse-cx'); if (cloud.connected()) cloud.saveSettings({ googleCseCx: v }).catch(() => {}); };
  panel.querySelector('#gd-vid').onchange = e => localStorage.setItem('gd-video', e.target.checked ? '1' : '0');
}

/** Desa la història que es veu ara. Si es va obrir de Drive, substitueix el mateix fitxer. */
async function saveCurrent(st = m => ctx.toast(m.replace(/<[^>]+>/g, ''))) {
  const story = ctx.getStory();
  if (!story) throw new Error('No hi ha cap història oberta.');
  if (!cloud.connected()) { await cloud.signIn(); await afterSignIn(); }
  st('Desant a Drive…');
  const f = await cloud.saveStory(story, { id: currentId, onProgress: t => st(esc(t)) });
  currentId = f.id;
  if (!new URLSearchParams(location.search).get('drive')) history.replaceState(null, '', '?drive=' + encodeURIComponent(f.id));
  st(`✓ Desada a Drive: <b>${esc(f.name)}</b>`);
  ctx.toast('✓ Història desada a Google Drive (' + f.name + ')', 6000);
  return f;
}

/** Desa sense preguntar si ja hi ha sessió; retorna false si no s'ha pogut (llavors es descarrega com sempre). */
async function autoSave(story) {
  if (!cloud.configured() || !cloud.connected()) return false;
  try { await saveCurrent(); return true; } catch (e) { ctx.toast('No s\'ha pogut desar a Drive: ' + e.message); return false; }
}

async function uploadVideo(blob, name) {
  if (localStorage.getItem('gd-video') === '0' || !cloud.configured()) return false;
  try {
    if (!cloud.connected()) await cloud.signIn();
    refreshBtn();
    const f = await cloud.saveVideo(blob, name, k => ctx.toast(`Pujant el vídeo a Google Drive… ${Math.round(k * 100)}%`, 60000));
    ctx.toast(`✓ Vídeo desat a Google Drive, carpeta «Cartògraf/Vídeos» (${f.name}).`, 12000);
    return true;
  } catch (e) {
    ctx.toast('No s\'ha pogut pujar el vídeo a Drive (' + e.message + '). Es descarrega a l\'ordinador.', 12000);
    return false;
  }
}

/** Obre la història ?drive=ID. Si cal iniciar sessió, mostra un botó (Google només obre la finestra després d'un clic). */
export async function openFromDrive(id, edited = null) {
  currentId = id;
  const go = async () => {
    if (!cloud.connected()) { await cloud.signIn(); syncSettings(); }
    refreshBtn();
    const onProgress = t => ctx.toast(t, 4000);
    // si hi ha edicions fetes en aquest navegador, s'obren aquestes (amb les imatges de Drive)
    return edited ? cloud.resolveImages(edited, { onProgress }) : cloud.openStory(id, { onProgress });
  };
  if (cloud.connected()) { try { return await go(); } catch (e) { console.warn(e); } }
  if (!cloud.configured()) { ctx.toast('Per obrir històries de Drive cal configurar Google Drive (botó ☁ Drive).', 9000); return edited; }
  return new Promise(res => {
    const gate = document.createElement('div');
    gate.className = 'drive-gate glass';
    gate.innerHTML = `<p>Aquesta història és al teu Google Drive.</p><button class="cta-btn glass-gold">Inicia sessió amb Google i obre-la</button><button class="pill-btn glass" data-skip>Ara no</button><p class="hint"></p>`;
    document.body.appendChild(gate);
    gate.querySelector('[data-skip]').onclick = () => { gate.remove(); res(edited); };
    gate.querySelector('.cta-btn').onclick = async () => {
      try { const s = await go(); gate.remove(); res(s); }
      catch (e) { gate.querySelector('.hint').textContent = '⚠ ' + e.message; }
    };
  });
}
